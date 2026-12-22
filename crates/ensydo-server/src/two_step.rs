//! Two-step sign-in (two-step.ts, nLGOWYoo): a TOTP authenticator app (RFC 6238: HMAC-SHA-1,
//! 6 digits, 30 seconds), backup codes, and the login's pending second step. For password
//! accounts; the secret is sealed with the data key, bound to its user.

use hmac::{Hmac, KeyInit, Mac};
use sha1::Sha1;
use subtle::ConstantTimeEq;
use tokio_postgres::GenericClient;
use uuid::Uuid;

use crate::auth::hash_token;
use crate::data_key::DataKey;
use crate::error::ApiError;

/// The TOTP step (`STEP_SECONDS`).
pub const STEP_SECONDS: i64 = 30;
/// Steps accepted either side of now, for clocks that drift (`WINDOW`).
const WINDOW: i64 = 1;
/// How long the login's second step waits (`CHALLENGE_TTL_MS`).
const CHALLENGE_TTL_MS: i64 = 5 * 60_000;
/// Codes per pending login (`CHALLENGE_ATTEMPTS`).
const CHALLENGE_ATTEMPTS: i32 = 5;
/// Backup codes per account (`BACKUP_CODES`).
const BACKUP_CODES: usize = 10;

/// The time in milliseconds (`Date.now()`): the server is a shell and reads the clock.
#[must_use]
#[expect(
    clippy::disallowed_methods,
    reason = "the server is a shell: it reads the clock (crates/AGENTS.md)"
)]
pub fn now_ms() -> i64 {
    std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map_or(0, |d| i64::try_from(d.as_millis()).unwrap_or(i64::MAX))
}

/// RFC 4648 base32 without padding, as authenticator apps read the secret (`base32`).
#[must_use]
pub fn base32(bytes: &[u8]) -> String {
    const B32: &[u8; 32] = b"ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
    let digit = |v: u32| {
        char::from(
            B32.get(usize::try_from(v & 31).unwrap_or(0))
                .copied()
                .unwrap_or(b'A'),
        )
    };
    let mut out = String::new();
    let (mut bits, mut value) = (0u32, 0u32);
    for &b in bytes {
        value = (value << 8) | u32::from(b);
        bits += 8;
        while bits >= 5 {
            out.push(digit(value >> (bits - 5)));
            bits -= 5;
        }
        // Only the low `bits` matter from here on.
        value &= (1 << bits) - 1;
    }
    if bits > 0 {
        out.push(digit(value << (5 - bits)));
    }
    out
}

/// The code for `step` (`totpAt`).
#[must_use]
pub fn totp_at(secret: &[u8], step: i64) -> String {
    let Ok(mut mac) = Hmac::<Sha1>::new_from_slice(secret) else {
        return String::new();
    };
    mac.update(&step.to_be_bytes());
    let digest = mac.finalize().into_bytes();
    let at = usize::from(digest.last().copied().unwrap_or(0) & 15);
    let word = digest
        .get(at..at + 4)
        .and_then(|b| <[u8; 4]>::try_from(b).ok())
        .map_or(0, u32::from_be_bytes);
    format!("{:06}", (word & 0x7fff_ffff) % 1_000_000)
}

/// The step of a time (`stepOf`).
#[must_use]
pub const fn step_of(ms: i64) -> i64 {
    ms.div_euclid(1000 * STEP_SECONDS)
}

/// The step a code is for, within the window and after `after` (a step used before doesn't count
/// twice): `matchStep`.
#[must_use]
pub fn match_step(secret: &[u8], code: &str, now: i64, after: i64) -> Option<i64> {
    let typed: String = code.chars().filter(|c| !c.is_whitespace()).collect();
    if typed.len() != 6 || !typed.bytes().all(|b| b.is_ascii_digit()) {
        return None;
    }
    let current = step_of(now);
    (current - WINDOW..=current + WINDOW)
        .filter(|&s| s > after)
        .find(|&s| bool::from(totp_at(secret, s).as_bytes().ct_eq(typed.as_bytes())))
}

/// `encodeURIComponent`
pub(crate) fn uri_component(value: &str) -> String {
    let mut out = String::new();
    for b in value.bytes() {
        if b.is_ascii_alphanumeric() || b"-_.!~*'()".contains(&b) {
            out.push(char::from(b));
        } else {
            out.push_str(&format!("%{b:02X}"));
        }
    }
    out
}

