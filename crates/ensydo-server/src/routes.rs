//! The API's routes, one module per area, added to the app by [`api`]. Each is added under its key in the policy table, which gives it its gate.

use std::sync::Arc;

use axum::Json;
use axum::extract::State;
use axum::response::{IntoResponse, Response};
use http::StatusCode;

use crate::data_key_check::changed_since;
use crate::error::ApiError;
use crate::http::{Api, AppRef, BuildError};

mod admin;
mod agent_keys;
mod agents;
mod api_keys;
mod auth;
mod billing;
mod calendar;
pub(crate) mod changes;
mod checks;
mod client;
mod feedback;
mod files;
mod keys;
mod link_title;
mod links;
mod me;
mod models;
pub mod params;
mod passkeys;
mod password;
mod push;
mod releases;
pub mod schema;
mod sharing;
mod sync;
mod two_step;
mod usage;

/// Every route the Rust server has so far: app.ts' `.route()` chain.
///
/// # Errors
/// A route without a policy (a bug, caught by the tests).
pub fn api(state: AppRef) -> Result<Api, BuildError> {
    let releases_state = Arc::clone(&state);
    Api::new(state)
        .route("GET /api/health", health)?
        .route("GET /api/version", version)?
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
        .route("GET /api/me", me::me)?
        .route("POST /api/profile/space", me::profile_space)?
        .route_with_limit("PUT /api/me/reminder-emails", 1024, me::reminder_emails)?
        .route_with_limit("PUT /api/me/telemetry", 1024, me::telemetry)?
        .route_with_limit("POST /api/me/delete", 128 * 1024, me::delete)
        .and_then(admin::add)
        .and_then(sharing::add)
        .and_then(agent_routes)
        .and_then(keys::routes)
        .and_then(auth::add)
        .and_then(billing::add)
        .and_then(feedback::add)
        .and_then(usage::add)
        .and_then(client::add)
        .and_then(sync::routes)
        .and_then(push::add)
        .and_then(files::routes)
        .and_then(calendar::add)
        .and_then(link_title::add)
        .and_then(models::add)
        .and_then(|api| releases::add(api, &releases_state))
}

/// Runs `job` after the answer, logging its failure as TS's `void …catch(console.warn)` does.
pub(super) fn later<F>(what: &'static str, job: F)
where
    F: Future<Output = Result<(), ApiError>> + Send + 'static,
{
    tokio::spawn(async move {
        if let Err(err) = job.await {
            tracing::warn!(error = %err, "{what} failed");
        }
    });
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
        .route("GET /api/agents/:id/keys", agent_keys::list)?
        .route_with_limit("POST /api/agents/:id/keys", 8192, agent_keys::create)?
        .route("DELETE /api/agents/:id/keys/:key", agent_keys::delete)?
        .route_with_limit("POST /api/auth/agent", 1024, agents::login)?
        .route("GET /api/api-keys", api_keys::list)?
        .route_with_limit("POST /api/api-keys", 8192, api_keys::create)?
        .route("DELETE /api/api-keys/:id", api_keys::delete)?
        .route_with_limit("POST /api/auth/key", 1024, api_keys::login)
}

/// `/api/health`: `ok` and `db` say whether the database answers within the timeout (503 when
/// it doesn't, Docker's health check). Public and on any host, so nothing about the running code:
/// that's [`version`]. Also 503 on a server whose data key was changed for another one, so that a
/// platform that starts the new container first ends this one; only the log says that it's that.
pub async fn health(State(state): State<AppRef>) -> Response {
    let state = Arc::clone(&state);
    let check = async {
        let mut db = state.pool.get().await.ok()?;
        db.simple_query("select 1").await.ok()?;
        if changed_since(&mut db, &state.data_key).await == Some(true) {
            tracing::error!(
                "data key: it was changed for another one, this server can't go on: stop it"
            );
            return None;
        }
        Some(())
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
    (status, Json(serde_json::json!({ "ok": db, "db": db }))).into_response()
}

/// `/api/version`, signed in only: the running code's `version` and `build`, and `web`, the web
/// build it serves (static.ts `webBuild`), left out without one. For Settings and the release a
/// page reports.
pub async fn version(State(state): State<AppRef>) -> Response {
    let mut body = serde_json::json!({
        "version": state.version,
        "build": state.build,
    });
    if let (Some(web), Some(map)) = (&state.web, body.as_object_mut()) {
        map.insert("web".to_owned(), serde_json::Value::String(web.clone()));
    }
    Json(body).into_response()
}
