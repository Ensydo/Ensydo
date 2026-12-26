//! A password account's login as it changes: a new password (a change or a reset link), the same
//! password on stronger parameters, the ways in a reset revokes, the reset links themselves, and
//! the move to a new address.

use ensydo_types::keys::{KdfParams, PutKeys};
use serde::Serialize;
use tokio_postgres::GenericClient;
use uuid::Uuid;

use crate::auth::{REAUTH_MS, hash_token, mark_authed, new_token, stored_kdf};
use crate::data_key::DataKey;
use crate::email_codes::{CodePurpose, use_email_code};
use crate::error::ApiError;
use http::StatusCode;

/// How long a password reset link works: `RESET_TTL_MS`.
pub const RESET_TTL_MS: i64 = 60 * 60_000;

fn blob_json(keys: &PutKeys) -> Result<String, ApiError> {
    serde_json::to_string(&keys.blob).map_err(|err| ApiError::Internal(format!("key blob: {err}")))
}

/// `rev` as the column holds it (`integer`); one past its range matches no row.
fn rev_of(keys: &PutKeys) -> i64 {
    i64::try_from(keys.rev).unwrap_or(i64::MAX)
}

/// The account's argon2 hash, if it has a password: `getPasswordHash`.
///
/// # Errors
/// The database fails.
pub async fn password_hash(
    db: &impl GenericClient,
    user_id: Uuid,
) -> Result<Option<String>, ApiError> {
    let row = db
        .query_opt("select password_hash from users where id = $1", &[&user_id])
        .await?;
    Ok(row.and_then(|r| r.get("password_hash")))
}

/// Whether the account's key blob has a login slot, which a new password must replace: without it
/// the password would sign in and open nothing.
async fn has_login_slot(tx: &impl GenericClient, user_id: Uuid) -> Result<bool, ApiError> {
    Ok(tx
        .query_opt(
            "select 1 from key_blobs where user_id = $1 and blob->'passphrase' ? 'login'",
            &[&user_id],
        )
        .await?
        .is_some())
}

/// The key blob with `rev` still stored gets `keys.blob`: whether it did.
async fn replace_blob(
    tx: &impl GenericClient,
    user_id: Uuid,
    keys: &PutKeys,
) -> Result<bool, ApiError> {
    let n = tx
        .execute(
            "update key_blobs set blob = $1::text::jsonb, rev = rev + 1, updated_at = now()
             where user_id = $2 and rev = $3::bigint",
            &[&blob_json(keys)?, &user_id, &rev_of(keys)],
        )
        .await?;
    Ok(n > 0)
}

/// Whether the session is still there, read once the caller has locked the user's row: a
/// password change that held the lock before has ended it.
async fn still_signed_in(
    tx: &impl GenericClient,
    user_id: Uuid,
    session: Uuid,
) -> Result<bool, ApiError> {
    Ok(tx
        .query_opt(
            "select 1 from sessions where id = $1 and user_id = $2",
            &[&session, &user_id],
        )
        .await?
        .is_some())
}

/// For a request that makes a way into the account or replaces its keys: goes on only while the
/// session that asked is still there, in the transaction that writes. Its check at the door is
/// from before the body came. Locks the user's row, so a password reset or change waits for this
/// one or is seen by it.
///
/// # Errors
/// 401 `unauthenticated` when the session has ended; the database fails.
pub async fn hold_session(
    tx: &impl GenericClient,
    user_id: Uuid,
    session: Uuid,
) -> Result<(), ApiError> {
    tx.execute(
        "select 1 from users where id = $1 for no key update",
        &[&user_id],
    )
    .await?;
    // The session's own row too: a sign-out takes no lock on the user's.
    let there = tx
        .query_opt(
            "select 1 from sessions where id = $1 and user_id = $2 and expires_at > now()
             for share",
            &[&session, &user_id],
        )
        .await?
        .is_some();
    if there {
        Ok(())
    } else {
        Err(ApiError::refused(
            StatusCode::UNAUTHORIZED,
            "unauthenticated",
        ))
    }
}

