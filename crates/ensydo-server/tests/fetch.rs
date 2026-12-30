//! Calendars and link titles fetched from a server on this machine: calendar.test.ts' and
//! link-title.test.ts' cases.

#![expect(
    clippy::unwrap_used,
    clippy::panic,
    reason = "tests: the helpers outside #[test] fns may panic too"
)]

use std::sync::{Arc, Mutex};
use std::time::Duration;

use axum::Router;
use axum::body::Body;
use axum::extract::{Request, State};
use axum::response::{IntoResponse, Response};
use ensydo_server::calendar::{
    self, CalendarError, Clients, Code, Failure, MAX_CALENDAR_BYTES, fetch_calendar,
};
use ensydo_server::link_title::{self, fetch_link_title};
use http::{HeaderValue, StatusCode, header};
use zlib_rs::{Deflate, DeflateFlush, Status};

const ICS: &str = "BEGIN:VCALENDAR\r\nVERSION:2.0\r\nBEGIN:VEVENT\r\nUID:1\r\nSUMMARY:Standup\r\nDTSTART:20261019T070000Z\r\nEND:VEVENT\r\nEND:VCALENDAR\r\n";

/// What the server saw of each request: path, Authorization, Accept-Language.
type Seen = Arc<Mutex<Vec<(String, Option<String>, Option<String>)>>>;

fn gzip(data: &[u8]) -> Vec<u8> {
    let mut stream = Deflate::new(6, true, 31);
    let mut out = vec![0u8; data.len() + 1024];
    assert_eq!(
        stream
            .compress(data, &mut out, DeflateFlush::Finish)
            .unwrap(),
        Status::StreamEnd
    );
    out.truncate(usize::try_from(stream.total_out()).unwrap());
    out
}

fn answer(status: u16, headers: &[(&str, &str)], body: impl Into<Body>) -> Response {
    let mut res = Response::new(body.into());
    *res.status_mut() = StatusCode::from_u16(status).unwrap();
    for (name, value) in headers {
        res.headers_mut().insert(
            header::HeaderName::from_bytes(name.as_bytes()).unwrap(),
            HeaderValue::from_str(value).unwrap(),
        );
    }
    res
}

fn page(head: &str) -> String {
    format!("<!doctype html><html><head>{head}</head><body>hi</body></html>")
}

/// An endless body: `first`, then spaces.
fn endless(first: &'static str) -> Body {
    let pad = axum::body::Bytes::from(vec![b' '; 64 * 1024]);
    let stream = futures_util::stream::iter(std::iter::once(Ok::<_, std::io::Error>(
        axum::body::Bytes::from_static(first.as_bytes()),
    )))
    .chain(futures_util::stream::repeat_with(move || Ok(pad.clone())));
    Body::from_stream(stream)
}

async fn handle(State(seen): State<Seen>, req: Request) -> Response {
    let path = req.uri().path().to_owned();
    let get = |name| {
        req.headers()
            .get(name)
            .map(|v: &HeaderValue| v.to_str().unwrap().to_owned())
    };
    seen.lock().unwrap().push((
        path.clone(),
        get(header::AUTHORIZATION),
        get(header::ACCEPT_LANGUAGE),
    ));
    let html = "text/html; charset=utf-8";
    match path.as_str() {
        "/cal.ics" if get(header::IF_NONE_MATCH).as_deref() == Some("\"v1\"") => {
            answer(304, &[], Body::empty())
        }
        "/cal.ics" => answer(
            200,
            &[("content-type", "text/calendar"), ("etag", "\"v1\"")],
            ICS,
        ),
        "/gzip.ics" => answer(
            200,
            &[
                ("content-type", "text/calendar"),
                ("content-encoding", "gzip"),
            ],
            gzip(ICS.as_bytes()),
        ),
        "/moved" => answer(302, &[("location", "/cal.ics")], Body::empty()),
        "/moved-page" => answer(301, &[("location", "/page")], Body::empty()),
        "/loop" => answer(302, &[("location", "/loop")], Body::empty()),
        "/to-private" => answer(302, &[("location", "http://10.1.2.3/x.ics")], Body::empty()),
        "/to-loopback" => answer(302, &[("location", "http://127.0.0.1:1/")], Body::empty()),
        "/to-file" => answer(302, &[("location", "file:///etc/passwd")], Body::empty()),
        "/page.html" => answer(200, &[("content-type", "text/html")], "<html>a page</html>"),
        // A page that says it's a calendar is still a page.
        "/disguised.ics" => answer(
            200,
            &[("content-type", "text/calendar")],
            "{\"a\":\"json\"}",
        ),
        // A warning before the calendar (some servers print one): the apps read it, so it passes.
        "/junk-first.ics" => answer(
            200,
            &[("content-type", "text/plain")],
            format!("\u{feff}Warning: something\r\n{ICS}"),
        ),
        "/huge.ics" => {
            let mut body = vec![b'a'; MAX_CALENDAR_BYTES];
            body.extend_from_slice(b"more");
            answer(200, &[("content-type", "text/calendar")], body)
        }
        "/page" => answer(
            200,
            &[("content-type", html)],
            page("<title>  Hello &amp; welcome\n  </title>"),
        ),
        "/og" => answer(
            200,
            &[("content-type", html)],
            page("<meta property=\"og:title\" content=\"Open &quot;Graph&quot;\">"),
        ),
        "/gzip" => answer(
            200,
            &[("content-type", "text/html"), ("content-encoding", "gzip")],
            gzip(page("<title>Zipped</title>").as_bytes()),
        ),
        "/latin1" => {
            let text = page("<meta charset=\"iso-8859-1\"><title>Café</title>");
            let bytes: Vec<u8> = text
                .chars()
                .map(|c| u8::try_from(u32::from(c)).unwrap())
                .collect();
            answer(200, &[("content-type", "text/html")], bytes)
        }
        "/pdf" => answer(200, &[("content-type", "application/pdf")], "%PDF-1.4"),
        "/none" => answer(200, &[("content-type", html)], page("")),
        // Never ends: the reader stops at its limit.
        "/huge" => answer(
            200,
            &[("content-type", "text/html")],
            endless("<html><head><title>Big</title>"),
        ),
        // Headers, then nothing.
        "/slow" => answer(
            200,
            &[("content-type", "text/html")],
            Body::from_stream(
                futures_util::stream::iter([Ok::<_, std::io::Error>(
                    axum::body::Bytes::from_static(b"<html>"),
                )])
                .chain(futures_util::stream::pending()),
            ),
        ),
        _ => StatusCode::NOT_FOUND.into_response(),
    }
}

