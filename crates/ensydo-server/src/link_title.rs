//! A web page's title, for a link typed into a task on the web (u16iJLeB): link-title.ts.
//! Browsers can't read other sites' pages (CORS), so the app asks the server, only when the user
//! switched it on in Settings. The server reads the start of the page and answers with its title
//! alone; neither the link nor the page is stored, logged or put in traces. Errors carry a code
//! only. Like calendar links (calendar.rs) it never reaches the server's own network.

use std::sync::LazyLock;
use std::time::Duration;

use ensydo_kernel::page_title::page_title;
use fancy_regex::Regex;
use http::{HeaderValue, Method, Request, StatusCode, header};
use http_body_util::BodyExt;
use tokio::time::{Instant, timeout_at};
use url::{Position, Url};

use crate::config::js;
use crate::fetch::{Decoder, latin1};
use crate::outbound::{self, Client, OutboundError};

/// How much of a page is read at most: the title is in its head (`MAX_PAGE_BYTES`).
pub const MAX_PAGE_BYTES: usize = 512 * 1024;
const TIMEOUT: Duration = Duration::from_secs(8);
const MAX_REDIRECTS: usize = 5;

/// `LinkTitleError`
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
    /// More than five redirects.
    TooManyRedirects,
    /// The host's answer isn't one to pass on.
    Upstream,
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
            Self::TooManyRedirects => "too_many_redirects",
            Self::Upstream => "upstream",
        }
    }
}

/// `LinkTitleOptions`
#[derive(Debug, Default, Clone)]
pub struct Options<'a> {
    /// Host names allowed even when they resolve to a private address (tests).
    pub allow_hosts: &'a [String],
    /// The user's languages, for the page's (their Accept-Language).
    pub language: Option<HeaderValue>,
    /// Instead of 8 s (tests).
    pub timeout: Option<Duration>,
}

/// `pageUrl`: an http(s) URL, without credentials (a title isn't worth someone's password) or
/// fragment.
fn page_url(raw: &str) -> Result<Url, Code> {
    let mut url = Url::parse(js::trim(raw)).map_err(|_| Code::InvalidUrl)?;
    if url.scheme() != "https" && url.scheme() != "http" {
        return Err(Code::InvalidUrl);
    }
    // http(s) URLs always have a host, so these can't fail.
    let _ = url.set_username("");
    let _ = url.set_password(None);
    url.set_fragment(None);
    Ok(url)
}

/// Why a request failed, as a code: the error's own text can name the host.
fn code_of(err: &OutboundError) -> Code {
    match err {
        OutboundError::Blocked => Code::Blocked,
        OutboundError::Timeout => Code::Timeout,
        OutboundError::TooLarge | OutboundError::Roots(_) | OutboundError::Failed(_) => {
            Code::Unreachable
        }
    }
}

/// The page's title, or `None` when it has none (or isn't a web page): `fetchLinkTitle`.
///
/// # Errors
/// Why the page couldn't be read.
pub async fn fetch_link_title(
    public: &Client,
    trusted: &Client,
    raw: &str,
    opts: &Options<'_>,
) -> Result<Option<String>, Code> {
    let mut url = page_url(raw)?;
    let deadline = Instant::now() + opts.timeout.unwrap_or(TIMEOUT);
    for _hop in 0..=MAX_REDIRECTS {
        let host = outbound::host_of(&url).to_lowercase();
        let allowed = opts.allow_hosts.iter().any(|h| h.to_lowercase() == host);
        // An address in the URL skips the lookup, so it's checked here.
        if !allowed && outbound::blocked_literal(&url) {
            return Err(Code::Blocked);
        }
        let client = if allowed { trusted } else { public };
        let res = client
            .send(request(&url, opts)?, deadline)
            .await
            .map_err(|err| code_of(&err))?;
        let status = res.status();
        if status.is_redirection() {
            let location = res
                .headers()
                .get(header::LOCATION)
                .map(latin1)
                .ok_or(Code::Upstream)?;
            // Checked again like the first: scheme here, address at connection time.
            url = url
                .join(&location)
                .ok()
                .and_then(|next| page_url(next.as_str()).ok())
                .ok_or(Code::Upstream)?;
            continue;
        }
        if status != StatusCode::OK {
            return Err(Code::Upstream);
        }
        let kind = res
            .headers()
            .get(header::CONTENT_TYPE)
            .map(latin1)
            .unwrap_or_default()
            .to_lowercase();
        if !kind.is_empty() && !kind.contains("html") {
            return Ok(None);
        }
        let head = read_head(res, deadline).await?;
        return Ok(page_title(&decode(&head, charset_of(&kind).as_deref())));
    }
    Err(Code::TooManyRedirects)
}

