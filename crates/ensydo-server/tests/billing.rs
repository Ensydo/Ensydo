//! Billing end to end against a real database: the sandbox's checkout and webhooks, the free
//! trial (its start, its mails and the deletion of its server copy), paused lists, how
//! provider reports are applied, and Creem and Google Play against stand-ins for their APIs.
//!
//! Needs `TEST_DATABASE_URL` (as tests/routes.rs); without it every test passes doing nothing
//! (except on CI, `CI=true`, where it fails).

#![expect(
    clippy::unwrap_used,
    clippy::panic,
    clippy::indexing_slicing,
    reason = "tests: the helpers outside #[test] fns may panic too"
)]

use std::sync::Arc;
use std::time::Duration;

use axum::Router;
use axum::body::Body;
use deadpool_postgres::Pool;
use ensydo_server::auth::new_token;
use ensydo_server::billing::{self, Applied, SubscriptionState, apply_subscription};
use ensydo_server::billing_play::PlayEndpoints;
use ensydo_server::billing_providers::Providers;
use ensydo_server::config::{Config, Env, load_config};
use ensydo_server::http::AppState;
use ensydo_server::mail::{MailSender, Outbox};
use ensydo_server::trial::{self, SweepTo};
use ensydo_server::{db, routes};
use ensydo_types::protocol::{PushRecord, PushRequest, PushResponse, SYNC_PROTOCOL};
use ensydo_types::wire::{WIRE_TYPE, decode_wire, encode_wire};
use http::{HeaderMap, Request, StatusCode};
use http_body_util::BodyExt;
use serde_json::{Value, json};
use tower::ServiceExt;
use uuid::Uuid;

#[path = "common/bystanders.rs"]
mod bystanders;

const DATA_KEY: &str = "BwcHBwcHBwcHBwcHBwcHBwcHBwcHBwcHBwcHBwcHBwc=";
const PASSWORD: &str = "correct horse battery";
const DAY_MS: i64 = 24 * 60 * 60_000;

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
        "ensydo_billing_{}",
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

fn world(url: &str, extra: &[(&str, &str)]) -> World {
    world_with(url, extra, &|_| {})
}

/// As [`world`], with the config changed before the app is made.
fn world_with(url: &str, extra: &[(&str, &str)], tweak: &dyn Fn(&mut Config)) -> World {
    world_on(url, extra, tweak, None)
}

