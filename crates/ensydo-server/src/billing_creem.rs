//! Creem (creem.io), the web's merchant of record: billing-creem.ts. Plain HTTP against its REST
//! API (docs.creem.io), through [`crate::outbound`]'s client for hosts the operator named.
//!
//! - Checkout: the billing account's ID goes in the checkout's `metadata.account`, which Creem
//!   copies to the subscription for good. Paid during our free trial: Creem's own trial for the
//!   days left (`trial_period_days`), so billing starts when ours ends (`trialing`).
//! - Webhooks: signed (`creem-signature`, HMAC-SHA256 of the body, hex); only taken as "look
//!   again": the subscription is fetched from the API before it's applied.
//! - Cancelling (the portal): at the period's end (`scheduled_cancel`).

use std::time::Duration;

use axum::body::Body;
use hmac::{Hmac, KeyInit, Mac};
use http::{Method, Request, header};
use serde_json::{Map, Value, json};
use sha2::Sha256;
use subtle::ConstantTimeEq;
use tokio::time::Instant;

use crate::billing_providers::ProviderSubscription;
use crate::config::{CreemConfig, PriceId, js};
use crate::outbound::{self, Client};

/// How long one call to Creem's API may take (`AbortSignal.timeout(15_000)`).
const TIMEOUT: Duration = Duration::from_secs(15);
/// The most of an answer read: a subscription with its product and customer is a few KB.
const MAX_ANSWER: usize = 1024 * 1024;

/// A failed call: `CreemError`. `status` is the API's HTTP status (0: no answer, or one this
/// can't read).
#[derive(Debug, thiserror::Error)]
#[error("{message}")]
pub struct CreemError {
    /// The API's status.
    pub status: u16,
    /// For the log.
    pub message: String,
}

impl CreemError {
    fn new(status: u16, message: impl Into<String>) -> Self {
        Self {
            status,
            message: message.into(),
        }
    }
}

/// `idOf`: a string, or an object's string `id` (Creem expands some references).
fn id_of(x: Option<&Value>) -> Option<&str> {
    match x? {
        Value::String(s) => Some(s),
        Value::Object(o) => o.get("id").and_then(Value::as_str),
        _ => None,
    }
}

/// Whether `signature` (the `creem-signature` header) signs `body` with the webhook secret:
/// `creemSigned`.
#[must_use]
pub fn creem_signed(secret: &str, body: &str, signature: Option<&str>) -> bool {
    let Some(signature) = signature.filter(|s| !s.is_empty()) else {
        return false;
    };
    let Ok(mut mac) = Hmac::<Sha256>::new_from_slice(secret.as_bytes()) else {
        return false;
    };
    mac.update(body.as_bytes());
    let want = crate::trial::hex(&mac.finalize().into_bytes());
    let got = js::trim(signature).to_lowercase();
    want.len() == got.len() && bool::from(want.as_bytes().ct_eq(got.as_bytes()))
}

/// The subscription a webhook is about: the object itself (`subscription.*`), or the one a
/// checkout, refund or dispute names. None: nothing of ours (credits, one-time payments):
/// `creemEventSubscription`.
#[must_use]
pub fn creem_event_subscription(event: &Value) -> Option<&str> {
    let kind = event.get("eventType")?.as_str()?;
    // `typeof object === 'object'` and truthy: an array is one too.
    let object = event
        .get("object")
        .filter(|o| o.is_object() || o.is_array())?;
    if kind.starts_with("subscription.") {
        return id_of(Some(object));
    }
    if ["checkout.completed", "refund.created", "dispute.created"].contains(&kind) {
        return id_of(object.get("subscription"));
    }
    None
}

/// Creem's statuses as ours: a cancelled one runs to its period's end; unpaid is retried
/// (`CREEM_STATUS`).
fn creem_status(status: &str) -> Option<&'static str> {
    Some(match status {
        "active" | "scheduled_cancel" => "active",
        "trialing" => "trialing",
        "past_due" | "unpaid" => "past_due",
        "paused" => "paused",
        "canceled" => "canceled",
        _ => return None,
    })
}

/// `new Date(s)` for the ISO dates Creem sends: an instant; a date alone (UTC midnight, as
/// JavaScript reads one); a date and time without an offset (local time in JavaScript: the
/// server's zone, UTC in its image).
fn parse_date(s: &str) -> Option<i64> {
    if let Ok(t) = s.parse::<jiff::Timestamp>() {
        return Some(t.as_millisecond());
    }
    let civil = match s.parse::<jiff::civil::Date>() {
        Ok(date) if !s.contains('T') => date.to_datetime(jiff::civil::Time::midnight()),
        _ => s.parse::<jiff::civil::DateTime>().ok()?,
    };
    jiff::tz::Offset::UTC
        .to_timestamp(civil)
        .ok()
        .map(jiff::Timestamp::as_millisecond)
}

