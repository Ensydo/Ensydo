//! Agent keys (docs/decisions/agent-keys-let-each-session-sign-in-as-the-agent.md): an account
//! API key whose user is one of the caller's agents, so each new machine of the agent signs in
//! with `POST /api/auth/key` and gets a session of its own, where a pairing code works once.
//!
//! The owner's client makes the key: the server keeps the SHA-256 of its `auth`, the agent's
//! pairing payload sealed under the key's other half and the name sealed with the agent's master
//! key, and can open neither. Only the agent's owner, signed in themselves and recently, makes
//! one (the policy's `human` and `recent`, then [`is_agent_of`]); it's emailed to them like an
//! API key. At most [`MAX_API_KEYS`] per agent. Revoking one ends its sessions; "Sign out
//! everywhere" and removing the agent revoke them all.

use axum::extract::State;
use axum::response::Response;
use http::StatusCode;
use serde_json::json;

use super::agents::{is_agent_of, not_found};
use super::api_keys::{CreateBody, add_key, keys_of, no_store_json};
use super::params::Ids;
use crate::error::ApiError;
use crate::http::{AppRef, Caller, ClientInfo, JsonBody, no_content};

#[cfg(doc)]
use super::api_keys::MAX_API_KEYS;

/// GET /api/agents/:id/keys: the agent's keys, as GET /api/api-keys lists a person's.
pub(super) async fn list(
    State(state): State<AppRef>,
    caller: Caller,
    ids: Ids,
) -> Result<Response, ApiError> {
    let agent = ids.get("id")?;
    let db = state.pool.get().await?;
    if !is_agent_of(&db, agent, caller.session.user.id).await? {
        return Err(not_found());
    }
    let keys = keys_of(&db, agent).await?;
    Ok(no_store_json(StatusCode::OK, json!({ "keys": keys })))
}

/// POST /api/agents/:id/keys: keeps a new key for the agent; 404 unless it's the caller's agent.
pub(super) async fn create(
    State(state): State<AppRef>,
    caller: Caller,
    client: ClientInfo,
    ids: Ids,
    JsonBody(body): JsonBody<CreateBody>,
) -> Result<Response, ApiError> {
    let agent = ids.get("id")?;
    let owner = caller.session.user.id;
    {
        let db = state.pool.get().await?;
        if !is_agent_of(&db, agent, owner).await? {
            return Err(not_found());
        }
    }
    add_key(&state, agent, &caller, &client, &body).await
}

/// DELETE /api/agents/:id/keys/:key: revokes the key; it and every session made with it end at
/// once.
pub(super) async fn delete(
    State(state): State<AppRef>,
    caller: Caller,
    ids: Ids,
) -> Result<Response, ApiError> {
    let (agent, key) = (ids.get("id")?, ids.get("key")?);
    let db = state.pool.get().await?;
    let gone = db
        .query(
            "delete from api_keys k using users u
             where k.id = $1 and k.user_id = $2 and u.id = k.user_id and u.owner_id = $3
             returning k.id",
            &[&key, &agent, &caller.session.user.id],
        )
        .await?;
    if gone.is_empty() {
        return Err(not_found());
    }
    Ok(no_content())
}
