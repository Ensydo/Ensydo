//! Anonymous usage statistics (pYYOGHqD): routes/usage.ts and usage.ts' `recordUsage`. What a
//! device whose person said yes used, per day (the web app's lib/usage-stats.svelte.ts). Never
//! tied to anyone: no session is read, no IP address or user agent is kept. Off unless
//! `USAGE_STATS`.

use std::sync::Arc;
use std::time::Duration;

use axum::extract::State;
use axum::response::Response;
use http::{HeaderMap, StatusCode};
use jiff::civil::{Date, Time};
use jiff::tz::TimeZone;
use jiff::{SignedDuration, Timestamp};
use serde::Deserialize;
use serde_json::Value;

use super::schema::{self, objects};
use crate::error::ApiError;
use crate::http::{Api, AppRef, BuildError, ClientInfo, RawBody, media_type, no_content};
use crate::limits::RateLimiter;

/// `USAGE_EVENTS` (@ensydo/kernel protocol).
const USAGE_EVENTS: [&str; 5] = [
    "active",
    "calendar",
    "routine_created",
    "search_meaning",
    "list_shared",
];
/// A device sends once a day; a few more for retries and several devices behind one address.
const REPORTS_PER_HOUR: u64 = 30;
const DAY: SignedDuration = SignedDuration::from_hours(24);

/// `UsageReportSchema`'s fields: strict, nothing beyond the device's random ID, its platform
/// and the named events.
#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Report {
    device: String,
    platform: String,
    #[serde(deserialize_with = "objects")]
    days: Vec<ReportDay>,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct ReportDay {
    day: String,
    events: Vec<String>,
}

/// `recentDay`: `YYYY-MM-DD`, a real date, at most a week back and a day ahead at most (time
/// zones), its midnight in UTC against `now`.
fn recent_day(day: &str, now: Timestamp) -> Option<Date> {
    let bytes = day.as_bytes();
    let shaped = bytes.len() == 10
        && bytes.iter().enumerate().all(|(i, b)| {
            if i == 4 || i == 7 {
                *b == b'-'
            } else {
                b.is_ascii_digit()
            }
        });
    if !shaped {
        return None;
    }
    let part = |range: std::ops::Range<usize>| day.get(range)?.parse::<i16>().ok();
    let (y, m, d) = (part(0..4)?, part(5..7)?, part(8..10)?);
    let date = Date::new(y, i8::try_from(m).ok()?, i8::try_from(d).ok()?).ok()?;
    let at = TimeZone::UTC
        .to_timestamp(date.to_datetime(Time::midnight()))
        .ok()?;
    let after = now.checked_sub(DAY * 8).ok()?;
    let before = now.checked_add(DAY).ok()?;
    (at > after && at < before).then_some(date)
}

/// A checked report: the device, its platform, and each day's events.
type Checked = (uuid::Uuid, String, Vec<(Date, Vec<String>)>);

/// The report, or None where `UsageReportSchema` refuses it.
fn checked(body: &[u8], now: Timestamp) -> Option<Checked> {
    let value: Value = serde_json::from_slice(&crate::http::lenient_json(body)).ok()?;
    // `v.object`: serde would build a struct from an array too.
    value.is_object().then_some(())?;
    let report: Report = serde_json::from_value(value).ok()?;
    let device = schema::uuid(&report.device, "device").ok()?;
    if !matches!(
        report.platform.as_str(),
        "android" | "desktop" | "ios" | "web"
    ) {
        return None;
    }
    if report.days.is_empty() || report.days.len() > 8 {
        return None;
    }
    let mut days = Vec::with_capacity(report.days.len());
    for d in report.days {
        let date = recent_day(&d.day, now)?;
        if d.events.len() > USAGE_EVENTS.len()
            || d.events.iter().any(|e| !USAGE_EVENTS.contains(&e.as_str()))
        {
            return None;
        }
        days.push((date, d.events));
    }
    Some((device, report.platform, days))
}

