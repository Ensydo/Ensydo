//! A Google service account's OAuth access token (google-auth-library's `JWTClient` over gtoken):
//! the account's JWT, signed RS256 with its private key, is traded at Google's token endpoint for
//! a bearer token. FCM wakes use it (push/wake.rs), Play billing will. Independent of both: a
//! [`ServiceAccountToken`] is built from the account's credentials and a scope.
//!
//! The token is cached and refreshed once it expires within five minutes (google-auth-library's
//! `DEFAULT_EAGER_REFRESH_THRESHOLD_MILLIS`); callers that arrive during a refresh share its
//! result, a failure included (gtoken's `inFlightRequest`). The key and the tokens are zeroized when dropped and never appear in an error or a log.

use std::fmt;
use std::sync::Arc;
use std::sync::atomic::{AtomicU64, Ordering};
use std::time::Duration;

use axum::body::Bytes;
use base64ct::{Base64UrlUnpadded, Encoding};
use http::{Request, header};
use rsa::pkcs1::DecodeRsaPrivateKey;
use rsa::pkcs1v15::SigningKey;
use rsa::pkcs8::DecodePrivateKey;
use rsa::signature::{SignatureEncoding, Signer};
use serde::{Deserialize, Serialize};
use sha2::Sha256;
use tokio::sync::Mutex;
use zeroize::Zeroizing;

use crate::config::ServiceCredentials;
use crate::outbound::{self, OutboundError};
use crate::push::unix_now;

/// gtoken's `GOOGLE_TOKEN_URL`, also the JWT's `aud`.
const TOKEN_URL: &str = "https://oauth2.googleapis.com/token";

/// gtoken's `GRANT_TYPE`.
const GRANT_TYPE: &str = "urn:ietf:params:oauth:grant-type:jwt-bearer";

/// gtoken's `iat + 3600`: how long the JWT is valid.
const JWT_LIFETIME_SECS: u64 = 3600;

/// authclient.js `DEFAULT_EAGER_REFRESH_THRESHOLD_MILLIS` (5 minutes), in seconds: a token that
/// expires within it is replaced.
const EAGER_REFRESH_SECS: u64 = 5 * 60;

/// How long the token endpoint may take (gaxios sets none; a stuck refresh mustn't hold every
/// caller for ever).
const TOKEN_TIMEOUT: Duration = Duration::from_secs(10);

/// The most of the token endpoint's answer that is read.
const MAX_ANSWER: usize = 64 * 1024;

/// Why there is no token. The texts name neither the key nor a token.
#[derive(Debug, Clone, thiserror::Error)]
pub enum GoogleAuthError {
    /// The private key isn't an RSA key in PEM (PKCS#8, or PKCS#1 as Node also reads).
    #[error("the service account's private key isn't an RSA key in PEM")]
    BadKey,
    /// The JWT couldn't be signed.
    #[error("the JWT couldn't be signed")]
    Sign,
    /// The HTTP client couldn't be made.
    #[error("{0}")]
    Client(OutboundError),
    /// The token endpoint couldn't be reached, or timed out.
    #[error("token request failed: {0}")]
    Request(OutboundError),
    /// The token endpoint answered this status.
    #[error("the token endpoint answered {0}")]
    Status(u16),
    /// The token endpoint's answer wasn't `{access_token, expires_in}`.
    #[error("the token endpoint's answer isn't a token")]
    BadAnswer,
}

/// The JWT's claims, in gtoken's order.
#[derive(Serialize)]
struct Claims<'a> {
    iss: &'a str,
    scope: &'a str,
    aud: &'a str,
    exp: u64,
    iat: u64,
}

/// The token endpoint's answer.
#[derive(Deserialize)]
struct Answer {
    access_token: String,
    expires_in: Option<u64>,
}

/// The cache: the token, and the last refresh that failed (its number in `refreshes`, so that
/// callers that waited for it get its error instead of trying again one after another).
#[derive(Default)]
struct State {
    token: Option<Cached>,
    failed: Option<(u64, GoogleAuthError)>,
}

