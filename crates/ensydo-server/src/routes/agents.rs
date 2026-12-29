//! A person's agents and pairing them: `routes/agents.ts` with `src/agents.ts`.
//!
//! The owner's client opens a code with the agent's master key sealed under the code's key, and
//! `auth`, the code's other key; the agent's machine redeems `auth` once for a session and the
//! sealed key. The server keeps only the SHA-256 of `auth`, in `handshakes` (kind `pairing`, 10
//! minutes), so the agent may redeem it on another server instance. Making an agent or a code
//! needs a fresh sign-in (the policy's `recent`). Redeeming a code emails the owner
//! (`auth::sign_in_added`).

use axum::Json;
use axum::extract::State;
use axum::response::{IntoResponse, Response};
use http::{HeaderValue, StatusCode, header};
use serde::Deserialize;
use serde_json::{Value, json};
use sha2::{Digest, Sha256};
use uuid::Uuid;

use super::auth::sign_in_added;
use super::changes;
use super::params::Ids;
use crate::accounts::forget_key_version;
use crate::auth::create_session;
use crate::error::ApiError;
use crate::http::{AppRef, Caller, ClientInfo, JsonBody, no_content};
use crate::limits::SharedLimiter;
use crate::logins;
use crate::mail::Added;

/// Agents per person at most: agents.ts `MAX_AGENTS`.
pub const MAX_AGENTS: i64 = 10;
/// How long a pairing code stays open: `PAIRING_TTL_MS`.
const PAIRING_TTL_MS: i64 = 10 * 60_000;
/// Redeeming codes (and logging in with API keys), per client address: 30 in 15 minutes.
const ATTEMPTS: i32 = 30;
const ATTEMPTS_WINDOW_MS: i64 = 15 * 60_000;

/// `to_char` that gives what JS's `toISOString()` gives for a `timestamptz` (milliseconds, UTC).
pub(super) fn iso(column: &str) -> String {
    format!("to_char({column} at time zone 'UTC', 'YYYY-MM-DD\"T\"HH24:MI:SS.MS\"Z\"')")
}

/// `createHash('sha256').update(auth).digest('hex')`: how a pairing code's or an API key's
/// `auth` is kept.
#[must_use]
pub fn auth_hash(auth: &str) -> String {
    Sha256::digest(auth.as_bytes())
        .iter()
        .map(|b| format!("{b:02x}"))
        .collect()
}

fn refused(status: StatusCode, code: &'static str) -> ApiError {
    ApiError::refused(status, code)
}

pub(super) fn not_found() -> ApiError {
    refused(StatusCode::NOT_FOUND, "not_found")
}

fn invalid(what: &str) -> ApiError {
    ApiError::Invalid(format!("{what}: Invalid format"))
}

/// A JSON answer with `cache-control: no-store` set by the route itself (`c.header(…)`).
fn no_store_json(status: StatusCode, body: Value) -> Response {
    let mut res = (status, Json(body)).into_response();
    res.headers_mut()
        .insert(header::CACHE_CONTROL, HeaderValue::from_static("no-store"));
    res
}

/// The body schemas these routes and the API keys' share (@ensydo/kernel's protocol).
pub(super) mod schema {
    use serde::{Deserialize, Serialize};

    use super::invalid;
    use crate::error::ApiError;
    use crate::routes::checks::base64;
    use crate::routes::schema::js_len;

    /// `B64(max)`: `v.pipe(v.string(), v.maxLength(max), v.base64())`.
    pub fn b64(value: &str, max: usize, what: &str) -> Result<(), ApiError> {
        if js_len(value) > max || !base64(value) {
            return Err(invalid(what));
        }
        Ok(())
    }

    /// `/^[A-Za-z0-9+/]{n}(=|==)$/`: a fixed-length base64 key with its padding.
    fn padded(value: &str, chars: usize, pad: &str) -> bool {
        value.len() == chars + pad.len()
            && value.ends_with(pad)
            && value
                .bytes()
                .take(chars)
                .all(|c| c.is_ascii_alphanumeric() || c == b'+' || c == b'/')
    }

