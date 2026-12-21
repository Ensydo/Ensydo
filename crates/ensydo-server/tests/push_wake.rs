//! push/wake.rs end to end against a real database: whom a change wakes and when, what happens
//! to a subscription the push service says is gone, and what the real
//! sender does without a network.
//!
//! Needs `TEST_DATABASE_URL` (as tests/routes.rs); without it every test passes doing nothing
//! (except on CI, `CI=true`, where it fails).
//! The debounce is a real one, long enough for a slow machine's database round trips (1.5 s):
//! the timed asserts wait for a count with a generous timeout rather than for a moment.

#![expect(
    clippy::unwrap_used,
    clippy::panic,
    reason = "tests: the helpers outside #[test] fns may panic too"
)]

use std::collections::BTreeSet;
use std::sync::{Arc, Mutex};
use std::time::Duration;

use deadpool_postgres::Pool;
use ensydo_server::auth::{create_password_user, create_session, new_token};
use ensydo_server::config::{FcmConfig, ServiceCredentials};
use ensydo_server::data_key::DataKey;
use ensydo_server::db;
use ensydo_server::push::wake::{
    Changed, FcmSender, Transport, WakeSend, WakeSender, WakeTarget, Waker,
};
use ensydo_server::push::{BoxFuture, PushError, Sent, Urgency, WebPush};
use uuid::Uuid;

const DEBOUNCE: Duration = Duration::from_millis(1500);

#[expect(
    clippy::disallowed_methods,
    reason = "tests read where their database is"
)]
fn admin_url() -> Option<String> {
    let url = std::env::var("TEST_DATABASE_URL").ok();
    // On CI they must run: without a database they'd pass there doing nothing.
    assert!(
        url.is_some() || std::env::var("CI").as_deref() != Ok("true"),
        "TEST_DATABASE_URL is unset on CI (CI=true): the database tests would be skipped"
    );
    url
}

async fn admin_exec(admin: &str, sql: &str) {
    let (client, conn) = tokio_postgres::connect(admin, tokio_postgres::NoTls)
        .await
        .unwrap();
    tokio::spawn(conn);
    client.batch_execute(sql).await.unwrap();
}

async fn fresh_db(admin: &str) -> (String, String) {
    let name = format!(
        "ensydo_wake_{}",
        new_token().to_lowercase().replace(['-', '_'], "")
    );
    admin_exec(admin, &format!("create database {name}")).await;
    let url = match admin.rsplit_once('/') {
        Some((base, _)) => format!("{base}/{name}"),
        None => panic!("TEST_DATABASE_URL has no database"),
    };
    let pool = db::connect(&url).unwrap();
    db::migrate(&mut pool.get().await.unwrap()).await.unwrap();
    (url, name)
}

macro_rules! with_db {
    ($name:ident, $body:expr) => {
        #[tokio::test]
        async fn $name() {
            let Some(admin) = admin_url() else { return };
            let (url, name) = fresh_db(&admin).await;
            let run: &dyn Fn(Pool) -> std::pin::Pin<Box<dyn std::future::Future<Output = ()>>> =
                &|pool| Box::pin($body(pool));
            run(db::connect(&url).unwrap()).await;
            admin_exec(
                &admin,
                &format!("drop database if exists {name} with (force)"),
            )
            .await;
        }
    };
}

/// A UUID nobody else has (the crate has no random UUIDs: tests count).
fn fresh_id() -> Uuid {
    static NEXT: std::sync::atomic::AtomicU64 = std::sync::atomic::AtomicU64::new(1);
    Uuid::from_u128(u128::from(NEXT.fetch_add(1, std::sync::atomic::Ordering::Relaxed)) << 64)
}

/// What the fake sender saw: (session, urgency).
type Log = Arc<Mutex<Vec<(Uuid, Urgency)>>>;

/// Records every wake; endpoints in `gone` answer as unsubscribed, in `broken` as an error.
struct Fake {
    log: Log,
    gone: BTreeSet<String>,
    broken: BTreeSet<String>,
}

impl Fake {
    fn new() -> (Arc<Self>, Log) {
        Self::with(&[], &[])
    }

