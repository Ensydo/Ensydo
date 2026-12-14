//! The database: the pool, the migrations and the advisory-lock jobs. A port of
//! `apps/server/src/db.ts` (postgres.js there, tokio-postgres and deadpool here).

use std::fmt::Write as _;
use std::future::Future;
use std::str::FromStr as _;

use deadpool_postgres::{Manager, ManagerConfig, Pool, RecyclingMethod};
use sha2::{Digest as _, Sha256};
use tokio_postgres::{Client, NoTls};

include!(concat!(env!("OUT_DIR"), "/migrations.rs"));

/// Postgres.js's default `max`: connections in the pool (db.ts `connect`).
const POOL_SIZE: usize = 10;

/// `MigrationError` of db.ts: the migration files are wrong (two with one number).
#[derive(Debug, thiserror::Error)]
#[error("{0}")]
pub struct MigrationError(pub String);

/// What can go wrong with the database (postgres.js threw its own errors in db.ts).
#[derive(Debug, thiserror::Error)]
pub enum DbError {
    /// A query or connection failed.
    #[error("database: {0}")]
    Postgres(#[from] tokio_postgres::Error),
    /// No connection could be taken from the pool.
    #[error("database pool: {0}")]
    Pool(#[from] deadpool_postgres::PoolError),
    /// The pool couldn't be built.
    #[error("database pool: {0}")]
    Build(#[from] deadpool_postgres::BuildError),
    /// The migration files are wrong.
    #[error(transparent)]
    Migration(#[from] MigrationError),
    /// The connection URL is unusable.
    #[error("DATABASE_URL is invalid: {0}")]
    Url(String),
    /// The URL asks for TLS, which the Rust server doesn't speak to the database yet.
    #[error("TLS to the database (sslmode={0}) isn't in the Rust server yet")]
    Tls(String),
}

/// SQL for a `timestamptz` column as JavaScript's `Date#toISOString` writes it (UTC,
/// milliseconds, `Z`): what postgres.js' `Date`s become in the TS server's JSON.
#[must_use]
pub fn iso(column: &str) -> String {
    format!("to_char({column} at time zone 'UTC', 'YYYY-MM-DD\"T\"HH24:MI:SS.MS\"Z\"')")
}

/// Advisory lock keys of the jobs only one server process runs at a time (db.ts `LOCKS`).
pub mod locks {
    /// `LOCKS.migrate`.
    pub const MIGRATE: i64 = 4_242_001;
    /// `LOCKS.fileCleanup`.
    pub const FILE_CLEANUP: i64 = 4_242_002;
    /// `LOCKS.trialStart`.
    pub const TRIAL_START: i64 = 4_242_003;
    /// `LOCKS.trialSweep`.
    pub const TRIAL_SWEEP: i64 = 4_242_004;
    /// `LOCKS.billingRecheck`.
    pub const BILLING_RECHECK: i64 = 4_242_005;
    /// `LOCKS.dataKeyBackfill`.
    pub const DATA_KEY_BACKFILL: i64 = 4_242_006;
    /// `LOCKS.trashPurge`.
    pub const TRASH_PURGE: i64 = 4_242_007;
}

/// How long a request waits for a pooled connection, or for a new one to connect.
const DB_TIMEOUT: std::time::Duration = std::time::Duration::from_secs(30);

/// db.ts `connect`: a pool of 10 connections from a `postgres://` URL. TLS (`DATABASE_CA`,
/// `databaseTls`) isn't ported: a URL with `sslmode` that asks for TLS (`prefer` and `allow` too) is
/// refused rather than connected without encryption.
///
/// # Errors
/// An unusable URL, a TLS mode, or a pool that can't be built (no connection is made yet).
pub fn connect(url: &str) -> Result<Pool, DbError> {
    if let Ok(parsed) = url::Url::parse(url) {
        for (key, value) in parsed.query_pairs() {
            // `prefer` and `allow` would quietly connect without TLS here.
            if key == "sslmode"
                && matches!(
                    &*value,
                    "require" | "verify-ca" | "verify-full" | "prefer" | "allow"
                )
            {
                return Err(DbError::Tls(value.into_owned()));
            }
        }
    }
    let config = tokio_postgres::Config::from_str(url).map_err(|e| DbError::Url(e.to_string()))?;
    let manager = Manager::from_config(
        config,
        NoTls,
        ManagerConfig {
            recycling_method: RecyclingMethod::Fast,
        },
    );
    // Like postgres.js, a database that doesn't answer fails a request instead of hanging it.
    Ok(Pool::builder(manager)
        .max_size(POOL_SIZE)
        .runtime(deadpool_postgres::Runtime::Tokio1)
        .wait_timeout(Some(DB_TIMEOUT))
        .create_timeout(Some(DB_TIMEOUT))
        .build()?)
}

/// db.ts `exclusive`: runs `f` unless another server process on this database is running the same
/// job (`key`, see [`locks`]) right now. Holds a session-level advisory lock on one pooled
/// connection for the run, unlocks after. `None` when it skipped.
///
/// # Errors
/// The pool or a query fails.
pub async fn exclusive<T, F, Fut>(pool: &Pool, key: i64, f: F) -> Result<Option<T>, DbError>
where
    F: FnOnce() -> Fut,
    Fut: Future<Output = T>,
{
    let conn = pool.get().await?;
    let row = conn
        .query_one("select pg_try_advisory_lock($1) as ok", &[&key])
        .await?;
    if !row.try_get::<_, bool>("ok")? {
        return Ok(None);
    }
    // Until it's unlocked, a panic in `f` or a dropped future closes the connection rather than
    // handing the lock back to the pool with it (db.ts's `finally`).
    let mut held = Locked(Some(conn));
    let out = f().await;
    if let Some(conn) = held.0.as_ref() {
        conn.query("select pg_advisory_unlock($1)", &[&key]).await?;
    }
    drop(held.0.take());
    Ok(Some(out))
}

/// A pooled connection that holds an advisory lock: closed on drop instead of going back to the
/// pool, unless it was taken out after the unlock.
struct Locked(Option<deadpool_postgres::Object>);

impl Drop for Locked {
    fn drop(&mut self) {
        if let Some(conn) = self.0.take() {
            drop(deadpool_postgres::Object::take(conn));
        }
    }
}

/// The leading digits of a file name (`parseInt(file, 10)`).
fn version_of(file: &str) -> Result<i32, MigrationError> {
    let digits: String = file.chars().take_while(char::is_ascii_digit).collect();
    digits
        .parse()
        .map_err(|_| MigrationError(format!("migration {file} has no usable number")))
}

/// One migration file: name, text, number.
type Entry<'a> = (&'a str, &'a str, i32);

/// The files in order, refusing two with one number (db.ts `migrationFiles`, on a list).
fn sorted<'a>(files: &[(&'a str, &'a str)]) -> Result<Vec<Entry<'a>>, MigrationError> {
    let mut list = files.to_vec();
    list.sort_by(|a, b| a.0.cmp(b.0));
    let mut seen = std::collections::BTreeMap::new();
    let mut out = Vec::with_capacity(list.len());
    for (file, text) in list {
        let version = version_of(file)?;
        if let Some(other) = seen.insert(version, file) {
            return Err(MigrationError(format!(
                "two migrations have the number {version}: {other} and {file}; renumber one"
            )));
        }
        out.push((file, text, version));
    }
    Ok(out)
}

/// db.ts `migrationFiles` on a given list instead of the embedded one: the names in order.
///
/// # Errors
/// Two files with the same number.
pub fn migration_files_of<'a>(
    files: &[(&'a str, &'a str)],
) -> Result<Vec<&'a str>, MigrationError> {
    Ok(sorted(files)?
        .into_iter()
        .map(|(file, _, _)| file)
        .collect())
}

/// db.ts `migrationFiles`: the embedded migrations' names, in order.
///
/// # Errors
/// Two files with the same number.
pub fn migration_files() -> Result<Vec<&'static str>, MigrationError> {
    migration_files_of(MIGRATIONS)
}

/// db.ts `checksum`: SHA-256 of the file text, lowercase hex.
#[must_use]
pub fn checksum(text: &str) -> String {
    let mut out = String::with_capacity(64);
    for byte in Sha256::digest(text.as_bytes()).iter() {
        // Writing to a String can't fail.
        let _ = write!(out, "{byte:02x}");
    }
    out
}

/// The versions in `schema_migrations`; `None` when the table doesn't exist.
async fn applied_versions(client: &Client) -> Result<Option<Vec<i32>>, DbError> {
    let table = client
        .query_one("select to_regclass('schema_migrations')::text as name", &[])
        .await?;
    if table.try_get::<_, Option<String>>("name")?.is_none() {
        return Ok(None);
    }
    let rows = client
        .query("select version from schema_migrations", &[])
        .await?;
    let mut versions = Vec::with_capacity(rows.len());
    for row in &rows {
        versions.push(row.try_get::<_, i32>("version")?);
    }
    Ok(Some(versions))
}

/// db.ts `pendingMigrations` on a given list: what `migrate` would apply to a database that
/// already has some applied; empty for a fresh one or one that's up to date.
///
/// # Errors
/// A query fails, or two files share a number.
pub async fn pending_migrations_of<'a>(
    client: &Client,
    files: &[(&'a str, &'a str)],
) -> Result<Vec<&'a str>, DbError> {
    let Some(done) = applied_versions(client).await? else {
        return Ok(Vec::new());
    };
    if done.is_empty() {
        return Ok(Vec::new());
    }
    Ok(sorted(files)?
        .into_iter()
        .filter(|(_, _, v)| !done.contains(v))
        .map(|(f, _, _)| f)
        .collect())
}

