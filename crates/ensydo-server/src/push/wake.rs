//! Wakes the Android app when its data changed elsewhere (wake.ts), so it runs its background
//! sync at once instead of within 15 minutes. A wake carries no content and no IDs: it only says
//! "sync". Transports: UnifiedPush (Web Push to the distributor's endpoint) and FCM (only with
//! our own Firebase key, see [`FcmSender`]).

use std::collections::BTreeMap;
use std::fmt;
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{Arc, Mutex, MutexGuard, PoisonError};
use std::time::Duration;

use deadpool_postgres::Pool;
use opentelemetry::context::FutureExt as _;
use tokio::task::{AbortHandle, JoinSet};
use tokio::time::Instant;
use tracing::Instrument;
use uuid::Uuid;
use zeroize::Zeroizing;

use axum::body::Bytes;
use http::{HeaderValue, Request, header};
use serde::Serialize;

use super::{BoxFuture, Delivery, PushError, Sent, Subscription, Urgency, WebPush};
use crate::config::FcmConfig;
use crate::error::ApiError;
use crate::google_auth::{GoogleAuthError, ServiceAccountToken};
use crate::outbound;

/// Wakes within this window become one trailing wake (wake.ts `Waker`'s default `debounceMs`).
pub const DEBOUNCE: Duration = Duration::from_secs(30);

/// wake.ts `WAKE_TTL`: seconds a wake waits for an offline phone; later, its 15-minute sync has
/// run anyway.
const WAKE_TTL: u32 = 60 * 60;

/// wake.ts `WAKE_PAYLOAD`: what the app gets (UnifiedPush decrypts it).
const WAKE_PAYLOAD: &[u8] = br#"{"t":"wake"}"#;

/// wake.ts `fcmSender`'s `scopes`.
const FCM_SCOPE: &str = "https://www.googleapis.com/auth/firebase.messaging";

/// wake.ts `fcmSender`'s `AbortSignal.timeout(15_000)`: how long one FCM send (the request and its
/// answer) may take.
const FCM_TIMEOUT: Duration = Duration::from_secs(15);

/// The most of FCM's error answer that is read.
const FCM_MAX_ANSWER: usize = 64 * 1024;

/// At this many remembered devices, [`Waker`] forgets those whose window has passed.
const PRUNE_AT: usize = 1000;

/// A wake subscription's transport (`wake_subscriptions.transport`).
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Transport {
    /// Web Push to the distributor's endpoint.
    UnifiedPush,
    /// Firebase Cloud Messaging.
    Fcm,
}

impl Transport {
    /// The database's (and the protocol's) name.
    #[must_use]
    pub fn as_str(self) -> &'static str {
        match self {
            Self::UnifiedPush => "unifiedpush",
            Self::Fcm => "fcm",
        }
    }

    /// The transport named `s`, if it is one.
    #[must_use]
    pub fn parse(s: &str) -> Option<Self> {
        match s {
            "unifiedpush" => Some(Self::UnifiedPush),
            "fcm" => Some(Self::Fcm),
            _ => None,
        }
    }
}

/// wake.ts `WakeTarget`: one device's wake subscription.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct WakeTarget {
    /// The device's session.
    pub session_id: Uuid,
    /// Whose session it is.
    pub user_id: Uuid,
    /// How to reach it.
    pub transport: Transport,
    /// The UnifiedPush endpoint URL, or the FCM token: a capability, never logged.
    pub endpoint: String,
    /// The device's P-256 public key (UnifiedPush).
    pub p256dh: Option<String>,
    /// The device's auth secret (UnifiedPush).
    pub auth: Option<String>,
}

/// wake.ts `WakeSend`: sends one wake. `Sent::Gone`: the endpoint or token no longer exists.
pub trait WakeSend: Send + Sync {
    /// Sends one wake to `target`.
    fn send<'a>(
        &'a self,
        target: &'a WakeTarget,
        urgency: Urgency,
    ) -> BoxFuture<'a, Result<Sent, PushError>>;
}

/// What [`WakeSender`] does for a transport, apart from the sending itself.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum Route {
    /// Web Push to the endpoint.
    WebPush,
    /// FCM with the server's key.
    Fcm,
    /// FCM without the server's key: such a subscription can't be woken, so it's dropped.
    Gone,
}

