//! Pull, push, forget and the event stream that tells devices to sync: routes/sync.ts. The
//! queries are in [`crate::sync`]; the bodies are MessagePack (`ensydo_types::wire`).
//!
//! With billing on, a push leaves out the records of lists whose owner's plan doesn't sync and
//! names those lists in `paused` (`pausedSpaces`).

use std::collections::BTreeMap;
use std::convert::Infallible;
use std::sync::Arc;
use std::time::Duration;

use axum::body::{Body, Bytes};
use axum::extract::State;
use axum::response::{IntoResponse, Response};
use ensydo_kernel::record_crypto::RECORD_FORMAT_VERSION;
use ensydo_types::protocol::{
    ForgetRequest, IDENTITY_EPOCH, MAX_CIPHERTEXT_BYTES, MAX_PULL_PUSHED, MAX_PUSH_BYTES,
    MAX_PUSH_RECORDS, MAX_PUSH_SPACE_DELETES, PullRequest, PushRequest, SYNC_PROTOCOL,
};
use ensydo_types::wire::{WIRE_TYPE, decode_wire, encode_wire};
use http::{HeaderMap, HeaderValue, StatusCode, header};
use serde::Serialize;
use tokio::time::Instant;
use uuid::Uuid;

use super::changes;
use super::keys::is_uuid;
use crate::config::discovery_on;
use crate::error::{ApiError, error_json};
use crate::feed::FeedEvent;
use crate::http::{Api, AppRef, BuildError, Caller};
use crate::limits::RateLimiter;
use crate::sync::{self, RecordQuota, SyncError, limits};

/// `MAX_PUSH_BODY`: the ciphertexts plus overhead per record.
const MAX_PUSH_BODY: usize = MAX_PUSH_BYTES + MAX_PUSH_RECORDS * 1024;
/// `largeBody(1024 * 1024)` of pull and forget.
const PULL_BODY: usize = 1024 * 1024;
/// app.ts `eventPingMs`: a keep-alive this often.
pub(super) const EVENT_PING: Duration = Duration::from_secs(25);
/// app.ts `streamCheckMs`: an open stream checks its session this often.
pub(super) const STREAM_CHECK: Duration = Duration::from_secs(5 * 60);

/// What the sync routes keep between requests (`syncRoutes`' closures).
struct Sync {
    quota: RecordQuota,
    /// Records and bytes pushed per account: a runaway client or script can't churn the disk.
    writes: RateLimiter,
    write_bytes: RateLimiter,
    /// Purges and list deletions per account, apart from `writes` so an account paused for
    /// writing can still tidy up.
    deletions: RateLimiter,
}

/// sync.ts' routes (`syncRoutes`).
///
/// # Errors
/// A route without a policy.
pub(super) fn routes(api: Api) -> Result<Api, BuildError> {
    let sync = Arc::new(Sync {
        quota: RecordQuota::default(),
        writes: RateLimiter::new(limits::WRITES, limits::WRITE_WINDOW),
        write_bytes: RateLimiter::new(limits::WRITE_BYTES, limits::WRITE_WINDOW),
        deletions: RateLimiter::new(limits::WRITES, limits::WRITE_WINDOW),
    });
    api.route_with_limit("POST /api/sync/pull", PULL_BODY, pull)?
        .route("GET /api/sync/events", events)?
        .route_with_limit(
            "POST /api/sync/push",
            MAX_PUSH_BODY,
            move |state: State<AppRef>, caller: Caller, headers: HeaderMap, body: Body| {
                let sync = Arc::clone(&sync);
                async move { push(&sync, state, caller, &headers, body).await }
            },
        )?
        .route_with_limit("POST /api/sync/forget", PULL_BODY, forget)
}

fn json_error(status: StatusCode, code: &str) -> Response {
    error_json(status, code)
}

/// `wireBody`: bodies not sent as MessagePack are refused (415). Its type isn't one a form or a
/// no-cors fetch may send, so other pages can't post one without a CORS preflight.
fn wire_body(headers: &HeaderMap) -> Option<Response> {
    let media = headers
        .get(header::CONTENT_TYPE)
        .and_then(|v| v.to_str().ok())
        .and_then(|v| v.split(';').next())
        .map(|v| v.trim().to_ascii_lowercase());
    (media.as_deref() != Some(WIRE_TYPE))
        .then(|| json_error(StatusCode::UNSUPPORTED_MEDIA_TYPE, "unsupported_media_type"))
}

