//! Tells a user's other devices to pull right away. Open apps hear it through their event stream (GET /api/sync/events). Once
//! [`ChangeFeed::listen`] runs, changes also go to the other server processes on the same
//! database through Postgres LISTEN/NOTIFY, so a stream held by another instance (a TS one too:
//! the channel and messages are the same) hears them, and so do ended sessions.
//!
//! Not ported: `onChange` (waking sleeping Android apps by push, wake.ts).

use std::collections::BTreeMap;
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{Arc, Mutex, PoisonError};
use std::time::Duration;

use deadpool_postgres::Pool;
use serde::{Deserialize, Serialize};
use std::sync::atomic::AtomicBool;

use tokio::sync::Notify;
use tokio_postgres::AsyncMessage;
use uuid::Uuid;

/// The channel of changes between processes: `CHANNEL`.
const CHANNEL: &str = "ensydo_changes";
/// Sessions whose rows were deleted: migration 050's trigger sends their IDs (a JSON array).
const ENDED_CHANNEL: &str = "ensydo_sessions_ended";
/// Users per NOTIFY: payloads must stay under Postgres's 8000 bytes (a uuid is 36).
const CHUNK: usize = 100;
/// How long the listener waits before connecting again after its connection dropped.
const RECONNECT: Duration = Duration::from_secs(1);

/// Who listens for a list's changes through its read-only link, in place of a user ID:
/// `viewerKey`.
#[must_use]
pub fn viewer_key(space_id: &str) -> String {
    format!("view:{space_id}")
}

/// What an event stream hears.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum FeedEvent {
    /// Something this user can see changed: pull.
    Sync,
    /// The stream's session is gone (logout, revoked, account deleted): end the stream.
    Ended,
}

/// A NOTIFY payload: the sending process (`o`), who changed (`u`), the session that made it
/// (`x`).
#[derive(Debug, Serialize, Deserialize)]
struct Message {
    o: String,
    u: Vec<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    x: Option<String>,
}

/// Event streams one session may have open at once (a browser's tabs share it).
pub const STREAMS_PER_SESSION: usize = 50;

/// Streams of read-only links one address may have open at once (a school or office shares one).
pub const STREAMS_PER_ADDRESS: usize = 200;

struct Listener {
    id: u64,
    /// The session the stream is for: its own changes don't wake it.
    session: Option<Uuid>,
    tx: Arc<Signal>,
}

/// What a stream has to tell, as flags (events.ts keeps one `pending` per stream): however many
/// changes come while the stream doesn't read (a stalled client), they take no more room.
#[derive(Default)]
pub struct Signal {
    pending: AtomicBool,
    ended: AtomicBool,
    wake: Notify,
}

impl Signal {
    fn send(&self, event: FeedEvent) {
        match event {
            FeedEvent::Sync => self.pending.store(true, Ordering::Release),
            FeedEvent::Ended => self.ended.store(true, Ordering::Release),
        }
        self.wake.notify_one();
    }

    /// What's there, without waiting: the end first, then a change (taken).
    #[must_use]
    pub fn take(&self) -> Option<FeedEvent> {
        if self.ended.load(Ordering::Acquire) {
            Some(FeedEvent::Ended)
        } else if self.pending.swap(false, Ordering::AcqRel) {
            Some(FeedEvent::Sync)
        } else {
            None
        }
    }

    /// The next event, once there is one.
    pub async fn next(&self) -> FeedEvent {
        loop {
            if let Some(event) = self.take() {
                return event;
            }
            // `notify_one` keeps a permit when nobody waits: no wake-up is lost in between.
            self.wake.notified().await;
        }
    }
}

#[derive(Default)]
struct Listeners {
    /// Per user ID (or viewer key): the streams to tell.
    changes: BTreeMap<String, Vec<Listener>>,
    /// Per session ID: the streams to end once it's gone.
    enders: BTreeMap<Uuid, Vec<Listener>>,
    /// Streams open per client address, for those counted (read-only links).
    addresses: BTreeMap<String, usize>,
}

/// The feed: one per process (in [`crate::http::AppState`]).
pub struct ChangeFeed {
    listeners: Mutex<Listeners>,
    next: AtomicU64,
    /// This process, to skip its own NOTIFYs (it has delivered them already).
    origin: String,
    /// Set while the listener is connected: where `notify` sends to the other processes.
    pool: Mutex<Option<Pool>>,
}

