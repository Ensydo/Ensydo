//! Changing the data key against a real Postgres: everything stored under it is found and moved,
//! a change that fails or is cut off leaves nothing changed, instances at once, a server still on
//! the old key, and the way back. The sign-ins over HTTP are in ts-tests/data-key-change.test.ts.
//!
//! Needs `TEST_DATABASE_URL` (as tests/http.rs); without it every test passes doing nothing
//! (except on CI, `CI=true`, where it fails).

#![expect(
    clippy::unwrap_used,
    reason = "tests: the helpers outside #[test] fns may panic too"
)]

use std::collections::BTreeSet;
use std::sync::Arc;
use std::time::{Duration, SystemTime};

use deadpool_postgres::Pool;
use ensydo_server::admin_cli::{CliIo, run_cli};
use ensydo_server::auth::{create_password_user, find_password_user, hash_token, new_token};
use ensydo_server::config::{Env, TrialConfig};
use ensydo_server::data_key::DataKey;
use ensydo_server::data_key_change::{data_key_columns, verify};
use ensydo_server::data_key_check::{
    Checked, DataKeyCheckError, May, Settled, check_data_key, prepare_data_key,
};
use ensydo_server::db;
use ensydo_server::login_devices::{is_login_device, new_login_device};
use ensydo_server::push::reminders::{TICK, send_due_reminders};
use ensydo_server::push::{BoxFuture, Delivery, PushError, PushSend, Sent, Subscription};
use ensydo_server::trial::{
    NoTrial, TrialFrom, legacy_trial_email_hash, start_trial, trial_email_hash,
};
use ensydo_server::two_step::{Used, check_code, now_ms};
use uuid::Uuid;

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

macro_rules! with_db {
    ($name:ident, $body:expr) => {
        #[tokio::test]
        async fn $name() {
            let Some(admin) = admin_url() else { return };
            let name = format!(
                "ensydo_key_{}",
                new_token().to_lowercase().replace(['-', '_'], "")
            );
            admin_exec(&admin, &format!("create database {name}")).await;
            let url = match admin.rsplit_once('/') {
                Some((base, _)) => format!("{base}/{name}"),
                None => panic!("TEST_DATABASE_URL has no database"),
            };
            let pool = db::connect(&url).unwrap();
            db::migrate(&mut pool.get().await.unwrap()).await.unwrap();
            let run = $body;
            let () = run(pool, url).await;
            admin_exec(&admin, &format!("drop database {name} with (force)")).await;
        }
    };
}

fn key(n: u8) -> DataKey {
    DataKey::new(&[n; 32]).unwrap()
}

fn setting(n: u8) -> String {
    ensydo_server::data_key::base64(&[n; 32])
}

async fn settle(
    pool: &Pool,
    new: u8,
    old: Option<u8>,
    may: May,
) -> Result<Settled, DataKeyCheckError> {
    let mut db = pool.get().await.unwrap();
    check_data_key(&mut db, &key(new), old.map(key).as_ref(), may).await
}

/// Changes the key from `old` to `new`: the key as the database knows it.
async fn changed(pool: &Pool, new: u8, old: u8) -> DataKey {
    let settled = settle(pool, new, Some(old), May::Change).await.unwrap();
    assert!(matches!(settled.checked, Checked::Changed(_)));
    settled.key
}

/// Until something waits for a lock on `table`.
async fn waits_for(pool: &Pool, table: &str) {
    let db = pool.get().await.unwrap();
    for tries in 0.. {
        assert!(tries < 400, "nothing waits for {table}");
        let n: i64 = db
            .query_one(
                "select count(*) from pg_locks
                 where not granted and relation = $1::text::regclass",
                &[&table],
            )
            .await
            .unwrap()
            .get(0);
        if n > 0 {
            return;
        }
        tokio::time::sleep(Duration::from_millis(10)).await;
    }
}

