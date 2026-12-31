//! Sharing lists between users of this instance. The server stores public keys and passes list keys from one user to another, encrypted
//! for the recipient; it decides who may do what but can't read what's passed.
//!
//! A refusal is an [`ApiError::Refused`] with sharing.ts' `ShareError` code and status; returned
//! inside a transaction it rolls it back, as a throw in `sql.begin` does.

use http::StatusCode;
use serde_json::{Map, Value, json};
use tokio_postgres::GenericClient;
use uuid::Uuid;

use super::pending::pending_done;
use crate::accounts::forget_key_version;
use crate::data_key::DataKey;
use crate::error::ApiError;
use crate::files::{Files, check_quota};
use crate::sync::limits;

/// sharing.ts `ShareError`
pub(super) const fn refused(status: StatusCode, code: &'static str) -> ApiError {
    ApiError::refused(status, code)
}

/// Open key shares kept per list, sender and member: `MAX_OPEN_KEY_SHARES`.
const MAX_OPEN_KEY_SHARES: i64 = 10;

/// An email column opened (`openEmail`): `None` for a null one.
pub(super) fn open_email(key: &DataKey, sealed: Option<&[u8]>) -> Result<Option<String>, ApiError> {
    sealed
        .map(|s| key.open_email(s))
        .transpose()
        .map_err(Into::into)
}

/// The user's role in a space of one of `kinds`, and its kind: spaces.ts `membership`.
pub(super) struct Membership {
    pub role: String,
    pub kind: String,
}

/// spaces.ts `membership`: the role and kind, if the user is in the live space.
pub(super) async fn membership(
    db: &impl GenericClient,
    space: Uuid,
    user: Uuid,
    kinds: &[&str],
) -> Result<Option<Membership>, ApiError> {
    let row = db
        .query_opt(
            "select m.role, s.kind from space_members m join spaces s on s.id = m.space_id
             where m.space_id = $1 and m.user_id = $2
               and s.kind = any($3) and s.deleted_at is null",
            &[&space, &user, &kinds],
        )
        .await?;
    row.map(|r| {
        Ok(Membership {
            role: r.try_get("role")?,
            kind: r.try_get("kind")?,
        })
    })
    .transpose()
}

/// sharing.ts' own `membership`: a list or a profile space.
async fn list_or_profile(
    db: &impl GenericClient,
    space: Uuid,
    user: Uuid,
) -> Result<Option<Membership>, ApiError> {
    membership(db, space, user, &["list", "profile"]).await
}

/// `putIdentity`: saves the user's public keys. The first of each stays, a different one is a
/// 409; a user registered before the KEM key existed adds it once, next to the same X25519 key.
pub(super) async fn put_identity(
    db: &impl GenericClient,
    user: Uuid,
    public_key: &str,
    kem_public_key: &str,
) -> Result<(), ApiError> {
    let row = db
        .query_opt(
            "insert into user_keys (user_id, public_key, kem_public_key, kem_at)
             values ($1, $2, $3, now())
             on conflict (user_id) do update set
               kem_public_key = coalesce(user_keys.kem_public_key, excluded.kem_public_key),
               kem_at = coalesce(user_keys.kem_at, excluded.kem_at)
               where user_keys.public_key = excluded.public_key
             returning kem_public_key",
            &[&user, &public_key, &kem_public_key],
        )
        .await?;
    let stored: Option<String> = row
        .map(|r| r.try_get("kem_public_key"))
        .transpose()?
        .flatten();
    if stored.as_deref() != Some(kem_public_key) {
        return Err(refused(StatusCode::CONFLICT, "identity_exists"));
    }
    Ok(())
}

/// `findUser`: a user with a public key and a verified email, by (lower-cased) email; not the
/// caller. Without user discovery only someone in a list with the asker now (yHxA385P).
pub(super) async fn find_user(
    db: &impl GenericClient,
    key: &DataKey,
    email: &str,
    me: Uuid,
    discovery: bool,
) -> Result<Option<Value>, ApiError> {
    let hmac = key.email_lookup(email)?;
    let row = db
        .query_opt(
            "select u.id, u.email_enc, k.public_key, k.kem_public_key from users u
             join user_keys k on k.user_id = u.id and k.kem_public_key is not null
             where u.email_hmac = $1 and u.email_verified and u.id <> $2
               and u.owner_id is null
               and ($3 or exists (
                 select 1 from space_members a join space_members b on b.space_id = a.space_id
                 join spaces s on s.id = a.space_id and s.kind = 'list' and s.deleted_at is null
                 where a.user_id = $2 and b.user_id = u.id))
             order by u.created_at limit 1",
            &[&hmac, &me, &discovery],
        )
        .await?;
    let Some(row) = row else {
        return Ok(None);
    };
    let id: Uuid = row.try_get("id")?;
    let email: Option<Vec<u8>> = row.try_get("email_enc")?;
    let public_key: String = row.try_get("public_key")?;
    let kem: Option<String> = row.try_get("kem_public_key")?;
    Ok(Some(json!({
        "id": id.to_string(),
        "email": open_email(key, email.as_deref())?,
        "publicKey": public_key,
        "kemPublicKey": kem,
    })))
}

