//! The API app and its middleware: the middleware chain and `/api/health`, same-origin writes and
//! known hosts, the body limit, the gates (user, human, recent auth, admin) and proxy-only routes.
//!
//! Every route is added with [`Api::route`] under its key in the policy table (`GET /api/me`),
//! which picks its gate: a route can't be added without a policy.

use std::collections::BTreeMap;
use std::net::SocketAddr;
use std::sync::Arc;
use std::time::Duration;

use axum::Router;
use axum::body::Body;
use axum::extract::{ConnectInfo, FromRequest, FromRequestParts, Request, State};
use axum::handler::Handler;
use axum::middleware::{self, Next};
use axum::response::{IntoResponse, Response};
use axum::routing::{MethodFilter, MethodRouter, on};
use deadpool_postgres::Pool;
use http::request::Parts;
use http::{HeaderMap, HeaderValue, Method, StatusCode, Uri, header};
use serde::de::DeserializeOwned;
use tower::ServiceExt;
use tower_http::cors::{AllowOrigin, CorsLayer};

use crate::auth::{self, Session};
use crate::config::Config;
use crate::data_key::DataKey;
use crate::error::{ApiError, error_json};
use crate::limits::PgCounter;
use crate::mail::MailSender;
use crate::net::{self, Networks};
use crate::policy::{Access, Policies, Policy};
use crate::static_files::StaticFiles;

/// Where the Android app's WebView runs, allowed to call the API: `APP_ORIGIN`.
pub const APP_ORIGIN: &str = "https://localhost";
/// Where the desktop app's window runs, allowed the same: `DESKTOP_ORIGIN`.
pub const DESKTOP_ORIGIN: &str = "app://local";
/// Every request body is capped at this unless its route asks for more: `DEFAULT_BODY_LIMIT`.
pub const DEFAULT_BODY_LIMIT: usize = 64 * 1024;

/// What the handlers share (one per app): `RouteContext`.
pub struct AppState {
    /// The settings.
    pub config: Config,
    /// The database.
    pub pool: Pool,
    /// Who may call each route.
    pub policies: Policies,
    /// The app is served over https: cookies are `__Host-` and `Secure`.
    pub secure: bool,
    /// The running code's version (`ENSYDO_VERSION`, `dev` when unset), for `/api/version`.
    pub version: String,
    /// The commit count on main of the running code (`ENSYDO_BUILD`, 0 when unknown).
    pub build: u64,
    /// How long `/api/health` waits for the database.
    pub health_db_timeout: Duration,
    /// The web build served (`_app/version.json`), for `/api/version`: static.ts `webBuild`.
    pub web: Option<String>,
    /// The data key, shared with the rate limits' counter.
    pub data_key: Arc<DataKey>,
    /// The rate limits' counts, in the database (`PgCounter`).
    pub counter: PgCounter,
    /// The instance's mail (SMTP), if it has any.
    pub mail: Option<MailSender>,
    /// Tells open event streams (`/api/sync/events`) that something changed, across instances.
    pub feed: Arc<crate::feed::ChangeFeed>,
    /// Attachments (FILES_DIR, FILES_S3_*), when they're on.
    pub files: Option<Arc<crate::files::Files>>,
    /// The push and wake senders.
    pub push: crate::push::Push,
    /// The downloads bucket (DOWNLOADS_S3_*): search by meaning's model, through signed links.
    pub downloads: Option<Arc<crate::storage::S3>>,
    /// The payment providers billing's config sets up (none without billing, or the sandbox).
    pub providers: crate::billing_providers::Providers,
}

/// The shared state, as handlers take it.
pub type AppRef = Arc<AppState>;

impl AppState {
    /// The state for `config`: the policy table, the counter and the mail sender from it.
    ///
    /// # Errors
    /// The policy table doesn't parse, or the mail settings can't be served.
    pub fn new(config: Config, pool: Pool, version: String, build: u64) -> Result<Self, String> {
        let providers = crate::billing_providers::Providers::new(config.billing.as_ref())?;
        let data_key = Arc::new(config.data_key.clone());
        let mail = config
            .mail
            .as_ref()
            .map(MailSender::smtp)
            .transpose()
            .map_err(|e| e.to_string())?;
        let push = crate::push::Push::new(&config, &pool)?;
        let web = crate::static_files::web_build(config.static_dir.as_deref());
        Ok(Self {
            push,
            web,
            secure: config.app_url.scheme() == "https",
            policies: crate::policy::route_policies().map_err(|e| e.to_string())?,
            counter: PgCounter::new(pool.clone(), Arc::clone(&data_key)),
            data_key,
            mail,
            feed: Arc::new(crate::feed::ChangeFeed::new()),
            files: config
                .files
                .clone()
                .map(crate::files::Files::new)
                .transpose()?
                .map(Arc::new),
            downloads: config
                .downloads
                .as_ref()
                .map(|s3| crate::storage::S3::new(s3, "DOWNLOADS_S3"))
                .transpose()?
                .map(Arc::new),
            providers,
            config,
            pool,
            version,
            build,
            health_db_timeout: Duration::from_secs(2),
        })
    }