/// What the authenticator app scans (`otpauthUri`).
#[must_use]
pub fn otpauth_uri(secret: &[u8], account: &str, issuer: &str) -> String {
    let query = url::form_urlencoded::Serializer::new(String::new())
        .append_pair("secret", &base32(secret))
        .append_pair("issuer", issuer)
        .append_pair("algorithm", "SHA1")
        .append_pair("digits", "6")
        .append_pair("period", &STEP_SECONDS.to_string())
        .finish();
    format!(
        "otpauth://totp/{}?{query}",
        uri_component(&format!("{issuer}:{account}"))
    )
}

const CODE_CHARS: &[u8] = b"abcdefghjkmnpqrstuvwxyz23456789";

/// A backup code: 10 characters without look-alikes, as `xxxxx-xxxxx` (`newBackupCode`).
#[must_use]
pub fn new_backup_code() -> String {
    let len = u32::try_from(CODE_CHARS.len()).unwrap_or(1);
    let chars: String = (0..10)
        .map(|_| {
            let i = usize::try_from(crate::random::below(len)).unwrap_or(0);
            char::from(CODE_CHARS.get(i).copied().unwrap_or(b'a'))
        })
        .collect();
    let (a, b) = chars.split_at(5);
    format!("{a}-{b}")
}

/// `normalizeBackupCode`
fn normalize_backup_code(code: &str) -> String {
    code.to_lowercase()
        .chars()
        .filter(|c| c.is_ascii_lowercase() || c.is_ascii_digit())
        .collect()
}

fn backup_hash(key: &DataKey, user_id: Uuid, code: &str) -> Result<Vec<u8>, ApiError> {
    Ok(key.lookup(
        "backup",
        &format!("{user_id}\0{}", normalize_backup_code(code)),
    )?)
}

/// Backup codes from before the data key (`oldBackupHash`).
fn old_backup_hash(code: &str) -> Vec<u8> {
    hash_token(&format!(
        "ensydo backup code\0{}",
        normalize_backup_code(code)
    ))
}

fn totp_context(user_id: Uuid) -> String {
    format!("totp:{user_id}")
}

/// Settings' view (`TwoStepState`).
#[derive(Debug, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct TwoStepState {
    /// It's on (set up and confirmed)
    pub on: bool,
    /// Since when
    pub since: Option<String>,
    /// Backup codes left
    pub backup_codes: i64,
}

/// `twoStepState`
///
/// # Errors
/// The database fails.
pub async fn state(db: &impl GenericClient, user_id: Uuid) -> Result<TwoStepState, ApiError> {
    let row = db
        .query_opt(
            &format!(
                "select {} as since,
                   (select count(*) from totp_backup_codes b where b.user_id = f.user_id) as codes
                 from totp_factors f where f.user_id = $1",
                crate::auth::iso("f.confirmed_at")
            ),
            &[&user_id],
        )
        .await?;
    let since: Option<String> = row
        .as_ref()
        .map(|r| r.try_get("since"))
        .transpose()?
        .flatten();
    let codes: i64 = row
        .as_ref()
        .map(|r| r.try_get("codes"))
        .transpose()?
        .unwrap_or(0);
    Ok(TwoStepState {
        on: since.is_some(),
        backup_codes: if since.is_some() { codes } else { 0 },
        since,
    })
}

/// `twoStepOn`
///
/// # Errors
/// The database fails.
pub async fn is_on(db: &impl GenericClient, user_id: Uuid) -> Result<bool, ApiError> {
    Ok(db
        .query_opt(
            "select 1 from totp_factors where user_id = $1 and confirmed_at is not null",
            &[&user_id],
        )
        .await?
        .is_some())
}

/// A new secret, not on until confirmed; `None` when it's on already (`startSetup`).
///
/// # Errors
/// The database fails.
pub async fn start_setup(
    db: &impl GenericClient,
    key: &DataKey,
    user_id: Uuid,
) -> Result<Option<[u8; 20]>, ApiError> {
    let secret = crate::random::bytes::<20>();
    let sealed = key.seal(&totp_context(user_id), &secret)?;
    let rows = db
        .query(
            "insert into totp_factors (user_id, secret_enc) values ($1, $2)
             on conflict (user_id) do update set secret_enc = excluded.secret_enc,
               created_at = now(), last_step = 0
             where totp_factors.confirmed_at is null
             returning user_id",
            &[&user_id, &sealed],
        )
        .await?;
    Ok((!rows.is_empty()).then_some(secret))
}

async fn store_backup_codes(
    tx: &tokio_postgres::Transaction<'_>,
    key: &DataKey,
    user_id: Uuid,
) -> Result<Vec<String>, ApiError> {
    let codes: Vec<String> = (0..BACKUP_CODES).map(|_| new_backup_code()).collect();
    tx.execute(
        "delete from totp_backup_codes where user_id = $1",
        &[&user_id],
    )
    .await?;
    for code in &codes {
        tx.execute(
            "insert into totp_backup_codes (user_id, code_hash) values ($1, $2)",
            &[&user_id, &backup_hash(key, user_id, code)?],
        )
        .await?;
    }
    Ok(codes)
}

