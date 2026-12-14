//! Wakes the Android app when its data changed elsewhere (wake.ts), so it runs its background
//! sync at once instead of within 15 minutes. A wake carries no content and no IDs: it only says
//! "sync". Transports: UnifiedPush (Web Push to the distributor's endpoint) and FCM (only with
//! our own Firebase key; not ported yet, see [`WakeSender`]).

use std::collections::BTreeMap;
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{Arc, Mutex, MutexGuard, PoisonError};
use std::time::Duration;

use deadpool_postgres::Pool;
use tokio::task::{AbortHandle, JoinSet};
use tokio::time::Instant;
use tracing::Instrument;
use uuid::Uuid;

use super::{BoxFuture, Delivery, PushError, Sent, Subscription, Urgency, WebPush};
use crate::error::ApiError;

/// Wakes within this window become one trailing wake (wake.ts `Waker`'s default `debounceMs`).
pub const DEBOUNCE: Duration = Duration::from_secs(30);

/// wake.ts `WAKE_TTL`: seconds a wake waits for an offline phone; later, its 15-minute sync has
/// run anyway.
const WAKE_TTL: u32 = 60 * 60;

/// wake.ts `WAKE_PAYLOAD`: what the app gets (UnifiedPush decrypts it).
const WAKE_PAYLOAD: &[u8] = br#"{"t":"wake"}"#;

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
    /// FCM with the server's key: not ported yet, so not sent and kept.
    FcmSkipped,
    /// FCM without the server's key: such a subscription can't be woken, so it's dropped.
    Gone,
}

/// wake.ts `wakeSender`: picks the transport's sender; FCM only where the server has its key.
fn route(transport: Transport, fcm: bool) -> Route {
    match (transport, fcm) {
        (Transport::UnifiedPush, _) => Route::WebPush,
        (Transport::Fcm, true) => Route::FcmSkipped,
        (Transport::Fcm, false) => Route::Gone,
    }
}

/// wake.ts `wakeSender` over `unifiedPushSender`: UnifiedPush through Web Push; FCM is skipped
/// (kept) where the server has its key, since FCM sending isn't ported, and dropped where not.
pub struct WakeSender {
    web: WebPush,
    fcm: bool,
}

impl WakeSender {
    /// A sender over `web`; `fcm`: the server has an FCM key.
    #[must_use]
    pub fn new(web: WebPush, fcm: bool) -> Self {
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
            match route(target.transport, self.fcm) {
                Route::Gone => Ok(Sent::Gone),
                Route::FcmSkipped => {
                    tracing::debug!("wake skipped (fcm): FCM sending isn't ported yet");
                    Ok(Sent::Skipped)
                }
                Route::WebPush => {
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
        tokio::spawn(async move {
            if let Err(err) = waker.changed(users, o).await {
                tracing::warn!("wake failed: {err}");
            }
        });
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
                    let task = tokio::spawn(async move {
                        tokio::time::sleep_until(at).await;
                        waker.fire_trailing(&target, generation).await;
                    });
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
        let span = tracing::info_span!(
            "wake",
            transport = t.transport.as_str(),
            urgency = urgency.as_str(),
            result = tracing::field::Empty,
        );
        async {
            let current = tracing::Span::current();
            match send.send(t, urgency).await {
                Ok(sent) => {
                    current.record("result", sent.as_str());
                    if sent == Sent::Gone {
                        self.forget(t).await;
                    }
                }
                Err(err) => {
                    // Not the endpoint or token: they're capabilities. E.g. ntfy's 507 while no
                    // subscriber was connected for that endpoint yet.
                    let status = err.status();
                    current.record(
                        "result",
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
        assert_eq!(route(Transport::Fcm, true), Route::FcmSkipped);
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

    #[test]
    fn the_payload_is_the_wake_message() {
        assert_eq!(WAKE_PAYLOAD, br#"{"t":"wake"}"#);
        assert_eq!(WAKE_TTL, 3600);
    }
}
