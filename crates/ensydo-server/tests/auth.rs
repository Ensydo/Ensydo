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
use ensydo_server::admin::{self, ChangeError, create_invitation};
use ensydo_server::auth::{
    self, SESSION_DAYS, SESSION_MAX_DAYS, create_password_user, create_session, find_session,
    hash_token,
};
use ensydo_server::data_key::DataKey;
use ensydo_server::db;
use ensydo_server::email_codes::{
    CODE_ATTEMPTS, CodeCheck, CodePurpose, check_email_code, create_email_code, use_email_code,
};
use ensydo_server::invitations::{
    claim_join_handle, create_join_handle, preview_invitation, preview_pending_token,
    use_invitation, use_pending_token,
};
use ensydo_server::limits::{PgCounter, SharedLimiter, sweep_rate_limits};
use ensydo_server::logins::{
    self, MoveRefused, NewLogin, create_password_reset, peek_password_reset, replace_email,
    take_password_reset,
};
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
    // A login that was checked before the password changed doesn't put the old one back.
    assert!(!auth::upgrade_hash(c, plain, "other", "h3").await.unwrap());
    assert!(auth::upgrade_hash(c, plain, "h1", "h4").await.unwrap());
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

/// An agent of `person` (an account of its own, without a login).
async fn agent_of(c: &tokio_postgres::Client, person: Uuid) -> Uuid {
    c.query_one(
        "insert into users (role, owner_id) values ('user', $1) returning id",
        &[&person],
    )
    .await
    .unwrap()
    .get(0)
}

#[tokio::test]
async fn blocking_a_person_shuts_out_their_agents_and_nobody_else_s() {
    let Some(base) = base_url() else { return };
    let db = TestDb::create(&base).await;
    let person = user(&db, "a@example.test").await.unwrap();
    let other = user(&db, "b@example.test").await.unwrap();
    let client = db.pool.get().await.unwrap();
    let c: &tokio_postgres::Client = &client;
    let (agent, theirs) = (agent_of(c, person).await, agent_of(c, other).await);
    let sign_in = |id: Uuid| create_session(c, id, None, false, None, false);
    let (mine, others) = (
        sign_in(agent).await.unwrap(),
        sign_in(theirs).await.unwrap(),
    );
    let found = find_session(c, &key(), &mine).await.unwrap().unwrap();
    assert_eq!((found.user.id, found.user.agent_of), (agent, Some(person)));

    c.execute(
        "update users set blocked_at = now() where id = $1",
        &[&person],
    )
    .await
    .unwrap();
    // The session it had is over, and it gets no new one.
    assert!(find_session(c, &key(), &mine).await.unwrap().is_none());
    let err = sign_in(agent).await.unwrap_err();
    assert!(
        matches!(
            err,
            ensydo_server::error::ApiError::Refused {
                code: "blocked",
                ..
            }
        ),
        "{err:?}"
    );
    // The other person's agent works on.
    assert!(find_session(c, &key(), &others).await.unwrap().is_some());
    assert!(sign_in(theirs).await.is_ok());
    drop(client);
    db.finish().await;
}

#[tokio::test]
async fn a_session_runs_out_and_using_one_keeps_only_that_one() {
    let Some(base) = base_url() else { return };
    let db = TestDb::create(&base).await;
    let id = user(&db, "a@example.test").await.unwrap();
    let client = db.pool.get().await.unwrap();
    let c: &tokio_postgres::Client = &client;
    let sign_in = || create_session(c, id, None, false, None, true);
    let live = async |token: &str| find_session(c, &key(), token).await.unwrap().is_some();
    let set = async |token: &str, what: &str| {
        let sql = format!("update sessions set {what} where token_hash = $1");
        assert_eq!(c.execute(&sql, &[&hash_token(token)]).await.unwrap(), 1);
    };
    let days_left = async |token: &str| -> i32 {
        c.query_one(
            "select round(extract(epoch from expires_at - now()) / 86400)::int
             from sessions where token_hash = $1",
            &[&hash_token(token)],
        )
        .await
        .unwrap()
        .get(0)
    };
    let tokens = [
        sign_in().await.unwrap(),
        sign_in().await.unwrap(),
        sign_in().await.unwrap(),
        sign_in().await.unwrap(),
    ];
    let [used, idle, over, ancient] = &tokens;
    set(over, "expires_at = now() - interval '1 second'").await;
    // Used every day, a session still ends at its greatest age.
    set(
        ancient,
        &format!("created_at = now() - interval '{SESSION_MAX_DAYS} days 1 minute'"),
    )
    .await;
    assert!(!live(over).await && !live(ancient).await);

    // Using one moves its own end on, not that of the device in the drawer.
    for token in [used, idle] {
        set(
            token,
            "expires_at = now() + interval '1 day', last_seen_at = now() - interval '1 day'",
        )
        .await;
    }
    assert!(live(used).await);
    assert_eq!(
        (days_left(used).await, days_left(idle).await),
        (SESSION_DAYS, 1)
    );
    // Asked again at once, nothing is written.
    set(used, "expires_at = now() + interval '2 days'").await;
    assert!(live(used).await);
    assert_eq!(days_left(used).await, 2);
    // Near its greatest age it's moved on only up to that.
    set(
        used,
        &format!(
            "created_at = now() - interval '{} days', last_seen_at = now() - interval '1 day'",
            SESSION_MAX_DAYS - 3
        ),
    )
    .await;
    assert!(live(used).await);
    assert_eq!(days_left(used).await, 3);
    drop(client);
    db.finish().await;
}

