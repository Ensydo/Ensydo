//! The routes that wake phones end to end against a real database: PUT /api/reminders waking the
//! user's other devices for a reminder that is due soon, and a route that goes through
//! `changes::notify` (deleting an agent) waking the people it touched, with the urgency the
//! change's author decides. The wakes go to a recording fake instead of the network.
//!
//! Needs `TEST_DATABASE_URL` (as tests/routes.rs); without it every test passes doing nothing
//! (except on CI, `CI=true`, where it fails).

#![expect(
    clippy::unwrap_used,
    clippy::panic,
    reason = "tests: the helpers outside #[test] fns may panic too"
)]

use std::sync::{Arc, Mutex};
use std::time::Duration;

use axum::Router;
use axum::body::Body;
use deadpool_postgres::Pool;
use ensydo_server::auth::{create_password_user, create_session, new_token};
use ensydo_server::config::{Env, load_config};
use ensydo_server::http::AppState;
use ensydo_server::push::wake::{WakeSend, WakeTarget, Waker};
use ensydo_server::push::{BoxFuture, PushError, Sent, Urgency};
use ensydo_server::sync::limits::WRITES;
use ensydo_server::{db, routes};
use ensydo_types::protocol::{MAX_PUSH_RECORDS, Purge, PushRecord, PushRequest, SYNC_PROTOCOL};
use ensydo_types::wire::{WIRE_TYPE, encode_wire};
use http::{Request, StatusCode};
use http_body_util::BodyExt;
use serde_json::{Value, json};
use tower::ServiceExt;
use uuid::Uuid;

const DATA_KEY: &str = "BwcHBwcHBwcHBwcHBwcHBwcHBwcHBwcHBwcHBwcHBwc=";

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
        "ensydo_pushroutes_{}",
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

/// What the fake sender saw: (session, urgency).
type Log = Arc<Mutex<Vec<(Uuid, Urgency)>>>;

struct Fake(Log);

impl WakeSend for Fake {
    fn send<'a>(
        &'a self,
        target: &'a WakeTarget,
        urgency: Urgency,
    ) -> BoxFuture<'a, Result<Sent, PushError>> {
        Box::pin(async move {
            self.0.lock().unwrap().push((target.session_id, urgency));
            Ok(Sent::Ok)
        })
    }
}

fn seen(log: &Log) -> Vec<(Uuid, Urgency)> {
    log.lock().unwrap().clone()
}

/// The app's own pool, as small as it goes.
fn one_connection(url: &str) -> Pool {
    db::connect(&format!("{url}?max=1")).unwrap()
}

struct World {
    app: Router,
    pool: Pool,
    state: Arc<AppState>,
    log: Log,
}

fn world(url: &str) -> World {
    let env: Env = [
        ("DATABASE_URL", url),
        ("ENSYDO_APP_URL", "http://app.test"),
        ("ENSYDO_DATA_KEY", DATA_KEY),
    ]
    .iter()
    .map(|(k, v)| ((*k).to_owned(), (*v).to_owned()))
    .collect();
    let config = load_config(&env, &|_| Err(std::io::ErrorKind::NotFound.into())).unwrap();
    let pool = db::connect(url).unwrap();
    let mut state = AppState::new(config, one_connection(url), "test".into(), 7).unwrap();
    let log = Log::default();
    // No debounce: every change that wakes anyone is sent at once and can be counted.
    state.push.waker = Waker::new(
        pool.clone(),
        Some(Arc::new(Fake(log.clone()))),
        Duration::ZERO,
    );
    let state = Arc::new(state);
    let app = routes::api(state.clone()).unwrap().into_router();
    World {
        app,
        pool,
        state,
        log,
    }
}

struct Answer {
    status: StatusCode,
    body: String,
}

impl Answer {
    fn json(&self) -> Value {
        serde_json::from_str(&self.body).unwrap()
    }
}

/// A person, the session behind their token, and its token.
struct Person {
    id: Uuid,
    session: Uuid,
    token: String,
}

impl World {
    async fn person(&self, email: &str) -> Person {
        let db = self.pool.get().await.unwrap();
        let id = create_password_user(
            &**db,
            &self.state.data_key,
            email,
            "not-a-hash",
            None,
            true,
            None,
        )
        .await
        .unwrap()
        .unwrap();
        let token = create_session(&**db, id, None, false, None, true)
            .await
            .unwrap();
        let session = self.latest_session(id).await;
        Person { id, session, token }
    }

