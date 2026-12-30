//! Requests the server makes to other servers, and the HTTP client
//! itself. Hyper's client on rustls with `ring` and
//! the system's CA certificates; no OpenSSL.
//!
//! Requests to addresses users give the server (calendar links, link titles, Web Push and
//! UnifiedPush endpoints) must not reach the server's own network: internal-only services often
//! answer anyone on the LAN. A [`Client::public`] refuses blocked addresses when it connects
//! (DNS rebinding can't slip past a check made before), and IP literals in the URL before that.
//! A [`Client::trusted`] is for hosts the operator named (S3, the release store, a telemetry
//! collector, a calendar host on the allow list).

use std::fmt;
use std::future::Future;
use std::io;
use std::net::{IpAddr, Ipv4Addr, Ipv6Addr, SocketAddr};
use std::pin::Pin;
use std::task::{Context, Poll};
use std::time::Duration;

use axum::body::{Body as AxumBody, Bytes};
use http::{Request, Response, Uri};
use http_body_util::{BodyExt, Limited};
use hyper_rustls::{HttpsConnector, HttpsConnectorBuilder};
use hyper_util::client::legacy::Client as Hyper;
use hyper_util::client::legacy::connect::HttpConnector;
use hyper_util::client::legacy::connect::dns::Name;
use hyper_util::rt::TokioExecutor;
use tokio::time::{Instant, timeout_at};
use url::Url;

/// IPv4 networks no request to a user-given address may reach: loopback, private, link-local,
/// CGNAT, benchmarking, multicast, reserved and unspecified.
const BLOCKED_V4: [(Ipv4Addr, u8); 10] = [
    (Ipv4Addr::new(0, 0, 0, 0), 8),
    (Ipv4Addr::new(10, 0, 0, 0), 8),
    (Ipv4Addr::new(100, 64, 0, 0), 10),
    (Ipv4Addr::new(127, 0, 0, 0), 8),
    (Ipv4Addr::new(169, 254, 0, 0), 16),
    (Ipv4Addr::new(172, 16, 0, 0), 12),
    (Ipv4Addr::new(192, 0, 0, 0), 24),
    (Ipv4Addr::new(192, 168, 0, 0), 16),
    (Ipv4Addr::new(198, 18, 0, 0), 15),
    (Ipv4Addr::new(224, 0, 0, 0), 3),
];

/// IPv6 networks: unique local, link-local, multicast, and the forms that carry an IPv4
/// address (IPv4-compatible `::/96`, NAT64, 6to4).
const BLOCKED_V6: [(Ipv6Addr, u8); 10] = [
    (Ipv6Addr::UNSPECIFIED, 96),
    (Ipv6Addr::new(0xfc00, 0, 0, 0, 0, 0, 0, 0), 7),
    (Ipv6Addr::new(0xfe80, 0, 0, 0, 0, 0, 0, 0), 10),
    (Ipv6Addr::new(0xff00, 0, 0, 0, 0, 0, 0, 0), 8),
    (Ipv6Addr::new(0x64, 0xff9b, 0, 0, 0, 0, 0, 0), 96),
    (Ipv6Addr::new(0x2002, 0, 0, 0, 0, 0, 0, 0), 16),
    // The rarer ways to an IPv4 address or a private network: IPv4-translated, a network's own
    // NAT64, Teredo, and the old site-local range.
    (Ipv6Addr::new(0, 0, 0, 0, 0xffff, 0, 0, 0), 96),
    (Ipv6Addr::new(0x64, 0xff9b, 1, 0, 0, 0, 0, 0), 48),
    (Ipv6Addr::new(0x2001, 0, 0, 0, 0, 0, 0, 0), 32),
    (Ipv6Addr::new(0xfec0, 0, 0, 0, 0, 0, 0, 0), 10),
];

fn in_net(addr: u128, net: u128, bits: u8, width: u8) -> bool {
    let shift = u32::from(width - bits);
    addr.checked_shr(shift) == net.checked_shr(shift)
}

