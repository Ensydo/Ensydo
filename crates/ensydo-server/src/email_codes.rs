//! One-time codes that prove an email address.
//! 6 digits, mailed to the address, typed into the same screen that holds the password. A new
//! code replaces the one before for the same purpose, address and account.

use subtle::ConstantTimeEq as _;
use tokio_postgres::GenericClient;
use uuid::Uuid;

use crate::auth::hash_token;
use crate::data_key::DataKey;
use crate::error::ApiError;

/// What a code is for: `CodePurpose`.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum CodePurpose {
    /// Sign-up, before the account exists.
    Signup,
    /// An email change (the new address).
    Change,
    /// An account confirming the address it has.
    Confirm,
}

impl CodePurpose {
    /// The value `email_codes.purpose` and the code's hash use.
    #[must_use]
    pub const fn as_str(self) -> &'static str {
        match self {
            Self::Signup => "signup",
            Self::Change => "change",
            Self::Confirm => "confirm",
        }
    }
}

/// How long a code works: `CODE_TTL_MS`.
pub const CODE_TTL_MS: i64 = 15 * 60_000;
/// Wrong tries per code, then a new one is needed: `CODE_ATTEMPTS`.
pub const CODE_ATTEMPTS: i32 = 5;

fn code_hash(purpose: CodePurpose, email: &str, code: &str) -> Vec<u8> {
    hash_token(&format!(
        "ensydo email code\0{}\0{email}\0{code}",
        purpose.as_str()
    ))
}

/// A new code for `email` (lower-cased), returned for the mail: `createEmailCode`. Runs three
/// statements; pass a transaction to make them one (a pool's client runs them one by one).
///
/// # Errors
/// The database fails.
pub async fn create_email_code(
    db: &impl GenericClient,
    key: &DataKey,
    purpose: CodePurpose,
    email: &str,
    user_id: Option<Uuid>,
) -> Result<String, ApiError> {
    let code = format!("{:06}", crate::random::below(1_000_000));
    let hmac = key.email_lookup(email)?;
    db.execute("delete from email_codes where expires_at < now()", &[])
        .await?;
    db.execute(
        "delete from email_codes where purpose = $1 and email_hmac = $2
           and user_id is not distinct from $3",
        &[&purpose.as_str(), &hmac, &user_id],
    )
    .await?;
    db.execute(
        "insert into email_codes (purpose, email_hmac, user_id, code_hash, expires_at)
         values ($1, $2, $3, $4, now() + $5::bigint * interval '1 millisecond')",
        &[
            &purpose.as_str(),
            &hmac,
            &user_id,
            &code_hash(purpose, email, &code),
            &CODE_TTL_MS,
        ],
    )
    .await?;
    Ok(code)
}

/// [`create_email_code`] in one transaction of its own, on a pooled client.
///
/// # Errors
/// The database fails.
pub async fn create_email_code_tx(
    client: &mut deadpool_postgres::Client,
    key: &DataKey,
    purpose: CodePurpose,
    email: &str,
    user_id: Option<Uuid>,
) -> Result<String, ApiError> {
    let tx = tokio_postgres::Client::transaction(&mut *client).await?;
    let code = create_email_code(&tx, key, purpose, email, user_id).await?;
    tx.commit().await?;
    Ok(code)
}

/// What [`check_email_code`] found: `CodeCheck`.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum CodeCheck {
    /// Right.
    Ok,
    /// Wrong (it counted a try).
    Wrong,
    /// None, past its time or out of tries: ask for a new one.
    Expired,
}

/// Checks a code; with `use_it` it's used up when right (the change it was for goes ahead). A
/// wrong one counts a try; after `CODE_ATTEMPTS`, or once it's expired, it's `Expired`:
/// `checkEmailCode`.
///
/// # Errors
/// The database fails.
pub async fn check_email_code(
    db: &impl GenericClient,
    key: &DataKey,
    purpose: CodePurpose,
    email: &str,
    user_id: Option<Uuid>,
    code: &str,
    use_it: bool,
) -> Result<CodeCheck, ApiError> {
    let Some(row) = db
        .query_opt(
            "update email_codes set attempts = attempts + 1
             where purpose = $1 and email_hmac = $2 and user_id is not distinct from $3
               and expires_at > now() and attempts < $4
             returning id, code_hash",
            &[
                &purpose.as_str(),
                &key.email_lookup(email)?,
                &user_id,
                &CODE_ATTEMPTS,
            ],
        )
        .await?
    else {
        return Ok(CodeCheck::Expired);
    };
    let id: Uuid = row.try_get("id")?;
    let stored: Vec<u8> = row.try_get("code_hash")?;
    // JS's \s, then exactly 6 ASCII digits.
    let typed = typed(code);
    let digits = typed.len() == 6 && typed.bytes().all(|b| b.is_ascii_digit());
    if !digits || !bool::from(stored.ct_eq(&code_hash(purpose, email, &typed))) {
        return Ok(CodeCheck::Wrong);
    }
    // Right: the try doesn't count, and with `use_it` the code is gone.
    if use_it {
        db.execute("delete from email_codes where id = $1", &[&id])
            .await?;
    } else {
        db.execute(
            "update email_codes set attempts = attempts - 1 where id = $1",
            &[&id],
        )
        .await?;
    }
    Ok(CodeCheck::Ok)
}

/// Uses up a right code in the transaction of the change it was for, so a change refused for
/// another reason leaves it working. Whether it was still there ([`check_email_code`] with
/// `use_it` false was before): of two changes at once only one gets it.
///
/// # Errors
/// The database fails.
pub async fn use_email_code(
    tx: &impl GenericClient,
    key: &DataKey,
    purpose: CodePurpose,
    email: &str,
    user_id: Option<Uuid>,
    code: &str,
) -> Result<bool, ApiError> {
    let n = tx
        .execute(
            "delete from email_codes
             where purpose = $1 and email_hmac = $2 and user_id is not distinct from $3
               and code_hash = $4 and expires_at > now()",
            &[
                &purpose.as_str(),
                &key.email_lookup(email)?,
                &user_id,
                &code_hash(purpose, email, &typed(code)),
            ],
        )
        .await?;
    Ok(n == 1)
}

/// A code as typed, without its spaces.
fn typed(code: &str) -> String {
    code.chars().filter(|c| !is_js_space(*c)).collect()
}

/// What JS's `\s` matches (not U+0085, which Rust's `is_whitespace` has).
const fn is_js_space(c: char) -> bool {
    matches!(
        c,
        '\t' | '\n' | '\u{b}' | '\u{c}' | '\r' | ' ' | '\u{a0}' | '\u{1680}' | '\u{2000}'
            ..='\u{200a}'
                | '\u{2028}'
                | '\u{2029}'
                | '\u{202f}'
                | '\u{205f}'
                | '\u{3000}'
                | '\u{feff}'
    )
}