/// Creem's subscription as ours: `creemState`.
///
/// # Errors
/// A status Creem doesn't document, a subscription without an ID, or a date that doesn't parse.
pub fn creem_state(
    s: &Value,
    at: i64,
    price_of: impl Fn(&str) -> Option<PriceId>,
) -> Result<ProviderSubscription, CreemError> {
    let product = id_of(s.get("product")).unwrap_or_default().to_owned();
    let raw_status = s.get("status").and_then(Value::as_str).unwrap_or_default();
    let Some(status) = creem_status(raw_status) else {
        return Err(CreemError::new(
            0,
            format!(
                "creem: unknown status {}",
                s.get("status").unwrap_or(&Value::Null)
            ),
        ));
    };
    let Some(external_id) = s.get("id").and_then(Value::as_str) else {
        return Err(CreemError::new(0, "creem: a subscription without an id"));
    };
    let period_end = match s.get("current_period_end_date") {
        Some(Value::String(d)) if !d.is_empty() => {
            Some(parse_date(d).ok_or_else(|| CreemError::new(0, format!("creem: bad date {d}")))?)
        }
        _ => None,
    };
    let account = s
        .get("metadata")
        .and_then(|m| m.get("account"))
        .and_then(Value::as_str);
    Ok(ProviderSubscription {
        external_id: external_id.to_owned(),
        account_id: account.map(str::to_owned),
        customer_id: id_of(s.get("customer")).map(str::to_owned),
        price_id: price_of(&product),
        product,
        status: status.to_owned(),
        period_end,
        cancel_at_period_end: raw_status == "scheduled_cancel",
        at,
        replaces: None,
        ends_trial: false,
        raw: s.clone(),
    })
}

/// What a checkout is for: `CreemProvider.checkout`'s options.
#[derive(Debug)]
pub struct Checkout<'a> {
    /// Our billing account.
    pub account_id: &'a str,
    /// The price bought.
    pub price: PriceId,
    /// Creem's checkout fills it in.
    pub email: Option<&'a str>,
    /// Where Creem sends the buyer back to.
    pub success_url: &'a str,
    /// What's left of a running free trial (Creem's trial then, billed when ours ends).
    pub trial_days: i64,
}

/// Creem's API, for one server's config: `CreemProvider`.
#[derive(Debug)]
pub struct CreemProvider {
    /// The settings.
    pub config: CreemConfig,
    http: Client,
}

impl CreemProvider {
    /// The provider for `config`.
    ///
    /// # Errors
    /// The system's CA certificates can't be read.
    pub fn new(config: CreemConfig) -> Result<Self, outbound::OutboundError> {
        Ok(Self {
            config,
            http: Client::trusted()?,
        })
    }

    async fn call(
        &self,
        method: Method,
        path: &str,
        body: Option<&Value>,
    ) -> Result<Value, CreemError> {
        let fail =
            |e: &dyn std::fmt::Display| CreemError::new(0, format!("creem {method} {path}: {e}"));
        let url = self.config.api_base.join(path).map_err(|e| fail(&e))?;
        let mut req = Request::builder()
            .method(method.clone())
            .uri(url.as_str())
            .header("x-api-key", &self.config.api_key);
        if body.is_some() {
            req = req.header(header::CONTENT_TYPE, "application/json");
        }
        let req = req
            .body(body.map_or_else(Body::empty, |b| Body::from(b.to_string())))
            .map_err(|e| fail(&e))?;
        let deadline = Instant::now() + TIMEOUT;
        let res = self.http.send(req, deadline).await.map_err(|e| fail(&e))?;
        let status = res.status();
        let body = outbound::read_body(res.into_body(), MAX_ANSWER, deadline).await;
        // Failed by its status alone: the text is only for the log.
        if !status.is_success() {
            let text = body.map_or_else(
                |e| format!("({e})"),
                |b| String::from_utf8_lossy(&b).into_owned(),
            );
            return Err(CreemError::new(
                status.as_u16(),
                format!("creem {method} {path}: {} {text}", status.as_u16()),
            ));
        }
        serde_json::from_slice(&body.map_err(|e| fail(&e))?).map_err(|e| fail(&e))
    }

    /// Our price for one of Creem's products: `priceOf`.
    #[must_use]
    pub fn price_of(&self, product: &str) -> Option<PriceId> {
        self.config
            .products
            .iter()
            .find(|(_, p)| p.as_str() == product)
            .map(|(id, _)| *id)
    }

