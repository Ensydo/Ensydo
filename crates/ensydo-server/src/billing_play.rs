//! Google Play Billing: billing-play.ts. Purchases in the Play build, through the Play Developer
//! API (`purchases.subscriptionsv2`), signed in with a service account ([`crate::google_auth`]).
//!
//! - The app buys with the billing account's UUID as `obfuscatedExternalAccountId` and hands the
//!   purchase token to POST /billing/verify, so the plan shows at once.
//! - Real-time developer notifications come as Pub/Sub pushes to /billing/google, signed with an
//!   OIDC token of the push subscription's service account ([`PlayProvider::push_signed`]); they
//!   only say "look again".
//! - A new purchase is acknowledged once stored (else Google refunds it after 3 days); one that
//!   must not count (`duplicate`, or no account of ours) isn't, and a duplicate is revoked with a
//!   full refund at once.
//! - An upgrade or a resubscribe is a new purchase token whose `linkedPurchaseToken` is the old
//!   one: the same subscription row.
//! - Bought during our free trial: a free-trial offer for the days left (`trial-<n>d`), so Play
//!   bills when our trial ends (`trialing`). Play may sell the base plan at once anyway: then it's
//!   `active` and our trial ends now (`endsTrial`).
//!
//! The push tokens are checked as google-auth-library's `verifySignedJwtWithCertsAsync` does, with
//! Google's keys from its JWK endpoint (the same keys as the PEM certificates TS reads).

use std::collections::BTreeMap;
use std::sync::Arc;
use std::time::Duration;

use axum::body::Body;
use base64ct::{Base64Unpadded, Encoding};
use http::{Method, Request, header};
use rsa::pkcs1v15::{Signature, VerifyingKey};
use rsa::signature::Verifier;
use rsa::{BoxedUint, PublicKey};
use serde_json::{Value, json};
use sha2::Sha256;
use tokio::sync::Mutex;
use tokio::time::Instant;

use crate::billing::Applied;
use crate::billing_providers::ProviderSubscription;
use crate::config::{PlayConfig, PriceId};
use crate::google_auth::ServiceAccountToken;
use crate::outbound::{self, Client};

/// The Play Developer API's applications (`API`).
const API: &str = "https://androidpublisher.googleapis.com/androidpublisher/v3/applications/";
/// Google's OIDC signing keys, as JWKs.
const CERTS: &str = "https://www.googleapis.com/oauth2/v3/certs";
/// The service account's token endpoint (gtoken's `GOOGLE_TOKEN_URL`).
const TOKEN: &str = "https://oauth2.googleapis.com/token";
/// `SCOPE`
const SCOPE: &str = "https://www.googleapis.com/auth/androidpublisher";
/// How long one call may take (`AbortSignal.timeout(15_000)`).
const TIMEOUT: Duration = Duration::from_secs(15);
/// The most of an answer read.
const MAX_ANSWER: usize = 1024 * 1024;
/// The OIDC token's issuers.
const ISSUERS: [&str; 2] = ["accounts.google.com", "https://accounts.google.com"];
/// google-auth-library's `CLOCK_SKEW_SECS_`.
const CLOCK_SKEW_SECS: f64 = 300.0;
/// google-auth-library's `MAX_TOKEN_LIFETIME_SECS_`.
const MAX_TOKEN_LIFETIME_SECS: f64 = 86_400.0;

/// States of a paid purchase, which is acknowledged (`ACKNOWLEDGED_STATES`).
const ACKNOWLEDGED_STATES: [&str; 3] = [
    "SUBSCRIPTION_STATE_ACTIVE",
    "SUBSCRIPTION_STATE_IN_GRACE_PERIOD",
    "SUBSCRIPTION_STATE_CANCELED",
];

/// A failed call: `PlayError`. `status` is the API's HTTP status (0: no answer); `reason` its
/// error's first reason, or its status.
#[derive(Debug, thiserror::Error)]
#[error("{message}")]
pub struct PlayError {
    /// The API's status.
    pub status: u16,
    /// Google's reason (`invalidPurchaseState`, ...), or empty.
    pub reason: String,
    /// For the log.
    pub message: String,
}

