//! What the instance's admins see and change: invitations (`apps/server/src/invitations.ts`), the
//! accounts' metadata, and the join requests of invite-only servers (pending-shares.ts
//! `joinRequests`). Emails are stored sealed with the data key; invitations keep only their
//! token's hash.

use deadpool_postgres::GenericClient;
use serde::Serialize;
use url::Url;
use uuid::Uuid;

use crate::auth::{hash_token, new_token};
use crate::billing::{self, PlanInfo};
use crate::data_key::DataKey;
use crate::db::iso;
use crate::error::ApiError;

/// How long an invitation link works: `INVITE_TTL_MS`, 14 days.
const INVITE_TTL_DAYS: i32 = 14;
/// Used and expired invitations stay listed this long.
const KEEP_DAYS: i32 = 30;

/// The join page's link for a token: in the fragment, so it never reaches a server's logs:
/// `joinLink`. The token is base64url, which `URLSearchParams` leaves as it is.
#[must_use]
pub fn join_link(app_url: &Url, token: &str) -> String {
    let mut link = app_url.join("/join").unwrap_or_else(|_| app_url.clone());
    link.set_fragment(Some(&format!("token={token}")));
    link.to_string()
}

/// A new invitation: its ID and its one-time token.
pub struct Invitation {
    /// Its ID.
    pub id: Uuid,
    /// The token (only its hash is stored).
    pub token: String,
}

/// Invites someone: a new one-time token. An open invitation to the same email is replaced, so
/// its old link stops working: `createInvitation`.
///
/// # Errors
/// The database fails.
pub async fn create_invitation(
    db: &mut deadpool_postgres::Client,
    key: &DataKey,
    email: &str,
    by: Option<Uuid>,
    name: Option<&str>,
    free_plan: bool,
) -> Result<Invitation, ApiError> {
    let token = new_token();
    let hmac = key.email_lookup(email)?;
    let sealed = key.seal_email(email)?;
    let tx = db.transaction().await?;
    tx.execute(
        "delete from invitations where email_hmac = $1 and used_at is null",
        &[&hmac],
    )
    .await?;
    tx.execute(
        "delete from invitations
         where coalesce(used_at, expires_at) < now() - make_interval(days => $1)",
        &[&KEEP_DAYS],
    )
    .await?;
    let row = tx
        .query_one(
            "insert into invitations (token_hash, email_enc, email_hmac, invited_by, inviter_name,
               expires_at, free_plan)
             values ($1, $2, $3, $4, $5,
               date_trunc('milliseconds', now()) + make_interval(hours => 24 * $6), $7)
             returning id",
            &[
                &hash_token(&token),
                &sealed,
                &hmac,
                &by,
                &name,
                &INVITE_TTL_DAYS,
                &free_plan,
            ],
        )
        .await?;
    tx.commit().await?;
    Ok(Invitation {
        id: row.try_get("id")?,
        token,
    })
}

/// An invitation in Settings › Server: `InvitationInfo`.
#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct InvitationInfo {
    id: String,
    email: String,
    created_at: String,
    expires_at: String,
    used_at: Option<String>,
    used_by: Option<String>,
    free_plan: bool,
}

/// An email column back, or None for null: `openEmail`.
fn open(key: &DataKey, sealed: Option<Vec<u8>>) -> Result<Option<String>, ApiError> {
    Ok(sealed.map(|s| key.open_email(&s)).transpose()?)
}

/// Open, used and recently expired invitations, newest first: `listInvitations`.
///
/// # Errors
/// The database fails, or an email doesn't open.
pub async fn list_invitations(
    db: &impl GenericClient,
    key: &DataKey,
) -> Result<Vec<InvitationInfo>, ApiError> {
    let sql = format!(
        "select i.id, i.email_enc, {created} as created_at, {expires} as expires_at,
           {used} as used_at, u.email_enc as used_by, i.free_plan
         from invitations i left join users u on u.id = i.used_by
         where coalesce(i.used_at, i.expires_at) > now() - make_interval(days => $1)
         order by i.created_at desc",
        created = iso("i.created_at"),
        expires = iso("i.expires_at"),
        used = iso("i.used_at"),
    );
    db.query(&sql, &[&KEEP_DAYS])
        .await?
        .into_iter()
        .map(|row| {
            let email: Vec<u8> = row.try_get("email_enc")?;
            Ok(InvitationInfo {
                id: row.try_get::<_, Uuid>("id")?.to_string(),
                email: key.open_email(&email)?,
                created_at: row.try_get("created_at")?,
                expires_at: row.try_get("expires_at")?,
                used_at: row.try_get("used_at")?,
                used_by: open(key, row.try_get("used_by")?)?,
                free_plan: row.try_get("free_plan")?,
            })
        })
        .collect()
}

