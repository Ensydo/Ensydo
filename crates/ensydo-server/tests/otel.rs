//! The server's own telemetry (otel.rs) against a stand-in OTLP/HTTP collector on this machine:
//! its spans, log records and metrics arrive at `/v1/traces`, `/v1/logs` and `/v1/metrics` with
//! the configured headers and service, a request's span is named by its route and continues the
//! client's trace, and an opted-out user's requests leave nothing (telemetry.test.ts).
//!
//! The opt-out part needs `TEST_DATABASE_URL` (as tests/routes.rs); without it, only the rest runs.

#![expect(
    clippy::unwrap_used,
    clippy::panic,
    reason = "tests: the helpers outside #[test] fns may panic too"
)]

use std::sync::{Arc, Mutex};

use axum::Router;
use axum::body::{Body, Bytes};
use axum::extract::State;
use ensydo_server::auth::{create_password_user, create_session, new_token};
use ensydo_server::config::{Env, load_config};
use ensydo_server::http::AppState;
use ensydo_server::{db, log_format, otel, routes};
use http::{HeaderMap, Request, StatusCode};
use opentelemetry::propagation::TextMapPropagator as _;
use opentelemetry_http::HeaderExtractor;
use opentelemetry_proto::tonic::collector::logs::v1::ExportLogsServiceRequest;
use opentelemetry_proto::tonic::collector::metrics::v1::ExportMetricsServiceRequest;
use opentelemetry_proto::tonic::collector::trace::v1::ExportTraceServiceRequest;
use opentelemetry_proto::tonic::common::v1::{AnyValue, KeyValue, any_value};
use opentelemetry_proto::tonic::trace::v1::Span;
use opentelemetry_sdk::propagation::TraceContextPropagator;
use prost::Message as _;
use tower::ServiceExt as _;
use tracing_opentelemetry::OpenTelemetrySpanExt as _;
use tracing_subscriber::EnvFilter;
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

/// A migrated database of its own, and its name (dropped at the end).
async fn fresh_db(admin: &str) -> (String, String) {
    let name = format!(
        "ensydo_otel_{}",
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

/// One request the collector got: path, headers, body.
type Got = Arc<Mutex<Vec<(String, HeaderMap, Bytes)>>>;

/// A collector at `http://127.0.0.1:<port>` that takes everything.
async fn collector() -> (Got, String) {
    let got = Got::default();
    let app = Router::new()
        .fallback(
            |State(got): State<Got>, uri: http::Uri, headers: HeaderMap, body: Bytes| async move {
                got.lock()
                    .unwrap()
                    .push((uri.path().to_owned(), headers, body));
                StatusCode::OK
            },
        )
        .with_state(Arc::clone(&got));
    let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
    let port = listener.local_addr().unwrap().port();
    tokio::spawn(async move { axum::serve(listener, app).await.unwrap() });
    (got, format!("http://127.0.0.1:{port}"))
}

fn text(value: Option<&AnyValue>) -> Option<&str> {
    match value?.value.as_ref()? {
        any_value::Value::StringValue(s) => Some(s.as_str()),
        _ => None,
    }
}

fn attribute<'a>(attributes: &'a [KeyValue], key: &str) -> Option<&'a AnyValue> {
    attributes.iter().find(|kv| kv.key == key)?.value.as_ref()
}

fn int(value: Option<&AnyValue>) -> Option<i64> {
    match value?.value.as_ref()? {
        any_value::Value::IntValue(n) => Some(*n),
        _ => None,
    }
}

/// What arrived at `path`: every request there checked for the collector's headers.
fn arrived(got: &Got, path: &str) -> Vec<Bytes> {
    let got = got.lock().unwrap();
    got.iter()
        .filter(|(p, _, _)| p == path)
        .map(|(_, headers, body)| {
            let header = |name: &str| headers.get(name).map(|v| v.to_str().unwrap().to_owned());
            assert_eq!(
                header("authorization").as_deref(),
                Some("Bearer s3cret t0ken")
            );
            assert_eq!(header("x-scope-orgid").as_deref(), Some("ensydo"));
            assert_eq!(
                header("content-type").as_deref(),
                Some("application/x-protobuf")
            );
            body.clone()
        })
        .collect()
}

/// The resource's `service.name` and `service.version` of every batch.
fn services(resources: impl Iterator<Item = Option<Vec<KeyValue>>>) -> Vec<(String, String)> {
    resources
        .map(|attributes| {
            let attributes = attributes.unwrap_or_default();
            (
                text(attribute(&attributes, "service.name"))
                    .unwrap_or("")
                    .to_owned(),
                text(attribute(&attributes, "service.version"))
                    .unwrap_or("")
                    .to_owned(),
            )
        })
        .collect()
}

struct World {
    app: Router,
    state: Arc<AppState>,
}