/// Whether an address is one requests to user-given hosts must not reach: `isBlockedAddress`.
/// An IPv4-mapped IPv6 address (`::ffff:10.0.0.1`) counts as its IPv4 address.
#[must_use]
pub fn is_blocked_address(ip: IpAddr) -> bool {
    match ip {
        IpAddr::V4(v4) => BLOCKED_V4.iter().any(|(net, bits)| {
            in_net(
                u128::from(u32::from(v4)),
                u128::from(u32::from(*net)),
                *bits,
                32,
            )
        }),
        IpAddr::V6(v6) => match v6.to_ipv4_mapped() {
            Some(v4) => is_blocked_address(IpAddr::V4(v4)),
            None => BLOCKED_V6
                .iter()
                .any(|(net, bits)| in_net(u128::from(v6), u128::from(*net), *bits, 128)),
        },
    }
}

/// A URL's host without IPv6 brackets: `hostOf`.
#[must_use]
pub fn host_of(url: &Url) -> String {
    url.host_str()
        .unwrap_or_default()
        .trim_start_matches('[')
        .trim_end_matches(']')
        .to_owned()
}

/// Whether a URL names a blocked address itself (`https://10.0.0.1/`): such hosts skip the DNS
/// lookup, so the resolver never sees them: `blockedLiteral`.
#[must_use]
pub fn blocked_literal(url: &Url) -> bool {
    host_of(url).parse::<IpAddr>().is_ok_and(is_blocked_address)
}

/// A push endpoint (Web Push, UnifiedPush) that must not be sent to: unparsable, not https, or
/// a blocked address: `blockedEndpoint`.
#[must_use]
pub fn blocked_endpoint(endpoint: &str) -> bool {
    Url::parse(endpoint).map_or(true, |url| url.scheme() != "https" || blocked_literal(&url))
}

/// The error a [`Client::public`] connection fails with when its host is a blocked address
/// (`EBLOCKED`).
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Blocked;

impl fmt::Display for Blocked {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.write_str("blocked address")
    }
}

impl std::error::Error for Blocked {}

/// The DNS lookup the clients connect through (`safeLookup`): the system resolver, refusing a
/// name when any of its addresses is blocked, unless private addresses are allowed (a host the
/// operator named).
#[derive(Debug, Clone, Copy)]
pub struct Resolver {
    allow_private: bool,
}

impl tower::Service<Name> for Resolver {
    type Response = std::vec::IntoIter<SocketAddr>;
    type Error = io::Error;
    type Future = Pin<Box<dyn Future<Output = io::Result<Self::Response>> + Send>>;

    fn poll_ready(&mut self, _: &mut Context<'_>) -> Poll<io::Result<()>> {
        Poll::Ready(Ok(()))
    }

    fn call(&mut self, name: Name) -> Self::Future {
        let allow_private = self.allow_private;
        Box::pin(async move {
            let found: Vec<SocketAddr> =
                tokio::net::lookup_host((name.as_str(), 0)).await?.collect();
            if !allow_private && found.iter().any(|a| is_blocked_address(a.ip())) {
                return Err(io::Error::new(io::ErrorKind::PermissionDenied, Blocked));
            }
            if found.is_empty() {
                return Err(io::Error::new(io::ErrorKind::NotFound, "no address"));
            }
            Ok(found.into_iter())
        })
    }
}

/// Why an outbound request failed.
#[derive(Debug, Clone, thiserror::Error)]
pub enum OutboundError {
    /// The host is (or resolves to) a blocked address.
    #[error("blocked address")]
    Blocked,
    /// The deadline passed.
    #[error("timed out")]
    Timeout,
    /// The body is over the limit.
    #[error("response too large")]
    TooLarge,
    /// The system's CA certificates couldn't be read.
    #[error("no CA certificates: {0}")]
    Roots(String),
    /// Connecting or the exchange failed (DNS, TCP, TLS, HTTP). The text is for the log: it can
    /// name the host, so an answer to a user carries a fixed code instead (as outbound.ts does).
    #[error("request failed: {0}")]
    Failed(String),
}

