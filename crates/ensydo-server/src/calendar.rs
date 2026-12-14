//! Fetching external calendars for browsers, which can't fetch them themselves (calendar hosts
//! send no CORS headers): calendar.ts. The calendar passes through unencrypted: it's never
//! stored, and neither its URL nor its content is logged or put in traces. Errors carry a code
//! only.

use std::time::Duration;

use base64ct::{Base64, Encoding};
use http::{HeaderValue, Method, Request, StatusCode, header};
use http_body_util::BodyExt;
use serde::Serialize;
use tokio::time::{Instant, timeout_at};
use url::{Position, Url};

use crate::config::js;
use crate::fetch::{Decoder, latin1};
use crate::outbound::{self, Client, OutboundError};

/// Largest calendar we pass on (after decompression): `MAX_CALENDAR_BYTES`.
pub const MAX_CALENDAR_BYTES: usize = 10 * 1024 * 1024;
const TIMEOUT: Duration = Duration::from_secs(20);
const MAX_REDIRECTS: usize = 5;

/// `CalendarFetchError`
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Code {
    /// Not an http(s) URL.
    InvalidUrl,
    /// The server's own network.
    Blocked,
    /// Connecting or reading failed.
    Unreachable,
    /// The deadline passed.
    Timeout,
    /// Over the size limit.
    TooLarge,
    /// More than five redirects.
    TooManyRedirects,
    /// The host's answer isn't one to pass on.
    Upstream,
    /// The answer is no calendar.
    NotCalendar,
}

impl Code {
    /// The code the clients see.
    #[must_use]
    pub const fn as_str(self) -> &'static str {
        match self {
            Self::InvalidUrl => "invalid_url",
            Self::Blocked => "blocked",
            Self::Unreachable => "unreachable",
            Self::Timeout => "timeout",
            Self::TooLarge => "too_large",
            Self::TooManyRedirects => "too_many_redirects",
            Self::Upstream => "upstream",
            Self::NotCalendar => "not_calendar",
        }
    }
}

/// Why a calendar couldn't be fetched: `CalendarError`.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct CalendarError {
    /// What went wrong.
    pub code: Code,
    /// The calendar host's status, for `upstream`.
    pub upstream_status: Option<u16>,
}

impl From<Code> for CalendarError {
    fn from(code: Code) -> Self {
        Self {
            code,
            upstream_status: None,
        }
    }
}

fn upstream(status: StatusCode) -> CalendarError {
    CalendarError {
        code: Code::Upstream,
        upstream_status: Some(status.as_u16()),
    }
}

/// What goes back: `CalendarResponse` (absent headers leave their key out, as `undefined` does
/// in JSON).
#[derive(Debug, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct CalendarResponse {
    /// 200, or 304 when the client's copy is current.
    pub status: u16,
    /// The calendar (empty with a 304).
    pub body: String,
    /// The answer's ETag.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub etag: Option<String>,
    /// The answer's Last-Modified.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub last_modified: Option<String>,
}

/// `CalendarFetchOptions`
#[derive(Debug, Default, Clone)]
pub struct Options<'a> {
    /// The client's ETag, for a 304.
    pub etag: Option<&'a str>,
    /// The client's Last-Modified, for a 304.
    pub last_modified: Option<&'a str>,
    /// Host names allowed even when they resolve to a private address (lower case).
    pub allow_hosts: &'a [String],
    /// Instead of 20 s (tests).
    pub timeout: Option<Duration>,
}

/// The clients a fetch goes through: user-given hosts, and the hosts the operator allowed.
#[derive(Debug, Clone)]
pub struct Clients {
    /// For hosts users give.
    pub public: Client,
    /// For the hosts in `CALENDAR_ALLOW_HOSTS`.
    pub trusted: Client,
}