impl PlayError {
    fn new(status: u16, reason: &str, message: impl Into<String>) -> Self {
        Self {
            status,
            reason: reason.to_owned(),
            message: message.into(),
        }
    }

    /// Already revoked or expired: nothing left to stop.
    fn nothing_left(&self) -> bool {
        self.status == 410 || self.reason == "invalidPurchaseState"
    }
}

/// `NOTIFICATIONS`: subscriptionNotification.notificationType, for the event's kind.
fn notification_name(kind: i64) -> Option<&'static str> {
    Some(match kind {
        1 => "recovered",
        2 => "renewed",
        3 => "canceled",
        4 => "purchased",
        5 => "on_hold",
        6 => "in_grace_period",
        7 => "restarted",
        9 => "deferred",
        10 => "paused",
        11 => "pause_schedule_changed",
        12 => "revoked",
        13 => "expired",
        17 => "items_changed",
        18 => "cancellation_scheduled",
        19 => "price_change_updated",
        20 => "pending_purchase_canceled",
        _ => return None,
    })
}

/// `notificationKind`: `play.<name>`, or the type itself as JavaScript writes it.
#[must_use]
pub fn notification_kind(kind: &Value) -> String {
    let known = match kind {
        Value::Number(n) => n.as_i64(),
        Value::String(s) => s.parse().ok(),
        _ => None,
    }
    .and_then(notification_name);
    match (known, kind) {
        (Some(name), _) => format!("play.{name}"),
        (None, Value::String(s)) => format!("play.{s}"),
        (None, Value::Null) => "play.null".to_owned(),
        (None, other) => format!("play.{other}"),
    }
}

/// `trial-<n>d`: an offer for the free trial's days left.
fn is_trial_tag(tag: &str) -> bool {
    tag.strip_prefix("trial-")
        .and_then(|t| t.strip_suffix('d'))
        .is_some_and(|n| !n.is_empty() && n.bytes().all(|b| b.is_ascii_digit()))
}

/// Play's subscription as ours: `playState`.
///
/// # Errors
/// A state Google doesn't document, or an expiry that doesn't parse.
pub fn play_state(
    token: &str,
    s: &Value,
    at: i64,
    price_of: impl Fn(&str, Option<&str>) -> Option<PriceId>,
) -> Result<ProviderSubscription, PlayError> {
    let line = s.get("lineItems").and_then(|l| l.get(0));
    let field = |name: &str| line.and_then(|l| l.get(name));
    let product = field("productId")
        .and_then(Value::as_str)
        .unwrap_or_default()
        .to_owned();
    let renews = field("autoRenewingPlan")
        .and_then(|p| p.get("autoRenewEnabled"))
        .and_then(Value::as_bool)
        .unwrap_or(false);
    let phase = field("offerPhase").filter(|p| !p.is_null());
    let offer = field("offerDetails");
    // In its free-trial phase (a `trial-<n>d` offer): billed from its end.
    let trial = phase.is_some_and(|p| truthy(p.get("freeTrial")))
        || (phase.is_none()
            && offer
                .and_then(|o| o.get("offerTags"))
                .and_then(Value::as_array)
                .is_some_and(|tags| tags.iter().filter_map(Value::as_str).any(is_trial_tag)));
    let state = s.get("subscriptionState").and_then(Value::as_str);
    let status = match state {
        // Cancelled: Google keeps it to the end of the paid time.
        Some("SUBSCRIPTION_STATE_ACTIVE" | "SUBSCRIPTION_STATE_CANCELED") => "active",
        // Payment failed, Google retries (with access in its grace period).
        Some("SUBSCRIPTION_STATE_IN_GRACE_PERIOD") => "past_due",
        // No access until paid or resumed; or bought, not paid yet (cash): taken, no sync yet.
        Some(
            "SUBSCRIPTION_STATE_ON_HOLD"
            | "SUBSCRIPTION_STATE_PAUSED"
            | "SUBSCRIPTION_STATE_PENDING",
        ) => "paused",
        Some("SUBSCRIPTION_STATE_EXPIRED" | "SUBSCRIPTION_STATE_PENDING_PURCHASE_CANCELED") => {
            "canceled"
        }
        _ => {
            return Err(PlayError::new(
                0,
                "unknown_state",
                format!(
                    "play: unknown state {}",
                    state.map_or_else(|| "undefined".to_owned(), str::to_owned)
                ),
            ));
        }
    };
    let period_end = match field("expiryTime") {
        Some(Value::String(t)) if !t.is_empty() => Some(
            t.parse::<jiff::Timestamp>()
                .map_err(|_| PlayError::new(0, "bad_expiry", format!("play: bad expiry {t}")))?
                .as_millisecond(),
        ),
        _ => None,
    };
    let base_plan = offer
        .and_then(|o| o.get("basePlanId"))
        .and_then(Value::as_str);
    Ok(ProviderSubscription {
        external_id: token.to_owned(),
        account_id: s
            .get("externalAccountIdentifiers")
            .and_then(|e| e.get("obfuscatedExternalAccountId"))
            .and_then(Value::as_str)
            .map(str::to_owned),
        customer_id: None,
        price_id: price_of(&product, base_plan),
        product,
        status: if status == "active" && trial {
            "trialing"
        } else {
            status
        }
        .to_owned(),
        period_end,
        cancel_at_period_end: status != "canceled" && !renews,
        at,
        replaces: s
            .get("linkedPurchaseToken")
            .and_then(Value::as_str)
            .filter(|t| !t.is_empty())
            .map(str::to_owned),
        ends_trial: !trial,
        raw: s.clone(),
    })
}

