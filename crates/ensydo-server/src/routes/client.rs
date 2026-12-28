//! Errors and reports from the clients: routes/client.ts' `/client-errors` and
//! `/problem-reports`, written to the server's log, redacted once more here (`ensydo_kernel`'s
//! `redact`, core's). Never content or keys.

use std::sync::Arc;
use std::time::Duration;

use axum::extract::{OriginalUri, State};
use axum::response::Response;
use ensydo_kernel::redact::redact;
use http::{HeaderMap, StatusCode, header};
use serde::{Deserialize, Serialize};
use serde_json::Value;

use super::params::hono_param;
use super::schema::{js_len, objects, present};
use super::usage::status_only;
use crate::auth::User;
use crate::error::ApiError;
use crate::http::{Api, AppRef, BuildError, Caller, ClientInfo, RawBody, media_type, no_content};
use crate::limits::RateLimiter;
use crate::outbound::Client;
use crate::telemetry::{Signal, client_otlp, forward};

const MINUTE: Duration = Duration::from_secs(60);

struct Limits {
    client_errors: RateLimiter,
    problem_reports: RateLimiter,
    telemetry_requests: RateLimiter,
    telemetry_bytes: RateLimiter,
    /// For the collector, a host the operator named.
    collector: Option<Client>,
}

/// Bytes of OTLP a user may forward per minute: the app sends a few KB, now and then.
const TELEMETRY_BYTES_PER_MINUTE: u64 = 2 * 1024 * 1024;

/// `ClientErrorsSchema`'s entries; unknown fields are dropped (`v.object`).
#[derive(Deserialize, Serialize)]
struct ClientError {
    at: f64,
    #[serde(rename = "where")]
    place: String,
    #[serde(default, deserialize_with = "present", skip_serializing)]
    level: Option<String>,
    message: String,
    #[serde(
        default,
        deserialize_with = "present",
        skip_serializing_if = "Option::is_none"
    )]
    stack: Option<String>,
    #[serde(
        default,
        deserialize_with = "present",
        skip_serializing_if = "Option::is_none"
    )]
    version: Option<String>,
    #[serde(
        default,
        deserialize_with = "present",
        skip_serializing_if = "Option::is_none"
    )]
    native: Option<bool>,
}

#[derive(Deserialize)]
struct ClientErrors {
    #[serde(deserialize_with = "objects")]
    errors: Vec<ClientError>,
}

/// One report a person said yes to (`ProblemReportsSchema`): strict, so nothing else a client
/// puts in gets logged.
#[derive(Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
struct ProblemReport {
    kind: String,
    source: String,
    #[serde(rename = "where")]
    place: String,
    message: String,
    stack: Vec<String>,
    version: String,
    platform: String,
    screen: String,
    at: f64,
    uptime: f64,
}

#[derive(Deserialize)]
struct ProblemReports {
    #[serde(deserialize_with = "objects")]
    reports: Vec<ProblemReport>,
}

fn bad_request() -> ApiError {
    ApiError::refused(StatusCode::BAD_REQUEST, "bad_request")
}

fn json_only(headers: &HeaderMap) -> Result<(), ApiError> {
    // JSON only: other types need no CORS preflight, so any page could post them.
    if media_type(headers).as_deref() == Some("application/json") {
        Ok(())
    } else {
        Err(ApiError::refused(
            StatusCode::UNSUPPORTED_MEDIA_TYPE,
            "unsupported_media_type",
        ))
    }
}

/// `body` as `T`, or None (`v.safeParse` of `parseJson`).
fn parsed<T: serde::de::DeserializeOwned>(body: &[u8]) -> Option<T> {
    let value = serde_json::from_slice::<Value>(&crate::http::lenient_json(body)).ok()?;
    // `v.object`: serde would build a struct from an array too.
    value.is_object().then_some(())?;
    serde_json::from_value(value).ok()
}

/// telemetry.ts `wants`: the instance sends telemetry and the user wants it (or didn't say and
/// it's on by default).
pub(super) fn wants_telemetry(state: &AppRef, user: &User) -> bool {
    state
        .config
        .telemetry
        .as_ref()
        .is_some_and(|t| user.telemetry.unwrap_or(t.default_on))
}

impl ClientError {
    fn valid(&self) -> bool {
        js_len(&self.place) <= 100
            && self
                .level
                .as_deref()
                .is_none_or(|l| matches!(l, "info" | "warn" | "error"))
            && js_len(&self.message) <= 2000
            && self.stack.as_deref().is_none_or(|s| js_len(s) <= 4000)
            && self.version.as_deref().is_none_or(|v| js_len(v) <= 100)
    }
}

