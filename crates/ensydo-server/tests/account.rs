//! The account's own routes end to end against a real database: agents and API keys (making
//! them, pairing an agent and logging in with a key, what those sessions may do, the notice mail,
//! signing out and removing), routes/me.ts' settings and routes/push.ts. The API suite
//! (`crates/ensydo-server/ts-tests/api`: `agents.test.ts`, `me.test.ts`, `push.test.ts`) checks the
//! same through HTTP.
//!
//! Needs `TEST_DATABASE_URL` (as tests/routes.rs); without it every test passes doing nothing
//! (except on CI, `CI=true`, where it fails).
//! People are made in the database with a session that just proved them (no password hashing).

#![expect(
    clippy::unwrap_used,
    clippy::panic,
    reason = "tests: the helpers outside #[test] fns may panic too"
)]

use std::collections::BTreeSet;
use std::sync::Arc;

use axum::Router;
use axum::body::Body;
use deadpool_postgres::Pool;
use ensydo_server::accounts::{DeleteError, DeleteOptions, Restart, delete_account};
use ensydo_server::admin::{create_invitation, dismiss_join_request, withdraw_invitation};
use ensydo_server::auth::{create_password_user, create_session, hash_token, new_token};
use ensydo_server::config::{Env, load_config};
use ensydo_server::http::AppState;
use ensydo_server::mail::{MailSender, Outbox};
use ensydo_server::{db, routes};
use ensydo_types::protocol::SYNC_PROTOCOL;
use http::{Request, StatusCode};
use http_body_util::BodyExt;
use serde_json::{Value, json};
use tower::ServiceExt;
use uuid::Uuid;

#[path = "common/bystanders.rs"]
mod bystanders;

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

/// The app's own pool, as small as it goes.
fn one_connection(url: &str) -> Pool {
    db::connect(&format!("{url}?max=1")).unwrap()
}

struct World {
    app: Router,
    pool: Pool,
    state: Arc<AppState>,
    outbox: Outbox,
}

fn world(url: &str) -> World {
    world_with(url, &[])
}