/// Turns it on with the app's first code; the backup codes, or `None` for a wrong code
/// (`confirmSetup`).
///
/// # Errors
/// The database fails, or the secret doesn't open.
pub async fn confirm_setup(
    client: &mut deadpool_postgres::Client,
    key: &DataKey,
    user_id: Uuid,
    code: &str,
    now: i64,
) -> Result<Option<Vec<String>>, ApiError> {
    let row = client
        .query_opt(
            "select secret_enc from totp_factors where user_id = $1 and confirmed_at is null",
            &[&user_id],
        )
        .await?;
    let Some(sealed) = row
        .map(|r| r.try_get::<_, Option<Vec<u8>>>("secret_enc"))
        .transpose()?
        .flatten()
    else {
        return Ok(None);
    };
    let secret = key.open(&totp_context(user_id), &sealed)?;
    let Some(step) = match_step(&secret, code, now, 0) else {
        return Ok(None);
    };
    let tx = tokio_postgres::Client::transaction(&mut *client).await?;
    let rows = tx
        .query(
            "update totp_factors set confirmed_at = now(), last_step = $2
             where user_id = $1 and confirmed_at is null and secret_enc = $3
             returning user_id",
            &[&user_id, &step, &sealed],
        )
        .await?;
    if rows.is_empty() {
        return Ok(None);
    }
    let codes = store_backup_codes(&tx, key, user_id).await?;
    tx.commit().await?;
    Ok(Some(codes))
}

/// New backup codes instead of the old ones; `None` when it's off (`renewBackupCodes`).
///
/// # Errors
/// The database fails.
pub async fn renew_backup_codes(
    client: &mut deadpool_postgres::Client,
    key: &DataKey,
    user_id: Uuid,
) -> Result<Option<Vec<String>>, ApiError> {
    if !is_on(&***client, user_id).await? {
        return Ok(None);
    }
    let tx = tokio_postgres::Client::transaction(&mut *client).await?;
    let codes = store_backup_codes(&tx, key, user_id).await?;
    tx.commit().await?;
    Ok(Some(codes))
}

/// `turnOff`: the factor, its backup codes and pending logins.
///
/// # Errors
/// The database fails.
pub async fn turn_off(
    client: &mut deadpool_postgres::Client,
    user_id: Uuid,
) -> Result<(), ApiError> {
    let tx = tokio_postgres::Client::transaction(&mut *client).await?;
    for table in ["totp_factors", "totp_backup_codes", "totp_challenges"] {
        tx.execute(
            &format!("delete from {table} where user_id = $1"),
            &[&user_id],
        )
        .await?;
    }
    tx.commit().await?;
    Ok(())
}

/// What a right code was (`checkCode`).
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Used {
    /// The authenticator app's
    App,
    /// A backup code (now used up)
    Backup,
}

/// Checks the app's code (each step once) or a backup code (`checkCode`).
///
/// # Errors
/// The database fails, or the secret doesn't open.
pub async fn check_code(
    db: &impl GenericClient,
    key: &DataKey,
    user_id: Uuid,
    code: &str,
    now: i64,
) -> Result<Option<Used>, ApiError> {
    let row = db
        .query_opt(
            "select secret_enc, last_step from totp_factors
             where user_id = $1 and confirmed_at is not null",
            &[&user_id],
        )
        .await?;
    let Some(row) = row else { return Ok(None) };
    let sealed: Option<Vec<u8>> = row.try_get("secret_enc")?;
    let last: i64 = row.try_get("last_step")?;
    let step = match sealed {
        Some(sealed) => match_step(&key.open(&totp_context(user_id), &sealed)?, code, now, last),
        None => None,
    };
    if let Some(step) = step {
        let used = db
            .query(
                "update totp_factors set last_step = $2
                 where user_id = $1 and last_step < $2 returning user_id",
                &[&user_id, &step],
            )
            .await?;
        return Ok((!used.is_empty()).then_some(Used::App));
    }
    if normalize_backup_code(code).len() != 10 {
        return Ok(None);
    }
    let used = db
        .query(
            "delete from totp_backup_codes where user_id = $1 and code_hash in ($2, $3)
             returning user_id",
            &[
                &user_id,
                &backup_hash(key, user_id, code)?,
                &old_backup_hash(code),
            ],
        )
        .await?;
    Ok((!used.is_empty()).then_some(Used::Backup))
}