    /// The trusted proxies (TRUSTED_PROXIES; private addresses when unset).
    #[must_use]
    pub fn trusted(&self) -> Networks {
        self.config
            .trusted_proxies
            .clone()
            .unwrap_or_else(Networks::private)
    }

    /// The session token: the apps' `Bearer` header, else the web app's cookie (`sessionToken`).
    /// An empty one is none.
    #[must_use]
    pub fn session_token(&self, headers: &HeaderMap) -> Option<String> {
        let authorization = headers.get(header::AUTHORIZATION).map(latin1);
        let cookies = headers.get(header::COOKIE).map(latin1);
        let token = match authorization
            .as_deref()
            .and_then(|a| a.strip_prefix("Bearer "))
        {
            Some(bearer) => bearer,
            None => cookies
                .as_deref()
                .and_then(|c| auth::cookie(c, auth::session_cookie_name(self.secure)))
                .unwrap_or(""),
        };
        (!token.is_empty()).then(|| token.to_owned())
    }

    /// The signed-in session, if any: `currentSession`.
    ///
    /// # Errors
    /// The database fails.
    pub async fn current_session(&self, headers: &HeaderMap) -> Result<Option<Caller>, ApiError> {
        let Some(token) = self.session_token(headers) else {
            return Ok(None);
        };
        let db = self.pool.get().await?;
        Ok(auth::find_session(&**db, &self.config.data_key, &token)
            .await?
            .map(|session| Caller { token, session }))
    }

    /// The client's address for rate limits, through the trusted proxies: `clientIp`.
    #[must_use]
    pub fn client_ip(&self, parts: &Parts) -> Option<String> {
        let peer = peer(&parts.extensions);
        // Every line of it: a proxy may add its own after the client's.
        let forwarded = parts
            .headers
            .get_all("x-forwarded-for")
            .iter()
            .map(latin1)
            .collect::<Vec<_>>()
            .join(", ");
        let forwarded = (!forwarded.is_empty()).then_some(forwarded);
        net::client_ip(peer.as_deref(), forwarded.as_deref(), &self.trusted())
    }
}

fn peer(extensions: &http::Extensions) -> Option<String> {
    extensions
        .get::<ConnectInfo<SocketAddr>>()
        .map(|ConnectInfo(addr)| addr.ip().to_string())
}

/// The caller a gate let through: the session and its token. Handlers of routes that aren't
/// public take it as an extractor.
#[derive(Debug, Clone)]
pub struct Caller {
    /// The session token the request came with.
    pub token: String,
    /// Its session.
    pub session: Session,
}

impl<S: Send + Sync> FromRequestParts<S> for Caller {
    type Rejection = ApiError;

    async fn from_request_parts(parts: &mut Parts, _: &S) -> Result<Self, ApiError> {
        // Only a gate puts it there: a public route asking for it is a bug, answered as signed out.
        parts
            .extensions
            .get::<Self>()
            .cloned()
            .ok_or(ApiError::refused(
                StatusCode::UNAUTHORIZED,
                "unauthenticated",
            ))
    }
}

/// A route's own body limit, read by [`JsonBody`] (`bodyLimit({ maxSize })`).
#[derive(Debug, Clone, Copy)]
struct BodyLimit(usize);

/// A raw body up to the route's limit; past it a 413 as Hono's `bodyLimit` answers it (axum's
/// `Bytes` would answer its own text).
#[derive(Debug)]
pub struct RawBody(pub axum::body::Bytes);

impl<S: Send + Sync> FromRequest<S> for RawBody {
    type Rejection = ApiError;

    async fn from_request(req: Request, _: &S) -> Result<Self, ApiError> {
        let limit = req
            .extensions()
            .get::<BodyLimit>()
            .map_or(DEFAULT_BODY_LIMIT, |l| l.0);
        axum::body::to_bytes(req.into_body(), limit)
            .await
            .map(Self)
            .map_err(|_| ApiError::TooLarge)
    }
}

/// A JSON body, as hono/validator's `json` target and a schema check read it: a body that isn't
/// sent as JSON reads as `{}`, one that doesn't parse is `Malformed JSON in request body` (400),
/// one that doesn't fit `T` is a 400, and one over the route's limit is a 413.
#[derive(Debug)]
pub struct JsonBody<T>(pub T);

impl<S: Send + Sync, T: DeserializeOwned> FromRequest<S> for JsonBody<T> {
    type Rejection = ApiError;