/// One GET (`request`).
fn request(url: &Url, opts: &Options<'_>) -> Result<Request<outbound::Body>, Code> {
    let mut req = Request::builder()
        .method(Method::GET)
        .header(
            header::ACCEPT,
            "text/html, application/xhtml+xml;q=0.9, */*;q=0.1",
        )
        .header(header::ACCEPT_ENCODING, "gzip, deflate, br")
        .header(
            header::USER_AGENT,
            "Mozilla/5.0 (compatible; ensydo-link-title/1; +https://ensydo.com)",
        );
    if let Some(language) = opts.language.as_ref().filter(|l| !l.is_empty()) {
        req = req.header(header::ACCEPT_LANGUAGE, language);
    }
    let mut target = format!("{}://", url.scheme());
    target.push_str(&url[Position::BeforeHost..Position::AfterQuery]);
    let uri = http::Uri::try_from(target).map_err(|_| Code::Unreachable)?;
    req.uri(uri)
        .body(outbound::Body::empty())
        .map_err(|_| Code::Unreachable)
}

/// Whether `bytes` from `from` on hold `</head>` (`/<\/head\s*>/i`).
fn head_ends(bytes: &[u8], from: usize) -> bool {
    let rest = bytes.get(from..).unwrap_or_default();
    rest.windows(6).enumerate().any(|(i, w)| {
        w.eq_ignore_ascii_case(b"</head")
            && rest
                .get(i + 6..)
                .unwrap_or_default()
                .iter()
                .find(|&&b| !is_space(b))
                == Some(&b'>')
    })
}

/// JS's `\s` among the latin1 characters.
const fn is_space(b: u8) -> bool {
    matches!(b, b'\t' | b'\n' | 0x0b | 0x0c | b'\r' | b' ' | 0xa0)
}

/// The page's start: up to its `</head>` or [`MAX_PAGE_BYTES`], whichever comes first
/// (`readHead`). What came before a broken stream may hold the title.
async fn read_head(
    res: http::Response<axum::body::Body>,
    deadline: Instant,
) -> Result<Vec<u8>, Code> {
    let partial = |decoder: Decoder| {
        if decoder.bytes().is_empty() {
            Err(Code::Unreachable)
        } else {
            Ok(decoder.into_bytes())
        }
    };
    let mut decoder = Decoder::new(res.headers(), MAX_PAGE_BYTES);
    let mut body = res.into_body();
    loop {
        match timeout_at(deadline, body.frame()).await {
            Err(_) => return Err(Code::Timeout),
            Ok(None) => {
                return match decoder.finish() {
                    Ok(()) => Ok(decoder.into_bytes()),
                    Err(_) => partial(decoder),
                };
            }
            Ok(Some(Err(_))) => return partial(decoder),
            Ok(Some(Ok(frame))) => {
                let Some(data) = frame.data_ref() else {
                    continue;
                };
                // A `</head>` cut by the chunk's start is found too.
                let from = decoder.bytes().len().saturating_sub(64);
                if decoder.push(data).is_err() {
                    return partial(decoder);
                }
                // Enough read: the rest of the page doesn't matter.
                if decoder.full() || head_ends(decoder.bytes(), from) {
                    return Ok(decoder.into_bytes());
                }
            }
        }
    }
}

/// `[\w-]+` and `\s` in JS, among the latin1 characters.
const WORD: &str = "[A-Za-z0-9_-]+";
const SPACE: &str = r"[\t\n\x0B\x0C\r \xA0]";