/// `members`: the members and pending invitations of a list the user is in. A profile space's
/// others see only its owner and themselves.
pub(super) async fn members(
    db: &impl GenericClient,
    key: &DataKey,
    space: Uuid,
    me: Uuid,
    discovery: bool,
) -> Result<Value, ApiError> {
    let Some(membership) = list_or_profile(db, space, me).await? else {
        return Err(refused(StatusCode::NOT_FOUND, "not_found"));
    };
    let all = membership.kind != "profile" || membership.role == "owner";
    let rows = db
        .query(
            "select u.id, u.email_enc as email, coalesce(k.public_key, '') as public_key,
               k.kem_public_key, m.role, u.owner_id as agent_of, m.direct,
               coalesce((select array_agg(r.group_id order by r.group_id)
                 from space_member_groups r where r.space_id = m.space_id and r.user_id = m.user_id),
                 '{}') as groups
             from space_members m join users u on u.id = m.user_id
             left join user_keys k on k.user_id = u.id
             where m.space_id = $1 and ($2 or m.role = 'owner' or m.user_id = $3)
             order by m.created_at",
            &[&space, &all, &me],
        )
        .await?;
    let mut members = Vec::with_capacity(rows.len());
    for r in &rows {
        let email: Option<Vec<u8>> = r.try_get("email")?;
        let agent_of: Option<Uuid> = r.try_get("agent_of")?;
        let groups: Vec<Uuid> = r.try_get("groups")?;
        members.push(json!({
            "id": r.try_get::<_, Uuid>("id")?.to_string(),
            "email": open_email(key, email.as_deref())?,
            "publicKey": r.try_get::<_, String>("public_key")?,
            "kemPublicKey": r.try_get::<_, Option<String>>("kem_public_key")?,
            "role": r.try_get::<_, String>("role")?,
            "agentOf": agent_of.map(|a| a.to_string()),
            "direct": r.try_get::<_, bool>("direct")?,
            "groups": groups.iter().map(Uuid::to_string).collect::<Vec<_>>(),
        }));
    }
    let mut groups = Vec::new();
    let mut viewer_groups = Vec::new();
    for r in &db
        .query(
            "select group_id, role from space_groups where space_id = $1
             order by created_at, group_id",
            &[&space],
        )
        .await?
    {
        let group = r.try_get::<_, Uuid>("group_id")?.to_string();
        if viewer_of(r.try_get("role")?).is_some() {
            viewer_groups.push(group.clone());
        }
        groups.push(group);
    }
    let mut out = Map::new();
    out.insert("members".into(), Value::Array(members));
    if !groups.is_empty() {
        out.insert("groups".into(), json!(groups));
    }
    // The ones whose people join to look (TZUZD20X).
    if !viewer_groups.is_empty() {
        out.insert("viewerGroups".into(), json!(viewer_groups));
    }
    if !all {
        out.insert("invited".into(), json!([]));
        out.insert(
            "pending".into(),
            Value::Array(super::pending::pending_of(db, key, space, me, false, discovery).await?),
        );
        return Ok(Value::Object(out));
    }
    let rows = db
        .query(
            "select u.id, u.email_enc as email, k.public_key, k.kem_public_key,
               u.owner_id as agent_of, sh.from_user as invited_by, sh.role, sh.group_id,
               sh.group_invite_id is not null as bundled
             from space_shares sh
             join users u on u.id = sh.to_user join user_keys k on k.user_id = u.id
             where sh.space_id = $1 and sh.kind in ('invite', 'profile') order by sh.created_at",
            &[&space],
        )
        .await?;
    let mut invited = Vec::with_capacity(rows.len());
    for r in &rows {
        let email: Option<Vec<u8>> = r.try_get("email")?;
        let agent_of: Option<Uuid> = r.try_get("agent_of")?;
        let role: Option<String> = r.try_get("role")?;
        let mut u = Map::new();
        u.insert("id".into(), json!(r.try_get::<_, Uuid>("id")?.to_string()));
        u.insert("email".into(), json!(open_email(key, email.as_deref())?));
        u.insert(
            "publicKey".into(),
            json!(r.try_get::<_, String>("public_key")?),
        );
        u.insert(
            "kemPublicKey".into(),
            json!(r.try_get::<_, Option<String>>("kem_public_key")?),
        );
        u.insert("agentOf".into(), json!(agent_of.map(|a| a.to_string())));
        u.insert(
            "invitedBy".into(),
            json!(r.try_get::<_, Uuid>("invited_by")?.to_string()),
        );
        if viewer_of(role.as_deref()).is_some() {
            u.insert("role".into(), json!("viewer"));
        }
        // Because of a group: whoever sends the invitation again says so again. Not one that came
        // with the group's own: they aren't in the group yet, so it would be refused.
        if r.try_get("bundled")? {
            u.insert("bundled".into(), json!(true));
        } else if let Some(group) = r.try_get::<_, Option<Uuid>>("group_id")? {
            u.insert("groups".into(), json!([group.to_string()]));
        }
        invited.push(Value::Object(u));
    }
    out.insert("invited".into(), Value::Array(invited));
    let pending = if membership.kind == "list" {
        super::pending::pending_of(db, key, space, me, membership.role == "owner", discovery)
            .await?
    } else {
        Vec::new()
    };
    out.insert("pending".into(), Value::Array(pending));
    Ok(Value::Object(out))
}