/// What the release before this feature does with its key at a start: only ID 1, stored when
/// it's missing.
async fn release_before_starts(pool: &Pool, key: &DataKey) -> bool {
    let db = pool.get().await.unwrap();
    let check = key.check().unwrap();
    db.execute(
        "insert into data_key_check (key_id, check_value) values (1, $1)
         on conflict (key_id) do nothing",
        &[&check],
    )
    .await
    .unwrap();
    let row = db
        .query_one(
            "select check_value from data_key_check where key_id = 1",
            &[],
        )
        .await
        .unwrap();
    row.get::<_, Vec<u8>>(0) == check
}

/// Now, by the wall clock, and a little: what the database just wrote as past is due.
#[expect(clippy::disallowed_methods, reason = "tests claim what is due now")]
fn later() -> SystemTime {
    SystemTime::now() + Duration::from_secs(5)
}

static SCREENSHOT: [u8; 100_000] = [42; 100_000];

/// What [`fill`] made.
struct Filled {
    user: Uuid,
    message: Uuid,
}

/// A person with everything the server keeps under the data key, and one without an address.
async fn fill(pool: &Pool, key: &DataKey) -> Filled {
    let db = pool.get().await.unwrap();
    let user = create_password_user(&**db, key, "a@example.test", "hash", None, true, None)
        .await
        .unwrap()
        .unwrap();
    // The apps choose these IDs: the nil UUID, which sorts first, must not be passed over.
    let (thread, message) = (Uuid::nil(), Uuid::nil());
    let email = key.seal_email("a@example.test").unwrap();
    let hmac = key.email_lookup("a@example.test").unwrap();
    let seal = |context: String, value: &[u8]| key.seal(&context, value).unwrap();
    db.execute("insert into users (role) values ('user')", &[])
        .await
        .unwrap();
    // The same address once more, without a lookup value: what migration 052 left of duplicates.
    let again = key.seal_email("a@example.test").unwrap();
    db.execute("insert into users (email_enc) values ($1)", &[&again])
        .await
        .unwrap();
    db.execute(
        "update users set oidc_sub_hmac = $2 where id = $1",
        &[&user, &key.lookup("sub", "x").unwrap()],
    )
    .await
    .unwrap();
    db.execute(
        "insert into totp_factors (user_id, secret_enc, confirmed_at) values ($1, $2, now())",
        &[&user, &seal(format!("totp:{user}"), &[5; 20])],
    )
    .await
    .unwrap();
    for hash in [
        key.lookup("backup", &format!("{user}\0aaaaa11111"))
            .unwrap(),
        key.lookup("backup", &format!("{user}\0bbbbb22222"))
            .unwrap(),
        // From before the data key.
        hash_token("ensydo backup code\0ccccc33333"),
        hash_token("ensydo backup code\0ddddd44444"),
    ] {
        db.execute(
            "insert into totp_backup_codes (user_id, code_hash) values ($1, $2)",
            &[&user, &hash],
        )
        .await
        .unwrap();
    }
    db.execute(
        "insert into feedback_threads
           (id, key_hash, user_id, email_enc, locale, mode, device_enc, draft_enc)
         values ($1, '\\x01', $2, $3, 'en', 'synced', $4, $5)",
        &[
            &thread,
            &user,
            &email,
            &seal(format!("feedback.device:{thread}"), b"{}"),
            &seal(format!("feedback.draft:{thread}"), b"draft"),
        ],
    )
    .await
    .unwrap();
    db.execute(
        "insert into feedback_messages (id, thread_id, team, body_enc, error_enc, screenshot_enc)
         values ($1, $2, false, $3, $4, $5)",
        &[
            &message,
            &thread,
            &seal(format!("feedback.body:{message}"), b"body"),
            &seal(format!("feedback.error:{message}"), b"error"),
            &seal(format!("feedback.screenshot:{message}"), &SCREENSHOT),
        ],
    )
    .await
    .unwrap();
    db.execute(
        "insert into invitations (token_hash, email_enc, email_hmac, invited_by, expires_at)
         values ('\\x01', $1, $2, $3, now() + interval '1 day')",
        &[&email, &hmac, &user],
    )
    .await
    .unwrap();
    db.execute(
        "insert into pending_shares (space_id, from_user, email_enc, email_hmac, via, expires_at)
         values ($1, $1, $2, $3, 'email', now() + interval '1 day')",
        &[&user, &email, &hmac],
    )
    .await
    .unwrap();
    db.execute(
        "insert into email_codes (purpose, email_hmac, code_hash, expires_at)
         values ('signup', $1, '\\x01', now() + interval '1 day')",
        &[&hmac],
    )
    .await
    .unwrap();
    db.execute(
        "insert into rate_limits (key, count, since) values ($1, 1, now())",
        &[&key.lookup("limit", "x").unwrap()],
    )
    .await
    .unwrap();
    for hash in [
        trial_email_hash(key, "gone@example.test").unwrap(),
        key.lookup(
            "trial-sha256",
            &legacy_trial_email_hash("older@example.test"),
        )
        .unwrap()
        .iter()
        .map(|b| format!("{b:02x}"))
        .collect(),
        // From before the data key, not keyed yet.
        legacy_trial_email_hash("oldest@example.test"),
    ] {
        db.execute(
            "insert into trial_emails (email_hash) values ($1)",
            &[&hash],
        )
        .await
        .unwrap();
    }
    Filled { user, message }
}