/// Whether an error, or one of its sources, is a [`Blocked`] connection.
fn was_blocked(err: &(dyn std::error::Error + 'static)) -> bool {
    let mut next = Some(err);
    while let Some(err) = next {
        if err.is::<Blocked>() {
            return true;
        }
        if let Some(io) = err.downcast_ref::<io::Error>()
            && matches!(io.get_ref(), Some(inner) if inner.is::<Blocked>())
        {
            return true;
        }
        next = err.source();
    }
    false
}

/// How long a TCP connect may take, whatever the request's deadline.
const CONNECT_TIMEOUT: Duration = Duration::from_secs(10);

/// A request body: bytes (`Body::from`) or a stream (`Body::from_stream`, e.g. an upload from a
/// file; give it a content-length).
pub type Body = AxumBody;

type Pooled = Hyper<HttpsConnector<HttpConnector<Resolver>>, Body>;

/// An HTTP(S) client: pooled connections (except [`Client::for_links`]), http and https, HTTP/1.1 (what Node's agents speak).
#[derive(Clone)]
pub struct Client {
    hyper: Pooled,
    /// The same without a pool, for [`Client::send_or_resend`]'s second try.
    fresh: Pooled,
    allow_private: bool,
}

impl fmt::Debug for Client {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.debug_struct("Client")
            .field("allow_private", &self.allow_private)
            .finish_non_exhaustive()
    }
}

impl Client {
    fn new(allow_private: bool, reuse: bool) -> Result<Self, OutboundError> {
        let mut http = HttpConnector::new_with_resolver(Resolver { allow_private });
        // A connect that outlives its request (hyper finishes it in the background to fill the
        // pool) still ends: a black-holed host holds a socket this long, not the kernel's minutes.
        http.set_connect_timeout(Some(CONNECT_TIMEOUT));
        // https too: the TLS connector wraps it.
        http.enforce_http(false);
        // ring, not aws-lc-rs (a larger C build that needs CMake; ring's C and assembly build with
        // the image's gcc): its provider has no post-quantum key exchange, which rustls marks
        // deprecated.
        #[expect(deprecated, reason = "ring's provider: the TLS crypto ADR 002 chose")]
        let provider = rustls::crypto::ring::default_provider();
        let https = HttpsConnectorBuilder::new()
            .with_provider_and_native_roots(provider)
            .map_err(|err| OutboundError::Roots(err.to_string()))?
            .https_or_http()
            .enable_http1()
            .wrap_connector(http);
        let fresh: Pooled = Hyper::builder(TokioExecutor::new())
            .pool_max_idle_per_host(0)
            .build(https.clone());
        let hyper = if reuse {
            Hyper::builder(TokioExecutor::new()).build(https)
        } else {
            fresh.clone()
        };
        Ok(Self {
            hyper,
            fresh,
            allow_private,
        })
    }

    /// For addresses users give the server: blocked addresses are refused.
    ///
    /// # Errors
    /// The system's CA certificates can't be read.
    pub fn public() -> Result<Self, OutboundError> {
        Self::new(false, true)
    }

    /// For hosts the operator named: any address.
    ///
    /// # Errors
    /// The system's CA certificates can't be read.
    pub fn trusted() -> Result<Self, OutboundError> {
        Self::new(true, true)
    }

    /// For the links users give (calendars, pages): one as [`Client::public`], one as
    /// [`Client::trusted`], and both with a new connection for each request. These hosts are
    /// asked now and then, and many close an idle connection after a few seconds: a request
    /// that went out on one just as it closed failed, and the user read that their calendar's
    /// host couldn't be reached.
    ///
    /// # Errors
    /// The system's CA certificates can't be read.
    pub fn for_links() -> Result<(Self, Self), OutboundError> {
        Ok((Self::new(false, false)?, Self::new(true, false)?))
    }

    /// Sends a request: the body sent and the answer's head received before `deadline`. The
    /// answer's body is a stream that no deadline bounds: hand it on, or read it with [`read_body`].
    ///
    /// # Errors
    /// A blocked address, the deadline, or the request failing.
    pub async fn send(
        &self,
        req: Request<Body>,
        deadline: Instant,
    ) -> Result<Response<AxumBody>, OutboundError> {
        self.attempt(&self.hyper, req, deadline)
            .await
            .map_err(|failure| failure.error)
    }

    /// [`Client::send`] for a request that must not get lost and may arrive twice (a push, a
    /// sign-in): when the connection closes without an answer, it's sent once more, on a new
    /// connection and within the same `deadline`.
    ///
    /// A host closes a kept connection when it has been idle for a while. A request that goes out
    /// just then is lost, and nothing says whether the host read it: hyper resends only what it
    /// hadn't written yet. An answer (whatever its status), a timeout, a refused connection and a
    /// blocked address are never tried again.
    ///
    /// # Errors
    /// As [`Client::send`]; the second try's, if there was one.
    pub async fn send_or_resend(
        &self,
        req: Request<Bytes>,
        deadline: Instant,
    ) -> Result<Response<AxumBody>, OutboundError> {
        let again = req.clone();
        match self
            .attempt(&self.hyper, req.map(Body::from), deadline)
            .await
        {
            Err(failure) if failure.unanswered => {
                tracing::debug!("connection closed unanswered, sending again");
                // Not from the pool: after a pause its other connections are as old.
                self.attempt(&self.fresh, again.map(Body::from), deadline)
                    .await
            }
            done => done,
        }
        .map_err(|failure| failure.error)
    }