impl Default for ChangeFeed {
    fn default() -> Self {
        Self::new()
    }
}

/// A stream's subscription: what it hears comes out of `events`; dropping it unsubscribes.
pub struct Subscription {
    feed: Arc<ChangeFeed>,
    key: String,
    session: Option<Uuid>,
    id: u64,
    address: Option<String>,
    /// `Sync` for a change, `Ended` once the session is gone.
    pub events: Arc<Signal>,
}

impl Drop for Subscription {
    fn drop(&mut self) {
        let mut all = self.feed.lock();
        remove(&mut all.changes, &self.key, self.id);
        if let Some(session) = self.session {
            remove(&mut all.enders, &session, self.id);
        }
        if let Some(address) = &self.address
            && let Some(count) = all.addresses.get_mut(address)
        {
            *count -= 1;
            if *count == 0 {
                all.addresses.remove(address);
            }
        }
    }
}

fn remove<K: Ord + Clone>(map: &mut BTreeMap<K, Vec<Listener>>, key: &K, id: u64) {
    if let Some(list) = map.get_mut(key) {
        list.retain(|l| l.id != id);
        if list.is_empty() {
            map.remove(key);
        }
    }
}

impl ChangeFeed {
    /// A feed with no listeners that tells no other process until [`ChangeFeed::listen`].
    #[must_use]
    pub fn new() -> Self {
        Self {
            listeners: Mutex::new(Listeners::default()),
            next: AtomicU64::new(1),
            origin: uuid::Builder::from_random_bytes(crate::random::bytes())
                .into_uuid()
                .to_string(),
            pool: Mutex::new(None),
        }
    }

