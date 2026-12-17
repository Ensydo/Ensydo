//! The password-reset link a native app was opened with: the reset email's
//! `https://<server>/reset-password#token=…&email=…` as an App Link, read as the web's
//! `routeLaunch` reads it (`apps/web/src/lib/app/launch-route.ts`), so the shell hands the link
//! over and reads back where and for whom to reset. Vectors: `fixtures/reset-links.fixture.json`,
//! written by `apps/web/src/lib/rust-reset-link-fixtures.test.ts`.

use serde::Serialize;
use url::Url;

/// A password reset: the server's origin, the mailed token and the account's address.
#[derive(Clone, Debug, PartialEq, Eq, Serialize)]
pub struct ResetLink {
    /// The server's origin (`https://host[:port]`).
    pub server: String,
    /// The reset's token, for [`super::Event::CheckReset`] and [`super::Event::ResetPassword`].
    pub token: String,
    /// The account's email address.
    pub email: String,
}

/// The first value of `key` in a fragment, when it isn't empty (`URLSearchParams.get`).
fn param(fragment: &str, key: &str) -> Option<String> {
    url::form_urlencoded::parse(fragment.as_bytes())
        .find(|(k, _)| k == key)
        .map(|(_, v)| v.into_owned())
        .filter(|v| !v.is_empty())
}

/// The reset in `url`: `https://<server>/reset-password#token=…&email=…`, both present. None for
/// anything else, cleartext links included (an App Link is https; the web reads its own origin).
#[must_use]
pub fn reset_link(url: &str) -> Option<ResetLink> {
    let u = Url::parse(url).ok()?;
    if u.scheme() != "https" || u.path() != "/reset-password" {
        return None;
    }
    let fragment = u.fragment().unwrap_or("");
    Some(ResetLink {
        server: u.origin().ascii_serialization(),
        token: param(fragment, "token")?,
        email: param(fragment, "email")?,
    })
}
