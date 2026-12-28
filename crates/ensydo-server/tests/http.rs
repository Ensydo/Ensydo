//! The app's middleware and gates, against a real database: what routes/context.ts,
//! routes/admin.ts, origin.ts, body-limit.ts and app.ts do for every route. Test routes stand in
//! for handlers that aren't ported yet; their keys are real ones, so the gate is the table's.
//!
//! Needs `TEST_DATABASE_URL` (a Postgres the tests may create databases on, e.g.
//! `postgres://ensydo:dev@localhost:5432/ensydo_rs`); without it every test passes doing nothing
//! (except on CI, `CI=true`, where it fails).

#![expect(
    clippy::unwrap_used,
    clippy::panic,
    reason = "tests: the helpers outside #[test] fns may panic too"
)]

use std::sync::Arc;
use std::time::Duration;

use axum::Router;
use axum::body::Body;
use axum::extract::ConnectInfo;
use deadpool_postgres::Pool;
use ensydo_server::auth::{hash_token, new_token};
use ensydo_server::config::{Env, load_config};
use ensydo_server::data_key::DataKey;
use ensydo_server::data_key_check::{May, check_data_key};
use ensydo_server::http::{Api, AppState, BuildError, Caller, JsonBody};
use ensydo_server::{db, routes};
use http::{Request, StatusCode};
use http_body_util::BodyExt;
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

/// A fresh, migrated database; dropped by the caller with [`drop_db`].
async fn fresh_db(admin: &str) -> (String, String) {
    let name = format!(
        "ensydo_http_{}",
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
    (url, name)
}

async fn drop_db(admin: &str, name: &str) {
    let (client, conn) = tokio_postgres::connect(admin, tokio_postgres::NoTls)
        .await
        .unwrap();
    tokio::spawn(conn);
    client
        .batch_execute(&format!("drop database if exists {name} with (force)"))
        .await
        .unwrap();
}

fn env(url: &str, extra: &[(&str, &str)]) -> Env {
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
    env
}

/// Echoes who the gate let through.
async fn whoami(caller: Caller) -> String {
    caller.session.user.id.to_string()
}

async fn public() -> &'static str {
    "public"
}

#[derive(serde::Deserialize)]
struct Body4k {
    email: String,
}

async fn echo(JsonBody(body): JsonBody<Body4k>) -> String {
    body.email
}

/// A handler that reads the raw body, not through `JsonBody` (as a webhook's signature check
/// does).
async fn raw(body: axum::body::Bytes) -> String {
    body.len().to_string()
}

struct World {
    state: Arc<AppState>,
    app: Router,
    pool: Pool,
}

async fn world(url: &str, extra: &[(&str, &str)]) -> World {
    let config = load_config(&env(url, extra), &|_| {
        Err(std::io::ErrorKind::NotFound.into())
    })
    .unwrap();
    let pool = db::connect(url).unwrap();
    // The app's own pool, as small as it goes: a request that asks for a second one hangs.
    let app_pool = db::connect(&format!("{url}?max=1")).unwrap();
    let mut state = AppState::new(config, app_pool, "test".into(), 7).unwrap();
    state.health_db_timeout = Duration::from_secs(5);
    let state = Arc::new(state);
    let app = Api::new(Arc::clone(&state))
        .route("GET /api/health", routes::health)
        .unwrap()
        .route("GET /api/version", routes::version)
        .unwrap()
        .route("GET /api/reminders", whoami)
        .unwrap()
        .route("GET /api/agents", whoami)
        .unwrap()
        .route("POST /api/passkeys", whoami)
        .unwrap()
        .route("GET /api/admin/users", whoami)
        .unwrap()
        .route("POST /api/billing/sandbox/plan", public)
        .unwrap()
        .route_with_limit("POST /api/auth/password/params", 4096, echo)
        .unwrap()
        .route("POST /api/billing/sandbox", raw)
        .unwrap()
        .route_with_limit("POST /api/billing/trial", 4096, whoami)
        .unwrap()
        .route_with_limit("POST /api/telemetry/v1/:signal", 512 * 1024, whoami)
        .unwrap()
        .into_router();
    World { state, app, pool }
}

#[derive(Default)]
struct Who {
    agent: bool,
    api_key: bool,
    admin: bool,
    stale: bool,
    blocked: bool,
}