/// Gives `user` a backup code whose stored hash is `hash`.
async fn add_code(pool: &Pool, user: Uuid, hash: Vec<u8>) {
    let db = pool.get().await.unwrap();
    let insert = "insert into totp_backup_codes (user_id, code_hash) values ($1, $2)";
    db.execute(insert, &[&user, &hash]).await.unwrap();
}

/// The hash a key keeps for a backup code (without its dash).
fn code_of(key: &DataKey, user: Uuid, code: &str) -> Vec<u8> {
    key.lookup("backup", &format!("{user}\0{code}")).unwrap()
}

/// Everything in the tables the data key is about, and their constraints.
async fn snapshot(pool: &Pool) -> Vec<String> {
    let db = pool.get().await.unwrap();
    let mut tables: BTreeSet<&str> = data_key_columns().into_iter().map(|(t, _)| t).collect();
    tables.insert("data_key_check");
    let mut all = Vec::new();
    for table in tables {
        let row = db
            .query_one(
                &format!(
                    "select coalesce(string_agg(t::text, ';' order by t::text), '') from {table} t"
                ),
                &[],
            )
            .await
            .unwrap();
        all.push(format!("{table}: {}", row.get::<_, String>(0)));
    }
    let row = db
        .query_one(
            "select coalesce(string_agg(conname, ',' order by conname), '') from pg_constraint
             where conname like 'data_key_current_%'",
            &[],
        )
        .await
        .unwrap();
    all.push(row.get(0));
    all
}

async fn trial(pool: &Pool, key: &DataKey, email: &str) -> Option<NoTrial> {
    let mut db = pool.get().await.unwrap();
    let user = create_password_user(&**db, key, email, "hash", None, true, None)
        .await
        .unwrap()
        .unwrap();
    let config = TrialConfig {
        days: 14,
        keep_days: 7,
        files_bytes: 1,
        daily_cap: 0,
    };
    let started = start_trial(&mut db, key, &config, user, TrialFrom::default(), now_ms())
        .await
        .unwrap();
    started.err()
}

with_db!(
    every_column_with_a_sealed_or_keyed_value_is_moved,
    async |pool: Pool, _| {
        // A new `*_enc` or `*_hmac` column belongs in data_key_change.rs, or a change of the key
        // would leave it unreadable.
        let db = pool.get().await.unwrap();
        let known: BTreeSet<(String, String)> = data_key_columns()
            .into_iter()
            .map(|(t, c)| (t.to_owned(), c.to_owned()))
            .collect();
        let rows = db
            .query(
                "select table_name::text, column_name::text from information_schema.columns
             where table_schema = 'public' and column_name ~ '_(enc|hmac)$'",
                &[],
            )
            .await
            .unwrap();
        assert!(!rows.is_empty());
        for row in rows {
            let column = (row.get(0), row.get(1));
            assert!(known.contains(&column), "{column:?} isn't moved");
        }
    }
);