/// JavaScript's truthiness, for the JSON values Google sends.
fn truthy(v: Option<&Value>) -> bool {
    match v {
        None | Some(Value::Null) => false,
        Some(Value::Bool(b)) => *b,
        Some(Value::Number(n)) => n.as_f64().is_some_and(|f| f != 0.0),
        Some(Value::String(s)) => !s.is_empty(),
        Some(Value::Array(_) | Value::Object(_)) => true,
    }
}

/// `Buffer.from(s, 'base64')`: either alphabet, padding optional, other characters skipped.
#[must_use]
pub fn base64_loose(s: &str) -> Vec<u8> {
    let mut clean: String = s
        .chars()
        .take_while(|c| *c != '=')
        .filter_map(|c| match c {
            '-' => Some('+'),
            '_' => Some('/'),
            c if c.is_ascii_alphanumeric() || c == '+' || c == '/' => Some(c),
            _ => None,
        })
        .collect();
    // A lone last character holds no whole byte: Node drops it.
    if clean.len() % 4 == 1 {
        clean.pop();
    }
    Base64Unpadded::decode_vec(&clean).unwrap_or_default()
}

/// Where the provider's calls go: Google's own, or stand-ins (tests).
#[derive(Debug, Clone)]
pub struct PlayEndpoints {
    /// The Play Developer API's `applications/` (ends in `/`).
    pub api: String,
    /// Google's OIDC keys (JWKs).
    pub certs: String,
    /// The service account's token endpoint.
    pub token: String,
}

impl Default for PlayEndpoints {
    fn default() -> Self {
        Self {
            api: API.to_owned(),
            certs: CERTS.to_owned(),
            token: TOKEN.to_owned(),
        }
    }
}

/// Google's keys, until they're due again.
struct Certs {
    keys: BTreeMap<String, PublicKey>,
    until: Instant,
}

/// Play's API, for one server's config: `PlayProvider`.
pub struct PlayProvider {
    /// The settings.
    pub config: PlayConfig,
    endpoints: PlayEndpoints,
    http: Client,
    token: ServiceAccountToken,
    certs: Mutex<Option<Certs>>,
}

impl std::fmt::Debug for PlayProvider {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_struct("PlayProvider")
            .field("package", &self.config.package_name)
            .finish_non_exhaustive()
    }
}

impl PlayProvider {
    /// The provider for `config`, against Google.
    ///
    /// # Errors
    /// The service account's key isn't an RSA key, or the HTTP client can't be made.
    pub fn new(config: PlayConfig) -> Result<Self, String> {
        let http = Client::public().map_err(|e| e.to_string())?;
        Self::build(config, PlayEndpoints::default(), http)
    }

