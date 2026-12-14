//! External calendars, fetched for the clients (calendar.rs): routes/calendar.ts. Passed
//! through, never stored or logged.

use std::sync::Arc;
use std::time::Duration;

use axum::Json;
use axum::extract::State;
use axum::response::{IntoResponse, Response};
use http::{HeaderValue, StatusCode, header};
use serde::Deserialize;
use serde_json::json;

use super::schema::{at_most, present};
use crate::calendar::{CalendarError, Clients, Code, Failure, Options, fetch_calendar};
use crate::error::ApiError;
use crate::fetch::Running;
use crate::http::{Api, AppRef, BuildError, Caller, JsonBody};
use crate::limits::RateLimiter;

/// Requests at once per user, and per hour (room for Refresh and many tabs: a calendar is due
/// every 1–2 h).
const CONCURRENT: usize = 4;
const PER_HOUR: u64 = 600;

/// `FetchSchema`
#[derive(Deserialize)]
struct FetchBody {
    url: String,
    #[serde(default, deserialize_with = "present")]
    etag: Option<String>,
    #[serde(default, deserialize_with = "present", rename = "lastModified")]
    last_modified: Option<String>,
}

struct Limits {
    hourly: RateLimiter,
    running: Arc<Running>,
    /// `None` when the system's CA certificates can't be read: every fetch is unreachable.
    clients: Option<Clients>,
}

fn rate_limited(retry_after: u64) -> Response {
    let mut res = (
        StatusCode::TOO_MANY_REQUESTS,
        Json(json!({ "error": "rate_limited" })),
    )
        .into_response();
    res.headers_mut()
        .insert(header::RETRY_AFTER, HeaderValue::from(retry_after));
    res
}

async fn fetch(
    state: &AppRef,
    limits: &Limits,
    caller: &Caller,
    body: FetchBody,
) -> Result<Response, ApiError> {
    at_most(&body.url, 4096, "url")?;
    if let Some(etag) = &body.etag {
        at_most(etag, 512, "etag")?;
    }
    if let Some(since) = &body.last_modified {
        at_most(since, 128, "lastModified")?;
    }
    let user = caller.session.user.id.to_string();
    let Some(_run) = limits.running.try_start(&user, CONCURRENT) else {
        return Ok(rate_limited(5));
    };
    if !limits.hourly.take(&user) {
        return Ok(rate_limited(
            limits
                .hourly
                .retry_after(&user, tokio::time::Instant::now()),
        ));
    }
    let result = match &limits.clients {
        None => Err(Failure::from(Code::Unreachable)),
        Some(clients) => {
            let opts = Options {
                etag: body.etag.as_deref(),
                last_modified: body.last_modified.as_deref(),
                allow_hosts: &state.config.calendar_allow_hosts,
                timeout: None,
            };
            fetch_calendar(clients, &body.url, &opts).await
        }
    };
    match result {
        Ok(calendar) => Ok(Json(calendar).into_response()),
        Err(Failure::Calendar(CalendarError {
            code,
            upstream_status,
        })) => {
            // Not 5xx: clients take those for our server being down.
            let status = if matches!(code, Code::InvalidUrl | Code::Blocked) {
                StatusCode::BAD_REQUEST
            } else {
                StatusCode::UNPROCESSABLE_ENTITY
            };
            let error = json!({ "error": code.as_str(), "upstreamStatus": upstream_status });
            Ok((status, Json(error)).into_response())
        }
        Err(Failure::Thrown) => Err(ApiError::Internal(
            "calendar fetch: a link or header Node refuses".to_owned(),
        )),
    }
}

/// POST /api/calendar/fetch.
pub(super) fn add(api: Api) -> Result<Api, BuildError> {
    let clients = Clients::new()
        .inspect_err(|err| tracing::warn!(error = %err, "calendar fetch: no outbound client"))
        .ok();
    let limits = Arc::new(Limits {
        hourly: RateLimiter::new(PER_HOUR, Duration::from_secs(60 * 60)),
        running: Arc::default(),
        clients,
    });
    api.route_with_limit(
        "POST /api/calendar/fetch",
        16 * 1024,
        move |State(state): State<AppRef>, caller: Caller, JsonBody(body): JsonBody<FetchBody>| async move {
            fetch(&state, &limits, &caller, body).await
        },
    )
}
