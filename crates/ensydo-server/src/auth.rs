//! Sessions: a port of the session part of `apps/server/src/auth.ts` and
//! `session-cookie.ts`. A session is a random token the client holds (the web app's cookie, the
//! apps' and the CLI's `Bearer` header); the database keeps its SHA-256 only. Agents and API keys
//! sign in to sessions too (`/auth/agent`, `/auth/key`): their sessions carry `agent_of` and
//! `api_key_id`, which the gates read.

use base64ct::{Base64UrlUnpadded, Encoding};
use sha2::{Digest, Sha256};
use tokio_postgres::GenericClient;
use uuid::Uuid;

use crate::data_key::DataKey;
use crate::error::ApiError;

/// The session cookie over http (development, tests): `SESSION_COOKIE`. Over https it's only
/// removed, never read.
pub const SESSION_COOKIE: &str = "ensydo_session";
/// The session cookie over https: `HOST_SESSION_COOKIE`. The `__Host-` prefix keeps a sibling
/// subdomain from planting one.
pub const HOST_SESSION_COOKIE: &str = "__Host-ensydo_session";
/// Days a session lives after its last use: `SESSION_DAYS`.
pub const SESSION_DAYS: i32 = 180;
/// A session ends this long after it was created at the latest: `SESSION_MAX_DAYS`.
pub const SESSION_MAX_DAYS: i32 = 365;
/// Adding a sign-in method or replacing the key blob needs a sign-in this recent: `REAUTH_MS`.
pub const REAUTH_MS: i64 = 10 * 60_000;
/// `last_seen_at` is updated at most this often: `TOUCH_INTERVAL`.
const TOUCH_INTERVAL: &str = "5 minutes";

/// The cookie's name over https or http: `sessionCookieName`.
#[must_use]
pub const fn session_cookie_name(secure: bool) -> &'static str {
    if secure {
        HOST_SESSION_COOKIE
    } else {
        SESSION_COOKIE
    }
}

/// A token's SHA-256, as the database keeps it: `hashToken`.
#[must_use]
pub fn hash_token(token: &str) -> Vec<u8> {
    Sha256::digest(token.as_bytes()).to_vec()
}

/// A new session token: 32 random bytes, base64url (`randomBytes(32).toString('base64url')`).
#[must_use]
pub fn new_token() -> String {
    Base64UrlUnpadded::encode_string(&crate::random::bytes::<32>())
}

/// The signed-in account: auth.ts `User`.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct User {
    /// The account's id.
    pub id: Uuid,
    /// Its address (opened from `email_enc`), if it has one.
    pub email: Option<String>,
    /// Logs in with a password (and can change it).
    pub has_password: bool,
    /// Gets reminders by email.
    pub email_reminders: bool,
    /// Telemetry about this user: `None` until they choose.
    pub telemetry: Option<bool>,
    /// An agent: the person it belongs to. `None` for people.
    pub agent_of: Option<Uuid>,
    /// Manages the instance. Never an agent.
    pub admin: bool,
}

/// A signed-in session: auth.ts `Session`, plus whether it proved its user recently.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Session {
    /// The session's public id (not the token).
    pub id: Uuid,
    /// Whose it is.
    pub user: User,
    /// Made by logging in with this API key, or `None`.
    pub api_key_id: Option<Uuid>,
    /// It proved its user within `REAUTH_MS` (`recentlyAuthed`), by the database's clock.
    pub recently_authed: bool,
}