/// A world with these settings on top.
fn world_with(url: &str, more: &[(&str, &str)]) -> World {
    let env: Env = [
        ("DATABASE_URL", url),
        ("ENSYDO_APP_URL", "http://app.test"),
        ("ENSYDO_DATA_KEY", DATA_KEY),
        ("ENSYDO_SMTP_HOST", "localhost"),
        ("ENSYDO_SMTP_SECURITY", "off"),
        ("ENSYDO_SMTP_FROM", "ensydo@app.test"),
    ]
    .iter()
    .chain(more)
    .map(|(k, v)| ((*k).to_owned(), (*v).to_owned()))
    .collect();
    let config = load_config(&env, &|_| Err(std::io::ErrorKind::NotFound.into())).unwrap();
    let pool = db::connect(url).unwrap();
    let mut state = AppState::new(config, one_connection(url), "test".into(), 7).unwrap();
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
        let body = String::from_utf8_lossy(&bytes).into_owned();
        bystanders::stay_unseen(path, &body);
        Answer {
            status,
            cache,
            body,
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

with_db!(
    a_change_to_one_agent_leaves_the_others_and_every_list_alone,
    async |url: String| {
        let w = world_with(&url, &[("ENSYDO_FEEDBACK", "true")]);
        let (ann, token) = w.person("ann@example.com").await;
        let (bob, bobs) = w.person("bob@example.com").await;
        let id = |n: u128| Uuid::from_u128(0xA0 + n);
        // Ann's two agents and Bob's one, each with two keys, two sign-ins and an open code.
        let (bot, second, other) = (id(1), id(2), id(3));
        // Lists of the first agent: one Ann is in, one only Bob is in; one of Ann's it's in; and
        // one that isn't its at all.
        let (shared, lone, anns, theirs) = (id(4), id(5), id(6), id(7));
        let names = [
            (bot, "bot"),
            (second, "second"),
            (other, "other"),
            (shared, "shared"),
            (lone, "lone"),
            (anns, "anns"),
            (theirs, "theirs"),
            (ann, "ann"),
            (bob, "bob"),
        ];
        let db = w.pool.get().await.unwrap();
        // (The first person of a server is its admin.)
        let mut sql = format!("update users set role = 'user' where id = '{ann}';");
        for (agent, owner) in [(bot, ann), (second, ann), (other, bob)] {
            sql += &format!(
                "insert into users (id, owner_id) values ('{agent}', '{owner}');
                 insert into user_keys (user_id, public_key) values ('{agent}', 'key of {agent}');
                 insert into api_keys (id, user_id, auth_hash, sealed, name)
                   select md5('{agent}' || n)::uuid, '{agent}', '{agent}' || n, '{{}}', '{{}}'
                   from generate_series(1, 2) n;
                 insert into sessions (token_hash, user_id, expires_at, id)
                   select sha256(('{agent}' || n)::bytea), '{agent}', now() + interval '1 day',
                     md5('{agent}' || n)::uuid
                   from generate_series(1, 2) n;"
            );
        }
        // Everyone's own space (it has its person's id).
        for user in [ann, bot, second] {
            sql += &format!(
                "insert into spaces (id, kind) values ('{user}', 'personal') on conflict do nothing;
                 insert into space_members (space_id, user_id, role)
                   values ('{user}', '{user}', 'owner') on conflict do nothing;"
            );
        }
        // The first agent's code ran out, the others' are open.
        sql += &format!(
            "insert into handshakes (kind, id, user_id, agent_id, data, expires_at)
               values ('pairing', '{bot}', '{ann}', '{bot}', '{{}}', now() - interval '1 second');"
        );
        for (agent, owner) in [(second, ann), (other, bob)] {
            sql += &format!(
                "insert into handshakes (kind, id, user_id, agent_id, data, expires_at)
                   values ('pairing', '{agent}', '{owner}', '{agent}', '{{}}',
                     now() + interval '5 minutes');"
            );
        }
        for (list, members) in [
            (
                shared,
                vec![(bot, "owner"), (ann, "editor"), (bob, "editor")],
            ),
            (lone, vec![(bot, "owner"), (bob, "editor")]),
            (anns, vec![(ann, "owner"), (bot, "editor"), (bob, "editor")]),
            (
                theirs,
                vec![(bob, "owner"), (ann, "editor"), (second, "editor")],
            ),
        ] {
            sql += &format!(
                "insert into spaces (id, kind, key_version) values ('{list}', 'list', 3);
                 insert into records (space_id, id, key_id, seq, ciphertext)
                   values ('{list}', gen_random_uuid(), 'k:1', 1, 'x');"
            );
            for (user, role) in members {
                sql += &format!(
                    "insert into space_members (space_id, user_id, role)
                       values ('{list}', '{user}', '{role}');"
                );
            }
        }
        // Bob has invited the first agent to his list.
        sql += &format!(
            "insert into space_shares (space_id, from_user, to_user, kind, sealed)
               values ('{theirs}', '{bob}', '{bot}', 'invite', 'x');"
        );
        db.batch_execute(&sql).await.unwrap();

        let lines = async || {
            let rows = db
                .query(
                    "select concat_ws(' ', owner_id, 'has agent', id,
                         case when feedback_drafts then 'reading feedback' end)
                       from users where owner_id is not null
                     union all select concat_ws(' ', user_id, 'has', count(*), 'keys')
                       from api_keys group by user_id
                     union all select concat_ws(' ', user_id, 'is signed in', count(*), 'times')
                       from sessions group by user_id
                     union all select concat_ws(' ', agent_id, 'has a code') from handshakes
                     union all select concat_ws(' ', space_id, 'has', user_id, role)
                       from space_members
                     union all select concat_ws(' ', id, kind,
                         case when deleted_at is not null then 'deleted' end,
                         'key', key_version, 'records',
                         (select count(*) from records where space_id = s.id),
                         case when rekey_at is not null then 'wants a new key' end)
                       from spaces s",
                    &[],
                )
                .await
                .unwrap();
            let mut lines: Vec<String> = rows.iter().map(|r| r.get(0)).collect();
            for line in &mut lines {
                for (id, name) in &names {
                    *line = line.replace(&id.to_string(), name);
                }
            }
            lines.sort();
            lines
        };
        let changes = async |method: &str, path: String, body, by: &str, status| {
            let before = lines().await;
            let a = w.call(method, &path, body, by).await;
            assert_eq!(a.status, status, "{method} {path}: {}", a.body);
            let after = lines().await;
            let gone = before.iter().filter(|l| !after.contains(l));
            let new = after.iter().filter(|l| !before.contains(l));
            gone.map(|l| format!("- {l}"))
                .chain(new.map(|l| format!("+ {l}")))
                .collect::<Vec<_>>()
        };
        let (done, not_found) = (StatusCode::NO_CONTENT, StatusCode::NOT_FOUND);
        let nothing: [&str; 0] = [];
        let of = async |agent: Uuid, n: u8| -> Uuid {
            db.query_one(
                "select md5($1 || $2)::uuid",
                &[&agent.to_string(), &n.to_string()],
            )
            .await
            .unwrap()
            .get(0)
        };

        // The code that is open is shown at its own agent, not at the other one.
        let listed = w.call("GET", "/api/agents", None, &token).await.json();
        let open = |agent: Uuid| {
            let all = listed["agents"].as_array().unwrap();
            assert_eq!(all.len(), 2);
            let one = all.iter().find(|a| a["id"] == json!(agent.to_string()));
            one.unwrap()["pairingExpiresAt"].is_string()
        };
        assert_eq!((open(bot), open(second)), (false, true));

        // One key, one sign-in: the path names both the agent and what is its.
        let (key, strange) = (of(bot, 1).await, of(second, 1).await);
        for what in ["keys", "sessions"] {
            let path = format!("/api/agents/{bot}/{what}");
            for (id, by) in [(strange, &token), (key, &bobs)] {
                let none = changes("DELETE", format!("{path}/{id}"), None, by, not_found).await;
                assert_eq!(none, nothing);
            }
        }
        // (Each key's sessions would go with it; these were signed in with a code.)
        let path = format!("/api/agents/{bot}/keys/{key}");
        assert_eq!(
            changes("DELETE", path, None, &token, done).await,
            ["- bot has 2 keys", "+ bot has 1 keys"]
        );
        let path = format!("/api/agents/{bot}/sessions/{key}");
        assert_eq!(
            changes("DELETE", path, None, &token, done).await,
            ["- bot is signed in 2 times", "+ bot is signed in 1 times"]
        );

        // Signed out everywhere: this agent.
        let path = format!("/api/agents/{second}/sessions");
        assert_eq!(
            changes("DELETE", path, None, &token, done).await,
            [
                "- second has 2 keys",
                "- second has a code",
                "- second is signed in 2 times",
            ]
        );

        // Reading feedback: only an admin's word, for an agent of theirs.
        let on = || Some(json!({ "on": true }));
        let path = |agent: Uuid| format!("/api/agents/{agent}/feedback");
        let none = changes("PUT", path(bot), on(), &token, StatusCode::FORBIDDEN).await;
        assert_eq!(none, nothing);
        db.execute("update users set role = 'admin' where id = $1", &[&ann])
            .await
            .unwrap();
        let none = changes("PUT", path(other), on(), &token, not_found).await;
        assert_eq!(none, nothing);
        assert_eq!(
            changes("PUT", path(bot), on(), &token, done).await,
            [
                "- ann has agent bot",
                "+ ann has agent bot reading feedback"
            ]
        );

        // Removed: Ann keeps the list she shares with it, the one she isn't in goes as if its
        // owner had deleted it, and it's out of the others'. Each it had the key of gets a new one.
        let path = format!("/api/agents/{bot}");
        assert_eq!(
            changes("DELETE", path, None, &token, done).await,
            [
                "- ann has agent bot reading feedback",
                "- anns has bot editor",
                "- anns list key 3 records 1",
                "- bot has 1 keys",
                "- bot has a code",
                "- bot has bot owner",
                "- bot is signed in 1 times",
                "- bot personal key records 0",
                "- lone has bob editor",
                "- lone has bot owner",
                "- lone list key 3 records 1",
                "- shared has ann editor",
                "- shared has bot owner",
                "- shared list key 3 records 1",
                "- theirs list key 3 records 1",
                "+ anns list key 3 records 1 wants a new key",
                "+ lone list deleted key 3 records 0",
                "+ shared has ann owner",
                "+ shared list key records 1 wants a new key",
                "+ theirs list key 3 records 1 wants a new key",
            ]
        );
    }
);

with_db!(only_ones_own_api_keys_are_revoked, async |url: String| {
    let w = world(&url);
    let (_, ann) = w.person("ann@example.com").await;
    let (_, bob) = w.person("bob@example.com").await;
    let sealed = json!({ "nonce": "AAAA", "ciphertext": "AAAAAA==" });
    // Ann has as many as one may have, and Bob's one still fits.
    for (n, token) in (0..11).map(|n| (n, if n < 10 { &ann } else { &bob })) {
        let c = char::from(b'a' + n);
        let key = json!({
            "id": Uuid::from_u128(n.into()).to_string(), "auth": key32(c),
            "sealed": sealed, "name": sealed,
        });
        let a = w.call("POST", "/api/api-keys", Some(key), token).await;
        assert_eq!(a.status, StatusCode::CREATED, "{}", a.body);
    }
    let path = |n: u128| format!("/api/api-keys/{}", Uuid::from_u128(n));
    let a = w.call("DELETE", &path(1), None, &bob).await;
    assert_eq!(a.status, StatusCode::NOT_FOUND, "{}", a.body);
    let a = w.call("DELETE", &path(1), None, &ann).await;
    assert_eq!(a.status, StatusCode::NO_CONTENT, "{}", a.body);
    for (token, left) in [(&ann, 9), (&bob, 1)] {
        let keys = w.call("GET", "/api/api-keys", None, token).await.json();
        let keys = keys["keys"].as_array().unwrap().clone();
        assert_eq!(keys.len(), left);
        assert!(
            keys.iter()
                .all(|k| k["id"] != path(1).rsplit('/').next().unwrap())
        );
    }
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

with_db!(
    agent_keys_sign_the_agent_in_and_are_revoked,
    async |url: String| {
        let w = world(&url);
        let (ann, token) = w.person("ann@example.com").await;
        let (_, bob) = w.person("bob@example.com").await;
        let agent = w
            .call(
                "POST",
                "/api/agents",
                Some(json!({ "publicKey": key32('a'), "kemPublicKey": kem() })),
                &token,
            )
            .await
            .json()["id"]
            .as_str()
            .unwrap()
            .to_owned();
        let keys = format!("/api/agents/{agent}/keys");
        let sealed = json!({ "nonce": "AAAA", "ciphertext": "AAAAAA==" });
        let name = json!({ "nonce": "BBBB", "ciphertext": "BBBB" });
        let key = |n: u128, c: char| json!({ "id": Uuid::from_u128(n).to_string(), "auth": key32(c), "sealed": sealed, "name": name });
        let id = Uuid::from_u128(1).to_string();

        // Only its owner, as themselves and recently, makes one.
        let other = w.call("POST", &keys, Some(key(1, 'k')), &bob).await;
        assert_eq!(other.status, StatusCode::NOT_FOUND, "{}", other.body);
        assert_eq!(
            w.call("GET", &keys, None, &bob).await.status,
            StatusCode::NOT_FOUND
        );
        let db = w.pool.get().await.unwrap();
        let stale = create_session(&**db, ann, None, false, None, false)
            .await
            .unwrap();
        let old = w.call("POST", &keys, Some(key(1, 'k')), &stale).await;
        assert_eq!(
            (old.status, old.body.as_str()),
            (StatusCode::FORBIDDEN, r#"{"error":"reauth_required"}"#)
        );
        let made = w.call("POST", &keys, Some(key(1, 'k')), &token).await;
        assert_eq!(made.status, StatusCode::CREATED, "{}", made.body);
        assert_eq!(made.json(), json!({ "id": id }));
        let mails = w.mails_to("ann@example.com", 1).await;
        assert_eq!(mails.len(), 1);
        assert!(
            mails[0]
                .1
                .contains("An API key was added to your Ensydo account"),
            "{}",
            mails[0].1
        );
        // Not one of the owner's own keys.
        assert_eq!(
            w.call("GET", "/api/api-keys", None, &token).await.json(),
            json!({ "keys": [] })
        );
        let list = w.call("GET", &keys, None, &token).await;
        assert_eq!(list.cache.as_deref(), Some("no-store"));
        let listed = &list.json()["keys"][0];
        assert_eq!(listed["id"], id.as_str());
        assert_eq!(listed["name"], name);
        assert_eq!(listed["lastUsedAt"], Value::Null);

        // Each login is a session of the agent's own.
        let mut tokens = Vec::new();
        for _ in 0..2 {
            let a = w
                .call(
                    "POST",
                    "/api/auth/key",
                    Some(json!({ "auth": key32('k') })),
                    "",
                )
                .await;
            assert_eq!(a.status, StatusCode::OK, "{}", a.body);
            let got = a.json();
            assert_eq!(got["userId"], agent.as_str());
            assert_eq!(got["keyId"], id.as_str());
            assert_eq!(got["sealed"], sealed);
            tokens.push(got["token"].as_str().unwrap().to_owned());
        }
        let (one, two) = (tokens[0].clone(), tokens[1].clone());
        assert_ne!(one, two);
        let me = w.call("GET", "/api/me", None, &one).await.json();
        assert_eq!(me["agentOf"], ann.to_string().as_str());
        assert_eq!(me["apiKey"], id.as_str());
        assert_eq!(
            w.call("GET", "/api/me", None, &two).await.status,
            StatusCode::OK
        );
        // A key's sessions don't manage keys or agents.
        for path in [keys.as_str(), "/api/api-keys", "/api/agents"] {
            let refused = w.call("GET", path, None, &one).await;
            assert_eq!(refused.status, StatusCode::FORBIDDEN, "{path}");
        }
        let listed = w.call("GET", &keys, None, &token).await.json();
        assert!(listed["keys"][0]["lastUsedAt"].is_string());

        // Revoked: its sessions end, and it logs in no more.
        let path = format!("{keys}/{id}");
        assert_eq!(
            w.call("DELETE", &path, None, &bob).await.status,
            StatusCode::NOT_FOUND
        );
        assert_eq!(
            w.call("DELETE", &path, None, &token).await.status,
            StatusCode::NO_CONTENT
        );
        for t in [&one, &two] {
            assert_eq!(
                w.call("GET", "/api/me", None, t).await.status,
                StatusCode::UNAUTHORIZED
            );
        }
        let again = w
            .call(
                "POST",
                "/api/auth/key",
                Some(json!({ "auth": key32('k') })),
                "",
            )
            .await;
        assert_eq!(
            (again.status, again.body.as_str()),
            (StatusCode::NOT_FOUND, r#"{"error":"invalid_key"}"#)
        );
        assert_eq!(
            w.call("DELETE", &path, None, &token).await.status,
            StatusCode::NOT_FOUND
        );

        // At most 10 per agent.
        for n in 0..10 {
            let c = char::from(b'a' + u8::try_from(n).unwrap());
            let made = w.call("POST", &keys, Some(key(10 + n, c)), &token).await;
            assert_eq!(made.status, StatusCode::CREATED, "{}", made.body);
        }
        let over = w.call("POST", &keys, Some(key(99, 'z')), &token).await;
        assert_eq!(
            (over.status, over.body.as_str()),
            (StatusCode::CONFLICT, r#"{"error":"too_many_api_keys"}"#)
        );

        // "Sign out everywhere" revokes them all, with their sessions.
        let session = w
            .call(
                "POST",
                "/api/auth/key",
                Some(json!({ "auth": key32('a') })),
                "",
            )
            .await
            .json()["token"]
            .as_str()
            .unwrap()
            .to_owned();
        assert_eq!(
            w.call(
                "DELETE",
                &format!("/api/agents/{agent}/sessions"),
                None,
                &token
            )
            .await
            .status,
            StatusCode::NO_CONTENT
        );
        assert_eq!(
            w.call("GET", "/api/me", None, &session).await.status,
            StatusCode::UNAUTHORIZED
        );
        assert_eq!(
            w.call("GET", &keys, None, &token).await.json(),
            json!({ "keys": [] })
        );

        // So does a password reset's revoking every way in.
        let made = w.call("POST", &keys, Some(key(50, 'r')), &token).await;
        assert_eq!(made.status, StatusCode::CREATED, "{}", made.body);
        let revoked = ensydo_server::logins::revoke_ways_in(&**db, ann, None)
            .await
            .unwrap();
        assert_eq!(revoked.agents, 1);
        let left = db
            .query(
                "select 1 from api_keys where user_id = $1",
                &[&Uuid::parse_str(&agent).unwrap()],
            )
            .await
            .unwrap();
        assert!(left.is_empty());
    }
);

with_db!(
    an_agent_key_keeps_the_feedback_its_admin_allowed,
    async |url: String| {
        let w = world_with(&url, &[("ENSYDO_FEEDBACK", "true")]);
        let (ann, token) = w.person("ann@example.com").await;
        let db = w.pool.get().await.unwrap();
        db.execute("update users set role = 'admin' where id = $1", &[&ann])
            .await
            .unwrap();
        let agent = w
            .call(
                "POST",
                "/api/agents",
                Some(json!({ "publicKey": key32('a'), "kemPublicKey": kem() })),
                &token,
            )
            .await
            .json()["id"]
            .as_str()
            .unwrap()
            .to_owned();
        let allow = format!("/api/agents/{agent}/feedback");
        let on = w
            .call("PUT", &allow, Some(json!({ "on": true })), &token)
            .await;
        assert_eq!(on.status, StatusCode::NO_CONTENT, "{}", on.body);
        let sealed = json!({ "nonce": "AAAA", "ciphertext": "AAAAAA==" });
        let key = |id: u128, c: char| json!({ "id": Uuid::from_u128(id).to_string(), "auth": key32(c), "sealed": sealed, "name": sealed });
        let path = format!("/api/agents/{agent}/keys");
        let made = w.call("POST", &path, Some(key(1, 'g')), &token).await;
        assert_eq!(made.status, StatusCode::CREATED, "{}", made.body);
        let made = w
            .call("POST", "/api/api-keys", Some(key(2, 'p')), &token)
            .await;
        assert_eq!(made.status, StatusCode::CREATED, "{}", made.body);
        let me_with = |c: char| {
            let w = &w;
            async move {
                let login = w
                    .call(
                        "POST",
                        "/api/auth/key",
                        Some(json!({ "auth": key32(c) })),
                        "",
                    )
                    .await
                    .json();
                let token = login["token"].as_str().unwrap().to_owned();
                w.call("GET", "/api/me", None, &token).await.json()
            }
        };
        // The agent reads it with a key as after a pairing; the admin's own API key never does.
        assert!(me_with('g').await["feedback"].is_object());
        assert!(me_with('p').await.get("feedback").is_none());
    }
);

with_db!(the_profile_space_and_settings, async |url: String| {
    let w = world(&url);
    let (ann, token) = w.person("ann@example.com").await;
    let (bob_id, bob) = w.person("bob@example.com").await;
    let db = w.pool.get().await.unwrap();

    let a = w.call("POST", "/api/profile/space", None, &token).await;
    assert_eq!(a.status, StatusCode::OK, "{}", a.body);
    let space = a.json()["id"].as_str().unwrap().to_owned();
    // Bob may read Ann's profile (they share a list), which doesn't make it his.
    db.execute(
        "insert into space_members (space_id, user_id, role) values ($1, $2, 'viewer')",
        &[&Uuid::parse_str(&space).unwrap(), &bob_id],
    )
    .await
    .unwrap();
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
    let bobs = w.call("GET", "/api/me", None, &bob).await.json();
    assert_eq!(bobs["reminderEmails"]["on"], false, "hers alone");
    let locale: String = db
        .query_one("select locale from users where id = $1", &[&ann])
        .await
        .unwrap()
        .get("locale");
    assert_eq!(locale, "de");
    // Another device opens the app in English: mails to her, and nobody else, are English now.
    db.execute("update users set locale = 'de' where id = $1", &[&bob_id])
        .await
        .unwrap();
    w.call("GET", "/api/me?locale=en", None, &token).await;
    let locales: Vec<String> = db
        .query(
            "select locale from users where id in ($1, $2) order by id = $2",
            &[&ann, &bob_id],
        )
        .await
        .unwrap()
        .iter()
        .map(|r| r.get(0))
        .collect();
    assert_eq!(locales, ["en", "de"]);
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

with_db!(only_ones_own_lists_fill_the_storage, async |url: String| {
    let w = world_with(
        &url,
        &[("ENSYDO_FILES_DIR", "/tmp/ensydo-account-test-files")],
    );
    let (ann, token) = w.person("ann@example.com").await;
    let (bob, _) = w.person("bob@example.com").await;
    let (hers, his) = (Uuid::from_u128(1), Uuid::from_u128(2));
    list(&w, hers, &[(ann, "owner"), (bob, "editor")]).await;
    list(&w, his, &[(bob, "owner"), (ann, "editor")]).await;
    let db = w.pool.get().await.unwrap();
    db.execute(
        "insert into files (space_id, id, item_id, size)
         values ($1, $1, $1, 5), ($2, $2, $2, 700)",
        &[&hers, &his],
    )
    .await
    .unwrap();
    let me = w.call("GET", "/api/me", None, &token).await.json();
    assert_eq!(me["files"]["usedBytes"], 5);
});

with_db!(the_feedback_dot_counts_what_waits, async |url: String| {
    let w = world_with(&url, &[("ENSYDO_FEEDBACK", "true")]);
    let (ann, token) = w.person("ann@example.com").await;
    let db = w.pool.get().await.unwrap();
    db.execute("update users set role = 'admin' where id = $1", &[&ann])
        .await
        .unwrap();
    // Two nobody answered, one answered (and open again), one closed.
    db.batch_execute(
        "insert into feedback_threads (id, key_hash, locale, mode, status)
         select ('00000000-0000-4000-8000-00000000000' || n)::uuid, sha256(n::text::bytea), 'en',
                'local', case n when 4 then 'closed' else 'open' end
         from generate_series(1, 4) n;
         insert into feedback_messages (thread_id, team, body)
         select id, false, 'hello' from feedback_threads;
         insert into feedback_messages (thread_id, team, body)
         values ('00000000-0000-4000-8000-000000000003', true, 'hi')",
    )
    .await
    .unwrap();
    let me = w.call("GET", "/api/me", None, &token).await.json();
    assert_eq!(me["feedback"], json!({ "new": 2 }));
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

    // Subscribed again with a new address, the old one is dropped: nothing rings twice.
    let mut newer = sub.clone();
    newer["endpoint"] = json!("https://push.example.test/newer");
    w.call("PUT", "/api/push/subscription", Some(newer), &token)
        .await;
    let endpoints = async |table: &str| -> Vec<String> {
        db.query(
            &format!("select endpoint from {table} where user_id = $1"),
            &[&ann],
        )
        .await
        .unwrap()
        .iter()
        .map(|r| r.get(0))
        .collect()
    };
    assert_eq!(
        endpoints("push_subscriptions").await,
        ["https://push.example.test/newer"]
    );
    // Turned off on this device, for this device only (the bystanders keep theirs).
    for (path, table) in [
        ("/api/push/subscription", "push_subscriptions"),
        ("/api/push/wake", "wake_subscriptions"),
    ] {
        assert_eq!(endpoints(table).await.len(), 1);
        let a = w.call("DELETE", path, None, &token).await;
        assert_eq!(a.status, StatusCode::NO_CONTENT, "{}", a.body);
        assert_eq!(endpoints(table).await, Vec::<String>::new());
    }

    let token_a = "0".repeat(32);
    let upload = json!({
        "protocol": SYNC_PROTOCOL,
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
    assert_eq!(protocol.map(u32::try_from), Some(Ok(SYNC_PROTOCOL)));
    // Without events, the event slot stays.
    let a = w
        .call(
            "PUT",
            "/api/reminders",
            Some(json!({ "protocol": SYNC_PROTOCOL, "reminders": [] })),
            &token,
        )
        .await;
    assert_eq!(a.status, StatusCode::NO_CONTENT, "{}", a.body);
    let listed = w.call("GET", "/api/reminders", None, &token).await.json();
    assert_eq!(
        listed,
        json!({ "reminders": [{ "token": "e".repeat(32), "fire_at": "2099-01-02T00:00:00.000Z" }] })
    );
    // Every app uploads its whole list, again and again: a reminder that has rung isn't armed a
    // second time, and one that is due but not sent yet isn't lost to an upload without it.
    let (rung, due) = ("1".repeat(32), "2".repeat(32));
    db.execute(
        "insert into reminders (user_id, token, fire_at, sent_at, event) values
           ($1, $2, '2099-01-03T00:00:00Z', now(), false),
           ($1, $3, now() - interval '1 minute', null, false)",
        &[&ann, &rung, &due],
    )
    .await
    .unwrap();
    let upload = json!({
        "protocol": SYNC_PROTOCOL,
        "reminders": [{ "token": rung, "fire_at": "2099-01-03T00:00:00Z" }],
    });
    let a = w.call("PUT", "/api/reminders", Some(upload), &token).await;
    assert_eq!(a.status, StatusCode::NO_CONTENT, "{}", a.body);
    let listed = w.call("GET", "/api/reminders", None, &token).await.json();
    let waiting: Vec<&str> = listed["reminders"]
        .as_array()
        .unwrap()
        .iter()
        .map(|r| r["token"].as_str().unwrap())
        .collect();
    assert_eq!(waiting, [due.as_str(), "e".repeat(32).as_str()]);
    // A task moved to another day: the reminder rings then, and no longer on the old one.
    for day in ["2099-02-01T00:00:00Z", "2099-02-02T00:00:00Z"] {
        let upload = json!({
            "protocol": SYNC_PROTOCOL,
            "reminders": [{ "token": token_a, "fire_at": day }],
        });
        let a = w.call("PUT", "/api/reminders", Some(upload), &token).await;
        assert_eq!(a.status, StatusCode::NO_CONTENT, "{}", a.body);
    }
    let listed = w.call("GET", "/api/reminders", None, &token).await.json();
    let moved: Vec<&Value> = listed["reminders"]
        .as_array()
        .unwrap()
        .iter()
        .filter(|r| r["token"] == json!(token_a))
        .map(|r| &r["fire_at"])
        .collect();
    assert_eq!(moved, [&json!("2099-02-02T00:00:00.000Z")]);
    // Ticked, it doesn't ring, also when another one is due at the same time.
    let token_b = "b".repeat(32);
    let upload = json!({
        "protocol": SYNC_PROTOCOL,
        "reminders": [{ "token": token_b, "fire_at": "2099-02-02T00:00:00Z" }],
    });
    w.call("PUT", "/api/reminders", Some(upload), &token).await;
    let listed = w.call("GET", "/api/reminders", None, &token).await;
    assert!(listed.body.contains(&token_b), "{}", listed.body);
    assert!(!listed.body.contains(&token_a), "{}", listed.body);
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

/// A list `id` with these members, the first its owner.
async fn list(w: &World, id: Uuid, members: &[(Uuid, &str)]) {
    let db = w.pool.get().await.unwrap();
    db.execute("insert into spaces (id, kind) values ($1, 'list')", &[&id])
        .await
        .unwrap();
    for (user, role) in members {
        db.execute(
            "insert into space_members (space_id, user_id, role) values ($1, $2, $3)",
            &[&id, user, role],
        )
        .await
        .unwrap();
    }
}

with_db!(deleting_the_account, async |url: String| {
    let dir = std::env::temp_dir().join(format!(
        "ensydo-files-{}",
        Uuid::from_bytes(ensydo_server::random::bytes())
    ));
    let w = world_with(&url, &[("ENSYDO_FILES_DIR", dir.to_str().unwrap())]);
    let db = w.pool.get().await.unwrap();
    // Ann, the instance's first person and so its admin, signs in with a password.
    let right: String = ensydo_server::random::bytes::<16>()
        .iter()
        .map(|b| format!("{b:02x}"))
        .collect();
    let right = right.as_str();
    let hash = ensydo_server::passwords::hash_password(right)
        .await
        .unwrap();
    let ann = create_password_user(
        &**db,
        &w.state.data_key,
        "ann@example.com",
        &hash,
        None,
        true,
        None,
    )
    .await
    .unwrap()
    .unwrap();
    let token = create_session(&**db, ann, None, false, None, false)
        .await
        .unwrap();
    let (bob, _) = w.person("bob@example.com").await;
    let (carol, carol_token) = w.person("carol@example.com").await;
    let agent: Uuid = db
        .query_one(
            "insert into users (owner_id, email_verified) values ($1, false) returning id",
            &[&ann],
        )
        .await
        .unwrap()
        .get("id");
    let (shared, alone, gone, carols) = (
        Uuid::from_u128(1),
        Uuid::from_u128(2),
        Uuid::from_u128(3),
        Uuid::from_u128(4),
    );
    list(
        &w,
        shared,
        &[(ann, "owner"), (bob, "editor"), (carol, "viewer")],
    )
    .await;
    list(&w, alone, &[(ann, "owner"), (agent, "editor")]).await;
    list(&w, gone, &[(ann, "owner"), (bob, "viewer")]).await;
    list(&w, carols, &[(carol, "owner"), (ann, "editor")]).await;
    // A task in the list that goes, and the copy of it in one of bob's that was held back.
    let (bobs, task) = (Uuid::from_u128(5), Uuid::from_u128(11));
    list(&w, bobs, &[(bob, "owner")]).await;
    for (space, copy) in [(gone, false), (bobs, true)] {
        db.execute(
            "insert into records (space_id, id, key_id, seq, ciphertext, shadowed)
             values ($1, $2, 'k', 1, 'x', $3)",
            &[&space, &task, &copy],
        )
        .await
        .unwrap();
        db.execute("update spaces set seq = 1 where id = $1", &[&space])
            .await
            .unwrap();
    }
    // A file in a list of ann's goes with it; one in carol's list stays.
    let stored = [(alone, Uuid::from_u128(9)), (carols, Uuid::from_u128(10))];
    for (space, id) in stored {
        db.execute(
            "insert into files (space_id, id, item_id, size) values ($1, $2, $2, 1)",
            &[&space, &id],
        )
        .await
        .unwrap();
        tokio::fs::create_dir_all(dir.join(space.to_string()))
            .await
            .unwrap();
        tokio::fs::write(dir.join(space.to_string()).join(id.to_string()), "x")
            .await
            .unwrap();
    }
    let on_disk =
        |(space, id): (Uuid, Uuid)| dir.join(space.to_string()).join(id.to_string()).exists();

    let delete =
        async |body: Value, token: &str| w.call("POST", "/api/me/delete", Some(body), token).await;
    let refused = |a: Answer| (a.status, a.json()["error"].as_str().unwrap().to_owned());
    // The password, and only the right one.
    assert_eq!(
        refused(delete(json!({}), &token).await),
        (StatusCode::UNAUTHORIZED, "invalid_credentials".into())
    );
    // An empty one is no attempt: however often, it doesn't use up the throttle.
    for _ in 0..12 {
        assert_eq!(
            refused(delete(json!({ "password": "" }), &token).await),
            (StatusCode::UNAUTHORIZED, "invalid_credentials".into())
        );
    }
    assert_eq!(
        refused(delete(json!({ "password": "nope" }), &token).await),
        (StatusCode::UNAUTHORIZED, "invalid_credentials".into())
    );
    for bad in [
        json!({ "password": null }),
        json!({ "lists": [{ "list": shared.to_string() }] }),
        json!({ "lists": [[shared.to_string(), null]] }),
        json!({ "lists": [{ "list": "nope", "to": null }] }),
        json!([]),
    ] {
        assert_eq!(
            delete(bad.clone(), &token).await.status,
            StatusCode::BAD_REQUEST,
            "{bad}"
        );
    }
    // The last admin stays while other people are left.
    assert_eq!(
        refused(delete(json!({ "password": right }), &token).await),
        (StatusCode::CONFLICT, "last_admin".into())
    );
    db.execute("update users set role = 'admin' where id = $1", &[&bob])
        .await
        .unwrap();
    // Every list others are in needs a choice.
    assert_eq!(
        refused(
            delete(
                json!({ "password": right, "lists": [{ "list": shared.to_string(), "to": carol.to_string() }] }),
                &token
            )
            .await
        ),
        (StatusCode::CONFLICT, "shared_lists".into())
    );
    // A subscription that still bills can't be stopped here.
    let account: Uuid = db
        .query_one(
            "insert into billing_accounts (kind, person_id) values ('person', $1) returning id",
            &[&ann],
        )
        .await
        .unwrap()
        .get("id");
    db.execute(
        "insert into subscriptions (account_id, provider, external_id, price_id, status,
           provider_updated_at)
         values ($1, 'creem', 'sub_1', 'month', 'active', now())",
        &[&account],
    )
    .await
    .unwrap();
    let choices = json!([{ "list": shared.to_string(), "to": carol.to_string() }, { "list": gone.to_string(), "to": null }]);
    let body = json!({ "password": right, "lists": choices });
    assert_eq!(
        refused(delete(body.clone(), &token).await),
        (StatusCode::CONFLICT, "billing_unreachable".into())
    );
    db.execute("update subscriptions set status = 'canceled'", &[])
        .await
        .unwrap();
    // Nothing changed so far.
    let members = db
        .query_one(
            "select count(*)::int as n from space_members where user_id = $1",
            &[&ann],
        )
        .await
        .unwrap()
        .get::<_, i32>("n");
    assert_eq!(members, 5);

    // What the owner said of the list's key mustn't bind the next one (CmUuvtst).
    db.execute(
        "update spaces set key_version = 1000 where id = $1",
        &[&shared],
    )
    .await
    .unwrap();
    // Whoever shares a list with her sees at once that she's gone.
    let carols_app = w.state.feed.subscribe(&carol.to_string(), None);
    let done = delete(body, &token).await;
    assert_eq!(done.status, StatusCode::OK, "{}", done.body);
    let heard = tokio::time::timeout(std::time::Duration::from_secs(5), carols_app.events.next());
    assert_eq!(heard.await.unwrap(), ensydo_server::feed::FeedEvent::Sync);
    assert_eq!(
        done.json(),
        json!({ "handedOver": { shared.to_string(): carol.to_string() },
                "deletedLists": [gone.to_string()] })
    );
    let left = |sql: &'static str| {
        let db = &db;
        async move { db.query(sql, &[]).await.unwrap().len() }
    };
    let users = db
        .query(
            "select 1 from users where id = any($1)",
            &[&vec![ann, agent]],
        )
        .await
        .unwrap();
    assert!(users.is_empty());
    let owner: Uuid = db
        .query_one(
            "select user_id from space_members where space_id = $1 and role = 'owner'",
            &[&shared],
        )
        .await
        .unwrap()
        .get("user_id");
    let said: Option<i64> = db
        .query_one("select key_version from spaces where id = $1", &[&shared])
        .await
        .unwrap()
        .get("key_version");
    assert_eq!(said, None);
    assert_eq!(owner, carol);
    let deleted: Vec<Uuid> = db
        .query(
            "select id from spaces where deleted_at is not null order by id",
            &[],
        )
        .await
        .unwrap()
        .iter()
        .map(|r| r.get("id"))
        .collect();
    assert_eq!(deleted, [alone, gone]);
    assert_eq!(
        left("select 1 from files where id::text not like 'b0b0b0b0%'").await,
        1
    );
    assert!(!on_disk(stored[0]) && on_disk(stored[1]));
    assert_eq!(left("select 1 from billing_accounts").await, 0);
    // The copy comes to bob's devices, which have read his list.
    assert_eq!(
        left("select 1 from records where seq = 2 and shadowed").await,
        1
    );
    // Carol's list and the one handed over: ann left them, so their keys are made again.
    let rekey = db
        .query_one(
            "select rekey_at is not null as rekey from spaces where id = $1",
            &[&carols],
        )
        .await
        .unwrap()
        .get::<_, bool>("rekey");
    assert!(rekey);
    assert_eq!(left("select 1 from deleted_members").await, 2);
    // The session is gone with the account.
    assert_eq!(
        w.call("GET", "/api/me", None, &token).await.status,
        StatusCode::UNAUTHORIZED
    );

    // Without a password (signs in with passkeys only), a recent sign-in instead.
    db.execute(
        "update users set password_hash = null where id = $1",
        &[&carol],
    )
    .await
    .unwrap();
    let stale = create_session(&**db, carol, None, false, None, false)
        .await
        .unwrap();
    assert_eq!(
        refused(delete(json!({}), &stale).await),
        (StatusCode::FORBIDDEN, "reauth_required".into())
    );
    let shared_body = json!({ "lists": [{ "list": shared.to_string(), "to": bob.to_string() }] });
    let done = delete(shared_body, &carol_token).await;
    assert_eq!(done.status, StatusCode::OK, "{}", done.body);
    assert_eq!(
        done.json()["handedOver"][shared.to_string()],
        bob.to_string()
    );
    // Carol's own list went with her, and its file too.
    assert!(!on_disk(stored[1]));
    tokio::fs::remove_dir_all(&dir).await.ok();
});

with_db!(starting_over_keeps_the_login, async |url: String| {
    let w = world(&url);
    let (ann, _) = w.person("ann@example.com").await;
    let (bob, _) = w.person("bob@example.com").await;
    let list_id = Uuid::from_u128(1);
    list(&w, list_id, &[(ann, "owner"), (bob, "editor")]).await;
    let db = w.pool.get().await.unwrap();
    let account: Uuid = db
        .query_one(
            "insert into billing_accounts (kind, person_id) values ('person', $1) returning id",
            &[&ann],
        )
        .await
        .unwrap()
        .get("id");
    db.execute(
        "insert into grants (account_id, given_by) values ($1, $2)",
        &[&account, &ann],
    )
    .await
    .unwrap();
    let before = db
        .query_one("select email_hmac, role from users where id = $1", &[&ann])
        .await
        .unwrap();
    let options = |old: &str| DeleteOptions {
        choose_all: false,
        restart: Some(Restart {
            hash: "new-hash".into(),
            old_hash: Some(old.into()),
            kdf: None,
        }),
    };
    // Not when the login changed since: the new password may be for the old address.
    let late = delete_account(&w.state, ann, &[], &options("an older hash")).await;
    assert_eq!(late.unwrap().unwrap_err(), DeleteError::LoginChanged);
    // The last admin may start over.
    let done = delete_account(&w.state, ann, &[], &options("not-a-hash"))
        .await
        .unwrap()
        .unwrap();
    let new = done.restarted_as.unwrap();
    assert_ne!(new, ann);
    assert_eq!(done.handed_over.get(&list_id), Some(&bob));
    let after = db
        .query_one(
            "select email_hmac, role, password_hash, email_verified from users where id = $1",
            &[&new],
        )
        .await
        .unwrap();
    assert_eq!(
        after.get::<_, Vec<u8>>("email_hmac"),
        before.get::<_, Vec<u8>>("email_hmac")
    );
    assert_eq!(
        after.get::<_, String>("role"),
        before.get::<_, String>("role")
    );
    assert_eq!(after.get::<_, String>("password_hash"), "new-hash");
    assert!(after.get::<_, bool>("email_verified"));
    // A personal space, the billing account and the free sync they gave themselves.
    let personal = db
        .query_opt(
            "select 1 from space_members where space_id = $1 and user_id = $1 and role = 'owner'",
            &[&new],
        )
        .await
        .unwrap();
    assert!(personal.is_some());
    let moved = db
        .query_one(
            "select a.person_id, g.given_by from billing_accounts a join grants g on g.account_id = a.id",
            &[],
        )
        .await
        .unwrap();
    assert_eq!(moved.get::<_, Uuid>("person_id"), new);
    assert_eq!(moved.get::<_, Uuid>("given_by"), new);
    // An agent isn't a person: nothing to delete.
    assert_eq!(
        delete_account(
            &w.state,
            Uuid::from_u128(77),
            &[],
            &DeleteOptions::default()
        )
        .await
        .unwrap()
        .unwrap_err(),
        DeleteError::NotFound
    );
});

with_db!(
    who_gets_a_list_is_a_person_in_it_and_gets_no_other,
    async |url: String| {
        let w = world(&url);
        let db = w.pool.get().await.unwrap();
        let (ann, _) = w.person("ann@example.com").await;
        let (bob, _) = w.person("bob@example.com").await;
        let (carol, _) = w.person("carol@example.com").await;
        let (dora, _) = w.person("dora@example.com").await;
        let agent = async |of: Uuid| -> Uuid {
            db.query_one(
                "insert into users (owner_id) values ($1) returning id",
                &[&of],
            )
            .await
            .unwrap()
            .get(0)
        };
        let (anns, bobs) = (agent(ann).await, agent(bob).await);
        let [shared, by_agent, doras, last] = [1, 2, 3, 4].map(Uuid::from_u128);
        // Bob's agent has been in it the longest, but an agent never owns a list.
        list(
            &w,
            shared,
            &[(ann, "owner"), (bobs, "editor"), (bob, "viewer")],
        )
        .await;
        list(&w, by_agent, &[(anns, "owner"), (carol, "editor")]).await;
        list(&w, doras, &[(dora, "owner"), (bob, "viewer")]).await;
        // Nobody who could own it is left in this one.
        list(&w, last, &[(ann, "owner"), (bobs, "editor")]).await;
        db.execute(
            "update space_members set created_at = now() - interval '1 year' where user_id = $1",
            &[&bobs],
        )
        .await
        .unwrap();
        db.execute("update users set role = 'admin' where id = $1", &[&bob])
            .await
            .unwrap();

        // An agent isn't an account to delete: it goes with its person, or in their settings.
        let agent = delete_account(&w.state, bobs, &[], &DeleteOptions::default()).await;
        assert_eq!(agent.unwrap().unwrap_err(), DeleteError::NotFound);
        // Another admin who is blocked can't look after the server: ann is the last one.
        let delete = || async {
            delete_account(&w.state, ann, &[], &DeleteOptions::default())
                .await
                .unwrap()
        };
        let block = "update users set blocked_at = case when $2 then now() end where id = $1";
        db.execute(block, &[&bob, &true]).await.unwrap();
        assert_eq!(delete().await.unwrap_err(), DeleteError::LastAdmin);
        db.execute(block, &[&bob, &false]).await.unwrap();

        let mut done = delete().await.unwrap();
        assert_eq!(done.handed_over, [(shared, bob), (by_agent, carol)].into());
        // Those who were in a list with ann or her agent hear of it, and nobody else.
        let mut heard = vec![bob, bobs, carol];
        heard.sort();
        done.notify.sort();
        assert_eq!(done.notify, heard);
        let roles: Vec<(Uuid, Uuid, String)> = db
            .query(
                "select space_id, user_id, role from space_members
                 where space_id = any($1) order by space_id, role desc",
                &[&vec![shared, by_agent, doras, last]],
            )
            .await
            .unwrap()
            .iter()
            .map(|r| (r.get(0), r.get(1), r.get(2)))
            .collect();
        assert_eq!(
            roles,
            [
                (shared, bob, "owner".to_owned()),
                (shared, bobs, "editor".to_owned()),
                (by_agent, carol, "owner".to_owned()),
                (doras, bob, "viewer".to_owned()),
                (doras, dora, "owner".to_owned()),
            ]
        );
    }
);

with_db!(
    starting_over_leaves_other_accounts_and_their_free_sync,
    async |url: String| {
        let w = world(&url);
        let db = w.pool.get().await.unwrap();
        let (ann, _) = w.person("ann@example.com").await;
        let (bob, _) = w.person("bob@example.com").await;
        let account = async |of: Uuid| -> Uuid {
            db.query_one(
                "insert into billing_accounts (kind, person_id) values ('person', $1) returning id",
                &[&of],
            )
            .await
            .unwrap()
            .get(0)
        };
        let (bobs, anns) = (account(bob).await, account(ann).await);
        // Bob, an admin too, gave both of them free sync, and Ann herself too.
        for (account, by) in [(bobs, bob), (anns, bob), (anns, ann)] {
            db.execute(
                "insert into grants (account_id, given_by) values ($1, $2)",
                &[&account, &by],
            )
            .await
            .unwrap();
        }
        let options = DeleteOptions {
            choose_all: false,
            restart: Some(Restart {
                hash: "new-hash".into(),
                old_hash: Some("not-a-hash".into()),
                kdf: None,
            }),
        };
        let done = delete_account(&w.state, ann, &[], &options)
            .await
            .unwrap()
            .unwrap();
        let new = done.restarted_as.unwrap();
        let accounts: BTreeSet<(Uuid, Uuid, Uuid)> = db
            .query(
                "select a.id, a.person_id, g.given_by
                 from billing_accounts a join grants g on g.account_id = a.id",
                &[],
            )
            .await
            .unwrap()
            .iter()
            .map(|r| (r.get(0), r.get(1), r.get(2)))
            .collect();
        assert_eq!(
            accounts,
            [(bobs, bob, bob), (anns, new, bob), (anns, new, new)].into()
        );
    }
);

with_db!(
    signing_an_agent_out_everywhere_ends_its_open_code,
    async |url: String| {
        let w = world(&url);
        let (_, token) = w.person("ann@example.com").await;
        let made = w
            .call(
                "POST",
                "/api/agents",
                Some(json!({ "publicKey": key32('a'), "kemPublicKey": kem() })),
                &token,
            )
            .await;
        assert_eq!(made.status, StatusCode::CREATED, "{}", made.body);
        let agent = made.json()["id"].as_str().unwrap().to_owned();
        let open = w
            .call(
                "POST",
                &format!("/api/agents/{agent}/pairing"),
                Some(json!({
                    "auth": key32('p'),
                    "sealed": { "nonce": "AAAA", "ciphertext": "AAAAAA==" },
                })),
                &token,
            )
            .await;
        assert_eq!(open.status, StatusCode::CREATED, "{}", open.body);
        let out = w
            .call(
                "DELETE",
                &format!("/api/agents/{agent}/sessions"),
                None,
                &token,
            )
            .await;
        assert_eq!(out.status, StatusCode::NO_CONTENT, "{}", out.body);
        let a = w
            .call(
                "POST",
                "/api/auth/agent",
                Some(json!({ "auth": key32('p') })),
                "",
            )
            .await;
        assert_eq!(
            (a.status, a.body.as_str()),
            (StatusCode::NOT_FOUND, r#"{"error":"invalid_code"}"#)
        );
    }
);

impl World {
    /// Another sign-in of `user`, as on a second device.
    async fn device(&self, user: Uuid) -> String {
        let db = self.pool.get().await.unwrap();
        create_session(&**db, user, None, false, None, true)
            .await
            .unwrap()
    }

    /// The ids of the sessions someone's Settings list.
    async fn devices(&self, token: &str) -> Vec<String> {
        let a = self.call("GET", "/api/sessions", None, token).await;
        assert_eq!(a.status, StatusCode::OK, "{}", a.body);
        let list = a.json();
        let ids = list.as_array().unwrap().iter();
        ids.map(|s| s["id"].as_str().unwrap().to_owned()).collect()
    }

    async fn signed_in(&self, token: &str) -> bool {
        let a = self.call("GET", "/api/sessions", None, token).await;
        assert!([StatusCode::OK, StatusCode::UNAUTHORIZED].contains(&a.status));
        a.status == StatusCode::OK
    }
}

with_db!(
    signing_out_other_devices_ends_ones_own_and_no_one_elses,
    async |url: String| {
        let w = world(&url);
        let (ann, laptop) = w.person("ann@example.com").await;
        let (bob, bobs) = w.person("bob@example.com").await;
        let (phone, tablet) = (w.device(ann).await, w.device(ann).await);
        let bobs_phone = w.device(bob).await;
        let db = w.pool.get().await.unwrap();
        // The command line signs in with a key, and one device's time ran out.
        let key = Uuid::from_u128(7);
        db.batch_execute(&format!(
            "insert into api_keys (id, user_id, auth_hash, sealed, name)
               values ('{key}', '{ann}', 'hash', '{{}}', '{{}}');"
        ))
        .await
        .unwrap();
        create_session(&**db, ann, None, false, Some(key), false)
            .await
            .unwrap();
        db.batch_execute(&format!(
            "insert into sessions (token_hash, user_id, expires_at)
               values ('gone', '{ann}', now() - interval '1 second')"
        ))
        .await
        .unwrap();

        let mine = w.devices(&laptop).await;
        assert_eq!(mine.len(), 4, "only what is signed in now, only Ann's");
        let theirs = w.devices(&bobs).await;
        assert_eq!(theirs.len(), 2);

        // One: the phone. Bob can't end it, and it is the only one that goes.
        let listed = w.call("GET", "/api/sessions", None, &phone).await.json();
        let current = |s: &&Value| s["current"] == json!(true);
        let of_phone = listed.as_array().unwrap().iter().find(current).unwrap()["id"].clone();
        let path = format!("/api/sessions/{}", of_phone.as_str().unwrap());
        let a = w.call("DELETE", &path, None, &bobs).await;
        assert_eq!(a.status, StatusCode::NOT_FOUND, "{}", a.body);
        assert!(w.signed_in(&phone).await);
        let a = w.call("DELETE", &path, None, &laptop).await;
        assert_eq!(a.status, StatusCode::NO_CONTENT, "{}", a.body);
        assert!(!w.signed_in(&phone).await);
        for still in [&laptop, &tablet, &bobs, &bobs_phone] {
            assert!(w.signed_in(still).await);
        }

        // All others: this one stays, and what signs in with a key has its own list.
        let a = w.call("DELETE", "/api/sessions", None, &laptop).await;
        assert_eq!(a.status, StatusCode::OK, "{}", a.body);
        assert!(!w.signed_in(&tablet).await);
        assert!(w.signed_in(&laptop).await);
        assert_eq!(w.devices(&laptop).await.len(), 2);
        let left = "select count(*) from sessions where api_key_id = $1";
        let left: i64 = db.query_one(left, &[&key]).await.unwrap().get(0);
        assert_eq!(left, 1);
        assert_eq!(w.devices(&bobs).await, theirs);
    }
);

with_db!(
    each_account_and_each_device_has_its_own_keys,
    async |url: String| {
        let w = world(&url);
        let (ann, laptop) = w.person("ann@example.com").await;
        let phone = w.device(ann).await;
        let (_, bobs) = w.person("bob@example.com").await;

        // What unlocks a device: its own, whatever the others store.
        let devices = [(&laptop, 'l'), (&phone, 'p'), (&bobs, 'b')];
        for (token, c) in devices {
            let key = Some(json!({ "key": key32(c) }));
            let a = w.call("PUT", "/api/session/key", key, token).await;
            assert_eq!(a.status, StatusCode::NO_CONTENT, "{}", a.body);
        }
        for (token, c) in devices {
            let a = w.call("GET", "/api/session/key", None, token).await;
            assert_eq!(a.status, StatusCode::OK, "{}", a.body);
            // (The last digit's spare bits come back as zeros.)
            let answer = a.json();
            assert_eq!(
                answer["key"].as_str().unwrap().get(..42),
                key32(c).get(..42)
            );
        }
        // Sealed with the device's own token, which the database doesn't have: whoever could
        // write there still can't read one device's key with another.
        let db = w.pool.get().await.unwrap();
        let swap = "update sessions set local_key = (select local_key from sessions
             where token_hash = $1) where token_hash = $2";
        let (from, to) = (hash_token(&bobs), hash_token(&phone));
        assert_eq!(db.execute(swap, &[&from, &to]).await.unwrap(), 1);
        let a = w.call("GET", "/api/session/key", None, &phone).await;
        assert_eq!(a.status, StatusCode::NOT_FOUND, "{}", a.body);

        // The account's keys: a second device never writes over what it hasn't seen.
        let blob = |c: &str| {
            json!({ "v": 2,
                "passphrase": {
                    "kdf": { "alg": "argon2id13", "opslimit": 3, "memlimit": 67_108_864 },
                    "salt": "AAAA", "nonce": "AAAA", "ciphertext": c },
                "recovery": { "nonce": "AAAA", "ciphertext": c } })
        };
        let put = async |token: &str, c: &str, rev: u32| {
            let body = json!({ "blob": blob(c), "rev": rev });
            w.call("PUT", "/api/keys", Some(body), token).await.status
        };
        let stored = async |token: &str| {
            let a = w.call("GET", "/api/keys", None, token).await;
            assert_eq!(a.status, StatusCode::OK, "{}", a.body);
            let a = a.json();
            (a["blob"].clone(), a["rev"].clone())
        };
        assert_eq!(put(&bobs, "BBBB", 0).await, StatusCode::OK);
        // (Bob having keys doesn't keep Ann from setting up hers.)
        assert_eq!(put(&laptop, "AAAA", 0).await, StatusCode::OK);
        assert_eq!(put(&phone, "CCCC", 0).await, StatusCode::CONFLICT);
        assert_eq!(put(&laptop, "DDDD", 1).await, StatusCode::OK);
        assert_eq!(put(&phone, "CCCC", 1).await, StatusCode::CONFLICT);
        assert_eq!(stored(&phone).await, (blob("DDDD"), json!(2)));
        assert_eq!(stored(&bobs).await, (blob("BBBB"), json!(1)));
    }
);

with_db!(
    live_updates_stop_for_a_device_signed_out_meanwhile,
    async |url: String| {
        let w = world(&url);
        let (ann, laptop) = w.person("ann@example.com").await;
        let phone = w.device(ann).await;
        let open = async |token: &str| {
            let req = Request::builder()
                .uri("/api/sync/events")
                .header("host", "app.test")
                .header("x-forwarded-for", "198.18.0.1")
                .header("authorization", format!("Bearer {token}"))
                .body(Body::empty())
                .unwrap();
            let res = w.app.clone().oneshot(req).await.unwrap();
            assert_eq!(res.status(), StatusCode::OK);
            res.into_body()
        };
        let (mut stays, mut ends) = (open(&laptop).await, open(&phone).await);
        let a = w.call("DELETE", "/api/sessions", None, &laptop).await;
        assert_eq!(a.status, StatusCode::OK, "{}", a.body);
        let soon = std::time::Duration::from_secs(20);
        let first = tokio::time::timeout(soon, stays.frame()).await.unwrap();
        let first = first.unwrap().unwrap().into_data().unwrap();
        assert!(first.starts_with(b"event: ready"), "{first:?}");
        let last = tokio::time::timeout(soon, ends.frame()).await;
        assert!(last.expect("the connection ends").is_none());
    }
);

with_db!(
    guessing_an_agents_code_or_a_key_is_stopped,
    async |url: String| {
        let w = world(&url);
        for path in ["/api/auth/agent", "/api/auth/key"] {
            let guess = async || {
                let body = json!({ "auth": key32('g') });
                w.call("POST", path, Some(body), "").await.status
            };
            for _ in 0..30 {
                assert_eq!(guess().await, StatusCode::NOT_FOUND, "{path}");
            }
            assert_eq!(guess().await, StatusCode::TOO_MANY_REQUESTS, "{path}");
        }
    }
);

with_db!(
    keys_the_password_would_not_open_at_the_next_sign_in_are_refused,
    async |url: String| {
        let w = world(&url);
        let (ann, laptop) = w.person("ann@example.com").await;
        let (bob, bobs) = w.person("bob@example.com").await;
        let kdf = |mib: u64| json!({ "alg": "argon2id13", "opslimit": 3, "memlimit": mib << 20 });
        let db = w.pool.get().await.unwrap();
        let set = "update users set login_kdf = $2 where id = $1";
        db.execute(set, &[&ann, &kdf(256)]).await.unwrap();
        db.execute(set, &[&bob, &kdf(64)]).await.unwrap();
        let slot = |c: &str, kdf: Option<Value>| {
            let mut slot = json!({ "login": true, "nonce": "AAAA", "ciphertext": c });
            if let Some(kdf) = kdf {
                slot["kdf"] = kdf;
            }
            slot
        };
        let put = async |token: &str, slot: Value, recovery: &str, rev: u32| {
            let blob = json!({ "v": 2, "passphrase": slot,
                "recovery": { "nonce": "AAAA", "ciphertext": recovery } });
            let body = json!({ "blob": blob, "rev": rev });
            let a = w.call("PUT", "/api/keys", Some(body), token).await;
            (a.status, a.body)
        };
        let stored = async |token: &str| {
            let a = w.call("GET", "/api/keys", None, token).await.json();
            a["blob"]["passphrase"].clone()
        };
        let refused = |(status, body): (StatusCode, String)| {
            assert_eq!(status, StatusCode::CONFLICT, "{body}");
            assert!(body.contains("login_kdf"), "{body}");
        };
        let mine = slot("AAAA", Some(kdf(256)));
        refused(put(&laptop, slot("AAAA", Some(kdf(64))), "RRRR", 0).await);
        refused(put(&laptop, slot("AAAA", None), "RRRR", 0).await);
        let (status, body) = put(&laptop, mine.clone(), "RRRR", 0).await;
        assert_eq!(status, StatusCode::OK, "{body}");

        // An app from before login parameters makes a new recovery key: it sends the password's
        // slot back as it knows it, and that still opens with the password.
        let (status, body) = put(&laptop, slot("AAAA", None), "SSSS", 1).await;
        assert_eq!(status, StatusCode::OK, "{body}");
        assert_eq!(stored(&laptop).await, mine);
        // One it sealed itself (with the weaker keys) doesn't.
        refused(put(&laptop, slot("BBBB", None), "SSSS", 2).await);
        let mut other = slot("AAAA", None);
        other["nonce"] = json!("BBBB");
        refused(put(&laptop, other, "SSSS", 2).await);
        refused(put(&laptop, slot("AAAA", Some(kdf(64))), "SSSS", 2).await);
        assert_eq!(stored(&laptop).await, mine);

        // Each account by its own parameters.
        let (status, body) = put(&bobs, slot("BBBB", None), "RRRR", 0).await;
        assert_eq!(status, StatusCode::OK, "{body}");
        assert_eq!(stored(&bobs).await, slot("BBBB", None));
    }
);

with_db!(
    an_admin_s_invitations_and_requests_are_each_about_one_address,
    async |url: String| {
        let w = world(&url);
        let key = &w.state.data_key;
        let mut db = w.pool.get().await.unwrap();
        let (ann, _) = w.person("ann@example.com").await;
        let invited = async || -> BTreeSet<Uuid> {
            let db = w.pool.get().await.unwrap();
            let rows = db.query("select id from invitations", &[]).await.unwrap();
            rows.iter().map(|r| r.get(0)).collect()
        };

        let mut ids = Vec::new();
        for email in ["old@x.test", "bob@x.test", "joined@x.test", "carol@x.test"] {
            let invitation = create_invitation(&mut db, key, email, Some(ann), None, false);
            ids.push(invitation.await.unwrap().id);
        }
        let (old, bob, joined, carol) = (ids[0], ids[1], ids[2], ids[3]);
        db.execute(
            "update invitations set expires_at = now() - interval '1 year' where id = $1",
            &[&old],
        )
        .await
        .unwrap();
        db.execute(
            "update invitations set used_at = now() where id = $1",
            &[&joined],
        )
        .await
        .unwrap();

        // Another link for one address: the other people's links still work, and who joined with
        // which stays in the list; only what ran out long ago is cleared away.
        let mut again = Vec::new();
        for email in ["bob@x.test", "joined@x.test"] {
            let invitation = create_invitation(&mut db, key, email, Some(ann), None, false);
            again.push(invitation.await.unwrap().id);
        }
        assert_eq!(invited().await, [joined, carol, again[0], again[1]].into());
        assert!(!invited().await.contains(&bob));

        // Withdrawing takes back one open link, and nothing once someone joined with it.
        assert!(!withdraw_invitation(&db, joined).await.unwrap());
        assert!(withdraw_invitation(&db, again[0]).await.unwrap());
        assert!(!withdraw_invitation(&db, again[0]).await.unwrap());
        assert_eq!(invited().await, [joined, carol, again[1]].into());

        // Turning down one address leaves the requests for others, and lists shared with it by a
        // mail that already went out.
        let lists = [1, 2, 3].map(Uuid::from_u128);
        for (id, email, via) in [
            (lists[0], "dora@x.test", "admin"),
            (lists[1], "dora@x.test", "email"),
            (lists[2], "emil@x.test", "admin"),
        ] {
            list(&w, id, &[(ann, "owner")]).await;
            db.execute(
                "insert into pending_shares (space_id, from_user, via, email_hmac, expires_at)
                 values ($1, $2, $3, $4, now() + interval '7 days')",
                &[&id, &ann, &via, &key.email_lookup(email).unwrap()],
            )
            .await
            .unwrap();
        }
        assert!(dismiss_join_request(&db, key, "dora@x.test").await.unwrap());
        assert!(!dismiss_join_request(&db, key, "dora@x.test").await.unwrap());
        let left = db
            .query(
                "select space_id from pending_shares where from_user = $1",
                &[&ann],
            )
            .await
            .unwrap();
        let left: BTreeSet<Uuid> = left.iter().map(|r| r.get(0)).collect();
        assert_eq!(left, [lists[1], lists[2]].into());
    }
);