    async fn latest_session(&self, user: Uuid) -> Uuid {
        self.pool
            .get()
            .await
            .unwrap()
            .query_one(
                "select id from sessions where user_id = $1 order by created_at desc, id limit 1",
                &[&user],
            )
            .await
            .unwrap()
            .get(0)
    }

    /// Gives `session` a wake subscription.
    async fn subscribe(&self, user: Uuid, session: Uuid) {
        self.pool
            .get()
            .await
            .unwrap()
            .execute(
                "insert into wake_subscriptions (session_id, user_id, transport, endpoint, p256dh, auth)
                 values ($1, $2, 'unifiedpush', $3, 'k', 'k')",
                &[&session, &user, &format!("https://ntfy.example.test/up{session}")],
            )
            .await
            .unwrap();
    }

    /// A second device of `user`: its session, subscribed to wakes.
    async fn other_device(&self, user: Uuid) -> Uuid {
        create_session(
            &**self.pool.get().await.unwrap(),
            user,
            None,
            false,
            None,
            true,
        )
        .await
        .unwrap();
        let session = self.latest_session(user).await;
        self.subscribe(user, session).await;
        session
    }

    /// An ISO time `hours` from now, from the database's clock.
    async fn in_hours(&self, hours: i32) -> String {
        self.pool
            .get()
            .await
            .unwrap()
            .query_one(
                "select to_char((now() + make_interval(hours => $1)) at time zone 'UTC',
                   'YYYY-MM-DD\"T\"HH24:MI:SS.MS\"Z\"')",
                &[&hours],
            )
            .await
            .unwrap()
            .get(0)
    }

    async fn call(&self, method: &str, path: &str, body: Option<Value>, token: &str) -> Answer {
        let req = Request::builder()
            .method(method)
            .uri(path)
            .header("host", "app.test")
            .header("x-forwarded-for", "198.18.0.1")
            .header("user-agent", "ensydo-cli (box)")
            .header("authorization", format!("Bearer {token}"));
        let req = match body {
            Some(body) => req
                .header("content-type", "application/json")
                .body(Body::from(body.to_string())),
            None => req.body(Body::empty()),
        };
        let res = self.app.clone().oneshot(req.unwrap()).await.unwrap();
        let status = res.status();
        let bytes = res.into_body().collect().await.unwrap().to_bytes();
        Answer {
            status,
            body: String::from_utf8_lossy(&bytes).into_owned(),
        }
    }

    /// POST /api/sync/push with one new record in `space`, as `token`'s session.
    async fn push_record(&self, token: &str, space: Uuid, key_id: &str) -> Answer {
        let mut ciphertext = vec![ensydo_kernel::record_crypto::RECORD_FORMAT_VERSION];
        ciphertext.extend_from_slice(&[7; 40]);
        let body = encode_wire(&PushRequest {
            push_id: None,
            protocol: Some(SYNC_PROTOCOL),
            records: vec![PushRecord {
                space_id: space.to_string(),
                id: Uuid::from_u128(0x7ec0).to_string(),
                key_id: key_id.to_owned(),
                ciphertext,
                base_seq: 0,
                create_only: None,
                trashed: None,
                trashed_anew: None,
            }],
            purges: vec![],
            delete_spaces: vec![],
        })
        .unwrap();
        self.push(token, body).await
    }

    /// POST /api/sync/push with this wire body.
    async fn push(&self, token: &str, body: Vec<u8>) -> Answer {
        let req = Request::builder()
            .method("POST")
            .uri("/api/sync/push")
            .header("host", "app.test")
            .header("x-forwarded-for", "198.18.0.1")
            .header("user-agent", "ensydo-cli (box)")
            .header("authorization", format!("Bearer {token}"))
            .header("content-type", WIRE_TYPE)
            .body(Body::from(body))
            .unwrap();
        let res = self.app.clone().oneshot(req).await.unwrap();
        let status = res.status();
        let bytes = res.into_body().collect().await.unwrap().to_bytes();
        Answer {
            status,
            body: String::from_utf8_lossy(&bytes).into_owned(),
        }
    }

    async fn put_reminder(&self, token: &str, fire_at: &str) {
        let a = self
            .call(
                "PUT",
                "/api/reminders",
                Some(json!({
                    "reminders": [{ "token": "ab".repeat(16), "fire_at": fire_at }],
                    "protocol": SYNC_PROTOCOL,
                })),
                token,
            )
            .await;
        assert_eq!(a.status, StatusCode::NO_CONTENT, "{}", a.body);
    }

    /// Waits (at most 10 s) until `n` wakes were sent, then a moment longer for more.
    async fn wakes(&self, n: usize) -> Vec<(Uuid, Urgency)> {
        for _ in 0..400 {
            if seen(&self.log).len() >= n {
                break;
            }
            tokio::time::sleep(Duration::from_millis(25)).await;
        }
        tokio::time::sleep(Duration::from_millis(300)).await;
        seen(&self.log)
    }
}