    /// `PairingAuthSchema` (32 bytes, base64) and `PublicKeySchema` (an X25519 key): both
    /// `/^[A-Za-z0-9+/]{43}=$/`.
    pub fn key32(value: &str, what: &str) -> Result<(), ApiError> {
        if padded(value, 43, "=") {
            Ok(())
        } else {
            Err(invalid(what))
        }
    }

    /// `KemPublicKeySchema`: `/^[A-Za-z0-9+/]{1622}==$/` (an X-Wing public key).
    pub fn kem_key(value: &str) -> Result<(), ApiError> {
        if padded(value, 1622, "==") {
            Ok(())
        } else {
            Err(invalid("kemPublicKey"))
        }
    }

    /// `{ nonce, ciphertext }`: `PairingSealedSchema` (64, 4096) and `ApiKeyNameSchema` (64, 1024).
    #[derive(Debug, Clone, Deserialize, Serialize)]
    #[serde(try_from = "serde_json::Map<String, serde_json::Value>")]
    pub struct Sealed {
        /// base64
        pub nonce: String,
        /// base64
        pub ciphertext: String,
    }

    /// Only from an object, as `v.object` reads it: serde would take `[nonce, ciphertext]` too.
    impl TryFrom<serde_json::Map<String, serde_json::Value>> for Sealed {
        type Error = String;

        fn try_from(mut map: serde_json::Map<String, serde_json::Value>) -> Result<Self, String> {
            let mut part = |key: &str| match map.remove(key) {
                Some(serde_json::Value::String(s)) => Ok(s),
                _ => Err(format!("{key}: expected a string")),
            };
            Ok(Self {
                nonce: part("nonce")?,
                ciphertext: part("ciphertext")?,
            })
        }
    }

    impl Sealed {
        /// Checks both parts' length and alphabet.
        pub fn check(&self, ciphertext_max: usize, what: &str) -> Result<(), ApiError> {
            b64(&self.nonce, 64, what)?;
            b64(&self.ciphertext, ciphertext_max, what)
        }

        /// As valibot's output: only the two keys, in this order.
        pub fn json(&self) -> serde_json::Value {
            serde_json::json!({ "nonce": self.nonce, "ciphertext": self.ciphertext })
        }
    }

    #[cfg(test)]
    mod tests {
        use super::*;

        #[test]
        fn keys_have_their_length_and_padding() {
            let k = format!("{}=", "a".repeat(43));
            assert!(key32(&k, "auth").is_ok());
            assert!(key32(&format!("{}=", "a".repeat(42)), "auth").is_err());
            assert!(key32(&format!("{}-=", "a".repeat(42)), "auth").is_err());
            assert!(key32(&"a".repeat(44), "auth").is_err());
            assert!(kem_key(&format!("{}==", "A".repeat(1622))).is_ok());
            assert!(kem_key(&format!("{}=", "A".repeat(1623))).is_err());
        }

        #[test]
        fn sealed_only_from_an_object() {
            let from = |v| serde_json::from_value::<Sealed>(v);
            let sealed = from(serde_json::json!({ "ciphertext": "AAAA", "nonce": "AA==", "x": 1 }));
            assert!(sealed.is_ok_and(
                |s| s.json() == serde_json::json!({ "nonce": "AA==", "ciphertext": "AAAA" })
            ));
            assert!(from(serde_json::json!(["AA==", "AAAA"])).is_err());
            assert!(from(serde_json::json!({ "nonce": "AA==" })).is_err());
            assert!(from(serde_json::json!({ "nonce": 1, "ciphertext": "AAAA" })).is_err());
        }
    }
}