with_db!(
    a_change_moves_everything_and_so_does_the_way_back,
    async |pool: Pool, _| {
        let first = settle(&pool, 1, None, May::Change).await.unwrap();
        assert_eq!(first.checked, Checked::Stored);
        let Filled { user, message } = fill(&pool, &first.key).await;
        let db = pool.get().await.unwrap();
        let report = verify(&**db, &first.key).await.unwrap();
        let device = new_login_device(&first.key, "a@example.test").unwrap();

        add_code(&pool, user, code_of(&first.key, user, "eeeee55555")).await;
        let second = changed(&pool, 2, 1).await;
        assert_eq!(second.id(), 2);
        add_code(&pool, user, code_of(&second, user, "fffff66666")).await;
        let after = verify(&**db, &second).await.unwrap();
        assert_eq!(after.opened, report.opened);
        assert_eq!(after.opened, 11);
        assert!(verify(&**db, &first.key).await.is_err());
        let found = find_password_user(&**db, &second, "A@example.test")
            .await
            .unwrap();
        assert_eq!(found.unwrap().id, user);
        let shot: Vec<u8> = db
            .query_one(
                "select screenshot_enc from feedback_messages where id = $1",
                &[&message],
            )
            .await
            .unwrap()
            .get(0);
        let context = format!("feedback.screenshot:{message}");
        assert_eq!(second.open(&context, &shot).unwrap(), SCREENSHOT);
        assert!(is_login_device(&first.key, "a@example.test", Some(&device)));
        assert!(!is_login_device(&second, "a@example.test", Some(&device)));

        // Backup codes from before the change and from before the data key, each once.
        for code in ["aaaaa-11111", "ccccc-33333"] {
            let used = check_code(&**db, &second, user, code, now_ms())
                .await
                .unwrap();
            assert_eq!(used, Some(Used::Backup), "{code}");
            let again = check_code(&**db, &second, user, code, now_ms())
                .await
                .unwrap();
            assert_eq!(again, None, "{code}");
        }
        // Addresses that had a trial get no second one, a new one does.
        assert_eq!(
            trial(&pool, &second, "gone@example.test").await,
            Some(NoTrial::Used)
        );
        assert_eq!(
            trial(&pool, &second, "older@example.test").await,
            Some(NoTrial::Used)
        );
        assert_eq!(trial(&pool, &second, "new@example.test").await, None);

        // Started again, with the old key still set and without it: nothing to do.
        for old in [Some(1), None] {
            let same = settle(&pool, 2, old, May::Change).await.unwrap();
            assert_eq!((same.checked, same.key.id()), (Checked::Ok, 2));
        }

        // Back to the first key: its old ID, which is the only one the release before knows.
        let back = changed(&pool, 1, 2).await;
        assert_eq!(back.id(), 1);
        add_code(&pool, user, code_of(&back, user, "ggggg77777")).await;
        verify(&**db, &back).await.unwrap();
        for code in ["bbbbb-22222", "ddddd-44444"] {
            let used = check_code(&**db, &back, user, code, now_ms())
                .await
                .unwrap();
            assert_eq!(used, Some(Used::Backup), "{code}");
        }
        let mut client = pool.get().await.unwrap();
        // The unkeyed trial row is keyed by the start.
        let prepared = prepare_data_key(&mut client, &key(1), None, May::Change)
            .await
            .unwrap();
        assert_eq!(prepared.keyed_trials, 1);
        for email in ["gone2@example.test", "oldest@example.test"] {
            let expected = (email == "oldest@example.test").then_some(NoTrial::Used);
            assert_eq!(trial(&pool, &back, email).await, expected, "{email}");
        }
        let had = trial(&pool, &back, "new+again@example.test").await;
        assert_eq!(had, Some(NoTrial::Used));
        // What the release before does at its start and at a sign-in.
        let plain = key(1);
        assert!(release_before_starts(&pool, &plain).await);
        assert!(!release_before_starts(&pool, &key(2)).await);
        let found = find_password_user(&**db, &plain, "a@example.test")
            .await
            .unwrap();
        assert_eq!(found.unwrap().id, user);

        // A third key gets an ID of its own.
        let third = changed(&pool, 3, 1).await;
        assert_eq!(third.id(), 3);
        verify(&**db, &third).await.unwrap();
        // Codes made at every step count, each once.
        for code in ["eeeee-55555", "fffff-66666", "ggggg-77777"] {
            let used = check_code(&**db, &third, user, code, now_ms())
                .await
                .unwrap();
            assert_eq!(used, Some(Used::Backup), "{code}");
            let again = check_code(&**db, &third, user, code, now_ms())
                .await
                .unwrap();
            assert_eq!(again, None, "{code}");
        }
        assert_eq!(
            trial(&pool, &third, "oldest+x@example.test").await,
            Some(NoTrial::Used)
        );
    }
);