macro_rules! with_db {
    ($name:ident, $body:expr) => {
        #[tokio::test]
        async fn $name() {
            let Some(admin) = admin_url() else { return };
            let (url, name) = fresh_db(&admin).await;
            let run: &dyn Fn(String) -> std::pin::Pin<Box<dyn std::future::Future<Output = ()>>> =
                &|url| Box::pin($body(url));
            run(url).await;
            admin_exec(
                &admin,
                &format!("drop database if exists {name} with (force)"),
            )
            .await;
        }
    };
}

fn key32(c: char) -> String {
    format!("{}=", c.to_string().repeat(43))
}

fn kem() -> String {
    format!("{}==", "K".repeat(1622))
}

with_db!(
    a_reminder_due_soon_wakes_the_other_devices,
    async |url: String| {
        let w = world(&url);
        let ann = w.person("ann@example.com").await;
        w.subscribe(ann.id, ann.session).await;
        let phone = w.other_device(ann.id).await;
        let soon = w.in_hours(1).await;
        w.put_reminder(&ann.token, &soon).await;
        assert_eq!(w.wakes(1).await, vec![(phone, Urgency::High)]);
    }
);

with_db!(a_reminder_due_later_wakes_nobody, async |url: String| {
    let w = world(&url);
    let ann = w.person("ann@example.com").await;
    w.subscribe(ann.id, ann.session).await;
    w.other_device(ann.id).await;
    let later = w.in_hours(3).await;
    w.put_reminder(&ann.token, &later).await;
    assert_eq!(w.wakes(1).await, vec![]);
});

with_db!(
    an_uploaded_again_reminder_wakes_nobody,
    async |url: String| {
        let w = world(&url);
        let ann = w.person("ann@example.com").await;
        let phone = w.other_device(ann.id).await;
        let soon = w.in_hours(1).await;
        w.put_reminder(&ann.token, &soon).await;
        assert_eq!(w.wakes(1).await, vec![(phone, Urgency::High)]);
        w.log.lock().unwrap().clear();
        w.put_reminder(&ann.token, &soon).await;
        assert_eq!(w.wakes(1).await, vec![]);
    }
);

with_db!(
    a_reminder_says_whether_it_asks_again,
    async |url: String| {
        let w = world(&url);
        let ann = w.person("ann@example.com").await;
        let at = w.in_hours(3).await;
        let one = json!([{ "token": "ab".repeat(16), "fire_at": at }]);
        let put = async |reminders: &Value, repeats: Option<&Value>| {
            let mut body = json!({ "reminders": reminders, "protocol": SYNC_PROTOCOL });
            if let Some(repeats) = repeats {
                body["repeats"] = repeats.clone();
            }
            w.call("PUT", "/api/reminders", Some(body), &ann.token)
                .await
                .status
        };
        let kept = async || {
            let db = w.pool.get().await.unwrap();
            db.query("select again, sent_at is not null from reminders", &[])
                .await
                .unwrap()
                .iter()
                .map(|r| (r.get(0), r.get(1)))
                .collect::<Vec<(bool, bool)>>()
        };
        let none = json!([]);
        for (reminders, repeats, expected) in [
            // An app that doesn't know them says nothing.
            (&one, None, false),
            (&none, Some(&one), true),
            (&one, Some(&none), false),
            // The same time again as the task's own reminder: emailed too.
            (&one, Some(&one), false),
        ] {
            assert_eq!(put(reminders, repeats).await, StatusCode::NO_CONTENT);
            assert_eq!(kept().await, [(expected, false)]);
        }
        // One that was sent isn't sent twice.
        let db = w.pool.get().await.unwrap();
        db.execute("update reminders set sent_at = now()", &[])
            .await
            .unwrap();
        assert_eq!(put(&none, Some(&one)).await, StatusCode::NO_CONTENT);
        assert_eq!(kept().await, [(false, true)]);
        // At most as many as without them, together.
        let many = Value::Array(vec![one[0].clone(); 1001]);
        for bad in [json!(null), json!([1]), many.clone()] {
            let reminders = if bad == many { &many } else { &none };
            assert_eq!(put(reminders, Some(&bad)).await, StatusCode::BAD_REQUEST);
        }
        // An older app was the last to upload: its schedule is all there is.
        assert_eq!(put(&none, None).await, StatusCode::NO_CONTENT);
        assert!(kept().await.is_empty());
    }
);