/// A list key on its way to another user: `ShareRequestSchema`, checked.
pub(super) struct ShareRequest {
    pub to: Uuid,
    pub kind: &'static str,
    pub sealed: String,
    pub group: Option<Uuid>,
    pub role: Option<&'static str>,
    /// The key's version, as its sender says (apps from before don't).
    pub version: Option<i64>,
}

/// A stored role as an invitation carries it: `viewer`, or none for the usual editor.
pub(super) fn viewer_of(role: Option<&str>) -> Option<&'static str> {
    (role == Some("viewer")).then_some("viewer")
}

/// The role an invitation of `to` to `space` gets (TZUZD20X): what its sender asks for, but a
/// viewer whatever they ask when the group it's for joins to look, or when the address was invited
/// to look before it had an account. An open invitation to look stays one, unless the list's owner
/// says `editor`. So an app from before (it says no role) lets nobody do more than was meant.
pub(super) async fn invited_role(
    tx: &impl GenericClient,
    space: Uuid,
    to: Uuid,
    group: Option<Uuid>,
    asked: Option<&str>,
    by_owner: bool,
) -> Result<Option<&'static str>, ApiError> {
    if asked == Some("viewer") {
        return Ok(Some("viewer"));
    }
    let raises = by_owner && asked == Some("editor");
    let capped = tx
        .query_opt(
            "select 1 from space_groups
               where space_id = $1 and group_id = $3 and role = 'viewer'
             union all select 1 from pending_shares p join users u on u.email_hmac = p.email_hmac
               where p.space_id = $1 and u.id = $2 and p.role = 'viewer' and p.expires_at > now()
             union all select 1 from space_shares
               where space_id = $1 and to_user = $2 and kind = 'invite' and role = 'viewer'
                 and not $4
             limit 1",
            &[&space, &to, &group, &raises],
        )
        .await?;
    Ok(capped.map(|_| "viewer"))
}

/// `share`: passes a list key to another user: an invitation (an owner or editor, to someone
/// not in the list yet; replaces an earlier one), a new key version (the owner, to a member), or
/// the key of the sender's profile space. Returns the role an invitation got (`viewer` or none).
pub(super) async fn share(
    db: &mut deadpool_postgres::Object,
    space: Uuid,
    from: Uuid,
    req: &ShareRequest,
) -> Result<Option<&'static str>, ApiError> {
    // Share box v2 only (oy3ABmLw): `isShareBox`.
    if super::super::checks::first_byte(&req.sealed) != Some(2) {
        return Err(refused(StatusCode::UPGRADE_REQUIRED, "update"));
    }
    // Only an invitation says how its invitee joins (6p0xZrPZ).
    if req.role.is_some() && req.kind != "invite" {
        return Err(refused(StatusCode::BAD_REQUEST, "wrong_kind"));
    }
    // Only the owner's own key shares say it: an editor's number could stop every handover.
    if req.version.is_some() && req.kind != "key" {
        return Err(refused(StatusCode::BAD_REQUEST, "wrong_kind"));
    }
    let tx = db.transaction().await?;
    // One share at a time per space, and who may send what is read under it.
    tx.execute("select 1 from spaces where id = $1 for update", &[&space])
        .await?;
    let membership = list_or_profile(&*tx, space, from).await?;
    let role = membership.as_ref().map(|m| m.role.as_str());
    // Editors invite too; new key versions are the owner's.
    let may_invite = req.kind == "invite" && role == Some("editor");
    let Some(membership) = membership.filter(|m| m.role == "owner" || may_invite) else {
        return Err(refused(StatusCode::FORBIDDEN, "not_owner"));
    };
    if (membership.kind == "profile") != (req.kind == "profile") {
        return Err(refused(StatusCode::BAD_REQUEST, "wrong_kind"));
    }
    if req.to == from {
        return Err(refused(StatusCode::BAD_REQUEST, "self"));
    }
    let target = tx
        .query_opt(
            "select exists (select 1 from space_members where space_id = $1 and user_id = u.id)
               as member, u.owner_id
             from users u join user_keys k on k.user_id = u.id
             where u.id = $2 and k.kem_public_key is not null",
            &[&space, &req.to],
        )
        .await?;
    // Sealed to their post-quantum key: someone without one can't open it.
    let Some(target) = target else {
        return Err(refused(StatusCode::NOT_FOUND, "no_user"));
    };
    let member: bool = target.try_get("member")?;
    let owner_id: Option<Uuid> = target.try_get("owner_id")?;
    // Only its owner adds an agent to lists, and agents invite nobody.
    if req.kind == "invite" && owner_id.is_some_and(|o| o != from) {
        return Err(refused(StatusCode::FORBIDDEN, "not_your_agent"));
    }
    if req.kind == "invite" && is_agent(&*tx, from).await? {
        return Err(refused(StatusCode::FORBIDDEN, "agent_cannot_invite"));
    }
    if req.kind != "key" && member {
        return Err(refused(StatusCode::CONFLICT, "already_member"));
    }
    if req.kind == "key" && !member {
        return Err(refused(StatusCode::CONFLICT, "not_member"));
    }
    // A profile goes only to the people its owner shares a list with.
    if req.kind == "profile" && !share_a_list(&*tx, from, req.to).await? {
        return Err(refused(StatusCode::FORBIDDEN, "no_shared_list"));
    }
    // Because of a group (gpdH6hma): the list is shared with it and the invitee is in it.
    if let Some(group) = req.group {
        let link = tx
            .query_opt(
                "select 1 from space_groups sg
                 join group_members gm on gm.group_id = sg.group_id and gm.user_id = $1
                 where sg.space_id = $2 and sg.group_id = $3",
                &[&req.to, &space, &group],
            )
            .await?;
        if req.kind != "invite" || link.is_none() {
            return Err(refused(StatusCode::CONFLICT, "not_in_group"));
        }
    }
    // An editor's invitation doesn't replace someone else's.
    if req.kind == "invite" && membership.role == "editor" {
        let other = tx
            .query_opt(
                "select role from space_shares where space_id = $1 and to_user = $2
                   and kind = 'invite' and from_user <> $3",
                &[&space, &req.to, &from],
            )
            .await?;
        if let Some(other) = other {
            pending_done(&*tx, space, req.to).await?;
            tx.commit().await?;
            return Ok(viewer_of(other.try_get("role")?));
        }
    }
    let role = if req.kind == "invite" {
        let by_owner = membership.role == "owner";
        invited_role(&*tx, space, req.to, req.group, req.role, by_owner).await?
    } else {
        None
    };
    if req.kind != "key" {
        tx.execute(
            "delete from space_shares where space_id = $1 and to_user = $2 and kind = $3",
            &[&space, &req.to, &req.kind],
        )
        .await?;
    }
    tx.execute(
        "insert into space_shares (space_id, from_user, to_user, kind, sealed, group_id, role)
         values ($1, $2, $3, $4, $5, $6, $7)",
        &[
            &space,
            &from,
            &req.to,
            &req.kind,
            &req.sealed,
            &req.group,
            &role,
        ],
    )
    .await?;
    // Key shares pile up until the member's app takes them: only the sender's newest stay.
    if req.kind == "key" {
        tx.execute(
            "delete from space_shares where id in (
               select id from space_shares
               where space_id = $1 and from_user = $2 and to_user = $3 and kind = 'key'
               order by created_at desc, id desc offset $4)",
            &[&space, &from, &req.to, &MAX_OPEN_KEY_SHARES],
        )
        .await?;
        if let Some(version) = req.version {
            // (`greatest` passes over a null.)
            tx.execute(
                "update spaces set key_version = greatest(key_version, $2) where id = $1",
                &[&space, &version],
            )
            .await?;
        }
    }
    if req.kind == "invite" {
        pending_done(&*tx, space, req.to).await?;
    }
    tx.commit().await?;
    Ok(role)
}