/// The session a token belongs to, if it's live and its account (or the person an agent belongs
/// to) isn't blocked: `findSession`. A plain read, with `last_seen_at` and the expiry moved on
/// at most every five minutes (sliding, never past `SESSION_MAX_DAYS`).
///
/// # Errors
/// The database fails, or an address doesn't open with the data key.
pub async fn find_session(
    db: &impl GenericClient,
    key: &DataKey,
    token: &str,
) -> Result<Option<Session>, ApiError> {
    let token_hash = hash_token(token);
    let sql = format!(
        "select s.id as session_id, u.id, u.email_enc, u.password_hash is not null as has_password,
           u.email_reminders, u.telemetry, u.owner_id, u.role = 'admin' as admin,
           s.api_key_id,
           coalesce(s.authed_at > now() - make_interval(secs => {reauth_secs}), false) as recent,
           s.last_seen_at < now() - interval '{TOUCH_INTERVAL}' as touch
         from sessions s join users u on u.id = s.user_id left join users o on o.id = u.owner_id
         where s.token_hash = $1 and s.expires_at > now()
           and s.created_at > now() - make_interval(days => {SESSION_MAX_DAYS})
           and u.blocked_at is null and o.blocked_at is null",
        reauth_secs = REAUTH_MS / 1000,
    );
    let Some(row) = db.query_opt(&sql, &[&token_hash]).await? else {
        return Ok(None);
    };
    if row.try_get::<_, Option<bool>>("touch")?.unwrap_or(false) {
        let touch = format!(
            "update sessions set last_seen_at = now(),
               expires_at = least(now() + make_interval(days => {SESSION_DAYS}),
                 created_at + make_interval(days => {SESSION_MAX_DAYS}))
             where token_hash = $1 and last_seen_at < now() - interval '{TOUCH_INTERVAL}'"
        );
        db.execute(&touch, &[&token_hash]).await?;
    }
    let email = row
        .try_get::<_, Option<Vec<u8>>>("email_enc")?
        .map(|sealed| key.open_email(&sealed))
        .transpose()?;
    Ok(Some(Session {
        id: row.try_get("session_id")?,
        user: User {
            id: row.try_get("id")?,
            email,
            has_password: row.try_get("has_password")?,
            email_reminders: row.try_get("email_reminders")?,
            telemetry: row.try_get("telemetry")?,
            agent_of: row.try_get("owner_id")?,
            admin: row.try_get::<_, Option<bool>>("admin")?.unwrap_or(false),
        },
        api_key_id: row.try_get("api_key_id")?,
        recently_authed: row.try_get("recent")?,
    }))
}

/// Ends the session of `token`: `deleteSession`.
///
/// # Errors
/// The database fails.
pub async fn delete_session(db: &impl GenericClient, token: &str) -> Result<(), ApiError> {
    db.execute(
        "delete from sessions where token_hash = $1",
        &[&hash_token(token)],
    )
    .await?;
    Ok(())
}

/// The value of the cookie `name` in a `Cookie` header, as hono/cookie's `getCookie` reads it:
/// the first one of that name with a valid value (an invalid one is skipped); `undefined` for an
/// empty value is the caller's to decide. Session tokens are base64url, so hono's
/// `decodeURIComponent` of values with a `%` isn't ported.
#[must_use]
pub fn cookie<'a>(header: &'a str, name: &str) -> Option<&'a str> {
    let blank = [' ', '\t'];
    header.split(';').find_map(|pair| {
        let (key, value) = pair.split_once('=')?;
        if key.trim_matches(blank) != name {
            return None;
        }
        let value = value.trim_matches(blank);
        let value = value
            .strip_prefix('"')
            .and_then(|v| v.strip_suffix('"'))
            .unwrap_or(value);
        // hono's validCookieValueRegEx: /^[ !#-:<-[\]-~]*$/
        value
            .chars()
            .all(|c| matches!(c, ' ' | '!' | '#'..=':' | '<'..='[' | ']'..='~'))
            .then_some(value)
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn token_hashes_are_node_s() {
        // createHash('sha256').update('tok').digest('hex')
        let hex: String = hash_token("tok")
            .iter()
            .map(|b| format!("{b:02x}"))
            .collect();
        assert_eq!(
            hex,
            "1a7674eb4ee78df7e1ac439a93c3fa8e3c945784d4dec9fd8e3011738b2f1d62"
        );
    }

    #[test]
    fn tokens_are_32_bytes_base64url() {
        let token = new_token();
        assert_eq!(token.len(), 43);
        assert!(
            token
                .bytes()
                .all(|b| b.is_ascii_alphanumeric() || b == b'-' || b == b'_')
        );
        assert_ne!(token, new_token());
    }

    #[test]
    fn reads_cookies() {
        let header = "a=1; ensydo_session=abc; __Host-ensydo_session=\"def\"";
        assert_eq!(cookie(header, SESSION_COOKIE), Some("abc"));
        assert_eq!(cookie(header, HOST_SESSION_COOKIE), Some("def"));
        assert_eq!(cookie(header, "b"), None);
        // An invalid value is skipped for a later valid one; only spaces and tabs are trimmed.
        assert_eq!(cookie("s=a\\b; s=ok", "s"), Some("ok"));
        assert_eq!(cookie("s=\t\"q\" ", "s"), Some("q"));
        assert_eq!(cookie("s=a\u{a0}", "s"), None);
        assert_eq!(session_cookie_name(true), HOST_SESSION_COOKIE);
    }
}
