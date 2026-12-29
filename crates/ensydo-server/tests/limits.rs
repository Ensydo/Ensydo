//! What one account, session or address may ask of the server, against a database of its own.
//! Needs `TEST_DATABASE_URL`; skipped without it.

#![expect(
    clippy::unwrap_used,
    reason = "tests: the helpers outside #[test] fns may panic too"
)]

use std::sync::Arc;

use axum::Router;
use axum::body::Body;
use deadpool_postgres::Pool;
use ensydo_server::auth::{create_password_user, create_session, new_token};
use ensydo_server::config::{Env, load_config};
use ensydo_server::http::AppState;
use ensydo_server::limits::SharedLimiter;
use ensydo_server::mail::{MailSender, Outbox};
use ensydo_server::passwords::{LoginThrottle, hash_password};
use ensydo_server::{db, routes};
use ensydo_types::protocol::{
    ForgetRecord, ForgetRequest, ForgetResponse, Purge, PushRecord, PushRequest, PushResponse,
    SYNC_PROTOCOL, ServerRecord,
};
use ensydo_types::wire::{WIRE_TYPE, decode_wire, encode_wire};
use futures_util::future::join_all;
use http::{Request, Response, StatusCode};
use http_body_util::BodyExt;
use serde_json::{Value, json};
use tower::ServiceExt;
use uuid::Uuid;

struct World {
    name: String,
    admin: String,
    app: Router,
    pool: Pool,
    state: Arc<AppState>,
    outbox: Outbox,
}

#[expect(
    clippy::disallowed_methods,
    reason = "a test reads its own environment"
)]
async fn world() -> Option<World> {
    let admin = std::env::var("TEST_DATABASE_URL").ok()?;
    let name = format!(
        "ensydo_limits_{}",
        new_token().to_lowercase().replace(['-', '_'], "")
    );
    let (client, conn) = tokio_postgres::connect(&admin, tokio_postgres::NoTls)
        .await
        .unwrap();
    tokio::spawn(conn);
    client
        .batch_execute(&format!("create database {name}"))
        .await
        .unwrap();
    let url = format!("{}/{name}", admin.rsplit_once('/').unwrap().0);
    let pool = db::connect(&url).unwrap();
    db::migrate(&mut pool.get().await.unwrap()).await.unwrap();
    let env: Env = [
        ("DATABASE_URL", url.as_str()),
        ("ENSYDO_APP_URL", "http://app.test"),
        (
            "ENSYDO_DATA_KEY",
            "BwcHBwcHBwcHBwcHBwcHBwcHBwcHBwcHBwcHBwcHBwc=",
        ),
        ("ENSYDO_SMTP_HOST", "localhost"),
        ("ENSYDO_SMTP_SECURITY", "off"),
        ("ENSYDO_SMTP_FROM", "ensydo@app.test"),
        ("ENSYDO_EMAILS_VERIFIED", "false"),
    ]
    .iter()
    .map(|(k, v)| ((*k).to_owned(), (*v).to_owned()))
    .collect();
    let config = load_config(&env, &|_| Err(std::io::ErrorKind::NotFound.into())).unwrap();
    // The app's own pool, as small as it goes: a request that asks for a second one hangs.
    let app_pool = db::connect(&format!("{url}?max=1")).unwrap();
    let mut state = AppState::new(config, app_pool, "test".into(), 7).unwrap();
    let (sender, outbox) = MailSender::capture().unwrap();
    state.mail = Some(sender);
    let state = Arc::new(state);
    let app = routes::api(state.clone()).unwrap().into_router();
    Some(World {
        name,
        admin,
        app,
        pool,
        state,
        outbox,
    })
}

impl World {
    async fn request(
        &self,
        ip: &str,
        token: Option<&str>,
        method: &str,
        path: &str,
        kind: &str,
        body: Vec<u8>,
    ) -> Response<Body> {
        let mut req = Request::builder()
            .method(method)
            .uri(path)
            .header("host", "app.test")
            .header("origin", "http://app.test")
            .header("x-forwarded-for", ip)
            .header("content-type", kind);
        if let Some(token) = token {
            req = req.header("authorization", format!("Bearer {token}"));
        }
        let req = req.body(Body::from(body)).unwrap();
        self.app.clone().oneshot(req).await.unwrap()
    }

    async fn post(&self, ip: &str, path: &str, body: Value) -> (StatusCode, String) {
        let body = body.to_string().into_bytes();
        let res = self
            .request(ip, None, "POST", path, "application/json", body)
            .await;
        let status = res.status();
        let bytes = res.into_body().collect().await.unwrap().to_bytes();
        (status, String::from_utf8_lossy(&bytes).into_owned())
    }