/// Withdraws an open invitation; false if there's none with this ID: `withdrawInvitation`.
///
/// # Errors
/// The database fails.
pub async fn withdraw_invitation(db: &impl GenericClient, id: Uuid) -> Result<bool, ApiError> {
    let n = db
        .execute(
            "delete from invitations where id = $1 and used_at is null",
            &[&id],
        )
        .await?;
    Ok(n > 0)
}

/// An account in Settings › Server: `AccountInfo`.
#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AccountInfo {
    id: String,
    email: Option<String>,
    admin: bool,
    blocked: bool,
    sign_in: Vec<&'static str>,
    created_at: String,
    last_active_at: Option<String>,
    data_bytes: i64,
    file_bytes: i64,
    devices: i32,
    agents: i32,
    plan: Option<PlanInfo>,
}

/// Every person's account with what the server knows about it (agents are counted, not
/// listed): `listAccounts`. `now`: milliseconds since the epoch, for the plans.
///
/// # Errors
/// The database fails, or an email doesn't open.
pub async fn list_accounts(
    db: &impl tokio_postgres::GenericClient,
    key: &DataKey,
    now: i64,
) -> Result<Vec<AccountInfo>, ApiError> {
    let sql = format!(
        "with people as (select * from users where owner_id is null),
         owned as (
           select m.user_id, m.space_id from space_members m
           join people p on p.id = m.user_id where m.role = 'owner'),
         record_bytes as (
           select o.user_id, sum(octet_length(r.ciphertext)) as n
           from owned o join records r on r.space_id = o.space_id group by o.user_id),
         file_bytes as (
           select o.user_id, sum(f.size) as n
           from owned o join files f on f.space_id = o.space_id group by o.user_id)
         select p.id, p.email_enc, p.role = 'admin' as admin, p.blocked_at is not null as blocked,
           p.password_hash is not null as password,
           (select count(*)::int from passkeys k where k.user_id = p.id) as passkeys,
           {created} as created_at,
           (select {last_seen} from sessions s join users u on u.id = s.user_id
             where u.id = p.id or u.owner_id = p.id) as last_active,
           (select count(*)::int from sessions s where s.user_id = p.id and s.expires_at > now())
             as devices,
           (select count(*)::int from users a where a.owner_id = p.id) as agents,
           coalesce(rb.n, 0)::int8 as data_bytes, coalesce(fb.n, 0)::int8 as file_bytes
         from people p
         left join record_bytes rb on rb.user_id = p.id
         left join file_bytes fb on fb.user_id = p.id
         order by p.created_at, p.id",
        created = iso("p.created_at"),
        last_seen = iso("max(s.last_seen_at)"),
    );
    let rows = db.query(&sql, &[]).await?;
    let ids = rows
        .iter()
        .map(|row| row.try_get("id"))
        .collect::<Result<Vec<Uuid>, _>>()?;
    let plans = billing::billing_of(db, &ids).await?;
    rows.into_iter()
        .map(|row| {
            let id: Uuid = row.try_get("id")?;
            let mut sign_in = Vec::new();
            if row.try_get("password")? {
                sign_in.push("password");
            }
            if row.try_get::<_, i32>("passkeys")? > 0 {
                sign_in.push("passkey");
            }
            Ok(AccountInfo {
                id: id.to_string(),
                email: open(key, row.try_get("email_enc")?)?,
                admin: row.try_get("admin")?,
                blocked: row.try_get("blocked")?,
                sign_in,
                created_at: row.try_get("created_at")?,
                last_active_at: row.try_get("last_active")?,
                data_bytes: row.try_get("data_bytes")?,
                file_bytes: row.try_get("file_bytes")?,
                devices: row.try_get("devices")?,
                agents: row.try_get("agents")?,
                plan: billing::plan_info(plans.get(&id), now, None),
            })
        })
        .collect()
}

/// Why an admin change was refused: `AccountChangeError`.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum ChangeError {
    /// No such person.
    NotFound,
    /// The last admin can't lose the role.
    LastAdmin,
    /// Nobody blocks themselves.
    OwnAccount,
    /// A blocked person can't be made admin.
    Blocked,
}

impl ChangeError {
    /// The error code the API answers.
    #[must_use]
    pub fn code(self) -> &'static str {
        match self {
            Self::NotFound => "not_found",
            Self::LastAdmin => "last_admin",
            Self::OwnAccount => "self",
            Self::Blocked => "blocked",
        }
    }
}