/// wake.ts `wakeSender`: picks the transport's sender; FCM only where the server has its key.
fn route(transport: Transport, fcm: bool) -> Route {
    match (transport, fcm) {
        (Transport::UnifiedPush, _) => Route::WebPush,
        (Transport::Fcm, true) => Route::Fcm,
        (Transport::Fcm, false) => Route::Gone,
    }
}

/// wake.ts `wakeSender` over `unifiedPushSender` and `fcmSender`: UnifiedPush through Web Push,
/// FCM through Firebase where the server has its key, and dropped where not.
pub struct WakeSender {
    web: WebPush,
    fcm: Option<FcmSender>,
}

impl WakeSender {
    /// A sender over `web`; `fcm`: the server's FCM sender, if it has a key.
    #[must_use]
    pub fn new(web: WebPush, fcm: Option<FcmSender>) -> Self {
        Self { web, fcm }
    }
}

impl WakeSend for WakeSender {
    fn send<'a>(
        &'a self,
        target: &'a WakeTarget,
        urgency: Urgency,
    ) -> BoxFuture<'a, Result<Sent, PushError>> {
        Box::pin(async move {
            match (route(target.transport, self.fcm.is_some()), &self.fcm) {
                (Route::Gone, _) => Ok(Sent::Gone),
                (Route::Fcm, Some(fcm)) => fcm.send(target, urgency).await,
                (Route::Fcm, None) => Ok(Sent::Gone),
                (Route::WebPush, _) => {
                    // wake.ts `unifiedPushSender`: the keys are there (a check constraint).
                    let (Some(p256dh), Some(auth)) = (&target.p256dh, &target.auth) else {
                        return Err(PushError::BadKeys);
                    };
                    let subscription = Subscription {
                        endpoint: target.endpoint.clone(),
                        p256dh: p256dh.clone(),
                        auth: auth.clone(),
                    };
                    self.web
                        .send(
                            &subscription,
                            WAKE_PAYLOAD,
                            Delivery {
                                ttl: WAKE_TTL,
                                urgency,
                                topic: Some("sync"),
                            },
                        )
                        .await
                }
            }
        })
    }
}

/// wake.ts `fcmSender`: FCM's HTTP v1 API, signed in with the service account.
pub struct FcmSender {
    /// `None`: the key couldn't be read at startup; wakes are skipped and subscriptions kept.
    signed_in: Option<(ServiceAccountToken, outbound::Client)>,
    url: String,
}

impl fmt::Debug for FcmSender {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.debug_struct("FcmSender")
            .field("url", &self.url)
            .field("signed_in", &self.signed_in.is_some())
            .finish_non_exhaustive()
    }
}

impl FcmSender {
    /// The sender for the server's Firebase project. TS starts with a bad key too (it fails at
    /// the first send), so a key that can't be read is warned about here and every FCM wake is
    /// skipped (and its subscription kept), never a refusal to start.
    #[must_use]
    pub fn from_config(fcm: &FcmConfig) -> Self {
        let url = fcm_url(&fcm.project_id);
        let signed_in = ServiceAccountToken::new(&fcm.credentials, FCM_SCOPE)
            .map_err(|e| e.to_string())
            .and_then(|tokens| {
                let client = outbound::Client::public().map_err(|e| e.to_string())?;
                Ok((tokens, client))
            });
        match signed_in {
            Ok(signed_in) => Self {
                signed_in: Some(signed_in),
                url,
            },
            Err(why) => {
                tracing::warn!("FCM wakes are off: {why}");
                Self {
                    signed_in: None,
                    url,
                }
            }
        }
    }

    /// A sender to `url` with these tokens (tests point it at their own server).
    #[must_use]
    pub fn new(tokens: ServiceAccountToken, client: outbound::Client, url: String) -> Self {
        Self {
            signed_in: Some((tokens, client)),
            url,
        }
    }

