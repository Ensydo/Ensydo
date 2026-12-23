//! Account API keys: `routes/api-keys.ts` with `src/api-keys.ts`.
//!
//! The person's client makes a key; the server keeps only the SHA-256 of its `auth`, the master
//! key sealed under the key's other half and the name sealed with the master key, so it can open
//! neither. Only a person signed in themselves manages them (the policy's `human`); a script logs
//! in with `auth` and gets a session for the key's person, which carries the key's id and goes
//! with it. Making one needs a fresh sign-in and emails the person
//! (`auth::sign_in_added`).

use axum::Json;
use axum::extract::State;
use axum::response::{IntoResponse, Response};
use http::{HeaderValue, StatusCode, header};
use serde::Deserialize;
use serde_json::{Value, json};
use uuid::Uuid;

use super::agents::{auth_hash, iso, schema, take_attempt};
use super::auth::sign_in_added;
use super::checks;
use super::params::Ids;
use crate::auth::create_session;
use crate::error::ApiError;
use crate::http::{AppRef, Caller, ClientInfo, JsonBody, no_content};
use crate::logins;
use crate::mail::Added;

/// API keys per person at most: api-keys.ts `MAX_API_KEYS`.
pub const MAX_API_KEYS: i64 = 10;

fn refused(status: StatusCode, code: &'static str) -> ApiError {
    ApiError::refused(status, code)
}

pub(super) fn no_store_json(status: StatusCode, body: Value) -> Response {
    let mut res = (status, Json(body)).into_response();
    res.headers_mut()
        .insert(header::CACHE_CONTROL, HeaderValue::from_static("no-store"));
    res
}

/// The keys of `user` (a person, or an agent of theirs), oldest first; last used is the later of
/// its last login and its sessions' last request: `listApiKeys`.
pub(super) async fn keys_of(
    db: &tokio_postgres::Client,
    user: Uuid,
) -> Result<Vec<Value>, ApiError> {
    let sql = format!(
        "select k.id, k.name, {created} as created_at, {used} as last_used_at
         from api_keys k where k.user_id = $1 order by k.created_at",
        created = iso("k.created_at"),
        used = iso("greatest(k.last_used_at, (
               select max(s.last_seen_at) from sessions s where s.api_key_id = k.id))"),
    );
    db.query(&sql, &[&user])
        .await?
        .iter()
        .map(|r| -> Result<Value, ApiError> {
            Ok(json!({
                "id": r.try_get::<_, Uuid>("id")?.to_string(),
                "name": r.try_get::<_, Value>("name")?,
                "createdAt": r.try_get::<_, String>("created_at")?,
                "lastUsedAt": r.try_get::<_, Option<String>>("last_used_at")?,
            }))
        })
        .collect()
}

/// GET /api/api-keys: the person's keys ([`keys_of`]).
pub(super) async fn list(
    State(state): State<AppRef>,
    caller: Caller,
) -> Result<Response, ApiError> {
    let db = state.pool.get().await?;
    let keys = keys_of(&db, caller.session.user.id).await?;
    Ok(no_store_json(StatusCode::OK, json!({ "keys": keys })))
}

#[derive(Deserialize)]
pub(super) struct CreateBody {
    id: String,
    auth: String,
    sealed: schema::Sealed,
    name: schema::Sealed,
}