/// [`world_with`], with Play's calls going to `play`.
fn world_on(
    url: &str,
    extra: &[(&str, &str)],
    tweak: &dyn Fn(&mut Config),
    play: Option<PlayEndpoints>,
) -> World {
    let mut env: Env = [
        ("DATABASE_URL", url),
        ("ENSYDO_APP_URL", "http://app.test"),
        ("ENSYDO_DATA_KEY", DATA_KEY),
        ("ENSYDO_SMTP_HOST", "localhost"),
        ("ENSYDO_SMTP_SECURITY", "off"),
        ("ENSYDO_SMTP_FROM", "ensydo@app.test"),
        ("ENSYDO_EMAILS_VERIFIED", "true"),
        ("ENSYDO_BILLING", "sandbox"),
        ("ENSYDO_FILES_DIR", "/tmp/ensydo-billing-test-files"),
    ]
    .iter()
    .map(|(k, v)| ((*k).to_owned(), (*v).to_owned()))
    .collect();
    for (k, v) in extra {
        env.insert((*k).to_owned(), (*v).to_owned());
    }
    let mut config = load_config(&env, &|_| Err(std::io::ErrorKind::NotFound.into())).unwrap();
    tweak(&mut config);
    let pool = db::connect(url).unwrap();
    let mut state = AppState::new(config, one_connection(url), "test".into(), 7).unwrap();
    if play.is_some() {
        state.providers =
            Providers::with_play_endpoints(state.config.billing.as_ref(), play).unwrap();
    }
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

/// The app, with its first account (the server's admin, free for good) made already.
async fn ready(url: &str, extra: &[(&str, &str)]) -> World {
    let w = world(url, extra);
    w.sign_up("root@example.com").await;
    w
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
    async fn call(&self, method: &str, path: &str, body: Option<Value>, cookie: &str) -> Answer {
        let mut req = Request::builder()
            .method(method)
            .uri(path)
            .header("host", "app.test")
            .header("x-forwarded-for", "198.18.0.1");
        if !cookie.is_empty() {
            req = req.header("cookie", cookie);
        }
        let req = match body {
            Some(body) => req
                .header("content-type", "application/json")
                .header("origin", "http://app.test")
                .body(Body::from(body.to_string())),
            None => req.header("origin", "http://app.test").body(Body::empty()),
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

    async fn post(&self, path: &str, body: Value, cookie: &str) -> Answer {
        self.call("POST", path, Some(body), cookie).await
    }

    async fn me(&self, cookie: &str) -> Value {
        let a = self.call("GET", "/api/me", None, cookie).await;
        assert_eq!(a.status, StatusCode::OK, "{}", a.body);
        a.json()
    }

    /// A new account (addresses count as verified): its cookie and ID.
    async fn sign_up(&self, email: &str) -> (String, Uuid) {
        let a = self
            .post(
                "/api/auth/password/signup",
                json!({ "email": email, "password": PASSWORD }),
                "",
            )
            .await;
        assert_eq!(a.status, StatusCode::OK, "{}", a.body);
        let set = a.headers["set-cookie"].to_str().unwrap();
        let cookie = set.split(';').next().unwrap().to_owned();
        let id = self.me(&cookie).await["id"]
            .as_str()
            .unwrap()
            .parse()
            .unwrap();
        (cookie, id)
    }

    async fn mails_to(&self, to: &str, at_least: usize) -> Vec<String> {
        for _ in 0..100 {
            let mails: Vec<_> = self
                .outbox
                .sent()
                .into_iter()
                .filter(|m| m.to == to)
                .map(|m| m.subject)
                .collect();
            if mails.len() >= at_least {
                return mails;
            }
            tokio::time::sleep(Duration::from_millis(50)).await;
        }
        panic!("no mail to {to}");
    }

    fn sweep_to(&self) -> SweepTo<'_> {
        SweepTo {
            mail: self.state.mail.as_ref(),
            app_url: &self.state.config.app_url,
            files: self.state.files.as_deref(),
            key: &self.state.data_key,
        }
    }
}

/// The `ref` in a sandbox link's hash.
fn ref_of(url: &str) -> String {
    let hash = url.split_once('#').unwrap().1;
    url::form_urlencoded::parse(hash.as_bytes())
        .find(|(k, _)| k == "ref")
        .unwrap()
        .1
        .into_owned()
}

fn random_id() -> Uuid {
    uuid::Builder::from_random_bytes(ensydo_server::random::bytes()).into_uuid()
}

fn now_ms() -> i64 {
    jiff::Timestamp::now().as_millisecond()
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

with_db!(the_sandbox_sells_a_plan, async |url: String| {
    let w = ready(&url, &[]).await;
    let (anna, anna_id) = w.sign_up("anna@example.com").await;

    let instance = w.call("GET", "/api/instance", None, "").await.json();
    assert_eq!(
        instance["billing"],
        json!({
            "prices": [
                { "id": "month", "amount": 4, "currency": "EUR" },
                { "id": "year", "amount": 40, "currency": "EUR" },
            ],
            "sandbox": true,
            "trialDays": 14,
            "trialKeepDays": 7,
        })
    );
    let me = w.me(&anna).await;
    assert_eq!(me["plan"], Value::Null);
    assert_eq!(me["trialOpen"], true);

    // Checkout: a link to the placeholder page, which knows the account by its reference.
    let a = w
        .post("/api/billing/checkout", json!({ "price": "decade" }), &anna)
        .await;
    assert_eq!(a.status, StatusCode::BAD_REQUEST, "{}", a.body);
    let a = w
        .post("/api/billing/checkout", json!({ "price": "year" }), &anna)
        .await;
    assert_eq!(a.status, StatusCode::OK, "{}", a.body);
    let url = a.json()["url"].as_str().unwrap().to_owned();
    assert!(
        url.starts_with("http://app.test/billing/sandbox#ref="),
        "{url}"
    );
    assert!(url.ends_with("&price=year"), "{url}");
    let reference = ref_of(&url);
    assert!(reference.starts_with(&anna_id.to_string()));

    let page = w
        .post("/api/billing/sandbox/plan", json!({ "ref": reference }), "")
        .await;
    assert_eq!(page.status, StatusCode::OK, "{}", page.body);
    assert_eq!(page.json()["plan"], Value::Null);
    assert_eq!(page.json()["prices"][1]["amount"], 40);

    // Forged: nobody pays for someone else's plan by guessing.
    let forged = format!("{anna_id}.AAAA");
    for path in ["/api/billing/sandbox/plan", "/api/billing/sandbox"] {
        let a = w
            .post(
                path,
                json!({ "ref": forged, "kind": "paid", "price": "year" }),
                "",
            )
            .await;
        assert_eq!(
            (a.status, a.body.as_str()),
            (StatusCode::BAD_REQUEST, r#"{"error":"invalid_ref"}"#)
        );
    }
    let a = w
        .post(
            "/api/billing/sandbox",
            json!({ "ref": reference, "kind": "paid" }),
            "",
        )
        .await;
    assert_eq!(a.body, r#"{"error":"unknown_price"}"#);
    let a = w
        .post(
            "/api/billing/sandbox",
            json!({ "ref": reference, "kind": "paid", "price": "year" }),
            "",
        )
        .await;
    assert_eq!(a.status, StatusCode::NO_CONTENT, "{}", a.body);
    let plan = &w.me(&anna).await["plan"];
    assert_eq!(plan["plan"], "year");
    assert_eq!(plan["status"], "active");
    assert_eq!(plan["syncs"], true);
    assert_eq!(plan["store"], "web");
    let until = billing::iso_ms(now_ms());
    let next_year: i32 = until.get(..4).unwrap().parse::<i32>().unwrap() + 1;
    assert!(
        plan["until"]
            .as_str()
            .unwrap()
            .starts_with(&next_year.to_string())
    );
    assert!(w.me(&anna).await.get("trialOpen").is_none());

    // Paying twice is impossible, also after cancelling (it runs to the period's end).
    let a = w
        .post("/api/billing/checkout", json!({ "price": "month" }), &anna)
        .await;
    assert_eq!(a.status, StatusCode::CONFLICT, "{}", a.body);
    let a = w
        .post(
            "/api/billing/sandbox",
            json!({ "ref": reference, "kind": "cancelled" }),
            "",
        )
        .await;
    assert_eq!(a.status, StatusCode::NO_CONTENT, "{}", a.body);
    let plan = &w.me(&anna).await["plan"];
    assert_eq!(
        (plan["ends"].clone(), plan["syncs"].clone()),
        (json!(true), json!(true))
    );
    let a = w
        .post("/api/billing/checkout", json!({ "price": "month" }), &anna)
        .await;
    assert_eq!(a.body, r#"{"error":"already_subscribed"}"#);

    // A failed payment keeps syncing while it's retried.
    let a = w
        .post(
            "/api/billing/sandbox",
            json!({ "ref": reference, "kind": "failed" }),
            "",
        )
        .await;
    assert_eq!(a.status, StatusCode::NO_CONTENT, "{}", a.body);
    assert_eq!(w.me(&anna).await["plan"]["status"], "past_due");

    let a = w.post("/api/billing/portal", json!({}), &anna).await;
    assert_eq!(a.status, StatusCode::OK, "{}", a.body);
    assert!(a.json()["url"].as_str().unwrap().ends_with("&portal=1"));
});

with_db!(skip_pays_at_once, async |url: String| {
    let w = ready(&url, &[("ENSYDO_BILLING", "skip")]).await;
    let (bo, _) = w.sign_up("bo@example.com").await;
    let a = w
        .post("/api/billing/checkout", json!({ "price": "month" }), &bo)
        .await;
    assert_eq!(a.status, StatusCode::OK, "{}", a.body);
    assert_eq!(
        a.json()["url"],
        "http://app.test/billing/skipped#price=month"
    );
    assert_eq!(w.me(&bo).await["plan"]["plan"], "month");
});

with_db!(without_billing_there_are_no_plans, async |url: String| {
    let w = ready(&url, &[("ENSYDO_BILLING", "off")]).await;
    let (cy, _) = w.sign_up("cy@example.com").await;
    assert!(w.me(&cy).await.get("plan").is_none());
    for path in [
        "/api/billing/checkout",
        "/api/billing/trial",
        "/api/billing/portal",
    ] {
        let a = w.post(path, json!({ "price": "month" }), &cy).await;
        assert_eq!(
            (a.status, a.body.as_str()),
            (StatusCode::NOT_FOUND, r#"{"error":"no_billing"}"#),
            "{path}"
        );
    }
    let a = w
        .post("/api/billing/sandbox/plan", json!({ "ref": "x.y" }), "")
        .await;
    assert_eq!(a.body, r#"{"error":"no_sandbox"}"#);
});

with_db!(the_trial_starts_once_per_person, async |url: String| {
    let w = ready(&url, &[("ENSYDO_FILES", "off")]).await;
    let (dee, dee_id) = w.sign_up("Dee.Dee+one@gmail.com").await;
    let a = w
        .post(
            "/api/billing/trial",
            json!({ "platform": "nonsense", "entry": 7, "locale": "de" }),
            &dee,
        )
        .await;
    assert_eq!(a.status, StatusCode::OK, "{}", a.body);
    let body = a.json();
    assert_eq!(body["started"], true);
    assert_eq!(body["plan"]["trial"], true);
    assert_eq!(body["plan"]["syncs"], true);
    // The welcome mail, in the app's language.
    let mails = w.mails_to("dee.dee+one@gmail.com", 1).await;
    assert!(!mails[0].is_empty());
    let again = w.post("/api/billing/trial", json!({}), &dee).await.json();
    assert_eq!(
        (again["started"].clone(), again["reason"].clone()),
        (json!(false), json!("has_plan"))
    );
    assert_eq!(again["plan"]["trial"], true);

    // The same person under another address form: used.
    let (other, _) = w.sign_up("deedee@googlemail.com").await;
    let a = w.post("/api/billing/trial", json!({}), &other).await.json();
    assert_eq!(a["reason"], "used");
    assert_eq!(w.me(&other).await["trialOpen"], false);
    let (tmp, _) = w.sign_up("x@mailinator.com").await;
    let a = w.post("/api/billing/trial", json!({}), &tmp).await.json();
    assert_eq!(a["reason"], "throwaway");
    let a = w
        .post("/api/billing/trial", json!({ "locale": "fr" }), &tmp)
        .await;
    assert_eq!(a.status, StatusCode::BAD_REQUEST, "{}", a.body);
    let a = w
        .post("/api/billing/trial", json!({ "locale": null }), &tmp)
        .await;
    assert_eq!(a.status, StatusCode::BAD_REQUEST, "{}", a.body);

    // Before its end, the ending mail; after it and the days kept, the server copy goes.
    let db = w.pool.get().await.unwrap();
    let until: i64 = db
        .query_one(
            &format!(
                "select {} as until from grants g join billing_accounts a on a.id = g.account_id
                 where a.person_id = $1",
                "floor(extract(epoch from g.until) * 1000)::int8"
            ),
            &[&dee_id],
        )
        .await
        .unwrap()
        .get("until");
    drop(db);
    let billing = w.state.config.billing.as_ref().unwrap();
    let swept = trial::sweep_trials(&w.pool, billing, w.sweep_to(), until - 2 * DAY_MS)
        .await
        .unwrap();
    assert_eq!(swept.mails, 1);
    let again = trial::sweep_trials(&w.pool, billing, w.sweep_to(), until - 2 * DAY_MS)
        .await
        .unwrap();
    assert_eq!(again.mails, 0, "each mail once");
    assert_eq!(w.mails_to("dee.dee+one@gmail.com", 2).await.len(), 2);
});

with_db!(the_trial_shows_its_own_storage, async |url: String| {
    let w = ready(
        &url,
        &[("ENSYDO_QUOTA_MB", "9"), ("ENSYDO_TRIAL_FILES_MB", "2")],
    )
    .await;
    let quota = async |cookie: &str| w.me(cookie).await["files"]["quotaBytes"].clone();
    let (dee, _) = w.sign_up("dee@example.com").await;
    w.post("/api/billing/trial", json!({}), &dee).await;
    assert_eq!(quota(&dee).await, 2 << 20);
    let (eve, eve_id) = w.sign_up("eve@example.com").await;
    w.post("/api/billing/trial", json!({}), &eve).await;
    // Free for good while the trial runs: all of it.
    let db = w.pool.get().await.unwrap();
    db.execute(
        "insert into grants (account_id, kind)
         select id, 'free' from billing_accounts where person_id = $1",
        &[&eve_id],
    )
    .await
    .unwrap();
    assert_eq!(quota(&eve).await, 9 << 20);
});

with_db!(a_lapsed_trial_loses_its_server_copy, async |url: String| {
    let w = ready(&url, &[("ENSYDO_FILES", "off")]).await;
    let (eve, eve_id) = w.sign_up("eve@example.com").await;
    let a = w.post("/api/billing/trial", json!({}), &eve).await.json();
    assert_eq!(a["started"], true);
    // A list of hers with a record, and one she shares with someone else.
    let list = random_id();
    let shared = random_id();
    let record = |space: Uuid| PushRecord {
        space_id: space.to_string(),
        id: random_id().to_string(),
        key_id: format!("{space}:1"),
        ciphertext: vec![1, 2, 3],
        base_seq: 0,
        create_only: None,
        trashed: None,
        trashed_anew: None,
    };
    let push = PushRequest {
        push_id: None,
        protocol: None,
        records: vec![record(list), record(shared)],
        purges: vec![],
        delete_spaces: vec![],
    };
    let mut db = w.pool.get().await.unwrap();
    ensydo_server::sync::push(&mut db, eve_id, None, &push, &Default::default(), 100)
        .await
        .unwrap_or_else(|_| panic!("push"));
    let (_, hal_id) = w.sign_up("hal@example.com").await;
    db.execute(
        "insert into space_members (space_id, user_id, role) values ($1, $2, 'editor')",
        &[&shared, &hal_id],
    )
    .await
    .unwrap();
    let count_in = async |db: &deadpool_postgres::Object, space: Uuid| -> i64 {
        db.query_one(
            "select count(*)::int8 as n from records where space_id = $1 and ciphertext is not null",
            &[&space],
        )
        .await
        .unwrap()
        .get("n")
    };
    let count = async |db: &deadpool_postgres::Object| count_in(db, list).await;
    assert_eq!(count(&db).await, 1);

    let billing = w.state.config.billing.as_ref().unwrap();
    let later = now_ms() + 30 * DAY_MS;
    let swept = trial::sweep_trials(&w.pool, billing, w.sweep_to(), later)
        .await
        .unwrap();
    assert_eq!(swept.deleted, 1);
    assert_eq!(count(&db).await, 0);
    assert_eq!(
        count_in(&db, shared).await,
        1,
        "a list someone else is in stays"
    );
    let reset: Option<i64> = db
        .query_one("select reset_seq from spaces where id = $1", &[&list])
        .await
        .unwrap()
        .get("reset_seq");
    assert!(reset.is_some());
    // Done for good.
    let again = trial::sweep_trials(&w.pool, billing, w.sweep_to(), later)
        .await
        .unwrap();
    assert_eq!(again, trial::Swept::default());
});

with_db!(a_plan_chosen_keeps_the_copy, async |url: String| {
    let w = ready(&url, &[("ENSYDO_FILES", "off")]).await;
    let (fay, fay_id) = w.sign_up("fay@example.com").await;
    w.post("/api/billing/trial", json!({}), &fay).await;
    let mut db = w.pool.get().await.unwrap();
    assert!(
        billing::set_free_plan(&mut db, fay_id, None, None)
            .await
            .unwrap()
    );
    let billing = w.state.config.billing.as_ref().unwrap();
    let swept = trial::sweep_trials(&w.pool, billing, w.sweep_to(), now_ms() + 30 * DAY_MS)
        .await
        .unwrap();
    assert_eq!(swept, trial::Swept::default());
    let steps: Vec<String> = db
        .query("select step from trial_steps", &[])
        .await
        .unwrap()
        .iter()
        .map(|r| r.get("step"))
        .collect();
    assert!(steps.contains(&"chosen".to_owned()), "{steps:?}");
});

with_db!(paused_lists_take_no_files, async |url: String| {
    let w = ready(&url, &[]).await;
    let (gil, _) = w.sign_up("gil@example.com").await;
    let path = format!(
        "/api/spaces/{}/files/{}?item={}",
        random_id(),
        random_id(),
        random_id()
    );
    let a = w.call("PUT", &path, None, &gil).await;
    assert_eq!(
        (a.status, a.body.as_str()),
        (StatusCode::PAYMENT_REQUIRED, r#"{"error":"sync_paused"}"#)
    );
});

with_db!(
    changes_to_a_list_that_isn_t_paid_for_wait_on_the_device,
    async |url: String| {
        let w = ready(&url, &[("ENSYDO_FILES", "off")]).await;
        // Ida has a plan, Jon none. Each has a list, where the other edits.
        let (ida, ida_id) = w.sign_up("ida@example.com").await;
        let (jon, jon_id) = w.sign_up("jon@example.com").await;
        let mut db = w.pool.get().await.unwrap();
        assert!(
            billing::set_free_plan(&mut db, ida_id, None, None)
                .await
                .unwrap()
        );
        let (paid, unpaid) = (random_id(), random_id());
        for (list, owner, editor) in [(paid, ida_id, jon_id), (unpaid, jon_id, ida_id)] {
            db.batch_execute(&format!(
                "insert into spaces (id, kind) values ('{list}', 'list');
                 insert into space_members (space_id, user_id, role)
                   values ('{list}', '{owner}', 'owner'), ('{list}', '{editor}', 'editor')"
            ))
            .await
            .unwrap();
        }
        let record = |space: Uuid| {
            let mut ciphertext = vec![ensydo_kernel::record_crypto::RECORD_FORMAT_VERSION];
            ciphertext.extend_from_slice(&[7; 40]);
            PushRecord {
                space_id: space.to_string(),
                id: random_id().to_string(),
                key_id: format!("{space}:1"),
                ciphertext,
                base_seq: 0,
                create_only: None,
                trashed: None,
                trashed_anew: None,
            }
        };
        let push = async |cookie: &str, lists: &[Uuid]| -> PushResponse {
            let body = encode_wire(&PushRequest {
                push_id: None,
                protocol: Some(SYNC_PROTOCOL),
                records: lists.iter().map(|l| record(*l)).collect(),
                purges: vec![],
                delete_spaces: vec![],
            })
            .unwrap();
            let req = Request::builder()
                .method("POST")
                .uri("/api/sync/push")
                .header("host", "app.test")
                .header("x-forwarded-for", "198.18.0.1")
                .header("origin", "http://app.test")
                .header("cookie", cookie)
                .header("content-type", WIRE_TYPE)
                .body(Body::from(body))
                .unwrap();
            let res = w.app.clone().oneshot(req).await.unwrap();
            assert_eq!(res.status(), StatusCode::OK);
            let bytes = res.into_body().collect().await.unwrap().to_bytes();
            decode_wire(&bytes).unwrap()
        };
        // Whoever writes, it's the list's owner whose plan counts; the rest of the push is stored,
        // and what isn't is named, so the app keeps it and says why.
        for cookie in [&ida, &jon] {
            let res = push(cookie, &[unpaid, paid, unpaid]).await;
            assert_eq!(res.paused, Some(vec![unpaid.to_string()]));
            assert_eq!(res.accepted.len(), 1);
            assert_eq!(res.accepted[0].space_id, paid.to_string());
            assert_eq!(push(cookie, &[paid]).await.paused, None);
        }
        // A new list is its maker's.
        let new = random_id();
        assert_eq!(push(&jon, &[new]).await.paused, Some(vec![new.to_string()]));
        assert_eq!(push(&ida, &[new]).await.accepted.len(), 1);
        let stored = db
            .query(
                "select space_id, count(*)::int8 as n from records
                 where space_id = any($1) group by space_id",
                &[&vec![paid, unpaid]],
            )
            .await
            .unwrap();
        let stored: Vec<(Uuid, i64)> = stored.iter().map(|r| (r.get(0), r.get(1))).collect();
        assert_eq!(stored, [(paid, 4)]);
    }
);

fn state(account: Uuid, event: &str, external: &str, status: &str, at: i64) -> SubscriptionState {
    SubscriptionState {
        provider: "test".into(),
        event_id: event.into(),
        event_kind: "test".into(),
        account_id: account,
        external_id: external.into(),
        customer_id: None,
        price_id: "month".into(),
        status: status.into(),
        period_end: Some(at + 30 * DAY_MS),
        cancel_at_period_end: false,
        at,
        replaces: None,
        ends_trial: false,
        payload: Some(json!({ "event": event })),
        voided: false,
    }
}

with_db!(
    reports_apply_once_newest_first_one_live,
    async |url: String| {
        let w = ready(&url, &[("ENSYDO_FILES", "off")]).await;
        let (_, hal) = w.sign_up("hal@example.com").await;
        let mut db = w.pool.get().await.unwrap();
        let account = billing::person_account(&**db, hal).await.unwrap().unwrap();
        let now = now_ms();
        let first = state(account, "e1", "sub-1", "active", now);
        assert_eq!(
            apply_subscription(&mut db, &first).await.unwrap(),
            Applied::Applied
        );
        assert_eq!(
            apply_subscription(&mut db, &first).await.unwrap(),
            Applied::Seen
        );
        // An older state arriving late changes nothing.
        let old = state(account, "e0", "sub-1", "canceled", now - 1000);
        assert_eq!(
            apply_subscription(&mut db, &old).await.unwrap(),
            Applied::Stale
        );
        // A second live one is stored as ended, to be refunded.
        let second = state(account, "e2", "sub-2", "active", now);
        assert_eq!(
            apply_subscription(&mut db, &second).await.unwrap(),
            Applied::Duplicate
        );
        let row = db
            .query_one(
                "select status, refund_due from subscriptions where external_id = 'sub-2'",
                &[],
            )
            .await
            .unwrap();
        assert_eq!(row.get::<_, String>("status"), "canceled");
        assert!(row.get::<_, bool>("refund_due"));
        let nobody = state(random_id(), "e3", "sub-3", "active", now);
        assert_eq!(
            apply_subscription(&mut db, &nobody).await.unwrap(),
            Applied::NoAccount
        );
        // The first payment ends a free plan until a date; a voided one stays ended.
        let plan = billing::plan_of(&**db, hal).await.unwrap();
        assert!(billing::syncs(Some(&plan), now));
        let mut voided = state(account, "e4", "sub-1", "canceled", now + 1);
        voided.voided = true;
        apply_subscription(&mut db, &voided).await.unwrap();
        let back = state(account, "e5", "sub-1", "active", now + 2);
        apply_subscription(&mut db, &back).await.unwrap();
        let status: String = db
            .query_one(
                "select status from subscriptions where external_id = 'sub-1'",
                &[],
            )
            .await
            .unwrap()
            .get("status");
        assert_eq!(status, "canceled");
    }
);

/// A stand-in for Creem's API: the subscriptions it knows, and the calls it got.
#[derive(Default)]
struct CreemMock {
    subs: std::collections::BTreeMap<String, Value>,
    calls: Vec<(String, Value)>,
    /// Refunds answer 500.
    refunds_fail: bool,
    /// Transactions are refunded already.
    refunded: bool,
    /// Cancels answer 500.
    cancels_fail: bool,
    /// Cancels answer only once this is notified.
    cancels_wait: Option<Arc<tokio::sync::Notify>>,
}

type Mock = Arc<std::sync::Mutex<CreemMock>>;

/// Serves the mock on a free local port: its base URL.
async fn creem_mock(mock: Mock) -> String {
    use axum::extract::{Path, Query, State};
    use axum::routing::{get, post};
    use std::collections::BTreeMap;
    fn log(m: &Mock, call: String, body: Value) {
        m.lock().unwrap().calls.push((call, body));
    }
    let app = Router::new()
        .route(
            "/v1/subscriptions",
            get(
                |State(m): State<Mock>,
                 headers: HeaderMap,
                 Query(q): Query<BTreeMap<String, String>>| async move {
                    assert_eq!(headers["x-api-key"], "creem_test_x");
                    let id = q["subscription_id"].clone();
                    log(&m, format!("GET sub {id}"), Value::Null);
                    match m.lock().unwrap().subs.get(&id) {
                        Some(s) => (StatusCode::OK, axum::Json(s.clone())),
                        None => (
                            StatusCode::NOT_FOUND,
                            axum::Json(json!({ "error": "nope" })),
                        ),
                    }
                },
            ),
        )
        .route(
            "/v1/subscriptions/{id}/cancel",
            post(
                |State(m): State<Mock>,
                 Path(id): Path<String>,
                 axum::Json(b): axum::Json<Value>| async move {
                    log(&m, format!("cancel {id}"), b.clone());
                    let wait = m.lock().unwrap().cancels_wait.clone();
                    if let Some(wait) = wait {
                        wait.notified().await;
                    }
                    if m.lock().unwrap().cancels_fail {
                        return (StatusCode::INTERNAL_SERVER_ERROR, axum::Json(json!({})));
                    }
                    let status = if b["mode"] == "immediate" {
                        "canceled"
                    } else {
                        "scheduled_cancel"
                    };
                    if let Some(s) = m.lock().unwrap().subs.get_mut(&id) {
                        s["status"] = json!(status);
                    }
                    (StatusCode::OK, axum::Json(json!({})))
                },
            ),
        )
        .route(
            "/v1/checkouts",
            post(
                |State(m): State<Mock>, axum::Json(b): axum::Json<Value>| async move {
                    log(&m, "checkout".into(), b);
                    axum::Json(json!({ "checkout_url": "https://creem.test/checkout/1" }))
                },
            ),
        )
        .route(
            "/v1/customers/billing",
            post(
                |State(m): State<Mock>, axum::Json(b): axum::Json<Value>| async move {
                    log(&m, "portal".into(), b);
                    axum::Json(json!({ "customer_portal_link": "https://creem.test/portal/1" }))
                },
            ),
        )
        .route(
            "/v1/transactions",
            get(
                |State(m): State<Mock>, Query(q): Query<BTreeMap<String, String>>| async move {
                    log(
                        &m,
                        format!("GET transaction {}", q["transaction_id"]),
                        Value::Null,
                    );
                    let refunded = m.lock().unwrap().refunded;
                    axum::Json(json!({ "status": if refunded { "refunded" } else { "paid" } }))
                },
            ),
        )
        .route(
            "/v1/refunds",
            post(
                |State(m): State<Mock>, axum::Json(b): axum::Json<Value>| async move {
                    log(&m, "refund".into(), b);
                    if m.lock().unwrap().refunds_fail {
                        return (StatusCode::INTERNAL_SERVER_ERROR, axum::Json(json!({})));
                    }
                    (StatusCode::OK, axum::Json(json!({})))
                },
            ),
        )
        .with_state(mock);
    let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
    let addr = listener.local_addr().unwrap();
    tokio::spawn(async move { axum::serve(listener, app).await.unwrap() });
    format!("http://{addr}")
}

const CREEM_SECRET: &str = "creem-webhook-secret";

/// The app on Creem, its API the mock's.
async fn creem_world(url: &str, mock: Mock) -> World {
    let base = creem_mock(mock).await;
    let w = world_with(
        url,
        &[
            ("ENSYDO_BILLING", "creem"),
            ("ENSYDO_CREEM_API_KEY", "creem_test_x"),
            ("ENSYDO_CREEM_WEBHOOK_SECRET", CREEM_SECRET),
            ("ENSYDO_CREEM_PRODUCTS", "month:prod_m,year:prod_y"),
        ],
        &|config| {
            let creem = config.billing.as_mut().unwrap().creem.as_mut().unwrap();
            creem.api_base = base.parse().unwrap();
        },
    );
    w.sign_up("root@example.com").await;
    w
}

impl World {
    /// A Creem webhook, signed with `secret` (none: unsigned).
    async fn creem(&self, body: &str, secret: Option<&str>) -> Answer {
        use hmac::{KeyInit, Mac};
        let mut req = Request::builder()
            .method("POST")
            .uri("/api/billing/creem")
            .header("host", "app.test")
            .header("x-forwarded-for", "198.18.0.1")
            .header("content-type", "application/json");
        if let Some(secret) = secret {
            let mut mac = hmac::Hmac::<sha2::Sha256>::new_from_slice(secret.as_bytes()).unwrap();
            mac.update(body.as_bytes());
            let sig: String = mac
                .finalize()
                .into_bytes()
                .iter()
                .map(|b| format!("{b:02x}"))
                .collect();
            req = req.header("creem-signature", sig);
        }
        let res = self
            .app
            .clone()
            .oneshot(req.body(Body::from(body.to_owned())).unwrap())
            .await
            .unwrap();
        let status = res.status();
        let headers = res.headers().clone();
        let bytes = res.into_body().collect().await.unwrap().to_bytes();
        Answer {
            status,
            headers,
            body: String::from_utf8_lossy(&bytes).into_owned(),
        }
    }

    async fn account_of(&self, user: Uuid) -> Uuid {
        let db = self.pool.get().await.unwrap();
        billing::person_account(&**db, user).await.unwrap().unwrap()
    }

    async fn sub_row(&self, external: &str) -> (String, bool, Option<String>) {
        let db = self.pool.get().await.unwrap();
        let r = db
            .query_one(
                "select status, refund_due, customer_id from subscriptions where external_id = $1",
                &[&external],
            )
            .await
            .unwrap();
        (r.get("status"), r.get("refund_due"), r.get("customer_id"))
    }
}

fn creem_sub(id: &str, account: Uuid, product: &str, status: &str) -> Value {
    let end = jiff::Timestamp::from_millisecond(now_ms() + 20 * DAY_MS).unwrap();
    json!({
        "id": id,
        "status": status,
        "product": { "id": product },
        "customer": { "id": "cust_1" },
        "current_period_end_date": end.to_string(),
        "last_transaction_id": format!("tx_{id}"),
        "metadata": { "account": account.to_string() },
    })
}

with_db!(
    creem_sells_through_its_checkout_and_webhooks,
    async |url: String| {
        let mock = Mock::default();
        let w = creem_world(&url, mock.clone()).await;
        let (ann, ann_id) = w.sign_up("ann@example.com").await;
        let account = w.account_of(ann_id).await;
        assert_eq!(
            w.post("/api/billing/trial", json!({}), &ann).await.json()["started"],
            true
        );

        // The checkout: the account in its metadata, the address, the trial's days left.
        let a = w
            .post("/api/billing/checkout", json!({ "price": "year" }), &ann)
            .await;
        assert_eq!(a.status, StatusCode::OK, "{}", a.body);
        assert_eq!(a.json(), json!({ "url": "https://creem.test/checkout/1" }));
        let (call, body) = mock.lock().unwrap().calls.last().cloned().unwrap();
        assert_eq!(call, "checkout");
        assert_eq!(
            body,
            json!({
                "product_id": "prod_y",
                "request_id": account.to_string(),
                "success_url": "http://app.test/billing/return",
                "metadata": { "account": account.to_string() },
                "customer": { "email": "ann@example.com" },
                "trial_period_days": 14,
            })
        );
        // No subscription yet: no portal.
        let a = w.post("/api/billing/portal", json!({}), &ann).await;
        assert_eq!(
            (a.status, a.body.as_str()),
            (StatusCode::NOT_FOUND, r#"{"error":"no_subscription"}"#)
        );

        // Webhooks: signed, with an ID, about a subscription.
        let event = |id: &str, kind: &str, sub: &str| {
            json!({ "id": id, "eventType": kind, "created_at": 1, "object": { "id": sub } })
                .to_string()
        };
        let paid = event("evt_1", "subscription.paid", "sub_1");
        let a = w.creem(&paid, None).await;
        assert_eq!(
            (a.status, a.body.as_str()),
            (StatusCode::UNAUTHORIZED, r#"{"error":"invalid_signature"}"#)
        );
        let a = w.creem(&paid, Some("wrong")).await;
        assert_eq!(a.status, StatusCode::UNAUTHORIZED);
        let a = w.creem("{nope", Some(CREEM_SECRET)).await;
        assert_eq!(
            (a.status, a.body.as_str()),
            (StatusCode::BAD_REQUEST, r#"{"error":"invalid_body"}"#)
        );
        let a = w
            .creem(r#"{"eventType":"subscription.paid"}"#, Some(CREEM_SECRET))
            .await;
        assert_eq!(a.status, StatusCode::BAD_REQUEST);
        let a = w
            .creem(&event("evt_0", "credits.added", "x"), Some(CREEM_SECRET))
            .await;
        assert_eq!(a.status, StatusCode::NO_CONTENT);

        // Paid: fetched from the API and applied, once.
        mock.lock().unwrap().subs.insert(
            "sub_1".into(),
            creem_sub("sub_1", account, "prod_y", "active"),
        );
        let a = w.creem(&paid, Some(CREEM_SECRET)).await;
        assert_eq!(a.status, StatusCode::NO_CONTENT, "{}", a.body);
        assert_eq!(
            w.sub_row("sub_1").await,
            ("active".into(), false, Some("cust_1".into()))
        );
        let plan = &w.me(&ann).await["plan"];
        assert_eq!(
            (&plan["plan"], &plan["store"]),
            (&json!("year"), &json!("web")),
            "{plan}"
        );
        let a = w.creem(&paid, Some(CREEM_SECRET)).await;
        assert_eq!(a.status, StatusCode::NO_CONTENT);
        let a = w
            .post("/api/billing/checkout", json!({ "price": "month" }), &ann)
            .await;
        assert_eq!(a.status, StatusCode::CONFLICT);

        // The portal: its customer's.
        let a = w.post("/api/billing/portal", json!({}), &ann).await;
        assert_eq!(a.json(), json!({ "url": "https://creem.test/portal/1" }));
        assert_eq!(
            mock.lock().unwrap().calls.last().cloned().unwrap(),
            ("portal".into(), json!({ "customer_id": "cust_1" }))
        );

        // A product the config doesn't know: 500, Creem tries again.
        mock.lock().unwrap().subs.insert(
            "sub_x".into(),
            creem_sub("sub_x", account, "prod_x", "active"),
        );
        let a = w
            .creem(
                &event("evt_2", "subscription.paid", "sub_x"),
                Some(CREEM_SECRET),
            )
            .await;
        assert_eq!(
            (a.status, a.body.as_str()),
            (
                StatusCode::INTERNAL_SERVER_ERROR,
                r#"{"error":"unknown_product"}"#
            )
        );
        // One Creem doesn't know: nothing to do.
        let a = w
            .creem(
                &event("evt_3", "subscription.paid", "sub_gone"),
                Some(CREEM_SECRET),
            )
            .await;
        assert_eq!(a.status, StatusCode::NO_CONTENT);

        // A dispute: it ends now, and Creem stops charging.
        let dispute = json!({ "id": "evt_4", "eventType": "dispute.created", "created_at": 1,
                          "object": { "subscription": "sub_1" } })
        .to_string();
        let a = w.creem(&dispute, Some(CREEM_SECRET)).await;
        assert_eq!(a.status, StatusCode::NO_CONTENT, "{}", a.body);
        assert_eq!(w.sub_row("sub_1").await.0, "canceled");
        assert!(
            mock.lock()
                .unwrap()
                .calls
                .contains(&("cancel sub_1".into(), json!({ "mode": "scheduled" })))
        );
    }
);

with_db!(
    creem_refunds_a_second_plan_and_rechecks_daily,
    async |url: String| {
        use ensydo_server::billing_providers::{
            recheck_subscriptions, still_billing, stop_billing,
        };
        let mock = Mock::default();
        let w = creem_world(&url, mock.clone()).await;
        let (_, bea_id) = w.sign_up("bea@example.com").await;
        let account = w.account_of(bea_id).await;
        {
            let mut m = mock.lock().unwrap();
            m.subs.insert(
                "sub_a".into(),
                creem_sub("sub_a", account, "prod_y", "active"),
            );
            m.subs.insert(
                "sub_b".into(),
                creem_sub("sub_b", account, "prod_m", "active"),
            );
        }
        let event = |id: &str, sub: &str| {
            json!({ "id": id, "eventType": "subscription.active", "created_at": 1, "object": { "id": sub } })
            .to_string()
        };
        assert_eq!(
            w.creem(&event("e1", "sub_a"), Some(CREEM_SECRET))
                .await
                .status,
            StatusCode::NO_CONTENT
        );
        // A raced second one: refunded and ended at once.
        assert_eq!(
            w.creem(&event("e2", "sub_b"), Some(CREEM_SECRET))
                .await
                .status,
            StatusCode::NO_CONTENT
        );
        let calls: Vec<String> = mock
            .lock()
            .unwrap()
            .calls
            .iter()
            .map(|c| c.0.clone())
            .collect();
        assert!(
            calls.contains(&"GET transaction tx_sub_b".to_owned()),
            "{calls:?}"
        );
        assert!(calls.contains(&"refund".to_owned()), "{calls:?}");
        assert!(calls.contains(&"cancel sub_b".to_owned()), "{calls:?}");
        assert!(!w.sub_row("sub_b").await.1, "refunded once");
        assert_eq!(w.sub_row("sub_a").await.0, "active");

        // The daily re-check: a lost webhook (cancelled at Creem) can't keep the plan on.
        mock.lock().unwrap().subs.get_mut("sub_a").unwrap()["status"] = json!("canceled");
        let providers = &w.state.providers;
        let none = recheck_subscriptions(&w.pool, providers).await.unwrap();
        assert_eq!(
            (none.checked, none.failed),
            (0, 0),
            "checked less than 20 hours ago"
        );
        w.pool
            .get()
            .await
            .unwrap()
            .execute(
                "update subscriptions set updated_at = now() - interval '21 hours'",
                &[],
            )
            .await
            .unwrap();
        let done = recheck_subscriptions(&w.pool, providers).await.unwrap();
        assert_eq!((done.checked, done.failed), (1, 0));
        assert_eq!(w.sub_row("sub_a").await.0, "canceled");

        // Deleting an account stops what still bills.
        let (_, cy_id) = w.sign_up("cy@example.com").await;
        let cy = w.account_of(cy_id).await;
        mock.lock()
            .unwrap()
            .subs
            .insert("sub_c".into(), creem_sub("sub_c", cy, "prod_y", "active"));
        w.creem(&event("e3", "sub_c"), Some(CREEM_SECRET)).await;
        let db = w.pool.get().await.unwrap();
        let live = still_billing(&**db, cy_id).await.unwrap();
        assert_eq!(live.len(), 1);
        assert!(stop_billing(providers, &live).await);
        assert_eq!(
            mock.lock().unwrap().subs["sub_c"]["status"],
            "scheduled_cancel"
        );
        // Without Creem set up here, nothing can stop it: no deletion.
        let none = Providers::default();
        assert!(!stop_billing(&none, &live).await);
    }
);

with_db!(
    creem_purchases_stay_with_their_account,
    async |url: String| {
        let mock = Mock::default();
        let w = creem_world(&url, mock.clone()).await;
        let (_, dee_id) = w.sign_up("dee@example.com").await;
        let (_, eli_id) = w.sign_up("eli@example.com").await;
        let dee = w.account_of(dee_id).await;
        let eli = w.account_of(eli_id).await;
        let event = |id: &str, sub: &str| {
            json!({ "id": id, "eventType": "subscription.active", "created_at": 1, "object": { "id": sub } })
            .to_string()
        };
        let count = async |external: &str| -> i64 {
            w.pool
                .get()
                .await
                .unwrap()
                .query_one(
                    "select count(*)::int8 as n from subscriptions where external_id = $1",
                    &[&external],
                )
                .await
                .unwrap()
                .get("n")
        };

        // No account of ours in it (or not a UUID): acknowledged, nothing applied.
        let mut none = creem_sub("sub_n", dee, "prod_y", "active");
        none["metadata"] = json!({});
        let mut odd = creem_sub("sub_o", dee, "prod_y", "active");
        odd["metadata"] = json!({ "account": "not-a-uuid" });
        mock.lock().unwrap().subs.insert("sub_n".into(), none);
        mock.lock().unwrap().subs.insert("sub_o".into(), odd);
        assert_eq!(
            w.creem(&event("n1", "sub_n"), Some(CREEM_SECRET))
                .await
                .status,
            StatusCode::NO_CONTENT
        );
        assert_eq!(
            w.creem(&event("o1", "sub_o"), Some(CREEM_SECRET))
                .await
                .status,
            StatusCode::NO_CONTENT
        );
        assert_eq!((count("sub_n").await, count("sub_o").await), (0, 0));

        // Dee's; later reported for Eli: a purchase is never moved.
        mock.lock()
            .unwrap()
            .subs
            .insert("sub_d".into(), creem_sub("sub_d", dee, "prod_y", "active"));
        w.creem(&event("d1", "sub_d"), Some(CREEM_SECRET)).await;
        mock.lock().unwrap().subs.get_mut("sub_d").unwrap()["metadata"] =
            json!({ "account": eli.to_string() });
        assert_eq!(
            w.creem(&event("d2", "sub_d"), Some(CREEM_SECRET))
                .await
                .status,
            StatusCode::NO_CONTENT
        );
        let owner: Uuid = w
            .pool
            .get()
            .await
            .unwrap()
            .query_one(
                "select account_id from subscriptions where external_id = 'sub_d'",
                &[],
            )
            .await
            .unwrap()
            .get("account_id");
        assert_eq!(owner, dee);
        // Without an account in it, the one it continues: still Dee's, applied.
        mock.lock().unwrap().subs.get_mut("sub_d").unwrap()["metadata"] = json!(null);
        mock.lock().unwrap().subs.get_mut("sub_d").unwrap()["status"] = json!("past_due");
        w.creem(&event("d3", "sub_d"), Some(CREEM_SECRET)).await;
        assert_eq!(w.sub_row("sub_d").await.0, "past_due");

        // Eli's raced second plan: a refund that fails is due again (the re-check tries later); one
        // refunded already isn't refunded twice.
        {
            let mut m = mock.lock().unwrap();
            m.subs.insert(
                "sub_e1".into(),
                creem_sub("sub_e1", eli, "prod_y", "active"),
            );
            m.subs.insert(
                "sub_e2".into(),
                creem_sub("sub_e2", eli, "prod_m", "active"),
            );
            m.refunds_fail = true;
        }
        w.creem(&event("e1", "sub_e1"), Some(CREEM_SECRET)).await;
        let a = w.creem(&event("e2", "sub_e2"), Some(CREEM_SECRET)).await;
        assert_eq!(
            a.status,
            StatusCode::INTERNAL_SERVER_ERROR,
            "Creem tries again"
        );
        assert!(w.sub_row("sub_e2").await.1, "the refund is due again");
        {
            let mut m = mock.lock().unwrap();
            m.refunds_fail = false;
            m.refunded = true;
            m.calls.clear();
        }
        let a = w.creem(&event("e2", "sub_e2"), Some(CREEM_SECRET)).await;
        assert_eq!(a.status, StatusCode::NO_CONTENT, "{}", a.body);
        assert!(!w.sub_row("sub_e2").await.1);
        let calls: Vec<String> = mock
            .lock()
            .unwrap()
            .calls
            .iter()
            .map(|c| c.0.clone())
            .collect();
        assert!(!calls.contains(&"refund".to_owned()), "{calls:?}");
        assert!(calls.contains(&"cancel sub_e2".to_owned()), "{calls:?}");
    }
);

with_db!(
    deleting_an_account_stops_its_subscription_first,
    async |url: String| {
        let mock = Mock::default();
        let w = creem_world(&url, mock.clone()).await;
        let (ann, ann_id) = w.sign_up("ann@example.com").await;
        let account = w.account_of(ann_id).await;
        mock.lock().unwrap().subs.insert(
            "sub_d".into(),
            creem_sub("sub_d", account, "prod_m", "active"),
        );
        let paid =
            json!({ "id": "evt_d", "eventType": "subscription.paid", "object": { "id": "sub_d" } });
        assert_eq!(
            w.creem(&paid.to_string(), Some(CREEM_SECRET)).await.status,
            StatusCode::NO_CONTENT
        );
        let delete = json!({ "password": PASSWORD, "lists": [] });

        // Creem can't be reached: refused, nothing deleted.
        mock.lock().unwrap().cancels_fail = true;
        let a = w.post("/api/me/delete", delete.clone(), &ann).await;
        assert_eq!(
            (a.status, a.body.as_str()),
            (StatusCode::CONFLICT, r#"{"error":"billing_unreachable"}"#)
        );
        assert_eq!(w.me(&ann).await["plan"]["syncs"], true);

        // Stopped at the period's end at Creem, then the account goes. The server's one
        // connection isn't held while Creem takes its time: others are served.
        let (bob, _) = w.sign_up("bob@example.com").await;
        let release = Arc::new(tokio::sync::Notify::new());
        let asked = {
            let mut m = mock.lock().unwrap();
            m.cancels_fail = false;
            m.cancels_wait = Some(release.clone());
            m.calls.len()
        };
        let (a, meanwhile) = tokio::join!(w.post("/api/me/delete", delete, &ann), async {
            let call = async {
                while mock.lock().unwrap().calls.len() == asked {
                    tokio::time::sleep(Duration::from_millis(10)).await;
                }
            };
            tokio::time::timeout(Duration::from_secs(10), call)
                .await
                .expect("Creem is asked");
            let bob = tokio::time::timeout(Duration::from_secs(5), w.me(&bob)).await;
            release.notify_one();
            bob
        });
        assert!(meanwhile.is_ok(), "nobody was served while Creem answered");
        assert!(a.status.is_success(), "{} {}", a.status, a.body);
        let cancels: Vec<_> = mock
            .lock()
            .unwrap()
            .calls
            .iter()
            .filter(|(call, _)| call == "cancel sub_d")
            .map(|(_, body)| body.clone())
            .collect();
        assert_eq!(cancels.last(), Some(&json!({ "mode": "scheduled" })));
        let left: i64 = w
            .pool
            .get()
            .await
            .unwrap()
            .query_one("select count(*) from users where id = $1", &[&ann_id])
            .await
            .unwrap()
            .get(0);
        assert_eq!(left, 0);
    }
);
/// Google as Play's provider uses it: the Play Developer API holding purchases by token, its
/// token endpoint and its OIDC keys (`FakePlay`).
#[derive(Default)]
struct PlayMock {
    purchases: std::collections::BTreeMap<String, Value>,
    /// (method, path after `purchases/`, body)
    calls: Vec<(String, String, Value)>,
    /// A wrong package name: Google knows no such app.
    no_app: bool,
}

type Play = Arc<std::sync::Mutex<PlayMock>>;

const PLAY_PACKAGE: &str = "com.ensydo.app";
const PUSH_AUDIENCE: &str = "https://app.test/api/billing/google";
const PUSH_ACCOUNT: &str = "play-rtdn@example-project.iam.gserviceaccount.com";

/// Google's OIDC signing key (also the service account's: the mock's token endpoint takes any),
/// and a stranger's.
fn google_key() -> &'static rsa::PrivateKey {
    static KEY: std::sync::OnceLock<rsa::PrivateKey> = std::sync::OnceLock::new();
    KEY.get_or_init(|| rsa::PrivateKey::new(&mut getrandom::SysRng, 2048).unwrap())
}

fn stranger_key() -> &'static rsa::PrivateKey {
    static KEY: std::sync::OnceLock<rsa::PrivateKey> = std::sync::OnceLock::new();
    KEY.get_or_init(|| rsa::PrivateKey::new(&mut getrandom::SysRng, 2048).unwrap())
}

fn b64url(bytes: &[u8]) -> String {
    use base64ct::Encoding;
    base64ct::Base64UrlUnpadded::encode_string(bytes)
}

/// A push subscription's OIDC token, these claims over the right ones (`oidcToken`).
fn oidc_token(over: &Value, key: &rsa::PrivateKey) -> String {
    use rsa::signature::{SignatureEncoding, Signer};
    let now = now_ms() / 1000;
    let mut claims = json!({
        "iss": "https://accounts.google.com",
        "aud": PUSH_AUDIENCE,
        "email": PUSH_ACCOUNT,
        "email_verified": true,
        "sub": "1234567890",
        "iat": now,
        "exp": now + 3600,
    });
    for (k, v) in over.as_object().unwrap() {
        claims[k] = v.clone();
    }
    let head = b64url(
        json!({ "alg": "RS256", "kid": "k1", "typ": "JWT" })
            .to_string()
            .as_bytes(),
    );
    let body = b64url(claims.to_string().as_bytes());
    let signed = format!("{head}.{body}");
    let sig = rsa::pkcs1v15::SigningKey::<sha2::Sha256>::new(key.clone()).sign(signed.as_bytes());
    format!("{signed}.{}", b64url(&sig.to_vec()))
}

/// purchases.subscriptionsv2.get (`playSubscription`).
fn play_sub(account: Option<Uuid>, base_plan: &str, renews: bool) -> Value {
    let expiry = jiff::Timestamp::from_millisecond(now_ms() + 30 * DAY_MS).unwrap();
    let mut s = json!({
        "kind": "androidpublisher#subscriptionPurchaseV2",
        "regionCode": "DE",
        "subscriptionState": "SUBSCRIPTION_STATE_ACTIVE",
        "acknowledgementState": "ACKNOWLEDGEMENT_STATE_PENDING",
        "lineItems": [{
            "productId": "ensydo_sync",
            "expiryTime": expiry.to_string(),
            "autoRenewingPlan": { "autoRenewEnabled": renews },
            "offerDetails": { "basePlanId": base_plan, "offerTags": [] },
        }],
        "testPurchase": {},
    });
    if let Some(account) = account {
        s["externalAccountIdentifiers"] =
            json!({ "obfuscatedExternalAccountId": account.to_string() });
    }
    s
}

/// A Pub/Sub push carrying a developer notification (`playPush`).
fn play_push(note: Value) -> Value {
    use base64ct::Encoding;
    let mut body = json!({ "version": "1.0", "packageName": PLAY_PACKAGE, "eventTimeMillis": "1" });
    let Value::Object(note) = note else {
        panic!("a notification is an object")
    };
    for (k, v) in note {
        body[k] = v;
    }
    json!({
        "message": {
            "attributes": {},
            "data": base64ct::Base64::encode_string(body.to_string().as_bytes()),
            "messageId": new_token(),
        },
        "subscription": "projects/example-project/subscriptions/play-rtdn",
    })
}

fn bought(token: &str, kind: u8) -> Value {
    play_push(
        json!({ "subscriptionNotification": { "notificationType": kind, "purchaseToken": token } }),
    )
}

/// Serves Google's stand-in on a free local port: where each of its endpoints is.
async fn play_mock(mock: Play) -> PlayEndpoints {
    use axum::extract::{Path, State};
    use axum::routing::{get, post};
    use rsa::traits::PublicKeyParts;
    let public = google_key().to_public_key();
    let jwks = json!({ "keys": [{
        "kid": "k1", "kty": "RSA", "alg": "RS256", "use": "sig",
        "n": b64url(&public.n().to_be_bytes()),
        "e": b64url(&public.e().to_be_bytes()),
    }]});
    let api = async |State(m): State<Play>,
                     method: http::Method,
                     headers: HeaderMap,
                     Path((package, path)): Path<(String, String)>,
                     body: axum::body::Bytes| {
        assert_eq!(headers["authorization"], "Bearer play-token");
        assert_eq!(package, PLAY_PACKAGE);
        let body: Value = serde_json::from_slice(&body).unwrap_or(Value::Null);
        let mut m = m.lock().unwrap();
        m.calls.push((method.to_string(), path.clone(), body));
        let answer = |status: u16, v: Value| {
            (StatusCode::from_u16(status).unwrap(), axum::Json(v)).into_response()
        };
        if m.no_app {
            return answer(
                404,
                json!({ "error": { "code": 404, "errors": [{ "reason": "applicationNotFound" }] } }),
            );
        }
        if let Some(rest) = path.strip_prefix("subscriptionsv2/tokens/") {
            let (token, action) = rest
                .split_once(':')
                .map_or((rest, None), |(t, a)| (t, Some(a)));
            let Some(p) = m.purchases.get_mut(token) else {
                return answer(
                    410,
                    json!({ "error": { "code": 410, "errors": [{ "reason": "purchaseTokenNoLongerValid" }] } }),
                );
            };
            return match action {
                Some("revoke") => {
                    p["subscriptionState"] = json!("SUBSCRIPTION_STATE_EXPIRED");
                    answer(200, json!({}))
                }
                Some("cancel") => {
                    p["subscriptionState"] = json!("SUBSCRIPTION_STATE_CANCELED");
                    answer(200, json!({}))
                }
                _ => answer(200, p.clone()),
            };
        }
        if let Some(token) = path
            .strip_prefix("subscriptions/ensydo_sync/tokens/")
            .and_then(|t| t.strip_suffix(":acknowledge"))
        {
            m.purchases.get_mut(token).unwrap()["acknowledgementState"] =
                json!("ACKNOWLEDGEMENT_STATE_ACKNOWLEDGED");
            return StatusCode::NO_CONTENT.into_response();
        }
        answer(400, json!({ "error": { "code": 400 } }))
    };
    use axum::response::IntoResponse;
    let app = Router::new()
        .route(
            "/token",
            post(async || {
                axum::Json(json!({ "access_token": "play-token", "expires_in": 3599, "token_type": "Bearer" }))
            }),
        )
        .route(
            "/certs",
            get(async move || ([("cache-control", "public, max-age=3600")], axum::Json(jwks))),
        )
        .route(
            "/applications/{package}/purchases/{*path}",
            get(api).post(api),
        )
        .with_state(mock);
    let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
    let addr = listener.local_addr().unwrap();
    tokio::spawn(async move { axum::serve(listener, app).await.unwrap() });
    PlayEndpoints {
        api: format!("http://{addr}/applications/"),
        certs: format!("http://{addr}/certs"),
        token: format!("http://{addr}/token"),
    }
}

/// The app on Creem and Play, their APIs the mocks'.
async fn play_world(url: &str, creem: Mock, play: Play) -> World {
    use ensydo_server::config::{PlayConfig, PlayPush, PriceId, ServiceCredentials, StoreProduct};
    use rsa::pkcs8::{EncodePrivateKey, LineEnding};
    let base = creem_mock(creem).await;
    let endpoints = play_mock(play).await;
    let pem = google_key()
        .to_pkcs8_pem(LineEnding::LF)
        .unwrap()
        .to_string();
    let w = world_on(
        url,
        &[
            ("ENSYDO_BILLING", "creem"),
            ("ENSYDO_CREEM_API_KEY", "creem_test_x"),
            ("ENSYDO_CREEM_WEBHOOK_SECRET", CREEM_SECRET),
            ("ENSYDO_CREEM_PRODUCTS", "month:prod_m,year:prod_y"),
        ],
        &|config| {
            let billing = config.billing.as_mut().unwrap();
            billing.creem.as_mut().unwrap().api_base = base.parse().unwrap();
            let product = |plan: &str| StoreProduct {
                product: "ensydo_sync".into(),
                plan: Some(plan.into()),
            };
            billing.play = Some(PlayConfig {
                package_name: PLAY_PACKAGE.into(),
                credentials: ServiceCredentials {
                    client_email: "play@example-project.iam.gserviceaccount.com".into(),
                    private_key: pem.clone(),
                },
                products: [
                    (PriceId::Month, product("monthly")),
                    (PriceId::Year, product("yearly")),
                ]
                .into(),
                push: PlayPush {
                    audience: PUSH_AUDIENCE.into(),
                    service_account: PUSH_ACCOUNT.into(),
                },
            });
        },
        Some(endpoints),
    );
    w.sign_up("root@example.com").await;
    w
}

impl World {
    /// A Pub/Sub push to /api/billing/google, with this OIDC token (none: no header).
    async fn google(&self, body: &Value, token: Option<&str>) -> Answer {
        let mut req = Request::builder()
            .method("POST")
            .uri("/api/billing/google")
            .header("host", "app.test")
            .header("x-forwarded-for", "198.18.0.1")
            .header("content-type", "application/json");
        if let Some(token) = token {
            req = req.header("authorization", format!("Bearer {token}"));
        }
        let res = self
            .app
            .clone()
            .oneshot(req.body(Body::from(body.to_string())).unwrap())
            .await
            .unwrap();
        let status = res.status();
        let headers = res.headers().clone();
        let bytes = res.into_body().collect().await.unwrap().to_bytes();
        Answer {
            status,
            headers,
            body: String::from_utf8_lossy(&bytes).into_owned(),
        }
    }

    /// A push signed as Google's for our push account.
    async fn pushed(&self, body: &Value) -> Answer {
        self.google(body, Some(&oidc_token(&json!({}), google_key())))
            .await
    }

    async fn verify(&self, cookie: &str, token: &str, product: &str) -> Answer {
        self.post(
            "/api/billing/verify",
            json!({ "provider": "google_play", "token": token, "product": product }),
            cookie,
        )
        .await
    }

    /// (provider, external ID, status, refund due) of an account's subscriptions, oldest first.
    async fn subs_of(&self, account: Uuid) -> Vec<(String, String, String, bool)> {
        let db = self.pool.get().await.unwrap();
        db.query(
            "select provider, external_id, status, refund_due from subscriptions
             where account_id = $1 order by created_at",
            &[&account],
        )
        .await
        .unwrap()
        .iter()
        .map(|r| (r.get(0), r.get(1), r.get(2), r.get(3)))
        .collect()
    }
}

fn acknowledged(play: &Play, token: &str) -> bool {
    play.lock().unwrap().purchases[token]["acknowledgementState"]
        == "ACKNOWLEDGEMENT_STATE_ACKNOWLEDGED"
}

fn play_calls(play: &Play, suffix: &str) -> usize {
    play.lock()
        .unwrap()
        .calls
        .iter()
        .filter(|(_, path, _)| path.ends_with(suffix))
        .count()
}

with_db!(play_purchases_are_verified_at_once, async |url: String| {
    let (creem, play) = (Mock::default(), Play::default());
    let w = play_world(&url, creem.clone(), play.clone()).await;
    let (ann, ann_id) = w.sign_up("ann@example.com").await;
    let (bob, bob_id) = w.sign_up("bob@example.com").await;
    let account = w.account_of(ann_id).await;
    let bob_account = w.account_of(bob_id).await;
    assert_eq!(
        w.me(&ann).await["billingAccount"],
        json!(account.to_string())
    );

    // The plan at once, the purchase acknowledged, once.
    let token = format!("tok-{}", new_token());
    play.lock()
        .unwrap()
        .purchases
        .insert(token.clone(), play_sub(Some(account), "yearly", true));
    let a = w.verify(&ann, &token, "ensydo_sync").await;
    assert_eq!(a.status, StatusCode::OK, "{}", a.body);
    assert_eq!(
        (&a.json()["plan"]["plan"], &a.json()["plan"]["syncs"]),
        (&json!("year"), &json!(true))
    );
    assert!(acknowledged(&play, &token));
    assert_eq!(
        w.verify(&ann, &token, "ensydo_sync").await.status,
        StatusCode::OK
    );
    assert_eq!(play_calls(&play, ":acknowledge"), 1);

    // Another account's, another product, a token Play doesn't know, a base plan not ours.
    let a = w.verify(&bob, &token, "ensydo_sync").await;
    assert_eq!(
        (a.status, a.body.as_str()),
        (StatusCode::FORBIDDEN, r#"{"error":"wrong_account"}"#)
    );
    let a = w.verify(&ann, &token, "another_product").await;
    assert_eq!(
        (a.status, a.body.as_str()),
        (StatusCode::BAD_REQUEST, r#"{"error":"unknown_purchase"}"#)
    );
    let a = w.verify(&ann, "tok-unknown", "ensydo_sync").await;
    assert_eq!(
        (a.status, a.body.as_str()),
        (StatusCode::BAD_REQUEST, r#"{"error":"unknown_purchase"}"#)
    );
    let weekly = format!("tok-{}", new_token());
    play.lock()
        .unwrap()
        .purchases
        .insert(weekly.clone(), play_sub(Some(account), "weekly", true));
    let a = w.verify(&ann, &weekly, "ensydo_sync").await;
    assert_eq!(
        (a.status, a.body.as_str()),
        (StatusCode::BAD_REQUEST, r#"{"error":"unknown_product"}"#)
    );
    // Moved to bob's account by hand: still ann's.
    play.lock().unwrap().purchases.get_mut(&token).unwrap()["externalAccountIdentifiers"] =
        json!({ "obfuscatedExternalAccountId": bob_account.to_string() });
    let a = w.verify(&bob, &token, "ensydo_sync").await;
    assert_eq!(
        (a.status, a.body.as_str()),
        (StatusCode::CONFLICT, r#"{"error":"claimed"}"#)
    );
    assert_eq!(w.me(&bob).await["plan"], Value::Null);

    // Bought while a Creem plan is billed: revoked with a full refund, never acknowledged.
    let (cat, cat_id) = w.sign_up("cat@example.com").await;
    let cat_account = w.account_of(cat_id).await;
    creem.lock().unwrap().subs.insert(
        "sub_c".into(),
        creem_sub("sub_c", cat_account, "prod_m", "active"),
    );
    let paid =
        json!({ "id": "evt_c", "eventType": "subscription.paid", "object": { "id": "sub_c" } });
    assert_eq!(
        w.creem(&paid.to_string(), Some(CREEM_SECRET)).await.status,
        StatusCode::NO_CONTENT
    );
    let second = format!("tok-{}", new_token());
    play.lock()
        .unwrap()
        .purchases
        .insert(second.clone(), play_sub(Some(cat_account), "monthly", true));
    let a = w.verify(&cat, &second, "ensydo_sync").await;
    assert_eq!(
        (a.status, a.body.as_str()),
        (StatusCode::CONFLICT, r#"{"error":"already_subscribed"}"#)
    );
    let revokes: Vec<Value> = play
        .lock()
        .unwrap()
        .calls
        .iter()
        .filter(|(_, p, _)| p.ends_with(":revoke"))
        .map(|(_, _, b)| b.clone())
        .collect();
    assert_eq!(
        revokes,
        [json!({ "revocationContext": { "fullRefund": {} } })]
    );
    assert!(!acknowledged(&play, &second));
    assert_eq!(
        w.subs_of(cat_account).await,
        [
            ("creem".into(), "sub_c".into(), "active".into(), false),
            (
                "google_play".into(),
                second.clone(),
                "canceled".into(),
                false
            ),
        ]
    );

    // Bought in our trial with Play's free-trial offer: billed from the trial's end.
    let (dan, dan_id) = w.sign_up("dan@example.com").await;
    let dan_account = w.account_of(dan_id).await;
    assert_eq!(
        w.post("/api/billing/trial", json!({}), &dan).await.json()["started"],
        true
    );
    let until = w.me(&dan).await["plan"]["until"]
        .as_str()
        .unwrap()
        .to_owned();
    let trial = format!("tok-{}", new_token());
    let mut p = play_sub(Some(dan_account), "yearly", true);
    p["lineItems"][0]["offerPhase"] = json!({ "freeTrial": {} });
    p["lineItems"][0]["offerDetails"] =
        json!({ "basePlanId": "yearly", "offerId": "trial-14d", "offerTags": ["trial-14d"] });
    p["lineItems"][0]["expiryTime"] = json!(until);
    play.lock().unwrap().purchases.insert(trial.clone(), p);
    assert_eq!(
        w.verify(&dan, &trial, "ensydo_sync").await.status,
        StatusCode::OK
    );
    let plan = w.me(&dan).await["plan"].clone();
    assert_eq!(
        (
            &plan["plan"],
            &plan["syncs"],
            &plan["store"],
            &plan["trialUntil"]
        ),
        (
            &json!("year"),
            &json!(true),
            &json!("google_play"),
            &json!(until)
        ),
        "{plan}"
    );
    assert!(acknowledged(&play, &trial));

    // Play sells the base plan at once during our trial: our trial ends now.
    let (eve, eve_id) = w.sign_up("eve@example.com").await;
    let eve_account = w.account_of(eve_id).await;
    assert_eq!(
        w.post("/api/billing/trial", json!({}), &eve).await.json()["started"],
        true
    );
    let base = format!("tok-{}", new_token());
    let mut p = play_sub(Some(eve_account), "monthly", true);
    p["lineItems"][0]["offerPhase"] = json!({ "basePrice": {} });
    play.lock().unwrap().purchases.insert(base.clone(), p);
    assert_eq!(
        w.verify(&eve, &base, "ensydo_sync").await.status,
        StatusCode::OK
    );
    let plan = w.me(&eve).await["plan"].clone();
    assert_eq!(
        (&plan["plan"], &plan["store"], plan.get("trialUntil")),
        (&json!("month"), &json!("google_play"), None),
        "{plan}"
    );
});

with_db!(
    play_notifications_are_signed_and_applied,
    async |url: String| {
        let play = Play::default();
        let w = play_world(&url, Mock::default(), play.clone()).await;
        let (ann, ann_id) = w.sign_up("ann@example.com").await;
        let account = w.account_of(ann_id).await;
        let token = format!("tok-{}", new_token());
        play.lock()
            .unwrap()
            .purchases
            .insert(token.clone(), play_sub(Some(account), "monthly", true));
        let body = bought(&token, 4);

        // Only Google's token of our push account, for us, in its time.
        let now = now_ms() / 1000;
        assert_eq!(w.google(&body, None).await.status, StatusCode::UNAUTHORIZED);
        for (over, key) in [
            (json!({}), stranger_key()),
            (json!({ "aud": "https://evil.test" }), google_key()),
            (json!({ "email": "someone@evil.test" }), google_key()),
            (json!({ "email_verified": false }), google_key()),
            (json!({ "iss": "https://evil.test" }), google_key()),
            (json!({ "exp": now - 600 }), google_key()),
        ] {
            let a = w.google(&body, Some(&oidc_token(&over, key))).await;
            assert_eq!(
                (a.status, a.body.as_str()),
                (StatusCode::UNAUTHORIZED, r#"{"error":"unauthenticated"}"#),
                "{over}"
            );
        }
        assert!(play.lock().unwrap().calls.is_empty());

        // Counted once.
        assert_eq!(w.pushed(&body).await.status, StatusCode::NO_CONTENT);
        assert_eq!(w.pushed(&body).await.status, StatusCode::NO_CONTENT);
        assert_eq!(w.me(&ann).await["plan"]["syncs"], true);
        let id = body["message"]["messageId"].as_str().unwrap().to_owned();
        let db = w.pool.get().await.unwrap();
        let events: i64 = db
            .query_one(
                "select count(*) from billing_events where event_id = $1",
                &[&id],
            )
            .await
            .unwrap()
            .get(0);
        assert_eq!(events, 1);
        let kind: String = db
            .query_one(
                "select kind from billing_events where event_id = $1",
                &[&id],
            )
            .await
            .unwrap()
            .get(0);
        assert_eq!(kind, "play.purchased");
        drop(db);
        assert!(acknowledged(&play, &token));

        // Cancelled in Play, then a late RENEWED: both fetch Play's state.
        {
            let mut m = play.lock().unwrap();
            let p = m.purchases.get_mut(&token).unwrap();
            p["subscriptionState"] = json!("SUBSCRIPTION_STATE_CANCELED");
            p["lineItems"][0]["autoRenewingPlan"]["autoRenewEnabled"] = json!(false);
        }
        w.pushed(&bought(&token, 3)).await;
        w.pushed(&bought(&token, 2)).await;
        let plan = w.me(&ann).await["plan"].clone();
        assert_eq!(
            (&plan["ends"], &plan["syncs"]),
            (&json!(true), &json!(true)),
            "{plan}"
        );
        let state = |s: &str| {
            play.lock().unwrap().purchases.get_mut(&token).unwrap()["subscriptionState"] = json!(s);
        };
        state("SUBSCRIPTION_STATE_IN_GRACE_PERIOD");
        w.pushed(&bought(&token, 6)).await;
        let plan = w.me(&ann).await["plan"].clone();
        assert_eq!(
            (&plan["status"], &plan["syncs"]),
            (&json!("past_due"), &json!(true)),
            "{plan}"
        );
        state("SUBSCRIPTION_STATE_ON_HOLD");
        w.pushed(&bought(&token, 5)).await;
        assert_eq!(w.me(&ann).await["plan"]["syncs"], false);

        // An upgrade: a new token linked to the old one, one subscription.
        let (bob, bob_id) = w.sign_up("bob@example.com").await;
        let bob_account = w.account_of(bob_id).await;
        let old = format!("tok-{}", new_token());
        play.lock()
            .unwrap()
            .purchases
            .insert(old.clone(), play_sub(Some(bob_account), "monthly", true));
        w.pushed(&bought(&old, 4)).await;
        let upgraded = format!("tok-{}", new_token());
        let mut p = play_sub(Some(bob_account), "yearly", true);
        p["linkedPurchaseToken"] = json!(old);
        play.lock().unwrap().purchases.insert(upgraded.clone(), p);
        // Its old token's late notice, still active at Play for a moment: no refund.
        w.pushed(&bought(&upgraded, 4)).await;
        w.pushed(&bought(&old, 2)).await;
        assert_eq!(play_calls(&play, ":revoke"), 0);
        play.lock().unwrap().purchases.get_mut(&old).unwrap()["subscriptionState"] =
            json!("SUBSCRIPTION_STATE_EXPIRED");
        w.pushed(&bought(&old, 13)).await;
        assert_eq!(
            w.subs_of(bob_account).await,
            [(
                "google_play".into(),
                upgraded.clone(),
                "active".into(),
                false
            )]
        );
        assert_eq!(w.me(&bob).await["plan"]["plan"], "year");
        assert!(acknowledged(&play, &upgraded));

        // Voided (a refund or a chargeback): it ends now.
        let a = w.pushed(&play_push(json!({ "voidedPurchaseNotification": { "purchaseToken": upgraded, "orderId": "GPA.1", "productType": 1 } }))).await;
        assert_eq!(a.status, StatusCode::NO_CONTENT);
        assert_eq!(w.me(&bob).await["plan"]["syncs"], false);
        // Its renewals stop at Play too.
        assert_eq!(play_calls(&play, ":cancel"), 1);

        // No account of ours: never acknowledged (Google refunds it); another app's, a test
        // notice, a body nobody can read: nothing to do.
        let stray = format!("tok-{}", new_token());
        play.lock()
            .unwrap()
            .purchases
            .insert(stray.clone(), play_sub(None, "monthly", true));
        assert_eq!(
            w.pushed(&bought(&stray, 4)).await.status,
            StatusCode::NO_CONTENT
        );
        assert!(!acknowledged(&play, &stray));
        let mut other = bought(&stray, 4);
        other["message"]["data"] = json!(b64url(json!({ "packageName": "com.other", "subscriptionNotification": { "notificationType": 4, "purchaseToken": stray } }).to_string().as_bytes()));
        let calls = play.lock().unwrap().calls.len();
        assert_eq!(w.pushed(&other).await.status, StatusCode::NO_CONTENT);
        assert_eq!(
            w.pushed(&play_push(
                json!({ "testNotification": { "version": "1.0" } })
            ))
            .await
            .status,
            StatusCode::NO_CONTENT
        );
        assert_eq!(
            w.pushed(&json!({ "message": { "data": "!!", "messageId": "1" } }))
                .await
                .status,
            StatusCode::NO_CONTENT
        );
        assert_eq!(play.lock().unwrap().calls.len(), calls);

        // Not paid yet: no plan, not acknowledged; paid, both.
        let (cat, cat_id) = w.sign_up("cat@example.com").await;
        let cat_account = w.account_of(cat_id).await;
        let pending = format!("tok-{}", new_token());
        let mut p = play_sub(Some(cat_account), "monthly", true);
        p["subscriptionState"] = json!("SUBSCRIPTION_STATE_PENDING");
        play.lock().unwrap().purchases.insert(pending.clone(), p);
        assert_eq!(
            w.pushed(&bought(&pending, 4)).await.status,
            StatusCode::NO_CONTENT
        );
        assert!(!acknowledged(&play, &pending));
        assert_eq!(w.me(&cat).await["plan"]["syncs"], false);
        play.lock().unwrap().purchases.get_mut(&pending).unwrap()["subscriptionState"] =
            json!("SUBSCRIPTION_STATE_ACTIVE");
        w.pushed(&bought(&pending, 1)).await;
        assert_eq!(w.me(&cat).await["plan"]["syncs"], true);
        assert!(acknowledged(&play, &pending));
    }
);

with_db!(
    play_keeps_subscriptions_with_their_account,
    async |url: String| {
        let play = Play::default();
        let w = play_world(&url, Mock::default(), play.clone()).await;
        let (_, ann_id) = w.sign_up("ann@example.com").await;
        let (bob, bob_id) = w.sign_up("bob@example.com").await;
        let (ann_account, bob_account) = (w.account_of(ann_id).await, w.account_of(bob_id).await);

        // Continuing another account's subscription: refused on every path.
        let old = format!("tok-{}", new_token());
        play.lock()
            .unwrap()
            .purchases
            .insert(old.clone(), play_sub(Some(ann_account), "monthly", true));
        w.pushed(&bought(&old, 4)).await;
        let next = format!("tok-{}", new_token());
        let mut p = play_sub(Some(bob_account), "monthly", true);
        p["linkedPurchaseToken"] = json!(old);
        play.lock().unwrap().purchases.insert(next.clone(), p);
        let a = w.verify(&bob, &next, "ensydo_sync").await;
        assert_eq!(a.body, r#"{"error":"claimed"}"#);
        assert_eq!(
            w.pushed(&bought(&next, 4)).await.status,
            StatusCode::NO_CONTENT
        );
        assert_eq!(w.me(&bob).await["plan"], Value::Null);
        assert!(!acknowledged(&play, &next));

        // A resubscribe without an account takes the one of what it continues.
        let (cat, cat_id) = w.sign_up("cat@example.com").await;
        let cat_account = w.account_of(cat_id).await;
        let first = format!("tok-{}", new_token());
        play.lock()
            .unwrap()
            .purchases
            .insert(first.clone(), play_sub(Some(cat_account), "monthly", false));
        w.pushed(&bought(&first, 4)).await;
        let again = format!("tok-{}", new_token());
        let mut p = play_sub(None, "monthly", true);
        p["linkedPurchaseToken"] = json!(first);
        play.lock().unwrap().purchases.insert(again.clone(), p);
        let a = w.verify(&cat, &again, "ensydo_sync").await;
        assert_eq!(a.status, StatusCode::OK, "{}", a.body);
        let subs: Vec<String> = w
            .subs_of(cat_account)
            .await
            .into_iter()
            .map(|s| s.1)
            .collect();
        assert_eq!(subs, std::slice::from_ref(&again));
        assert!(acknowledged(&play, &again));

        // Play answering for a wrong package ends nothing in the re-check.
        play.lock().unwrap().no_app = true;
        w.pool
            .get()
            .await
            .unwrap()
            .execute(
                "update subscriptions set updated_at = now() - interval '21 hours'",
                &[],
            )
            .await
            .unwrap();
        let done =
            ensydo_server::billing_providers::recheck_subscriptions(&w.pool, &w.state.providers)
                .await
                .unwrap();
        assert!(done.failed >= 1, "{done:?}");
        assert_eq!(w.me(&cat).await["plan"]["syncs"], true);

        // Deleting the account stops it at Play first: refused while Play can't, then gone.
        let delete = json!({ "password": PASSWORD, "lists": [] });
        let a = w.post("/api/me/delete", delete.clone(), &cat).await;
        assert_eq!(
            (a.status, a.body.as_str()),
            (StatusCode::CONFLICT, r#"{"error":"billing_unreachable"}"#)
        );
        play.lock().unwrap().no_app = false;
        let a = w.post("/api/me/delete", delete, &cat).await;
        assert!(a.status.is_success(), "{} {}", a.status, a.body);
        let cancels: Vec<Value> = play
            .lock()
            .unwrap()
            .calls
            .iter()
            .filter(|(_, path, _)| path.ends_with(&format!("{again}:cancel")))
            .map(|(_, _, body)| body.clone())
            .collect();
        assert_eq!(
            cancels.last(),
            Some(
                &json!({ "cancellationContext": { "cancellationType": "DEVELOPER_REQUESTED_STOP_PAYMENTS" } })
            )
        );

        // The app is told what to buy in Play.
        let a = w.call("GET", "/api/instance", None, "").await;
        assert_eq!(
            a.json()["billing"]["stores"]["google_play"]["month"],
            json!({ "product": "ensydo_sync", "plan": "monthly" })
        );
    }
);

with_db!(play_is_off_without_its_keys, async |url: String| {
    let w = ready(&url, &[]).await;
    let a = w.google(&json!({}), None).await;
    assert_eq!(
        (a.status, a.body.as_str()),
        (StatusCode::NOT_FOUND, r#"{"error":"no_provider"}"#)
    );
});