    /// wake.ts `fcmSender`'s function: one wake to the device's FCM token.
    async fn send(&self, target: &WakeTarget, urgency: Urgency) -> Result<Sent, PushError> {
        let Some((tokens, client)) = &self.signed_in else {
            tracing::debug!("wake skipped (fcm): no usable service account key");
            return Ok(Sent::Skipped);
        };
        let token = tokens.access_token().await.map_err(PushError::Auth)?;
        let req = fcm_request(&self.url, &token, &target.endpoint, urgency)?;
        drop(token);
        let deadline = Instant::now() + FCM_TIMEOUT;
        let res = client
            .send_or_resend(req, deadline)
            .await
            .map_err(PushError::Outbound)?;
        let status = res.status().as_u16();
        if res.status().is_success() {
            return Ok(Sent::Ok);
        }
        // Gone whatever the body says (or if it can't be read).
        if status == 404 {
            return Ok(Sent::Gone);
        }
        let body = outbound::read_body(res.into_body(), FCM_MAX_ANSWER, deadline)
            .await
            .map_err(PushError::Outbound)?;
        fcm_outcome(status, &String::from_utf8_lossy(&body))
    }
}

/// JavaScript's `encodeURIComponent`: everything but `A-Za-z0-9 - _ . ! ~ * ' ( )` as `%XX`.
fn encode_uri_component(s: &str) -> String {
    let mut out = String::with_capacity(s.len());
    for b in s.bytes() {
        if b.is_ascii_alphanumeric() || b"-_.!~*'()".contains(&b) {
            out.push(char::from(b));
        } else {
            out.push_str(&format!("%{b:02X}"));
        }
    }
    out
}

/// wake.ts `fcmSender`'s `url`.
fn fcm_url(project_id: &str) -> String {
    format!(
        "https://fcm.googleapis.com/v1/projects/{}/messages:send",
        encode_uri_component(project_id)
    )
}

#[derive(Serialize)]
struct FcmEnvelope<'a> {
    message: FcmMessage<'a>,
}

#[derive(Serialize)]
struct FcmMessage<'a> {
    token: &'a str,
    data: FcmData,
    android: FcmAndroid,
}

#[derive(Serialize)]
struct FcmData {
    t: &'static str,
}

#[derive(Serialize)]
struct FcmAndroid {
    priority: &'static str,
    collapse_key: &'static str,
    ttl: String,
}

/// wake.ts `fcmSender`'s request: the bearer token and the message. `fcm_token` is the device's.
fn fcm_request(
    url: &str,
    access_token: &str,
    fcm_token: &str,
    urgency: Urgency,
) -> Result<Request<Bytes>, PushError> {
    let body = serde_json::to_vec(&FcmEnvelope {
        message: FcmMessage {
            token: fcm_token,
            data: FcmData { t: "wake" },
            android: FcmAndroid {
                priority: match urgency {
                    Urgency::High => "HIGH",
                    Urgency::Normal => "NORMAL",
                },
                // A newer wake replaces one still waiting for the phone.
                collapse_key: "sync",
                ttl: format!("{WAKE_TTL}s"),
            },
        },
    })
    .map_err(|_| PushError::BadEndpoint)?;
    let bearer_text = Zeroizing::new(format!("Bearer {access_token}"));
    let mut bearer = HeaderValue::from_str(&bearer_text)
        .map_err(|_| PushError::Auth(GoogleAuthError::BadAnswer))?;
    bearer.set_sensitive(true);
    Request::post(url)
        .header(header::AUTHORIZATION, bearer)
        .header(header::CONTENT_TYPE, "application/json")
        .header(header::CONTENT_LENGTH, body.len())
        .body(Bytes::from(body))
        .map_err(|_| PushError::BadEndpoint)
}

/// wake.ts `fcmSender`'s reading of FCM's answer to a request that wasn't 2xx: the app was
/// uninstalled (`UNREGISTERED`), the token belongs to another Firebase project
/// (`SENDER_ID_MISMATCH`), or isn't a token: gone. Other errors (ours, FCM's) keep the
/// subscription.
///
/// # Errors
/// FCM answered something else.
fn fcm_outcome(status: u16, body: &str) -> Result<Sent, PushError> {
    if status == 404
        || body.contains("UNREGISTERED")
        || body.contains("SENDER_ID_MISMATCH")
        || (status == 400 && body.to_lowercase().contains("registration token"))
    {
        return Ok(Sent::Gone);
    }
    Err(PushError::Fcm(status))
}