/// The body, within the route's limit (the gate caps it): a 413 past it.
async fn read_body(body: Body) -> Result<Bytes, Response> {
    axum::body::to_bytes(body, usize::MAX)
        .await
        .map_err(|_| ApiError::TooLarge.into_response())
}

/// A MessagePack answer: `wire`.
fn wire<T: Serialize>(body: &T) -> Response {
    match encode_wire(body) {
        Ok(bytes) => {
            let mut res = (StatusCode::OK, bytes).into_response();
            res.headers_mut()
                .insert(header::CONTENT_TYPE, HeaderValue::from_static(WIRE_TYPE));
            res
        }
        Err(err) => ApiError::Internal(format!("wire: {err}")).into_response(),
    }
}

/// `outdated`: an app from before the current sync protocol syncs nothing until it's updated.
fn outdated(protocol: Option<u32>) -> Option<Response> {
    (protocol.unwrap_or(0) < SYNC_PROTOCOL)
        .then(|| json_error(StatusCode::UPGRADE_REQUIRED, "update"))
}

/// `UuidSchema`: a UUID, lower-cased.
fn lower_uuid(id: &mut str) -> bool {
    if !is_uuid(id) {
        return false;
    }
    id.make_ascii_lowercase();
    true
}

/// `KeyIdSchema`: `master` or `/^[0-9a-f-]{36}:[1-9]\d{0,8}$/`.
fn key_id_ok(key: &str) -> bool {
    if key == "master" {
        return true;
    }
    let Some((space, version)) = key.split_once(':') else {
        return false;
    };
    let mut digits = version.bytes();
    space.len() == 36
        && space
            .bytes()
            .all(|b| b.is_ascii_digit() || matches!(b, b'a'..=b'f' | b'-'))
        && digits.next().is_some_and(|b| matches!(b, b'1'..=b'9'))
        && version.len() <= 9
        && digits.all(|b| b.is_ascii_digit())
}

/// How many cursors a pull may send (`PullRequestSchema`'s `maxEntries`).
const MAX_CURSORS: usize = 10_000;

/// A pull body as it comes: `PullRequest` with its cursors as a plain list, cut off past
/// [`MAX_CURSORS`] while it's read. `Record` looks keys up one by one (it keeps their order),
/// so building one from a big body would take quadratic time; [`checked_pull`] builds it
/// with an index.
#[derive(serde::Deserialize)]
struct PullBody {
    #[serde(default)]
    protocol: Option<u32>,
    cursors: Cursors,
    #[serde(default)]
    epoch: Option<String>,
    #[serde(default)]
    pushed: Vec<String>,
}

/// The cursors map's entries, as they come; `None` past [`MAX_CURSORS`].
struct Cursors(Option<Vec<(String, u64)>>);

impl<'de> serde::Deserialize<'de> for Cursors {
    fn deserialize<D: serde::Deserializer<'de>>(d: D) -> Result<Self, D::Error> {
        struct Entries;
        impl<'de> serde::de::Visitor<'de> for Entries {
            type Value = Cursors;
            fn expecting(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
                f.write_str("a map of cursors")
            }
            fn visit_map<A: serde::de::MapAccess<'de>>(
                self,
                mut map: A,
            ) -> Result<Cursors, A::Error> {
                let mut entries = Vec::new();
                while let Some(entry) = map.next_entry::<String, u64>()? {
                    if entries.len() == MAX_CURSORS {
                        // Refused whole (`invalid pull`): what's left isn't read.
                        return Ok(Cursors(None));
                    }
                    entries.push(entry);
                }
                Ok(Cursors(Some(entries)))
            }
        }
        d.deserialize_map(Entries)
    }
}

/// `PullRequestSchema` past serde: the cursors' keys are UUIDs (lower-cased), 10,000 at most; a
/// key sent twice keeps its first place and its last value, as in a JS object.
fn checked_pull(body: PullBody) -> Option<PullRequest> {
    let mut cursors: Vec<(String, u64)> = Vec::new();
    let mut at: BTreeMap<String, usize> = BTreeMap::new();
    for (mut id, seq) in body.cursors.0? {
        if !lower_uuid(&mut id) {
            return None;
        }
        match at.get(&id).and_then(|i| cursors.get_mut(*i)) {
            Some(entry) => entry.1 = seq,
            None => {
                at.insert(id.clone(), cursors.len());
                cursors.push((id, seq));
            }
        }
    }
    let mut epoch = body.epoch;
    if let Some(epoch) = epoch.as_mut()
        && !lower_uuid(epoch)
    {
        return None;
    }
    let mut pushed = body.pushed;
    if pushed.len() > MAX_PULL_PUSHED || !pushed.iter_mut().all(|id| lower_uuid(id)) {
        return None;
    }
    Some(PullRequest {
        protocol: body.protocol,
        cursors: ensydo_types::js::Record(cursors),
        epoch,
        pushed,
    })
}

