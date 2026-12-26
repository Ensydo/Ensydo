//! Sessions. A session is a random token the client holds (the web app's cookie, the
//! apps' and the CLI's `Bearer` header); the database keeps its SHA-256 only. Agents and API keys
//! sign in to sessions too (`/auth/agent`, `/auth/key`): their sessions carry `agent_of` and
//! `api_key_id`, which the gates read. Also the sign-up side: new sessions, password users and
//! their personal spaces.

use aes_gcm::aead::{Aead, KeyInit};
use aes_gcm::{Aes256Gcm, Nonce};
use base64ct::{Base64UrlUnpadded, Encoding};
use ensydo_kernel::keys::{LOGIN_KDF, same_kdf};
use ensydo_types::keys::KdfParams;
use http::StatusCode;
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

/// The session proved its person again with the password: see [`REAUTH_MS`]. `markAuthed`.
///
/// # Errors
/// The database fails.
pub async fn mark_authed(db: &impl GenericClient, session_id: Uuid) -> Result<(), ApiError> {
    db.execute(
        "update sessions set authed_at = now() where id = $1",
        &[&session_id],
    )
    .await?;
    Ok(())
}

/// The same with a passkey. False, and nothing changed, for a session whose sign-in an address
/// change took back (`-infinity`, `logins::replace_email`): the app may still hold keys from the
/// old address, and a passkey says nothing about them.
///
/// # Errors
/// The database fails.
pub async fn mark_authed_by_passkey(
    db: &impl GenericClient,
    session_id: Uuid,
) -> Result<bool, ApiError> {
    let n = db
        .execute(
            "update sessions set authed_at = now()
             where id = $1 and authed_at is distinct from '-infinity'",
            &[&session_id],
        )
        .await?;
    Ok(n > 0)
}

/// AES-256-GCM over `plain` with `key`: the random 12-byte IV, the ciphertext and the tag, as
/// auth.ts builds `iv || cipher.update() || cipher.final() || getAuthTag()`.
pub(crate) fn seal_with(key: &[u8; 32], plain: &[u8]) -> Result<Vec<u8>, ApiError> {
    let cipher = Aes256Gcm::new(key.into());
    let iv = crate::random::bytes::<12>();
    let sealed = cipher
        .encrypt(&Nonce::from(iv), plain)
        .map_err(|_| ApiError::Internal("sealing failed".into()))?;
    Ok([iv.as_slice(), &sealed].concat())
}

/// [`seal_with`]'s opposite; `None` when it doesn't open (another key, a damaged row).
pub(crate) fn open_with(key: &[u8; 32], sealed: &[u8]) -> Option<Vec<u8>> {
    let (iv, rest) = sealed.split_at_checked(12)?;
    let iv: [u8; 12] = iv.try_into().ok()?;
    if rest.len() < 16 {
        return None;
    }
    Aes256Gcm::new(key.into())
        .decrypt(&Nonce::from(iv), rest)
        .ok()
}

/// SHA-256 of a label and a secret, a key for what the secret's holder may open.
pub(crate) fn labelled_key(label: &[u8], secret: &str) -> [u8; 32] {
    Sha256::new()
        .chain_update(label)
        .chain_update(secret.as_bytes())
        .finalize()
        .into()
}

/// The key an app code seals its session token with: `codeKey`.
fn code_key(code: &str) -> [u8; 32] {
    labelled_key(b"ensydo app code\0", code)
}

/// A one-time code for a new session's token, handed to the Android app (or the extension, or
/// the desktop app) in the sign-in redirect; `challenge` is the SHA-256 of a secret only the app
/// knows. The database keeps the code's hash and the token sealed with a key from the code.
/// `createAppCode`.
///
/// # Errors
/// The database fails.
pub async fn create_app_code(
    db: &impl GenericClient,
    token: &str,
    challenge: &str,
    ttl_ms: i64,
) -> Result<String, ApiError> {
    let code = new_token();
    let sealed = seal_with(&code_key(&code), token.as_bytes())?;
    db.execute("delete from app_codes where expires_at < now()", &[])
        .await?;
    // `ttl_ms` is a constant of ours, never the client's.
    let sql = format!(
        "insert into app_codes (code_hash, token_sealed, challenge, expires_at)
         values ($1, $2, $3, now() + {ttl_ms} * interval '1 millisecond')"
    );
    db.execute(&sql, &[&hash_token(&code), &sealed, &challenge])
        .await?;
    Ok(code)
}

/// An app code that was used up: its session token and the app's challenge.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct AppCode {
    /// The session token it stands for.
    pub token: String,
    /// SHA-256 of the app's secret, base64url.
    pub challenge: String,
}