/// A push service nobody is subscribed to.
struct NoPush;
impl PushSend for NoPush {
    fn send<'a>(
        &'a self,
        _: &'a Subscription,
        _: &'a str,
        _: Delivery<'a>,
    ) -> BoxFuture<'a, Result<Sent, PushError>> {
        Box::pin(async { Ok(Sent::Ok) })
    }
}

with_db!(
    a_server_on_the_old_key_leaves_the_reminders_to_the_new_one,
    async |pool: Pool, url: String| {
        let first = settle(&pool, 1, None, May::Change).await.unwrap().key;
        let Filled { user, .. } = fill(&pool, &first).await;
        let db = pool.get().await.unwrap();
        db.execute("delete from reminders", &[]).await.unwrap();
        let due = async |token: &str| {
            db.execute(
                "insert into reminders (user_id, token, fire_at)
                 values ($1, $2, now() - interval '1 minute')",
                &[&user, &token],
            )
            .await
            .unwrap();
        };
        let tick = |id: u8| {
            let pool = pool.clone();
            async move {
                send_due_reminders(&pool, id, Arc::new(NoPush), later(), None, TICK)
                    .await
                    .unwrap()
            }
        };
        due("before").await;
        assert_eq!(tick(first.id()).await, 1);

        // Due while the change runs, which is held here at its first table's lock.
        due("during").await;
        let (mut holder, conn) = tokio_postgres::connect(&url, tokio_postgres::NoTls)
            .await
            .unwrap();
        tokio::spawn(conn);
        let held = holder.transaction().await.unwrap();
        held.batch_execute("lock table users in share mode")
            .await
            .unwrap();
        let change = tokio::spawn({
            let pool = pool.clone();
            async move { changed(&pool, 2, 1).await }
        });
        waits_for(&pool, "users").await;
        let old = tokio::spawn(tick(first.id()));
        waits_for(&pool, "data_key_check").await;
        held.rollback().await.unwrap();
        let second = change.await.unwrap();
        assert_eq!(old.await.unwrap(), 0);

        due("after").await;
        assert_eq!(tick(first.id()).await, 0);
        assert_eq!(tick(second.id()).await, 2);
        // And the way back.
        due("back").await;
        let back = changed(&pool, 1, 2).await;
        assert_eq!(tick(second.id()).await, 0);
        assert_eq!(tick(back.id()).await, 1);
    }
);

with_db!(
    a_start_that_waited_for_the_change_sees_it_under_any_isolation,
    async |pool: Pool, url: String| {
        settle(&pool, 1, None, May::Change).await.unwrap();
        let (mut old, conn) = tokio_postgres::connect(&url, tokio_postgres::NoTls)
            .await
            .unwrap();
        tokio::spawn(conn);
        old.batch_execute("set default_transaction_isolation = 'repeatable read'")
            .await
            .unwrap();
        // The change, held at its first table's lock until the old server's start waits for it.
        let mut holder = pool.get().await.unwrap();
        let held = holder.transaction().await.unwrap();
        held.batch_execute("lock table users in share mode")
            .await
            .unwrap();
        let change = tokio::spawn({
            let pool = pool.clone();
            async move { changed(&pool, 2, 1).await }
        });
        waits_for(&pool, "users").await;
        let start =
            tokio::spawn(async move { check_data_key(&mut old, &key(1), None, May::Store).await });
        waits_for(&pool, "data_key_check").await;
        held.rollback().await.unwrap();
        change.await.unwrap();
        let refused = start.await.unwrap();
        assert!(matches!(refused, Err(DataKeyCheckError::Retired)));
    }
);