    fn with(gone: &[&str], broken: &[&str]) -> (Arc<Self>, Log) {
        let log = Log::default();
        let fake = Arc::new(Self {
            log: log.clone(),
            gone: gone.iter().map(|s| (*s).to_owned()).collect(),
            broken: broken.iter().map(|s| (*s).to_owned()).collect(),
        });
        (fake, log)
    }
}

impl WakeSend for Fake {
    fn send<'a>(
        &'a self,
        target: &'a WakeTarget,
        urgency: Urgency,
    ) -> BoxFuture<'a, Result<Sent, PushError>> {
        Box::pin(async move {
            self.log.lock().unwrap().push((target.session_id, urgency));
            if self.broken.contains(&target.endpoint) {
                Err(PushError::Status(507))
            } else if self.gone.contains(&target.endpoint) {
                Ok(Sent::Gone)
            } else {
                Ok(Sent::Ok)
            }
        })
    }
}

fn seen(log: &Log) -> Vec<(Uuid, Urgency)> {
    log.lock().unwrap().clone()
}

/// A person, and a device: its session and a UnifiedPush wake subscription.
struct Device {
    session: Uuid,
    endpoint: String,
}

async fn person(pool: &Pool) -> Uuid {
    let db = pool.get().await.unwrap();
    let key = DataKey::parse("BwcHBwcHBwcHBwcHBwcHBwcHBwcHBwcHBwcHBwcHBwc=").unwrap();
    create_password_user(
        &**db,
        &key,
        &format!("{}@example.com", fresh_id()),
        "not-a-hash",
        None,
        true,
        None,
    )
    .await
    .unwrap()
    .unwrap()
}

async fn device(pool: &Pool, user: Uuid, transport: Transport) -> Device {
    let db = pool.get().await.unwrap();
    create_session(&**db, user, None, false, None, true)
        .await
        .unwrap();
    let session: Uuid = db
        .query_one(
            "select id from sessions where user_id = $1 order by created_at desc, id limit 1",
            &[&user],
        )
        .await
        .unwrap()
        .get(0);
    let endpoint = format!("https://ntfy.example.test/up{}", fresh_id());
    let keys = (transport == Transport::UnifiedPush).then_some("secret");
    db.execute(
        "insert into wake_subscriptions (session_id, user_id, transport, endpoint, p256dh, auth)
         values ($1, $2, $3, $4, $5, $5)",
        &[&session, &user, &transport.as_str(), &endpoint, &keys],
    )
    .await
    .unwrap();
    Device { session, endpoint }
}

async fn subscriptions(pool: &Pool, user: Uuid) -> i64 {
    pool.get()
        .await
        .unwrap()
        .query_one(
            "select count(*) from wake_subscriptions where user_id = $1",
            &[&user],
        )
        .await
        .unwrap()
        .get(0)
}

async fn sleep(d: Duration) {
    tokio::time::sleep(d).await;
}

/// Waits (at most 15 s) until the fake has seen `n` wakes.
async fn wait_for(log: &Log, n: usize) {
    for _ in 0..600 {
        if seen(log).len() >= n {
            return;
        }
        sleep(Duration::from_millis(25)).await;
    }
    panic!("expected {n} wakes, saw {:?}", seen(log));
}

with_db!(
    wakes_the_other_devices_not_the_pusher,
    async |pool: Pool| {
        let user = person(&pool).await;
        let a = device(&pool, user, Transport::UnifiedPush).await;
        let b = device(&pool, user, Transport::UnifiedPush).await;
        let (fake, log) = Fake::new();
        let waker = Waker::new(pool.clone(), Some(fake), DEBOUNCE);
        waker
            .changed(
                [user, user],
                Changed {
                    except: Some(a.session),
                    ..Changed::default()
                },
            )
            .await
            .unwrap();
        assert_eq!(seen(&log), vec![(b.session, Urgency::Normal)]);
        waker.stop();
    }
);

with_db!(
    quick_changes_become_one_trailing_wake,
    async |pool: Pool| {
        let user = person(&pool).await;
        let a = device(&pool, user, Transport::UnifiedPush).await;
        let (fake, log) = Fake::new();
        let waker = Waker::new(pool.clone(), Some(fake), DEBOUNCE);
        for _ in 0..4 {
            waker.changed([user], Changed::default()).await.unwrap();
        }
        assert_eq!(seen(&log).len(), 1);
        wait_for(&log, 2).await;
        // Nothing more comes after the trailing wake (which opened a new window).
        sleep(DEBOUNCE * 2).await;
        assert_eq!(seen(&log).len(), 2);
        // A change after that window wakes at once again.
        waker.changed([user], Changed::default()).await.unwrap();
        assert_eq!(seen(&log).len(), 3);
        assert!(seen(&log).iter().all(|(s, _)| *s == a.session));
        waker.stop();
    }
);