impl Clients {
    /// # Errors
    /// The system's CA certificates can't be read.
    pub fn new() -> Result<Self, OutboundError> {
        Ok(Self {
            public: Client::public()?,
            trusted: Client::trusted()?,
        })
    }
}

/// `/^webcals?:\/\//i`: the length of the prefix, if there is one.
fn webcal_prefix(raw: &str) -> Option<usize> {
    let starts = |prefix: &[u8]| {
        raw.as_bytes()
            .get(..prefix.len())
            .is_some_and(|b| b.eq_ignore_ascii_case(prefix))
    };
    if starts(b"webcals://") {
        Some(10)
    } else if starts(b"webcal://") {
        Some(9)
    } else {
        None
    }
}

/// A calendar link as the user pasted it: webcal(s):// means https (`calendarUrl`).
///
/// # Errors
/// Not an http(s) URL.
pub fn calendar_url(raw: &str) -> Result<Url, CalendarError> {
    let trimmed = js::trim(raw);
    let replaced = match webcal_prefix(trimmed) {
        Some(n) => format!("https://{}", trimmed.get(n..).unwrap_or_default()),
        None => trimmed.to_owned(),
    };
    let url = Url::parse(&replaced).map_err(|_| Code::InvalidUrl)?;
    if url.scheme() != "https" && url.scheme() != "http" {
        return Err(Code::InvalidUrl.into());
    }
    Ok(url)
}

/// Whether `body` is an iCalendar file, by the clients' own rule (`isCalendar`): a line that
/// begins `BEGIN:VCALENDAR` (any case), after a byte order mark if any. Lines start after `\n`,
/// `\r`, U+2028 and U+2029, as `^` does with JS's `m` flag.
#[must_use]
pub fn is_calendar(body: &str) -> bool {
    const START: &str = "BEGIN:VCALENDAR";
    let body = body.strip_prefix('\u{feff}').unwrap_or(body);
    let at = |i: usize| {
        body.get(i..i + START.len())
            .is_some_and(|s| s.eq_ignore_ascii_case(START))
    };
    at(0)
        || body.char_indices().any(|(i, c)| {
            matches!(c, '\n' | '\r' | '\u{2028}' | '\u{2029}') && at(i + c.len_utf8())
        })
}

/// Why a fetch failed, as a code: the error's own text can name the host.
fn code_of(err: &OutboundError) -> Code {
    match err {
        OutboundError::Blocked => Code::Blocked,
        OutboundError::Timeout => Code::Timeout,
        OutboundError::TooLarge => Code::TooLarge,
        OutboundError::Roots(_) | OutboundError::Failed(_) => Code::Unreachable,
    }
}

/// An answer's header, as Node gives it: the first, in latin1.
fn header_of(headers: &http::HeaderMap, name: header::HeaderName) -> Option<String> {
    headers.get(name).map(latin1)
}

/// Why a fetch failed: a code for the client, or what calendar.ts doesn't catch (a 500): a
/// link whose credentials `decodeURIComponent` refuses, or an ETag Node won't put in a header.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Failure {
    /// A code for the client.
    Calendar(CalendarError),
    /// What calendar.ts lets through as a 500.
    Thrown,
}

impl From<Code> for Failure {
    fn from(code: Code) -> Self {
        Self::Calendar(code.into())
    }
}

impl From<CalendarError> for Failure {
    fn from(err: CalendarError) -> Self {
        Self::Calendar(err)
    }
}