    async fn user(&self, email: &str, hash: &str) -> (Uuid, String) {
        let db = self.pool.get().await.unwrap();
        let id = create_password_user(&**db, &self.state.data_key, email, hash, None, true, None)
            .await
            .unwrap()
            .unwrap();
        let token = create_session(&**db, id, None, false, None, true)
            .await
            .unwrap();
        (id, token)
    }

    /// Drops the test's database.
    async fn done(&self) {
        let (client, conn) = tokio_postgres::connect(&self.admin, tokio_postgres::NoTls)
            .await
            .unwrap();
        tokio::spawn(conn);
        let drop = format!("drop database if exists {} with (force)", self.name);
        client.batch_execute(&drop).await.unwrap();
    }

    async fn count(&self, sql: &str) -> i64 {
        let db = self.pool.get().await.unwrap();
        db.query_one(sql, &[]).await.unwrap().get(0)
    }
}

/// Pushes to one account's personal space and what comes back.
struct Pusher<'a> {
    w: &'a World,
    space: String,
    token: String,
}

impl Pusher<'_> {
    fn record(&self, id: u128, size: usize, base_seq: u64) -> PushRecord {
        let mut ciphertext = vec![ensydo_kernel::record_crypto::RECORD_FORMAT_VERSION];
        ciphertext.resize(size, 7);
        PushRecord {
            space_id: self.space.clone(),
            id: id_of(id),
            key_id: "master".into(),
            ciphertext,
            base_seq,
            create_only: None,
            trashed: None,
            trashed_anew: None,
        }
    }

    async fn push(&self, records: Vec<PushRecord>, purges: Vec<Purge>) -> (StatusCode, Vec<u8>) {
        let body = encode_wire(&PushRequest {
            push_id: None,
            protocol: Some(SYNC_PROTOCOL),
            records,
            purges,
            delete_spaces: vec![],
        })
        .unwrap();
        let res = self
            .w
            .request(
                "198.18.0.1",
                Some(&self.token),
                "POST",
                "/api/sync/push",
                WIRE_TYPE,
                body,
            )
            .await;
        let status = res.status();
        let bytes = res.into_body().collect().await.unwrap().to_bytes();
        (status, bytes.to_vec())
    }

    async fn pushed(&self, records: Vec<PushRecord>, purges: Vec<Purge>) -> PushResponse {
        let (status, body) = self.push(records, purges).await;
        assert_eq!(status, StatusCode::OK, "{}", String::from_utf8_lossy(&body));
        decode_wire(&body).unwrap()
    }
}

fn id_of(n: u128) -> String {
    Uuid::from_u128(1 << 80 | n).to_string()
}

fn ids(records: &[ServerRecord]) -> Vec<String> {
    records.iter().map(|r| r.id.clone()).collect()
}