/// Uses up a code: its token and challenge, or `None` when it's unknown, used or expired.
/// `takeAppCode`.
///
/// # Errors
/// The database fails.
pub async fn take_app_code(
    db: &impl GenericClient,
    code: &str,
) -> Result<Option<AppCode>, ApiError> {
    let Some(row) = db
        .query_opt(
            "delete from app_codes where code_hash = $1
             returning token_sealed, challenge, expires_at > now() as live",
            &[&hash_token(code)],
        )
        .await?
    else {
        return Ok(None);
    };
    if !row.try_get::<_, bool>("live")? {
        return Ok(None);
    }
    let sealed: Vec<u8> = row.try_get("token_sealed")?;
    let Some(token) = open_with(&code_key(code), &sealed) else {
        return Ok(None);
    };
    // Node's `toString()` reads UTF-8 leniently; a token is base64url, so this never differs.
    Ok(Some(AppCode {
        token: String::from_utf8_lossy(&token).into_owned(),
        challenge: row.try_get("challenge")?,
    }))
}

/// `Date.toISOString()` of a `timestamptz` column, in SQL (UTC, milliseconds, `Z`).
#[must_use]
pub fn iso(column: &str) -> String {
    format!(r#"to_char({column} at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')"#)
}

/// A request from the browser extension's own pages (its origin), which log in like the web
/// app: `fromExtension`.
#[must_use]
pub fn from_extension(origin: Option<&str>) -> bool {
    origin.is_some_and(|o| {
        ["chrome-extension://", "moz-extension://"]
            .iter()
            .any(|scheme| o.starts_with(scheme))
    })
}

/// A new session for the user and its token; `ApiError::Refused` 403 `blocked` when the account
/// (or the person an agent belongs to) is blocked (`BlockedError`): `createSession`.
/// `extension`: the browser extension, listed as "Chrome extension". `api_key_id`: logged in with
/// this key, so the session goes when the key is revoked. `authed`: the user just proved who they
/// are (a password or passkey sign-in), which TS defaults to `api_key_id.is_none()`.
///
/// # Errors
/// Blocked, or the database fails.
pub async fn create_session(
    db: &impl GenericClient,
    user_id: Uuid,
    user_agent: Option<&str>,
    extension: bool,
    api_key_id: Option<Uuid>,
    authed: bool,
) -> Result<String, ApiError> {
    // Housekeeping: logins are rare, so this is a cheap place to drop expired sessions.
    // Rows someone else holds wait for the next one: it never waits for them (no deadlock).
    db.execute(
        "delete from sessions where id in (
           select id from sessions where expires_at <= now() for update skip locked)",
        &[],
    )
    .await?;
    let token = new_token();
    // Only the device's coarse name ("Firefox · Android"), for the device list.
    let coarse = ensydo_kernel::devices::coarse_user_agent(user_agent, extension);
    let sql = format!(
        "insert into sessions (token_hash, user_id, user_agent, expires_at, api_key_id, authed_at)
         select $1::bytea, $2::uuid, $3::text, now() + make_interval(days => {SESSION_DAYS}),
           $4::uuid, case when $5::bool then now() end
         from users u left join users o on o.id = u.owner_id
         where u.id = $2::uuid and u.blocked_at is null and o.blocked_at is null
         returning user_id"
    );
    let rows = db
        .query(
            &sql,
            &[&hash_token(&token), &user_id, &coarse, &api_key_id, &authed],
        )
        .await?;
    if rows.is_empty() {
        return Err(ApiError::refused(StatusCode::FORBIDDEN, "blocked"));
    }
    Ok(token)
}

/// Every user has a personal space with the user's id: `createPersonalSpace`.
///
/// # Errors
/// The database fails.
pub async fn create_personal_space(db: &impl GenericClient, user_id: Uuid) -> Result<(), ApiError> {
    db.execute(
        "insert into spaces (id, kind) values ($1, 'personal') on conflict do nothing",
        &[&user_id],
    )
    .await?;
    db.execute(
        "insert into space_members (space_id, user_id, role) values ($1, $1, 'owner')
         on conflict do nothing",
        &[&user_id],
    )
    .await?;
    Ok(())
}

/// Login parameters as stored: `None` (null) for `LOGIN_KDF`, what older accounts have, so rows
/// from before and rows on it look the same: `storedKdf`.
pub(crate) fn stored_kdf(kdf: Option<&KdfParams>) -> Result<Option<serde_json::Value>, ApiError> {
    kdf.filter(|k| !same_kdf(k, &LOGIN_KDF))
        .map(serde_json::to_value)
        .transpose()
        .map_err(|err| ApiError::Internal(format!("login kdf: {err}")))
}

