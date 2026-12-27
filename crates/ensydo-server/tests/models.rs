//! Search by meaning's model from a fake downloads bucket on this machine: models.test.ts' cases
//! through the real router, the limits counted in a real database.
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
use axum::body::Body;
use axum::extract::{Request, State};
use axum::response::Response;
use ensydo_server::auth::new_token;
use ensydo_server::config::{Env, load_config};
use ensydo_server::http::AppState;
use ensydo_server::{db, routes};
use http::{HeaderMap, StatusCode, header};
use http_body_util::BodyExt;
use tower::ServiceExt;
use url::Url;

const DATA_KEY: &str = "BwcHBwcHBwcHBwcHBwcHBwcHBwcHBwcHBwcHBwcHBwc=";
const LINKS_PER_DAY: usize = 200;
const STREAMS_PER_DAY: usize = 12;

fn file() -> String {
    format!("{}.gz", "a".repeat(64))
}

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

async fn fresh_db(admin: &str) -> String {
    let name = format!(
        "ensydo_models_{}",
        new_token().to_lowercase().replace(['-', '_'], "")
    );
    let (client, conn) = tokio_postgres::connect(admin, tokio_postgres::NoTls)
        .await
        .unwrap();
    tokio::spawn(conn);
    client
        .batch_execute(&format!("create database {name}"))
        .await
        .unwrap();
    let url = match admin.rsplit_once('/') {
        Some((base, _)) => format!("{base}/{name}"),
        None => panic!("TEST_DATABASE_URL has no database"),
    };
    let pool = db::connect(&url).unwrap();
    db::migrate(&mut pool.get().await.unwrap()).await.unwrap();
    url
}

/// The fake bucket: holds `models/<FILE>` ("gz bytes"); records the paths it was asked for.
type Calls = Arc<Mutex<Vec<String>>>;

async fn bucket(State(calls): State<Calls>, req: Request) -> Response {
    let path = req.uri().path().to_owned();
    calls.lock().unwrap().push(path.clone());
    // Signed as S3 takes it (SigV4 in the query, path-style).
    let query = req.uri().query().unwrap_or_default();
    assert!(
        query.contains("X-Amz-Algorithm=AWS4-HMAC-SHA256") && query.contains("X-Amz-Signature="),
        "{path} is signed"
    );
    if path == format!("/downloads/models/{}", file()) {
        Response::builder()
            .header(header::CONTENT_LENGTH, "8")
            .body(Body::from("gz bytes"))
            .unwrap()
    } else {
        Response::builder()
            .status(StatusCode::NOT_FOUND)
            .body(Body::from("<Error><Code>NoSuchKey</Code></Error>"))
            .unwrap()
    }
}

async fn fake_bucket() -> (Url, Calls) {
    let calls = Calls::default();
    let app = Router::new()
        .fallback(bucket)
        .with_state(Arc::clone(&calls));
    let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
    let port = listener.local_addr().unwrap().port();
    tokio::spawn(async move { axum::serve(listener, app).await.unwrap() });
    (format!("http://127.0.0.1:{port}").parse().unwrap(), calls)
}

/// The app, with the downloads bucket at `endpoint` (none without one).
async fn app(admin: &str, endpoint: Option<&Url>, extra: &[(&str, &str)]) -> Router {
    let url = fresh_db(admin).await;
    let mut env: Env = [
        ("DATABASE_URL", url.as_str()),
        ("ENSYDO_APP_URL", "http://app.test"),
        ("ENSYDO_DATA_KEY", DATA_KEY),
    ]
    .iter()
    .map(|(k, v)| ((*k).to_owned(), (*v).to_owned()))
    .collect();
    if let Some(endpoint) = endpoint {
        for (k, v) in [
            ("ENSYDO_DOWNLOADS_S3_BUCKET", "downloads"),
            ("ENSYDO_DOWNLOADS_S3_ENDPOINT", endpoint.as_str()),
            ("ENSYDO_DOWNLOADS_S3_REGION", "eu-1"),
            ("ENSYDO_DOWNLOADS_S3_ACCESS_KEY_ID", "AKIDEXAMPLE"),
            ("ENSYDO_DOWNLOADS_S3_SECRET_ACCESS_KEY", "secret"),
        ] {
            env.insert(k.to_owned(), v.to_owned());
        }
    }
    for (k, v) in extra {
        env.insert((*k).to_owned(), (*v).to_owned());
    }
    let config = load_config(&env, &|_| Err(std::io::ErrorKind::NotFound.into())).unwrap();
    let pool = db::connect(&format!("{url}?max=1")).unwrap();
    let state = Arc::new(AppState::new(config, pool, "test".into(), 7).unwrap());
    routes::api(state).unwrap().into_router()
}

