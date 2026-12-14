//! Web Push: push.ts' `vapidKeys` and `webPushSender` (the `web-push` package's
//! `sendNotification`). A message is encrypted to the subscription's keys (RFC 8291, the
//! `aes128gcm` coding of RFC 8188), signed with the server's VAPID key (RFC 8292, an ES256 JWT)
//! and POSTed to the push service on the public outbound client, so an endpoint in the server's
//! own network is never reached.
//!
//! The crypto is RustCrypto's (`p256` for ECDH and ECDSA, `hkdf`, `aes-gcm`): the `web-push`
//! crate needs OpenSSL. `tests/web_push.rs` checks it against RFC 8291's example and against
//! what web-push sends.

use std::fmt;
use std::time::Duration;

use aes_gcm::Aes128Gcm;
use aes_gcm::aead::{Aead, KeyInit};
use base64ct::{Base64UrlUnpadded, Encoding};
use deadpool_postgres::Pool;
use hkdf::Hkdf;
use http::{Request, StatusCode};
use p256::ecdsa::signature::Signer;
use p256::ecdsa::{Signature, SigningKey};
use p256::elliptic_curve::sec1::ToSec1Point;
use p256::{PublicKey, SecretKey};
use serde::{Deserialize, Serialize};
use sha2::Sha256;
use tokio::sync::OnceCell;
use tokio::time::Instant;
use url::Url;
use zeroize::Zeroizing;

use crate::outbound::{Body, Client, OutboundError, blocked_endpoint, read_body};
use crate::{clock, random};

/// How long one push may take (push.ts `SEND_TIMEOUT_MS`): a push service that accepts the
/// connection and then goes quiet would otherwise hold up every reminder.
pub const SEND_TIMEOUT: Duration = Duration::from_secs(10);

/// How long a push service keeps a message for a device that's offline: an hour (`TTL`).
const TTL_SECONDS: u32 = 60 * 60;

/// The record size in the `aes128gcm` header: web-push's (`http_ece`'s) 4096. A message is one
/// record, so this bounds the payload too.
const RECORD_SIZE: u32 = 4096;

/// How long a VAPID JWT is valid: web-push's `DEFAULT_EXPIRATION_SECONDS`, 12 hours.
const JWT_LIFETIME_SECONDS: u64 = 12 * 60 * 60;

/// Why a push wasn't sent.
#[derive(Debug, thiserror::Error)]
pub enum PushError {
    /// The database (the VAPID key).
    #[error("database: {0}")]
    Db(String),
    /// The stored VAPID key or the subscription's keys can't be used.
    #[error("{0}")]
    Keys(&'static str),
    /// The payload doesn't fit in one record.
    #[error("payload too large")]
    TooLarge,
    /// The request failed (the outbound client's text: it can name the host, never the path).
    #[error("{0}")]
    Outbound(#[from] OutboundError),
    /// The push service refused the message.
    #[error("push service answered {0}")]
    Status(u16),
}

impl From<tokio_postgres::Error> for PushError {
    fn from(err: tokio_postgres::Error) -> Self {
        Self::Db(err.to_string())
    }
}

impl From<deadpool_postgres::PoolError> for PushError {
    fn from(err: deadpool_postgres::PoolError) -> Self {
        Self::Db(err.to_string())
    }
}

/// The server's VAPID key pair, as web-push's `generateVAPIDKeys` writes it.
#[derive(Clone)]
pub struct VapidKeys {
    /// The public key: an uncompressed P-256 point, base64url (what clients subscribe with).
    pub public_key: String,
    /// The private key: the point's 32-byte scalar.
    private_key: Zeroizing<[u8; 32]>,
}

impl fmt::Debug for VapidKeys {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.debug_struct("VapidKeys")
            .field("public_key", &self.public_key)
            .finish_non_exhaustive()
    }
}

impl VapidKeys {
    /// The pair as `server_keys` stores it: `{"publicKey": …, "privateKey": …}`, base64url.
    ///
    /// # Errors
    /// Not that JSON, or the private key isn't a P-256 scalar.
    pub fn from_json(text: &str) -> Result<Self, PushError> {
        const UNREADABLE: PushError = PushError::Keys("the stored VAPID key isn't readable");
        let stored: Stored = serde_json::from_str(text).map_err(|_| UNREADABLE)?;
        let secret = stored.private_key.ok_or(UNREADABLE)?;
        let bytes = Zeroizing::new(decode(&secret.0).ok_or(UNREADABLE)?);
        let private_key: [u8; 32] = bytes.as_slice().try_into().map_err(|_| UNREADABLE)?;
        let private_key = Zeroizing::new(private_key);
        SecretKey::from_slice(private_key.as_ref()).map_err(|_| UNREADABLE)?;
        Ok(Self {
            public_key: stored.public_key,
            private_key,
        })
    }