with_db!(
    a_high_wake_does_not_wait_behind_a_normal_one,
    async |pool: Pool| {
        let user = person(&pool).await;
        let a = device(&pool, user, Transport::UnifiedPush).await;
        let (fake, log) = Fake::new();
        let waker = Waker::new(pool.clone(), Some(fake), DEBOUNCE);
        waker.changed([user], Changed::default()).await.unwrap();
        let high = Changed {
            urgency: Some(Urgency::High),
            ..Changed::default()
        };
        waker.changed([user], high).await.unwrap();
        assert_eq!(
            seen(&log),
            vec![(a.session, Urgency::Normal), (a.session, Urgency::High)]
        );
        // A second high one within the window is folded; the trailing one is high.
        waker.changed([user], high).await.unwrap();
        assert_eq!(seen(&log).len(), 2);
        wait_for(&log, 3).await;
        assert_eq!(seen(&log).len(), 3);
        assert_eq!(seen(&log).last(), Some(&(a.session, Urgency::High)));
        waker.stop();
    }
);

with_db!(
    a_trailing_wake_keeps_the_highest_urgency,
    async |pool: Pool| {
        let user = person(&pool).await;
        let a = device(&pool, user, Transport::UnifiedPush).await;
        let (fake, log) = Fake::new();
        let waker = Waker::new(pool.clone(), Some(fake), DEBOUNCE);
        // The first wake is high, so a later high one is folded, then a normal one joins it.
        let high = Changed {
            urgency: Some(Urgency::High),
            ..Changed::default()
        };
        waker.changed([user], high).await.unwrap();
        waker.changed([user], Changed::default()).await.unwrap();
        waker.changed([user], high).await.unwrap();
        waker.changed([user], Changed::default()).await.unwrap();
        wait_for(&log, 2).await;
        assert_eq!(
            seen(&log),
            vec![(a.session, Urgency::High), (a.session, Urgency::High)]
        );
        waker.stop();
    }
);

with_db!(a_gone_subscription_is_dropped, async |pool: Pool| {
    let user = person(&pool).await;
    let a = device(&pool, user, Transport::UnifiedPush).await;
    let b = device(&pool, user, Transport::UnifiedPush).await;
    let (fake, log) = Fake::with(&[&a.endpoint], &[]);
    let waker = Waker::new(pool.clone(), Some(fake), DEBOUNCE);
    assert_eq!(subscriptions(&pool, user).await, 2);
    waker.changed([user], Changed::default()).await.unwrap();
    assert_eq!(seen(&log).len(), 2);
    assert_eq!(subscriptions(&pool, user).await, 1);
    let left: Uuid = pool
        .get()
        .await
        .unwrap()
        .query_one(
            "select session_id from wake_subscriptions where user_id = $1",
            &[&user],
        )
        .await
        .unwrap()
        .get(0);
    assert_eq!(left, b.session);
    waker.stop();
});

with_db!(a_failing_send_keeps_the_subscription, async |pool: Pool| {
    let user = person(&pool).await;
    let a = device(&pool, user, Transport::UnifiedPush).await;
    let (fake, log) = Fake::with(&[], &[&a.endpoint]);
    let waker = Waker::new(pool.clone(), Some(fake), DEBOUNCE);
    waker.changed([user], Changed::default()).await.unwrap();
    assert_eq!(seen(&log).len(), 1);
    assert_eq!(subscriptions(&pool, user).await, 1);
    waker.stop();
});

with_db!(a_change_by_someone_else_is_high, async |pool: Pool| {
    let owner = person(&pool).await;
    let a = device(&pool, owner, Transport::UnifiedPush).await;
    let (fake, log) = Fake::new();
    let waker = Waker::new(pool.clone(), Some(fake), DEBOUNCE);
    waker
        .changed(
            [owner],
            Changed {
                by: Some(owner),
                ..Changed::default()
            },
        )
        .await
        .unwrap();
    // A high wake doesn't wait behind the normal one.
    waker
        .changed(
            [owner],
            Changed {
                by: Some(fresh_id()),
                ..Changed::default()
            },
        )
        .await
        .unwrap();
    assert_eq!(
        seen(&log),
        vec![(a.session, Urgency::Normal), (a.session, Urgency::High)]
    );
    waker.stop();
});

