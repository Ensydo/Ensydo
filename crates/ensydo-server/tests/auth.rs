//! Integration tests for sign-up and sessions (`auth`), the shared counters (`limits`, the login
//! throttle in `passwords`) and the email codes, against a real Postgres. They need
//! `TEST_DATABASE_URL` (see `migrations.rs`); without it each test returns early and passes.

#![expect(
    clippy::unwrap_used,
    reason = "tests: the helpers outside #[test] fns may panic too"
)]

use std::sync::Arc;

use deadpool_postgres::Pool;
use ensydo_kernel::keys::{DEFAULT_KDF, LOGIN_KDF};
use ensydo_server::auth::{self, create_password_user, create_session, find_session};
use ensydo_server::data_key::DataKey;
use ensydo_server::db;
use ensydo_server::email_codes::{
    CODE_ATTEMPTS, CodeCheck, CodePurpose, check_email_code, create_email_code,
};
use ensydo_server::limits::{PgCounter, SharedLimiter, sweep_rate_limits};
use ensydo_server::passwords::LoginThrottle;
use ensydo_server::random;
use uuid::Uuid;

#[expect(
    clippy::disallowed_methods,
    reason = "the tests read their database from the environment"
)]
fn base_url() -> Option<String> {
    let url = std::env::var("TEST_DATABASE_URL").ok();
    // On CI they must run: without a database they'd pass there doing nothing.
    assert!(
        url.is_some() || std::env::var("CI").as_deref() != Ok("true"),
        "TEST_DATABASE_URL is unset on CI (CI=true): the database tests would be skipped"
    );
    url
}

/// A fresh, migrated database of its own, dropped by `finish`.
struct TestDb {
    base: String,
    name: String,
    pool: Pool,
}

impl TestDb {
    async fn create(base: &str) -> Self {
        let (admin, conn) = tokio_postgres::connect(base, tokio_postgres::NoTls)
            .await
            .unwrap();
        tokio::spawn(conn);
        let suffix: String = random::bytes::<6>()
            .iter()
            .map(|b| format!("{b:02x}"))
            .collect();
        let name = format!("ensydo_auth_{suffix}");
        admin
            .batch_execute(&format!("create database {name}"))
            .await
            .unwrap();
        let mut url = url::Url::parse(base).unwrap();
        url.set_path(&name);
        let pool = db::connect(url.as_str()).unwrap();
        db::migrate(&mut pool.get().await.unwrap()).await.unwrap();
        Self {
            base: base.to_owned(),
            name,
            pool,
        }
    }

    async fn finish(self) {
        let Self { base, name, pool } = self;
        pool.close();
        let (admin, conn) = tokio_postgres::connect(&base, tokio_postgres::NoTls)
            .await
            .unwrap();
        tokio::spawn(conn);
        admin
            .batch_execute(&format!("drop database {name} with (force)"))
            .await
            .unwrap();
    }
}

fn key() -> DataKey {
    DataKey::new(&[7; 32]).unwrap()
}

async fn user(db: &TestDb, email: &str) -> Option<Uuid> {
    let mut client = db.pool.get().await.unwrap();
    let tx = tokio_postgres::Client::transaction(&mut client)
        .await
        .unwrap();
    let id = create_password_user(&tx, &key(), email, "hash", None, false, None)
        .await
        .unwrap();
    tx.commit().await.unwrap();
    id
}

#[tokio::test]
async fn the_first_user_is_the_admin_and_a_duplicate_email_is_refused() {
    let Some(base) = base_url() else { return };
    let db = TestDb::create(&base).await;
    let first = user(&db, "a@example.test").await.unwrap();
    let second = user(&db, "b@example.test").await.unwrap();
    assert_eq!(user(&db, "a@example.test").await, None);
    let client = db.pool.get().await.unwrap();
    let role = |id: Uuid| {
        let client = &client;
        async move {
            client
                .query_one("select role from users where id = $1", &[&id])
                .await
                .unwrap()
                .get::<_, String>(0)
        }
    };
    assert_eq!(role(first).await, "admin");
    assert_eq!(role(second).await, "user");
    // A personal space with the user's id, and the user in it as owner.
    let space = client
        .query_one(
            "select s.kind, m.role from spaces s join space_members m on m.space_id = s.id
             where s.id = $1 and m.user_id = $1",
            &[&first],
        )
        .await
        .unwrap();
    assert_eq!(space.get::<_, String>(0), "personal");
    assert_eq!(space.get::<_, String>(1), "owner");
    db.finish().await;
}