    /// A new pair from the OS's randomness.
    ///
    /// # Errors
    /// Sixteen draws in a row weren't a key (about 2^-512).
    pub fn generate() -> Result<Self, PushError> {
        for _ in 0..16 {
            let scalar = Zeroizing::new(random::bytes::<32>());
            // Zero and values past the group order aren't keys (about 2^-32 of draws); draw again.
            let Ok(secret) = SecretKey::from_slice(scalar.as_ref()) else {
                continue;
            };
            let point = secret.public_key().to_sec1_point(false);
            return Ok(Self {
                public_key: Base64UrlUnpadded::encode_string(point.as_bytes()),
                private_key: scalar,
            });
        }
        Err(PushError::Keys("no VAPID key drawn"))
    }

    /// The pair as `server_keys` stores it (web-push's field names).
    ///
    /// # Errors
    /// Never in practice: serializing two strings.
    pub fn to_json(&self) -> Result<Zeroizing<String>, PushError> {
        #[derive(Serialize)]
        struct StoredRef<'a> {
            #[serde(rename = "publicKey")]
            public_key: &'a str,
            #[serde(rename = "privateKey")]
            private_key: &'a str,
        }
        let private = Zeroizing::new(Base64UrlUnpadded::encode_string(self.private_key.as_ref()));
        serde_json::to_string(&StoredRef {
            public_key: &self.public_key,
            private_key: &private,
        })
        .map(Zeroizing::new)
        .map_err(|_| PushError::Keys("the VAPID key's JSON"))
    }
}

/// The key pair as `server_keys` keeps it. The private key is read only where it's used.
#[derive(Deserialize)]
struct Stored {
    #[serde(rename = "publicKey")]
    public_key: String,
    #[serde(rename = "privateKey")]
    private_key: Option<Secret>,
}

/// A string from JSON that's wiped when dropped.
struct Secret(Zeroizing<String>);

impl<'de> Deserialize<'de> for Secret {
    fn deserialize<D: serde::Deserializer<'de>>(d: D) -> Result<Self, D::Error> {
        String::deserialize(d).map(|s| Self(Zeroizing::new(s)))
    }
}

/// `server_keys`' VAPID row: generated and stored on first use; when another process stored one
/// first, that one.
async fn stored_vapid(db: &tokio_postgres::Client) -> Result<Zeroizing<String>, PushError> {
    let read = || db.query_opt("select value from server_keys where name = 'vapid'", &[]);
    let mut row = read().await?;
    if row.is_none() {
        let keys = VapidKeys::generate()?.to_json()?;
        db.execute(
            "insert into server_keys (name, value) values ('vapid', $1)
             on conflict (name) do nothing",
            &[&keys.as_str()],
        )
        .await?;
        row = read().await?;
    }
    let value: String = row
        .ok_or(PushError::Keys("no VAPID key stored"))?
        .try_get(0)?;
    Ok(Zeroizing::new(value))
}

/// push.ts `vapidKeys`: the server's VAPID key pair (to sign with).
///
/// # Errors
/// The database, or a stored key that can't be read.
pub async fn vapid_keys(db: &tokio_postgres::Client) -> Result<VapidKeys, PushError> {
    VapidKeys::from_json(&stored_vapid(db).await?)
}

/// push.ts `vapidKeys`' public key (what clients subscribe with), without reading the private one.
///
/// # Errors
/// The database, or a stored key that can't be read.
pub async fn vapid_public_key(db: &tokio_postgres::Client) -> Result<String, PushError> {
    serde_json::from_str::<Stored>(&stored_vapid(db).await?)
        .map(|stored| stored.public_key)
        .map_err(|_| PushError::Keys("the stored VAPID key isn't readable"))
}
/// Base64url as Node's `Buffer.from(s, 'base64url')` reads it: padding and the standard
/// alphabet's `+` and `/` are taken too.
fn decode(text: &str) -> Option<Vec<u8>> {
    let url: String = text
        .trim_end_matches('=')
        .chars()
        .map(|c| match c {
            '+' => '-',
            '/' => '_',
            c => c,
        })
        .collect();
    Base64UrlUnpadded::decode_vec(&url).ok()
}