with_db!(only_the_named_users_are_woken, async |pool: Pool| {
    let (ann, bob) = (person(&pool).await, person(&pool).await);
    let a = device(&pool, ann, Transport::UnifiedPush).await;
    let _b = device(&pool, bob, Transport::UnifiedPush).await;
    let (fake, log) = Fake::new();
    let waker = Waker::new(pool.clone(), Some(fake), DEBOUNCE);
    waker.changed([ann], Changed::default()).await.unwrap();
    assert_eq!(seen(&log), vec![(a.session, Urgency::Normal)]);
    waker.changed(Vec::new(), Changed::default()).await.unwrap();
    assert_eq!(seen(&log).len(), 1);
    waker.stop();
});

with_db!(notify_wakes_in_the_background, async |pool: Pool| {
    let user = person(&pool).await;
    let a = device(&pool, user, Transport::UnifiedPush).await;
    let (fake, log) = Fake::new();
    let waker = Waker::new(pool.clone(), Some(fake), DEBOUNCE);
    waker.notify(vec![user], Changed::default());
    for _ in 0..200 {
        if !seen(&log).is_empty() {
            break;
        }
        sleep(Duration::from_millis(25)).await;
    }
    assert_eq!(seen(&log), vec![(a.session, Urgency::Normal)]);
    waker.stop();
});

with_db!(without_a_sender_nothing_is_woken, async |pool: Pool| {
    let user = person(&pool).await;
    device(&pool, user, Transport::UnifiedPush).await;
    let waker = Waker::new(pool.clone(), None, DEBOUNCE);
    waker.changed([user], Changed::default()).await.unwrap();
    assert_eq!(subscriptions(&pool, user).await, 1);
});

fn target(transport: Transport, endpoint: &str) -> WakeTarget {
    WakeTarget {
        session_id: fresh_id(),
        user_id: fresh_id(),
        transport,
        endpoint: endpoint.to_owned(),
        p256dh: Some("BPpublic".to_owned()),
        auth: Some("secret".to_owned()),
    }
}

/// An FCM config whose key can't be read: wakes are skipped, the server starts (as TS does).
fn bad_fcm() -> FcmConfig {
    FcmConfig {
        project_id: "ensydo-app".to_owned(),
        credentials: ServiceCredentials {
            client_email: "wake@ensydo-app.iam.gserviceaccount.test".to_owned(),
            private_key: "not a key".to_owned(),
        },
    }
}

/// wake-senders.test.ts: never into our own network or over plain http, such a subscription is
/// gone, and no request goes out (the VAPID key isn't even read: the pool has no database).
#[tokio::test]
async fn blocked_endpoints_are_gone() {
    let pool = db::connect("postgres://nobody@127.0.0.1:1/none").unwrap();
    let web = WebPush::new(pool, "mailto:admin@example.test").unwrap();
    let sender = WakeSender::new(web, None);
    for endpoint in [
        "http://ntfy.example.test/up",
        "https://127.0.0.1/up",
        "https://10.0.0.1/up",
        "nonsense",
    ] {
        let t = target(Transport::UnifiedPush, endpoint);
        assert_eq!(sender.send(&t, Urgency::Normal).await.unwrap(), Sent::Gone);
    }
    // FCM without the server's key: dropped. With one that can't be read: not sent, and kept.
    let fcm = target(Transport::Fcm, "fcm-token");
    assert_eq!(sender.send(&fcm, Urgency::High).await.unwrap(), Sent::Gone);
    let web = WebPush::new(
        db::connect("postgres://nobody@127.0.0.1:1/none").unwrap(),
        "mailto:admin@example.test",
    )
    .unwrap();
    let sender = WakeSender::new(web, Some(FcmSender::from_config(&bad_fcm())));
    assert_eq!(
        sender.send(&fcm, Urgency::High).await.unwrap(),
        Sent::Skipped
    );
}