#[tokio::test]
async fn password_users_are_found_with_their_login_parameters() {
    let Some(base) = base_url() else { return };
    let db = TestDb::create(&base).await;
    let client = db.pool.get().await.unwrap();
    let c: &tokio_postgres::Client = &client;
    let k = key();
    let plain = create_password_user(c, &k, "a@example.test", "h1", Some(&LOGIN_KDF), true, None)
        .await
        .unwrap()
        .unwrap();
    let strong = create_password_user(
        c,
        &k,
        "b@example.test",
        "h2",
        Some(&DEFAULT_KDF),
        false,
        Some("campaign"),
    )
    .await
    .unwrap()
    .unwrap();
    // LOGIN_KDF is stored as null, as TS does; another one as its JSON.
    let stored = |id: Uuid| {
        let client = &client;
        async move {
            client
                .query_one(
                    "select login_kdf::text, email_verified, signup_ref from users where id = $1",
                    &[&id],
                )
                .await
                .unwrap()
        }
    };
    let row = stored(plain).await;
    assert_eq!(row.get::<_, Option<String>>(0), None);
    assert!(row.get::<_, bool>(1));
    let row = stored(strong).await;
    let json: serde_json::Value = serde_json::from_str(&row.get::<_, String>(0)).unwrap();
    assert_eq!(
        json,
        serde_json::json!({ "alg": "argon2id13", "opslimit": 3, "memlimit": 268_435_456 })
    );
    assert_eq!(row.get::<_, Option<String>>(2).as_deref(), Some("campaign"));

    let found = auth::find_password_user(c, &k, "a@example.test")
        .await
        .unwrap()
        .unwrap();
    assert_eq!(found.id, plain);
    assert_eq!(found.password_hash.as_deref(), Some("h1"));
    assert_eq!(found.login_kdf, LOGIN_KDF);
    assert_eq!(found.labels, Some(2));
    let found = auth::find_password_user(c, &k, " B@example.test ")
        .await
        .unwrap()
        .unwrap();
    assert_eq!(found.login_kdf, DEFAULT_KDF);
    assert!(
        auth::find_password_user(c, &k, "c@example.test")
            .await
            .unwrap()
            .is_none()
    );

    // upgrade_hash: only while the old hash is still the stored one.
    auth::upgrade_hash(c, plain, "other", "h3").await.unwrap();
    auth::upgrade_hash(c, plain, "h1", "h4").await.unwrap();
    let found = auth::find_password_user(c, &k, "a@example.test")
        .await
        .unwrap()
        .unwrap();
    assert_eq!(found.password_hash.as_deref(), Some("h4"));
    drop(client);
    db.finish().await;
}

#[tokio::test]
async fn a_session_is_found_and_a_blocked_user_gets_none() {
    let Some(base) = base_url() else { return };
    let db = TestDb::create(&base).await;
    let id = user(&db, "a@example.test").await.unwrap();
    let client = db.pool.get().await.unwrap();
    let c: &tokio_postgres::Client = &client;
    let ua = "Mozilla/5.0 (X11; Linux x86_64; rv:130.0) Gecko/20100101 Firefox/130.0";
    let token = create_session(c, id, Some(ua), false, None, true)
        .await
        .unwrap();
    let session = find_session(c, &key(), &token).await.unwrap().unwrap();
    assert_eq!(session.user.id, id);
    assert_eq!(session.user.email.as_deref(), Some("a@example.test"));
    assert!(session.user.admin && session.user.has_password);
    assert!(session.recently_authed);
    let stored: Option<String> = client
        .query_one(
            "select user_agent from sessions where id = $1",
            &[&session.id],
        )
        .await
        .unwrap()
        .get(0);
    assert_eq!(stored.as_deref(), Some("Firefox · Linux"));

    // Not authed (an API key's session): found, but not recently authed.
    let token2 = create_session(c, id, None, true, None, false)
        .await
        .unwrap();
    let session2 = find_session(c, &key(), &token2).await.unwrap().unwrap();
    assert!(!session2.recently_authed);

    client
        .execute("update users set blocked_at = now() where id = $1", &[&id])
        .await
        .unwrap();
    let err = create_session(c, id, None, false, None, true)
        .await
        .unwrap_err();
    assert!(
        matches!(
            err,
            ensydo_server::error::ApiError::Refused { code: "blocked", status }
                if status == http::StatusCode::FORBIDDEN
        ),
        "{err:?}"
    );
    assert!(find_session(c, &key(), &token).await.unwrap().is_none());
    drop(client);
    db.finish().await;
}