struct Answer {
    status: StatusCode,
    headers: HeaderMap,
    body: String,
}

/// GET `path`, from `forwarded` (X-Forwarded-For) when given.
async fn get(app: &Router, path: &str, forwarded: Option<&str>) -> Answer {
    let mut req = http::Request::builder()
        .uri(path)
        .header("host", "app.test");
    if let Some(ip) = forwarded {
        req = req.header("x-forwarded-for", ip);
    }
    let res = app
        .clone()
        .oneshot(req.body(Body::empty()).unwrap())
        .await
        .unwrap();
    let status = res.status();
    let headers = res.headers().clone();
    let bytes = res.into_body().collect().await.unwrap().to_bytes();
    Answer {
        status,
        headers,
        body: String::from_utf8_lossy(&bytes).into_owned(),
    }
}

#[tokio::test]
async fn redirects_to_a_short_lived_signed_link_never_cached() {
    let Some(admin) = admin_url() else { return };
    let (endpoint, calls) = fake_bucket().await;
    let app = app(&admin, Some(&endpoint), &[]).await;
    let res = get(
        &app,
        &format!("/api/models/{}", file()),
        Some("203.0.113.5"),
    )
    .await;
    assert_eq!(
        res.status,
        StatusCode::FOUND,
        "{} {:?}",
        res.body,
        res.headers
    );
    assert_eq!(res.headers[header::CACHE_CONTROL], "no-store");
    let link: Url = res.headers[header::LOCATION]
        .to_str()
        .unwrap()
        .parse()
        .unwrap();
    assert_eq!(
        format!("{}{}", link.origin().ascii_serialization(), link.path()),
        format!("{}downloads/models/{}", endpoint, file())
    );
    let q: std::collections::BTreeMap<_, _> = link.query_pairs().into_owned().collect();
    assert_eq!(q["X-Amz-Algorithm"], "AWS4-HMAC-SHA256");
    assert!(q["X-Amz-Credential"].starts_with("AKIDEXAMPLE/"));
    assert!(q["X-Amz-Credential"].ends_with("/eu-1/s3/aws4_request"));
    assert_eq!(q["X-Amz-Expires"], "60");
    assert_eq!(q["X-Amz-SignedHeaders"], "host");
    assert_eq!(q["X-Amz-Signature"].len(), 64);
    assert!(!link.as_str().contains("secret"));
    // A link only: the bytes don't pass through this server.
    assert!(calls.lock().unwrap().is_empty());
}

