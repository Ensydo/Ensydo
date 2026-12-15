//! The Ensydo server in Rust (`ensydo-server`): a port of `apps/server/src/main.ts`. Reads the
//! `ENSYDO_*` settings, migrates the database (or checks it's migrated, MIGRATE_ON_START=false),
//! checks the data key against it and serves the API. Deploys nowhere yet: CI runs the black-box
//! API suite against it.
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
    tracing_subscriber::fmt()
        .with_env_filter(
            tracing_subscriber::EnvFilter::try_from_env("LOG")
                .unwrap_or_else(|_| tracing_subscriber::EnvFilter::new("info")),
        )
        .init();
    match run().await {
        Ok(()) => ExitCode::SUCCESS,
        Err(message) => {
            tracing::error!("{message}");
            ExitCode::FAILURE
        }
    }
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

async fn run() -> Result<(), String> {
    let env = environment();
    let config = config::load_config(&env, &read_file).map_err(|e| e.to_string())?;
    for warning in config::config_warnings(&config, &env) {
        tracing::warn!("{warning}");
    }
    if config.database_ca.is_some() {
        return Err(
            "DATABASE_CA: TLS to Postgres isn't in the Rust server yet; \
                    it won't connect without it"
                .into(),
        );
    }
    let pool = db::connect(&config.database_url).map_err(|e| e.to_string())?;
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
                    "migrations not applied ({}): run the TS server's `cli.js migrate` first (ENSYDO_MIGRATE_ON_START=false)",
                    missing.join(", ")
                ));
            }
        }
        ensydo_server::data_key_check::check_data_key(&**client, &config.data_key)
            .await
            .map_err(|e| e.to_string())?;
        // The trial hashes, once across instances (prepareDataKey): waits for another
        // instance's instead of skipping it, as trial checks need the rows keyed.
        let lock = db::locks::DATA_KEY_BACKFILL;
        client
            .execute("select pg_advisory_lock($1)", &[&lock])
            .await
            .map_err(|e| format!("database: {e}"))?;
        let keyed =
            ensydo_server::trial::key_legacy_trial_hashes(&**client, &config.data_key).await;
        let _ = client
            .execute("select pg_advisory_unlock($1)", &[&lock])
            .await;
        match keyed {
            Ok(0) => {}
            Ok(n) => tracing::info!("data key: keyed {n} trial_emails"),
            Err(err) => return Err(format!("data key: {err}")),
        }
    }
    let setting = |name: &str| env.get(&format!("ENSYDO_{name}")).cloned();
    let addr = format!("{}:{}", config.host, config.port);
    let database_url = config.database_url.clone();
    let state = Arc::new(AppState::new(
        config,
        pool.clone(),
        setting("VERSION").unwrap_or_else(|| "dev".to_owned()),
        setting("BUILD").and_then(|b| b.parse().ok()).unwrap_or(0),
    )?);
    // LISTEN on its own connection, reconnecting when it drops (events.ts `listen`).
    state.feed.listen(database_url, pool.clone());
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
