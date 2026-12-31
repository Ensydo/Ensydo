//! Integration tests for `ensydo_server::db`, against a real Postgres. They need `TEST_DATABASE_URL`, a URL of a database the tests may
//! create and drop other databases from (e.g. `postgres://ensydo:dev@localhost:5432/ensydo_rs`).
//! When it is unset, every test returns early and passes without doing anything, except on CI
//! (`CI=true`), where that fails.

#![expect(
    clippy::unwrap_used,
    reason = "tests: the helpers outside #[test] fns may panic too"
)]

use ensydo_server::db::{self, locks};
use ensydo_server::random;
use sha2::{Digest as _, Sha256};
use tokio_postgres::{Client, NoTls};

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

/// A fresh database of its own, dropped by `finish`.
struct TestDb {
    admin: Client,
    name: String,
    url: String,
}

impl TestDb {
    async fn create(base: &str) -> TestDb {
        let (admin, conn) = tokio_postgres::connect(base, NoTls).await.unwrap();
        tokio::spawn(conn);
        let suffix: String = random::bytes::<6>()
            .iter()
            .map(|b| format!("{b:02x}"))
            .collect();
        let name = format!("ensydo_mig_{suffix}");
        admin
            .batch_execute(&format!("create database {name}"))
            .await
            .unwrap();
        let mut url = url::Url::parse(base).unwrap();
        url.set_path(&name);
        TestDb {
            admin,
            name,
            url: url.to_string(),
        }
    }

    async fn client(&self) -> Client {
        let (client, conn) = tokio_postgres::connect(&self.url, NoTls).await.unwrap();
        tokio::spawn(conn);
        client
    }

    async fn finish(self) {
        self.admin
            .batch_execute(&format!("drop database {} with (force)", self.name))
            .await
            .unwrap();
    }
}

fn sha(text: &str) -> String {
    Sha256::digest(text.as_bytes())
        .iter()
        .map(|b| format!("{b:02x}"))
        .collect()
}

async fn sums(client: &Client) -> Vec<(i32, String, Option<String>)> {
    client
        .query(
            "select version, name, checksum from schema_migrations order by version",
            &[],
        )
        .await
        .unwrap()
        .iter()
        .map(|r| (r.get(0), r.get(1), r.get(2)))
        .collect()
}

#[test]
fn the_migrations_in_the_repo_have_a_number_each() {
    let files = db::migration_files().unwrap();
    assert!(!files.is_empty());
    let mut sorted = files.clone();
    sorted.sort_unstable();
    assert_eq!(files, sorted);
}

#[test]
fn two_files_with_the_same_number_are_refused() {
    let files = [("001_init.sql", ""), ("002_b.sql", ""), ("002_a.sql", "")];
    let err = db::migration_files_of(&files).unwrap_err();
    assert_eq!(
        err.to_string(),
        "two migrations have the number 2: 002_a.sql and 002_b.sql; renumber one"
    );
}

#[tokio::test]
async fn a_fresh_database_gets_every_migration_with_ts_checksums() {
    let Some(base) = base_url() else { return };
    let db = TestDb::create(&base).await;
    let mut client = db.client().await;
    let all = db::unapplied_migrations(&client).await.unwrap();
    assert_eq!(all, db::migration_files().unwrap());
    assert!(db::pending_migrations(&client).await.unwrap().is_empty());
    let applied = db::migrate(&mut client).await.unwrap();
    assert_eq!(applied, all);
    let rows = sums(&client).await;
    assert_eq!(rows.len(), db::MIGRATIONS.len());
    for ((version, name, sum), (file, text)) in rows.iter().zip(db::MIGRATIONS) {
        assert_eq!(name, file);
        assert_eq!(
            *version,
            file.split('_').next().unwrap().parse::<i32>().unwrap()
        );
        assert_eq!(sum.as_deref(), Some(sha(text).as_str()));
    }
    assert!(db::unapplied_migrations(&client).await.unwrap().is_empty());
    assert!(db::pending_migrations(&client).await.unwrap().is_empty());
    // A second migrate applies nothing.
    assert!(db::migrate(&mut client).await.unwrap().is_empty());
    drop(client);
    db.finish().await;
}