/// What changed, for [`Waker::changed`] (wake.ts `changed`'s options).
#[derive(Debug, Clone, Copy, Default)]
pub struct Changed {
    /// The session that made the change: not woken.
    pub except: Option<Uuid>,
    /// The user who made it; a change by someone else (a shared list) is `high`, it may end in
    /// a notice.
    pub by: Option<Uuid>,
    /// Forces the urgency.
    pub urgency: Option<Urgency>,
}

/// wake.ts `Pending`.
struct Pending {
    /// Which window this is: a trailing wake only acts on the window that started it.
    generation: u64,
    /// When the last wake went out.
    last: Instant,
    last_urgency: Urgency,
    /// A trailing wake waiting for the debounce window, and its urgency so far.
    trailing: Option<(AbortHandle, Urgency)>,
}

/// What [`Waker::schedule`] decided.
enum Plan {
    /// Wake at once.
    Now,
    /// A trailing wake is (now) waiting.
    Later,
}

/// wake.ts `Waker`: decides whom to wake and when. The first change wakes a device at once, more
/// changes within the debounce window become one trailing wake. A `high` wake doesn't wait behind
/// a `normal` one. Per process, as in TS.
pub struct Waker {
    pool: Pool,
    send: Option<Arc<dyn WakeSend>>,
    debounce: Duration,
    pending: Mutex<BTreeMap<Uuid, Pending>>,
    generations: AtomicU64,
}

fn higher(a: Urgency, b: Urgency) -> Urgency {
    if a == Urgency::High || b == Urgency::High {
        Urgency::High
    } else {
        Urgency::Normal
    }
}

impl Waker {
    /// A waker; without `send` nothing is woken.
    #[must_use]
    pub fn new(pool: Pool, send: Option<Arc<dyn WakeSend>>, debounce: Duration) -> Arc<Self> {
        Arc::new(Self {
            pool,
            send,
            debounce,
            pending: Mutex::new(BTreeMap::new()),
            generations: AtomicU64::new(0),
        })
    }