    /// The provider against stand-ins for Google's endpoints (any address: tests).
    ///
    /// # Errors
    /// As [`Self::new`].
    pub fn with_endpoints(config: PlayConfig, endpoints: PlayEndpoints) -> Result<Self, String> {
        let http = Client::trusted().map_err(|e| e.to_string())?;
        Self::build(config, endpoints, http)
    }

    fn build(config: PlayConfig, endpoints: PlayEndpoints, http: Client) -> Result<Self, String> {
        let token = ServiceAccountToken::with_parts(
            &config.credentials,
            SCOPE,
            http.clone(),
            &endpoints.token,
            Arc::new(crate::push::unix_now),
        )
        .map_err(|e| format!("PLAY_SERVICE_ACCOUNT: {e}"))?;
        Ok(Self {
            config,
            endpoints,
            http,
            token,
            certs: Mutex::new(None),
        })
    }

    async fn call(
        &self,
        method: Method,
        path: &str,
        body: Option<&Value>,
    ) -> Result<Value, PlayError> {
        let fail =
            |e: &dyn std::fmt::Display| PlayError::new(0, "", format!("play {method} {path}: {e}"));
        let token =
            self.token.access_token().await.map_err(|e| {
                PlayError::new(0, "no_token", format!("play: no access token: {e}"))
            })?;
        let url = format!(
            "{}{}/purchases/{path}",
            self.endpoints.api,
            crate::two_step::uri_component(&self.config.package_name)
        );
        let mut req = Request::builder()
            .method(method.clone())
            .uri(url)
            .header(header::AUTHORIZATION, format!("Bearer {}", token.as_str()));
        if body.is_some() {
            req = req.header(header::CONTENT_TYPE, "application/json");
        }
        let req = req
            .body(body.map_or_else(Body::empty, |b| Body::from(b.to_string())))
            .map_err(|e| fail(&e))?;
        let deadline = Instant::now() + TIMEOUT;
        let res = self.http.send(req, deadline).await.map_err(|e| fail(&e))?;
        let status = res.status();
        let bytes = outbound::read_body(res.into_body(), MAX_ANSWER, deadline)
            .await
            .map_err(|e| fail(&e))?;
        let text = String::from_utf8_lossy(&bytes);
        if !status.is_success() {
            let reason = serde_json::from_str::<Value>(&text)
                .ok()
                .and_then(|e| {
                    let error = e.get("error")?;
                    error
                        .get("errors")
                        .and_then(|l| l.get(0))
                        .and_then(|r| r.get("reason"))
                        .or_else(|| error.get("status"))
                        .and_then(Value::as_str)
                        .map(str::to_owned)
                })
                .unwrap_or_default();
            return Err(PlayError::new(
                status.as_u16(),
                &reason,
                format!("play {method} {path}: {} {text}", status.as_u16()),
            ));
        }
        if text.is_empty() {
            return Ok(json!({}));
        }
        serde_json::from_str(&text).map_err(|e| fail(&e))
    }

    /// Our price for a Play product and base plan: `priceOf`.
    #[must_use]
    pub fn price_of(&self, product: &str, base_plan: Option<&str>) -> Option<PriceId> {
        self.config
            .products
            .iter()
            .find(|(_, p)| {
                p.product == product
                    && p.plan
                        .as_deref()
                        .is_none_or(|plan| plan.is_empty() || Some(plan) == base_plan)
            })
            .map(|(id, _)| *id)
    }

    fn sub(token: &str) -> String {
        format!(
            "subscriptionsv2/tokens/{}",
            crate::two_step::uri_component(token)
        )
    }

    /// The purchase as Play holds it; None: gone (expired over 60 days ago, 410). Anything else
    /// (a wrong package, a bad key) is an error, never "all are gone": `fetchSubscription`.
    ///
    /// # Errors
    /// Play's API failing.
    pub async fn fetch_subscription(&self, token: &str) -> Result<Option<Value>, PlayError> {
        match self.call(Method::GET, &Self::sub(token), None).await {
            Ok(s) => Ok(Some(s)),
            Err(e) if e.status == 410 => Ok(None),
            Err(e) => Err(e),
        }
    }