/// `inviterMayInvite`: for a share `sh`, not an invitation, or one whose sender may still invite.
const INVITER_MAY_INVITE: &str = "(sh.kind <> 'invite' or exists (
  select 1 from space_members f where f.space_id = sh.space_id and f.user_id = sh.from_user
    and f.role in ('owner', 'editor')))";

/// `shareAList`: whether two users are members of a live list together.
async fn share_a_list(db: &impl GenericClient, a: Uuid, b: Uuid) -> Result<bool, ApiError> {
    Ok(db
        .query_opt(
            "select 1 from space_members m join spaces s on s.id = m.space_id
             join space_members o on o.space_id = m.space_id and o.user_id = $2
             where s.kind = 'list' and s.deleted_at is null and m.user_id = $1
             limit 1",
            &[&a, &b],
        )
        .await?
        .is_some())
}

/// `isAgent`
async fn is_agent(db: &impl GenericClient, user: Uuid) -> Result<bool, ApiError> {
    Ok(db
        .query_opt(
            "select 1 from users where id = $1 and owner_id is not null",
            &[&user],
        )
        .await?
        .is_some())
}

/// `incoming`: what other users sent this user: invitations only from someone who may still
/// invite, a list's new key also from an owner who handed it on and went (cF2edxRv).
pub(super) async fn incoming(
    db: &impl GenericClient,
    key: &DataKey,
    me: Uuid,
) -> Result<Vec<Value>, ApiError> {
    let query = format!(
        "select sh.id, sh.space_id, sh.kind, sh.sealed, sh.role, u.id as from_id,
           u.email_enc as from_email, k.public_key as from_key, k.kem_public_key as from_kem_key,
           u.owner_id as from_agent_of
         from space_shares sh join users u on u.id = sh.from_user
         join user_keys k on k.user_id = u.id
         join spaces s on s.id = sh.space_id and s.deleted_at is null
         join user_keys mine on mine.user_id = sh.to_user
         where sh.to_user = $1 and sh.group_invite_id is null and mine.kem_at <= sh.created_at
           and sh.sealed <> '' and {INVITER_MAY_INVITE}
         order by sh.created_at"
    );
    let rows = db.query(&query, &[&me]).await?;
    let mut shares = Vec::with_capacity(rows.len());
    for r in &rows {
        let email: Option<Vec<u8>> = r.try_get("from_email")?;
        let agent_of: Option<Uuid> = r.try_get("from_agent_of")?;
        let role: Option<String> = r.try_get("role")?;
        let mut share = Map::new();
        share.insert("id".into(), json!(r.try_get::<_, Uuid>("id")?.to_string()));
        share.insert(
            "spaceId".into(),
            json!(r.try_get::<_, Uuid>("space_id")?.to_string()),
        );
        share.insert("kind".into(), json!(r.try_get::<_, String>("kind")?));
        share.insert("sealed".into(), json!(r.try_get::<_, String>("sealed")?));
        if role.as_deref() == Some("viewer") {
            share.insert("role".into(), json!("viewer"));
        }
        share.insert(
            "from".into(),
            json!({
                "id": r.try_get::<_, Uuid>("from_id")?.to_string(),
                "email": open_email(key, email.as_deref())?,
                "publicKey": r.try_get::<_, String>("from_key")?,
                "kemPublicKey": r.try_get::<_, Option<String>>("from_kem_key")?,
                "agentOf": agent_of.map(|a| a.to_string()),
            }),
        );
        shares.push(Value::Object(share));
    }
    Ok(shares)
}