impl World {
    /// A user and a session; returns (user id, token).
    async fn session(&self, who: Who) -> (Uuid, String) {
        let db = self.pool.get().await.unwrap();
        let make = async |role: &str, owner: Option<Uuid>| -> Uuid {
            db.query_one(
                "insert into users (role, owner_id, blocked_at) values ($1, $2,
                   case when $3 then now() end) returning id",
                &[&role, &owner, &who.blocked],
            )
            .await
            .unwrap()
            .get(0)
        };
        let person = make(if who.admin { "admin" } else { "user" }, None).await;
        let user = if who.agent {
            make("user", Some(person)).await
        } else {
            person
        };
        let api_key: Option<Uuid> = if who.api_key {
            Some(
                db.query_one(
                    r#"insert into api_keys (id, user_id, name, sealed, auth_hash)
                     values (gen_random_uuid(), $1, '"k"', '{}', $2) returning id"#,
                    &[&user, &new_token()],
                )
                .await
                .unwrap()
                .get(0),
            )
        } else {
            None
        };
        let token = new_token();
        db.execute(
            "insert into sessions (token_hash, user_id, expires_at, api_key_id, authed_at)
             values ($1, $2, now() + interval '1 day', $3,
               case when $4 then now() - interval '11 minutes' else now() end)",
            &[&hash_token(&token), &user, &api_key, &who.stale],
        )
        .await
        .unwrap();
        (user, token)
    }

    async fn send(&self, req: Request<Body>) -> (StatusCode, http::HeaderMap, String) {
        let res = self.app.clone().oneshot(req).await.unwrap();
        let status = res.status();
        let headers = res.headers().clone();
        let body = res.into_body().collect().await.unwrap().to_bytes();
        (status, headers, String::from_utf8_lossy(&body).into_owned())
    }

    async fn get(&self, path: &str, token: Option<&str>) -> (StatusCode, String) {
        let mut req = Request::get(path).header("host", "app.test");
        if let Some(token) = token {
            req = req.header("authorization", format!("Bearer {token}"));
        }
        let (status, _, body) = self.send(req.body(Body::empty()).unwrap()).await;
        (status, body)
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
            drop_db(&admin, &name).await;
        }
    };
}