    /// A checkout for a billing account: its page's URL (`checkout`).
    ///
    /// # Errors
    /// No product for the price, or Creem's API failing.
    pub async fn checkout(&self, opts: &Checkout<'_>) -> Result<String, CreemError> {
        let Some(product) = self.config.products.get(&opts.price) else {
            return Err(CreemError::new(
                400,
                format!("no Creem product for {}", opts.price.as_str()),
            ));
        };
        let mut body = Map::new();
        body.insert("product_id".into(), json!(product));
        body.insert("request_id".into(), json!(opts.account_id));
        body.insert("success_url".into(), json!(opts.success_url));
        body.insert("metadata".into(), json!({ "account": opts.account_id }));
        if let Some(email) = opts.email.filter(|e| !e.is_empty()) {
            body.insert("customer".into(), json!({ "email": email }));
        }
        if opts.trial_days != 0 {
            body.insert("trial_period_days".into(), json!(opts.trial_days));
        }
        let made = self
            .call(Method::POST, "/v1/checkouts", Some(&Value::Object(body)))
            .await?;
        string_field(&made, "checkout_url")
    }

    /// Creem's customer portal: cancel, change plan, payment method, invoices (`portal`).
    ///
    /// # Errors
    /// Creem's API failing.
    pub async fn portal(&self, customer_id: &str) -> Result<String, CreemError> {
        let made = self
            .call(
                Method::POST,
                "/v1/customers/billing",
                Some(&json!({ "customer_id": customer_id })),
            )
            .await?;
        string_field(&made, "customer_portal_link")
    }

    /// The subscription as Creem holds it; None: Creem doesn't know it (`fetchSubscription`).
    ///
    /// # Errors
    /// Creem's API failing.
    pub async fn fetch_subscription(&self, id: &str) -> Result<Option<Value>, CreemError> {
        let path = format!("/v1/subscriptions?subscription_id={}", encode(id));
        match self.call(Method::GET, &path, None).await {
            Ok(s) => Ok(Some(s)),
            Err(e) if e.status == 404 => Ok(None),
            Err(e) => Err(e),
        }
    }

    /// Its current state; None: gone (`current`).
    ///
    /// # Errors
    /// Creem's API failing, or an answer [`creem_state`] can't read.
    pub async fn current(&self, id: &str) -> Result<Option<ProviderSubscription>, CreemError> {
        let at = jiff::Timestamp::now().as_millisecond();
        let Some(s) = self.fetch_subscription(id).await? else {
            return Ok(None);
        };
        creem_state(&s, at, |p| self.price_of(p)).map(Some)
    }

    /// Refunds the last payment, then ends it at once (paying twice must be impossible):
    /// `refund`.
    ///
    /// # Errors
    /// Creem's API failing.
    pub async fn refund(&self, id: &str) -> Result<(), CreemError> {
        let Some(s) = self.fetch_subscription(id).await? else {
            return Ok(());
        };
        if let Some(t) = s
            .get("last_transaction_id")
            .and_then(Value::as_str)
            .filter(|t| !t.is_empty())
        {
            let path = format!("/v1/transactions?transaction_id={}", encode(t));
            let got = self.call(Method::GET, &path, None).await?;
            if got.get("status").and_then(Value::as_str) != Some("refunded") {
                self.call(
                    Method::POST,
                    "/v1/refunds",
                    Some(&json!({ "transaction_id": t })),
                )
                .await?;
            }
        }
        if s.get("status").and_then(Value::as_str) != Some("canceled") {
            self.stop(id, "immediate").await?;
        }
        Ok(())
    }

    /// No further payments: it runs out at the period's end (so a deletion that fails after
    /// this only stops the renewal): `cancel`.
    ///
    /// # Errors
    /// Creem's API failing.
    pub async fn cancel(&self, id: &str) -> Result<(), CreemError> {
        let Some(s) = self.fetch_subscription(id).await? else {
            return Ok(());
        };
        if matches!(
            s.get("status").and_then(Value::as_str),
            Some("canceled" | "scheduled_cancel")
        ) {
            return Ok(());
        }
        self.stop(id, "scheduled").await
    }

    async fn stop(&self, id: &str, mode: &str) -> Result<(), CreemError> {
        let path = format!("/v1/subscriptions/{}/cancel", encode(id));
        self.call(Method::POST, &path, Some(&json!({ "mode": mode })))
            .await
            .map(drop)
    }
}

/// `encodeURIComponent`.
fn encode(s: &str) -> String {
    crate::two_step::uri_component(s)
}