/// The login's pending second step: a token the password login answers with
/// (`createChallenge`).
///
/// # Errors
/// The database fails.
pub async fn create_challenge(db: &impl GenericClient, user_id: Uuid) -> Result<String, ApiError> {
    let token = crate::auth::new_token();
    db.execute("delete from totp_challenges where expires_at < now()", &[])
        .await?;
    db.execute(
        &format!(
            "insert into totp_challenges (token_hash, user_id, expires_at)
             values ($1, $2, now() + {CHALLENGE_TTL_MS} * interval '1 millisecond')"
        ),
        &[&hash_token(&token), &user_id],
    )
    .await?;
    Ok(token)
}

/// How answering the second step went (`answerChallenge`).
#[derive(Debug, PartialEq, Eq)]
pub enum Answer {
    /// Signed in, with the app or a backup code
    Done(Uuid, Used),
    /// Unknown, expired, or out of attempts
    Expired,
    /// The wrong code
    Wrong,
    /// The user's codes are throttled
    TooMany,
}

/// The code for a pending login; `take` counts an attempt for the user (false: throttled). After
/// [`Answer::Done`], [`finish_challenge`] uses it up.
///
/// # Errors
/// The database fails, or the secret doesn't open.
pub async fn answer_challenge<F, Fut>(
    db: &impl GenericClient,
    key: &DataKey,
    token: &str,
    code: &str,
    take: F,
    now: i64,
) -> Result<Answer, ApiError>
where
    F: FnOnce(Uuid) -> Fut,
    Fut: Future<Output = Result<bool, ApiError>>,
{
    let row = db
        .query_opt(
            "update totp_challenges set attempts = attempts + 1
             where token_hash = $1 and expires_at > now() and attempts < $2
             returning user_id",
            &[&hash_token(token), &CHALLENGE_ATTEMPTS],
        )
        .await?;
    let Some(row) = row else {
        return Ok(Answer::Expired);
    };
    let user_id: Uuid = row.try_get("user_id")?;
    if !take(user_id).await? {
        return Ok(Answer::TooMany);
    }
    let Some(used) = check_code(db, key, user_id, code, now).await? else {
        return Ok(Answer::Wrong);
    };
    Ok(Answer::Done(user_id, used))
}

/// Uses up the challenge of a second step that was right, in the transaction that makes its
/// session. False when a password change (which ends the logins with the old one) took it
/// meanwhile; one that comes now waits for the session, and ends it.
///
/// # Errors
/// The database fails.
pub async fn finish_challenge(
    tx: &tokio_postgres::Transaction<'_>,
    user_id: Uuid,
    token: &str,
) -> Result<bool, ApiError> {
    // The user first, as a password change locks them.
    tx.execute("select 1 from users where id = $1 for share", &[&user_id])
        .await?;
    let open = tx
        .execute(
            "delete from totp_challenges where token_hash = $1",
            &[&hash_token(token)],
        )
        .await?;
    Ok(open > 0)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn totp_matches_rfc_6238() {
        // RFC 6238 appendix B, SHA-1, the last six digits.
        let secret = b"12345678901234567890";
        for (seconds, code) in [
            (59, "287082"),
            (1_111_111_109, "081804"),
            (1_234_567_890, "005924"),
            (20_000_000_000, "353130"),
        ] {
            assert_eq!(totp_at(secret, seconds / STEP_SECONDS), code);
        }
        let now = 59_000;
        assert_eq!(match_step(secret, "287 082", now, 0), Some(1));
        assert_eq!(match_step(secret, "287082", now, 1), None, "used before");
        assert_eq!(match_step(secret, "28708", now, 0), None);
        assert_eq!(
            match_step(secret, "287082", now + 90_000, 0),
            None,
            "too late"
        );
    }

    #[test]
    fn secrets_uris_and_backup_codes() {
        assert_eq!(
            base32(b"12345678901234567890"),
            "GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ"
        );
        assert_eq!(base32(&[0xff]), "74");
        assert_eq!(
            otpauth_uri(b"12345678901234567890", "a+b@x.test", "Ensydo (x.test)"),
            "otpauth://totp/Ensydo%20(x.test)%3Aa%2Bb%40x.test?secret=GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ&issuer=Ensydo+%28x.test%29&algorithm=SHA1&digits=6&period=30"
        );
        let code = new_backup_code();
        assert_eq!(code.len(), 11);
        assert_eq!(normalize_backup_code(&code.to_uppercase()).len(), 10);
        assert_eq!(normalize_backup_code(" AbC-de "), "abcde");
    }
}