/// A Web Push subscription as `push_subscriptions` keeps it (`PushSubscription.toJSON()`).
#[derive(Clone)]
pub struct Subscription {
    /// The push service's URL for this device: a capability, never logged.
    pub endpoint: String,
    /// The device's P-256 public key, base64url.
    pub p256dh: String,
    /// The device's 16-byte authentication secret, base64url.
    pub auth: String,
}

impl fmt::Debug for Subscription {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.debug_struct("Subscription").finish_non_exhaustive()
    }
}

/// RFC 8291's encryption of `plaintext` for a device with public key `ua_public` (an
/// uncompressed P-256 point) and authentication secret `auth_secret`, from the sender's one-time
/// key `as_secret` and the random `salt`: the `aes128gcm` body, header and one record.
///
/// # Errors
/// The keys aren't P-256 keys, or the plaintext doesn't fit in one record.
pub fn encrypt(
    ua_public: &[u8],
    auth_secret: &[u8],
    plaintext: &[u8],
    as_secret: &[u8; 32],
    salt: &[u8; 16],
) -> Result<Vec<u8>, PushError> {
    // web-push's checks: an uncompressed point, and at least 16 bytes of secret.
    if ua_public.len() != 65 {
        return Err(PushError::Keys("p256dh isn't 65 bytes"));
    }
    if auth_secret.len() < 16 {
        return Err(PushError::Keys("auth is shorter than 16 bytes"));
    }
    // A record holds the plaintext, the delimiter and the tag.
    if plaintext.len() + 1 + 16 > RECORD_SIZE as usize {
        return Err(PushError::TooLarge);
    }
    let ua = PublicKey::from_sec1_bytes(ua_public)
        .map_err(|_| PushError::Keys("p256dh isn't a P-256 point"))?;
    let secret =
        SecretKey::from_slice(as_secret).map_err(|_| PushError::Keys("not a P-256 scalar"))?;
    let as_public = secret.public_key().to_sec1_point(false);
    let shared = p256::ecdh::diffie_hellman(secret.to_nonzero_scalar(), ua.as_affine());

    // IKM = HKDF(auth_secret, ecdh_secret, "WebPush: info" || 0x00 || ua_public || as_public, 32)
    let mut key_info = Vec::with_capacity(14 + 65 + 65);
    key_info.extend_from_slice(b"WebPush: info\0");
    key_info.extend_from_slice(ua_public);
    key_info.extend_from_slice(as_public.as_bytes());
    let mut ikm = Zeroizing::new([0_u8; 32]);
    Hkdf::<Sha256>::new(Some(auth_secret), shared.raw_secret_bytes())
        .expand(&key_info, ikm.as_mut())
        .map_err(|_| PushError::Keys("HKDF length"))?;

    // RFC 8188: the content-encryption key and the nonce from the salt.
    let prk = Hkdf::<Sha256>::new(Some(salt), ikm.as_ref());
    let mut cek = Zeroizing::new([0_u8; 16]);
    let mut nonce = [0_u8; 12];
    prk.expand(b"Content-Encoding: aes128gcm\0", cek.as_mut())
        .and_then(|()| prk.expand(b"Content-Encoding: nonce\0", &mut nonce))
        .map_err(|_| PushError::Keys("HKDF length"))?;

    // One record, the last: the plaintext, then the delimiter 0x02, no padding.
    let mut record = Zeroizing::new(Vec::with_capacity(plaintext.len() + 1));
    record.extend_from_slice(plaintext);
    record.push(2);
    let sealed = Aes128Gcm::new_from_slice(cek.as_ref())
        .map_err(|_| PushError::Keys("AES key length"))?
        .encrypt(&nonce.into(), record.as_slice())
        .map_err(|_| PushError::TooLarge)?;

    // The header: salt, record size, the key id's length and the key id (the sender's key).
    let mut body = Vec::with_capacity(16 + 4 + 1 + 65 + sealed.len());
    body.extend_from_slice(salt);
    body.extend_from_slice(&RECORD_SIZE.to_be_bytes());
    body.push(65);
    body.extend_from_slice(as_public.as_bytes());
    body.extend_from_slice(&sealed);
    Ok(body)
}