/// A token and when it stops being valid (Unix seconds).
struct Cached {
    token: Zeroizing<String>,
    expires_at: u64,
}

impl Cached {
    /// google-auth-library `isTokenExpiring`: `expiry_date <= now + threshold`.
    fn usable(&self, now: u64) -> bool {
        self.expires_at > now.saturating_add(EAGER_REFRESH_SECS)
    }
}

/// The clock: Unix seconds.
pub(crate) type Clock = Arc<dyn Fn() -> u64 + Send + Sync>;

/// A service account's access token for one scope: signs in on first use, then reuses the token
/// until it is about to expire.
pub struct ServiceAccountToken {
    client_email: String,
    scope: String,
    key: SigningKey<Sha256>,
    client: outbound::Client,
    token_url: String,
    clock: Clock,
    cache: Mutex<State>,
    /// How many refreshes have finished, with a token or an error.
    refreshes: AtomicU64,
}

impl fmt::Debug for ServiceAccountToken {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.debug_struct("ServiceAccountToken")
            .field("client_email", &self.client_email)
            .field("scope", &self.scope)
            .finish_non_exhaustive()
    }
}

impl ServiceAccountToken {
    /// Tokens for `scope`, signed in with `credentials`. The key is read once, here.
    ///
    /// # Errors
    /// The private key isn't an RSA key in PEM, or the HTTP client can't be made.
    pub fn new(credentials: &ServiceCredentials, scope: &str) -> Result<Self, GoogleAuthError> {
        let client = outbound::Client::public().map_err(GoogleAuthError::Client)?;
        Self::with_parts(credentials, scope, client, TOKEN_URL, Arc::new(unix_now))
    }

    /// [`Self::new`] with the token endpoint, client and clock given (tests).
    pub(crate) fn with_parts(
        credentials: &ServiceCredentials,
        scope: &str,
        client: outbound::Client,
        token_url: &str,
        clock: Clock,
    ) -> Result<Self, GoogleAuthError> {
        // Node's createSign reads PKCS#8 (Google's keys) and PKCS#1, around whitespace too.
        let pem = credentials.private_key.trim();
        let key = rsa::PrivateKey::from_pkcs8_pem(pem)
            .or_else(|_| rsa::PrivateKey::from_pkcs1_pem(pem))
            .map_err(|_| GoogleAuthError::BadKey)?;
        Ok(Self {
            client_email: credentials.client_email.clone(),
            scope: scope.to_owned(),
            key: SigningKey::new(key),
            client,
            token_url: token_url.to_owned(),
            clock,
            cache: Mutex::new(State::default()),
            refreshes: AtomicU64::new(0),
        })
    }