/// The device list names the browser extension as such, so that one knows what to sign out.
#[test]
fn a_sign_in_from_the_extension_is_told_from_the_web_app_s() {
    for origin in ["chrome-extension://abc", "moz-extension://abc"] {
        assert!(auth::from_extension(Some(origin)), "{origin}");
    }
    for origin in [None, Some("https://ensydo.example"), Some("null")] {
        assert!(!auth::from_extension(origin), "{origin:?}");
    }
}

#[tokio::test]
async fn a_passkey_proves_one_session_and_none_the_address_was_taken_from() {
    let Some(base) = base_url() else { return };
    let db = TestDb::create(&base).await;
    let id = user(&db, "a@example.test").await.unwrap();
    let client = db.pool.get().await.unwrap();
    let c: &tokio_postgres::Client = &client;
    let mut sessions = Vec::new();
    for _ in 0..3 {
        let token = create_session(c, id, None, false, None, false)
            .await
            .unwrap();
        sessions.push(hash_token(&token));
    }
    let session = async |hash: &Vec<u8>| -> (Uuid, bool) {
        let row = c
            .query_one(
                "select id, coalesce(authed_at > now() - interval '1 minute', false)
                 from sessions where token_hash = $1",
                &[hash],
            )
            .await
            .unwrap();
        (row.get(0), row.get(1))
    };
    let [proved, other, taken_back] = sessions.as_slice() else {
        panic!("three sessions")
    };
    // The address changed under this one: only the password says it still has the right keys.
    c.execute(
        "update sessions set authed_at = '-infinity' where token_hash = $1",
        &[taken_back],
    )
    .await
    .unwrap();
    for (hash, may) in [(proved, true), (taken_back, false)] {
        let (id, before) = session(hash).await;
        assert!(!before);
        assert_eq!(auth::mark_authed_by_passkey(c, id).await.unwrap(), may);
        assert_eq!(session(hash).await.1, may);
    }
    assert!(!session(other).await.1, "another device proved nothing");

    drop(client);
    db.finish().await;
}

/// Requests that were let in and then waited: what counts is how things are when they write.
#[tokio::test]
async fn a_change_to_the_account_needs_the_session_and_password_to_still_hold() {
    let Some(base) = base_url() else { return };
    let db = TestDb::create(&base).await;
    let ann = user(&db, "a@example.test").await.unwrap();
    let bob = user(&db, "b@example.test").await.unwrap();
    let mut client = db.pool.get().await.unwrap();
    let c: &tokio_postgres::Client = &client;
    let session = async |who: Uuid, set: &str| -> Uuid {
        let token = create_session(c, who, None, false, None, false)
            .await
            .unwrap();
        let sql = format!("update sessions set {set} where token_hash = $1 returning id");
        c.query_one(&sql, &[&hash_token(&token)])
            .await
            .unwrap()
            .get(0)
    };
    let ago = |ms: i64| format!("authed_at = now() - {ms} * interval '1 millisecond'");
    let here = session(ann, "authed_at = null").await;
    let fresh = session(ann, &ago(auth::REAUTH_MS - 60_000)).await;
    let long_ago = session(ann, &ago(auth::REAUTH_MS + 60_000)).await;
    let taken_back = session(ann, "authed_at = '-infinity'").await;
    // The last one: signing in clears away what ran out.
    let ended = session(ann, "expires_at = now() - interval '1 second'").await;

    assert!(logins::hold_session(c, ann, here).await.is_ok());
    for (who, id) in [(ann, ended), (bob, here), (ann, Uuid::nil())] {
        assert!(logins::hold_session(c, who, id).await.is_err());
    }
    // Replacing the keys needs a recent sign-in, the first ones any that wasn't taken back.
    for (id, replace, first) in [
        (fresh, true, true),
        (long_ago, false, true),
        (here, false, true),
        (taken_back, false, false),
    ] {
        assert_eq!(logins::hold_sign_in(c, id, false).await.is_ok(), replace);
        assert_eq!(logins::hold_sign_in(c, id, true).await.is_ok(), first);
    }

    // The password was changed while this one was being checked: it proves nothing any more.
    c.execute(
        "update users set password_hash = 'new' where id = $1",
        &[&ann],
    )
    .await
    .unwrap();
    for (proven, may) in [("old", false), ("new", true)] {
        let same = logins::mark_proven(&mut client, ann, here, proven).await;
        assert_eq!(same.unwrap(), may);
        let c: &tokio_postgres::Client = &client;
        assert_eq!(logins::hold_sign_in(c, here, false).await.is_ok(), may);
    }

    drop(client);
    db.finish().await;
}

