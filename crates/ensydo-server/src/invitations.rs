//! The links that create an account where sign-up alone wouldn't: an admin's invitation
//! (`invitations.ts`: looked at and used up; making them is the admin routes'), a pending
//! share's sign-up link (`pending-shares.ts`, on open sign-up only), the setup link for a new
//! instance's first admin (`setup-token.ts`), and the one-time handles that carry an invitation
//! through Google Play (`join-handles.ts`).

use base64ct::{Base64UrlUnpadded, Encoding};
use serde::Serialize;
use sha2::{Digest, Sha256};
use subtle::ConstantTimeEq;
use tokio_postgres::GenericClient;
use uuid::Uuid;

use crate::auth::{hash_token, labelled_key, open_with, seal_with};
use crate::data_key::DataKey;
use crate::error::ApiError;

/// How long an invitation link (and a join handle) works: `INVITE_TTL_MS`.
pub const INVITE_TTL_MS: i64 = 14 * 24 * 60 * 60_000;

/// What the join page shows for a token: `InvitationPreview`.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct Preview {
    /// Who invited (their name or address); `null` for the setup link.
    pub from: Option<String>,
    /// The address it was sent to; empty for the setup link.
    pub email: String,
}

fn open_email(key: &DataKey, sealed: Option<Vec<u8>>) -> Result<Option<String>, ApiError> {
    Ok(sealed.map(|s| key.open_email(&s)).transpose()?)
}

/// An admin's invitation, if it's unused and unexpired: `previewInvitation`.
///
/// # Errors
/// The database fails.
pub async fn preview_invitation(
    db: &impl GenericClient,
    key: &DataKey,
    token: &str,
) -> Result<Option<Preview>, ApiError> {
    let Some(row) = db
        .query_opt(
            "select i.email_enc, i.inviter_name, u.email_enc as by
             from invitations i left join users u on u.id = i.invited_by
             where i.token_hash = $1 and i.used_at is null and i.expires_at > now()",
            &[&hash_token(token)],
        )
        .await?
    else {
        return Ok(None);
    };
    let name: Option<String> = row.try_get("inviter_name")?;
    let from = match name {
        Some(name) => Some(name),
        None => open_email(key, row.try_get("by")?)?,
    };
    Ok(Some(Preview {
        from,
        email: key.open_email(&row.try_get::<_, Vec<u8>>("email_enc")?)?,
    }))
}

/// Uses up an invitation for a new account: the address it was sent to. One with a free plan
/// gives it to the account: `useInvitation`.
///
/// # Errors
/// The database fails.
pub async fn use_invitation(
    tx: &impl GenericClient,
    key: &DataKey,
    token: &str,
    user_id: Uuid,
) -> Result<Option<String>, ApiError> {
    let Some(row) = tx
        .query_opt(
            "update invitations set used_by = $1, used_at = now()
             where token_hash = $2 and used_at is null and expires_at > now()
             returning email_enc, free_plan, invited_by",
            &[&user_id, &hash_token(token)],
        )
        .await?
    else {
        return Ok(None);
    };
    if row.try_get::<_, bool>("free_plan")? {
        let by: Option<Uuid> = row.try_get("invited_by")?;
        // billing.ts personAccount, then the grant.
        tx.execute(
            "insert into billing_accounts (kind, person_id)
             select 'person', id from users where id = $1 and owner_id is null
             on conflict (person_id) do nothing",
            &[&user_id],
        )
        .await?;
        tx.execute(
            "insert into grants (account_id, kind, given_by)
             select a.id, 'free', $2 from billing_accounts a
             where a.person_id = $1 and not exists (
               select 1 from grants where account_id = a.id and kind = 'free')",
            &[&user_id, &by],
        )
        .await?;
    }
    Ok(Some(
        key.open_email(&row.try_get::<_, Vec<u8>>("email_enc")?)?,
    ))
}

/// A pending share's sign-up link, if it still works: `previewPendingToken`.
///
/// # Errors
/// The database fails.
pub async fn preview_pending_token(
    db: &impl GenericClient,
    key: &DataKey,
    token: &str,
) -> Result<Option<Preview>, ApiError> {
    let Some(row) = db
        .query_opt(
            "select p.email_enc, u.email_enc as from from pending_shares p
             join users u on u.id = p.from_user
             where p.token_hash = $1 and p.via = 'email' and p.expires_at > now()",
            &[&hash_token(token)],
        )
        .await?
    else {
        return Ok(None);
    };
    Ok(Some(Preview {
        from: open_email(key, row.try_get("from")?)?,
        email: key.open_email(&row.try_get::<_, Vec<u8>>("email_enc")?)?,
    }))
}

