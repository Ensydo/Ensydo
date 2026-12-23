//! A list's live read-only link. One
//! per list, made, changed and deleted by its owner. The server keeps the token's SHA-256 and the
//! blob the owner's device sealed; it never sees the secret that opens the blob (the link's
//! fragment). Anyone with the token reads the list's ciphertexts through it, nothing else, and
//! writes nothing. Every link that doesn't work (unknown, turned off, expired, its list deleted or
//! handed on) gets the same answer, so none tells why.

use std::convert::Infallible;

use axum::Json;
use axum::body::{Body, Bytes};
use axum::extract::rejection::PathRejection;
use axum::extract::{Path, Query, State};
use axum::response::{IntoResponse, Response};
use base64ct::{Base64, Encoding};
use http::request::Parts;
use http::{HeaderValue, StatusCode, header};
use serde::Deserialize;
use serde_json::{Map, Value, json};
use tokio::time::{Duration, Instant};
use tokio_postgres::GenericClient;
use uuid::Uuid;

use super::lists::{membership, refused};
use super::pending::iso;
use crate::auth::hash_token;
use crate::error::ApiError;
use crate::feed::Subscription;
use crate::http::{AppRef, Caller, JsonBody, no_content};
use crate::limits::SharedLimiter;
use crate::routes::changes::{notify, notify_viewers};
use crate::routes::checks::{self, body_uuid, path_id, present};
use crate::routes::sync::{EVENT_PING, STREAM_CHECK, reconnect_ms, sse};

/// protocol.ts `MAX_VIEW_LINK_SEALED`
const MAX_VIEW_LINK_SEALED: usize = 256 * 1024;
/// The body limit of the owner's `POST` and `PUT`: `MAX_VIEW_LINK_SEALED + 1024`.
pub(in crate::routes) const BODY_LIMIT: usize = MAX_VIEW_LINK_SEALED + 1024;
/// protocol.ts `PULL_PAGE_SIZE`
const PULL_PAGE_SIZE: i64 = 2000;
/// protocol.ts `MAX_PULL_BYTES`
const MAX_PULL_BYTES: i64 = 4 * 1024 * 1024;

fn not_found() -> ApiError {
    refused(StatusCode::NOT_FOUND, "not_found")
}

/// `ViewLinkTokenSchema`: 32 random bytes, base64url without padding.
/// The token from the path. One that doesn't decode (not UTF-8) is no token: Hono keeps the raw
/// text, which fails the shape check, so it's the same 404.
fn path_token(token: Result<Path<String>, PathRejection>) -> Result<String, ApiError> {
    token.map(|Path(t)| t).map_err(|_| not_found())
}

fn token_shape(value: &str) -> bool {
    value.len() == 43
        && value
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || b == b'_' || b == b'-')
}

/// `ViewLinkSealedSchema`
fn sealed_shape(value: &str) -> Result<(), ApiError> {
    if value.len() > MAX_VIEW_LINK_SEALED {
        return Err(ApiError::Invalid("sealed: Invalid length".into()));
    }
    if !checks::base64(value) {
        return Err(ApiError::Invalid("sealed: Invalid base64".into()));
    }
    Ok(())
}

/// `ExpiresSchema`: null, or an ISO time (Postgres reads it, as it does from TS).
fn expires_shape(value: Option<&str>) -> Result<(), ApiError> {
    match value {
        Some(s) if checks::iso_timestamp(s).is_none() => {
            Err(ApiError::Invalid("expiresAt: Invalid timestamp".into()))
        }
        _ => Ok(()),
    }
}

/// `requireOwner`
async fn require_owner(db: &impl GenericClient, space: Uuid, user: Uuid) -> Result<(), ApiError> {
    match membership(db, space, user, &["list"]).await? {
        None => Err(not_found()),
        Some(m) if m.role != "owner" => Err(refused(StatusCode::FORBIDDEN, "not_owner")),
        Some(_) => Ok(()),
    }
}