/// `PushRequestSchema` past serde.
fn checked_push(mut req: PushRequest) -> Option<PushRequest> {
    if req.records.len() > MAX_PUSH_RECORDS
        || req.purges.len() > MAX_PUSH_RECORDS
        || req.delete_spaces.len() > MAX_PUSH_SPACE_DELETES
    {
        return None;
    }
    for r in &mut req.records {
        let fits = !r.ciphertext.is_empty() && r.ciphertext.len() <= MAX_CIPHERTEXT_BYTES;
        if !lower_uuid(&mut r.space_id) || !lower_uuid(&mut r.id) || !key_id_ok(&r.key_id) || !fits
        {
            return None;
        }
    }
    for p in &mut req.purges {
        if !lower_uuid(&mut p.space_id) || !lower_uuid(&mut p.id) || p.base_seq == Some(0) {
            return None;
        }
    }
    for id in req.delete_spaces.iter_mut().chain(&mut req.push_id) {
        if !lower_uuid(id) {
            return None;
        }
    }
    Some(req)
}

/// `ForgetRequestSchema` past serde.
fn checked_forget(mut req: ForgetRequest) -> Option<ForgetRequest> {
    if req.records.len() > MAX_PUSH_RECORDS {
        return None;
    }
    for r in &mut req.records {
        if !lower_uuid(&mut r.space_id) || !lower_uuid(&mut r.id) || r.seq == 0 {
            return None;
        }
    }
    Some(req)
}

/// POST /api/sync/pull
async fn pull(
    State(state): State<AppRef>,
    caller: Caller,
    headers: HeaderMap,
    body: Body,
) -> Result<Response, ApiError> {
    if let Some(refused) = wire_body(&headers) {
        return Ok(refused);
    }
    let bytes = match read_body(body).await {
        Ok(bytes) => bytes,
        Err(res) => return Ok(res),
    };
    let Some(req) = decode_wire::<PullBody>(&bytes).ok().and_then(checked_pull) else {
        return Ok(json_error(StatusCode::BAD_REQUEST, "invalid pull"));
    };
    if let Some(old) = outdated(req.protocol) {
        return Ok(old);
    }
    let db = state.pool.get().await?;
    let session = &caller.session;
    // Remember the session's protocol (one cheap statement, only when it changed).
    let protocol = i16::try_from(req.protocol.unwrap_or(0)).unwrap_or(i16::MAX);
    db.execute(
        "update sessions set sync_protocol = $1
         where id = $2 and sync_protocol is distinct from $1",
        &[&protocol, &session.id],
    )
    .await?;
    let mut page = sync::pull(
        &**db,
        session.user.id,
        &req.cursors,
        req.epoch.as_deref(),
        discovery_on(&state.config),
    )
    .await?;
    // Every key this server holds is of this generation (migration 037 forgot the others).
    page.identity = Some(IDENTITY_EPOCH);
    page.trash = Some(true);
    page.pushed = sync::pushed(&**db, &caller.token, &page.spaces, &req.pushed).await?;
    Ok(wire(&page))
}