    async fn from_request(req: Request, _: &S) -> Result<Self, ApiError> {
        let limit = req
            .extensions()
            .get::<BodyLimit>()
            .map_or(DEFAULT_BODY_LIMIT, |l| l.0);
        let json = req
            .headers()
            .get(header::CONTENT_TYPE)
            .and_then(|v| v.to_str().ok())
            .is_some_and(is_json);
        let bytes = axum::body::to_bytes(req.into_body(), limit)
            .await
            .map_err(|_| ApiError::TooLarge)?;
        let value: serde_json::Value = if json {
            serde_json::from_slice(&lenient_json(&bytes)).map_err(|_| ApiError::MalformedJson)?
        } else {
            serde_json::json!({})
        };
        // Every body schema is a `v.object`, which refuses anything else; serde would build a
        // struct from an array, field by field.
        if !value.is_object() {
            return Err(ApiError::Invalid("not an object".to_owned()));
        }
        serde_json::from_value(value)
            .map(Self)
            .map_err(|err| ApiError::Invalid(err.to_string()))
    }
}

/// A JSON body read now and checked later: for routes whose gates (a reader check, a path
/// parameter) come before their body's validator in TS, so a bad body doesn't answer first.
/// Reading fails as [`JsonBody`] does, but only when [`LaterJson::parse`] is called.
#[derive(Debug)]
pub struct LaterJson(Result<serde_json::Value, ApiError>);

impl LaterJson {
    /// The body as `T`: [`JsonBody`]'s errors.
    ///
    /// # Errors
    /// Over the limit, malformed, or not a `T`.
    pub fn parse<T: DeserializeOwned>(self) -> Result<T, ApiError> {
        serde_json::from_value(self.0?).map_err(|err| ApiError::Invalid(err.to_string()))
    }
}

impl<S: Send + Sync> FromRequest<S> for LaterJson {
    type Rejection = ApiError;

    async fn from_request(req: Request, state: &S) -> Result<Self, ApiError> {
        Ok(Self(
            JsonBody::<serde_json::Value>::from_request(req, state)
                .await
                .map(|JsonBody(value)| value),
        ))
    }
}

/// JSON as `JSON.parse` reads it: a lone UTF-16 surrogate (`\ud83d` without its pair, what
/// cutting a string by UTF-16 units leaves) is a character there, and an error for serde_json.
/// It becomes U+FFFD, as it does when Node writes such a string as UTF-8.
#[must_use]
pub fn lenient_json(bytes: &[u8]) -> std::borrow::Cow<'_, [u8]> {
    fn unit(b: &[u8]) -> Option<u16> {
        let hex = std::str::from_utf8(b.get(..4)?).ok()?;
        u16::from_str_radix(hex, 16).ok()
    }
    let high = |u: u16| (0xD800..0xDC00).contains(&u);
    let low = |u: u16| (0xDC00..0xE000).contains(&u);
    let mut out: Option<Vec<u8>> = None;
    let mut i = 0;
    while i < bytes.len() {
        if bytes.get(i) != Some(&b'\\') {
            if let Some(out) = out.as_mut() {
                out.extend(bytes.get(i));
            }
            i += 1;
            continue;
        }
        // An escape: `\uXXXX`, or a backslash and one character.
        let escape = if bytes.get(i + 1) == Some(&b'u') {
            match bytes.get(i + 2..).and_then(unit) {
                Some(u) if high(u) => {
                    let pair = bytes.get(i + 6..i + 8) == Some(b"\\u".as_slice())
                        && bytes.get(i + 8..).and_then(unit).is_some_and(low);
                    if pair { 12 } else { 0 }
                }
                Some(u) if low(u) => 0,
                _ => 2,
            }
        } else {
            2
        };
        if escape == 0 {
            out.get_or_insert_with(|| bytes.get(..i).unwrap_or_default().to_vec())
                .extend_from_slice(b"\\ufffd");
            i += 6;
        } else {
            let end = (i + escape).min(bytes.len());
            if let Some(out) = out.as_mut() {
                out.extend_from_slice(bytes.get(i..end).unwrap_or_default());
            }
            i = end;
        }
    }
    out.map_or(std::borrow::Cow::Borrowed(bytes), std::borrow::Cow::Owned)
}

/// A request's media type: origin.ts `mediaType` (the part before `;`, trimmed, lower case).
#[must_use]
pub fn media_type(headers: &HeaderMap) -> Option<String> {
    let value = headers.get(header::CONTENT_TYPE)?;
    let text = latin1(value);
    Some(text.split(';').next().unwrap_or("").trim().to_lowercase())
}

/// hono/validator's `^application\/([\w.-]+\+)?json$` on the media type.
fn is_json(content_type: &str) -> bool {
    let media = content_type
        .split(';')
        .next()
        .unwrap_or("")
        .trim()
        .to_ascii_lowercase();
    media.strip_prefix("application/").is_some_and(|sub| {
        sub == "json"
            || sub.strip_suffix("+json").is_some_and(|pre| {
                !pre.is_empty()
                    && pre
                        .bytes()
                        .all(|b| b.is_ascii_alphanumeric() || matches!(b, b'_' | b'.' | b'-'))
            })
    })
}

