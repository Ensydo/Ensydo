//! The database: the pool, the migrations and the advisory-lock jobs. On
//! tokio-postgres and deadpool, TLS included ([`tls`]).

use std::fmt::Write as _;
use std::future::Future;
use std::str::FromStr as _;

use deadpool_postgres::{Manager, ManagerConfig, Pool, RecyclingMethod};
use sha2::{Digest as _, Sha256};
use tokio_postgres::{Client, Socket};

pub mod tls;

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
    /// TLS to the database can't be set up (`DATABASE_CA`, the system's CA certificates).
    #[error("database TLS: {0}")]
    Tls(#[from] tls::TlsError),
}

/// SQL for a `timestamptz` column as JavaScript's `Date#toISOString` writes it (UTC,
/// milliseconds, `Z`), as the API's JSON has them.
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
    /// The usage statistics' sweep (jobs.rs).
    pub const USAGE_SWEEP: i64 = 4_242_008;
    /// The daily stats report (jobs.rs).
    pub const STATS_REPORT: i64 = 4_242_009;
    /// The feedback purge on its timer (jobs.rs).
    pub const FEEDBACK_PURGE: i64 = 4_242_010;
    /// The expired handshakes' sweep (jobs.rs).
    pub const HANDSHAKE_SWEEP: i64 = 4_242_011;
    /// The usage counters' reconcile (jobs.rs).
    pub const USAGE_RECONCILE: i64 = 4_242_012;
    /// The ended rate limit windows' sweep (jobs.rs).
    pub const RATE_LIMIT_SWEEP: i64 = 4_242_013;
    /// The sweep of what sessions pushed last (jobs.rs).
    pub const LAST_PUSH_SWEEP: i64 = 4_242_014;
}

/// How long a request waits for a pooled connection, or for a new one to connect.
const DB_TIMEOUT: std::time::Duration = std::time::Duration::from_secs(30);

/// A connection of [`Database::connect`] (LISTEN reads its messages).
pub type Connection = tokio_postgres::Connection<Socket, tls::TlsStream>;

/// The database the server talks to: the URL's settings and its TLS, as db.ts `connect(url, ca)`
/// gives postgres.js (`databaseTls`). Every connection goes through it: the pool, the change
/// feed's LISTEN connection, the migrations and the admin commands.
#[derive(Clone)]
pub struct Database {
    config: tokio_postgres::Config,
    tls: tls::MakeTls,
    /// Connections in the pool: the URL's `max`, else postgres.js' 10.
    pool_size: usize,
}

impl std::fmt::Debug for Database {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_struct("Database")
            .field("ssl_mode", &self.config.get_ssl_mode())
            .field("tls", &self.tls)
            .field("pool_size", &self.pool_size)
            .finish_non_exhaustive()
    }
}

/// postgres.js' own options (its `defaults`) that tune its pool or driver: the Rust server has no
/// such knob, so they're dropped with a warning ([`Database::new`]). `max` is the pool's size.
const DRIVER_OPTIONS: &[&str] = &[
    "min",
    "idle_timeout",
    "queue_timeout",
    "query_timeout",
    "cancel_timeout",
    "max_lifetime",
    "max_pipeline",
    "scheduler",
    "backoff",
    "keep_alive",
    "prepare",
    "debug",
    "fetch_types",
    "infer",
    "publications",
    "slot",
];

/// Options postgres.js reads that tokio-postgres reads from the URL with the same meaning.
const SHARED_OPTIONS: &[&str] = &[
    "host",
    "port",
    "connect_timeout",
    "channel_binding",
    "sslnegotiation",
    "target_session_attrs",
];