static HEADER_CHARSET: LazyLock<Regex> =
    LazyLock::new(|| regex(&format!(r#"(?i)charset{SPACE}*={SPACE}*"?({WORD})"#)));
static META_CHARSET: LazyLock<Regex> = LazyLock::new(|| {
    regex(&format!(
        r#"(?i)<meta[^>]+charset{SPACE}*={SPACE}*["']?({WORD})"#
    ))
});
static META_CONTENT: LazyLock<Regex> = LazyLock::new(|| {
    regex(&format!(
        r#"(?i)<meta[^>]+content{SPACE}*={SPACE}*["'][^"']*charset=({WORD})"#
    ))
});

#[expect(
    clippy::expect_used,
    reason = "the patterns are constants, checked by the tests"
)]
fn regex(pattern: &str) -> Regex {
    Regex::new(pattern).expect("a valid pattern")
}

fn first_group(re: &Regex, text: &str) -> Option<String> {
    re.captures(text)
        .ok()
        .flatten()
        .and_then(|c| c.get(1))
        .map(|m| m.as_str().to_owned())
}

/// `charsetOf`: the `charset` in a content type.
fn charset_of(content_type: &str) -> Option<String> {
    first_group(&HEADER_CHARSET, content_type)
}

/// The bytes as text: in the header's charset, else the page's `<meta charset>`, else UTF-8
/// (`decode`). A label `TextDecoder` doesn't take is skipped.
#[must_use]
pub fn decode(bytes: &[u8], header_charset: Option<&str>) -> String {
    let sniffed: String = bytes
        .get(..4096)
        .unwrap_or(bytes)
        .iter()
        .map(|&b| char::from(b))
        .collect();
    let meta =
        first_group(&META_CHARSET, &sniffed).or_else(|| first_group(&META_CONTENT, &sniffed));
    for label in [header_charset, meta.as_deref()].into_iter().flatten() {
        // `new TextDecoder('replacement')` throws, as it does for unknown labels.
        let Some(encoding) = encoding_rs::Encoding::for_label(label.as_bytes())
            .filter(|e| *e != encoding_rs::REPLACEMENT)
        else {
            continue;
        };
        return encoding.decode_with_bom_removal(bytes).0.into_owned();
    }
    encoding_rs::UTF_8
        .decode_with_bom_removal(bytes)
        .0
        .into_owned()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn decodes_in_the_page_s_charset_else_utf8() {
        assert!(decode(b"<title>\xfc</title>", Some("latin1")).contains('ü'));
        assert!(decode(b"<title>\xfc</title>", Some("no-such-charset")).contains('\u{fffd}'));
        assert!(decode(b"<title>\xfc</title>", Some("replacement")).contains('\u{fffd}'));
        let meta = b"<meta charset=\"windows-1252\"><title>\x80</title>";
        assert!(decode(meta, None).contains('€'));
        let http_equiv =
            b"<meta http-equiv=Content-Type content='text/html; charset=iso-8859-1'>\xe9";
        assert!(decode(http_equiv, None).ends_with('é'));
        // UTF-8 by default, its byte order mark dropped as TextDecoder drops it.
        assert_eq!(decode("\u{feff}ü".as_bytes(), None), "ü");
    }

    #[test]
    fn the_header_s_charset() {
        assert_eq!(
            charset_of("text/html; charset=\"UTF-8\"").as_deref(),
            Some("UTF-8")
        );
        assert_eq!(
            charset_of("text/html;charset = shift_jis").as_deref(),
            Some("shift_jis")
        );
        assert_eq!(charset_of("text/html"), None);
    }

    #[test]
    fn the_head_ends_at_its_closing_tag() {
        assert!(head_ends(b"<title>x</title></HEAD >", 0));
        assert!(head_ends(b"</head\r\n>", 0));
        assert!(!head_ends(b"</header>", 0));
        assert!(!head_ends(b"</head", 0));
    }

    #[test]
    fn page_urls_lose_credentials_and_fragment() {
        let url = page_url(" https://ann:pw@example.com/a?b#c ").unwrap();
        assert_eq!(url.as_str(), "https://example.com/a?b");
        for bad in [
            "file:///etc/passwd",
            "ftp://example.com/",
            "javascript:alert(1)",
            "nope",
        ] {
            assert_eq!(page_url(bad).unwrap_err(), Code::InvalidUrl, "{bad}");
        }
    }
}
