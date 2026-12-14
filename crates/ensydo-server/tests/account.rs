//! The account's own routes end to end against a real database: agents and API keys (making
//! them, pairing an agent and logging in with a key, what those sessions may do, the notice mail,
//! signing out and removing), routes/me.ts' settings and routes/push.ts. The API suite
//! (`apps/server/test/api/agents.test.ts`, `me.test.ts`, `push.test.ts`) checks the same against
//! both servers.
//!
//! Needs `TEST_DATABASE_URL` (as tests/routes.rs); without it every test passes doing nothing.
//! People are made in the database with a session that just proved them (no password hashing).

#![expect(
    clippy::unwrap_used,
    clippy::panic,
    reason = "tests: the helpers outside #[test] fns may panic too"
)]

use std::sync::Arc;

use axum::Router;
use axum::body::Body;
use deadpool_postgres::Pool;
use ensydo_server::auth::{create_password_user, create_session, new_token};
use ensydo_server::config::{Env, load_config};
use ensydo_server::http::AppState;
use ensydo_server::mail::{MailSender, Outbox};
use ensydo_server::{db, routes};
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
    std::env::var("TEST_DATABASE_URL").ok()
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
        "ensydo_account_{}",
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

struct World {
    app: Router,
    pool: Pool,
    state: Arc<AppState>,
    outbox: Outbox,
}

fn world(url: &str) -> World {
    let env: Env = [
        ("DATABASE_URL", url),
        ("ENSYDO_APP_URL", "http://app.test"),
        ("ENSYDO_DATA_KEY", DATA_KEY),
        ("ENSYDO_SMTP_HOST", "localhost"),
        ("ENSYDO_SMTP_SECURITY", "off"),
        ("ENSYDO_SMTP_FROM", "ensydo@app.test"),
    ]
    .iter()
    .map(|(k, v)| ((*k).to_owned(), (*v).to_owned()))
    .collect();
    let config = load_config(&env, &|_| Err(std::io::ErrorKind::NotFound.into())).unwrap();
    let pool = db::connect(url).unwrap();
    let mut state = AppState::new(config, pool.clone(), "test".into(), 7).unwrap();
    let (sender, outbox) = MailSender::capture().unwrap();
    state.mail = Some(sender);
    let state = Arc::new(state);
    let app = routes::api(state.clone()).unwrap().into_router();
    World {
        app,
        pool,
        state,
        outbox,
    }
}

struct Answer {
    status: StatusCode,
    cache: Option<String>,
    body: String,
}

impl Answer {
    fn json(&self) -> Value {
        serde_json::from_str(&self.body).unwrap()
    }
}

impl World {
    /// A person with a verified address and a session that just signed in: its token.
    async fn person(&self, email: &str) -> (Uuid, String) {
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
        (id, token)
    }

    /// The mails sent to `to` so far, `(subject, text)`, waiting a moment for the ones sent after
    /// the answer.
    async fn mails_to(&self, to: &str, at_least: usize) -> Vec<(String, String)> {
        for _ in 0..100 {
            let mails: Vec<_> = self
                .outbox
                .sent()
                .into_iter()
                .filter(|m| m.to == to)
                .map(|m| (m.subject, m.text))
                .collect();
            if mails.len() >= at_least {
                return mails;
            }
            tokio::time::sleep(std::time::Duration::from_millis(50)).await;
        }
        panic!("no mail to {to}");
    }