#[tokio::test]
async fn a_code_by_email_is_for_one_account_one_address_and_one_change() {
    let Some(base) = base_url() else { return };
    let db = TestDb::create(&base).await;
    let ann = user(&db, "a@example.test").await.unwrap();
    let bob = user(&db, "b@example.test").await.unwrap();
    let client = db.pool.get().await.unwrap();
    let c: &tokio_postgres::Client = &client;
    let k = key();
    let new = "new@example.test";
    let make = |purpose, email, who| create_email_code(c, &k, purpose, email, who);
    // Both want the same new address: asking for one code leaves the others working.
    let confirm = make(CodePurpose::Confirm, new, Some(ann)).await.unwrap();
    let anns = make(CodePurpose::Change, new, Some(ann)).await.unwrap();
    let elsewhere = make(CodePurpose::Change, "x@example.test", Some(ann))
        .await
        .unwrap();
    let signup = make(CodePurpose::Signup, new, None).await.unwrap();
    let mut bobs = make(CodePurpose::Change, new, Some(bob)).await.unwrap();
    while bobs == anns {
        bobs = make(CodePurpose::Change, new, Some(bob)).await.unwrap();
    }
    let check = async |who, code: &str| {
        check_email_code(c, &k, CodePurpose::Change, new, who, code, false)
            .await
            .unwrap()
    };
    let take = async |purpose, email, who, code: &str| {
        use_email_code(c, &k, purpose, email, who, code)
            .await
            .unwrap()
    };
    // Bob can't confirm the address with the code Ann got, checked or used.
    assert_eq!(check(Some(bob), &anns).await, CodeCheck::Wrong);
    assert_eq!(check(None, &anns).await, CodeCheck::Expired);
    assert!(!take(CodePurpose::Change, new, Some(bob), &anns).await);
    assert!(!take(CodePurpose::Change, new, None, &anns).await);
    // His wrong try counted for his code alone; a right one gives only its own try back.
    let tries = async || -> Vec<i32> {
        c.query("select attempts::int from email_codes order by id", &[])
            .await
            .unwrap()
            .iter()
            .map(|row| row.get(0))
            .collect()
    };
    let before = tries().await;
    assert_eq!(before.iter().sum::<i32>(), 1);
    assert_eq!(check(Some(ann), &anns).await, CodeCheck::Ok);
    assert_eq!(tries().await, before);

    // Used up, a code is gone, and only that one.
    assert!(take(CodePurpose::Change, new, Some(ann), &anns).await);
    assert!(!take(CodePurpose::Change, new, Some(ann), &anns).await);
    assert_eq!(check(Some(bob), &bobs).await, CodeCheck::Ok);
    let confirmed = check_email_code(c, &k, CodePurpose::Confirm, new, Some(ann), &confirm, true);
    assert_eq!(confirmed.await.unwrap(), CodeCheck::Ok);
    assert!(take(CodePurpose::Signup, new, None, &signup).await);
    assert!(take(CodePurpose::Change, "x@example.test", Some(ann), &elsewhere).await);
    // One that ran out between the check and the change isn't taken.
    c.execute(
        "update email_codes set expires_at = now() - interval '1 second'",
        &[],
    )
    .await
    .unwrap();
    assert!(!take(CodePurpose::Change, new, Some(bob), &bobs).await);
    drop(client);
    db.finish().await;
}

#[tokio::test]
async fn a_reset_link_is_for_one_account_and_runs_out() {
    let Some(base) = base_url() else { return };
    let db = TestDb::create(&base).await;
    let ann = user(&db, "a@example.test").await.unwrap();
    let bob = user(&db, "b@example.test").await.unwrap();
    let client = db.pool.get().await.unwrap();
    let c: &tokio_postgres::Client = &client;
    let k = key();
    let ask = async |email| create_password_reset(c, &k, email).await.unwrap();
    let peek = async |token: &str, email| peek_password_reset(c, &k, token, email).await.unwrap();
    let take = async |token: &str, email| take_password_reset(c, &k, token, email).await.unwrap();
    let (a, b) = ("a@example.test", "b@example.test");

    assert_eq!(ask("nobody@example.test").await, None);
    let (anns, spare, late) = (
        ask(a).await.unwrap(),
        ask(a).await.unwrap(),
        ask(a).await.unwrap(),
    );
    let bobs = ask(b).await.unwrap();
    // With Bob's own link nobody sets Ann's password.
    assert_eq!(peek(&bobs, a).await, None);
    assert_eq!(take(&bobs, a).await, None);
    assert_eq!(peek("made up", a).await, None);
    assert_eq!(take("made up", a).await, None);
    c.execute(
        "update password_resets set expires_at = now() - interval '1 second' where token_hash = $1",
        &[&hash_token(&late)],
    )
    .await
    .unwrap();
    assert_eq!(peek(&late, a).await, None);
    assert_eq!(take(&late, a).await, None);

    assert_eq!(peek(&anns, a).await, Some(ann));
    assert_eq!(take(&anns, a).await, Some(ann));
    // It worked once. (The other links go when the new password is set, not here.)
    assert_eq!(take(&anns, a).await, None);
    assert_eq!(peek(&spare, a).await, Some(ann));
    assert_eq!(take(&bobs, b).await, Some(bob));
    drop(client);
    db.finish().await;
}