use futures_util::StreamExt as _;

/// The server, at `http://localhost:<port>`.
async fn serve() -> (String, Seen) {
    let seen = Seen::default();
    let app = Router::new().fallback(handle).with_state(Arc::clone(&seen));
    let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
    let port = listener.local_addr().unwrap().port();
    tokio::spawn(async move { axum::serve(listener, app).await.unwrap() });
    (format!("http://localhost:{port}"), seen)
}

fn allow() -> Vec<String> {
    vec!["localhost".to_owned()]
}

async fn cal(
    clients: &Clients,
    url: &str,
    allow: &[String],
) -> Result<calendar::CalendarResponse, Failure> {
    let opts = calendar::Options {
        allow_hosts: allow,
        ..calendar::Options::default()
    };
    fetch_calendar(clients, url, &opts).await
}

fn code(result: Result<calendar::CalendarResponse, Failure>) -> Code {
    match result {
        Err(Failure::Calendar(CalendarError { code, .. })) => code,
        other => panic!("expected a code, got {other:?}"),
    }
}

#[tokio::test]
async fn a_calendar_passes_through_with_its_etag_and_304_when_unchanged() {
    let (base, _) = serve().await;
    let clients = Clients::new().unwrap();
    let first = cal(&clients, &format!("{base}/cal.ics"), &allow())
        .await
        .unwrap();
    assert_eq!((first.status, first.body.as_str()), (200, ICS));
    assert_eq!(first.etag.as_deref(), Some("\"v1\""));
    let opts = calendar::Options {
        etag: Some("\"v1\""),
        allow_hosts: &allow(),
        ..calendar::Options::default()
    };
    let again = fetch_calendar(&clients, &format!("{base}/cal.ics"), &opts)
        .await
        .unwrap();
    assert_eq!((again.status, again.body.as_str()), (304, ""));
    // Absent headers leave their key out, as `undefined` does.
    assert_eq!(
        serde_json::to_value(&again).unwrap(),
        serde_json::json!({ "status": 304, "body": "" })
    );
}

#[tokio::test]
async fn calendars_decompress_follow_redirects_and_send_credentials_as_basic_auth() {
    let (base, seen) = serve().await;
    let clients = Clients::new().unwrap();
    let allow = allow();
    assert_eq!(
        cal(&clients, &format!("{base}/gzip.ics"), &allow)
            .await
            .unwrap()
            .body,
        ICS
    );
    assert_eq!(
        cal(&clients, &format!("{base}/moved"), &allow)
            .await
            .unwrap()
            .body,
        ICS
    );
    assert_eq!(
        code(cal(&clients, &format!("{base}/loop"), &allow).await),
        Code::TooManyRedirects
    );
    let with_auth = base.replace("http://", "http://ann:s%40cret@");
    cal(&clients, &format!("{with_auth}/cal.ics"), &allow)
        .await
        .unwrap();
    let auth = seen.lock().unwrap().last().unwrap().1.clone();
    // `Buffer.from('ann:s@cret').toString('base64')`
    assert_eq!(auth.as_deref(), Some("Basic YW5uOnNAY3JldA=="));
    // A link whose credentials don't decode is calendar.ts' uncaught URIError.
    let bad = base.replace("http://", "http://ann:%E0@");
    assert_eq!(
        cal(&clients, &format!("{bad}/cal.ics"), &allow)
            .await
            .unwrap_err(),
        Failure::Thrown
    );
    // webcal:// is https://, which this plain server doesn't speak.
    let webcal = base.replace("http://", "webcal://");
    assert_eq!(
        code(cal(&clients, &format!("{webcal}/cal.ics"), &allow).await),
        Code::Unreachable
    );
}