    /// Its current state; None: gone (`current`).
    ///
    /// # Errors
    /// Play's API failing, or an answer [`play_state`] can't read.
    pub async fn current(&self, token: &str) -> Result<Option<ProviderSubscription>, PlayError> {
        let at = jiff::Timestamp::now().as_millisecond();
        let Some(s) = self.fetch_subscription(token).await? else {
            return Ok(None);
        };
        play_state(token, &s, at, |p, b| self.price_of(p, b)).map(Some)
    }

    /// Revoked with a full refund: it ends at once (paying twice must be impossible): `refund`.
    ///
    /// # Errors
    /// Play's API failing.
    pub async fn refund(&self, token: &str) -> Result<(), PlayError> {
        let body = json!({ "revocationContext": { "fullRefund": {} } });
        match self
            .call(
                Method::POST,
                &format!("{}:revoke", Self::sub(token)),
                Some(&body),
            )
            .await
        {
            Err(e) if !e.nothing_left() => Err(e),
            _ => Ok(()),
        }
    }

    /// Its account is deleted: no further payments (it runs out at the period's end at Google):
    /// `cancel`.
    ///
    /// # Errors
    /// Play's API failing.
    pub async fn cancel(&self, token: &str) -> Result<(), PlayError> {
        let body = json!({
            "cancellationContext": { "cancellationType": "DEVELOPER_REQUESTED_STOP_PAYMENTS" }
        });
        match self
            .call(
                Method::POST,
                &format!("{}:cancel", Self::sub(token)),
                Some(&body),
            )
            .await
        {
            Err(e) if !e.nothing_left() => Err(e),
            _ => Ok(()),
        }
    }

    /// Acknowledges a new purchase once it counts for an account of ours: `settle`.
    ///
    /// # Errors
    /// Play's API failing.
    pub async fn settle(
        &self,
        sub: &ProviderSubscription,
        applied: Applied,
    ) -> Result<(), PlayError> {
        let raw = &sub.raw;
        if raw.get("acknowledgementState").and_then(Value::as_str)
            != Some("ACKNOWLEDGEMENT_STATE_PENDING")
        {
            return Ok(());
        }
        if matches!(applied, Applied::Duplicate | Applied::NoAccount) {
            return Ok(());
        }
        // Only once paid (a pending one is acknowledged when it is).
        let state = raw.get("subscriptionState").and_then(Value::as_str);
        if !state.is_some_and(|s| ACKNOWLEDGED_STATES.contains(&s)) {
            return Ok(());
        }
        let path = format!(
            "subscriptions/{}/tokens/{}:acknowledge",
            crate::two_step::uri_component(&sub.product),
            crate::two_step::uri_component(&sub.external_id)
        );
        self.call(Method::POST, &path, Some(&json!({})))
            .await
            .map(drop)
    }

    /// Google's signing keys: cached as its answer says (`Cache-Control: max-age`).
    async fn keys(&self) -> Result<BTreeMap<String, PublicKey>, String> {
        let mut cache = self.certs.lock().await;
        if let Some(c) = cache.as_ref()
            && c.until > Instant::now()
        {
            return Ok(c.keys.clone());
        }
        let req = Request::get(&self.endpoints.certs)
            .body(Body::empty())
            .map_err(|e| e.to_string())?;
        let deadline = Instant::now() + TIMEOUT;
        let res = self
            .http
            .send(req, deadline)
            .await
            .map_err(|e| e.to_string())?;
        if !res.status().is_success() {
            return Err(format!("google certs: {}", res.status()));
        }
        let max_age = res
            .headers()
            .get(header::CACHE_CONTROL)
            .and_then(|v| v.to_str().ok())
            .and_then(|v| {
                v.split(',')
                    .find_map(|d| d.trim().strip_prefix("max-age="))
                    .and_then(|n| n.parse::<u64>().ok())
            })
            .unwrap_or(0);
        let bytes = outbound::read_body(res.into_body(), MAX_ANSWER, deadline)
            .await
            .map_err(|e| e.to_string())?;
        let jwks: Value = serde_json::from_slice(&bytes).map_err(|e| e.to_string())?;
        let mut keys = BTreeMap::new();
        for jwk in jwks
            .get("keys")
            .and_then(Value::as_array)
            .into_iter()
            .flatten()
        {
            let text = |name: &str| jwk.get(name).and_then(Value::as_str);
            let (Some(kid), Some(n), Some(e), Some("RSA")) =
                (text("kid"), text("n"), text("e"), text("kty"))
            else {
                continue;
            };
            let n = BoxedUint::from_be_slice_vartime(&base64_loose(n));
            let e = BoxedUint::from_be_slice_vartime(&base64_loose(e));
            if let Ok(key) = PublicKey::new(n, e) {
                keys.insert(kid.to_owned(), key);
            }
        }
        *cache = Some(Certs {
            keys: keys.clone(),
            // At most a day: a bad header can't keep old keys (or overflow the clock).
            until: Instant::now() + Duration::from_secs(max_age.min(86_400)),
        });
        Ok(keys)
    }

