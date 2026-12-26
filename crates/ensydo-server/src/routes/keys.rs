//! The key blob, the session-bound local key and the user's sessions: routes/keys.ts, with the
//! helpers of auth.ts they use (`setLocalKey`, `getLocalKey`, `listSessions`, `revokeSession`,
//! `revokeOtherSessions`, `loginKdfOf`).

use aes_gcm::aead::{Aead, KeyInit};
use aes_gcm::{Aes256Gcm, Nonce};
use axum::Json;
use axum::extract::{Path, State};
use axum::response::{IntoResponse, Response};
use base64ct::{Base64, Encoding};
use ensydo_kernel::keys::{LOGIN_KDF, kdf_in_schema, login_slot_kdf, same_kdf};
use ensydo_types::keys::{KdfParams, LoginSlot, PassphraseSlot, RecoverySlot, UnlockSlot};
use http::{HeaderValue, StatusCode, header};
use serde::Deserialize;
use serde_json::{Value, json};
use sha2::{Digest, Sha256};
use tokio_postgres::GenericClient;
use uuid::Uuid;
use zeroize::Zeroizing;

use super::schema::{js_len, object};
use crate::auth::hash_token;
use crate::error::ApiError;
use crate::http::{Api, AppRef, BuildError, Caller, JsonBody, no_content};
use crate::logins;

/// `bodyLimit({ maxSize: 16 * 1024 })` of PUT /api/keys.
const KEYS_BODY_LIMIT: usize = 16 * 1024;
/// `bodyLimit({ maxSize: 1024 })` of PUT /api/session/key.
const SESSION_KEY_BODY_LIMIT: usize = 1024;

/// keys.ts' routes (`keyRoutes`).
///
/// # Errors
/// A route without a policy.
pub(super) fn routes(api: Api) -> Result<Api, BuildError> {
    api.route("GET /api/keys", get_keys)?
        .route_with_limit("PUT /api/keys", KEYS_BODY_LIMIT, put_keys)?
        .route("GET /api/session/key", get_session_key)?
        .route_with_limit(
            "PUT /api/session/key",
            SESSION_KEY_BODY_LIMIT,
            put_session_key,
        )?
        .route("GET /api/session/recent", session_recent)?
        .route("GET /api/sessions", list_sessions)?
        .route("DELETE /api/sessions", revoke_other_sessions)?
        .route("DELETE /api/sessions/:id", revoke_session)
}

const IV_BYTES: usize = 12;
const TAG_BYTES: usize = 16;

fn invalid(what: &str) -> ApiError {
    ApiError::Invalid(format!("{what}: Invalid"))
}

/// valibot's `v.base64()`: `/^(?:[\da-z+/]{4})*(?:[\da-z+/]{2}==|[\da-z+/]{3}=)?$/iu` (with `i`
/// and `u`, `ſ` and the Kelvin sign match `s` and `k` too).
fn is_base64(s: &str) -> bool {
    let chars: Vec<char> = s.chars().collect();
    let pad = chars.iter().rev().take_while(|c| **c == '=').count();
    let alphabet =
        |c: &char| c.is_ascii_alphanumeric() || matches!(c, '+' | '/' | '\u{17f}' | '\u{212a}');
    chars.len().is_multiple_of(4) && pad <= 2 && chars.iter().take(chars.len() - pad).all(alphabet)
}

/// `B64(max)`: `v.pipe(v.string(), v.maxLength(max), v.base64())`.
fn b64(value: &str, max: usize) -> bool {
    js_len(value) <= max && is_base64(value)
}

fn passphrase_ok(slot: &PassphraseSlot) -> bool {
    kdf_in_schema(&slot.kdf)
        && b64(&slot.salt, 256)
        && b64(&slot.nonce, 256)
        && b64(&slot.ciphertext, 1024)
}

fn login_ok(slot: &LoginSlot) -> bool {
    slot.kdf.as_ref().is_none_or(kdf_in_schema)
        && b64(&slot.nonce, 256)
        && b64(&slot.ciphertext, 1024)
}

