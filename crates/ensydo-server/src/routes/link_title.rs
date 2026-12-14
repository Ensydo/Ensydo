//! A page's title for a link typed on the web (link_title.rs), for users who switched it on:
//! routes/link-title.ts. The link comes in the body (never the URL, which access logs keep), only
//! the title goes back, nothing is stored or logged.

use std::sync::Arc;
use std::time::Duration;

use axum::Json;
use axum::extract::State;
use axum::response::{IntoResponse, Response};
use http::{HeaderMap, HeaderValue, StatusCode, header};
use serde::Deserialize;
use serde_json::json;

use super::schema::at_most;
use crate::error::ApiError;
use crate::fetch::Running;
use crate::http::{Api, AppRef, BuildError, Caller, JsonBody};
use crate::limits::RateLimiter;
use crate::link_title::{Code, Options, fetch_link_title};
use crate::outbound::Client;

/// Requests at once per user, and per hour (links typed or pasted, one request each).
const CONCURRENT: usize = 4;
const PER_HOUR: u64 = 300;

#[derive(Deserialize)]
struct TitleBody {
    url: String,
}

struct Limits {
    hourly: RateLimiter,
    running: Arc<Running>,
    /// `None` when the system's CA certificates can't be read: every fetch is unreachable.
    clients: Option<(Client, Client)>,
}

fn no_store(mut res: Response) -> Response {
    res.headers_mut()
        .insert(header::CACHE_CONTROL, HeaderValue::from_static("no-store"));
    res
}

/// The first 256 characters of the user's `Accept-Language` (one byte each, as Node reads it).
fn language(headers: &HeaderMap) -> Option<HeaderValue> {
    let raw = headers.get(header::ACCEPT_LANGUAGE)?.as_bytes();
    HeaderValue::from_bytes(raw.get(..256).unwrap_or(raw)).ok()
}

async fn title(
    limits: &Limits,
    caller: &Caller,
    headers: &HeaderMap,
    body: TitleBody,
) -> Result<Response, ApiError> {
    at_most(&body.url, 4096, "url")?;
    let user = caller.session.user.id.to_string();
    let run = limits.running.try_start(&user, CONCURRENT);
    let Some(_run) = run.filter(|_| limits.hourly.take(&user)) else {
        return Ok((
            StatusCode::TOO_MANY_REQUESTS,
            Json(json!({ "error": "rate_limited" })),
        )
            .into_response());
    };
    let result = match &limits.clients {
        None => Err(Code::Unreachable),
        Some((public, trusted)) => {
            let opts = Options {
                allow_hosts: &[],
                language: language(headers),
                timeout: None,
            };
            fetch_link_title(public, trusted, &body.url, &opts).await
        }
    };
    Ok(no_store(match result {
        Ok(title) => Json(json!({ "title": title })).into_response(),
        Err(code) => {
            // Not 5xx: clients take those for our server being down.
            let status = if matches!(code, Code::InvalidUrl | Code::Blocked) {
                StatusCode::BAD_REQUEST
            } else {
                StatusCode::UNPROCESSABLE_ENTITY
            };
            (status, Json(json!({ "error": code.as_str() }))).into_response()
        }
    }))
}

/// POST /api/link-title.
pub(super) fn add(api: Api) -> Result<Api, BuildError> {
    let clients = Client::public()
        .and_then(|public| Ok((public, Client::trusted()?)))
        .inspect_err(|err| tracing::warn!(error = %err, "link titles: no outbound client"))
        .ok();
    let limits = Arc::new(Limits {
        hourly: RateLimiter::new(PER_HOUR, Duration::from_secs(60 * 60)),
        running: Arc::default(),
        clients,
    });
    api.route_with_limit(
        "POST /api/link-title",
        8 * 1024,
        move |_: State<AppRef>,
              caller: Caller,
              headers: HeaderMap,
              JsonBody(body): JsonBody<TitleBody>| async move {
            title(&limits, &caller, &headers, body).await
        },
    )
}