/// The VAPID JWT's claims, in web-push's order.
#[derive(Serialize)]
struct Claims<'a> {
    aud: &'a str,
    exp: u64,
    sub: &'a str,
}

/// RFC 8292's `Authorization` header for a push to `endpoint`: an ES256 JWT for the push
/// service's origin from `subject` (`mailto:` or `https:`), valid 12 hours from `now_secs`,
/// and the public key (web-push's `getVapidHeaders` for `aes128gcm`).
///
/// # Errors
/// The endpoint has no origin.
pub fn vapid_authorization(
    endpoint: &Url,
    subject: &str,
    keys: &VapidKeys,
    now_secs: u64,
) -> Result<String, PushError> {
    let origin = endpoint.origin();
    if !origin.is_tuple() {
        return Err(PushError::Keys("the endpoint has no origin"));
    }
    let audience = origin.ascii_serialization();
    // web-push's header, `{ typ, alg }` in that order.
    let header = Base64UrlUnpadded::encode_string(br#"{"typ":"JWT","alg":"ES256"}"#);
    let claims = serde_json::to_vec(&Claims {
        aud: &audience,
        exp: now_secs + JWT_LIFETIME_SECONDS,
        sub: subject,
    })
    .map_err(|_| PushError::Keys("the VAPID claims"))?;
    let input = format!("{header}.{}", Base64UrlUnpadded::encode_string(&claims));
    let key = SigningKey::from_slice(keys.private_key.as_ref())
        .map_err(|_| PushError::Keys("the stored VAPID key isn't readable"))?;
    // JWS's ES256 signature: r and s, 32 bytes each (not DER).
    let signature: Signature = key
        .try_sign(input.as_bytes())
        .map_err(|_| PushError::Keys("signing failed"))?;
    let jwt = format!(
        "{input}.{}",
        Base64UrlUnpadded::encode_string(&signature.to_bytes())
    );
    Ok(format!("vapid t={jwt}, k={}", keys.public_key))
}

/// The push service's request for `payload` to `subscription`, as web-push's
/// `generateRequestDetails` builds it: a high-urgency message kept an hour.
///
/// # Errors
/// The endpoint or the subscription's keys can't be used, or the payload is too large.
pub fn push_request(
    subscription: &Subscription,
    payload: &[u8],
    subject: &str,
    keys: &VapidKeys,
    now_secs: u64,
    as_secret: &[u8; 32],
    salt: &[u8; 16],
) -> Result<Request<Body>, PushError> {
    let endpoint =
        Url::parse(&subscription.endpoint).map_err(|_| PushError::Keys("not an endpoint"))?;
    let ua_public = decode(&subscription.p256dh).ok_or(PushError::Keys("p256dh isn't base64"))?;
    let auth =
        Zeroizing::new(decode(&subscription.auth).ok_or(PushError::Keys("auth isn't base64"))?);
    let body = encrypt(&ua_public, &auth, payload, as_secret, salt)?;
    let authorization = vapid_authorization(&endpoint, subject, keys, now_secs)?;
    Request::post(endpoint.as_str())
        .header("TTL", TTL_SECONDS)
        .header("Content-Length", body.len())
        .header("Content-Type", "application/octet-stream")
        .header("Content-Encoding", "aes128gcm")
        .header("Authorization", authorization)
        .header("Urgency", "high")
        .body(Body::from(body))
        .map_err(|_| PushError::Keys("not an endpoint"))
}

/// What became of a push.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Sent {
    /// The push service took it.
    Ok,
    /// The subscription no longer exists (or may not be sent to): drop it.
    Gone,
}

/// Sends one Web Push message (push.ts `PushSender`): the reminder scheduler's way out, so its
/// tests can stand in for the push services.
pub trait PushSender: Send + Sync + 'static {
    /// Sends `payload` to `subscription`.
    fn send(
        &self,
        subscription: &Subscription,
        payload: &str,
    ) -> impl Future<Output = Result<Sent, PushError>> + Send;
}

