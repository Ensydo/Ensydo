//! Sending one Web Push message (push.ts `webPushSender`, wake.ts `unifiedPushSender`): the
//! payload encrypted to the subscription (RFC 8291), signed with our VAPID key (RFC 8292) and
//! POSTed to the push service (RFC 8030) through the outbound client for user-given addresses.

use std::sync::Arc;
use std::time::Duration;

use axum::body::Bytes;
use deadpool_postgres::Pool;
use http::{Request, header};
use p256::SecretKey;
use tokio::sync::OnceCell;
use url::Url;

use super::vapid::{VapidKeys, decode_lenient, vapid_keys};
use super::{PushError, Sent, Urgency, ece, unix_now};
use crate::outbound::{self, OutboundError};
use crate::random;

/// push.ts `SEND_TIMEOUT_MS`: how long one push may take.
pub const SEND_TIMEOUT: Duration = Duration::from_secs(10);

/// A Web Push subscription (`PushSubscriptionJson`): the endpoint and the device's keys.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Subscription {
    /// The push service's URL for this device: a capability, never logged.
    pub endpoint: String,
    /// The device's P-256 public key, base64url.
    pub p256dh: String,
    /// The device's auth secret, base64url.
    pub auth: String,
}

/// How a message is delivered: web-push's `TTL`, `urgency` and `topic` options.
#[derive(Debug, Clone, Copy)]
pub struct Delivery<'a> {
    /// Seconds the push service keeps it for an offline device.
    pub ttl: u32,
    /// RFC 8030's `Urgency`.
    pub urgency: Urgency,
    /// RFC 8030's `Topic`: a newer message with the same one replaces one still waiting.
    pub topic: Option<&'a str>,
}

/// The request for one push: what [`WebPush::send`] sends, built without IO. `salt` and `sender`
/// are the encryption's fresh randomness, `now_secs` the clock for the JWT.
///
/// # Errors
/// The endpoint isn't a URL, or the subscription's keys aren't usable.
pub fn request(
    subscription: &Subscription,
    payload: &[u8],
    delivery: Delivery<'_>,
    keys: &VapidKeys,
    subject: &str,
    (salt, sender, now_secs): (&[u8; 16], &SecretKey, u64),
) -> Result<Request<Bytes>, PushError> {
    let mut url = Url::parse(&subscription.endpoint).map_err(|_| PushError::BadEndpoint)?;
    // Node's https.request takes the path and the query: no fragment goes out.
    url.set_fragment(None);
    let p256dh = decode_lenient(&subscription.p256dh).ok_or(PushError::BadKeys)?;
    let auth = decode_lenient(&subscription.auth).ok_or(PushError::BadKeys)?;
    let body = ece::encrypt(&p256dh, &auth, payload, salt, sender).map_err(PushError::Encrypt)?;
    let mut req = Request::post(url.as_str())
        .header("TTL", delivery.ttl)
        .header("Urgency", delivery.urgency.as_str())
        .header(header::CONTENT_LENGTH, body.len())
        .header(header::CONTENT_TYPE, "application/octet-stream")
        .header(header::CONTENT_ENCODING, "aes128gcm")
        .header(
            header::AUTHORIZATION,
            keys.authorization(&url, subject, now_secs),
        );
    if let Some(topic) = delivery.topic {
        req = req.header("Topic", topic);
    }
    req.body(Bytes::from(body))
        .map_err(|_| PushError::BadEndpoint)
}

/// The push service's answer: 2xx is delivered, 404 and 410 mean the subscription is gone
/// (web-push rejects anything outside 2xx; push.ts turns 404 and 410 into `gone`).
///
/// # Errors
/// Any other status.
pub fn outcome(status: u16) -> Result<Sent, PushError> {
    match status {
        200..=299 => Ok(Sent::Ok),
        404 | 410 => Ok(Sent::Gone),
        status => Err(PushError::Status(status)),
    }
}

/// Sends Web Push messages signed with the server's VAPID key (read once, on first use).
#[derive(Clone)]
pub struct WebPush {
    client: outbound::Client,
    pool: Pool,
    subject: Arc<str>,
    keys: Arc<OnceCell<VapidKeys>>,
}

impl std::fmt::Debug for WebPush {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_struct("WebPush")
            .field("subject", &self.subject)
            .finish_non_exhaustive()
    }
}