/// The members of a space, to notify.
pub(super) async fn member_ids(
    db: &impl GenericClient,
    space: Uuid,
) -> Result<Vec<Uuid>, ApiError> {
    db.query(
        "select user_id from space_members where space_id = $1",
        &[&space],
    )
    .await?
    .iter()
    .map(|r| r.try_get("user_id").map_err(Into::into))
    .collect()
}

/// `accept`: accepts an invitation (joins the list as an editor, or a viewer when it says so) or
/// someone's profile (as a viewer), or acknowledges a key. Returns the members to notify.
pub(super) async fn accept(
    db: &mut deadpool_postgres::Object,
    share: Uuid,
    me: Uuid,
) -> Result<Vec<Uuid>, ApiError> {
    let tx = db.transaction().await?;
    // The list's row first, as every change of members takes it.
    tx.execute(
        "select 1 from spaces where id = (
           select space_id from space_shares where id = $1 and to_user = $2) for update",
        &[&share, &me],
    )
    .await?;
    let query = format!(
        "delete from space_shares sh where id = $1 and to_user = $2
           and group_invite_id is null and {INVITER_MAY_INVITE}
         returning space_id, kind, group_id, role"
    );
    let Some(sh) = tx.query_opt(&query, &[&share, &me]).await? else {
        return Err(refused(StatusCode::NOT_FOUND, "not_found"));
    };
    let space: Uuid = sh.try_get("space_id")?;
    let kind: String = sh.try_get("kind")?;
    let group: Option<Uuid> = sh.try_get("group_id")?;
    let role: Option<String> = sh.try_get("role")?;
    if kind == "invite" || kind == "profile" {
        let live = tx
            .query_opt(
                "select 1 from spaces where id = $1 and deleted_at is null for update",
                &[&space],
            )
            .await?;
        if live.is_none() {
            return Err(refused(StatusCode::NOT_FOUND, "not_found"));
        }
        if kind == "profile" {
            tx.execute(
                "insert into space_members (space_id, user_id, role)
                 values ($1, $2, 'viewer')
                 on conflict do nothing",
                &[&space, &me],
            )
            .await?;
        } else {
            let role = if role.as_deref() == Some("viewer") {
                "viewer"
            } else {
                "editor"
            };
            join_space(&*tx, space, me, group, role).await?;
        }
    }
    let members = member_ids(&*tx, space).await?;
    tx.commit().await?;
    Ok(members)
}

/// groups.ts `joinSpace`: joins a list directly, or through the group it came from.
pub(super) async fn join_space(
    tx: &impl GenericClient,
    space: Uuid,
    user: Uuid,
    group: Option<Uuid>,
    role: &str,
) -> Result<(), ApiError> {
    tx.execute("select 1 from spaces where id = $1 for update", &[&space])
        .await?;
    // A group the list isn't shared with (any more) is no reason: directly.
    let mut group = group;
    if let Some(g) = group {
        let link = tx
            .query_opt(
                "select 1 from space_groups where space_id = $1 and group_id = $2",
                &[&space, &g],
            )
            .await?;
        if link.is_none() {
            group = None;
        }
    }
    // Joining again (through another group, or directly) never changes the role: whoever may only
    // look stays that until the owner says otherwise. An agent joins with no more than its person
    // may.
    let joined = tx
        .query_one(
            "insert into space_members (space_id, user_id, role, direct)
             values ($1, $2, case when exists (select 1 from users a
                 join space_members m on m.user_id = a.owner_id and m.space_id = $1
                 where a.id = $2 and m.role = 'viewer') then 'viewer' else $3 end, $4)
             on conflict (space_id, user_id) do update
               set direct = space_members.direct or excluded.direct
             returning role",
            &[&space, &user, &role, &group.is_none()],
        )
        .await?;
    if joined.try_get::<_, &str>("role")? == "viewer" {
        agents_look(tx, space, user).await?;
    }
    match group {
        Some(g) => {
            tx.execute(
                "insert into space_member_groups (space_id, user_id, group_id)
                 values ($1, $2, $3) on conflict do nothing",
                &[&space, &user, &g],
            )
            .await?;
        }
        None => {
            tx.execute(
                "delete from space_group_optouts where space_id = $1 and user_id = $2",
                &[&space, &user],
            )
            .await?;
        }
    }
    pending_done(tx, space, user).await
}

/// groups.ts `optOut`: someone left a list shared with groups they're in; those groups' people
/// don't invite them to it again.
pub(super) async fn opt_out(
    tx: &impl GenericClient,
    space: Uuid,
    user: Uuid,
) -> Result<(), ApiError> {
    tx.execute(
        "insert into space_group_optouts (space_id, user_id, group_id)
         select $1, $2, sg.group_id from space_groups sg
         join group_members gm on gm.group_id = sg.group_id and gm.user_id = $2
         where sg.space_id = $1
         on conflict do nothing",
        &[&space, &user],
    )
    .await?;
    Ok(())
}