/// `notifyMembers`: the members' header marks the link (`SpaceInfo.link`).
async fn notify_members(state: &AppRef, space: Uuid) -> Result<(), ApiError> {
    let users: Vec<Uuid> = {
        let db = state.pool.get().await?;
        db.query(
            "select user_id from space_members where space_id = $1",
            &[&space],
        )
        .await?
        .iter()
        .map(|r| r.try_get("user_id"))
        .collect::<Result<_, _>>()?
    };
    notify(state, &users, None).await;
    Ok(())
}

/// GET /api/spaces/:id/link: the list's link for a member of it (`opens` only for the owner),
/// or null: `linkOf`.
pub(in crate::routes) async fn link_of(
    State(state): State<AppRef>,
    caller: Caller,
    Path(id): Path<String>,
) -> Result<Json<Value>, ApiError> {
    let space = path_id(&id)?;
    let db = state.pool.get().await?;
    let Some(m) = membership(&**db, space, caller.session.user.id, &["list"]).await? else {
        return Err(not_found());
    };
    let row = db
        .query_opt(
            &format!(
                "select id, {expires} as expires_at, {created} as created_at, opens,
                   {last} as last
                 from view_links
                 where space_id = $1 and (expires_at is null or expires_at > now())",
                expires = iso("expires_at"),
                created = iso("created_at"),
                last = iso("last_opened_at"),
            ),
            &[&space],
        )
        .await?;
    let Some(row) = row else {
        return Ok(Json(json!({ "link": null })));
    };
    let mut link = Map::new();
    link.insert(
        "id".into(),
        json!(row.try_get::<_, Uuid>("id")?.to_string()),
    );
    link.insert(
        "expiresAt".into(),
        json!(row.try_get::<_, Option<String>>("expires_at")?),
    );
    link.insert(
        "createdAt".into(),
        json!(row.try_get::<_, String>("created_at")?),
    );
    if m.role == "owner" {
        link.insert("opens".into(), json!(row.try_get::<_, i32>("opens")?));
        link.insert(
            "lastOpenedAt".into(),
            json!(row.try_get::<_, Option<String>>("last")?),
        );
    }
    Ok(Json(json!({ "link": link })))
}

/// `ViewLinkCreateSchema`
#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub(in crate::routes) struct CreateBody {
    id: String,
    token: String,
    sealed: String,
    expires_at: Option<String>,
}

/// POST /api/spaces/:id/link: the owner makes the list's link; 409 if it has one already (the
/// turn-off first): `createLink`.
pub(in crate::routes) async fn create(
    State(state): State<AppRef>,
    caller: Caller,
    Path(id): Path<String>,
    JsonBody(body): JsonBody<Value>,
) -> Result<Response, ApiError> {
    // `expiresAt` must be there (null or a time): serde can't tell missing from null by itself.
    if body.get("expiresAt").is_none() {
        return Err(ApiError::Invalid("expiresAt: Invalid type".into()));
    }
    let body: CreateBody =
        serde_json::from_value(body).map_err(|err| ApiError::Invalid(format!("body: {err}")))?;
    let link = body_uuid(&body.id, "id")?;
    if !token_shape(&body.token) {
        return Err(ApiError::Invalid("token: Invalid format".into()));
    }
    sealed_shape(&body.sealed)?;
    expires_shape(body.expires_at.as_deref())?;
    let space = path_id(&id)?;
    let me = caller.session.user.id;
    {
        let db = state.pool.get().await?;
        require_owner(&**db, space, me).await?;
        // One that expired and wasn't turned off yet goes: the owner's device is making a new one.
        db.execute(
            "delete from view_links
             where space_id = $1 and expires_at is not null and expires_at <= now()",
            &[&space],
        )
        .await?;
        let made = db
            .execute(
                "insert into view_links (id, space_id, owner_id, token_hash, sealed, expires_at)
                 values ($1, $2, $3, $4, $5, $6::text::timestamptz)
                 on conflict do nothing",
                &[
                    &link,
                    &space,
                    &me,
                    &hash_token(&body.token),
                    &body.sealed,
                    &body.expires_at,
                ],
            )
            .await?;
        if made == 0 {
            return Err(refused(StatusCode::CONFLICT, "exists"));
        }
    }
    notify_members(&state, space).await?;
    Ok(no_content())
}