/// `DATABASE_URL`'s query, sorted the way postgres.js 4 reads it (`parseOptions`, `certificates`).
#[derive(Debug, Default, PartialEq, Eq)]
struct UrlOptions {
    /// The URL without its query, then [`Self::shared`] percent-encoded again.
    url: String,
    /// `sslmode` (when not empty), else `ssl`.
    mode: Option<String>,
    /// `sslrootcert`: `system` or a PEM file's path.
    root_cert: Option<String>,
    /// `sslcert`: the client certificate's PEM file.
    cert: Option<String>,
    /// `sslkey`: its key's PEM file.
    key: Option<String>,
    /// `max`: the pool's size.
    max: Option<usize>,
    /// `application_name`.
    application_name: Option<String>,
    /// `user` and `database`, which postgres.js sends in the startup message as they are.
    user: Option<String>,
    database: Option<String>,
    /// `options` followed by every other key as `-c key=value`: what postgres.js sends as startup
    /// parameters (`connection`), settings such as `search_path` or `statement_timeout`.
    options: Option<String>,
    /// [`DRIVER_OPTIONS`] given.
    dropped: Vec<String>,
}

/// A word of libpq's `options`: backslash and whitespace escaped with a backslash.
fn options_word(word: &str) -> String {
    let mut out = String::with_capacity(word.len());
    for c in word.chars() {
        if c == '\\' || c.is_whitespace() {
            out.push('\\');
        }
        out.push(c);
    }
    out
}

/// Percent-encodes everything but RFC 3986's unreserved characters (tokio-postgres decodes `%XX`,
/// not `+`).
fn percent_encode(value: &str) -> String {
    let mut out = String::with_capacity(value.len());
    for byte in value.bytes() {
        if byte.is_ascii_alphanumeric() || matches!(byte, b'-' | b'.' | b'_' | b'~') {
            out.push(char::from(byte));
        } else {
            let _ = write!(out, "%{byte:02X}");
        }
    }
    out
}

/// Reads `DATABASE_URL`'s query as postgres.js does (a key given twice: the last one).
fn url_options(url: &str) -> Result<UrlOptions, DbError> {
    if !(url.starts_with("postgres://") || url.starts_with("postgresql://")) {
        return Err(DbError::Url("not a postgres:// URL".into()));
    }
    let (base, query) = url.split_once('?').unwrap_or((url, ""));
    let mut pairs: Vec<(String, String)> = Vec::new();
    for (key, value) in url::form_urlencoded::parse(query.as_bytes()) {
        match pairs.iter_mut().find(|(k, _)| *k == key) {
            Some(pair) => pair.1 = value.into_owned(),
            None => pairs.push((key.into_owned(), value.into_owned())),
        }
    }
    let mut out = UrlOptions::default();
    let (mut sslmode, mut ssl) = (None, None);
    let mut shared = Vec::new();
    let mut settings = Vec::new();
    for (key, value) in pairs {
        match key.as_str() {
            "sslmode" => sslmode = Some(value).filter(|v| !v.is_empty()),
            "ssl" => ssl = Some(value),
            "sslrootcert" => out.root_cert = Some(value),
            "sslcert" => out.cert = Some(value),
            "sslkey" => out.key = Some(value),
            "max" => match value.parse::<usize>() {
                Ok(max) if max > 0 => out.max = Some(max),
                _ => return Err(DbError::Url("max must be a whole number above 0".into())),
            },
            "target_session_attrs"
                if !matches!(value.as_str(), "any" | "read-write" | "read-only") =>
            {
                return Err(DbError::Url(format!(
                    "target_session_attrs={value} isn't supported (read-write or read-only)"
                )));
            }
            k if SHARED_OPTIONS.contains(&k) => {
                shared.push(format!(
                    "{}={}",
                    percent_encode(&key),
                    percent_encode(&value)
                ));
            }
            k if DRIVER_OPTIONS.contains(&k) => out.dropped.push(key),
            "application_name" => out.application_name = Some(value),
            "user" => out.user = Some(value),
            "database" => out.database = Some(value),
            "options" => settings.insert(0, value),
            _ => settings.push(format!(
                "-c {}={}",
                options_word(&key),
                options_word(&value)
            )),
        }
    }
    out.mode = sslmode.or(ssl);
    out.options = (!settings.is_empty()).then(|| settings.join(" "));
    out.url = if shared.is_empty() {
        base.to_owned()
    } else {
        format!("{base}?{}", shared.join("&"))
    };
    Ok(out)
}