#[tokio::test]
async fn email_codes_are_checked_used_and_run_out() {
    let Some(base) = base_url() else { return };
    let db = TestDb::create(&base).await;
    let client = db.pool.get().await.unwrap();
    let c: &tokio_postgres::Client = &client;
    let k = key();
    let email = "a@example.test";
    let make = || create_email_code(c, &k, CodePurpose::Signup, email, None);
    let check = |code: &str, use_it: bool| {
        let (c, k, code) = (c, &k, code.to_owned());
        async move {
            check_email_code(c, k, CodePurpose::Signup, email, None, &code, use_it)
                .await
                .unwrap()
        }
    };
    let code = make().await.unwrap();
    assert_eq!(code.len(), 6);
    assert!(code.bytes().all(|b| b.is_ascii_digit()));
    let wrong = if code == "000000" { "111111" } else { "000000" };
    assert_eq!(check(wrong, true).await, CodeCheck::Wrong);
    assert_eq!(check("12", true).await, CodeCheck::Wrong);
    // Without `use`, the right one doesn't count a try and stays; spaces are ignored.
    let (head, tail) = code.split_at(3);
    let spaced = format!("{head} {tail}");
    assert_eq!(check(&spaced, false).await, CodeCheck::Ok);
    // Another purpose or address finds nothing.
    assert_eq!(
        check_email_code(c, &k, CodePurpose::Change, email, None, &code, true)
            .await
            .unwrap(),
        CodeCheck::Expired
    );
    assert_eq!(check(&code, true).await, CodeCheck::Ok);
    assert_eq!(check(&code, true).await, CodeCheck::Expired);

    // A new code replaces the old one; too many wrong tries use it up.
    let first = make().await.unwrap();
    let second = make().await.unwrap();
    let count: i64 = client
        .query_one("select count(*) from email_codes", &[])
        .await
        .unwrap()
        .get(0);
    assert_eq!(count, 1);
    let wrong = if second == "000000" {
        "111111"
    } else {
        "000000"
    };
    for _ in 0..CODE_ATTEMPTS {
        assert_eq!(check(wrong, true).await, CodeCheck::Wrong);
    }
    assert_eq!(check(&second, true).await, CodeCheck::Expired);
    let _ = first;

    // Expired by time.
    let third = make().await.unwrap();
    client
        .execute(
            "update email_codes set expires_at = now() - interval '1 second'",
            &[],
        )
        .await
        .unwrap();
    assert_eq!(check(&third, true).await, CodeCheck::Expired);
    drop(client);
    db.finish().await;
}