with_db!(a_server_on_the_old_key_cant_write, async |pool: Pool, _| {
    let old = settle(&pool, 1, None, May::Change).await.unwrap().key;
    let user = fill(&pool, &old).await.user;
    let new = changed(&pool, 2, 1).await;
    let db = pool.get().await.unwrap();
    // Still running with the old key: no second account for an address, nor any other row.
    for email in ["a@example.test", "b@example.test"] {
        let made = create_password_user(&**db, &old, email, "hash", None, true, None).await;
        assert!(made.is_err(), "{email}");
    }
    let limit = old.lookup("limit", "y").unwrap();
    let insert = "insert into rate_limits (key, count, since) values ($1, 1, now())";
    assert!(db.execute(insert, &[&limit]).await.is_err());
    let code = old.lookup("backup", "x").unwrap();
    let insert = "insert into totp_backup_codes (user_id, code_hash) values ($1, $2)";
    assert!(db.execute(insert, &[&user, &code]).await.is_err());
    let mail = "update users set email_enc = $1 where id = $2";
    let sealed = old.seal_email("a@example.test").unwrap();
    assert!(db.execute(mail, &[&sealed, &user]).await.is_err());
    verify(&**db, &new).await.unwrap();
    // The new key knows the address is taken.
    let made = create_password_user(&**db, &new, "a@example.test", "hash", None, true, None)
        .await
        .unwrap();
    assert_eq!(made, None);

    // It can't start again either: this release says why, the one before finds no check value.
    let refused = settle(&pool, 1, None, May::Change).await;
    assert!(matches!(refused, Err(DataKeyCheckError::Retired)));
    for n in [1, 2] {
        assert!(!release_before_starts(&pool, &key(n)).await, "key {n}");
    }
});

with_db!(
    a_change_that_cant_be_made_changes_nothing,
    async |pool: Pool, _| {
        let first = settle(&pool, 1, None, May::Change).await.unwrap().key;
        let Filled { user, message } = fill(&pool, &first).await;
        let before = snapshot(&pool).await;
        // The new key alone, a wrong old key, and a start that mustn't change it.
        let refused = settle(&pool, 2, None, May::Change).await;
        assert!(matches!(refused, Err(DataKeyCheckError::Mismatch)));
        let refused = settle(&pool, 2, Some(3), May::Change).await;
        assert!(matches!(refused, Err(DataKeyCheckError::NeitherKey)));
        let refused = settle(&pool, 2, Some(1), May::Store).await;
        assert!(matches!(refused, Err(DataKeyCheckError::NotChanged)));
        assert_eq!(snapshot(&pool).await, before);

        // Values that don't open: the change stops and names the row, and all stays as it was.
        let db = pool.get().await.unwrap();
        let broken = [
        (
            "feedback_messages.screenshot_enc",
            format!("update feedback_messages set screenshot_enc = body_enc where id = '{message}'"),
            format!("data key: feedback_messages.screenshot_enc of row {message} doesn't open with the key"),
        ),
        (
            "users.email_hmac",
            format!("update users set email_hmac = '\\x01ff' where id = '{user}'"),
            format!("data key: users.email_enc of row {user} has another address's lookup value"),
        ),
        (
            "users.email_enc",
            format!("update users set email_enc = null where id = '{user}'"),
            format!("data key: users.email_enc of row {user} has a lookup value but no address"),
        ),
        (
            "totp_backup_codes.code_hash",
            "update totp_backup_codes set code_hash = '\\x07ff' where octet_length(code_hash) = 32
               and code_hash = (select code_hash from totp_backup_codes where octet_length(code_hash) = 32 order by 1 limit 1)"
                .to_owned(),
            "data key: totp_backup_codes.code_hash has values of another key".to_owned(),
        ),
        (
            "trial_emails.email_hash",
            "update trial_emails set email_hash = '07ff' where length(email_hash) = 64".to_owned(),
            "data key: trial_emails.email_hash has values of another key".to_owned(),
        ),
    ];
        for (what, breaks, message) in broken {
            // Kept to put the rows back.
            let (table, column) = what.split_once('.').unwrap();
            db.batch_execute(&format!(
                "create table kept as select * from {table}; {breaks}"
            ))
            .await
            .unwrap();
            let before = snapshot(&pool).await;
            let refused = settle(&pool, 2, Some(1), May::Change).await.unwrap_err();
            assert_eq!(refused.to_string(), message);
            assert_eq!(snapshot(&pool).await, before, "{what}");
            assert_eq!(
                verify(&**db, &first).await.unwrap_err().to_string(),
                message
            );
            let back = match table {
                "users" | "feedback_messages" => format!(
                    "update {table} t set {column} = k.{column} from kept k where k.id = t.id"
                ),
                _ => format!("delete from {table}; insert into {table} select * from kept"),
            };
            db.batch_execute(&format!("{back}; drop table kept"))
                .await
                .unwrap();
        }
        assert_eq!(snapshot(&pool).await, before);
        changed(&pool, 2, 1).await;
    }
);

