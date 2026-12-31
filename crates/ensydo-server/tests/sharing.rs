//! Sharing lists and adding a device, end to end against a real database, as the API suite's
//! sharing.test.ts and auth.test.ts see them. The suite makes its lists with a sync push; until
//! the Rust server has the sync routes, these tests make them in the database.
//!
//! Needs `TEST_DATABASE_URL` (as tests/routes.rs); without it every test passes doing nothing
//! (except on CI, `CI=true`, where it fails).

#![expect(
    clippy::unwrap_used,
    clippy::panic,
    clippy::indexing_slicing,
    reason = "tests: the helpers outside #[test] fns may panic too"
)]

use std::time::Duration;

use axum::Router;
use axum::body::Body;
use deadpool_postgres::Pool;
use ensydo_server::auth::{create_password_user, create_session, new_token};
use ensydo_server::config::{Env, load_config};
use ensydo_server::http::AppState;
use ensydo_server::limits::sweep_rate_limits;
use ensydo_server::mail::{MailSender, Outbox};
use ensydo_server::push::wake::{WakeSend, WakeTarget, Waker};
use ensydo_server::push::{BoxFuture, Delivery, PushError, PushSend, Sent, Subscription, Urgency};
use ensydo_server::sync::limits;
use ensydo_server::{db, routes};
use ensydo_types::protocol::{
    PullResponse, Purge, PurgedRecord, PushRecord, PushRequest, PushResponse, Pushed, SYNC_PROTOCOL,
};
use ensydo_types::wire::{WIRE_TYPE, decode_wire, encode_wire};
use http::{Request, StatusCode};
use http_body_util::BodyExt;
use serde_json::{Value, json};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};
use tower::ServiceExt;
use uuid::Uuid;

#[path = "common/bystanders.rs"]
mod bystanders;

const DATA_KEY: &str = "BwcHBwcHBwcHBwcHBwcHBwcHBwcHBwcHBwcHBwcHBwc=";
/// Share box v2's first byte, then whatever: opaque to the server.
const SEALED: &str = "AmEgbGlzdCBrZXk=";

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

/// A fresh, migrated database: (url, name).
async fn fresh_db(admin: &str) -> (String, String) {
    let name = format!(
        "ensydo_sharing_{}",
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

/// The app's own pool, as small as it goes.
fn one_connection(url: &str) -> Pool {
    db::connect(&format!("{url}?max=1")).unwrap()
}

struct World {
    app: Router,
    pool: Pool,
    state: Arc<AppState>,
    outbox: Outbox,
    pushed: Arc<Browsers>,
    woken: Arc<Phones>,
}

/// The wakes sent to phones: whose, and how urgent.
#[derive(Default)]
struct Phones(Mutex<Vec<(Uuid, Urgency)>>);

impl WakeSend for Phones {
    fn send<'a>(
        &'a self,
        target: &'a WakeTarget,
        urgency: Urgency,
    ) -> BoxFuture<'a, Result<Sent, PushError>> {
        self.0.lock().unwrap().push((target.user_id, urgency));
        Box::pin(async { Ok(Sent::Ok) })
    }
}

/// What went to browsers: each push's endpoint and text. The push service answers each once
/// `answers` has a permit (then all of them do), with an error while `down`.
struct Browsers {
    sent: Mutex<Vec<(String, String)>>,
    answers: tokio::sync::Semaphore,
    down: AtomicBool,
}

impl Default for Browsers {
    fn default() -> Self {
        Self {
            sent: Mutex::default(),
            answers: tokio::sync::Semaphore::new(1),
            down: AtomicBool::new(false),
        }
    }
}

impl PushSend for Browsers {
    fn send<'a>(
        &'a self,
        subscription: &'a Subscription,
        payload: &'a str,
        _: Delivery<'a>,
    ) -> BoxFuture<'a, Result<Sent, PushError>> {
        let push = (subscription.endpoint.clone(), payload.to_owned());
        self.sent.lock().unwrap().push(push);
        Box::pin(async {
            drop(self.answers.acquire().await);
            if self.down.load(Ordering::Relaxed) {
                return Err(PushError::Status(500));
            }
            Ok(Sent::Ok)
        })
    }
}

fn world(url: &str) -> World {
    world_on(url, one_connection(url))
}

/// The server on `pool`: more than one connection, for requests that wait for each other.
fn world_on(url: &str, pool_of_server: Pool) -> World {
    world_with(url, pool_of_server, "on")
}