#[tokio::test]
async fn counters_throttles_and_limiters_count_in_the_database() {
    let Some(base) = base_url() else { return };
    let db = TestDb::create(&base).await;
    let counter = PgCounter::new(db.pool.clone(), Arc::new(key()));
    let window = 60_000;
    assert_eq!(counter.get("k", window).await.unwrap(), 0);
    assert_eq!(counter.add("k", window, 1).await.unwrap(), 1);
    assert_eq!(counter.add("k", window, 2).await.unwrap(), 3);
    assert_eq!(counter.get("k", window).await.unwrap(), 3);
    counter.sub("k", 5).await.unwrap();
    assert_eq!(counter.get("k", window).await.unwrap(), 0);
    counter.add("k", window, 4).await.unwrap();
    counter.reset("k").await.unwrap();
    assert_eq!(counter.get("k", window).await.unwrap(), 0);

    // A window that has ended starts over, and `sweep_rate_limits` drops day-old rows.
    counter.add("old", window, 3).await.unwrap();
    let client = db.pool.get().await.unwrap();
    client
        .execute(
            "update rate_limits set since = now() - interval '2 minutes'",
            &[],
        )
        .await
        .unwrap();
    assert_eq!(counter.get("old", window).await.unwrap(), 0);
    assert_eq!(counter.add("old", window, 1).await.unwrap(), 1);
    client
        .execute(
            "update rate_limits set since = now() - interval '2 days'",
            &[],
        )
        .await
        .unwrap();
    assert_eq!(sweep_rate_limits(&**client).await.unwrap(), 1);

    let throttle = LoginThrottle::with(counter.clone(), "login", 2, 60_000);
    assert!(!throttle.blocked("a").await.unwrap());
    assert!(throttle.take("a").await.unwrap());
    assert!(throttle.take("a").await.unwrap());
    assert!(throttle.blocked("a").await.unwrap());
    assert!(!throttle.take("a").await.unwrap());
    // The refused attempt wasn't counted: a refund and one more is allowed.
    throttle.refund("a").await.unwrap();
    assert!(throttle.take("a").await.unwrap());
    throttle.succeed("a").await.unwrap();
    assert!(!throttle.blocked("a").await.unwrap());
    throttle.fail("a").await.unwrap();
    throttle.fail("a").await.unwrap();
    assert!(throttle.blocked("a").await.unwrap());

    // An IPv6 client's /48 counts too, at 8 times the limit (16 here).
    let wide = LoginThrottle::with(counter.clone(), "wide", 2, 60_000);
    for n in 0..8 {
        let ip = format!("2001:db8:1:{n}::/64");
        assert!(wide.take(&ip).await.unwrap());
        assert!(wide.take(&ip).await.unwrap());
    }
    assert!(!wide.take("2001:db8:1:9::/64").await.unwrap());
    assert!(wide.blocked("2001:db8:1:a::/64").await.unwrap());
    assert!(!wide.blocked("2001:db8:2:0::/64").await.unwrap());

    let limiter = SharedLimiter::new(counter, "mail", 3, 60_000);
    assert!(limiter.take("ip", 2).await.unwrap());
    assert!(limiter.take("ip", 1).await.unwrap());
    assert!(!limiter.take("ip", 1).await.unwrap());
    assert!(limiter.take("other", 3).await.unwrap());
    drop(client);
    db.finish().await;
}

fn unhex(hex: &str) -> Vec<u8> {
    (0..hex.len())
        .step_by(2)
        .map(|i| u8::from_str_radix(hex.get(i..i + 2).unwrap(), 16).unwrap())
        .collect()
}

#[tokio::test]
async fn app_codes() {
    let Some(base) = base_url() else { return };
    let db = TestDb::create(&base).await;
    let client = db.pool.get().await.unwrap();
    let c: &tokio_postgres::Client = &client;

    // An app code gives its token once; one Node sealed opens; an expired one gives nothing.
    let code = auth::create_app_code(c, "the-token", "challenge", 60_000)
        .await
        .unwrap();
    let taken = auth::take_app_code(c, &code).await.unwrap().unwrap();
    assert_eq!(
        (taken.token.as_str(), taken.challenge.as_str()),
        ("the-token", "challenge")
    );
    assert_eq!(auth::take_app_code(c, &code).await.unwrap(), None);
    c.execute(
        "insert into app_codes (code_hash, token_sealed, challenge, expires_at)
         values ($1, $2, 'ch', now() + interval '1 minute')",
        &[
            &auth::hash_token("code-1"),
            &unhex("030303030303030303030303cf5e96bb0388f2cef8ee2516d7fa132b790f6e6c2d66bbc880"),
        ],
    )
    .await
    .unwrap();
    assert_eq!(
        auth::take_app_code(c, "code-1")
            .await
            .unwrap()
            .unwrap()
            .token,
        "the-token"
    );
    let old = auth::create_app_code(c, "t", "ch", -1).await.unwrap();
    assert_eq!(auth::take_app_code(c, &old).await.unwrap(), None);

    drop(client);
    db.finish().await;
}

