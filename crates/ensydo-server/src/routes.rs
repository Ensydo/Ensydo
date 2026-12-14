//! The API's routes, one module per TS route module (`apps/server/src/routes/*.ts`), added to
//! the app by [`api`]. Each is added under its key in the policy table, which gives it its gate.

use std::sync::Arc;

use axum::Json;
use axum::extract::State;
use axum::response::{IntoResponse, Response};
use http::StatusCode;

use crate::http::{Api, AppRef, BuildError};

mod agents;
mod api_keys;
mod auth;
mod changes;
mod checks;
mod links;
mod me;
pub mod params;
mod passkeys;
pub mod schema;
mod sharing;

/// Every route the Rust server has so far: app.ts' `.route()` chain.
///
/// # Errors
/// A route without a policy (a bug, caught by the tests).
pub fn api(state: AppRef) -> Result<Api, BuildError> {
    Api::new(state)
        .route("GET /api/health", health)?
        .route_with_limit("POST /api/auth/signup/code", 4096, auth::signup_code)?
        .route_with_limit(
            "POST /api/auth/signup/code/check",
            1024,
            auth::signup_code_check,
        )?
        .route_with_limit(
            "POST /api/auth/password/signup",
            4096,
            auth::password_signup,
        )?
        .route_with_limit("POST /api/auth/password/login", 4096, auth::password_login)?
        .route("POST /api/auth/logout", auth::logout)?
        .route("GET /api/me", me::me)
        .and_then(sharing_routes)
        .and_then(agent_routes)
        .and_then(auth_routes)
}

/// routes/sharing.ts and routes/links.ts (task FTZSgj7r).
fn sharing_routes(api: Api) -> Result<Api, BuildError> {
    api.route_with_limit("PUT /api/identity", 4096, sharing::put_identity)?
        .route("GET /api/users", sharing::find_user)?
        .route("GET /api/spaces/:id/members", sharing::members)?
        .route_with_limit(
            "POST /api/spaces/:id/shares",
            sharing::SHARE_BODY_LIMIT,
            sharing::share,
        )?
        .route_with_limit("POST /api/spaces/:id/pending", 1024, sharing::space_pending)?
        .route_with_limit("POST /api/groups/:id/pending", 1024, sharing::group_pending)?
        .route(
            "DELETE /api/groups/:id/pending/:pending",
            sharing::withdraw_group_pending,
        )?
        .route(
            "DELETE /api/spaces/:id/pending/:pending",
            sharing::withdraw_space_pending,
        )?
        .route(
            "DELETE /api/spaces/:id/members/:user",
            sharing::remove_member,
        )?
        .route_with_limit("PUT /api/spaces/:id/members/:user", 1024, sharing::set_role)?
        .route_with_limit("POST /api/spaces/:id/owner", 1024, sharing::make_owner)?
        .route("DELETE /api/spaces/:id/rekey", sharing::rekeyed)?
        .route("GET /api/shares", sharing::shares)?
        .route(
            "POST /api/shares/requests/:id/:answer",
            sharing::answer_request,
        )?
        .route("POST /api/shares/:id/accept", sharing::accept)?
        .route("DELETE /api/shares/:id", sharing::decline)?
        .route_with_limit("POST /api/links", 4096, links::create)?
        .route("GET /api/links/:id/key", links::key)?
        .route("GET /api/links/:id", links::state)?
        .route_with_limit("PUT /api/links/:id", 4096, links::put)?
        .route("DELETE /api/links/:id", links::delete)
}

/// routes/agents.ts and routes/api-keys.ts.
fn agent_routes(api: Api) -> Result<Api, BuildError> {
    api.route("GET /api/agents", agents::list)?
        .route_with_limit("POST /api/agents", 4096, agents::create)?
        .route("DELETE /api/agents/:id", agents::delete)?
        .route("DELETE /api/agents/:id/sessions", agents::sign_out_all)?
        .route(
            "DELETE /api/agents/:id/sessions/:session",
            agents::sign_out_one,
        )?
        .route_with_limit("PUT /api/agents/:id/feedback", 1024, agents::feedback)?
        .route_with_limit("POST /api/agents/:id/pairing", 8192, agents::open_pairing)?
        .route("DELETE /api/agents/:id/pairing", agents::close_pairing)?
        .route_with_limit("POST /api/auth/agent", 1024, agents::login)?
        .route("GET /api/api-keys", api_keys::list)?
        .route_with_limit("POST /api/api-keys", 8192, api_keys::create)?
        .route("DELETE /api/api-keys/:id", api_keys::delete)?
        .route_with_limit("POST /api/auth/key", 1024, api_keys::login)
}

/// routes/auth.ts and routes/passkeys.ts beyond sign-up and login (task 9bHpm352).
fn auth_routes(api: Api) -> Result<Api, BuildError> {
    api.route("GET /api/auth/methods", auth::methods)?
        .route("GET /api/instance", auth::instance)?
        .route_with_limit(
            "POST /api/auth/password/params",
            4096,
            auth::password_params,
        )?
        .route("GET /api/auth/app-done", auth::app_done)?
        .route("GET /api/auth/app-callback", auth::app_callback)?
        .route("POST /api/auth/app-handoff", auth::app_handoff)?
        .route("POST /api/auth/app-token", auth::app_token)?
        .route("GET /api/assetlinks.json", passkeys::assetlinks)?
        .route("GET /api/passkeys", passkeys::list)?
        .route("POST /api/passkeys/options", passkeys::register_options)?
        .route_with_limit("POST /api/passkeys", 32 * 1024, passkeys::register)?
        .route_with_limit("PUT /api/passkeys/:id/key", 4096, passkeys::set_key)?
        .route("POST /api/passkeys/:id/used", passkeys::used)?
        .route("DELETE /api/passkeys/:id", passkeys::delete)?
        .route(
            "POST /api/session/reauth/passkey/options",
            passkeys::reauth_options,
        )?
        .route_with_limit(
            "POST /api/session/reauth/passkey",
            32 * 1024,
            passkeys::reauth,
        )?
        .route("POST /api/auth/passkey/options", passkeys::login_options)?
        .route_with_limit("POST /api/auth/passkey", 32 * 1024, passkeys::login)
}

/// `/api/health`: `ok` and `db` say whether the database answers within the timeout (503 when
/// it doesn't, Docker's health check); `version` and `build` are the running code's. `web` (the
/// web build it serves) is left out: this server serves no web app.
pub async fn health(State(state): State<AppRef>) -> Response {
    let state = Arc::clone(&state);
    let check = async {
        let db = state.pool.get().await.ok()?;
        db.simple_query("select 1").await.ok()
    };
    let db = tokio::time::timeout(state.health_db_timeout, check)
        .await
        .ok()
        .flatten()
        .is_some();
    let status = if db {
        StatusCode::OK
    } else {
        StatusCode::SERVICE_UNAVAILABLE
    };
    (
        status,
        Json(serde_json::json!({
            "ok": db,
            "version": state.version,
            "build": state.build,
            "db": db,
        })),
    )
        .into_response()
}
