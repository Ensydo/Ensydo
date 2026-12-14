//! VAPID (RFC 8292): the server's P-256 key pair, stored in `server_keys` as web-push's
//! `generateVAPIDKeys` writes it, and the ES256 JWT that signs each push (`getVapidHeaders`).

use base64ct::{Base64UrlUnpadded, Encoding};
use p256::SecretKey;
use p256::ecdsa::signature::Signer;
use p256::ecdsa::{Signature, SigningKey};
use p256::elliptic_curve::sec1::ToSec1Point;
use serde_json::{Value, json};
use url::Url;
use zeroize::Zeroizing;

use crate::error::ApiError;
use crate::random;

/// web-push's `DEFAULT_EXPIRATION_SECONDS`: a JWT is good for 12 hours.
const JWT_LIFETIME_SECS: u64 = 12 * 60 * 60;

/// The server's VAPID key pair.
#[derive(Clone)]
pub struct VapidKeys {
    /// The public key, an uncompressed point in base64url: what the apps subscribe with.
    pub public: String,
    secret: SecretKey,
}

impl std::fmt::Debug for VapidKeys {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_struct("VapidKeys")
            .field("public", &self.public)
            .finish_non_exhaustive()
    }
}

/// Node's `Buffer.from(s, 'base64url')`, which web-push decodes keys with: either alphabet,
/// padding ignored.
pub(crate) fn decode_lenient(s: &str) -> Option<Vec<u8>> {
    let normal: String = s
        .trim_end_matches('=')
        .chars()
        .map(|c| match c {
            '+' => '-',
            '/' => '_',
            c => c,
        })
        .collect();
    Base64UrlUnpadded::decode_vec(&normal).ok()
}

impl VapidKeys {
    /// The pair as stored (`{"publicKey","privateKey"}`, base64url); the public key is derived
    /// from the private one again, so a stored pair that doesn't match is refused.
    pub(crate) fn from_stored(value: &str) -> Option<Self> {
        let stored: Value = serde_json::from_str(value).ok()?;
        let private = Zeroizing::new(decode_lenient(stored.get("privateKey")?.as_str()?)?);
        let public = stored.get("publicKey")?.as_str()?.to_owned();
        let secret = SecretKey::from_slice(&private).ok()?;
        let derived = secret.public_key().to_sec1_point(false);
        (decode_lenient(&public)? == derived.as_bytes()).then_some(Self { public, secret })
    }

    /// A new pair, as `generateVAPIDKeys` writes it.
    fn generate() -> Result<(Self, Zeroizing<String>), ApiError> {
        for _ in 0..16 {
            let scalar = Zeroizing::new(random::bytes::<32>());
            // Zero and values past the group order aren't keys (about 2^-32 of draws): again.
            let Ok(secret) = SecretKey::from_slice(scalar.as_ref()) else {
                continue;
            };
            let public = Base64UrlUnpadded::encode_string(
                secret.public_key().to_sec1_point(false).as_bytes(),
            );
            let stored = Zeroizing::new(
                json!({
                    "publicKey": public,
                    "privateKey": Base64UrlUnpadded::encode_string(scalar.as_ref()),
                })
                .to_string(),
            );
            return Ok((Self { public, secret }, stored));
        }
        Err(ApiError::Internal("no VAPID key drawn".to_owned()))
    }

    /// The `Authorization` header for a push to `endpoint` (`vapid t=<JWT>, k=<public key>`,
    /// the `aes128gcm` form): the JWT's audience is the push service's origin, its subject
    /// `subject` (VAPID_SUBJECT), and it expires 12 hours after `now_secs` (Unix seconds).
    #[must_use]
    pub fn authorization(&self, endpoint: &Url, subject: &str, now_secs: u64) -> String {
        format!(
            "vapid t={}, k={}",
            self.jwt(endpoint, subject, now_secs),
            self.public
        )
    }

