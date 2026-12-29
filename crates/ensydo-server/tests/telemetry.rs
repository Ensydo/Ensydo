//! The clients' telemetry forwarded to a collector on this machine, end to end against a real
//! database: telemetry.test.ts' route cases (who may send, what gets through, the limits).
//!
//! Needs `TEST_DATABASE_URL` (as tests/routes.rs); without it every test passes doing nothing
//! (except on CI, `CI=true`, where it fails).

#![expect(
    clippy::unwrap_used,
    clippy::panic,
    reason = "tests: the helpers outside #[test] fns may panic too"
)]

use std::sync::{Arc, Mutex};

use axum::Router;
use axum::body::{Body, Bytes};
use axum::extract::State;
use deadpool_postgres::Pool;
use ensydo_server::auth::{create_password_user, create_session, new_token};
use ensydo_server::config::{Env, load_config};
use ensydo_server::http::AppState;
use ensydo_server::{db, routes};
use http::{HeaderMap, Request, StatusCode};
use http_body_util::BodyExt;
use serde_json::{Value, json};
use tower::ServiceExt;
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

async fn fresh_db(admin: &str) -> (String, String) {
    let name = format!(
        "ensydo_telemetry_{}",
        new_token().to_lowercase().replace(['-', '_'], "")
    );
    admin_exec(admin, &format!("create database {name}")).await;
    let url = match admin.rsplit_once('/') {
        Some((base, _)) => format!("{base}/{name}"),
        None => panic!("TEST_DATABASE_URL has no database"),
    };
    let pool = db::connect(&url).unwrap();
    db::migrate(&mut pool.get().await.unwrap()).await.unwrap();
    (url, name)
}

/// What the collector got: path, Authorization, Content-Type, body.
type Got = Arc<Mutex<Vec<(String, Option<String>, Option<String>, String)>>>;

/// A collector at `http://127.0.0.1:<port>`, answering `status`.
async fn collector(status: StatusCode) -> (Got, String) {
    let got = Got::default();
    let app = Router::new()
        .fallback(
            move |State(got): State<Got>, uri: http::Uri, headers: HeaderMap, body: Bytes| async move {
                let header = |name| headers.get(name).map(|v: &http::HeaderValue| v.to_str().unwrap().to_owned());
                got.lock().unwrap().push((
                    uri.path().to_owned(),
                    header("authorization"),
                    header("content-type"),
                    String::from_utf8(body.to_vec()).unwrap(),
                ));
                status
            },
        )
        .with_state(Arc::clone(&got));
    let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
    let port = listener.local_addr().unwrap().port();
    tokio::spawn(async move { axum::serve(listener, app).await.unwrap() });
    (got, format!("http://127.0.0.1:{port}"))
}

struct World {
    app: Router,
    pool: Pool,
    state: Arc<AppState>,
}

/// The server, with `extra` settings.
fn world(url: &str, extra: &[(&str, &str)]) -> World {
    let mut env: Env = [
        ("DATABASE_URL", url),
        ("ENSYDO_APP_URL", "http://app.test"),
        ("ENSYDO_DATA_KEY", DATA_KEY),
    ]
    .iter()
    .map(|(k, v)| ((*k).to_owned(), (*v).to_owned()))
    .collect();
    for (k, v) in extra {
        env.insert((*k).to_owned(), (*v).to_owned());
    }
    let config = load_config(&env, &|_| Err(std::io::ErrorKind::NotFound.into())).unwrap();
    let pool = db::connect(url).unwrap();
    // The app's own pool, as small as it goes: a request that asks for a second one hangs.
    let app_pool = db::connect(&format!("{url}?max=1")).unwrap();
    let state = Arc::new(AppState::new(config, app_pool, "test".into(), 7).unwrap());
    let app = routes::api(state.clone()).unwrap().into_router();
    World { app, pool, state }
}

/// The settings of an instance with a collector at `base`, telemetry on or off by default.
fn with_collector(base: &str, default_on: &'static str) -> Vec<(&'static str, String)> {
    vec![
        ("OTEL_EXPORTER_OTLP_ENDPOINT", base.to_owned()),
        (
            "OTEL_EXPORTER_OTLP_HEADERS",
            "authorization=Bearer%20collector".to_owned(),
        ),
        ("ENSYDO_TELEMETRY_DEFAULT", default_on.to_owned()),
    ]
}