/// `markRekey`: marks a list for a new key version (someone who held its key left it).
pub(super) async fn mark_rekey(tx: &impl GenericClient, space: Uuid) -> Result<(), ApiError> {
    tx.execute(
        "update spaces set rekey_at = now() where id = $1 and kind = 'list'",
        &[&space],
    )
    .await?;
    Ok(())
}

/// `decline`: declines an invitation (or drops a key). A declined invitation marks the list for
/// a new key.
pub(super) async fn decline(
    db: &mut deadpool_postgres::Object,
    share: Uuid,
    me: Uuid,
) -> Result<(), ApiError> {
    let tx = db.transaction().await?;
    // The list's row first, as in `accept`.
    tx.execute(
        "select 1 from spaces where id = (
           select space_id from space_shares where id = $1 and to_user = $2) for update",
        &[&share, &me],
    )
    .await?;
    let rows = tx
        .query(
            "delete from space_shares where id = $1 and to_user = $2
               and group_invite_id is null
             returning space_id, kind, group_id",
            &[&share, &me],
        )
        .await?;
    let Some(row) = rows.first() else {
        return Err(refused(StatusCode::NOT_FOUND, "not_found"));
    };
    let space: Uuid = row.try_get("space_id")?;
    let kind: String = row.try_get("kind")?;
    let group: Option<Uuid> = row.try_get("group_id")?;
    if kind == "invite" {
        mark_rekey(&*tx, space).await?;
    }
    // Declined what a group shared: not asked again (gpdH6hma).
    if group.is_some() {
        opt_out(&*tx, space, me).await?;
    }
    tx.commit().await?;
    Ok(())
}

/// Someone out of a list takes along what still reaches it for them: their agents (which act for
/// them, with a key of their own to it) and the invitations they sent by email. How many agents
/// went.
pub(super) async fn drop_agents(
    tx: &impl GenericClient,
    space: Uuid,
    user: Uuid,
) -> Result<u64, ApiError> {
    let gone = tx
        .execute(
            "delete from space_members where space_id = $1 and role <> 'owner'
               and user_id in (select id from users where owner_id = $2)",
            &[&space, &user],
        )
        .await?;
    tx.execute(
        "delete from space_shares where space_id = $1
           and (to_user in (select id from users where owner_id = $2)
             or from_user in (select id from users where owner_id = $2))",
        &[&space, &user],
    )
    .await?;
    tx.execute(
        "delete from pending_shares where space_id = $1 and from_user = $2",
        &[&space, &user],
    )
    .await?;
    Ok(gone)
}

/// `removeMember`: the owner removes someone else, or a member leaves; an invitation is withdrawn
/// the same way, by the owner or whoever sent it; a person takes their own agent out of any list.
/// The owner can't leave. Returns the users to notify.
pub(super) async fn remove_member(
    db: &mut deadpool_postgres::Object,
    space: Uuid,
    by: Uuid,
    user: Uuid,
) -> Result<Vec<Uuid>, ApiError> {
    let tx = db.transaction().await?;
    tx.execute("select 1 from spaces where id = $1 for update", &[&space])
        .await?;
    let Some(role) = list_or_profile(&*tx, space, by).await?.map(|m| m.role) else {
        return Err(refused(StatusCode::NOT_FOUND, "not_found"));
    };
    if by != user && role != "owner" {
        let invited = tx
            .query_opt(
                "select 1 from space_shares sh
                 where sh.space_id = $1 and sh.to_user = $2 and sh.from_user = $3
                   and sh.kind = 'invite' and not exists (
                     select 1 from space_members m where m.space_id = $1 and m.user_id = $2)",
                &[&space, &user, &by],
            )
            .await?
            .is_some();
        let agent = || async {
            tx.query_opt(
                "select 1 from users where id = $1 and owner_id = $2",
                &[&user, &by],
            )
            .await
            .map(|r| r.is_some())
        };
        if !invited && !agent().await? {
            return Err(refused(StatusCode::FORBIDDEN, "not_owner"));
        }
    }
    let target = if by == user {
        Some(role)
    } else {
        list_or_profile(&*tx, space, user).await?.map(|m| m.role)
    };
    if target.as_deref() == Some("owner") {
        return Err(refused(StatusCode::BAD_REQUEST, "owner_cannot_leave"));
    }
    let mut notify = member_ids(&*tx, space).await?;
    let gone = tx
        .execute(
            "delete from space_members where space_id = $1 and user_id = $2",
            &[&space, &user],
        )
        .await?;
    // The keys they sent stay (only an owner sends them, so they had handed the list on since):
    // nobody else can give the new owner one they haven't fetched yet (cF2edxRv).
    let shares = tx
        .query(
            "delete from space_shares where space_id = $1
               and (to_user = $2 or (from_user = $2 and kind <> 'key'))
             returning kind",
            &[&space, &user],
        )
        .await?;
    let invite_gone = shares
        .iter()
        .any(|r| r.try_get::<_, String>("kind").is_ok_and(|k| k == "invite"));
    if gone > 0 || invite_gone {
        mark_rekey(&*tx, space).await?;
    }
    let agents = drop_agents(&*tx, space, user).await?;
    if agents > 0 && gone == 0 && !invite_gone {
        mark_rekey(&*tx, space).await?;
    }
    // Left (or taken out of) a list shared with their groups: not invited to it again.
    opt_out(&*tx, space, user).await?;
    tx.commit().await?;
    if !notify.contains(&user) {
        notify.push(user);
    }
    Ok(notify)
}