    async fn attempt(
        &self,
        hyper: &Pooled,
        req: Request<Body>,
        deadline: Instant,
    ) -> Result<Response<AxumBody>, Failure> {
        let failed = |error| Failure {
            error,
            unanswered: false,
        };
        if !self.allow_private && blocked_uri(req.uri()) {
            return Err(failed(OutboundError::Blocked));
        }
        match timeout_at(deadline, hyper.request(req)).await {
            Err(_) => Err(failed(OutboundError::Timeout)),
            Ok(Ok(res)) => Ok(res.map(AxumBody::new)),
            Ok(Err(err)) if was_blocked(&err) => Err(failed(OutboundError::Blocked)),
            Ok(Err(err)) => Err(Failure {
                unanswered: !err.is_connect() && closed_unanswered(&err),
                error: OutboundError::Failed(chain(&err)),
            }),
        }
    }
}

/// A failed try: what to report, and whether the connection closed before an answer came.
struct Failure {
    error: OutboundError,
    unanswered: bool,
}

/// Whether an error, or one of its sources, says that the connection closed under the request.
fn closed_unanswered(err: &(dyn std::error::Error + 'static)) -> bool {
    use io::ErrorKind::{
        BrokenPipe, ConnectionAborted, ConnectionReset, NotConnected, UnexpectedEof,
    };
    let mut next = Some(err);
    while let Some(err) = next {
        if err
            .downcast_ref::<hyper::Error>()
            .is_some_and(|e| e.is_incomplete_message() || e.is_canceled() || e.is_closed())
        {
            return true;
        }
        if err.downcast_ref::<io::Error>().is_some_and(|e| {
            matches!(
                e.kind(),
                BrokenPipe | ConnectionAborted | ConnectionReset | NotConnected | UnexpectedEof
            )
        }) {
            return true;
        }
        next = err.source();
    }
    false
}

/// An error with its sources, as one line (hyper's own says only "client error (Connect)").
fn chain(err: &(dyn std::error::Error + 'static)) -> String {
    let mut text = err.to_string();
    let mut next = err.source();
    while let Some(source) = next {
        text.push_str(": ");
        text.push_str(&source.to_string());
        next = source.source();
    }
    text
}

/// Whether a request's URI names a blocked address itself.
fn blocked_uri(uri: &Uri) -> bool {
    uri.host()
        .map(|h| h.trim_start_matches('[').trim_end_matches(']'))
        .and_then(|h| h.parse::<IpAddr>().ok())
        .is_some_and(is_blocked_address)
}

/// A response's body, at most `max` bytes as they arrive, before `deadline`. A compressed body
/// is limited again when it's decompressed (a small gzip can expand without bound).
///
/// # Errors
/// Over `max`, the deadline, or the connection failing.
pub async fn read_body(
    body: AxumBody,
    max: usize,
    deadline: Instant,
) -> Result<Bytes, OutboundError> {
    match timeout_at(deadline, Limited::new(body, max).collect()).await {
        Err(_) => Err(OutboundError::Timeout),
        Ok(Ok(collected)) => Ok(collected.to_bytes()),
        Ok(Err(err)) if err.is::<http_body_util::LengthLimitError>() => {
            Err(OutboundError::TooLarge)
        }
        Ok(Err(err)) => Err(OutboundError::Failed(err.to_string())),
    }
}

/// Test support: hosts that close a kept connection just as the next request arrives.
#[cfg(test)]
pub(crate) mod test_support {
    use std::net::SocketAddr;
    use std::sync::{Arc, Mutex};

    use tokio::io::{AsyncReadExt, AsyncWriteExt};
    use tokio::net::{TcpListener, TcpStream};

    /// The requests a host read, as they came.
    pub(crate) type Seen = Arc<Mutex<Vec<String>>>;

    /// A request, head and body (its content-length); `None` when the client closed.
    async fn read_request(socket: &mut TcpStream) -> Option<String> {
        let mut got = Vec::new();
        let mut buf = [0u8; 8192];
        loop {
            let text = String::from_utf8_lossy(&got).to_ascii_lowercase();
            if let Some((head, body)) = text.split_once("\r\n\r\n") {
                let length = head
                    .lines()
                    .find_map(|l| l.strip_prefix("content-length:"))
                    .map_or(0, |l| l.trim().parse::<usize>().unwrap());
                if body.len() >= length {
                    return Some(String::from_utf8_lossy(&got).into_owned());
                }
            }
            match socket.read(&mut buf).await.unwrap_or(0) {
                0 => return None,
                n => got.extend_from_slice(&buf[..n]),
            }
        }
    }

    /// A host on 127.0.0.1 that answers the first `answers` requests of each connection with
    /// `status` and `body` and keeps it open, then reads one more and closes without an answer.
    pub(crate) async fn closing_host(
        answers: usize,
        status: &'static str,
        body: &'static str,
    ) -> (SocketAddr, Seen) {
        host(answers, status, body, false).await
    }

    /// [`closing_host`] that resets the connection (a TCP RST) instead of ending it.
    pub(crate) async fn resetting_host(
        answers: usize,
        status: &'static str,
        body: &'static str,
    ) -> (SocketAddr, Seen) {
        host(answers, status, body, true).await
    }

    async fn host(
        answers: usize,
        status: &'static str,
        body: &'static str,
        reset: bool,
    ) -> (SocketAddr, Seen) {
        let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
        let addr = listener.local_addr().unwrap();
        let seen = Seen::default();
        let log = Arc::clone(&seen);
        tokio::spawn(async move {
            while let Ok((mut socket, _)) = listener.accept().await {
                let log = Arc::clone(&log);
                tokio::spawn(async move {
                    for _ in 0..answers {
                        let Some(req) = read_request(&mut socket).await else {
                            return;
                        };
                        log.lock().unwrap().push(req);
                        let answer = format!(
                            "HTTP/1.1 {status}\r\ncontent-length: {}\r\n\r\n{body}",
                            body.len()
                        );
                        socket.write_all(answer.as_bytes()).await.unwrap();
                    }
                    if let Some(req) = read_request(&mut socket).await {
                        log.lock().unwrap().push(req);
                    }
                    if reset {
                        socket.set_zero_linger().unwrap();
                    }
                });
            }
        });
        (addr, seen)
    }

    /// Lets the answered connection get back into the client's pool.
    pub(crate) async fn settle() {
        tokio::time::sleep(std::time::Duration::from_millis(50)).await;
    }
}

#[cfg(test)]
mod tests {
    use super::test_support::{closing_host, resetting_host, settle};
    use super::*;

    fn post(addr: SocketAddr, body: &'static str) -> Request<Bytes> {
        Request::post(format!("http://{addr}/"))
            .body(Bytes::from_static(body.as_bytes()))
            .unwrap()
    }

    fn soon() -> Instant {
        Instant::now() + Duration::from_secs(5)
    }

    #[tokio::test]
    async fn sends_again_when_the_kept_connection_closes_unanswered() {
        let (addr, seen) = closing_host(1, "200 OK", "ok").await;
        let client = Client::trusted().unwrap();
        // Several at once, so the pool holds several connections the host is about to close.
        let burst = || {
            futures_util::future::join_all(
                ["a", "b", "c"].map(|b| client.send_or_resend(post(addr, b), soon())),
            )
        };
        for res in burst().await {
            assert_eq!(res.unwrap().status(), 200);
        }
        settle().await;
        seen.lock().unwrap().clear();
        for res in burst().await {
            assert_eq!(res.unwrap().status(), 200);
        }
        // Each went out twice: read and dropped, then answered.
        let seen = seen.lock().unwrap();
        for body in ["a", "b", "c"] {
            let count = seen.iter().filter(|r| r.ends_with(body)).count();
            assert_eq!(count, 2, "{body}: {seen:?}");
        }
    }

    #[tokio::test]
    async fn sends_again_when_the_kept_connection_is_reset() {
        let (addr, seen) = resetting_host(1, "200 OK", "ok").await;
        let client = Client::trusted().unwrap();
        for _ in 0..2 {
            let res = client.send_or_resend(post(addr, "a"), soon()).await;
            assert_eq!(res.unwrap().status(), 200);
            settle().await;
        }
        assert_eq!(seen.lock().unwrap().len(), 3);
    }

    #[tokio::test]
    async fn plain_send_reports_the_closed_connection() {
        let (addr, _) = closing_host(1, "200 OK", "ok").await;
        let client = Client::trusted().unwrap();
        let send = || client.send(post(addr, "a").map(Body::from), soon());
        send().await.unwrap();
        settle().await;
        assert!(matches!(send().await, Err(OutboundError::Failed(_))));
    }

    #[tokio::test]
    async fn sends_again_only_once() {
        let (addr, seen) = closing_host(0, "", "").await;
        let client = Client::trusted().unwrap();
        let err = client.send_or_resend(post(addr, "a"), soon()).await;
        assert!(matches!(err, Err(OutboundError::Failed(_))));
        assert_eq!(seen.lock().unwrap().len(), 2);
    }

    #[tokio::test]
    async fn an_answer_or_a_timeout_is_not_sent_again() {
        let (addr, seen) = closing_host(1, "503 Service Unavailable", "").await;
        let client = Client::trusted().unwrap();
        let res = client.send_or_resend(post(addr, "a"), soon()).await;
        assert_eq!(res.unwrap().status(), 503);
        assert_eq!(seen.lock().unwrap().len(), 1);

        // A host that takes the connection and says nothing.
        let silent = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let deadline = Instant::now() + Duration::from_millis(200);
        let req = post(silent.local_addr().unwrap(), "a");
        let err = client.send_or_resend(req, deadline).await;
        assert!(matches!(err, Err(OutboundError::Timeout)));
        silent.accept().await.unwrap();
        let more = tokio::time::timeout(Duration::from_millis(100), silent.accept()).await;
        assert!(more.is_err(), "sent again after the timeout");
    }

    #[tokio::test]
    async fn a_blocked_address_stays_blocked() {
        let (addr, seen) = closing_host(1, "200 OK", "ok").await;
        let client = Client::public().unwrap();
        for host in [addr.to_string(), format!("localhost:{}", addr.port())] {
            let req = Request::post(format!("http://{host}/"))
                .body(Bytes::new())
                .unwrap();
            let err = client.send_or_resend(req, soon()).await;
            assert!(matches!(err, Err(OutboundError::Blocked)), "{host}");
            // The second try's client refuses it too.
            let req = Request::post(format!("http://{host}/"))
                .body(Body::empty())
                .unwrap();
            let err = client.attempt(&client.fresh, req, soon()).await;
            assert!(matches!(
                err.map_err(|f| f.error),
                Err(OutboundError::Blocked)
            ));
        }
        assert!(seen.lock().unwrap().is_empty());
    }

    fn blocked(ip: &str) -> bool {
        is_blocked_address(ip.parse().unwrap())
    }

    #[test]
    fn blocks_the_server_s_own_networks() {
        // calendar.test.ts' list.
        for ip in [
            "10.0.0.1",
            "192.168.7.25",
            "169.254.169.254",
            "::ffff:127.0.0.1",
            "fd00::1",
            "0.0.0.0",
            "::7f00:1",
            "2002:7f00:1::",
            "127.0.0.1",
            "100.64.0.1",
            "172.31.255.255",
            "198.19.0.1",
            "224.0.0.251",
            "255.255.255.255",
            "::1",
            "::",
            "fe80::1",
            "ff02::1",
            "64:ff9b::a00:1",
        ] {
            assert!(blocked(ip), "{ip}");
        }
        for ip in [
            "1.1.1.1",
            "142.250.185.78",
            "2a00:1450:4001::200e",
            "172.32.0.1",
            "100.128.0.1",
            "198.20.0.1",
        ] {
            assert!(!blocked(ip), "{ip}");
        }
    }

    #[test]
    fn literals_and_endpoints() {
        let url = |s: &str| Url::parse(s).unwrap();
        assert!(blocked_literal(&url("https://10.0.0.1/x")));
        assert!(blocked_literal(&url("https://[::1]/x")));
        assert!(!blocked_literal(&url("https://example.com/x")));
        assert_eq!(host_of(&url("https://[2a00::1]:8443/")), "2a00::1");
        assert!(blocked_endpoint("http://push.example/x"));
        assert!(blocked_endpoint("https://127.0.0.1/x"));
        assert!(blocked_endpoint("not a url"));
        assert!(!blocked_endpoint("https://push.example/x"));
    }
}
