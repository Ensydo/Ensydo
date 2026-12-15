//! Paid sync: routes/billing.ts. Where the app sends someone to pay or to manage their plan, the
//! free trial's start, and the placeholder checkout's page (`BILLING=sandbox`, and `skip`, which
//! pays at once). Only on a server with billing (404 otherwise), only for people themselves (the
//! policy table keeps agents and API keys out).
//!
//! Creem's checkout, portal and webhooks are billing_creem.rs's. Google Play's purchases and
//! notifications aren't ported yet: the server refuses to start with them (http.rs), so here
//! `/billing/verify` and `/billing/google` answer as on a server without them.

use std::sync::Arc;

use axum::Json;
use axum::body::Bytes;
use axum::extract::State;
use axum::response::{IntoResponse, Response};
use http::{HeaderMap, StatusCode};
use serde::Deserialize;
use serde_json::{Value, json};
use uuid::Uuid;

use super::later;
use super::schema::js_len;
use crate::billing::{
    self, Sandbox, SandboxCurrent, SandboxKind, apply_subscription, holds_plan, person_account,
    plan_info, plan_of,
};
use crate::billing_creem::{Checkout, creem_event_subscription, creem_signed};
use crate::billing_play::{base64_loose, notification_kind};
use crate::billing_providers::{Event, Outcome, report};
use crate::config::{BillingProvider, PriceId};
use crate::error::ApiError;
use crate::http::{Api, AppRef, BuildError, Caller, JsonBody, RawBody, no_content};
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
    /// For the funnel's counts; anything this server doesn't know counts as `unknown`.
    #[serde(default)]
    platform: Option<Value>,
    /// The same, for the way into the sync flow.
    #[serde(default)]
    entry: Option<Value>,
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

/// The people a subscription's account pays for: their devices start or stop syncing
/// (`notifyAccount`). An ID that isn't one is nobody's; a failed lookup only skips the nudge, as
/// TS's `.catch(() => [])` does (the event is applied already).
async fn notify_account(state: &AppRef, account: Option<&str>) {
    let Some(account) = account.and_then(|a| Uuid::parse_str(a).ok()) else {
        return;
    };
    let person = async {
        state
            .pool
            .get()
            .await?
            .query_opt(
                "select person_id from billing_accounts where id = $1",
                &[&account],
            )
            .await?
            .map(|r| r.try_get::<_, Option<Uuid>>("person_id"))
            .transpose()
            .map(Option::flatten)
            .map_err(ApiError::from)
    };
    if let Ok(Some(person)) = person.await {
        notify(state, person);
    }
}