/// Whether the session may store a key blob, read once [`hold_session`] has locked the user's row:
/// an address changed since the check at the door has taken the sign-in back
/// ([`replace_email`]). Replacing one needs a recent sign-in; the first one with a login slot
/// needs one that wasn't taken back.
///
/// # Errors
/// 403 `reauth_required`; the database fails.
pub async fn hold_sign_in(
    tx: &impl GenericClient,
    session: Uuid,
    first: bool,
) -> Result<(), ApiError> {
    let secs = REAUTH_MS / 1000;
    let sql = if first {
        "select 1 from sessions where id = $1 and authed_at is distinct from '-infinity'".to_owned()
    } else {
        format!(
            "select 1 from sessions
             where id = $1 and authed_at > now() - make_interval(secs => {secs})"
        )
    };
    if tx.query_opt(&sql, &[&session]).await?.is_some() {
        Ok(())
    } else {
        Err(ApiError::refused(StatusCode::FORBIDDEN, "reauth_required"))
    }
}

/// The session proved its person with the password `proven` is the hash of ([`mark_authed`]),
/// unless the password or the address changed since: whether it still counts.
///
/// # Errors
/// The database fails.
pub async fn mark_proven(
    db: &mut deadpool_postgres::Client,
    user_id: Uuid,
    session: Uuid,
    proven: &str,
) -> Result<bool, ApiError> {
    let tx = tokio_postgres::Client::transaction(&mut *db).await?;
    // The lock holds a change back until this is written, for it to take back.
    let same = tx
        .query_opt(
            "select 1 from users where id = $1 and password_hash = $2 for share",
            &[&user_id, &proven],
        )
        .await?
        .is_some();
    if same {
        mark_authed(&tx, session).await?;
        tx.commit().await?;
    }
    Ok(same)
}

/// Sets a new password and ends the user's other sessions (all of them without `keep`). With
/// `keys`, the key blob changes in the same transaction if its `rev` still matches; false (and
/// nothing changed) if it doesn't, if `keep` was ended meanwhile (a reset or another change
/// came first, and this one is from before it), if a change (`keep`) comes without `keys` though
/// the blob has a login slot by now, or if the hash isn't `old_hash` any more (with one: the
/// address changed meanwhile, and the new password's keys are from the old one). `keep` has just
/// proven its person: `setPassword`.
///
/// # Errors
/// The database fails.
pub async fn set_password(
    db: &mut deadpool_postgres::Client,
    user_id: Uuid,
    old_hash: Option<&str>,
    password_hash: &str,
    kdf: Option<&KdfParams>,
    keep: Option<Uuid>,
    keys: Option<&PutKeys>,
) -> Result<bool, ApiError> {
    let tx = tokio_postgres::Client::transaction(&mut *db).await?;
    let users = tx
        .execute(
            "update users set password_hash = $1, password_labels = 2, login_kdf = $2::jsonb
             where id = $3 and ($4::text is null or password_hash = $4)",
            &[&password_hash, &stored_kdf(kdf)?, &user_id, &old_hash],
        )
        .await?;
    if users == 0 {
        return Ok(false);
    }
    if let Some(keep) = keep
        && !still_signed_in(&tx, user_id, keep).await?
    {
        return Ok(false);
    }
    let moved = match keys {
        Some(keys) => replace_blob(&tx, user_id, keys).await?,
        // A reset (or the admin's) without keys leaves the slot for the recovery key.
        None => keep.is_none() || !has_login_slot(&tx, user_id).await?,
    };
    if !moved {
        return Ok(false);
    }
    // Logins waiting for their second step proved the old password.
    tx.execute(
        "delete from totp_challenges where user_id = $1",
        &[&user_id],
    )
    .await?;
    tx.execute(
        "delete from sessions where user_id = $1 and id is distinct from $2",
        &[&user_id, &keep],
    )
    .await?;
    tx.execute(
        "delete from password_resets where user_id = $1",
        &[&user_id],
    )
    .await?;
    if let Some(keep) = keep {
        mark_authed(&tx, keep).await?;
    }
    tx.commit().await?;
    Ok(true)
}