/// POST /api/sync/push
async fn push(
    sync: &Sync,
    State(state): State<AppRef>,
    caller: Caller,
    headers: &HeaderMap,
    body: Body,
) -> Result<Response, ApiError> {
    if let Some(refused) = wire_body(headers) {
        return Ok(refused);
    }
    let bytes = match read_body(body).await {
        Ok(bytes) => bytes,
        Err(res) => return Ok(res),
    };
    let Some(mut req) = decode_wire::<PushRequest>(&bytes)
        .ok()
        .and_then(checked_push)
    else {
        return Ok(json_error(StatusCode::BAD_REQUEST, "invalid push"));
    };
    if let Some(old) = outdated(req.protocol) {
        return Ok(old);
    }
    // An app from before the current record format: update it.
    if req
        .records
        .iter()
        .any(|r| r.ciphertext.first() != Some(&RECORD_FORMAT_VERSION))
    {
        return Ok(json_error(StatusCode::BAD_REQUEST, "old record format"));
    }
    let session = &caller.session;
    let user = session.user.id;
    let now = Instant::now();
    // Deletions first: a push they refuse doesn't spend the account's write budget.
    let key = user.to_string();
    let deleting = (req.purges.len() + req.delete_spaces.len()) as u64;
    if deleting > 0 && !sync.deletions.take_at(&key, now, deleting) {
        return Ok(json_error(StatusCode::TOO_MANY_REQUESTS, "too_many_writes"));
    }
    if !req.records.is_empty() {
        let bytes: usize = req.records.iter().map(|r| r.ciphertext.len()).sum();
        // Both counted, so neither lets through what the other refused.
        let ok = [
            sync.writes.take_at(&key, now, req.records.len() as u64),
            sync.write_bytes.take_at(&key, now, bytes as u64),
        ];
        if !ok.iter().all(|ok| *ok) {
            return Ok(json_error(StatusCode::TOO_MANY_REQUESTS, "too_many_writes"));
        }
    }
    let mut db = state.pool.get().await?;
    // With billing on: records in lists whose owner's plan doesn't sync stay on the device.
    let mut paused: Vec<String> = Vec::new();
    if state.config.billing.is_some() {
        let mut spaces: Vec<Uuid> = Vec::new();
        for r in &req.records {
            if let Ok(id) = Uuid::parse_str(&r.space_id)
                && !spaces.contains(&id)
            {
                spaces.push(id);
            }
        }
        let now_ms = jiff::Timestamp::now().as_millisecond();
        let found = crate::billing::paused_spaces(&**db, user, &spaces, now_ms).await?;
        // In the order the push named them, as TS's Set.
        paused = spaces
            .iter()
            .filter(|id| found.contains(id))
            .map(Uuid::to_string)
            .collect();
        if !paused.is_empty() {
            req.records.retain(|r| !paused.contains(&r.space_id));
        }
    }
    let sync::PushDone { res, raised } = match sync::push(
        &mut db,
        user,
        Some(&caller.token),
        &req,
        &sync.quota,
        limits::LISTS,
    )
    .await
    {
        Ok(mut done) => {
            if !paused.is_empty() {
                done.res.paused = Some(paused);
            }
            done
        }
        Err(SyncError::Rejected { status, message }) => return Ok(json_error(status, &message)),
        Err(SyncError::Api(err)) => return Err(err),
    };
    if !res.deleted_spaces.is_empty()
        && let Some(files) = &state.files
    {
        files.list_deleted.notify_one();
    }
    if !res.accepted.is_empty() || !res.purged.is_empty() || !res.deleted_spaces.is_empty() {
        // Everyone in the spaces this push changed (deleted spaces have no members left): what
        // push wrote, never what it skipped or refused.
        let mut spaces: Vec<String> = Vec::new();
        let changed = res
            .accepted
            .iter()
            .map(|a| &a.space_id)
            .chain(res.purged.iter().map(|p| &p.space_id));
        for id in changed {
            if !spaces.contains(id) {
                spaces.push(id.clone());
            }
        }
        let ids: Vec<Uuid> = spaces
            .iter()
            .filter_map(|s| Uuid::parse_str(s).ok())
            .chain(raised)
            .collect();
        let members = sync::members_of(&**db, &ids).await?;
        let mut users = vec![user.to_string()];
        for m in members {
            if !users.contains(&m) {
                users.push(m);
            }
        }
        // The stream and the phones (sync.ts passes the pusher as the change's author).
        let users: Vec<Uuid> = users
            .iter()
            .filter_map(|u| Uuid::parse_str(u).ok())
            .collect();
        changes::notify_by(&state, &users, Some(session.id), Some(user));
        // And whoever has one of them open through its read-only link.
        if !ids.is_empty() {
            let linked: Vec<String> = db
                .query(
                    "select space_id from view_links where space_id = any($1)",
                    &[&ids],
                )
                .await?
                .iter()
                .map(|r| r.try_get::<_, Uuid>("space_id").map(|id| id.to_string()))
                .collect::<Result<_, _>>()?;
            state.feed.notify_viewers(&linked);
        }
    }
    Ok(wire(&res))
}

