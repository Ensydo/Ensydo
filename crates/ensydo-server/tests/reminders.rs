//! The reminder scheduler (reminders.rs) against a real database, with a stand-in for the push
//! services: as push.test.ts's scheduler tests, the pushes.
//!
//! Needs `TEST_DATABASE_URL` (as tests/routes.rs); without it every test passes doing nothing.

#![expect(
    clippy::unwrap_used,
    clippy::panic,
    reason = "tests: the helpers outside #[test] fns may panic too"
)]

use std::sync::atomic::{AtomicUsize, Ordering};
use std::sync::{Arc, Mutex};
use std::time::Duration;

use deadpool_postgres::Pool;
use ensydo_server::auth::new_token;
use ensydo_server::db;
use ensydo_server::reminders::{CLAIM_BATCH, SEND_CONCURRENCY, Scheduler, send_due_reminders};
use ensydo_server::web_push::{PushError, PushSender, Sent, Subscription};
use serde_json::{Value, json};

#[expect(
    clippy::disallowed_methods,
    reason = "tests read where their database is"
)]
fn admin_url() -> Option<String> {
    std::env::var("TEST_DATABASE_URL").ok()
}

async fn admin_exec(admin: &str, sql: &str) {
    let (client, conn) = tokio_postgres::connect(admin, tokio_postgres::NoTls)
        .await
        .unwrap();
    tokio::spawn(conn);
    client.batch_execute(sql).await.unwrap();
}

/// A fresh, migrated database: (pool, name).
async fn fresh_db(admin: &str) -> (Pool, String) {
    let name = format!(
        "ensydo_reminders_{}",
        new_token().to_lowercase().replace(['-', '_'], "")
    );
    admin_exec(admin, &format!("create database {name}")).await;
    let url = match admin.rsplit_once('/') {
        Some((base, _)) => format!("{base}/{name}"),
        None => panic!("TEST_DATABASE_URL has no database"),
    };
    let pool = db::connect(&url).unwrap();
    db::migrate(&mut pool.get().await.unwrap()).await.unwrap();
    (pool, name)
}

macro_rules! with_db {
    ($name:ident, $body:expr) => {
        #[tokio::test]
        async fn $name() {
            let Some(admin) = admin_url() else { return };
            let (pool, name) = fresh_db(&admin).await;
            ($body)(pool).await;
            admin_exec(
                &admin,
                &format!("drop database if exists {name} with (force)"),
            )
            .await;
        }
    };
}

/// The push services: endpoints containing `gone` are gone, `fail` fail, `slow` never answer.
#[derive(Default)]
struct Services {
    sent: Mutex<Vec<(String, Value)>>,
    in_flight: AtomicUsize,
    most: AtomicUsize,
    delay: Duration,
}

impl PushSender for Services {
    async fn send(&self, sub: &Subscription, payload: &str) -> Result<Sent, PushError> {
        let now = self.in_flight.fetch_add(1, Ordering::SeqCst) + 1;
        self.most.fetch_max(now, Ordering::SeqCst);
        tokio::time::sleep(self.delay).await;
        if sub.endpoint.contains("slow") {
            tokio::time::sleep(Duration::from_secs(3600)).await;
        }
        self.in_flight.fetch_sub(1, Ordering::SeqCst);
        self.sent
            .lock()
            .unwrap()
            .push((sub.endpoint.clone(), serde_json::from_str(payload).unwrap()));
        if sub.endpoint.contains("gone") {
            Ok(Sent::Gone)
        } else if sub.endpoint.contains("fail") {
            Err(PushError::Status(500))
        } else {
            Ok(Sent::Ok)
        }
    }
}

impl Services {
    fn sent(&self) -> Vec<(String, Value)> {
        let mut sent = self.sent.lock().unwrap().clone();
        sent.sort_by(|a, b| a.0.cmp(&b.0).then(a.1.to_string().cmp(&b.1.to_string())));
        sent
    }
}

/// A user with a session and these push endpoints: the user's id.
async fn user(pool: &Pool, endpoints: &[&str]) -> String {
    let db = pool.get().await.unwrap();
    let id: String = db
        .query_one("insert into users default values returning id::text", &[])
        .await
        .unwrap()
        .get(0);
    let session: uuid::Uuid = db
        .query_one(
            "insert into sessions (token_hash, user_id, expires_at)
             values (sha256(gen_random_uuid()::text::bytea), $1::text::uuid, now() + interval '1 day') returning id",
            &[&id],
        )
        .await
        .unwrap()
        .get(0);
    for endpoint in endpoints {
        db.execute(
            "insert into push_subscriptions (endpoint, session_id, user_id, p256dh, auth)
             values ($1, $2, $3::text::uuid, 'p', 'a')",
            &[endpoint, &session, &id],
        )
        .await
        .unwrap();
    }
    id
}