/// Keeps a new key for `user` (the caller, or an agent of theirs) and emails the caller about it:
/// `createApiKey`. 409 `conflict` when the id is taken, 409 `too_many_api_keys` past
/// [`MAX_API_KEYS`] keys of `user`.
pub(super) async fn add_key(
    state: &AppRef,
    user: Uuid,
    caller: &Caller,
    client: &ClientInfo,
    body: &CreateBody,
) -> Result<Response, ApiError> {
    let id = checks::body_uuid(&body.id, "id")?;
    schema::key32(&body.auth, "auth")?;
    body.sealed.check(4096, "sealed")?;
    body.name.check(1024, "name")?;
    let mut db = state.pool.get().await?;
    let tx = db.transaction().await?;
    // One at a time per user, so two requests at once can't both pass the limit. An agent and its
    // owner in one order, as an upload takes them.
    tx.execute(
        "select 1 from users where id = any($1) order by id for update",
        &[&vec![user, caller.session.user.id]],
    )
    .await?;
    logins::hold_session(&*tx, caller.session.user.id, caller.session.id).await?;
    let n: i64 = tx
        .query_one(
            "select count(*) as n from api_keys where user_id = $1",
            &[&user],
        )
        .await?
        .try_get("n")?;
    if n >= MAX_API_KEYS {
        return Err(refused(StatusCode::CONFLICT, "too_many_api_keys"));
    }
    let added = tx
        .query(
            "insert into api_keys (id, user_id, auth_hash, sealed, name)
             values ($1, $2, $3, $4, $5)
             on conflict do nothing returning id",
            &[
                &id,
                &user,
                &auth_hash(&body.auth),
                &body.sealed.json(),
                &body.name.json(),
            ],
        )
        .await?;
    tx.commit().await?;
    if added.is_empty() {
        return Err(refused(StatusCode::CONFLICT, "conflict"));
    }
    sign_in_added(
        state,
        caller.session.user.id,
        Added::ApiKey,
        client.user_agent.as_deref(),
    );
    Ok((StatusCode::CREATED, Json(json!({ "id": id.to_string() }))).into_response())
}

/// POST /api/api-keys: keeps a new key of the person's ([`add_key`]).
pub(super) async fn create(
    State(state): State<AppRef>,
    caller: Caller,
    client: ClientInfo,
    JsonBody(body): JsonBody<CreateBody>,
) -> Result<Response, ApiError> {
    add_key(&state, caller.session.user.id, &caller, &client, &body).await
}

/// DELETE /api/api-keys/:id: revokes the key; it and every session made with it end at once.
pub(super) async fn delete(
    State(state): State<AppRef>,
    caller: Caller,
    ids: Ids,
) -> Result<Response, ApiError> {
    let db = state.pool.get().await?;
    let gone = db
        .query(
            "delete from api_keys where id = $1 and user_id = $2 returning id",
            &[&ids.get("id")?, &caller.session.user.id],
        )
        .await?;
    if gone.is_empty() {
        return Err(refused(StatusCode::NOT_FOUND, "not_found"));
    }
    Ok(no_content())
}

#[derive(Deserialize)]
pub(super) struct LoginBody {
    auth: String,
}

/// POST /api/auth/key: a script logs in with its key (`useApiKey`, marked used now). 404
/// `invalid_key` like a used pairing code: clients take a 401 for an ended session.
pub(super) async fn login(
    State(state): State<AppRef>,
    client: ClientInfo,
    JsonBody(body): JsonBody<LoginBody>,
) -> Result<Response, ApiError> {
    schema::key32(&body.auth, "auth")?;
    take_attempt(&state, "api-key-login", &client).await?;
    let db = state.pool.get().await?;
    let Some(row) = db
        .query_opt(
            "update api_keys set last_used_at = now() where auth_hash = $1
             returning id, user_id, sealed",
            &[&auth_hash(&body.auth)],
        )
        .await?
    else {
        return Err(refused(StatusCode::NOT_FOUND, "invalid_key"));
    };
    let key: Uuid = row.try_get("id")?;
    let user: Uuid = row.try_get("user_id")?;
    let sealed: Value = row.try_get("sealed")?;
    let token = create_session(
        &**db,
        user,
        client.user_agent.as_deref(),
        false,
        Some(key),
        false,
    )
    .await?;
    Ok(no_store_json(
        StatusCode::OK,
        json!({
            "token": token,
            "userId": user.to_string(),
            "keyId": key.to_string(),
            "sealed": sealed,
        }),
    ))
}