/// Why the app couldn't be put together.
#[derive(Debug, thiserror::Error)]
pub enum BuildError {
    /// A route whose key isn't in the policy table (routes/policy.ts).
    #[error("route {0} has no policy in routes/policy.ts")]
    NoPolicy(String),
    /// A key that isn't `METHOD /api/path`.
    #[error("route key {0} isn't `METHOD /api/path`")]
    BadKey(String),
    /// The same route twice.
    #[error("route {0} added twice")]
    Twice(String),
}

/// Hono's path syntax as axum's: `:id` → `{id}`, `:platform{linux|windows}` → `{platform}` (the
/// handler checks the pattern).
fn axum_path(hono: &str) -> String {
    hono.split('/')
        .map(|segment| match segment.strip_prefix(':') {
            Some(param) => format!("{{{}}}", param.split('{').next().unwrap_or(param)),
            None => segment.to_owned(),
        })
        .collect::<Vec<_>>()
        .join("/")
}

fn method_filter(method: &str) -> Option<MethodFilter> {
    match method {
        "GET" => Some(MethodFilter::GET),
        "POST" => Some(MethodFilter::POST),
        "PUT" => Some(MethodFilter::PUT),
        "DELETE" => Some(MethodFilter::DELETE),
        _ => None,
    }
}

/// The API's routes, each with its policy's gate: the Rust side of app.ts' `.route()` chain.
pub struct Api {
    state: AppRef,
    paths: BTreeMap<String, MethodRouter<AppRef>>,
    keys: Vec<String>,
}

impl Api {
    /// An empty API over `state`.
    #[must_use]
    pub fn new(state: AppRef) -> Self {
        Self {
            state,
            paths: BTreeMap::new(),
            keys: Vec::new(),
        }
    }

    /// The keys added so far (`METHOD path`), for the tests.
    #[must_use]
    pub fn keys(&self) -> &[String] {
        &self.keys
    }

    /// Adds `handler` as the route `key` (`GET /api/me`), behind the gate its policy names,
    /// with the default body limit.
    ///
    /// # Errors
    /// The key isn't in the policy table, isn't one, or was added before.
    pub fn route<H, T>(self, key: &str, handler: H) -> Result<Self, BuildError>
    where
        H: Handler<T, AppRef>,
        T: 'static,
    {
        self.route_with_limit(key, DEFAULT_BODY_LIMIT, handler)
    }

    /// As [`Api::route`], with the route's own body limit (`bodyLimit({ maxSize })` or
    /// `largeBody`).
    ///
    /// # Errors
    /// As [`Api::route`].
    pub fn route_with_limit<H, T>(
        mut self,
        key: &str,
        limit: usize,
        handler: H,
    ) -> Result<Self, BuildError>
    where
        H: Handler<T, AppRef>,
        T: 'static,
    {
        let policy = self
            .state
            .policies
            .get(key)
            .cloned()
            .ok_or_else(|| BuildError::NoPolicy(key.to_owned()))?;
        let (method, path) = key
            .split_once(' ')
            .ok_or_else(|| BuildError::BadKey(key.to_owned()))?;
        let filter = method_filter(method).ok_or_else(|| BuildError::BadKey(key.to_owned()))?;
        if self.keys.iter().any(|k| k == key) {
            return Err(BuildError::Twice(key.to_owned()));
        }
        let gate = Gate {
            state: Arc::clone(&self.state),
            policy: Arc::new(policy),
            limit,
        };
        let route: MethodRouter<AppRef> =
            on(filter, handler).layer(middleware::from_fn_with_state(gate, access));
        let path = axum_path(path);
        let merged = match self.paths.remove(&path) {
            Some(existing) => existing.merge(route),
            None => route,
        };
        self.paths.insert(path, merged);
        self.keys.push(key.to_owned());
        Ok(self)
    }

    /// The app with app.ts' middleware around the routes, and `main.ts`'s host checks around
    /// that: `createApp` with `knownHosts` and `proxyOnly`.
    pub fn into_router(self) -> Router {
        self.into_router_with(None)
    }