impl WebPush {
    /// A sender for the database's VAPID key, with `subject` (VAPID_SUBJECT) as the contact.
    ///
    /// # Errors
    /// The system's CA certificates can't be read.
    pub fn new(pool: Pool, subject: &str) -> Result<Self, OutboundError> {
        Ok(Self {
            client: outbound::Client::public()?,
            pool,
            subject: subject.into(),
            keys: Arc::new(OnceCell::new()),
        })
    }

    async fn keys(&self) -> Result<&VapidKeys, PushError> {
        self.keys
            .get_or_try_init(|| async {
                let db = self
                    .pool
                    .get()
                    .await
                    .map_err(|e| PushError::Db(e.to_string()))?;
                vapid_keys(&db)
                    .await
                    .map_err(|e| PushError::Db(e.to_string()))
            })
            .await
    }

    /// Sends `payload` to `subscription`. A subscription into our own network (or not over
    /// https) is `Gone`, never sent to (outbound.ts), so it gets dropped.
    ///
    /// # Errors
    /// The push service answered something other than 2xx, 404 or 410; the request failed or
    /// timed out; the subscription's keys aren't usable; the key couldn't be read.
    pub async fn send(
        &self,
        subscription: &Subscription,
        payload: &[u8],
        delivery: Delivery<'_>,
    ) -> Result<Sent, PushError> {
        if outbound::blocked_endpoint(&subscription.endpoint) {
            return Ok(Sent::Gone);
        }
        let keys = self.keys().await?;
        let salt = random::bytes::<16>();
        let sender = fresh_key()?;
        let req = request(
            subscription,
            payload,
            delivery,
            keys,
            &self.subject,
            (&salt, &sender, unix_now()),
        )?;
        post(&self.client, req).await
    }
}

/// Sends a built push. One the push service dropped unanswered goes out again: a lost reminder is
/// worse than a second one, which the device doesn't show (`claimReminder`) or puts in the first
/// one's place without a new alert (the same tag, for a task it doesn't have yet).
///
/// No `Topic` ties the two together: the services that keep one message per topic keep only a few
/// topics per device (FCM: four), so with one per reminder a device that's offline could lose some.
async fn post(client: &outbound::Client, req: Request<Bytes>) -> Result<Sent, PushError> {
    let deadline = tokio::time::Instant::now() + SEND_TIMEOUT;
    match client.send_or_resend(req, deadline).await {
        // The body isn't read: nothing in it changes the outcome.
        Ok(res) => outcome(res.status().as_u16()),
        Err(OutboundError::Blocked) => Ok(Sent::Gone),
        Err(err) => Err(PushError::Outbound(err)),
    }
}

/// A one-off P-256 key for one message's ECDH (web-push's `createECDH().generateKeys()`).
fn fresh_key() -> Result<SecretKey, PushError> {
    for _ in 0..16 {
        let scalar = zeroize::Zeroizing::new(random::bytes::<32>());
        if let Ok(key) = SecretKey::from_slice(scalar.as_ref()) {
            return Ok(key);
        }
    }
    Err(PushError::Encrypt(ece::EceError::Crypto))
}

#[cfg(test)]
mod tests {
    use base64ct::{Base64UrlUnpadded, Encoding};
    use p256::elliptic_curve::sec1::ToSec1Point;

    use super::*;

    fn subscription() -> Subscription {
        let ua = SecretKey::from_slice(&[3; 32]).unwrap();
        Subscription {
            endpoint: "https://push.example.com/send/abc?d=1#frag".to_owned(),
            p256dh: Base64UrlUnpadded::encode_string(
                ua.public_key().to_sec1_point(false).as_bytes(),
            ),
            auth: Base64UrlUnpadded::encode_string(&[5; 16]),
        }
    }

    fn keys() -> VapidKeys {
        let secret = SecretKey::from_slice(&[1; 32]).unwrap();
        let stored = serde_json::json!({
            "publicKey": Base64UrlUnpadded::encode_string(
                secret.public_key().to_sec1_point(false).as_bytes()),
            "privateKey": Base64UrlUnpadded::encode_string(&[1; 32]),
        });
        // Through the stored form, as the database hands it over.
        VapidKeys::from_stored(&stored.to_string()).unwrap()
    }