/// Creates a password user and its personal space in the caller's transaction (TS begins its own
/// and takes a callback; here the caller runs what else must happen with the new id, such as
/// using up an invitation, and commits, or drops the transaction to undo). `None` if the email
/// is taken. `email` must be lower-cased; `verified` only when someone vouches for it (the admin
/// CLI, an invitation sent to it); `signup_ref` is the campaign of the link that opened the app.
/// The instance's first person is its admin (until there's one): `createPasswordUser`.
///
/// # Errors
/// The database fails.
pub async fn create_password_user(
    tx: &impl GenericClient,
    key: &DataKey,
    email: &str,
    password_hash: &str,
    kdf: Option<&KdfParams>,
    verified: bool,
    signup_ref: Option<&str>,
) -> Result<Option<Uuid>, ApiError> {
    // One sign-up at a time looks for an admin, as role changes do: two first ones at once mustn't
    // both be it.
    tx.execute(
        "select pg_advisory_xact_lock(hashtext('ensydo admin roles'))",
        &[],
    )
    .await?;
    let row = tx
        .query_opt(
            "insert into users (password_hash, login_kdf, email_verified, role, email_enc,
               email_hmac, signup_ref)
             values ($1, $2::jsonb, $3,
               (select case when exists (select 1 from users where role = 'admin') then 'user'
                  else 'admin' end),
               $4, $5, $6)
             on conflict (email_hmac) do nothing
             returning id",
            &[
                &password_hash,
                &stored_kdf(kdf)?,
                &verified,
                &key.seal_email(email)?,
                &key.email_lookup(email)?,
                &signup_ref,
            ],
        )
        .await?;
    let Some(row) = row else { return Ok(None) };
    let id: Uuid = row.try_get("id")?;
    create_personal_space(tx, id).await?;
    Ok(Some(id))
}

/// A password account as the login reads it: `PasswordUser`.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct PasswordUser {
    /// The account's id.
    pub id: Uuid,
    /// Its argon2 hash, if it has a password.
    pub password_hash: Option<String>,
    /// What the login keys are derived with (`LOGIN_KDF` when the row has none).
    pub login_kdf: KdfParams,
    /// Which labels the hash was made from: 2 Ensydo's, `None` todo's (or Ensydo's, unknown).
    pub labels: Option<i16>,
    /// Whether the key blob's login slot is still sealed with todo's labels: the hash can move
    /// before it (a password check, a second step never finished, a save that failed).
    pub old_slot: bool,
}

/// A password user by (lower-cased) email: `findPasswordUser`.
///
/// # Errors
/// The database fails, or the stored parameters aren't any.
pub async fn find_password_user(
    db: &impl GenericClient,
    key: &DataKey,
    email: &str,
) -> Result<Option<PasswordUser>, ApiError> {
    let row = db
        .query_opt(
            "select id, password_hash, login_kdf, password_labels,
               exists (select 1 from key_blobs k where k.user_id = users.id
                 and k.blob->'passphrase' ? 'login'
                 and k.blob->'passphrase'->>'labels' is null) as old_slot
             from users where email_hmac = $1 and owner_id is null",
            &[&key.email_lookup(email)?],
        )
        .await?;
    let Some(row) = row else { return Ok(None) };
    let login_kdf = row
        .try_get::<_, Option<serde_json::Value>>("login_kdf")?
        .map(serde_json::from_value)
        .transpose()
        .map_err(|err| ApiError::Internal(format!("login kdf: {err}")))?
        .unwrap_or(LOGIN_KDF);
    Ok(Some(PasswordUser {
        id: row.try_get("id")?,
        password_hash: row.try_get("password_hash")?,
        login_kdf,
        labels: row.try_get("password_labels")?,
        old_slot: row.try_get("old_slot")?,
    }))
}

/// A login matched the hash of the password's authKey from todo's labels (`verify_login`'s
/// `Old`): the one from Ensydo's takes its place, unless the password changed meanwhile.
/// Sessions stay, it's the same password: `upgradeHash`.
///
/// # Errors
/// The database fails.
pub async fn upgrade_hash(
    db: &impl GenericClient,
    user_id: Uuid,
    old_hash: &str,
    new_hash: &str,
) -> Result<bool, ApiError> {
    let n = db
        .execute(
            "update users set password_hash = $1, password_labels = 2
             where id = $2 and password_hash = $3",
            &[&new_hash, &user_id, &old_hash],
        )
        .await?;
    Ok(n > 0)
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
