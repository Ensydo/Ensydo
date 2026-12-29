//! The ported routes, end to end against a real database: sign-up with a mailed code, login,
//! `/api/me` and logout, as the API suite's setup (`crates/ensydo-server/ts-tests/api/client.ts`) uses them.
//!
//! Needs `TEST_DATABASE_URL` (as tests/http.rs); without it every test passes doing nothing
//! (except on CI, `CI=true`, where it fails).
//! Each password hash takes seconds in a debug build: the tests hash as few as they can.

#![expect(
    clippy::unwrap_used,
    clippy::panic,
    reason = "tests: the helpers outside #[test] fns may panic too"
)]

use std::sync::Arc;
use std::time::Duration;

use axum::Router;
use axum::body::Body;
use deadpool_postgres::Pool;
use ensydo_server::auth::new_token;
use ensydo_server::config::{Env, load_config};
use ensydo_server::email_codes::{CodePurpose, create_email_code};
use ensydo_server::http::AppState;
use ensydo_server::mail::{MailSender, Outbox};
use ensydo_server::{db, routes};
use http::{HeaderMap, Request, StatusCode};
use http_body_util::BodyExt;
use serde_json::{Value, json};
use tower::ServiceExt;

#[path = "common/bystanders.rs"]
mod bystanders;

const DATA_KEY: &str = "BwcHBwcHBwcHBwcHBwcHBwcHBwcHBwcHBwcHBwcHBwc=";
const PASSWORD: &str = "correct horse battery";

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
        "ensydo_routes_{}",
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

/// The app with SMTP set (its mail captured) and addresses proven by code.
fn world(url: &str, extra: &[(&str, &str)]) -> World {
    world_with(url, extra, true)
}

/// The app; with `mail` false, as if it had no SMTP.
fn world_with(url: &str, extra: &[(&str, &str)], mail: bool) -> World {
    let mut env: Env = [
        ("DATABASE_URL", url),
        ("ENSYDO_APP_URL", "http://app.test"),
        ("ENSYDO_DATA_KEY", DATA_KEY),
        ("ENSYDO_SMTP_HOST", "localhost"),
        ("ENSYDO_SMTP_SECURITY", "off"),
        ("ENSYDO_SMTP_FROM", "ensydo@app.test"),
        ("ENSYDO_EMAILS_VERIFIED", "false"),
    ]
    .iter()
    .map(|(k, v)| ((*k).to_owned(), (*v).to_owned()))
    .collect();
    for (k, v) in extra {
        env.insert((*k).to_owned(), (*v).to_owned());
    }
    let config = load_config(&env, &|_| Err(std::io::ErrorKind::NotFound.into())).unwrap();
    let pool = db::connect(url).unwrap();
    let mut state = AppState::new(config, one_connection(url), "test".into(), 7).unwrap();
    let (sender, outbox) = MailSender::capture().unwrap();
    state.mail = mail.then_some(sender);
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
    headers: HeaderMap,
    body: String,
}

impl Answer {
    fn json(&self) -> Value {
        serde_json::from_str(&self.body).unwrap()
    }
}

impl World {
    async fn call(
        &self,
        method: &str,
        path: &str,
        body: Option<Value>,
        auth: &[(&str, String)],
    ) -> Answer {
        let mut req = Request::builder()
            .method(method)
            .uri(path)
            .header("host", "app.test")
            .header("x-forwarded-for", "198.18.0.1");
        for (name, value) in auth {
            req = req.header(*name, value);
        }
        let req = match body {
            Some(body) => req
                .header("content-type", "application/json")
                .header("origin", "http://app.test")
                .body(Body::from(body.to_string())),
            None => req.body(Body::empty()),
        };
        let res = self.app.clone().oneshot(req.unwrap()).await.unwrap();
        let status = res.status();
        let headers = res.headers().clone();
        let bytes = res.into_body().collect().await.unwrap().to_bytes();
        let body = String::from_utf8_lossy(&bytes).into_owned();
        bystanders::stay_unseen(path, &body);
        Answer {
            status,
            headers,
            body,
        }
    }

    async fn post(&self, path: &str, body: Value) -> Answer {
        self.call("POST", path, Some(body), &[]).await
    }

    /// The mails sent to `to` so far, waiting a moment for the ones sent after the answer.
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
            tokio::time::sleep(Duration::from_millis(50)).await;
        }
        panic!("no mail to {to}");
    }
}

/// The code in a code mail's subject (`/^\d{6} /`, as the API suite reads it).
fn code_of(subject: &str) -> String {
    let code: String = subject.chars().take(6).collect();
    assert!(code.chars().all(|c| c.is_ascii_digit()), "{subject}");
    assert_eq!(subject.chars().nth(6), Some(' '), "{subject}");
    code
}