/// Whether `agent` is an agent of `owner`'s (agents.ts `isAgentOf`).
pub(super) async fn is_agent_of(
    db: &tokio_postgres::Client,
    agent: Uuid,
    owner: Uuid,
) -> Result<bool, ApiError> {
    Ok(db
        .query_opt(
            "select 1 from users where id = $1 and owner_id = $2",
            &[&agent, &owner],
        )
        .await?
        .is_some())
}

async fn drop_pairings(db: &tokio_postgres::Client, agent: Uuid) -> Result<(), ApiError> {
    db.execute(
        "delete from handshakes where kind = 'pairing' and agent_id = $1",
        &[&agent],
    )
    .await?;
    Ok(())
}

/// GET /api/agents: the person's agents, where each is paired (its sessions) and whether a
/// pairing code is open: `listAgents`.
pub(super) async fn list(
    State(state): State<AppRef>,
    caller: Caller,
) -> Result<Response, ApiError> {
    let owner = caller.session.user.id;
    let db = state.pool.get().await?;
    let sql = format!(
        "select u.id, k.public_key, {created} as created_at, u.feedback_drafts,
           coalesce((
             select json_agg(json_build_object('id', s.id, 'createdAt', {s_created},
               'lastSeenAt', {s_seen}, 'userAgent', s.user_agent) order by s.last_seen_at desc)
             from sessions s where s.user_id = u.id and s.expires_at > now()
           ), '[]'::json) as sessions,
           (select {expires} from handshakes h
             where h.kind = 'pairing' and h.user_id = $1 and h.agent_id = u.id
               and h.expires_at > now()
             order by h.expires_at desc limit 1) as pairing_expires_at
         from users u join user_keys k on k.user_id = u.id
         where u.owner_id = $1 order by u.created_at",
        created = iso("u.created_at"),
        s_created = iso("s.created_at"),
        s_seen = iso("s.last_seen_at"),
        expires = iso("h.expires_at"),
    );
    let rows = db.query(&sql, &[&owner]).await?;
    let agents = rows
        .iter()
        .map(|r| -> Result<Value, ApiError> {
            Ok(json!({
                "id": r.try_get::<_, Uuid>("id")?.to_string(),
                "publicKey": r.try_get::<_, String>("public_key")?,
                "createdAt": r.try_get::<_, String>("created_at")?,
                "feedbackDrafts": r.try_get::<_, bool>("feedback_drafts")?,
                "sessions": r.try_get::<_, Value>("sessions")?,
                "pairingExpiresAt": r.try_get::<_, Option<String>>("pairing_expires_at")?,
            }))
        })
        .collect::<Result<Vec<_>, _>>()?;
    Ok(no_store_json(StatusCode::OK, json!({ "agents": agents })))
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub(super) struct CreateBody {
    public_key: String,
    kem_public_key: String,
}

/// POST /api/agents: makes an agent with its identity public keys (X25519 and X-Wing), its user
/// row and personal space: `createAgent`. 409 `too_many_agents` past [`MAX_AGENTS`].
pub(super) async fn create(
    State(state): State<AppRef>,
    caller: Caller,
    JsonBody(body): JsonBody<CreateBody>,
) -> Result<Response, ApiError> {
    schema::key32(&body.public_key, "publicKey")?;
    schema::kem_key(&body.kem_public_key)?;
    let owner = caller.session.user.id;
    let mut db = state.pool.get().await?;
    let tx = db.transaction().await?;
    // Also one at a time per owner, so two requests at once can't both pass the limit.
    logins::hold_session(&*tx, owner, caller.session.id).await?;
    let n: i64 = tx
        .query_one(
            "select count(*) as n from users where owner_id = $1",
            &[&owner],
        )
        .await?
        .try_get("n")?;
    if n >= MAX_AGENTS {
        return Err(refused(StatusCode::CONFLICT, "too_many_agents"));
    }
    let id: Uuid = tx
        .query_one(
            "insert into users (owner_id, email_verified) values ($1, false) returning id",
            &[&owner],
        )
        .await?
        .try_get("id")?;
    tx.execute(
        "insert into spaces (id, kind) values ($1, 'personal')",
        &[&id],
    )
    .await?;
    tx.execute(
        "insert into space_members (space_id, user_id, role) values ($1, $1, 'owner')",
        &[&id],
    )
    .await?;
    tx.execute(
        "insert into user_keys (user_id, public_key, kem_public_key, kem_at)
         values ($1, $2, $3, now())",
        &[&id, &body.public_key, &body.kem_public_key],
    )
    .await?;
    tx.commit().await?;
    Ok((StatusCode::CREATED, Json(json!({ "id": id.to_string() }))).into_response())
}

/// DELETE /api/agents/:id: the agent, its sessions, memberships and spaces; lists it owns pass
/// to its owner when they're a member, else go as an owner deletes a list: `deleteAgent`. The
/// owner's client takes it out of the lists it's in first; those it's still in then, or invited to,
/// are marked for a new key.
pub(super) async fn delete(
    State(state): State<AppRef>,
    caller: Caller,
    ids: Ids,
) -> Result<Response, ApiError> {
    let agent = ids.get("id")?;
    let owner = caller.session.user.id;
    let mut db = state.pool.get().await?;
    let tx = db.transaction().await?;
    // No key update: someone sharing with the agent locks their list first and this row after (its
    // foreign key), so they'd wait for each other.
    if tx
        .query_opt(
            "select 1 from users where id = $1 and owner_id = $2 for no key update",
            &[&agent, &owner],
        )
        .await?
        .is_none()
    {
        return Err(not_found());
    }
    let notify: Vec<Uuid> = tx
        .query(
            "select distinct m2.user_id from space_members m
             join space_members m2 on m2.space_id = m.space_id
             where m.user_id = $1 and m2.user_id <> $1",
            &[&agent],
        )
        .await?
        .iter()
        .map(|r| r.try_get("user_id"))
        .collect::<Result<_, _>>()?;
    let owned = tx
        .query(
            "select s.id, s.kind from spaces s join space_members m on m.space_id = s.id
             where m.user_id = $1 and m.role = 'owner' and s.deleted_at is null
             for update of s",
            &[&agent],
        )
        .await?;
    for s in &owned {
        let space: Uuid = s.try_get("id")?;
        let list = s.try_get::<_, String>("kind")? == "list";
        if list {
            // Under the lock, which removing a member takes too: the person can't leave it meanwhile.
            let promoted = tx
                .query(
                    "update space_members set role = 'owner'
                     where space_id = $1 and user_id = $2 returning user_id",
                    &[&space, &owner],
                )
                .await?;
            if !promoted.is_empty() {
                forget_key_version(&*tx, space).await?;
                continue;
            }
        }
        tx.execute("delete from records where space_id = $1", &[&space])
            .await?;
        tx.execute("delete from space_members where space_id = $1", &[&space])
            .await?;
        // Personal and profile spaces go; a list's row stays, so offline pushes can't recreate it.
        if list {
            tx.execute(
                "update spaces set deleted_at = now() where id = $1",
                &[&space],
            )
            .await?;
        } else {
            tx.execute("delete from spaces where id = $1", &[&space])
                .await?;
        }
    }
    // Lists it's still in or invited to, those just passed on included: whoever owns each makes a
    // new key.
    tx.execute(
        "update spaces set rekey_at = now()
         where kind = 'list' and deleted_at is null and id in (
           select space_id from space_members where user_id = $1
           union select space_id from space_shares where to_user = $1 and kind = 'invite')",
        &[&agent],
    )
    .await?;
    tx.execute("delete from users where id = $1", &[&agent])
        .await?;
    tx.commit().await?;
    drop_pairings(&db, agent).await?;
    drop(db);
    changes::notify(&state, &notify, Some(caller.session.id)).await;
    Ok(no_content())
}

/// Ends the agent's sessions, or only `session` (one machine): `signOutAgent`. False if it
/// isn't the owner's agent, or that session isn't the agent's.
async fn sign_out(
    state: &AppRef,
    owner: Uuid,
    agent: Uuid,
    session: Option<Uuid>,
) -> Result<Response, ApiError> {
    let db = state.pool.get().await?;
    if !is_agent_of(&db, agent, owner).await? {
        return Err(not_found());
    }
    match session {
        None => {
            // An open pairing code would sign it in again.
            drop_pairings(&db, agent).await?;
            // Its keys too (and their sessions with them), so no machine signs in again with one.
            db.execute("delete from api_keys where user_id = $1", &[&agent])
                .await?;
            db.execute("delete from sessions where user_id = $1", &[&agent])
                .await?;
        }
        Some(session) => {
            let gone = db
                .query(
                    "delete from sessions where user_id = $1 and id = $2 returning id",
                    &[&agent, &session],
                )
                .await?;
            if gone.is_empty() {
                return Err(not_found());
            }
        }
    }
    Ok(no_content())
}

/// DELETE /api/agents/:id/sessions: signs the agent out everywhere and revokes its keys; it
/// needs a new code or key to work again.
pub(super) async fn sign_out_all(
    State(state): State<AppRef>,
    caller: Caller,
    ids: Ids,
) -> Result<Response, ApiError> {
    sign_out(&state, caller.session.user.id, ids.get("id")?, None).await
}

/// DELETE /api/agents/:id/sessions/:session: signs the agent out on one machine.
pub(super) async fn sign_out_one(
    State(state): State<AppRef>,
    caller: Caller,
    ids: Ids,
) -> Result<Response, ApiError> {
    let (agent, session) = (ids.get("id")?, ids.get("session")?);
    sign_out(&state, caller.session.user.id, agent, Some(session)).await
}

#[derive(Deserialize)]
pub(super) struct FeedbackBody {
    on: bool,
}

/// PUT /api/agents/:id/feedback: an admin lets their agent read feedback and write reply drafts
/// (never send), or stops it. Servers that take feedback: `setAgentFeedback`.
pub(super) async fn feedback(
    State(state): State<AppRef>,
    caller: Caller,
    ids: Ids,
    JsonBody(body): JsonBody<FeedbackBody>,
) -> Result<Response, ApiError> {
    let agent = ids.get("id")?;
    let user = &caller.session.user;
    if !state.config.feedback || !user.admin {
        return Err(refused(StatusCode::FORBIDDEN, "not_admin"));
    }
    let db = state.pool.get().await?;
    let rows = db
        .query(
            "update users set feedback_drafts = $1 where id = $2 and owner_id = $3 returning id",
            &[&body.on, &agent, &user.id],
        )
        .await?;
    if rows.is_empty() {
        return Err(not_found());
    }
    Ok(no_content())
}

#[derive(Deserialize)]
pub(super) struct PairingBody {
    auth: String,
    sealed: schema::Sealed,
}

/// POST /api/agents/:id/pairing: opens a code for the agent (replaces an open one), for 10
/// minutes.
pub(super) async fn open_pairing(
    State(state): State<AppRef>,
    caller: Caller,
    ids: Ids,
    JsonBody(body): JsonBody<PairingBody>,
) -> Result<Response, ApiError> {
    let agent = ids.get("id")?;
    schema::key32(&body.auth, "auth")?;
    body.sealed.check(4096, "sealed")?;
    let owner = caller.session.user.id;
    let mut db = state.pool.get().await?;
    let tx = tokio_postgres::Client::transaction(&mut db).await?;
    logins::hold_session(&tx, owner, caller.session.id).await?;
    if !is_agent_of(tx.client(), agent, owner).await? {
        return Err(not_found());
    }
    tx.execute(
        "delete from handshakes where kind = 'pairing' and expires_at < now()",
        &[],
    )
    .await?;
    drop_pairings(tx.client(), agent).await?;
    let sql = format!(
        "insert into handshakes (kind, id, user_id, agent_id, data, expires_at)
         values ('pairing', $1, $2, $3, $4,
           now() + {PAIRING_TTL_MS} * interval '1 millisecond')
         returning {expires} as expires_at",
        expires = iso("expires_at"),
    );
    let expires: String = tx
        .query_one(
            &sql,
            &[&auth_hash(&body.auth), &owner, &agent, &body.sealed.json()],
        )
        .await?
        .try_get("expires_at")?;
    tx.commit().await?;
    Ok((StatusCode::CREATED, Json(json!({ "expiresAt": expires }))).into_response())
}

/// DELETE /api/agents/:id/pairing: closes the agent's open code, if any (204 either way).
pub(super) async fn close_pairing(
    State(state): State<AppRef>,
    caller: Caller,
    ids: Ids,
) -> Result<Response, ApiError> {
    let agent = ids.get("id")?;
    let db = state.pool.get().await?;
    if is_agent_of(&db, agent, caller.session.user.id).await? {
        drop_pairings(&db, agent).await?;
    }
    Ok(no_content())
}

#[derive(Deserialize)]
pub(super) struct LoginBody {
    auth: String,
}

/// A login with a code or a key, per client address: `SharedLimiter(counter, name, 30, 15 min)`.
pub(super) async fn take_attempt(
    state: &AppRef,
    name: &str,
    client: &ClientInfo,
) -> Result<(), ApiError> {
    let limiter = SharedLimiter::new(state.counter.clone(), name, ATTEMPTS, ATTEMPTS_WINDOW_MS);
    if limiter
        .take(client.ip.as_deref().unwrap_or("unknown"), 1)
        .await?
    {
        Ok(())
    } else {
        Err(refused(StatusCode::TOO_MANY_REQUESTS, "too_many_attempts"))
    }
}

/// POST /api/auth/agent: the agent's machine redeems a code for a session, once.
pub(super) async fn login(
    State(state): State<AppRef>,
    client: ClientInfo,
    JsonBody(body): JsonBody<LoginBody>,
) -> Result<Response, ApiError> {
    schema::key32(&body.auth, "auth")?;
    take_attempt(&state, "agent-pairing", &client).await?;
    let invalid_code = || refused(StatusCode::NOT_FOUND, "invalid_code");
    let mut db = state.pool.get().await?;
    // One transaction, so signing the agent out everywhere, which drops the code first, waits for
    // this session and ends it.
    let tx = tokio_postgres::Client::transaction(&mut db).await?;
    let Some(row) = tx
        .query_opt(
            "delete from handshakes
             where kind = 'pairing' and id = $1
             returning agent_id, user_id, data, expires_at > now() as live",
            &[&auth_hash(&body.auth)],
        )
        .await?
    else {
        return Err(invalid_code());
    };
    if !row.try_get::<_, bool>("live")? {
        return Err(invalid_code());
    }
    let agent: Uuid = row.try_get("agent_id")?;
    let owner: Uuid = row.try_get("user_id")?;
    let sealed: Value = row.try_get("data")?;
    // Still the owner's agent (not removed meanwhile)?
    if !is_agent_of(tx.client(), agent, owner).await? {
        return Err(invalid_code());
    }
    let token = create_session(&tx, agent, client.user_agent.as_deref(), false, None, true).await?;
    tx.commit().await?;
    sign_in_added(&state, owner, Added::Agent, client.user_agent.as_deref());
    Ok(no_store_json(
        StatusCode::OK,
        json!({ "token": token, "userId": agent.to_string(), "sealed": sealed }),
    ))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn auth_hash_is_sha256_hex() {
        assert_eq!(
            auth_hash("abc"),
            "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad"
        );
    }
}