    /// As [`Api::into_router`], and with `files` (STATIC_DIR) the web app on the same origin:
    /// `withStatic` (static.ts) between the host checks and the API.
    pub fn into_router_with(self, files: Option<Arc<StaticFiles>>) -> Router {
        let state = self.state;
        // The server's own spans and request durations (app.ts' `telemetry.middleware`), named
        // by the routes' keys.
        let traced = state.config.telemetry.as_ref().map(|telemetry| {
            let routes = self.keys.iter().filter_map(|key| {
                let (_, path) = key.split_once(' ')?;
                Some((axum_path(path), path.to_owned()))
            });
            crate::otel::Requests::new(telemetry, &state.version, routes)
        });
        let mut router: Router<AppRef> = Router::new();
        for (path, route) in self.paths {
            // Another method on a known path is a 404 in Hono, not a 405.
            router = router.route(&path, route.fallback(not_found));
        }
        // Layers wrap what's added before them: the last one here runs first.
        let api = router
            .fallback(not_found)
            .layer(middleware::from_fn_with_state(
                Arc::clone(&state),
                same_origin_writes,
            ))
            .layer(middleware::from_fn(no_store))
            .layer(cors(&state))
            .layer(middleware::from_fn(preflight_no_content));
        // Outermost of the API's (`.basePath('/api').use(telemetry.middleware)`); a router's
        // layer wraps each route, so the route it matched is known.
        let api = match traced {
            Some(traced) => api.layer(middleware::from_fn_with_state(
                traced,
                crate::otel::trace_request,
            )),
            None => api,
        }
        .with_state(Arc::clone(&state));
        let app = match files {
            None => api,
            Some(files) => Router::new()
                .fallback(site)
                .with_state(Site {
                    api,
                    files: Arc::clone(&files),
                })
                .layer(middleware::from_fn_with_state(
                    files,
                    crate::static_files::security_headers,
                )),
        };
        app.layer(middleware::from_fn_with_state(
            Arc::clone(&state),
            known_hosts,
        ))
        .layer(middleware::from_fn_with_state(state, proxy_only))
        // Around everything, so a refusal by any of them reaches a client that's still sending.
        .layer(middleware::from_fn(crate::unread::read_on))
    }
}

/// What the web app's router dispatches between: the API, and the files.
#[derive(Clone)]
struct Site {
    api: Router,
    files: Arc<StaticFiles>,
}

/// static.ts `withStatic`'s routing: `/api/*` is the API's (its own 404 JSON for an unknown
/// path), `/.well-known/assetlinks.json` is `/api/assetlinks.json` (where Android looks), the
/// rest is the web app's.
async fn site(State(site): State<Site>, mut req: Request) -> Response {
    let assetlinks = req.uri().path() == "/.well-known/assetlinks.json"
        && matches!(*req.method(), Method::GET | Method::HEAD);
    if assetlinks {
        let target = match req.uri().query() {
            Some(q) => format!("/api/assetlinks.json?{q}"),
            None => "/api/assetlinks.json".to_owned(),
        };
        if let Ok(uri) = target.parse() {
            *req.uri_mut() = uri;
        }
    }
    let path = req.uri().path();
    if assetlinks || path == "/api" || path.starts_with("/api/") {
        return match site.api.oneshot(req).await {
            Ok(res) => res,
            Err(never) => match never {},
        };
    }
    // Without the body, which isn't `Sync` and must not be held across the file reads.
    let (parts, _body) = req.into_parts();
    site.files.serve(&parts).await
}

/// The answer to a path or method no route has: under `/api` the served app's catch-all
/// (static.ts `app.all('/api/*', …)`, which the image runs), elsewhere Hono's own 404.
pub(crate) async fn not_found(uri: Uri) -> Response {
    let path = uri.path();
    if path == "/api" || path.starts_with("/api/") {
        error_json(StatusCode::NOT_FOUND, "not_found")
    } else {
        (StatusCode::NOT_FOUND, "404 Not Found").into_response()
    }
}

#[derive(Clone)]
struct Gate {
    state: AppRef,
    policy: Arc<Policy>,
    limit: usize,
}

/// A route's gate, from its policy, after its body limit (`defaultBodyLimit` and the routes'
/// `bodyLimit`: a declared length over the limit is a 413; a body without one is capped while
/// it's read, whoever reads it): `requireUser`, then `requireHuman` or `requireAdmin`, then
/// `requireRecentAuth`. The caller it lets through goes into the request for [`Caller`]. The
/// feedback inbox's routes (`Access::Feedback`) get a session here; their handlers check the
/// inbox's readers (feedback.ts `requireReader`), after the instance's feedback setting, as TS.
async fn access(State(gate): State<Gate>, mut req: Request, next: Next) -> Response {
    let Gate {
        state,
        policy,
        limit,
    } = gate;
    // Node gives a GET or HEAD no body: whatever length it declares, nothing reads it.
    let bodyless = matches!(*req.method(), Method::GET | Method::HEAD);
    let declared = content_length(req.headers()).filter(|_| !bodyless);
    // `defaultBodyLimit` runs before the gates, a route's own smaller `bodyLimit` after them. A
    // route that takes more (`largeBody`) is skipped by the default: its limit comes after the
    // session check, so a request without one is a 401 whatever its length.
    if limit <= DEFAULT_BODY_LIMIT && declared.is_some_and(|n| n > DEFAULT_BODY_LIMIT) {
        return ApiError::TooLarge.into_response();
    }
    req.extensions_mut().insert(BodyLimit(limit));
    // Whatever reads the body (JsonBody, Bytes, a webhook's raw body) gets at most the limit,
    // with or without a declared length.
    let mut req = req.map(|body| Body::new(http_body_util::Limited::new(body, limit)));
    if policy.access == Access::Public {
        if declared.is_some_and(|n| n > limit) {
            return ApiError::TooLarge.into_response();
        }
        return next.run(req).await;
    }
    let caller = match state.current_session(req.headers()).await {
        Ok(Some(caller)) => caller,
        Ok(None) => return error_json(StatusCode::UNAUTHORIZED, "unauthenticated"),
        Err(err) => return err.into_response(),
    };
    let user = &caller.session.user;
    // `requireUser`'s `telemetry?.identify(session.user)`.
    if let Some(telemetry) = &state.config.telemetry {
        crate::otel::identify(user.id, user.telemetry.unwrap_or(telemetry.default_on));
    }
    let refused = match policy.access {
        Access::Human if user.agent_of.is_some() => Some("agent"),
        Access::Admin if !user.admin || user.agent_of.is_some() => Some("not_admin"),
        Access::Human | Access::Admin if caller.session.api_key_id.is_some() => Some("api_key"),
        _ if policy.needs_recent() && !caller.session.recently_authed => Some("reauth_required"),
        _ => None,
    };
    if let Some(code) = refused {
        return error_json(StatusCode::FORBIDDEN, code);
    }
    if declared.is_some_and(|n| n > limit) {
        return ApiError::TooLarge.into_response();
    }
    req.extensions_mut().insert(caller);
    next.run(req).await
}