    /// Whether a Pub/Sub push comes from our push subscription: its `Authorization: Bearer` OIDC
    /// token is Google's, for our audience, of the subscription's service account
    /// (`pushSigned`).
    pub async fn push_signed(&self, authorization: Option<&str>) -> bool {
        let Some(jwt) = authorization.and_then(|a| a.strip_prefix("Bearer ")) else {
            return false;
        };
        let Ok(keys) = self.keys().await else {
            return false;
        };
        let now = f64_secs(jiff::Timestamp::now());
        verify_push(jwt, &keys, now, &self.config.push.audience)
            .is_some_and(|claims| self.claims_ours(&claims))
    }

    fn claims_ours(&self, claims: &Value) -> bool {
        let verified = match claims.get("email_verified") {
            Some(Value::Bool(b)) => *b,
            Some(Value::String(s)) => s == "true",
            _ => false,
        };
        claims.get("email").and_then(Value::as_str)
            == Some(self.config.push.service_account.as_str())
            && verified
    }
}

#[expect(
    clippy::cast_precision_loss,
    reason = "Unix milliseconds fit an f64 exactly, as JavaScript's Date"
)]
fn f64_secs(t: jiff::Timestamp) -> f64 {
    t.as_millisecond() as f64 / 1000.0
}

/// `Number(x)` for a claim's time: a number, or a string of one. None: NaN or falsy.
fn claim_time(v: Option<&Value>) -> Option<f64> {
    let n = match v? {
        Value::Number(n) => n.as_f64()?,
        Value::String(s) if !s.is_empty() => s.trim().parse::<f64>().ok()?,
        _ => return None,
    };
    (n != 0.0 && n.is_finite()).then_some(n)
}

/// google-auth-library's `verifySignedJwtWithCertsAsync`: the token's claims, if `keys` signed it
/// (RS256), it's in its time (with five minutes' skew, at most a day ahead), Google issued it and
/// it's for `audience`.
fn verify_push(
    jwt: &str,
    keys: &BTreeMap<String, PublicKey>,
    now: f64,
    audience: &str,
) -> Option<Value> {
    let mut parts = jwt.split('.');
    let (Some(head), Some(body), Some(sig), None) =
        (parts.next(), parts.next(), parts.next(), parts.next())
    else {
        return None;
    };
    let envelope: Value = serde_json::from_slice(&base64_loose(head)).ok()?;
    let claims: Value = serde_json::from_slice(&base64_loose(body)).ok()?;
    let key = keys.get(envelope.get("kid")?.as_str()?)?;
    let signature = Signature::try_from(base64_loose(sig).as_slice()).ok()?;
    VerifyingKey::<Sha256>::new(key.clone())
        .verify(format!("{head}.{body}").as_bytes(), &signature)
        .ok()?;
    let iat = claim_time(claims.get("iat"))?;
    let exp = claim_time(claims.get("exp"))?;
    if exp >= now + MAX_TOKEN_LIFETIME_SECS {
        return None;
    }
    if now < iat - CLOCK_SKEW_SECS || now > exp + CLOCK_SKEW_SECS {
        return None;
    }
    let iss = claims.get("iss").and_then(Value::as_str)?;
    if !ISSUERS.contains(&iss) || claims.get("aud").and_then(Value::as_str) != Some(audience) {
        return None;
    }
    Some(claims)
}