with_db!(
    a_change_cut_off_is_made_by_the_next_start,
    async |pool: Pool, url: String| {
        let first = settle(&pool, 1, None, May::Change).await.unwrap().key;
        fill(&pool, &first).await;
        let db = pool.get().await.unwrap();
        // It hangs near its end, with nearly everything moved, and its connection dies there.
        db.batch_execute(
            "create function hang() returns trigger language plpgsql as
           $$ begin perform pg_sleep(60); return new; end $$;
         create trigger hang before update on data_key_check for each row execute function hang()",
        )
        .await
        .unwrap();
        let before = snapshot(&pool).await;
        // On a connection of its own, so the pool keeps none that's dead.
        let (mut own, conn) = tokio_postgres::connect(&url, tokio_postgres::NoTls)
            .await
            .unwrap();
        tokio::spawn(conn);
        let cut = tokio::spawn(async move {
            check_data_key(&mut own, &key(2), Some(&key(1)), May::Change).await
        });
        for tries in 0.. {
            assert!(tries < 400, "the change didn't get there");
            let killed = db
                .execute(
                    "select pg_terminate_backend(pid) from pg_stat_activity
                 where datname = current_database() and wait_event = 'PgSleep'",
                    &[],
                )
                .await
                .unwrap();
            if killed > 0 {
                break;
            }
            tokio::time::sleep(Duration::from_millis(50)).await;
        }
        assert!(cut.await.unwrap().is_err());
        assert_eq!(snapshot(&pool).await, before);
        verify(&**db, &first).await.unwrap();
        db.batch_execute("drop trigger hang on data_key_check")
            .await
            .unwrap();
        let second = changed(&pool, 2, 1).await;
        verify(&**db, &second).await.unwrap();
    }
);