/// `ViewLinkUpdateSchema`
#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub(in crate::routes) struct UpdateBody {
    #[serde(default, deserialize_with = "present")]
    sealed: Option<String>,
    /// `None`: not given; `Some(None)`: no expiry.
    #[serde(default, deserialize_with = "present")]
    expires_at: Option<Option<String>>,
}

/// PUT /api/spaces/:id/link: a new seal (key rotation, names), a new expiry, or both:
/// `updateLink`. Open pages fetch it (and what it opens) again.
pub(in crate::routes) async fn update(
    State(state): State<AppRef>,
    caller: Caller,
    Path(id): Path<String>,
    JsonBody(body): JsonBody<UpdateBody>,
) -> Result<Response, ApiError> {
    if let Some(sealed) = &body.sealed {
        sealed_shape(sealed)?;
    }
    if let Some(expires) = &body.expires_at {
        expires_shape(expires.as_deref())?;
    }
    let space = path_id(&id)?;
    let updated = {
        let db = state.pool.get().await?;
        require_owner(&**db, space, caller.session.user.id).await?;
        let expires = body.expires_at.clone().flatten();
        db.execute(
            "update view_links set
               sealed = coalesce($2, sealed),
               expires_at = case when $3 then $4::text::timestamptz else expires_at end
             where space_id = $1",
            &[&space, &body.sealed, &body.expires_at.is_some(), &expires],
        )
        .await?
    };
    if updated == 0 {
        return Err(not_found());
    }
    notify_viewers(&state, &[space]).await;
    Ok(no_content())
}

/// DELETE /api/spaces/:id/link: the owner deletes the list's link (none is fine): `deleteLink`.
/// Open pages find it gone.
pub(in crate::routes) async fn delete(
    State(state): State<AppRef>,
    caller: Caller,
    Path(id): Path<String>,
) -> Result<Response, ApiError> {
    let space = path_id(&id)?;
    {
        let db = state.pool.get().await?;
        require_owner(&**db, space, caller.session.user.id).await?;
        db.execute("delete from view_links where space_id = $1", &[&space])
            .await?;
    }
    notify_viewers(&state, &[space]).await;
    notify_members(&state, space).await?;
    Ok(no_content())
}

/// A link that works (`findLink`): not expired, its list not deleted, its maker still the list's
/// owner.
struct Link {
    id: Uuid,
    space: Uuid,
    sealed: String,
}

async fn find_link(db: &impl GenericClient, token: &str) -> Result<Option<Link>, ApiError> {
    let row = db
        .query_opt(
            "select l.id, l.space_id, l.sealed from view_links l
             join spaces s on s.id = l.space_id and s.deleted_at is null
             join space_members m on m.space_id = l.space_id and m.user_id = l.owner_id
               and m.role = 'owner'
             where l.token_hash = $1 and (l.expires_at is null or l.expires_at > now())",
            &[&hash_token(token)],
        )
        .await?;
    row.map(|r| {
        Ok(Link {
            id: r.try_get("id")?,
            space: r.try_get("space_id")?,
            sealed: r.try_get("sealed")?,
        })
    })
    .transpose()
}

/// `noStore`: on every answer of the public routes (but a malformed token's).
fn no_store(res: impl IntoResponse) -> Response {
    let mut res = res.into_response();
    let headers = res.headers_mut();
    headers.insert(header::CACHE_CONTROL, HeaderValue::from_static("no-store"));
    headers.insert(
        "x-robots-tag",
        HeaderValue::from_static("noindex, nofollow"),
    );
    res
}