/// db.ts `pendingMigrations`: the embedded migrations `migrate` would apply to a database that
/// already has some applied; empty for a fresh one.
///
/// # Errors
/// A query fails.
pub async fn pending_migrations(client: &Client) -> Result<Vec<&'static str>, DbError> {
    pending_migrations_of(client, MIGRATIONS).await
}

/// db.ts `unappliedMigrations` on a given list: every migration not applied yet, all of them for
/// a fresh database.
///
/// # Errors
/// A query fails, or two files share a number.
pub async fn unapplied_migrations_of<'a>(
    client: &Client,
    files: &[(&'a str, &'a str)],
) -> Result<Vec<&'a str>, DbError> {
    let all = sorted(files)?;
    let done = applied_versions(client).await?.unwrap_or_default();
    Ok(all
        .into_iter()
        .filter(|(_, _, v)| !done.contains(v))
        .map(|(f, _, _)| f)
        .collect())
}

/// db.ts `unappliedMigrations`: every embedded migration not applied yet, all of them for a fresh
/// database (a server that doesn't migrate).
///
/// # Errors
/// A query fails.
pub async fn unapplied_migrations(client: &Client) -> Result<Vec<&'static str>, DbError> {
    unapplied_migrations_of(client, MIGRATIONS).await
}

/// db.ts `migrate` on a given list; `warn` hears of applied migrations whose file has changed
/// since. Everything in one transaction under an advisory lock; returns the files applied.
///
/// # Errors
/// A query or a migration fails (nothing is kept then), or two files share a number.
pub async fn migrate_with<'a>(
    client: &mut Client,
    files: &[(&'a str, &'a str)],
    warn: &mut dyn FnMut(&str),
) -> Result<Vec<&'a str>, DbError> {
    let entries = sorted(files)?;
    let mut applied = Vec::new();
    let tx = client.transaction().await?;
    // Serialise concurrent startups.
    tx.execute("select pg_advisory_xact_lock($1)", &[&locks::MIGRATE])
        .await?;
    tx.batch_execute(
        "create table if not exists schema_migrations (
      version integer primary key,
      name text not null,
      applied_at timestamptz not null default now()
    )",
    )
    .await?;
    // Additive: databases from before checksums were kept have none for their applied rows.
    tx.batch_execute("alter table schema_migrations add column if not exists checksum text")
        .await?;
    let mut done = std::collections::BTreeMap::new();
    for row in tx
        .query("select version, checksum from schema_migrations", &[])
        .await?
    {
        done.insert(
            row.try_get::<_, i32>("version")?,
            row.try_get::<_, Option<String>>("checksum")?,
        );
    }
    for (file, text, version) in entries {
        let sum = checksum(text);
        if let Some(known) = done.get(&version) {
            match known {
                None => {
                    tx.execute(
                        "update schema_migrations set checksum = $1 where version = $2",
                        &[&sum, &version],
                    )
                    .await?;
                }
                Some(known) if *known != sum => warn(&format!(
                    "migration {file} has changed since it was applied (checksum differs)"
                )),
                Some(_) => {}
            }
            continue;
        }
        // A multi-statement simple query, as postgres.js's `tx.unsafe(text)`.
        tx.batch_execute(text).await?;
        tx.execute(
            "insert into schema_migrations (version, name, checksum) values ($1, $2, $3)",
            &[&version, &file, &sum],
        )
        .await?;
        applied.push(file);
    }
    tx.commit().await?;
    Ok(applied)
}

/// db.ts `migrate`: applies the embedded migrations that haven't run yet, all in one
/// transaction. Each one's SHA-256 is kept; a changed, already applied file is a warning.
///
/// # Errors
/// A query or a migration fails (nothing is kept then).
pub async fn migrate(client: &mut Client) -> Result<Vec<String>, DbError> {
    let applied = migrate_with(client, MIGRATIONS, &mut |m| tracing::warn!("{m}")).await?;
    Ok(applied.into_iter().map(str::to_owned).collect())
}