    #[test]
    fn builds_web_push_s_request() {
        let sender = SecretKey::from_slice(&[2; 32]).unwrap();
        let keys = keys();
        let salt = random::bytes::<16>();
        let req = request(
            &subscription(),
            b"{\"t\":\"wake\"}",
            Delivery {
                ttl: 3600,
                urgency: Urgency::High,
                topic: Some("sync"),
            },
            &keys,
            "mailto:ops@example.com",
            (&salt, &sender, 1_700_000_000),
        )
        .unwrap();
        assert_eq!(req.method(), http::Method::POST);
        assert_eq!(
            req.uri().to_string(),
            "https://push.example.com/send/abc?d=1"
        );
        let h = |name: &str| req.headers()[name].to_str().unwrap().to_owned();
        assert_eq!(h("ttl"), "3600");
        assert_eq!(h("urgency"), "high");
        assert_eq!(h("topic"), "sync");
        assert_eq!(h("content-type"), "application/octet-stream");
        assert_eq!(h("content-encoding"), "aes128gcm");
        assert!(h("authorization").starts_with("vapid t=ey"));
        assert!(h("authorization").ends_with(&format!(", k={}", keys.public)));
        let length: usize = h("content-length").parse().unwrap();
        let body = req.into_body();
        assert_eq!(body.len(), length);
        // Header (86) + the payload, its delimiter and the tag.
        assert_eq!(length, 86 + 12 + 1 + 16);
        assert_eq!(&body[..16], &salt);
    }

    /// The push service closes the kept connection just as the second reminder goes out.
    #[tokio::test]
    async fn a_push_survives_a_connection_closed_unanswered() {
        use crate::outbound::test_support::{closing_host, settle};
        let (addr, seen) = closing_host(1, "201 Created", "").await;
        let client = outbound::Client::trusted().unwrap();
        let mut to = subscription();
        to.endpoint = format!("http://{addr}/send/abc");
        let delivery = Delivery {
            ttl: 3600,
            urgency: Urgency::High,
            topic: None,
        };
        for _ in 0..2 {
            let random = (&random::bytes::<16>(), &fresh_key().unwrap(), 0);
            let req = request(&to, b"{}", delivery, &keys(), "x", random).unwrap();
            assert_eq!(post(&client, req).await.unwrap(), Sent::Ok);
            settle().await;
        }
        let seen = seen.lock().unwrap();
        assert_eq!(seen.len(), 3);
        // The very same message: the device can tell.
        assert_eq!(seen[1], seen[2]);
        assert_ne!(seen[0], seen[1]);
    }

    #[test]
    fn no_topic_header_without_a_topic() {
        let salt = random::bytes::<16>();
        let sender = SecretKey::from_slice(&[2; 32]).unwrap();
        let req = request(
            &subscription(),
            b"{}",
            Delivery {
                ttl: 3600,
                urgency: Urgency::Normal,
                topic: None,
            },
            &keys(),
            "https://app.example.com",
            (&salt, &sender, 0),
        )
        .unwrap();
        assert!(req.headers().get("topic").is_none());
        assert_eq!(req.headers()["urgency"], "normal");
    }

    #[test]
    fn refuses_unusable_keys() {
        let salt = random::bytes::<16>();
        let sender = SecretKey::from_slice(&[2; 32]).unwrap();
        let delivery = Delivery {
            ttl: 1,
            urgency: Urgency::Normal,
            topic: None,
        };
        let mut bad = subscription();
        bad.p256dh = "not*base64".to_owned();
        let r = request(&bad, b"{}", delivery, &keys(), "x", (&salt, &sender, 0));
        assert!(matches!(r, Err(PushError::BadKeys)));
        let mut short = subscription();
        short.auth = Base64UrlUnpadded::encode_string(&[5; 8]);
        let r = request(&short, b"{}", delivery, &keys(), "x", (&salt, &sender, 0));
        assert!(matches!(r, Err(PushError::Encrypt(ece::EceError::BadAuth))));
    }

    #[test]
    fn reads_the_push_service_s_answer() {
        assert!(matches!(outcome(201), Ok(Sent::Ok)));
        assert!(matches!(outcome(200), Ok(Sent::Ok)));
        assert!(matches!(outcome(404), Ok(Sent::Gone)));
        assert!(matches!(outcome(410), Ok(Sent::Gone)));
        assert!(matches!(outcome(429), Err(PushError::Status(429))));
        assert!(matches!(outcome(507), Err(PushError::Status(507))));
        assert!(matches!(outcome(301), Err(PushError::Status(301))));
    }
}