fn world_with(url: &str, settings: &[(&'static str, String)]) -> World {
    let extra: Vec<(&str, &str)> = settings.iter().map(|(k, v)| (*k, v.as_str())).collect();
    world(url, &extra)
}

struct Answer {
    status: StatusCode,
    retry_after: Option<u64>,
    body: String,
}

impl World {
    async fn person(&self, email: &str) -> (Uuid, String) {
        let db = self.pool.get().await.unwrap();
        let id = create_password_user(
            &**db,
            &self.state.data_key,
            email,
            "not-a-hash",
            None,
            true,
            None,
        )
        .await
        .unwrap()
        .unwrap();
        let token = create_session(&**db, id, None, false, None, true)
            .await
            .unwrap();
        (id, token)
    }

    async fn request(
        &self,
        method: &str,
        path: &str,
        token: &str,
        kind: &str,
        body: String,
    ) -> Answer {
        let mut req = Request::builder()
            .method(method)
            .uri(path)
            .header("host", "app.test")
            .header("content-type", kind);
        if !token.is_empty() {
            req = req.header("authorization", format!("Bearer {token}"));
        }
        let res = self
            .app
            .clone()
            .oneshot(req.body(Body::from(body)).unwrap())
            .await
            .unwrap();
        let status = res.status();
        let retry_after = res
            .headers()
            .get("retry-after")
            .map(|v| v.to_str().unwrap().parse().unwrap());
        let bytes = res.into_body().collect().await.unwrap().to_bytes();
        Answer {
            status,
            retry_after,
            body: String::from_utf8_lossy(&bytes).into_owned(),
        }
    }

    async fn send(&self, token: &str, signal: &str, kind: &str, body: &str) -> Answer {
        let path = format!("/api/telemetry/v1/{signal}");
        self.request("POST", &path, token, kind, body.to_owned())
            .await
    }

    async fn traces(&self, token: &str, body: &str) -> StatusCode {
        self.send(token, "traces", "application/json", body)
            .await
            .status
    }

    async fn turn(&self, token: &str, on: bool) {
        let body = json!({ "on": on }).to_string();
        let res = self
            .request("PUT", "/api/me/telemetry", token, "application/json", body)
            .await;
        assert_eq!(res.status, StatusCode::NO_CONTENT);
    }
}

macro_rules! with_db {
    ($name:ident, $body:expr) => {
        #[tokio::test]
        async fn $name() {
            let Some(admin) = admin_url() else { return };
            let (url, name) = fresh_db(&admin).await;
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

const EMPTY: &str = r#"{"resourceSpans":[]}"#;

fn web(extra: &[(&str, &str)]) -> Value {
    let mut attributes =
        vec![json!({ "key": "service.name", "value": { "stringValue": "ensydo-web" } })];
    for (key, value) in extra {
        attributes.push(json!({ "key": key, "value": { "stringValue": value } }));
    }
    json!({ "resource": { "attributes": attributes }, "scopeSpans": [] })
}

with_db!(is_off_without_an_endpoint, async |url: String| {
    let w = world(&url, &[]);
    let (_, token) = w.person("none@example.com").await;
    let res = w.send(&token, "traces", "application/json", EMPTY).await;
    assert_eq!(res.status, StatusCode::NOT_FOUND);
    assert_eq!(res.body, r#"{"error":"not_found"}"#);
    assert_eq!(
        w.send("", "traces", "application/json", EMPTY).await.status,
        StatusCode::UNAUTHORIZED
    );
});

with_db!(
    forwards_a_user_s_telemetry_until_they_turn_it_off,
    async |url: String| {
        let (got, base) = collector(StatusCode::OK).await;
        let w = world_with(&url, &with_collector(&base, "on"));
        let (id, token) = w.person("on@example.com").await;
        assert_eq!(w.traces(&token, EMPTY).await, StatusCode::NO_CONTENT);
        assert_eq!(
            got.lock().unwrap().clone(),
            [(
                "/v1/traces".to_owned(),
                Some("Bearer collector".to_owned()),
                Some("application/json".to_owned()),
                EMPTY.to_owned()
            )]
        );
        for signal in ["profiles", "logs", "%FF"] {
            let res = w.send(&token, signal, "application/json", EMPTY).await;
            assert_eq!(res.status, StatusCode::NOT_FOUND, "{signal}");
            assert_eq!(res.body, r#"{"error":"not_found"}"#);
        }
        for kind in ["text/plain", "application/x-protobuf"] {
            let res = w.send(&token, "traces", kind, EMPTY).await;
            assert_eq!(res.status, StatusCode::UNSUPPORTED_MEDIA_TYPE);
            assert_eq!(res.body, r#"{"error":"unsupported_media_type"}"#);
        }
        // Only the web app's service, tagged with its user.
        let body = json!({ "resourceMetrics": [web(&[("user.id", "someone"), ("service.instance.id", "x")])] });
        let res = w
            .send(&token, "metrics", "application/json", &body.to_string())
            .await;
        assert_eq!(res.status, StatusCode::NO_CONTENT);
        let sent: Value = serde_json::from_str(&got.lock().unwrap()[1].3).unwrap();
        assert_eq!(got.lock().unwrap()[1].0, "/v1/metrics");
        assert_eq!(
            sent["resourceMetrics"][0]["resource"]["attributes"],
            json!([
                { "key": "service.name", "value": { "stringValue": "ensydo-web" } },
                { "key": "user.id", "value": { "stringValue": id.to_string() } },
            ])
        );
        let server = json!({ "resourceSpans": [{ "resource": { "attributes": [
        { "key": "service.name", "value": { "stringValue": "ensydo" } },
    ] } }] });
        let res = w
            .send(&token, "traces", "application/json", &server.to_string())
            .await;
        assert_eq!(res.status, StatusCode::BAD_REQUEST);
        assert_eq!(res.body, r#"{"error":"bad_request"}"#);

        w.turn(&token, false).await;
        let res = w.send(&token, "traces", "application/json", EMPTY).await;
        assert_eq!(res.status, StatusCode::FORBIDDEN);
        assert_eq!(res.body, r#"{"error":"telemetry_off"}"#);
        assert_eq!(got.lock().unwrap().len(), 2);
    }
);

with_db!(
    follows_the_instance_default_until_the_user_chooses,
    async |url: String| {
        let (_, base) = collector(StatusCode::OK).await;
        let w = world_with(&url, &with_collector(&base, "off"));
        let (_, token) = w.person("default@example.com").await;
        assert_eq!(w.traces(&token, EMPTY).await, StatusCode::FORBIDDEN);
        w.turn(&token, true).await;
        assert_eq!(w.traces(&token, EMPTY).await, StatusCode::NO_CONTENT);
    }
);

with_db!(a_collector_that_refuses_is_a_502, async |url: String| {
    let (_, base) = collector(StatusCode::UNAUTHORIZED).await;
    let w = world_with(&url, &with_collector(&base, "on"));
    let (_, token) = w.person("refused@example.com").await;
    let res = w.send(&token, "traces", "application/json", EMPTY).await;
    assert_eq!(res.status, StatusCode::BAD_GATEWAY);
    assert_eq!(res.body, "");
    // Nobody there at all.
    let w = world_with(&url, &with_collector("http://127.0.0.1:1", "on"));
    assert_eq!(w.traces(&token, EMPTY).await, StatusCode::BAD_GATEWAY);
});

with_db!(
    caps_the_bytes_a_user_forwards_per_minute,
    async |url: String| {
        let (got, base) = collector(StatusCode::OK).await;
        let w = world_with(&url, &with_collector(&base, "on"));
        let (_, token) = w.person("bytes@example.com").await;
        let pad = "x".repeat(400 * 1024);
        let big = json!({ "resourceSpans": [web(&[("pad", &pad)])] }).to_string();
        let mut statuses = Vec::new();
        for _ in 0..6 {
            statuses.push(w.traces(&token, &big).await);
        }
        let ok = StatusCode::NO_CONTENT;
        assert_eq!(
            statuses,
            [ok, ok, ok, ok, ok, StatusCode::TOO_MANY_REQUESTS]
        );
        assert_eq!(got.lock().unwrap().len(), 5);
    }
);

with_db!(
    says_in_retry_after_when_a_refused_client_may_send_again,
    async |url: String| {
        let (_, base) = collector(StatusCode::OK).await;
        let w = world_with(&url, &with_collector(&base, "on"));
        let (_, token) = w.person("retry@example.com").await;
        for _ in 0..60 {
            assert_eq!(w.traces(&token, EMPTY).await, StatusCode::NO_CONTENT);
        }
        let res = w.send(&token, "traces", "application/json", EMPTY).await;
        assert_eq!(res.status, StatusCode::TOO_MANY_REQUESTS);
        assert_eq!(res.body, "");
        let seconds = res.retry_after.unwrap();
        assert!((1..=60).contains(&seconds), "{seconds}");
    }
);

with_db!(
    a_body_past_the_limit_is_413_as_hono_says_it,
    async |url: String| {
        let (_, base) = collector(StatusCode::OK).await;
        let w = world_with(&url, &with_collector(&base, "on"));
        let (_, token) = w.person("large@example.com").await;
        // No declared length: the limit cuts the body as it's read.
        let pad = "x".repeat(600 * 1024);
        let res = w.send(&token, "traces", "application/json", &pad).await;
        assert_eq!(res.status, StatusCode::PAYLOAD_TOO_LARGE);
        assert_eq!(res.body, "Payload Too Large");
    }
);

/// The server's log, as this test's thread writes it.
#[derive(Clone, Default)]
struct Log(Arc<Mutex<Vec<u8>>>);

impl std::io::Write for Log {
    fn write(&mut self, line: &[u8]) -> std::io::Result<usize> {
        let mut log = self.0.lock().map_err(|_| std::io::ErrorKind::Other)?;
        log.extend_from_slice(line);
        Ok(line.len())
    }

    fn flush(&mut self) -> std::io::Result<()> {
        Ok(())
    }
}

impl Log {
    /// What was logged since the last call.
    fn take(&self) -> String {
        String::from_utf8(std::mem::take(&mut *self.0.lock().unwrap())).unwrap()
    }
}

with_db!(
    an_error_report_leaves_no_task_or_address_in_the_log,
    async |url: String| {
        let log = Log::default();
        let to = log.clone();
        let _logging = tracing::subscriber::set_default(
            tracing_subscriber::fmt()
                .with_ansi(false)
                .with_writer(move || to.clone())
                .finish(),
        );
        let (_, base) = collector(StatusCode::OK).await;
        let w = world_with(&url, &with_collector(&base, "on"));
        let (id, token) = w.person("reports@example.com").await;
        let post = async |path: &str, token: &str, body: Value| {
            let res = w
                .request("POST", path, token, "application/json", body.to_string())
                .await;
            assert_eq!(res.status, StatusCode::NO_CONTENT, "{path}");
            log.take()
        };
        // What an error can carry along: a task's title, somebody's address.
        let message = "can't save \"Call the clinic about the test results\"";
        let stack = "at mail (anna@private.example)";
        let clean = |logged: &str| {
            assert!(!logged.contains("clinic"), "{logged}");
            assert!(!logged.contains("anna@"), "{logged}");
        };

        for (level, prefix) in [
            ("info", "client info: "),
            ("warn", "client warn: "),
            ("error", "client error: "),
        ] {
            let error = json!({ "at": 0, "where": "app", "level": level, "message": message, "stack": stack });
            let logged = post("/api/client-errors", &token, json!({ "errors": [error] })).await;
            assert!(logged.contains(prefix), "{logged}");
            assert!(logged.contains("can't save"), "{logged}");
            assert!(logged.contains("at mail (<email>)"), "{logged}");
            clean(&logged);
            // Whose it is only stands in development diagnostics.
            assert_eq!(
                logged.contains(&id.to_string()),
                level == "info",
                "{logged}"
            );
        }

        let report = json!({
            "kind": "crash", "source": "crash", "at": 0, "where": "app", "message": message,
            "stack": [stack], "version": "1", "platform": "web", "screen": "/",
            "uptime": 0,
        });
        let logged = post(
            "/api/problem-reports",
            &token,
            json!({ "reports": [report] }),
        )
        .await;
        assert!(logged.contains("client report: "), "{logged}");
        assert!(logged.contains("at mail (<email>)"), "{logged}");
        clean(&logged);
        assert!(!logged.contains(&id.to_string()), "{logged}");

        // With Send diagnostics off nothing is logged, and neither from someone signed out.
        w.turn(&token, false).await;
        log.take();
        for token in [token.as_str(), ""] {
            let error = json!({ "at": 0, "where": "app", "message": "gone wrong" });
            let logged = post("/api/client-errors", token, json!({ "errors": [error] })).await;
            assert!(!logged.contains("gone wrong"), "{logged}");
        }
    }
);