#[tokio::test]
async fn only_calendars_pass_whatever_the_content_type_says() {
    let (base, _) = serve().await;
    let clients = Clients::new().unwrap();
    let allow = allow();
    for path in ["/page.html", "/disguised.ics"] {
        assert_eq!(
            code(cal(&clients, &format!("{base}{path}"), &allow).await),
            Code::NotCalendar
        );
    }
    let junk = cal(&clients, &format!("{base}/junk-first.ics"), &allow)
        .await
        .unwrap();
    assert!(junk.body.contains(ICS));
}

#[tokio::test]
async fn calendars_refuse_private_addresses_other_schemes_and_the_too_large() {
    let (base, _) = serve().await;
    let clients = Clients::new().unwrap();
    let allow = allow();
    assert_eq!(
        code(cal(&clients, &format!("{base}/cal.ics"), &[]).await),
        Code::Blocked
    );
    for url in ["http://127.0.0.1:1/x.ics", "http://[::1]:1/x.ics"] {
        assert_eq!(code(cal(&clients, url, &[]).await), Code::Blocked, "{url}");
    }
    assert_eq!(
        code(cal(&clients, &format!("{base}/to-private"), &allow).await),
        Code::Blocked
    );
    assert_eq!(
        code(cal(&clients, "file:///etc/passwd", &[]).await),
        Code::InvalidUrl
    );
    assert_eq!(
        code(cal(&clients, "not a url", &[]).await),
        Code::InvalidUrl
    );
    assert_eq!(
        code(cal(&clients, &format!("{base}/huge.ics"), &allow).await),
        Code::TooLarge
    );
    let missing = cal(&clients, &format!("{base}/nope.ics"), &allow).await;
    assert_eq!(
        missing.unwrap_err(),
        Failure::Calendar(CalendarError {
            code: Code::Upstream,
            upstream_status: Some(404)
        })
    );
}

async fn title(
    base_path: &str,
    opts: &link_title::Options<'_>,
) -> Result<Option<String>, link_title::Code> {
    let clients = Clients::new().unwrap();
    fetch_link_title(&clients.public, &clients.trusted, base_path, opts).await
}

fn allowed(allow: &[String]) -> link_title::Options<'_> {
    link_title::Options {
        allow_hosts: allow,
        ..link_title::Options::default()
    }
}

#[tokio::test]
async fn link_titles_from_titles_og_compressed_pages_and_other_charsets() {
    let (base, _) = serve().await;
    let allow = allow();
    let opts = allowed(&allow);
    let t = |path: &str| format!("{base}{path}");
    assert_eq!(
        title(&t("/page"), &opts).await.unwrap().as_deref(),
        Some("Hello & welcome")
    );
    assert_eq!(
        title(&t("/og"), &opts).await.unwrap().as_deref(),
        Some("Open \"Graph\"")
    );
    assert_eq!(
        title(&t("/gzip"), &opts).await.unwrap().as_deref(),
        Some("Zipped")
    );
    assert_eq!(
        title(&t("/latin1"), &opts).await.unwrap().as_deref(),
        Some("Café")
    );
    assert_eq!(
        title(&t("/moved-page"), &opts).await.unwrap().as_deref(),
        Some("Hello & welcome")
    );
    // No title, or not a web page: none.
    assert_eq!(title(&t("/none"), &opts).await.unwrap(), None);
    assert_eq!(title(&t("/pdf"), &opts).await.unwrap(), None);
}

#[tokio::test]
async fn link_titles_send_the_language_but_never_the_link_s_credentials() {
    let (base, seen) = serve().await;
    let allow = allow();
    let opts = link_title::Options {
        allow_hosts: &allow,
        language: Some(HeaderValue::from_static("de-DE,de")),
        timeout: None,
    };
    let url = base.replace("http://", "http://ann:secret@") + "/page";
    title(&url, &opts).await.unwrap();
    let last = seen.lock().unwrap().last().unwrap().clone();
    assert_eq!(
        last,
        ("/page".to_owned(), None, Some("de-DE,de".to_owned()))
    );
}