    fn pending(&self) -> MutexGuard<'_, BTreeMap<Uuid, Pending>> {
        self.pending.lock().unwrap_or_else(PoisonError::into_inner)
    }

    /// wake.ts `Waker.changed`: something changed for these users. Resolves once the wakes that
    /// go out at once are delivered (trailing ones come later).
    ///
    /// # Errors
    /// The subscriptions couldn't be read.
    pub async fn changed(
        self: &Arc<Self>,
        users: impl IntoIterator<Item = Uuid>,
        o: Changed,
    ) -> Result<(), ApiError> {
        if self.send.is_none() {
            return Ok(());
        }
        let users: Vec<Uuid> = users
            .into_iter()
            .collect::<std::collections::BTreeSet<_>>()
            .into_iter()
            .collect();
        if users.is_empty() {
            return Ok(());
        }
        let db = self.pool.get().await?;
        let rows = db
            .query(
                "select session_id, user_id, transport, endpoint, p256dh, auth
                 from wake_subscriptions where user_id = any($1)",
                &[&users],
            )
            .await?;
        drop(db);
        let mut sent = JoinSet::new();
        for row in &rows {
            let Some(transport) = Transport::parse(row.try_get("transport")?) else {
                continue;
            };
            let target = WakeTarget {
                session_id: row.try_get("session_id")?,
                user_id: row.try_get("user_id")?,
                transport,
                endpoint: row.try_get("endpoint")?,
                p256dh: row.try_get("p256dh")?,
                auth: row.try_get("auth")?,
            };
            if Some(target.session_id) == o.except {
                continue;
            }
            let urgency = o.urgency.unwrap_or_else(|| match o.by {
                Some(by) if target.user_id != by => Urgency::High,
                _ => Urgency::Normal,
            });
            if let Plan::Now = self.schedule(&target, urgency) {
                let waker = Arc::clone(self);
                sent.spawn(async move { waker.deliver(&target, urgency).await });
            }
        }
        while sent.join_next().await.is_some() {}
        Ok(())
    }

    /// Fire and forget: `void waker.changed(...)` in TS. A failure is logged.
    pub fn notify(self: &Arc<Self>, users: Vec<Uuid>, o: Changed) {
        let waker = Arc::clone(self);
        // In the request's trace, as TS's async context carries it: its `wake` spans are its,
        // and dropped with it when its user opted out.
        let task = async move {
            if let Err(err) = waker.changed(users, o).await {
                tracing::warn!("wake failed: {err}");
            }
        };
        tokio::spawn(task.with_context(crate::otel::current_context()));
    }

    /// wake.ts `Waker.schedule`: wake at once, or fold into the trailing wake. No await here, so
    /// the lock is never held across one.
    fn schedule(self: &Arc<Self>, t: &WakeTarget, urgency: Urgency) -> Plan {
        let now = Instant::now();
        let mut pending = self.pending();
        let immediate = match pending.get(&t.session_id) {
            None => true,
            Some(p) => {
                now.duration_since(p.last) >= self.debounce
                    || (urgency == Urgency::High && p.last_urgency != Urgency::High)
            }
        };
        if immediate {
            if let Some(old) = pending.insert(
                t.session_id,
                Pending {
                    generation: self.generations.fetch_add(1, Ordering::Relaxed),
                    last: now,
                    last_urgency: urgency,
                    trailing: None,
                },
            ) && let Some((handle, _)) = old.trailing
            {
                handle.abort();
            }
            self.prune(&mut pending, now);
            return Plan::Now;
        }
        let debounce = self.debounce;
        if let Some(p) = pending.get_mut(&t.session_id) {
            let at = p.last + debounce;
            let generation = p.generation;
            match &mut p.trailing {
                Some((_, merged)) => *merged = higher(*merged, urgency),
                None => {
                    let waker = Arc::clone(self);
                    let target = t.clone();
                    let trailing = async move {
                        tokio::time::sleep_until(at).await;
                        waker.fire_trailing(&target, generation).await;
                    };
                    let task = tokio::spawn(trailing.with_context(crate::otel::current_context()));
                    p.trailing = Some((task.abort_handle(), urgency));
                }
            }
        }
        Plan::Later
    }

    /// The trailing wake's timer: sends with the urgency merged so far and opens a new window.
    /// Does nothing when its window is over: `schedule` may have started a new one (an immediate
    /// wake) while this task, already awake, waited for the lock, where `abort` can't reach it.
    async fn fire_trailing(&self, t: &WakeTarget, generation: u64) {
        let urgency = {
            let mut pending = self.pending();
            let Some(p) = pending.get(&t.session_id) else {
                return;
            };
            let (true, Some((_, urgency))) = (p.generation == generation, &p.trailing) else {
                return;
            };
            let urgency = *urgency;
            pending.insert(
                t.session_id,
                Pending {
                    generation: self.generations.fetch_add(1, Ordering::Relaxed),
                    last: Instant::now(),
                    last_urgency: urgency,
                    trailing: None,
                },
            );
            urgency
        };
        self.deliver(t, urgency).await;
    }

    /// wake.ts `Waker.prune`: forgets devices whose window has passed (a session per device, so
    /// it stays small).
    fn prune(&self, pending: &mut BTreeMap<Uuid, Pending>, now: Instant) {
        if pending.len() < PRUNE_AT {
            return;
        }
        pending.retain(|_, p| p.trailing.is_some() || now.duration_since(p.last) < self.debounce);
    }

    /// wake.ts `Waker.deliver`: one wake, in a `wake` span. Never fails: the 15-minute sync still
    /// runs.
    async fn deliver(&self, t: &WakeTarget, urgency: Urgency) {
        let Some(send) = &self.send else { return };
        // telemetry.ts' attribute names, so traces read as they did.
        let span = tracing::info_span!(
            "wake",
            ensydo.wake.transport = t.transport.as_str(),
            ensydo.wake.urgency = urgency.as_str(),
            ensydo.wake.result = tracing::field::Empty,
        );
        async {
            let current = tracing::Span::current();
            match send.send(t, urgency).await {
                Ok(sent) => {
                    current.record("ensydo.wake.result", sent.as_str());
                    if sent == Sent::Gone {
                        self.forget(t).await;
                    }
                }
                Err(err) => {
                    // Not the endpoint or token: they're capabilities. E.g. ntfy's 507 while no
                    // subscriber was connected for that endpoint yet.
                    let status = err.status();
                    current.record(
                        "ensydo.wake.result",
                        status.map_or_else(|| "error".to_owned(), |s| format!("error {s}")),
                    );
                    tracing::warn!(
                        "wake failed ({}{}): {err}",
                        t.transport.as_str(),
                        status.map_or_else(String::new, |s| format!(" {s}")),
                    );
                }
            }
        }
        .instrument(span)
        .await;
    }

    /// Drops the subscription the push service says is gone.
    async fn forget(&self, t: &WakeTarget) {
        let res = async {
            let db = self.pool.get().await.map_err(|e| e.to_string())?;
            db.execute(
                "delete from wake_subscriptions where session_id = $1 and endpoint = $2",
                &[&t.session_id, &t.endpoint],
            )
            .await
            .map_err(|e| e.to_string())
        }
        .await;
        if let Err(err) = res {
            tracing::warn!("wake failed (dropping a subscription): {err}");
        }
    }

    /// wake.ts `Waker.stop`: stops trailing wakes (shutdown, tests).
    pub fn stop(&self) {
        let mut pending = self.pending();
        for p in pending.values() {
            if let Some((handle, _)) = &p.trailing {
                handle.abort();
            }
        }
        pending.clear();
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn transports_round_trip_their_names() {
        for t in [Transport::UnifiedPush, Transport::Fcm] {
            assert_eq!(Transport::parse(t.as_str()), Some(t));
        }
        assert_eq!(Transport::parse("carrier-pigeon"), None);
    }

    /// wake-senders.test.ts `wakeSender`: UnifiedPush goes out as Web Push; FCM only counts
    /// with the server's key, and without it the subscription is dropped.
    #[test]
    fn the_transport_picks_the_route() {
        assert_eq!(route(Transport::UnifiedPush, false), Route::WebPush);
        assert_eq!(route(Transport::UnifiedPush, true), Route::WebPush);
        assert_eq!(route(Transport::Fcm, true), Route::Fcm);
        assert_eq!(route(Transport::Fcm, false), Route::Gone);
    }

    #[test]
    fn a_high_wake_stays_high_when_merged() {
        use Urgency::{High, Normal};
        assert_eq!(higher(Normal, Normal), Normal);
        assert_eq!(higher(Normal, High), High);
        assert_eq!(higher(High, Normal), High);
    }

    struct Count(Mutex<usize>);

    impl WakeSend for Count {
        fn send<'a>(
            &'a self,
            _: &'a WakeTarget,
            _: Urgency,
        ) -> BoxFuture<'a, Result<Sent, PushError>> {
            Box::pin(async move {
                *self.0.lock().unwrap_or_else(PoisonError::into_inner) += 1;
                Ok(Sent::Ok)
            })
        }
    }

    /// A trailing wake whose window an immediate wake has replaced must not overwrite the new
    /// window or send.
    #[tokio::test]
    async fn a_stale_trailing_wake_does_nothing() {
        let pool = crate::db::connect("postgres://nobody@127.0.0.1:1/none").unwrap();
        let count = Arc::new(Count(Mutex::new(0)));
        let waker = Waker::new(pool, Some(count.clone()), Duration::from_secs(30));
        let t = WakeTarget {
            session_id: Uuid::from_u128(1),
            user_id: Uuid::from_u128(2),
            transport: Transport::UnifiedPush,
            endpoint: "https://ntfy.example.test/up".to_owned(),
            p256dh: None,
            auth: None,
        };
        assert!(matches!(waker.schedule(&t, Urgency::Normal), Plan::Now));
        assert!(matches!(waker.schedule(&t, Urgency::Normal), Plan::Later));
        let stale = waker.pending()[&t.session_id].generation;
        // A high wake starts a new window while the old trailing task is "already awake".
        assert!(matches!(waker.schedule(&t, Urgency::High), Plan::Now));
        let fresh = waker.pending()[&t.session_id].generation;
        assert_ne!(stale, fresh);
        waker.fire_trailing(&t, stale).await;
        assert_eq!(*count.0.lock().unwrap(), 0);
        let pending = waker.pending();
        let p = &pending[&t.session_id];
        assert_eq!(p.generation, fresh);
        assert_eq!(p.last_urgency, Urgency::High);
        drop(pending);
        waker.stop();
    }

    /// wake.ts `fcmSender`'s url: the project id as `encodeURIComponent` writes it.
    #[test]
    fn fcm_url_encodes_the_project() {
        assert_eq!(
            fcm_url("ensydo-app"),
            "https://fcm.googleapis.com/v1/projects/ensydo-app/messages:send"
        );
        assert_eq!(
            fcm_url("a b/c?d#e%f\u{e9}'()!~*._-"),
            "https://fcm.googleapis.com/v1/projects/a%20b%2Fc%3Fd%23e%25f%C3%A9'()!~*._-/messages:send"
        );
    }

    #[test]
    fn fcm_request_is_the_wake_message() {
        for (urgency, priority) in [(Urgency::High, "HIGH"), (Urgency::Normal, "NORMAL")] {
            let req = fcm_request(
                "https://fcm.example.test/send",
                "ya29.abc",
                "tok\"en",
                urgency,
            )
            .unwrap();
            assert_eq!(req.method(), http::Method::POST);
            assert_eq!(req.uri(), "https://fcm.example.test/send");
            assert_eq!(req.headers()["authorization"], "Bearer ya29.abc");
            assert!(req.headers()["authorization"].is_sensitive());
            assert_eq!(req.headers()["content-type"], "application/json");
            let length: usize = req.headers()["content-length"]
                .to_str()
                .unwrap()
                .parse()
                .unwrap();
            let body = req.into_body();
            assert_eq!(body.len(), length);
            assert_eq!(
                String::from_utf8(body.to_vec()).unwrap(),
                format!(
                    r#"{{"message":{{"token":"tok\"en","data":{{"t":"wake"}},"android":{{"priority":"{priority}","collapse_key":"sync","ttl":"3600s"}}}}}}"#
                )
            );
        }
    }

    /// wake.ts `fcmSender`'s mapping of a failed answer.
    #[test]
    fn fcm_answers_map_to_outcomes() {
        let gone = |status, body| matches!(fcm_outcome(status, body), Ok(Sent::Gone));
        assert!(gone(404, ""));
        assert!(gone(404, "{}"));
        assert!(gone(
            400,
            r#"{"error":{"details":[{"errorCode":"UNREGISTERED"}]}}"#
        ));
        assert!(gone(500, "SENDER_ID_MISMATCH"));
        assert!(gone(
            400,
            "The registration token is not a valid FCM registration token"
        ));
        assert!(gone(400, "REGISTRATION TOKEN missing"));
        // Only a 400 counts for the text; a 500 that mentions it is FCM's own trouble.
        assert!(!gone(500, "registration token"));
        assert!(!gone(400, "invalid argument"));
        assert!(!gone(403, "PERMISSION_DENIED"));
        let err = fcm_outcome(500, "internal").unwrap_err();
        assert!(matches!(err, PushError::Fcm(500)));
        assert_eq!(err.to_string(), "FCM answered 500");
        assert_eq!(err.status(), Some(500));
        assert!(matches!(fcm_outcome(429, ""), Err(PushError::Fcm(429))));
    }

    /// What the fake Google saw, and how FCM answers.
    #[derive(Default)]
    struct Google {
        fcm: Mutex<Vec<(String, String)>>,
        answer: Mutex<(u16, String)>,
    }

    async fn serve_google(google: Arc<Google>) -> String {
        use axum::extract::State;
        use axum::routing::post;
        async fn token() -> &'static str {
            r#"{"access_token":"ya29.test","expires_in":3600}"#
        }
        async fn fcm(
            State(g): State<Arc<Google>>,
            headers: http::HeaderMap,
            body: String,
        ) -> (http::StatusCode, String) {
            let auth = headers["authorization"].to_str().unwrap().to_owned();
            g.fcm.lock().unwrap().push((auth, body));
            let (status, text) = g.answer.lock().unwrap().clone();
            (http::StatusCode::from_u16(status).unwrap(), text)
        }
        let app = axum::Router::new()
            .route("/token", post(token))
            .route("/fcm", post(fcm))
            .with_state(google);
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let addr = listener.local_addr().unwrap();
        tokio::spawn(async move { axum::serve(listener, app).await });
        format!("http://{addr}")
    }

    fn fcm_target() -> WakeTarget {
        WakeTarget {
            session_id: Uuid::from_u128(1),
            user_id: Uuid::from_u128(2),
            transport: Transport::Fcm,
            endpoint: "device-token".to_owned(),
            p256dh: None,
            auth: None,
        }
    }

    #[tokio::test]
    async fn fcm_sends_with_the_service_account_s_token() {
        let google = Arc::new(Google::default());
        let base = serve_google(Arc::clone(&google)).await;
        let client = outbound::Client::trusted().unwrap();
        let tokens = ServiceAccountToken::with_parts(
            &crate::google_auth::test_support::credentials(),
            FCM_SCOPE,
            client.clone(),
            &format!("{base}/token"),
            Arc::new(crate::push::unix_now),
        )
        .unwrap();
        let sender = FcmSender::new(tokens, client, format!("{base}/fcm"));
        let t = fcm_target();

        *google.answer.lock().unwrap() = (200, "{\"name\":\"projects/p/messages/1\"}".to_owned());
        assert_eq!(sender.send(&t, Urgency::High).await.unwrap(), Sent::Ok);
        {
            let seen = google.fcm.lock().unwrap();
            assert_eq!(seen[0].0, "Bearer ya29.test");
            assert_eq!(
                seen[0].1,
                r#"{"message":{"token":"device-token","data":{"t":"wake"},"android":{"priority":"HIGH","collapse_key":"sync","ttl":"3600s"}}}"#
            );
        }

        *google.answer.lock().unwrap() = (404, "{}".to_owned());
        assert_eq!(sender.send(&t, Urgency::Normal).await.unwrap(), Sent::Gone);
        *google.answer.lock().unwrap() = (503, "unavailable".to_owned());
        let err = sender.send(&t, Urgency::Normal).await.unwrap_err();
        assert_eq!(err.to_string(), "FCM answered 503");
        assert_eq!(google.fcm.lock().unwrap().len(), 3);
    }

    /// Google closes the kept connection just as the wake (or the sign-in before it) goes out.
    #[tokio::test]
    async fn a_wake_survives_a_connection_closed_unanswered() {
        use crate::outbound::test_support::{closing_host, settle};
        let (fcm, wakes) = closing_host(1, "200 OK", "{}").await;
        // Expired at once, so each wake signs in anew.
        let (oauth, sign_ins) = closing_host(
            1,
            "200 OK",
            r#"{"access_token":"ya29.test","expires_in":0}"#,
        )
        .await;
        let client = outbound::Client::trusted().unwrap();
        let tokens = ServiceAccountToken::with_parts(
            &crate::google_auth::test_support::credentials(),
            FCM_SCOPE,
            client.clone(),
            &format!("http://{oauth}/token"),
            Arc::new(crate::push::unix_now),
        )
        .unwrap();
        let sender = FcmSender::new(tokens, client, format!("http://{fcm}/fcm"));
        for _ in 0..2 {
            let sent = sender.send(&fcm_target(), Urgency::High).await;
            assert_eq!(sent.unwrap(), Sent::Ok);
            settle().await;
        }
        // The first answered; the second dropped, then answered.
        assert_eq!(wakes.lock().unwrap().len(), 3);
        assert_eq!(sign_ins.lock().unwrap().len(), 3);
    }

    /// A key that can't be read doesn't stop the server: FCM wakes are skipped, kept.
    #[tokio::test]
    async fn fcm_with_an_unusable_key_skips() {
        let mut credentials = crate::google_auth::test_support::credentials();
        credentials.private_key = "not a key".to_owned();
        let sender = FcmSender::from_config(&FcmConfig {
            project_id: "ensydo-app".to_owned(),
            credentials,
        });
        let sent = sender.send(&fcm_target(), Urgency::High).await.unwrap();
        assert_eq!(sent, Sent::Skipped);
        assert!(!format!("{sender:?}").contains("BEGIN"));
    }

    #[test]
    fn the_payload_is_the_wake_message() {
        assert_eq!(WAKE_PAYLOAD, br#"{"t":"wake"}"#);
        assert_eq!(WAKE_TTL, 3600);
    }
}