/// POST /api/sync/forget: records whose copies moved to keyed IDs, deleted for good without a
/// tombstone.
async fn forget(
    State(state): State<AppRef>,
    caller: Caller,
    headers: HeaderMap,
    body: Body,
) -> Result<Response, ApiError> {
    if let Some(refused) = wire_body(&headers) {
        return Ok(refused);
    }
    let bytes = match read_body(body).await {
        Ok(bytes) => bytes,
        Err(res) => return Ok(res),
    };
    let Some(req) = decode_wire::<ForgetRequest>(&bytes)
        .ok()
        .and_then(checked_forget)
    else {
        return Ok(json_error(StatusCode::BAD_REQUEST, "invalid forget"));
    };
    if let Some(old) = outdated(req.protocol) {
        return Ok(old);
    }
    let mut db = state.pool.get().await?;
    Ok(wire(
        &sync::forget(&mut db, caller.session.user.id, &req).await?,
    ))
}

/// events.ts `reconnectMs`: random 1–15 s, so a server restart doesn't bring every open app back
/// in the same second.
pub(super) fn reconnect_ms() -> u32 {
    1_000 + crate::random::below(14_000)
}

/// One server-sent event as Hono's `writeSSE` writes it.
pub(super) fn sse(event: &str, retry: Option<u32>) -> Bytes {
    let retry = retry.map(|ms| format!("\nretry: {ms}")).unwrap_or_default();
    Bytes::from(format!("event: {event}\ndata: {retry}\n\n"))
}

/// Where a stream is.
enum Phase {
    Start,
    Open,
}

struct Stream {
    phase: Phase,
    state: AppRef,
    token: String,
    sub: crate::feed::Subscription,
    /// A change came in that the stream hasn't told yet.
    pending: bool,
    /// When the session was last checked.
    checked: Instant,
}

impl Stream {
    /// Whether the session is still there (logout, revoke and expiry end it).
    async fn session_live(&self) -> bool {
        // A database that fails ends the stream, as findSession's error does in TS: the app
        // reconnects.
        let Ok(db) = self.state.pool.get().await else {
            return false;
        };
        auth_live(&db, &self.state, &self.token).await
    }

    /// Takes what's queued without waiting: false once the session ended.
    fn drain(&mut self) -> bool {
        match self.sub.events.take() {
            Some(FeedEvent::Sync) => self.pending = true,
            Some(FeedEvent::Ended) => return false,
            None => {}
        }
        true
    }

    /// The next chunk, or `None` when the stream ends.
    async fn next(mut self) -> Option<(Result<Bytes, Infallible>, Self)> {
        if let Phase::Start = self.phase {
            // Once more now that it's watched: one that ended since the gate's lookup.
            if !self.session_live().await {
                return None;
            }
            self.phase = Phase::Open;
            return Some((Ok(sse("ready", Some(reconnect_ms()))), self));
        }
        if !self.drain() {
            return None;
        }
        if !self.pending {
            tokio::select! {
                event = self.sub.events.next() => match event {
                    FeedEvent::Sync => self.pending = true,
                    FeedEvent::Ended => return None,
                },
                () = tokio::time::sleep(EVENT_PING) => {}
            }
            if !self.drain() {
                return None;
            }
        }
        if self.pending {
            self.pending = false;
            return Some((Ok(sse("sync", None)), self));
        }
        // Keep-alive. The session itself only every few minutes: what ends it without a deleted
        // row (expiry) or a NOTIFY missed in a reconnect.
        let now = Instant::now();
        if now.duration_since(self.checked) >= STREAM_CHECK {
            self.checked = now;
            if !self.session_live().await {
                return None;
            }
        }
        Some((Ok(sse("ping", None)), self))
    }
}

async fn auth_live(db: &tokio_postgres::Client, state: &AppRef, token: &str) -> bool {
    matches!(
        crate::auth::find_session(db, &state.config.data_key, token).await,
        Ok(Some(_))
    )
}