fn recovery_ok(slot: &RecoverySlot) -> bool {
    b64(&slot.nonce, 256) && b64(&slot.ciphertext, 1024)
}

/// `v.union([PassphraseSlotSchema, LoginSlotSchema])`: the first that takes it, as valibot
/// tries them (an object that fails the passphrase schema may still be a login slot).
fn unlock_slot(value: &Value) -> Option<UnlockSlot> {
    // Both are `v.object`s, their `kdf` too: serde would take arrays for them.
    if !value.is_object() || value.get("kdf").is_some_and(|kdf| !kdf.is_object()) {
        return None;
    }
    if let Ok(slot) = PassphraseSlot::deserialize(value)
        && passphrase_ok(&slot)
    {
        return Some(UnlockSlot::Passphrase(slot));
    }
    LoginSlot::deserialize(value)
        .ok()
        .filter(login_ok)
        .map(UnlockSlot::Login)
}

/// `PutKeysSchema` as the body comes, before the slot union is picked.
#[derive(Deserialize)]
pub(super) struct PutKeysBody {
    #[serde(deserialize_with = "object")]
    pub(super) blob: BlobBody,
    pub(super) rev: u64,
}

#[derive(Deserialize)]
pub(super) struct BlobBody {
    v: ensydo_types::js::Num<2>,
    passphrase: Value,
    #[serde(deserialize_with = "object")]
    recovery: RecoverySlot,
}

/// `PutKeysSchema`'s output: the blob as valibot hands it on (unknown keys dropped), or a 400.
pub(super) fn put_keys_blob(body: BlobBody) -> Result<ensydo_types::keys::KeyBlob, ApiError> {
    let passphrase = unlock_slot(&body.passphrase).ok_or_else(|| invalid("blob.passphrase"))?;
    let recovery = body.recovery;
    if !recovery_ok(&recovery) {
        return Err(invalid("blob.recovery"));
    }
    Ok(ensydo_types::keys::KeyBlob {
        v: body.v,
        passphrase,
        recovery,
    })
}

/// What a user's login keys are derived with (`LOGIN_KDF` for accounts without a password too):
/// `loginKdfOf`.
async fn login_kdf_of(db: &impl GenericClient, user: Uuid) -> Result<KdfParams, ApiError> {
    let stored: Option<Value> = db
        .query_opt("select login_kdf from users where id = $1", &[&user])
        .await?
        .map(|row| row.try_get::<_, Option<Value>>("login_kdf"))
        .transpose()?
        .flatten();
    Ok(stored
        .and_then(|v| KdfParams::deserialize(v).ok())
        .unwrap_or(LOGIN_KDF))
}

/// GET /api/keys: the stored blob and its rev, 404 without one.
async fn get_keys(State(state): State<AppRef>, caller: Caller) -> Result<Response, ApiError> {
    let db = state.pool.get().await?;
    let row = db
        .query_opt(
            "select blob, rev from key_blobs where user_id = $1",
            &[&caller.session.user.id],
        )
        .await?;
    let Some(row) = row else {
        return Ok(not_found());
    };
    let blob: Value = row.try_get("blob")?;
    let rev: i32 = row.try_get("rev")?;
    Ok(Json(json!({ "blob": blob, "rev": rev })).into_response())
}

fn not_found() -> Response {
    crate::error::error_json(StatusCode::NOT_FOUND, "not_found")
}