/// Reads a file `DATABASE_URL` names (`sslrootcert`, `sslcert`, `sslkey`).
#[expect(
    clippy::disallowed_methods,
    reason = "the server is a shell: DATABASE_URL names files, as postgres.js reads them"
)]
fn read_named(key: &str, path: &str) -> Result<String, DbError> {
    std::fs::read_to_string(path).map_err(|e| DbError::Url(format!("{key}: {path}: {e}")))
}

impl Database {
    /// The database at `url` (`postgres://…`), with TLS as its `sslmode`, `sslrootcert`,
    /// `sslcert`, `sslkey` and `ca` (`DATABASE_CA`, PEM) say ([`tls::TlsPlan`]), and the rest of
    /// its query as postgres.js reads it: tokio-postgres' own options, the pool's size (`max`),
    /// and every other key a setting for the session (`-c key=value` in `options`). Connects
    /// nothing yet.
    ///
    /// # Errors
    /// An unusable URL, CA or certificate file, or no system CA certificates where the mode needs
    /// them.
    pub fn new(url: &str, ca: Option<&str>) -> Result<Self, DbError> {
        let options = url_options(url)?;
        if !options.dropped.is_empty() {
            tracing::warn!(
                "DATABASE_URL: ignoring {}, which only postgres.js has",
                options.dropped.join(", ")
            );
        }
        let mut config = tokio_postgres::Config::from_str(&options.url)
            .map_err(|e| DbError::Url(e.to_string()))?;
        if let Some(name) = &options.application_name {
            config.application_name(name);
        }
        if let Some(user) = &options.user {
            config.user(user);
        }
        if let Some(database) = &options.database {
            config.dbname(database);
        }
        if let Some(settings) = &options.options {
            config.options(settings);
        }
        // postgres.js' `certificates`: the files are read whatever else is set, and DATABASE_CA
        // (db.ts' `ssl`) wins over `sslrootcert` (`{ ...files, ...ssl }`).
        let mut mode = options.mode.clone();
        let mut root_file = None;
        match options.root_cert.as_deref() {
            Some("system") if ca.is_none() => mode = Some("verify-full".into()),
            Some("system") | None => {}
            Some(path) => root_file = Some(read_named("sslrootcert", path)?),
        }
        let client = match (&options.cert, &options.key) {
            (Some(cert), Some(key)) => Some(tls::ClientCert {
                cert: read_named("sslcert", cert)?,
                key: read_named("sslkey", key)?,
            }),
            (None, None) => None,
            _ => {
                return Err(DbError::Url(
                    "sslcert and sslkey go together: give both or neither".into(),
                ));
            }
        };
        let plan = if ca.is_some() {
            tls::TlsPlan::of(mode.as_deref(), true)
        } else {
            tls::TlsPlan::with_files(mode.as_deref(), root_file.is_some(), client.is_some())
        };
        config.ssl_mode(plan.ssl_mode());
        let direct = config.get_ssl_negotiation() == tokio_postgres::config::SslNegotiation::Direct;
        let tls = tls::client_config(plan, ca.or(root_file.as_deref()), client.as_ref(), direct)?;
        Ok(Self {
            config,
            tls: tls::MakeTls::new(tls),
            pool_size: options.max.unwrap_or(POOL_SIZE),
        })
    }

    /// The server's database: `DATABASE_URL` with `DATABASE_CA`.
    ///
    /// # Errors
    /// As [`Database::new`].
    pub fn of(config: &crate::config::Config) -> Result<Self, DbError> {
        Self::new(&config.database_url, config.database_ca.as_deref())
    }