/// GET /api/sync/events: server-sent events, `sync` whenever another device changed something
/// this user can see.
async fn events(State(state): State<AppRef>, caller: Caller) -> Response {
    let session = &caller.session;
    let Some(sub) = state.feed.subscribe_session(session.user.id, session.id) else {
        return json_error(StatusCode::TOO_MANY_REQUESTS, "too_many_streams");
    };
    // Spread over the interval, so streams opened together (after a deploy) don't check together
    // every time.
    let spread = Duration::from_millis(u64::from(crate::random::below(
        u32::try_from(STREAM_CHECK.as_millis()).unwrap_or(u32::MAX),
    )));
    let now = Instant::now();
    let stream = Stream {
        phase: Phase::Start,
        token: caller.token.clone(),
        sub,
        pending: false,
        checked: now.checked_sub(spread).unwrap_or(now),
        state,
    };
    let body = Body::from_stream(futures_util::stream::unfold(stream, Stream::next));
    let mut res = Response::new(body);
    let headers = res.headers_mut();
    headers.insert(
        header::CONTENT_TYPE,
        HeaderValue::from_static("text/event-stream"),
    );
    headers.insert(header::CACHE_CONTROL, HeaderValue::from_static("no-store"));
    headers.insert("x-accel-buffering", HeaderValue::from_static("no"));
    res
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn key_ids() {
        let space = "0190a6f2-7b7c-7cc2-8f6e-3a1b2c3d4e5f";
        assert!(key_id_ok("master"));
        assert!(key_id_ok(&format!("{space}:1")));
        assert!(key_id_ok(&format!("{space}:123456789")));
        assert!(!key_id_ok(&format!("{space}:1234567890")));
        assert!(!key_id_ok(&format!("{space}:0")));
        assert!(!key_id_ok("other"));
        assert!(!key_id_ok(&format!("{}:1", space.to_uppercase())));
    }

    #[test]
    fn events_as_hono_writes_them() {
        assert_eq!(&sse("sync", None)[..], b"event: sync\ndata: \n\n");
        assert_eq!(
            &sse("ready", Some(1234))[..],
            b"event: ready\ndata: \nretry: 1234\n\n"
        );
    }

    #[test]
    fn push_bodies_are_checked_and_lowered() {
        let space = "0190A6F2-7B7C-7CC2-8F6E-3A1B2C3D4E5F";
        let req = PushRequest {
            push_id: None,
            protocol: Some(SYNC_PROTOCOL),
            records: vec![ensydo_types::protocol::PushRecord {
                space_id: space.into(),
                id: space.into(),
                key_id: "master".into(),
                ciphertext: vec![3, 1],
                base_seq: 0,
                create_only: None,
                trashed: None,
                trashed_anew: None,
            }],
            purges: vec![],
            delete_spaces: vec![],
        };
        let checked = checked_push(req.clone()).unwrap();
        assert_eq!(checked.records[0].id, space.to_lowercase());
        let mut empty = req.clone();
        empty.records[0].ciphertext.clear();
        assert!(checked_push(empty).is_none());
        let mut bad = req;
        bad.records[0].id = "nope".into();
        assert!(checked_push(bad).is_none());
    }

    #[test]
    fn a_full_push_is_taken_and_one_past_it_is_not() {
        let id = "0190a6f2-7b7c-7cc2-8f6e-3a1b2c3d4e5f";
        let push = |records: usize, bytes: usize, purges: usize, lists: usize| {
            let record = ensydo_types::protocol::PushRecord {
                space_id: id.into(),
                id: id.into(),
                key_id: "master".into(),
                ciphertext: vec![3; bytes],
                base_seq: 0,
                create_only: None,
                trashed: None,
                trashed_anew: None,
            };
            let purge = ensydo_types::protocol::Purge {
                space_id: id.into(),
                id: id.into(),
                base_seq: None,
            };
            checked_push(PushRequest {
                push_id: None,
                protocol: Some(SYNC_PROTOCOL),
                records: vec![record; records],
                purges: vec![purge; purges],
                delete_spaces: vec![id.into(); lists],
            })
            .is_some()
        };
        let (most, lists) = (MAX_PUSH_RECORDS, MAX_PUSH_SPACE_DELETES);
        assert!(push(most, 1, most, lists));
        assert!(!push(most + 1, 1, 0, 0));
        assert!(!push(0, 1, most + 1, 0));
        assert!(!push(0, 1, 0, lists + 1));
        // A task as big as the app lets it get still syncs.
        assert!(push(1, MAX_CIPHERTEXT_BYTES, 0, 0));
        assert!(!push(1, MAX_CIPHERTEXT_BYTES + 1, 0, 0));
    }

    #[test]
    fn forgetting_names_real_records() {
        let id = "0190a6f2-7b7c-7cc2-8f6e-3a1b2c3d4e5f";
        let forget = |space: &str, record: &str, seq: u64, count: usize| {
            let one = ensydo_types::protocol::ForgetRecord {
                space_id: space.into(),
                id: record.into(),
                seq,
            };
            checked_forget(ForgetRequest {
                protocol: Some(SYNC_PROTOCOL),
                records: vec![one; count],
                tombstones: None,
            })
            .is_some()
        };
        assert!(forget(id, id, 1, MAX_PUSH_RECORDS));
        assert!(!forget(id, id, 1, MAX_PUSH_RECORDS + 1));
        assert!(!forget("nope", id, 1, 1));
        assert!(!forget(id, "nope", 1, 1));
        assert!(!forget(id, id, 0, 1));
    }

    /// Another website can make a signed-in browser send a form or plain text here, not this type.
    #[test]
    fn only_the_apps_own_content_type_is_taken() {
        let refused = |kind: Option<&str>| {
            let mut headers = HeaderMap::new();
            if let Some(kind) = kind {
                headers.insert(header::CONTENT_TYPE, kind.parse().unwrap());
            }
            wire_body(&headers).map(|r| r.status())
        };
        assert_eq!(refused(Some(WIRE_TYPE)), None);
        let no = Some(StatusCode::UNSUPPORTED_MEDIA_TYPE);
        for kind in [
            None,
            Some("text/plain"),
            Some("application/x-www-form-urlencoded"),
            Some("multipart/form-data; boundary=x"),
        ] {
            assert_eq!(refused(kind), no, "{kind:?}");
        }
    }

    fn pull_of(cursors: &[(String, u64)]) -> Option<PullRequest> {
        #[derive(Serialize)]
        struct Body<'a> {
            protocol: u32,
            cursors: BTreeMap<&'a str, u64>,
        }
        let mut body = Body {
            protocol: SYNC_PROTOCOL,
            cursors: BTreeMap::new(),
        };
        for (id, seq) in cursors {
            body.cursors.insert(id, *seq);
        }
        decode_wire::<PullBody>(&encode_wire(&body).unwrap())
            .ok()
            .and_then(checked_pull)
    }

    #[test]
    fn pulls_take_10000_cursors_at_most() {
        let id = |i: usize| format!("00000000-0000-4000-8000-{i:012}");
        let most: Vec<_> = (0..MAX_CURSORS).map(|i| (id(i), 1)).collect();
        assert_eq!(pull_of(&most).unwrap().cursors.0.len(), MAX_CURSORS);
        let over: Vec<_> = (0..=MAX_CURSORS).map(|i| (id(i), 1)).collect();
        assert!(pull_of(&over).is_none());
    }

    /// A build that doesn't know the mark asks about it like about any push (zThK91NU).
    #[test]
    fn a_pull_may_ask_about_the_mark_that_is_no_push() {
        let pull = |push: String| {
            checked_pull(PullBody {
                protocol: Some(SYNC_PROTOCOL),
                cursors: Cursors(Some(Vec::new())),
                epoch: None,
                pushed: vec![push],
            })
        };
        assert!(pull(ensydo_kernel::sync::storage::Sent::elsewhere().push).is_some());
        assert!(pull(String::new()).is_none());
    }

    #[test]
    fn a_cursor_sent_twice_keeps_its_place_and_its_last_value() {
        let upper = "0190A6F2-7B7C-7CC2-8F6E-3A1B2C3D4E5F";
        let lower = upper.to_lowercase();
        let other = "0190a6f2-7b7c-7cc2-8f6e-000000000000";
        let pull = pull_of(&[(upper.into(), 1), (other.into(), 2), (lower.clone(), 3)]).unwrap();
        // BTreeMap sends the upper-case key first.
        assert_eq!(pull.cursors.0, vec![(lower, 3), (other.into(), 2)]);
    }

    #[test]
    fn a_pull_asks_about_8_pushes_at_most() {
        let id = "0190A6F2-7B7C-7CC2-8F6E-3A1B2C3D4E5F";
        let asking = |pushed: Vec<&str>| {
            checked_pull(PullBody {
                protocol: Some(SYNC_PROTOCOL),
                cursors: Cursors(Some(Vec::new())),
                epoch: None,
                pushed: pushed.into_iter().map(str::to_owned).collect(),
            })
        };
        assert_eq!(asking(vec![id]).unwrap().pushed, [id.to_lowercase()]);
        assert!(asking(vec![id; MAX_PULL_PUSHED]).is_some());
        assert!(asking(vec![id; MAX_PULL_PUSHED + 1]).is_none());
        assert!(asking(vec!["nope"]).is_none());
    }
}