/// The same password on stronger parameters: the new hash replaces `old_hash` unless the
/// password changed meanwhile, and with `keys` the blob (its login slot wrapped again) too, if
/// its `rev` still matches. Without `keys` only when the blob has no login slot. Sessions stay.
/// False (and nothing changed) if either moved on: `strengthenPassword`.
///
/// # Errors
/// The database fails.
pub async fn strengthen_password(
    db: &mut deadpool_postgres::Client,
    user_id: Uuid,
    old_hash: &str,
    new_hash: &str,
    kdf: &KdfParams,
    keys: Option<&PutKeys>,
) -> Result<bool, ApiError> {
    let tx = tokio_postgres::Client::transaction(&mut *db).await?;
    let users = tx
        .execute(
            "update users set password_hash = $1, password_labels = 2, login_kdf = $2::jsonb
             where id = $3 and password_hash = $4",
            &[&new_hash, &stored_kdf(Some(kdf))?, &user_id, &old_hash],
        )
        .await?;
    if users == 0 {
        return Ok(false);
    }
    let moved = match keys {
        Some(keys) => replace_blob(&tx, user_id, keys).await?,
        None => !has_login_slot(&tx, user_id).await?,
    };
    if !moved {
        return Ok(false);
    }
    tx.commit().await?;
    Ok(true)
}

/// What a reset revoked, for the user to hear about (`revoked` in the answer).
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Revoked {
    /// API keys (with their sessions).
    pub api_keys: i32,
    /// Agents signed out (or their pairing codes withdrawn).
    pub agents: i32,
    /// Passkeys removed.
    pub passkeys: i32,
}

impl Revoked {
    /// Whether anything went.
    #[must_use]
    pub const fn any(&self) -> bool {
        self.api_keys != 0 || self.agents != 0 || self.passkeys != 0
    }
}

/// After a password reset: every API key (with its sessions), every agent's sessions, keys and
/// open pairing codes, every passkey but `keep` (kept only if it signed in within a reset link's
/// lifetime), and the user's own sessions: `revokeWaysIn` with `passkeys: { keep }`.
///
/// # Errors
/// The database fails.
pub async fn revoke_ways_in(
    db: &impl GenericClient,
    user_id: Uuid,
    keep: Option<&str>,
) -> Result<Revoked, ApiError> {
    revoke(db, user_id, true, keep).await
}

/// [`revoke_ways_in`] but every passkey stays (the admin CLI's `set-password`, where the admin
/// vouches for the person): `revokeWaysIn` with `passkeys: false`.
///
/// # Errors
/// The database fails.
pub async fn revoke_ways_in_but_passkeys(
    db: &impl GenericClient,
    user_id: Uuid,
) -> Result<Revoked, ApiError> {
    revoke(db, user_id, false, None).await
}

async fn revoke(
    db: &impl GenericClient,
    user_id: Uuid,
    passkeys: bool,
    keep: Option<&str>,
) -> Result<Revoked, ApiError> {
    let row = db
        .query_one(
            "with keys as (delete from api_keys where user_id = $1 returning id),
             agent_keys as (
               delete from api_keys where user_id in (select id from users where owner_id = $1)
               returning user_id),
             signed_out as (
               delete from sessions where user_id in (select id from users where owner_id = $1)
               returning user_id),
             codes as (
               delete from handshakes where kind = 'pairing' and user_id = $1 returning agent_id),
             passkeys as (
               delete from passkeys where $4 and user_id = $1
                 and (id is distinct from $2::text or last_used_at is null
                   or last_used_at <= now() - $3::bigint * interval '1 millisecond')
               returning id),
             own as (delete from sessions where user_id = $1 returning id)
             select (select count(*) from keys)::int as api_keys,
               (select count(*) from (select user_id from signed_out
                  union select agent_id from codes
                  union select user_id from agent_keys) a)::int as agents,
               (select count(*) from passkeys)::int as passkeys",
            &[&user_id, &keep, &RESET_TTL_MS, &passkeys],
        )
        .await?;
    // Again: a sign-in with one of these that was under way held its removal back, and the
    // statement above didn't see its session yet.
    db.execute(
        "delete from sessions where user_id = $1
           or user_id in (select id from users where owner_id = $1)",
        &[&user_id],
    )
    .await?;
    Ok(Revoked {
        api_keys: row.try_get("api_keys")?,
        agents: row.try_get("agents")?,
        passkeys: row.try_get("passkeys")?,
    })
}