with_db!(health_answers_with_the_database, async |url: String| {
    let w = world(&url, &[]).await;
    // On any host, even one the server doesn't serve.
    let req = Request::get("/api/health")
        .header("host", "10.1.2.3:8080")
        .body(Body::empty());
    let (status, headers, body) = w.send(req.unwrap()).await;
    assert_eq!(status, StatusCode::OK);
    // Nothing about the running code: that's /api/version, signed in only.
    assert_eq!(body, r#"{"ok":true,"db":true}"#);
    assert_eq!(headers["cache-control"], "no-store");
});

with_db!(
    health_fails_once_the_data_key_was_changed_for_another,
    async |url: String| {
        // This server's key, then another one.
        let w = world(&url, &[]).await;
        let key = w.state.data_key.clone();
        let other = DataKey::new(&[77; 32]).unwrap();
        let mut db = w.pool.get().await.unwrap();
        let ok = (StatusCode::OK, r#"{"ok":true,"db":true}"#.to_owned());
        // No key stored yet, as before the first start; then its own.
        assert_eq!(w.get("/api/health", None).await, ok);
        check_data_key(&mut db, &key, None, May::Store)
            .await
            .unwrap();
        assert_eq!(w.get("/api/health", None).await, ok);

        // While a change holds the table nobody knows its outcome: healthy (waiting for the lock
        // would end in the timeout's 503).
        let held = db.transaction().await.unwrap();
        held.batch_execute("lock table data_key_check in access exclusive mode")
            .await
            .unwrap();
        assert_eq!(w.get("/api/health", None).await, ok);
        held.rollback().await.unwrap();

        check_data_key(&mut db, &other, Some(&key), May::Change)
            .await
            .unwrap();
        // The same answer as without a database: why is only in the log.
        let gone = (
            StatusCode::SERVICE_UNAVAILABLE,
            r#"{"ok":false,"db":false}"#.to_owned(),
        );
        assert_eq!(w.get("/api/health", None).await, gone);
        // And the way back.
        check_data_key(&mut db, &key, Some(&other), May::Change)
            .await
            .unwrap();
        assert_eq!(w.get("/api/health", None).await, ok);
    }
);

with_db!(version_needs_a_session, async |url: String| {
    let w = world(&url, &[]).await;
    assert_eq!(
        w.get("/api/version", None).await,
        (
            StatusCode::UNAUTHORIZED,
            r#"{"error":"unauthenticated"}"#.into()
        )
    );
    let (_, token) = w.session(Who::default()).await;
    assert_eq!(
        w.get("/api/version", Some(&token)).await,
        (StatusCode::OK, r#"{"version":"test","build":7}"#.into())
    );
});

with_db!(signed_in_routes_need_a_session, async |url: String| {
    let w = world(&url, &[]).await;
    assert_eq!(
        w.get("/api/reminders", None).await,
        (
            StatusCode::UNAUTHORIZED,
            r#"{"error":"unauthenticated"}"#.into()
        )
    );
    assert_eq!(
        w.get("/api/reminders", Some("nope")).await.0,
        StatusCode::UNAUTHORIZED
    );
    let (user, token) = w.session(Who::default()).await;
    assert_eq!(
        w.get("/api/reminders", Some(&token)).await,
        (StatusCode::OK, user.to_string())
    );
    // Agents and API-key sessions are signed in too.
    let (agent, token) = w
        .session(Who {
            agent: true,
            ..Who::default()
        })
        .await;
    assert_eq!(
        w.get("/api/reminders", Some(&token)).await,
        (StatusCode::OK, agent.to_string())
    );
    let (_, token) = w
        .session(Who {
            api_key: true,
            ..Who::default()
        })
        .await;
    assert_eq!(
        w.get("/api/reminders", Some(&token)).await.0,
        StatusCode::OK
    );
    // A blocked account's session is none.
    let (_, token) = w
        .session(Who {
            blocked: true,
            ..Who::default()
        })
        .await;
    assert_eq!(
        w.get("/api/reminders", Some(&token)).await.0,
        StatusCode::UNAUTHORIZED
    );
});

with_db!(
    the_web_app_s_cookie_signs_in_over_http,
    async |url: String| {
        let w = world(&url, &[]).await;
        let (user, token) = w.session(Who::default()).await;
        let req = Request::get("/api/reminders")
            .header("host", "app.test")
            .header("cookie", format!("ensydo_session={token}"))
            .body(Body::empty())
            .unwrap();
        assert_eq!(w.send(req).await.2, user.to_string());
        // Over http the __Host- cookie isn't the session's.
        let req = Request::get("/api/reminders")
            .header("host", "app.test")
            .header("cookie", format!("__Host-ensydo_session={token}"))
            .body(Body::empty())
            .unwrap();
        assert_eq!(w.send(req).await.0, StatusCode::UNAUTHORIZED);
        // Someone else's cookie with bytes that aren't ASCII doesn't hide the session (Node
        // reads headers as latin1).
        let mut cookies = b"theme=caf\xc3\xa9; ensydo_session=".to_vec();
        cookies.extend_from_slice(token.as_bytes());
        let req = Request::get("/api/reminders")
            .header("host", "app.test")
            .header("cookie", http::HeaderValue::from_bytes(&cookies).unwrap())
            .body(Body::empty())
            .unwrap();
        assert_eq!(w.send(req).await.2, user.to_string());
        // An empty Bearer token is no session, even with a cookie (`bearer ?? cookie`).
        let req = Request::get("/api/reminders")
            .header("host", "app.test")
            .header("authorization", "Bearer ")
            .header("cookie", format!("ensydo_session={token}"))
            .body(Body::empty())
            .unwrap();
        assert_eq!(w.send(req).await.0, StatusCode::UNAUTHORIZED);
    }
);

with_db!(human_admin_and_recent_gates, async |url: String| {
    let w = world(&url, &[]).await;
    let refused = |code: &str| (StatusCode::FORBIDDEN, format!(r#"{{"error":"{code}"}}"#));
    let (_, person) = w.session(Who::default()).await;
    let (_, agent) = w
        .session(Who {
            agent: true,
            ..Who::default()
        })
        .await;
    let (_, key) = w
        .session(Who {
            api_key: true,
            ..Who::default()
        })
        .await;
    let (_, stale) = w
        .session(Who {
            stale: true,
            ..Who::default()
        })
        .await;
    let (_, admin) = w
        .session(Who {
            admin: true,
            ..Who::default()
        })
        .await;
    let (_, admin_key) = w
        .session(Who {
            admin: true,
            api_key: true,
            ..Who::default()
        })
        .await;
    // human
    assert_eq!(w.get("/api/agents", Some(&person)).await.0, StatusCode::OK);
    assert_eq!(w.get("/api/agents", Some(&agent)).await, refused("agent"));
    assert_eq!(w.get("/api/agents", Some(&key)).await, refused("api_key"));
    // admin
    assert_eq!(
        w.get("/api/admin/users", Some(&person)).await,
        refused("not_admin")
    );
    assert_eq!(
        w.get("/api/admin/users", Some(&admin)).await.0,
        StatusCode::OK
    );
    assert_eq!(
        w.get("/api/admin/users", Some(&admin_key)).await,
        refused("api_key")
    );
    // recent (a POST: a Bearer token passes the origin check)
    let post = |token: &str| {
        Request::post("/api/passkeys")
            .header("host", "app.test")
            .header("authorization", format!("Bearer {token}"))
            .body(Body::empty())
            .unwrap()
    };
    assert_eq!(w.send(post(&person)).await.0, StatusCode::OK);
    let (status, _, body) = w.send(post(&stale)).await;
    assert_eq!((status, body), refused("reauth_required"));
    let (status, _, body) = w.send(post(&agent)).await;
    assert_eq!((status, body), refused("agent"));
});

with_db!(
    cookie_writes_only_from_the_app_s_pages,
    async |url: String| {
        let w = world(&url, &[]).await;
        let (_, token) = w.session(Who::default()).await;
        let logout = |headers: &[(&str, &str)]| {
            let mut req = Request::post("/api/billing/sandbox/plan")
                .header("host", "app.test")
                .header("cookie", format!("ensydo_session={token}"));
            for (k, v) in headers {
                req = req.header(*k, *v);
            }
            req.body(Body::empty()).unwrap()
        };
        let cross = (
            StatusCode::FORBIDDEN,
            r#"{"error":"cross_origin"}"#.to_owned(),
        );
        let send = async |req| {
            let (s, _, b) = w.send(req).await;
            (s, b)
        };
        assert_eq!(
            send(logout(&[("sec-fetch-site", "same-site")])).await,
            cross
        );
        assert_eq!(send(logout(&[("origin", "http://evil.test")])).await, cross);
        assert_eq!(
            send(logout(&[("origin", "http://app.test")])).await.0,
            StatusCode::OK
        );
        assert_eq!(
            send(logout(&[("origin", "https://localhost")])).await.0,
            StatusCode::OK
        );
        assert_eq!(
            send(logout(&[("sec-fetch-site", "same-origin")])).await.0,
            StatusCode::OK
        );
        // A link on another site opens the app signed in: it only reads.
        let read = Request::get("/api/reminders")
            .header("host", "app.test")
            .header("cookie", format!("ensydo_session={token}"))
            .header("sec-fetch-site", "cross-site");
        assert_eq!(
            send(read.body(Body::empty()).unwrap()).await.0,
            StatusCode::OK
        );
        // Not from a browser: passes.
        assert_eq!(send(logout(&[])).await.0, StatusCode::OK);
        // With a Bearer token: passes.
        let bearer = format!("Bearer {token}");
        assert_eq!(
            send(logout(&[
                ("origin", "http://evil.test"),
                ("authorization", &bearer)
            ]))
            .await
            .0,
            StatusCode::OK
        );
    }
);

with_db!(
    bodies_are_limited_and_read_as_hono_does,
    async |url: String| {
        let w = world(&url, &[]).await;
        let login = |body: &str, content_type: &str| {
            Request::post("/api/auth/password/params")
                .header("host", "app.test")
                .header("content-type", content_type)
                .header("content-length", body.len())
                .body(Body::from(body.to_owned()))
                .unwrap()
        };
        let (s, _, b) = w
            .send(login(r#"{"email":"a@b.test"}"#, "application/json"))
            .await;
        assert_eq!((s, b.as_str()), (StatusCode::OK, "a@b.test"));
        let big = format!(r#"{{"email":"{}"}}"#, "a".repeat(5000));
        let (s, _, b) = w.send(login(&big, "application/json")).await;
        assert_eq!(
            (s, b.as_str()),
            (StatusCode::PAYLOAD_TOO_LARGE, "Payload Too Large")
        );
        let (s, _, b) = w.send(login("{", "application/json")).await;
        assert_eq!(
            (s, b.as_str()),
            (StatusCode::BAD_REQUEST, "Malformed JSON in request body")
        );
        // `v.object` refuses an array, which serde would read as the struct's fields in order.
        let (s, _, b) = w.send(login(r#"["a@b.test"]"#, "application/json")).await;
        assert_eq!(s, StatusCode::BAD_REQUEST);
        assert!(b.contains(r#""success":false"#), "{b}");
        // Not JSON: read as {}, which the schema refuses.
        let (s, _, b) = w.send(login(r#"{"email":"a@b.test"}"#, "text/plain")).await;
        assert_eq!(s, StatusCode::BAD_REQUEST);
        assert!(b.contains(r#""success":false"#), "{b}");
        // A body without a length is capped where it's read.
        let chunked = Request::post("/api/auth/password/params")
            .header("host", "app.test")
            .header("content-type", "application/json")
            .body(Body::from(big.clone()))
            .unwrap();
        assert_eq!(w.send(chunked).await.0, StatusCode::PAYLOAD_TOO_LARGE);
        // The default limit (64 KiB) on routes without their own.
        let huge = Request::post("/api/passkeys")
            .header("host", "app.test")
            .header("content-length", 70_000)
            .body(Body::from(vec![b' '; 70_000]))
            .unwrap();
        assert_eq!(w.send(huge).await.0, StatusCode::PAYLOAD_TOO_LARGE);
        // A route that takes more (`largeBody`) checks the session first: over its limit without
        // one is a 401, with one a 413.
        let large = |token: Option<&str>| {
            let mut req = Request::post("/api/telemetry/v1/traces")
                .header("host", "app.test")
                .header("content-length", 600_000);
            if let Some(token) = token {
                req = req.header("authorization", format!("Bearer {token}"));
            }
            req.body(Body::from(vec![b' '; 600_000])).unwrap()
        };
        assert_eq!(w.send(large(None)).await.0, StatusCode::UNAUTHORIZED);
        let (_, token) = w.session(Who::default()).await;
        assert_eq!(
            w.send(large(Some(&token))).await.0,
            StatusCode::PAYLOAD_TOO_LARGE
        );
        // A handler that reads the body itself gets the limit too, without a declared length.
        let raw = |n: usize| {
            Request::post("/api/billing/sandbox")
                .header("host", "app.test")
                .body(Body::from(vec![b' '; n]))
                .unwrap()
        };
        assert_eq!(w.send(raw(100)).await.2, "100");
        assert_eq!(w.send(raw(100_000)).await.0, StatusCode::PAYLOAD_TOO_LARGE);
        // Node gives a GET no body, whatever length it declares.
        let get = Request::get("/api/health")
            .header("host", "app.test")
            .header("content-length", 70_000)
            .body(Body::empty())
            .unwrap();
        assert_eq!(w.send(get).await.0, StatusCode::OK);
        // A route's own smaller limit comes after its gate (TS: `bodyLimit` after `requireUser`).
        let invite = Request::post("/api/billing/trial")
            .header("host", "app.test")
            .header("content-length", 10_000)
            .body(Body::from(vec![b' '; 10_000]))
            .unwrap();
        assert_eq!(w.send(invite).await.0, StatusCode::UNAUTHORIZED);
    }
);

with_db!(feedback_inbox_routes_are_in_the_api, async |url: String| {
    let config = load_config(&env(&url, &[]), &|_| {
        Err(std::io::ErrorKind::NotFound.into())
    })
    .unwrap();
    let state = Arc::new(
        AppState::new(
            config,
            db::connect(&format!("{url}?max=1")).unwrap(),
            "test".into(),
            7,
        )
        .unwrap(),
    );
    let refused = routes::api(state)
        .unwrap()
        .route("GET /api/feedback/admin", whoami)
        .err();
    assert!(matches!(refused, Some(BuildError::Twice(_))), "{refused:?}");
});

with_db!(
    only_the_proxy_may_call_with_proxy_only,
    async |url: String| {
        let w = world(
            &url,
            &[
                ("ENSYDO_PROXY_ONLY", "true"),
                ("ENSYDO_TRUSTED_PROXIES", "10.0.0.0/8"),
            ],
        )
        .await;
        let from = |peer: Option<&str>| {
            let mut req = Request::get("/api/health")
                .header("host", "app.test")
                .body(Body::empty())
                .unwrap();
            if let Some(peer) = peer {
                let addr: std::net::SocketAddr = peer.parse().unwrap();
                req.extensions_mut().insert(ConnectInfo(addr));
            }
            req
        };
        assert_eq!(w.send(from(Some("10.1.2.3:5000"))).await.0, StatusCode::OK);
        assert_eq!(w.send(from(Some("127.0.0.1:5000"))).await.0, StatusCode::OK);
        let (s, _, b) = w.send(from(Some("203.0.113.9:5000"))).await;
        assert_eq!(
            (s, b.as_str()),
            (StatusCode::FORBIDDEN, "Only through the reverse proxy")
        );
        // Without the peer's address it can't tell, so it refuses.
        assert_eq!(w.send(from(None)).await.0, StatusCode::FORBIDDEN);
    }
);

with_db!(unknown_hosts_and_routes, async |url: String| {
    let w = world(&url, &[("ENSYDO_PASSKEY_ORIGINS", "https://other.test")]).await;
    let host = |h: &str| {
        Request::get("/api/reminders")
            .header("host", h)
            .body(Body::empty())
            .unwrap()
    };
    for known in [
        "app.test",
        "APP.test.",
        "localhost:5173",
        "127.0.0.1",
        "[::1]:80",
        "other.test",
    ] {
        assert_eq!(
            w.send(host(known)).await.0,
            StatusCode::UNAUTHORIZED,
            "{known}"
        );
    }
    let (s, _, b) = w.send(host("evil.test")).await;
    assert_eq!(
        (s, b.as_str()),
        (StatusCode::NOT_FOUND, r#"{"error":"not_found"}"#)
    );
    // A route or method the server doesn't have: under /api the served app's catch-all
    // (static.ts), elsewhere Hono's 404.
    let not_found = (StatusCode::NOT_FOUND, r#"{"error":"not_found"}"#.to_owned());
    for path in ["/api/nothing", "/api", "/api/"] {
        assert_eq!(w.get(path, None).await, not_found, "{path}");
    }
    let delete = Request::delete("/api/reminders")
        .header("host", "app.test")
        .body(Body::empty())
        .unwrap();
    let (s, headers, b) = w.send(delete).await;
    assert_eq!((s, b), not_found);
    assert_eq!(headers[http::header::CACHE_CONTROL], "no-store");
    assert_eq!(
        w.get("/apix", None).await,
        (StatusCode::NOT_FOUND, "404 Not Found".into())
    );
});

with_db!(
    only_the_apps_call_from_other_origins,
    async |url: String| {
        let w = world(&url, &[]).await;
        let preflight = |origin: &str, path: &str| {
            Request::options(path)
                .header("host", "app.test")
                .header("origin", origin)
                .header("access-control-request-method", "POST")
                .body(Body::empty())
                .unwrap()
        };
        let allowed = async |origin: &str, path: &str| {
            w.send(preflight(origin, path))
                .await
                .1
                .get("access-control-allow-origin")
                .map(|v| v.to_str().unwrap().to_owned())
        };
        assert_eq!(
            allowed("https://localhost", "/api/reminders")
                .await
                .as_deref(),
            Some("https://localhost")
        );
        assert_eq!(
            allowed("app://local", "/api/reminders").await.as_deref(),
            Some("app://local")
        );
        assert_eq!(allowed("https://evil.test", "/api/reminders").await, None);
        // Feedback comes from any page where the instance takes it, and nothing else does.
        let (page, path) = ("https://evil.test", "/api/feedback/replies");
        assert_eq!(allowed(page, path).await, None);
        let takes = world(&url, &[("ENSYDO_FEEDBACK", "true")]).await;
        for (path, may) in [(path, Some(page)), ("/api/reminders", None)] {
            let (_, headers, _) = takes.send(preflight(page, path)).await;
            let origin = headers.get("access-control-allow-origin");
            assert_eq!(origin.map(|v| v.to_str().unwrap()), may, "{path}");
        }
        // hono/cors answers a preflight with 204.
        assert_eq!(
            w.send(preflight("https://localhost", "/api/reminders"))
                .await
                .0,
            StatusCode::NO_CONTENT
        );
    }
);

#[test]
fn lone_surrogates_read_as_json_parse_reads_them() {
    use ensydo_server::http::lenient_json;
    let read = |s: &str| -> serde_json::Value {
        serde_json::from_slice(&lenient_json(s.as_bytes())).unwrap()
    };
    // Cut after the first half of 😀: JSON.parse takes it, serde_json wouldn't.
    assert_eq!(read(r#"{"a":"x\ud83d"}"#)["a"], "x\u{fffd}");
    assert_eq!(read(r#"{"a":"\ude00y"}"#)["a"], "\u{fffd}y");
    assert_eq!(read(r#"{"a":"\ud83d😀"}"#)["a"], "\u{fffd}😀");
    // A pair, an escaped backslash before a `u`, other escapes: as they were.
    let fine = r#"{"a":"😀 \\ud83d \n é"}"#;
    assert!(matches!(
        lenient_json(fine.as_bytes()),
        std::borrow::Cow::Borrowed(_)
    ));
    assert_eq!(read(fine)["a"], "😀 \\ud83d \n é");
}

/// An app that sends its whole body before it reads (OkHttp, browsers) gets the refusal of a
/// request the server answers early: the connection isn't closed under it while it still sends,
/// which would lose the answer, and it would look offline (wwo5s08l).
#[tokio::test]
async fn a_client_still_sending_its_body_gets_the_refusal() {
    use tokio::io::{AsyncReadExt, AsyncWriteExt};

    let Some(admin) = admin_url() else { return };
    let (url, name) = fresh_db(&admin).await;
    {
        let w = world(&url, &[]).await;
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let addr = listener.local_addr().unwrap();
        let app = w.app.clone();
        let server = tokio::spawn(async move {
            axum::serve(
                listener,
                app.into_make_service_with_connect_info::<std::net::SocketAddr>(),
            )
            .await
            .unwrap();
        });
        // More than the sockets' buffers hold, so the server closing early is noticed.
        const SIZE: usize = 24 * 1024 * 1024;
        // Over the default limit, and without a session on a route that takes more.
        for (path, status) in [
            ("/api/passkeys", "413 Payload Too Large"),
            ("/api/telemetry/v1/traces", "401 Unauthorized"),
        ] {
            let mut socket = tokio::net::TcpStream::connect(addr).await.unwrap();
            socket
                .write_all(
                    format!(
                        "POST {path} HTTP/1.1\r\nhost: app.test\r\nconnection: close\r\n\
                         content-length: {SIZE}\r\n\r\n"
                    )
                    .as_bytes(),
                )
                .await
                .unwrap();
            let chunk = vec![b' '; 1024 * 1024];
            for sent in 0..SIZE / chunk.len() {
                if let Err(err) = socket.write_all(&chunk).await {
                    panic!("{path}: the server closed after {sent} MiB of the body: {err}");
                }
            }
            let mut answer = String::new();
            socket.read_to_string(&mut answer).await.unwrap();
            assert!(
                answer.starts_with(&format!("HTTP/1.1 {status}")),
                "{answer}"
            );
        }
        server.abort();
    }
    drop_db(&admin, &name).await;
}

with_db!(the_last_person_may_go, async |url: String| {
    use ensydo_server::accounts::{DeleteOptions, delete_account};
    let w = world(&url, &[]).await;
    let db = w.pool.get().await.unwrap();
    let (admin, _) = w
        .session(Who {
            admin: true,
            ..Who::default()
        })
        .await;
    // Their agent is nobody who'd be left without an admin.
    db.execute("insert into users (owner_id) values ($1)", &[&admin])
        .await
        .unwrap();
    let done = delete_account(&w.state, admin, &[], &DeleteOptions::default()).await;
    assert!(done.unwrap().is_ok());
    let left = db.query("select 1 from users", &[]).await.unwrap();
    assert!(left.is_empty());
});