with_db!(
    two_starts_at_once_and_a_request_in_flight,
    async |pool: Pool, _| {
        let first = settle(&pool, 1, None, May::Change).await.unwrap().key;
        let user = fill(&pool, &first).await.user;
        // A server on the old key is in the middle of a write: the change waits and takes it along.
        let mut busy = pool.get().await.unwrap();
        let tx = busy.transaction().await.unwrap();
        let (sealed, hmac) = (
            first.seal_email("moved@example.test").unwrap(),
            first.email_lookup("moved@example.test").unwrap(),
        );
        tx.execute(
            "update users set email_enc = $2, email_hmac = $3 where id = $1",
            &[&user, &sealed, &hmac],
        )
        .await
        .unwrap();
        let starts = async {
            tokio::join!(
                settle(&pool, 2, Some(1), May::Change),
                settle(&pool, 2, Some(1), May::Change)
            )
        };
        let request = async {
            tokio::time::sleep(Duration::from_millis(500)).await;
            tx.commit().await.unwrap();
        };
        let ((a, b), ()) = tokio::join!(starts, request);
        let (a, b) = (a.unwrap(), b.unwrap());
        let changes = [&a, &b]
            .iter()
            .filter(|s| matches!(s.checked, Checked::Changed(_)))
            .count();
        assert_eq!(changes, 1, "one changes it, the other finds it changed");
        let db = pool.get().await.unwrap();
        for settled in [a, b] {
            assert_eq!(settled.key.id(), 2);
            let found = find_password_user(&**db, &settled.key, "moved@example.test")
                .await
                .unwrap();
            assert_eq!(found.unwrap().id, user);
            // Both know the key before, so backup codes from then count.
            let hashes = settled.key.lookup_all("backup", "x").unwrap();
            assert_eq!(hashes.len(), 2);
        }
    }
);

async fn cli(url: &str, command: &str, new: u8, old: Option<u8>) -> (u8, String) {
    let mut env: Env = [
        ("DATABASE_URL".to_owned(), url.to_owned()),
        ("ENSYDO_DATA_KEY".to_owned(), setting(new)),
    ]
    .into();
    if let Some(old) = old {
        env.insert("ENSYDO_DATA_KEY_OLD".to_owned(), setting(old));
    }
    let (mut out, mut err) = (String::new(), String::new());
    let code = run_cli(
        &[command.to_owned()],
        CliIo {
            env: &env,
            out: &mut |line| out.push_str(line),
            err: &mut |line| err.push_str(line),
            password: &mut || Ok(String::new()),
        },
    )
    .await;
    (code, out + &err)
}

with_db!(
    the_admin_commands_change_and_check_it,
    async |pool: Pool, url: String| {
        // Checking writes nothing, so it can't be what gives a database its key.
        let (code, said) = cli(&url, "check-data-key", 1, None).await;
        assert_eq!(code, 1);
        assert!(said.contains("has no data key yet"), "{said}");
        let first = settle(&pool, 1, None, May::Change).await.unwrap().key;
        fill(&pool, &first).await;
        let (code, said) = cli(&url, "change-data-key", 2, None).await;
        assert_eq!(code, 1);
        assert!(said.starts_with("ENSYDO_DATA_KEY_OLD is not set"), "{said}");
        // The other commands never change it by themselves.
        // The two keys swapped: not a word that could pass for the change.
        for command in ["change-data-key", "check-data-key"] {
            let (code, said) = cli(&url, command, 1, Some(2)).await;
            assert_eq!(code, 1);
            assert!(said.contains("never had ENSYDO_DATA_KEY_OLD"), "{said}");
            assert!(!said.contains("isn't needed"), "{said}");
        }
        for command in ["formats", "check-data-key"] {
            let (code, said) = cli(&url, command, 2, Some(1)).await;
            assert_eq!(code, 1);
            assert!(said.contains("the data key isn't changed yet"), "{said}");
        }
        let (code, said) = cli(&url, "change-data-key", 2, Some(1)).await;
        assert_eq!(code, 0, "{said}");
        assert!(
        said.starts_with("data key: changed. Everything is under ENSYDO_DATA_KEY alone (key ID 2; 11 sealed values opened,"),
        "{said}"
    );
        let (code, said) = cli(&url, "change-data-key", 2, Some(1)).await;
        assert_eq!(
            (code, said.contains("nothing to change")),
            (0, true),
            "{said}"
        );
        let (code, said) = cli(&url, "check-data-key", 2, None).await;
        assert_eq!(code, 0, "{said}");
        assert!(
            said.starts_with("Everything is under ENSYDO_DATA_KEY alone"),
            "{said}"
        );
        let (code, _) = cli(&url, "formats", 2, None).await;
        assert_eq!(code, 0);
        let (code, said) = cli(&url, "check-data-key", 1, None).await;
        assert_eq!(code, 1);
        assert!(said.contains("a key this database had before"), "{said}");
    }
);