/// The days left of a running free trial (a Creem checkout then starts billing at its end):
/// `trialDaysLeft`.
fn trial_days_left(until: Option<i64>, now: i64) -> i64 {
    const DAY: i64 = 24 * 60 * 60_000;
    let left = until.map_or(0, |u| u - now);
    if left > 0 { (left + DAY - 1) / DAY } else { 0 }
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
    if let Some(creem) = state.providers.creem() {
        let db = state.pool.get().await?;
        let Some(account) = person_account(&**db, user).await? else {
            return Err(refused(StatusCode::CONFLICT, "no_account"));
        };
        let sealed: Option<Vec<u8>> = db
            .query_opt("select email_enc from users where id = $1", &[&user])
            .await?
            .map(|r| r.try_get("email_enc"))
            .transpose()?
            .flatten();
        let email = sealed.map(|s| state.data_key.open_email(&s)).transpose()?;
        let trial_days =
            trial_days_left(billing::trial_until(&plan_of(&**db, user).await?), now_ms());
        drop(db);
        let success = app_url
            .join("/billing/return")
            .map_err(|e| ApiError::Internal(e.to_string()))?;
        let account = account.to_string();
        let url = creem
            .checkout(&Checkout {
                account_id: &account,
                price: price.id,
                email: email.as_deref(),
                success_url: success.as_str(),
                trial_days,
            })
            .await
            .map_err(|e| ApiError::Internal(e.to_string()))?;
        return Ok(Json(json!({ "url": url })).into_response());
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
    let started = trial::start_trial(
        &mut db,
        &state.data_key,
        &billing.trial,
        user,
        trial::TrialFrom::of(body.platform.as_ref(), body.entry.as_ref()),
        now_ms(),
    )
    .await?;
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
    if state.config.billing.is_none() {
        return Err(refused(StatusCode::NOT_FOUND, "no_billing"));
    }
    if let Some(creem) = state.providers.creem() {
        // Its latest Creem subscription's customer (Play's is managed in Play).
        let customer: Option<String> = state
            .pool
            .get()
            .await?
            .query_opt(
                "select s.customer_id from subscriptions s
                 join billing_accounts a on a.id = s.account_id
                 where a.person_id = $1 and s.provider = 'creem'
                   and s.customer_id is not null
                 order by s.updated_at desc limit 1",
                &[&user],
            )
            .await?
            .map(|r| r.try_get("customer_id"))
            .transpose()?;
        let Some(customer) = customer.filter(|c| !c.is_empty()) else {
            return Err(refused(StatusCode::NOT_FOUND, "no_subscription"));
        };
        let url = creem
            .portal(&customer)
            .await
            .map_err(|e| ApiError::Internal(e.to_string()))?;
        return Ok(Json(json!({ "url": url })).into_response());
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

/// POST /api/billing/creem: Creem's webhooks, signed; the subscription is then fetched and
/// applied. Errors answer 500: Creem tries again (its retries keep the event's ID).
async fn creem_webhook(
    state: &AppRef,
    headers: &HeaderMap,
    body: &Bytes,
) -> Result<Response, ApiError> {
    let Some(creem) = state.providers.get("creem") else {
        return Err(refused(StatusCode::NOT_FOUND, "no_provider"));
    };
    let Some(config) = state.providers.creem().map(|c| &c.config) else {
        return Err(refused(StatusCode::NOT_FOUND, "no_provider"));
    };
    // `c.req.text()`: the body as UTF-8, what isn't replaced.
    let text = String::from_utf8_lossy(body);
    let signature = headers
        .get("creem-signature")
        .map(|v| String::from_utf8_lossy(v.as_bytes()).into_owned());
    if !creem_signed(&config.webhook_secret, &text, signature.as_deref()) {
        return Err(refused(StatusCode::UNAUTHORIZED, "invalid_signature"));
    }
    let Ok(event) = serde_json::from_str::<Value>(&text) else {
        return Err(refused(StatusCode::BAD_REQUEST, "invalid_body"));
    };
    let Some(event_id) = event.get("id").and_then(Value::as_str) else {
        return Err(refused(StatusCode::BAD_REQUEST, "invalid_body"));
    };
    let Some(subscription) = creem_event_subscription(&event) else {
        return Ok(no_content());
    };
    let kind = event
        .get("eventType")
        .and_then(Value::as_str)
        .unwrap_or_default();
    let done = report(
        &state.pool,
        creem,
        subscription,
        Event {
            id: event_id,
            kind,
            payload: Some(event.clone()),
            ended: kind == "dispute.created",
        },
    )
    .await?;
    if matches!(
        done.outcome,
        Outcome::Applied(billing::Applied::NoAccount) | Outcome::Claimed
    ) {
        tracing::error!(
            "billing: creem {kind} {event_id}: {}",
            match done.outcome {
                Outcome::Claimed => "claimed",
                _ => "no_account",
            }
        );
    }
    // Not in the config (yet): Creem tries again until it is.
    if done.outcome == Outcome::UnknownProduct {
        return Err(refused(
            StatusCode::INTERNAL_SERVER_ERROR,
            "unknown_product",
        ));
    }
    notify_account(
        state,
        done.sub.as_ref().and_then(|s| s.account_id.as_deref()),
    )
    .await;
    Ok(no_content())
}

/// POST /api/billing/verify: a purchase in an app store (the Play build; Apple later), applied
/// at once.
async fn verify(state: &AppRef, user: Uuid, body: &VerifyBody) -> Result<Response, ApiError> {
    if body.provider != "google_play" {
        return Err(invalid("Invalid type: Expected \"google_play\""));
    }
    let token_len = js_len(&body.token);
    let product_len = js_len(&body.product);
    if token_len == 0 || token_len > 4096 || product_len == 0 || product_len > 200 {
        return Err(invalid("Invalid length"));
    }
    let Some(billing) = state.config.billing.as_ref() else {
        return Err(refused(StatusCode::NOT_FOUND, "no_billing"));
    };
    let (Some(provider), Some(play)) =
        (state.providers.get(&body.provider), state.providers.play())
    else {
        return Err(refused(StatusCode::NOT_FOUND, "no_store"));
    };
    let token = body.token.as_str();
    let Some(account) = person_account(&**state.pool.get().await?, user).await? else {
        return Err(refused(StatusCode::CONFLICT, "no_account"));
    };
    let account = account.to_string();
    // The cheap checks first; report() fetches it again and applies it.
    let sub = match play.current(token).await {
        Ok(sub) => sub,
        // A token the store doesn't know (400, 404); anything else is ours to retry.
        Err(e) if e.status == 400 || e.status == 404 => {
            return Err(refused(StatusCode::BAD_REQUEST, "unknown_purchase"));
        }
        Err(e) => return Err(ApiError::Internal(e.to_string())),
    };
    let Some(sub) = sub.filter(|s| s.product == body.product) else {
        return Err(refused(StatusCode::BAD_REQUEST, "unknown_purchase"));
    };
    if sub.price_id.is_none() {
        return Err(refused(StatusCode::BAD_REQUEST, "unknown_product"));
    }
    // Bought for someone else's account (its app session, or a shared phone).
    if sub
        .account_id
        .as_deref()
        .is_some_and(|a| !a.is_empty() && a != account)
    {
        return Err(refused(StatusCode::FORBIDDEN, "wrong_account"));
    }
    let id = format!("verify-{}", crate::feedback::random_uuid());
    let done = report(
        &state.pool,
        provider,
        token,
        Event {
            id: &id,
            kind: "verify",
            payload: None,
            ended: false,
        },
    )
    .await?;
    // Continues another account's subscription: never moved.
    if done.outcome == Outcome::Claimed {
        return Err(refused(StatusCode::CONFLICT, "claimed"));
    }
    if done.outcome == Outcome::Applied(billing::Applied::NoAccount)
        || done.sub.as_ref().and_then(|s| s.account_id.as_deref()) != Some(account.as_str())
    {
        return Err(refused(StatusCode::FORBIDDEN, "wrong_account"));
    }
    notify(state, user);
    if done.outcome == Outcome::Applied(billing::Applied::Duplicate) {
        return Err(refused(StatusCode::CONFLICT, "already_subscribed"));
    }
    let keep = i64::try_from(billing.trial.keep_days).ok();
    let plan = plan_of(&**state.pool.get().await?, user).await?;
    Ok(Json(json!({ "plan": plan_info(Some(&plan), now_ms(), keep) })).into_response())
}

/// POST /api/billing/google: Google Play's real-time developer notifications (a Pub/Sub push),
/// signed by the push subscription's service account. Errors answer 500: Pub/Sub delivers it
/// again.
async fn google_push(
    state: &AppRef,
    headers: &HeaderMap,
    body: &Bytes,
) -> Result<Response, ApiError> {
    let (Some(provider), Some(play)) = (state.providers.get("google_play"), state.providers.play())
    else {
        return Err(refused(StatusCode::NOT_FOUND, "no_provider"));
    };
    let authorization = headers
        .get(http::header::AUTHORIZATION)
        .map(|v| String::from_utf8_lossy(v.as_bytes()).into_owned());
    if !play.push_signed(authorization.as_deref()).await {
        return Err(refused(StatusCode::UNAUTHORIZED, "unauthenticated"));
    }
    // Pub/Sub would retry a non-2xx for days: a body nobody can read is dropped.
    let Some((message_id, note)) = google_note(body) else {
        return Ok(no_content());
    };
    if message_id.is_empty()
        || note.get("packageName").and_then(Value::as_str)
            != Some(play.config.package_name.as_str())
    {
        return Ok(no_content());
    }
    let sub = note
        .get("subscriptionNotification")
        .filter(|v| !v.is_null());
    let voided = note
        .get("voidedPurchaseNotification")
        .filter(|v| !v.is_null());
    let token = match sub
        .and_then(|s| s.get("purchaseToken"))
        .filter(|t| !t.is_null())
    {
        Some(t) => t.as_str(),
        None => voided
            .filter(|v| v.get("productType").and_then(Value::as_f64) == Some(1.0))
            .and_then(|v| v.get("purchaseToken"))
            .and_then(Value::as_str),
    };
    let Some(token) = token.filter(|t| !t.is_empty()).map(str::to_owned) else {
        return Ok(no_content());
    };
    let kind = sub.map_or_else(
        || "play.voided".to_owned(),
        |s| notification_kind(s.get("notificationType").unwrap_or(&Value::Null)),
    );
    let ended = voided.is_some();
    let done = report(
        &state.pool,
        provider,
        &token,
        Event {
            id: &message_id,
            kind: &kind,
            payload: Some(note),
            // A refund or chargeback: it ends now.
            ended,
        },
    )
    .await?;
    if matches!(
        done.outcome,
        Outcome::Applied(billing::Applied::NoAccount) | Outcome::Claimed
    ) {
        tracing::error!(
            "billing: play notification {message_id}: {}",
            match done.outcome {
                Outcome::Claimed => "claimed",
                _ => "no_account",
            }
        );
    }
    // Not in the config (yet): Pub/Sub delivers it again until it is.
    if done.outcome == Outcome::UnknownProduct {
        return Err(refused(
            StatusCode::INTERNAL_SERVER_ERROR,
            "unknown_product",
        ));
    }
    notify_account(
        state,
        done.sub.as_ref().and_then(|s| s.account_id.as_deref()),
    )
    .await;
    Ok(no_content())
}

/// A Pub/Sub push's message ID and Play's notification in its data (base64 JSON); None: a body
/// nobody can read.
fn google_note(body: &Bytes) -> Option<(String, Value)> {
    let push: Value = serde_json::from_slice(body).ok()?;
    let message = push.get("message").filter(|m| !m.is_null());
    let message_id = match message.and_then(|m| m.get("messageId")) {
        None | Some(Value::Null) => String::new(),
        Some(Value::String(id)) => id.clone(),
        Some(other) => other.to_string(),
    };
    let data = message
        .and_then(|m| m.get("data"))
        .and_then(Value::as_str)
        .unwrap_or_default();
    let decoded = base64_loose(data);
    let note: Value = serde_json::from_str(&String::from_utf8_lossy(&decoded)).ok()?;
    Some((message_id, note))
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
        |State(state): State<AppRef>,
         caller: Caller,
         JsonBody(body): JsonBody<VerifyBody>| async move {
            verify(&state, caller.session.user.id, &body).await
        },
    )?
    .route_with_limit(
        "POST /api/billing/creem",
        256 * 1024,
        |State(state): State<AppRef>, headers: HeaderMap, RawBody(body): RawBody| async move {
            creem_webhook(&state, &headers, &body).await
        },
    )?
    .route_with_limit(
        "POST /api/billing/google",
        64 * 1024,
        |State(state): State<AppRef>, headers: HeaderMap, RawBody(body): RawBody| async move {
            google_push(&state, &headers, &body).await
        },
    )?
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