/// PUT /api/keys: rev 0 creates the blob; otherwise the client must have seen the current one,
/// so two devices can't silently overwrite each other's passphrase change.
async fn put_keys(
    State(state): State<AppRef>,
    caller: Caller,
    JsonBody(body): JsonBody<PutKeysBody>,
) -> Result<Response, ApiError> {
    let rev = body.rev;
    let mut blob = put_keys_blob(body.blob)?;
    let session = &caller.session;
    let user = session.user.id;
    // Replacing the blob can lock the user out of their recovery key, so the session must have
    // proven its user just now; creating the first one (rev 0) is part of signing up.
    if rev != 0 && !session.recently_authed {
        return Err(ApiError::refused(StatusCode::FORBIDDEN, "reauth_required"));
    }
    let mut db = state.pool.get().await?;
    let tx = tokio_postgres::Client::transaction(&mut db).await?;
    logins::hold_session(&tx, user, session.id).await?;
    // Set up elsewhere meanwhile comes first: that app then asks for what opens those keys.
    if rev == 0
        && tx
            .query_opt("select 1 from key_blobs where user_id = $1", &[&user])
            .await?
            .is_some()
    {
        return Err(ApiError::refused(StatusCode::CONFLICT, "conflict"));
    }
    if rev != 0 || matches!(blob.passphrase, UnlockSlot::Login(_)) {
        logins::hold_sign_in(&tx, session.id, rev == 0).await?;
    }
    if let UnlockSlot::Login(slot) = &blob.passphrase {
        // A login slot is only on the account's login parameters: on others the password
        // wouldn't open it at the next login. An older app sends the stored slot back without
        // its `kdf` (it doesn't know it): the same slot, kept as it was. Anything else (that app
        // wrapping it again with 64 MiB keys) is refused.
        let want = login_kdf_of(&tx, user).await?;
        if !same_kdf(&login_slot_kdf(slot), &want) {
            let stored = tx
                .query_opt("select blob from key_blobs where user_id = $1", &[&user])
                .await?
                .map(|row| row.try_get::<_, Value>("blob"))
                .transpose()?;
            let stored = stored.as_ref().and_then(|b| b.get("passphrase"));
            let same_slot = slot.kdf.is_none()
                && stored.is_some_and(|s| {
                    s.get("login").is_some()
                        && s.get("nonce").and_then(Value::as_str) == Some(slot.nonce.as_str())
                        && s.get("ciphertext").and_then(Value::as_str)
                            == Some(slot.ciphertext.as_str())
                });
            if !same_slot {
                return Err(ApiError::refused(StatusCode::CONFLICT, "login_kdf"));
            }
            let mut kept = slot.clone();
            kept.kdf = Some(want);
            blob.passphrase = UnlockSlot::Login(kept);
        }
    }
    let blob = serde_json::to_value(&blob).map_err(|e| ApiError::Internal(e.to_string()))?;
    let row = if rev == 0 {
        tx.query_opt(
            "insert into key_blobs (user_id, blob) values ($1, $2)
             on conflict (user_id) do nothing returning rev",
            &[&user, &blob],
        )
        .await?
    } else {
        // Past an int's range it can't match the column: a conflict, as in TS.
        let Ok(rev) = i32::try_from(rev) else {
            return Err(ApiError::refused(StatusCode::CONFLICT, "conflict"));
        };
        tx.query_opt(
            "update key_blobs set blob = $2, rev = rev + 1, updated_at = now()
             where user_id = $1 and rev = $3 returning rev",
            &[&user, &blob, &rev],
        )
        .await?
    };
    let Some(row) = row else {
        return Err(ApiError::refused(StatusCode::CONFLICT, "conflict"));
    };
    let rev: i32 = row.try_get("rev")?;
    tx.commit().await?;
    Ok(Json(json!({ "rev": rev })).into_response())
}

/// The key a session's local key is sealed with: SHA-256 of a label and the token, which only
/// reaches the server with the request (the database has its hash), so a dump alone doesn't
/// reveal local keys (auth.ts `tokenKey`).
fn token_key(token: &str) -> Zeroizing<[u8; 32]> {
    let mut hash = Sha256::new();
    hash.update(b"ensydo session local key\0");
    hash.update(token.as_bytes());
    Zeroizing::new(hash.finalize().into())
}