/// A one-time reset token for the password account with this (lower-cased) email, `None` when
/// there's none. The same two statements run either way, so how long it takes doesn't tell
/// whether the account exists: `createPasswordReset`.
///
/// # Errors
/// The database fails.
pub async fn create_password_reset(
    db: &impl GenericClient,
    key: &DataKey,
    email: &str,
) -> Result<Option<String>, ApiError> {
    let token = new_token();
    let made = db
        .execute(
            "insert into password_resets (token_hash, user_id, expires_at)
             select $1, id, now() + $3::bigint * interval '1 millisecond' from users
             where email_hmac = $2 and owner_id is null",
            &[
                &hash_token(&token),
                &key.email_lookup(email)?,
                &RESET_TTL_MS,
            ],
        )
        .await?;
    db.execute("delete from password_resets where expires_at < now()", &[])
        .await?;
    Ok((made > 0).then_some(token))
}

/// The user a reset token is for, without using it up: `peekPasswordReset`.
///
/// # Errors
/// The database fails.
pub async fn peek_password_reset(
    db: &impl GenericClient,
    key: &DataKey,
    token: &str,
    email: &str,
) -> Result<Option<Uuid>, ApiError> {
    let row = db
        .query_opt(
            "select r.user_id from password_resets r join users u on u.id = r.user_id
             where r.token_hash = $1 and r.expires_at > now()
               and u.email_hmac = $2 and u.owner_id is null",
            &[&hash_token(token), &key.email_lookup(email)?],
        )
        .await?;
    Ok(row.map(|r| r.get("user_id")))
}

/// Uses up a reset token: its user if it's valid, unexpired and the password account with this
/// email's: `takePasswordReset`.
///
/// # Errors
/// The database fails.
pub async fn take_password_reset(
    db: &impl GenericClient,
    key: &DataKey,
    token: &str,
    email: &str,
) -> Result<Option<Uuid>, ApiError> {
    let row = db
        .query_opt(
            "delete from password_resets r using users u
             where r.token_hash = $1 and r.expires_at > now() and u.id = r.user_id
               and u.email_hmac = $2 and u.owner_id is null
             returning r.user_id",
            &[&hash_token(token), &key.email_lookup(email)?],
        )
        .await?;
    Ok(row.map(|r| r.get("user_id")))
}

/// The user has shown they own their address (a reset link): `markEmailVerified`.
///
/// # Errors
/// The database fails.
pub async fn mark_email_verified(db: &impl GenericClient, user_id: Uuid) -> Result<(), ApiError> {
    db.execute(
        "update users set email_verified = true where id = $1 and email_enc is not null",
        &[&user_id],
    )
    .await?;
    Ok(())
}

/// Why [`replace_email`] changed nothing.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum MoveRefused {
    /// Another account has the address.
    EmailTaken,
    /// The key blob's `rev` moved on (or the account is gone).
    KeysChanged,
    /// The code was used by another change meanwhile, or ran out.
    ExpiredCode,
}

impl MoveRefused {
    /// The answer's `error`.
    #[must_use]
    pub const fn code(self) -> &'static str {
        match self {
            Self::EmailTaken => "email_taken",
            Self::KeysChanged => "keys_changed",
            Self::ExpiredCode => "expired_code",
        }
    }
}

/// The new login of an email change: `NewLogin` (email-change.ts).
#[derive(Debug, Clone, Copy)]
pub struct NewLogin<'a> {
    /// The hash of the authKey derived from the new address.
    pub password_hash: &'a str,
    /// What it was derived with (`None`: `LOGIN_KDF`).
    pub kdf: Option<&'a KdfParams>,
    /// The key blob with the login slot wrapped for the new address.
    pub keys: Option<&'a PutKeys>,
    /// The code mailed to the new address, checked before: used up with the move.
    pub code: Option<&'a str>,
}