/// Whether `owner`, who has just been given `space`, has room for it: what it brings (records,
/// their bytes, deleted records' markers, files, one more list) counts for its owner, and with it
/// there must be room for another record, or nothing new in it would sync. Full files only stop
/// a list that brings some.
async fn check_room(
    tx: &impl GenericClient,
    files: Option<&Files>,
    space: Uuid,
    owner: Uuid,
) -> Result<(), ApiError> {
    let row = tx
        .query_one(
            "select coalesce(sum(u.records), 0)::bigint as records,
               coalesce(sum(u.bytes), 0)::bigint as bytes,
               coalesce(sum(u.markers), 0)::bigint as markers,
               (select count(*) from space_members lm join spaces s on s.id = lm.space_id
                where lm.user_id = $1 and lm.role = 'owner' and s.kind = 'list'
                  and s.deleted_at is null)::bigint as lists,
               exists (select 1 from files where space_id = $2) as has_files
             from space_members m join space_usage u on u.space_id = m.space_id
             where m.user_id = $1 and m.role = 'owner'",
            &[&owner, &space],
        )
        .await?;
    let n = |name: &str| -> Result<u64, ApiError> {
        Ok(u64::try_from(row.try_get::<_, i64>(name)?).unwrap_or(0))
    };
    let over = n("records")? >= limits::RECORDS
        || n("bytes")? >= limits::RECORD_BYTES
        || n("markers")? >= limits::MARKERS
        || n("lists")? > limits::LISTS;
    if over {
        return Err(refused(StatusCode::PAYLOAD_TOO_LARGE, "no_room"));
    }
    if let Some(files) = files
        && row.try_get::<_, bool>("has_files")?
    {
        check_quota(tx, files, owner, 0)
            .await
            .map_err(|e| match e {
                ApiError::Refused { .. } => refused(StatusCode::PAYLOAD_TOO_LARGE, "no_room"),
                e => e,
            })?;
    }
    Ok(())
}

/// A handover: `space` goes from its owner `by` to the member `to`.
#[derive(Debug, Clone, Copy)]
pub(super) struct Handover {
    pub space: Uuid,
    pub by: Uuid,
    pub to: Uuid,
    /// The key version the owner told the members with (apps from before don't say).
    pub version: Option<i64>,
}

/// `makeOwner`: the owner hands a list to a person in it and becomes an editor. Refused when that
/// person's account has no room for it: it would stop syncing for everyone in it. Returns the
/// members to notify. Refused too when another device of the owner sent a newer key than the one
/// the members were told with (CmUuvtst): the app tells them again with a newer one, else that
/// device's and the new owner's next could be two keys of one version. `only_check`: the same
/// answer, but nothing changes; apps ask before they tell the members who the next owner is.
pub(super) async fn make_owner(
    db: &mut deadpool_postgres::Object,
    files: Option<&Files>,
    Handover {
        space,
        by,
        to,
        version,
    }: Handover,
    only_check: bool,
) -> Result<Vec<Uuid>, ApiError> {
    if to == by {
        return Err(refused(StatusCode::BAD_REQUEST, "self"));
    }
    let tx = db.transaction().await?;
    // One change to what the next owner owns at a time, so two lists can't both take the last
    // room. Users before spaces, as pushes and uploads. Not `for update`: an invitation holds the
    // space and then waits for its people's rows (foreign keys), which would be a deadlock.
    tx.execute(
        "select 1 from users where id = $1 for no key update",
        &[&to],
    )
    .await?;
    tx.execute("select 1 from spaces where id = $1 for update", &[&space])
        .await?;
    let Some(mine) = tx
        .query_opt(
            "select m.role from space_members m join spaces s on s.id = m.space_id
             where m.space_id = $1 and m.user_id = $2
               and s.kind = 'list' and s.deleted_at is null",
            &[&space, &by],
        )
        .await?
    else {
        return Err(refused(StatusCode::NOT_FOUND, "not_found"));
    };
    if mine.try_get::<_, String>("role")? != "owner" {
        return Err(refused(StatusCode::FORBIDDEN, "not_owner"));
    }
    let Some(target) = tx
        .query_opt(
            "select m.role, u.owner_id from space_members m join users u on u.id = m.user_id
             where m.space_id = $1 and m.user_id = $2",
            &[&space, &to],
        )
        .await?
    else {
        return Err(refused(StatusCode::CONFLICT, "not_member"));
    };
    // An agent acts for its person: it can't own their lists.
    if target.try_get::<_, Option<Uuid>>("owner_id")?.is_some() {
        return Err(refused(StatusCode::FORBIDDEN, "agent_cannot_own"));
    }
    if let Some(version) = version {
        let known: Option<i64> = tx
            .query_one("select key_version from spaces where id = $1", &[&space])
            .await?
            .try_get("key_version")?;
        if known.is_some_and(|k| k > version) {
            return Err(refused(StatusCode::CONFLICT, "newer_key"));
        }
    }
    tx.execute(
        "update space_members set role = 'editor' where space_id = $1 and user_id = $2",
        &[&space, &by],
    )
    .await?;
    let promoted = tx
        .execute(
            "update space_members set role = 'owner' where space_id = $1 and user_id = $2",
            &[&space, &to],
        )
        .await?;
    if promoted == 0 {
        return Err(refused(StatusCode::CONFLICT, "not_member"));
    }
    forget_key_version(&*tx, space).await?;
    check_room(&*tx, files, space, to).await?;
    if only_check {
        tx.rollback().await?;
        return Ok(Vec::new());
    }
    let members = member_ids(&*tx, space).await?;
    tx.commit().await?;
    Ok(members)
}