    /// gtoken `jwsSign`'s JWT (header `{"alg":"RS256"}`, as jws writes it), valid from `now_secs` for an hour: `b64url(header).
    /// b64url(claims).b64url(signature)`, RS256.
    ///
    /// # Errors
    /// The JWT couldn't be signed.
    pub fn assertion(&self, now_secs: u64) -> Result<String, GoogleAuthError> {
        let claims = Claims {
            iss: &self.client_email,
            scope: &self.scope,
            aud: TOKEN_URL,
            exp: now_secs.saturating_add(JWT_LIFETIME_SECS),
            iat: now_secs,
        };
        let claims = serde_json::to_vec(&claims).map_err(|_| GoogleAuthError::Sign)?;
        let mut jwt = format!(
            "{}.{}",
            Base64UrlUnpadded::encode_string(br#"{"alg":"RS256"}"#),
            Base64UrlUnpadded::encode_string(&claims),
        );
        let signature = self
            .key
            .try_sign(jwt.as_bytes())
            .map_err(|_| GoogleAuthError::Sign)?;
        jwt.push('.');
        jwt.push_str(&Base64UrlUnpadded::encode_string(&signature.to_vec()));
        Ok(jwt)
    }

    /// A valid access token: the cached one, or a fresh one when it expires within five minutes.
    /// Callers that arrive while one is fetched wait for it and share its result: its token, or
    /// its error (so an outage costs one request per burst, not one per caller in turn).
    ///
    /// # Errors
    /// The token endpoint couldn't be reached or refused the JWT.
    pub async fn access_token(&self) -> Result<Zeroizing<String>, GoogleAuthError> {
        let arrived = self.refreshes.load(Ordering::SeqCst);
        let mut cache = self.cache.lock().await;
        let now = (self.clock)();
        if let Some(cached) = cache.token.as_ref()
            && cached.usable(now)
        {
            return Ok(cached.token.clone());
        }
        // A refresh failed while this caller waited for the lock: its result.
        if let Some((refresh, err)) = &cache.failed
            && *refresh > arrived
        {
            return Err(err.clone());
        }
        let result = self.fetch(now).await;
        // Counted under the lock, once the fetch is done: a caller that read the count before
        // this waited for it.
        let refresh = self
            .refreshes
            .fetch_add(1, Ordering::SeqCst)
            .saturating_add(1);
        match result {
            Ok(fresh) => {
                let token = fresh.token.clone();
                *cache = State {
                    token: Some(fresh),
                    failed: None,
                };
                Ok(token)
            }
            Err(err) => {
                cache.failed = Some((refresh, err.clone()));
                Err(err)
            }
        }
    }

    /// The form POST gtoken sends.
    fn token_request(&self, now: u64) -> Result<Request<Bytes>, GoogleAuthError> {
        let assertion = Zeroizing::new(self.assertion(now)?);
        let form = Zeroizing::new(
            url::form_urlencoded::Serializer::new(String::new())
                .append_pair("grant_type", GRANT_TYPE)
                .append_pair("assertion", &assertion)
                .finish(),
        );
        Request::post(&self.token_url)
            .header(header::CONTENT_TYPE, "application/x-www-form-urlencoded")
            .body(Bytes::copy_from_slice(form.as_bytes()))
            .map_err(|_| GoogleAuthError::Sign)
    }

    async fn fetch(&self, now: u64) -> Result<Cached, GoogleAuthError> {
        let req = self.token_request(now)?;
        let deadline = tokio::time::Instant::now() + TOKEN_TIMEOUT;
        let res = self
            .client
            .send_or_resend(req, deadline)
            .await
            .map_err(GoogleAuthError::Request)?;
        let status = res.status();
        let body = outbound::read_body(res.into_body(), MAX_ANSWER, deadline)
            .await
            .map_err(GoogleAuthError::Request)?;
        if !status.is_success() {
            return Err(GoogleAuthError::Status(status.as_u16()));
        }
        let answer: Answer =
            serde_json::from_slice(&body).map_err(|_| GoogleAuthError::BadAnswer)?;
        let token = Zeroizing::new(answer.access_token);
        if token.is_empty() {
            return Err(GoogleAuthError::BadAnswer);
        }
        // tokenHandler.js: `now + (expires_in ?? 0) * 1000`; without it the token is expired at
        // once and the next call fetches another.
        let expires_at = now.saturating_add(answer.expires_in.unwrap_or(0));
        Ok(Cached { token, expires_at })
    }
}

/// Test support: a service account key made at test time (none is committed).
#[cfg(test)]
pub(crate) mod test_support {
    use std::sync::OnceLock;

    use rsa::pkcs8::{EncodePrivateKey, LineEnding};

    use crate::config::ServiceCredentials;

    fn key() -> &'static rsa::PrivateKey {
        static KEY: OnceLock<rsa::PrivateKey> = OnceLock::new();
        KEY.get_or_init(|| rsa::PrivateKey::new(&mut getrandom::SysRng, 2048).unwrap())
    }

    /// The test key's public half.
    pub(crate) fn public() -> rsa::PublicKey {
        rsa::PublicKey::from(key())
    }