#[tokio::test]
async fn a_push_brings_newer_records_back_once_and_as_many_as_a_pull() {
    let Some(w) = world().await else { return };
    let (id, token) = w.user("ann@example.com", "x").await;
    let p = Pusher {
        w: &w,
        space: id.to_string(),
        token,
    };
    // Small ones, as devices have them: all of them, in their order, with what's in them.
    let many: Vec<u128> = (100..400).rev().collect();
    let first = |n: &u128| p.record(*n, 300, 0);
    let res = p.pushed(many.iter().map(first).collect(), vec![]).await;
    assert_eq!(res.accepted.len(), 300);
    let old = many.iter().map(|n| p.record(*n, 20, 999)).collect();
    let res = p.pushed(old, vec![]).await;
    let want: Vec<String> = many.iter().map(|n| id_of(*n)).collect();
    assert_eq!(ids(&res.conflicts), want);
    assert!(res.conflicts.iter().all(|r| r.ciphertext.len() == 300));

    // Twelve of 700 KB: five are within a pull's 4 MiB; the others come with the next push.
    let large: Vec<u128> = (1..13).collect();
    for part in large.chunks(4) {
        let part = part.iter().map(|n| p.record(*n, 700_000, 0)).collect();
        p.pushed(part, vec![]).await;
    }
    let old = |from: usize| -> Vec<PushRecord> {
        large
            .iter()
            .skip(from)
            .map(|n| p.record(*n, 20, 999))
            .collect()
    };
    let mut left = 0;
    for want in [5, 5, 2] {
        let res = p.pushed(old(left), vec![]).await;
        assert_eq!(res.conflicts.len(), want);
        assert_eq!(res.conflicts[0].id, id_of(large[left]));
        left += want;
    }
    // The same one several times comes back once.
    let again = vec![
        p.record(1, 20, 999),
        p.record(1, 20, 999),
        p.record(2, 20, 999),
    ];
    let res = p.pushed(again, vec![]).await;
    assert_eq!(ids(&res.conflicts), [id_of(1), id_of(2)]);

    // Purges of an older version: all their newer ones, or none and nothing is purged.
    let purge = |n: &u128| Purge {
        space_id: p.space.clone(),
        id: id_of(*n),
        base_seq: Some(999),
    };
    let res = p.pushed(vec![], large.iter().map(purge).collect()).await;
    assert_eq!(res.conflicts.len(), 12);
    let more: Vec<u128> = (20..34).collect();
    for part in more.chunks(4) {
        let part = part.iter().map(|n| p.record(*n, 700_000, 0)).collect();
        p.pushed(part, vec![]).await;
    }
    let all = large.iter().chain(&more).map(purge).collect();
    let (status, _) = p.push(vec![], all).await;
    assert_eq!(status, StatusCode::PAYLOAD_TOO_LARGE);
    let gone = "select count(*) from records where ciphertext is null";
    assert_eq!(w.count(gone).await, 0);

    // Forgetting older versions answers the same way (records under IDs from before keyed ones).
    let legacy = |n: &u128| format!("00000000-0000-8000-8000-{n:012x}");
    let db = w.pool.get().await.unwrap();
    for n in &large {
        db.execute(
            "insert into records (space_id, id, key_id, seq, ciphertext)
             select space_id, $1, key_id, seq, ciphertext from records where id = $2",
            &[
                &Uuid::parse_str(&legacy(n)).unwrap(),
                &Uuid::parse_str(&id_of(1)).unwrap(),
            ],
        )
        .await
        .unwrap();
    }
    let body = encode_wire(&ForgetRequest {
        protocol: Some(SYNC_PROTOCOL),
        records: large
            .iter()
            .map(|n| ForgetRecord {
                space_id: p.space.clone(),
                id: legacy(n),
                seq: 999,
            })
            .collect(),
        tombstones: None,
    })
    .unwrap();
    let res = w
        .request(
            "198.18.0.1",
            Some(&p.token),
            "POST",
            "/api/sync/forget",
            WIRE_TYPE,
            body,
        )
        .await;
    assert_eq!(res.status(), StatusCode::OK);
    let body = res.into_body().collect().await.unwrap().to_bytes();
    let res: ForgetResponse = decode_wire(&body).unwrap();
    assert_eq!((res.conflicts.len(), res.forgotten.len()), (5, 0));
    w.done().await;
}

#[tokio::test]
async fn a_session_has_room_for_fifty_streams() {
    let Some(w) = world().await else { return };
    let (_, token) = w.user("ann@example.com", "x").await;
    let (_, other) = w.user("bob@example.com", "x").await;
    let open = async |token: &str| {
        let path = "/api/sync/events";
        w.request("198.18.0.1", Some(token), "GET", path, "text/plain", vec![])
            .await
    };
    let mut streams = Vec::new();
    for _ in 0..50 {
        let res = open(&token).await;
        assert_eq!(res.status(), StatusCode::OK);
        streams.push(res);
    }
    assert_eq!(open(&token).await.status(), StatusCode::TOO_MANY_REQUESTS);
    assert_eq!(open(&other).await.status(), StatusCode::OK);
    // One closed makes room again.
    streams.pop();
    assert_eq!(open(&token).await.status(), StatusCode::OK);
    drop(streams);
    w.done().await;
}

#[tokio::test]
async fn sign_ins_past_the_address_limit_store_nothing() {
    let Some(w) = world().await else { return };
    let ip = "198.18.0.1";
    let failures = LoginThrottle::with(w.state.counter.clone(), "login-ip", 50, 15 * 60_000);
    while failures.take(ip).await.unwrap() {}
    let before = w.count("select count(*) from rate_limits").await;
    for i in 0..5 {
        let body = json!({ "email": format!("nobody{i}@example.com"), "password": "x" });
        let (status, _) = w.post(ip, "/api/auth/password/login", body).await;
        assert_eq!(status, StatusCode::TOO_MANY_REQUESTS);
    }
    let after = w.count("select count(*) from rate_limits").await;
    assert_eq!(after, before);
    w.done().await;
}