/// Fetches a calendar, following redirects (`fetchCalendar`).
///
/// # Errors
/// A code for the client, or a failure calendar.ts doesn't catch.
pub async fn fetch_calendar(
    clients: &Clients,
    raw: &str,
    opts: &Options<'_>,
) -> Result<CalendarResponse, Failure> {
    let mut url = calendar_url(raw)?;
    let deadline = Instant::now() + opts.timeout.unwrap_or(TIMEOUT);
    for _hop in 0..=MAX_REDIRECTS {
        let (client, req) = request(clients, &url, opts)?;
        let res = client
            .send(req, deadline)
            .await
            .map_err(|err| Failure::from(code_of(&err)))?;
        let status = res.status();
        if status.is_redirection() && status != StatusCode::NOT_MODIFIED {
            let location = header_of(res.headers(), header::LOCATION).ok_or(upstream(status))?;
            url = url
                .join(&location)
                .ok()
                .and_then(|next| calendar_url(next.as_str()).ok())
                .ok_or(upstream(status))?;
            continue;
        }
        let etag = header_of(res.headers(), header::ETAG);
        let last_modified = header_of(res.headers(), header::LAST_MODIFIED);
        if status == StatusCode::NOT_MODIFIED {
            return Ok(CalendarResponse {
                status: 304,
                body: String::new(),
                etag,
                last_modified,
            });
        }
        if status != StatusCode::OK {
            return Err(upstream(status).into());
        }
        let body = read_body(res, deadline).await?;
        // Only a calendar goes back: anything else would make this a proxy for any page on the web.
        if !is_calendar(&body) {
            return Err(Code::NotCalendar.into());
        }
        return Ok(CalendarResponse {
            status: 200,
            body,
            etag,
            last_modified,
        });
    }
    Err(Code::TooManyRedirects.into())
}

/// One GET (`request`): the client it goes through and the request.
fn request<'a>(
    clients: &'a Clients,
    url: &Url,
    opts: &Options<'_>,
) -> Result<(&'a Client, Request<outbound::Body>), Failure> {
    let host = outbound::host_of(url).to_lowercase();
    let allowed = opts.allow_hosts.iter().any(|h| h.to_lowercase() == host);
    // An address in the URL skips the lookup, so it's checked here.
    if !allowed && outbound::blocked_literal(url) {
        return Err(Code::Blocked.into());
    }
    let mut req = Request::builder()
        .method(Method::GET)
        .header(header::ACCEPT, "text/calendar, */*;q=0.5")
        .header(header::ACCEPT_ENCODING, "gzip, deflate, br")
        .header(
            header::USER_AGENT,
            "ensydo-calendar/1 (+https://ensydo.com)",
        );
    // Node refuses to write a header with other characters, and the request fails before it goes.
    let value =
        |text: &str| HeaderValue::from_bytes(&latin1_bytes(text)).map_err(|_| Failure::Thrown);
    if let Some(etag) = opts.etag.filter(|e| !e.is_empty()) {
        req = req.header(header::IF_NONE_MATCH, value(etag)?);
    }
    if let Some(since) = opts.last_modified.filter(|e| !e.is_empty()) {
        req = req.header(header::IF_MODIFIED_SINCE, value(since)?);
    }
    // Credentials in the link (https://user:pass@host/…) become Basic auth.
    if !url.username().is_empty() || url.password().is_some_and(|p| !p.is_empty()) {
        let user = js::decode_uri_component(url.username()).ok_or(Failure::Thrown)?;
        let pass =
            js::decode_uri_component(url.password().unwrap_or_default()).ok_or(Failure::Thrown)?;
        let basic = format!(
            "Basic {}",
            Base64::encode_string(format!("{user}:{pass}").as_bytes())
        );
        req = req.header(header::AUTHORIZATION, basic);
    }
    // Without the credentials and the fragment, which never go in a request line.
    let uri = http::Uri::try_from(target(url)).map_err(|_| Code::Unreachable)?;
    let req = req
        .uri(uri)
        .body(outbound::Body::empty())
        .map_err(|_| Code::Unreachable)?;
    let client = if allowed {
        &clients.trusted
    } else {
        &clients.public
    };
    Ok((client, req))
}

/// A URL as a request goes to it: scheme, host, port, path and query.
fn target(url: &Url) -> String {
    let mut out = format!("{}://", url.scheme());
    out.push_str(&url[Position::BeforeHost..Position::AfterQuery]);
    out
}