#[tokio::test]
async fn link_titles_refuse_private_addresses_also_after_a_redirect() {
    use link_title::Code;
    let (base, _) = serve().await;
    let allow = allow();
    let none = link_title::Options::default();
    // localhost resolves to loopback: refused without the test's allowance.
    assert_eq!(
        title(&format!("{base}/page"), &none).await,
        Err(Code::Blocked)
    );
    for url in [
        "http://127.0.0.1:1/",
        "http://[::1]:1/",
        "http://10.0.0.1/",
        "http://192.168.7.25:8080/",
        "http://169.254.169.254/latest/meta-data/",
        "http://[fe80::1]/",
        "http://[::ffff:127.0.0.1]/",
        "http://0.0.0.0/",
    ] {
        assert_eq!(title(url, &none).await, Err(Code::Blocked), "{url}");
    }
    // The redirect target is checked again (an allowed host doesn't carry over).
    let opts = allowed(&allow);
    assert_eq!(
        title(&format!("{base}/to-private"), &opts).await,
        Err(Code::Blocked)
    );
    assert_eq!(
        title(&format!("{base}/to-loopback"), &opts).await,
        Err(Code::Blocked)
    );
    assert_eq!(
        title(&format!("{base}/to-file"), &opts).await,
        Err(Code::Upstream)
    );
}

#[tokio::test]
async fn link_titles_take_http_only_and_limit_redirects_size_and_time() {
    use link_title::Code;
    let (base, _) = serve().await;
    let allow = allow();
    let opts = allowed(&allow);
    for url in [
        "file:///etc/passwd",
        "ftp://example.com/",
        "javascript:alert(1)",
        "nope",
    ] {
        assert_eq!(title(url, &opts).await, Err(Code::InvalidUrl), "{url}");
    }
    assert_eq!(
        title(&format!("{base}/loop"), &opts).await,
        Err(Code::TooManyRedirects)
    );
    assert_eq!(
        title(&format!("{base}/missing"), &opts).await,
        Err(Code::Upstream)
    );
    // An endless page is read up to the limit, and the title found in it.
    assert_eq!(
        title(&format!("{base}/huge"), &opts)
            .await
            .unwrap()
            .as_deref(),
        Some("Big")
    );
    let quick = link_title::Options {
        allow_hosts: &allow,
        language: None,
        timeout: Some(Duration::from_millis(300)),
    };
    let started = tokio::time::Instant::now();
    assert_eq!(
        title(&format!("{base}/slow"), &quick).await,
        Err(Code::Timeout)
    );
    assert!(started.elapsed() < Duration::from_secs(2));
}

/// A host that keeps its connections open after an answer, but is just closing a connection
/// when a second request arrives on it: what a server's idle timeout looks like to a client
/// that reuses the connection at that moment.
async fn closing_host(body: &'static str) -> std::net::SocketAddr {
    use tokio::io::{AsyncReadExt, AsyncWriteExt};
    let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
    let addr = listener.local_addr().unwrap();
    tokio::spawn(async move {
        while let Ok((mut socket, _)) = listener.accept().await {
            tokio::spawn(async move {
                let mut buf = [0u8; 8192];
                // One read holds a whole request here: small, and written at once.
                if socket.read(&mut buf).await.unwrap_or(0) == 0 {
                    return;
                }
                let head = format!(
                    "HTTP/1.1 200 OK\r\ncontent-type: text/html\r\ncontent-length: {}\r\n\r\n",
                    body.len()
                );
                let _ = socket.write_all((head + body).as_bytes()).await;
                // The next request, or the client's close: either way it ends unanswered.
                let _ = socket.read(&mut buf).await;
            });
        }
    });
    addr
}

#[tokio::test]
async fn a_host_that_closes_idle_connections_is_still_reached() {
    let clients = Clients::new().unwrap();
    let allow = ["127.0.0.1".to_owned()];
    let calendars = closing_host(ICS).await;
    let pages = closing_host("<title>Hello</title>").await;
    for time in 1..=3 {
        let res = cal(&clients, &format!("http://{calendars}/cal.ics"), &allow).await;
        assert_eq!(res.unwrap().body, ICS, "calendar, fetch {time}");
        let opts = link_title::Options {
            allow_hosts: &allow,
            ..link_title::Options::default()
        };
        let title = fetch_link_title(
            &clients.public,
            &clients.trusted,
            &format!("http://{pages}/"),
            &opts,
        )
        .await;
        assert_eq!(
            title.unwrap().as_deref(),
            Some("Hello"),
            "title, fetch {time}"
        );
        // The first answer's connection is back in the client's hands by now.
        tokio::time::sleep(Duration::from_millis(50)).await;
    }
}