/// `setLocalKey`: IV, ciphertext, tag (AES-256-GCM), on the token's session.
async fn set_local_key(db: &impl GenericClient, token: &str, key: &[u8]) -> Result<(), ApiError> {
    let iv: [u8; IV_BYTES] = crate::random::bytes();
    let cipher = Aes256Gcm::new_from_slice(token_key(token).as_ref())
        .map_err(|_| ApiError::Internal("local key: bad key".into()))?;
    let sealed = cipher
        .encrypt(&Nonce::from(iv), key)
        .map_err(|_| ApiError::Internal("local key: can't seal".into()))?;
    let mut out = Vec::with_capacity(IV_BYTES + sealed.len());
    out.extend_from_slice(&iv);
    out.extend_from_slice(&sealed);
    db.execute(
        "update sessions set local_key = $1 where token_hash = $2",
        &[&out, &hash_token(token)],
    )
    .await?;
    Ok(())
}

/// `getLocalKey`: none when the session has none or it doesn't open.
async fn get_local_key(
    db: &impl GenericClient,
    token: &str,
) -> Result<Option<Zeroizing<Vec<u8>>>, ApiError> {
    let sealed: Option<Vec<u8>> = db
        .query_opt(
            "select local_key from sessions where token_hash = $1 and expires_at > now()",
            &[&hash_token(token)],
        )
        .await?
        .map(|row| row.try_get::<_, Option<Vec<u8>>>("local_key"))
        .transpose()?
        .flatten();
    let Some(sealed) = sealed else {
        return Ok(None);
    };
    if sealed.len() < IV_BYTES + TAG_BYTES {
        return Ok(None);
    }
    let (iv, body) = sealed.split_at(IV_BYTES);
    let Ok(iv) = <[u8; IV_BYTES]>::try_from(iv) else {
        return Ok(None);
    };
    let cipher = Aes256Gcm::new_from_slice(token_key(token).as_ref())
        .map_err(|_| ApiError::Internal("local key: bad key".into()))?;
    Ok(cipher
        .decrypt(&Nonce::from(iv), body)
        .ok()
        .map(Zeroizing::new))
}

/// GET /api/session/key: the local key that decrypts the master key stored on this device.
async fn get_session_key(
    State(state): State<AppRef>,
    caller: Caller,
) -> Result<Response, ApiError> {
    let db = state.pool.get().await?;
    let mut res = match get_local_key(&**db, &caller.token).await? {
        None => not_found(),
        Some(key) => Json(json!({ "key": Base64::encode_string(&key) })).into_response(),
    };
    res.headers_mut()
        .insert(header::CACHE_CONTROL, HeaderValue::from_static("no-store"));
    Ok(res)
}

/// `SessionKeySchema`
#[derive(Deserialize)]
struct SessionKeyBody {
    key: String,
}

/// `/^[A-Za-z0-9+/]{43}=$/`: 32 bytes, base64.
fn session_key_shape(key: &str) -> bool {
    key.len() == 44
        && key.ends_with('=')
        && key
            .bytes()
            .take(43)
            .all(|b| b.is_ascii_alphanumeric() || b == b'+' || b == b'/')
}

/// PUT /api/session/key
async fn put_session_key(
    State(state): State<AppRef>,
    caller: Caller,
    JsonBody(body): JsonBody<SessionKeyBody>,
) -> Result<Response, ApiError> {
    if !session_key_shape(&body.key) {
        return Err(ApiError::Invalid("key: Invalid format".into()));
    }
    // `Buffer.from(…, 'base64')`: 43 characters and a pad are 32 bytes, whatever the last
    // character's spare bits (Node ignores them; a strict decoder wouldn't).
    let key = Zeroizing::new(lenient_base64(&body.key));
    let db = state.pool.get().await?;
    set_local_key(&**db, &caller.token, &key).await?;
    Ok(no_content())
}

/// Base64 decoded as Node does: padding optional, the last character's unused bits ignored.
/// Only called on what [`session_key_shape`] let through.
fn lenient_base64(text: &str) -> Vec<u8> {
    let value = |b: u8| match b {
        b'A'..=b'Z' => Some(b - b'A'),
        b'a'..=b'z' => Some(b - b'a' + 26),
        b'0'..=b'9' => Some(b - b'0' + 52),
        b'+' | b'-' => Some(62),
        b'/' | b'_' => Some(63),
        _ => None,
    };
    let mut out = Vec::with_capacity(text.len() * 3 / 4);
    let (mut acc, mut bits) = (0u32, 0u32);
    for b in text.bytes().filter_map(value) {
        acc = (acc << 6) | u32::from(b);
        bits += 6;
        if bits >= 8 {
            bits -= 8;
            out.push(u8::try_from((acc >> bits) & 0xff).unwrap_or(0));
        }
    }
    out
}