/// The cookie's `name=value`, from a Set-Cookie header.
fn cookie_of(headers: &HeaderMap) -> String {
    let set = headers["set-cookie"].to_str().unwrap();
    set.split(';').next().unwrap().to_owned()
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

with_db!(sign_up_log_in_and_out, async |url: String| {
    let w = world(&url, &[]);
    let email = "first@example.com";

    // Step 1: a code by mail.
    let a = w
        .post(
            "/api/auth/signup/code",
            json!({ "email": " First@Example.com " }),
        )
        .await;
    assert_eq!(a.status, StatusCode::NO_CONTENT, "{}", a.body);
    let mails = w.mails_to(email, 1).await;
    let code = code_of(&mails[0].0);
    let wrong = if code == "000000" { "000001" } else { "000000" };

    let a = w
        .post(
            "/api/auth/signup/code/check",
            json!({ "email": email, "code": wrong }),
        )
        .await;
    assert_eq!(
        (a.status, a.body.as_str()),
        (StatusCode::BAD_REQUEST, r#"{"error":"wrong_code"}"#)
    );
    let a = w
        .post(
            "/api/auth/signup/code/check",
            json!({ "email": email, "code": code }),
        )
        .await;
    assert_eq!(a.status, StatusCode::NO_CONTENT, "{}", a.body);

    // Without the code, or with a wrong one: no account (and no hash spent).
    let a = w
        .post(
            "/api/auth/password/signup",
            json!({ "email": email, "password": PASSWORD }),
        )
        .await;
    assert_eq!(
        (a.status, a.body.as_str()),
        (StatusCode::BAD_REQUEST, r#"{"error":"code_required"}"#)
    );

    // Step 2: the password, with the code; signed in by cookie.
    let a = w
        .post(
            "/api/auth/password/signup",
            json!({ "email": email, "password": PASSWORD, "code": code, "locale": "de" }),
        )
        .await;
    assert_eq!(a.status, StatusCode::OK, "{}", a.body);
    let set = a.headers["set-cookie"].to_str().unwrap().to_owned();
    assert!(
        set.ends_with("; Max-Age=15552000; Path=/; HttpOnly; SameSite=Lax"),
        "{set}"
    );
    assert!(set.starts_with("ensydo_session="), "{set}");
    let answer = a.json();
    assert!(answer["device"].as_str().is_some_and(|d| !d.is_empty()));
    assert!(answer.get("token").is_none());
    let cookie = cookie_of(&a.headers);

    // The code is used up.
    let a = w
        .post(
            "/api/auth/signup/code/check",
            json!({ "email": email, "code": code }),
        )
        .await;
    assert_eq!(a.status, StatusCode::BAD_REQUEST);

    // /api/me, in its usual key order; the first account is the admin.
    let a = w
        .call("GET", "/api/me", None, &[("cookie", cookie.clone())])
        .await;
    assert_eq!(a.status, StatusCode::OK, "{}", a.body);
    let me = a.json();
    let keys: Vec<&str> = me.as_object().unwrap().keys().map(String::as_str).collect();
    assert_eq!(
        keys,
        [
            "id",
            "email",
            "hasPassword",
            "emailVerified",
            "reminderEmails",
            "telemetry",
            "usageStats",
            "files",
            "agentOf",
            "admin",
            "apiKey",
            "publicKey"
        ]
    );
    assert_eq!(me["email"], email);
    assert_eq!(me["hasPassword"], true);
    assert_eq!(me["emailVerified"], true);
    assert_eq!(me["admin"], true);
    assert_eq!(me["agentOf"], Value::Null);
    assert_eq!(me["apiKey"], Value::Null);
    // No identity registered yet.
    assert_eq!(me["publicKey"], Value::Null);

    // Logging in again with the same address: the "you have an account" mail, no code.
    let a = w
        .post("/api/auth/signup/code", json!({ "email": email }))
        .await;
    assert_eq!(a.status, StatusCode::NO_CONTENT);
    let mails = w.mails_to(email, 2).await;
    assert!(
        !mails[1].0.starts_with(|c: char| c.is_ascii_digit()),
        "{}",
        mails[1].0
    );
    // A code made by hand still can't take the address twice.
    let db = w.pool.get().await.unwrap();
    let code = create_email_code(&**db, &w.state.data_key, CodePurpose::Signup, email, None)
        .await
        .unwrap();
    drop(db);
    let a = w
        .post(
            "/api/auth/password/signup",
            json!({ "email": email, "password": PASSWORD, "code": code }),
        )
        .await;
    assert_eq!(
        (a.status, a.body.as_str()),
        (StatusCode::CONFLICT, r#"{"error":"email_taken"}"#)
    );

    // Login: a wrong password, then the Android app's way (the token, no cookie).
    let a = w
        .post(
            "/api/auth/password/login",
            json!({ "email": email, "password": "not the password" }),
        )
        .await;
    assert_eq!(
        (a.status, a.body.as_str()),
        (
            StatusCode::UNAUTHORIZED,
            r#"{"error":"invalid_credentials"}"#
        )
    );
    let a = w
        .post(
            "/api/auth/password/login",
            json!({ "email": email, "password": PASSWORD, "app": true }),
        )
        .await;
    assert_eq!(a.status, StatusCode::OK, "{}", a.body);
    assert!(a.headers.get("set-cookie").is_none());
    let token = a.json()["token"].as_str().unwrap().to_owned();
    let bearer = ("authorization", format!("Bearer {token}"));
    let a = w
        .call("GET", "/api/me", None, std::slice::from_ref(&bearer))
        .await;
    assert_eq!(a.status, StatusCode::OK);
    assert_eq!(a.json()["id"], me["id"]);

    // Logout ends that session and clears the cookie; the other session stays.
    let a = w
        .call(
            "POST",
            "/api/auth/logout",
            Some(json!({})),
            std::slice::from_ref(&bearer),
        )
        .await;
    assert_eq!(a.status, StatusCode::NO_CONTENT, "{}", a.body);
    assert_eq!(
        a.headers["set-cookie"].to_str().unwrap(),
        "ensydo_session=; Max-Age=0; Path=/"
    );
    let a = w.call("GET", "/api/me", None, &[bearer]).await;
    assert_eq!(a.status, StatusCode::UNAUTHORIZED);
    let a = w.call("GET", "/api/me", None, &[("cookie", cookie)]).await;
    assert_eq!(a.status, StatusCode::OK);
});

with_db!(
    unknown_addresses_fail_like_wrong_passwords,
    async |url: String| {
        let w = world(&url, &[]);
        let a = w
            .post(
                "/api/auth/password/login",
                json!({ "email": "nobody@example.com", "password": PASSWORD }),
            )
            .await;
        assert_eq!(
            (a.status, a.body.as_str()),
            (
                StatusCode::UNAUTHORIZED,
                r#"{"error":"invalid_credentials"}"#
            )
        );
    }
);

with_db!(
    bad_links_and_a_missing_setup_link_are_refused,
    async |url: String| {
        let invite = "a".repeat(43);
        let w = world(&url, &[]);
        let a = w
            .post(
                "/api/auth/signup/code",
                json!({ "email": "x@example.com", "invite": invite }),
            )
            .await;
        assert_eq!(
            (a.status, a.body.as_str()),
            (StatusCode::BAD_REQUEST, r#"{"error":"invalid_invite"}"#)
        );

        let w = world(&url, &[("ENSYDO_SETUP_TOKEN", &"b".repeat(43))]);
        let a = w
            .post("/api/auth/signup/code", json!({ "email": "x@example.com" }))
            .await;
        assert_eq!(
            (a.status, a.body.as_str()),
            (StatusCode::FORBIDDEN, r#"{"error":"signup_disabled"}"#)
        );

        // Without SMTP there's no code to ask for.
        let w = world_with(&url, &[], false);
        let a = w
            .post("/api/auth/signup/code", json!({ "email": "x@example.com" }))
            .await;
        assert_eq!(
            (a.status, a.body.as_str()),
            (StatusCode::NOT_FOUND, r#"{"error":"no_mail"}"#)
        );
        assert!(w.outbox.sent().is_empty());
    }
);

with_db!(
    bodies_are_checked_as_the_ts_schemas_are,
    async |url: String| {
        let w = world(&url, &[]);
        // bodyLimit 1024 on the code check, 4096 on asking for a code.
        let a = w
            .post(
                "/api/auth/signup/code/check",
                json!({ "email": "x@example.com", "code": "1", "pad": "x".repeat(2000) }),
            )
            .await;
        assert_eq!(a.status, StatusCode::PAYLOAD_TOO_LARGE);
        let a = w
            .post(
                "/api/auth/signup/code",
                json!({ "email": "x@example.com", "pad": "x".repeat(5000) }),
            )
            .await;
        assert_eq!(a.status, StatusCode::PAYLOAD_TOO_LARGE);
        // `v.optional` takes no null; `v.never` takes nothing at all.
        for body in [
            json!({ "email": "x@example.com", "password": PASSWORD, "app": null }),
            json!({ "email": "x@example.com", "password": PASSWORD, "invite": null }),
            json!({ "email": "x@example.com", "password": PASSWORD, "device": null }),
            json!({ "email": "x@example.com", "password": PASSWORD, "oldPassword": null }),
        ] {
            let a = w.post("/api/auth/password/signup", body.clone()).await;
            assert_eq!(a.status, StatusCode::BAD_REQUEST, "{body}: {}", a.body);
        }
        for body in [
            json!({ "email": "x@example.com", "password": PASSWORD, "device": null }),
            json!({ "email": "x@example.com", "password": PASSWORD, "oldPassword": null }),
        ] {
            let a = w.post("/api/auth/password/login", body.clone()).await;
            assert_eq!(a.status, StatusCode::BAD_REQUEST, "{body}: {}", a.body);
        }
    }
);

with_db!(creem_is_served, async |url: String| {
    let w = world(&url, &[]);
    let mut env: Env = [
        ("DATABASE_URL", url.as_str()),
        ("ENSYDO_APP_URL", "http://app.test"),
        ("ENSYDO_DATA_KEY", DATA_KEY),
        ("ENSYDO_BILLING", "creem"),
        ("ENSYDO_CREEM_API_KEY", "creem_test_x"),
        ("ENSYDO_CREEM_WEBHOOK_SECRET", "secret"),
        ("ENSYDO_CREEM_PRODUCTS", "month:prod_m,year:prod_y"),
    ]
    .iter()
    .map(|(k, v)| ((*k).to_owned(), (*v).to_owned()))
    .collect();
    env.insert("ENSYDO_FILES".into(), "off".into());
    let config = load_config(&env, &|_| Err(std::io::ErrorKind::NotFound.into())).unwrap();
    assert!(config.billing.is_some());
    let state = AppState::new(config, w.pool.clone(), "t".into(), 0).unwrap();
    assert!(state.providers.get("creem").is_some());
});

with_db!(two_step_sign_in, async |url: String| {
    use ensydo_server::two_step::{now_ms, step_of, totp_at};
    let w = world(&url, &[("ENSYDO_EMAILS_VERIFIED", "true")]);
    let email = "two@example.com";
    let a = w
        .post(
            "/api/auth/password/signup",
            json!({ "email": email, "password": PASSWORD }),
        )
        .await;
    assert_eq!(a.status, StatusCode::OK, "{}", a.body);
    let auth = [("cookie", cookie_of(&a.headers))];
    let get = |path: &'static str| w.call("GET", path, None, &auth);
    let post = |path: &'static str, body: Value| w.call("POST", path, Some(body), &auth);

    let a = get("/api/two-step").await;
    assert_eq!(a.body, r#"{"on":false,"since":null,"backupCodes":0}"#);
    let a = post("/api/two-step/setup", json!({})).await;
    assert_eq!(a.status, StatusCode::OK, "{}", a.body);
    let setup = a.json();
    let uri = setup["uri"].as_str().unwrap();
    assert!(uri.starts_with("otpauth://totp/Ensydo%20(app.test)%3Atwo%40example.com?secret="));
    // The secret back from base32, to compute the app's codes.
    let b32 = setup["secret"].as_str().unwrap();
    let mut secret = Vec::new();
    let (mut bits, mut value) = (0u32, 0u32);
    for c in b32.bytes() {
        let v = u32::try_from(
            b"ABCDEFGHIJKLMNOPQRSTUVWXYZ234567"
                .iter()
                .position(|&x| x == c)
                .unwrap(),
        )
        .unwrap();
        value = (value << 5) | v;
        bits += 5;
        if bits >= 8 {
            secret.push(u8::try_from((value >> (bits - 8)) & 0xff).unwrap());
            bits -= 8;
        }
    }
    assert_eq!(secret.len(), 20);
    // Begun but not confirmed: the password alone still signs in (whoever gave up on the setup
    // isn't locked out), there are no backup codes to renew, and somebody else who is setting it
    // up meanwhile doesn't get in the way.
    let login = json!({ "email": email, "password": PASSWORD });
    let a = w.post("/api/auth/password/login", login).await;
    assert!(a.json().get("twoStep").is_none(), "{}", a.body);
    assert!(a.headers.get("set-cookie").is_some());
    let a = w
        .post(
            "/api/auth/password/signup",
            json!({ "email": "other@example.com", "password": PASSWORD }),
        )
        .await;
    let other = [("cookie", cookie_of(&a.headers))];
    let a = w
        .call("POST", "/api/two-step/setup", Some(json!({})), &other)
        .await;
    assert_eq!(a.status, StatusCode::OK, "{}", a.body);
    let now = step_of(now_ms());
    let a = post("/api/two-step/confirm", json!({ "code": "000000x" })).await;
    assert_eq!(a.body, r#"{"error":"wrong_code"}"#);
    let a = post(
        "/api/two-step/confirm",
        json!({ "code": totp_at(&secret, now) }),
    )
    .await;
    assert_eq!(a.status, StatusCode::OK, "{}", a.body);
    let codes: Vec<String> = serde_json::from_value(a.json()["codes"].clone()).unwrap();
    assert_eq!(codes.len(), 10);
    let a = post("/api/two-step/setup", json!({})).await;
    assert_eq!(a.body, r#"{"error":"already_on"}"#);
    let mails = w.mails_to(email, 1).await;
    assert_eq!(mails.len(), 1, "the notice that it's on");

    // The password alone gives the second step's token, no session.
    let login = json!({ "email": email, "password": PASSWORD });
    let a = w.post("/api/auth/password/login", login.clone()).await;
    assert_eq!(a.status, StatusCode::OK, "{}", a.body);
    assert!(a.headers.get("set-cookie").is_none());
    let challenge = a.json()["twoStep"].as_str().unwrap().to_owned();
    let a = w
        .post(
            "/api/auth/two-step",
            json!({ "challenge": challenge, "code": "123 456" }),
        )
        .await;
    assert_eq!(a.body, r#"{"error":"wrong_code"}"#);
    // The step the setup used doesn't count again; the next one does.
    let a = w
        .post(
            "/api/auth/two-step",
            json!({ "challenge": challenge, "code": totp_at(&secret, now + 1), "app": true }),
        )
        .await;
    assert_eq!(a.status, StatusCode::OK, "{}", a.body);
    assert!(a.json()["token"].as_str().is_some());
    let a = w
        .post(
            "/api/auth/two-step",
            json!({ "challenge": challenge, "code": totp_at(&secret, now + 1) }),
        )
        .await;
    assert_eq!(a.body, r#"{"error":"expired"}"#);

    // A login left open too long takes no code anymore.
    let a = w.post("/api/auth/password/login", login.clone()).await;
    let challenge = a.json()["twoStep"].as_str().unwrap().to_owned();
    let me = get("/api/me").await.json();
    let me: uuid::Uuid = me["id"].as_str().unwrap().parse().unwrap();
    w.pool
        .get()
        .await
        .unwrap()
        .execute(
            "update totp_challenges set expires_at = now() - interval '1 second' where user_id = $1",
            &[&me],
        )
        .await
        .unwrap();
    let a = w
        .post(
            "/api/auth/two-step",
            json!({ "challenge": challenge, "code": codes[1] }),
        )
        .await;
    assert_eq!(a.body, r#"{"error":"expired"}"#);

    // A backup code, once, with how many are left.
    let a = w.post("/api/auth/password/login", login.clone()).await;
    let challenge = a.json()["twoStep"].as_str().unwrap().to_owned();
    let backup = codes[0].to_uppercase();
    let a = w
        .post(
            "/api/auth/two-step",
            json!({ "challenge": challenge, "code": backup }),
        )
        .await;
    assert_eq!(a.status, StatusCode::OK, "{}", a.body);
    assert_eq!(a.json()["backupLeft"], 9);
    assert!(a.headers.get("set-cookie").is_some());
    let a = w.post("/api/auth/password/login", login.clone()).await;
    let challenge = a.json()["twoStep"].as_str().unwrap().to_owned();
    for _ in 0..5 {
        let a = w
            .post(
                "/api/auth/two-step",
                json!({ "challenge": challenge, "code": backup }),
            )
            .await;
        assert_eq!(a.body, r#"{"error":"wrong_code"}"#);
    }
    let a = w
        .post(
            "/api/auth/two-step",
            json!({ "challenge": challenge, "code": codes[1] }),
        )
        .await;
    assert_eq!(a.body, r#"{"error":"expired"}"#, "five tries per login");

    let a = post("/api/two-step/backup-codes", json!({})).await;
    assert_eq!(a.json()["codes"].as_array().unwrap().len(), 10);
    let a = w
        .call("DELETE", "/api/two-step", Some(json!({})), &auth)
        .await;
    assert_eq!(a.status, StatusCode::NO_CONTENT);
    assert_eq!(
        w.mails_to(email, 2).await.len(),
        2,
        "the notice that it's off"
    );
    let a = post("/api/two-step/backup-codes", json!({})).await;
    assert_eq!(a.body, r#"{"error":"not_on"}"#);
    let a = w.post("/api/auth/password/login", login).await;
    assert!(a.headers.get("set-cookie").is_some());
});

/// The reset link's token, from the mail's text (`#token=…&email=…`).
fn reset_token_of(text: &str) -> String {
    let start = text.find("token=").unwrap() + "token=".len();
    text.get(start..)
        .unwrap()
        .chars()
        .take_while(|c| c.is_ascii_alphanumeric() || *c == '-' || *c == '_')
        .collect()
}

with_db!(a_reset_starts_over, async |url: String| {
    let w = world(&url, &[("ENSYDO_EMAILS_VERIFIED", "true")]);
    let email = "over@example.com";
    let a = w
        .post(
            "/api/auth/password/signup",
            json!({ "email": email, "password": PASSWORD }),
        )
        .await;
    assert_eq!(a.status, StatusCode::OK, "{}", a.body);
    let auth = [("cookie", cookie_of(&a.headers))];
    let me = w.call("GET", "/api/me", None, &auth).await.json();
    let old_id = me["id"].as_str().unwrap().to_owned();
    // Data whose key is lost: a key blob the reset can't carry over.
    let blob = json!({
        "v": 2,
        "passphrase": { "login": true, "nonce": "AAAA", "ciphertext": "BBBB", "labels": 2 },
        "recovery": { "nonce": "RAAA", "ciphertext": "RBBB" },
    });
    let db = w.pool.get().await.unwrap();
    db.execute(
        "insert into key_blobs (user_id, blob, rev) select id, $1::text::jsonb, 1 from users
         where email_enc is not null",
        &[&blob.to_string()],
    )
    .await
    .unwrap();

    let a = w
        .post("/api/auth/password/forgot", json!({ "email": email }))
        .await;
    assert_eq!(a.status, StatusCode::NO_CONTENT, "{}", a.body);
    let token = reset_token_of(&w.mails_to(email, 1).await.last().unwrap().1);
    let a = w
        .post(
            "/api/auth/password/reset",
            json!({ "token": token, "email": email, "password": "a new start", "startOver": true }),
        )
        .await;
    assert_eq!(a.status, StatusCode::OK, "{}", a.body);
    let fresh = [("cookie", cookie_of(&a.headers))];

    // The same login in a new, empty account; the old one and its sessions are gone.
    let me = w.call("GET", "/api/me", None, &fresh).await;
    assert_eq!(me.status, StatusCode::OK, "{}", me.body);
    let new_id = me.json()["id"].as_str().unwrap().to_owned();
    assert_ne!(new_id, old_id);
    assert_eq!(
        w.call("GET", "/api/me", None, &auth).await.status,
        StatusCode::UNAUTHORIZED
    );
    let blobs: i64 = db
        .query_one("select count(*) from key_blobs where user_id in (select id from users where email_enc is not null)", &[])
        .await
        .unwrap()
        .get(0);
    assert_eq!(blobs, 0, "the lost key's data is deleted");
    let a = w
        .post(
            "/api/auth/password/login",
            json!({ "email": email, "password": "a new start" }),
        )
        .await;
    assert_eq!(a.status, StatusCode::OK, "{}", a.body);
    // The link is used up.
    let a = w
        .post(
            "/api/auth/password/reset",
            json!({ "token": token, "email": email, "password": "again and again", "startOver": true }),
        )
        .await;
    assert_eq!(a.body, r#"{"error":"invalid_token"}"#);
});

with_db!(passwords_and_addresses, async |url: String| {
    let w = world(&url, &[("ENSYDO_EMAILS_VERIFIED", "true")]);
    let email = "pw@example.com";
    let a = w
        .post(
            "/api/auth/password/signup",
            json!({ "email": email, "password": PASSWORD }),
        )
        .await;
    assert_eq!(a.status, StatusCode::OK, "{}", a.body);
    let auth = [("cookie", cookie_of(&a.headers))];
    let post = |path: &'static str, body: Value| w.call("POST", path, Some(body), &auth);

    // Checking the password: a wrong one is refused, the right one re-authenticates.
    let a = post("/api/auth/password/verify", json!({ "password": "nope" })).await;
    assert_eq!(
        (a.status, a.body.as_str()),
        (
            StatusCode::UNAUTHORIZED,
            r#"{"error":"invalid_credentials"}"#
        )
    );
    let a = post("/api/auth/password/verify", json!({ "password": PASSWORD })).await;
    assert_eq!(a.status, StatusCode::NO_CONTENT, "{}", a.body);

    // A change keeps this session and ends the others.
    let other = w
        .post(
            "/api/auth/password/login",
            json!({ "email": email, "password": PASSWORD }),
        )
        .await;
    let other = [("cookie", cookie_of(&other.headers))];
    let changed = "battery horse staple";
    let a = post(
        "/api/auth/password/change",
        json!({ "current": "nope", "password": changed }),
    )
    .await;
    assert_eq!(a.status, StatusCode::UNAUTHORIZED, "{}", a.body);
    let a = post(
        "/api/auth/password/change",
        json!({ "current": PASSWORD, "password": "short" }),
    )
    .await;
    assert_eq!(a.status, StatusCode::BAD_REQUEST, "{}", a.body);
    let a = post(
        "/api/auth/password/change",
        json!({ "current": PASSWORD, "password": changed }),
    )
    .await;
    assert_eq!(a.status, StatusCode::NO_CONTENT, "{}", a.body);
    assert_eq!(
        w.call("GET", "/api/me", None, &auth).await.status,
        StatusCode::OK
    );
    assert_eq!(
        w.call("GET", "/api/me", None, &other).await.status,
        StatusCode::UNAUTHORIZED
    );

    // A key blob with a login slot, as an app would have put it.
    let slot = |n: &str| json!({ "nonce": format!("{n}AAA"), "ciphertext": format!("{n}BBB") });
    let blob = json!({
        "v": 2,
        "passphrase": { "login": true, "nonce": "AAAA", "ciphertext": "BBBB", "labels": 2 },
        "recovery": slot("R"),
    });
    let db = w.pool.get().await.unwrap();
    db.execute(
        "insert into key_blobs (user_id, blob, rev)
         select id, $1::text::jsonb, 1 from users
         where email_enc is not null",
        &[&blob.to_string()],
    )
    .await
    .unwrap();

    // The reset link: mailed, checked, then used once.
    let a = w
        .post(
            "/api/auth/password/forgot",
            json!({ "email": "nobody@example.com" }),
        )
        .await;
    assert_eq!(a.status, StatusCode::NO_CONTENT);
    let a = w
        .post("/api/auth/password/forgot", json!({ "email": email }))
        .await;
    assert_eq!(a.status, StatusCode::NO_CONTENT, "{}", a.body);
    let mails = w.mails_to(email, 1).await;
    let token = reset_token_of(&mails.last().unwrap().1);
    let a = w
        .post(
            "/api/auth/password/reset/check",
            json!({ "token": token, "email": "PW@example.com" }),
        )
        .await;
    assert_eq!(
        a.body,
        r#"{"keys":{"recovery":{"nonce":"RAAA","ciphertext":"RBBB"},"rev":1},"publicKey":null,"passkeys":0}"#
    );
    // Passkeys: only the one that signed in during the reset stays (KMngWCcI).
    db.batch_execute(
        "insert into passkeys (id, user_id, public_key, last_used_at)
         select p.id, u.id, '\\x01', p.used from users u, (values
           ('pk-now', now()), ('pk-other', now()), ('pk-never', null)) p (id, used)
         where u.email_enc is not null",
    )
    .await
    .unwrap();
    let reset = |extra: Value| {
        let mut body = json!({ "token": token, "email": email, "password": "a new password" });
        for (k, v) in extra.as_object().unwrap() {
            body[k] = v.clone();
        }
        w.post("/api/auth/password/reset", body)
    };
    assert_eq!(reset(json!({})).await.body, r#"{"error":"keys_required"}"#);
    let mut keys = json!({ "blob": blob, "rev": 1 });
    keys["blob"]["recovery"] = slot("X");
    assert_eq!(
        reset(json!({ "keys": keys })).await.body,
        r#"{"error":"invalid_request"}"#
    );
    keys["blob"]["recovery"] = slot("R");
    keys["blob"]["passphrase"]["nonce"] = json!("not base64!");
    assert_eq!(
        reset(json!({ "keys": keys })).await.status,
        StatusCode::BAD_REQUEST
    );
    keys["blob"]["passphrase"]["nonce"] = json!("CCCC");
    let a = reset(json!({ "keys": keys, "app": true, "passkey": "pk-now" })).await;
    assert_eq!(a.status, StatusCode::OK, "{}", a.body);
    assert_eq!(
        a.json()["revoked"],
        json!({ "apiKeys": 0, "agents": 0, "passkeys": 2 }),
        "the answer says how many went"
    );
    let left: Vec<String> = db
        .query("select id from passkeys where user_id in (select id from users where email_enc is not null)", &[])
        .await
        .unwrap()
        .iter()
        .map(|r| r.get(0))
        .collect();
    assert_eq!(left, ["pk-now"]);
    let token_auth = [(
        "authorization",
        format!("Bearer {}", a.json()["token"].as_str().unwrap()),
    )];
    assert_eq!(
        w.call("GET", "/api/me", None, &auth).await.status,
        StatusCode::UNAUTHORIZED,
        "a reset ends every session"
    );
    assert_eq!(
        reset(json!({ "keys": keys })).await.body,
        r#"{"error":"invalid_token"}"#
    );
    let rev: i32 = db
        .query_one("select rev from key_blobs where user_id in (select id from users where email_enc is not null)", &[])
        .await
        .unwrap()
        .get(0);
    assert_eq!(rev, 2);

    // Stronger parameters: the login slot moves with the hash, or nothing changes.
    let kdf = json!({ "alg": "argon2id13", "opslimit": 3, "memlimit": 268_435_456 });
    let post = |path: &'static str, body: Value| w.call("POST", path, Some(body), &token_auth);
    let strengthen = json!({ "current": "a new password", "password": "stronger", "kdf": kdf });
    let a = post("/api/auth/password/strengthen", strengthen.clone()).await;
    assert_eq!(
        a.body, r#"{"error":"conflict"}"#,
        "the slot has to move too"
    );
    let mut keys = json!({ "blob": blob, "rev": 2 });
    keys["blob"]["passphrase"]["kdf"] = kdf.clone();
    let mut with_keys = strengthen.clone();
    with_keys["keys"] = keys.clone();
    with_keys["kdf"]["opslimit"] = json!(4);
    let a = post("/api/auth/password/strengthen", with_keys.clone()).await;
    assert_eq!(
        a.body, r#"{"error":"invalid_request"}"#,
        "the slot says other parameters"
    );
    with_keys["kdf"] = kdf.clone();
    let a = post("/api/auth/password/strengthen", with_keys).await;
    assert_eq!(a.status, StatusCode::NO_CONTENT, "{}", a.body);
    let a = w
        .post("/api/auth/password/params", json!({ "email": email }))
        .await;
    assert_eq!(a.json()["kdf"], kdf);
    let a = w
        .post(
            "/api/auth/password/login",
            json!({ "email": email, "password": "stronger" }),
        )
        .await;
    assert_eq!(a.status, StatusCode::OK, "{}", a.body);

    // The address, on a server that proves addresses: a code to the new one, then the change.
    let w = world(&url, &[]);
    let post = |path: &'static str, body: Value| w.call("POST", path, Some(body), &token_auth);
    let new = "new@example.com";
    let a = post(
        "/api/auth/email/code",
        json!({ "purpose": "change", "email": email }),
    )
    .await;
    assert_eq!(a.body, r#"{"error":"same_email"}"#);
    let a = post("/api/auth/email/code", json!({ "purpose": "confirm" })).await;
    assert_eq!(a.body, r#"{"error":"already_verified"}"#);
    let a = post(
        "/api/auth/email/code",
        json!({ "purpose": "change", "email": new }),
    )
    .await;
    assert_eq!(a.status, StatusCode::NO_CONTENT, "{}", a.body);
    let code = code_of(&w.mails_to(new, 1).await[0].0);
    let change = json!({ "email": new, "current": "stronger", "password": "from the new one" });
    let a = post("/api/auth/email/change", change.clone()).await;
    assert_eq!(a.body, r#"{"error":"code_required"}"#);
    let mut with_code = change.clone();
    with_code["code"] = json!("000000");
    with_code["current"] = json!("nope");
    let a = post("/api/auth/email/change", with_code.clone()).await;
    assert_eq!(a.status, StatusCode::UNAUTHORIZED, "the password first");
    with_code["current"] = json!("stronger");
    with_code["code"] = json!(code);
    let a = post("/api/auth/email/change", with_code.clone()).await;
    assert_eq!(
        a.body, r#"{"error":"keys_changed"}"#,
        "the login slot has to move too"
    );
    keys["rev"] = json!(3);
    keys["blob"]["passphrase"]
        .as_object_mut()
        .unwrap()
        .remove("kdf");
    with_code["keys"] = keys;
    let a = post("/api/auth/email/change", with_code).await;
    assert_eq!(a.status, StatusCode::NO_CONTENT, "{}", a.body);
    // The old, confirmed address hears of it.
    w.mails_to(email, 1).await;
    let a = w
        .post(
            "/api/auth/password/login",
            json!({ "email": new, "password": "from the new one" }),
        )
        .await;
    assert_eq!(a.status, StatusCode::OK, "{}", a.body);
    let a = post("/api/auth/email/confirm", json!({ "code": "123456" })).await;
    assert_eq!(a.body, r#"{"error":"expired_code"}"#);

    // Confirming an address that was invited to a list tells the inviter's devices, which send
    // the invitation now.
    let late = "late@example.com";
    let db = w.pool.get().await.unwrap();
    let code = create_email_code(&**db, &w.state.data_key, CodePurpose::Signup, late, None)
        .await
        .unwrap();
    let a = w
        .post(
            "/api/auth/password/signup",
            json!({ "email": late, "password": PASSWORD, "code": code }),
        )
        .await;
    assert_eq!(a.status, StatusCode::OK, "{}", a.body);
    // An account from before addresses were proven: not confirmed yet.
    db.execute(
        "update users set email_verified = false where id = (select id from users order by created_at desc limit 1)",
        &[],
    )
    .await
    .unwrap();
    let late_auth = [("cookie", cookie_of(&a.headers))];
    let inviter: uuid::Uuid = db
        .query_one(
            "select id from users where email_enc is not null order by created_at limit 1",
            &[],
        )
        .await
        .unwrap()
        .get(0);
    db.execute(
        "with s as (insert into spaces (id, kind) values (gen_random_uuid(), 'list') returning id)
         insert into pending_shares (space_id, from_user, via, email_hmac, accepted_by, expires_at)
         select s.id, $1, 'email', u.email_hmac, u.id, now() + interval '1 day'
         from s, users u where u.id = (select id from users order by created_at desc limit 1)",
        &[&inviter],
    )
    .await
    .unwrap();
    let heard = w.state.feed.subscribe(&inviter.to_string(), None);
    let a = w
        .call(
            "POST",
            "/api/auth/email/code",
            Some(json!({ "purpose": "confirm" })),
            &late_auth,
        )
        .await;
    assert_eq!(a.status, StatusCode::NO_CONTENT, "{}", a.body);
    let code = code_of(&w.mails_to(late, 1).await[0].0);
    assert!(heard.events.take().is_none());
    let a = w
        .call(
            "POST",
            "/api/auth/email/confirm",
            Some(json!({ "code": code })),
            &late_auth,
        )
        .await;
    assert_eq!(a.status, StatusCode::NO_CONTENT, "{}", a.body);
    assert_eq!(
        heard.events.take(),
        Some(ensydo_server::feed::FeedEvent::Sync)
    );
});

with_db!(invitations_and_the_setup_link, async |url: String| {
    let setup = "S".repeat(43);
    let w = world(&url, &[("ENSYDO_SETUP_TOKEN", &setup)]);
    let a = w.call("GET", "/api/auth/methods", None, &[]).await;
    assert_eq!(a.json()["inviteOnly"], json!(true));
    let a = w
        .post("/api/auth/invitation", json!({ "token": setup }))
        .await;
    assert_eq!(a.body, r#"{"from":null,"email":""}"#);
    // The setup link needs no code: only the operator has it. Its account is the admin.
    let admin = "admin@example.com";
    let a = w
        .post(
            "/api/auth/password/signup",
            json!({ "email": admin, "password": PASSWORD, "invite": setup }),
        )
        .await;
    assert_eq!(a.status, StatusCode::OK, "{}", a.body);
    let db = w.pool.get().await.unwrap();
    let role: String = db
        .query_one("select role from users where email_enc is not null", &[])
        .await
        .unwrap()
        .get(0);
    assert_eq!(role, "admin");
    // Once there's an admin, the link does nothing.
    let a = w
        .post("/api/auth/invitation", json!({ "token": setup }))
        .await;
    assert_eq!(a.status, StatusCode::NOT_FOUND);
    let a = w
        .post(
            "/api/auth/password/signup",
            json!({ "email": "late@example.com", "password": PASSWORD, "invite": setup }),
        )
        .await;
    assert_eq!(a.body, r#"{"error":"invalid_invite"}"#);

    // An admin's invitation on an invite-only server, as /admin/invitations stores it.
    let w = world(&url, &[("ENSYDO_PASSWORD_SIGNUP", "invite")]);
    let token = "I".repeat(43);
    let invited = "invited@example.com";
    let key = &w.state.data_key;
    db.execute(
        "insert into invitations (token_hash, email_enc, email_hmac, invited_by, expires_at)
         select $1, $2, $3, id, now() + interval '1 day' from users where email_enc is not null",
        &[
            &ensydo_server::auth::hash_token(&token),
            &key.seal_email(invited).unwrap(),
            &key.email_lookup(invited).unwrap(),
        ],
    )
    .await
    .unwrap();
    let a = w
        .post(
            "/api/auth/password/signup",
            json!({ "email": "x@example.com", "password": PASSWORD }),
        )
        .await;
    assert_eq!(a.body, r#"{"error":"signup_disabled"}"#);
    let a = w
        .post("/api/auth/invitation", json!({ "token": token }))
        .await;
    assert_eq!(
        a.body,
        format!(r#"{{"from":"{admin}","email":"{invited}"}}"#)
    );
    // Through Google Play: a handle for the referrer, swapped back once.
    let a = w
        .post(
            "/api/auth/invitation/handle",
            json!({ "token": "x".repeat(43) }),
        )
        .await;
    assert_eq!(a.status, StatusCode::NOT_FOUND);
    let a = w
        .post("/api/auth/invitation/handle", json!({ "token": token }))
        .await;
    let handle = a.json()["handle"].as_str().unwrap().to_owned();
    let a = w
        .post("/api/auth/invitation/claim", json!({ "handle": handle }))
        .await;
    assert_eq!(a.json()["token"], json!(token));
    let a = w
        .post("/api/auth/invitation/claim", json!({ "handle": handle }))
        .await;
    assert_eq!(a.status, StatusCode::NOT_FOUND);
    // Signing up with the address it came to needs no code; the link is used up.
    let a = w
        .post(
            "/api/auth/password/signup",
            json!({ "email": invited, "password": PASSWORD, "invite": token }),
        )
        .await;
    assert_eq!(a.status, StatusCode::OK, "{}", a.body);
    let a = w
        .post(
            "/api/auth/password/signup",
            json!({ "email": "again@example.com", "password": PASSWORD, "invite": token }),
        )
        .await;
    assert_eq!(a.body, r#"{"error":"invalid_invite"}"#);
});

with_db!(
    a_login_under_way_ends_with_the_old_password,
    async |url: String| {
        let w = world(&url, &[("ENSYDO_EMAILS_VERIFIED", "true")]);
        let email = "race@example.com";
        let a = w
            .post(
                "/api/auth/password/signup",
                json!({ "email": email, "password": PASSWORD }),
            )
            .await;
        assert_eq!(a.status, StatusCode::OK, "{}", a.body);
        let mut db = w.pool.get().await.unwrap();
        let user: uuid::Uuid = db
            .query_one("select id from users where email_enc is not null", &[])
            .await
            .unwrap()
            .get(0);

        // The change holds the account's row while the login has proved the old password.
        let tx = tokio_postgres::Client::transaction(&mut db).await.unwrap();
        tx.execute(
            "update users set password_hash = 'changed' where id = $1",
            &[&user],
        )
        .await
        .unwrap();
        let login = w.post(
            "/api/auth/password/login",
            json!({ "email": email, "password": PASSWORD }),
        );
        let change = async {
            waits_for_a_lock(&w).await;
            tx.execute("delete from sessions where user_id = $1", &[&user])
                .await
                .unwrap();
            tx.commit().await.unwrap();
        };
        let (answer, ()) = tokio::join!(login, change);
        assert_eq!(answer.status, StatusCode::UNAUTHORIZED, "{}", answer.body);
        assert_eq!(sessions_of(&w, user).await, 0);
    }
);

/// Until a request waits for a row another transaction holds.
async fn waits_for_a_lock(w: &World) {
    let db = w.pool.get().await.unwrap();
    for _ in 0..500 {
        let waiting: bool = db
            .query_one(
                "select exists (select 1 from pg_stat_activity
                   where datname = current_database() and wait_event_type = 'Lock')",
                &[],
            )
            .await
            .unwrap()
            .get(0);
        if waiting {
            return;
        }
        tokio::time::sleep(Duration::from_millis(20)).await;
    }
    panic!("no request waited for the lock");
}

async fn sessions_of(w: &World, user: uuid::Uuid) -> i64 {
    let db = w.pool.get().await.unwrap();
    db.query_one("select count(*) from sessions where user_id = $1", &[&user])
        .await
        .unwrap()
        .get(0)
}

with_db!(
    two_logins_at_once_bring_an_old_hash_up_to_date,
    async |url: String| {
        let w = world(&url, &[("ENSYDO_EMAILS_VERIFIED", "true")]);
        let email = "old@example.com";
        let old = "the key from the old labels";
        let db = w.pool.get().await.unwrap();
        let hash = ensydo_server::passwords::hash_password(old).await.unwrap();
        ensydo_server::auth::create_password_user(
            &**db,
            &w.state.data_key,
            email,
            &hash,
            None,
            true,
            None,
        )
        .await
        .unwrap()
        .unwrap();
        db.execute(
            "update users set password_labels = 1 where email_enc is not null",
            &[],
        )
        .await
        .unwrap();
        let login = || {
            w.post(
                "/api/auth/password/login",
                json!({ "email": email, "password": PASSWORD, "oldPassword": old }),
            )
        };
        let (a, b) = tokio::join!(login(), login());
        assert_eq!(a.status, StatusCode::OK, "{}", a.body);
        assert_eq!(b.status, StatusCode::OK, "{}", b.body);
    }
);

with_db!(
    params_name_the_old_labels_while_the_login_slot_has_them,
    async |url: String| {
        let w = world(&url, &[("ENSYDO_EMAILS_VERIFIED", "true")]);
        let email = "slot@example.com";
        let signup = json!({ "email": email, "password": PASSWORD });
        let a = w.post("/api/auth/password/signup", signup).await;
        assert_eq!(a.status, StatusCode::OK, "{}", a.body);
        let labels = async || {
            let a = w
                .post("/api/auth/password/params", json!({ "email": email }))
                .await;
            assert_eq!(a.status, StatusCode::OK, "{}", a.body);
            a.json()["labels"].clone()
        };
        let login = async |body: Value| w.post("/api/auth/password/login", body).await.status;
        // The hash is Ensydo's; no blob yet.
        assert_eq!(labels().await, 2);
        let db = w.pool.get().await.unwrap();
        let recovery = json!({ "nonce": "RAAA", "ciphertext": "RBBB" });
        for (passphrase, want) in [
            (
                json!({ "login": true, "nonce": "AAAA", "ciphertext": "BBBB" }),
                1,
            ),
            (
                json!({ "login": true, "nonce": "AAAA", "ciphertext": "BBBB", "labels": 2 }),
                2,
            ),
            // A separate passphrase's slot: the password's keys don't open it anyway.
            (
                json!({ "salt": "AAAA", "nonce": "AAAA", "ciphertext": "BBBB" }),
                2,
            ),
        ] {
            let blob = json!({ "v": 2, "passphrase": passphrase, "recovery": recovery });
            db.execute(
                "insert into key_blobs (user_id, blob, rev) select id, $1::text::jsonb, 1 from users
                 where email_enc is not null
                 on conflict (user_id) do update set blob = excluded.blob",
                &[&blob.to_string()],
            )
            .await
            .unwrap();
            assert_eq!(labels().await, want, "{blob}");
            // The password signs in either way, and `oldPassword` alone doesn't.
            let old = "the key from the old labels";
            let both = json!({ "email": email, "password": PASSWORD, "oldPassword": old });
            assert_eq!(login(both).await, StatusCode::OK);
            let wrong = json!({ "email": email, "password": "wrong", "oldPassword": old });
            assert_eq!(login(wrong).await, StatusCode::UNAUTHORIZED);
        }
    }
);

with_db!(
    a_second_step_under_way_ends_with_the_old_password,
    async |url: String| {
        use ensydo_server::two_step::{create_challenge, finish_challenge};
        let w = world(&url, &[]);
        let mut db = w.pool.get().await.unwrap();
        let user = ensydo_server::auth::create_password_user(
            &**db,
            &w.state.data_key,
            "two@example.com",
            "old",
            None,
            true,
            None,
        )
        .await
        .unwrap()
        .unwrap();
        let challenge = create_challenge(&**db, user).await.unwrap();
        // The code was right and the session is being made: the change waits, then ends it.
        let tx = tokio_postgres::Client::transaction(&mut db).await.unwrap();
        assert!(finish_challenge(&tx, user, &challenge).await.unwrap());
        ensydo_server::auth::create_session(&tx, user, None, false, None, true)
            .await
            .unwrap();
        let mut other = w.pool.get().await.unwrap();
        let change = ensydo_server::logins::set_password(
            &mut other, user, None, "changed", None, None, None,
        );
        let finish = async {
            waits_for_a_lock(&w).await;
            tx.commit().await.unwrap();
        };
        let (changed, ()) = tokio::join!(change, finish);
        assert!(changed.unwrap());
        assert_eq!(sessions_of(&w, user).await, 0);
        // The other way round: the change came first, and the second step is over.
        let challenge = create_challenge(&**db, user).await.unwrap();
        ensydo_server::logins::set_password(&mut other, user, None, "again", None, None, None)
            .await
            .unwrap();
        let tx = tokio_postgres::Client::transaction(&mut db).await.unwrap();
        assert!(!finish_challenge(&tx, user, &challenge).await.unwrap());
    }
);

with_db!(
    a_reset_ends_the_session_of_a_passkey_sign_in_under_way,
    async |url: String| {
        let w = world(&url, &[]);
        let mut db = w.pool.get().await.unwrap();
        let user = ensydo_server::auth::create_password_user(
            &**db,
            &w.state.data_key,
            "key@example.com",
            "old",
            None,
            true,
            None,
        )
        .await
        .unwrap()
        .unwrap();
        db.execute(
            "insert into passkeys (id, user_id, public_key) values ('pk', $1, '\\x01')",
            &[&user],
        )
        .await
        .unwrap();
        // As the sign-in does it, once the passkey's signature was right.
        let tx = tokio_postgres::Client::transaction(&mut db).await.unwrap();
        tx.execute("select 1 from passkeys where id = 'pk' for share", &[])
            .await
            .unwrap();
        ensydo_server::auth::create_session(&tx, user, None, false, None, true)
            .await
            .unwrap();
        let other = w.pool.get().await.unwrap();
        let revoke = ensydo_server::logins::revoke_ways_in(&**other, user, None);
        let finish = async {
            waits_for_a_lock(&w).await;
            tx.commit().await.unwrap();
        };
        let (revoked, ()) = tokio::join!(revoke, finish);
        assert_eq!(revoked.unwrap().passkeys, 1);
        assert_eq!(sessions_of(&w, user).await, 0);
    }
);

with_db!(
    a_password_change_ends_open_second_steps,
    async |url: String| {
        use ensydo_server::two_step::create_challenge;
        let w = world(&url, &[]);
        let mut db = w.pool.get().await.unwrap();
        let user = ensydo_server::auth::create_password_user(
            &**db,
            &w.state.data_key,
            "two@example.com",
            "old",
            None,
            true,
            None,
        )
        .await
        .unwrap()
        .unwrap();
        let challenge = create_challenge(&**db, user).await.unwrap();
        ensydo_server::logins::set_password(&mut db, user, None, "changed", None, None, None)
            .await
            .unwrap();
        let a = w
            .post(
                "/api/auth/two-step",
                json!({ "challenge": challenge, "code": "123456" }),
            )
            .await;
        assert_eq!(a.body, r#"{"error":"expired"}"#);
    }
);

with_db!(refused_sign_ins_say_why, async |url: String| {
    let w = world(&url, &[]);
    let (user, session) = {
        let db = w.pool.get().await.unwrap();
        let user = ensydo_server::auth::create_password_user(
            &**db,
            &w.state.data_key,
            "one@example.com",
            "hash",
            None,
            true,
            None,
        )
        .await
        .unwrap()
        .unwrap();
        db.execute(
            "insert into passkeys (id, user_id, public_key) values ('AAAA', $1, '\\x01')",
            &[&user],
        )
        .await
        .unwrap();
        let token = ensydo_server::auth::create_session(&**db, user, None, false, None, true)
            .await
            .unwrap();
        (user, [("authorization", format!("Bearer {token}"))])
    };
    let post = async |path: &str, body: Value| {
        let call = w.call("POST", path, Some(body), &session);
        tokio::time::timeout(Duration::from_secs(5), call)
            .await
            .unwrap_or_else(|_| panic!("{path} gave no answer"))
    };
    for (base, id, error) in [
        ("/api/auth/passkey", "BBBB", "unknown_passkey"),
        ("/api/auth/passkey", "AAAA", "invalid"),
        ("/api/session/reauth/passkey", "BBBB", "invalid"),
        ("/api/session/reauth/passkey", "AAAA", "invalid"),
    ] {
        let a = post(&format!("{base}/options"), json!({})).await;
        assert_eq!(a.status, StatusCode::OK, "{}", a.body);
        let credential = json!({
            "id": id, "rawId": id, "type": "public-key",
            "response": { "clientDataJSON": "AA" }, "clientExtensionResults": {},
        });
        let a = post(
            base,
            json!({ "flow": a.json()["flow"], "credential": credential }),
        )
        .await;
        assert_eq!(a.status, StatusCode::UNAUTHORIZED, "{}", a.body);
        assert_eq!(a.json()["error"], error, "{base} {id}");
    }
    let challenge = {
        let db = w.pool.get().await.unwrap();
        ensydo_server::two_step::create_challenge(&**db, user)
            .await
            .unwrap()
    };
    let body = json!({ "challenge": challenge, "code": "123456" });
    let a = post("/api/auth/two-step", body).await;
    assert_eq!(a.body, r#"{"error":"wrong_code"}"#);
});

with_db!(
    one_address_doesnt_use_up_everyones_passkey_sign_ins,
    async |url: String| {
        let w = world(&url, &[]);
        let from = async |address: &str| {
            let line = [("x-forwarded-for", address.to_owned())];
            let a = w.call("POST", "/api/auth/passkey/options", Some(json!({})), &line);
            a.await.status
        };
        let mut last = StatusCode::OK;
        for _ in 0..31 {
            last = from("203.0.113.9").await;
        }
        assert_eq!(last, StatusCode::TOO_MANY_REQUESTS);
        assert_eq!(from("203.0.113.10").await, StatusCode::OK);
    }
);

with_db!(the_proxys_own_forwarded_line_counts, async |url: String| {
    let w = world(&url, &[]);
    // The client's line first, then the one the proxy added.
    let (parts, ()) = Request::builder()
        .header("x-forwarded-for", "198.51.100.1")
        .header("x-forwarded-for", "203.0.113.9")
        .body(())
        .unwrap()
        .into_parts();
    assert_eq!(w.state.client_ip(&parts).as_deref(), Some("203.0.113.9"));
});

with_db!(
    a_sign_up_code_check_does_not_tell_who_has_an_account,
    async |url: String| {
        let w = world(&url, &[]);
        let db = w.pool.get().await.unwrap();
        ensydo_server::auth::create_password_user(
            &**db,
            &w.state.data_key,
            "has@example.com",
            "not-a-hash",
            None,
            true,
            None,
        )
        .await
        .unwrap()
        .unwrap();
        let mut answers = Vec::new();
        for email in ["has@example.com", "new@example.com"] {
            let a = w
                .post("/api/auth/signup/code", json!({ "email": email }))
                .await;
            assert_eq!(a.status, StatusCode::NO_CONTENT, "{}", a.body);
            w.mails_to(email, 1).await;
            let a = w
                .post(
                    "/api/auth/signup/code/check",
                    json!({ "email": email, "code": "nope" }),
                )
                .await;
            answers.push((a.status, a.body));
        }
        assert_eq!(answers[0], answers[1]);
    }
);

with_db!(
    a_change_from_before_a_reset_changes_nothing,
    async |url: String| {
        use ensydo_server::logins::{NewLogin, replace_email, set_password};
        let w = world(&url, &[]);
        let mut db = w.pool.get().await.unwrap();
        let key = &w.state.data_key;
        let user = ensydo_server::auth::create_password_user(
            &**db,
            key,
            "a@example.com",
            "old",
            None,
            true,
            None,
        )
        .await
        .unwrap()
        .unwrap();
        ensydo_server::auth::create_session(&**db, user, None, false, None, true)
            .await
            .unwrap();
        let session: uuid::Uuid = db
            .query_one("select id from sessions where user_id in (select id from users where email_enc is not null)", &[])
            .await
            .unwrap()
            .get(0);
        // The reset, while a change that already checked the old password hashes its new one.
        assert!(
            set_password(&mut db, user, None, "reset", None, None, None)
                .await
                .unwrap()
        );
        assert!(
            !set_password(&mut db, user, None, "late", None, Some(session), None)
                .await
                .unwrap()
        );
        let login = NewLogin {
            password_hash: "late",
            kdf: None,
            keys: None,
            code: None,
        };
        let moved = replace_email(&mut db, key, user, "b@example.com", login, true, session)
            .await
            .unwrap();
        assert!(moved.is_err());
        let hash: String = db
            .query_one(
                "select password_hash from users where email_enc is not null",
                &[],
            )
            .await
            .unwrap()
            .get(0);
        assert_eq!(hash, "reset");
    }
);

/// A key blob as an app sends it, its login slot told apart by `nonce`.
fn keys(nonce: &str, rev: u64) -> ensydo_types::keys::PutKeys {
    serde_json::from_value(json!({
        "blob": {
            "v": 2,
            "passphrase": { "login": true, "nonce": nonce, "ciphertext": "BBBB", "labels": 2 },
            "recovery": { "nonce": "RAAA", "ciphertext": "RBBB", "labels": 2 },
        },
        "rev": rev,
    }))
    .unwrap()
}

/// `a@example.com` with the password hash `old`.
async fn account(w: &World) -> uuid::Uuid {
    let db = w.pool.get().await.unwrap();
    let key = &w.state.data_key;
    ensydo_server::auth::create_password_user(&**db, key, "a@example.com", "old", None, true, None)
        .await
        .unwrap()
        .unwrap()
}

/// A session of `user`'s, signed in just now: its token and id.
async fn signed_in(w: &World, user: uuid::Uuid) -> (String, uuid::Uuid) {
    let db = w.pool.get().await.unwrap();
    let token = ensydo_server::auth::create_session(&**db, user, None, false, None, true)
        .await
        .unwrap();
    let session = ensydo_server::auth::find_session(&**db, &w.state.data_key, &token)
        .await
        .unwrap()
        .unwrap();
    (token, session.id)
}

with_db!(
    only_the_password_proves_the_other_devices_after_a_new_address,
    async |url: String| {
        use ensydo_server::logins::{NewLogin, mark_proven, replace_email, set_password};
        use ensydo_server::two_step::{create_challenge, open_challenge};
        let w = world(&url, &[]);
        let user = account(&w).await;
        let (asking, asking_id) = signed_in(&w, user).await;
        let (other, other_id) = signed_in(&w, user).await;
        let put = async |token: &str, keys: ensydo_types::keys::PutKeys| {
            let auth = [("authorization", format!("Bearer {token}"))];
            let body = serde_json::to_value(keys).unwrap();
            w.call("PUT", "/api/keys", Some(body), &auth).await
        };
        let change = async |email: &str, hash: &str, keys: Option<ensydo_types::keys::PutKeys>| {
            let mut db = w.pool.get().await.unwrap();
            let login = NewLogin {
                password_hash: hash,
                kdf: None,
                keys: keys.as_ref(),
                code: None,
            };
            let key = &w.state.data_key;
            let done = replace_email(&mut db, key, user, email, login, true, asking_id).await;
            assert!(done.unwrap().is_ok());
        };
        let mut db = w.pool.get().await.unwrap();
        db.execute(
            "insert into api_keys (id, user_id, auth_hash, sealed, name)
             values ($1, $1, 'h', '{}', '{}')",
            &[&user],
        )
        .await
        .unwrap();
        ensydo_server::auth::create_session(&**db, user, None, false, Some(user), false)
            .await
            .unwrap();
        let challenge = create_challenge(&**db, user).await.unwrap();

        // Before there are any keys: the first ones may be from the old address too.
        change("b@example.com", "second", None).await;
        let a = put(&other, keys("AAAA", 0)).await;
        assert_eq!(a.status, StatusCode::FORBIDDEN, "{}", a.body);
        assert_eq!(a.json()["error"], "reauth_required");
        // The one that asked too: another tab of that browser may still hold the old ones.
        let a = put(&asking, keys("AAAA", 0)).await;
        assert_eq!(a.status, StatusCode::FORBIDDEN, "{}", a.body);
        assert!(
            mark_proven(&mut db, user, asking_id, "second")
                .await
                .unwrap()
        );
        let a = put(&asking, keys("AAAA", 0)).await;
        assert_eq!(a.status, StatusCode::OK, "{}", a.body);
        // Keys set up meanwhile are said first, so that app asks for what opens them.
        let a = put(&other, keys("BBBB", 0)).await;
        assert_eq!(a.status, StatusCode::CONFLICT, "{}", a.body);
        // A sign-in waiting for its second step proved the password with the old address.
        assert!(open_challenge(&**db, &challenge).await.unwrap().is_none());

        // The password as checked before the next change: neither it nor a passkey counts.
        assert!(
            mark_proven(&mut db, user, other_id, "second")
                .await
                .unwrap()
        );
        change("c@example.com", "third", Some(keys("CCCC", 1))).await;
        assert!(
            !mark_proven(&mut db, user, other_id, "second")
                .await
                .unwrap()
        );
        assert!(
            !ensydo_server::auth::mark_authed_by_passkey(&**db, other_id)
                .await
                .unwrap()
        );
        let a = put(&other, keys("DDDD", 2)).await;
        assert_eq!(a.status, StatusCode::FORBIDDEN, "{}", a.body);
        // Nor does a new password made for the old address, a reset's or a change's.
        for keep in [None, Some(other_id)] {
            let late = keys("DDDD", 2);
            let set = set_password(
                &mut db,
                user,
                Some("second"),
                "late",
                None,
                keep,
                Some(&late),
            );
            assert!(!set.await.unwrap());
        }
        // The password with the new address does.
        assert!(mark_proven(&mut db, user, other_id, "third").await.unwrap());
        let a = put(&other, keys("EEEE", 2)).await;
        assert_eq!(a.status, StatusCode::OK, "{}", a.body);
        // An API key's session is as it was.
        let n = "select 1 from sessions where api_key_id is not null and authed_at is null";
        assert!(db.query_opt(n, &[]).await.unwrap().is_some());
    }
);

with_db!(
    a_new_password_comes_with_the_login_slot_there_is,
    async |url: String| {
        use ensydo_server::logins::{MoveRefused, NewLogin, replace_email, set_password};
        let w = world(&url, &[]);
        let user = account(&w).await;
        let (_, session) = signed_in(&w, user).await;
        let mut db = w.pool.get().await.unwrap();
        let store = async |passphrase: Value| {
            let blob = json!({ "v": 2, "passphrase": passphrase, "recovery": {} }).to_string();
            w.pool
                .get()
                .await
                .unwrap()
                .execute(
                    "insert into key_blobs (user_id, blob, rev) values ($1, $2::text::jsonb, 1)
                     on conflict (user_id) do update set blob = excluded.blob",
                    &[&user, &blob],
                )
                .await
                .unwrap();
        };
        let login = || NewLogin {
            password_hash: "new",
            kdf: None,
            keys: None,
            code: None,
        };
        let key = &w.state.data_key;
        // Made on another device since this one asked.
        store(json!({ "login": true })).await;
        let set = set_password(&mut db, user, Some("old"), "new", None, Some(session), None).await;
        assert!(!set.unwrap());
        let moved = replace_email(&mut db, key, user, "b@example.com", login(), true, session);
        assert_eq!(moved.await.unwrap(), Err(MoveRefused::KeysChanged));
        // A separate passphrase's slot has nothing to do with the password.
        store(json!({ "salt": "AAAA" })).await;
        let set = set_password(&mut db, user, Some("old"), "new", None, Some(session), None).await;
        assert!(set.unwrap());
        let moved = replace_email(&mut db, key, user, "b@example.com", login(), true, session);
        assert_eq!(moved.await.unwrap(), Ok(()));
    }
);

with_db!(
    a_mailed_code_is_used_up_by_the_change_it_makes,
    async |url: String| {
        use ensydo_server::email_codes::{
            CodeCheck, CodePurpose, check_email_code, create_email_code,
        };
        use ensydo_server::logins::{MoveRefused, NewLogin, replace_email};
        let w = world(&url, &[]);
        let user = account(&w).await;
        let (_, session) = signed_in(&w, user).await;
        let key = &w.state.data_key;
        let db = w.pool.get().await.unwrap();
        db.execute(
            "insert into key_blobs (user_id, blob, rev) values ($1, '{}', 1)",
            &[&user],
        )
        .await
        .unwrap();
        let to = "b@example.com";
        let purpose = CodePurpose::Change;
        let code = create_email_code(&**db, key, purpose, to, Some(user)).await;
        let code = code.unwrap();
        let check = async |code: &str| {
            let db = w.pool.get().await.unwrap();
            check_email_code(&**db, key, purpose, to, Some(user), code, false)
                .await
                .unwrap()
        };
        let change = async |rev: u64| {
            let mut db = w.pool.get().await.unwrap();
            let keys = keys("AAAA", rev);
            let login = NewLogin {
                password_hash: "new",
                kdf: None,
                keys: Some(&keys),
                code: Some(&code),
            };
            replace_email(&mut db, key, user, to, login, true, session)
                .await
                .unwrap()
        };
        assert_eq!(check("nope").await, CodeCheck::Wrong);
        assert_eq!(check(&code).await, CodeCheck::Ok);
        assert_eq!(change(7).await, Err(MoveRefused::KeysChanged));
        // The refused change left the code, and the tries so far.
        assert_eq!(check(&code).await, CodeCheck::Ok);
        let tries = "select attempts from email_codes where code_hash <> sha256('code')";
        let tries: i32 = db.query_one(tries, &[]).await.unwrap().get(0);
        assert_eq!(tries, 1, "only the wrong one counts");
        // Twice at once, the second with the keys as the first leaves them: one of them moves it.
        let (a, b) = tokio::join!(change(1), change(2));
        assert_eq!(
            [a, b].iter().filter(|r| r.is_ok()).count(),
            1,
            "{a:?} {b:?}"
        );
        assert_eq!(change(2).await, Err(MoveRefused::ExpiredCode));
    }
);

with_db!(an_admin_mails_a_join_invitation, async |url: String| {
    let w = world(&url, &[]);
    let session = {
        let db = w.pool.get().await.unwrap();
        let admin = ensydo_server::auth::create_password_user(
            &**db,
            &w.state.data_key,
            "admin@example.com",
            "hash",
            None,
            true,
            None,
        )
        .await
        .unwrap()
        .unwrap();
        db.execute("update users set role = 'admin' where id = $1", &[&admin])
            .await
            .unwrap();
        let token = ensydo_server::auth::create_session(&**db, admin, None, false, None, true)
            .await
            .unwrap();
        [("authorization", format!("Bearer {token}"))]
    };
    let body = json!({ "email": "new@example.com" });
    let call = w.call("POST", "/api/admin/invitations", Some(body), &session);
    let a = tokio::time::timeout(Duration::from_secs(5), call)
        .await
        .expect("an answer");
    assert_eq!(a.status, StatusCode::OK, "{}", a.body);
    assert_eq!(a.json()["emailed"], json!(true));
    w.mails_to("new@example.com", 1).await;
});

with_db!(
    a_borrowed_browser_makes_no_admin_and_blocks_nobody,
    async |url: String| {
        let w = world(&url, &[]);
        let admin = account(&w).await;
        let db = w.pool.get().await.unwrap();
        let key = &w.state.data_key;
        let pat = ensydo_server::auth::create_password_user(
            &**db,
            key,
            "pat@example.com",
            "hash",
            None,
            true,
            None,
        )
        .await
        .unwrap()
        .unwrap();
        db.execute("update users set role = 'admin' where id = $1", &[&admin])
            .await
            .unwrap();
        for (just_signed_in, status) in [
            (false, StatusCode::FORBIDDEN),
            (true, StatusCode::NO_CONTENT),
        ] {
            let token = ensydo_server::auth::create_session(
                &**db,
                admin,
                None,
                false,
                None,
                just_signed_in,
            )
            .await
            .unwrap();
            let session = [("authorization", format!("Bearer {token}"))];
            for body in [json!({ "admin": true }), json!({ "blocked": true })] {
                let path = format!("/api/admin/users/{pat}");
                let a = w.call("PUT", &path, Some(body.clone()), &session).await;
                assert_eq!(a.status, status, "{body}: {}", a.body);
            }
            let changed: bool = db
                .query_one(
                    "select role = 'admin' or blocked_at is not null from users where id = $1",
                    &[&pat],
                )
                .await
                .unwrap()
                .get(0);
            assert_eq!(changed, just_signed_in);
        }
    }
);

// As while a release takes over from the one before: a change made through one process shows on
// the devices connected to the other, and a session that's gone hears nothing more from either.
with_db!(two_server_processes_tell_each_other, async |url: String| {
    use ensydo_server::feed::FeedEvent;
    let (here, there) = (world(&url, &[]), world(&url, &[]));
    let ann = account(&here).await;
    let (_, session) = signed_in(&here, ann).await;
    for w in [&here, &there] {
        let database = db::Database::new(&url, None).unwrap();
        w.state.feed.listen(database, w.pool.clone());
    }
    let device = there.state.feed.subscribe(&ann.to_string(), Some(session));
    let heard = async {
        loop {
            // Again until both listen, which takes them a moment.
            here.state.feed.notify(&[ann.to_string()], None);
            if let Ok(event) =
                tokio::time::timeout(Duration::from_millis(50), device.events.next()).await
            {
                break event;
            }
        }
    };
    let event = tokio::time::timeout(Duration::from_secs(20), heard).await;
    assert_eq!(event.unwrap(), FeedEvent::Sync);

    let db = here.pool.get().await.unwrap();
    db.execute("delete from sessions where id = $1", &[&session])
        .await
        .unwrap();
    let ended = async { while device.events.next().await != FeedEvent::Ended {} };
    tokio::time::timeout(Duration::from_secs(20), ended)
        .await
        .expect("the other process ends the stream");
});

/// The bytes of a two-step secret as the app shows it.
fn unbase32(secret: &str) -> Vec<u8> {
    let (mut bits, mut value, mut out) = (0u32, 0u32, Vec::new());
    for c in secret.bytes() {
        let at = b"ABCDEFGHIJKLMNOPQRSTUVWXYZ234567"
            .iter()
            .position(|&x| x == c)
            .unwrap();
        value = (value << 5) | u32::try_from(at).unwrap();
        bits += 5;
        if bits >= 8 {
            bits -= 8;
            out.push(u8::try_from((value >> bits) & 0xff).unwrap());
        }
    }
    out
}

/// A request whose headers are in and whose body isn't yet.
struct Held {
    body: tokio::sync::oneshot::Sender<String>,
    answer: tokio::task::JoinHandle<(StatusCode, String)>,
}

/// Sends the headers; returns once the handler waits for the body (so the session check passed).
async fn hold(w: &World, method: &str, path: &str, cookie: &str) -> Held {
    let (body, rx) = tokio::sync::oneshot::channel::<String>();
    let (asked, reading) = tokio::sync::oneshot::channel::<()>();
    let stream = futures_util::stream::once(async move {
        asked.send(()).unwrap();
        Ok::<_, std::io::Error>(rx.await.unwrap())
    });
    let req = Request::builder()
        .method(method)
        .uri(path)
        .header("host", "app.test")
        .header("origin", "http://app.test")
        .header("content-type", "application/json")
        .header("cookie", cookie)
        .body(Body::from_stream(stream))
        .unwrap();
    let app = w.app.clone();
    let answer = tokio::spawn(async move {
        let res = app.oneshot(req).await.unwrap();
        let status = res.status();
        let bytes = res.into_body().collect().await.unwrap().to_bytes();
        (status, String::from_utf8_lossy(&bytes).into_owned())
    });
    reading.await.unwrap();
    Held { body, answer }
}

impl Held {
    async fn send(self, body: &Value) -> (StatusCode, String) {
        self.body.send(body.to_string()).unwrap();
        self.answer.await.unwrap()
    }
}

/// Signs up at an address proven by an earlier check; the session's cookie.
async fn signed_up(w: &World, email: &str) -> String {
    let a = w
        .post(
            "/api/auth/password/signup",
            json!({ "email": email, "password": "correct horse battery" }),
        )
        .await;
    assert_eq!(a.status, StatusCode::OK, "{}", a.body);
    cookie_of(&a.headers)
}

with_db!(
    a_request_whose_session_ended_before_its_body_changes_nothing,
    async |url: String| {
        let w = world(&url, &[("ENSYDO_EMAILS_VERIFIED", "true")]);
        let cookie = signed_up(&w, "held@example.com").await;
        let auth = [("cookie", cookie.clone())];
        let key = DATA_KEY;
        let sealed = json!({ "nonce": "AAAA", "ciphertext": "BBBB" });
        let kem = format!("{}==", "K".repeat(1622));
        let a = w
            .call(
                "POST",
                "/api/agents",
                Some(json!({ "publicKey": key, "kemPublicKey": kem })),
                &auth,
            )
            .await;
        assert_eq!(a.status, StatusCode::CREATED, "{}", a.body);
        let agent = a.json()["id"].as_str().unwrap().to_owned();
        let setup = w
            .call("POST", "/api/two-step/setup", Some(json!({})), &auth)
            .await;
        assert_eq!(setup.status, StatusCode::OK, "{}", setup.body);
        let secret = unbase32(setup.json()["secret"].as_str().unwrap());
        let step = ensydo_server::two_step::step_of(ensydo_server::two_step::now_ms());
        let code = ensydo_server::two_step::totp_at(&secret, step);
        let api_key = |n: u128| {
            json!({ "id": uuid::Uuid::from_u128(n).to_string(), "auth": key,
                "sealed": sealed, "name": sealed })
        };
        let blob = json!({
            "v": 2,
            "passphrase": { "login": true, "nonce": "AAAA", "ciphertext": "BBBB", "labels": 2 },
            "recovery": { "nonce": "RAAA", "ciphertext": "RBBB" },
        });
        let requests = [
            (
                "POST",
                "/api/auth/app-handoff".to_owned(),
                json!({ "challenge": "c".repeat(43), "state": "s".repeat(16) }),
            ),
            ("POST", "/api/api-keys".to_owned(), api_key(1)),
            ("POST", format!("/api/agents/{agent}/keys"), api_key(2)),
            (
                "POST",
                format!("/api/agents/{agent}/pairing"),
                json!({ "auth": key, "sealed": sealed }),
            ),
            (
                "POST",
                "/api/agents".to_owned(),
                json!({ "publicKey": key, "kemPublicKey": kem }),
            ),
            (
                "PUT",
                "/api/keys".to_owned(),
                json!({ "blob": blob, "rev": 0 }),
            ),
            (
                "PUT",
                "/api/passkeys/AAAA/key".to_owned(),
                json!({ "key": sealed }),
            ),
            (
                "POST",
                "/api/two-step/confirm".to_owned(),
                json!({ "code": code }),
            ),
        ];
        let mut held = Vec::new();
        for (method, path, body) in &requests {
            held.push((path, body, hold(&w, method, path, &cookie).await));
        }
        let a = w
            .call("POST", "/api/auth/logout", Some(json!({})), &auth)
            .await;
        assert!(a.status.is_success(), "{}", a.body);
        for (path, body, request) in held {
            let (status, answer) = request.send(body).await;
            assert_eq!(status, StatusCode::UNAUTHORIZED, "{path}: {answer}");
        }
        let left: i64 = w
            .pool
            .get()
            .await
            .unwrap()
            .query_one(
                "select (select count(*) from sessions where user_id = u.id)
                   + (select count(*) from api_keys where user_id = u.id)
                   + (select count(*) from key_blobs where user_id = u.id)
                   + (select count(*) from handshakes where user_id = u.id)
                   + (select count(*) from totp_factors
                      where user_id = u.id and confirmed_at is not null)
                 from users u where email_enc is not null",
                &[],
            )
            .await
            .unwrap()
            .get(0);
        assert_eq!(left, 0);
    }
);

with_db!(reset_codes_are_counted_on_their_own, async |url: String| {
    let w = world(&url, &[("ENSYDO_EMAILS_VERIFIED", "true")]);
    let email = "two@example.com";
    let auth = [("cookie", signed_up(&w, email).await)];
    let setup = w
        .call("POST", "/api/two-step/setup", Some(json!({})), &auth)
        .await;
    let secret = unbase32(setup.json()["secret"].as_str().unwrap());
    let step = ensydo_server::two_step::step_of(ensydo_server::two_step::now_ms());
    let code = ensydo_server::two_step::totp_at(&secret, step);
    let a = w
        .call(
            "POST",
            "/api/two-step/confirm",
            Some(json!({ "code": code })),
            &auth,
        )
        .await;
    assert_eq!(a.status, StatusCode::OK, "{}", a.body);
    let backup = a.json()["codes"][0].as_str().unwrap().to_owned();
    // As sign-in counts them: its limit for this account is used up.
    let user: uuid::Uuid = w
        .pool
        .get()
        .await
        .unwrap()
        .query_one("select id from users where email_enc is not null", &[])
        .await
        .unwrap()
        .get(0);
    let sign_in =
        ensydo_server::passwords::LoginThrottle::new(w.state.counter.clone(), "two-step-code");
    while sign_in.take(&user.to_string()).await.unwrap() {}

    let a = w
        .post("/api/auth/password/forgot", json!({ "email": email }))
        .await;
    assert_eq!(a.status, StatusCode::NO_CONTENT, "{}", a.body);
    // After the one that says two-step sign-in is on now.
    let token = reset_token_of(&w.mails_to(email, 2).await.last().unwrap().1);
    let a = w
        .post(
            "/api/auth/password/reset",
            json!({ "token": token, "email": email, "password": "a new password", "code": backup }),
        )
        .await;
    assert_eq!(a.status, StatusCode::OK, "{}", a.body);
});

// The sign-in page's buttons come from this: one too many leads nowhere, one too few leaves
// somebody without their way in.
with_db!(
    the_sign_in_page_offers_what_this_server_has,
    async |url: String| {
        let methods = async |w: &World| {
            let a = w.call("GET", "/api/auth/methods", None, &[]).await;
            assert_eq!(a.status, StatusCode::OK, "{}", a.body);
            a.json()
        };
        // Without https no browser does passkeys.
        assert_eq!(
            methods(&world(&url, &[])).await,
            json!({ "password": true, "signup": true, "reset": true })
        );
        let https = ("ENSYDO_APP_URL", "https://app.test");
        assert_eq!(
            methods(&world(&url, &[https, ("ENSYDO_ANDROID_PLAY", "true")])).await,
            json!({ "password": true, "signup": true, "reset": true,
                "passkeyRpId": "app.test", "androidPlay": true })
        );
        // (localhost does without it, for developers.)
        let local = world(&url, &[("ENSYDO_APP_URL", "http://localhost:5173")]);
        let req = Request::get("/api/auth/methods")
            .header("host", "localhost:5173")
            .body(Body::empty())
            .unwrap();
        let res = local.app.oneshot(req).await.unwrap();
        let body = res.into_body().collect().await.unwrap().to_bytes();
        let body: Value = serde_json::from_slice(&body).unwrap();
        assert_eq!(body["passkeyRpId"], "localhost");
        // Without mail nobody gets a reset link; by invitation only, nobody signs up themselves.
        let invite = ("ENSYDO_PASSWORD_SIGNUP", "invite");
        assert_eq!(
            methods(&world_with(&url, &[invite], false)).await,
            json!({ "password": true, "signup": false, "inviteOnly": true })
        );
        // A new server waits for its setup link, whatever else it's set to.
        let setup = "S".repeat(43);
        let w = world(&url, &[("ENSYDO_SETUP_TOKEN", &setup)]);
        let admins = "update users set role = $1 where role = $2";
        let db = w.pool.get().await.unwrap();
        db.execute(admins, &[&"user", &"admin"]).await.unwrap();
        let waiting = methods(&w).await;
        assert_eq!(waiting["signup"], false);
        assert_eq!(waiting["inviteOnly"], true);
    }
);

with_db!(the_server_says_who_runs_it, async |url: String| {
    let instance = async |extra: &[(&str, &str)], mail: bool| {
        let w = world_with(&url, extra, mail);
        let a = w.call("GET", "/api/instance", None, &[]).await;
        assert_eq!(a.status, StatusCode::OK, "{}", a.body);
        a.json()
    };
    let plain = instance(&[], true).await;
    assert_eq!(plain["operator"], json!({}));
    assert_eq!(plain["telemetry"], "none");
    assert_eq!(plain["shareInvites"], "email");
    assert_eq!(plain["email"], true);
    assert_eq!(plain["files"], false);
    assert_eq!(plain["feedback"], false);
    assert!(plain.get("usageStats").is_none());

    // The privacy note names who runs it and says what is sent.
    let told = instance(
        &[
            ("ENSYDO_OPERATOR_NAME", "Ann Example"),
            ("ENSYDO_OPERATOR_EMAIL", "ann@example.com"),
            ("ENSYDO_USAGE_STATS", "true"),
            ("ENSYDO_FEEDBACK", "true"),
            ("ENSYDO_FILES_DIR", "/tmp"),
            ("ENSYDO_USER_DISCOVERY", "off"),
            ("ENSYDO_PASSWORD_SIGNUP", "invite"),
        ],
        true,
    )
    .await;
    assert_eq!(
        told["operator"],
        json!({ "name": "Ann Example", "email": "ann@example.com" })
    );
    assert_eq!(told["usageStats"], true);
    assert_eq!(told["feedback"], true);
    assert_eq!(told["files"], true);
    assert_eq!(told["discovery"], false);
    assert_eq!(told["shareInvites"], "admin");
    let traces = ("OTEL_EXPORTER_OTLP_ENDPOINT", "http://localhost:4318");
    assert_eq!(instance(&[traces], true).await["telemetry"], "off");
    let on = instance(&[traces, ("ENSYDO_TELEMETRY_DEFAULT", "true")], true).await;
    assert_eq!(on["telemetry"], "on");
    // Open to all but without mail, nobody new can be invited to a list.
    assert_eq!(instance(&[], false).await["shareInvites"], Value::Null);
});

with_db!(apps_sign_in_through_the_browser, async |url: String| {
    let desktop = "Mozilla/5.0 (X11; Linux x86_64) Firefox/140.0";
    let phone = "Mozilla/5.0 (Android 15; Mobile) Firefox/140.0";
    let w = world(&url, &[("ENSYDO_EMAILS_VERIFIED", "true")]);
    let cookie = signed_up(&w, "ann@example.com").await;
    let ask = async |w: &World, agent: &str, to: Value| {
        let mut body = json!({ "challenge": "c".repeat(43), "state": "s".repeat(16) });
        body.as_object_mut()
            .unwrap()
            .extend(to.as_object().unwrap().clone());
        let headers = [("cookie", cookie.clone()), ("user-agent", agent.to_owned())];
        w.call("POST", "/api/auth/app-handoff", Some(body), &headers)
            .await
    };
    // Each app gets its answer where only that app looks.
    for (to, start, end) in [
        (json!({}), "com.ensydo.app://auth?code=", ""),
        (json!({ "to": "extension" }), "/api/auth/app-done?code=", ""),
        (
            json!({ "to": "desktop", "port": 1024 }),
            "http://127.0.0.1:1024/auth?code=",
            "",
        ),
        (json!({ "to": "native" }), "intent://auth?code=", ";end"),
    ] {
        let a = ask(&w, desktop, to.clone()).await;
        assert_eq!(a.status, StatusCode::OK, "{to} {}", a.body);
        let redirect = a.json()["redirect"].as_str().unwrap().to_owned();
        assert!(redirect.starts_with(start), "{to} {redirect}");
        assert!(redirect.ends_with(end), "{to} {redirect}");
        assert!(redirect.contains(&format!("&state={}", "s".repeat(16))));
    }
    // On a phone any app may listen on a port, so the session isn't handed to one.
    for (agent, to) in [
        (phone, json!({ "to": "desktop", "port": 1024 })),
        (desktop, json!({ "to": "desktop" })),
        (desktop, json!({ "to": "desktop", "port": 80 })),
        (desktop, json!({ "to": "desktop", "port": 1024.5 })),
        // What goes into the address can't bring parameters of its own.
        (desktop, json!({ "state": "s&code=somebody-else" })),
        (desktop, json!({ "state": "short" })),
        (desktop, json!({ "challenge": "c".repeat(42) })),
    ] {
        let a = ask(&w, agent, to.clone()).await;
        assert_eq!(a.status, StatusCode::BAD_REQUEST, "{to} {}", a.body);
    }
    // Where the phone's links go to the verified app only, no other app gets the answer.
    let linked = world(&url, &[("ENSYDO_ANDROID_APP_LINK_LOGIN", "true")]);
    let a = ask(&linked, phone, json!({})).await;
    let redirect = a.json()["redirect"].as_str().unwrap().to_owned();
    assert!(
        redirect.starts_with("http://app.test/api/auth/app-callback?code="),
        "{redirect}"
    );
    let a = ask(&linked, phone, json!({ "to": "native" })).await;
    assert_eq!(a.status, StatusCode::BAD_REQUEST, "{}", a.body);
});

with_db!(the_way_back_to_the_app, async |url: String| {
    let w = world(&url, &[]);
    let page = async |path: &str| w.call("GET", path, None, &[]).await;
    assert!(
        page("/api/auth/app-done?code=x")
            .await
            .body
            .contains("Logged in.")
    );
    for failed in ["", "?code=", "?login_error=1"] {
        let a = page(&format!("/api/auth/app-done{failed}")).await;
        assert!(a.body.contains("Login failed."), "{}", a.body);
    }
    for (path, app) in [
        ("/api/auth/app-callback", "package=com.ensydo.app;"),
        ("/api/auth/app-native", "package=com.ensydo.nativeapp;"),
    ] {
        // The button brings code, link and state along; nothing else, and no markup.
        let a = page(&format!(
            "{path}?code=c1&link=l1&state=s1&other=no&login_error=%22%3E%3Cscript%3E"
        ))
        .await;
        assert!(a.body.contains("Logged in."), "{}", a.body);
        assert!(
            a.body.contains("code=c1&amp;link=l1&amp;state=s1"),
            "{}",
            a.body
        );
        assert!(a.body.contains(app), "{}", a.body);
        assert!(
            !a.body.contains("other") && !a.body.contains("<script"),
            "{}",
            a.body
        );
        // The code is in this address: no cache keeps it, no other site is told.
        assert_eq!(a.headers["cache-control"], "no-store");
        assert_eq!(a.headers["referrer-policy"], "no-referrer");
        let a = page(&format!("{path}?login_error=expired")).await;
        assert!(a.body.contains("Login failed."), "{}", a.body);
        assert!(a.body.contains("login_error=expired"), "{}", a.body);
    }
});

// Somebody guessing at an address from everywhere uses up its tries; a device that signed in
// before still gets in, a new one has to wait.
with_db!(
    a_known_device_gets_in_while_others_guess,
    async |url: String| {
        use ensydo_server::login_devices::new_login_device;
        let w = world(&url, &[]);
        let email = "guessed@example.com";
        let known = new_login_device(&w.state.data_key, email).unwrap();
        // The address's 100 tries an hour, used up.
        let hour = 60 * 60 * 1000;
        w.state
            .counter
            .add(&format!("login-email:{email}"), hour, 100)
            .await
            .unwrap();
        let login = async |device: Option<&str>| {
            let mut body = json!({ "email": email, "password": PASSWORD });
            if let Some(device) = device {
                body["device"] = json!(device);
            }
            w.post("/api/auth/password/login", body).await.status
        };
        // (No such account: past the limit it's only the password that is wrong.)
        assert_eq!(login(None).await, StatusCode::TOO_MANY_REQUESTS);
        assert_eq!(login(Some("made-up")).await, StatusCode::TOO_MANY_REQUESTS);
        assert_eq!(login(Some(&known)).await, StatusCode::UNAUTHORIZED);
    }
);

with_db!(
    a_shared_list_s_mail_opens_an_account_where_sign_up_is_open,
    async |url: String| {
        let w = world(&url, &[]);
        let ann = account(&w).await;
        let db = w.pool.get().await.unwrap();
        let (token, bob) = ("P".repeat(43), "bob@example.com");
        let list = uuid::Uuid::from_u128(1);
        db.batch_execute(&format!(
            "begin;
             insert into spaces (id, kind) values ('{list}', 'list');
             insert into space_members (space_id, user_id, role) values ('{list}', '{ann}', 'owner');
             commit;"
        ))
        .await
        .unwrap();
        let key = &w.state.data_key;
        db.execute(
            "insert into pending_shares
               (space_id, from_user, via, token_hash, email_enc, email_hmac, expires_at)
             values ($1, $2, 'email', $3, $4, $5, now() + interval '1 day')",
            &[
                &list,
                &ann,
                &ensydo_server::auth::hash_token(&token),
                &key.seal_email(bob).unwrap(),
                &key.email_lookup(bob).unwrap(),
            ],
        )
        .await
        .unwrap();
        let join = json!({ "email": bob, "password": PASSWORD, "invite": token });
        // On an invite-only server only an admin lets people in, not everybody who shares a list.
        let closed = world(&url, &[("ENSYDO_PASSWORD_SIGNUP", "invite")]);
        let a = closed.post("/api/auth/password/signup", join.clone()).await;
        assert_eq!(a.body, r#"{"error":"invalid_invite"}"#);
        // The link came to that address, so no code is asked for; it works once.
        let a = w.post("/api/auth/password/signup", join.clone()).await;
        assert_eq!(a.status, StatusCode::OK, "{}", a.body);
        let eve = json!({ "email": "eve@example.com", "password": PASSWORD, "invite": token });
        for again in [join, eve] {
            let a = w.post("/api/auth/password/signup", again).await;
            assert_eq!(a.body, r#"{"error":"invalid_invite"}"#);
        }
    }
);

with_db!(
    admins_answer_feedback_and_agents_only_draft,
    async |url: String| {
        let w = world(&url, &[("ENSYDO_FEEDBACK", "true")]);
        let ann = account(&w).await;
        let db = w.pool.get().await.unwrap();
        db.execute("update users set role = 'admin' where id = $1", &[&ann])
            .await
            .unwrap();
        let agent: uuid::Uuid = db
            .query_one(
                "insert into users (owner_id, feedback_drafts) values ($1, true) returning id",
                &[&ann],
            )
            .await
            .unwrap()
            .get(0);
        let bearer = |token: String| [("authorization", format!("Bearer {token}"))];
        let admin = bearer(signed_in(&w, ann).await.0);
        let bot = bearer(signed_in(&w, agent).await.0);

        // Someone without an account sends a picture and leaves an address.
        let (id, key) = ("00000000-0000-4000-8000-0000000000f1", "k".repeat(43));
        let sent = json!({
            "id": id, "key": key, "text": "The list jumps", "error": "TypeError: x",
            "screenshot": { "type": "image/png", "data": "QUJD" },
            "locale": "en", "mode": "local", "email": "cy@example.com",
            "device": { "version": "1.0", "platform": "web", "language": "en", "errors": ["E1"] },
        });
        let a = w.post("/api/feedback", sent.clone()).await;
        assert_eq!(a.status, StatusCode::CREATED, "{}", a.body);
        // The admin hears of it, without what it says; sent again, not once more.
        let notice = w.mails_to("a@example.com", 1).await;
        assert!(!notice[0].1.contains("jumps"), "{}", notice[0].1);
        assert!(notice[0].1.contains("/settings/feedback"));
        assert_eq!(w.post("/api/feedback", sent).await.status, StatusCode::OK);

        let path = format!("/api/feedback/admin/{id}");
        let sub = |what: &str| format!("{path}/{what}");
        let thread = async || w.call("GET", &path, None, &admin).await.json();
        for reader in [&admin, &bot] {
            let a = w.call("GET", "/api/feedback/admin", None, reader).await;
            assert_eq!(a.status, StatusCode::OK, "{}", a.body);
            assert_eq!(a.headers["cache-control"], "no-store");
            let item = &a.json()["items"][0];
            assert_eq!(
                (
                    &item["id"],
                    &item["status"],
                    &item["preview"],
                    &item["draft"]
                ),
                (
                    &json!(id),
                    &json!("new"),
                    &json!("The list jumps"),
                    &json!(false)
                )
            );
        }
        let shown = thread().await;
        assert_eq!(
            shown["email"],
            json!({ "address": "cy@example.com", "account": false })
        );
        assert_eq!(shown["device"]["errors"], json!(["E1"]));
        assert_eq!(shown["messages"][0]["error"], "TypeError: x");

        // A stranger's file: shown as the picture it claims to be, never run as a page.
        let message = shown["messages"][0]["id"].as_str().unwrap();
        let shot = w
            .call("GET", &sub(&format!("screenshot/{message}")), None, &admin)
            .await;
        assert_eq!((shot.status, shot.body.as_str()), (StatusCode::OK, "ABC"));
        for (name, value) in [
            ("content-type", "image/png"),
            ("cache-control", "private, no-store"),
            ("content-security-policy", "default-src 'none'; sandbox"),
            ("x-content-type-options", "nosniff"),
        ] {
            assert_eq!(shot.headers[name], value);
        }

        // The agent drafts; sending and closing stay with the admin.
        let text = |t: &str| Some(json!({ "text": t }));
        let done = StatusCode::NO_CONTENT;
        let drafted = w.call("PUT", &sub("draft"), text(" Thanks! "), &bot).await;
        assert_eq!(drafted.status, done, "{}", drafted.body);
        let draft = thread().await["draft"].clone();
        assert_eq!(
            (&draft["text"], &draft["by"]),
            (&json!("Thanks!"), &json!(agent.to_string()))
        );
        let fixed = Some(json!({ "status": "fixed", "version": "2.1" }));
        for (what, body) in [("reply", text("From the bot")), ("status", fixed.clone())] {
            let a = w.call("POST", &sub(what), body, &bot).await;
            assert_eq!(a.status, StatusCode::FORBIDDEN, "{}", a.body);
        }
        let a = w.call("DELETE", &sub("draft"), None, &bot).await;
        assert_eq!(a.status, done, "{}", a.body);
        assert_eq!(thread().await["draft"], Value::Null);

        // The reply reaches the app and the address; what was drafted goes.
        w.call("PUT", &sub("draft"), text("Old"), &bot).await;
        let a = w
            .call("POST", &sub("reply"), text("Which list?"), &admin)
            .await;
        assert_eq!(a.status, done, "{}", a.body);
        let mail = w.mails_to("cy@example.com", 1).await;
        assert!(mail[0].1.contains("Which list?"), "{}", mail[0].1);
        let now = thread().await;
        assert_eq!(
            (&now["status"], &now["draft"]),
            (&json!("replied"), &Value::Null)
        );
        let a = w.call("POST", &sub("status"), fixed, &admin).await;
        assert_eq!(a.status, done, "{}", a.body);
        let theirs = async || {
            let a = w.post("/api/feedback/replies", json!({ "key": key })).await;
            a.json()["threads"][0].clone()
        };
        let mine = theirs().await;
        assert_eq!(
            (&mine["status"], &mine["fixedIn"]),
            (&json!("fixed"), &json!("2.1"))
        );
        assert_eq!(mine["messages"][1]["text"], "Which list?");
        assert_eq!(mine["messages"][1]["team"], true);

        // They answer: it waits for the team again. Closed, it stays closed.
        let more = json!({ "key": key, "messageId": agent.to_string(), "text": "The first one" });
        let a = w.post(&format!("/api/feedback/threads/{id}"), more).await;
        assert_eq!(a.status, done, "{}", a.body);
        assert_eq!(thread().await["status"], "waiting");
        let close = Some(json!({ "status": "closed" }));
        w.call("POST", &sub("status"), close, &admin).await;
        assert_eq!(thread().await["status"], "closed");
        // The notice went out once in all that (mails go out after the answer).
        tokio::time::sleep(Duration::from_millis(200)).await;
        assert_eq!(w.mails_to("a@example.com", 1).await.len(), 1);

        // A server that takes no feedback says so, instead of keeping what nobody reads.
        let off = world(&url, &[]);
        let lost = json!({
            "id": uuid::Uuid::from_u128(9).to_string(), "key": key, "text": "Hi",
            "locale": "en", "mode": "local",
        });
        let a = off.post("/api/feedback", lost).await;
        assert_eq!(a.status, StatusCode::NOT_FOUND, "{}", a.body);
        let a = off.call("GET", "/api/feedback/admin", None, &admin).await;
        assert_eq!(a.status, StatusCode::NOT_FOUND, "{}", a.body);

        // One address can't flood the inbox: five an hour (three sent above).
        for (n, status) in [
            (2, StatusCode::CREATED),
            (3, StatusCode::CREATED),
            (4, StatusCode::TOO_MANY_REQUESTS),
        ] {
            let one = json!({
                "id": uuid::Uuid::from_u128(n).to_string(), "key": key, "text": "Hi",
                "locale": "en", "mode": "local",
            });
            assert_eq!(w.post("/api/feedback", one).await.status, status, "{n}");
        }
    }
);

with_db!(
    a_taken_address_and_too_many_codes_are_refused,
    async |url: String| {
        let open = world(&url, &[("ENSYDO_EMAILS_VERIFIED", "true")]);
        let ann = [("cookie", signed_up(&open, "ann@example.com").await)];
        let bob = [("cookie", signed_up(&open, "bob@example.com").await)];
        let w = world(&url, &[]);
        let code = async |who: &[(&str, String)], body: Value| {
            let a = w
                .call("POST", "/api/auth/email/code", Some(body), who)
                .await;
            (a.status, a.body)
        };
        let change = |to: &str| json!({ "purpose": "change", "email": to });
        let sent = (StatusCode::NO_CONTENT, String::new());

        // Somebody else's address can't become mine.
        assert_eq!(
            code(&ann, change("Bob@Example.com")).await,
            (StatusCode::CONFLICT, r#"{"error":"email_taken"}"#.into())
        );
        // Nobody's inbox is flooded from one account, whatever the addresses.
        for n in 1..5 {
            assert_eq!(code(&ann, change(&format!("a{n}@example.com"))).await, sent);
        }
        let a = code(&ann, change("a5@example.com")).await;
        assert_eq!(a.0, StatusCode::TOO_MANY_REQUESTS, "{}", a.1);

        // Confirming one's own address: three mails, counted apart.
        w.pool
            .get()
            .await
            .unwrap()
            .execute(
                "update users set email_verified = false where email_hmac = $1",
                &[&w.state.data_key.email_lookup("bob@example.com").unwrap()],
            )
            .await
            .unwrap();
        let confirm = json!({ "purpose": "confirm" });
        for _ in 0..3 {
            assert_eq!(code(&bob, confirm.clone()).await, sent);
        }
        let a = code(&bob, confirm).await;
        assert_eq!(a.0, StatusCode::TOO_MANY_REQUESTS, "{}", a.1);
        assert_eq!(code(&bob, change("b@example.com")).await, sent);
    }
);

/// The key blob of an account whose password opens the data.
#[rustfmt::skip]
const BLOB_OF_A_LOGIN: &str = r#"{"v":2,"passphrase":{"login":true,"nonce":"AAAA","ciphertext":"BBBB","labels":2},"recovery":{"nonce":"RAAA","ciphertext":"RBBB"}}"#;

with_db!(
    a_reset_asks_for_the_second_step_and_takes_no_weak_parameters,
    async |url: String| {
        use ensydo_server::two_step::{now_ms, step_of, totp_at};
        let w = world(&url, &[("ENSYDO_EMAILS_VERIFIED", "true")]);
        let email = "forgot@example.com";
        let auth = [("cookie", signed_up(&w, email).await)];
        let post = |path: &'static str, body: Value| w.call("POST", path, Some(body), &auth);
        let setup = post("/api/two-step/setup", json!({})).await.json();
        let secret = unbase32(setup["secret"].as_str().unwrap());
        let step = step_of(now_ms());
        let code = json!({ "code": totp_at(&secret, step) });
        let a = post("/api/two-step/confirm", code).await;
        assert_eq!(a.status, StatusCode::OK, "{}", a.body);

        // One passkey opens the data, the other only signs in.
        let me = w.call("GET", "/api/me", None, &auth).await.json();
        let id: uuid::Uuid = me["id"].as_str().unwrap().parse().unwrap();
        let db = w.pool.get().await.unwrap();
        db.execute(
            "insert into key_blobs (user_id, blob, rev) values ($1, $2::text::jsonb, 1)",
            &[&id, &BLOB_OF_A_LOGIN],
        )
        .await
        .unwrap();
        db.execute(
            "insert into passkeys (id, user_id, public_key, wrapped_key) values
               ('pk-opens', $1, '\\x01', '{\"nonce\":\"AAAA\",\"ciphertext\":\"BBBB\"}'),
               ('pk-signs-in', $1, '\\x01', null)",
            &[&id],
        )
        .await
        .unwrap();

        let mail = json!({ "email": email });
        let a = w.post("/api/auth/password/forgot", mail).await;
        assert_eq!(a.status, StatusCode::NO_CONTENT, "{}", a.body);
        // (The first mail said that the second step is on.)
        let token = reset_token_of(&w.mails_to(email, 2).await.last().unwrap().1);
        let link = json!({ "token": token, "email": email });
        let a = w.post("/api/auth/password/reset/check", link).await.json();
        assert_eq!(a["twoStep"], true, "the page asks for the code");
        assert_eq!(a["passkeys"], 1, "only the one that opens the data");

        // Parameters that make the password cheap to guess are refused, wherever a password is set.
        let weak = json!({ "alg": "argon2id13", "opslimit": 1, "memlimit": 8192 });
        let blob: Value = serde_json::from_str(BLOB_OF_A_LOGIN).unwrap();
        let keys = |kdf: Option<&Value>| {
            let mut keys = json!({ "blob": blob, "rev": 1 });
            if let Some(kdf) = kdf {
                keys["blob"]["passphrase"]["kdf"] = kdf.clone();
            }
            keys
        };
        let new = "a new password";
        let code = totp_at(&secret, step + 1);
        let mut reset = json!({ "token": token, "email": email, "password": new, "code": code,
            "keys": keys(Some(&weak)), "kdf": weak });
        let a = w.post("/api/auth/password/reset", reset.clone()).await;
        assert_eq!(a.status, StatusCode::BAD_REQUEST, "reset: {}", a.body);
        assert!(a.body.contains("kdf: Invalid input"), "reset: {}", a.body);
        for path in ["/api/auth/password/change", "/api/auth/password/strengthen"] {
            let body = json!({ "current": PASSWORD, "password": new, "kdf": weak,
                "keys": keys(Some(&weak)) });
            let a = post(path, body).await;
            assert_eq!(a.status, StatusCode::BAD_REQUEST, "{path}: {}", a.body);
            assert!(a.body.contains("kdf: Invalid input"), "{path}: {}", a.body);
        }

        // Keeping the data and deleting it at once: refused, nothing is deleted.
        reset.as_object_mut().unwrap().remove("kdf");
        reset["keys"] = keys(None);
        let mut both = reset.clone();
        both["startOver"] = json!(true);
        let a = w.post("/api/auth/password/reset", both).await;
        assert_eq!(a.body, r#"{"error":"invalid_request"}"#);
        let a = w.post("/api/auth/password/reset", reset).await;
        assert_eq!(a.status, StatusCode::OK, "{}", a.body);
        let fresh = [("cookie", cookie_of(&a.headers))];
        let me = w.call("GET", "/api/me", None, &fresh).await.json();
        assert_eq!(me["id"], json!(id.to_string()), "the same account");
    }
);