/// push.ts `webPushSender`: through the browser vendors' push services, signed with the
/// server's VAPID key (read once, on the first push).
#[derive(Debug)]
pub struct WebPushSender {
    pool: Pool,
    subject: String,
    client: Client,
    keys: OnceCell<VapidKeys>,
}

impl WebPushSender {
    /// A sender with the VAPID key in `pool` and `subject` (`VAPID_SUBJECT`) as the contact.
    ///
    /// # Errors
    /// The system's CA certificates can't be read.
    pub fn new(pool: Pool, subject: String) -> Result<Self, OutboundError> {
        Ok(Self {
            pool,
            subject,
            client: Client::public()?,
            keys: OnceCell::new(),
        })
    }
}

impl PushSender for WebPushSender {
    async fn send(&self, subscription: &Subscription, payload: &str) -> Result<Sent, PushError> {
        // Never into our own network (outbound.rs): such a subscription is dropped.
        if blocked_endpoint(&subscription.endpoint) {
            return Ok(Sent::Gone);
        }
        let keys = self
            .keys
            .get_or_try_init(|| async { vapid_keys(&**self.pool.get().await?).await })
            .await?;
        let as_secret = one_time_key()?;
        let req = push_request(
            subscription,
            payload.as_bytes(),
            &self.subject,
            keys,
            clock::now_secs(),
            &as_secret,
            &random::bytes::<16>(),
        )?;
        let deadline = Instant::now() + SEND_TIMEOUT;
        let answer = match self.client.send(req, deadline).await {
            Ok(res) => {
                let status = res.status();
                // Read to the end, so the connection goes back to the pool (a burst would
                // otherwise make a TLS handshake per push); what it says doesn't matter.
                let _ = read_body(res.into_body(), 64 * 1024, deadline).await;
                Ok(status)
            }
            Err(err) => Err(err),
        };
        outcome(answer)
    }
}

/// What a push service's answer means (web-push's rejection on a status outside 2xx, read as
/// push.ts does): 404 and 410 say the subscription is gone, and an endpoint that resolves into
/// the server's own network is dropped too.
fn outcome(answer: Result<StatusCode, OutboundError>) -> Result<Sent, PushError> {
    match answer {
        Ok(status) if status.is_success() => Ok(Sent::Ok),
        Ok(StatusCode::NOT_FOUND | StatusCode::GONE) | Err(OutboundError::Blocked) => {
            Ok(Sent::Gone)
        }
        Ok(status) => Err(PushError::Status(status.as_u16())),
        Err(err) => Err(err.into()),
    }
}

/// A message's one-time P-256 key (RFC 8291's `as_private`), from the OS's randomness.
fn one_time_key() -> Result<Zeroizing<[u8; 32]>, PushError> {
    for _ in 0..16 {
        let scalar = Zeroizing::new(random::bytes::<32>());
        if SecretKey::from_slice(scalar.as_ref()).is_ok() {
            return Ok(scalar);
        }
    }
    Err(PushError::Keys("no one-time key drawn"))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_push_service_s_answer() {
        assert!(matches!(outcome(Ok(StatusCode::CREATED)), Ok(Sent::Ok)));
        assert!(matches!(outcome(Ok(StatusCode::OK)), Ok(Sent::Ok)));
        assert!(matches!(outcome(Ok(StatusCode::NOT_FOUND)), Ok(Sent::Gone)));
        assert!(matches!(outcome(Ok(StatusCode::GONE)), Ok(Sent::Gone)));
        assert!(matches!(
            outcome(Err(OutboundError::Blocked)),
            Ok(Sent::Gone)
        ));
        // Anything else fails this push and keeps the subscription.
        assert!(matches!(
            outcome(Ok(StatusCode::TOO_MANY_REQUESTS)),
            Err(PushError::Status(429))
        ));
        assert!(matches!(
            outcome(Ok(StatusCode::FOUND)),
            Err(PushError::Status(302))
        ));
        assert!(matches!(
            outcome(Err(OutboundError::Timeout)),
            Err(PushError::Outbound(OutboundError::Timeout))
        ));
    }

    #[test]
    fn base64url_as_node_reads_it() {
        assert_eq!(decode("-_8"), Some(vec![0xfb, 0xff]));
        assert_eq!(decode("+/8="), Some(vec![0xfb, 0xff]));
        assert_eq!(decode("not base64!"), None);
    }
}