#[tokio::test]
async fn passkeys_and_their_challenges() {
    use ensydo_server::passkeys::{self, MAX_PASSKEYS, NewPasskey};
    let Some(base) = base_url() else { return };
    let db = TestDb::create(&base).await;
    let id = user(&db, "p@example.test").await.unwrap();
    let other = user(&db, "q@example.test").await.unwrap();
    let client = db.pool.get().await.unwrap();
    let c: &tokio_postgres::Client = &client;

    // A challenge is taken once, by the user it was started for.
    let flow = passkeys::start_challenge(c, "chal", Some(id))
        .await
        .unwrap();
    assert_eq!(flow.len(), 24);
    assert_eq!(
        passkeys::take_challenge(c, &flow, Some(other))
            .await
            .unwrap(),
        None
    );
    let flow = passkeys::start_challenge(c, "chal", Some(id))
        .await
        .unwrap();
    assert_eq!(
        passkeys::take_challenge(c, &flow, Some(id))
            .await
            .unwrap()
            .as_deref(),
        Some("chal")
    );
    assert_eq!(
        passkeys::take_challenge(c, &flow, Some(id)).await.unwrap(),
        None
    );
    let flow = passkeys::start_challenge(c, "open", None).await.unwrap();
    assert_eq!(
        passkeys::take_challenge(c, &flow, Some(id)).await.unwrap(),
        None
    );

    // Stored, listed newest first, at most MAX_PASSKEYS, and only the owner changes one.
    let transports = vec!["internal".to_owned()];
    let slot = serde_json::json!({ "nonce": "bm9uY2U=", "ciphertext": "Y2lwaGVydGV4dA==" });
    for n in 0..MAX_PASSKEYS {
        let pk = format!("pk-{n}");
        let key = (n == 0).then_some(&slot);
        let new = NewPasskey {
            id: &pk,
            user_id: id,
            public_key: &[1, 2, 3],
            counter: 5,
            transports: &transports,
            aaguid: "00000000-0000-0000-0000-000000000000",
            backed_up: true,
            key,
        };
        assert!(passkeys::add(c, &new).await.unwrap());
        assert!(!passkeys::add(c, &new).await.unwrap(), "a duplicate");
    }
    let extra = NewPasskey {
        id: "pk-extra",
        user_id: id,
        public_key: &[1],
        counter: 0,
        transports: &[],
        aaguid: "00000000-0000-0000-0000-000000000000",
        backed_up: false,
        key: None,
    };
    assert!(!passkeys::add(c, &extra).await.unwrap(), "over the limit");
    let list = passkeys::list(c, id).await.unwrap();
    assert_eq!(list.len(), 20);
    let first = passkeys::find(c, "pk-0").await.unwrap().unwrap();
    assert_eq!(first.counter, 5);
    assert_eq!(first.public_key, [1, 2, 3]);
    assert_eq!(first.info.key.as_ref(), Some(&slot));
    assert_eq!(first.info.last_used_at, None);
    assert!(first.info.created_at.ends_with('Z'));

    assert!(
        !passkeys::set_key(c, other, "pk-1", Some(&slot))
            .await
            .unwrap()
    );
    assert!(passkeys::set_key(c, id, "pk-1", Some(&slot)).await.unwrap());
    assert!(!passkeys::touch(c, other, "pk-1").await.unwrap());
    assert!(passkeys::touch(c, id, "pk-1").await.unwrap());
    passkeys::used(c, "pk-2", 9, false).await.unwrap();
    let used = passkeys::find(c, "pk-2").await.unwrap().unwrap();
    assert_eq!((used.counter, used.info.backed_up), (9, false));
    assert!(used.info.last_used_at.is_some());
    assert!(!passkeys::delete(c, other, "pk-1").await.unwrap());
    assert!(passkeys::delete(c, id, "pk-1").await.unwrap());
    assert!(passkeys::find(c, "pk-1").await.unwrap().is_none());
}

#[tokio::test]
async fn two_first_sign_ups_at_once_make_one_admin() {
    let Some(base) = base_url() else { return };
    let db = TestDb::create(&base).await;
    let sign_up = async |email: &str, start: u64, hold: u64| {
        let mut client = db.pool.get().await.unwrap();
        tokio::time::sleep(std::time::Duration::from_millis(start)).await;
        let tx = tokio_postgres::Client::transaction(&mut client)
            .await
            .unwrap();
        create_password_user(&tx, &key(), email, "hash", None, true, None)
            .await
            .unwrap()
            .unwrap();
        tokio::time::sleep(std::time::Duration::from_millis(hold)).await;
        tx.commit().await.unwrap();
    };
    // The second starts while the first hasn't committed.
    tokio::join!(
        sign_up("a@example.test", 0, 500),
        sign_up("b@example.test", 200, 0)
    );
    let admins: i64 = db
        .pool
        .get()
        .await
        .unwrap()
        .query_one("select count(*) from users where role = 'admin'", &[])
        .await
        .unwrap()
        .get(0);
    assert_eq!(admins, 1);
    db.finish().await;
}
