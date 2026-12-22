//! Settings › Two-step sign-in (the web's `TwoStepSettings.svelte` and `api.ts`'s `getTwoStep`,
//! `startTwoStep`, `confirmTwoStep`, `newBackupCodes`, `turnOffTwoStep`), and confirming it's
//! the user before such a change (`ReauthDialog.svelte`'s password, `verifyPassword`).
//!
//! Every change here needs a recent sign-in: the server answers `reauth_required` (403) when the
//! session's is older than ten minutes. The shell then asks for the password
//! ([`super::Event::ReauthPassword`]), which ends as [`super::Outcome::Reauthed`], and sends the
//! change again, as the web's `withReauth` does. A passkey's re-check ends the same way, so the
//! shell's retry doesn't care which one proved it.
//!
//! The authenticator's secret, its `otpauth://` link and the backup codes are [`Sensitive`]: the
//! shell gets them as they are, `Debug` never shows them, and no warning names them.

use ensydo_kernel::sync::transport::Method;
use serde::{Deserialize, Serialize};
use serde_json::{Map, Value, json};

use super::api::{Api, Failure};
use super::{Password, Sensitive, insert, login_params};

/// `TwoStepInfo` (protocol.ts): whether two-step sign-in is on, as Settings shows it.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TwoStepInfo {
    /// It's on (set up and confirmed).
    pub on: bool,
    /// When it was turned on (ms), for "Since 3 Dec 2026"; none while off (or unreadable).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub since: Option<i64>,
    /// Backup codes not used yet.
    pub backup_codes: u64,
}

/// `TwoStepSetup` (protocol.ts): what the authenticator app takes, not on until confirmed.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TwoStepSetup {
    /// The key (base32), for copying.
    pub secret: Sensitive,
    /// The key in groups of four, easier to type (the web's `shownKey`).
    pub grouped: Sensitive,
    /// `otpauth://totp/…`: what opens the authenticator app on this phone (or a QR code shows).
    pub uri: Sensitive,
}

/// `GET /api/two-step`.
pub(super) async fn info(api: &Api) -> Result<TwoStepInfo, Failure> {
    let json = api.ok(Method::Get, "/two-step", None).await?;
    let on = json
        .get("on")
        .and_then(Value::as_bool)
        .ok_or_else(|| Failure::code("bad_answer"))?;
    let since = json
        .get("since")
        .and_then(Value::as_str)
        .map(ensydo_kernel::repo::parse_date)
        .filter(|ms| ms.is_finite())
        .map(|ms| {
            #[expect(clippy::cast_possible_truncation, reason = "a date in ms, < 2^53")]
            let ms = ms as i64;
            ms
        });
    let backup_codes = json.get("backupCodes").and_then(Value::as_u64).unwrap_or(0);
    Ok(TwoStepInfo {
        on,
        since: since.filter(|_| on),
        backup_codes,
    })
}

/// `POST /api/two-step/setup`: a new secret; `already_on`, `no_password` (a passkey-only
/// account), or `reauth_required`.
pub(super) async fn start(api: &Api) -> Result<TwoStepSetup, Failure> {
    let json = api.ok(Method::Post, "/two-step/setup", None).await?;
    let text = |k: &str| {
        json.get(k)
            .and_then(Value::as_str)
            .filter(|s| !s.is_empty())
            .map(str::to_owned)
            .ok_or_else(|| Failure::code("bad_answer"))
    };
    let secret = text("secret")?;
    let uri = text("uri")?;
    Ok(TwoStepSetup {
        grouped: Sensitive::from(grouped(&secret)),
        secret: Sensitive::from(secret),
        uri: Sensitive::from(uri),
    })
}

/// The key in groups of four, separated by spaces (`secret.replace(/(.{4})/g, '$1 ').trim()`).
#[must_use]
pub fn grouped(secret: &str) -> String {
    let chars: Vec<char> = secret.chars().collect();
    chars
        .chunks(4)
        .map(|c| c.iter().collect::<String>())
        .collect::<Vec<_>>()
        .join(" ")
}

/// The backup codes of an answer (`{ codes }`).
fn codes(json: &Value) -> Result<Vec<Sensitive>, Failure> {
    json.get("codes")
        .and_then(Value::as_array)
        .map(|codes| {
            codes
                .iter()
                .filter_map(Value::as_str)
                .map(Sensitive::from)
                .collect()
        })
        .ok_or_else(|| Failure::code("bad_answer"))
}

/// `POST /api/two-step/confirm`: the app's first code turns it on; the backup codes. A code the
/// server refuses (400) is `wrong_code`, as the web's `confirmTwoStep` says it.
pub(super) async fn confirm(api: &Api, code: &Sensitive) -> Result<Vec<Sensitive>, Failure> {
    // The code as typed, without the spaces a paste may bring.
    let code: String = code
        .expose()
        .chars()
        .filter(|c| !c.is_whitespace())
        .collect();
    let body = json!({ "code": code });
    match api
        .fetch(Method::Post, "/two-step/confirm", Some(&body))
        .await?
    {
        (200..300, json) => codes(&json),
        (400, json) => Err(Failure {
            code: "wrong_code".to_owned(),
            ..Failure::of(400, &json)
        }),
        (status, json) => Err(Failure::of(status, &json)),
    }
}

/// `POST /api/two-step/backup-codes`: new ones in place of the old; `not_on` when it's off.
pub(super) async fn renew(api: &Api) -> Result<Vec<Sensitive>, Failure> {
    codes(&api.ok(Method::Post, "/two-step/backup-codes", None).await?)
}

/// `DELETE /api/two-step`.
pub(super) async fn turn_off(api: &Api) -> Result<(), Failure> {
    api.ok(Method::Delete, "/two-step", None).await?;
    Ok(())
}

/// `ReauthDialog`'s password: the login keys derived as a sign-in derives them (the shell's
/// `compute`, off the core's thread), checked by `POST /api/auth/password/verify`, which marks the
/// session as freshly signed in. A wrong password is `invalid_credentials`.
pub(super) async fn reauth(api: &Api, email: &str, password: &Password) -> Result<(), Failure> {
    if password.0.is_empty() {
        return Err(Failure::code("invalid_credentials"));
    }
    let params = login_params(api, email).await?;
    let keys = api.login_keys(email, password, &params, false).await?;
    let mut body = Map::new();
    body.insert("password".into(), keys.now.auth_key.clone().into());
    insert(
        &mut body,
        "oldPassword",
        keys.old.as_ref().map(|o| o.auth_key.clone()),
    );
    api.ok(
        Method::Post,
        "/auth/password/verify",
        Some(&Value::Object(body)),
    )
    .await?;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::grouped;

    #[test]
    fn the_key_is_grouped_by_four() {
        assert_eq!(grouped("ABCDEFGHIJ"), "ABCD EFGH IJ");
        assert_eq!(grouped("ABCDEFGH"), "ABCD EFGH");
        assert_eq!(grouped(""), "");
    }
}