#[tokio::test]
async fn streams_the_file_through_the_server_with_via_server() {
    let Some(admin) = admin_url() else { return };
    let (endpoint, calls) = fake_bucket().await;
    let app = app(&admin, Some(&endpoint), &[]).await;
    let res = get(
        &app,
        &format!("/api/models/{}?via=server", file()),
        Some("203.0.113.5"),
    )
    .await;
    assert_eq!(res.status, StatusCode::OK);
    assert_eq!(res.body, "gz bytes");
    assert_eq!(res.headers[header::CONTENT_TYPE], "application/gzip");
    assert_eq!(res.headers[header::CONTENT_LENGTH], "8");
    assert_eq!(res.headers[header::CACHE_CONTROL], "no-store");
    // Only under models/: the bucket's other downloads aren't reachable by this route.
    assert_eq!(
        *calls.lock().unwrap(),
        [format!("/downloads/models/{}", file())]
    );
    let missing = get(
        &app,
        &format!("/api/models/{}.gz?via=server", "b".repeat(64)),
        None,
    )
    .await;
    assert_eq!(missing.status, StatusCode::NOT_FOUND);
    assert_eq!(missing.body, r#"{"error":"not_found"}"#);
}

#[tokio::test]
async fn signs_only_model_file_names() {
    let Some(admin) = admin_url() else { return };
    let (endpoint, calls) = fake_bucket().await;
    let app = app(&admin, Some(&endpoint), &[]).await;
    for path in [
        "/api/models/notes.txt".to_owned(),
        format!("/api/models/{}.gz", "A".repeat(64)),
        format!("/api/models/{}.gz?via=server", "a".repeat(63)),
    ] {
        let res = get(&app, &path, None).await;
        assert_eq!(res.status, StatusCode::NOT_FOUND, "{path}");
        assert_eq!(res.body, r#"{"error":"not_found"}"#, "{path}");
        assert!(!res.headers.contains_key(header::LOCATION), "{path}");
    }
    // As Hono decodes the path before it matches.
    let encoded = format!("/api/models/%61{}.gz", "a".repeat(63));
    assert_eq!(get(&app, &encoded, None).await.status, StatusCode::FOUND);
    assert!(calls.lock().unwrap().is_empty());
}

#[tokio::test]
async fn limits_links_and_downloads_per_address_and_day_apart() {
    let Some(admin) = admin_url() else { return };
    let (endpoint, _) = fake_bucket().await;
    let app = app(&admin, Some(&endpoint), &[]).await;
    let link = format!("/api/models/{}", file());
    let stream = format!("{link}?via=server");
    let me = Some("203.0.113.5");
    for _ in 0..STREAMS_PER_DAY {
        assert_eq!(get(&app, &stream, me).await.status, StatusCode::OK);
    }
    let over = get(&app, &stream, me).await;
    assert_eq!(over.status, StatusCode::TOO_MANY_REQUESTS);
    assert_eq!(over.body, r#"{"error":"too_many_requests"}"#);
    // Links still come: they cost no server time.
    for _ in 0..LINKS_PER_DAY {
        assert_eq!(get(&app, &link, me).await.status, StatusCode::FOUND);
    }
    assert_eq!(
        get(&app, &link, me).await.status,
        StatusCode::TOO_MANY_REQUESTS
    );
    // Another address isn't affected.
    assert_eq!(
        get(&app, &link, Some("203.0.113.6")).await.status,
        StatusCode::FOUND
    );
}

#[tokio::test]
async fn tells_clients_apart_behind_the_trusted_proxies() {
    let Some(admin) = admin_url() else { return };
    let (endpoint, _) = fake_bucket().await;
    // A gateway from the shared range (100.64.0.0/10), which isn't private by default.
    let app = app(
        &admin,
        Some(&endpoint),
        &[("ENSYDO_TRUSTED_PROXIES", "100.64.0.0/10")],
    )
    .await;
    let link = format!("/api/models/{}", file());
    for _ in 0..LINKS_PER_DAY {
        let res = get(&app, &link, Some("203.0.113.5, 100.64.0.9")).await;
        assert_eq!(res.status, StatusCode::FOUND);
    }
    let me = get(&app, &link, Some("203.0.113.5, 100.64.0.9")).await;
    assert_eq!(me.status, StatusCode::TOO_MANY_REQUESTS);
    let other = get(&app, &link, Some("198.51.100.7, 100.64.0.9")).await;
    assert_eq!(other.status, StatusCode::FOUND);
}

#[tokio::test]
async fn counts_requests_without_a_known_address_together() {
    let Some(admin) = admin_url() else { return };
    let (endpoint, _) = fake_bucket().await;
    let app = app(&admin, Some(&endpoint), &[]).await;
    let link = format!("/api/models/{}", file());
    for _ in 0..LINKS_PER_DAY {
        assert_eq!(get(&app, &link, None).await.status, StatusCode::FOUND);
    }
    assert_eq!(
        get(&app, &link, None).await.status,
        StatusCode::TOO_MANY_REQUESTS
    );
}

#[tokio::test]
async fn is_not_there_without_a_downloads_bucket() {
    let Some(admin) = admin_url() else { return };
    let app = app(&admin, None, &[]).await;
    let res = get(&app, &format!("/api/models/{}", file()), None).await;
    assert_eq!(res.status, StatusCode::NOT_FOUND);
    assert_eq!(res.body, r#"{"error":"not_found"}"#);
}
