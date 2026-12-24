//! The Ensydo server (`ensydo-server`). Reads the
//! `ENSYDO_*` settings, migrates the database (or checks it's migrated, MIGRATE_ON_START=false),
//! checks the data key against it and serves the API, and the web app from `STATIC_DIR`: the
//! server the app image (the repo's `Dockerfile`) runs. With arguments it runs an admin command instead (`ensydo-server
//! migrate`, …: admin_cli.rs) or the image's health check (`health`).
#![forbid(unsafe_code)]

use std::process::ExitCode;
use std::sync::Arc;
use std::time::Duration;

use ensydo_server::config::{self, Env};
use ensydo_server::http::AppState;
use ensydo_server::static_files::StaticFiles;
use ensydo_server::{db, routes};

#[tokio::main]
async fn main() -> ExitCode {
    // The image's HEALTHCHECK (distroless: no shell or curl to ask with).
    if std::env::args().nth(1).as_deref() == Some("health") {
        return health().await;
    }
    // Any other argument: an admin command (admin_cli.rs), which ends the process.
    let args: Vec<String> = std::env::args().skip(1).collect();
    if !args.is_empty() {
        return admin(&args).await;
    }
    let env = environment();
    let config = config::load_config(&env, &read_file).map_err(|e| e.to_string());
    let version = env
        .get("ENSYDO_VERSION")
        .cloned()
        .unwrap_or_else(|| "dev".to_owned());
    // OpenTelemetry first, so that startup (migrations) is in it too (main.ts); with the
    // log, which feeds it.
    let telemetry = config.as_ref().ok().and_then(|c| c.telemetry.as_ref());
    let (otel, layers, otel_failed) =
        match telemetry.map(|t| ensydo_server::otel::start(t, &version)) {
            Some(Ok((otel, layers))) => (Some(otel), Some(layers), None),
            Some(Err(err)) => (None, None, Some(err)),
            None => (None, None, None),
        };
    // logfmt lines unless ENSYDO_LOG_FORMAT=text (log-format.ts `installLogFormat`).
    ensydo_server::log_format::install(&env, layers);
    if let Some(telemetry) = telemetry {
        match otel_failed {
            None => tracing::info!("{}", ensydo_server::otel::describe(telemetry)),
            Some(err) => tracing::warn!("telemetry off: {err}"),
        }
    }
    let served = match config {
        Ok(config) => run(env, config, version).await,
        Err(message) => Err(message),
    };
    if let Err(message) = &served {
        tracing::error!("{message}");
    }
    // What's still batched goes out before the process ends (`telemetry.shutdown()`).
    if let Some(otel) = otel {
        let flushed = tokio::task::spawn_blocking(move || otel.shutdown());
        let _ = tokio::time::timeout(Duration::from_secs(5), flushed).await;
    }
    if served.is_ok() {
        ExitCode::SUCCESS
    } else {
        ExitCode::FAILURE
    }
}

/// `ensydo-server <command> …`: an admin command its
/// output on stdout, a refusal on stderr with exit code 1. Warnings (a changed migration) go to
/// stderr through the log.
#[expect(
    clippy::print_stdout,
    clippy::print_stderr,
    reason = "a command line: what it prints is its answer"
)]
async fn admin(args: &[String]) -> ExitCode {
    tracing_subscriber::fmt()
        .with_writer(std::io::stderr)
        .with_env_filter(
            tracing_subscriber::EnvFilter::try_from_env("LOG")
                .unwrap_or_else(|_| tracing_subscriber::EnvFilter::new("warn")),
        )
        .init();
    let env = environment();
    let code = ensydo_server::admin_cli::run_cli(
        args,
        ensydo_server::admin_cli::CliIo {
            env: &env,
            out: &mut |line| println!("{line}"),
            err: &mut |line| eprintln!("{line}"),
            password: &mut read_stdin,
        },
    )
    .await;
    ExitCode::from(code)
}

/// The password for set-password: everything on stdin (the CLI drops its trailing newline).
#[expect(
    clippy::print_stderr,
    reason = "the prompt, where a person types the password"
)]
fn read_stdin() -> std::io::Result<String> {
    use std::io::{IsTerminal as _, Read as _};
    let mut stdin = std::io::stdin();
    if stdin.is_terminal() {
        eprintln!("Password (then Enter and Ctrl-D):");
    }
    let mut bytes = Vec::new();
    stdin.read_to_end(&mut bytes)?;
    Ok(String::from_utf8_lossy(&bytes).into_owned())
}