/// JS `Number(text)`: whitespace around is fine, empty is 0, `Infinity`, `0x`/`0o`/`0b`, else a
/// decimal literal or NaN.
fn js_number(text: &str) -> f64 {
    // ECMAScript's WhiteSpace and LineTerminator.
    let s = text.trim_matches(|c: char| {
        matches!(
            c,
            '\t' | '\n' | '\u{b}' | '\u{c}' | '\r' | ' ' | '\u{a0}' | '\u{1680}' | '\u{2000}'
                ..='\u{200a}'
                    | '\u{2028}'
                    | '\u{2029}'
                    | '\u{202f}'
                    | '\u{205f}'
                    | '\u{3000}'
                    | '\u{feff}'
        )
    });
    if s.is_empty() {
        return 0.0;
    }
    let radix = |digits: &str, base: u32| {
        if digits.is_empty() {
            return f64::NAN;
        }
        digits
            .chars()
            .try_fold(0.0_f64, |n, c| {
                c.to_digit(base).map(|d| n * f64::from(base) + f64::from(d))
            })
            .unwrap_or(f64::NAN)
    };
    for (prefix, base) in [
        ("0x", 16),
        ("0X", 16),
        ("0o", 8),
        ("0O", 8),
        ("0b", 2),
        ("0B", 2),
    ] {
        if let Some(digits) = s.strip_prefix(prefix) {
            return radix(digits, base);
        }
    }
    let (sign, unsigned) = match s.as_bytes().first() {
        Some(b'-') => (-1.0, s.get(1..).unwrap_or_default()),
        Some(b'+') => (1.0, s.get(1..).unwrap_or_default()),
        _ => (1.0, s),
    };
    if unsigned == "Infinity" {
        return sign * f64::INFINITY;
    }
    // Rust also reads `inf`, `nan` and a second sign; JS's decimal literals are digits, `.`, and
    // an exponent whose sign comes right after the `e`.
    let bytes = unsigned.as_bytes();
    let decimal = bytes.iter().enumerate().all(|(i, &b)| {
        b.is_ascii_digit()
            || matches!(b, b'.' | b'e' | b'E')
            || (matches!(b, b'+' | b'-')
                && i.checked_sub(1)
                    .and_then(|j| bytes.get(j))
                    .is_some_and(|p| matches!(p, b'e' | b'E')))
    }) && bytes.iter().any(u8::is_ascii_digit);
    if !decimal {
        return f64::NAN;
    }
    unsigned.parse::<f64>().map_or(f64::NAN, |n| sign * n)
}

/// The bigint Postgres reads from a JS number as postgres.js sends it (`String(n)`): `None` where
/// that fails (a fraction, an exponent from 1e21 up, the infinities, NaN, past the bigint range).
/// `String(n)` writes a whole number below 1e21 as its shortest digits padded with zeros, so 2^60
/// is `1152921504606847000`.
fn js_bigint(n: f64) -> Option<i64> {
    if !n.is_finite() || n.fract() != 0.0 || n.abs() >= 1e21 {
        return None;
    }
    let shortest = format!("{:e}", n.abs());
    let (mantissa, exponent) = shortest.split_once('e')?;
    let digits = mantissa.replace('.', "");
    let zeros = exponent.parse::<usize>().ok()? + 1 - digits.len();
    let text = format!(
        "{}{digits}{}",
        if n < 0.0 { "-" } else { "" },
        "0".repeat(zeros)
    );
    text.parse().ok()
}