/// Uses up a pending share's sign-up link: the address it was sent to. The pending share stays
/// until its invitation goes out: `usePendingToken`.
///
/// # Errors
/// The database fails.
pub async fn use_pending_token(
    tx: &impl GenericClient,
    key: &DataKey,
    token: &str,
) -> Result<Option<String>, ApiError> {
    let row = tx
        .query_opt(
            "update pending_shares set token_hash = null
             where token_hash = $1 and via = 'email' and expires_at > now()
             returning email_enc",
            &[&hash_token(token)],
        )
        .await?;
    Ok(match row {
        Some(row) => Some(key.open_email(&row.try_get::<_, Vec<u8>>("email_enc")?)?),
        None => None,
    })
}

/// Whether `given` is the setup token, compared in constant time on their SHA-256s:
/// `isSetupToken`.
#[must_use]
pub fn is_setup_token(setup_token: Option<&str>, given: Option<&str>) -> bool {
    match (setup_token, given) {
        (Some(token), Some(given)) if !token.is_empty() && !given.is_empty() => {
            Sha256::digest(token.as_bytes())
                .ct_eq(&Sha256::digest(given.as_bytes()))
                .into()
        }
        _ => false,
    }
}

/// Why the setup link refused an account: `SetupRefused`.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum SetupRefused {
    /// A token is set and this account would be the first admin without it.
    Required,
    /// The token came, but an admin exists.
    InvalidInvite,
}

/// In a new account's transaction, after its row went in with the first-admin role: whether it's
/// the setup account; refused when a token is set and this would be the first admin without
/// it, or when it came with the token but an admin exists: `setupAccount`.
///
/// # Errors
/// The database fails.
pub async fn setup_account(
    tx: &impl GenericClient,
    setup_token: Option<&str>,
    user_id: Uuid,
    given: Option<&str>,
) -> Result<Result<bool, SetupRefused>, ApiError> {
    if setup_token.is_none() {
        return Ok(Ok(false));
    }
    let admin = tx
        .query_opt(
            "select role = 'admin' as admin from users where id = $1",
            &[&user_id],
        )
        .await?
        .map(|r| r.try_get::<_, bool>("admin"))
        .transpose()?
        .unwrap_or(false);
    let with_token = is_setup_token(setup_token, given);
    if admin && !with_token {
        return Ok(Err(SetupRefused::Required));
    }
    if !with_token {
        return Ok(Ok(false));
    }
    if !admin {
        return Ok(Err(SetupRefused::InvalidInvite));
    }
    tracing::info!(
        "setup link used: the instance has its admin; remove ENSYDO_SETUP_TOKEN, it does nothing now"
    );
    Ok(Ok(true))
}

fn handle_key(handle: &str) -> [u8; 32] {
    labelled_key(b"ensydo join handle\0", handle)
}

/// A new handle for `token` (checked by the caller), valid as long as an invitation:
/// `createJoinHandle`.
///
/// # Errors
/// The database fails.
pub async fn create_join_handle(db: &impl GenericClient, token: &str) -> Result<String, ApiError> {
    let handle = Base64UrlUnpadded::encode_string(&crate::random::bytes::<32>());
    let sealed = seal_with(&handle_key(&handle), token.as_bytes())?;
    db.execute("delete from join_handles where expires_at < now()", &[])
        .await?;
    db.execute(
        "insert into join_handles (handle_hash, token_sealed, expires_at)
         values ($1, $2, now() + $3::bigint * interval '1 millisecond')",
        &[&hash_token(&handle), &sealed, &INVITE_TTL_MS],
    )
    .await?;
    Ok(handle)
}

/// Uses up a handle: its token, or `None` when it's unknown, used or expired:
/// `claimJoinHandle`.
///
/// # Errors
/// The database fails.
pub async fn claim_join_handle(
    db: &impl GenericClient,
    handle: &str,
) -> Result<Option<String>, ApiError> {
    let Some(row) = db
        .query_opt(
            "delete from join_handles where handle_hash = $1
             returning token_sealed, expires_at > now() as live",
            &[&hash_token(handle)],
        )
        .await?
    else {
        return Ok(None);
    };
    if !row.try_get::<_, bool>("live")? {
        return Ok(None);
    }
    let sealed: Vec<u8> = row.try_get("token_sealed")?;
    Ok(open_with(&handle_key(handle), &sealed).and_then(|t| String::from_utf8(t).ok()))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn setup_tokens() {
        assert!(is_setup_token(Some("abc"), Some("abc")));
        assert!(!is_setup_token(Some("abc"), Some("abd")));
        assert!(!is_setup_token(None, Some("abc")));
        assert!(!is_setup_token(Some("abc"), None));
        assert!(!is_setup_token(Some(""), Some("")));
    }
}