/// POST /api/usage
async fn report(
    state: &AppRef,
    limits: &RateLimiter,
    client: &ClientInfo,
    headers: &HeaderMap,
    body: &[u8],
) -> Result<Response, ApiError> {
    if !state.config.usage_stats {
        return Err(ApiError::refused(StatusCode::NOT_FOUND, "usage_stats_off"));
    }
    if media_type(headers).as_deref() != Some("application/json") {
        return Err(ApiError::refused(
            StatusCode::UNSUPPORTED_MEDIA_TYPE,
            "unsupported_media_type",
        ));
    }
    if !limits.take(client.ip.as_deref().unwrap_or("unknown")) {
        return Ok(status_only(StatusCode::TOO_MANY_REQUESTS));
    }
    let Some((device, platform, days)) = checked(body, Timestamp::now()) else {
        return Err(ApiError::refused(StatusCode::BAD_REQUEST, "bad_request"));
    };
    // `recordUsage`: each day's events once; a day and event sent before stays as it was.
    let (mut day_col, mut event_col) = (Vec::new(), Vec::new());
    for (date, events) in days {
        let mut seen: Vec<&str> = Vec::new();
        for event in &events {
            if !seen.contains(&event.as_str()) {
                seen.push(event);
                day_col.push(date.to_string());
                event_col.push(event.clone());
            }
        }
    }
    if !day_col.is_empty() {
        let db = state.pool.get().await?;
        db.execute(
            "insert into usage_events (day, device, event, platform)
             select d::date, $2, e, $4 from unnest($1::text[], $3::text[]) as r(d, e)
             on conflict do nothing",
            &[&day_col, &device, &event_col, &platform],
        )
        .await?;
    }
    Ok(no_content())
}

/// An answer with only a status (Hono's `c.body(null, status)`).
pub(super) fn status_only(status: StatusCode) -> Response {
    let mut res = no_content();
    *res.status_mut() = status;
    res
}

/// The usage route, with its limit.
///
/// # Errors
/// A route without a policy.
pub(super) fn add(api: Api) -> Result<Api, BuildError> {
    let limits = Arc::new(RateLimiter::new(
        REPORTS_PER_HOUR,
        Duration::from_secs(60 * 60),
    ));
    api.route_with_limit(
        "POST /api/usage",
        8 * 1024,
        move |State(state): State<AppRef>,
              client: ClientInfo,
              headers: HeaderMap,
              RawBody(body): RawBody| async move {
            report(&state, &limits, &client, &headers, &body).await
        },
    )
}

#[cfg(test)]
mod tests {
    use super::*;

    fn at(text: &str) -> Timestamp {
        text.parse().unwrap()
    }

    #[test]
    fn days_are_real_and_recent() {
        let now = at("2026-12-14T05:00:00Z");
        assert!(recent_day("2026-12-14", now).is_some());
        assert!(recent_day("2026-12-15", now).is_some());
        assert!(recent_day("2026-12-07", now).is_some());
        // Midnight of the 6th is more than 8 days back; the 16th more than one ahead.
        assert!(recent_day("2026-12-06", now).is_none());
        assert!(recent_day("2026-12-16", now).is_none());
        assert!(recent_day("2026-02-31", at("2026-02-28T00:00:00Z")).is_none());
        assert!(recent_day("2026-1-14", now).is_none());
        assert!(recent_day("２026-12-14", now).is_none());
    }

    #[test]
    fn reports_are_strict() {
        let now = at("2026-12-14T05:00:00Z");
        let ok = r#"{"device":"0e8f6c1a-7a4b-4c1d-9e2f-0123456789ab","platform":"web","days":[{"day":"2026-12-14","events":["active","active"]}]}"#;
        for platform in ["web", "android", "desktop", "ios"] {
            let ok = ok.replace(r#""web""#, &format!(r#""{platform}""#));
            assert!(checked(ok.as_bytes(), now).is_some(), "{ok}");
        }
        for bad in [
            r#"{"device":"0e8f6c1a-7a4b-4c1d-9e2f-0123456789ab","platform":"web","days":[],"x":1}"#,
            r#"{"device":"0e8f6c1a-7a4b-4c1d-9e2f-0123456789ab","platform":"web","days":[]}"#,
            r#"{"device":"nope","platform":"web","days":[{"day":"2026-12-14","events":[]}]}"#,
            r#"{"device":"0e8f6c1a-7a4b-4c1d-9e2f-0123456789ab","platform":"windows","days":[{"day":"2026-12-14","events":[]}]}"#,
            r#"{"device":"0e8f6c1a-7a4b-4c1d-9e2f-0123456789ab","platform":"web","days":[{"day":"2026-12-14","events":["other"]}]}"#,
            r#"{"device":"0e8f6c1a-7a4b-4c1d-9e2f-0123456789ab","platform":"web","days":[{"day":"2026-12-14","events":[],"n":1}]}"#,
            "not json",
        ] {
            assert!(checked(bad.as_bytes(), now).is_none(), "{bad}");
        }
    }
}