#[cfg(test)]
mod tests {
    use rsa::pkcs1v15::SigningKey;
    use rsa::signature::{SignatureEncoding, Signer};
    use rsa::traits::PublicKeyParts;

    use super::*;

    fn key() -> &'static rsa::PrivateKey {
        static KEY: std::sync::OnceLock<rsa::PrivateKey> = std::sync::OnceLock::new();
        KEY.get_or_init(|| rsa::PrivateKey::new(&mut getrandom::SysRng, 2048).unwrap())
    }

    fn b64(bytes: &[u8]) -> String {
        base64ct::Base64UrlUnpadded::encode_string(bytes)
    }

    fn jwt(header: &Value, claims: &Value) -> String {
        let signed = format!(
            "{}.{}",
            b64(header.to_string().as_bytes()),
            b64(claims.to_string().as_bytes())
        );
        let sig = SigningKey::<Sha256>::new(key().clone()).sign(signed.as_bytes());
        format!("{signed}.{}", b64(&sig.to_vec()))
    }

    fn keys() -> BTreeMap<String, PublicKey> {
        let public = key().to_public_key();
        let n = BoxedUint::from_be_slice_vartime(&public.n().to_be_bytes());
        let e = BoxedUint::from_be_slice_vartime(&public.e().to_be_bytes());
        BTreeMap::from([("k1".to_owned(), PublicKey::new(n, e).unwrap())])
    }

    const NOW: f64 = 1_800_000_000.0;

    fn claims() -> Value {
        json!({
            "iss": "https://accounts.google.com",
            "aud": "https://app.test/api/billing/google",
            "email": "push@proj.iam.gserviceaccount.com",
            "email_verified": true,
            "iat": NOW - 10.0,
            "exp": NOW + 3590.0,
        })
    }

    #[test]
    fn push_tokens() {
        let aud = "https://app.test/api/billing/google";
        let head = json!({ "alg": "RS256", "kid": "k1", "typ": "JWT" });
        let ok = jwt(&head, &claims());
        assert!(verify_push(&ok, &keys(), NOW, aud).is_some());
        // Another audience, issuer, key or a changed payload.
        assert!(verify_push(&ok, &keys(), NOW, "https://other.test").is_none());
        let mut c = claims();
        c["iss"] = json!("https://evil.test");
        assert!(verify_push(&jwt(&head, &c), &keys(), NOW, aud).is_none());
        let other = json!({ "alg": "RS256", "kid": "k2" });
        assert!(verify_push(&jwt(&other, &claims()), &keys(), NOW, aud).is_none());
        let mut parts: Vec<&str> = ok.split('.').collect();
        let forged = b64(json!({ "aud": aud }).to_string().as_bytes());
        parts[1] = &forged;
        assert!(verify_push(&parts.join("."), &keys(), NOW, aud).is_none());
        // Its time, with five minutes' skew.
        assert!(verify_push(&ok, &keys(), NOW + 3590.0 + 299.0, aud).is_some());
        assert!(verify_push(&ok, &keys(), NOW + 3590.0 + 301.0, aud).is_none());
        assert!(verify_push(&ok, &keys(), NOW - 10.0 - 301.0, aud).is_none());
        let mut c = claims();
        c["exp"] = json!(NOW + 86_400.0);
        assert!(
            verify_push(&jwt(&head, &c), &keys(), NOW, aud).is_none(),
            "too far ahead"
        );
        let mut c = claims();
        c["iat"] = json!(0);
        assert!(
            verify_push(&jwt(&head, &c), &keys(), NOW, aud).is_none(),
            "no issue time"
        );
        assert!(verify_push("a.b", &keys(), NOW, aud).is_none());
    }

    #[test]
    fn states() {
        let price = |p: &str, b: Option<&str>| {
            (p == "sync" && b == Some("yearly")).then_some(PriceId::Year)
        };
        let s = play_state(
            "tok",
            &json!({
                "subscriptionState": "SUBSCRIPTION_STATE_ACTIVE",
                "acknowledgementState": "ACKNOWLEDGEMENT_STATE_PENDING",
                "linkedPurchaseToken": "old",
                "externalAccountIdentifiers": { "obfuscatedExternalAccountId": "acc" },
                "lineItems": [{
                    "productId": "sync",
                    "expiryTime": "2027-01-02T03:04:05.678Z",
                    "autoRenewingPlan": { "autoRenewEnabled": true },
                    "offerDetails": { "basePlanId": "yearly", "offerTags": ["trial-9d"] },
                    "offerPhase": { "freeTrial": {} },
                }],
            }),
            7,
            price,
        )
        .unwrap();
        assert_eq!(s.status, "trialing");
        assert!(!s.ends_trial);
        assert!(!s.cancel_at_period_end);
        assert_eq!(s.price_id, Some(PriceId::Year));
        assert_eq!(s.replaces.as_deref(), Some("old"));
        assert_eq!(s.account_id.as_deref(), Some("acc"));
        assert_eq!(s.period_end, Some(1_798_859_045_678));

        // The base plan sold at once: active, our trial ends; no phase, the tags decide.
        let line = |phase: Value, tags: Value| {
            json!({ "subscriptionState": "SUBSCRIPTION_STATE_CANCELED",
                    "lineItems": [{ "productId": "sync", "offerPhase": phase,
                                    "offerDetails": { "offerTags": tags } }] })
        };
        let s = play_state(
            "t",
            &line(json!({ "basePrice": {} }), json!(["trial-9d"])),
            0,
            price,
        )
        .unwrap();
        assert_eq!(
            (s.status.as_str(), s.ends_trial, s.cancel_at_period_end),
            ("active", true, true)
        );
        let s = play_state("t", &line(Value::Null, json!(["trial-9d"])), 0, price).unwrap();
        assert_eq!(s.status, "trialing");
        let s = play_state("t", &line(Value::Null, json!(["trial-d", "x"])), 0, price).unwrap();
        assert_eq!(s.status, "active");

        for (state, ours) in [
            ("SUBSCRIPTION_STATE_IN_GRACE_PERIOD", "past_due"),
            ("SUBSCRIPTION_STATE_ON_HOLD", "paused"),
            ("SUBSCRIPTION_STATE_PENDING", "paused"),
            ("SUBSCRIPTION_STATE_EXPIRED", "canceled"),
            ("SUBSCRIPTION_STATE_PENDING_PURCHASE_CANCELED", "canceled"),
        ] {
            let s = play_state("t", &json!({ "subscriptionState": state }), 0, price).unwrap();
            assert_eq!(s.status, ours);
        }
        let gone = play_state(
            "t",
            &json!({ "subscriptionState": "SUBSCRIPTION_STATE_EXPIRED" }),
            0,
            price,
        )
        .unwrap();
        assert!(!gone.cancel_at_period_end);
        assert!(play_state("t", &json!({ "subscriptionState": "NEW" }), 0, price).is_err());
        assert!(play_state("t", &json!({}), 0, price).is_err());
    }

    #[test]
    fn kinds_and_base64() {
        assert_eq!(notification_kind(&json!(4)), "play.purchased");
        assert_eq!(notification_kind(&json!("13")), "play.expired");
        assert_eq!(notification_kind(&json!(99)), "play.99");
        assert_eq!(notification_kind(&json!(null)), "play.null");
        assert_eq!(base64_loose("aGk"), b"hi");
        assert_eq!(base64_loose("aGk="), b"hi");
        // Node's own answers: both alphabets, a lone last character dropped, stops at `=`.
        assert_eq!(base64_loose("a+/_-w=="), [107, 239, 255, 251]);
        assert_eq!(base64_loose("aGkhI"), b"hi!");
        assert!(base64_loose("a=Gk").is_empty());
        assert_eq!(base64_loose("aGkh\nIQ"), b"hi!!");
        assert!(base64_loose("").is_empty());
    }
}