/// The server with user discovery `on` or `off`.
fn world_with(url: &str, pool_of_server: Pool, discovery: &str) -> World {
    let files = std::env::temp_dir().join(format!("ensydo-sharing-{}", new_id().simple()));
    let files = files.to_str().unwrap().to_owned();
    let env: Env = [
        ("ENSYDO_FILES_DIR", files.as_str()),
        ("DATABASE_URL", url),
        ("ENSYDO_APP_URL", "http://app.test"),
        ("ENSYDO_DATA_KEY", DATA_KEY),
        ("ENSYDO_SMTP_HOST", "localhost"),
        ("ENSYDO_SMTP_SECURITY", "off"),
        ("ENSYDO_SMTP_FROM", "ensydo@app.test"),
        ("ENSYDO_EMAILS_VERIFIED", "false"),
        ("ENSYDO_USER_DISCOVERY", discovery),
    ]
    .iter()
    .map(|(k, v)| ((*k).to_owned(), (*v).to_owned()))
    .collect();
    let config = load_config(&env, &|_| Err(std::io::ErrorKind::NotFound.into())).unwrap();
    let pool = db::connect(url).unwrap();
    let mut state = AppState::new(config, pool_of_server, "test".into(), 7).unwrap();
    let (sender, outbox) = MailSender::capture().unwrap();
    state.mail = Some(sender);
    let pushed = Arc::new(Browsers::default());
    state.push.web = pushed.clone();
    let woken = Arc::new(Phones::default());
    // Without its debounce, so every wake is sent and can be counted.
    state.push.waker = Waker::new(pool.clone(), Some(woken.clone()), Duration::ZERO);
    let state = Arc::new(state);
    let app = routes::api(state.clone()).unwrap().into_router();
    World {
        app,
        pool,
        state,
        outbox,
        pushed,
        woken,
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

/// A signed-in user (no password: a hash isn't needed here), with an identity key unless
/// `identity` is false.
struct User {
    id: Uuid,
    /// `id` as JSON has it.
    sid: String,
    email: String,
    token: String,
    public_key: String,
}

/// A key of `len` base64 digits, then `pad`, different for each `seed`.
fn key(seed: &str, len: usize, pad: &str) -> String {
    let fill: String = seed.chars().filter(char::is_ascii_alphanumeric).collect();
    format!(
        "{}{pad}",
        fill.chars().cycle().take(len).collect::<String>()
    )
}

impl World {
    async fn call(&self, user: &User, method: &str, path: &str, body: Option<Value>) -> Answer {
        let req = Request::builder()
            .method(method)
            .uri(path)
            .header("host", "app.test")
            .header("x-forwarded-for", "198.18.0.1")
            .header("authorization", format!("Bearer {}", user.token));
        let req = match body {
            // As the suite's client: this build's protocol, unless the test says.
            Some(mut body) => {
                if let Some(o) = body.as_object_mut() {
                    o.entry("protocol").or_insert(json!(SYNC_PROTOCOL));
                }
                req.header("content-type", "application/json")
                    .body(Body::from(body.to_string()))
            }
            None => req.body(Body::empty()),
        };
        let res = self.app.clone().oneshot(req.unwrap()).await.unwrap();
        let status = res.status();
        let cache = res
            .headers()
            .get("cache-control")
            .map(|v| v.to_str().unwrap().to_owned());
        let bytes = res.into_body().collect().await.unwrap().to_bytes();
        let body = String::from_utf8_lossy(&bytes).into_owned();
        bystanders::stay_unseen(path, &body);
        Answer {
            status,
            cache,
            body,
        }
    }

    async fn get(&self, user: &User, path: &str) -> Answer {
        self.call(user, "GET", path, None).await
    }

    async fn user(&self, name: &str) -> User {
        let email = format!("{name}-{}@example.com", new_id().simple());
        let db = self.pool.get().await.unwrap();
        let id = create_password_user(&**db, &self.state.data_key, &email, "x", None, true, None)
            .await
            .unwrap()
            .unwrap();
        let token = create_session(&**db, id, None, false, None, true)
            .await
            .unwrap();
        let user = User {
            id,
            sid: id.to_string(),
            email,
            token,
            public_key: key(&id.simple().to_string(), 43, "="),
        };
        let a = self
            .call(
                &user,
                "PUT",
                "/api/identity",
                Some(json!({ "publicKey": user.public_key, "kemPublicKey": kem(&user) })),
            )
            .await;
        assert_eq!(a.status, StatusCode::NO_CONTENT, "{}", a.body);
        user
    }

    /// A list `owner` made (the suite pushes its first record).
    async fn list(&self, owner: &User) -> Uuid {
        let id = new_id();
        let db = self.pool.get().await.unwrap();
        db.execute("insert into spaces (id, kind) values ($1, 'list')", &[&id])
            .await
            .unwrap();
        db.execute(
            "insert into space_members (space_id, user_id, role) values ($1, $2, 'owner')",
            &[&id, &owner.id],
        )
        .await
        .unwrap();
        id
    }

    async fn shares(&self, user: &User) -> Vec<Value> {
        let a = self.get(user, "/api/shares").await;
        assert_eq!(a.status, StatusCode::OK, "{}", a.body);
        a.json()["shares"].as_array().unwrap().clone()
    }

    async fn members(&self, user: &User, list: Uuid) -> Value {
        let a = self.get(user, &format!("/api/spaces/{list}/members")).await;
        assert_eq!(a.status, StatusCode::OK, "{}", a.body);
        a.json()
    }

    async fn rekey_at(&self, list: Uuid) -> Option<std::time::SystemTime> {
        let db = self.pool.get().await.unwrap();
        db.query_one("select rekey_at from spaces where id = $1", &[&list])
            .await
            .unwrap()
            .get(0)
    }
}

/// As the apps make them (version 4): bytes without a version sometimes look like an old derived
/// ID, which the server refuses.
fn new_id() -> Uuid {
    uuid::Builder::from_random_bytes(ensydo_server::random::bytes()).into_uuid()
}

fn kem(user: &User) -> String {
    key(&user.id.simple().to_string(), 1622, "==")
}

macro_rules! with_db {
    ($name:ident, $body:expr) => {
        #[tokio::test]
        async fn $name() {
            let Some(admin) = admin_url() else { return };
            let (url, name) = fresh_db(&admin).await;
            let run: &dyn Fn(String) -> std::pin::Pin<Box<dyn std::future::Future<Output = ()>>> =
                &|url| Box::pin($body(url));
            let others = bystanders::Bystanders::move_in(&url).await;
            run(url).await;
            others.are_untouched().await;
            admin_exec(
                &admin,
                &format!("drop database if exists {name} with (force)"),
            )
            .await;
        }
    };
}

with_db!(shares_a_list, async |url: String| {
    let w = world(&url);
    let (ann, bob, cy) = (w.user("ann").await, w.user("bob").await, w.user("cy").await);

    // Same keys again are fine; another one isn't.
    let same = json!({ "publicKey": ann.public_key, "kemPublicKey": kem(&ann) });
    let a = w.call(&ann, "PUT", "/api/identity", Some(same)).await;
    assert_eq!(a.status, StatusCode::NO_CONTENT, "{}", a.body);
    // The account's identity, as /me says it (a passkey's unlock checks its master key against it).
    let a = w.call(&ann, "GET", "/api/me", None).await;
    assert_eq!(a.json()["publicKey"], ann.public_key.as_str(), "{}", a.body);
    let other = json!({ "publicKey": bob.public_key, "kemPublicKey": kem(&ann) });
    let a = w.call(&ann, "PUT", "/api/identity", Some(other)).await;
    assert_eq!(
        (a.status, a.body.as_str()),
        (StatusCode::CONFLICT, r#"{"error":"identity_exists"}"#)
    );
    // An app from before the identity reset is told to update.
    let old = json!({ "publicKey": ann.public_key, "kemPublicKey": kem(&ann), "protocol": 4 });
    let a = w.call(&ann, "PUT", "/api/identity", Some(old)).await;
    assert_eq!(a.status, StatusCode::UPGRADE_REQUIRED, "{}", a.body);

    // Lookup by email, in any case; not yourself.
    let a = w
        .get(
            &ann,
            &format!("/api/users?email={}", bob.email.to_uppercase()),
        )
        .await;
    assert_eq!(a.status, StatusCode::OK, "{}", a.body);
    assert_eq!(
        a.json(),
        json!({ "id": bob.sid, "email": bob.email, "publicKey": bob.public_key,
                "kemPublicKey": kem(&bob) })
    );
    let a = w
        .get(&ann, &format!("/api/users?email={}", ann.email))
        .await;
    assert_eq!(a.status, StatusCode::NOT_FOUND);

    // Only the owner invites; Bob sees the invitation with Ann's key.
    let list = w.list(&ann).await;
    let shares = format!("/api/spaces/{list}/shares");
    let invite = |to: &User| json!({ "to": to.sid, "kind": "invite", "sealed": SEALED });
    let a = w.call(&bob, "POST", &shares, Some(invite(&cy))).await;
    assert_eq!(a.status, StatusCode::FORBIDDEN, "{}", a.body);
    let a = w.call(&ann, "POST", &shares, Some(invite(&bob))).await;
    assert_eq!(a.status, StatusCode::NO_CONTENT, "{}", a.body);
    let invited = &w.members(&ann, list).await["invited"];
    assert_eq!(invited[0]["id"], json!(bob.sid));
    assert_eq!(invited[0]["invitedBy"], json!(ann.sid));
    let incoming = w.shares(&bob).await;
    assert_eq!(incoming.len(), 1);
    let share = incoming[0]["id"].as_str().unwrap().to_owned();
    assert_eq!(
        incoming[0],
        json!({ "id": share, "spaceId": list.to_string(), "kind": "invite", "sealed": SEALED,
                "from": { "id": ann.sid, "email": ann.email, "publicKey": ann.public_key,
                          "kemPublicKey": kem(&ann), "agentOf": null } })
    );
    // A share box from before v2: the app is told to update.
    let old_box = json!({ "to": bob.sid, "kind": "invite", "sealed": "AWEgbGlzdCBrZXk=" });
    let a = w.call(&ann, "POST", &shares, Some(old_box)).await;
    assert_eq!(a.status, StatusCode::UPGRADE_REQUIRED, "{}", a.body);

    let a = w
        .call(&bob, "POST", &format!("/api/shares/{share}/accept"), None)
        .await;
    assert_eq!(a.status, StatusCode::NO_CONTENT, "{}", a.body);
    let members = w.members(&bob, list).await;
    let roles: Vec<_> = members["members"]
        .as_array()
        .unwrap()
        .iter()
        .map(|m| (m["id"].clone(), m["role"].clone()))
        .collect();
    assert_eq!(
        roles,
        [
            (json!(ann.sid), json!("owner")),
            (json!(bob.sid), json!("editor"))
        ]
    );

    // A new key version goes to members only, up to 32 KiB.
    let key_to = |to: &User, sealed: &str| json!({ "to": to.sid, "kind": "key", "sealed": sealed });
    let a = w
        .call(&ann, "POST", &shares, Some(key_to(&cy, SEALED)))
        .await;
    assert_eq!(a.status, StatusCode::CONFLICT, "{}", a.body);
    let a = w
        .call(&ann, "POST", &shares, Some(key_to(&bob, SEALED)))
        .await;
    assert_eq!(a.status, StatusCode::NO_CONTENT, "{}", a.body);
    let big = |n: usize| format!("Ag{}", "A".repeat(n - 2));
    let a = w
        .call(&ann, "POST", &shares, Some(key_to(&bob, &big(32 * 1024))))
        .await;
    assert_eq!(a.status, StatusCode::NO_CONTENT, "{}", a.body);
    let a = w
        .call(
            &ann,
            "POST",
            &shares,
            Some(key_to(&bob, &big(32 * 1024 + 4))),
        )
        .await;
    assert_eq!(a.status, StatusCode::BAD_REQUEST, "{}", a.body);

    // The owner makes Bob a viewer; only the owner may.
    let bob_member = format!("/api/spaces/{list}/members/{}", bob.id);
    let ann_member = format!("/api/spaces/{list}/members/{}", ann.id);
    let a = w
        .call(&bob, "PUT", &ann_member, Some(json!({ "role": "viewer" })))
        .await;
    assert_eq!(a.status, StatusCode::FORBIDDEN, "{}", a.body);
    let a = w
        .call(&ann, "PUT", &bob_member, Some(json!({ "role": "viewer" })))
        .await;
    assert_eq!(a.status, StatusCode::NO_CONTENT, "{}", a.body);
    assert_eq!(w.members(&ann, list).await["members"][1]["role"], "viewer");

    // Ann removes Bob: his pending keys go too, and the list needs a new key.
    assert!(w.rekey_at(list).await.is_none());
    let a = w.call(&ann, "DELETE", &bob_member, None).await;
    assert_eq!(a.status, StatusCode::NO_CONTENT, "{}", a.body);
    assert!(w.shares(&bob).await.is_empty());
    assert!(w.rekey_at(list).await.is_some());
    let a = w.get(&bob, &format!("/api/spaces/{list}/members")).await;
    assert_eq!(a.status, StatusCode::NOT_FOUND, "{}", a.body);

    // The owner can't leave; the rekey mark clears with a time after it, not before.
    let a = w.call(&ann, "DELETE", &ann_member, None).await;
    assert_eq!(a.status, StatusCode::BAD_REQUEST, "{}", a.body);
    let rekey = format!("/api/spaces/{list}/rekey?seen=");
    let a = w
        .call(
            &ann,
            "DELETE",
            &format!("{rekey}2000-01-01T00:00:00Z"),
            None,
        )
        .await;
    assert_eq!(a.status, StatusCode::NOT_FOUND, "{}", a.body);
    let a = w
        .call(&ann, "DELETE", &format!("{rekey}2000-01-01T00:00Z"), None)
        .await;
    assert_eq!(a.status, StatusCode::BAD_REQUEST, "{}", a.body);
    // valibot takes it, `new Date` doesn't: TS fails on it (500).
    let a = w
        .call(
            &ann,
            "DELETE",
            &format!("{rekey}2000-01-01T00:00:00%2B01"),
            None,
        )
        .await;
    assert_eq!(a.status, StatusCode::INTERNAL_SERVER_ERROR, "{}", a.body);
    let a = w
        .call(
            &ann,
            "DELETE",
            &format!("{rekey}2999-02-31T00:00:00Z"),
            None,
        )
        .await;
    assert_eq!(a.status, StatusCode::NO_CONTENT, "{}", a.body);
    assert!(w.rekey_at(list).await.is_none());

    // Cy declines an invitation: it's gone, and Cy isn't a member.
    let a = w.call(&ann, "POST", &shares, Some(invite(&cy))).await;
    assert_eq!(a.status, StatusCode::NO_CONTENT, "{}", a.body);
    let share = w.shares(&cy).await[0]["id"].as_str().unwrap().to_owned();
    let a = w
        .call(&cy, "DELETE", &format!("/api/shares/{share}"), None)
        .await;
    assert_eq!(a.status, StatusCode::NO_CONTENT, "{}", a.body);
    assert!(w.shares(&cy).await.is_empty());
    assert_eq!(
        w.members(&ann, list).await["members"]
            .as_array()
            .unwrap()
            .len(),
        1
    );

    // The personal space is never shared.
    let personal = format!("/api/spaces/{}/shares", ann.id);
    let a = w.call(&ann, "POST", &personal, Some(invite(&cy))).await;
    assert_ne!(a.status, StatusCode::NO_CONTENT, "{}", a.body);
    assert!(w.shares(&cy).await.is_empty());
});

with_db!(invites_by_email, async |url: String| {
    let w = world(&url);
    let ann = w.user("ann").await;
    let list = w.list(&ann).await;
    let invitee = format!("new-{}@example.com", new_id().simple());

    let a = w
        .call(
            &ann,
            "POST",
            &format!("/api/spaces/{list}/pending"),
            Some(json!({ "email": invitee })),
        )
        .await;
    assert_eq!(a.status, StatusCode::OK, "{}", a.body);
    // Sent in the background, after the answer.
    let mut mails = Vec::new();
    for _ in 0..100 {
        mails = w
            .outbox
            .sent()
            .into_iter()
            .filter(|m| m.to == invitee)
            .collect();
        if !mails.is_empty() {
            break;
        }
        tokio::time::sleep(Duration::from_millis(50)).await;
    }
    assert_eq!(mails.len(), 1, "no invitation mail");
    assert!(mails[0].text.contains("/join#token="), "{}", mails[0].text);

    let pending = w.members(&ann, list).await["pending"].clone();
    assert_eq!(pending.as_array().unwrap().len(), 1, "{pending}");
    assert_eq!(pending[0]["email"], json!(invitee));
    let id = pending[0]["id"].as_str().unwrap();
    let a = w
        .call(
            &ann,
            "DELETE",
            &format!("/api/spaces/{list}/pending/{id}"),
            None,
        )
        .await;
    assert_eq!(a.status, StatusCode::NO_CONTENT, "{}", a.body);
    assert_eq!(w.members(&ann, list).await["pending"], json!([]));
});

with_db!(adds_a_device_through_a_link, async |url: String| {
    let w = world(&url);
    let ann = w.user("ann").await;
    let device_key = key("newdevicekey", 1622, "");

    let a = w
        .call(
            &ann,
            "POST",
            "/api/links",
            Some(json!({ "publicKey": device_key })),
        )
        .await;
    assert_eq!(a.status, StatusCode::CREATED, "{}", a.body);
    assert_eq!(a.json()["expiresIn"], json!(600));
    let id = a.json()["id"].as_str().unwrap().to_owned();
    assert_eq!(id.len(), 22);
    let link = format!("/api/links/{id}");

    // The unlocked device checks the key; the new one waits.
    let a = w.get(&ann, &format!("{link}/key")).await;
    assert_eq!(a.status, StatusCode::OK, "{}", a.body);
    assert_eq!(a.json(), json!({ "publicKey": device_key }));
    assert_eq!(a.cache.as_deref(), Some("no-store"));
    let a = w.get(&ann, &link).await;
    assert_eq!(a.json(), json!({ "sealed": null }));
    assert_eq!(a.cache.as_deref(), Some("no-store"));

    // The key goes over once; then it's gone.
    let a = w
        .call(&ann, "PUT", &link, Some(json!({ "sealed": SEALED })))
        .await;
    assert_eq!(a.status, StatusCode::NO_CONTENT, "{}", a.body);
    let a = w
        .call(&ann, "PUT", &link, Some(json!({ "sealed": SEALED })))
        .await;
    assert_eq!(a.status, StatusCode::CONFLICT, "{}", a.body);
    let a = w.get(&ann, &format!("{link}/key")).await;
    assert_eq!(a.status, StatusCode::NOT_FOUND, "{}", a.body);
    let a = w.get(&ann, &link).await;
    assert_eq!(a.status, StatusCode::OK, "{}", a.body);
    assert_eq!(
        a.json(),
        json!({ "sealed": SEALED, "identity": ann.public_key })
    );
    let a = w.get(&ann, &link).await;
    assert_eq!(a.status, StatusCode::NOT_FOUND, "{}", a.body);

    // Someone else's link isn't there; a malformed id is refused.
    let bob = w.user("bob").await;
    let a = w
        .call(
            &ann,
            "POST",
            "/api/links",
            Some(json!({ "publicKey": device_key })),
        )
        .await;
    let other = a.json()["id"].as_str().unwrap().to_owned();
    let a = w.get(&bob, &format!("/api/links/{other}")).await;
    assert_eq!(a.status, StatusCode::NOT_FOUND, "{}", a.body);
    let a = w.get(&bob, "/api/links/short").await;
    assert_eq!(a.status, StatusCode::BAD_REQUEST, "{}", a.body);
    let a = w
        .call(&ann, "DELETE", &format!("/api/links/{other}"), None)
        .await;
    assert_eq!(a.status, StatusCode::NO_CONTENT, "{}", a.body);

    // Five open links at most.
    for _ in 0..5 {
        let a = w
            .call(
                &bob,
                "POST",
                "/api/links",
                Some(json!({ "publicKey": device_key })),
            )
            .await;
        assert_eq!(a.status, StatusCode::CREATED, "{}", a.body);
    }
    let a = w
        .call(
            &bob,
            "POST",
            "/api/links",
            Some(json!({ "publicKey": device_key })),
        )
        .await;
    assert_eq!(
        (a.status, a.body.as_str()),
        (
            StatusCode::TOO_MANY_REQUESTS,
            r#"{"error":"too_many_attempts"}"#
        )
    );
});

/// A group's sealed name (opaque to the server).
const NAME: &str = "AmEgZ3JvdXA=";

impl World {
    async fn groups(&self, user: &User) -> Value {
        let a = self.get(user, "/api/groups").await;
        assert_eq!(a.status, StatusCode::OK, "{}", a.body);
        a.json()
    }

    async fn member_ids(&self, user: &User, list: Uuid) -> Vec<Value> {
        self.members(user, list).await["members"]
            .as_array()
            .unwrap()
            .iter()
            .map(|m| m["id"].clone())
            .collect()
    }
}

with_db!(shares_through_a_group, async |url: String| {
    let w = world(&url);
    let (ann, bob, cy) = (w.user("ann").await, w.user("bob").await, w.user("cy").await);
    let group = new_id();
    let g = format!("/api/groups/{group}");

    let a = w
        .call(
            &ann,
            "POST",
            "/api/groups",
            Some(json!({ "id": group.to_string(), "sealed": NAME })),
        )
        .await;
    assert_eq!(a.status, StatusCode::NO_CONTENT, "{}", a.body);
    let a = w
        .call(
            &ann,
            "POST",
            "/api/groups",
            Some(json!({ "id": group.to_string(), "sealed": NAME })),
        )
        .await;
    assert_eq!(
        (a.status, a.body.as_str()),
        (StatusCode::CONFLICT, r#"{"error":"group_exists"}"#)
    );
    let mine = w.groups(&ann).await;
    assert_eq!(mine["invites"], json!([]));
    let info = &mine["groups"][0];
    assert_eq!(info["id"], json!(group.to_string()));
    assert_eq!(info["owner"], json!(ann.sid));
    assert_eq!(info["sealed"], NAME);
    assert_eq!(info["sealedBy"]["id"], json!(ann.sid));
    assert_eq!(info["members"][0]["publicKey"], json!(ann.public_key));
    assert_eq!(info["spaces"], json!([]));
    assert!(info.get("pending").is_none());

    // A list shared with the group; its invitation goes with the group's.
    let list = w.list(&ann).await;
    let a = w
        .call(
            &ann,
            "POST",
            &format!("/api/spaces/{list}/groups"),
            Some(json!({ "group": group.to_string() })),
        )
        .await;
    assert_eq!(a.status, StatusCode::NO_CONTENT, "{}", a.body);
    let invite = |to: &User, sealed: &str| {
        json!({ "to": to.sid, "sealed": sealed,
                "shares": [{ "spaceId": list.to_string(), "sealed": sealed }] })
    };
    // Someone outside the group learns nothing of it; an old share box is told to update.
    let a = w
        .call(
            &bob,
            "POST",
            &format!("{g}/invites"),
            Some(invite(&cy, SEALED)),
        )
        .await;
    assert_eq!(a.status, StatusCode::NOT_FOUND, "{}", a.body);
    let a = w
        .call(
            &ann,
            "POST",
            &format!("{g}/invites"),
            Some(invite(&bob, "AWE=")),
        )
        .await;
    assert_eq!(a.status, StatusCode::UPGRADE_REQUIRED, "{}", a.body);
    let a = w
        .call(
            &ann,
            "POST",
            &format!("{g}/invites"),
            Some(invite(&ann, SEALED)),
        )
        .await;
    assert_eq!(a.status, StatusCode::BAD_REQUEST, "{}", a.body);
    let a = w
        .call(
            &ann,
            "POST",
            &format!("{g}/invites"),
            Some(invite(&bob, SEALED)),
        )
        .await;
    assert_eq!(a.status, StatusCode::NO_CONTENT, "{}", a.body);
    assert_eq!(
        w.groups(&ann).await["groups"][0]["invited"][0]["id"],
        json!(bob.sid)
    );
    let invites = w.groups(&bob).await["invites"].clone();
    assert_eq!(invites[0]["groupId"], json!(group.to_string()));
    assert_eq!(invites[0]["from"]["id"], json!(ann.sid));
    assert_eq!(invites[0]["shares"][0]["spaceId"], json!(list.to_string()));
    assert_eq!(invites[0]["shares"][0]["kind"], "invite");
    // The list says it came with the group's (noykaVGa): sent again with the group, it would be
    // refused, as Bob isn't in it yet.
    let invited = w.members(&ann, list).await["invited"].clone();
    assert_eq!(invited[0]["id"], json!(bob.sid));
    assert_eq!(invited[0]["bundled"], json!(true));
    assert!(invited[0].get("groups").is_none(), "{invited}");
    let id = invites[0]["id"].as_str().unwrap().to_owned();

    // Bob accepts: in the group, and in the list through it.
    let a = w
        .call(
            &bob,
            "POST",
            &format!("/api/groups/invites/{id}/accept"),
            None,
        )
        .await;
    assert_eq!(a.status, StatusCode::NO_CONTENT, "{}", a.body);
    assert_eq!(
        w.member_ids(&ann, list).await,
        [json!(ann.sid), json!(bob.sid)]
    );
    let bobs = w.groups(&bob).await;
    assert_eq!(bobs["invites"], json!([]));
    assert_eq!(bobs["groups"][0]["members"].as_array().unwrap().len(), 2);
    assert_eq!(
        bobs["groups"][0]["spaces"][0]["id"],
        json!(list.to_string())
    );
    assert!(bobs["groups"][0]["invited"].as_array().unwrap().is_empty());

    // Cy is invited, then declines.
    let a = w
        .call(
            &ann,
            "POST",
            &format!("{g}/invites"),
            Some(invite(&cy, SEALED)),
        )
        .await;
    assert_eq!(a.status, StatusCode::NO_CONTENT, "{}", a.body);
    let id = w.groups(&cy).await["invites"][0]["id"]
        .as_str()
        .unwrap()
        .to_owned();
    let a = w
        .call(&cy, "DELETE", &format!("/api/groups/invites/{id}"), None)
        .await;
    assert_eq!(a.status, StatusCode::NO_CONTENT, "{}", a.body);
    assert_eq!(w.groups(&cy).await, json!({ "groups": [], "invites": [] }));
    assert_eq!(w.groups(&ann).await["groups"][0]["invited"], json!([]));

    // The owner can't leave; renaming is the owner's.
    let a = w
        .call(&ann, "DELETE", &format!("{g}/members/{}", ann.id), None)
        .await;
    assert_eq!(a.status, StatusCode::BAD_REQUEST, "{}", a.body);
    // An item must be an object, as valibot's `v.object` takes one.
    let a = w
        .call(
            &ann,
            "PUT",
            &format!("{g}/names"),
            Some(json!({ "names": [[bob.sid, "AmI="]] })),
        )
        .await;
    assert_eq!(a.status, StatusCode::BAD_REQUEST, "{}", a.body);
    let names = json!({ "names": [{ "user": bob.sid, "sealed": "AmI=" }] });
    let a = w
        .call(&bob, "PUT", &format!("{g}/names"), Some(names.clone()))
        .await;
    assert_eq!(a.status, StatusCode::FORBIDDEN, "{}", a.body);
    let a = w
        .call(&ann, "PUT", &format!("{g}/names"), Some(names))
        .await;
    assert_eq!(a.status, StatusCode::NO_CONTENT, "{}", a.body);
    assert_eq!(w.groups(&bob).await["groups"][0]["sealed"], "AmI=");

    // Cy's declined invitation carried the list's key: it needs a new one already.
    assert!(w.rekey_at(list).await.is_some());
    let db = w.pool.get().await.unwrap();
    db.execute("update spaces set rekey_at = null where id = $1", &[&list])
        .await
        .unwrap();
    drop(db);
    // Bob leaves: out of the list he had only through it, which needs a new key.
    let a = w
        .call(&bob, "DELETE", &format!("{g}/members/{}", bob.id), None)
        .await;
    assert_eq!(a.status, StatusCode::NO_CONTENT, "{}", a.body);
    assert_eq!(w.member_ids(&ann, list).await, [json!(ann.sid)]);
    assert!(w.rekey_at(list).await.is_some());
    assert_eq!(w.groups(&bob).await["groups"], json!([]));

    // Handed to Cy, who ends it; the list stays Ann's.
    let a = w
        .call(
            &ann,
            "POST",
            &format!("{g}/invites"),
            Some(invite(&cy, SEALED)),
        )
        .await;
    assert_eq!(a.status, StatusCode::NO_CONTENT, "{}", a.body);
    let id = w.groups(&cy).await["invites"][0]["id"]
        .as_str()
        .unwrap()
        .to_owned();
    let a = w
        .call(
            &cy,
            "POST",
            &format!("/api/groups/invites/{id}/accept"),
            None,
        )
        .await;
    assert_eq!(a.status, StatusCode::NO_CONTENT, "{}", a.body);
    let a = w
        .call(
            &ann,
            "POST",
            &format!("{g}/owner"),
            Some(json!({ "to": bob.sid })),
        )
        .await;
    assert_eq!(a.status, StatusCode::CONFLICT, "{}", a.body);
    let a = w
        .call(
            &ann,
            "POST",
            &format!("{g}/owner"),
            Some(json!({ "to": cy.sid })),
        )
        .await;
    assert_eq!(a.status, StatusCode::NO_CONTENT, "{}", a.body);
    assert_eq!(w.groups(&ann).await["groups"][0]["owner"], json!(cy.sid));
    let a = w.call(&ann, "DELETE", &g, None).await;
    assert_eq!(a.status, StatusCode::FORBIDDEN, "{}", a.body);
    let a = w.call(&cy, "DELETE", &g, None).await;
    assert_eq!(a.status, StatusCode::NO_CONTENT, "{}", a.body);
    assert_eq!(w.groups(&ann).await["groups"], json!([]));
    // What was shared through it stays shared (migration 057's trigger).
    assert_eq!(
        w.member_ids(&ann, list).await,
        [json!(ann.sid), json!(cy.sid)]
    );

    // Malformed ids are unknown groups.
    let a = w.call(&ann, "DELETE", "/api/groups/nope", None).await;
    assert_eq!(a.status, StatusCode::NOT_FOUND, "{}", a.body);
});

// TS's `bodyLimit` above 64 KiB on these (not `largeBody`) never takes: `defaultBodyLimit` caps
// them first, before the session check.
with_db!(caps_bodies_at_64_kib, async |url: String| {
    let w = world(&url);
    let ann = w.user("ann").await;
    let list = w.list(&ann).await;
    let big = "x".repeat(70 * 1024);
    let send = |method: &str, path: String, token: &str, length: bool| {
        let body = format!("{{\"sealed\":\"{big}\"}}");
        let req = Request::builder()
            .method(method)
            .uri(path)
            .header("host", "app.test")
            .header("authorization", format!("Bearer {token}"))
            .header("content-type", "application/json");
        let req = if length {
            req.header("content-length", body.len())
        } else {
            req
        };
        w.app.clone().oneshot(req.body(Body::from(body)).unwrap())
    };
    for (method, path) in [
        ("POST", format!("/api/spaces/{list}/link")),
        ("PUT", format!("/api/spaces/{list}/link")),
        ("PUT", format!("/api/groups/{list}/names")),
        ("POST", format!("/api/groups/{list}/invites")),
    ] {
        // Declared: refused before the session check.
        let res = send(method, path.clone(), "nobody", true).await.unwrap();
        assert_eq!(
            res.status(),
            StatusCode::PAYLOAD_TOO_LARGE,
            "{method} {path}"
        );
        // Not declared: cut off while it's read.
        let res = send(method, path.clone(), &ann.token, false).await.unwrap();
        assert_eq!(
            res.status(),
            StatusCode::PAYLOAD_TOO_LARGE,
            "{method} {path}"
        );
    }
});

// `/api/view/:token/files/:id`: a file of the list behind the link, and nothing else.
with_db!(
    serves_a_list_s_files_through_its_link,
    async |url: String| {
        let w = world(&url);
        let ann = w.user("ann").await;
        let (list, other) = (w.list(&ann).await, w.list(&ann).await);
        let token = key("filetoken", 43, "");
        let made = json!({ "id": new_id().to_string(), "token": token, "sealed": SEALED, "expiresAt": null });
        let a = w
            .call(
                &ann,
                "POST",
                &format!("/api/spaces/{list}/link"),
                Some(made),
            )
            .await;
        assert_eq!(a.status, StatusCode::NO_CONTENT, "{}", a.body);

        let upload = async |space: &Uuid, id: &str, bytes: &'static [u8]| {
            let req = Request::builder()
                .method("PUT")
                .uri(format!("/api/spaces/{space}/files/{id}?item={}", new_id()))
                .header("host", "app.test")
                .header("authorization", format!("Bearer {}", ann.token))
                .header("content-length", bytes.len())
                .body(Body::from(bytes))
                .unwrap();
            let res = w.app.clone().oneshot(req).await.unwrap();
            assert_eq!(res.status(), StatusCode::NO_CONTENT);
        };
        let (file, elsewhere) = (new_id().to_string(), new_id().to_string());
        upload(&list, &file, b"sealed file bytes").await;
        upload(&other, &elsewhere, b"another list").await;

        let fetch = async |path: String| {
            let req = Request::builder()
                .uri(path)
                .header("host", "app.test")
                .body(Body::empty())
                .unwrap();
            let res = w.app.clone().oneshot(req).await.unwrap();
            let header = |name: &str| {
                res.headers()
                    .get(name)
                    .map(|v| v.to_str().unwrap().to_owned())
            };
            let heads = [
                header("content-type"),
                header("content-length"),
                header("cache-control"),
                header("x-robots-tag"),
            ];
            let status = res.status();
            let body = res.into_body().collect().await.unwrap().to_bytes();
            (status, heads, String::from_utf8_lossy(&body).into_owned())
        };
        let some = |s: &str| Some(s.to_owned());
        let (status, heads, body) = fetch(format!("/api/view/{token}/files/{file}")).await;
        assert_eq!(
            (status, body.as_str()),
            (StatusCode::OK, "sealed file bytes")
        );
        assert_eq!(
            heads,
            [
                some("application/octet-stream"),
                some("17"),
                some("no-store"),
                some("noindex, nofollow")
            ]
        );
        // Another list's file, one that isn't there, a link that isn't: all the same 404.
        for path in [
            format!("/api/view/{token}/files/{elsewhere}"),
            format!("/api/view/{token}/files/{}", new_id()),
            format!("/api/view/{}/files/{file}", key("unknown", 43, "")),
        ] {
            let (status, heads, body) = fetch(path.clone()).await;
            assert_eq!(
                (status, body.as_str(), heads[3].as_deref()),
                (
                    StatusCode::NOT_FOUND,
                    r#"{"error":"not_found"}"#,
                    Some("noindex, nofollow")
                ),
                "{path}"
            );
        }
        let (status, _, _) = fetch(format!("/api/view/{token}/files/nope")).await;
        assert_eq!(status, StatusCode::NOT_FOUND);

        let a = w
            .call(&ann, "DELETE", &format!("/api/spaces/{list}/link"), None)
            .await;
        assert_eq!(a.status, StatusCode::NO_CONTENT, "{}", a.body);
        let (status, _, _) = fetch(format!("/api/view/{token}/files/{file}")).await;
        assert_eq!(status, StatusCode::NOT_FOUND);
    }
);

// `/api/view/:token/events`: `ready`, a `sync` for each change, and a last `sync` once the link
// stops working.
with_db!(streams_a_link_s_changes, async |url: String| {
    let w = world(&url);
    let ann = w.user("ann").await;
    let list = w.list(&ann).await;
    let link = format!("/api/spaces/{list}/link");
    let token = key("streamtoken", 43, "");
    let events = format!("/api/view/{token}/events");

    let a = w.get(&ann, &events).await;
    assert_eq!(
        (a.status, a.cache.as_deref()),
        (StatusCode::NOT_FOUND, Some("no-store"))
    );
    let a = w.get(&ann, "/api/view/short/events").await;
    assert_eq!(a.status, StatusCode::NOT_FOUND, "{}", a.body);
    // Not UTF-8 once decoded: Hono keeps the raw text, which is no token.
    let bad = format!("%FF{}", "a".repeat(40));
    for path in [
        format!("/api/view/{bad}"),
        format!("/api/view/{bad}/events"),
    ] {
        let a = w.get(&ann, &path).await;
        assert_eq!(
            (a.status, a.body.as_str()),
            (StatusCode::NOT_FOUND, r#"{"error":"not_found"}"#),
            "{path}"
        );
    }

    let made =
        json!({ "id": new_id().to_string(), "token": token, "sealed": SEALED, "expiresAt": null });
    let a = w.call(&ann, "POST", &link, Some(made)).await;
    assert_eq!(a.status, StatusCode::NO_CONTENT, "{}", a.body);

    // Anyone with the token: no session.
    let req = Request::builder()
        .uri(&events)
        .header("host", "app.test")
        .body(Body::empty())
        .unwrap();
    let res = w.app.clone().oneshot(req).await.unwrap();
    assert_eq!(res.status(), StatusCode::OK);
    let header = |name: &str| {
        res.headers()
            .get(name)
            .map(|v| v.to_str().unwrap().to_owned())
    };
    assert_eq!(header("content-type").as_deref(), Some("text/event-stream"));
    assert_eq!(header("cache-control").as_deref(), Some("no-store"));
    assert_eq!(header("x-robots-tag").as_deref(), Some("noindex, nofollow"));
    assert_eq!(header("x-accel-buffering").as_deref(), Some("no"));
    let mut body = res.into_body();
    let mut next = async || {
        let frame = tokio::time::timeout(Duration::from_secs(5), body.frame())
            .await
            .expect("an event in time");
        frame.map(|f| String::from_utf8(f.unwrap().into_data().unwrap().to_vec()).unwrap())
    };
    let ready = next().await.unwrap();
    assert!(
        ready.starts_with("event: ready\ndata: \nretry: "),
        "{ready:?}"
    );

    let a = w
        .call(&ann, "PUT", &link, Some(json!({ "sealed": "AmI=" })))
        .await;
    assert_eq!(a.status, StatusCode::NO_CONTENT, "{}", a.body);
    assert_eq!(next().await.as_deref(), Some("event: sync\ndata: \n\n"));

    let a = w.call(&ann, "DELETE", &link, None).await;
    assert_eq!(a.status, StatusCode::NO_CONTENT, "{}", a.body);
    assert_eq!(next().await.as_deref(), Some("event: sync\ndata: \n\n"));
    assert_eq!(next().await, None);
});

with_db!(opens_a_list_through_its_link, async |url: String| {
    let w = world(&url);
    let (ann, bob) = (w.user("ann").await, w.user("bob").await);
    let list = w.list(&ann).await;
    let link = format!("/api/spaces/{list}/link");
    let token = key("viewtoken", 43, "");
    let view = format!("/api/view/{token}");

    let a = w.get(&ann, &link).await;
    assert_eq!(a.json(), json!({ "link": null }));
    let a = w.get(&bob, &link).await;
    assert_eq!(a.status, StatusCode::NOT_FOUND, "{}", a.body);

    let id = new_id().to_string();
    let made = json!({ "id": id, "token": token, "sealed": SEALED });
    let a = w.call(&ann, "POST", &link, Some(made.clone())).await;
    assert_eq!(a.status, StatusCode::BAD_REQUEST, "{}", a.body);
    let mut made = made;
    made["expiresAt"] = Value::Null;
    let a = w.call(&bob, "POST", &link, Some(made.clone())).await;
    assert_eq!(a.status, StatusCode::NOT_FOUND, "{}", a.body);
    let a = w.call(&ann, "POST", &link, Some(made.clone())).await;
    assert_eq!(a.status, StatusCode::NO_CONTENT, "{}", a.body);
    let a = w.call(&ann, "POST", &link, Some(made)).await;
    assert_eq!(
        (a.status, a.body.as_str()),
        (StatusCode::CONFLICT, r#"{"error":"exists"}"#)
    );
    let info = w.get(&ann, &link).await.json()["link"].clone();
    assert_eq!(info["id"], json!(id));
    assert_eq!(info["expiresAt"], Value::Null);
    assert_eq!(info["opens"], 0);
    assert_eq!(info["lastOpenedAt"], Value::Null);

    // Two records and a purged one.
    {
        let db = w.pool.get().await.unwrap();
        for (seq, key_id, ciphertext) in [
            (1_i64, Some("k:1"), Some(vec![3_u8, 1])),
            (2, Some("k:1"), Some(vec![3, 2])),
            (3, None, None),
        ] {
            db.execute(
                "insert into records (space_id, id, key_id, seq, ciphertext)
                 values ($1, $2, $3, $4, $5)",
                &[&list, &new_id(), &key_id, &seq, &ciphertext],
            )
            .await
            .unwrap();
        }
    }
    let a = w.get(&bob, &view).await;
    assert_eq!(a.status, StatusCode::OK, "{}", a.body);
    assert_eq!(a.cache.as_deref(), Some("no-store"));
    let page = a.json();
    assert_eq!(page["link"], json!(id));
    assert_eq!(page["space"], json!(list.to_string()));
    assert_eq!(page["sealed"], SEALED);
    assert_eq!(page["records"].as_array().unwrap().len(), 2);
    assert_eq!(page["records"][1]["ciphertext"], "AwI=");
    assert_eq!(page["records"][1]["seq"], 2);
    assert_eq!(page["purged"].as_array().unwrap().len(), 1);
    assert_eq!(
        (page["cursor"].clone(), page["more"].clone()),
        (json!(3), json!(false))
    );
    // Later pages and updates don't count as opens.
    let page = w.get(&bob, &format!("{view}?since=1")).await.json();
    assert_eq!(page["records"].as_array().unwrap().len(), 1);
    let page = w.get(&bob, &format!("{view}?since=9")).await.json();
    assert_eq!(
        (page["cursor"].clone(), page["records"].clone()),
        (json!(9), json!([]))
    );
    w.get(&bob, &format!("{view}?again")).await;
    // What isn't a bigint fails in Postgres, as in TS; what JS reads as NaN is a first page.
    let a = w.get(&bob, &format!("{view}?since=1.5")).await;
    assert_eq!(a.status, StatusCode::INTERNAL_SERVER_ERROR, "{}", a.body);
    let page = w.get(&bob, &format!("{view}?since=--5")).await.json();
    assert_eq!(page["cursor"], 3);
    let info = w.get(&ann, &link).await.json()["link"].clone();
    assert_eq!(info["opens"], 2);
    assert!(info["lastOpenedAt"].is_string());
    // Members see the link, not its opens.
    let share = json!({ "to": bob.sid, "kind": "invite", "sealed": SEALED });
    w.call(
        &ann,
        "POST",
        &format!("/api/spaces/{list}/shares"),
        Some(share),
    )
    .await;
    let share = w.shares(&bob).await[0]["id"].as_str().unwrap().to_owned();
    w.call(&bob, "POST", &format!("/api/shares/{share}/accept"), None)
        .await;
    let info = w.get(&bob, &link).await.json()["link"].clone();
    assert_eq!(info["id"], json!(id));
    assert!(info.get("opens").is_none());
    let a = w
        .call(&bob, "PUT", &link, Some(json!({ "sealed": "AmI=" })))
        .await;
    assert_eq!(a.status, StatusCode::FORBIDDEN, "{}", a.body);

    // A new seal; then expired, it's gone.
    let a = w
        .call(&ann, "PUT", &link, Some(json!({ "sealed": "AmI=" })))
        .await;
    assert_eq!(a.status, StatusCode::NO_CONTENT, "{}", a.body);
    assert_eq!(w.get(&bob, &view).await.json()["sealed"], "AmI=");
    let a = w
        .call(
            &ann,
            "PUT",
            &link,
            Some(json!({ "expiresAt": "2000-01-01T00:00" })),
        )
        .await;
    assert_eq!(a.status, StatusCode::BAD_REQUEST, "{}", a.body);
    let a = w
        .call(
            &ann,
            "PUT",
            &link,
            Some(json!({ "expiresAt": "2000-01-01T00:00:00Z" })),
        )
        .await;
    assert_eq!(a.status, StatusCode::NO_CONTENT, "{}", a.body);
    let a = w.get(&bob, &view).await;
    assert_eq!(a.status, StatusCode::NOT_FOUND, "{}", a.body);
    assert_eq!(a.cache.as_deref(), Some("no-store"));
    assert_eq!(w.get(&ann, &link).await.json(), json!({ "link": null }));

    // Deleted: nothing to change any more.
    let a = w.call(&ann, "DELETE", &link, None).await;
    assert_eq!(a.status, StatusCode::NO_CONTENT, "{}", a.body);
    let a = w
        .call(&ann, "PUT", &link, Some(json!({ "sealed": "AmI=" })))
        .await;
    assert_eq!(a.status, StatusCode::NOT_FOUND, "{}", a.body);
    let a = w.get(&bob, "/api/view/short").await;
    assert_eq!(a.status, StatusCode::NOT_FOUND, "{}", a.body);
});

with_db!(
    slow_uploads_leave_the_database_to_everyone_else,
    async |url: String| {
        let w = world(&url);
        let (ann, bob, cat) = (
            w.user("ann").await,
            w.user("bob").await,
            w.user("cat").await,
        );
        let (anns, bobs, cats) = (w.list(&ann).await, w.list(&bob).await, w.list(&cat).await);
        // Bodies that never come.
        let upload = |token: &str, list: Uuid| {
            let body = Body::from_stream(futures_util::stream::pending::<
                Result<Vec<u8>, std::io::Error>,
            >());
            let req = Request::builder()
                .method("PUT")
                .uri(format!(
                    "/api/spaces/{list}/files/{}?item={}",
                    new_id(),
                    new_id()
                ))
                .header("host", "app.test")
                .header("x-forwarded-for", "198.18.0.1")
                .header("authorization", format!("Bearer {token}"))
                .body(body)
                .unwrap();
            tokio::spawn(w.app.clone().oneshot(req))
        };
        // More than the pool has connections, and more than each account may have running.
        let uploads: Vec<_> = (0..20)
            .flat_map(|_| [upload(&ann.token, anns), upload(&bob.token, bobs)])
            .collect();
        tokio::time::sleep(Duration::from_millis(500)).await;
        // Those over the limit wait: refused, the apps would give them up.
        assert!(uploads.iter().all(|u| !u.is_finished()), "refused at once");
        let path = format!("/api/spaces/{cats}/members");
        let answer = tokio::time::timeout(Duration::from_secs(5), w.get(&cat, &path)).await;
        for upload in uploads {
            upload.abort();
        }
        let answer = answer.expect("the uploads hold every database connection");
        assert_eq!(answer.status, StatusCode::OK, "{}", answer.body);
    }
);

with_db!(
    only_a_lists_owner_purges_its_own_record,
    async |url: String| {
        use ensydo_server::sync::push;
        use ensydo_types::protocol::{Purge, PushRecord, PushRequest};
        let w = world(&url);
        let (ann, bob) = (w.user("ann").await, w.user("bob").await);
        let list = w.list(&ann).await;
        let mut db = w.pool.get().await.unwrap();
        db.execute(
            "insert into space_members (space_id, user_id, role) values ($1, $2, 'editor')",
            &[&list, &bob.id],
        )
        .await
        .unwrap();
        let task = new_id();
        let record = |id: Uuid| PushRecord {
            space_id: list.to_string(),
            id: id.to_string(),
            key_id: format!("{list}:1"),
            ciphertext: vec![3, 1, 2],
            base_seq: 0,
            create_only: None,
            trashed: None,
            trashed_anew: None,
        };
        let request = |records: Vec<PushRecord>, purges: &[Uuid]| PushRequest {
            push_id: None,
            protocol: None,
            records,
            purges: purges
                .iter()
                .map(|id| Purge {
                    space_id: list.to_string(),
                    id: id.to_string(),
                    base_seq: None,
                })
                .collect(),
            delete_spaces: vec![],
        };
        let mut sent = async |user: Uuid, req: PushRequest| {
            push(&mut db, user, None, &req, &Default::default(), 100)
                .await
                .unwrap_or_else(|_| panic!("push"))
        };
        sent(ann.id, request(vec![record(list), record(task)], &[])).await;
        // The editor's purge takes the task; the list is refused, so their app fetches it again.
        let res = sent(bob.id, request(vec![], &[list, task])).await;
        let ids: Vec<_> = res.purged.iter().map(|p| p.id.clone()).collect();
        assert_eq!(ids, [task.to_string()]);
        assert_eq!(res.refused, Some(vec![list.to_string()]));
        let res = sent(ann.id, request(vec![], &[list])).await;
        assert_eq!(res.purged.len(), 1);
    }
);

with_db!(
    trashed_again_the_time_in_the_trash_starts_anew,
    async |url: String| {
        use ensydo_server::sync::push;
        use ensydo_types::protocol::{PushRecord, PushRequest};
        let w = world(&url);
        let (ann, bob) = (w.user("ann").await, w.user("bob").await);
        let list = w.list(&ann).await;
        let mut db = w.pool.get().await.unwrap();
        db.execute(
            "insert into space_members (space_id, user_id, role) values ($1, $2, 'editor')",
            &[&list, &bob.id],
        )
        .await
        .unwrap();
        let task = new_id();
        // Pushes both on top of `base`, then the days each has been in the trash.
        let mut sent = async |user: Uuid, base: [u64; 2], anew: Option<bool>| {
            let records = [list, task]
                .iter()
                .zip(base)
                .map(|(id, base_seq)| PushRecord {
                    space_id: list.to_string(),
                    id: id.to_string(),
                    key_id: format!("{list}:1"),
                    ciphertext: vec![3, 1, 2],
                    base_seq,
                    create_only: None,
                    trashed: Some(true),
                    trashed_anew: anew,
                })
                .collect();
            let req = PushRequest {
                push_id: None,
                protocol: None,
                records,
                purges: vec![],
                delete_spaces: vec![],
            };
            let res = push(&mut db, user, None, &req, &Default::default(), 100)
                .await
                .unwrap_or_else(|_| panic!("push"));
            let mut days = [0; 2];
            for (day, id) in days.iter_mut().zip([list, task]) {
                *day = db
                    .query_one(
                        "select extract(day from now() - trashed_at)::int from records where id = $1",
                        &[&id],
                    )
                    .await
                    .unwrap()
                    .get::<_, i32>(0);
            }
            // As if 29 days went by.
            db.execute(
                "update records set trashed_at = now() - interval '29 days' where space_id = $1",
                &[&list],
            )
            .await
            .unwrap();
            ([res.accepted[0].seq, res.accepted[1].seq], days)
        };
        let (seqs, days) = sent(ann.id, [0, 0], None).await;
        assert_eq!(days, [0, 0]);
        // Edited in the trash: since when it's there stays.
        let (seqs, days) = sent(ann.id, seqs, None).await;
        assert_eq!(days, [29, 29]);
        // The list's own is its owner's to move.
        let (seqs, days) = sent(bob.id, seqs, Some(true)).await;
        assert_eq!(days, [29, 0]);
        let (_, days) = sent(ann.id, seqs, Some(true)).await;
        assert_eq!(days, [0, 0]);
    }
);

with_db!(removing_someone_removes_their_agent, async |url: String| {
    let w = world(&url);
    let (ann, bob) = (w.user("ann").await, w.user("bob").await);
    let list = w.list(&ann).await;
    {
        let db = w.pool.get().await.unwrap();
        let agent: Uuid = db
            .query_one(
                "insert into users (owner_id) values ($1) returning id",
                &[&bob.id],
            )
            .await
            .unwrap()
            .get(0);
        for member in [bob.id, agent] {
            db.execute(
                "insert into space_members (space_id, user_id, role) values ($1, $2, 'editor')",
                &[&list, &member],
            )
            .await
            .unwrap();
        }
    }
    let path = format!("/api/spaces/{list}/members/{}", bob.id);
    let a = w.call(&ann, "DELETE", &path, None).await;
    assert_eq!(a.status, StatusCode::NO_CONTENT, "{}", a.body);
    assert_eq!(w.member_ids(&ann, list).await, [json!(ann.sid)]);
});

with_db!(
    a_withdrawn_group_invitation_can_t_be_accepted_meanwhile,
    async |url: String| {
        let w = world(&url);
        let (ann, bob) = (w.user("ann").await, w.user("bob").await);
        let group = new_id();
        let list = w.list(&ann).await;
        for (path, body) in [
            (
                "/api/groups".to_owned(),
                json!({ "id": group.to_string(), "sealed": NAME }),
            ),
            (
                format!("/api/spaces/{list}/groups"),
                json!({ "group": group.to_string() }),
            ),
            (
                format!("/api/groups/{group}/invites"),
                json!({ "to": bob.sid, "sealed": SEALED,
                        "shares": [{ "spaceId": list.to_string(), "sealed": SEALED }] }),
            ),
        ] {
            let a = w.call(&ann, "POST", &path, Some(body)).await;
            assert_eq!(a.status, StatusCode::NO_CONTENT, "{path}: {}", a.body);
        }
        let id = w.groups(&bob).await["invites"][0]["id"]
            .as_str()
            .unwrap()
            .to_owned();

        let mut db = w.pool.get().await.unwrap();
        // What the withdrawal does, holding the group's lock while bob accepts.
        let withdrawal = async {
            let tx = db.transaction().await.unwrap();
            tx.execute(
                "select 1 from groups where id = $1 for no key update",
                &[&group],
            )
            .await
            .unwrap();
            tokio::time::sleep(Duration::from_secs(1)).await;
            tx.execute(
                "delete from space_shares where group_invite_id in
                   (select id from group_invites where group_id = $1)",
                &[&group],
            )
            .await
            .unwrap();
            tx.execute("delete from group_invites where group_id = $1", &[&group])
                .await
                .unwrap();
            tx.commit().await.unwrap();
        };
        let path = format!("/api/groups/invites/{id}/accept");
        let accept = async {
            tokio::time::sleep(Duration::from_millis(300)).await;
            w.call(&bob, "POST", &path, None).await
        };
        let ((), a) = tokio::join!(withdrawal, accept);
        assert_eq!(a.status, StatusCode::NOT_FOUND, "{}", a.body);
        assert_eq!(w.groups(&bob).await["groups"], json!([]));
    }
);

// (cF2edxRv) Whoever hands a list on and goes leaves the new key they sent: nobody else could give
// it to the new owner. Everything else from them, and all that was for them, goes.
with_db!(
    a_former_owners_keys_stay_when_they_go,
    async |url: String| {
        for how in ["leaves", "is removed", "leaves the group"] {
            let w = world(&url);
            let (ann, bob) = (w.user("ann").await, w.user("bob").await);
            let (cy, dan) = (w.user("cy").await, w.user("dan").await);
            let list = w.list(&ann).await;
            let group = new_id();
            let db = w.pool.get().await.unwrap();
            for who in [&bob, &cy] {
                db.execute(
                    "insert into space_members (space_id, user_id, role) values ($1, $2, 'editor')",
                    &[&list, &who.id],
                )
                .await
                .unwrap();
            }
            drop(db);
            let shares = format!("/api/spaces/{list}/shares");
            let send = async |from: &User, to: &User, kind: &str| {
                let body = json!({ "to": to.sid, "kind": kind, "sealed": SEALED });
                let a = w.call(from, "POST", &shares, Some(body)).await;
                assert_eq!(a.status, StatusCode::NO_CONTENT, "{how}: {}", a.body);
            };
            send(&ann, &cy, "key").await;
            send(&ann, &bob, "key").await;
            send(&ann, &dan, "invite").await;
            assert_eq!(w.shares(&dan).await.len(), 1);
            let owner = json!({ "protocol": SYNC_PROTOCOL, "to": cy.sid });
            let a = w
                .call(
                    &ann,
                    "POST",
                    &format!("/api/spaces/{list}/owner"),
                    Some(owner),
                )
                .await;
            assert_eq!(a.status, StatusCode::NO_CONTENT, "{how}: {}", a.body);
            send(&cy, &ann, "key").await;
            assert_eq!(w.shares(&ann).await.len(), 1);

            let member = format!("/api/spaces/{list}/members/{}", ann.id);
            let (by, path) = match how {
                "leaves" => (&ann, member),
                "is removed" => (&cy, member),
                _ => {
                    let db = w.pool.get().await.unwrap();
                    db.batch_execute(&format!(
                        "insert into groups (id, owner_id) values ('{group}', '{cy}');
                         insert into group_members (group_id, user_id, sealed, sealed_by)
                           values ('{group}', '{cy}', 'A', '{cy}'), ('{group}', '{ann}', 'A', '{cy}');
                         insert into space_groups (space_id, group_id, added_by)
                           values ('{list}', '{group}', '{cy}');
                         update space_members set direct = false
                           where space_id = '{list}' and user_id = '{ann}';
                         insert into space_member_groups (space_id, user_id, group_id)
                           values ('{list}', '{ann}', '{group}')",
                        cy = cy.id,
                        ann = ann.id,
                    ))
                    .await
                    .unwrap();
                    (&ann, format!("/api/groups/{group}/members/{}", ann.id))
                }
            };
            let a = w.call(by, "DELETE", &path, None).await;
            assert_eq!(a.status, StatusCode::NO_CONTENT, "{how}: {}", a.body);
            assert_eq!(
                w.member_ids(&cy, list).await.len(),
                2,
                "{how}: Ann is out of the list"
            );
            assert!(w.rekey_at(list).await.is_some(), "{how}");
            for who in [&cy, &bob] {
                let waiting = w.shares(who).await;
                assert_eq!(waiting.len(), 1, "{how}");
                assert_eq!(waiting[0]["kind"], "key", "{how}");
                assert_eq!(waiting[0]["from"]["id"], json!(ann.sid), "{how}");
            }
            assert!(w.shares(&dan).await.is_empty(), "{how}");
            assert!(w.shares(&ann).await.is_empty(), "{how}");
            let db = w.pool.get().await.unwrap();
            let left: i64 = db
                .query_one(
                    "select count(*) from space_shares
                     where space_id = $1 and (to_user = $2 or kind = 'invite')",
                    &[&list, &ann.id],
                )
                .await
                .unwrap()
                .get(0);
            assert_eq!(left, 0, "{how}");
        }
    }
);

// (noykaVGa) Whoever sends an open invitation again keeps the group it was sent for.
with_db!(
    an_open_invitation_says_which_group_it_was_sent_for,
    async |url: String| {
        let w = world(&url);
        let (ann, bob, cy) = (w.user("ann").await, w.user("bob").await, w.user("cy").await);
        let (group, list) = (new_id(), w.list(&ann).await);
        let db = w.pool.get().await.unwrap();
        db.batch_execute(&format!(
            "insert into groups (id, owner_id) values ('{group}', '{ann}');
             insert into group_members (group_id, user_id, sealed, sealed_by)
               values ('{group}', '{ann}', 'A', '{ann}'), ('{group}', '{bob}', 'A', '{ann}');
             insert into space_groups (space_id, group_id, added_by)
               values ('{list}', '{group}', '{ann}')",
            ann = ann.id,
            bob = bob.id,
        ))
        .await
        .unwrap();
        let group = json!(group.to_string());
        let path = format!("/api/spaces/{list}/shares");
        for (to, group) in [(&bob, Some(&group)), (&cy, None)] {
            let mut body = json!({ "to": to.sid, "kind": "invite", "sealed": SEALED });
            if let Some(group) = group {
                body["group"] = group.clone();
            }
            let a = w.call(&ann, "POST", &path, Some(body)).await;
            assert_eq!(a.status, StatusCode::NO_CONTENT, "{}", a.body);
        }
        let invited = w.members(&ann, list).await["invited"].clone();
        assert_eq!(invited[0]["id"], json!(bob.sid));
        assert_eq!(invited[0]["groups"], json!([group]));
        assert_eq!(invited[1]["id"], json!(cy.sid));
        assert!(invited[1].get("groups").is_none());
    }
);

with_db!(
    someone_leaving_a_group_leaves_a_list_they_are_just_joining,
    async |url: String| {
        let w = world_on(&url, db::connect(&url).unwrap());
        let (ann, bob) = (w.user("ann").await, w.user("bob").await);
        let (group, share) = (new_id(), new_id());
        let list = w.list(&ann).await;
        let mut db = w.pool.get().await.unwrap();
        db.batch_execute(&format!(
            "insert into groups (id, owner_id) values ('{group}', '{ann}');
             insert into group_members (group_id, user_id, sealed, sealed_by)
               values ('{group}', '{ann}', 'A', '{ann}'), ('{group}', '{bob}', 'A', '{ann}');
             insert into space_groups (space_id, group_id, added_by)
               values ('{list}', '{group}', '{ann}');
             insert into space_shares (id, space_id, from_user, to_user, kind, sealed, group_id)
               values ('{share}', '{list}', '{ann}', '{bob}', 'invite', 'A', '{group}');
             insert into pending_shares (space_id, from_user, email_enc, email_hmac, via, expires_at)
               select '{list}', '{ann}', email_enc, email_hmac, 'email', now() + interval '1 day'
               from users where id = '{bob}'",
            ann = ann.id,
            bob = bob.id,
        ))
        .await
        .unwrap();
        // Bob's Accept waits at its last step: a row it deletes is locked here.
        let held = db.transaction().await.unwrap();
        held.execute("select 1 from pending_shares for update", &[])
            .await
            .unwrap();
        let path = format!("/api/shares/{share}/accept");
        let accept = w.call(&bob, "POST", &path, Some(json!({})));
        let path = format!("/api/groups/{group}/members/{}", bob.id);
        let leave = async {
            tokio::time::sleep(Duration::from_millis(300)).await;
            w.call(&ann, "DELETE", &path, Some(json!({}))).await
        };
        let release = async {
            tokio::time::sleep(Duration::from_millis(1000)).await;
            held.commit().await.unwrap();
        };
        let (accepted, left, ()) = tokio::join!(accept, leave, release);
        assert_eq!(accepted.status, StatusCode::NO_CONTENT, "{}", accepted.body);
        assert_eq!(left.status, StatusCode::NO_CONTENT, "{}", left.body);
        assert_eq!(w.member_ids(&ann, list).await, [json!(ann.sid)]);
    }
);

with_db!(
    declining_a_list_waits_for_its_row_first,
    async |url: String| {
        let w = world_on(&url, db::connect(&url).unwrap());
        let (ann, bob) = (w.user("ann").await, w.user("bob").await);
        let share = new_id();
        let list = w.list(&ann).await;
        let mut db = w.pool.get().await.unwrap();
        db.batch_execute(&format!(
            "insert into space_shares (id, space_id, from_user, to_user, kind, sealed)
         values ('{share}', '{list}', '{ann}', '{bob}', 'invite', 'A')",
            ann = ann.id,
            bob = bob.id,
        ))
        .await
        .unwrap();
        // Someone else changes the list's members: its row first, then its invitations.
        let held = db.transaction().await.unwrap();
        held.execute("select 1 from spaces where id = $1 for update", &[&list])
            .await
            .unwrap();
        let path = format!("/api/shares/{share}");
        let decline = w.call(&bob, "DELETE", &path, None);
        let change = async {
            tokio::time::sleep(Duration::from_millis(300)).await;
            let free = held
                .execute(
                    "select 1 from space_shares where id = $1 for update nowait",
                    &[&share],
                )
                .await;
            held.commit().await.ok();
            free
        };
        let (declined, free) = tokio::join!(decline, change);
        assert_eq!(free.unwrap(), 1);
        assert_eq!(declined.status, StatusCode::NO_CONTENT, "{}", declined.body);
    }
);

with_db!(a_viewer_s_agent_only_reads_too, async |url: String| {
    let w = world(&url);
    let (ann, bob) = (w.user("ann").await, w.user("bob").await);
    let list = w.list(&ann).await;
    let db = w.pool.get().await.unwrap();
    let agent: Uuid = db
        .query_one(
            "insert into users (owner_id) values ($1) returning id",
            &[&bob.id],
        )
        .await
        .unwrap()
        .get(0);
    for member in [bob.id, agent] {
        db.execute(
            "insert into space_members (space_id, user_id, role) values ($1, $2, 'editor')",
            &[&list, &member],
        )
        .await
        .unwrap();
    }
    let path = format!("/api/spaces/{list}/members/{}", bob.id);
    let a = w
        .call(&ann, "PUT", &path, Some(json!({ "role": "viewer" })))
        .await;
    assert_eq!(a.status, StatusCode::NO_CONTENT, "{}", a.body);
    let role: String = db
        .query_one(
            "select role from space_members where space_id = $1 and user_id = $2",
            &[&list, &agent],
        )
        .await
        .unwrap()
        .get(0);
    assert_eq!(role, "viewer");
});

with_db!(
    a_role_set_before_joining_through_a_group_stays,
    async |url: String| {
        let w = world(&url);
        let (ann, bob) = (w.user("ann").await, w.user("bob").await);
        let (group, list) = (new_id(), w.list(&ann).await);
        let send = async |who: &User, method: &str, path: String, body: Option<Value>| {
            let a = w.call(who, method, &path, body).await;
            assert_eq!(a.status, StatusCode::NO_CONTENT, "{path}: {}", a.body);
        };
        let new = json!({ "id": group.to_string(), "sealed": NAME });
        send(&ann, "POST", "/api/groups".into(), Some(new)).await;
        let link = json!({ "group": group.to_string() });
        send(
            &ann,
            "POST",
            format!("/api/spaces/{list}/groups"),
            Some(link),
        )
        .await;
        let invite = json!({ "to": bob.sid, "sealed": SEALED,
            "shares": [{ "spaceId": list.to_string(), "sealed": SEALED }] });
        send(
            &ann,
            "POST",
            format!("/api/groups/{group}/invites"),
            Some(invite),
        )
        .await;
        let role = json!({ "role": "viewer" });
        let member = format!("/api/spaces/{list}/members/{}", bob.sid);
        send(&ann, "PUT", member, Some(role)).await;
        let id = w.groups(&bob).await["invites"][0]["id"]
            .as_str()
            .unwrap()
            .to_owned();
        send(
            &bob,
            "POST",
            format!("/api/groups/invites/{id}/accept"),
            None,
        )
        .await;
        let db = w.pool.get().await.unwrap();
        let role: String = db
            .query_one(
                "select role from space_members where space_id = $1 and user_id = $2",
                &[&list, &bob.id],
            )
            .await
            .unwrap()
            .get(0);
        assert_eq!(role, "viewer");
    }
);

// The server refuses a handover told with an older key than the newest the owner sent (CmUuvtst).
with_db!(
    a_handover_with_an_old_key_is_refused,
    async |url: String| {
        let w = world(&url);
        let (ann, bob, cy) = (w.user("ann").await, w.user("bob").await, w.user("cy").await);
        let db = w.pool.get().await.unwrap();
        let list = w.list(&ann).await;
        for user in [&bob, &cy] {
            db.execute(
                "insert into space_members (space_id, user_id, role) values ($1, $2, 'editor')",
                &[&list, &user.id],
            )
            .await
            .unwrap();
        }
        let known = async || -> Option<i64> {
            db.query_one("select key_version from spaces where id = $1", &[&list])
                .await
                .unwrap()
                .get(0)
        };
        let owner = async || -> Uuid {
            db.query_one(
                "select user_id from space_members where space_id = $1 and role = 'owner'",
                &[&list],
            )
            .await
            .unwrap()
            .get(0)
        };
        let send = async |from: &User, to: &User, kind: &str, version: Value| {
            let mut body = json!({ "to": to.sid, "kind": kind, "sealed": SEALED });
            if !version.is_null() {
                body["version"] = version;
            }
            let path = format!("/api/spaces/{list}/shares");
            w.call(from, "POST", &path, Some(body)).await.status
        };
        let hand = async |from: &User, to: &User, version: Value| {
            let mut body = json!({ "to": to.sid });
            if !version.is_null() {
                body["version"] = version;
            }
            w.call(
                from,
                "POST",
                &format!("/api/spaces/{list}/owner"),
                Some(body),
            )
            .await
        };
        let ok = StatusCode::NO_CONTENT;

        // Apps from before don't say, and nothing is held against anyone.
        assert_eq!(send(&ann, &bob, "key", Value::Null).await, ok);
        assert_eq!(known().await, None);
        // The newest counts, whatever comes after it.
        for (version, then) in [(4, 4), (7, 7), (5, 7)] {
            assert_eq!(send(&ann, &bob, "key", json!(version)).await, ok);
            assert_eq!(known().await, Some(then));
        }
        assert_eq!(send(&ann, &cy, "key", Value::Null).await, ok);
        assert_eq!(known().await, Some(7));

        // Only the owner's key shares say it, and only a whole number JSON can name.
        assert_eq!(
            send(&bob, &cy, "key", json!(99)).await,
            StatusCode::FORBIDDEN
        );
        let dan = w.user("dan").await;
        for from in [&ann, &bob] {
            assert_eq!(
                send(from, &dan, "invite", json!(99)).await,
                StatusCode::BAD_REQUEST
            );
        }
        for bad in [
            json!(0),
            json!(-1),
            json!(1.5),
            json!(9_007_199_254_740_992_i64),
            json!(1e300),
            json!("7"),
        ] {
            let status = send(&ann, &bob, "key", bad.clone()).await;
            assert_eq!(status, StatusCode::BAD_REQUEST, "{bad}");
            let a = hand(&ann, &bob, bad.clone()).await;
            assert_eq!(a.status, StatusCode::BAD_REQUEST, "{bad} {}", a.body);
        }
        assert_eq!(known().await, Some(7));

        let a = hand(&ann, &bob, json!(6)).await;
        assert_eq!(
            (a.status, a.body.as_str()),
            (StatusCode::CONFLICT, r#"{"error":"newer_key"}"#)
        );
        assert_eq!((owner().await, known().await), (ann.id, Some(7)));
        // Asking first says nothing of keys, and forgets nothing.
        let a = w
            .get(&ann, &format!("/api/spaces/{list}/owner?to={}", bob.sid))
            .await;
        assert_eq!((a.status, known().await), (ok, Some(7)), "{}", a.body);

        // The same is fine; the number was the last owner's word and goes with them.
        let a = hand(&ann, &bob, json!(7)).await;
        assert_eq!(a.status, ok, "{}", a.body);
        assert_eq!((owner().await, known().await), (bob.id, None));
        let a = hand(&bob, &cy, json!(1)).await;
        assert_eq!(a.status, ok, "{}", a.body);

        // Apps from before hand on as ever.
        assert_eq!(send(&cy, &ann, "key", json!(9)).await, ok);
        let a = hand(&cy, &ann, Value::Null).await;
        assert_eq!(a.status, ok, "{}", a.body);
        assert_eq!((owner().await, known().await), (ann.id, None));
    }
);

with_db!(a_full_account_is_not_handed_a_list, async |url: String| {
    let w = world(&url);
    let (ann, bob) = (w.user("ann").await, w.user("bob").await);
    let db = w.pool.get().await.unwrap();
    let (list, big) = (w.list(&ann).await, w.list(&bob).await);
    db.execute(
        "insert into space_members (space_id, user_id, role) values ($1, $2, 'editor')",
        &[&list, &bob.id],
    )
    .await
    .unwrap();
    let holds = async |space: Uuid, [records, bytes, markers]: [u64; 3]| {
        let [records, bytes, markers] =
            [records, bytes, markers].map(|n| i64::try_from(n).unwrap());
        db.execute(
            "insert into space_usage (space_id, records, bytes, markers) values ($1, $2, $3, $4)
             on conflict (space_id) do update
               set records = $2, bytes = $3, markers = $4",
            &[&space, &records, &bytes, &markers],
        )
        .await
        .unwrap();
    };
    let role = async |user: &User| -> String {
        db.query_one(
            "select role from space_members where space_id = $1 and user_id = $2",
            &[&list, &user.id],
        )
        .await
        .unwrap()
        .get(0)
    };
    let path = format!("/api/spaces/{list}/owner");
    let check = async || w.get(&ann, &format!("{path}?to={}", bob.sid)).await;
    let hand = async || {
        let to = json!({ "to": bob.sid });
        w.call(&ann, "POST", &path, Some(to)).await
    };
    let refused = async |why: &str| {
        for a in [check().await, hand().await] {
            assert_eq!(
                (a.status, a.body.as_str()),
                (StatusCode::PAYLOAD_TOO_LARGE, r#"{"error":"no_room"}"#),
                "{why}"
            );
        }
        // Nothing changed.
        assert_eq!(role(&ann).await, "owner", "{why}");
        assert_eq!(role(&bob).await, "editor", "{why}");
    };

    holds(list, [10, 1000, 5]).await;
    holds(big, [limits::RECORDS - 10, 0, 0]).await;
    refused("records").await;
    holds(big, [0, limits::RECORD_BYTES - 1000, 0]).await;
    refused("bytes").await;
    holds(big, [0, 0, limits::MARKERS - 5]).await;
    refused("markers").await;
    // Full already: nothing new in the list would sync, whatever it brings itself.
    holds(list, [0, 0, 0]).await;
    holds(big, [0, 0, limits::MARKERS]).await;
    refused("an empty list").await;
    holds(list, [10, 1000, 5]).await;

    // Files: the server's quota for their owner.
    holds(big, [1, 1, 0]).await;
    let quota = i64::try_from(w.state.files.as_ref().unwrap().cfg.quota_bytes).unwrap();
    for (space, size) in [(big, quota - 10), (list, 11)] {
        db.execute(
            "insert into files (space_id, id, item_id, size) values ($1, $2, $3, $4)",
            &[&space, &new_id(), &new_id(), &size],
        )
        .await
        .unwrap();
    }
    refused("files").await;
    db.execute("delete from files where space_id = $1", &[&list])
        .await
        .unwrap();

    // One more list than an account may own.
    let more = i64::try_from(limits::LISTS).unwrap() - 1;
    db.execute(
        "with made as (insert into spaces (id, kind)
           select gen_random_uuid(), 'list' from generate_series(1, $1::bigint) returning id)
         insert into space_members (space_id, user_id, role) select id, $2, 'owner' from made",
        &[&more, &bob.id],
    )
    .await
    .unwrap();
    refused("lists").await;
    db.execute(
        "delete from spaces where id in (select space_id from space_members
           where user_id = $1 and role = 'owner' and space_id <> $2) and kind = 'list'",
        &[&bob.id, &big],
    )
    .await
    .unwrap();

    // The check says what the handover would, to the owner alone.
    let a = w.get(&bob, &format!("{path}?to={}", ann.sid)).await;
    assert_eq!(a.status, StatusCode::FORBIDDEN, "{}", a.body);
    let a = w.get(&ann, &format!("{path}?to=x")).await;
    assert_eq!(a.status, StatusCode::BAD_REQUEST, "{}", a.body);

    // Only what he owns counts: not the full list he's an editor in, nor his profile or a list
    // he deleted. With this one he has as many as one may.
    db.execute(
        "with made as (insert into spaces (id, kind, deleted_at)
           select gen_random_uuid(), case when n = 1 then 'profile' else 'list' end,
             case when n = 2 then now() end from generate_series(1, $1::bigint) n returning id)
         insert into space_members (space_id, user_id, role) select id, $2, 'owner' from made",
        &[&(more + 1), &bob.id],
    )
    .await
    .unwrap();
    let anns = w.list(&ann).await;
    db.execute(
        "insert into space_members (space_id, user_id, role) values ($1, $2, 'editor')",
        &[&anns, &bob.id],
    )
    .await
    .unwrap();
    holds(
        anns,
        [limits::RECORDS, limits::RECORD_BYTES, limits::MARKERS],
    )
    .await;

    // What leaves room for one more goes, and asking alone changes nothing. (Files over the quota are no
    // reason against a list without any.)
    holds(
        big,
        [
            limits::RECORDS - 11,
            limits::RECORD_BYTES - 1001,
            limits::MARKERS - 6,
        ],
    )
    .await;
    db.execute(
        "update files set size = $1 where id::text not like 'b0b0b0b0%'",
        &[&(quota + 1)],
    )
    .await
    .unwrap();
    let a = check().await;
    assert_eq!(a.status, StatusCode::NO_CONTENT, "{}", a.body);
    assert_eq!(role(&ann).await, "owner");
    let a = hand().await;
    assert_eq!(a.status, StatusCode::NO_CONTENT, "{}", a.body);
    assert_eq!(role(&bob).await, "owner");
    assert_eq!(role(&ann).await, "editor");
});

/// Groups with their people, for the tests of who keeps which list.
impl World {
    /// Does a request that must succeed.
    async fn ok(&self, user: &User, method: &str, path: &str, body: Option<Value>) {
        let a = self.call(user, method, path, body).await;
        assert_eq!(
            a.status,
            StatusCode::NO_CONTENT,
            "{method} {path}: {}",
            a.body
        );
    }

    async fn group(&self, owner: &User, people: &[&User]) -> Uuid {
        let id = new_id();
        let new = json!({ "id": id.to_string(), "sealed": NAME });
        self.ok(owner, "POST", "/api/groups", Some(new)).await;
        for p in people {
            self.invite_to_group(owner, id, p, &[]).await;
            self.join_group(p, id).await;
        }
        id
    }

    async fn invite_to_group(&self, by: &User, group: Uuid, to: &User, lists: &[Uuid]) {
        let shares: Vec<_> = lists
            .iter()
            .map(|l| json!({ "spaceId": l.to_string(), "sealed": SEALED }))
            .collect();
        let invite = json!({ "to": to.sid, "sealed": SEALED, "shares": shares });
        let path = format!("/api/groups/{group}/invites");
        self.ok(by, "POST", &path, Some(invite)).await;
    }

    async fn join_group(&self, user: &User, group: Uuid) {
        let mine = self.groups(user).await;
        let invites = mine["invites"].as_array().unwrap();
        let of = |i: &&Value| i["groupId"] == json!(group.to_string());
        let id = invites.iter().find(of).unwrap()["id"].as_str().unwrap();
        let path = format!("/api/groups/invites/{id}/accept");
        self.ok(user, "POST", &path, None).await;
    }

    /// Shares a list with a group, whose `people` get in at once.
    async fn share_with_group(&self, by: &User, list: Uuid, group: Uuid, people: &[&User]) {
        let body = json!({ "group": group.to_string() });
        let path = format!("/api/spaces/{list}/groups");
        self.ok(by, "POST", &path, Some(body)).await;
        for p in people {
            self.invite(by, list, p, Some(group)).await;
            self.join(p, list).await;
        }
    }

    async fn invite(&self, by: &User, list: Uuid, to: &User, group: Option<Uuid>) {
        let mut share = json!({ "to": to.sid, "kind": "invite", "sealed": SEALED });
        if let Some(g) = group {
            share["group"] = json!(g.to_string());
        }
        let path = format!("/api/spaces/{list}/shares");
        self.ok(by, "POST", &path, Some(share)).await;
    }

    async fn join(&self, user: &User, list: Uuid) {
        let shares = self.shares(user).await;
        let of = |s: &&Value| s["spaceId"] == json!(list.to_string()) && s["kind"] == "invite";
        let id = shares.iter().find(of).unwrap()["id"].as_str().unwrap();
        self.ok(user, "POST", &format!("/api/shares/{id}/accept"), None)
            .await;
    }

    /// Who is in a list, in the order of `all`.
    async fn who(&self, list: Uuid, owner: &User, all: &[&User]) -> Vec<String> {
        let ids = self.member_ids(owner, list).await;
        let name = |u: &&&User| ids.contains(&json!(u.sid));
        all.iter()
            .filter(name)
            .map(|u| u.email.split('-').next().unwrap().to_owned())
            .collect()
    }

    /// The people a group's member is told are missing in a list.
    async fn missing(&self, user: &User, group: Uuid, list: Uuid) -> Vec<Value> {
        let all = self.groups(user).await;
        let find = |v: &Value, id: Uuid| {
            let v = v.as_array().unwrap();
            v.iter().find(|x| x["id"] == json!(id.to_string())).cloned()
        };
        let list = find(&find(&all["groups"], group).unwrap()["spaces"], list).unwrap();
        list["missing"].as_array().unwrap().clone()
    }

    async fn no_new_keys_needed(&self) {
        let db = self.pool.get().await.unwrap();
        db.execute(
            "update spaces set rekey_at = null where rekey_at is not null",
            &[],
        )
        .await
        .unwrap();
    }
}

/// Ann's two lists are shared with two groups; Bob is only in the first group, Cy in both, and Dan
/// was added to the first list on his own too.
struct TwoGroups {
    people: [User; 4],
    home: Uuid,
    work: Uuid,
    trip: Uuid,
    shop: Uuid,
}

async fn two_groups(w: &World) -> TwoGroups {
    let (ann, bob) = (w.user("ann").await, w.user("bob").await);
    let (cy, dan) = (w.user("cy").await, w.user("dan").await);
    let home = w.group(&ann, &[&bob, &cy, &dan]).await;
    let work = w.group(&ann, &[&cy]).await;
    let (trip, shop) = (w.list(&ann).await, w.list(&ann).await);
    w.invite(&ann, trip, &dan, None).await;
    w.join(&dan, trip).await;
    w.share_with_group(&ann, trip, home, &[&bob, &cy]).await;
    w.share_with_group(&ann, trip, work, &[]).await;
    w.share_with_group(&ann, shop, home, &[&bob, &cy, &dan])
        .await;
    w.no_new_keys_needed().await;
    TwoGroups {
        people: [ann, bob, cy, dan],
        home,
        work,
        trip,
        shop,
    }
}

with_db!(
    unsharing_a_list_from_a_group_takes_out_only_who_has_no_other_reason_to_be_in_it,
    async |url: String| {
        let w = world(&url);
        let t = two_groups(&w).await;
        let [ann, bob, cy, dan] = &t.people;
        let all = [ann, bob, cy, dan];
        let (eve, fay) = (w.user("eve").await, w.user("fay").await);
        // Eve is invited to the group and with it to both lists, Fay to the first list by hand.
        w.invite_to_group(ann, t.home, &eve, &[t.trip, t.shop])
            .await;
        w.invite(ann, t.trip, &fay, None).await;
        // Bob invited Gus to that list, and is himself invited to another one.
        let gus = w.user("gus").await;
        w.invite(bob, t.trip, &gus, None).await;
        let solo = w.list(ann).await;
        w.invite(ann, solo, bob, None).await;

        let path = format!("/api/spaces/{}/groups/{}", t.trip, t.home);
        w.ok(ann, "DELETE", &path, None).await;
        assert_eq!(w.who(t.trip, ann, &all).await, ["ann", "cy", "dan"]);
        assert_eq!(w.who(t.shop, ann, &all).await, ["ann", "bob", "cy", "dan"]);
        // Bob held the first list's key, so it needs a new one; the other list doesn't.
        assert!(w.rekey_at(t.trip).await.is_some());
        assert!(w.rekey_at(t.shop).await.is_none());
        let eves = w.groups(&eve).await["invites"][0]["shares"].clone();
        let lists: Vec<_> = eves.as_array().unwrap().iter().collect();
        assert_eq!(lists.len(), 1, "{eves}");
        assert_eq!(lists[0]["spaceId"], json!(t.shop.to_string()));
        assert_eq!(w.shares(&fay).await.len(), 1);
        // Who is out invites nobody any more, but what he was sent himself stays.
        let invited = w.members(ann, t.trip).await["invited"].clone();
        let invited: Vec<_> = invited
            .as_array()
            .unwrap()
            .iter()
            .map(|i| &i["id"])
            .collect();
        assert_eq!(invited, [&json!(fay.sid)]);
        assert_eq!(w.shares(bob).await.len(), 1);
        // The other group still has it.
        assert!(w.missing(ann, t.work, t.trip).await.is_empty());

        // Bob is in the other list for the group alone, still: with the group he loses it.
        let out = format!("/api/groups/{}/members/{}", t.home, bob.id);
        w.ok(ann, "DELETE", &out, None).await;
        assert_eq!(w.who(t.shop, ann, &all).await, ["ann", "cy", "dan"]);
    }
);

with_db!(
    leaving_a_group_takes_only_what_came_with_it,
    async |url: String| {
        let w = world(&url);
        let t = two_groups(&w).await;
        let [ann, bob, cy, dan] = &t.people;
        let all = [ann, bob, cy, dan];
        // Bob shares a list of his own with the group.
        let bobs = w.list(bob).await;
        w.share_with_group(bob, bobs, t.home, &[ann, cy]).await;

        let out = |u: &User| format!("/api/groups/{}/members/{}", t.home, u.id);
        w.ok(cy, "DELETE", &out(cy), None).await;
        assert_eq!(w.who(t.trip, ann, &all).await, ["ann", "bob", "cy", "dan"]);
        assert_eq!(w.who(t.shop, ann, &all).await, ["ann", "bob", "dan"]);
        assert_eq!(w.who(bobs, bob, &all).await, ["ann", "bob"]);
        assert!(w.rekey_at(t.trip).await.is_none());
        assert!(w.rekey_at(t.shop).await.is_some());

        w.ok(ann, "DELETE", &out(dan), None).await;
        assert_eq!(w.who(t.trip, ann, &all).await, ["ann", "bob", "cy", "dan"]);
        assert_eq!(w.who(t.shop, ann, &all).await, ["ann", "bob"]);

        // Bob takes his own list along: it stays his, and the group no longer has it.
        w.ok(bob, "DELETE", &out(bob), None).await;
        assert_eq!(w.who(bobs, bob, &all).await, ["bob"]);
        assert_eq!(w.who(t.trip, ann, &all).await, ["ann", "cy", "dan"]);
        assert_eq!(w.who(t.shop, ann, &all).await, ["ann"]);
        let groups = w.groups(ann).await;
        let lists = |i: usize| groups["groups"][i]["spaces"].as_array().unwrap().len();
        assert_eq!((lists(0), lists(1)), (2, 1), "{groups}");
        // The other group is as it was.
        assert_eq!(groups["groups"][1]["members"].as_array().unwrap().len(), 2);
    }
);

with_db!(
    a_group_says_who_of_it_is_missing_in_a_list,
    async |url: String| {
        let w = world(&url);
        let (ann, bob) = (w.user("ann").await, w.user("bob").await);
        let (cy, dan) = (w.user("cy").await, w.user("dan").await);
        let home = w.group(&ann, &[&bob, &cy, &dan]).await;
        let work = w.group(&ann, &[&cy, &dan]).await;
        let (trip, shop) = (w.list(&ann).await, w.list(&ann).await);
        w.share_with_group(&ann, trip, home, &[]).await;
        w.share_with_group(&ann, shop, home, &[]).await;
        w.share_with_group(&ann, shop, work, &[]).await;
        let ids = |of: &[&User]| {
            let mut ids: Vec<_> = of.iter().map(|u| u.id).collect();
            ids.sort();
            ids.iter().map(|i| json!(i.to_string())).collect::<Vec<_>>()
        };
        assert_eq!(w.missing(&ann, home, trip).await, ids(&[&bob, &cy, &dan]));
        // Whoever isn't in the list isn't told that it's shared with the group.
        let bobs = w.groups(&bob).await;
        assert_eq!(bobs["groups"][0]["spaces"], json!([]), "{bobs}");

        // Invited, joined, or left again: not asked again, for that list.
        w.invite(&ann, trip, &bob, Some(home)).await;
        assert_eq!(w.missing(&ann, home, trip).await, ids(&[&cy, &dan]));
        assert_eq!(w.missing(&ann, home, shop).await, ids(&[&bob, &cy, &dan]));
        w.join(&bob, trip).await;
        assert_eq!(w.missing(&ann, home, trip).await, ids(&[&cy, &dan]));
        assert_eq!(w.missing(&ann, home, shop).await, ids(&[&bob, &cy, &dan]));
        w.invite(&ann, trip, &cy, Some(home)).await;
        w.join(&cy, trip).await;
        let out = format!("/api/spaces/{trip}/members/{}", cy.id);
        w.ok(&cy, "DELETE", &out, None).await;
        assert_eq!(w.missing(&ann, home, trip).await, ids(&[&dan]));
        assert_eq!(w.missing(&ann, home, shop).await, ids(&[&bob, &cy, &dan]));
        assert_eq!(w.missing(&ann, work, shop).await, ids(&[&cy, &dan]));

        // Asked again once the list is unshared from the group and shared with it anew.
        let link = format!("/api/spaces/{shop}/groups/{home}");
        w.invite(&ann, shop, &cy, Some(home)).await;
        w.join(&cy, shop).await;
        let out = format!("/api/spaces/{shop}/members/{}", cy.id);
        w.ok(&cy, "DELETE", &out, None).await;
        assert_eq!(w.missing(&ann, home, shop).await, ids(&[&bob, &dan]));
        w.ok(&ann, "DELETE", &link, None).await;
        w.share_with_group(&ann, shop, home, &[]).await;
        assert_eq!(w.missing(&ann, home, shop).await, ids(&[&bob, &cy, &dan]));
        assert_eq!(w.missing(&ann, work, shop).await, ids(&[&dan]));
        assert_eq!(w.missing(&ann, home, trip).await, ids(&[&dan]));

        // A deleted list is gone from the group for everyone.
        let db = w.pool.get().await.unwrap();
        db.execute(
            "update spaces set deleted_at = now() where id = $1",
            &[&trip],
        )
        .await
        .unwrap();
        let anns = w.groups(&ann).await["groups"][0]["spaces"].clone();
        assert_eq!(anns.as_array().unwrap().len(), 1, "{anns}");
    }
);

with_db!(
    a_group_invitation_is_only_for_who_it_was_sent_to,
    async |url: String| {
        let w = world(&url);
        let (ann, bob) = (w.user("ann").await, w.user("bob").await);
        let (cy, dan) = (w.user("cy").await, w.user("dan").await);
        let home = w.group(&ann, &[&dan]).await;
        let trip = w.list(&ann).await;
        w.share_with_group(&ann, trip, home, &[]).await;
        w.invite_to_group(&ann, home, &bob, &[trip]).await;
        w.invite_to_group(&ann, home, &cy, &[trip]).await;

        // Neither Cy (invited too) nor Dan (in the group) can take or decline Bob's.
        let bobs = w.groups(&bob).await["invites"][0]["id"]
            .as_str()
            .unwrap()
            .to_owned();
        let bobs = format!("/api/groups/invites/{bobs}");
        for other in [&cy, &dan] {
            let a = w.call(other, "POST", &format!("{bobs}/accept"), None).await;
            assert_eq!(a.status, StatusCode::NOT_FOUND, "{}", a.body);
            let a = w.call(other, "DELETE", &bobs, None).await;
            assert_eq!(a.status, StatusCode::NOT_FOUND, "{}", a.body);
        }
        // Each sees their own; the rest of the group only who's in it.
        assert_eq!(w.groups(&cy).await["invites"].as_array().unwrap().len(), 1);
        assert_eq!(w.groups(&dan).await["groups"][0]["invited"], json!([]));

        // Bob joining leaves Cy's invitation open, with the list in it.
        w.join_group(&bob, home).await;
        assert_eq!(w.member_ids(&ann, trip).await.len(), 2);
        let cys = w.groups(&cy).await["invites"].clone();
        assert_eq!(cys[0]["shares"].as_array().unwrap().len(), 1, "{cys}");
        // Cy declining changes nothing for Bob, but the list needs a new key.
        w.no_new_keys_needed().await;
        let id = cys[0]["id"].as_str().unwrap();
        w.ok(&cy, "DELETE", &format!("/api/groups/invites/{id}"), None)
            .await;
        assert_eq!(w.member_ids(&ann, trip).await.len(), 2);
        assert!(w.rekey_at(trip).await.is_some());

        // Only its owner invites to the group, hands it on or renames it for its members.
        let dans = format!("/api/groups/{home}");
        let invite = json!({ "to": cy.sid, "sealed": SEALED, "shares": [] });
        let a = w
            .call(&dan, "POST", &format!("{dans}/invites"), Some(invite))
            .await;
        assert_eq!(a.status, StatusCode::FORBIDDEN, "{}", a.body);
        let to = Some(json!({ "to": dan.sid }));
        let a = w.call(&dan, "POST", &format!("{dans}/owner"), to).await;
        assert_eq!(a.status, StatusCode::FORBIDDEN, "{}", a.body);
        // And a member takes nobody else out.
        let a = w
            .call(&dan, "DELETE", &format!("{dans}/members/{}", bob.id), None)
            .await;
        assert_eq!(a.status, StatusCode::FORBIDDEN, "{}", a.body);
        let name = json!({ "names": [{ "user": bob.sid, "sealed": "AmI=" }] });
        w.ok(&ann, "PUT", &format!("{dans}/names"), Some(name))
            .await;
        assert_eq!(w.groups(&bob).await["groups"][0]["sealed"], "AmI=");
        assert_eq!(w.groups(&dan).await["groups"][0]["sealed"], SEALED);
    }
);

/// Three people's lists, everyone in most of them, with invitations, keys and agents: what a
/// change to one list or person must leave alone.
struct Street {
    trip: Uuid,
    shop: Uuid,
    den: Uuid,
    bot: Uuid,
    names: Vec<(Uuid, String)>,
}

impl Street {
    /// Ann owns `trip` and `shop`, Bob owns `den`; the two and Cy are in all three, Bob's and
    /// Cy's agents too. Eve and Fay are invited everywhere, Gus only to `shop`.
    async fn new(w: &World, people: [&User; 6]) -> Street {
        let [ann, bob, cy, eve, fay, gus] = people.map(|u| u.id);
        let db = w.pool.get().await.unwrap();
        let [trip, shop, den, bot, cybot] = std::array::from_fn(|_| new_id());
        let mut names: Vec<_> = people
            .iter()
            .map(|u| (u.id, u.email.split('-').next().unwrap().to_owned()))
            .collect();
        for (id, name) in [
            (trip, "trip"),
            (shop, "shop"),
            (den, "den"),
            (bot, "bot"),
            (cybot, "cybot"),
        ] {
            names.push((id, name.to_owned()));
        }
        // (Who has had their keys for long enough to be sent the ones from yesterday.)
        let mut sql = format!(
            "insert into users (id, owner_id) values ('{bot}', '{bob}'), ('{cybot}', '{cy}');
             update user_keys set kem_at = now() - interval '2 days'
               where user_id in ('{ann}', '{bob}', '{cy}');"
        );
        for (list, owner) in [(trip, ann), (shop, ann), (den, bob)] {
            sql += &format!(
                "insert into spaces (id, kind, key_version) values ('{list}', 'list', 3);"
            );
            for user in [ann, bob, cy, bot, cybot] {
                let role = if user == owner { "owner" } else { "editor" };
                sql += &format!(
                    "insert into space_members (space_id, user_id, role)
                       values ('{list}', '{user}', '{role}');"
                );
            }
            // Fay's invitation to `trip` is Cy's.
            let of_fay = if list == trip { cy } else { bob };
            for (from, to) in [(bob, eve), (of_fay, fay)] {
                sql += &format!(
                    "insert into space_shares (space_id, from_user, to_user, kind, sealed)
                       values ('{list}', '{from}', '{to}', 'invite', '{SEALED}');"
                );
            }
            // As many keys on their way as are kept.
            for to in [ann, bob, cy].into_iter().filter(|to| *to != owner) {
                sql += &format!(
                    "insert into space_shares (space_id, from_user, to_user, kind, sealed, created_at)
                       select '{list}', '{owner}', '{to}', 'key', 'key ' || n,
                         now() - interval '1 day' + n * interval '1 minute'
                       from generate_series(0, 9) n;"
                );
            }
            for from in [ann, bob, cy] {
                sql += &format!(
                    "insert into pending_shares (space_id, from_user, email_hmac, via, expires_at)
                       values ('{list}', '{from}', sha256('{from}'), 'admin', now() + interval '1 day');"
                );
            }
        }
        sql += &format!(
            "insert into space_shares (space_id, from_user, to_user, kind, sealed)
               values ('{shop}', '{bob}', '{gus}', 'invite', '{SEALED}');"
        );
        db.batch_execute(&sql).await.unwrap();
        Street {
            trip,
            shop,
            den,
            bot,
            names,
        }
    }

    /// All the server has on lists and their people, a line each.
    async fn lines(&self, w: &World) -> Vec<String> {
        let db = w.pool.get().await.unwrap();
        let rows = db
            .query(
                "select concat_ws(' ', space_id, 'has', user_id, role) from space_members
                 union all select concat_ws(' ', space_id, kind, from_user, 'to', to_user, role,
                   case when kind = 'key' then sealed end) from space_shares
                 union all select concat_ws(' ', space_id, 'mail from', from_user)
                   from pending_shares
                 union all select concat_ws(' ', space_id, 'was left by', user_id)
                   from deleted_members
                 union all select concat_ws(' ', id, 'needs a new key') from spaces
                   where rekey_at is not null
                 union all select concat_ws(' ', id, 'has key', key_version) from spaces
                   where key_version is not null",
                &[],
            )
            .await
            .unwrap();
        let named = |mut line: String| {
            for (id, name) in &self.names {
                line = line.replace(&id.to_string(), name);
            }
            line
        };
        let mut lines: Vec<_> = rows.iter().map(|r| named(r.get(0))).collect();
        lines.sort();
        lines
    }

    /// Does a request and says what it changed: lines gone (`-`) and new ones (`+`).
    async fn changes(
        &self,
        w: &World,
        user: &User,
        (method, path, body): (&str, String, Option<Value>),
        status: StatusCode,
    ) -> Vec<String> {
        let before = self.lines(w).await;
        let a = w.call(user, method, &path, body).await;
        assert_eq!(a.status, status, "{method} {path}: {}", a.body);
        differences(before, self.lines(w).await)
    }
}

/// Lines gone (`-`) and new ones (`+`).
fn differences(before: Vec<String>, mut after: Vec<String>) -> Vec<String> {
    let mut changes = Vec::new();
    for line in before {
        match after.iter().position(|l| *l == line) {
            Some(at) => drop(after.remove(at)),
            None => changes.push(format!("- {line}")),
        }
    }
    changes.extend(after.into_iter().map(|l| format!("+ {l}")));
    changes
}

/// The path of someone in a list.
fn member_path(list: Uuid, user: Uuid) -> String {
    format!("/api/spaces/{list}/members/{user}")
}

with_db!(
    a_change_to_one_person_in_one_list_changes_nothing_else,
    async |url: String| {
        let w = world(&url);
        let (ann, bob, cy) = (w.user("ann").await, w.user("bob").await, w.user("cy").await);
        let (eve, fay, gus) = (
            w.user("eve").await,
            w.user("fay").await,
            w.user("gus").await,
        );
        let people = [&ann, &bob, &cy, &eve, &fay, &gus];
        let (done, no) = (StatusCode::NO_CONTENT, StatusCode::FORBIDDEN);
        let role = |role: &str| Some(json!({ "role": role }));

        // Made a viewer: their agent too, and who they invited isn't invited any more.
        let s = Street::new(&w, people).await;
        let bobs = member_path(s.trip, bob.id);
        assert_eq!(
            s.changes(&w, &ann, ("PUT", bobs.clone(), role("viewer")), done)
                .await,
            [
                "- trip has bob editor",
                "- trip has bot editor",
                "- trip invite bob to eve",
                "- trip mail from bob",
                "+ trip has bob viewer",
                "+ trip has bot viewer",
                "+ trip needs a new key",
            ]
        );
        // An editor made an editor again keeps the invitations they sent.
        let cys = member_path(s.trip, cy.id);
        let same = s
            .changes(&w, &ann, ("PUT", cys, role("editor")), done)
            .await;
        assert!(same.is_empty(), "{same:?}");
        // The owner can't be made less by it.
        let anns = member_path(s.trip, ann.id);
        let own = ("PUT", anns, role("viewer"));
        let none = s.changes(&w, &ann, own, StatusCode::BAD_REQUEST).await;
        assert!(none.is_empty(), "{none:?}");
        // Someone invited joins as a viewer then.
        let eves = member_path(s.shop, eve.id);
        assert_eq!(
            s.changes(&w, &ann, ("PUT", eves, role("viewer")), done)
                .await,
            [
                "- shop invite bob to eve",
                "+ shop invite bob to eve viewer"
            ]
        );

        // Taken out, or left on their own: the same.
        for by in [&ann, &bob] {
            let s = Street::new(&w, people).await;
            let out = ("DELETE", member_path(s.trip, bob.id), None);
            let mut gone: Vec<_> = (0..10)
                .map(|n| format!("- trip key ann to bob key {n}"))
                .collect();
            gone.insert(0, "- trip invite bob to eve".into());
            gone.insert(0, "- trip has bot editor".into());
            gone.insert(0, "- trip has bob editor".into());
            gone.push("- trip mail from bob".into());
            gone.push("+ trip needs a new key".into());
            assert_eq!(s.changes(&w, by, out, done).await, gone);
        }

        // An editor withdraws the invitations they sent to this list, and takes out their agent;
        // nobody else.
        let s = Street::new(&w, people).await;
        for (by, user) in [(&bob, fay.id), (&cy, eve.id), (&bob, cy.id), (&cy, s.bot)] {
            let out = ("DELETE", member_path(s.trip, user), None);
            let none = s.changes(&w, by, out, no).await;
            assert!(none.is_empty(), "{none:?}");
        }
        let out = ("DELETE", member_path(s.trip, eve.id), None);
        assert_eq!(
            s.changes(&w, &bob, out, done).await,
            ["- trip invite bob to eve", "+ trip needs a new key"]
        );
        let out = ("DELETE", member_path(s.shop, s.bot), None);
        assert_eq!(
            s.changes(&w, &bob, out, done).await,
            ["- shop has bot editor", "+ shop needs a new key"]
        );

        // Handed over: the two swap, in this list only.
        let s = Street::new(&w, people).await;
        let hand = format!("/api/spaces/{}/owner", s.trip);
        let to = Some(json!({ "to": bob.sid }));
        assert_eq!(
            s.changes(&w, &ann, ("POST", hand, to), done).await,
            [
                "- trip has ann owner",
                "- trip has bob editor",
                "- trip has key 3",
                "+ trip has ann editor",
                "+ trip has bob owner",
            ]
        );
    }
);

with_db!(
    an_invitation_or_a_key_changes_nothing_else,
    async |url: String| {
        let w = world(&url);
        let (ann, bob, cy) = (w.user("ann").await, w.user("bob").await, w.user("cy").await);
        let (eve, fay, gus) = (
            w.user("eve").await,
            w.user("fay").await,
            w.user("gus").await,
        );
        let s = Street::new(&w, [&ann, &bob, &cy, &eve, &fay, &gus]).await;
        let (done, not_found) = (StatusCode::NO_CONTENT, StatusCode::NOT_FOUND);
        let share = |list: Uuid, to: &User, more: Value| {
            let mut body = json!({ "to": to.sid, "kind": "invite", "sealed": SEALED });
            for (k, v) in more.as_object().unwrap() {
                body[k] = v.clone();
            }
            ("POST", format!("/api/spaces/{list}/shares"), Some(body))
        };

        // An editor's invitation doesn't replace someone else's to the same list; the owner's does.
        let same = s
            .changes(&w, &cy, share(s.trip, &eve, json!({})), done)
            .await;
        assert!(same.is_empty(), "{same:?}");
        assert_eq!(
            s.changes(&w, &cy, share(s.trip, &gus, json!({})), done)
                .await,
            ["+ trip invite cy to gus"]
        );
        assert_eq!(
            s.changes(&w, &ann, share(s.trip, &eve, json!({})), done)
                .await,
            ["- trip invite bob to eve", "+ trip invite ann to eve"]
        );
        // A new key pushes out the oldest one of the same member and list.
        let key = share(s.trip, &bob, json!({ "kind": "key", "version": 4 }));
        assert_eq!(
            s.changes(&w, &ann, key, done).await,
            [
                "- trip has key 3",
                "- trip key ann to bob key 0",
                "+ trip has key 4",
                &format!("+ trip key ann to bob {SEALED}"),
            ]
        );

        // Only who it was sent to takes an invitation, and only that one.
        let id = async |user: &User, list: Uuid, kind: &str| {
            let shares = w.shares(user).await;
            let of = |s: &&Value| s["spaceId"] == json!(list.to_string()) && s["kind"] == kind;
            let share = shares.iter().find(of).unwrap();
            format!("/api/shares/{}", share["id"].as_str().unwrap())
        };
        let trip = id(&eve, s.trip, "invite").await;
        let shop = id(&eve, s.shop, "invite").await;
        for (method, path) in [("POST", format!("{trip}/accept")), ("DELETE", trip.clone())] {
            let none = s.changes(&w, &fay, (method, path, None), not_found).await;
            assert!(none.is_empty(), "{none:?}");
        }
        assert_eq!(
            s.changes(&w, &eve, ("POST", format!("{trip}/accept"), None), done)
                .await,
            ["- trip invite ann to eve", "+ trip has eve editor"]
        );
        assert_eq!(
            s.changes(&w, &eve, ("DELETE", shop, None), done).await,
            ["- shop invite bob to eve", "+ shop needs a new key"]
        );
        // A key taken is just gone.
        let key = id(&cy, s.trip, "key").await;
        assert_eq!(
            s.changes(&w, &cy, ("DELETE", key, None), done).await,
            ["- trip key ann to cy key 0"]
        );

        // The mark for a new key goes when the list's owner made one, not somebody else's.
        let db = w.pool.get().await.unwrap();
        db.batch_execute(
            "update spaces set rekey_at = now() where kind = 'list' and id::text not like 'b0b0b0b0%';
             insert into deleted_members (space_id, user_id)
               select space_id, user_id from space_members
               where role = 'owner' and space_id::text not like 'b0b0b0b0%'",
        )
        .await
        .unwrap();
        let made = |list: Uuid| {
            let path = format!("/api/spaces/{list}/rekey?seen=2100-01-01T00:00:00.000Z");
            ("DELETE", path, None)
        };
        for (by, list) in [(&bob, s.trip), (&ann, s.den)] {
            let none = s.changes(&w, by, made(list), not_found).await;
            assert!(none.is_empty(), "{none:?}");
        }
        assert_eq!(
            s.changes(&w, &ann, made(s.trip), done).await,
            ["- trip needs a new key", "- trip was left by ann"]
        );
    }
);

with_db!(
    without_user_discovery_only_people_one_shares_a_list_with_are_found,
    async |url: String| {
        let w = world_with(&url, one_connection(&url), "off");
        let ann = w.user("ann").await;
        let (bob, cy, dan) = (w.user("bob").await, w.user("cy").await, w.user("dan").await);
        let (eve, fay) = (w.user("eve").await, w.user("fay").await);
        let db = w.pool.get().await.unwrap();
        // Ann shares a list with Bob and with Fay, one now deleted with Cy, and her profile with
        // Dan; Eve is only in one of Bob's.
        let lists = [&ann, &ann, &ann, &bob];
        let mut ids = Vec::new();
        for (owner, others) in
            lists
                .iter()
                .zip([vec![&bob, &fay], vec![&cy], vec![&dan], vec![&eve]])
        {
            let id = w.list(owner).await;
            for o in others {
                db.execute(
                    "insert into space_members (space_id, user_id, role) values ($1, $2, 'editor')",
                    &[&id, &o.id],
                )
                .await
                .unwrap();
            }
            ids.push(id);
        }
        db.batch_execute(&format!(
            "update spaces set deleted_at = now() where id = '{}';
             update spaces set kind = 'profile' where id = '{}';
             update users set email_verified = false where id = '{}';",
            ids[1], ids[2], fay.id
        ))
        .await
        .unwrap();

        let find = async |u: &User| w.get(&ann, &format!("/api/users?email={}", u.email)).await;
        let a = find(&bob).await;
        assert_eq!(a.status, StatusCode::OK, "{}", a.body);
        assert_eq!(a.json()["id"], json!(bob.sid));
        assert_eq!(a.json()["publicKey"], json!(bob.public_key));
        let nobody = w.get(&ann, "/api/users?email=nobody@example.com").await;
        for (u, why) in [
            (&cy, "a deleted list"),
            (&dan, "a profile"),
            (&eve, "someone else's list"),
            (&fay, "an address not confirmed"),
        ] {
            let a = find(u).await;
            // As if there were no such account.
            assert_eq!((a.status, &a.body), (nobody.status, &nobody.body), "{why}");
        }
    }
);

with_db!(
    only_ones_own_groups_and_people_count_for_the_limits,
    async |url: String| {
        let w = world(&url);
        let (ann, bob, cy) = (w.user("ann").await, w.user("bob").await, w.user("cy").await);
        let db = w.pool.get().await.unwrap();
        // Bob has all the groups one may have, Ann one less.
        db.batch_execute(&format!(
            "insert into groups (owner_id)
               select case when n <= 20 then '{}' else '{}' end::uuid from generate_series(1, 39) n;",
            bob.id, ann.id
        ))
        .await
        .unwrap();
        let make = async |user: &User, id: Uuid| {
            let new = json!({ "id": id.to_string(), "sealed": NAME });
            w.call(user, "POST", "/api/groups", Some(new)).await
        };
        let group = new_id();
        let a = make(&ann, group).await;
        assert_eq!(a.status, StatusCode::NO_CONTENT, "{}", a.body);
        for user in [&ann, &bob] {
            let a = make(user, new_id()).await;
            assert_eq!(a.body, r#"{"error":"too_many_groups"}"#);
        }

        // 49 people in the group and invited, and as many in another one.
        let other: Uuid = db
            .query_one(
                "select id from groups where owner_id = $1 limit 1",
                &[&bob.id],
            )
            .await
            .unwrap()
            .get(0);
        for g in [group, other] {
            db.batch_execute(&format!(
                "with people as (insert into users (owner_id)
                   select null from generate_series(1, 48) returning id),
                 n as (select id, row_number() over () as n from people),
                 a as (insert into group_members (group_id, user_id, sealed, sealed_by)
                   select '{g}', id, '{NAME}', id from n where n <= 40),
                 b as (insert into group_invites (group_id, from_user, to_user, sealed)
                   select '{g}', '{}', id, '{SEALED}' from n where n between 41 and 46)
                 insert into pending_shares (group_id, from_user, email_hmac, via, expires_at)
                   select '{g}', '{}', sha256(id::text::bytea), 'admin',
                     now() + case when n = 48 then interval '-1 day' else interval '1 day' end
                   from n where n > 46;",
                ann.id, ann.id
            ))
            .await
            .unwrap();
        }
        let invite = async |to: &User| {
            let invite = json!({ "to": to.sid, "sealed": SEALED, "shares": [] });
            let path = format!("/api/groups/{group}/invites");
            w.call(&ann, "POST", &path, Some(invite)).await
        };
        // Ann, 40 members, 6 invited, one by email (another one's time is over): two more fit.
        // Whoever is asked twice, or has an invitation by email already, still counts once.
        let (dan, eve) = (w.user("dan").await, w.user("eve").await);
        let by_email = async |email: &str| {
            let path = format!("/api/groups/{group}/pending");
            let to = json!({ "email": email });
            w.call(&ann, "POST", &path, Some(to)).await
        };
        w.mailed_for(group, &ann, &dan, true, new_id()).await;
        for to in [&cy, &cy, &dan] {
            let a = invite(to).await;
            assert_eq!(a.status, StatusCode::NO_CONTENT, "{}", a.body);
        }
        let full = r#"{"error":"group_full"}"#;
        assert_eq!(invite(&eve).await.body, full);
        assert_eq!(by_email("new@example.com").await.body, full);
        w.sql(&format!(
            "delete from group_invites where to_user = '{}'",
            dan.id
        ))
        .await;
        for _ in 0..2 {
            let a = by_email("new@example.com").await;
            assert_eq!(a.status, StatusCode::OK, "{}", a.body);
        }
        assert_eq!(by_email("newer@example.com").await.body, full);
    }
);

/// An id as JSON has it.
fn sid(id: Uuid) -> Value {
    json!(id.to_string())
}

/// Invitations by email as they lie in the database, each to a list or a group of its own.
impl World {
    /// An invitation by email from `from` to the address of `to`, for a new list of `owner`
    /// (a new group with `group`): (its id, the list's or group's).
    async fn mailed(&self, owner: &User, from: &User, to: &User, group: bool) -> (Uuid, Uuid) {
        let id = new_id();
        let target = if group {
            self.group(owner, &[]).await
        } else {
            self.list(owner).await
        };
        self.mailed_for(target, from, to, group, id).await;
        (id, target)
    }

    async fn mailed_for(&self, target: Uuid, from: &User, to: &User, group: bool, id: Uuid) {
        let column = if group { "group_id" } else { "space_id" };
        let key = &self.state.data_key;
        let (sealed, hmac) = (
            key.seal_email(&to.email).unwrap(),
            key.email_lookup(&to.email).unwrap(),
        );
        let db = self.pool.get().await.unwrap();
        db.execute(
            &format!(
                "insert into pending_shares (id, {column}, from_user, email_enc, email_hmac, via,
                   expires_at)
                 values ($1, $2, $3, $4, $5, 'admin', now() + interval '1 day')"
            ),
            &[&id, &target, &from.id, &sealed, &hmac],
        )
        .await
        .unwrap();
    }

    async fn sql(&self, sql: &str) {
        let db = self.pool.get().await.unwrap();
        db.batch_execute(sql).await.unwrap();
    }

    /// The ids of the requests to join a list or a group that wait for someone.
    async fn requests(&self, user: &User, group: bool) -> Vec<Value> {
        let path = if group { "/api/groups" } else { "/api/shares" };
        let a = self.get(user, path).await;
        assert_eq!(a.status, StatusCode::OK, "{}", a.body);
        a.json()["requests"].as_array().unwrap().clone()
    }
}

with_db!(
    without_user_discovery_an_invitation_by_email_waits_for_a_yes,
    async |url: String| {
        let w = world_with(&url, one_connection(&url), "off");
        let (ann, bob, cy) = (w.user("ann").await, w.user("bob").await, w.user("cy").await);
        let ids = |v: &[Value]| -> Vec<Value> { v.iter().map(|r| r["id"].clone()).collect() };
        for group in [false, true] {
            let table = if group {
                "group_members"
            } else {
                "space_members"
            };
            let (good, target) = w.mailed(&ann, &ann, &bob, group).await;
            let (second, elsewhere) = w.mailed(&ann, &ann, &bob, group).await;
            // None of these waits for Bob: over, said no to, taken by another account, sent by
            // himself, for where he is already, and one to Cy.
            let (over, _) = w.mailed(&ann, &ann, &bob, group).await;
            let (refused, _) = w.mailed(&ann, &ann, &bob, group).await;
            let (taken, _) = w.mailed(&ann, &ann, &bob, group).await;
            let (own, _) = w.mailed(&ann, &bob, &bob, group).await;
            let (_, there) = w.mailed(&ann, &ann, &bob, group).await;
            let (cys, _) = w.mailed(&ann, &ann, &cy, group).await;
            w.sql(&format!(
                "update pending_shares set expires_at = now() - interval '1 minute' where id = '{over}';
                 update pending_shares set declined_at = now() where id = '{refused}';
                 update pending_shares set accepted_at = now(), accepted_by = '{}' where id = '{taken}';",
                cy.id
            ))
            .await;
            w.sql(&if group {
                format!(
                    "insert into {table} (group_id, user_id, sealed, sealed_by)
                       values ('{there}', '{}', '{NAME}', '{}')",
                    bob.id, ann.id
                )
            } else {
                format!(
                    "insert into {table} (space_id, user_id, role) values ('{there}', '{}', 'editor')",
                    bob.id
                )
            })
            .await;

            let waiting = w.requests(&bob, group).await;
            assert_eq!(ids(&waiting), [sid(good), sid(second)]);
            // Who asks and for what; not yet accepted.
            let what = if group { "groupId" } else { "spaceId" };
            assert_eq!(waiting[0][what], sid(target));
            assert_eq!(waiting[0]["from"]["id"], json!(ann.sid));
            assert_eq!(waiting[0]["from"]["email"], json!(ann.email));
            assert_eq!(waiting[0]["from"]["publicKey"], json!(ann.public_key));
            assert!(waiting[0]["expiresAt"].is_string(), "{}", waiting[0]);
            assert!(waiting[0].get("accepted").is_none(), "{}", waiting[0]);
            assert_eq!(ids(&w.requests(&cy, group).await), [sid(cys)]);
            assert!(w.requests(&ann, group).await.is_empty());

            // An address not confirmed may be someone else's: nothing to see or answer.
            let answer = async |user: &User, id: Uuid, answer: &str| {
                let path = format!("/api/shares/requests/{id}/{answer}");
                w.call(user, "POST", &path, None).await.status
            };
            let confirmed = async |yes: bool| {
                w.sql(&format!(
                    "update users set email_verified = {yes} where id = '{}'",
                    bob.id
                ))
                .await;
            };
            confirmed(false).await;
            assert!(w.requests(&bob, group).await.is_empty());
            assert_eq!(answer(&bob, good, "accept").await, StatusCode::NOT_FOUND);
            confirmed(true).await;

            // Until Bob says yes nobody learns that the address has an account.
            let sent = async |target: Uuid, id: Uuid| {
                let pending = if group {
                    let all = w.groups(&ann).await["groups"].clone();
                    let all = all.as_array().unwrap();
                    let of = |g: &&Value| g["id"] == sid(target);
                    all.iter().find(of).unwrap()["pending"].clone()
                } else {
                    w.members(&ann, target).await["pending"].clone()
                };
                let pending = pending.as_array().unwrap().clone();
                assert_eq!(ids(&pending), [sid(id)]);
                assert_eq!(pending[0]["via"], "admin");
                assert!(pending[0]["expiresAt"].is_string(), "{}", pending[0]);
                assert_eq!(pending[0]["email"], json!(bob.email));
                assert_eq!(pending[0]["invitedBy"], json!(ann.sid));
                pending[0]["user"].clone()
            };
            assert_eq!(sent(target, good).await, Value::Null);

            for (user, id) in [
                (&bob, over),
                (&bob, refused),
                (&bob, taken),
                (&bob, own),
                (&bob, cys),
                (&cy, good),
                (&ann, good),
            ] {
                for a in ["accept", "decline"] {
                    assert_eq!(answer(user, id, a).await, StatusCode::NOT_FOUND, "{a}");
                }
            }
            assert_eq!(sent(target, good).await, Value::Null);
            let done = StatusCode::NO_CONTENT;
            assert_eq!(answer(&bob, good, "accept").await, done);
            let user = sent(target, good).await;
            assert_eq!(user["id"], json!(bob.sid));
            assert_eq!(user["email"], json!(bob.email));
            assert_eq!(user["publicKey"], json!(bob.public_key));
            // The other one is as open as before, until he says no to it.
            let waiting = w.requests(&bob, group).await;
            assert_eq!(ids(&waiting), [sid(good), sid(second)]);
            assert_eq!(waiting[0]["accepted"], json!(true));
            assert!(waiting[1].get("accepted").is_none(), "{}", waiting[1]);
            assert_eq!(answer(&bob, second, "decline").await, done);
            assert_eq!(ids(&w.requests(&bob, group).await), [sid(good)]);
            // (Which Ann isn't told: only that nobody has said yes.)
            assert_eq!(sent(elsewhere, second).await, Value::Null);
            assert_eq!(ids(&w.requests(&cy, group).await), [sid(cys)]);

            if !group {
                // Nothing to join any more: the list is gone.
                w.sql(&format!(
                    "update spaces set deleted_at = now() where id = '{target}'"
                ))
                .await;
                assert!(w.requests(&bob, group).await.is_empty());
            }
        }
    }
);

with_db!(
    an_invitation_by_email_is_seen_and_withdrawn_by_who_sent_it_and_the_owner,
    async |url: String| {
        let w = world(&url);
        let (ann, bob, cy) = (w.user("ann").await, w.user("bob").await, w.user("cy").await);
        let (dan, eve, fay) = (
            w.user("dan").await,
            w.user("eve").await,
            w.user("fay").await,
        );
        let list = [w.list(&ann).await, w.list(&ann).await];
        for l in list {
            for u in [&bob, &cy] {
                w.invite(&ann, l, u, None).await;
                w.join(u, l).await;
            }
        }
        let mail = async |list: Uuid, from: &User, to: &User| {
            let id = new_id();
            w.mailed_for(list, from, to, false, id).await;
            id
        };
        let anns = mail(list[0], &ann, &dan).await;
        let bobs = mail(list[0], &bob, &eve).await;
        let cys = mail(list[0], &cy, &fay).await;
        let other = mail(list[1], &bob, &eve).await;
        let old = new_id();
        let gone = w.user("gone").await;
        w.mailed_for(list[0], &ann, &gone, false, old).await;
        // Fay has no key to seal the list for yet, and Dan's address isn't confirmed.
        w.sql(&format!(
            "update pending_shares set expires_at = now() - interval '1 minute' where id = '{old}';
             update user_keys set kem_public_key = null, kem_at = null where user_id = '{}';
             update users set email_verified = false where id = '{}';",
            fay.id, dan.id
        ))
        .await;

        let seen = async |by: &User, list: Uuid| -> Vec<(Value, Value)> {
            let pending = w.members(by, list).await["pending"].clone();
            let pending = pending.as_array().unwrap();
            let one = |p: &Value| (p["id"].clone(), p["user"]["id"].clone());
            pending.iter().map(one).collect()
        };
        let eves = (sid(bobs), json!(eve.sid));
        assert_eq!(
            seen(&ann, list[0]).await,
            [
                (sid(anns), Value::Null),
                eves.clone(),
                (sid(cys), Value::Null)
            ]
        );
        assert_eq!(seen(&bob, list[0]).await, [eves]);
        assert_eq!(seen(&cy, list[1]).await, []);

        let drop = async |by: &User, list: Uuid, id: Uuid| {
            let path = format!("/api/spaces/{list}/pending/{id}");
            w.call(by, "DELETE", &path, None).await.status
        };
        let (done, not_found) = (StatusCode::NO_CONTENT, StatusCode::NOT_FOUND);
        // Not somebody else's, nor one of another list.
        assert_eq!(drop(&bob, list[0], cys).await, not_found);
        assert_eq!(drop(&bob, list[0], other).await, not_found);
        assert_eq!(drop(&dan, list[0], anns).await, not_found);
        assert_eq!(seen(&ann, list[0]).await.len(), 3);
        assert_eq!(drop(&bob, list[0], bobs).await, done);
        assert_eq!(drop(&ann, list[0], cys).await, done);
        assert_eq!(seen(&ann, list[0]).await, [(sid(anns), Value::Null)]);
        assert_eq!(seen(&ann, list[1]).await.len(), 1);

        // The real invitation takes the place of the one by email, of that person and list alone.
        let more = mail(list[1], &ann, &cy).await;
        w.invite(&bob, list[1], &eve, None).await;
        assert_eq!(seen(&ann, list[1]).await[0].0, sid(more));
        assert_eq!(seen(&ann, list[1]).await.len(), 1);
        assert_eq!(seen(&ann, list[0]).await.len(), 1);

        // A group's: only its owner's, and only of that group.
        let (one, home) = w.mailed(&ann, &ann, &eve, true).await;
        let (two, work) = w.mailed(&ann, &ann, &eve, true).await;
        let extra = new_id();
        w.mailed_for(home, &ann, &cy, true, extra).await;
        w.invite_to_group(&ann, home, &bob, &[]).await;
        w.join_group(&bob, home).await;
        let drop = async |by: &User, group: Uuid, id: Uuid| {
            let path = format!("/api/groups/{group}/pending/{id}");
            w.call(by, "DELETE", &path, None).await.status
        };
        // Bob owns a group of his own.
        w.group(&bob, &[]).await;
        assert_eq!(drop(&bob, home, one).await, not_found);
        assert_eq!(drop(&ann, home, two).await, not_found);
        let open = async |group: Uuid| -> usize {
            let all = w.groups(&ann).await["groups"].clone();
            let of = |g: &&Value| g["id"] == sid(group);
            let group = all.as_array().unwrap().iter().find(of).unwrap().clone();
            group["pending"].as_array().map_or(0, Vec::len)
        };
        assert_eq!((open(home).await, open(work).await), (2, 1));
        w.invite_to_group(&ann, home, &eve, &[]).await;
        assert_eq!((open(home).await, open(work).await), (1, 1));
        assert_eq!(drop(&ann, home, extra).await, done);
        assert_eq!((open(home).await, open(work).await), (0, 1));
    }
);

with_db!(
    a_link_opens_its_own_list_as_long_as_its_owner_wants,
    async |url: String| {
        let w = world(&url);
        let (ann, bob) = (w.user("ann").await, w.user("bob").await);
        let (trip, shop) = (w.list(&ann).await, w.list(&ann).await);
        let path = |list: Uuid| format!("/api/spaces/{list}/link");
        let token = |list: Uuid| key(&list.simple().to_string(), 43, "");
        let make = async |list: Uuid, token: String, expires: Value, status: StatusCode| {
            let id = new_id();
            let made =
                json!({ "id": sid(id), "token": token, "sealed": SEALED, "expiresAt": expires });
            let a = w.call(&ann, "POST", &path(list), Some(made)).await;
            assert_eq!(a.status, status, "{}", a.body);
            id
        };
        let open = async |token: String| w.get(&bob, &format!("/api/view/{token}?again")).await;
        let works = async |list: Uuid| open(token(list)).await.status == StatusCode::OK;
        let info = async |list: Uuid| w.get(&ann, &path(list)).await.json()["link"].clone();

        let later = json!("2999-01-01T00:00:00.000Z");
        let trips = make(trip, token(trip), later.clone(), StatusCode::NO_CONTENT).await;
        let shops = make(shop, token(shop), Value::Null, StatusCode::NO_CONTENT).await;
        // The other list has more in it, and later.
        w.sql(&format!(
            "insert into records (space_id, id, key_id, seq, ciphertext) values
               ('{trip}', gen_random_uuid(), 'k:1', 1, 'trip'),
               ('{shop}', gen_random_uuid(), 'k:1', 1, 'shop'),
               ('{shop}', gen_random_uuid(), 'k:1', 9, 'shop')"
        ))
        .await;

        // Each opens its own list, tells of itself, and counts its own visits.
        for (list, link, records, expires) in
            [(trip, trips, 1, &later), (shop, shops, 2, &Value::Null)]
        {
            let page = open(token(list)).await.json();
            assert_eq!(page["space"], sid(list));
            assert_eq!(page["records"].as_array().unwrap().len(), records);
            assert_eq!(page["more"], false);
            let info = info(list).await;
            assert_eq!((&info["id"], &info["expiresAt"]), (&sid(link), expires));
        }
        w.get(&bob, &format!("/api/view/{}", token(trip))).await;
        // An open page that looks for changes, however often, isn't another visit.
        for _ in 0..2 {
            w.get(&bob, &format!("/api/view/{}?since=1", token(trip)))
                .await;
        }
        assert_eq!(info(trip).await["opens"], 1);
        assert_eq!(info(shop).await["opens"], 0);

        // There's one until it's turned off, whether it ends some day or never: a second one is
        // refused, and the first goes on.
        for list in [trip, shop] {
            make(
                list,
                key("second", 43, ""),
                Value::Null,
                StatusCode::CONFLICT,
            )
            .await;
            assert!(works(list).await);
        }

        // A new seal leaves the day it ends, and the other list's link.
        let seal = Some(json!({ "sealed": "AmI=" }));
        w.ok(&ann, "PUT", &path(trip), seal).await;
        assert_eq!(info(trip).await["expiresAt"], later);
        assert_eq!(open(token(trip)).await.json()["sealed"], "AmI=");
        assert_eq!(open(token(shop)).await.json()["sealed"], SEALED);

        // Turned off: this one. Another can be made then, also after one that ran out.
        w.ok(&ann, "DELETE", &path(trip), None).await;
        assert!(!works(trip).await);
        assert!(works(shop).await);
        make(trip, token(trip), later, StatusCode::NO_CONTENT).await;
        assert!(works(trip).await);
        w.sql(&format!(
            "update view_links set expires_at = now() - interval '1 second'
               where space_id = '{trip}'"
        ))
        .await;
        assert!(!works(trip).await);
        assert_eq!(info(trip).await, Value::Null);
        make(
            trip,
            key("new", 43, ""),
            Value::Null,
            StatusCode::NO_CONTENT,
        )
        .await;
        assert!(!works(trip).await);
        assert_eq!(open(key("new", 43, "")).await.status, StatusCode::OK);

        // Handed over: the new owner never made this link, so it opens nothing any more, though
        // Ann is still in the list.
        w.sql(&format!(
            "insert into space_members (space_id, user_id, role)
               values ('{trip}', '{}', 'editor')",
            bob.id
        ))
        .await;
        let to = Some(json!({ "to": bob.sid }));
        w.ok(&ann, "POST", &format!("/api/spaces/{trip}/owner"), to)
            .await;
        assert_eq!(open(key("new", 43, "")).await.status, StatusCode::NOT_FOUND);
    }
);

with_db!(
    a_long_list_comes_through_its_link_in_pages,
    async |url: String| {
        let w = world(&url);
        let ann = w.user("ann").await;
        let list = w.list(&ann).await;
        let token = key("pages", 43, "");
        let made = json!({
            "id": sid(new_id()), "token": token, "sealed": SEALED, "expiresAt": Value::Null,
        });
        w.ok(
            &ann,
            "POST",
            &format!("/api/spaces/{list}/link"),
            Some(made),
        )
        .await;
        // Three of 2.5 MB: a page ends with the one that takes it past 4 MiB.
        w.sql(&format!(
            "insert into records (space_id, id, key_id, seq, ciphertext)
           select '{list}', gen_random_uuid(), 'k:1', n, convert_to(repeat('x', 2500000), 'UTF8')
           from generate_series(1, 3) n"
        ))
        .await;
        let mut since = 0;
        for (records, more) in [(2, true), (1, false)] {
            let path = format!("/api/view/{token}?since={since}");
            let page = w.get(&ann, &path).await.json();
            assert_eq!(page["records"].as_array().unwrap().len(), records);
            assert_eq!(page["more"], more);
            since = page["cursor"].as_i64().unwrap();
        }
        assert_eq!(since, 3);
    }
);

/// Three groups with much the same people and lists: what a change to one must leave alone.
struct Club {
    names: Vec<(Uuid, String)>,
}

impl Club {
    /// Ann owns the groups `home` and `work`, Bob owns `kite`. Bob, Cy and Dan are in all three;
    /// Eve and Fay are invited to Ann's, with `trip` (`home`) or `shop` (`work`) in it. Of Ann's
    /// lists, where Bob edits and Cy looks, `trip` is shared with `home` (by Bob) and `work`,
    /// `shop` with `home`; Bob's `den` with `home` and `nook` with `kite`: Eve and Gus are in
    /// those two on their own.
    async fn new(w: &World, people: [&User; 7]) -> Club {
        let [ann, bob, cy, dan, eve, fay, gus] = people.map(|u| u.id);
        let [home, work, kite, trip, shop, den, nook] = std::array::from_fn(|_| new_id());
        let mut names: Vec<_> = people
            .iter()
            .map(|u| (u.id, u.email.split('-').next().unwrap().to_owned()))
            .collect();
        names.extend(
            [
                (home, "home"),
                (work, "work"),
                (kite, "kite"),
                (trip, "trip"),
                (shop, "shop"),
                (den, "den"),
                (nook, "nook"),
            ]
            .map(|(id, name)| (id, name.to_owned())),
        );
        let mut sql = "delete from groups where id::text not like 'b0b0b0b0%';
             delete from spaces where kind = 'list' and id::text not like 'b0b0b0b0%';"
            .to_owned();
        for (list, owner) in [(trip, ann), (shop, ann), (den, bob), (nook, bob)] {
            sql += &format!("insert into spaces (id, kind) values ('{list}', 'list');");
            let mut members = vec![(owner, "owner")];
            members.extend(if owner == ann {
                [(bob, "editor"), (cy, "viewer")]
            } else {
                [(eve, "editor"), (gus, "editor")]
            });
            for (user, role) in members {
                sql += &format!(
                    "insert into space_members (space_id, user_id, role)
                       values ('{list}', '{user}', '{role}');"
                );
            }
        }
        for (group, owner, other) in [(home, ann, bob), (work, ann, bob), (kite, bob, ann)] {
            sql += &format!("insert into groups (id, owner_id) values ('{group}', '{owner}');");
            for user in [owner, other, cy, dan] {
                sql += &format!(
                    "insert into group_members (group_id, user_id, sealed, sealed_by)
                       values ('{group}', '{user}', '{NAME}', '{owner}');"
                );
            }
            // Dan left the lists once.
            for (list, user) in [(trip, dan), (trip, cy)] {
                sql += &format!(
                    "insert into space_group_optouts (space_id, user_id, group_id)
                       values ('{list}', '{user}', '{group}');"
                );
            }
        }
        for (list, group, by) in [
            (trip, home, bob),
            (trip, work, ann),
            (shop, home, ann),
            (den, home, bob),
            (nook, kite, bob),
        ] {
            sql += &format!(
                "insert into space_groups (space_id, group_id, added_by)
                   values ('{list}', '{group}', '{by}');"
            );
        }
        for (group, list) in [(home, trip), (work, shop)] {
            for (to, list) in [(eve, list), (fay, if group == home { den } else { list })] {
                sql += &format!(
                    "with i as (insert into group_invites (group_id, from_user, to_user, sealed)
                       values ('{group}', '{ann}', '{to}', '{SEALED}') returning id)
                     insert into space_shares
                       (space_id, from_user, to_user, kind, sealed, group_id, group_invite_id)
                       select '{list}', '{ann}', '{to}', 'invite', '{SEALED}', '{group}', id from i;"
                );
            }
        }
        w.sql(&sql).await;
        Club { names }
    }

    fn id(&self, name: &str) -> Uuid {
        self.names.iter().find(|(_, n)| n == name).unwrap().0
    }

    /// All the server has on groups and their lists, a line each.
    async fn lines(&self, w: &World) -> Vec<String> {
        let db = w.pool.get().await.unwrap();
        let rows = db
            .query(
                "select concat_ws(' ', id, 'is owned by', owner_id) from groups
                 union all select concat_ws(' ', group_id, 'has', user_id, sealed) from group_members
                 union all select concat_ws(' ', group_id, 'invites', to_user) from group_invites
                 union all select concat_ws(' ', space_id, 'is shared with', group_id, 'by', added_by)
                   from space_groups
                 union all select concat_ws(' ', space_id, 'was left by', user_id, 'in', group_id)
                   from space_group_optouts
                 union all select concat_ws(' ', space_id, 'has', user_id, role) from space_members
                 union all select concat_ws(' ', space_id, 'has', user_id, 'through', group_id)
                   from space_member_groups
                 union all select concat_ws(' ', space_id, kind, 'to', to_user, 'with', group_id)
                   from space_shares
                 union all select concat_ws(' ', id, 'needs a new key') from spaces
                   where rekey_at is not null",
                &[],
            )
            .await
            .unwrap();
        let named = |mut line: String| {
            for (id, name) in &self.names {
                line = line.replace(&id.to_string(), name);
            }
            line
        };
        let mut lines: Vec<_> = rows.iter().map(|r| named(r.get(0))).collect();
        lines.sort();
        lines
    }

    /// Does a request and says what it changed. (`{home}` in the path is that group's ID.)
    async fn changes(
        &self,
        w: &World,
        user: &User,
        (method, path, body): (&str, &str, Option<Value>),
        status: StatusCode,
    ) -> Vec<String> {
        let mut to = path.to_owned();
        for (id, name) in &self.names {
            to = to.replace(&format!("{{{name}}}"), &id.to_string());
        }
        let before = self.lines(w).await;
        let a = w.call(user, method, &to, body).await;
        assert_eq!(a.status, status, "{method} {path}: {}", a.body);
        differences(before, self.lines(w).await)
    }
}

with_db!(
    a_change_to_one_group_leaves_the_others_and_their_lists_alone,
    async |url: String| {
        let w = world(&url);
        let (ann, bob, cy) = (w.user("ann").await, w.user("bob").await, w.user("cy").await);
        let (dan, eve) = (w.user("dan").await, w.user("eve").await);
        let (fay, gus) = (w.user("fay").await, w.user("gus").await);
        let people = [&ann, &bob, &cy, &dan, &eve, &fay, &gus];
        let (done, no) = (StatusCode::NO_CONTENT, StatusCode::FORBIDDEN);
        let nothing = [""; 0];

        // Renamed, for those in it only.
        let c = Club::new(&w, people).await;
        let new = json!({ "names": [
            { "user": bob.sid, "sealed": "AmI=" }, { "user": eve.sid, "sealed": "AmI=" },
        ] });
        assert_eq!(
            c.changes(
                &w,
                &ann,
                ("PUT", "/api/groups/{home}/names", Some(new)),
                done
            )
            .await,
            [
                format!("- home has bob {NAME}"),
                "+ home has bob AmI=".into()
            ]
        );

        // Shared with one more group: by who may invite to the list, and is in both.
        let link = |group: &str| Some(json!({ "group": c.id(group).to_string() }));
        let shop = "/api/spaces/{shop}/groups";
        for (user, status) in [(&cy, no), (&dan, StatusCode::NOT_FOUND)] {
            let none = c
                .changes(&w, user, ("POST", shop, link("work")), status)
                .await;
            assert_eq!(none, nothing);
        }
        assert_eq!(
            c.changes(&w, &bob, ("POST", shop, link("work")), done)
                .await,
            [
                "+ shop has bob through work",
                "+ shop has cy through work",
                "+ shop is shared with work by bob",
            ]
        );
        // And no longer: by the list's owner, or whoever shared it while they may still edit.
        let link = "/api/spaces/{shop}/groups/{home}";
        assert_eq!(
            c.changes(&w, &bob, ("DELETE", link, None), no).await,
            nothing
        );
        let link = "/api/spaces/{trip}/groups/{home}";
        assert_eq!(
            c.changes(&w, &cy, ("DELETE", link, None), no).await,
            nothing
        );
        let role = |role: &str| {
            format!(
                "update space_members set role = '{role}' where space_id = '{}' and user_id = '{}'",
                c.id("trip"),
                bob.id
            )
        };
        w.sql(&role("viewer")).await;
        assert_eq!(
            c.changes(&w, &bob, ("DELETE", link, None), no).await,
            nothing
        );
        w.sql(&role("editor")).await;
        let changed = c.changes(&w, &bob, ("DELETE", link, None), done).await;
        assert!(
            changed.contains(&"- trip is shared with home by bob".into()),
            "{changed:?}"
        );
        assert!(
            changed
                .iter()
                .all(|l| l.contains("trip") && !l.contains("work")),
            "{changed:?}"
        );

        // Eve joins one: with the list that came with it, and it's a reason to be in the one of
        // its lists she's in already. Nobody else is in anything for it.
        let c = Club::new(&w, people).await;
        let invite = {
            let mine = w.groups(&eve).await["invites"].clone();
            let of = |i: &&Value| i["groupId"] == sid(c.id("home"));
            let id = mine.as_array().unwrap().iter().find(of).unwrap()["id"].clone();
            format!("/api/groups/invites/{}", id.as_str().unwrap())
        };
        let joined = c
            .changes(&w, &eve, ("POST", &format!("{invite}/accept"), None), done)
            .await;
        assert_eq!(
            joined,
            [
                "- home invites eve".to_owned(),
                "- trip invite to eve with home".into(),
                "+ den has eve through home".into(),
                format!("+ home has eve {SEALED}"),
                "+ trip has eve editor".into(),
                "+ trip has eve through home".into(),
            ]
        );
        // Or isn't invited after all.
        let c = Club::new(&w, people).await;
        assert_eq!(
            c.changes(
                &w,
                &ann,
                (
                    "DELETE",
                    &format!("/api/groups/{{home}}/members/{}", eve.id),
                    None
                ),
                done
            )
            .await,
            [
                "- home invites eve",
                "- trip invite to eve with home",
                "+ trip needs a new key"
            ]
        );
        // Dan leaves one: what he left of the others' lists stays noted.
        let leave = format!("/api/groups/{{home}}/members/{}", dan.id);
        assert_eq!(
            c.changes(&w, &dan, ("DELETE", &leave, None), done).await,
            [
                format!("- home has dan {NAME}"),
                "- trip was left by dan in home".into()
            ]
        );

        // Whoever can't open an invitation (no post-quantum key yet) isn't sent one, nor asked
        // for in a list.
        let c = Club::new(&w, people).await;
        w.sql(&format!(
            "update user_keys set kem_public_key = null where user_id in ('{}', '{}')",
            gus.id, dan.id
        ))
        .await;
        let invite = json!({ "to": gus.sid, "sealed": SEALED, "shares": [] });
        let post = ("POST", "/api/groups/{home}/invites", Some(invite));
        let none = c.changes(&w, &ann, post, StatusCode::NOT_FOUND).await;
        assert_eq!(none, nothing);
        assert_eq!(
            w.missing(&ann, c.id("home"), c.id("shop")).await,
            Vec::<Value>::new()
        );

        // What Ann's app shows of it: who is in it and who is invited, with all it needs to send
        // them something.
        let home = w.groups(&ann).await["groups"]
            .as_array()
            .unwrap()
            .iter()
            .find(|g| g["id"] == sid(c.id("home")))
            .unwrap()
            .clone();
        let info = |u: &User| {
            json!({ "id": u.sid, "email": u.email, "publicKey": u.public_key,
                "kemPublicKey": kem(u), "agentOf": null })
        };
        let of = |list: &str, u: &User| {
            let list = home[list].as_array().unwrap();
            list.iter().find(|p| p["id"] == u.sid).cloned().unwrap()
        };
        assert_eq!(home["members"].as_array().unwrap().len(), 4);
        assert_eq!(home["invited"].as_array().unwrap().len(), 2);
        assert_eq!(of("members", &bob), info(&bob));
        let mut invited = of("invited", &eve);
        let id = invited.as_object_mut().unwrap().remove("inviteId").unwrap();
        assert_eq!(invited, info(&eve));
        // (The ID withdraws it.)
        let path = format!("/api/groups/invites/{}", id.as_str().unwrap());
        assert_eq!(
            c.changes(&w, &ann, ("DELETE", &path, None), done)
                .await
                .len(),
            3
        );
    }
);

with_db!(
    who_sees_a_profile_doesn_t_see_who_else_does,
    async |url: String| {
        let w = world(&url);
        let (ann, bob, cy) = (w.user("ann").await, w.user("bob").await, w.user("cy").await);
        let profile = w.list(&ann).await;
        w.sql(&format!(
            "update spaces set kind = 'profile' where id = '{profile}';
             insert into space_members (space_id, user_id, role)
               values ('{profile}', '{}', 'viewer'), ('{profile}', '{}', 'viewer')",
            bob.id, cy.id
        ))
        .await;
        let shown = async |to: &User| {
            let mut ids = w.member_ids(to, profile).await;
            ids.sort_by_key(ToString::to_string);
            ids
        };
        let ids = |of: &[&User]| {
            let mut ids: Vec<_> = of.iter().map(|u| json!(u.sid)).collect();
            ids.sort_by_key(ToString::to_string);
            ids
        };
        assert_eq!(shown(&ann).await, ids(&[&ann, &bob, &cy]));
        assert_eq!(shown(&bob).await, ids(&[&ann, &bob]));
        assert_eq!(shown(&cy).await, ids(&[&ann, &cy]));
        let mut bobs = w.members(&bob, profile).await;
        bobs.as_object_mut().unwrap().remove("members");
        assert_eq!(bobs, json!({ "invited": [], "pending": [] }));
        // In a list everyone sees everyone.
        w.sql(&format!(
            "update spaces set kind = 'list' where id = '{profile}'"
        ))
        .await;
        assert_eq!(shown(&bob).await, ids(&[&ann, &bob, &cy]));
    }
);

with_db!(
    invited_by_email_is_whoever_isn_t_there_yet,
    async |url: String| {
        let w = world(&url);
        let (ann, bob) = (w.user("ann").await, w.user("bob").await);
        let (cy, dan) = (w.user("cy").await, w.user("dan").await);
        // Bob is in Ann's list and group, Cy only in others of hers.
        let (trip, shop) = (w.list(&ann).await, w.list(&ann).await);
        w.sql(&format!(
            "insert into space_members (space_id, user_id, role) values
               ('{trip}', '{0}', 'editor'), ('{shop}', '{1}', 'editor')",
            bob.id, cy.id
        ))
        .await;
        let home = w.group(&ann, &[&bob]).await;
        w.group(&ann, &[&cy]).await;
        let ask = async |by: &User, path: &str, email: &str| {
            let to = json!({ "email": email });
            w.call(by, "POST", &format!("/api/{path}/pending"), Some(to))
                .await
        };
        for path in [format!("spaces/{trip}"), format!("groups/{home}")] {
            let there = ask(&ann, &path, &bob.email).await;
            assert_eq!(there.body, r#"{"error":"already_member"}"#);
            let own = ask(&ann, &path, &ann.email).await;
            assert_eq!(own.body, r#"{"error":"self"}"#);
            for email in [&cy.email, "new@example.com"] {
                let a = ask(&ann, &path, email).await;
                assert_eq!(a.status, StatusCode::OK, "{}", a.body);
            }
            // Nobody from outside.
            let a = ask(&dan, &path, "new@example.com").await;
            assert_eq!(a.status, StatusCode::NOT_FOUND, "{}", a.body);
        }
        let a = ask(&bob, &format!("groups/{home}"), "x@example.com").await;
        assert_eq!(a.status, StatusCode::FORBIDDEN, "{}", a.body);

        // Asked again by the same person, a yes or no stays; asked by someone else, it's theirs to
        // answer anew.
        let of_cy = async || {
            let db = w.pool.get().await.unwrap();
            let r = db
                .query_one(
                    "select from_user, accepted_by, accepted_at is not null, declined_at is not null
                     from pending_shares where space_id = $1 and email_hmac = $2",
                    &[
                        &trip,
                        &w.state.data_key.email_lookup(&cy.email).unwrap(),
                    ],
                )
                .await
                .unwrap();
            (
                r.get::<_, Uuid>(0),
                r.get::<_, Option<Uuid>>(1),
                r.get::<_, bool>(2),
                r.get::<_, bool>(3),
            )
        };
        w.sql(&format!(
            "update pending_shares set accepted_by = '{}', accepted_at = now(), declined_at = now()
             where space_id = '{trip}'",
            cy.id
        ))
        .await;
        let path = format!("spaces/{trip}");
        ask(&ann, &path, &cy.email).await;
        assert_eq!(of_cy().await, (ann.id, Some(cy.id), true, true));
        ask(&bob, &path, &cy.email).await;
        assert_eq!(of_cy().await, (bob.id, None, false, false));
    }
);

with_db!(
    a_list_says_who_is_in_it_why_and_their_keys,
    async |url: String| {
        let w = world(&url);
        let (ann, bob, cy) = (w.user("ann").await, w.user("bob").await, w.user("cy").await);
        let (dan, eve) = (w.user("dan").await, w.user("eve").await);
        let (trip, shop) = (w.list(&ann).await, w.list(&ann).await);
        // Bob is in the trip through both groups, Cy through one. The other list is only Bob's
        // and Cy's through the second group.
        let home = w.group(&ann, &[&bob, &cy]).await;
        let work = w.group(&ann, &[&bob, &cy]).await;
        w.share_with_group(&ann, trip, home, &[&bob, &cy]).await;
        w.share_with_group(&ann, shop, work, &[&bob, &cy]).await;
        w.sql(&format!(
            "insert into space_groups (space_id, group_id, added_by)
               values ('{trip}', '{work}', '{ann}');
             insert into space_member_groups (space_id, user_id, group_id)
               values ('{trip}', '{bob}', '{work}') on conflict do nothing;
             delete from space_member_groups
               where space_id = '{trip}' and user_id = '{cy}' and group_id = '{work}'",
            ann = ann.id,
            bob = bob.id,
            cy = cy.id,
        ))
        .await;
        // Dan and his agent are invited; Eve's new key isn't an invitation.
        let agent = new_id();
        w.invite(&ann, trip, &dan, None).await;
        w.sql(&format!(
            "insert into users (id, owner_id) values ('{agent}', '{dan}');
             insert into user_keys (user_id, public_key, kem_public_key)
               values ('{agent}', 'agent key', 'agent kem');
             insert into space_shares (space_id, from_user, to_user, kind, sealed, created_at) values
               ('{trip}', '{ann}', '{agent}', 'invite', '{SEALED}', now() + interval '1 minute'),
               ('{trip}', '{ann}', '{eve}', 'key', '{SEALED}', now())",
            ann = ann.id,
            dan = dan.id,
            eve = eve.id,
        ))
        .await;
        let shown = w.members(&ann, trip).await;
        let member = |of: &User, role: &str, groups: &[Uuid]| {
            let mut groups: Vec<_> = groups.iter().map(ToString::to_string).collect();
            groups.sort();
            json!({
                "id": of.sid, "email": of.email, "publicKey": of.public_key,
                "kemPublicKey": kem(of), "role": role, "agentOf": null,
                "direct": groups.is_empty(), "groups": groups,
            })
        };
        assert_eq!(
            shown["members"],
            json!([
                member(&ann, "owner", &[]),
                member(&bob, "editor", &[home, work]),
                member(&cy, "editor", &[home]),
            ])
        );
        assert_eq!(shown["groups"], json!([home.to_string(), work.to_string()]));
        assert_eq!(
            shown["invited"],
            json!([
                { "id": dan.sid, "email": dan.email, "publicKey": dan.public_key,
                  "kemPublicKey": kem(&dan), "agentOf": null, "invitedBy": ann.sid },
                { "id": agent.to_string(), "email": null, "publicKey": "agent key",
                  "kemPublicKey": "agent kem", "agentOf": dan.sid, "invitedBy": ann.sid },
            ])
        );
        // In no group, it says nothing about any.
        let own = w.list(&ann).await;
        assert!(w.members(&ann, own).await.get("groups").is_none());
    }
);

with_db!(
    who_has_not_confirmed_the_address_invites_nobody_but_their_own_agent,
    async |url: String| {
        let w = world(&url);
        let (ann, bob) = (w.user("ann").await, w.user("bob").await);
        let list = w.list(&ann).await;
        let group = w.group(&ann, &[]).await;
        let (mine, theirs) = (new_id(), new_id());
        w.sql(&format!(
            "insert into users (id, owner_id) values ('{mine}', '{}'), ('{theirs}', '{}');
             insert into user_keys (user_id, public_key, kem_public_key)
               values ('{mine}', 'mine', 'mine'), ('{theirs}', 'theirs', 'theirs');
             update users set email_verified = false where id = '{}';",
            ann.id, bob.id, ann.id
        ))
        .await;
        let invite = async |to: Uuid| {
            let share = json!({ "to": to.to_string(), "kind": "invite", "sealed": SEALED });
            let path = format!("/api/spaces/{list}/shares");
            w.call(&ann, "POST", &path, Some(share)).await
        };
        // Whoever signs up with someone else's address could write to people in that name.
        for to in [bob.id, theirs] {
            let a = invite(to).await;
            assert_eq!(a.status, StatusCode::FORBIDDEN, "{}", a.body);
            assert_eq!(a.json()["error"], "email_unconfirmed");
        }
        for target in [format!("spaces/{list}"), format!("groups/{group}")] {
            let path = format!("/api/{target}/pending");
            let to = json!({ "email": "dan@example.com" });
            let a = w.call(&ann, "POST", &path, Some(to)).await;
            assert_eq!(a.status, StatusCode::FORBIDDEN, "{}", a.body);
            assert_eq!(a.json()["error"], "email_unconfirmed");
        }
        assert!(w.shares(&bob).await.is_empty());
        // The own agent is no stranger, and gets no mail.
        let a = invite(mine).await;
        assert_eq!(a.status, StatusCode::NO_CONTENT, "{}", a.body);
        // (Mails go out after the answer.)
        tokio::time::sleep(Duration::from_millis(200)).await;
        assert!(w.outbox.sent().is_empty());

        // An account without an address has none to confirm.
        w.sql(&format!(
            "update users set email_enc = null, email_hmac = null where id = '{}'",
            ann.id
        ))
        .await;
        let a = invite(bob.id).await;
        assert_eq!(a.status, StatusCode::NO_CONTENT, "{}", a.body);
        assert_eq!(w.shares(&bob).await.len(), 1);
    }
);

with_db!(
    whoever_leaves_a_list_takes_along_what_their_agent_sent_and_nothing_else,
    async |url: String| {
        let w = world(&url);
        let (ann, bob, cy) = (w.user("ann").await, w.user("bob").await, w.user("cy").await);
        let (trip, shop, bots) = (w.list(&ann).await, w.list(&ann).await, new_id());
        let (bot, second) = (new_id(), new_id());
        let mut sql = format!(
            "insert into users (id, owner_id) values ('{bot}', '{b}'), ('{second}', '{b}');
             insert into spaces (id, kind) values ('{bots}', 'list');
             insert into space_members (space_id, user_id, role)
               values ('{bots}', '{bot}', 'owner'), ('{bots}', '{b}', 'editor'),
                 ('{bots}', '{second}', 'editor');",
            b = bob.id,
        );
        for list in [trip, shop] {
            sql += &format!(
                "insert into space_members (space_id, user_id, role)
                   values ('{list}', '{b}', 'editor'), ('{list}', '{bot}', 'editor');
                 insert into space_shares (space_id, from_user, to_user, kind, sealed)
                   values ('{list}', '{bot}', '{c}', 'invite', '{SEALED}'),
                     ('{list}', '{a}', '{second}', 'invite', '{SEALED}');",
                a = ann.id,
                b = bob.id,
                c = cy.id,
            );
        }
        w.sql(&sql).await;
        let left = async |list: Uuid| -> Vec<Uuid> {
            let db = w.pool.get().await.unwrap();
            let rows = db
                .query(
                    "select user_id from space_members where space_id = $1
                     union all select to_user from space_shares where space_id = $1",
                    &[&list],
                )
                .await
                .unwrap();
            let mut ids: Vec<Uuid> = rows.iter().map(|r| r.get(0)).collect();
            ids.sort();
            ids
        };
        let sorted = |mut ids: Vec<Uuid>| {
            ids.sort();
            ids
        };

        // Out of the trip: his agents too, and nobody joins on their word any more.
        w.ok(&ann, "DELETE", &member_path(trip, bob.id), None).await;
        assert_eq!(left(trip).await, [ann.id]);
        let all = sorted(vec![ann.id, bob.id, bot, cy.id, second]);
        assert_eq!(left(shop).await, all);

        // Out of his own agent's list: a list keeps its owner.
        w.ok(&bob, "DELETE", &member_path(bots, bob.id), None).await;
        assert_eq!(left(bots).await, [bot]);
    }
);

with_db!(
    whoever_is_invited_gets_a_mail_that_says_what_to,
    async |url: String| {
        let w = world(&url);
        let (ann, bob) = (w.user("ann").await, w.user("bob").await);
        let (cy, dan) = (w.user("cy").await, w.user("dan").await);
        let list = w.list(&ann).await;
        w.sql(&format!(
            "update users set locale = 'de' where id = '{}'",
            dan.id
        ))
        .await;
        let invite = async |to: &User, role: &str| {
            let share = json!({ "to": to.sid, "kind": "invite", "sealed": SEALED, "role": role });
            let path = format!("/api/spaces/{list}/shares");
            w.ok(&ann, "POST", &path, Some(share)).await;
        };
        // Sent in the background, after the answer.
        let subjects = async |to: &User, count: usize| {
            for _ in 0..1000 {
                let sent = w.outbox.sent();
                let got: Vec<_> = sent.into_iter().filter(|m| m.to == to.email).collect();
                if got.len() >= count {
                    return got.into_iter().map(|m| m.subject).collect::<Vec<_>>();
                }
                tokio::time::sleep(Duration::from_millis(20)).await;
            }
            panic!("no mail to {}", to.email);
        };

        // To work in it, to watch, and in their own language.
        invite(&bob, "editor").await;
        invite(&cy, "viewer").await;
        invite(&dan, "editor").await;
        let from = &ann.email;
        let list_mail = format!("{from} invited you to a list");
        assert_eq!(subjects(&bob, 1).await, [list_mail]);
        let watch = format!("{from} invited you to watch");
        assert_eq!(subjects(&cy, 1).await, [watch]);
        let german = format!("{from} hat dich zu einer Liste eingeladen");
        assert_eq!(subjects(&dan, 1).await, [german]);

        // Nobody's inbox is flooded by inviting them again and again.
        for n in 2..=5 {
            invite(&bob, "editor").await;
            assert_eq!(subjects(&bob, n).await.len(), n);
        }
        invite(&bob, "editor").await;
        tokio::time::sleep(Duration::from_millis(200)).await;
        assert_eq!(subjects(&bob, 5).await.len(), 5);
        assert_eq!(w.shares(&bob).await.len(), 1);
    }
);

with_db!(
    an_invitation_that_no_longer_counts_is_neither_shown_nor_accepted,
    async |url: String| {
        let w = world(&url);
        let (ann, bob, cy) = (w.user("ann").await, w.user("bob").await, w.user("cy").await);
        // Bob, an editor, invited Cy to each; then something happened to it.
        let mut lists = Vec::new();
        for _ in 0..6 {
            let list = w.list(&ann).await;
            w.sql(&format!(
                "insert into space_members (space_id, user_id, role)
                   values ('{list}', '{}', 'editor')",
                bob.id
            ))
            .await;
            w.invite(&bob, list, &cy, None).await;
            lists.push(list);
        }
        let shown = w.shares(&cy).await;
        assert_eq!(shown.len(), 6);
        let [fine, watching, gone, deleted, old_key, empty] = lists[..] else {
            panic!()
        };
        w.sql(&format!(
            "update space_members set role = 'viewer'
               where space_id = '{watching}' and user_id = '{b}';
             delete from space_members where space_id = '{gone}' and user_id = '{b}';
             update spaces set deleted_at = now() where id = '{deleted}';
             update space_shares set created_at = now() - interval '1 day'
               where space_id = '{old_key}';
             update space_shares set sealed = '' where space_id = '{empty}';",
            b = bob.id
        ))
        .await;
        // (Cy has had new keys since the one: nothing opens it any more.)
        let left = w.shares(&cy).await;
        assert_eq!(left.len(), 1, "{left:?}");
        assert_eq!(left[0]["spaceId"], sid(fine));

        // Cy's app still has the ids from before.
        for share in &shown {
            let id = share["id"].as_str().unwrap();
            let path = format!("/api/shares/{id}/accept");
            if [sid(old_key), sid(empty)].contains(&share["spaceId"]) {
                continue;
            }
            let a = w.call(&cy, "POST", &path, None).await;
            let want = if share["spaceId"] == sid(fine) {
                StatusCode::NO_CONTENT
            } else {
                StatusCode::NOT_FOUND
            };
            assert_eq!(a.status, want, "{}", a.body);
        }
        let db = w.pool.get().await.unwrap();
        let of_cy = "select space_id from space_members where user_id = $1 and space_id = any($2)";
        let rows = db.query(of_cy, &[&cy.id, &lists]).await.unwrap();
        let mine: Vec<Uuid> = rows.iter().map(|r| r.get(0)).collect();
        assert_eq!(mine, [fine]);
    }
);

with_db!(
    a_list_taken_out_of_a_group_keeps_who_was_added_themselves,
    async |url: String| {
        let w = world(&url);
        let (ann, bob, cy) = (w.user("ann").await, w.user("bob").await, w.user("cy").await);
        let all = [&ann, &bob, &cy];
        let group = w.group(&ann, &[&bob, &cy]).await;
        let (trip, shop) = (w.list(&ann).await, w.list(&ann).await);
        // Bob is invited twice: himself, and with the group (from before he took the first).
        w.invite(&ann, trip, &bob, None).await;
        let own = w.shares(&bob).await[0]["id"].as_str().unwrap().to_owned();
        w.share_with_group(&ann, trip, group, &[&cy]).await;
        w.sql(&format!(
            "insert into space_members (space_id, user_id, role, direct)
               values ('{trip}', '{b}', 'editor', false);
             insert into space_member_groups (space_id, user_id, group_id)
               values ('{trip}', '{b}', '{group}');",
            b = bob.id
        ))
        .await;
        let path = format!("/api/shares/{own}/accept");
        w.ok(&bob, "POST", &path, None).await;
        w.share_with_group(&ann, shop, group, &[&bob, &cy]).await;

        let unlink = async |list: Uuid| {
            let path = format!("/api/spaces/{list}/groups/{group}");
            w.ok(&ann, "DELETE", &path, None).await;
        };
        unlink(trip).await;
        assert_eq!(w.who(trip, &ann, &all).await, ["ann", "bob"]);
        assert_eq!(w.who(shop, &ann, &all).await, ["ann", "bob", "cy"]);
        // The other list still knows whom the group brought.
        unlink(shop).await;
        assert_eq!(w.who(shop, &ann, &all).await, ["ann"]);
        assert_eq!(w.who(trip, &ann, &all).await, ["ann", "bob"]);
    }
);

with_db!(
    an_invited_address_gets_the_mail_that_fits_its_account,
    async |url: String| {
        for discovery in ["on", "off"] {
            let w = world_with(&url, one_connection(&url), discovery);
            // Nobody has the address; an account that hasn't confirmed it; one that never set up
            // its keys; one that is ready.
            let accounts = ["nobody", "unconfirmed", "no_key", "ready"];
            for (group, what) in [(false, "a list"), (true, "a group")] {
                let ann = w.user("ann").await;
                let path = if group {
                    format!("/api/groups/{}/pending", w.group(&ann, &[]).await)
                } else {
                    format!("/api/spaces/{}/pending", w.list(&ann).await)
                };
                let mut to = Vec::new();
                for account in accounts {
                    if account == "nobody" {
                        to.push(format!("nobody-{}@example.com", new_id().simple()));
                        continue;
                    }
                    let user = w.user(account).await;
                    if account == "unconfirmed" {
                        w.sql(&format!(
                            "update users set email_verified = false where id = '{}'",
                            user.id
                        ))
                        .await;
                    } else if account == "no_key" {
                        w.sql(&format!(
                            "delete from user_keys where user_id = '{}'",
                            user.id
                        ))
                        .await;
                    }
                    to.push(user.email);
                }
                // The one that may get none is asked first, so a wrong mail is there by the end.
                for email in to.iter().rev() {
                    let body = Some(json!({ "email": email }));
                    let a = w.call(&ann, "POST", &path, body).await;
                    // The same answer for all: it doesn't tell who has an account.
                    assert_eq!(a.status, StatusCode::OK, "{}", a.body);
                    assert_eq!(a.json(), json!({ "via": "email" }));
                }
                let from = &ann.email;
                let (wants, invited) = if group {
                    ("wants to add you to a group", "invited you to a group")
                } else {
                    ("wants to share a list with you", "invited you to a list")
                };
                let mut want = vec![
                    (to[0].clone(), format!("{from} {wants}")),
                    (to[1].clone(), format!("{from} {wants}: confirm your email")),
                    (to[2].clone(), format!("{from} {invited}")),
                ];
                // With user discovery the inviter's app sends a real invitation instead.
                if discovery == "off" {
                    want.push((to[3].clone(), format!("{from} {invited}")));
                }
                want.sort();
                let mut got = Vec::new();
                for _ in 0..1000 {
                    got = w.outbox.sent();
                    got.retain(|m| to.contains(&m.to));
                    if got.len() >= want.len() {
                        break;
                    }
                    tokio::time::sleep(Duration::from_millis(20)).await;
                }
                // Only who has no account gets a link to make one; a link would confirm the
                // address for whoever signed up with it.
                for m in &got {
                    assert_eq!(m.text.contains("#token="), m.to == to[0], "{}", m.text);
                }
                let mut got: Vec<_> = got.into_iter().map(|m| (m.to, m.subject)).collect();
                got.sort();
                assert_eq!(got, want, "{what}, discovery {discovery}");
            }
        }
    }
);

with_db!(
    an_editor_takes_back_only_an_invitation_that_is_still_open,
    async |url: String| {
        let w = world(&url);
        let (ann, bob, cy) = (w.user("ann").await, w.user("bob").await, w.user("cy").await);
        let dan = w.user("dan").await;
        let list = w.list(&ann).await;
        for user in [&bob, &dan] {
            w.invite(&ann, list, user, None).await;
            w.join(user, list).await;
        }

        // Bob invites Cy again (the list has a new key since): Cy sees one invitation, the newest.
        w.invite(&bob, list, &cy, None).await;
        let newer = "AmEgbmV3ZXIga2V5";
        let share = json!({ "to": cy.sid, "kind": "invite", "sealed": newer });
        let path = format!("/api/spaces/{list}/shares");
        w.ok(&bob, "POST", &path, Some(share)).await;
        let shown = w.shares(&cy).await;
        assert_eq!(shown.len(), 1, "{shown:?}");
        assert_eq!(shown[0]["sealed"], newer);
        // Everyone in the list sees what Cy will be.
        let role = json!({ "role": "viewer" });
        w.ok(&ann, "PUT", &member_path(list, cy.id), Some(role))
            .await;
        assert_eq!(w.members(&dan, list).await["invited"][0]["role"], "viewer");
        w.ok(&bob, "DELETE", &member_path(list, cy.id), None).await;
        assert!(w.shares(&cy).await.is_empty());

        // An invitation left over from before Dan joined, and a key Bob sent when he owned the
        // list: neither lets him throw anyone out.
        for (to, kind) in [(&dan, "invite"), (&cy, "key")] {
            w.sql(&format!(
                "insert into space_shares (space_id, from_user, to_user, kind, sealed)
                   values ('{list}', '{}', '{}', '{kind}', '{SEALED}')",
                bob.id, to.id
            ))
            .await;
            let path = member_path(list, to.id);
            let a = w.call(&bob, "DELETE", &path, None).await;
            assert_eq!(a.status, StatusCode::FORBIDDEN, "{kind}: {}", a.body);
            assert_eq!(a.json()["error"], "not_owner");
        }
        assert_eq!(
            w.who(list, &ann, &[&ann, &bob, &cy, &dan]).await,
            ["ann", "bob", "dan"]
        );

        // As a viewer Bob's invitations are gone, but not the key: nobody else could send it.
        let role = json!({ "role": "viewer" });
        w.ok(&ann, "PUT", &member_path(list, bob.id), Some(role))
            .await;
        assert!(w.shares(&dan).await.is_empty());
        let left = w.shares(&cy).await;
        assert_eq!(left.len(), 1, "{left:?}");
        assert_eq!(left[0]["kind"], "key");

        // A deleted list tells nobody who was in it.
        w.sql(&format!(
            "update spaces set deleted_at = now() where id = '{list}'"
        ))
        .await;
        for user in [&ann, &dan] {
            let a = w.get(user, &format!("/api/spaces/{list}/members")).await;
            assert_eq!(a.status, StatusCode::NOT_FOUND, "{}", a.body);
        }
    }
);

with_db!(an_agent_invites_nobody_to_a_list, async |url: String| {
    let w = world(&url);
    let (ann, bob, cy) = (w.user("ann").await, w.user("bob").await, w.user("cy").await);
    let list = w.list(&ann).await;
    w.invite(&ann, list, &bob, None).await;
    w.join(&bob, list).await;
    let invite = json!({ "to": cy.sid, "kind": "invite", "sealed": SEALED });
    let path = format!("/api/spaces/{list}/shares");
    // The same editor, now someone's agent.
    w.sql(&format!(
        "update users set owner_id = '{}' where id = '{}'",
        ann.id, bob.id
    ))
    .await;
    let a = w.call(&bob, "POST", &path, Some(invite)).await;
    assert_eq!(a.status, StatusCode::FORBIDDEN, "{}", a.body);
    assert_eq!(a.json()["error"], "agent_cannot_invite");
    assert!(w.shares(&cy).await.is_empty());
});

with_db!(
    coming_back_to_one_list_undoes_no_other_leaving,
    async |url: String| {
        let w = world(&url);
        let t = two_groups(&w).await;
        let [ann, bob, cy, _] = &t.people;
        for (user, list) in [(bob, t.trip), (bob, t.shop), (cy, t.trip)] {
            w.ok(user, "DELETE", &member_path(list, user.id), None)
                .await;
        }
        assert!(w.missing(ann, t.home, t.trip).await.is_empty());

        // Bob comes back to the trip: he isn't asked for the shop again, nor Cy for the trip.
        w.invite(ann, t.trip, bob, None).await;
        w.join(bob, t.trip).await;
        assert!(w.missing(ann, t.home, t.shop).await.is_empty());
        assert!(w.missing(ann, t.home, t.trip).await.is_empty());
        assert!(w.missing(ann, t.work, t.trip).await.is_empty());
    }
);

with_db!(
    a_handover_changes_no_one_else_s_rights,
    async |url: String| {
        let w = world(&url);
        let (ann, bob, cy) = (w.user("ann").await, w.user("bob").await, w.user("cy").await);
        let list = w.list(&ann).await;
        for user in [&bob, &cy] {
            w.invite(&ann, list, user, None).await;
            w.join(user, list).await;
        }
        let role = json!({ "role": "viewer" });
        w.ok(&ann, "PUT", &member_path(list, cy.id), Some(role))
            .await;
        let to = json!({ "to": bob.sid });
        let path = format!("/api/spaces/{list}/owner");
        w.ok(&ann, "POST", &path, Some(to.clone())).await;
        let members = w.members(&bob, list).await["members"].clone();
        let role_of = |u: &User| {
            let of = |m: &&Value| m["id"] == u.sid.as_str();
            members.as_array().unwrap().iter().find(of).unwrap()["role"].clone()
        };
        // Whoever could only look at it still can't change it.
        assert_eq!(
            [role_of(&ann), role_of(&bob), role_of(&cy)],
            ["editor", "owner", "viewer"]
        );
        // One that was deleted has nothing to hand on.
        w.sql(&format!(
            "update spaces set deleted_at = now() where id = '{list}'"
        ))
        .await;
        let to = json!({ "to": ann.sid });
        let a = w.call(&bob, "POST", &path, Some(to)).await;
        assert_eq!(a.status, StatusCode::NOT_FOUND, "{}", a.body);
    }
);

with_db!(
    nobody_invites_without_end_but_new_keys_always_go_out,
    async |url: String| {
        let w = world(&url);
        let (ann, bob, cy) = (w.user("ann").await, w.user("bob").await, w.user("cy").await);
        let list = w.list(&ann).await;
        w.invite(&ann, list, &bob, None).await;
        w.join(&bob, list).await;
        for _ in 1..100 {
            w.invite(&ann, list, &cy, None).await;
        }
        let path = format!("/api/spaces/{list}/shares");
        let share = json!({ "to": cy.sid, "kind": "invite", "sealed": SEALED });
        let a = w.call(&ann, "POST", &path, Some(share)).await;
        assert_eq!(a.status, StatusCode::TOO_MANY_REQUESTS, "{}", a.body);
        // Without the list's new key Bob couldn't read what comes next.
        let share = json!({ "to": bob.sid, "kind": "key", "sealed": SEALED });
        w.ok(&ann, "POST", &path, Some(share)).await;
    }
);

with_db!(
    declining_what_a_group_shares_is_for_good_and_a_direct_invitation_isn_t,
    async |url: String| {
        let w = world(&url);
        let t = two_groups(&w).await;
        let [ann, bob, _, dan] = &t.people;
        let new = w.list(ann).await;
        let path = format!("/api/spaces/{new}/groups");
        let group = json!({ "group": t.home.to_string() });
        w.ok(ann, "POST", &path, Some(group)).await;
        let decline = async |user: &User| {
            let share = w.shares(user).await[0]["id"].as_str().unwrap().to_owned();
            w.ok(user, "DELETE", &format!("/api/shares/{share}"), None)
                .await;
        };
        let missing = async |user: &User| {
            let all = w.missing(ann, t.home, new).await;
            all.contains(&json!(user.sid))
        };
        assert!(missing(bob).await && missing(dan).await);
        // Bob says no to what the group shares: its people aren't asked to invite him again.
        w.invite(ann, new, bob, Some(t.home)).await;
        decline(bob).await;
        assert!(!missing(bob).await);
        // Dan says no to an invitation of his own; that says nothing about the group's.
        w.invite(ann, new, dan, None).await;
        decline(dan).await;
        assert!(missing(dan).await);
    }
);

with_db!(
    a_profile_goes_only_to_whom_a_list_is_shared_with_now,
    async |url: String| {
        let w = world(&url);
        let (ann, bob) = (w.user("ann").await, w.user("bob").await);
        let list = w.list(&ann).await;
        w.invite(&ann, list, &bob, None).await;
        w.join(&bob, list).await;
        // The profiles they made, one of which Bob has already.
        let profiles = [new_id(), new_id()];
        for p in profiles {
            w.sql(&format!(
                "insert into spaces (id, kind) values ('{p}', 'profile');
                 insert into space_members (space_id, user_id, role)
                   values ('{p}', '{}', 'owner')",
                ann.id
            ))
            .await;
        }
        w.sql(&format!(
            "insert into space_members (space_id, user_id, role)
               values ('{}', '{}', 'viewer')",
            profiles[0], bob.id
        ))
        .await;
        let share = json!({ "to": bob.sid, "kind": "profile", "sealed": SEALED });
        let path = format!("/api/spaces/{}/shares", profiles[1]);
        w.ok(&ann, "POST", &path, Some(share.clone())).await;
        // The list they shared is deleted: they have nothing together any more.
        w.sql(&format!(
            "update spaces set deleted_at = now() where id = '{list}'"
        ))
        .await;
        let a = w.call(&ann, "POST", &path, Some(share)).await;
        assert_eq!(a.status, StatusCode::FORBIDDEN, "{}", a.body);
        assert_eq!(a.json()["error"], "no_shared_list");
    }
);

with_db!(
    only_its_owner_puts_an_agent_into_a_list,
    async |url: String| {
        let w = world(&url);
        let (ann, bob) = (w.user("ann").await, w.user("bob").await);
        let agent = w.user("agent").await;
        w.sql(&format!(
            "update users set owner_id = '{}' where id = '{}'",
            ann.id, agent.id
        ))
        .await;
        let invite = json!({ "to": agent.sid, "kind": "invite", "sealed": SEALED });
        let theirs = w.list(&bob).await;
        let path = format!("/api/spaces/{theirs}/shares");
        let a = w.call(&bob, "POST", &path, Some(invite)).await;
        assert_eq!(a.status, StatusCode::FORBIDDEN, "{}", a.body);
        assert_eq!(a.json()["error"], "not_your_agent");
        assert!(w.shares(&agent).await.is_empty());
        // Ann's own list is hers to give it.
        let hers = w.list(&ann).await;
        w.invite(&ann, hers, &agent, None).await;
        w.join(&agent, hers).await;
    }
);

with_db!(
    an_invitation_names_only_a_group_the_list_is_shared_with,
    async |url: String| {
        let w = world(&url);
        let (ann, bob, cy) = (w.user("ann").await, w.user("bob").await, w.user("cy").await);
        let list = w.list(&ann).await;
        let (shared, other) = (w.group(&ann, &[&bob]).await, w.group(&ann, &[&cy]).await);
        w.share_with_group(&ann, list, shared, &[]).await;
        let path = format!("/api/spaces/{list}/shares");
        // Cy's group doesn't have the list, and the one that has it is without Cy.
        for group in [shared, other] {
            let invite = json!({
                "to": cy.sid, "kind": "invite", "sealed": SEALED, "group": group.to_string() });
            let a = w.call(&ann, "POST", &path, Some(invite)).await;
            assert_eq!(a.status, StatusCode::CONFLICT, "{}", a.body);
            assert_eq!(a.json()["error"], "not_in_group");
        }
        assert!(w.shares(&cy).await.is_empty());
        w.invite(&ann, list, &bob, Some(shared)).await;
    }
);

with_db!(
    a_group_s_new_name_shows_at_once_to_its_people_and_only_them,
    async |url: String| {
        let w = world(&url);
        let (ann, bob) = (w.user("ann").await, w.user("bob").await);
        let (cy, dan) = (w.user("cy").await, w.user("dan").await);
        let group = w.group(&ann, &[&bob]).await;
        w.invite_to_group(&ann, group, &cy, &[]).await;
        // Someone in another group of Ann's, and someone invited to it.
        let other = w.group(&ann, &[&dan]).await;
        let eve = w.user("eve").await;
        w.invite_to_group(&ann, other, &eve, &[]).await;
        let people = [&bob, &cy, &dan, &eve];
        let open = people.map(|u| w.state.feed.subscribe(&u.sid, None));
        let names = json!({ "names": [{ "user": bob.sid, "sealed": "AmI=" }] });
        w.ok(
            &ann,
            "PUT",
            &format!("/api/groups/{group}/names"),
            Some(names),
        )
        .await;
        let heard = open.map(|o| o.events.take().is_some());
        assert_eq!(heard, [true, true, false, false]);
    }
);

/// What `POST /api/sync/…` answers.
async fn sync<T: serde::de::DeserializeOwned>(
    w: &World,
    user: &User,
    path: &str,
    body: Vec<u8>,
) -> T {
    let req = Request::builder()
        .method("POST")
        .uri(path)
        .header("host", "app.test")
        .header("x-forwarded-for", "198.18.0.1")
        .header("authorization", format!("Bearer {}", user.token))
        .header("content-type", WIRE_TYPE)
        .body(Body::from(body))
        .unwrap();
    let res = w.app.clone().oneshot(req).await.unwrap();
    assert_eq!(res.status(), StatusCode::OK);
    let bytes = res.into_body().collect().await.unwrap().to_bytes();
    decode_wire(&bytes).unwrap()
}

with_db!(
    a_change_and_a_deletion_show_at_once_on_the_other_s_open_app,
    async |url: String| {
        let w = world(&url);
        let (ann, bob) = (w.user("ann").await, w.user("bob").await);
        let list = w.list(&ann).await;
        w.invite(&ann, list, &bob, None).await;
        w.join(&bob, list).await;

        // Bob has the app open.
        let req = Request::builder()
            .uri("/api/sync/events")
            .header("host", "app.test")
            .header("x-forwarded-for", "198.18.0.1")
            .header("authorization", format!("Bearer {}", bob.token))
            .body(Body::empty())
            .unwrap();
        let res = w.app.clone().oneshot(req).await.unwrap();
        assert_eq!(res.status(), StatusCode::OK);
        // A proxy in between that kept the events back would hold up every change.
        assert_eq!(res.headers()["x-accel-buffering"], "no");
        assert_eq!(res.headers()["cache-control"], "no-store");
        let mut body = res.into_body();
        let mut next = async |wait: u64| {
            let frame = tokio::time::timeout(Duration::from_millis(wait), body.frame()).await;
            let data = frame.ok()?.unwrap().unwrap().into_data().unwrap();
            Some(String::from_utf8(data.to_vec()).unwrap())
        };
        assert!(next(5_000).await.unwrap().starts_with("event: ready\n"));

        let id = new_id().to_string();
        let mut ciphertext = vec![ensydo_kernel::record_crypto::RECORD_FORMAT_VERSION];
        ciphertext.extend_from_slice(&[7; 40]);
        let push = async |records: Vec<PushRecord>, purges: Vec<Purge>| -> PushResponse {
            let body = encode_wire(&PushRequest {
                push_id: None,
                protocol: Some(SYNC_PROTOCOL),
                records,
                purges,
                delete_spaces: vec![],
            });
            sync(&w, &ann, "/api/sync/push", body.unwrap()).await
        };
        let record = PushRecord {
            space_id: list.to_string(),
            id: id.clone(),
            key_id: format!("{list}:1"),
            ciphertext,
            base_seq: 0,
            create_only: None,
            trashed: None,
            trashed_anew: None,
        };
        assert_eq!(push(vec![record], vec![]).await.accepted.len(), 1);
        let told = Some("event: sync\ndata: \n\n".to_owned());
        assert_eq!(next(5_000).await, told);
        // Told once: an app that heard it over and over would sync without end.
        assert_eq!(next(200).await, None);

        let purge = Purge {
            space_id: list.to_string(),
            id: id.clone(),
            base_seq: None,
        };
        assert_eq!(push(vec![], vec![purge]).await.purged.len(), 1);
        assert_eq!(next(5_000).await, told);
        assert_eq!(next(200).await, None);

        let body = encode_wire(&json!({ "protocol": SYNC_PROTOCOL, "cursors": {} }));
        let page: PullResponse = sync(&w, &bob, "/api/sync/pull", body.unwrap()).await;
        let gone = |p: &PurgedRecord| p.id == id;
        assert!(page.records.iter().all(|r| r.id != id));
        assert!(page.purged.iter().any(gone));
        // The app may leave its Trash to this server.
        assert_eq!(page.trash, Some(true));
    }
);

with_db!(
    an_app_that_never_got_its_push_s_answer_asks_what_was_taken,
    async |url: String| {
        let w = world(&url);
        let (ann, bob) = (w.user("ann").await, w.user("bob").await);
        let list = w.list(&ann).await;
        w.invite(&ann, list, &bob, None).await;
        w.join(&bob, list).await;
        let (task, own_task) = (new_id().to_string(), new_id().to_string());
        let push = async |who: &User, name: Option<&str>, to: &[(Uuid, u64)]| -> PushResponse {
            let mut ciphertext = vec![ensydo_kernel::record_crypto::RECORD_FORMAT_VERSION];
            ciphertext.extend_from_slice(&[7; 40]);
            let record = |(space, base_seq): &(Uuid, u64)| PushRecord {
                space_id: space.to_string(),
                // One of its own in each space.
                id: if *space == list {
                    task.clone()
                } else {
                    own_task.clone()
                },
                key_id: if *space == list {
                    format!("{list}:1")
                } else {
                    "master".into()
                },
                ciphertext: ciphertext.clone(),
                base_seq: *base_seq,
                create_only: None,
                trashed: None,
                trashed_anew: None,
            };
            let body = encode_wire(&PushRequest {
                protocol: Some(SYNC_PROTOCOL),
                records: to.iter().map(record).collect(),
                purges: vec![],
                delete_spaces: vec![],
                push_id: name.map(str::to_owned),
            });
            sync(&w, who, "/api/sync/push", body.unwrap()).await
        };
        let asked = async |who: &User, names: &[&str]| {
            let body = json!({ "protocol": SYNC_PROTOCOL, "cursors": {}, "pushed": names });
            let body = encode_wire(&body).unwrap();
            let page: PullResponse = sync(&w, who, "/api/sync/pull", body).await;
            page.pushed
        };
        let names: [String; 4] = std::array::from_fn(|_| new_id().to_string());
        let [first, second, third, of_bob] = names.each_ref().map(String::as_str);

        assert_eq!(asked(&ann, &[first]).await, []);
        let taken = push(&ann, Some(&first.to_uppercase()), &[(list, 0)])
            .await
            .accepted;
        assert_eq!(taken.len(), 1);
        let noted = [Pushed {
            push_id: first.to_owned(),
            accepted: taken.clone(),
        }];
        assert_eq!(asked(&ann, &[second, first]).await, noted);
        // Only what's asked about, and only by the session that sent it.
        assert_eq!(asked(&ann, &[]).await, []);
        assert_eq!(asked(&ann, &[second]).await, []);
        assert_eq!(asked(&bob, &[first]).await, []);

        // The request arrived twice: the second time it finds its own version there.
        let again = push(&ann, Some(first), &[(list, 0)]).await;
        assert_eq!((again.accepted.len(), again.conflicts.len()), (0, 1));
        // Nor do another push that wrote nothing, one without a name or somebody else's.
        assert_eq!(
            push(&ann, Some(second), &[(list, 0)]).await.accepted.len(),
            0
        );
        let seq = push(&ann, None, &[(list, taken[0].seq)]).await.accepted[0].seq;
        let seq = push(&bob, Some(of_bob), &[(list, seq)]).await.accepted[0].seq;
        assert_eq!(asked(&ann, &[first, second]).await, noted);
        assert_eq!(asked(&bob, &[of_bob]).await[0].push_id, of_bob);

        // The next one takes its place there: the app pulled before it. Not in another space.
        let own = ann.id;
        let taken = push(&ann, Some(third), &[(list, seq), (own, 0)])
            .await
            .accepted;
        assert_eq!(taken.len(), 2);
        assert_eq!(asked(&ann, &[first]).await, []);
        let fourth = new_id().to_string();
        let last = push(&ann, Some(&fourth), &[(own, taken[1].seq)]).await;
        assert_eq!(last.accepted.len(), 1);
        let mut now = asked(&ann, &[third, &fourth]).await;
        now.sort_by_key(|p| p.push_id != third);
        assert_eq!(
            (now[0].push_id.as_str(), &now[0].accepted[..]),
            (third, &taken[..1])
        );
        assert_eq!(
            (now[1].push_id.as_str(), &now[1].accepted),
            (&*fourth, &last.accepted)
        );

        // What's stored doesn't say whose push it was, nor that two spaces' came from one app.
        let db = w.pool.get().await.unwrap();
        let of_a_session = db
            .query_one(
                "select count(*) from last_pushes p, sessions s
                 where p.slot in (s.token_hash, sha256(s.token_hash),
                   sha256(s.id::text::bytea), sha256(s.user_id::text::bytea))",
                &[],
            )
            .await
            .unwrap();
        assert_eq!(of_a_session.get::<_, i64>(0), 0);
        let rows = db
            .query_one(
                "select count(*), count(distinct slot), count(distinct push) from last_pushes",
                &[],
            )
            .await
            .unwrap();
        let counted: [i64; 3] = std::array::from_fn(|i| rows.get(i));
        assert_eq!(counted, [3; 3]);
    }
);

impl World {
    /// A browser of `user` with notifications on.
    async fn browser(&self, user: &User) -> String {
        let endpoint = format!("https://push.example.test/{}", new_id());
        let db = self.pool.get().await.unwrap();
        db.execute(
            "insert into push_subscriptions (endpoint, session_id, user_id, p256dh, auth)
             select $1, id, user_id, 'BPpublic', 'secret' from sessions where user_id = $2",
            &[&endpoint, &user.id],
        )
        .await
        .unwrap();
        endpoint
    }

    /// The pushes since the last call, once as many as `expected` are there (and then no more).
    async fn pushed(&self, expected: usize) -> Vec<(String, String)> {
        for _ in 0..100 {
            if self.pushed.sent.lock().unwrap().len() >= expected {
                break;
            }
            tokio::time::sleep(Duration::from_millis(20)).await;
        }
        tokio::time::sleep(Duration::from_millis(150)).await;
        std::mem::take(&mut *self.pushed.sent.lock().unwrap())
    }

    /// A phone of `user` that sleeps until it's woken.
    async fn phone(&self, user: &User) {
        let db = self.pool.get().await.unwrap();
        db.execute(
            "insert into wake_subscriptions (session_id, user_id, transport, endpoint, p256dh, auth)
             select id, user_id, 'unifiedpush', 'https://up.example.test/' || id, 'k', 'k'
             from sessions where user_id = $1",
            &[&user.id],
        )
        .await
        .unwrap();
    }

    /// The wakes since the last call, once one is there (and then no more).
    async fn woken(&self) -> Vec<(Uuid, Urgency)> {
        for _ in 0..100 {
            if !self.woken.0.lock().unwrap().is_empty() {
                break;
            }
            tokio::time::sleep(Duration::from_millis(20)).await;
        }
        tokio::time::sleep(Duration::from_millis(50)).await;
        std::mem::take(&mut *self.woken.0.lock().unwrap())
    }

    /// An invitation as the apps send one: `asks` when the invitee has to answer it.
    async fn invite_asking(&self, by: &User, list: Uuid, to: &User, asks: bool) {
        let share = json!({ "to": to.sid, "kind": "invite", "sealed": SEALED, "asks": asks });
        let path = format!("/api/spaces/{list}/shares");
        self.ok(by, "POST", &path, Some(share)).await;
    }

    /// The limits' counters start over.
    async fn later(&self) {
        self.sql("delete from rate_limits").await;
    }
}

/// All a push says of an invitation.
const NOTICE: &str = r#"{"type":"invitation"}"#;

with_db!(
    an_invitation_to_answer_is_pushed_once_without_saying_whose,
    async |url: String| {
        let w = world(&url);
        let (ann, bob) = (w.user("ann").await, w.user("bob").await);
        let phone = w.browser(&bob).await;
        w.browser(&ann).await;
        let to_bob = [(phone.clone(), NOTICE.to_owned())];

        let list = w.list(&ann).await;
        w.invite_asking(&ann, list, &bob, true).await;
        assert_eq!(w.pushed(1).await, to_bob);
        // Sent again (it replaces the open one): Bob was told.
        w.later().await;
        w.invite_asking(&ann, list, &bob, true).await;
        // A list inside one he's in joins by itself, and an older app doesn't say.
        w.invite_asking(&ann, w.list(&ann).await, &bob, false).await;
        w.invite(&ann, w.list(&ann).await, &bob, None).await;
        assert_eq!(w.pushed(0).await, []);

        // Groups: the invitation, once; it carries its lists.
        w.later().await;
        let group = w.group(&ann, &[]).await;
        w.invite_to_group(&ann, group, &bob, &[]).await;
        assert_eq!(w.pushed(1).await, to_bob);
        w.invite_to_group(&ann, group, &bob, &[]).await;
        assert_eq!(w.pushed(0).await, []);

        // Notifications off on that device: nothing to send to.
        w.later().await;
        w.sql(&format!(
            "delete from push_subscriptions where user_id = '{}'",
            bob.id
        ))
        .await;
        w.invite_asking(&ann, w.list(&ann).await, &bob, true).await;
        assert_eq!(w.pushed(0).await, []);
    }
);

with_db!(
    nobody_is_flooded_with_notices_of_invitations,
    async |url: String| {
        let w = world(&url);
        let bob = w.user("bob").await;
        w.browser(&bob).await;
        // Taking an invitation back and sending it again: three a day from one person.
        let ann = w.user("ann").await;
        let list = w.list(&ann).await;
        for _ in 0..8 {
            w.invite_asking(&ann, list, &bob, true).await;
            let path = format!("/api/spaces/{list}/members/{}", bob.id);
            w.ok(&ann, "DELETE", &path, None).await;
        }
        assert_eq!(w.pushed(3).await.len(), 3);
        // Five an hour from everyone together; what Ann sent over hers took none of them.
        for name in ["cy", "dan", "eve", "fay"] {
            let by = w.user(name).await;
            w.invite_asking(&by, w.list(&by).await, &bob, true).await;
        }
        assert_eq!(w.pushed(2).await.len(), 2);
        // The invitations themselves all came.
        assert_eq!(w.shares(&bob).await.len(), 4);
    }
);

with_db!(
    a_handful_of_accounts_cannot_ring_a_browser_all_day,
    async |url: String| {
        let w = world(&url);
        let bob = w.user("bob").await;
        w.browser(&bob).await;
        // Within everyone's own limit, and an hour apart: ten a day in all.
        for (hour, expected) in [5, 5, 0, 0].into_iter().enumerate() {
            for name in ["ann", "cy"] {
                let by = w.user(&format!("{name}{hour}")).await;
                for _ in 0..3 {
                    w.invite_asking(&by, w.list(&by).await, &bob, true).await;
                }
            }
            assert_eq!(w.pushed(expected).await.len(), expected, "hour {hour}");
            w.sql("update rate_limits set since = since - interval '61 minutes'")
                .await;
        }
        // The next day they come again.
        w.sql("update rate_limits set since = since - interval '1 day'")
            .await;
        let dan = w.user("dan").await;
        w.invite_asking(&dan, w.list(&dan).await, &bob, true).await;
        assert_eq!(w.pushed(1).await.len(), 1);
    }
);

with_db!(
    a_phone_is_woken_urgently_only_as_often_as_it_may_be_told,
    async |url: String| {
        use Urgency::{High, Normal};
        let w = world(&url);
        let bob = w.user("bob").await;
        w.phone(&bob).await;
        // One wake for each invitation, urgent for three from one person and five in all.
        for (name, expected) in [
            ("ann", &[High, High, High, Normal, Normal][..]),
            ("cy", &[High, High, Normal]),
        ] {
            let by = w.user(name).await;
            for (n, urgency) in expected.iter().enumerate() {
                w.invite_asking(&by, w.list(&by).await, &bob, true).await;
                assert_eq!(w.woken().await, [(bob.id, *urgency)], "{name} {n}");
            }
        }
        // Groups count with them; one that needs no answer is never urgent.
        let dan = w.user("dan").await;
        let group = w.group(&dan, &[]).await;
        w.invite_to_group(&dan, group, &bob, &[]).await;
        assert_eq!(w.woken().await, [(bob.id, Normal)]);
        w.later().await;
        w.invite_asking(&dan, w.list(&dan).await, &bob, false).await;
        assert_eq!(w.woken().await, [(bob.id, Normal)]);
    }
);

with_db!(
    who_invited_whom_leaves_the_limits_after_a_day,
    async |url: String| {
        let w = world(&url);
        let (ann, bob) = (w.user("ann").await, w.user("bob").await);
        w.browser(&bob).await;
        w.invite_asking(&ann, w.list(&ann).await, &bob, true).await;
        assert_eq!(w.pushed(1).await.len(), 1);
        let db = w.pool.get().await.unwrap();
        let keys = async || -> i64 {
            let count = "select count(*) from rate_limits";
            db.query_one(count, &[]).await.unwrap().get(0)
        };
        assert!(keys().await >= 3);
        // The hourly "rate limit sweep" (jobs.rs).
        w.sql("update rate_limits set since = since - interval '25 hours'")
            .await;
        sweep_rate_limits(&**db).await.unwrap();
        assert_eq!(keys().await, 0);
    }
);

with_db!(
    slow_push_services_hold_up_neither_the_inviter_nor_the_server,
    async |url: String| {
        let w = world_on(&url, db::connect(&url).unwrap());
        let ann = w.user("ann").await;
        w.pushed.answers.forget_permits(1);
        let list = w.list(&ann).await;
        // (`invite_asking` returns: Ann has her answers while nothing is through.)
        for n in 0..10 {
            let to = w.user(&format!("guest{n}")).await;
            w.browser(&to).await;
            w.invite_asking(&ann, list, &to, true).await;
        }
        // Eight at a time; the others go once one is through.
        assert_eq!(w.pushed(9).await.len(), 8);
        w.pushed.answers.add_permits(1);
        assert_eq!(w.pushed(2).await.len(), 2);
    }
);

/// A log kept in memory.
#[derive(Clone, Default)]
struct Log(Arc<Mutex<Vec<u8>>>);

impl std::io::Write for Log {
    fn write(&mut self, buf: &[u8]) -> std::io::Result<usize> {
        self.0
            .lock()
            .map_err(|_| std::io::ErrorKind::Other)?
            .extend_from_slice(buf);
        Ok(buf.len())
    }
    fn flush(&mut self) -> std::io::Result<()> {
        Ok(())
    }
}

with_db!(
    a_push_that_fails_is_logged_without_saying_whose,
    async |url: String| {
        let log = Log::default();
        let to = log.clone();
        let _logging = tracing::subscriber::set_default(
            tracing_subscriber::fmt()
                .with_ansi(false)
                .with_writer(move || to.clone())
                .finish(),
        );
        let w = world(&url);
        let (ann, bob) = (w.user("ann").await, w.user("bob").await);
        let phone = w.browser(&bob).await;
        let list = w.list(&ann).await;
        w.pushed.down.store(true, Ordering::Relaxed);
        // (Ann's answer is as ever: `invite_asking` checks it.)
        w.invite_asking(&ann, list, &bob, true).await;
        assert_eq!(w.pushed(1).await.len(), 1);
        let logged = String::from_utf8(log.0.lock().unwrap().clone()).unwrap();
        assert!(logged.contains("push failed"), "{logged}");
        for private in [&ann.sid, &ann.email, &bob.sid, &bob.email, &phone] {
            assert!(!logged.contains(private), "{private} in {logged}");
        }
        assert!(!logged.contains(&list.to_string()), "{logged}");
    }
);

with_db!(
    only_a_signed_in_browser_is_told_of_an_invitation,
    async |url: String| {
        let w = world(&url);
        let (ann, bob) = (w.user("ann").await, w.user("bob").await);
        w.browser(&bob).await;
        w.ok(&bob, "POST", "/api/auth/logout", None).await;
        w.invite_asking(&ann, w.list(&ann).await, &bob, true).await;
        assert_eq!(w.pushed(0).await, []);
    }
);

with_db!(
    what_the_app_says_of_an_invitation_decides_only_the_notice,
    async |url: String| {
        let w = world(&url);
        let (ann, bob) = (w.user("ann").await, w.user("bob").await);
        w.browser(&bob).await;
        // Any `asks`, none, and a field this server doesn't know (as `asks` is to an older one).
        let said = [
            json!({ "asks": true }),
            json!({ "asks": false }),
            json!({}),
            json!({ "fromALaterApp": true }),
        ];
        let mut lists = Vec::new();
        for said in &said {
            let list = w.list(&ann).await;
            let mut share = json!({ "to": bob.sid, "kind": "invite", "sealed": SEALED });
            share
                .as_object_mut()
                .unwrap()
                .extend(said.as_object().unwrap().clone());
            w.ok(
                &ann,
                "POST",
                &format!("/api/spaces/{list}/shares"),
                Some(share),
            )
            .await;
            lists.push(list);
        }
        assert_eq!(w.pushed(1).await.len(), 1);
        // The same invitation each time: Bob is in none of the lists, and answers each himself.
        let mut shares = w.shares(&bob).await;
        assert_eq!(shares.len(), said.len());
        for share in &mut shares {
            let share = share.as_object_mut().unwrap();
            for own in ["id", "spaceId", "createdAt"] {
                share.remove(own);
            }
        }
        assert!(shares.iter().all(|s| *s == shares[0]), "{shares:?}");
        for list in lists {
            let path = format!("/api/spaces/{list}/members");
            assert_ne!(w.get(&bob, &path).await.status, StatusCode::OK);
        }
    }
);

with_db!(
    a_request_to_share_is_pushed_once_and_not_after_a_no,
    async |url: String| {
        let w = world_with(&url, one_connection(&url), "off");
        for group in [false, true] {
            let (ann, bob) = (w.user("ann").await, w.user("bob").await);
            let phone = w.browser(&bob).await;
            let to_bob = [(phone, NOTICE.to_owned())];
            let target = if group {
                w.group(&ann, &[]).await
            } else {
                w.list(&ann).await
            };
            let kind = if group { "groups" } else { "spaces" };
            let path = format!("/api/{kind}/{target}/pending");
            let ask = async |email: &str| {
                let a = w
                    .call(&ann, "POST", &path, Some(json!({ "email": email })))
                    .await;
                assert_eq!(a.status, StatusCode::OK, "{}", a.body);
            };
            let answer = async |answer: &str| {
                let id = w.requests(&bob, group).await[0]["id"].clone();
                let path = format!("/api/shares/requests/{}/{answer}", id.as_str().unwrap());
                w.ok(&bob, "POST", &path, None).await;
            };
            ask(&bob.email).await;
            assert_eq!(w.pushed(1).await, to_bob);
            // Asked again, and again after he said no: he isn't told.
            ask(&bob.email).await;
            answer("decline").await;
            ask(&bob.email).await;
            assert_eq!(w.pushed(0).await, []);

            // After a yes the invitation joins by itself: nothing left to answer.
            w.sql(&format!(
                "delete from pending_shares where from_user = '{}'",
                ann.id
            ))
            .await;
            ask(&bob.email).await;
            assert_eq!(w.pushed(1).await, to_bob);
            answer("accept").await;
            if group {
                w.invite_to_group(&ann, target, &bob, &[]).await;
            } else {
                w.invite_asking(&ann, target, &bob, true).await;
            }
            assert_eq!(w.pushed(0).await, []);
        }
    }
);