#[tokio::test]
async fn a_new_address_takes_along_what_was_shared_with_the_old_one() {
    let Some(base) = base_url() else { return };
    let db = TestDb::create(&base).await;
    let ann = user(&db, "a@example.test").await.unwrap();
    let bob = user(&db, "b@example.test").await.unwrap();
    let mut client = db.pool.get().await.unwrap();
    let k = key();
    let session: Uuid = {
        let token = create_session(&**client, bob, None, false, None, true)
            .await
            .unwrap();
        find_session(&**client, &k, &token)
            .await
            .unwrap()
            .unwrap()
            .id
    };
    // Ann's lists 1–3 and groups 11–12, shared by mail before those people had an account.
    let shared = [
        (1, "b@example.test"),
        (1, "new@example.test"),
        (1, "eve@example.test"),
        (2, "b@example.test"),
        (3, "new@example.test"),
        (3, "eve@example.test"),
        (11, "b@example.test"),
        (11, "new@example.test"),
        (12, "b@example.test"),
        (12, "eve@example.test"),
    ];
    let id = |n: usize| Uuid::from_u128(n as u128);
    client
        .batch_execute(&format!(
            "begin;
             insert into spaces (id, kind)
               select ('00000000-0000-0000-0000-00000000000' || n)::uuid, 'list'
               from generate_series(1, 3) n;
             insert into space_members (space_id, user_id, role)
               select id, '{ann}', 'owner' from spaces where kind = 'list';
             insert into groups (id, owner_id) values ('{}', '{ann}'), ('{}', '{ann}');
             commit;",
            id(11),
            id(12)
        ))
        .await
        .unwrap();
    for (n, (of, email)) in shared.into_iter().enumerate() {
        let to = Some(id(of));
        let (space, group) = if of < 10 { (to, None) } else { (None, to) };
        client
            .execute(
                "insert into pending_shares
                   (id, space_id, group_id, from_user, via, email_enc, email_hmac, expires_at)
                 values ($1, $2, $3, $4, 'email', $5, $6, now() + interval '7 days')",
                &[
                    &id(n),
                    &space,
                    &group,
                    &ann,
                    &k.seal_email(email).unwrap(),
                    &k.email_lookup(email).unwrap(),
                ],
            )
            .await
            .unwrap();
    }
    let waiting = async || -> Vec<(usize, String)> {
        let db = db.pool.get().await.unwrap();
        let rows = db
            .query(
                "select id, email_enc, email_hmac from pending_shares order by id",
                &[],
            )
            .await
            .unwrap();
        rows.iter()
            .map(|r| {
                let email = k.open_email(r.get("email_enc")).unwrap();
                let hmac: Vec<u8> = r.get("email_hmac");
                assert_eq!(hmac, k.email_lookup(&email).unwrap());
                let n = r.get::<_, Uuid>("id").as_u128();
                (usize::try_from(n).unwrap(), email)
            })
            .collect()
    };
    let before = waiting().await;
    assert_eq!(before.len(), shared.len());
    let login = NewLogin {
        password_hash: "hash",
        kdf: None,
        keys: None,
        code: None,
    };

    // An address nobody confirmed might be someone else's: what's shared with it stays there.
    let set = "update users set email_verified = $2 where id = $1";
    client.execute(set, &[&bob, &false]).await.unwrap();
    let mut change = async |to| {
        replace_email(&mut client, &k, bob, to, login, true, session)
            .await
            .unwrap()
    };
    assert_eq!(change("other@example.test").await, Ok(()));
    assert_eq!(waiting().await, before);
    // Ann's address isn't his to take.
    assert_eq!(change("a@example.test").await, Err(MoveRefused::EmailTaken));
    assert_eq!(change("b@example.test").await, Ok(()));

    // Confirmed, it comes along; where both addresses were invited, the new one's invitation
    // stays. What waits for other people is left alone.
    client.execute(set, &[&bob, &true]).await.unwrap();
    let moved = replace_email(
        &mut client,
        &k,
        bob,
        "new@example.test",
        login,
        true,
        session,
    );
    assert_eq!(moved.await.unwrap(), Ok(()));
    let after: Vec<_> = before
        .iter()
        .filter(|(n, _)| ![0, 6].contains(n))
        .map(|(n, email)| (*n, email.replace("b@", "new@")))
        .collect();
    assert_eq!(waiting().await, after);
    drop(client);
    db.finish().await;
}