/// A header as Node reads it: each byte one character (latin1), so a stray non-ASCII byte in
/// someone else's cookie doesn't hide the session's.
fn latin1(value: &HeaderValue) -> String {
    value.as_bytes().iter().map(|&b| char::from(b)).collect()
}

fn content_length(headers: &HeaderMap) -> Option<usize> {
    headers
        .get(header::CONTENT_LENGTH)?
        .to_str()
        .ok()?
        .parse()
        .ok()
}

/// API answers are per person: a cache in between must never keep one (`no-store` unless the
/// route set its own `Cache-Control`; event streams always).
async fn no_store(req: Request, next: Next) -> Response {
    let mut res = next.run(req).await;
    let stream = res
        .headers()
        .get(header::CONTENT_TYPE)
        .and_then(|v| v.to_str().ok())
        .is_some_and(|t| t.starts_with("text/event-stream"));
    if stream || !res.headers().contains_key(header::CACHE_CONTROL) {
        res.headers_mut()
            .insert(header::CACHE_CONTROL, HeaderValue::from_static("no-store"));
    }
    res
}

/// Whether a page may send feedback here from anywhere: feedback.ts `isOpenFeedbackPath`.
fn open_feedback_path(path: &str) -> bool {
    path == "/api/feedback"
        || path == "/api/feedback/replies"
        || path
            .strip_prefix("/api/feedback/threads/")
            .is_some_and(|id| !id.is_empty() && !id.contains('/'))
}

/// Only the Android and desktop apps call from another origin, with their token, and any page
/// may send feedback when the instance takes it: app.ts' `cors`.
fn cors(state: &AppState) -> CorsLayer {
    let feedback = state.config.feedback;
    CorsLayer::new()
        .allow_origin(AllowOrigin::predicate(move |origin, parts| {
            origin == APP_ORIGIN
                || origin == DESKTOP_ORIGIN
                || (feedback && open_feedback_path(parts.uri.path()))
        }))
        .allow_headers([
            header::AUTHORIZATION,
            header::CONTENT_TYPE,
            header::HeaderName::from_static("traceparent"),
            header::HeaderName::from_static("tracestate"),
        ])
        .allow_methods([Method::GET, Method::POST, Method::PUT, Method::DELETE])
        .max_age(Duration::from_secs(86400))
}

/// hono/cors answers a preflight with 204, tower-http's with 200.
async fn preflight_no_content(req: Request, next: Next) -> Response {
    let preflight = req.method() == Method::OPTIONS
        && req
            .headers()
            .contains_key(header::ACCESS_CONTROL_REQUEST_METHOD);
    let mut res = next.run(req).await;
    if preflight && res.status() == StatusCode::OK {
        *res.status_mut() = StatusCode::NO_CONTENT;
    }
    res
}

