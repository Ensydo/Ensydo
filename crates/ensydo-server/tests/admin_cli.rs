//! The admin CLI (`ensydo-server <command>`, admin_cli.rs) against a real database: deleting users,
//! setting plans, the data key check, old labels, and the other commands' outputs and refusals.
//!
//! Needs `TEST_DATABASE_URL` (as tests/migrations.rs); without it every test that needs a
//! database passes doing nothing. The commands run in-process (`run_cli`); one test starts the
//! binary, for the entry's wiring: arguments, stdin, stderr and the exit code.

#![expect(
    clippy::unwrap_used,
    clippy::panic,
    reason = "tests: the helpers outside #[test] fns may panic too"
)]

use deadpool_postgres::Pool;
use ensydo_server::admin_cli::{CliIo, run_cli};
use ensydo_server::auth::{create_password_user, create_session, new_token};
use ensydo_server::config::Env;
use ensydo_server::data_key::DataKey;
use ensydo_server::data_key_check::{May, check_data_key};
use ensydo_server::db;
use uuid::Uuid;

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

/// A new, empty database: its URL and name.
async fn empty_db(admin: &str) -> (String, String) {
    let name = format!(
        "ensydo_cli_{}",
        new_token().to_lowercase().replace(['-', '_'], "")
    );
    admin_exec(admin, &format!("create database {name}")).await;
    let url = match admin.rsplit_once('/') {
        Some((base, _)) => format!("{base}/{name}"),
        None => panic!("TEST_DATABASE_URL has no database"),
    };
    (url, name)
}

fn key() -> DataKey {
    DataKey::parse(DATA_KEY).unwrap()
}

/// A migrated database whose data key check is stored, as after the server's first start.
async fn started_db(url: &str) -> Pool {
    let pool = db::connect(url).unwrap();
    let mut client = pool.get().await.unwrap();
    db::migrate(&mut client).await.unwrap();
    check_data_key(&mut client, &key(), None, May::Store)
        .await
        .unwrap();
    pool
}

struct Run {
    code: u8,
    stdout: String,
    stderr: String,
}

/// The admin CLI in-process against `url`: what the process would print and its exit code
/// (`adminCli` of the TS tests' helpers).
async fn cli_with(url: &str, args: &[&str], env: &[(&str, &str)], password: Option<&str>) -> Run {
    let env: Env = [("DATABASE_URL", url), ("ENSYDO_DATA_KEY", DATA_KEY)]
        .iter()
        .chain(env)
        .map(|(k, v)| ((*k).to_owned(), (*v).to_owned()))
        .collect();
    let (mut stdout, mut stderr) = (String::new(), String::new());
    let args: Vec<String> = args.iter().map(|a| (*a).to_owned()).collect();
    let code = run_cli(
        &args,
        CliIo {
            env: &env,
            out: &mut |line| stdout.push_str(&format!("{line}\n")),
            err: &mut |line| stderr.push_str(&format!("{line}\n")),
            password: &mut || Ok(password.unwrap_or_default().to_owned()),
        },
    )
    .await;
    Run {
        code,
        stdout,
        stderr,
    }
}

async fn cli(url: &str, args: &[&str]) -> Run {
    cli_with(url, args, &[], None).await
}

/// A command that must succeed: its stdout.
async fn ok(url: &str, args: &[&str]) -> String {
    let run = cli_with(url, args, &[("ENSYDO_APP_URL", "http://app.test")], None).await;
    assert_eq!((run.code, run.stderr.as_str()), (0, ""), "{args:?}");
    run.stdout
}

/// A person with a password account (not a real hash) and a session.
async fn person(pool: &Pool, email: &str) -> (Uuid, String) {
    let db = pool.get().await.unwrap();
    let id = create_password_user(&**db, &key(), email, "not-a-hash", None, true, None)
        .await
        .unwrap()
        .unwrap();
    let token = create_session(&**db, id, None, false, None, true)
        .await
        .unwrap();
    (id, token)
}

fn email() -> String {
    format!(
        "cli-{}@example.test",
        Uuid::from_bytes(ensydo_server::random::bytes())
    )
}

async fn count(pool: &Pool, sql: &str, id: &Uuid) -> i64 {
    let db = pool.get().await.unwrap();
    db.query_one(sql, &[id]).await.unwrap().get(0)
}