/// GET /api/session/recent: the gate (`requireRecentAuth`) answers; through it, 204.
async fn session_recent() -> Response {
    no_content()
}

/// GET /api/sessions: `listSessions`, newest use first.
async fn list_sessions(State(state): State<AppRef>, caller: Caller) -> Result<Response, ApiError> {
    let db = state.pool.get().await?;
    let rows = db
        .query(
            &format!(
                "select id, {created} as created_at, {seen} as last_seen_at, user_agent, api_key_id
                 from sessions where user_id = $1 and expires_at > now() order by last_seen_at desc",
                created = iso("created_at"),
                seen = iso("last_seen_at"),
            ),
            &[&caller.session.user.id],
        )
        .await?;
    let current = caller.session.id;
    let list = rows
        .iter()
        .map(|r| {
            let id: Uuid = r.try_get("id")?;
            Ok(json!({
                "id": id.to_string(),
                "createdAt": r.try_get::<_, String>("created_at")?,
                "lastSeenAt": r.try_get::<_, String>("last_seen_at")?,
                "userAgent": r.try_get::<_, Option<String>>("user_agent")?,
                "current": id == current,
                "apiKeyId": r.try_get::<_, Option<Uuid>>("api_key_id")?.map(|k| k.to_string()),
            }))
        })
        .collect::<Result<Vec<_>, ApiError>>()?;
    Ok(Json(Value::Array(list)).into_response())
}

/// A timestamp column as `Date#toISOString` writes it (UTC, milliseconds).
fn iso(column: &str) -> String {
    format!("to_char({column} at time zone 'UTC', 'YYYY-MM-DD\"T\"HH24:MI:SS.MS\"Z\"')")
}

/// DELETE /api/sessions: Settings › "Log out all other devices". Every session but this one;
/// API keys' and agents' stay (they have their own lists). Says how many ended.
async fn revoke_other_sessions(
    State(state): State<AppRef>,
    caller: Caller,
) -> Result<Response, ApiError> {
    let mut db = state.pool.get().await?;
    let tx = tokio_postgres::Client::transaction(&mut db).await?;
    // The user's row first, as every change to several of their sessions does (no deadlock).
    logins::hold_session(&tx, caller.session.user.id, caller.session.id).await?;
    let ended = tx
        .execute(
            "delete from sessions where user_id = $1 and id <> $2 and api_key_id is null",
            &[&caller.session.user.id, &caller.session.id],
        )
        .await?;
    tx.commit().await?;
    Ok(Json(json!({ "ended": ended })).into_response())
}

/// DELETE /api/sessions/:id: one of the user's sessions; its local key goes with it.
async fn revoke_session(
    State(state): State<AppRef>,
    caller: Caller,
    Path(id): Path<String>,
) -> Result<Response, ApiError> {
    let id = uuid_param(&id)?;
    let db = state.pool.get().await?;
    let ended = db
        .execute(
            "delete from sessions where id = $1 and user_id = $2",
            &[&id, &caller.session.user.id],
        )
        .await?;
    Ok(if ended > 0 { no_content() } else { not_found() })
}

/// `UuidSchema` on a path parameter: valibot's `v.uuid()` (any version, either case), lowered.
pub(super) fn uuid_param(value: &str) -> Result<Uuid, ApiError> {
    if !is_uuid(value) {
        return Err(ApiError::Invalid("id: Invalid UUID".into()));
    }
    Uuid::parse_str(value).map_err(|_| ApiError::Invalid("id: Invalid UUID".into()))
}

