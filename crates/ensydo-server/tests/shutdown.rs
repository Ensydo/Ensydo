//! The binary's shutdown: on SIGTERM it leaves once the reminders have stopped, even while a
//! device's event stream (`GET /api/sync/events`, which never ends) is still open (main.ts
//! `server.close()` + exit).
//!
//! Needs `TEST_DATABASE_URL` as `http.rs` does; without it the test passes doing nothing.

#![expect(
    clippy::unwrap_used,
    clippy::disallowed_methods,
    clippy::disallowed_types,
    reason = "tests: the helpers may unwrap; this one runs the built binary, signals it, reads the \
              environment, a free port, the clock and a temp dir"
)]

use std::process::{Child, Command, Stdio};
use std::time::{Duration, Instant};

use ensydo_server::auth::{hash_token, new_token};
use ensydo_server::db;
use tokio::io::{AsyncReadExt, AsyncWriteExt};

fn admin_url() -> Option<String> {
    let url = std::env::var("TEST_DATABASE_URL").ok();
    // On CI they must run: without a database they'd pass there doing nothing.
    assert!(
        url.is_some() || std::env::var("CI").as_deref() != Ok("true"),
        "TEST_DATABASE_URL is unset on CI (CI=true): the database tests would be skipped"
    );
    url
}

async fn admin_run(admin: &str, sql: &str) {
    let (client, conn) = tokio_postgres::connect(admin, tokio_postgres::NoTls)
        .await
        .unwrap();
    tokio::spawn(conn);
    client.batch_execute(sql).await.unwrap();
}

/// A port nobody listens on right now.
fn free_port() -> u16 {
    std::net::TcpListener::bind("127.0.0.1:0")
        .unwrap()
        .local_addr()
        .unwrap()
        .port()
}

/// Reads until the end of the response's headers.
async fn read_head(stream: &mut tokio::net::TcpStream) -> String {
    let mut head = Vec::new();
    let mut byte = [0_u8; 1];
    while !head.ends_with(b"\r\n\r\n") {
        stream.read_exact(&mut byte).await.unwrap();
        head.push(byte[0]);
    }
    String::from_utf8_lossy(&head).into_owned()
}

async fn get(port: u16, path: &str, token: Option<&str>) -> tokio::net::TcpStream {
    let mut stream = tokio::net::TcpStream::connect(("127.0.0.1", port))
        .await
        .unwrap();
    let auth = token.map_or(String::new(), |t| format!("Authorization: Bearer {t}\r\n"));
    stream
        .write_all(format!("GET {path} HTTP/1.1\r\nHost: 127.0.0.1\r\n{auth}\r\n").as_bytes())
        .await
        .unwrap();
    stream
}

fn spawn(url: &str, port: u16, files: &std::path::Path) -> Child {
    Command::new(env!("CARGO_BIN_EXE_ensydo-server"))
        .env_clear()
        .env("DATABASE_URL", url)
        .env(
            "ENSYDO_DATA_KEY",
            "CQkJCQkJCQkJCQkJCQkJCQkJCQkJCQkJCQkJCQkJCQk=",
        )
        .env("HOST", "127.0.0.1")
        .env("PORT", port.to_string())
        .env("ENSYDO_APP_URL", format!("http://127.0.0.1:{port}"))
        .env("ENSYDO_FILES_DIR", files)
        .env("ENSYDO_TELEMETRY_DEFAULT", "off")
        .env("ENSYDO_ANDROID_RELEASES", "off")
        .stdout(Stdio::null())
        .stderr(Stdio::null())
        .spawn()
        .unwrap()
}

#[tokio::test]
async fn sigterm_exits_with_an_event_stream_open() {
    let Some(admin) = admin_url() else { return };
    let name = format!(
        "ensydo_shutdown_{}",
        new_token().to_lowercase().replace(['-', '_'], "")
    );
    admin_run(&admin, &format!("create database {name}")).await;
    let url = match admin.rsplit_once('/') {
        Some((base, _)) => format!("{base}/{name}"),
        None => panic!("TEST_DATABASE_URL has no database"),
    };
    let pool = db::connect(&url).unwrap();
    db::migrate(&mut pool.get().await.unwrap()).await.unwrap();
    let token = new_token();
    {
        let db = pool.get().await.unwrap();
        let user: uuid::Uuid = db
            .query_one("insert into users (role) values ('user') returning id", &[])
            .await
            .unwrap()
            .get(0);
        db.execute(
            "insert into sessions (token_hash, user_id, expires_at, authed_at)
             values ($1, $2, now() + interval '1 day', now())",
            &[&hash_token(&token), &user],
        )
        .await
        .unwrap();
    }
    let files = std::env::temp_dir().join(&name);
    std::fs::create_dir_all(&files).unwrap();
    let port = free_port();
    let mut child = spawn(&url, port, &files);

    let outcome = async {
        let started = Instant::now();
        loop {
            assert!(started.elapsed() < Duration::from_secs(30), "no start");
            assert!(child.try_wait().unwrap().is_none(), "the server exited");
            if let Ok(mut s) = tokio::net::TcpStream::connect(("127.0.0.1", port)).await {
                s.write_all(b"GET /api/health HTTP/1.1\r\nHost: x\r\nConnection: close\r\n\r\n")
                    .await
                    .unwrap();
                if read_head(&mut s).await.starts_with("HTTP/1.1 200") {
                    break;
                }
            }
            tokio::time::sleep(Duration::from_millis(100)).await;
        }
        // The stream that never ends.
        let mut stream = get(port, "/api/sync/events", Some(&token)).await;
        let head = read_head(&mut stream).await;
        assert!(head.starts_with("HTTP/1.1 200"), "{head}");
        assert!(head.contains("text/event-stream"), "{head}");

        let pid = child.id().to_string();
        let sent = Command::new("kill").args(["-TERM", &pid]).status().unwrap();
        assert!(sent.success());
        let deadline = Instant::now() + Duration::from_secs(9);
        let status = loop {
            if let Some(status) = child.try_wait().unwrap() {
                break Some(status);
            }
            if Instant::now() > deadline {
                break None;
            }
            tokio::time::sleep(Duration::from_millis(50)).await;
        };
        drop(stream);
        status
    }
    .await;
    if outcome.is_none() {
        let _ = child.kill();
    }
    let _ = child.wait();
    let _ = std::fs::remove_dir_all(&files);
    drop(pool);
    admin_run(
        &admin,
        &format!("drop database if exists {name} with (force)"),
    )
    .await;
    let status = outcome.expect("still running 9 s after SIGTERM, with an event stream open");
    assert!(status.success(), "{status}");
}
