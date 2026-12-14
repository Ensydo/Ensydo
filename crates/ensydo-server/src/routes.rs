//! The API's routes, one module per TS route module (`apps/server/src/routes/*.ts`), added to
//! the app by [`api`]. Each is added under its key in the policy table, which gives it its gate.

use std::sync::Arc;

use axum::Json;
use axum::extract::State;
use axum::response::{IntoResponse, Response};
use http::StatusCode;

use crate::http::{Api, AppRef, BuildError};

mod auth;
mod changes;
mod checks;
mod links;
mod me;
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
        .and_then(group_routes)
        .and_then(view_link_routes)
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

/// Groups (`routes/groups.ts`).
fn group_routes(api: Api) -> Result<Api, BuildError> {
    use sharing::groups;
    api.route("GET /api/groups", groups::list)?
        .route_with_limit("POST /api/groups", 4096, groups::create)?
        .route_with_limit(
            "PUT /api/groups/:id/names",
            groups::NAMES_BODY_LIMIT,
            groups::rename,
        )?
        .route_with_limit(
            "POST /api/groups/:id/invites",
            groups::INVITE_BODY_LIMIT,
            groups::invite,
        )?
        .route("DELETE /api/groups/invites/:id", groups::drop_invite)?
        .route("POST /api/groups/invites/:id/accept", groups::accept_invite)?
        .route("DELETE /api/groups/:id/members/:user", groups::leave)?
        .route_with_limit("POST /api/groups/:id/owner", 1024, groups::make_owner)?
        .route("DELETE /api/groups/:id", groups::end)?
        .route_with_limit("POST /api/spaces/:id/groups", 1024, groups::link)?
        .route("DELETE /api/spaces/:id/groups/:group", groups::unlink_route)
}

/// Read-only links to a list (`routes/view-links.ts`), but the files and the event stream.
fn view_link_routes(api: Api) -> Result<Api, BuildError> {
    use sharing::view_links;
    api.route("GET /api/spaces/:id/link", view_links::link_of)?
        .route_with_limit(
            "POST /api/spaces/:id/link",
            view_links::BODY_LIMIT,
            view_links::create,
        )?
        .route_with_limit(
            "PUT /api/spaces/:id/link",
            view_links::BODY_LIMIT,
            view_links::update,
        )?
        .route("DELETE /api/spaces/:id/link", view_links::delete)?
        .route("GET /api/view/:token", view_links::view)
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