/// GET /api/view/:token: a page of the list's records after `since`, through the link alone, read
/// only. A page load (not its updates or later pages) counts as an open.
pub(in crate::routes) async fn view(
    State(state): State<AppRef>,
    parts: Parts,
    token: Result<Path<String>, PathRejection>,
    Query(query): Query<Vec<(String, String)>>,
) -> Result<Response, ApiError> {
    let token = path_token(token)?;
    if !token_shape(&token) {
        return Err(not_found());
    }
    // TS sets the headers first, so its 500s carry them too.
    Ok(open_view(&state, &parts, &token, &query)
        .await
        .unwrap_or_else(no_store))
}

/// `opened`: the link behind a token, counted against the client's attempts.
enum Opened {
    Link(Link),
    /// Too many attempts (429), or no such link (404), with the no-store headers.
    Refused(Response),
}

async fn opened(state: &AppRef, parts: &Parts, token: &str) -> Result<Opened, ApiError> {
    let ip = state.client_ip(parts);
    let views = SharedLimiter::new(state.counter.clone(), "view-link", 600, 10 * 60_000);
    if !views.take(ip.as_deref().unwrap_or("unknown"), 1).await? {
        return Ok(Opened::Refused(no_store(refused(
            StatusCode::TOO_MANY_REQUESTS,
            "too_many_attempts",
        ))));
    }
    let db = state.pool.get().await?;
    Ok(match find_link(&**db, token).await? {
        Some(link) => Opened::Link(link),
        None => Opened::Refused(no_store(not_found())),
    })
}

async fn open_view(
    state: &AppRef,
    parts: &Parts,
    token: &str,
    query: &[(String, String)],
) -> Result<Response, ApiError> {
    let link = match opened(state, parts, token).await? {
        Opened::Link(link) => link,
        Opened::Refused(res) => return Ok(res),
    };
    let db = state.pool.get().await?;
    let first = |name: &str| {
        query
            .iter()
            .find(|(k, _)| k == name)
            .map(|(_, v)| v.as_str())
    };
    // `Math.max(0, Number(since) || 0)`
    let since = first("since").map_or(0.0, js_number);
    let since = if since.is_nan() { 0.0 } else { since.max(0.0) };
    // `seq > ${since}`: Postgres reads it as a bigint, and fails on what isn't one.
    let since = js_bigint(since)
        .ok_or_else(|| ApiError::Internal(format!("since: not a bigint: {since}")))?;
    if since == 0 && first("again").is_none() {
        db.execute(
            "update view_links set opens = opens + 1, last_opened_at = now() where id = $1",
            &[&link.id],
        )
        .await?;
    }
    Ok(no_store(Json(view_page(&**db, &link, since).await?)))
}

/// GET /api/view/:token/files/:id: a file of the list, through the link alone. Every link or
/// file that isn't there, and a server without attachments, is the same 404.
pub(in crate::routes) async fn file(
    State(state): State<AppRef>,
    parts: Parts,
    path: Result<Path<(String, String)>, PathRejection>,
) -> Result<Response, ApiError> {
    let (token, id) = path.map(|Path(p)| p).map_err(|_| not_found())?;
    if !token_shape(&token) {
        return Err(not_found());
    }
    let id = path_id(&id)?;
    // TS sets the headers first, so its errors carry them too.
    Ok(open_file(&state, &parts, &token, id)
        .await
        .unwrap_or_else(no_store))
}

async fn open_file(
    state: &AppRef,
    parts: &Parts,
    token: &str,
    id: Uuid,
) -> Result<Response, ApiError> {
    let link = match opened(state, parts, token).await? {
        Opened::Link(link) => link,
        Opened::Refused(res) => return Ok(res),
    };
    let Some(files) = &state.files else {
        return Err(not_found());
    };
    let file = crate::files::get_list_file(&state.pool, files, link.space, id).await?;
    let mut res = (StatusCode::OK, file.stream).into_response();
    let headers = res.headers_mut();
    headers.insert(
        header::CONTENT_TYPE,
        HeaderValue::from_static("application/octet-stream"),
    );
    headers.insert(header::CONTENT_LENGTH, HeaderValue::from(file.size));
    Ok(no_store(res))
}

