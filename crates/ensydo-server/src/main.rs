//! The Ensydo server in Rust (`ensydo-server`): a port of `apps/server/src/main.ts`. Reads the
//! `ENSYDO_*` settings, migrates the database (or checks it's migrated, MIGRATE_ON_START=false),
//! checks the data key against it, runs the reminder scheduler and serves the API. Deploys nowhere
//! yet: CI runs the black-box API suite against it.
#![forbid(unsafe_code)]

use std::future::IntoFuture;
use std::process::ExitCode;
use std::sync::Arc;
use std::time::Duration;

use ensydo_server::config::{self, Env};
use ensydo_server::http::AppState;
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
    }
    // Without the system's CA certificates no push can go out, but the API still serves.
    let sender =
        ensydo_server::web_push::WebPushSender::new(pool.clone(), config.vapid_subject.clone())
            .inspect_err(|e| tracing::error!("reminders won't be pushed: {e}"))
            .ok();
    let reminders_pool = pool.clone();
    let setting = |name: &str| env.get(&format!("ENSYDO_{name}")).cloned();
    let addr = format!("{}:{}", config.host, config.port);
    let state = Arc::new(AppState::new(
        config,
        pool,
        setting("VERSION").unwrap_or_else(|| "dev".to_owned()),
        setting("BUILD").and_then(|b| b.parse().ok()).unwrap_or(0),
    )?);
    let app = routes::api(state).map_err(|e| e.to_string())?.into_router();
    let listener = tokio::net::TcpListener::bind(&addr)
        .await
        .map_err(|e| format!("can't listen on {addr}: {e}"))?;
    tracing::info!("server listening on http://{addr}");
    // Reminders due go out as Web Push (push.ts' scheduler).
    let reminders = sender.map(|sender| {
        ensydo_server::reminders::Scheduler::start(
            reminders_pool,
            Arc::new(sender),
            ensydo_server::reminders::TICK,
        )
    });
    // One signal stops both: the HTTP server drains while the scheduler finishes its tick.
    let (stopping, stopped) = tokio::sync::watch::channel(false);
    tokio::spawn(async move {
        shutdown().await;
        let _ = stopping.send(true);
    });
    let mut until_stopped = stopped.clone();
    let served = axum::serve(
        listener,
        app.into_make_service_with_connect_info::<std::net::SocketAddr>(),
    )
    .with_graceful_shutdown(async move {
        let _ = until_stopped.wait_for(|s| *s).await;
    })
    .into_future();
    let (served, ()) = tokio::join!(served, stop_reminders(reminders, stopped));
    served.map_err(|e| e.to_string())
}

/// Stops the reminder scheduler once the server is stopping. Reminders claimed by a tick in flight
/// still go out, as far as Docker's 10 s grace allows: 7 s, as main.ts waits.
async fn stop_reminders(
    reminders: Option<ensydo_server::reminders::Scheduler>,
    mut stopped: tokio::sync::watch::Receiver<bool>,
) {
    let Some(reminders) = reminders else { return };
    let _ = stopped.wait_for(|s| *s).await;
    if tokio::time::timeout(Duration::from_secs(7), reminders.stop())
        .await
        .is_err()
    {
        tracing::warn!("reminder scheduler: stopped before its tick finished");
    }
}

/// SIGINT or SIGTERM (Docker's stop): the server stops taking requests and finishes those in
/// flight.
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