/// Milliseconds since the epoch of an ISO time.
async fn ms(pool: &Pool, iso: &str) -> i64 {
    pool.get()
        .await
        .unwrap()
        .query_one(
            "select (extract(epoch from $1::text::timestamptz) * 1000)::bigint",
            &[&iso],
        )
        .await
        .unwrap()
        .get(0)
}

async fn remind(pool: &Pool, user: &str, token: &str, fire_at: &str) {
    pool.get()
        .await
        .unwrap()
        .execute(
            "insert into reminders (user_id, token, fire_at) values ($1::text::uuid, $2, $3::text::timestamptz)",
            &[&user, &token, &fire_at],
        )
        .await
        .unwrap();
}

async fn count(pool: &Pool, sql: &str) -> i64 {
    pool.get()
        .await
        .unwrap()
        .query_one(sql, &[])
        .await
        .unwrap()
        .get(0)
}

const SECOND: Duration = Duration::from_secs(1);

with_db!(
    sends_due_reminders_once_to_every_device,
    async |pool: Pool| {
        let ann = user(
            &pool,
            &[
                "https://push.test/ann-phone",
                "https://push.test/ann-laptop",
            ],
        )
        .await;
        let bob = user(&pool, &["https://push.test/bob"]).await;
        remind(&pool, &ann, "t1", "2026-12-14T09:00:00.000Z").await;
        remind(&pool, &ann, "t2", "2026-12-14T09:30:00.000Z").await;
        remind(&pool, &bob, "t3", "2026-12-14T10:00:00.000Z").await;
        let services = Arc::new(Services::default());
        let now = ms(&pool, "2026-12-14T09:15:00.000Z").await;

        assert_eq!(
            send_due_reminders(&pool, &services, now, SECOND)
                .await
                .unwrap(),
            1
        );
        // The payload names only the user, the time and the token, in protocol.ts' key order.
        let payload = json!({
            "type": "reminder",
            "userId": ann,
            "fireAt": "2026-12-14T09:00:00.000Z",
            "token": "t1",
        });
        let sent = services.sent();
        assert_eq!(
            sent,
            vec![
                ("https://push.test/ann-laptop".to_owned(), payload.clone()),
                ("https://push.test/ann-phone".to_owned(), payload),
            ]
        );

        // Sent once: the next tick finds nothing new.
        assert_eq!(
            send_due_reminders(&pool, &services, now, SECOND)
                .await
                .unwrap(),
            0
        );
        assert_eq!(services.sent().len(), 2);
        assert_eq!(
            count(
                &pool,
                "select count(*) from reminders where sent_at is not null"
            )
            .await,
            1
        );
    }
);

with_db!(sends_the_payload_in_protocol_order, async |pool: Pool| {
    struct Raw(Mutex<Vec<String>>);
    impl PushSender for Raw {
        async fn send(&self, _: &Subscription, payload: &str) -> Result<Sent, PushError> {
            self.0.lock().unwrap().push(payload.to_owned());
            Ok(Sent::Ok)
        }
    }
    let ann = user(&pool, &["https://push.test/ann"]).await;
    remind(&pool, &ann, "tok", "2026-12-14T09:00:00.123Z").await;
    let raw = Arc::new(Raw(Mutex::default()));
    let now = ms(&pool, "2026-12-14T09:00:01Z").await;
    send_due_reminders(&pool, &raw, now, SECOND).await.unwrap();
    assert_eq!(
        *raw.0.lock().unwrap(),
        vec![format!(
            r#"{{"type":"reminder","userId":"{ann}","fireAt":"2026-12-14T09:00:00.123Z","token":"tok"}}"#
        )]
    );
});

with_db!(
    drops_reminders_over_an_hour_late_unsent,
    async |pool: Pool| {
        let ann = user(&pool, &["https://push.test/ann"]).await;
        remind(&pool, &ann, "late", "2026-12-14T07:59:59.000Z").await;
        remind(&pool, &ann, "just", "2026-12-14T08:00:00.000Z").await;
        let services = Arc::new(Services::default());
        let now = ms(&pool, "2026-12-14T09:00:00.000Z").await;
        assert_eq!(
            send_due_reminders(&pool, &services, now, SECOND)
                .await
                .unwrap(),
            2
        );
        let tokens: Vec<Value> = services
            .sent()
            .into_iter()
            .map(|(_, p)| p["token"].clone())
            .collect();
        assert_eq!(tokens, vec![json!("just")]);
        // Claimed all the same: never sent later.
        assert_eq!(
            count(
                &pool,
                "select count(*) from reminders where sent_at is null"
            )
            .await,
            0
        );
    }
);