/// origin.ts `sameOriginWrites`: writes that ride on the session cookie only from the app's
/// own pages. Requests with a Bearer token, without a session cookie, or without
/// `Sec-Fetch-Site` and `Origin` (not from a browser) pass.
async fn same_origin_writes(State(state): State<AppRef>, req: Request, next: Next) -> Response {
    let headers = req.headers();
    let text = |name: &str| headers.get(name).and_then(|v| v.to_str().ok());
    let cookies = headers.get(header::COOKIE).map(latin1).unwrap_or_default();
    let cookies = cookies.as_str();
    let has_cookie = auth::cookie(cookies, auth::HOST_SESSION_COOKIE).is_some()
        || auth::cookie(cookies, auth::SESSION_COOKIE).is_some();
    let safe = matches!(*req.method(), Method::GET | Method::HEAD | Method::OPTIONS);
    let path = req.uri().path();
    let cookieless = crate::policy::cookieless_paths(&state.policies)
        .iter()
        .any(|p| p == path);
    let bearer = text("authorization").is_some_and(|a| a.starts_with("Bearer "));
    if safe || cookieless || bearer || !has_cookie {
        return next.run(req).await;
    }
    let app_origin = state.config.app_url.origin().ascii_serialization();
    let site_refused = text("sec-fetch-site").is_some_and(|s| s != "same-origin" && s != "none");
    let origin_refused = text("origin").is_some_and(|o| o != app_origin && o != APP_ORIGIN);
    if site_refused || origin_refused {
        return error_json(StatusCode::FORBIDDEN, "cross_origin");
    }
    next.run(req).await
}

/// The host of a Host header or an origin, comparable: lower case, the default ports and one
/// trailing dot dropped (origin.ts `hostOf`).
fn host_of(value: &str) -> Option<String> {
    let url = if value.contains("://") {
        url::Url::parse(value)
    } else {
        url::Url::parse(&format!("http://{value}"))
    }
    .ok()?;
    let host = url.host_str()?;
    let mut text = match url.port() {
        Some(port) => format!("{host}:{port}"),
        None => host.to_owned(),
    };
    for default in [":80", ":443"] {
        if let Some(stripped) = text.strip_suffix(default) {
            text = stripped.to_owned();
            break;
        }
    }
    // `.replace(/\.(?=:|$)/, '')`: the first dot right before a port or the end.
    let at = text
        .char_indices()
        .find(|&(i, c)| c == '.' && matches!(text.get(i + 1..i + 2), None | Some(":")))
        .map(|(i, _)| i);
    if let Some(i) = at {
        text.replace_range(i..=i, "");
    }
    Some(text)
}

/// `host.replace(/:\d+$/, '')`
fn strip_port(host: &str) -> &str {
    match host.rsplit_once(':') {
        Some((bare, port)) if !port.is_empty() && port.bytes().all(|b| b.is_ascii_digit()) => bare,
        _ => host,
    }
}

/// origin.ts `knownHosts`: 404 when the request's Host isn't APP_URL's, a PASSKEY_ORIGINS one
/// or localhost on any port. `/api/health` answers on any host.
async fn known_hosts(State(state): State<AppRef>, req: Request, next: Next) -> Response {
    if req.uri().path() == "/api/health" {
        return next.run(req).await;
    }
    let host = req
        .headers()
        .get(header::HOST)
        .and_then(|v| v.to_str().ok())
        .and_then(host_of);
    let app_host = host_of(&state.config.app_url.origin().ascii_serialization());
    let known = host.is_some_and(|host| {
        matches!(strip_port(&host), "localhost" | "127.0.0.1" | "[::1]")
            || app_host.as_deref() == Some(host.as_str())
            || state
                .config
                .passkey_origins
                .iter()
                .any(|o| host_of(o.as_str()).as_deref() == Some(host.as_str()))
    });
    if known {
        next.run(req).await
    } else {
        error_json(StatusCode::NOT_FOUND, "not_found")
    }
}

/// limits.ts `proxyOnly` (PROXY_ONLY): only connections from a trusted proxy or this host.
async fn proxy_only(State(state): State<AppRef>, req: Request, next: Next) -> Response {
    // Without the peer's address (served without connect info) it can't tell: refuse.
    if let (true, Some(trusted)) = (state.config.proxy_only, &state.config.trusted_proxies)
        && peer(req.extensions())
            .is_none_or(|peer| !trusted.contains(&peer) && !Networks::loopback().contains(&peer))
    {
        return (StatusCode::FORBIDDEN, "Only through the reverse proxy").into_response();
    }
    next.run(req).await
}