#[tokio::test]
async fn a_sign_up_link_works_once_whoever_uses_it() {
    let Some(base) = base_url() else { return };
    let db = TestDb::create(&base).await;
    let ann = user(&db, "a@example.test").await.unwrap();
    let bob = user(&db, "b@example.test").await.unwrap();
    let eve = user(&db, "e@example.test").await.unwrap();
    let mut client = db.pool.get().await.unwrap();
    let k = key();
    let mut tokens = Vec::new();
    for (email, by, free) in [
        ("plain@example.test", eve, false),
        ("free@example.test", ann, true),
        ("late@example.test", ann, true),
        ("next@example.test", ann, true),
        ("again@example.test", ann, true),
    ] {
        let made = create_invitation(&mut client, &k, email, Some(by), None, free);
        tokens.push(made.await.unwrap().token);
    }
    let c: &tokio_postgres::Client = &client;
    let (plain, free, late) = (&tokens[0], &tokens[1], &tokens[2]);
    let run_out = "update invitations set expires_at = now() - interval '1 second'
                   where token_hash = $1";
    c.execute(run_out, &[&hash_token(late)]).await.unwrap();
    let preview = async |token: &str| {
        let shown = preview_invitation(c, &k, token).await.unwrap();
        shown.map(|p| (p.from.unwrap(), p.email))
    };
    let take = async |token: &str, who| use_invitation(c, &k, token, who).await.unwrap();
    let free_plans = async || -> Vec<Uuid> {
        let sql = "select a.person_id from grants g join billing_accounts a on a.id = g.account_id
                   where g.kind = 'free' order by g.created_at";
        let rows = c.query(sql, &[]).await.unwrap();
        rows.iter().map(|r| r.get(0)).collect()
    };
    let is = |a: &str, b: &str| Some((a.to_owned(), b.to_owned()));

    // It names who sent it.
    assert_eq!(
        preview(plain).await,
        is("e@example.test", "plain@example.test")
    );
    assert_eq!(
        preview(free).await,
        is("a@example.test", "free@example.test")
    );
    assert_eq!(preview(late).await, None);
    for bad in [late.as_str(), "made up"] {
        assert_eq!(take(bad, bob).await, None);
    }
    // Only the invitation with free sync gives it, to the one who joined with it.
    c.execute(
        "insert into billing_accounts (kind, person_id) values ('person', $1)",
        &[&eve],
    )
    .await
    .unwrap();
    assert_eq!(
        take(plain, eve).await.as_deref(),
        Some("plain@example.test")
    );
    assert!(free_plans().await.is_empty());
    assert_eq!(take(free, bob).await.as_deref(), Some("free@example.test"));
    assert_eq!(free_plans().await, [bob]);
    // The next one with the same link gets nothing.
    assert_eq!((preview(free).await, take(free, eve).await), (None, None));
    assert_eq!(free_plans().await, [bob]);
    // Everyone invited that way gets it, whoever has it already, also after a trial, and nobody
    // twice.
    let trial = "insert into grants (account_id, kind)
                 select id, 'trial' from billing_accounts where person_id = $1";
    c.execute(trial, &[&eve]).await.unwrap();
    take(&tokens[3], eve).await.unwrap();
    assert_eq!(free_plans().await, [bob, eve]);
    take(&tokens[4], bob).await.unwrap();
    assert_eq!(free_plans().await, [bob, eve]);

    // The link in the mail about a shared list, the same way.
    let share = async |n: u128, from: Uuid, via: &str, email: &str, for_: &str| {
        c.batch_execute(&format!(
            "begin;
             insert into spaces (id, kind) values ('{0}', 'list');
             insert into space_members (space_id, user_id, role) values ('{0}', '{from}', 'owner');
             commit;",
            Uuid::from_u128(n)
        ))
        .await
        .unwrap();
        let token = format!("token-{n}");
        c.execute(
            "insert into pending_shares
               (space_id, from_user, via, token_hash, email_enc, email_hmac, expires_at)
             values ($1, $2, $3, $4, $5, $6, now() + $7::text::interval)",
            &[
                &Uuid::from_u128(n),
                &from,
                &via,
                &hash_token(&token),
                &k.seal_email(email).unwrap(),
                &k.email_lookup(email).unwrap(),
                &for_,
            ],
        )
        .await
        .unwrap();
        token
    };
    let list = share(1, ann, "email", "x@example.test", "7 days").await;
    let other = share(2, eve, "email", "y@example.test", "7 days").await;
    let late = share(3, ann, "email", "z@example.test", "-1 second").await;
    let asked = share(4, ann, "admin", "q@example.test", "7 days").await;
    let preview = async |token: &str| {
        let shown = preview_pending_token(c, &k, token).await.unwrap();
        shown.map(|p| (p.from.unwrap(), p.email))
    };
    let take = async |token: &str| use_pending_token(c, &k, token).await.unwrap();
    assert_eq!(preview(&list).await, is("a@example.test", "x@example.test"));
    assert_eq!(
        preview(&other).await,
        is("e@example.test", "y@example.test")
    );
    for bad in [&late, &asked] {
        assert_eq!((preview(bad).await, take(bad).await), (None, None));
    }
    assert_eq!(take(&list).await.as_deref(), Some("x@example.test"));
    assert_eq!((preview(&list).await, take(&list).await), (None, None));
    assert_eq!(take(&other).await.as_deref(), Some("y@example.test"));

    // A handle (the link kept while the app installs) gives back its own link, once.
    let (one, two) = (
        create_join_handle(c, "link one").await.unwrap(),
        create_join_handle(c, "link two").await.unwrap(),
    );
    let claim = async |handle: &str| claim_join_handle(c, handle).await.unwrap();
    assert_eq!(claim("made up").await, None);
    assert_eq!(claim(&one).await.as_deref(), Some("link one"));
    assert_eq!(claim(&one).await, None);
    assert_eq!(claim(&two).await.as_deref(), Some("link two"));
    // What the database keeps of a link opens with its own handle only.
    let (one, two) = (
        create_join_handle(c, "link one").await.unwrap(),
        create_join_handle(c, "link two").await.unwrap(),
    );
    c.execute(
        "update join_handles set token_sealed =
           (select token_sealed from join_handles where handle_hash = $1) where handle_hash = $2",
        &[&hash_token(&one), &hash_token(&two)],
    )
    .await
    .unwrap();
    assert_eq!(claim(&two).await, None);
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
            &hash_token("code-1"),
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

    // Two people sign in to their apps at once, while somebody tries codes: each gets their own.
    let anna = auth::create_app_code(c, "anna's", "a", 60_000).await;
    let bob = auth::create_app_code(c, "bob's", "b", 60_000).await;
    assert_eq!(auth::take_app_code(c, "guess").await.unwrap(), None);
    for (code, token) in [(bob, "bob's"), (anna, "anna's")] {
        let taken = auth::take_app_code(c, &code.unwrap()).await.unwrap();
        assert_eq!(taken.unwrap().token, token);
    }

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
    let theirs = NewPasskey {
        user_id: other,
        ..extra
    };
    assert!(passkeys::add(c, &theirs).await.unwrap(), "a limit each");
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
    // What happens to one passkey happens to no other: 1 is changed, 2 used, 1 deleted.
    let others = async |changed: &'static [&'static str]| -> Vec<String> {
        c.query(
            "select p::text from passkeys p where id <> all($1) order by id",
            &[&changed],
        )
        .await
        .unwrap()
        .iter()
        .map(|r| r.get(0))
        .collect()
    };
    let before = others(&["pk-1", "pk-2"]).await;
    assert_eq!(before.len(), 19);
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
    assert_eq!(others(&["pk-1", "pk-2"]).await, before);
}

