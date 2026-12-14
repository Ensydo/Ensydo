//! Paid sync: routes/billing.ts. Where the app sends someone to pay or to manage their plan, the
//! free trial's start, and the placeholder checkout's page (`BILLING=sandbox`, and `skip`, which
//! pays at once). Only on a server with billing (404 otherwise), only for people themselves (the
//! policy table keeps agents and API keys out).
//!
//! The payment providers (Creem's checkout and webhooks, Google Play's purchases and
//! notifications) aren't ported yet: the server refuses to start with them (http.rs), so here
//! `/billing/verify`, `/billing/creem` and `/billing/google` answer as on a server without them.

use std::sync::Arc;

use axum::Json;
use axum::extract::State;
use axum::response::{IntoResponse, Response};
use http::StatusCode;
use serde::Deserialize;
use serde_json::{Value, json};
use uuid::Uuid;

use super::later;
use super::schema::js_len;
use crate::billing::{
    self, Sandbox, SandboxCurrent, SandboxKind, apply_subscription, holds_plan, person_account,
    plan_info, plan_of,
};
use crate::config::{BillingProvider, PriceId};
use crate::error::ApiError;
use crate::http::{Api, AppRef, BuildError, Caller, JsonBody, no_content};
use crate::trial::{self, SweepTo};

fn refused(status: StatusCode, code: &'static str) -> ApiError {
    ApiError::refused(status, code)
}

fn invalid(message: &str) -> ApiError {
    ApiError::Invalid(message.to_owned())
}

fn now_ms() -> i64 {
    jiff::Timestamp::now().as_millisecond()
}

/// `v.picklist(['month', 'year'])`.
fn price_id(value: &str) -> Result<PriceId, ApiError> {
    match value {
        "month" => Ok(PriceId::Month),
        "year" => Ok(PriceId::Year),
        _ => Err(invalid("Invalid type: Expected \"month\" | \"year\"")),
    }
}

/// The placeholder checkout's account reference: `v.pipe(v.string(), v.maxLength(200))`.
fn sandbox_ref(value: &str) -> Result<&str, ApiError> {
    if js_len(value) > 200 {
        return Err(invalid("Invalid length: Expected <=200"));
    }
    Ok(value)
}

/// `CheckoutSchema`
#[derive(Deserialize)]
struct CheckoutBody {
    price: String,
}

/// `TrialStartSchema`: `platform` and `entry` fall back to none whatever they are (they only
/// count in TS's metrics); `locale` is `en` or `de` when given.
#[derive(Deserialize)]
struct TrialBody {
    /// `null` comes as `Some(Null)`, refused below as valibot's `v.optional` does.
    #[serde(default, deserialize_with = "super::schema::present")]
    locale: Option<Value>,
}

/// `SandboxRefSchema`
#[derive(Deserialize)]
struct SandboxRefBody {
    #[serde(rename = "ref")]
    reference: String,
}

/// `SandboxEventSchema`
#[derive(Deserialize)]
struct SandboxEventBody {
    #[serde(rename = "ref")]
    reference: String,
    kind: String,
    #[serde(default, deserialize_with = "super::schema::present")]
    price: Option<String>,
}

/// `VerifyPurchaseSchema`
#[derive(Deserialize)]
struct VerifyBody {
    provider: String,
    token: String,
    product: String,
}

/// The account's devices: sync may have started or stopped.
fn notify(state: &AppRef, user: Uuid) {
    state.feed.notify(&[user.to_string()], None);
}

/// What the sandbox reports for a person's account, as a provider's webhook would; false: no
/// account (`sandboxEvent`).
async fn sandbox_event(
    state: &AppRef,
    user: Uuid,
    kind: SandboxKind,
    price: Option<PriceId>,
) -> Result<bool, ApiError> {
    let mut db = state.pool.get().await?;
    let Some(account) = person_account(&**db, user).await? else {
        return Ok(false);
    };
    let current = db
        .query_opt(
            &format!(
                "select price_id, status, {} as period_end from subscriptions
                 where provider = 'sandbox' and external_id = $1",
                billing::ms("period_end")
            ),
            &[&format!("sandbox-{account}")],
        )
        .await?
        .map(|row| -> Result<SandboxCurrent, tokio_postgres::Error> {
            Ok(SandboxCurrent {
                price_id: row.try_get("price_id")?,
                status: row.try_get("status")?,
                period_end: row.try_get("period_end")?,
            })
        })
        .transpose()?;
    // Paid during the trial: the paid time starts at its end.
    let trial = billing::trial_until(&plan_of(&**db, user).await?);
    if let Some(s) = Sandbox::state(account, kind, price, current.as_ref(), now_ms(), trial) {
        apply_subscription(&mut db, &s).await?;
    }
    notify(state, user);
    Ok(true)
}