/// Helper for handlers that answer with no body (`c.body(null, 204)`).
#[must_use]
pub fn no_content() -> Response {
    Response::builder()
        .status(StatusCode::NO_CONTENT)
        .body(Body::empty())
        .unwrap_or_default()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn paths_become_axum_s() {
        assert_eq!(
            axum_path("/api/spaces/:id/members/:user"),
            "/api/spaces/{id}/members/{user}"
        );
        assert_eq!(
            axum_path("/api/app/latest/:platform{linux|windows|wear}"),
            "/api/app/latest/{platform}"
        );
        assert_eq!(
            axum_path("/api/models/:file{[0-9a-f]{64}\\.gz}"),
            "/api/models/{file}"
        );
    }

    /// Every path of the policy table in one router: axum panics on two that clash. matchit 0.8
    /// takes differently named parameters at one place (`/api/spaces/{space}/files/{id}` beside
    /// `/api/spaces/{id}/members`), so the names stay Hono's.
    #[test]
    fn every_policy_path_fits_one_router() {
        let policies = crate::policy::route_policies().unwrap();
        let mut paths: BTreeMap<String, MethodRouter> = BTreeMap::new();
        for key in policies.keys() {
            let (method, path) = key.split_once(' ').unwrap();
            let route = on(method_filter(method).unwrap(), || async { "" });
            let path = axum_path(path);
            let merged = match paths.remove(&path) {
                Some(existing) => existing.merge(route),
                None => route,
            };
            paths.insert(path, merged);
        }
        let mut router = Router::new();
        for (path, route) in paths {
            router = router.route(&path, route);
        }
        drop(router);
    }

    #[test]
    fn json_media_types() {
        assert!(is_json("application/json"));
        assert!(is_json("Application/JSON; charset=utf-8"));
        assert!(is_json("application/merge-patch+json"));
        assert!(!is_json("text/plain"));
        assert!(!is_json("application/+json"));
        assert!(!is_json("application/jsonx"));
    }

    #[test]
    fn hosts_compare_as_origin_ts() {
        assert_eq!(host_of("Example.COM:443").as_deref(), Some("example.com"));
        assert_eq!(host_of("example.com.").as_deref(), Some("example.com"));
        assert_eq!(
            host_of("example.com.:8080").as_deref(),
            Some("example.com:8080")
        );
        assert_eq!(
            host_of("http://localhost:8080").as_deref(),
            Some("localhost:8080")
        );
        assert_eq!(
            host_of("https://app.example").as_deref(),
            Some("app.example")
        );
        assert_eq!(host_of("[::1]:5173").as_deref(), Some("[::1]:5173"));
        assert_eq!(host_of(""), None);
    }

    #[test]
    fn open_feedback_paths() {
        assert!(open_feedback_path("/api/feedback"));
        assert!(open_feedback_path("/api/feedback/threads/abc"));
        assert!(!open_feedback_path("/api/feedback/threads/abc/x"));
        assert!(!open_feedback_path("/api/feedback/admin"));
    }
}

/// What a route knows of who's calling, besides the session: the client's address through the
/// trusted proxies (`clientIp`), its `User-Agent` and `Origin`, and whether it sent the session
/// cookie's old name (`ensydo_session` over https: cleared when a new cookie is set).
#[derive(Debug, Clone)]
pub struct ClientInfo {
    /// `clientIp`
    pub ip: Option<String>,
    /// `c.req.header('user-agent')`
    pub user_agent: Option<String>,
    /// `c.req.header('origin')`
    pub origin: Option<String>,
    /// A `ensydo_session` cookie came along.
    legacy_cookie: bool,
}

impl FromRequestParts<AppRef> for ClientInfo {
    type Rejection = ApiError;

    async fn from_request_parts(parts: &mut Parts, state: &AppRef) -> Result<Self, ApiError> {
        let header = |name| parts.headers.get(name).map(latin1);
        let legacy_cookie = header(header::COOKIE)
            .is_some_and(|c| auth::cookie(&c, auth::SESSION_COOKIE).is_some());
        Ok(Self {
            ip: state.client_ip(parts),
            user_agent: header(header::USER_AGENT),
            origin: header(header::ORIGIN),
            legacy_cookie,
        })
    }
}

/// Hono's `setCookie` / `deleteCookie` for the session: session-cookie.ts.
pub mod cookies {
    use http::{HeaderMap, HeaderValue, header};

    use super::ClientInfo;
    use crate::auth::{SESSION_COOKIE, SESSION_DAYS, session_cookie_name};

    fn add(headers: &mut HeaderMap, cookie: &str) {
        if let Ok(value) = HeaderValue::from_str(cookie) {
            headers.append(header::SET_COOKIE, value);
        }
    }

    fn delete(headers: &mut HeaderMap, name: &str, secure: bool) {
        let secure = if secure { "; Secure" } else { "" };
        add(headers, &format!("{name}=; Max-Age=0; Path=/{secure}"));
    }

    /// The old name goes too when the browser still sends it (over https only: over http it's
    /// the session cookie itself).
    fn clear_legacy(headers: &mut HeaderMap, client: &ClientInfo, secure: bool) {
        if secure && client.legacy_cookie {
            delete(headers, SESSION_COOKIE, true);
        }
    }

    /// `setSessionCookie`
    pub fn set(headers: &mut HeaderMap, client: &ClientInfo, token: &str, secure: bool) {
        let max_age = SESSION_DAYS * 24 * 3600;
        let secure_attr = if secure { "; Secure" } else { "" };
        add(
            headers,
            &format!(
                "{}={token}; Max-Age={max_age}; Path=/; HttpOnly{secure_attr}; SameSite=Lax",
                session_cookie_name(secure)
            ),
        );
        clear_legacy(headers, client, secure);
    }

    /// `clearSessionCookie`
    pub fn clear(headers: &mut HeaderMap, client: &ClientInfo, secure: bool) {
        delete(headers, session_cookie_name(secure), secure);
        clear_legacy(headers, client, secure);
    }
}