/// The server is a shell: it reads its settings from the environment.
fn environment() -> Env {
    // A variable that isn't UTF-8 can't be one of ours: skip it rather than panic.
    std::env::vars_os()
        .filter_map(|(k, v)| Some((k.into_string().ok()?, v.into_string().ok()?)))
        .collect()
}

#[expect(
    clippy::disallowed_methods,
    reason = "the server is a shell: *_FILE settings name files"
)]
fn read_file(path: &str) -> std::io::Result<String> {
    std::fs::read_to_string(path)
}

/// The check (a change of the key too), then the trial hashes, once across instances
/// (prepareDataKey). Leaves the key in `config` as the database knows it.
async fn prepare_data_key(
    client: &mut tokio_postgres::Client,
    config: &mut config::Config,
) -> Result<(), String> {
    use ensydo_server::data_key_check::{self as check, Checked, May};
    let old = config
        .data_key_old
        .take()
        .filter(|old| !old.same_secret(&config.data_key));
    let prepared = check::prepare_data_key(
        client,
        &config.data_key,
        old.as_ref(),
        if config.migrate_on_start {
            May::Change
        } else {
            May::Store
        },
    )
    .await
    .map_err(|e| e.to_string())?;
    for line in prepared.lines() {
        tracing::info!("{line}");
    }
    // The old key is still set after the change: say whether it can go.
    if prepared.old_unknown {
        tracing::warn!("{}", check::OLD_UNKNOWN);
    } else if old.is_some() && !matches!(prepared.checked, Checked::Changed(_)) {
        match ensydo_server::data_key_change::verify(&*client, &prepared.key).await {
            Ok(report) => tracing::info!(
                "data key: {}",
                check::only_this_key(&report, prepared.key.id())
            ),
            Err(err) => tracing::error!("{err}. Keep ENSYDO_DATA_KEY_OLD's key"),
        }
    }
    config.data_key = prepared.key;
    Ok(())
}

