//! The API's routes, one module per TS route module (`apps/server/src/routes/*.ts`), added to
//! the app by [`api`]. Each is added under its key in the policy table, which gives it its gate.

use std::sync::Arc;

use axum::Json;
use axum::extract::State;
use axum::response::{IntoResponse, Response};
use http::StatusCode;

use crate::http::{Api, AppRef, BuildError};

mod auth;
mod client;
mod feedback;
mod me;
pub mod schema;
mod usage;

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
        .and_then(feedback::add)
        .and_then(usage::add)
        .and_then(client::add)
}

/// `/api/health`: `ok` and `db` say whether the database answers within the timeout (503 when
/// it doesn't, Docker's health check); `version` and `build` are the running code's. `web` (the
/// web build it serves) is left out: this server serves no web app.
async fn health(State(state): State<AppRef>) -> Response {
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