fn string_field(v: &Value, name: &str) -> Result<String, CreemError> {
    v.get(name)
        .and_then(Value::as_str)
        .map(str::to_owned)
        .ok_or_else(|| CreemError::new(0, format!("creem: no {name} in its answer")))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn signatures() {
        // HMAC-SHA256("secret", "{}") as hex, as Node's createHmac writes it.
        let body = "{}";
        let mut mac = Hmac::<Sha256>::new_from_slice(b"secret").unwrap();
        mac.update(body.as_bytes());
        let sig = crate::trial::hex(&mac.finalize().into_bytes());
        assert_eq!(
            sig,
            "77325902caca812dc259733aacd046b73817372c777b8d95b402647474516e13"
        );
        assert!(creem_signed("secret", body, Some(&sig)));
        assert!(creem_signed(
            "secret",
            body,
            Some(&format!(" {} ", sig.to_uppercase()))
        ));
        assert!(!creem_signed("other", body, Some(&sig)));
        assert!(!creem_signed("secret", "{ }", Some(&sig)));
        assert!(!creem_signed("secret", body, Some(sig.get(..10).unwrap())));
        assert!(!creem_signed("secret", body, Some("")));
        assert!(!creem_signed("secret", body, None));
    }

    #[test]
    fn event_subscriptions() {
        let ev = |v: Value| creem_event_subscription(&v).map(str::to_owned);
        assert_eq!(
            ev(json!({ "id": "e", "eventType": "subscription.paid", "object": { "id": "sub_1" } })),
            Some("sub_1".into())
        );
        assert_eq!(
            ev(
                json!({ "eventType": "checkout.completed", "object": { "subscription": { "id": "sub_2" } } })
            ),
            Some("sub_2".into())
        );
        assert_eq!(
            ev(json!({ "eventType": "refund.created", "object": { "subscription": "sub_3" } })),
            Some("sub_3".into())
        );
        assert_eq!(
            ev(json!({ "eventType": "checkout.completed", "object": {} })),
            None
        );
        assert_eq!(
            ev(json!({ "eventType": "credits.added", "object": { "id": "x" } })),
            None
        );
        assert_eq!(ev(json!({ "eventType": 1, "object": { "id": "x" } })), None);
        assert_eq!(
            ev(json!({ "eventType": "subscription.paid", "object": null })),
            None
        );
        assert_eq!(
            ev(json!({ "eventType": "subscription.paid", "object": "sub" })),
            None
        );
    }

    #[test]
    fn states() {
        let price = |p: &str| (p == "prod_y").then_some(PriceId::Year);
        let s = creem_state(
            &json!({
                "id": "sub_1",
                "status": "scheduled_cancel",
                "product": { "id": "prod_y" },
                "customer": "cust_1",
                "current_period_end_date": "2027-01-02T03:04:05.678Z",
                "metadata": { "account": "acc" },
            }),
            5,
            price,
        )
        .unwrap();
        assert_eq!(s.external_id, "sub_1");
        assert_eq!(s.status, "active");
        assert!(s.cancel_at_period_end);
        assert_eq!(s.price_id, Some(PriceId::Year));
        assert_eq!(s.customer_id.as_deref(), Some("cust_1"));
        assert_eq!(s.account_id.as_deref(), Some("acc"));
        assert_eq!(s.period_end, Some(1_798_859_045_678));
        assert_eq!(s.at, 5);

        let s = creem_state(
            &json!({ "id": "sub_2", "status": "unpaid", "product": "prod_m", "customer": { "id": "c" },
                     "current_period_end_date": null, "metadata": { "account": 7 } }),
            0,
            price,
        )
        .unwrap();
        assert_eq!(s.status, "past_due");
        assert_eq!((s.price_id, s.period_end, s.account_id), (None, None, None));
        assert_eq!(s.product, "prod_m");

        assert!(creem_state(&json!({ "id": "x", "status": "weird" }), 0, price).is_err());
        assert_eq!(parse_date("2027-01-02"), Some(1_798_848_000_000));
        assert_eq!(parse_date("2027-01-02T00:00:00"), Some(1_798_848_000_000));
        assert_eq!(
            parse_date("2027-01-02T03:04:05.678Z"),
            Some(1_798_859_045_678)
        );
        assert_eq!(parse_date("soon"), None);
    }

    #[test]
    fn encodes_as_encode_uri_component() {
        assert_eq!(
            encode("sub_1 a/b?c=d&é~*'()!"),
            "sub_1%20a%2Fb%3Fc%3Dd%26%C3%A9~*'()!"
        );
    }
}
