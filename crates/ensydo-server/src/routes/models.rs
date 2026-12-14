//! routes/models.ts: search by meaning's model from the private downloads bucket
//! (DOWNLOADS_S3_*, under `models/`). `/api/models/<sha256>.gz` redirects to a signed link valid
//! for [`MODEL_LINK_SECONDS`]; `?via=server` streams the file through this server instead, for a
//! device that can't reach the bucket. No account needed: apps in local mode use it too. 404 when
//! the server has no downloads bucket.

use std::time::Duration;

use axum::body::Body;
use axum::extract::{OriginalUri, State};
use axum::response::{IntoResponse, Response};
use http::{HeaderValue, StatusCode, Uri, header};

use super::params::hono_param;
use crate::error::{ApiError, error_json};
use crate::http::{Api, AppRef, BuildError, ClientInfo};
use crate::limits::SharedLimiter;

/// How long a signed link to a model file works: the app follows it at once (a redirect). It
/// can be used again within that time, so the limits count links, not downloads.
pub const MODEL_LINK_SECONDS: u64 = 60;

/// Signed links per address and day: one per file, again after a browser drops its cache or
/// for a new model. Generous, as many phones share one IPv4 address behind their carrier's NAT.
pub const MODEL_LINKS_PER_DAY: i32 = 200;

/// Downloads through this server (`?via=server`) per address and day: each keeps the instance
/// busy for as long as it takes.
pub const MODEL_STREAMS_PER_DAY: i32 = 12;

const DAY_MS: i64 = 24 * 60 * 60_000;

/// Where the model files are in the downloads bucket: `models/<sha256>.gz`.
const MODEL_PREFIX: &str = "models/";

/// Hono's pattern `{[0-9a-f]{64}\.gz}`, on the path segment as Hono decodes it.
fn model_file(segment: &str) -> bool {
    segment.strip_suffix(".gz").is_some_and(|hash| {
        hash.len() == 64 && hash.bytes().all(|b| matches!(b, b'0'..=b'9' | b'a'..=b'f'))
    })
}

/// `c.req.query('via') === 'server'`: the first `via`, decoded.
fn via_server(uri: &Uri) -> bool {
    uri.query().is_some_and(|q| {
        url::form_urlencoded::parse(q.as_bytes())
            .find(|(name, _)| name == "via")
            .is_some_and(|(_, value)| value == "server")
    })
}

fn too_many() -> Response {
    error_json(StatusCode::TOO_MANY_REQUESTS, "too_many_requests")
}

async fn model(state: &AppRef, uri: &Uri, ip: Option<String>) -> Result<Response, ApiError> {
    let file = hono_param(uri.path().rsplit('/').next().unwrap_or_default());
    // Any other name is no route at all: the served app's JSON 404 (static.ts).
    if !model_file(&file) {
        return Ok(error_json(StatusCode::NOT_FOUND, "not_found"));
    }
    let Some(bucket) = &state.downloads else {
        return Ok(error_json(StatusCode::NOT_FOUND, "not_found"));
    };
    // Requests without a known address share one count rather than none.
    let ip = ip.unwrap_or_else(|| "unknown".to_owned());
    let key = format!("{MODEL_PREFIX}{file}");
    let limiter = |name, max| SharedLimiter::new(state.counter.clone(), name, max, DAY_MS);
    if !via_server(uri) {
        if !limiter("model-links", MODEL_LINKS_PER_DAY)
            .take(&ip, 1)
            .await?
        {
            return Ok(too_many());
        }
        let link = bucket.presign_get(&key, Duration::from_secs(MODEL_LINK_SECONDS));
        let location = HeaderValue::from_str(link.as_str())
            .map_err(|e| ApiError::Internal(format!("models: {e}")))?;
        return Ok((StatusCode::FOUND, [(header::LOCATION, location)]).into_response());
    }
    if !limiter("model-streams", MODEL_STREAMS_PER_DAY)
        .take(&ip, 1)
        .await?
    {
        return Ok(too_many());
    }
    let Some(stored) = bucket.get(&key).await? else {
        return Ok(error_json(StatusCode::NOT_FOUND, "not_found"));
    };
    let mut res = Response::new(Body::new(stored.stream));
    let headers = res.headers_mut();
    headers.insert(
        header::CONTENT_TYPE,
        HeaderValue::from_static("application/gzip"),
    );
    // The bucket always says; without it the body ends when the stream does.
    if stored.size > 0 {
        headers.insert(header::CONTENT_LENGTH, HeaderValue::from(stored.size));
    }
    Ok(res)
}

pub(super) fn add(api: Api) -> Result<Api, BuildError> {
    api.route(
        "GET /api/models/:file{[0-9a-f]{64}\\.gz}",
        |State(state): State<AppRef>, client: ClientInfo, OriginalUri(uri): OriginalUri| async move {
            model(&state, &uri, client.ip).await
        },
    )
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_model_file_names_match() {
        let hash = "a".repeat(64);
        assert!(model_file(&format!("{hash}.gz")));
        assert!(model_file(&format!("{}.gz", "0123456789abcdef".repeat(4))));
        assert!(!model_file(&format!("{}.gz", "A".repeat(64))));
        assert!(!model_file(&format!("{}.gz", "a".repeat(63))));
        assert!(!model_file(&format!("{hash}.gzip")));
        assert!(!model_file("notes.txt"));
        assert!(!model_file(""));
    }

    #[test]
    fn via_server_is_the_decoded_first_via() {
        let uri = |s: &str| s.parse::<Uri>().unwrap();
        assert!(via_server(&uri("/m?via=server")));
        assert!(via_server(&uri("/m?x=1&via=%73erver")));
        assert!(!via_server(&uri("/m?via=bucket&via=server")));
        assert!(!via_server(&uri("/m?via=Server")));
        assert!(!via_server(&uri("/m")));
    }
}