/// POST /api/client-errors: errors and console warnings from clients, logged from users who want
/// telemetry (Send diagnostics) and no one else; taken and forgotten otherwise, so the client
/// doesn't send them again.
async fn client_errors(
    state: &AppRef,
    limits: &Limits,
    client: &ClientInfo,
    headers: &HeaderMap,
    body: &[u8],
) -> Result<Response, ApiError> {
    json_only(headers)?;
    if !limits
        .client_errors
        .take(client.ip.as_deref().unwrap_or("unknown"))
    {
        return Ok(status_only(StatusCode::TOO_MANY_REQUESTS));
    }
    let session = state.current_session(headers).await?;
    let errors = parsed::<ClientErrors>(body)
        .filter(|b| b.errors.len() <= 20 && b.errors.iter().all(ClientError::valid))
        .ok_or_else(bad_request)?;
    if let Some(caller) = &session {
        crate::otel::honour_opt_out(wants_telemetry(state, &caller.session.user));
    }
    let Some(caller) = session.filter(|c| wants_telemetry(state, &c.session.user)) else {
        return Ok(no_content());
    };
    let ua: Option<String> = headers.get(header::USER_AGENT).map(|v| {
        v.as_bytes()
            .iter()
            .map(|&b| char::from(b))
            .take(200)
            .collect()
    });
    for mut e in errors.errors {
        e.message = redact(&e.message);
        e.stack = e.stack.as_deref().map(redact);
        let level = e.level.take();
        let mut entry = serde_json::to_value(&e).map_err(|e| ApiError::Internal(e.to_string()))?;
        if let Value::Object(map) = &mut entry {
            map.insert("ua".into(), ua.clone().into());
        }
        match level.as_deref() {
            // Development diagnostics, with whose they are: IDs and states, never content.
            Some("info") => {
                if let Value::Object(map) = &mut entry {
                    map.insert("user".into(), caller.session.user.id.to_string().into());
                }
                tracing::info!("client info: {entry}");
            }
            Some("warn") => tracing::warn!("client warn: {entry}"),
            _ => tracing::error!("client error: {entry}"),
        }
    }
    Ok(no_content())
}

/// The report fields' patterns: `/^[a-z0-9 :._-]{1,max}$/`.
fn plain(value: &str, max: usize) -> bool {
    (1..=max).contains(&value.len())
        && value
            .bytes()
            .all(|b| b.is_ascii_lowercase() || b.is_ascii_digit() || b" :._-".contains(&b))
}

impl ProblemReport {
    fn valid(&self) -> bool {
        let screen = self.screen.strip_prefix('/').is_some_and(|rest| {
            rest.len() <= 40
                && rest
                    .bytes()
                    .all(|b| b.is_ascii_lowercase() || b == b':' || b == b'/' || b == b'-')
        });
        plain(&self.kind, 200)
            && matches!(self.source.as_str(), "crash" | "uncaught" | "banner")
            && plain(&self.place, 60)
            && js_len(&self.message) <= 300
            && self.stack.len() <= 30
            && self.stack.iter().all(|s| js_len(s) <= 200)
            && js_len(&self.version) <= 40
            && matches!(
                self.platform.as_str(),
                "android" | "desktop" | "ios" | "web"
            )
            && screen
    }
}

/// POST /api/problem-reports: reports a person said yes to with Send diagnostics off, logged
/// whatever the account's diagnostics say, but never tied to anyone (no session is read) and
/// redacted once more.
async fn problem_reports(
    limits: &Limits,
    client: &ClientInfo,
    headers: &HeaderMap,
    body: &[u8],
) -> Result<Response, ApiError> {
    json_only(headers)?;
    if !limits
        .problem_reports
        .take(client.ip.as_deref().unwrap_or("unknown"))
    {
        return Ok(status_only(StatusCode::TOO_MANY_REQUESTS));
    }
    let reports = parsed::<ProblemReports>(body)
        .filter(|b| {
            (1..=5).contains(&b.reports.len()) && b.reports.iter().all(ProblemReport::valid)
        })
        .ok_or_else(bad_request)?;
    for mut r in reports.reports {
        r.message = redact(&r.message);
        r.stack = r.stack.iter().map(|s| redact(s)).collect();
        let entry = serde_json::to_string(&r).map_err(|e| ApiError::Internal(e.to_string()))?;
        tracing::warn!("client report: {entry}");
    }
    Ok(no_content())
}

fn retry_after(seconds: u64) -> Response {
    let mut res = status_only(StatusCode::TOO_MANY_REQUESTS);
    res.headers_mut()
        .insert(header::RETRY_AFTER, seconds.into());
    res
}