    /// db.ts `connect`: a pool of 10 connections (the URL's `max`). Connects nothing yet.
    ///
    /// # Errors
    /// The pool can't be built.
    pub fn pool(&self) -> Result<Pool, DbError> {
        let manager = Manager::from_config(
            self.config.clone(),
            self.tls.clone(),
            ManagerConfig {
                recycling_method: RecyclingMethod::Fast,
            },
        );
        // Like postgres.js, a database that doesn't answer fails a request instead of hanging it.
        Ok(Pool::builder(manager)
            .max_size(self.pool_size)
            .runtime(deadpool_postgres::Runtime::Tokio1)
            .wait_timeout(Some(DB_TIMEOUT))
            .create_timeout(Some(DB_TIMEOUT))
            .build()?)
    }

    /// One connection of its own, outside the pool (LISTEN); poll the [`Connection`].
    ///
    /// # Errors
    /// Connecting fails (TLS included).
    pub async fn connect(&self) -> Result<(Client, Connection), tokio_postgres::Error> {
        self.config.connect(self.tls.clone()).await
    }
}

/// db.ts `connect` without a CA: a pool of 10 connections from a `postgres://` URL, TLS as its
/// `sslmode` says ([`Database`]).
///
/// # Errors
/// An unusable URL, or a pool that can't be built (no connection is made yet).
pub fn connect(url: &str) -> Result<Pool, DbError> {
    Database::new(url, None)?.pool()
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

#[cfg(test)]
mod tests {
    use super::*;

    fn options(query: &str) -> UrlOptions {
        url_options(&format!("postgres://u:p@db.example.test:5433/x{query}")).unwrap()
    }

    #[test]
    fn tls_keys_are_taken_out() {
        let got = options("?sslmode=require&sslrootcert=/ca.pem&sslcert=/c.pem&sslkey=/k.pem");
        assert_eq!(got.url, "postgres://u:p@db.example.test:5433/x");
        assert_eq!(got.mode.as_deref(), Some("require"));
        assert_eq!(got.root_cert.as_deref(), Some("/ca.pem"));
        assert_eq!(got.cert.as_deref(), Some("/c.pem"));
        assert_eq!(got.key.as_deref(), Some("/k.pem"));
        assert_eq!(got.options, None);
        // sslmode first, ssl when it's missing or empty (postgres.js `query.sslmode &&`).
        assert_eq!(options("?ssl=true").mode.as_deref(), Some("true"));
        assert_eq!(options("?sslmode=&ssl=true").mode.as_deref(), Some("true"));
        assert_eq!(
            options("?ssl=true&sslmode=disable").mode.as_deref(),
            Some("disable")
        );
        assert_eq!(options("").mode, None);
    }

    #[test]
    fn tokio_postgres_keeps_what_it_reads_alike() {
        let got = options(
            "?connect_timeout=10&channel_binding=require&target_session_attrs=read-write\
             &sslnegotiation=direct&host=%2Fvar%2Frun%2Fpostgresql&port=5434",
        );
        assert_eq!(
            got.url,
            "postgres://u:p@db.example.test:5433/x?connect_timeout=10&channel_binding=require\
             &target_session_attrs=read-write&sslnegotiation=direct\
             &host=%2Fvar%2Frun%2Fpostgresql&port=5434"
        );
        assert!(got.dropped.is_empty());
        assert_eq!(got.options, None);
        // postgres.js' other session targets have no counterpart: refused by name.
        let err = url_options("postgres://u@h/x?target_session_attrs=primary").unwrap_err();
        assert!(
            err.to_string().contains("target_session_attrs=primary"),
            "{err}"
        );
    }

    #[test]
    fn driver_options_are_dropped_and_max_sizes_the_pool() {
        let got = options("?max=5&idle_timeout=20&prepare=false&keep_alive=30&fetch_types=false");
        assert_eq!(got.max, Some(5));
        assert_eq!(
            got.dropped,
            ["idle_timeout", "prepare", "keep_alive", "fetch_types"]
        );
        assert_eq!(got.url, "postgres://u:p@db.example.test:5433/x");
        assert_eq!(got.options, None);
        for bad in ["0", "-1", "ten", ""] {
            assert!(
                url_options(&format!("postgres://u@h/x?max={bad}")).is_err(),
                "{bad}"
            );
        }
        let database = Database::new("postgres://u@h/x?max=3", None).unwrap();
        assert_eq!(database.pool_size, 3);
        assert_eq!(database.pool().unwrap().status().max_size, 3);
        let database = Database::new("postgres://u@h/x", None).unwrap();
        assert_eq!(database.pool_size, POOL_SIZE);
    }

    #[test]
    fn other_keys_become_session_settings() {
        let got = options(
            "?application_name=ensydo%20api&search_path=app,public&statement_timeout=5s\
             &options=-c%20geqo%3Doff&odd%20key=a%20b%5Cc&plus=x+y",
        );
        assert_eq!(got.application_name.as_deref(), Some("ensydo api"));
        assert_eq!(
            got.options.as_deref(),
            Some(
                "-c geqo=off -c search_path=app,public -c statement_timeout=5s \
                 -c odd\\ key=a\\ b\\\\c -c plus=x\\ y"
            )
        );
        assert_eq!(got.url, "postgres://u:p@db.example.test:5433/x");
        // A key given twice: the last one, as URLSearchParams into an object.
        assert_eq!(
            options("?search_path=a&search_path=b").options.as_deref(),
            Some("-c search_path=b")
        );
        let database = Database::new(
            "postgres://u@h/x?application_name=a&search_path=s&user=v&database=d",
            None,
        )
        .unwrap();
        assert_eq!(database.config.get_application_name(), Some("a"));
        assert_eq!(database.config.get_options(), Some("-c search_path=s"));
        assert_eq!(database.config.get_user(), Some("v"));
        assert_eq!(database.config.get_dbname(), Some("d"));
    }

    #[test]
    fn tls_files_are_read_or_refused_by_name() {
        let err = Database::new("postgres://u@h/x?sslrootcert=/nonexistent/ca.pem", None)
            .unwrap_err()
            .to_string();
        assert!(err.contains("sslrootcert: /nonexistent/ca.pem"), "{err}");
        let err = Database::new("postgres://u@h/x?sslcert=/nonexistent/c.pem", None)
            .unwrap_err()
            .to_string();
        assert!(err.contains("sslcert and sslkey go together"), "{err}");
        let err = Database::new(
            "postgres://u@h/x?sslcert=/nonexistent/c.pem&sslkey=/nonexistent/k.pem",
            None,
        )
        .unwrap_err()
        .to_string();
        assert!(err.contains("sslcert: /nonexistent/c.pem"), "{err}");
        // DATABASE_CA doesn't spare the file a read (postgres.js reads it first).
        assert!(
            Database::new(
                "postgres://u@h/x?sslrootcert=/nonexistent/ca.pem",
                Some("not used")
            )
            .is_err()
        );
    }

    #[test]
    fn sslrootcert_system_is_verify_full() {
        // Whatever sslmode says, as postgres.js; system roots may be missing in a sandbox.
        for url in [
            "postgres://u@h/x?sslrootcert=system",
            "postgres://u@h/x?sslmode=disable&sslrootcert=system",
        ] {
            match Database::new(url, None) {
                Ok(database) => assert_eq!(
                    database.config.get_ssl_mode(),
                    tokio_postgres::config::SslMode::Require,
                    "{url}"
                ),
                Err(DbError::Tls(tls::TlsError::Roots(_))) => {}
                Err(e) => panic!("{url}: {e}"),
            }
        }
    }
}