    fn lock(&self) -> std::sync::MutexGuard<'_, Listeners> {
        self.listeners
            .lock()
            .unwrap_or_else(PoisonError::into_inner)
    }

    /// Hears the changes of `key` (a user ID, or a [`viewer_key`]) other than `session`'s own,
    /// and, with a session, its end (`subscribe` and `whenEnded`).
    #[must_use]
    pub fn subscribe(self: &Arc<Self>, key: &str, session: Option<Uuid>) -> Subscription {
        let events = Arc::new(Signal::default());
        let tx = Arc::clone(&events);
        let id = self.next.fetch_add(1, Ordering::Relaxed);
        let mut all = self.lock();
        all.changes
            .entry(key.to_owned())
            .or_default()
            .push(Listener {
                id,
                session,
                tx: tx.clone(),
            });
        if let Some(session) = session {
            all.enders.entry(session).or_default().push(Listener {
                id,
                session: Some(session),
                tx,
            });
        }
        drop(all);
        Subscription {
            feed: Arc::clone(self),
            key: key.to_owned(),
            session,
            id,
            address: None,
            events,
        }
    }

    /// [`ChangeFeed::subscribe`] for a session's stream; `None` when the session has
    /// [`STREAMS_PER_SESSION`] open already.
    #[must_use]
    pub fn subscribe_session(self: &Arc<Self>, user: Uuid, session: Uuid) -> Option<Subscription> {
        let open = self.lock().enders.get(&session).map_or(0, Vec::len);
        (open < STREAMS_PER_SESSION).then(|| self.subscribe(&user.to_string(), Some(session)))
    }

    /// [`ChangeFeed::subscribe`] for someone looking at a read-only link; `None` when their
    /// address has [`STREAMS_PER_ADDRESS`] open already.
    #[must_use]
    pub fn subscribe_viewer(
        self: &Arc<Self>,
        space: Uuid,
        address: Option<String>,
    ) -> Option<Subscription> {
        if let Some(address) = &address {
            let mut all = self.lock();
            let count = all.addresses.entry(address.clone()).or_default();
            if *count >= STREAMS_PER_ADDRESS {
                return None;
            }
            *count += 1;
        }
        let mut sub = self.subscribe(&viewer_key(&space.to_string()), None);
        sub.address = address;
        Some(sub)
    }

    /// Open event streams of this process: apps (users) and read-only list links
    /// (`streamCounts`).
    #[must_use]
    pub fn stream_counts(&self) -> (usize, usize) {
        let all = self.lock();
        let view = viewer_key("");
        all.changes.iter().fold((0, 0), |(app, viewers), (key, l)| {
            if key.starts_with(&view) {
                (app, viewers + l.len())
            } else {
                (app + l.len(), viewers)
            }
        })
    }

    /// Ends the streams of these sessions (deleted): `ended`.
    pub fn ended<'a>(&self, sessions: impl IntoIterator<Item = &'a Uuid>) {
        let all = self.lock();
        for session in sessions {
            for l in all.enders.get(session).into_iter().flatten() {
                // A stream that went away meanwhile: nothing to tell.
                l.tx.send(FeedEvent::Ended);
            }
        }
    }

    fn deliver(&self, keys: &[String], except: Option<&str>) {
        let all = self.lock();
        for key in keys {
            for l in all.changes.get(key).into_iter().flatten() {
                if except.is_none() || l.session.map(|s| s.to_string()).as_deref() != except {
                    l.tx.send(FeedEvent::Sync);
                }
            }
        }
    }

    /// Tells every stream of these users, except the session that made the change, and the
    /// other processes: `notify` (`by`, for the wake push, isn't ported).
    pub fn notify(&self, users: &[String], except_session: Option<Uuid>) {
        let except = except_session.map(|s| s.to_string());
        self.deliver(users, except.as_deref());
        self.broadcast(users, except.as_deref());
    }

    /// Tells whoever has these lists open through their read-only link to fetch them again:
    /// like [`ChangeFeed::notify`], without waking anyone's phone (`notifyViewers`).
    pub fn notify_viewers(&self, spaces: &[String]) {
        let keys: Vec<String> = spaces.iter().map(|s| viewer_key(s)).collect();
        if keys.is_empty() {
            return;
        }
        self.deliver(&keys, None);
        self.broadcast(&keys, None);
    }

    /// Sends a change to the other processes, in the background (a failure is only logged).
    fn broadcast(&self, users: &[String], except: Option<&str>) {
        let Some(pool) = self
            .pool
            .lock()
            .unwrap_or_else(PoisonError::into_inner)
            .clone()
        else {
            return;
        };
        let messages: Vec<String> = users
            .chunks(CHUNK)
            .filter_map(|chunk| {
                serde_json::to_string(&Message {
                    o: self.origin.clone(),
                    u: chunk.to_vec(),
                    x: except.map(str::to_owned),
                })
                .ok()
            })
            .collect();
        tokio::spawn(async move {
            for message in messages {
                let sent = match pool.get().await {
                    Ok(db) => db
                        .execute("select pg_notify($1, $2)", &[&CHANNEL, &message])
                        .await
                        .map(|_| ())
                        .map_err(|e| e.to_string()),
                    Err(e) => Err(e.to_string()),
                };
                if let Err(err) = sent {
                    tracing::warn!("change notify failed: {err}");
                }
            }
        });
    }

    /// A NOTIFY on [`CHANNEL`] from another process.
    fn heard_change(&self, payload: &str) {
        let Ok(message) = serde_json::from_str::<Message>(payload) else {
            return;
        };
        if message.o != self.origin {
            self.deliver(&message.u, message.x.as_deref());
        }
    }

    /// A NOTIFY on [`ENDED_CHANNEL`]: the IDs of deleted sessions (from the database itself, so
    /// this process's too).
    fn heard_ended(&self, payload: &str) {
        let Ok(ids) = serde_json::from_str::<Vec<serde_json::Value>>(payload) else {
            return;
        };
        let ids: Vec<Uuid> = ids
            .iter()
            .filter_map(|v| v.as_str().and_then(|s| Uuid::parse_str(s).ok()))
            .collect();
        self.ended(&ids);
    }

    /// Hears the changes other processes make, and tells them about this one's, on a connection
    /// of its own to `database` (TLS as the pool's); connects again when it drops (changes in between are
    /// missed, but apps pull when their stream reconnects, and streams check their session every
    /// few minutes). Runs until the process ends.
    pub fn listen(self: &Arc<Self>, database: crate::db::Database, pool: Pool) {
        let feed = Arc::clone(self);
        tokio::spawn(async move {
            loop {
                if let Err(err) = feed.listen_once(&database, &pool).await {
                    tracing::warn!("change feed: {err}; listening again");
                }
                *feed.pool.lock().unwrap_or_else(PoisonError::into_inner) = None;
                tokio::time::sleep(RECONNECT).await;
            }
        });
    }

    async fn listen_once(
        &self,
        database: &crate::db::Database,
        pool: &Pool,
    ) -> Result<(), tokio_postgres::Error> {
        let (client, mut connection) = database.connect().await?;
        let (tx, mut rx) = tokio::sync::mpsc::unbounded_channel();
        let polling = tokio::spawn(async move {
            loop {
                match std::future::poll_fn(|cx| connection.poll_message(cx)).await {
                    Some(Ok(AsyncMessage::Notification(n))) => {
                        if tx.send(n).is_err() {
                            return Ok(());
                        }
                    }
                    Some(Ok(_)) => {}
                    Some(Err(err)) => return Err(err),
                    None => return Ok(()),
                }
            }
        });
        client
            .batch_execute(&format!("listen {CHANNEL}; listen {ENDED_CHANNEL}"))
            .await?;
        *self.pool.lock().unwrap_or_else(PoisonError::into_inner) = Some(pool.clone());
        while let Some(n) = rx.recv().await {
            match n.channel() {
                CHANNEL => self.heard_change(n.payload()),
                ENDED_CHANNEL => self.heard_ended(n.payload()),
                _ => {}
            }
        }
        drop(client);
        match polling.await {
            Ok(result) => result,
            Err(_) => Ok(()),
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn user() -> String {
        uuid::Builder::from_random_bytes(crate::random::bytes())
            .into_uuid()
            .to_string()
    }

    #[tokio::test]
    async fn tells_the_users_other_sessions_only() {
        let feed = Arc::new(ChangeFeed::new());
        let (alice, bob) = (user(), user());
        let (s1, s2) = (
            uuid::Builder::from_random_bytes(crate::random::bytes()).into_uuid(),
            uuid::Builder::from_random_bytes(crate::random::bytes()).into_uuid(),
        );
        let a1 = feed.subscribe(&alice, Some(s1));
        let a2 = feed.subscribe(&alice, Some(s2));
        let b = feed.subscribe(
            &bob,
            Some(uuid::Builder::from_random_bytes(crate::random::bytes()).into_uuid()),
        );
        feed.notify(std::slice::from_ref(&alice), Some(s1));
        assert_eq!(a2.events.take(), Some(FeedEvent::Sync));
        assert!(a1.events.take().is_none());
        assert!(b.events.take().is_none());
        assert_eq!(feed.stream_counts(), (3, 0));
        drop(a1);
        drop(a2);
        drop(b);
        assert_eq!(feed.stream_counts(), (0, 0));
    }

    #[tokio::test]
    async fn ends_the_streams_of_ended_sessions_and_hears_other_processes() {
        let feed = Arc::new(ChangeFeed::new());
        let session = uuid::Builder::from_random_bytes(crate::random::bytes()).into_uuid();
        let alice = user();
        let ended = feed.subscribe(&alice, Some(session));
        let stream = feed.subscribe(&alice, None);
        feed.heard_ended(&format!("[\"{session}\", 3]"));
        assert_eq!(ended.events.take(), Some(FeedEvent::Ended));
        assert_eq!(stream.events.take(), None);
        // Another process's change (not this one's own, already delivered).
        feed.heard_change(&format!("{{\"o\":\"other\",\"u\":[\"{alice}\"]}}"));
        assert_eq!(stream.events.take(), Some(FeedEvent::Sync));
        feed.heard_change(&format!(
            "{{\"o\":\"{}\",\"u\":[\"{alice}\"]}}",
            feed.origin
        ));
        assert!(stream.events.take().is_none());
        feed.heard_change("not json");
        let space = user();
        let viewer = feed.subscribe(&viewer_key(&space), None);
        feed.notify_viewers(&[space]);
        assert_eq!(viewer.events.take(), Some(FeedEvent::Sync));
        assert_eq!(feed.stream_counts(), (2, 1));
    }

    #[tokio::test]
    async fn changes_a_stream_has_not_read_take_no_room() {
        let feed = Arc::new(ChangeFeed::new());
        let alice = user();
        let stream = feed.subscribe(&alice, None);
        for _ in 0..1000 {
            feed.notify(std::slice::from_ref(&alice), None);
        }
        assert_eq!(stream.events.next().await, FeedEvent::Sync);
        assert_eq!(stream.events.take(), None);
    }
}