/// The clients' OTLP/HTTP requests (JSON, as the web app's exporters send them), forwarded to
/// the collector with its token. Only from users who want telemetry; others are told to stop
/// (403). Any account can turn it on, so only the web app's own data gets through
/// (`client_otlp`), within a byte budget.
async fn telemetry(
    state: &AppRef,
    limits: &Limits,
    caller: &Caller,
    signal: &str,
    headers: &HeaderMap,
    body: &[u8],
) -> Result<Response, ApiError> {
    let Some(signal) = Signal::parse(signal) else {
        return Err(ApiError::refused(StatusCode::NOT_FOUND, "not_found"));
    };
    let user = &caller.session.user;
    let Some(config) = &state.config.telemetry else {
        return Err(ApiError::refused(StatusCode::NOT_FOUND, "not_found"));
    };
    if !wants_telemetry(state, user) {
        return Err(ApiError::refused(StatusCode::FORBIDDEN, "telemetry_off"));
    }
    json_only(headers)?;
    let id = user.id.to_string();
    let now = tokio::time::Instant::now();
    // Retry-After: when the client may send again (the web app pauses all its tabs until then,
    // lib/telemetry-export.ts). Of the window that refused it.
    if !limits.telemetry_requests.take_at(&id, now, 1) {
        return Ok(retry_after(limits.telemetry_requests.retry_after(&id, now)));
    }
    let size = u64::try_from(body.len()).unwrap_or(u64::MAX);
    if !limits.telemetry_bytes.take_at(&id, now, size) {
        return Ok(retry_after(limits.telemetry_bytes.retry_after(&id, now)));
    }
    let Some(otlp) = client_otlp(signal, body, &id) else {
        return Err(bad_request());
    };
    let Some(collector) = &limits.collector else {
        return Ok(status_only(StatusCode::BAD_GATEWAY));
    };
    Ok(match forward(collector, config, signal, otlp).await {
        Ok(status) if (200..300).contains(&status) => no_content(),
        Ok(_) | Err(_) => status_only(StatusCode::BAD_GATEWAY),
    })
}

/// The client routes, with their limits.
///
/// # Errors
/// A route without a policy.
pub(super) fn add(api: Api) -> Result<Api, BuildError> {
    let limits = Arc::new(Limits {
        client_errors: RateLimiter::new(30, MINUTE),
        problem_reports: RateLimiter::new(10, MINUTE),
        telemetry_requests: RateLimiter::new(60, MINUTE),
        telemetry_bytes: RateLimiter::new(TELEMETRY_BYTES_PER_MINUTE, MINUTE),
        collector: Client::trusted()
            .inspect_err(|err| tracing::warn!(error = %err, "telemetry: no client"))
            .ok(),
    });
    let l2 = Arc::clone(&limits);
    let l3 = Arc::clone(&limits);
    api.route_with_limit(
        "POST /api/client-errors",
        16 * 1024,
        move |State(state): State<AppRef>,
              client: ClientInfo,
              headers: HeaderMap,
              RawBody(body): RawBody| async move {
            client_errors(&state, &limits, &client, &headers, &body).await
        },
    )?
    .route_with_limit(
        "POST /api/problem-reports",
        32 * 1024,
        move |client: ClientInfo, headers: HeaderMap, RawBody(body): RawBody| async move {
            problem_reports(&l2, &client, &headers, &body).await
        },
    )?
    .route_with_limit(
        "POST /api/telemetry/v1/:signal",
        512 * 1024,
        move |State(state): State<AppRef>,
              caller: Caller,
              OriginalUri(uri): OriginalUri,
              headers: HeaderMap,
              RawBody(body): RawBody| async move {
            // The parameter as Hono has it: axum's `Path` would refuse one that doesn't decode.
            let signal = hono_param(uri.path().rsplit('/').next().unwrap_or_default());
            telemetry(&state, &l3, &caller, &signal, &headers, &body).await
        },
    )
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn report_fields_follow_their_patterns() {
        assert!(plain("sync failed: 500", 200));
        assert!(!plain("", 200));
        assert!(!plain("Upper", 200));
        assert!(!plain(&"a".repeat(61), 60));
        let report = |screen: &str| ProblemReport {
            kind: "crash".into(),
            source: "crash".into(),
            place: "app".into(),
            message: "x".into(),
            stack: vec![],
            version: "1".into(),
            platform: "web".into(),
            screen: screen.into(),
            at: 0.0,
            uptime: 0.0,
        };
        assert!(report("/").valid());
        assert!(report("/settings/sharing").valid());
        assert!(!report("settings").valid());
        assert!(!report("/l/AbC").valid());
        for (platform, taken) in [("android", true), ("ios", true), ("watch", false)] {
            let told = ProblemReport {
                platform: platform.into(),
                ..report("/")
            };
            assert_eq!(told.valid(), taken, "{platform}");
        }
    }
}