/// POST /api/billing/checkout: where to pay for a plan.
async fn checkout(
    state: &AppRef,
    sandbox: &Sandbox,
    user: Uuid,
    body: CheckoutBody,
) -> Result<Response, ApiError> {
    let wanted = price_id(&body.price)?;
    let Some(billing) = state.config.billing.as_ref() else {
        return Err(refused(StatusCode::NOT_FOUND, "no_billing"));
    };
    let Some(price) = billing.prices.iter().find(|p| p.id == wanted) else {
        return Err(refused(StatusCode::BAD_REQUEST, "unknown_price"));
    };
    let db = state.pool.get().await?;
    // Paying twice is impossible: a plan is changed in the portal, not bought again.
    if holds_plan(&plan_of(&**db, user).await?, now_ms()) {
        return Err(refused(StatusCode::CONFLICT, "already_subscribed"));
    }
    drop(db);
    let app_url = &state.config.app_url;
    // A test server (BILLING=skip): paid at once, the page only says so.
    if billing.skip_payment {
        if !sandbox_event(state, user, SandboxKind::Paid, Some(price.id)).await? {
            return Err(refused(StatusCode::CONFLICT, "no_account"));
        }
        let mut url = app_url
            .join("/billing/skipped")
            .map_err(|e| ApiError::Internal(e.to_string()))?;
        let hash = url::form_urlencoded::Serializer::new(String::new())
            .append_pair("price", price.id.as_str())
            .finish();
        url.set_fragment(Some(&hash));
        return Ok(Json(json!({ "url": url.to_string() })).into_response());
    }
    if billing.provider == BillingProvider::Creem {
        // Refused at start until billing-creem is ported (http.rs).
        return Err(ApiError::Internal("Creem isn't ported".into()));
    }
    Ok(Json(json!({ "url": sandbox.checkout_url(app_url, user, price.id) })).into_response())
}

/// POST /api/billing/trial: the free trial, right after the new account (the sync flow).
/// Refused (with why) when there's none for it: then the flow offers a plan.
async fn start_trial(state: &AppRef, user: Uuid, body: TrialBody) -> Result<Response, ApiError> {
    let locale = match &body.locale {
        None => None,
        Some(Value::String(l)) if l == "en" || l == "de" => Some(l.clone()),
        Some(_) => return Err(invalid("Invalid type: Expected \"en\" | \"de\"")),
    };
    let Some(billing) = state.config.billing.as_ref() else {
        return Err(refused(StatusCode::NOT_FOUND, "no_billing"));
    };
    let mut db = state.pool.get().await?;
    // Its mails go in the app's language.
    if let Some(locale) = &locale {
        db.execute(
            "update users set locale = $1 where id = $2",
            &[locale, &user],
        )
        .await?;
    }
    let started =
        trial::start_trial(&mut db, &state.data_key, &billing.trial, user, now_ms()).await?;
    let keep = i64::try_from(billing.trial.keep_days).ok();
    let plan = plan_info(Some(&plan_of(&**db, user).await?), now_ms(), keep);
    drop(db);
    let started = match started {
        Err(reason) => {
            return Ok(
                Json(json!({ "started": false, "reason": reason.as_str(), "plan": plan }))
                    .into_response(),
            );
        }
        Ok(started) => started,
    };
    let mail_state = Arc::clone(state);
    later("trial welcome mail", async move {
        let Some(billing) = mail_state.config.billing.as_ref() else {
            return Ok(());
        };
        let db = mail_state.pool.get().await?;
        let to = SweepTo {
            mail: mail_state.mail.as_ref(),
            app_url: &mail_state.config.app_url,
            files: mail_state.files.as_deref(),
            key: &mail_state.data_key,
        };
        trial::welcome_mail(&**db, billing, to, user, started).await
    });
    // The account's devices: sync starts.
    notify(state, user);
    Ok(Json(json!({ "started": true, "plan": plan })).into_response())
}

/// POST /api/billing/portal: where to manage the plan.
async fn portal(state: &AppRef, sandbox: &Sandbox, user: Uuid) -> Result<Response, ApiError> {
    let Some(billing) = state.config.billing.as_ref() else {
        return Err(refused(StatusCode::NOT_FOUND, "no_billing"));
    };
    if billing.provider == BillingProvider::Creem {
        // Refused at start until billing-creem is ported (http.rs).
        return Err(ApiError::Internal("Creem isn't ported".into()));
    }
    Ok(Json(json!({ "url": sandbox.portal_url(&state.config.app_url, user) })).into_response())
}

/// The sandbox's routes answer only on a sandbox server.
fn on_sandbox(state: &AppRef) -> Result<&crate::config::BillingConfig, ApiError> {
    state
        .config
        .billing
        .as_ref()
        .filter(|b| b.provider == BillingProvider::Sandbox)
        .ok_or_else(|| refused(StatusCode::NOT_FOUND, "no_sandbox"))
}