/// GET /api/view/:token/events: `sync` whenever the list changes, until the link stops working.
pub(in crate::routes) async fn events(
    State(state): State<AppRef>,
    parts: Parts,
    token: Result<Path<String>, PathRejection>,
) -> Result<Response, ApiError> {
    let token = path_token(token)?;
    if !token_shape(&token) {
        return Err(not_found());
    }
    let link = match opened(&state, &parts, &token).await {
        Ok(Opened::Link(link)) => link,
        Ok(Opened::Refused(res)) => return Ok(res),
        Err(err) => return Ok(no_store(err)),
    };
    let address = state.client_ip(&parts);
    let Some(sub) = state.feed.subscribe_viewer(link.space, address) else {
        return Ok(no_store(refused(
            StatusCode::TOO_MANY_REQUESTS,
            "too_many_streams",
        )));
    };
    // Spread over the interval, so streams opened together (after a deploy) don't check together.
    let spread = Duration::from_millis(u64::from(crate::random::below(
        u32::try_from(STREAM_CHECK.as_millis()).unwrap_or(u32::MAX),
    )));
    let now = Instant::now();
    let stream = ViewStream {
        started: false,
        done: false,
        state,
        token,
        sub,
        pending: false,
        checked: now.checked_sub(spread).unwrap_or(now),
    };
    let mut res = Response::new(Body::from_stream(futures_util::stream::unfold(
        stream,
        ViewStream::next,
    )));
    let headers = res.headers_mut();
    headers.insert(
        header::CONTENT_TYPE,
        HeaderValue::from_static("text/event-stream"),
    );
    headers.insert("x-accel-buffering", HeaderValue::from_static("no"));
    // app.ts turns streamSSE's `no-cache` into `no-store`.
    Ok(no_store(res))
}

/// A read-only link's event stream.
struct ViewStream {
    started: bool,
    /// The link stopped working: the last `sync` went out.
    done: bool,
    state: AppRef,
    token: String,
    sub: Subscription,
    /// A change came in that the stream hasn't told yet.
    pending: bool,
    /// When the link was last checked.
    checked: Instant,
}

impl ViewStream {
    /// Whether the link still works (turned off, expired). A database that fails ends the
    /// stream, as findLink's error does in TS: the page reconnects.
    async fn link_live(&self) -> Option<bool> {
        let db = self.state.pool.get().await.ok()?;
        find_link(&**db, &self.token)
            .await
            .ok()
            .map(|l| l.is_some())
    }

    /// The next chunk, or `None` when the stream ends.
    async fn next(mut self) -> Option<(Result<Bytes, Infallible>, Self)> {
        if self.done {
            return None;
        }
        if !self.started {
            self.started = true;
            return Some((Ok(sse("ready", Some(reconnect_ms()))), self));
        }
        if self.sub.events.take().is_some() {
            self.pending = true;
        }
        if !self.pending {
            tokio::select! {
                _ = self.sub.events.next() => self.pending = true,
                () = tokio::time::sleep(EVENT_PING) => {}
            }
        }
        // Turned off, expired: the page finds out by fetching. Checked on a change (a deleted
        // link notifies its viewers) and every few minutes (expiry), not on every ping.
        let now = Instant::now();
        let check = self.pending || now.duration_since(self.checked) >= STREAM_CHECK;
        let still = if check {
            self.checked = now;
            self.link_live().await?
        } else {
            true
        };
        if self.pending || !still {
            self.pending = false;
            self.done = !still;
            return Some((Ok(sse("sync", None)), self));
        }
        Some((Ok(sse("ping", None)), self))
    }
}

