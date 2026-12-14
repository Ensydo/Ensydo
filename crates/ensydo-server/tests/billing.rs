//! Billing end to end against a real database: the sandbox's checkout and webhooks, the free
//! trial (its start, its mails and the deletion of its server copy), paused lists, and how
//! provider reports are applied (`apps/server/test/billing.test.ts`, `trial.test.ts`).
//!
//! Needs `TEST_DATABASE_URL` (as tests/routes.rs); without it every test passes doing nothing.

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
use ensydo_server::config::{Env, load_config};
use ensydo_server::http::AppState;
use ensydo_server::mail::{MailSender, Outbox};
use ensydo_server::trial::{self, SweepTo};
use ensydo_server::{db, routes};
use ensydo_types::protocol::{PushRecord, PushRequest};
use http::{HeaderMap, Request, StatusCode};
use http_body_util::BodyExt;
use serde_json::{Value, json};
use tower::ServiceExt;
use uuid::Uuid;

const DATA_KEY: &str = "BwcHBwcHBwcHBwcHBwcHBwcHBwcHBwcHBwcHBwcHBwc=";
const PASSWORD: &str = "correct horse battery";
const DAY_MS: i64 = 24 * 60 * 60_000;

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

struct World {
    app: Router,
    pool: Pool,
    state: Arc<AppState>,
    outbox: Outbox,
}

fn world(url: &str, extra: &[(&str, &str)]) -> World {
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
        Answer {
            status,
            headers,
            body: String::from_utf8_lossy(&bytes).into_owned(),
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
            run(url).await;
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
    };
    let push = PushRequest {
        protocol: None,
        records: vec![record(list), record(shared)],
        purges: vec![],
        delete_spaces: vec![],
    };
    let mut db = w.pool.get().await.unwrap();
    ensydo_server::sync::push(&mut db, eve_id, &push, &Default::default(), 100)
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