/// Moves the account to `email` with its new login in one transaction; pending shares sent to
/// the old address follow only when that one was confirmed: `replaceEmail`. Refused when
/// `session`, which asked, was ended meanwhile. The sessions stay, but with `authed_at` at
/// `-infinity`: only the password proves them again ([`mark_proven`]) before they replace the key
/// blob, since what they hold may be keys derived from the old address. The one that asked too:
/// another tab of the same browser shares it.
///
/// # Errors
/// The database fails.
pub async fn replace_email(
    db: &mut deadpool_postgres::Client,
    key: &DataKey,
    user_id: Uuid,
    email: &str,
    login: NewLogin<'_>,
    verified: bool,
    session: Uuid,
) -> Result<Result<(), MoveRefused>, ApiError> {
    let tx = tokio_postgres::Client::transaction(&mut *db).await?;
    let Some(row) = tx
        .query_opt(
            "select email_enc, email_verified from users where id = $1 for update",
            &[&user_id],
        )
        .await?
    else {
        return Ok(Err(MoveRefused::KeysChanged));
    };
    if !still_signed_in(&tx, user_id, session).await? {
        return Ok(Err(MoveRefused::KeysChanged));
    }
    let old_enc: Option<Vec<u8>> = row.try_get("email_enc")?;
    let old_verified: bool = row.try_get("email_verified")?;
    let old = match old_enc {
        Some(sealed) => Some(key.open_email(&sealed)?.to_lowercase()),
        None => None,
    };
    let to = key.email_lookup(email)?;
    if tx
        .query_opt(
            "select 1 from users where email_hmac = $1 and id <> $2",
            &[&to, &user_id],
        )
        .await?
        .is_some()
    {
        return Ok(Err(MoveRefused::EmailTaken));
    }
    tx.execute(
        "update users set email_enc = $1, email_hmac = $2, oidc_sub_hmac = null,
           password_hash = $3, password_labels = 2, login_kdf = $4::jsonb, email_verified = $5
         where id = $6 and owner_id is null",
        &[
            &key.seal_email(email)?,
            &to,
            &login.password_hash,
            &stored_kdf(login.kdf)?,
            &verified,
            &user_id,
        ],
    )
    .await?;
    let moved = match login.keys {
        Some(keys) => replace_blob(&tx, user_id, keys).await?,
        None => !has_login_slot(&tx, user_id).await?,
    };
    if !moved {
        return Ok(Err(MoveRefused::KeysChanged));
    }
    if let Some(code) = login.code
        && !use_email_code(&tx, key, CodePurpose::Change, email, Some(user_id), code).await?
    {
        return Ok(Err(MoveRefused::ExpiredCode));
    }
    tx.execute(
        "update sessions set authed_at = '-infinity' where user_id = $1 and api_key_id is null",
        &[&user_id],
    )
    .await?;
    // Logins waiting for their second step proved the password with the old address.
    tx.execute(
        "delete from totp_challenges where user_id = $1",
        &[&user_id],
    )
    .await?;
    if let Some(old) = old.filter(|old| old_verified && old != email) {
        // A list (or a group) shared with both addresses keeps the newer invitation.
        let from = key.email_lookup(&old)?;
        tx.execute(
            "delete from pending_shares p where p.email_hmac = $1 and exists (
               select 1 from pending_shares q where q.email_hmac = $2
                 and (q.space_id = p.space_id or q.group_id = p.group_id))",
            &[&from, &to],
        )
        .await?;
        tx.execute(
            "update pending_shares set email_enc = $1, email_hmac = $2 where email_hmac = $3",
            &[&key.seal_email(email)?, &to, &from],
        )
        .await?;
    }
    tx.execute(
        "delete from password_resets where user_id = $1",
        &[&user_id],
    )
    .await?;
    tx.commit().await?;
    Ok(Ok(()))
}