#[tokio::test]
async fn two_first_sign_ups_at_once_make_one_admin() {
    let Some(base) = base_url() else { return };
    let db = TestDb::create(&base).await;
    let mut clients = [db.pool.get().await.unwrap(), db.pool.get().await.unwrap()];
    let [first, second] = &mut clients;
    let sign_up = async |tx: &tokio_postgres::Transaction<'_>, email: &str| {
        create_password_user(tx, &key(), email, "hash", None, true, None)
            .await
            .unwrap()
            .unwrap();
    };
    let one = tokio_postgres::Client::transaction(first).await.unwrap();
    sign_up(&one, "a@example.test").await;
    // The second starts while the first hasn't committed, and waits for it.
    let other = async {
        let two = tokio_postgres::Client::transaction(second).await.unwrap();
        sign_up(&two, "b@example.test").await;
        two.commit().await.unwrap();
    };
    let commit = async {
        let watch = db.pool.get().await.unwrap();
        let waiting = "select exists (select 1 from pg_stat_activity
                       where datname = current_database() and wait_event_type = 'Lock')";
        let waits = async {
            while !watch
                .query_one(waiting, &[])
                .await
                .unwrap()
                .get::<_, bool>(0)
            {
                tokio::time::sleep(std::time::Duration::from_millis(10)).await;
            }
        };
        tokio::time::timeout(std::time::Duration::from_secs(20), waits)
            .await
            .expect("the second waits for the first");
        one.commit().await.unwrap();
    };
    tokio::join!(other, commit);
    let count = "select count(*) filter (where role = 'admin'), count(*) from users
                 where id::text not like 'b0b0b0b0%'";
    let client = db.pool.get().await.unwrap();
    let row = client.query_one(count, &[]).await.unwrap();
    let (admins, all): (i64, i64) = (row.get(0), row.get(1));
    assert_eq!((admins, all), (1, 2));
    drop((client, clients));
    db.finish().await;
}

#[tokio::test]
async fn stronger_password_settings_never_bring_back_a_password_just_changed() {
    let Some(base) = base_url() else { return };
    let db = TestDb::create(&base).await;
    let person = user(&db, "a@example.test").await.unwrap();
    let other = user(&db, "b@example.test").await.unwrap();
    let mut client = db.pool.get().await.unwrap();
    let hashes = async |c: &tokio_postgres::Client| -> Vec<Option<String>> {
        let rows = c
            .query(
                "select password_hash from users where id = any($1) order by id = $2",
                &[&vec![person, other], &other],
            )
            .await
            .unwrap();
        rows.iter().map(|r| r.get(0)).collect()
    };

    // The password was changed on another device while this one worked out the stronger hash of
    // the old one: the new password stays.
    assert!(
        !logins::strengthen_password(&mut client, person, "outdated", "new", &LOGIN_KDF, None)
            .await
            .unwrap()
    );
    let hash = || Some("hash".to_owned());
    assert_eq!(hashes(&client).await, [hash(), hash()]);

    // Unchanged, it's replaced: this person's only, also when another has the same.
    assert!(
        logins::strengthen_password(&mut client, person, "hash", "new", &LOGIN_KDF, None)
            .await
            .unwrap()
    );
    assert_eq!(hashes(&client).await, [Some("new".to_owned()), hash()]);
    drop(client);
    db.finish().await;
}

#[tokio::test]
async fn a_reset_ends_pairings_and_every_passkey_but_the_one_that_just_signed_in() {
    let Some(base) = base_url() else { return };
    let db = TestDb::create(&base).await;
    let person = user(&db, "a@example.test").await.unwrap();
    let other = user(&db, "b@example.test").await.unwrap();
    let client = db.pool.get().await.unwrap();
    let c: &tokio_postgres::Client = &client;
    for (who, prefix) in [(person, "a"), (other, "b")] {
        for (name, used) in [
            ("now", Some("1 minute")),
            ("old", Some("2 hours")),
            ("never", None),
        ] {
            c.execute(
                "insert into passkeys (id, user_id, public_key, last_used_at)
                 values ($1, $2, '\\x01', now() - $3::text::interval)",
                &[&format!("{prefix}-{name}"), &who, &used],
            )
            .await
            .unwrap();
        }
        let agent = agent_of(c, who).await;
        c.execute(
            "insert into handshakes (kind, id, user_id, agent_id, expires_at)
             values ('pairing', $1, $2, $3, now() + interval '5 minutes')",
            &[&format!("{prefix}-pair"), &who, &agent],
        )
        .await
        .unwrap();
    }
    let left = async |sql: &str| -> Vec<String> {
        let rows = c.query(sql, &[]).await.unwrap();
        rows.iter().map(|r| r.get(0)).collect()
    };
    let passkeys = "select id from passkeys order by id";
    let codes = "select id from handshakes order by id";

    // Whoever got at the account may have added a passkey or paired an agent: the passkey just
    // signed in with stays, one named but not used lately doesn't.
    let gone = logins::revoke_ways_in(c, person, Some("a-now"))
        .await
        .unwrap();
    assert_eq!((gone.api_keys, gone.agents, gone.passkeys), (0, 1, 2));
    assert_eq!(left(passkeys).await, ["a-now", "b-never", "b-now", "b-old"]);
    assert_eq!(left(codes).await, ["b-pair"]);
    logins::revoke_ways_in(c, other, Some("b-old"))
        .await
        .unwrap();
    assert_eq!(left(passkeys).await, ["a-now"]);
    c.execute(
        "insert into passkeys (id, user_id, public_key) values ('b-never', $1, '\\x01')",
        &[&other],
    )
    .await
    .unwrap();
    logins::revoke_ways_in(c, other, Some("b-never"))
        .await
        .unwrap();
    assert_eq!(left(passkeys).await, ["a-now"]);
    drop(client);
    db.finish().await;
}