/// A JS string as Node writes it into a header: one byte per character (latin1); a character
/// past U+00FF becomes a NUL, which no header takes.
fn latin1_bytes(value: &str) -> Vec<u8> {
    value
        .chars()
        .map(|c| u8::try_from(u32::from(c)).unwrap_or(0))
        .collect()
}

/// The body as UTF-8 text, at most [`MAX_CALENDAR_BYTES`] after decompression (`readBody`).
async fn read_body(
    res: http::Response<axum::body::Body>,
    deadline: Instant,
) -> Result<String, Code> {
    let length = header_of(res.headers(), header::CONTENT_LENGTH)
        .and_then(|l| js::trim(&l).parse::<f64>().ok());
    #[expect(clippy::cast_precision_loss, reason = "10 MiB is exact in an f64")]
    if length.is_some_and(|l| l > MAX_CALENDAR_BYTES as f64) {
        return Err(Code::TooLarge);
    }
    let mut decoder = Decoder::new(res.headers(), MAX_CALENDAR_BYTES + 1);
    let mut body = res.into_body();
    loop {
        match timeout_at(deadline, body.frame()).await {
            Err(_) => return Err(Code::Timeout),
            Ok(None) => break,
            Ok(Some(Err(_))) => return Err(Code::Unreachable),
            Ok(Some(Ok(frame))) => {
                if let Some(data) = frame.data_ref() {
                    decoder.push(data).map_err(|_| Code::Unreachable)?;
                    if decoder.full() {
                        return Err(Code::TooLarge);
                    }
                }
            }
        }
    }
    decoder.finish().map_err(|_| Code::Unreachable)?;
    Ok(String::from_utf8_lossy(&decoder.into_bytes()).into_owned())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn webcal_links_are_https() {
        let url = |raw| calendar_url(raw).map(|u| u.to_string());
        assert_eq!(
            url("  webcal://example.com/a.ics ").unwrap(),
            "https://example.com/a.ics"
        );
        assert_eq!(
            url("WEBCALS://example.com/a.ics").unwrap(),
            "https://example.com/a.ics"
        );
        assert_eq!(url("http://example.com/a").unwrap(), "http://example.com/a");
        for bad in ["ftp://example.com/", "not a url", "", "webcal:/example.com"] {
            assert_eq!(
                calendar_url(bad).unwrap_err().code,
                Code::InvalidUrl,
                "{bad}"
            );
        }
    }

    #[test]
    fn a_calendar_is_a_line_beginning_begin_vcalendar() {
        assert!(is_calendar("BEGIN:VCALENDAR\r\n"));
        assert!(is_calendar("\u{feff}begin:vcalendar"));
        assert!(is_calendar("\u{feff}Warning: x\r\nBEGIN:VCALENDAR"));
        assert!(is_calendar("x\u{2028}BEGIN:VCALENDAR"));
        assert!(!is_calendar("{\"a\":\"json\"}"));
        assert!(!is_calendar(" BEGIN:VCALENDAR"));
        assert!(!is_calendar("x\u{85}BEGIN:VCALENDAR"));
    }

    #[test]
    fn credentials_decode_as_decode_uri_component_does() {
        use js::decode_uri_component;
        assert_eq!(decode_uri_component("s%40cret").as_deref(), Some("s@cret"));
        assert_eq!(decode_uri_component("%C3%A4").as_deref(), Some("ä"));
        assert_eq!(decode_uri_component("%zz"), None);
        assert_eq!(decode_uri_component("%E0"), None);
        assert_eq!(decode_uri_component("50%"), None);
    }

    #[test]
    fn requests_go_without_credentials_or_fragment() {
        let url = Url::parse("https://ann:pw@example.com:8443/a/b.ics?x=1#frag").unwrap();
        assert_eq!(target(&url), "https://example.com:8443/a/b.ics?x=1");
    }
}