/// valibot's `UUID_REGEX`: `/^[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}$/iu`.
#[must_use]
pub(super) fn is_uuid(value: &str) -> bool {
    let b = value.as_bytes();
    b.len() == 36
        && b.iter().enumerate().all(|(i, c)| match i {
            8 | 13 | 18 | 23 => *c == b'-',
            _ => c.is_ascii_hexdigit(),
        })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn base64_as_valibot() {
        for ok in ["", "bm9uY2U=", "Y2lwaGVydGV4dA==", "eHg=", "abcd"] {
            assert!(is_base64(ok), "{ok}");
        }
        for bad in ["a", "abc", "a===", "====", "ab*=", "ab=c"] {
            assert!(!is_base64(bad), "{bad}");
        }
    }

    #[test]
    fn session_keys() {
        let key = Base64::encode_string(&[7u8; 32]);
        assert!(session_key_shape(&key));
        assert_eq!(lenient_base64(&key), vec![7u8; 32]);
        assert!(!session_key_shape("short"));
        assert!(!session_key_shape(&Base64::encode_string(&[7u8; 33])));
        assert!(!session_key_shape(&"*".repeat(44)));
        // Node ignores the last character's spare bits.
        let mut loose = key.clone();
        loose.replace_range(42..43, "B");
        assert_eq!(lenient_base64(&loose).len(), 32);
    }

    #[test]
    fn slots_as_the_union_picks_them() {
        let pass = json!({
            "kdf": { "alg": "argon2id13", "opslimit": 3, "memlimit": 67_108_864 },
            "salt": "c2FsdA==", "nonce": "bm9uY2U=", "ciphertext": "Y2lwaA==",
        });
        assert!(matches!(
            unlock_slot(&pass),
            Some(UnlockSlot::Passphrase(_))
        ));
        let mut big = pass.clone();
        big["kdf"]["memlimit"] = json!(2u64 * 1024 * 1024 * 1024);
        assert!(unlock_slot(&big).is_none());
        let mut ops = pass.clone();
        ops["kdf"]["opslimit"] = json!(100_000);
        assert!(unlock_slot(&ops).is_none());
        // Not a passphrase slot (its salt is too long), but a login slot.
        let mut both = pass;
        both["salt"] = json!("a".repeat(400));
        both["login"] = json!(true);
        assert!(matches!(unlock_slot(&both), Some(UnlockSlot::Login(_))));
    }

    /// valibot's `v.object`s refuse arrays, which serde would read as the fields in order.
    #[test]
    fn slots_and_the_blob_are_objects() {
        let kdf = json!({ "alg": "argon2id13", "opslimit": 3, "memlimit": 67_108_864 });
        let pass = json!([kdf, "c2FsdA==", "bm9uY2U=", "Y2lwaA=="]);
        assert!(unlock_slot(&pass).is_none());
        let kdf_list = json!({
            "kdf": ["argon2id13", 3, 67_108_864],
            "salt": "c2FsdA==", "nonce": "bm9uY2U=", "ciphertext": "Y2lwaA==",
        });
        assert!(unlock_slot(&kdf_list).is_none());
        let slot = json!({ "nonce": "bm9uY2U=", "ciphertext": "Y2lwaA==" });
        let body =
            |blob: Value| serde_json::from_value::<PutKeysBody>(json!({ "blob": blob, "rev": 0 }));
        assert!(body(json!({ "v": 2, "passphrase": {}, "recovery": slot })).is_ok());
        assert!(body(json!([2, {}, slot])).is_err());
        assert!(
            body(json!({ "v": 2, "passphrase": {}, "recovery": ["bm9uY2U=", "Y2lwaA=="] }))
                .is_err()
        );
    }

    #[test]
    fn uuids() {
        assert!(is_uuid("0190a6f2-7b7c-7cc2-8f6e-3a1b2c3d4e5f"));
        assert!(is_uuid("0190A6F2-7B7C-7CC2-8F6E-3A1B2C3D4E5F"));
        assert!(!is_uuid("0190a6f2-7b7c-7cc2-8f6e-3a1b2c3d4e5"));
        assert!(!is_uuid("0190a6f2x7b7c-7cc2-8f6e-3a1b2c3d4e5f"));
    }
}