/// POST /api/billing/sandbox/plan: the placeholder checkout's page, the plan of the account its
/// link names (no session).
async fn sandbox_plan(
    state: &AppRef,
    sandbox: &Sandbox,
    body: SandboxRefBody,
) -> Result<Response, ApiError> {
    let reference = sandbox_ref(&body.reference)?;
    let billing = on_sandbox(state)?;
    let Some(user) = sandbox.user(reference) else {
        return Err(refused(StatusCode::BAD_REQUEST, "invalid_ref"));
    };
    let db = state.pool.get().await?;
    let keep = i64::try_from(billing.trial.keep_days).ok();
    let plan = plan_info(Some(&plan_of(&**db, user).await?), now_ms(), keep);
    Ok(
        Json(json!({ "plan": plan, "prices": billing::prices_json(&billing.prices) }))
            .into_response(),
    )
}

/// POST /api/billing/sandbox: its buttons, the events a real provider's webhook would send.
async fn sandbox_post(
    state: &AppRef,
    sandbox: &Sandbox,
    body: SandboxEventBody,
) -> Result<Response, ApiError> {
    let reference = sandbox_ref(&body.reference)?;
    let kind = match body.kind.as_str() {
        "paid" => SandboxKind::Paid,
        "failed" => SandboxKind::Failed,
        "cancelled" => SandboxKind::Cancelled,
        _ => {
            return Err(invalid(
                "Invalid type: Expected \"paid\" | \"failed\" | \"cancelled\"",
            ));
        }
    };
    let price = body.price.as_deref().map(price_id).transpose()?;
    let billing = on_sandbox(state)?;
    let Some(user) = sandbox.user(reference) else {
        return Err(refused(StatusCode::BAD_REQUEST, "invalid_ref"));
    };
    if kind == SandboxKind::Paid && !billing.prices.iter().any(|p| Some(p.id) == price) {
        return Err(refused(StatusCode::BAD_REQUEST, "unknown_price"));
    }
    if !sandbox_event(state, user, kind, price).await? {
        return Err(refused(StatusCode::BAD_REQUEST, "invalid_ref"));
    }
    Ok(no_content())
}

/// POST /api/billing/verify: a purchase in an app store. No store is ported yet.
fn verify(state: &AppRef, body: &VerifyBody) -> Result<Response, ApiError> {
    if body.provider != "google_play" {
        return Err(invalid("Invalid type: Expected \"google_play\""));
    }
    let token_len = js_len(&body.token);
    let product_len = js_len(&body.product);
    if token_len == 0 || token_len > 4096 || product_len == 0 || product_len > 200 {
        return Err(invalid("Invalid length"));
    }
    if state.config.billing.is_none() {
        return Err(refused(StatusCode::NOT_FOUND, "no_billing"));
    }
    Err(refused(StatusCode::NOT_FOUND, "no_store"))
}

/// Billing's routes, from routes/billing.ts.
pub(super) fn add(api: Api) -> Result<Api, BuildError> {
    let sandbox = Arc::new(Sandbox::new());
    let (s1, s2, s3, s4) = (
        Arc::clone(&sandbox),
        Arc::clone(&sandbox),
        Arc::clone(&sandbox),
        Arc::clone(&sandbox),
    );
    api.route_with_limit(
        "POST /api/billing/checkout",
        1024,
        move |State(state): State<AppRef>,
              caller: Caller,
              JsonBody(body): JsonBody<CheckoutBody>| async move {
            checkout(&state, &s1, caller.session.user.id, body).await
        },
    )?
    .route_with_limit(
        "POST /api/billing/verify",
        8 * 1024,
        |State(state): State<AppRef>, JsonBody(body): JsonBody<VerifyBody>| async move {
            verify(&state, &body)
        },
    )?
    // Creem's webhooks and Google Play's notifications: no provider here yet.
    .route_with_limit("POST /api/billing/creem", 256 * 1024, async || {
        refused(StatusCode::NOT_FOUND, "no_provider").into_response()
    })?
    .route_with_limit("POST /api/billing/google", 64 * 1024, async || {
        refused(StatusCode::NOT_FOUND, "no_provider").into_response()
    })?
    .route_with_limit(
        "POST /api/billing/trial",
        1024,
        |State(state): State<AppRef>, caller: Caller, JsonBody(body): JsonBody<TrialBody>| async move {
            start_trial(&state, caller.session.user.id, body).await
        },
    )?
    .route(
        "POST /api/billing/portal",
        move |State(state): State<AppRef>, caller: Caller| async move {
            portal(&state, &s2, caller.session.user.id).await
        },
    )?
    .route_with_limit(
        "POST /api/billing/sandbox/plan",
        1024,
        move |State(state): State<AppRef>, JsonBody(body): JsonBody<SandboxRefBody>| async move {
            sandbox_plan(&state, &s3, body).await
        },
    )?
    .route_with_limit(
        "POST /api/billing/sandbox",
        1024,
        move |State(state): State<AppRef>, JsonBody(body): JsonBody<SandboxEventBody>| async move {
            sandbox_post(&state, &s4, body).await
        },
    )
}