with_db!(
    drops_gone_subscriptions_and_sends_past_failing_ones,
    async |pool: Pool| {
        let ann = user(
            &pool,
            &[
                "https://push.test/gone",
                "https://push.test/fail",
                "https://push.test/slow",
                "https://push.test/ok",
            ],
        )
        .await;
        remind(&pool, &ann, "t", "2026-12-14T09:00:00.000Z").await;
        let services = Arc::new(Services::default());
        let now = ms(&pool, "2026-12-14T09:00:00.000Z").await;
        let started = tokio::time::Instant::now();
        assert_eq!(
            send_due_reminders(&pool, &services, now, Duration::from_millis(300))
                .await
                .unwrap(),
            1
        );
        // The push service that never answers holds the tick up to the timeout, no longer.
        assert!(started.elapsed() < Duration::from_secs(5));
        let endpoints: Vec<String> = services.sent().into_iter().map(|(e, _)| e).collect();
        assert_eq!(
            endpoints,
            [
                "https://push.test/fail",
                "https://push.test/gone",
                "https://push.test/ok"
            ]
        );
        let left: Vec<String> = pool
            .get()
            .await
            .unwrap()
            .query(
                "select endpoint from push_subscriptions order by endpoint",
                &[],
            )
            .await
            .unwrap()
            .iter()
            .map(|r| r.get(0))
            .collect();
        assert_eq!(
            left,
            [
                "https://push.test/fail",
                "https://push.test/ok",
                "https://push.test/slow"
            ]
        );
    }
);

with_db!(
    claims_a_whole_burst_at_most_32_pushes_at_once,
    async |pool: Pool| {
        let ann = user(&pool, &["https://push.test/ann"]).await;
        let burst = CLAIM_BATCH * 2 + 1;
        pool.get()
            .await
            .unwrap()
            .execute(
                "insert into reminders (user_id, token, fire_at)
             select $1::text::uuid, 't' || i, '2026-12-14T09:00:00Z'::timestamptz
             from generate_series(1, $2::bigint) i",
                &[&ann, &burst],
            )
            .await
            .unwrap();
        let services = Arc::new(Services {
            delay: Duration::from_millis(5),
            ..Services::default()
        });
        let now = ms(&pool, "2026-12-14T09:00:00.000Z").await;
        let claimed = send_due_reminders(&pool, &services, now, SECOND)
            .await
            .unwrap();
        assert_eq!(i64::try_from(claimed).unwrap(), burst);
        assert_eq!(i64::try_from(services.sent().len()).unwrap(), burst);
        assert_eq!(services.most.load(Ordering::SeqCst), SEND_CONCURRENCY);
    }
);

with_db!(
    stopping_the_scheduler_waits_for_the_tick_in_flight,
    async |pool: Pool| {
        let ann = user(&pool, &["https://push.test/a", "https://push.test/b"]).await;
        remind(&pool, &ann, "t", "2000-01-01T00:00:00.000Z").await;
        // Due now: a reminder a minute old.
        pool.get()
            .await
            .unwrap()
            .execute(
                "update reminders set fire_at = now() - interval '1 minute'",
                &[],
            )
            .await
            .unwrap();
        let services = Arc::new(Services {
            delay: Duration::from_millis(500),
            ..Services::default()
        });
        let scheduler = Scheduler::start(pool.clone(), services.clone(), Duration::from_millis(50));
        // Once the tick has claimed it, stop: both pushes still go out.
        for _ in 0..100 {
            if services.in_flight.load(Ordering::SeqCst) > 0 {
                break;
            }
            tokio::time::sleep(Duration::from_millis(20)).await;
        }
        assert!(services.in_flight.load(Ordering::SeqCst) > 0, "no tick ran");
        scheduler.stop().await;
        assert_eq!(services.sent().len(), 2);
    }
);

with_db!(
    vapid_keys_are_made_once_and_the_public_one_needs_no_secret,
    async |pool: Pool| {
        let db = pool.get().await.unwrap();
        let public = ensydo_server::web_push::vapid_public_key(&db)
            .await
            .unwrap();
        // Made on first use, then the same.
        let keys = ensydo_server::web_push::vapid_keys(&db).await.unwrap();
        assert_eq!(keys.public_key, public);
        assert_eq!(
            ensydo_server::web_push::vapid_public_key(&db)
                .await
                .unwrap(),
            public
        );
        // A private key that can't sign doesn't stop clients from subscribing.
        db.execute(
        r#"update server_keys set value = '{"publicKey":"BPub","privateKey":"short"}' where name = 'vapid'"#,
        &[],
    )
    .await
    .unwrap();
        assert_eq!(
            ensydo_server::web_push::vapid_public_key(&db)
                .await
                .unwrap(),
            "BPub"
        );
        assert!(ensydo_server::web_push::vapid_keys(&db).await.is_err());
    }
);