/// The agents of someone who may only look: no more than they may.
pub(super) async fn agents_look(
    tx: &impl GenericClient,
    space: Uuid,
    user: Uuid,
) -> Result<(), ApiError> {
    tx.execute(
        "update space_members set role = 'viewer'
         where space_id = $1 and role = 'editor'
           and user_id in (select id from users where owner_id = $2)",
        &[&space, &user],
    )
    .await?;
    Ok(())
}

/// Withdraws the invitations to a list that `user` sent (it gets a new key if anyone had one).
/// Returns whom they were for.
pub(super) async fn withdraw_sent(
    tx: &impl GenericClient,
    space: Uuid,
    user: Uuid,
) -> Result<Vec<Uuid>, ApiError> {
    let gone = tx
        .query(
            "delete from space_shares
             where space_id = $1 and from_user = $2 and kind = 'invite'
             returning to_user",
            &[&space, &user],
        )
        .await?;
    tx.execute(
        "delete from pending_shares where space_id = $1 and from_user = $2",
        &[&space, &user],
    )
    .await?;
    if !gone.is_empty() {
        mark_rekey(tx, space).await?;
    }
    gone.iter()
        .map(|r| r.try_get("to_user").map_err(Into::into))
        .collect()
}

/// `setRole`: the owner makes a member, or someone invited, an editor or a viewer. A member who
/// becomes a viewer loses the invitations they sent (and the list gets a new key). Returns the
/// members to notify.
pub(super) async fn set_role(
    db: &mut deadpool_postgres::Object,
    space: Uuid,
    by: Uuid,
    user: Uuid,
    role: &str,
) -> Result<Vec<Uuid>, ApiError> {
    if user == by {
        return Err(refused(StatusCode::BAD_REQUEST, "self"));
    }
    let tx = db.transaction().await?;
    tx.execute("select 1 from spaces where id = $1 for update", &[&space])
        .await?;
    let Some(mine) = list_or_profile(&*tx, space, by)
        .await?
        .filter(|m| m.kind == "list")
    else {
        return Err(refused(StatusCode::NOT_FOUND, "not_found"));
    };
    if mine.role != "owner" {
        return Err(refused(StatusCode::FORBIDDEN, "not_owner"));
    }
    // An agent acts for its person: no more than they may.
    let above = tx
        .query_opt(
            "select 1 from users a join space_members m
               on m.user_id = a.owner_id and m.space_id = $1 and m.role = 'viewer'
             where a.id = $2",
            &[&space, &user],
        )
        .await?;
    if role == "editor" && above.is_some() {
        return Err(refused(StatusCode::CONFLICT, "agent_follows_person"));
    }
    let member = tx
        .execute(
            "update space_members set role = $1
             where space_id = $2 and user_id = $3 and role <> 'owner'",
            &[&role, &space, &user],
        )
        .await?;
    if role == "viewer" {
        agents_look(&*tx, space, user).await?;
    }
    let invited = if member > 0 {
        0
    } else {
        let invite_role = (role == "viewer").then_some("viewer");
        tx.execute(
            "update space_shares set role = $1
             where space_id = $2 and to_user = $3 and kind = 'invite'",
            &[&invite_role, &space, &user],
        )
        .await?
    };
    if member == 0 && invited == 0 {
        return Err(refused(StatusCode::CONFLICT, "not_member"));
    }
    let mut withdrawn = Vec::new();
    // Who may only look invites nobody any more.
    if member > 0 && role == "viewer" {
        withdrawn = withdraw_sent(&*tx, space, user).await?;
    }
    let mut notify = member_ids(&*tx, space).await?;
    tx.commit().await?;
    for u in std::iter::once(user).chain(withdrawn) {
        if !notify.contains(&u) {
            notify.push(u);
        }
    }
    Ok(notify)
}

/// accounts.ts `rekeyed`: the owner made a new key version; clears the mark unless someone else
/// left after the one the app saw (`seen`, milliseconds since 1970 as JS read them).
pub(super) async fn rekeyed(
    db: &mut deadpool_postgres::Object,
    space: Uuid,
    me: Uuid,
    seen: i64,
) -> Result<bool, ApiError> {
    let tx = db.transaction().await?;
    let cleared = tx
        .execute(
            "update spaces s set rekey_at = null
             where s.id = $1
               and date_trunc('milliseconds', s.rekey_at)
                 <= timestamptz 'epoch' + $3::bigint * interval '1 millisecond'
               and exists (
                 select 1 from space_members m
                 where m.space_id = s.id and m.user_id = $2 and m.role = 'owner')",
            &[&space, &me, &seen],
        )
        .await?;
    if cleared == 0 {
        return Ok(false);
    }
    tx.execute("delete from deleted_members where space_id = $1", &[&space])
        .await?;
    tx.commit().await?;
    Ok(true)
}