with_db!(
    a_route_that_notifies_wakes_the_people_it_touched,
    async |url: String| {
        let w = world(&url);
        let ann = w.person("ann@example.com").await;
        let bob = w.person("bob@example.com").await;
        w.subscribe(ann.id, ann.session).await;
        let ann_phone = w.other_device(ann.id).await;
        let bob_phone = w.other_device(bob.id).await;

        let made = w
            .call(
                "POST",
                "/api/agents",
                Some(json!({ "publicKey": key32('a'), "kemPublicKey": kem() })),
                &ann.token,
            )
            .await;
        assert_eq!(made.status, StatusCode::CREATED, "{}", made.body);
        let agent: Uuid = made.json()["id"].as_str().unwrap().parse().unwrap();
        // A list the agent shares with both of them.
        let space = Uuid::from_u128(0x5ace);
        {
            let db = w.pool.get().await.unwrap();
            db.execute(
                "insert into spaces (id, kind) values ($1, 'list')",
                &[&space],
            )
            .await
            .unwrap();
            for (user, role) in [(agent, "owner"), (ann.id, "editor"), (bob.id, "editor")] {
                db.execute(
                    "insert into space_members (space_id, user_id, role) values ($1, $2, $3)",
                    &[&space, &user, &role],
                )
                .await
                .unwrap();
            }
        }

        // What the agent said of its lists' keys mustn't bind their next owner (CmUuvtst).
        let db = w.pool.get().await.unwrap();
        db.execute("update spaces set key_version = 9 where kind = 'list'", &[])
            .await
            .unwrap();
        let gone = w
            .call("DELETE", &format!("/api/agents/{agent}"), None, &ann.token)
            .await;
        assert_eq!(gone.status, StatusCode::NO_CONTENT, "{}", gone.body);
        let said = db
            .query(
                "select 1 from spaces where key_version is not null and deleted_at is null",
                &[],
            )
            .await
            .unwrap();
        assert!(said.is_empty());
        let mut woken = w.wakes(2).await;
        woken.sort_by_key(|(s, _)| *s);
        let mut want = vec![(ann_phone, Urgency::Normal), (bob_phone, Urgency::High)];
        want.sort_by_key(|(s, _)| *s);
        // Not the session that deleted it; ann's own other device is normal, bob's is high.
        assert_eq!(woken, want);
    }
);

with_db!(
    a_sync_push_wakes_the_pushers_other_devices_normally,
    async |url: String| {
        let w = world(&url);
        let ann = w.person("ann@example.com").await;
        // The pushing session is subscribed too: it must not be woken by its own push.
        w.subscribe(ann.id, ann.session).await;
        let phone = w.other_device(ann.id).await;

        // Ann's personal space has her ID and is written with the master key.
        let a = w.push_record(&ann.token, ann.id, "master").await;
        assert_eq!(a.status, StatusCode::OK, "{}", a.body);
        assert_eq!(w.wakes(1).await, vec![(phone, Urgency::Normal)]);
    }
);

with_db!(
    a_sync_push_to_a_shared_list_wakes_the_other_member_urgently,
    async |url: String| {
        let w = world(&url);
        let ann = w.person("ann@example.com").await;
        let bob = w.person("bob@example.com").await;
        w.subscribe(ann.id, ann.session).await;
        let bob_phone = w.other_device(bob.id).await;
        let space = Uuid::from_u128(0x5ace);
        {
            let db = w.pool.get().await.unwrap();
            db.execute(
                "insert into spaces (id, kind) values ($1, 'list')",
                &[&space],
            )
            .await
            .unwrap();
            for (user, role) in [(ann.id, "owner"), (bob.id, "editor")] {
                db.execute(
                    "insert into space_members (space_id, user_id, role) values ($1, $2, $3)",
                    &[&space, &user, &role],
                )
                .await
                .unwrap();
            }
        }

        let a = w
            .push_record(&ann.token, space, &format!("{space}:1"))
            .await;
        assert_eq!(a.status, StatusCode::OK, "{}", a.body);
        // Bob's device is woken at high urgency (ann wrote it); ann's own session is not.
        assert_eq!(w.wakes(1).await, vec![(bob_phone, Urgency::High)]);
    }
);