impl World {
    async fn get(&self, path: &str, headers: &[(&str, &str)]) -> StatusCode {
        let mut req = Request::builder()
            .uri(path)
            .header("host", "app.test")
            .header("user-agent", "otel-test/1");
        for (name, value) in headers {
            req = req.header(*name, *value);
        }
        let res = self
            .app
            .clone()
            .oneshot(req.body(Body::empty()).unwrap())
            .await
            .unwrap();
        res.status()
    }

    /// A person with a session, telemetry on or off.
    async fn person(&self, email: &str, telemetry: bool) -> (Uuid, String) {
        let db = self.state.pool.get().await.unwrap();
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
        db.execute(
            "update users set telemetry = $1 where id = $2",
            &[&telemetry, &id],
        )
        .await
        .unwrap();
        let token = create_session(&**db, id, None, false, None, true)
            .await
            .unwrap();
        (id, token)
    }
}

const TRACE: &str = "4bf92f3577b34da6a3ce929d0e0e4736";
const WANTS_TRACE: &str = "11111111111111111111111111111111";
const OPTED_OUT_TRACE: &str = "22222222222222222222222222222222";

/// The context a `traceparent` names.
fn context_of(traceparent: &str) -> opentelemetry::Context {
    let mut headers = HeaderMap::new();
    headers.insert("traceparent", traceparent.parse().unwrap());
    TraceContextPropagator::new().extract(&HeaderExtractor(&headers))
}

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn spans_logs_and_metrics_reach_the_collector() {
    let (got, base) = collector().await;
    let database = match admin_url() {
        Some(admin) => Some((admin.clone(), fresh_db(&admin).await)),
        None => None,
    };
    // Without a database: one that refuses, so /api/health answers 503.
    let url = database.as_ref().map_or_else(
        || "postgres://nobody@127.0.0.1:1/none".to_owned(),
        |(_, (url, _))| url.clone(),
    );
    let env: Env = [
        ("DATABASE_URL", url.as_str()),
        ("ENSYDO_APP_URL", "http://app.test"),
        ("ENSYDO_DATA_KEY", DATA_KEY),
        ("OTEL_EXPORTER_OTLP_ENDPOINT", base.as_str()),
        (
            "OTEL_EXPORTER_OTLP_HEADERS",
            "Authorization=Bearer%20s3cret%20t0ken, X-Scope-OrgID = ensydo",
        ),
        ("OTEL_SERVICE_NAME", "ensydo-test"),
    ]
    .iter()
    .map(|(k, v)| ((*k).to_owned(), (*v).to_owned()))
    .collect();
    let config = load_config(&env, &|_| Err(std::io::ErrorKind::NotFound.into())).unwrap();
    let (telemetry, layers) = otel::start(config.telemetry.as_ref().unwrap(), "9.9.9").unwrap();
    let subscriber = log_format::subscriber(
        &|| EnvFilter::new("info"),
        std::io::sink,
        std::io::sink,
        false,
        Some(layers),
    );
    tracing::subscriber::set_global_default(subscriber).unwrap();

    let pool = db::connect(&format!("{url}?max=1")).unwrap();
    let state = Arc::new(AppState::new(config, pool, "9.9.9".into(), 1).unwrap());
    let world = World {
        app: routes::api(Arc::clone(&state)).unwrap().into_router(),
        state,
    };

    // A request that continues the client's trace.
    let traceparent = format!("00-{TRACE}-00f067aa0ba902b7-01");
    world
        .get("/api/health?probe=1", &[("traceparent", &traceparent)])
        .await;
    // A log line outside any request.
    tracing::warn!("mail to anna@example.com failed: 6f1c1a52-6a4e-4c8e-9a43-0d9c2b1f7e10");
    // Usage reports are never in telemetry.
    world.get("/api/usage", &[]).await;

    let people = match &database {
        Some(_) => {
            let wants = world.person("wants@example.com", true).await;
            let opted_out = world.person("no@example.com", false).await;
            for ((_, token), trace) in [(&wants, WANTS_TRACE), (&opted_out, OPTED_OUT_TRACE)] {
                let bearer = format!("Bearer {token}");
                let traceparent = format!("00-{trace}-00f067aa0ba902b7-01");
                assert_eq!(
                    world
                        .get(
                            "/api/me",
                            &[("authorization", &bearer), ("traceparent", &traceparent)]
                        )
                        .await,
                    StatusCode::OK
                );
                // What the request causes later (a trailing wake): a span and a log line in its
                // trace.
                let later = tracing::info_span!(target: "ensydo_server::test", "later");
                let _ = later.set_parent(context_of(&traceparent));
                later.in_scope(|| tracing::info!("later for {token}"));
            }
            Some((wants, opted_out))
        }
        None => None,
    };

    // Everything batched goes out at shutdown.
    tokio::task::spawn_blocking(move || telemetry.shutdown())
        .await
        .unwrap();

    // Traces.
    let batches: Vec<ExportTraceServiceRequest> = arrived(&got, "/v1/traces")
        .iter()
        .map(|b| ExportTraceServiceRequest::decode(b.as_ref()).unwrap())
        .collect();
    assert!(!batches.is_empty(), "no traces arrived");
    let resources = batches
        .iter()
        .flat_map(|b| &b.resource_spans)
        .map(|r| r.resource.clone().map(|r| r.attributes));
    for service in services(resources) {
        assert_eq!(service, ("ensydo-test".to_owned(), "9.9.9".to_owned()));
    }
    let spans: Vec<&Span> = batches
        .iter()
        .flat_map(|b| &b.resource_spans)
        .flat_map(|r| &r.scope_spans)
        .flat_map(|s| &s.spans)
        .collect();
    let health = spans
        .iter()
        .find(|s| s.name == "GET /api/health")
        .unwrap_or_else(|| panic!("no health span in {spans:?}"));
    assert_eq!(hex(&health.trace_id), TRACE);
    assert_eq!(hex(&health.parent_span_id), "00f067aa0ba902b7");
    // SERVER
    assert_eq!(health.kind, 2);
    let a = &health.attributes;
    assert_eq!(text(attribute(a, "http.request.method")), Some("GET"));
    assert_eq!(text(attribute(a, "http.route")), Some("/api/health"));
    assert_eq!(
        text(attribute(a, "url.full")),
        Some("http://app.test/api/health")
    );
    assert_eq!(
        text(attribute(a, "http.request.header.user-agent")),
        Some("otel-test/1")
    );
    assert_eq!(text(attribute(a, "service.name")), Some("ensydo-test"));
    let status = int(attribute(a, "http.response.status_code")).unwrap_or_else(|| panic!("{a:?}"));
    assert!(status == 200 || status == 503, "{status}");
    assert!(
        !spans.iter().any(|s| s.name.contains("/api/usage")),
        "usage reports are never traced"
    );
    if let Some(((wants, _), _)) = &people {
        let me: Vec<&&Span> = spans.iter().filter(|s| s.name == "GET /api/me").collect();
        // The opted-out user's request left no span, nor what it caused.
        assert_eq!(me.len(), 1, "{me:?}");
        assert_eq!(hex(&me[0].trace_id), WANTS_TRACE);
        let later: Vec<String> = spans
            .iter()
            .filter(|s| s.name == "later")
            .map(|s| hex(&s.trace_id))
            .collect();
        assert_eq!(later, [WANTS_TRACE]);
        assert_eq!(
            text(attribute(&me[0].attributes, "user.id")),
            Some(wants.to_string().as_str())
        );
    }

    // Logs.
    let batches: Vec<ExportLogsServiceRequest> = arrived(&got, "/v1/logs")
        .iter()
        .map(|b| ExportLogsServiceRequest::decode(b.as_ref()).unwrap())
        .collect();
    let resources = batches
        .iter()
        .flat_map(|b| &b.resource_logs)
        .map(|r| r.resource.clone().map(|r| r.attributes));
    for service in services(resources) {
        assert_eq!(service, ("ensydo-test".to_owned(), "9.9.9".to_owned()));
    }
    let records: Vec<_> = batches
        .iter()
        .flat_map(|b| &b.resource_logs)
        .flat_map(|r| &r.scope_logs)
        .flat_map(|s| &s.log_records)
        .collect();
    let bodies: Vec<&str> = records
        .iter()
        .filter_map(|r| text(r.body.as_ref()))
        .collect();
    let warned = records
        .iter()
        .find(|r| text(r.body.as_ref()) == Some("mail to <email> failed: <id>"))
        .unwrap_or_else(|| panic!("no warning in {bodies:?}"));
    assert_eq!(warned.severity_text, "WARN");
    // SEVERITY_NUMBER_WARN
    assert_eq!(warned.severity_number, 13);
    if let Some(((_, wants_token), (_, opted_out_token))) = &people {
        assert!(
            bodies.contains(&format!("later for {wants_token}").as_str()),
            "{bodies:?}"
        );
        assert!(!bodies.iter().any(|b| b.contains(opted_out_token.as_str())));
    }

    // Metrics: the requests' durations, by route.
    let batches: Vec<ExportMetricsServiceRequest> = arrived(&got, "/v1/metrics")
        .iter()
        .map(|b| ExportMetricsServiceRequest::decode(b.as_ref()).unwrap())
        .collect();
    let resources = batches
        .iter()
        .flat_map(|b| &b.resource_metrics)
        .map(|r| r.resource.clone().map(|r| r.attributes));
    for service in services(resources) {
        assert_eq!(service, ("ensydo-test".to_owned(), "9.9.9".to_owned()));
    }
    let names: Vec<&str> = batches
        .iter()
        .flat_map(|b| &b.resource_metrics)
        .flat_map(|r| &r.scope_metrics)
        .flat_map(|s| &s.metrics)
        .map(|m| m.name.as_str())
        .collect();
    assert!(names.contains(&"http.server.request.duration"), "{names:?}");

    if let Some((admin, (_, name))) = database {
        admin_exec(&admin, &format!("drop database {name} with (force)")).await;
    }
}

fn hex(bytes: &[u8]) -> String {
    bytes.iter().map(|b| format!("{b:02x}")).collect()
}