#[tokio::test]
async fn sign_ins_from_one_address_leave_room_for_others() {
    let Some(w) = world().await else { return };
    let w = Arc::new(w);
    let hash = hash_password("correct horse battery").await.unwrap();
    for name in ["ann", "bob", "cy"] {
        w.user(&format!("{name}@example.com"), &hash).await;
    }
    let login = |ip: &'static str, name: &'static str| {
        let w = Arc::clone(&w);
        async move {
            let body = json!({
                "email": format!("{name}@example.com"), "password": "correct horse battery" });
            w.post(ip, "/api/auth/password/login", body).await.0
        }
    };
    let many: Vec<_> = (0..18)
        .map(|i| tokio::spawn(login("198.18.0.1", if i % 2 == 0 { "ann" } else { "bob" })))
        .collect();
    tokio::time::sleep(std::time::Duration::from_millis(150)).await;
    assert_eq!(login("203.0.113.9", "cy").await, StatusCode::OK);
    let ok = join_all(many)
        .await
        .into_iter()
        .filter(|r| *r.as_ref().unwrap() == StatusCode::OK)
        .count();
    assert!(ok >= 6, "{ok}");
    // A class signing in together takes turns: nobody is refused.
    let class = (0..9).map(|i| login("198.18.0.1", if i % 2 == 0 { "ann" } else { "bob" }));
    for status in join_all(class).await {
        assert_eq!(status, StatusCode::OK);
    }
    // Everyone in one office, one after the other.
    for _ in 0..12 {
        assert_eq!(login("198.18.0.1", "ann").await, StatusCode::OK);
    }
    w.done().await;
}

#[tokio::test]
async fn only_reset_mails_that_go_out_count() {
    let Some(w) = world().await else { return };
    let forgot = async |i: usize, email: &str| {
        let ip = format!("198.18.1.{}", i / 20);
        let body = json!({ "email": email });
        w.post(&ip, "/api/auth/password/forgot", body).await.0
    };
    for i in 0..300 {
        let status = forgot(i, &format!("nobody{i}@example.com")).await;
        assert_eq!(status, StatusCode::NO_CONTENT, "{i}");
    }
    assert_eq!(w.outbox.sent().len(), 0);
    // A mail that goes out counts, once it does.
    w.user("ann@example.com", "x").await;
    let sent = async |n: usize| {
        for _ in 0..100 {
            if w.outbox.sent().len() >= n {
                return;
            }
            tokio::time::sleep(std::time::Duration::from_millis(50)).await;
        }
        panic!("{n} mails expected");
    };
    assert_eq!(forgot(300, "ann@example.com").await, StatusCode::NO_CONTENT);
    sent(1).await;
    let cap = SharedLimiter::new(w.state.counter.clone(), "auth-mail", 300, 60 * 60_000);
    assert!(cap.take("all", 298).await.unwrap());
    assert_eq!(forgot(301, "ann@example.com").await, StatusCode::NO_CONTENT);
    sent(2).await;
    // Used up: the same answer with an account and without.
    assert_eq!(
        forgot(302, "ann@example.com").await,
        StatusCode::TOO_MANY_REQUESTS
    );
    assert_eq!(
        forgot(303, "nobody@example.com").await,
        StatusCode::TOO_MANY_REQUESTS
    );
    w.done().await;
}

/// Else anyone could have the server mail strangers without end, until its address is taken for
/// spam and nobody's codes arrive any more.
#[tokio::test]
async fn sign_up_codes_run_out_for_one_address_and_for_the_whole_server() {
    let Some(w) = world().await else { return };
    let ask = async |i: usize, email: &str| {
        let ip = format!("198.18.2.{i}");
        let body = json!({ "email": email });
        w.post(&ip, "/api/auth/signup/code", body).await.0
    };
    for i in 0..5 {
        assert_eq!(ask(i, "new@example.com").await, StatusCode::NO_CONTENT);
    }
    assert_eq!(
        ask(5, "new@example.com").await,
        StatusCode::TOO_MANY_REQUESTS
    );
    // Those five count for the whole server; one more is left of its 300 an hour.
    let cap = SharedLimiter::new(w.state.counter.clone(), "auth-mail", 300, 60 * 60_000);
    assert!(cap.take("all", 294).await.unwrap());
    assert_eq!(ask(6, "ann@example.com").await, StatusCode::NO_CONTENT);
    assert_eq!(
        ask(7, "bob@example.com").await,
        StatusCode::TOO_MANY_REQUESTS
    );
    w.done().await;
}

#[tokio::test]
async fn an_ipv6_network_shares_a_limit() {
    let Some(w) = world().await else { return };
    let mut limited = 0;
    // 10 a minute per address: 80 for a /48.
    for i in 0..81 {
        let ip = format!("2001:db8:1:{i:x}::1");
        let (status, _) = w.post(&ip, "/api/problem-reports", json!({})).await;
        limited += i32::from(status == StatusCode::TOO_MANY_REQUESTS);
    }
    assert_eq!(limited, 1);
    w.done().await;
}