/// Makes or removes an admin, blocks or unblocks a person. Blocking ends their and their
/// agents' sessions and takes the admin role: `updateAccount`.
///
/// # Errors
/// The database fails.
pub async fn update_account(
    db: &mut deadpool_postgres::Client,
    by: Uuid,
    id: Uuid,
    admin: Option<bool>,
    blocked: Option<bool>,
) -> Result<Option<ChangeError>, ApiError> {
    let tx = db.transaction().await?;
    // One change at a time, so two admins can't take each other's role at once.
    tx.execute(
        "select pg_advisory_xact_lock(hashtext('ensydo admin roles'))",
        &[],
    )
    .await?;
    let Some(user) = tx
        .query_opt(
            "select role = 'admin' as admin, blocked_at is not null as blocked
             from users where id = $1 and owner_id is null",
            &[&id],
        )
        .await?
    else {
        return Ok(Some(ChangeError::NotFound));
    };
    let was_admin: bool = user.try_get("admin")?;
    let was_blocked: bool = user.try_get("blocked")?;
    let now_blocked = blocked.unwrap_or(was_blocked);
    let now_admin = !now_blocked && admin.unwrap_or(was_admin);
    if blocked == Some(true) && id == by {
        return Ok(Some(ChangeError::OwnAccount));
    }
    if admin == Some(true) && now_blocked {
        return Ok(Some(ChangeError::Blocked));
    }
    if was_admin && !now_admin {
        let row = tx
            .query_one(
                "select count(*)::int as n from users where role = 'admin' and blocked_at is null",
                &[],
            )
            .await?;
        if row.try_get::<_, i32>("n")? <= 1 {
            return Ok(Some(ChangeError::LastAdmin));
        }
    }
    let role = if now_admin { "admin" } else { "user" };
    tx.execute(
        "update users set role = $2,
           blocked_at = case when $3 then coalesce(blocked_at, now()) else null end
         where id = $1",
        &[&id, &role, &now_blocked],
    )
    .await?;
    if now_blocked && !was_blocked {
        tx.execute(
            "delete from sessions where user_id = $1
               or user_id in (select id from users where owner_id = $1)",
            &[&id],
        )
        .await?;
    }
    tx.commit().await?;
    Ok(None)
}

/// Someone asked the admins to invite this address: `JoinRequestInfo`.
#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct JoinRequest {
    email: String,
    requested_by: Vec<String>,
    created_at: String,
    invited_at: Option<String>,
}

/// The people someone wants to share a list with on an invite-only server: `joinRequests`.
///
/// # Errors
/// The database fails, or an email doesn't open.
pub async fn join_requests(
    db: &impl GenericClient,
    key: &DataKey,
) -> Result<Vec<JoinRequest>, ApiError> {
    let sql = format!(
        "select (array_agg(p.email_enc order by p.created_at))[1] as email_enc,
           array_agg(u.email_enc) as by,
           {created} as created_at,
           (select {invited} from invitations i
             where i.email_hmac = p.email_hmac and i.used_at is null and i.expires_at > now())
             as invited_at
         from pending_shares p join users u on u.id = p.from_user
         where p.via = 'admin' and p.expires_at > now()
           and not exists (
             select 1 from users x where x.email_hmac = p.email_hmac and x.owner_id is null)
         group by p.email_hmac order by min(p.created_at)",
        created = iso("min(p.created_at)"),
        invited = iso("max(i.created_at)"),
    );
    db.query(&sql, &[])
        .await?
        .into_iter()
        .map(|row| {
            let email: Vec<u8> = row.try_get("email_enc")?;
            let by: Vec<Option<Vec<u8>>> = row.try_get("by")?;
            let mut requested_by = std::collections::BTreeSet::new();
            for sealed in by.into_iter().flatten() {
                let email = key.open_email(&sealed)?;
                if !email.is_empty() {
                    requested_by.insert(email);
                }
            }
            Ok(JoinRequest {
                email: key.open_email(&email)?,
                requested_by: requested_by.into_iter().collect(),
                created_at: row.try_get("created_at")?,
                invited_at: row.try_get("invited_at")?,
            })
        })
        .collect()
}

/// An admin turns a request down: the pending shares asking for that address go:
/// `dismissJoinRequest`.
///
/// # Errors
/// The database fails.
pub async fn dismiss_join_request(
    db: &impl GenericClient,
    key: &DataKey,
    email: &str,
) -> Result<bool, ApiError> {
    let n = db
        .execute(
            "delete from pending_shares where email_hmac = $1 and via = 'admin'",
            &[&key.email_lookup(email)?],
        )
        .await?;
    Ok(n > 0)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_join_link_keeps_the_token_in_the_fragment() {
        let app = Url::parse("https://tasks.example.test/").unwrap();
        assert_eq!(
            join_link(&app, "abc-_9"),
            "https://tasks.example.test/join#token=abc-_9"
        );
    }
}