#[tokio::test]
async fn checksums_are_filled_in_and_changed_files_warned_about() {
    let Some(base) = base_url() else { return };
    let db = TestDb::create(&base).await;
    let mut client = db.client().await;
    let warnings = std::cell::RefCell::new(Vec::<String>::new());
    let mut warn = |m: &str| warnings.borrow_mut().push(m.to_owned());
    let files = [
        ("001_a.sql", "create table a (id int)"),
        ("002_b.sql", "create table b (id int)"),
    ];
    assert_eq!(
        db::unapplied_migrations_of(&client, &files).await.unwrap(),
        ["001_a.sql", "002_b.sql"]
    );
    assert_eq!(
        db::migrate_with(&mut client, &files, &mut warn)
            .await
            .unwrap(),
        ["001_a.sql", "002_b.sql"]
    );
    assert!(
        db::unapplied_migrations_of(&client, &files)
            .await
            .unwrap()
            .is_empty()
    );
    // A row from before checksums were kept gets the file's.
    client
        .batch_execute("update schema_migrations set checksum = null where version = 1")
        .await
        .unwrap();
    assert!(
        db::migrate_with(&mut client, &files, &mut warn)
            .await
            .unwrap()
            .is_empty()
    );
    assert_eq!(
        sums(&client).await[0].2.as_deref(),
        Some(sha(files[0].1).as_str())
    );
    // An applied file that changed afterwards: a warning, nothing re-run.
    let changed = [
        files[0],
        ("002_b.sql", "create table b (id int, name text)"),
    ];
    assert!(
        db::migrate_with(&mut client, &changed, &mut warn)
            .await
            .unwrap()
            .is_empty()
    );
    assert_eq!(
        *warnings.borrow(),
        ["migration 002_b.sql has changed since it was applied (checksum differs)"]
    );
    // A pending file and a duplicate: refused before anything runs.
    let dup = [
        changed[0],
        changed[1],
        ("003_c.sql", "create table c (id int)"),
        ("003_d.sql", "create table d (id int)"),
    ];
    assert!(db::pending_migrations_of(&client, &dup).await.is_err());
    assert!(
        db::migrate_with(&mut client, &dup, &mut warn)
            .await
            .is_err()
    );
    let c: Option<String> = client
        .query_one("select to_regclass('c')::text", &[])
        .await
        .unwrap()
        .get(0);
    assert_eq!(c, None);
    // A failing migration keeps nothing of the transaction.
    let bad = [
        changed[0],
        changed[1],
        ("003_c.sql", "create table c (id int); select nope()"),
    ];
    assert!(
        db::migrate_with(&mut client, &bad, &mut warn)
            .await
            .is_err()
    );
    let c: Option<String> = client
        .query_one("select to_regclass('c')::text", &[])
        .await
        .unwrap()
        .get(0);
    assert_eq!(c, None);
    assert_eq!(
        db::pending_migrations_of(&client, &bad).await.unwrap(),
        ["003_c.sql"]
    );
    drop(client);
    db.finish().await;
}