    fn jwt(&self, endpoint: &Url, subject: &str, now_secs: u64) -> String {
        // web-push's header, in its key order (the signature covers the bytes as sent).
        let header = Base64UrlUnpadded::encode_string(br#"{"typ":"JWT","alg":"ES256"}"#);
        let claims = json!({
            "aud": endpoint.origin().ascii_serialization(),
            "exp": now_secs + JWT_LIFETIME_SECS,
            "sub": subject,
        });
        let claims = Base64UrlUnpadded::encode_string(claims.to_string().as_bytes());
        let signing_input = format!("{header}.{claims}");
        let signature: Signature = SigningKey::from(&self.secret).sign(signing_input.as_bytes());
        // JWS ES256: r and s, 32 bytes each (RFC 7518 section 3.4), not DER.
        format!(
            "{signing_input}.{}",
            Base64UrlUnpadded::encode_string(&signature.to_bytes())
        )
    }
}

/// push.ts `vapidKeys`: the stored pair, generated and stored on first use; when another
/// process stored one first, that one.
///
/// # Errors
/// The database fails, or the stored pair isn't readable.
pub async fn vapid_keys(db: &tokio_postgres::Client) -> Result<VapidKeys, ApiError> {
    let read = || db.query_opt("select value from server_keys where name = 'vapid'", &[]);
    let mut row = read().await?;
    if row.is_none() {
        let (_, stored) = VapidKeys::generate()?;
        db.execute(
            "insert into server_keys (name, value) values ('vapid', $1)
             on conflict (name) do nothing",
            &[&*stored],
        )
        .await?;
        row = read().await?;
    }
    let value: Zeroizing<String> = Zeroizing::new(
        row.ok_or_else(|| ApiError::Internal("no VAPID key stored".to_owned()))?
            .try_get(0)?,
    );
    VapidKeys::from_stored(&value)
        .ok_or_else(|| ApiError::Internal("the stored VAPID key isn't readable".to_owned()))
}

#[cfg(test)]
mod tests {
    use p256::ecdsa::VerifyingKey;
    use p256::ecdsa::signature::Verifier;

    use super::*;

    fn keys() -> VapidKeys {
        VapidKeys::generate().unwrap().0
    }

    #[test]
    fn stores_and_reads_back_a_pair_as_web_push_writes_it() {
        let (keys, stored) = VapidKeys::generate().unwrap();
        let value: Value = serde_json::from_str(&stored).unwrap();
        let public = value["publicKey"].as_str().unwrap();
        let private = value["privateKey"].as_str().unwrap();
        // generateVAPIDKeys: 65 and 32 bytes, base64url without padding.
        assert_eq!(public.len(), 87);
        assert_eq!(private.len(), 43);
        assert_eq!(Base64UrlUnpadded::decode_vec(public).unwrap()[0], 4);
        assert_eq!(public, keys.public);
        assert_eq!(VapidKeys::from_stored(&stored).unwrap().public, keys.public);
        // A pair whose halves don't belong together, or that isn't one, is refused.
        let other = VapidKeys::generate().unwrap().1;
        let other: Value = serde_json::from_str(&other).unwrap();
        let mixed = json!({ "publicKey": public, "privateKey": other["privateKey"] });
        assert!(VapidKeys::from_stored(&mixed.to_string()).is_none());
        assert!(VapidKeys::from_stored("{}").is_none());
        assert!(VapidKeys::from_stored("not json").is_none());
    }

    #[test]
    fn reads_padded_and_standard_alphabet_keys_as_node_does() {
        assert_eq!(decode_lenient("-_8="), Some(vec![0xfb, 0xff]));
        assert_eq!(decode_lenient("+/8"), Some(vec![0xfb, 0xff]));
        assert_eq!(decode_lenient("*"), None);
    }

    #[test]
    fn signs_an_es256_jwt_for_the_push_service_s_origin() {
        let keys = keys();
        let endpoint = Url::parse("https://push.example.com:8443/wpush/v2/abc?x=1").unwrap();
        let header = keys.authorization(&endpoint, "mailto:ops@example.com", 1_700_000_000);
        let rest = header.strip_prefix("vapid t=").unwrap();
        let (jwt, k) = rest.split_once(", k=").unwrap();
        assert_eq!(k, keys.public);
        let parts: Vec<&str> = jwt.split('.').collect();
        assert_eq!(parts.len(), 3);
        let decode = |s: &str| Base64UrlUnpadded::decode_vec(s).unwrap();
        let head: Value = serde_json::from_slice(&decode(parts[0])).unwrap();
        assert_eq!(head, json!({ "typ": "JWT", "alg": "ES256" }));
        let claims: Value = serde_json::from_slice(&decode(parts[1])).unwrap();
        assert_eq!(
            claims,
            json!({
                "aud": "https://push.example.com:8443",
                "exp": 1_700_000_000 + 43_200,
                "sub": "mailto:ops@example.com",
            })
        );
        let verifying = VerifyingKey::from_sec1_bytes(&decode(&keys.public)).unwrap();
        let signature = Signature::from_slice(&decode(parts[2])).unwrap();
        let input = format!("{}.{}", parts[0], parts[1]);
        assert!(verifying.verify(input.as_bytes(), &signature).is_ok());
        assert!(verifying.verify(b"something else", &signature).is_err());
    }

    #[test]
    fn the_audience_drops_the_default_port_and_the_path() {
        let keys = keys();
        let endpoint = Url::parse("https://fcm.googleapis.com:443/fcm/send/x").unwrap();
        let jwt = keys.jwt(&endpoint, "https://app.example.com", 0);
        let claims = jwt.split('.').nth(1).unwrap();
        let claims: Value =
            serde_json::from_slice(&Base64UrlUnpadded::decode_vec(claims).unwrap()).unwrap();
        assert_eq!(claims["aud"], "https://fcm.googleapis.com");
    }
}