with_db!(a_session_has_one_push_subscription, async |url: String| {
    let w = world(&url);
    let ann = w.person("ann@example.com").await;
    for n in 1..=3 {
        let a = w
            .call(
                "PUT",
                "/api/push/subscription",
                Some(json!({
                    "endpoint": format!("https://push.example.com/{n}"),
                    "keys": { "p256dh": format!("B{}", "A".repeat(86)), "auth": "A".repeat(22) },
                })),
                &ann.token,
            )
            .await;
        assert_eq!(a.status, StatusCode::NO_CONTENT, "{}", a.body);
    }
    let db = w.pool.get().await.unwrap();
    let rows = db
        .query(
            "select endpoint from push_subscriptions where session_id = $1",
            &[&ann.session],
        )
        .await
        .unwrap();
    let endpoints: Vec<String> = rows.iter().map(|r| r.get(0)).collect();
    assert_eq!(endpoints, ["https://push.example.com/3"]);
});

with_db!(
    a_push_that_waited_for_a_removal_is_refused,
    async |url: String| {
        let w = world(&url);
        let ann = w.person("ann@example.com").await;
        let bob = w.person("bob@example.com").await;
        let space = Uuid::from_u128(0x5ace);
        let mut db = w.pool.get().await.unwrap();
        db.execute(
            "insert into spaces (id, kind) values ($1, 'list')",
            &[&space],
        )
        .await
        .unwrap();
        for (user, role) in [(ann.id, "owner"), (bob.id, "editor")] {
            db.execute(
                "insert into space_members (space_id, user_id, role) values ($1, $2, $3)",
                &[&space, &user, &role],
            )
            .await
            .unwrap();
        }
        // The removal, holding the list's lock while bob's push arrives.
        let removal = async {
            let tx = db.transaction().await.unwrap();
            tx.execute("select 1 from spaces where id = $1 for update", &[&space])
                .await
                .unwrap();
            tokio::time::sleep(Duration::from_secs(1)).await;
            tx.execute(
                "delete from space_members where space_id = $1 and user_id = $2",
                &[&space, &bob.id],
            )
            .await
            .unwrap();
            tx.commit().await.unwrap();
        };
        let key = format!("{space}:1");
        let pushed = async {
            tokio::time::sleep(Duration::from_millis(300)).await;
            w.push_record(&bob.token, space, &key).await
        };
        let ((), a) = tokio::join!(removal, pushed);
        assert_eq!(a.status, StatusCode::FORBIDDEN, "{}", a.body);
        let n: i64 = w
            .pool
            .get()
            .await
            .unwrap()
            .query_one(
                "select count(*) from records where space_id = $1",
                &[&space],
            )
            .await
            .unwrap()
            .get(0);
        assert_eq!(n, 0);
    }
);

with_db!(deletions_have_a_limit_of_their_own, async |url: String| {
    let w = world(&url);
    let ann = w.person("ann@example.com").await;
    let bob = w.person("bob@example.com").await;
    let purge = async |token: &str, n: usize| {
        let space = Uuid::from_u128(0x5ace).to_string();
        let body = encode_wire(&PushRequest {
            push_id: None,
            protocol: Some(SYNC_PROTOCOL),
            records: vec![],
            purges: (0..n)
                .map(|i| Purge {
                    space_id: space.clone(),
                    id: Uuid::from_u128(i as u128 + 1).to_string(),
                    base_seq: None,
                })
                .collect(),
            delete_spaces: vec![],
        })
        .unwrap();
        w.push(token, body).await
    };
    // Purges in a list the server never saw do nothing, but count.
    for _ in 0..WRITES / MAX_PUSH_RECORDS as u64 {
        let a = purge(&ann.token, MAX_PUSH_RECORDS).await;
        assert_eq!(a.status, StatusCode::OK, "{}", a.body);
    }
    let a = purge(&ann.token, 1).await;
    assert_eq!(
        (a.status, a.body.as_str()),
        (
            StatusCode::TOO_MANY_REQUESTS,
            r#"{"error":"too_many_writes"}"#
        )
    );
    // Everyone else has a count of their own.
    assert_eq!(purge(&bob.token, 1).await.status, StatusCode::OK);
});
