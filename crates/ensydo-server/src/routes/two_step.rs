//! routes/two-step.ts: Settings › Two-step sign-in (nLGOWYoo): set up with an authenticator app,
//! new backup codes, turn off. For password accounts only (it's asked after the password). Every
//! change needs a fresh sign-in (the `recent` gate): a borrowed browser alone can't turn it off.
//! The login's second step is POST /auth/two-step (routes/auth.rs). Turning it on or off is mailed
//! to a confirmed address, so a change nobody meant is seen.

use axum::Json;
use axum::extract::State;
use axum::response::Response;
use http::StatusCode;
use serde::Deserialize;
use serde_json::{Value, json};
use uuid::Uuid;

use super::schema;
use crate::error::ApiError;
use crate::http::{Api, AppRef, BuildError, Caller, ClientInfo, JsonBody, no_content};
use crate::mail;
use crate::passwords::LoginThrottle;
use crate::two_step;

/// `TwoStepCodeSchema`
pub(super) fn code(value: &str) -> Result<(), ApiError> {
    schema::at_most(value, 32, "code")
}

/// "Ensydo" on app.ensydo.com, else with the host, so the app's entries tell servers apart.
fn issuer(state: &AppRef) -> String {
    let host = state.config.app_url.host_str().unwrap_or_default();
    if host == "app.ensydo.com" {
        "Ensydo".to_owned()
    } else {
        format!("Ensydo ({host})")
    }
}

/// The notice that it was turned on or off; after the answer, a failure only logged.
fn tell(state: &AppRef, user_id: Uuid, on: bool, user_agent: Option<&str>) {
    let Some(sender) = state.mail.clone() else {
        return;
    };
    let state = state.clone();
    let device =
        ensydo_kernel::devices::coarse_user_agent(user_agent.filter(|ua| !ua.is_empty()), false);
    tokio::spawn(async move {
        let sent = async {
            let db = state.pool.get().await.map_err(|e| e.to_string())?;
            let row = db
                .query_opt(
                    "select email_enc, locale from users where id = $1 and email_verified",
                    &[&user_id],
                )
                .await
                .map_err(|e| e.to_string())?;
            drop(db);
            let Some(row) = row else { return Ok(()) };
            let sealed: Option<Vec<u8>> = row.try_get("email_enc").map_err(|e| e.to_string())?;
            let Some(sealed) = sealed else { return Ok(()) };
            let to = state
                .data_key
                .open_email(&sealed)
                .map_err(|e| e.to_string())?;
            let locale: String = row.try_get("locale").map_err(|e| e.to_string())?;
            mail::send_two_step_changed(
                &sender,
                &state.config.app_url,
                &to,
                &locale,
                on,
                device.as_deref(),
            )
            .await
            .map_err(|e| e.to_string())
        };
        if let Err(e) = sent.await {
            tracing::warn!("two-step notice email failed: {e}");
        }
    });
}

/// GET /api/two-step
pub(super) async fn info(
    State(state): State<AppRef>,
    caller: Caller,
) -> Result<Json<two_step::TwoStepState>, ApiError> {
    let db = state.pool.get().await?;
    Ok(Json(two_step::state(&**db, caller.session.user.id).await?))
}

/// POST /api/two-step/setup: a new secret for the app, not on until confirmed.
pub(super) async fn setup(
    State(state): State<AppRef>,
    caller: Caller,
) -> Result<Json<Value>, ApiError> {
    let user = &caller.session.user;
    if !user.has_password {
        return Err(ApiError::refused(StatusCode::BAD_REQUEST, "no_password"));
    }
    let db = state.pool.get().await?;
    let Some(secret) = two_step::start_setup(&**db, &state.data_key, user.id).await? else {
        return Err(ApiError::refused(StatusCode::CONFLICT, "already_on"));
    };
    let account = user.email.clone().unwrap_or_else(|| user.id.to_string());
    Ok(Json(json!({
        "secret": two_step::base32(&secret),
        "uri": two_step::otpauth_uri(&secret, &account, &issuer(&state)),
    })))
}

#[derive(Deserialize)]
pub(super) struct CodeBody {
    code: String,
}

/// POST /api/two-step/confirm: the app's first code turns it on; answers the backup codes.
pub(super) async fn confirm(
    State(state): State<AppRef>,
    caller: Caller,
    client: ClientInfo,
    JsonBody(body): JsonBody<CodeBody>,
) -> Result<Json<Value>, ApiError> {
    code(&body.code)?;
    let user_id = caller.session.user.id;
    let throttle = LoginThrottle::new(state.counter.clone(), "two-step-setup");
    let key = user_id.to_string();
    if !throttle.take(&key).await? {
        return Err(ApiError::refused(
            StatusCode::TOO_MANY_REQUESTS,
            "too_many_attempts",
        ));
    }
    let mut db = state.pool.get().await?;
    let codes = two_step::confirm_setup(
        &mut db,
        &state.data_key,
        user_id,
        caller.session.id,
        &body.code,
        two_step::now_ms(),
    )
    .await?;
    drop(db);
    let Some(codes) = codes else {
        return Err(ApiError::refused(StatusCode::BAD_REQUEST, "wrong_code"));
    };
    throttle.succeed(&key).await?;
    tell(&state, user_id, true, client.user_agent.as_deref());
    Ok(Json(json!({ "codes": codes })))
}

/// POST /api/two-step/backup-codes: new ones instead of the old.
pub(super) async fn backup_codes(
    State(state): State<AppRef>,
    caller: Caller,
) -> Result<Json<Value>, ApiError> {
    let mut db = state.pool.get().await?;
    let (user, session) = (caller.session.user.id, caller.session.id);
    match two_step::renew_backup_codes(&mut db, &state.data_key, user, session).await? {
        Some(codes) => Ok(Json(json!({ "codes": codes }))),
        None => Err(ApiError::refused(StatusCode::CONFLICT, "not_on")),
    }
}

/// DELETE /api/two-step
pub(super) async fn turn_off(
    State(state): State<AppRef>,
    caller: Caller,
    client: ClientInfo,
) -> Result<Response, ApiError> {
    let user_id = caller.session.user.id;
    let mut db = state.pool.get().await?;
    let was = two_step::state(&**db, user_id).await?.on;
    two_step::turn_off(&mut db, user_id).await?;
    if was {
        tell(&state, user_id, false, client.user_agent.as_deref());
    }
    Ok(no_content())
}

/// This module's routes, added by [`super::auth::add`].
pub(super) fn add(api: Api) -> Result<Api, BuildError> {
    api.route("GET /api/two-step", info)?
        .route("POST /api/two-step/setup", setup)?
        .route_with_limit("POST /api/two-step/confirm", 1024, confirm)?
        .route("POST /api/two-step/backup-codes", backup_codes)?
        .route("DELETE /api/two-step", turn_off)
}