#[tokio::test]
async fn a_confirmed_address_confirms_nobody_else_s() {
    let Some(base) = base_url() else { return };
    let db = TestDb::create(&base).await;
    let person = user(&db, "a@example.test").await.unwrap();
    user(&db, "b@example.test").await.unwrap();
    let client = db.pool.get().await.unwrap();
    let c: &tokio_postgres::Client = &client;
    c.execute("update users set email_verified = false", &[])
        .await
        .unwrap();
    logins::mark_email_verified(c, person).await.unwrap();
    let rows = c
        .query("select id from users where email_verified", &[])
        .await
        .unwrap();
    assert_eq!(
        rows.iter().map(|r| r.get(0)).collect::<Vec<Uuid>>(),
        [person]
    );
    drop(client);
    db.finish().await;
}

#[tokio::test]
async fn the_admins_list_counts_each_person_s_own_and_their_agents() {
    let Some(base) = base_url() else { return };
    let db = TestDb::create(&base).await;
    let ann = user(&db, "ann@example.test").await.unwrap();
    let ben = user(&db, "ben@example.test").await.unwrap();
    let client = db.pool.get().await.unwrap();
    let c: &tokio_postgres::Client = &client;
    let agent = agent_of(c, ann).await;
    c.execute(
        "insert into passkeys (id, user_id, public_key) values ('p', $1, '\\x01')",
        &[&ann],
    )
    .await
    .unwrap();
    // Ann owns one list and is in Ben's: each counts for its owner only.
    for (owner, guest, bytes, size) in [(ann, None, 10_i32, 1000_i64), (ben, Some(ann), 7, 300)] {
        let list: Uuid = c
            .query_one(
                "with s as (insert into spaces (id, kind) values (gen_random_uuid(), 'list')
                   returning id),
                 o as (insert into space_members (space_id, user_id, role)
                   select id, $1, 'owner' from s)
                 select id from s",
                &[&owner],
            )
            .await
            .unwrap()
            .get(0);
        if let Some(guest) = guest {
            c.execute(
                "insert into space_members (space_id, user_id, role) values ($1, $2, 'editor')",
                &[&list, &guest],
            )
            .await
            .unwrap();
        }
        c.execute(
            "insert into records (space_id, id, key_id, seq, ciphertext)
             values ($1, gen_random_uuid(), 'k', 1, decode(repeat('00', $2), 'hex'))",
            &[&list, &bytes],
        )
        .await
        .unwrap();
        c.execute(
            "insert into files (space_id, id, item_id, size)
             values ($1, gen_random_uuid(), gen_random_uuid(), $2)",
            &[&list, &size],
        )
        .await
        .unwrap();
    }
    // Ann's agent was here an hour ago, she and Ben long before; one of her devices ran out.
    for (who, seen, ends) in [
        (ann, "3 days", "1 day"),
        (ann, "4 days", "-1 day"),
        (agent, "1 hour", "1 day"),
        (ben, "5 days", "1 day"),
    ] {
        c.execute(
            "insert into sessions (user_id, token_hash, last_seen_at, expires_at)
             values ($1, sha256(gen_random_uuid()::text::bytea), now() - $2::text::interval,
               now() + $3::text::interval)",
            &[&who, &seen, &ends],
        )
        .await
        .unwrap();
    }
    let now = ensydo_server::two_step::now_ms();
    let list = admin::list_accounts(c, &key(), now).await.unwrap();
    let list = serde_json::to_value(list).unwrap();
    let seen: Vec<bool> = c
        .query(
            "select $1::text::timestamptz > now() - interval '2 hours'
             union all select $2::text::timestamptz > now() - interval '2 hours'",
            &[
                &list[0]["lastActiveAt"].as_str(),
                &list[1]["lastActiveAt"].as_str(),
            ],
        )
        .await
        .unwrap()
        .iter()
        .map(|r| r.get(0))
        .collect();
    assert_eq!(seen, [true, false], "{list}");
    let of = |i: usize| {
        let a = &list[i];
        [
            "email",
            "signIn",
            "dataBytes",
            "fileBytes",
            "devices",
            "agents",
        ]
        .map(|k| a[k].clone())
    };
    assert_eq!(list.as_array().unwrap().len(), 2, "agents aren't people");
    assert_eq!(
        serde_json::json!([of(0), of(1)]),
        serde_json::json!([
            ["ann@example.test", ["password", "passkey"], 10, 1000, 1, 1],
            ["ben@example.test", ["password"], 7, 300, 1, 0],
        ])
    );
    drop(client);
    db.finish().await;
}

