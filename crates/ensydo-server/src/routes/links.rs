//! Adding a device from an unlocked one: `apps/server/src/routes/links.ts` (device link v2,
//! oy3ABmLw). The new device, signed in but locked, opens a link with a fresh X-Wing public key;
//! the unlocked device (same user) fetches the key, seals the master key to it and posts that;
//! the new device fetches it once. The server only relays, in `handshakes` (kind `link`, data
//! `{ key?, sealed? }`), so the devices may reach different server instances.

use axum::Json;
use axum::extract::{Path, State};
use axum::response::{IntoResponse, Response};
use http::{HeaderValue, StatusCode, header};
use serde::Deserialize;
use serde_json::{Value, json};
use tokio_postgres::GenericClient;
use tokio_postgres::types::Json as PgJson;
use uuid::Uuid;

use super::checks;
use base64ct::{Base64UrlUnpadded, Encoding};

use crate::error::ApiError;
use crate::http::{AppRef, Caller, JsonBody, no_content};

/// `LINK_TTL_MS`: ten minutes.
const LINK_TTL_MS: i64 = 10 * 60_000;
/// Open links per user at most: a device asks for one at a time (`MAX_PER_USER`).
const MAX_PER_USER: i32 = 5;
/// core's `DeviceLinkSealedSchema`: `B64(2048)`.
const MAX_SEALED: usize = 2048;

fn not_found() -> ApiError {
    checks::not_found()
}

/// The route's `IdParam`: `/^[\w-]{22}$/` (16 random bytes, base64url). Anything else is
/// valibot's 400, not a 404: this route checks its id with the plain validator.
fn link_id(id: &str) -> Result<&str, ApiError> {
    let ok = id.len() == 22
        && id
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || b == b'_' || b == b'-');
    if ok {
        Ok(id)
    } else {
        Err(ApiError::Invalid("id: Invalid format".into()))
    }
}

/// `createLink`: a new link for the user's next device, with its key (POST /links) or without
/// (the app's sign-in from a browser, which has the app's key from the sign-in URL).
///
/// # Errors
/// The database fails.
pub async fn create_link(
    db: &impl GenericClient,
    user: Uuid,
    public_key: Option<&str>,
) -> Result<String, ApiError> {
    db.execute(
        "delete from handshakes where kind = 'link' and expires_at < now()",
        &[],
    )
    .await?;
    // `randomBytes(16).toString('base64url')`
    let id = Base64UrlUnpadded::encode_string(&crate::random::bytes::<16>());
    let data = public_key.map_or_else(|| json!({}), |key| json!({ "key": key }));
    db.execute(
        "insert into handshakes (kind, id, user_id, data, expires_at)
         values ('link', $1, $2, $3, now() + $4::bigint * interval '1 millisecond')",
        &[&id, &user, &PgJson(&data), &LINK_TTL_MS],
    )
    .await?;
    Ok(id)
}

/// The user's link: `None` if unknown, expired or someone else's (the same answer for all).
struct Link {
    key: Option<String>,
    sealed: Option<String>,
}

async fn find(db: &impl GenericClient, id: &str, user: Uuid) -> Result<Option<Link>, ApiError> {
    let row = db
        .query_opt(
            "select data from handshakes
             where kind = 'link' and id = $1 and user_id = $2 and expires_at > now()",
            &[&id, &user],
        )
        .await?;
    let Some(row) = row else {
        return Ok(None);
    };
    let data: Option<PgJson<Value>> = row.try_get("data")?;
    let field = |name: &str| {
        data.as_ref()
            .and_then(|d| d.0.get(name))
            .and_then(Value::as_str)
            // `!link.key`, `!link.sealed`: an empty one counts as none, as in JS.
            .filter(|s| !s.is_empty())
            .map(str::to_owned)
    };
    Ok(Some(Link {
        key: field("key"),
        sealed: field("sealed"),
    }))
}

fn no_store(mut res: Response) -> Response {
    res.headers_mut()
        .insert(header::CACHE_CONTROL, HeaderValue::from_static("no-store"));
    res
}

/// `DeviceLinkCreateSchema`
#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub(super) struct CreateBody {
    public_key: String,
}

