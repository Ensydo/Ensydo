//! Sharing lists and adding a device, end to end against a real database, as the API suite's
//! sharing.test.ts and auth.test.ts see them. The suite makes its lists with a sync push; until
//! the Rust server has the sync routes, these tests make them in the database.
//!
//! Needs `TEST_DATABASE_URL` (as tests/routes.rs); without it every test passes doing nothing.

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
use ensydo_server::mail::{MailSender, Outbox};
use ensydo_server::{db, routes};
use http::{Request, StatusCode};
use http_body_util::BodyExt;
use serde_json::{Value, json};
use std::sync::Arc;
use tower::ServiceExt;
use uuid::Uuid;

const DATA_KEY: &str = "BwcHBwcHBwcHBwcHBwcHBwcHBwcHBwcHBwcHBwcHBwc=";
/// Share box v2's first byte, then whatever: opaque to the server.
const SEALED: &str = "AmEgbGlzdCBrZXk=";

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
        ("ENSYDO_EMAILS_VERIFIED", "false"),
        ("ENSYDO_USER_DISCOVERY", "on"),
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
                    o.entry("protocol").or_insert(json!(5));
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
        Answer {
            status,
            cache,
            body: String::from_utf8_lossy(&bytes).into_owned(),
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

fn new_id() -> Uuid {
    Uuid::from_bytes(ensydo_server::random::bytes::<16>())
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
            run(url).await;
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