    async fn call(&self, method: &str, path: &str, body: Option<Value>, token: &str) -> Answer {
        let mut req = Request::builder()
            .method(method)
            .uri(path)
            .header("host", "app.test")
            .header("x-forwarded-for", "198.18.0.1")
            .header("user-agent", "ensydo-cli (box)");
        if !token.is_empty() {
            req = req.header("authorization", format!("Bearer {token}"));
        }
        let req = match body {
            Some(body) => req
                .header("content-type", "application/json")
                .body(Body::from(body.to_string())),
            None => req.body(Body::empty()),
        };
        let res = self.app.clone().oneshot(req.unwrap()).await.unwrap();
        let status = res.status();
        let cache = res
            .headers()
            .get("cache-control")
            .map(|v| v.to_str().unwrap().to_owned());
        let bytes = res.into_body().collect().await.unwrap().to_bytes();
        Answer {
            status,
            cache,
            body: String::from_utf8_lossy(&bytes).into_owned(),
        }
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

with_db!(agents_pair_once_and_go, async |url: String| {
    let w = world(&url);
    let (ann, token) = w.person("ann@example.com").await;
    let (_, bob) = w.person("bob@example.com").await;

    let a = w
        .call(
            "POST",
            "/api/agents",
            Some(json!({ "publicKey": key32('a'), "kemPublicKey": kem() })),
            &token,
        )
        .await;
    assert_eq!(a.status, StatusCode::CREATED, "{}", a.body);
    let agent = a.json()["id"].as_str().unwrap().to_owned();
    let bad = w
        .call(
            "POST",
            "/api/agents",
            Some(json!({ "publicKey": "short=", "kemPublicKey": kem() })),
            &token,
        )
        .await;
    assert_eq!(bad.status, StatusCode::BAD_REQUEST);

    let list = w.call("GET", "/api/agents", None, &token).await;
    assert_eq!(list.cache.as_deref(), Some("no-store"));
    let listed = &list.json()["agents"][0];
    assert_eq!(listed["id"], agent.as_str());
    assert_eq!(listed["publicKey"], key32('a').as_str());
    assert_eq!(listed["feedbackDrafts"], false);
    assert_eq!(listed["sessions"], json!([]));
    assert_eq!(listed["pairingExpiresAt"], Value::Null);
    assert_eq!(listed["createdAt"].as_str().unwrap().len(), 24);
    assert_eq!(
        w.call("GET", "/api/agents", None, &bob).await.json(),
        json!({ "agents": [] })
    );

    // A code, redeemed once.
    let sealed = json!({ "nonce": "AAAA", "ciphertext": "AAAAAA==" });
    let pairing = format!("/api/agents/{agent}/pairing");
    let body = json!({ "auth": key32('p'), "sealed": sealed });
    assert_eq!(
        w.call("POST", &pairing, Some(body.clone()), &bob)
            .await
            .status,
        StatusCode::NOT_FOUND
    );
    let open = w.call("POST", &pairing, Some(body), &token).await;
    assert_eq!(open.status, StatusCode::CREATED, "{}", open.body);
    assert!(open.json()["expiresAt"].as_str().unwrap().ends_with('Z'));
    let listed = w.call("GET", "/api/agents", None, &token).await.json();
    assert!(listed["agents"][0]["pairingExpiresAt"].is_string());

    let login = json!({ "auth": key32('p') });
    let a = w
        .call("POST", "/api/auth/agent", Some(login.clone()), "")
        .await;
    assert_eq!(a.status, StatusCode::OK, "{}", a.body);
    assert_eq!(a.cache.as_deref(), Some("no-store"));
    let got = a.json();
    assert_eq!(got["userId"], agent.as_str());
    assert_eq!(got["sealed"], sealed);
    let agent_token = got["token"].as_str().unwrap().to_owned();
    // Its owner hears of it (`signInAdded`).
    let mails = w.mails_to("ann@example.com", 1).await;
    assert_eq!(mails.len(), 1);
    assert_eq!(mails[0].0, "A new way to sign in to your Ensydo account");
    assert!(
        mails[0]
            .1
            .contains("An agent was connected to your Ensydo account"),
        "{}",
        mails[0].1
    );
    let again = w.call("POST", "/api/auth/agent", Some(login), "").await;
    assert_eq!(
        (again.status, again.body.as_str()),
        (StatusCode::NOT_FOUND, r#"{"error":"invalid_code"}"#)
    );
    let me = w.call("GET", "/api/me", None, &agent_token).await.json();
    assert_eq!(me["agentOf"], ann.to_string().as_str());
    let refused = w.call("GET", "/api/agents", None, &agent_token).await;
    assert_eq!(
        (refused.status, refused.body.as_str()),
        (StatusCode::FORBIDDEN, r#"{"error":"agent"}"#)
    );

    // Its sessions, one by one, then removed.
    let listed = w.call("GET", "/api/agents", None, &token).await.json();
    let session = listed["agents"][0]["sessions"][0].clone();
    assert_eq!(session["userAgent"], "CLI");
    let one = format!(
        "/api/agents/{agent}/sessions/{}",
        session["id"].as_str().unwrap()
    );
    assert_eq!(
        w.call("DELETE", &one, None, &bob).await.status,
        StatusCode::NOT_FOUND
    );
    assert_eq!(
        w.call("DELETE", &one, None, &token).await.status,
        StatusCode::NO_CONTENT
    );
    assert_eq!(
        w.call("GET", "/api/me", None, &agent_token).await.status,
        StatusCode::UNAUTHORIZED
    );
    assert_eq!(
        w.call("DELETE", &one, None, &token).await.status,
        StatusCode::NOT_FOUND
    );
    assert_eq!(
        w.call("DELETE", "/api/agents/nope/sessions", None, &token)
            .await
            .status,
        StatusCode::NOT_FOUND
    );
    let gone = format!("/api/agents/{agent}");
    assert_eq!(
        w.call("DELETE", &gone, None, &bob).await.status,
        StatusCode::NOT_FOUND
    );
    assert_eq!(
        w.call("DELETE", &gone, None, &token).await.status,
        StatusCode::NO_CONTENT
    );
    assert_eq!(
        w.call("GET", "/api/agents", None, &token).await.json(),
        json!({ "agents": [] })
    );
    let db = w.pool.get().await.unwrap();
    let left = db
        .query(
            "select 1 from spaces where id = $1",
            &[&Uuid::parse_str(&agent).unwrap()],
        )
        .await
        .unwrap();
    assert!(left.is_empty());
});

with_db!(agents_are_limited_per_person, async |url: String| {
    let w = world(&url);
    let (_, token) = w.person("ann@example.com").await;
    for _ in 0..10 {
        let a = w
            .call(
                "POST",
                "/api/agents",
                Some(json!({ "publicKey": key32('a'), "kemPublicKey": kem() })),
                &token,
            )
            .await;
        assert_eq!(a.status, StatusCode::CREATED, "{}", a.body);
    }
    let over = w
        .call(
            "POST",
            "/api/agents",
            Some(json!({ "publicKey": key32('a'), "kemPublicKey": kem() })),
            &token,
        )
        .await;
    assert_eq!(
        (over.status, over.body.as_str()),
        (StatusCode::CONFLICT, r#"{"error":"too_many_agents"}"#)
    );
});

with_db!(api_keys_log_in_and_are_revoked, async |url: String| {
    let w = world(&url);
    let (ann, token) = w.person("ann@example.com").await;
    let id = Uuid::from_u128(7).to_string();
    let sealed = json!({ "nonce": "AAAA", "ciphertext": "AAAAAA==" });
    let name = json!({ "nonce": "BBBB", "ciphertext": "BBBB" });
    let key = json!({ "id": id, "auth": key32('k'), "sealed": sealed, "name": name });
    let a = w
        .call("POST", "/api/api-keys", Some(key.clone()), &token)
        .await;
    assert_eq!(a.status, StatusCode::CREATED, "{}", a.body);
    assert_eq!(a.json(), json!({ "id": id }));
    let mails = w.mails_to("ann@example.com", 1).await;
    assert_eq!(mails.len(), 1);
    assert_eq!(mails[0].0, "A new way to sign in to your Ensydo account");
    assert!(
        mails[0]
            .1
            .contains("An API key was added to your Ensydo account"),
        "{}",
        mails[0].1
    );
    let twice = w.call("POST", "/api/api-keys", Some(key), &token).await;
    assert_eq!(
        (twice.status, twice.body.as_str()),
        (StatusCode::CONFLICT, r#"{"error":"conflict"}"#)
    );

    let list = w.call("GET", "/api/api-keys", None, &token).await;
    assert_eq!(list.cache.as_deref(), Some("no-store"));
    let listed = &list.json()["keys"][0];
    assert_eq!(listed["name"], name);
    assert_eq!(listed["lastUsedAt"], Value::Null);

    let login = w
        .call(
            "POST",
            "/api/auth/key",
            Some(json!({ "auth": key32('k') })),
            "",
        )
        .await;
    assert_eq!(login.status, StatusCode::OK, "{}", login.body);
    let got = login.json();
    assert_eq!(got["userId"], ann.to_string().as_str());
    assert_eq!(got["keyId"], id.as_str());
    assert_eq!(got["sealed"], sealed);
    let script = got["token"].as_str().unwrap().to_owned();
    let me = w.call("GET", "/api/me", None, &script).await.json();
    assert_eq!(me["apiKey"], id.as_str());
    let refused = w.call("GET", "/api/api-keys", None, &script).await;
    assert_eq!(
        (refused.status, refused.body.as_str()),
        (StatusCode::FORBIDDEN, r#"{"error":"api_key"}"#)
    );
    let listed = w.call("GET", "/api/api-keys", None, &token).await.json();
    assert!(listed["keys"][0]["lastUsedAt"].is_string());
    let wrong = w
        .call(
            "POST",
            "/api/auth/key",
            Some(json!({ "auth": key32('w') })),
            "",
        )
        .await;
    assert_eq!(
        (wrong.status, wrong.body.as_str()),
        (StatusCode::NOT_FOUND, r#"{"error":"invalid_key"}"#)
    );
    // `v.object` refuses an array, which serde would read as the struct's fields in order.
    let array = w
        .call("POST", "/api/auth/key", Some(json!([key32('k')])), "")
        .await;
    assert_eq!(array.status, StatusCode::BAD_REQUEST, "{}", array.body);

    let path = format!("/api/api-keys/{id}");
    assert_eq!(
        w.call("DELETE", &path, None, &token).await.status,
        StatusCode::NO_CONTENT
    );
    assert_eq!(
        w.call("GET", "/api/me", None, &script).await.status,
        StatusCode::UNAUTHORIZED
    );
    assert_eq!(
        w.call("DELETE", &path, None, &token).await.status,
        StatusCode::NOT_FOUND
    );
});

with_db!(the_profile_space_and_settings, async |url: String| {
    let w = world(&url);
    let (ann, token) = w.person("ann@example.com").await;
    let (_, bob) = w.person("bob@example.com").await;

    let a = w.call("POST", "/api/profile/space", None, &token).await;
    assert_eq!(a.status, StatusCode::OK, "{}", a.body);
    let space = a.json()["id"].as_str().unwrap().to_owned();
    let again = w.call("POST", "/api/profile/space", None, &token).await;
    assert_eq!(again.json()["id"], space.as_str());
    let other = w
        .call("POST", "/api/profile/space", None, &bob)
        .await
        .json();
    assert_ne!(other["id"], space.as_str());
    assert_eq!(
        w.call("POST", "/api/profile/space", None, "").await.status,
        StatusCode::UNAUTHORIZED
    );

    let on = json!({ "on": true, "locale": "de" });
    let a = w
        .call("PUT", "/api/me/reminder-emails", Some(on.clone()), &token)
        .await;
    assert_eq!(a.status, StatusCode::NO_CONTENT, "{}", a.body);
    let me = w.call("GET", "/api/me", None, &token).await.json();
    assert_eq!(
        me["reminderEmails"],
        json!({ "available": true, "on": true })
    );
    let db = w.pool.get().await.unwrap();
    let locale: String = db
        .query_one("select locale from users where id = $1", &[&ann])
        .await
        .unwrap()
        .get("locale");
    assert_eq!(locale, "de");
    let bad = json!({ "on": true, "locale": "fr" });
    assert_eq!(
        w.call("PUT", "/api/me/reminder-emails", Some(bad), &token)
            .await
            .status,
        StatusCode::BAD_REQUEST
    );
    // Only to a confirmed address.
    db.execute(
        "update users set email_verified = false where id = $1",
        &[&ann],
    )
    .await
    .unwrap();
    let a = w
        .call("PUT", "/api/me/reminder-emails", Some(on.clone()), &token)
        .await;
    assert_eq!(
        (a.status, a.body.as_str()),
        (StatusCode::BAD_REQUEST, r#"{"error":"unverified"}"#)
    );
    let off = json!({ "on": false, "locale": "en" });
    assert_eq!(
        w.call("PUT", "/api/me/reminder-emails", Some(off), &token)
            .await
            .status,
        StatusCode::NO_CONTENT
    );
    let me = w.call("GET", "/api/me", None, &token).await.json();
    assert_eq!(me["reminderEmails"]["on"], false);

    // An agent has no address to mail.
    let agent = w
        .call(
            "POST",
            "/api/agents",
            Some(json!({ "publicKey": key32('a'), "kemPublicKey": kem() })),
            &bob,
        )
        .await
        .json();
    let agent = Uuid::parse_str(agent["id"].as_str().unwrap()).unwrap();
    let agent_token = create_session(&**db, agent, None, false, None, true)
        .await
        .unwrap();
    let a = w
        .call("PUT", "/api/me/reminder-emails", Some(on), &agent_token)
        .await;
    assert_eq!(
        (a.status, a.body.as_str()),
        (StatusCode::BAD_REQUEST, r#"{"error":"unavailable"}"#)
    );

    let a = w
        .call(
            "PUT",
            "/api/me/telemetry",
            Some(json!({ "on": true })),
            &token,
        )
        .await;
    assert_eq!(a.status, StatusCode::NO_CONTENT, "{}", a.body);
    let telemetry: Option<bool> = db
        .query_one("select telemetry from users where id = $1", &[&ann])
        .await
        .unwrap()
        .get("telemetry");
    assert_eq!(telemetry, Some(true));
    assert_eq!(
        w.call("PUT", "/api/me/telemetry", Some(json!({ "on": 1 })), &token)
            .await
            .status,
        StatusCode::BAD_REQUEST
    );
});

with_db!(push_subscriptions_and_reminders, async |url: String| {
    let w = world(&url);
    let (ann, token) = w.person("ann@example.com").await;
    let db = w.pool.get().await.unwrap();

    let key = w.call("GET", "/api/push/key", None, &token).await.json();
    let again = w.call("GET", "/api/push/key", None, &token).await.json();
    assert_eq!(key, again);
    let stored: String = db
        .query_one("select value from server_keys where name = 'vapid'", &[])
        .await
        .unwrap()
        .get(0);
    let stored: Value = serde_json::from_str(&stored).unwrap();
    assert_eq!(stored["publicKey"], key["key"]);
    assert_eq!(stored["privateKey"].as_str().map(str::len), Some(43));

    let sub = json!({
        "endpoint": "https://push.example.test/x",
        "keys": { "p256dh": "BPk", "auth": "a1" },
    });
    let a = w
        .call("PUT", "/api/push/subscription", Some(sub.clone()), &token)
        .await;
    assert_eq!(a.status, StatusCode::NO_CONTENT, "{}", a.body);
    let status = w.call("GET", "/api/push/subscription", None, &token).await;
    assert_eq!(status.json(), json!({ "subscribed": true }));
    let mut local = sub.clone();
    local["endpoint"] = json!("https://[::ffff:10.0.0.1]/x");
    let a = w
        .call("PUT", "/api/push/subscription", Some(local), &token)
        .await;
    assert_eq!(
        (a.status, a.body.as_str()),
        (StatusCode::BAD_REQUEST, r#"{"error":"blocked"}"#)
    );

    let wake = json!({ "transport": "unifiedpush", "endpoint": "https://up.example.test/u", "keys": { "p256dh": "BPk", "auth": "a1" } });
    let a = w.call("PUT", "/api/push/wake", Some(wake), &token).await;
    assert_eq!(a.status, StatusCode::NO_CONTENT, "{}", a.body);
    let info = w.call("GET", "/api/push/wake", None, &token).await.json();
    assert_eq!(
        info,
        json!({ "vapidKey": key["key"], "fcmProject": null, "transport": "unifiedpush" })
    );
    let fcm = json!({ "transport": "fcm", "token": "t" });
    let a = w.call("PUT", "/api/push/wake", Some(fcm), &token).await;
    assert_eq!(
        (a.status, a.body.as_str()),
        (StatusCode::BAD_REQUEST, r#"{"error":"no fcm"}"#)
    );

    let token_a = "0".repeat(32);
    let upload = json!({
        "protocol": 5,
        "reminders": [{ "token": token_a, "fire_at": "2099-01-01T10:00:00+02:00" }],
        "events": [{ "token": "e".repeat(32), "fire_at": "2099-01-02T00:00:00Z" }],
    });
    let a = w.call("PUT", "/api/reminders", Some(upload), &token).await;
    assert_eq!(a.status, StatusCode::NO_CONTENT, "{}", a.body);
    let listed = w.call("GET", "/api/reminders", None, &token).await.json();
    assert_eq!(
        listed,
        json!({ "reminders": [
            { "token": token_a, "fire_at": "2099-01-01T08:00:00.000Z" },
            { "token": "e".repeat(32), "fire_at": "2099-01-02T00:00:00.000Z" },
        ] })
    );
    let protocol: Option<i16> = db
        .query_one(
            "select reminders_protocol from users where id = $1",
            &[&ann],
        )
        .await
        .unwrap()
        .get(0);
    assert_eq!(protocol, Some(5));
    // Without events, the event slot stays.
    let a = w
        .call(
            "PUT",
            "/api/reminders",
            Some(json!({ "protocol": 5, "reminders": [] })),
            &token,
        )
        .await;
    assert_eq!(a.status, StatusCode::NO_CONTENT, "{}", a.body);
    let listed = w.call("GET", "/api/reminders", None, &token).await.json();
    assert_eq!(
        listed,
        json!({ "reminders": [{ "token": "e".repeat(32), "fire_at": "2099-01-02T00:00:00.000Z" }] })
    );
    let old = w
        .call(
            "PUT",
            "/api/reminders",
            Some(json!({ "reminders": [] })),
            &token,
        )
        .await;
    assert_eq!(
        (old.status, old.body.as_str()),
        (StatusCode::UPGRADE_REQUIRED, r#"{"error":"update"}"#)
    );

    // `largeBody` skips the default limit, so the gate answers first; past the route's own
    // limit, a 413 once signed in.
    let big = |token: &str| {
        let mut req = Request::put("/api/reminders")
            .header("host", "app.test")
            .header("content-type", "application/json")
            .header("content-length", 600_000);
        if !token.is_empty() {
            req = req.header("authorization", format!("Bearer {token}"));
        }
        req.body(Body::from(vec![b' '; 600_000])).unwrap()
    };
    let status = |req: Request<Body>| async { w.app.clone().oneshot(req).await.unwrap().status() };
    assert_eq!(status(big("")).await, StatusCode::UNAUTHORIZED);
    assert_eq!(status(big(&token)).await, StatusCode::PAYLOAD_TOO_LARGE);

    // Signing out drops this device's subscriptions.
    w.call("POST", "/api/auth/logout", None, &token).await;
    let left: i64 = db
        .query_one(
            "select (select count(*) from push_subscriptions where user_id = $1)
               + (select count(*) from wake_subscriptions where user_id = $1)",
            &[&ann],
        )
        .await
        .unwrap()
        .get(0);
    assert_eq!(left, 0);
});