/// POST /api/links: the new device opens a link with its one-time key.
pub(super) async fn create(
    State(state): State<AppRef>,
    caller: Caller,
    JsonBody(body): JsonBody<CreateBody>,
) -> Result<Response, ApiError> {
    // `DeviceLinkKeySchema`: `/^[\w-]{1622}$/`
    let key_ok = body.public_key.len() == 1622
        && body
            .public_key
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || b == b'_' || b == b'-');
    if !key_ok {
        return Err(ApiError::Invalid("publicKey: Invalid format".into()));
    }
    let user = caller.session.user.id;
    let db = state.pool.get().await?;
    db.execute(
        "delete from handshakes where kind = 'link' and expires_at < now()",
        &[],
    )
    .await?;
    let open: i32 = db
        .query_one(
            "select count(*)::int as n from handshakes where kind = 'link' and user_id = $1",
            &[&user],
        )
        .await?
        .try_get("n")?;
    if open >= MAX_PER_USER {
        return Err(ApiError::refused(
            StatusCode::TOO_MANY_REQUESTS,
            "too_many_attempts",
        ));
    }
    let id = create_link(&**db, user, Some(&body.public_key)).await?;
    Ok((
        StatusCode::CREATED,
        Json(json!({ "id": id, "expiresIn": LINK_TTL_MS / 1000 })),
    )
        .into_response())
}

/// GET /api/links/:id/key: the unlocked device fetches the new device's key, to check it against
/// the QR code's hash.
pub(super) async fn key(
    State(state): State<AppRef>,
    caller: Caller,
    Path(id): Path<String>,
) -> Result<Response, ApiError> {
    let id = link_id(&id)?;
    let db = state.pool.get().await?;
    let link = find(&**db, id, caller.session.user.id).await?;
    match link {
        Some(Link {
            key: Some(key),
            sealed: None,
        }) => Ok(no_store(Json(json!({ "publicKey": key })).into_response())),
        _ => Err(not_found()),
    }
}

/// GET /api/links/:id: the new device asks until the key is there; it gets it once, with the
/// user's identity public key to check it against.
pub(super) async fn state(
    State(state): State<AppRef>,
    caller: Caller,
    Path(id): Path<String>,
) -> Result<Response, ApiError> {
    let id = link_id(&id)?;
    let user = caller.session.user.id;
    let db = state.pool.get().await?;
    let Some(link) = find(&**db, id, user).await? else {
        return Err(not_found());
    };
    let Some(sealed) = link.sealed else {
        return Ok(no_store(Json(json!({ "sealed": null })).into_response()));
    };
    // Once: of two concurrent fetches, only the one that deletes it gets the key.
    let gone = db
        .execute(
            "delete from handshakes where kind = 'link' and id = $1 and data ? 'sealed'",
            &[&id],
        )
        .await?;
    if gone == 0 {
        return Err(not_found());
    }
    let identity: Option<String> = db
        .query_opt(
            "select public_key from user_keys where user_id = $1",
            &[&user],
        )
        .await?
        .map(|r| r.try_get("public_key"))
        .transpose()?;
    Ok(no_store(
        Json(json!({ "sealed": sealed, "identity": identity })).into_response(),
    ))
}

/// `{ sealed: DeviceLinkSealedSchema }`
#[derive(Deserialize)]
pub(super) struct SealedBody {
    sealed: String,
}

/// PUT /api/links/:id: the unlocked device hands over the sealed key (once).
pub(super) async fn put(
    State(state): State<AppRef>,
    caller: Caller,
    Path(id): Path<String>,
    JsonBody(body): JsonBody<SealedBody>,
) -> Result<Response, ApiError> {
    let id = link_id(&id)?;
    if body.sealed.len() > MAX_SEALED || !checks::base64(&body.sealed) {
        return Err(ApiError::Invalid("sealed: Invalid base64".into()));
    }
    let db = state.pool.get().await?;
    if find(&**db, id, caller.session.user.id).await?.is_none() {
        return Err(not_found());
    }
    let set = db
        .execute(
            "update handshakes
             set data = coalesce(data, '{}'::jsonb) || $2
             where kind = 'link' and id = $1 and not coalesce(data ? 'sealed', false)",
            &[&id, &PgJson(json!({ "sealed": body.sealed }))],
        )
        .await?;
    if set == 0 {
        return Err(ApiError::refused(StatusCode::CONFLICT, "conflict"));
    }
    Ok(no_content())
}

/// DELETE /api/links/:id
pub(super) async fn delete(
    State(state): State<AppRef>,
    caller: Caller,
    Path(id): Path<String>,
) -> Result<Response, ApiError> {
    let id = link_id(&id)?;
    let db = state.pool.get().await?;
    db.execute(
        "delete from handshakes where kind = 'link' and id = $1 and user_id = $2",
        &[&id, &caller.session.user.id],
    )
    .await?;
    Ok(no_content())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn link_ids() {
        assert!(link_id("abcdefghijklmnopqrst_-").is_ok());
        assert!(link_id("abcdefghijklmnopqrst_").is_err());
        assert!(link_id("abcdefghijklmnopqrst_+").is_err());
    }
}