#[tokio::test]
async fn an_admin_blocks_a_person_with_their_agents_and_no_agent_by_itself() {
    let Some(base) = base_url() else { return };
    let db = TestDb::create(&base).await;
    let [boss, second, person] = [
        user(&db, "a@example.test").await.unwrap(),
        user(&db, "b@example.test").await.unwrap(),
        user(&db, "c@example.test").await.unwrap(),
    ];
    let mut client = db.pool.get().await.unwrap();
    client
        .execute(
            "update users set role = 'admin' where id = any($1)",
            &[&vec![boss, second]],
        )
        .await
        .unwrap();
    let agent = agent_of(&client, person).await;
    for who in [boss, second, person, agent] {
        create_session(&**client, who, None, false, None, false)
            .await
            .unwrap();
    }
    let state = async |c: &tokio_postgres::Client, who: Uuid| -> (bool, bool, i64) {
        let r = c
            .query_one(
                "select role = 'admin', blocked_at is not null,
                   (select count(*) from sessions where user_id = u.id) from users u where id = $1",
                &[&who],
            )
            .await
            .unwrap();
        (r.get(0), r.get(1), r.get(2))
    };

    // An agent is its person's: no role or block of its own.
    assert_eq!(
        admin::update_account(&mut client, boss, agent, Some(true), None)
            .await
            .unwrap(),
        Some(ChangeError::NotFound)
    );
    assert_eq!(state(&client, agent).await, (false, false, 1));
    // Any other change leaves them signed in.
    for on in [true, false] {
        let done = admin::update_account(&mut client, boss, person, Some(on), None).await;
        assert_eq!(done.unwrap(), None);
        assert_eq!(state(&client, person).await, (on, false, 1));
    }
    // Blocked: out everywhere, their agents too, and no admin any more.
    for who in [person, second] {
        let done = admin::update_account(&mut client, boss, who, None, Some(true)).await;
        assert_eq!(done.unwrap(), None);
        assert_eq!(state(&client, who).await, (false, true, 0));
    }
    assert_eq!(state(&client, agent).await.2, 0);
    // The last admin that can still sign in stays one.
    client
        .execute("update users set role = 'admin' where id = $1", &[&second])
        .await
        .unwrap();
    assert_eq!(
        admin::update_account(&mut client, boss, boss, Some(false), None)
            .await
            .unwrap(),
        Some(ChangeError::LastAdmin)
    );
    assert_eq!(state(&client, boss).await, (true, false, 1));
    drop(client);
    db.finish().await;
}

#[tokio::test]
async fn admins_see_who_is_still_waiting_to_be_let_in() {
    let Some(base) = base_url() else { return };
    let db = TestDb::create(&base).await;
    let ann = user(&db, "ann@example.test").await.unwrap();
    let ben = user(&db, "ben@example.test").await.unwrap();
    let mut client = db.pool.get().await.unwrap();
    for (email, via, ends, by) in [
        ("new@example.test", "admin", "1 day", ann),
        ("new@example.test", "admin", "1 day", ben),
        ("used@example.test", "admin", "1 day", ben),
        // Not theirs to answer: sent by email, too old, or in already.
        ("mail@example.test", "email", "1 day", ann),
        ("late@example.test", "admin", "-1 day", ann),
        ("ben@example.test", "admin", "1 day", ann),
    ] {
        client
            .execute(
                "insert into pending_shares
                   (space_id, from_user, via, expires_at, email_enc, email_hmac)
                 select space_id, user_id, $2, now() + $3::text::interval, $4, $5
                 from space_members where user_id = $1",
                &[
                    &by,
                    &via,
                    &ends,
                    &key().seal_email(email).unwrap(),
                    &key().email_lookup(email).unwrap(),
                ],
            )
            .await
            .unwrap();
    }
    let waiting = async |c: &deadpool_postgres::Client| -> serde_json::Value {
        let all = admin::join_requests(c, &key()).await.unwrap();
        let all = serde_json::to_value(all).unwrap();
        all.as_array()
            .unwrap()
            .iter()
            .map(|r| serde_json::json!([r["email"], r["requestedBy"], r["invitedAt"].is_string()]))
            .collect()
    };
    let expected = |invited: bool| {
        serde_json::json!([
            [
                "new@example.test",
                ["ann@example.test", "ben@example.test"],
                invited
            ],
            ["used@example.test", ["ben@example.test"], false],
        ])
    };
    assert_eq!(waiting(&client).await, expected(false));
    // Invited: only the one it's for, and only while the invitation still works.
    create_invitation(&mut client, &key(), "used@example.test", None, None, false)
        .await
        .unwrap();
    client
        .execute("update invitations set used_at = now()", &[])
        .await
        .unwrap();
    create_invitation(&mut client, &key(), "new@example.test", None, None, false)
        .await
        .unwrap();
    assert_eq!(waiting(&client).await, expected(true));
    client
        .execute("update invitations set expires_at = now()", &[])
        .await
        .unwrap();
    assert_eq!(waiting(&client).await, expected(false));
    drop(client);
    db.finish().await;
}