/// `viewPage`: a page of the list's records after `since` (seq), with base64 ciphertexts, the way
/// a pull pages them: up to `PULL_PAGE_SIZE` records and `MAX_PULL_BYTES` of ciphertext (at least
/// one).
async fn view_page(db: &impl GenericClient, link: &Link, since: i64) -> Result<Value, ApiError> {
    let rows = db
        .query(
            "select id, key_id, seq, ciphertext, before from (
               select id, key_id, seq, ciphertext,
                 coalesce(sum(octet_length(ciphertext)) over (
                   order by seq rows between unbounded preceding and 1 preceding), 0)::bigint
                   as before
               from (select * from records where space_id = $1 and seq > $2
                 order by seq limit $3) r
             ) x where before < $4 order by seq",
            &[&link.space, &since, &(PULL_PAGE_SIZE + 1), &MAX_PULL_BYTES],
        )
        .await?;
    let page = rows
        .get(..usize::try_from(PULL_PAGE_SIZE).unwrap_or(usize::MAX))
        .unwrap_or(&rows);
    let mut records = Vec::with_capacity(page.len());
    let mut purged = Vec::new();
    for r in page {
        let id: Uuid = r.try_get("id")?;
        let key_id: Option<String> = r.try_get("key_id")?;
        let ciphertext: Option<Vec<u8>> = r.try_get("ciphertext")?;
        match (ciphertext, key_id) {
            (Some(c), Some(k)) if !k.is_empty() => records.push(json!({
                "id": id.to_string(),
                "key_id": k,
                "seq": r.try_get::<_, i64>("seq")?,
                "ciphertext": Base64::encode_string(&c),
            })),
            _ => purged.push(json!(id.to_string())),
        }
    }
    let last: Option<i64> = page.last().map(|r| r.try_get("seq")).transpose()?;
    let cursor = last.unwrap_or(since);
    let more: bool = db
        .query_one(
            "select exists (select 1 from records where space_id = $1 and seq > $2)",
            &[&link.space, &cursor],
        )
        .await?
        .try_get(0)?;
    Ok(json!({
        "link": link.id.to_string(),
        "space": link.space.to_string(),
        "sealed": link.sealed,
        "records": records,
        "purged": purged,
        "cursor": cursor,
        "more": more,
    }))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn numbers_as_js_reads_them() {
        for (text, n) in [
            ("", 0.0),
            ("  ", 0.0),
            ("12", 12.0),
            (" 12\n", 12.0),
            ("+5", 5.0),
            ("-5", -5.0),
            ("1.5", 1.5),
            ("1.", 1.0),
            (".5", 0.5),
            ("1e3", 1000.0),
            ("0x10", 16.0),
            ("0b11", 3.0),
            ("Infinity", f64::INFINITY),
            ("-Infinity", f64::NEG_INFINITY),
            ("1e+3", 1000.0),
            ("-1E-1", -0.1),
        ] {
            assert_eq!(js_number(text), n, "{text:?}");
        }
        for text in [
            "abc", "1e", "inf", "NaN", "nan", "infinity", "0x", "-0x10", "1_000", "1 2", "--5",
            "+-5", "-+5", "5-", "1e3+",
        ] {
            assert!(js_number(text).is_nan(), "{text:?}");
        }
    }

    #[test]
    fn bigints_as_postgres_reads_js_numbers() {
        assert_eq!(js_bigint(0.0), Some(0));
        assert_eq!(js_bigint(3.0), Some(3));
        assert_eq!(js_bigint(1e16), Some(10_000_000_000_000_000));
        assert_eq!(js_bigint(2f64.powi(60)), Some(1_152_921_504_606_847_000));
        for n in [1.5, 1e21, 2f64.powi(63), f64::INFINITY, f64::NAN] {
            assert_eq!(js_bigint(n), None, "{n}");
        }
    }

    #[test]
    fn token_shapes() {
        assert!(token_shape(&"a".repeat(43)));
        assert!(token_shape(&format!("{}-_", "A".repeat(41))));
        assert!(!token_shape(&"a".repeat(42)));
        assert!(!token_shape(&format!("{}=", "a".repeat(42))));
    }
}