    /// A service account with the test key.
    pub(crate) fn credentials() -> ServiceCredentials {
        ServiceCredentials {
            client_email: "wake@ensydo-app.iam.gserviceaccount.test".to_owned(),
            private_key: key().to_pkcs8_pem(LineEnding::LF).unwrap().to_string(),
        }
    }
}

#[cfg(test)]
mod tests {
    use std::sync::Mutex;
    use std::sync::atomic::{AtomicU64, AtomicUsize, Ordering};

    use axum::Router;
    use axum::extract::State;
    use axum::http::StatusCode;
    use axum::routing::post;
    use rsa::pkcs1v15::{Signature, VerifyingKey};
    use rsa::signature::Verifier;

    use super::test_support::{credentials, public};
    use super::*;

    const SCOPE: &str = "https://www.googleapis.com/auth/firebase.messaging";

    fn decode(part: &str) -> Vec<u8> {
        Base64UrlUnpadded::decode_vec(part).unwrap()
    }

    fn account(url: &str, clock: Clock) -> ServiceAccountToken {
        ServiceAccountToken::with_parts(
            &credentials(),
            SCOPE,
            outbound::Client::trusted().unwrap(),
            url,
            clock,
        )
        .unwrap()
    }

    /// gtoken's JWT: the header, the claims (`iat + 3600`), and RS256 over `header.claims`.
    #[test]
    fn the_assertion_is_a_signed_jwt() {
        let ac = account("http://unused.test/", Arc::new(|| 0));
        let jwt = ac.assertion(1_700_000_000).unwrap();
        let parts: Vec<&str> = jwt.split('.').collect();
        assert_eq!(parts.len(), 3);
        assert_eq!(decode(parts[0]), br#"{"alg":"RS256"}"#);
        assert_eq!(
            String::from_utf8(decode(parts[1])).unwrap(),
            format!(
                r#"{{"iss":"wake@ensydo-app.iam.gserviceaccount.test","scope":"{SCOPE}","aud":"https://oauth2.googleapis.com/token","exp":1700003600,"iat":1700000000}}"#
            )
        );
        let signed = format!("{}.{}", parts[0], parts[1]);
        let signature = Signature::try_from(decode(parts[2]).as_slice()).unwrap();
        VerifyingKey::<Sha256>::new(public())
            .verify(signed.as_bytes(), &signature)
            .unwrap();
        // Another message doesn't verify under it.
        assert!(
            VerifyingKey::<Sha256>::new(public())
                .verify(b"other", &signature)
                .is_err()
        );
    }

    #[test]
    fn a_bad_key_is_an_error_that_does_not_show_the_key() {
        let mut creds = credentials();
        let half: String = creds.private_key.chars().take(600).collect();
        for bad in ["", "not a key", &half] {
            creds.private_key = bad.to_owned();
            let err = ServiceAccountToken::new(&creds, SCOPE).unwrap_err();
            assert!(matches!(err, GoogleAuthError::BadKey));
            let text = format!("{err} {err:?}");
            assert!(
                !text.contains("BEGIN") && !text.contains("not a key"),
                "{text}"
            );
        }
        // The debug output of the credentials and the token source hides the key too.
        let creds = credentials();
        assert!(!format!("{creds:?}").contains("BEGIN"));
        let ac = account("http://unused.test/", Arc::new(|| 0));
        assert!(!format!("{ac:?}").contains("BEGIN"));
    }

    #[test]
    fn a_token_is_replaced_five_minutes_before_it_expires() {
        let token = Cached {
            token: Zeroizing::new("t".to_owned()),
            expires_at: 10_000,
        };
        assert!(token.usable(9_000));
        assert!(token.usable(10_000 - EAGER_REFRESH_SECS - 1));
        assert!(!token.usable(10_000 - EAGER_REFRESH_SECS));
        assert!(!token.usable(10_000));
        assert!(!token.usable(20_000));
    }

    /// What the fake token endpoint saw, and what it answers.
    #[derive(Default)]
    struct Endpoint {
        seen: Mutex<Vec<(String, String)>>,
        calls: AtomicUsize,
        status: Mutex<Option<StatusCode>>,
        answer: Mutex<Option<String>>,
    }

    async fn token_endpoint(
        State(endpoint): State<Arc<Endpoint>>,
        headers: http::HeaderMap,
        body: String,
    ) -> (StatusCode, String) {
        let n = endpoint.calls.fetch_add(1, Ordering::SeqCst);
        // A little time, so that concurrent callers overlap.
        tokio::time::sleep(Duration::from_millis(50)).await;
        let content_type = headers["content-type"].to_str().unwrap().to_owned();
        endpoint.seen.lock().unwrap().push((content_type, body));
        let status = (*endpoint.status.lock().unwrap()).unwrap_or(StatusCode::OK);
        let answer = endpoint.answer.lock().unwrap().clone().unwrap_or_else(|| {
            format!(r#"{{"access_token":"token-{n}","expires_in":3599,"token_type":"Bearer"}}"#)
        });
        (status, answer)
    }

    async fn serve(endpoint: Arc<Endpoint>) -> String {
        let app = Router::new()
            .route("/token", post(token_endpoint))
            .with_state(endpoint);
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let addr = listener.local_addr().unwrap();
        tokio::spawn(async move { axum::serve(listener, app).await });
        format!("http://{addr}/token")
    }

    fn clock(now: &Arc<AtomicU64>) -> Clock {
        let now = Arc::clone(now);
        Arc::new(move || now.load(Ordering::SeqCst))
    }

    #[tokio::test]
    async fn fetches_caches_and_refreshes_the_token() {
        let endpoint = Arc::new(Endpoint::default());
        let url = serve(Arc::clone(&endpoint)).await;
        let now = Arc::new(AtomicU64::new(1_700_000_000));
        let ac = account(&url, clock(&now));

        assert_eq!(&**ac.access_token().await.unwrap(), "token-0");
        {
            let seen = endpoint.seen.lock().unwrap();
            let (content_type, body) = &seen[0];
            assert_eq!(content_type, "application/x-www-form-urlencoded");
            let form: Vec<(String, String)> = url::form_urlencoded::parse(body.as_bytes())
                .into_owned()
                .collect();
            assert_eq!(form.len(), 2);
            assert_eq!(form[0], ("grant_type".to_owned(), GRANT_TYPE.to_owned()));
            assert_eq!(form[1].0, "assertion");
            let jwt: Vec<&str> = form[1].1.split('.').collect();
            let signature = Signature::try_from(decode(jwt[2]).as_slice()).unwrap();
            VerifyingKey::<Sha256>::new(public())
                .verify(format!("{}.{}", jwt[0], jwt[1]).as_bytes(), &signature)
                .unwrap();
            assert!(
                String::from_utf8(decode(jwt[1]))
                    .unwrap()
                    .ends_with(r#""exp":1700003600,"iat":1700000000}"#)
            );
        }

        // Cached while it has more than five minutes left (3599 s - 299 s).
        now.fetch_add(3599 - EAGER_REFRESH_SECS - 1, Ordering::SeqCst);
        assert_eq!(&**ac.access_token().await.unwrap(), "token-0");
        assert_eq!(endpoint.calls.load(Ordering::SeqCst), 1);

        // Within five minutes of its expiry: a new one, signed at the new time.
        now.fetch_add(1, Ordering::SeqCst);
        assert_eq!(&**ac.access_token().await.unwrap(), "token-1");
        assert_eq!(endpoint.calls.load(Ordering::SeqCst), 2);
        assert_eq!(&**ac.access_token().await.unwrap(), "token-1");
        assert_eq!(endpoint.calls.load(Ordering::SeqCst), 2);
    }

    #[tokio::test]
    async fn callers_share_one_refresh() {
        let endpoint = Arc::new(Endpoint::default());
        let url = serve(Arc::clone(&endpoint)).await;
        let ac = Arc::new(account(&url, Arc::new(|| 1_700_000_000)));
        let mut tasks = tokio::task::JoinSet::new();
        for _ in 0..8 {
            let ac = Arc::clone(&ac);
            tasks.spawn(async move { ac.access_token().await.unwrap().to_string() });
        }
        while let Some(token) = tasks.join_next().await {
            assert_eq!(token.unwrap(), "token-0");
        }
        assert_eq!(endpoint.calls.load(Ordering::SeqCst), 1);
    }

    #[tokio::test]
    async fn callers_waiting_for_a_refresh_that_fails_share_its_error() {
        let endpoint = Arc::new(Endpoint::default());
        let url = serve(Arc::clone(&endpoint)).await;
        let ac = Arc::new(account(&url, Arc::new(|| 1_700_000_000)));
        *endpoint.status.lock().unwrap() = Some(StatusCode::BAD_REQUEST);
        let mut tasks = tokio::task::JoinSet::new();
        for _ in 0..8 {
            let ac = Arc::clone(&ac);
            tasks.spawn(async move { ac.access_token().await });
        }
        while let Some(result) = tasks.join_next().await {
            assert!(matches!(result.unwrap(), Err(GoogleAuthError::Status(400))));
        }
        assert_eq!(endpoint.calls.load(Ordering::SeqCst), 1);
        // A caller after the failure tries again.
        *endpoint.status.lock().unwrap() = None;
        assert_eq!(&**ac.access_token().await.unwrap(), "token-1");
    }

    /// Node reads a PKCS#1 key and whitespace around it too.
    #[test]
    fn a_pkcs1_key_with_whitespace_is_read() {
        use rsa::pkcs1::{EncodeRsaPrivateKey, LineEnding};
        let mut creds = credentials();
        let key = rsa::PrivateKey::from_pkcs8_pem(&creds.private_key).unwrap();
        creds.private_key = format!(
            "\n  {}\n",
            key.to_pkcs1_pem(LineEnding::LF).unwrap().as_str()
        );
        let ac = ServiceAccountToken::new(&creds, SCOPE).unwrap();
        assert!(ac.assertion(1).is_ok());
    }

    #[tokio::test]
    async fn a_refusal_or_a_wrong_answer_is_an_error_and_is_not_cached() {
        let endpoint = Arc::new(Endpoint::default());
        let url = serve(Arc::clone(&endpoint)).await;
        let ac = account(&url, Arc::new(|| 1_700_000_000));

        *endpoint.status.lock().unwrap() = Some(StatusCode::BAD_REQUEST);
        *endpoint.answer.lock().unwrap() = Some(r#"{"error":"invalid_grant"}"#.to_owned());
        assert!(matches!(
            ac.access_token().await,
            Err(GoogleAuthError::Status(400))
        ));

        *endpoint.status.lock().unwrap() = None;
        *endpoint.answer.lock().unwrap() = Some("<html>".to_owned());
        assert!(matches!(
            ac.access_token().await,
            Err(GoogleAuthError::BadAnswer)
        ));
        *endpoint.answer.lock().unwrap() = Some(r#"{"access_token":""}"#.to_owned());
        assert!(matches!(
            ac.access_token().await,
            Err(GoogleAuthError::BadAnswer)
        ));

        // An answer without `expires_in` is used once and not kept (tokenHandler.js `?? 0`).
        *endpoint.answer.lock().unwrap() = Some(r#"{"access_token":"brief"}"#.to_owned());
        assert_eq!(&**ac.access_token().await.unwrap(), "brief");
        let calls = endpoint.calls.load(Ordering::SeqCst);
        *endpoint.answer.lock().unwrap() = Some(r#"{"access_token":"again"}"#.to_owned());
        assert_eq!(&**ac.access_token().await.unwrap(), "again");
        assert_eq!(endpoint.calls.load(Ordering::SeqCst), calls + 1);

        // It recovers once Google answers.
        *endpoint.answer.lock().unwrap() =
            Some(r#"{"access_token":"ok","expires_in":3600}"#.to_owned());
        assert_eq!(&**ac.access_token().await.unwrap(), "ok");
    }
}