/// Branches take their numbers before they land, so a lower one can come after a higher one ran.
#[tokio::test]
async fn a_lower_number_that_lands_later_is_still_applied() {
    let Some(base) = base_url() else { return };
    let db = TestDb::create(&base).await;
    let mut client = db.client().await;
    let mut warn = |m: &str| panic!("{m}");
    let first = ("001_a.sql", "create table a (id int)");
    let later = ("002_b.sql", "alter table a add column b int");
    let last = ("003_c.sql", "alter table a add column c int");
    assert_eq!(
        db::migrate_with(&mut client, &[first, last], &mut warn)
            .await
            .unwrap(),
        ["001_a.sql", "003_c.sql"]
    );
    let all = [first, later, last];
    assert_eq!(
        db::pending_migrations_of(&client, &all).await.unwrap(),
        ["002_b.sql"]
    );
    assert_eq!(
        db::migrate_with(&mut client, &all, &mut warn)
            .await
            .unwrap(),
        ["002_b.sql"]
    );
    client.query("select b, c from a", &[]).await.unwrap();
    drop(client);
    db.finish().await;
}

#[tokio::test]
async fn two_concurrent_migrates_apply_once() {
    let Some(base) = base_url() else { return };
    let db = TestDb::create(&base).await;
    let mut a = db.client().await;
    let mut b = db.client().await;
    let (ra, rb) = tokio::join!(db::migrate(&mut a), db::migrate(&mut b));
    let (ra, rb) = (ra.unwrap(), rb.unwrap());
    let total = db::MIGRATIONS.len();
    assert_eq!(ra.len() + rb.len(), total);
    assert!(ra.is_empty() || rb.is_empty());
    assert_eq!(sums(&a).await.len(), total);
    drop((a, b));
    db.finish().await;
}

#[test]
fn tls_urls_make_pools() {
    // sslmode as postgres.js reads it (db_tls.rs has the handshakes): no connection yet.
    for mode in [
        "disable",
        "prefer",
        "allow",
        "require",
        "verify-ca",
        "verify-full",
    ] {
        let url = format!("postgres://u:p@localhost/x?sslmode={mode}&application_name=a");
        assert!(db::connect(&url).is_ok(), "{mode}");
    }
    assert!(db::connect("postgres://u:p@localhost/x").is_ok());
    assert!(db::connect("postgres://u:p@localhost/x?ssl=require").is_ok());
}

#[tokio::test]
async fn the_url_s_other_keys_are_session_settings() {
    let Some(base) = base_url() else { return };
    let sep = if base.contains('?') { '&' } else { '?' };
    // As postgres.js sends them: settings, the application's name, and its own options dropped.
    let url = format!(
        "{base}{sep}search_path=%22ensydo%20x%22,public&application_name=ensydo-test\
         &statement_timeout=1234&max=2&idle_timeout=20"
    );
    let pool = db::connect(&url).unwrap();
    assert_eq!(pool.status().max_size, 2);
    let conn = pool.get().await.unwrap();
    let show = async |name: &str| -> String {
        conn.query_one(&format!("show {name}"), &[])
            .await
            .unwrap()
            .get(0)
    };
    assert_eq!(show("search_path").await, "\"ensydo x\",public");
    assert_eq!(show("application_name").await, "ensydo-test");
    assert_eq!(show("statement_timeout").await, "1234ms");
}

#[tokio::test]
async fn exclusive_skips_a_job_another_connection_is_running() {
    let Some(base) = base_url() else { return };
    let db = TestDb::create(&base).await;
    let pool = db::connect(&db.url).unwrap();
    let key = locks::TRASH_PURGE;
    let (release, wait) = tokio::sync::oneshot::channel::<()>();
    let (started_tx, started) = tokio::sync::oneshot::channel::<()>();
    let running = {
        let pool = pool.clone();
        tokio::spawn(async move {
            db::exclusive(&pool, key, || async {
                started_tx.send(()).unwrap();
                wait.await.unwrap();
                "a"
            })
            .await
        })
    };
    started.await.unwrap();
    assert_eq!(
        db::exclusive(&pool, key, || async { "b" }).await.unwrap(),
        None
    );
    release.send(()).unwrap();
    assert_eq!(running.await.unwrap().unwrap(), Some("a"));
    assert_eq!(
        db::exclusive(&pool, key, || async { "b" }).await.unwrap(),
        Some("b")
    );
    pool.close();
    db.finish().await;
}