async fn run(env: Env, mut config: config::Config, version: String) -> Result<(), String> {
    for warning in config::config_warnings(&config, &env) {
        tracing::warn!("{warning}");
    }
    // DATABASE_URL's sslmode and DATABASE_CA (db.ts `connect`, `databaseTls`).
    let database = db::Database::of(&config).map_err(|e| e.to_string())?;
    let pool = database.pool().map_err(|e| e.to_string())?;
    {
        let mut client = pool.get().await.map_err(|e| format!("database: {e}"))?;
        if config.migrate_on_start {
            let applied = db::migrate(&mut client)
                .await
                .map_err(|e| format!("not migrating: {e}"))?;
            if !applied.is_empty() {
                tracing::info!("applied migrations: {}", applied.join(", "));
            }
        } else {
            let missing = db::unapplied_migrations(&client)
                .await
                .map_err(|e| e.to_string())?;
            if !missing.is_empty() {
                return Err(format!(
                    "migrations not applied ({}): run `ensydo-server migrate` first (ENSYDO_MIGRATE_ON_START=false)",
                    missing.join(", ")
                ));
            }
        }
        prepare_data_key(&mut client, &mut config).await?;
    }
    let setting = |name: &str| env.get(&format!("ENSYDO_{name}")).cloned();
    let addr = format!("{}:{}", config.host, config.port);
    let state = Arc::new(AppState::new(
        config,
        pool.clone(),
        version,
        setting("BUILD").and_then(|b| b.parse().ok()).unwrap_or(0),
    )?);
    // LISTEN on its own connection, reconnecting when it drops (events.ts `listen`).
    state.feed.listen(database, pool.clone());
    // Open event streams, a gauge (main.ts `observeSyncStreams`).
    let _streams = state
        .config
        .telemetry
        .is_some()
        .then(|| ensydo_server::otel::observe_sync_streams(&state.feed));
    // The trial's mails and the server copies of trials that ended without a plan.
    if state.config.billing.is_some() {
        ensydo_server::trial::start_trial_sweep(pool.clone(), Arc::clone(&state));
    }
    // Each provider subscription fetched again about daily: a lost webhook can't stick.
    if !state.providers.is_empty() {
        ensydo_server::billing_providers::start_billing_recheck(pool.clone(), Arc::clone(&state));
    }
    if let Some(files) = &state.files {
        ensydo_server::files::start_file_cleanup(pool, Arc::clone(files));
    }
    // The trash purge, the usage and handshake sweeps, the stats report, the feedback purge and
    // the usage counters' reconcile (jobs.rs).
    ensydo_server::jobs::start(&state);
    // The reminders that are due, every 15 seconds (push.ts `startReminderScheduler`).
    let reminders = ensydo_server::push::reminders::start_for(&state);
    let waker = Arc::clone(&state.push.waker);
    // STATIC_DIR: the web app beside the API, on one origin (static.ts `withStatic`).
    let files = match &state.config.static_dir {
        Some(dir) => Some(Arc::new(
            StaticFiles::new(
                dir,
                state.config.app_url.scheme() == "https",
                &state.config.models,
                state.config.downloads.as_ref(),
            )
            .await?,
        )),
        None => None,
    };
    let app = routes::api(state)
        .map_err(|e| e.to_string())?
        .into_router_with(files);
    let listener = tokio::net::TcpListener::bind(&addr)
        .await
        .map_err(|e| format!("can't listen on {addr}: {e}"))?;
    tracing::info!("server listening on http://{addr}");
    // SIGINT or SIGTERM: the server stops taking requests, and at the same time the scheduler
    // stops; a tick in flight finishes, so the reminders it claimed still go out, as far as
    // Docker's 10 s grace allows (main.ts races it against 7 s).
    let (signal, signalled) = tokio::sync::watch::channel(false);
    tokio::spawn(async move {
        shutdown().await;
        let _ = signal.send(true);
    });
    let mut until_stop = signalled.clone();
    let mut stopping = tokio::spawn(async move {
        let _ = until_stop.wait_for(|s| *s).await;
        waker.stop();
        let _ = tokio::time::timeout(Duration::from_secs(7), reminders.stop()).await;
    });
    let mut until_drain = signalled;
    let serving = axum::serve(
        listener,
        app.into_make_service_with_connect_info::<std::net::SocketAddr>(),
    )
    .with_graceful_shutdown(async move {
        let _ = until_drain.wait_for(|s| *s).await;
    })
    .into_future();
    tokio::pin!(serving);
    // The graceful shutdown waits for every connection, and a device's event stream
    // (`/api/sync/events`) never ends: so the process leaves once the reminders have stopped and
    // the requests in flight have had 2 s more, streams still open or not (main.ts exits after
    // `server.close()`, the same wait and up to 5 s for the queries running).
    tokio::select! {
        served = &mut serving => {
            let served = served.map_err(|e| e.to_string());
            if served.is_ok() {
                let _ = stopping.await;
            } else {
                stopping.abort();
            }
            served
        }
        _ = &mut stopping => {
            // Requests in flight get a moment more (inside Docker's 10 s with the 7 s above).
            let _ = tokio::time::timeout(Duration::from_secs(2), &mut serving).await;
            Ok(())
        }
    }
}

/// SIGINT or SIGTERM (Docker's stop): the server stops taking requests and gives those in flight
/// a moment to finish (`run`).
async fn shutdown() {
    let term = async {
        match tokio::signal::unix::signal(tokio::signal::unix::SignalKind::terminate()) {
            Ok(mut signal) => {
                signal.recv().await;
            }
            Err(_) => std::future::pending().await,
        }
    };
    tokio::select! {
        _ = tokio::signal::ctrl_c() => {}
        () = term => {}
    }
}

/// `ensydo-server health`: whether this container's server answers `/api/health` with 200
/// (the Dockerfile's HEALTHCHECK, as the TS image's `fetch`).
async fn health() -> ExitCode {
    use tokio::io::{AsyncReadExt, AsyncWriteExt};
    let env = environment();
    let port = env.get("PORT").map_or("8080", String::as_str);
    let ask = async {
        let mut stream = tokio::net::TcpStream::connect(format!("127.0.0.1:{port}")).await?;
        stream
            .write_all(b"GET /api/health HTTP/1.0\r\nHost: 127.0.0.1\r\n\r\n")
            .await?;
        let mut head = [0_u8; 12];
        stream.read_exact(&mut head).await?;
        std::io::Result::Ok(head.starts_with(b"HTTP/1.0 200") || head.starts_with(b"HTTP/1.1 200"))
    };
    match tokio::time::timeout(Duration::from_secs(4), ask).await {
        Ok(Ok(true)) => ExitCode::SUCCESS,
        _ => ExitCode::FAILURE,
    }
}