macro_rules! with_db {
    ($name:ident, $body:expr) => {
        #[tokio::test]
        async fn $name() {
            let Some(admin) = admin_url() else { return };
            let (url, name) = empty_db(&admin).await;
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

#[test]
#[expect(
    clippy::disallowed_types,
    reason = "this one runs the built binary, for the entry's wiring"
)]
fn starts_as_a_program_reads_the_password_from_stdin_and_exits_1_on_a_refusal() {
    use std::io::Write as _;
    let mut child = std::process::Command::new(env!("CARGO_BIN_EXE_ensydo-server"))
        .args(["set-password", "a@b.test"])
        .env("DATABASE_URL", "postgres://nobody@127.0.0.1:1/none")
        .stdin(std::process::Stdio::piped())
        .stdout(std::process::Stdio::piped())
        .stderr(std::process::Stdio::piped())
        .spawn()
        .unwrap();
    child.stdin.take().unwrap().write_all(b"short\n").unwrap();
    let out = child.wait_with_output().unwrap();
    assert_eq!(out.status.code(), Some(1));
    assert_eq!(String::from_utf8_lossy(&out.stdout), "");
    assert_eq!(
        String::from_utf8_lossy(&out.stderr),
        "The password needs at least 8 characters.\n"
    );
}

#[tokio::test]
async fn refuses_unknown_commands_and_arguments_with_the_usage() {
    for args in [
        &["nope"][..],
        &[],
        &["set-role", "a@b.test", "boss"],
        &["set-plan", "a@b.test", "free", "1.6.2027"],
        &["block"],
    ] {
        let run = cli("postgres://nobody@127.0.0.1:1/none", args).await;
        assert_eq!(run.code, 1, "{args:?}");
        assert_eq!(run.stdout, "");
        assert!(run.stderr.starts_with("usage: ensydo-server "), "{args:?}");
        assert!(run.stderr.ends_with("ensydo-server check-data-key\n"));
    }
    let run = cli_with("", &["formats"], &[], None).await;
    assert_eq!(
        (run.code, run.stderr.as_str()),
        (1, "DATABASE_URL is not set\n")
    );
    let run = cli(
        "postgres://nobody@127.0.0.1:1/none",
        &["invite", "a@b.test"],
    )
    .await;
    assert_eq!(
        (run.code, run.stderr.as_str()),
        (1, "APP_URL is not set (the link needs it)\n")
    );
}

with_db!(
    migrates_without_the_key_as_a_deploy_step,
    async |url: String| {
        let run = cli_with(&url, &["migrate"], &[("ENSYDO_DATA_KEY", "")], None).await;
        assert_eq!((run.code, run.stderr.as_str()), (0, ""));
        assert!(run.stdout.starts_with("applied migrations: 001_init.sql, "));
        let again = cli_with(&url, &["migrate"], &[("ENSYDO_DATA_KEY", "")], None).await;
        assert_eq!(again.stdout, "No migrations to apply.\n");
    }
);

with_db!(migrates_only_a_fresh_database, async |url: String| {
    // Fresh: the command migrates it and stores the key's check value.
    let run = cli(&url, &["formats"]).await;
    assert_eq!((run.code, run.stderr.as_str()), (0, ""));
    assert_eq!(run.stdout, "data key: check value stored\nNo records.\n");
    // An existing one with a migration pending waits for the server (after a dump).
    let pool = db::connect(&url).unwrap();
    let client = pool.get().await.unwrap();
    let last: String = client
        .query_one(
            "delete from schema_migrations where version = (select max(version) from schema_migrations)
             returning name",
            &[],
        )
        .await
        .unwrap()
        .get(0);
    let run = cli(&url, &["formats"]).await;
    assert_eq!(run.code, 1);
    assert_eq!(run.stdout, "");
    assert_eq!(
        run.stderr,
        format!(
            "The database needs migrations ({last}): back it up, then start the server or run `ensydo-server migrate`.\n"
        )
    );
});

with_db!(stops_with_another_key_or_none, async |url: String| {
    started_db(&url).await;
    let other = ensydo_server::data_key::base64(&ensydo_server::random::bytes::<32>());
    let run = cli_with(&url, &["formats"], &[("ENSYDO_DATA_KEY", &other)], None).await;
    assert_eq!(run.code, 1);
    assert!(
        run.stderr
            .contains("not the key this database was started with"),
        "{}",
        run.stderr
    );
    let none = cli_with(&url, &["formats"], &[("ENSYDO_DATA_KEY", "")], None).await;
    assert_eq!(none.code, 1);
    assert!(
        none.stderr.starts_with("ENSYDO_DATA_KEY is not set"),
        "{}",
        none.stderr
    );
});

with_db!(
    set_password_ends_sessions_or_creates_the_account,
    async |url: String| {
        let pool = started_db(&url).await;
        // A password made per run (a fixed one reads as a hard-coded credential to scanners).
        let new: String = ensydo_server::random::bytes::<12>()
            .iter()
            .map(|b| format!("{b:02x}"))
            .collect();
        let pat_email = email();
        let (pat, _) = person(&pool, &pat_email).await;
        let db = pool.get().await.unwrap();
        db.execute(
            "insert into passkeys (id, user_id, public_key) values ('pk1', $1, '\\x01')",
            &[&pat],
        )
        .await
        .unwrap();
        // Whoever knew the old password may have made these: an API key and a signed-in agent.
        let agent: Uuid = db
            .query_one(
                "insert into users (role, owner_id) values ('user', $1) returning id",
                &[&pat],
            )
            .await
            .unwrap()
            .get(0);
        create_session(&**db, agent, None, false, None, false)
            .await
            .unwrap();
        db.execute(
            "insert into api_keys (id, user_id, auth_hash, sealed, name)
             values ($1, $1, 'h', '{}', '{}')",
            &[&pat],
        )
        .await
        .unwrap();
        let run = cli_with(
            &url,
            &["set-password", &pat_email],
            &[],
            Some(&format!("{new}\n")),
        )
        .await;
        assert_eq!(
        (run.code, run.stdout.as_str(), run.stderr.as_str()),
        (
            0,
            format!(
                "Password set for {pat_email}; their sessions were ended, 1 API key(s) revoked, 1 agent(s) signed out. They unlock their data once with their recovery key.\n"
            )
            .as_str(),
            ""
        )
    );
        assert_eq!(
            count(
                &pool,
                "select count(*) from sessions where user_id = $1",
                &pat
            )
            .await,
            0
        );
        for (sql, id) in [
            ("select count(*) from sessions where user_id = $1", &agent),
            ("select count(*) from api_keys where user_id = $1", &pat),
        ] {
            assert_eq!(count(&pool, sql, id).await, 0, "{sql}");
        }
        // Passkeys stay.
        assert_eq!(
            count(
                &pool,
                "select count(*) from passkeys where user_id = $1",
                &pat
            )
            .await,
            1
        );
        // The hash is of the authKey derived with LOGIN_KDF, which a login sends.
        let hash: String = db
            .query_one("select password_hash from users where id = $1", &[&pat])
            .await
            .unwrap()
            .get(0);
        let auth = ensydo_kernel::keys::derive_login_keys(
            &pat_email,
            &new,
            &ensydo_kernel::keys::LOGIN_KDF,
        )
        .unwrap()
        .auth_key;
        assert!(ensydo_server::passwords::verify_password(&auth, &hash).await);

        let fresh = email();
        let run = cli_with(
            &url,
            &["set-password", &fresh.to_uppercase()],
            &[],
            Some(&new),
        )
        .await;
        assert_eq!(
            (run.code, run.stdout.as_str(), run.stderr.as_str()),
            (0, format!("Created the account {fresh}.\n").as_str(), "")
        );
        let verified: bool = db
            .query_one(
                "select email_verified from users where email_hmac = $1",
                &[&key().email_lookup(&fresh).unwrap()],
            )
            .await
            .unwrap()
            .get(0);
        assert!(verified);
    }
);

/// A list `id` with these members, the first its owner.
async fn list(pool: &Pool, id: Uuid, members: &[(Uuid, &str)]) {
    let db = pool.get().await.unwrap();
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

async fn deleted(pool: &Pool, space: Uuid) -> bool {
    let db = pool.get().await.unwrap();
    db.query_one(
        "select deleted_at is not null from spaces where id = $1",
        &[&space],
    )
    .await
    .unwrap()
    .get(0)
}

with_db!(delete_user_hands_shared_lists_over, async |url: String| {
    let pool = started_db(&url).await;
    // The first person is the admin.
    person(&pool, &email()).await;
    let pat_email = email();
    let (pat, _) = person(&pool, &pat_email).await;
    let (bob, _) = person(&pool, &email()).await;
    let shared = Uuid::from_bytes(ensydo_server::random::bytes());
    list(&pool, shared, &[(pat, "owner"), (bob, "editor")]).await;
    let alone = Uuid::from_bytes(ensydo_server::random::bytes());
    list(&pool, alone, &[(pat, "owner")]).await;
    let out = ok(&url, &["delete-user", &pat_email.to_uppercase()]).await;
    assert_eq!(
        out,
        format!("Deleted the account {pat_email}. 1 shared list(s) went to another member.\n")
    );
    assert_eq!(
        count(&pool, "select count(*) from users where id = $1", &pat).await,
        0
    );
    let owner: Uuid = pool
        .get()
        .await
        .unwrap()
        .query_one(
            "select user_id from space_members where space_id = $1 and role = 'owner'",
            &[&shared],
        )
        .await
        .unwrap()
        .get(0);
    assert_eq!(owner, bob);
    assert!(!deleted(&pool, shared).await);
    assert!(deleted(&pool, alone).await);
    let again = cli(&url, &["delete-user", &pat_email]).await;
    assert_eq!(
        (again.code, again.stderr),
        (1, format!("No account with the email {pat_email}.\n"))
    );

    // One whose lists nobody else is in.
    let ann_email = email();
    let (ann, _) = person(&pool, &ann_email).await;
    let hers = Uuid::from_bytes(ensydo_server::random::bytes());
    list(&pool, hers, &[(ann, "owner")]).await;
    assert_eq!(
        ok(&url, &["delete-user", &ann_email]).await,
        format!("Deleted the account {ann_email}.\n")
    );
    assert_eq!(
        count(
            &pool,
            "select count(*) from space_members where space_id = $1",
            &hers
        )
        .await,
        0
    );
    assert!(deleted(&pool, hers).await);
});

with_db!(roles_and_blocks, async |url: String| {
    let pool = started_db(&url).await;
    let (admin_email, bob_email) = (email(), email());
    let (_, _) = person(&pool, &admin_email).await;
    let (bob, _) = person(&pool, &bob_email).await;
    let run = cli(&url, &["set-role", &admin_email, "user"]).await;
    assert_eq!(
        (run.code, run.stderr),
        (
            1,
            format!("{admin_email} is the only admin: make someone else admin first.\n")
        )
    );
    assert_eq!(
        ok(&url, &["set-role", &bob_email, "admin"]).await,
        format!("{bob_email} is an admin now.\n")
    );
    assert_eq!(
        ok(&url, &["block", &bob_email]).await,
        format!("{bob_email} is blocked: signed out everywhere, logins refused.\n")
    );
    assert_eq!(
        count(
            &pool,
            "select count(*) from sessions where user_id = $1",
            &bob
        )
        .await,
        0
    );
    let run = cli(&url, &["set-role", &bob_email, "admin"]).await;
    assert_eq!(
        (run.code, run.stderr),
        (1, format!("{bob_email} is blocked: unblock them first.\n"))
    );
    assert_eq!(
        ok(&url, &["unblock", &bob_email]).await,
        format!("{bob_email} can sign in again.\n")
    );
    assert_eq!(
        ok(&url, &["set-role", &bob_email, "user"]).await,
        format!("{bob_email} is no admin now.\n")
    );
    let nobody = email();
    let run = cli(&url, &["block", &nobody]).await;
    assert_eq!(
        (run.code, run.stderr),
        (1, format!("No account with the email {nobody}.\n"))
    );
});

with_db!(set_plan_and_invite, async |url: String| {
    let pool = started_db(&url).await;
    let pat_email = email();
    let (pat, _) = person(&pool, &pat_email).await;
    let until = "select to_char(g.until at time zone 'UTC', 'YYYY-MM-DD\"T\"HH24:MI:SS')
                 from grants g join billing_accounts a on a.id = g.account_id
                 where a.person_id = $1 and g.kind = 'free'";
    assert_eq!(
        ok(&url, &["set-plan", &pat_email, "free", "2027-06-01"]).await,
        format!("{pat_email} has free sync until 2027-06-01.\n")
    );
    let db = pool.get().await.unwrap();
    let row: Option<String> = db.query_one(until, &[&pat]).await.unwrap().get(0);
    assert_eq!(row.as_deref(), Some("2027-06-01T23:59:59"));
    assert_eq!(
        ok(&url, &["set-plan", &pat_email, "none"]).await,
        format!("{pat_email} has no free plan now.\n")
    );
    assert!(db.query_opt(until, &[&pat]).await.unwrap().is_none());
    // A day past the month's end runs on, as JS's Date.
    ok(&url, &["set-plan", &pat_email, "free", "2027-02-30"]).await;
    let row: Option<String> = db.query_one(until, &[&pat]).await.unwrap().get(0);
    assert_eq!(row.as_deref(), Some("2027-03-02T23:59:59"));

    let invited = email();
    let out = ok(&url, &["invite", &invited, "--free"]).await;
    let (head, link) = out.split_once('\n').unwrap();
    assert_eq!(
        head,
        format!("Invitation for {invited} with free sync, works once for 14 days:")
    );
    assert!(link.starts_with("http://app.test/join#token="), "{link}");
    let free: bool = db
        .query_one(
            "select free_plan from invitations where email_hmac = $1 and invited_by is null",
            &[&key().email_lookup(&invited).unwrap()],
        )
        .await
        .unwrap()
        .get(0);
    assert!(free);
    let plain = ok(&url, &["invite", &invited]).await;
    assert!(plain.starts_with(&format!(
        "Invitation for {invited}, works once for 14 days:\n"
    )));
});

with_db!(set_plan_all_leaves_paid_ones, async |url: String| {
    let pool = started_db(&url).await;
    let (ann, _) = person(&pool, &email()).await;
    let (bob, _) = person(&pool, &email()).await;
    let db = pool.get().await.unwrap();
    db.execute(
        "with a as (insert into billing_accounts (kind, person_id) values ('person', $1) returning id)
         insert into subscriptions (account_id, provider, external_id, price_id, status,
           provider_updated_at)
         select id, 'creem', 'sub_1', 'year', 'active', now() from a",
        &[&ann],
    )
    .await
    .unwrap();
    let out = ok(&url, &["set-plan", "--all", "free"]).await;
    assert_eq!(out, "1 account(s) have free sync for good.\n");
    let free = "select count(*) from grants g join billing_accounts a on a.id = g.account_id
                where a.person_id = $1 and g.kind = 'free' and g.until is null";
    assert_eq!(count(&pool, free, &ann).await, 0);
    assert_eq!(count(&pool, free, &bob).await, 1);
    let run = cli(&url, &["set-plan", "--all", "none"]).await;
    assert_eq!(
        (run.code, run.stderr.as_str()),
        (1, "set-plan --all only gives free plans.\n")
    );
    let run = cli(&url, &["set-plan", "--all", "free"]).await;
    assert_eq!(
        (run.code, run.stderr.as_str()),
        (1, "Every account has a plan already.\n")
    );
});

/// A record ID with version digit 8 and this variant digit (a derived ID's shape).
fn derived(variant: char) -> Uuid {
    let mut text = Uuid::from_bytes(ensydo_server::random::bytes()).to_string();
    text.replace_range(14..15, "8");
    text.replace_range(19..20, &variant.to_string());
    Uuid::parse_str(&text).unwrap()
}

async fn record(pool: &Pool, space: Uuid, id: Uuid, ciphertext: Option<&[u8]>) {
    pool.get()
        .await
        .unwrap()
        .execute(
            "insert into records (space_id, id, key_id, seq, ciphertext)
             values ($1, $2, case when $3::bytea is null then null else 'master' end, 1, $3)",
            &[&space, &id, &ciphertext],
        )
        .await
        .unwrap();
}

with_db!(formats_legacy_ids_and_new_epoch, async |url: String| {
    let pool = started_db(&url).await;
    assert_eq!(
        ok(&url, &["legacy-ids"]).await,
        "No records under unkeyed IDs.\n"
    );
    let (ann_email, bob_email) = ("ann@example.test", "bob@example.test");
    let (bob, _) = person(&pool, bob_email).await;
    let (ann, _) = person(&pool, ann_email).await;
    record(&pool, ann, derived('9'), Some(&[3, 1])).await;
    // A keyed id: a v4 UUID never looks like a derived one (version digit 8).
    record(
        &pool,
        ann,
        uuid::Builder::from_random_bytes(ensydo_server::random::bytes()).into_uuid(),
        Some(&[2, 1]),
    )
    .await;
    record(&pool, bob, derived('a'), None).await;
    let shared = Uuid::from_bytes(ensydo_server::random::bytes());
    list(&pool, shared, &[(bob, "owner")]).await;
    record(&pool, shared, derived('8'), Some(&[3])).await;
    assert_eq!(
        ok(&url, &["formats"]).await,
        format!(
            "{ann_email}\tformat 2\t1 records\n{ann_email}\tformat 3\t1 records\n{bob_email}\tformat 3\t1 records\n"
        )
    );
    assert_eq!(
        ok(&url, &["legacy-ids"]).await,
        "list\t1 records\t0 tombstones\tin 1 spaces\n\
         personal\t1 records\t1 tombstones\tin 2 spaces\n\
         (In lists, moved copies and completed occurrences have unkeyed IDs on purpose.)\n"
    );
    let before = ensydo_server::sync::sync_epoch(&**pool.get().await.unwrap())
        .await
        .unwrap();
    let out = ok(&url, &["new-epoch"]).await;
    let after = ensydo_server::sync::sync_epoch(&**pool.get().await.unwrap())
        .await
        .unwrap();
    assert_ne!(before, after);
    assert_eq!(
        out,
        format!("New sync epoch {after}: devices pull everything again.\n")
    );
});

with_db!(old_labels_per_account, async |url: String| {
    let pool = started_db(&url).await;
    let ann_email = email();
    let (ann, _) = person(&pool, &ann_email).await;
    let db = pool.get().await.unwrap();
    db.execute(
        "insert into key_blobs (user_id, blob) values ($1,
           '{\"v\": 2, \"passphrase\": {\"login\": true, \"nonce\": \"AAAA\", \"ciphertext\": \"AAAA\"},
             \"recovery\": {\"nonce\": \"AAAA\", \"ciphertext\": \"AAAA\"}}')",
        &[&ann],
    )
    .await
    .unwrap();
    db.execute(
        "insert into passkeys (id, user_id, public_key, wrapped_key) values
           ('old', $1, '\\x01', '{\"nonce\": \"AAAA\"}'), ('new', $1, '\\x02', '{\"labels\": 2}'),
           ('none', $1, '\\x03', null)",
        &[&ann],
    )
    .await
    .unwrap();
    // A hash from todo's labels: none recorded.
    db.execute(
        "update users set password_labels = null where id = $1",
        &[&ann],
    )
    .await
    .unwrap();
    let old = derived('f');
    record(&pool, ann, old, Some(&[3, 1])).await;
    record(&pool, ann, derived('e'), None).await;
    let seen: String = db
        .query_one(
            "select to_char(max(last_seen_at) at time zone 'UTC', 'YYYY-MM-DD') from sessions
             where user_id = $1",
            &[&ann],
        )
        .await
        .unwrap()
        .get(0);
    assert_eq!(
        ok(&url, &["old-labels"]).await,
        format!(
            "{ann_email}\tuser\tpassphrase slot (login), recovery slot, password hash, 1 passkeys, 1 personal records, 1 sessions (last seen {seen})\n\
             1 of 1 accounts still on todo's labels.\n"
        )
    );
    db.batch_execute(&format!(
        "update key_blobs set blob = '{{\"v\": 2, \"passphrase\": {{\"labels\": 2}}, \"recovery\": {{\"labels\": 2}}}}'
           where user_id = '{ann}';
         update users set password_labels = 2 where id = '{ann}';
         update passkeys set wrapped_key = '{{\"labels\": 2}}' where wrapped_key is not null;
         delete from records where id = '{old}';"
    ))
    .await
    .unwrap();
    // The session that never pulled on this protocol shows, but doesn't hold it up.
    assert_eq!(
        ok(&url, &["old-labels"]).await,
        format!(
            "{ann_email}\tuser\t1 sessions (last seen {seen})\n0 of 1 accounts still on todo's labels.\n"
        )
    );
    db.execute("update sessions set sync_protocol = 4", &[])
        .await
        .unwrap();
    assert_eq!(
        ok(&url, &["old-labels"]).await,
        format!("{ann_email}\tuser\tdone\n0 of 1 accounts still on todo's labels.\n")
    );
});
