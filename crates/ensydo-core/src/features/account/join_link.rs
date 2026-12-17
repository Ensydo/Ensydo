//! The invitation a native app was opened with (docs/architecture.md, "Invitations on Android"):
//! the web's `parseJoinLink` and `appServer` (`apps/web/src/lib/join-link.ts`), so the app's shell
//! hands the link over and reads back where to sign up. Vectors:
//! `fixtures/join-links.fixture.json`, written by `apps/web/src/lib/rust-join-link-fixtures.test.ts`.

use serde::Serialize;
use url::Url;

/// The app's scheme: its package (`ANDROID_PACKAGE` in `apps/server/src/config.ts`).
const SCHEME: &str = "com.ensydo.app";

/// Hosts a link may name over plain http: only this machine.
const LOOPBACK: [&str; 3] = ["localhost", "127.0.0.1", "[::1]"];

/// Where an invitation signs up: the server's origin and the invitation's token.
#[derive(Clone, Debug, PartialEq, Eq, Serialize)]
pub struct JoinLink {
    /// The server's origin (`https://host[:port]`), never a cleartext one but this machine's.
    pub server: String,
    /// The invitation's token, for [`super::Event::Invitation`] and the sign-up.
    pub token: String,
}

/// The origin of a server a link from outside may send the app to (the web's `appServer`): https,
/// or plain http to this very machine only, as in development.
fn app_server(url: &str) -> Option<String> {
    let s = Url::parse(url).ok()?;
    let loopback = s.host_str().is_some_and(|h| LOOPBACK.contains(&h));
    (s.scheme() == "https" || (s.scheme() == "http" && loopback))
        .then(|| s.origin().ascii_serialization())
}

/// The first value of `key` in a query string, when it isn't empty (`URLSearchParams.get`).
fn param(query: &str, key: &str) -> Option<String> {
    url::form_urlencoded::parse(query.as_bytes())
        .find(|(k, _)| k == key)
        .map(|(_, v)| v.into_owned())
        .filter(|v| !v.is_empty())
}

/// The invitation in `url`: `com.ensydo.app://join?server=…&token=…` from the join page, or the
/// invitation email's `https://<server>/join#token=…` as an App Link. None for anything else.
#[must_use]
pub fn join_link(url: &str) -> Option<JoinLink> {
    let u = Url::parse(url).ok()?;
    if u.scheme() == SCHEME {
        // `join` is the host (as `new URL()` reads custom schemes in Node and Chromium 130+).
        if u.host_str() != Some("join") || u.port().is_some() {
            return None;
        }
        let query = u.query().unwrap_or("");
        let server = app_server(&param(query, "server")?)?;
        let token = param(query, "token")?;
        return Some(JoinLink { server, token });
    }
    if u.scheme() != "https" || u.path() != "/join" {
        return None;
    }
    let token = param(u.fragment().unwrap_or(""), "token")?;
    Some(JoinLink {
        server: u.origin().ascii_serialization(),
        token,
    })
}
