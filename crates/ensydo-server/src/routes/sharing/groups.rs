//! Groups (gpdH6hma). A named set of people
//! with one owner, to share lists with. No group key and no group-owned lists: sharing with a
//! group invites each of its people as usual (their apps seal the keys), and the server notes the
//! link (`space_groups`) and why each member is in a list (`space_members.direct`,
//! `space_member_groups`), so leaving a group takes people out of what they had only through it.
//! The server never sees a group's name: each member's row holds it sealed for them.
//!
//! A refusal is an [`ApiError::Refused`] with groups.ts' `ShareError` code and status; returned
//! inside a transaction it rolls it back, as a throw in `sql.begin` does.

use axum::Json;
use axum::extract::{Path, State};
use axum::response::{IntoResponse, Response};
use http::StatusCode;
use serde::Deserialize;
use serde::de::DeserializeOwned;
use serde_json::{Map, Value, json};
use tokio_postgres::GenericClient;
use tokio_postgres::Row;
use uuid::Uuid;

use super::lists::{
    agents_look, drop_agents, invited_role, join_space, mark_rekey, member_ids, membership,
    open_email, refused, viewer_of, withdraw_sent,
};
use super::pending::{group_requests, pending_group_done, pending_of_group};
use super::{Limits, MAX_SHARE_SEALED, RoleBody};
use crate::config::discovery_on;
use crate::data_key::DataKey;
use crate::error::ApiError;
use crate::http::{AppRef, Caller, JsonBody, no_content};
use crate::routes::changes::notify;
use crate::routes::checks::{self, body_uuid, path_id, present};

/// protocol-groups.ts `MAX_GROUP_SEALED`: the longest sealed group name (base64).
const MAX_GROUP_SEALED: usize = 2048;
/// protocol-groups.ts `MAX_GROUP_PEOPLE`: members and open invitations.
const MAX_GROUP_PEOPLE: i64 = 50;
/// protocol-groups.ts `MAX_GROUPS_OWNED`
const MAX_GROUPS_OWNED: i64 = 20;
/// List invitations one group invitation carries at most (`GroupInviteSchema`).
const MAX_BUNDLED: usize = 200;

/// The body limit of `PUT /groups/:id/names`.
pub(in crate::routes) const NAMES_BODY_LIMIT: usize = 160 * 1024;
/// The body limit of `POST /groups/:id/invites`: `200 * (MAX_SHARE_SEALED + 128)`.
pub(in crate::routes) const INVITE_BODY_LIMIT: usize = MAX_BUNDLED * (MAX_SHARE_SEALED + 128);

fn not_found() -> ApiError {
    refused(StatusCode::NOT_FOUND, "not_found")
}

/// `GroupSealedSchema`
fn group_sealed(value: &str, what: &str) -> Result<(), ApiError> {
    if value.len() > MAX_GROUP_SEALED {
        return Err(ApiError::Invalid(format!("{what}: Invalid length")));
    }
    if !checks::base64(value) {
        return Err(ApiError::Invalid(format!("{what}: Invalid base64")));
    }
    Ok(())
}

/// `ShareSealedSchema`
fn share_sealed(value: &str, what: &str) -> Result<(), ApiError> {
    if value.len() > MAX_SHARE_SEALED {
        return Err(ApiError::Invalid(format!("{what}: Invalid length")));
    }
    if !checks::base64(value) {
        return Err(ApiError::Invalid(format!("{what}: Invalid base64")));
    }
    Ok(())
}

// --- groups.ts ---

/// `lockGroup`: locks a group's row and returns its owner (`None`: no such group). `for no key
/// update`: rows that point at the group still go in meanwhile, so a list's lock and a group's
/// never wait for each other.
async fn lock_group(tx: &impl GenericClient, group: Uuid) -> Result<Option<Uuid>, ApiError> {
    tx.query_opt(
        "select owner_id from groups where id = $1 for no key update",
        &[&group],
    )
    .await?
    .map(|r| r.try_get("owner_id"))
    .transpose()
    .map_err(Into::into)
}

/// `isMember`
async fn is_member(tx: &impl GenericClient, group: Uuid, user: Uuid) -> Result<bool, ApiError> {
    Ok(tx
        .query_opt(
            "select 1 from group_members where group_id = $1 and user_id = $2",
            &[&group, &user],
        )
        .await?
        .is_some())
}

/// `groupOf`: a group the user is in, locked; 404 for anyone else (nobody learns which groups
/// exist). Returns its owner.
async fn group_of(tx: &impl GenericClient, group: Uuid, user: Uuid) -> Result<Uuid, ApiError> {
    match lock_group(tx, group).await? {
        Some(owner) if is_member(tx, group, user).await? => Ok(owner),
        _ => Err(not_found()),
    }
}

/// `groupOf`, for its owner only (403 `not_owner` for the other members).
async fn owned_group(tx: &impl GenericClient, group: Uuid, user: Uuid) -> Result<(), ApiError> {
    if group_of(tx, group, user).await? == user {
        Ok(())
    } else {
        Err(refused(StatusCode::FORBIDDEN, "not_owner"))
    }
}

/// `dropFromSpace`: takes someone out of a list (as `removeMember` does): membership, their
/// shares to and from it (not the keys they sent as its owner once), a new key. The owner never goes this way.
async fn drop_from_space(
    tx: &impl GenericClient,
    space: Uuid,
    user: Uuid,
) -> Result<bool, ApiError> {
    tx.execute("select 1 from spaces where id = $1 for update", &[&space])
        .await?;
    let gone = tx
        .execute(
            "delete from space_members where space_id = $1 and user_id = $2 and role <> 'owner'",
            &[&space, &user],
        )
        .await?;
    if gone == 0 {
        return Ok(false);
    }
    tx.execute(
        "delete from space_shares where space_id = $1
           and (to_user = $2 or (from_user = $2 and kind <> 'key'))",
        &[&space, &user],
    )
    .await?;
    drop_agents(tx, space, user).await?;
    mark_rekey(tx, space).await?;
    Ok(true)
}

/// `dropReason`: takes away the group as a reason for someone to be in a list; they go if no
/// reason is left (not added directly, through no other group). Returns whether they went.
async fn drop_reason(
    tx: &impl GenericClient,
    space: Uuid,
    user: Uuid,
    group: Uuid,
) -> Result<bool, ApiError> {
    tx.execute(
        "delete from space_member_groups where space_id = $1 and user_id = $2 and group_id = $3",
        &[&space, &user, &group],
    )
    .await?;
    let member = tx
        .query_opt(
            "select m.direct, (select count(*)::int from space_member_groups r
               where r.space_id = m.space_id and r.user_id = m.user_id) as reasons
             from space_members m where m.space_id = $1 and m.user_id = $2",
            &[&space, &user],
        )
        .await?;
    let Some(m) = member else { return Ok(false) };
    if m.try_get::<_, bool>("direct")? || m.try_get::<_, i32>("reasons")? > 0 {
        return Ok(false);
    }
    drop_from_space(tx, space, user).await
}

/// Which open group invitations `dropGroupInvites` withdraws: to one list, or to one person.
enum InvitesTo {
    Space(Uuid),
    User(Uuid),
}

/// `dropGroupInvites`: open invitations sent because of a group, to one list or one person:
/// withdrawn, new keys.
async fn drop_group_invites(
    tx: &impl GenericClient,
    group: Uuid,
    to: InvitesTo,
) -> Result<(), ApiError> {
    let (column, id) = match to {
        InvitesTo::Space(id) => ("space_id", id),
        InvitesTo::User(id) => ("to_user", id),
    };
    let rows = tx
        .query(
            &format!(
                "delete from space_shares where kind = 'invite' and group_id = $1 and {column} = $2
                 returning space_id"
            ),
            &[&group, &id],
        )
        .await?;
    for space in unique(&rows, "space_id")? {
        mark_rekey(tx, space).await?;
    }
    Ok(())
}

/// A column's ids, each once, in the order they come (`new Set(rows.map(...))`).
fn unique(rows: &[Row], column: &str) -> Result<Vec<Uuid>, ApiError> {
    let mut out: Vec<Uuid> = Vec::with_capacity(rows.len());
    for r in rows {
        let id: Uuid = r.try_get(column)?;
        if !out.contains(&id) {
            out.push(id);
        }
    }
    Ok(out)
}

fn ids(rows: &[Row], column: &str) -> Result<Vec<Uuid>, ApiError> {
    rows.iter()
        .map(|r| r.try_get(column).map_err(Into::into))
        .collect()
}

/// `unlink`: unshares a list from a group: the link goes, and everyone who was in it only through
/// the group leaves it (a new key). Returns who left.
async fn unlink(tx: &impl GenericClient, space: Uuid, group: Uuid) -> Result<Vec<Uuid>, ApiError> {
    tx.execute(
        "delete from space_groups where space_id = $1 and group_id = $2",
        &[&space, &group],
    )
    .await?;
    let reasons = tx
        .query(
            "select user_id from space_member_groups where space_id = $1 and group_id = $2",
            &[&space, &group],
        )
        .await?;
    let mut touched = Vec::new();
    for user in ids(&reasons, "user_id")? {
        if drop_reason(tx, space, user, group).await? {
            touched.push(user);
        }
    }
    drop_group_invites(tx, group, InvitesTo::Space(space)).await?;
    tx.execute(
        "delete from space_group_optouts where space_id = $1 and group_id = $2",
        &[&space, &group],
    )
    .await?;
    Ok(touched)
}

/// `peopleOfGroup`: its members and invitees.
async fn people_of_group(tx: &impl GenericClient, group: Uuid) -> Result<Vec<Uuid>, ApiError> {
    let rows = tx
        .query(
            "select user_id from group_members where group_id = $1
             union select to_user from group_invites where group_id = $1",
            &[&group],
        )
        .await?;
    ids(&rows, "user_id")
}

/// `toNotify`: everyone in the lists shared with a group, and the group's people.
async fn to_notify(tx: &impl GenericClient, group: Uuid) -> Result<Vec<Uuid>, ApiError> {
    let rows = tx
        .query(
            "select m.user_id from space_groups sg join space_members m on m.space_id = sg.space_id
             where sg.group_id = $1",
            &[&group],
        )
        .await?;
    let mut out = ids(&rows, "user_id")?;
    out.extend(people_of_group(tx, group).await?);
    Ok(out)
}

/// `createGroup`: a new group, owned by the user, with its name sealed for them.
async fn create_group(
    db: &mut deadpool_postgres::Object,
    owner: Uuid,
    id: Uuid,
    sealed: &str,
) -> Result<(), ApiError> {
    let tx = db.transaction().await?;
    tx.execute("select 1 from users where id = $1 for update", &[&owner])
        .await?;
    let owned: i64 = tx
        .query_one("select count(*) from groups where owner_id = $1", &[&owner])
        .await?
        .try_get(0)?;
    if owned >= MAX_GROUPS_OWNED {
        return Err(refused(StatusCode::CONFLICT, "too_many_groups"));
    }
    let agent = tx
        .query_opt(
            "select 1 from users where id = $1 and owner_id is not null",
            &[&owner],
        )
        .await?;
    if agent.is_some() {
        return Err(refused(StatusCode::FORBIDDEN, "agent_cannot_group"));
    }
    let made = tx
        .execute(
            "insert into groups (id, owner_id) values ($1, $2) on conflict do nothing",
            &[&id, &owner],
        )
        .await?;
    if made == 0 {
        return Err(refused(StatusCode::CONFLICT, "group_exists"));
    }
    tx.execute(
        "insert into group_members (group_id, user_id, sealed, sealed_by) values ($1, $2, $3, $2)",
        &[&id, &owner, &sealed],
    )
    .await?;
    tx.commit().await?;
    Ok(())
}

/// `renameGroup`: the owner renames the group: the new name sealed for each member it lists.
async fn rename_group(
    db: &mut deadpool_postgres::Object,
    group: Uuid,
    by: Uuid,
    names: &[(Uuid, String)],
) -> Result<Vec<Uuid>, ApiError> {
    let tx = db.transaction().await?;
    owned_group(&*tx, group, by).await?;
    for (user, sealed) in names {
        tx.execute(
            "update group_members set sealed = $3, sealed_by = $4
             where group_id = $1 and user_id = $2",
            &[&group, user, sealed, &by],
        )
        .await?;
    }
    let people = people_of_group(&*tx, group).await?;
    tx.commit().await?;
    Ok(people)
}

/// A group invitation as the route takes it: `GroupInviteSchema`, checked.
struct Invite {
    to: Uuid,
    sealed: String,
    shares: Vec<(Uuid, String)>,
}

/// `inviteToGroup`: the owner invites someone to the group (replacing an earlier invitation),
/// with invitations to the lists shared with it that the owner may invite to (bundled: accepted
/// with the group). Returns who to notify.
async fn invite_to_group(
    db: &mut deadpool_postgres::Object,
    group: Uuid,
    by: Uuid,
    req: &Invite,
) -> Result<Vec<Uuid>, ApiError> {
    // Share box v2 only (oy3ABmLw): `isShareBox`.
    let boxes = std::iter::once(&req.sealed).chain(req.shares.iter().map(|(_, s)| s));
    if boxes.into_iter().any(|s| checks::first_byte(s) != Some(2)) {
        return Err(refused(StatusCode::UPGRADE_REQUIRED, "update"));
    }
    let tx = db.transaction().await?;
    owned_group(&*tx, group, by).await?;
    if req.to == by {
        return Err(refused(StatusCode::BAD_REQUEST, "self"));
    }
    let target = tx
        .query_opt(
            "select u.owner_id from users u join user_keys k on k.user_id = u.id
             where u.id = $1 and k.kem_public_key is not null",
            &[&req.to],
        )
        .await?;
    // Sealed to their post-quantum key too (share box v2): without one they can't open it.
    let Some(target) = target else {
        return Err(refused(StatusCode::NOT_FOUND, "no_user"));
    };
    // Groups are people: an agent is added to lists by its person, list by list.
    if target.try_get::<_, Option<Uuid>>("owner_id")?.is_some() {
        return Err(refused(StatusCode::FORBIDDEN, "agent_cannot_join"));
    }
    if is_member(&*tx, group, req.to).await? {
        return Err(refused(StatusCode::CONFLICT, "already_member"));
    }
    // Invitations by email count too, but the one for this person's address (it goes now).
    let people: i64 = tx
        .query_one(
            "select (select count(*) from group_members where group_id = $1)
               + (select count(*) from group_invites where group_id = $1 and to_user <> $2)
               + (select count(*) from pending_shares p where p.group_id = $1
                   and p.expires_at > now() and p.email_hmac is distinct from
                     (select email_hmac from users where id = $2))",
            &[&group, &req.to],
        )
        .await?
        .try_get(0)?;
    if people >= MAX_GROUP_PEOPLE {
        return Err(refused(StatusCode::CONFLICT, "group_full"));
    }
    withdraw(&*tx, group, req.to).await?;
    pending_group_done(&*tx, group, req.to).await?;
    let invite: Uuid = tx
        .query_one(
            "insert into group_invites (group_id, from_user, to_user, sealed)
             values ($1, $2, $3, $4) returning id",
            &[&group, &by, &req.to, &req.sealed],
        )
        .await?
        .try_get("id")?;
    for (space, sealed) in &req.shares {
        tx.execute("select 1 from spaces where id = $1 for update", &[space])
            .await?;
        let role = membership(&*tx, *space, by, &["list"])
            .await?
            .map(|m| m.role);
        if !matches!(role.as_deref(), Some("owner" | "editor")) {
            return Err(refused(StatusCode::FORBIDDEN, "not_owner"));
        }
        let link = tx
            .query_opt(
                "select 1 from space_groups where space_id = $1 and group_id = $2",
                &[space, &group],
            )
            .await?;
        if link.is_none() {
            return Err(refused(StatusCode::CONFLICT, "not_in_group"));
        }
        // In it already, or invited to it by someone (that invitation stays theirs).
        let there = tx
            .query_opt(
                "select 1 from space_members where space_id = $1 and user_id = $2
                 union all select 1 from space_shares
                 where space_id = $1 and to_user = $2 and kind = 'invite'",
                &[space, &req.to],
            )
            .await?;
        if there.is_some() {
            continue;
        }
        let role = invited_role(&*tx, *space, req.to, Some(group), None, false).await?;
        tx.execute(
            "insert into space_shares
               (space_id, from_user, to_user, kind, sealed, group_id, group_invite_id, role)
             values ($1, $2, $3, 'invite', $4, $5, $6, $7)",
            &[space, &by, &req.to, sealed, &group, &invite, &role],
        )
        .await?;
    }
    tx.commit().await?;
    Ok(vec![req.to])
}

/// `withdraw`: deletes an open group invitation and what it carried (the lists get new keys).
async fn withdraw(tx: &impl GenericClient, group: Uuid, to: Uuid) -> Result<bool, ApiError> {
    let bundled = tx
        .query(
            "select sh.space_id from space_shares sh
             join group_invites gi on gi.id = sh.group_invite_id
             where gi.group_id = $1 and gi.to_user = $2",
            &[&group, &to],
        )
        .await?;
    let gone = tx
        .execute(
            "delete from group_invites where group_id = $1 and to_user = $2",
            &[&group, &to],
        )
        .await?;
    for space in unique(&bundled, "space_id")? {
        mark_rekey(tx, space).await?;
    }
    Ok(gone > 0)
}

/// `dropGroupInvite`: withdraws (the owner) or declines (the invitee) a group invitation, and the
/// list invitations it carried. Returns who to notify.
async fn drop_group_invite(
    db: &mut deadpool_postgres::Object,
    invite: Uuid,
    by: Uuid,
) -> Result<Vec<Uuid>, ApiError> {
    let tx = db.transaction().await?;
    let Some(gi) = tx
        .query_opt(
            "select group_id, to_user, from_user from group_invites where id = $1",
            &[&invite],
        )
        .await?
    else {
        return Err(not_found());
    };
    let (group, to, from): (Uuid, Uuid, Uuid) = (
        gi.try_get("group_id")?,
        gi.try_get("to_user")?,
        gi.try_get("from_user")?,
    );
    let owner = lock_group(&*tx, group).await?;
    if by != to && Some(by) != owner {
        return Err(not_found());
    }
    withdraw(&*tx, group, to).await?;
    tx.commit().await?;
    Ok([Some(to), Some(from), owner]
        .into_iter()
        .flatten()
        .collect())
}

/// `acceptGroupInvite`: the user joins the group (its name as sealed for them by the inviter)
/// and every list whose invitation came with it, through the group. The app has stored those
/// lists' keys first. Returns who to notify.
async fn accept_group_invite(
    db: &mut deadpool_postgres::Object,
    invite: Uuid,
    user: Uuid,
) -> Result<Vec<Uuid>, ApiError> {
    let tx = db.transaction().await?;
    let Some(gi) = tx
        .query_opt(
            "select group_id, from_user, sealed from group_invites where id = $1 and to_user = $2",
            &[&invite, &user],
        )
        .await?
    else {
        return Err(not_found());
    };
    let group: Uuid = gi.try_get("group_id")?;
    let from: Uuid = gi.try_get("from_user")?;
    let sealed: String = gi.try_get("sealed")?;
    lock_group(&*tx, group).await?;
    // Withdrawn while this waited for the lock?
    if tx
        .query_opt(
            "select 1 from group_invites where id = $1 for update",
            &[&invite],
        )
        .await?
        .is_none()
    {
        return Err(not_found());
    }
    let shares = tx
        .query(
            "select sh.id, sh.space_id from space_shares sh join spaces s on s.id = sh.space_id
             where sh.group_invite_id = $1 and s.deleted_at is null order by s.id",
            &[&invite],
        )
        .await?;
    for share in &shares {
        let (id, space): (Uuid, Uuid) = (share.try_get("id")?, share.try_get("space_id")?);
        tx.execute("select 1 from spaces where id = $1 for update", &[&space])
            .await?;
        // Under the list's lock: only if the list is still shared with them.
        let open = tx
            .query_opt(
                "delete from space_shares where id = $1 returning role",
                &[&id],
            )
            .await?;
        if let Some(open) = open {
            // The owner may have made them a viewer meanwhile.
            let role = match open.try_get::<_, Option<String>>("role")?.as_deref() {
                Some("viewer") => "viewer",
                _ => "editor",
            };
            join_space(&*tx, space, user, Some(group), role).await?;
        }
    }
    tx.execute(
        "delete from space_shares where group_invite_id = $1",
        &[&invite],
    )
    .await?;
    tx.execute("delete from group_invites where id = $1", &[&invite])
        .await?;
    tx.execute(
        "insert into group_members (group_id, user_id, sealed, sealed_by)
         values ($1, $2, $3, $4) on conflict do nothing",
        &[&group, &user, &sealed, &from],
    )
    .await?;
    pending_group_done(&*tx, group, user).await?;
    // Lists shared with the group that they're in already (directly, or through another group):
    // the group is a reason there too.
    tx.execute(
        "insert into space_member_groups (space_id, user_id, group_id)
         select m.space_id, m.user_id, $1 from space_groups sg
         join space_members m on m.space_id = sg.space_id and m.user_id = $2
         where sg.group_id = $1 and m.role <> 'owner'
         on conflict do nothing",
        &[&group, &user],
    )
    .await?;
    let notify = to_notify(&*tx, group).await?;
    tx.commit().await?;
    Ok(notify)
}

/// `leaveGroup`: the owner takes someone out of the group, or a member leaves it (the owner
/// can't: they hand it over or end it). They leave what they had only through the group; the
/// lists they own that are shared with it stop being shared with it, and those who had them only
/// through the group leave them. Each list they leave gets a new key. Returns who to notify.
async fn leave_group(
    db: &mut deadpool_postgres::Object,
    group: Uuid,
    by: Uuid,
    user: Uuid,
) -> Result<Vec<Uuid>, ApiError> {
    let tx = db.transaction().await?;
    let owner = group_of(&*tx, group, by).await?;
    if by != user && by != owner {
        return Err(refused(StatusCode::FORBIDDEN, "not_owner"));
    }
    if user == owner {
        return Err(refused(StatusCode::BAD_REQUEST, "owner_cannot_leave"));
    }
    let notify = to_notify(&*tx, group).await?;
    // An open invitation (the owner withdraws it this way too).
    if withdraw(&*tx, group, user).await? {
        tx.commit().await?;
        return Ok(notify);
    }
    let gone = tx
        .execute(
            "delete from group_members where group_id = $1 and user_id = $2",
            &[&group, &user],
        )
        .await?;
    if gone == 0 {
        return Err(refused(StatusCode::CONFLICT, "not_member"));
    }
    // The group's lists first (in order, so two can't deadlock): someone accepting an invitation
    // to one right now is in it by the time the roles are read, or finds the invitation gone.
    tx.query(
        "select 1 from spaces
         where id in (select space_id from space_groups where group_id = $1)
         order by id for update",
        &[&group],
    )
    .await?;
    let linked = tx
        .query(
            "select sg.space_id, m.role from space_groups sg
             left join space_members m on m.space_id = sg.space_id and m.user_id = $2
             where sg.group_id = $1 order by sg.space_id",
            &[&group, &user],
        )
        .await?;
    for l in &linked {
        let space: Uuid = l.try_get("space_id")?;
        match l.try_get::<_, Option<String>>("role")?.as_deref() {
            Some("owner") => {
                unlink(&*tx, space, group).await?;
            }
            Some(_) => {
                drop_reason(&*tx, space, user, group).await?;
            }
            None => {}
        }
    }
    drop_group_invites(&*tx, group, InvitesTo::User(user)).await?;
    tx.execute(
        "delete from space_group_optouts where user_id = $1 and group_id = $2",
        &[&user, &group],
    )
    .await?;
    tx.commit().await?;
    Ok(notify)
}

/// `makeGroupOwner`: the owner hands the group to another member (a person). Returns who to
/// notify.
async fn make_group_owner(
    db: &mut deadpool_postgres::Object,
    group: Uuid,
    by: Uuid,
    to: Uuid,
) -> Result<Vec<Uuid>, ApiError> {
    let tx = db.transaction().await?;
    owned_group(&*tx, group, by).await?;
    if to == by {
        return Err(refused(StatusCode::BAD_REQUEST, "self"));
    }
    if !is_member(&*tx, group, to).await? {
        return Err(refused(StatusCode::CONFLICT, "not_member"));
    }
    tx.execute(
        "update groups set owner_id = $2 where id = $1",
        &[&group, &to],
    )
    .await?;
    // Invitations by email were noted on the old owner's devices, who can't send them any more.
    tx.execute("delete from pending_shares where group_id = $1", &[&group])
        .await?;
    let people = people_of_group(&*tx, group).await?;
    tx.commit().await?;
    Ok(people)
}

/// `endGroup`: the owner ends the group: what was shared through it stays shared with the same
/// people, as direct shares (the `groups_end` trigger, migration 057). Returns who to notify.
async fn end_group(
    db: &mut deadpool_postgres::Object,
    group: Uuid,
    by: Uuid,
) -> Result<Vec<Uuid>, ApiError> {
    let tx = db.transaction().await?;
    owned_group(&*tx, group, by).await?;
    let notify = to_notify(&*tx, group).await?;
    tx.execute("delete from groups where id = $1", &[&group])
        .await?;
    tx.commit().await?;
    Ok(notify)
}

/// `linkSpace`: shares a list with everyone in a group (a member of both who may invite to the
/// list): notes the link, and the group as a reason for those of its members already in the
/// list. The app then invites the others (`missing`), with `role` (TZUZD20X); linking it again
/// doesn't change that. Returns who to notify, and the link's role (`viewer` or none).
async fn link_space(
    db: &mut deadpool_postgres::Object,
    space: Uuid,
    group: Uuid,
    by: Uuid,
    role: Option<&str>,
) -> Result<(Vec<Uuid>, Option<&'static str>), ApiError> {
    let tx = db.transaction().await?;
    group_of(&*tx, group, by).await?;
    tx.execute("select 1 from spaces where id = $1 for update", &[&space])
        .await?;
    let Some(m) = membership(&*tx, space, by, &["list"]).await? else {
        return Err(not_found());
    };
    if m.role != "owner" && m.role != "editor" {
        return Err(refused(StatusCode::FORBIDDEN, "not_owner"));
    }
    tx.execute(
        "insert into space_groups (space_id, group_id, added_by, role) values ($1, $2, $3, $4)
         on conflict do nothing",
        &[&space, &group, &by, &viewer_of(role)],
    )
    .await?;
    let link = tx
        .query_one(
            "select role from space_groups where space_id = $1 and group_id = $2",
            &[&space, &group],
        )
        .await?;
    let role = viewer_of(link.try_get("role")?);
    tx.execute(
        "insert into space_member_groups (space_id, user_id, group_id)
         select m.space_id, m.user_id, $2 from space_members m
         join group_members gm on gm.group_id = $2 and gm.user_id = m.user_id
         where m.space_id = $1 and m.role <> 'owner'
         on conflict do nothing",
        &[&space, &group],
    )
    .await?;
    let notify = to_notify(&*tx, group).await?;
    tx.commit().await?;
    Ok((notify, role))
}

/// The list's owner says what a group's people may do in it (TZUZD20X): whoever joins through it
/// from now on, who is invited through it, and who is in the list only through it. Someone added
/// directly keeps their role, and nobody becomes an editor whom another group brought to look.
/// The role the link has already changes nothing: roles the owner gave one by one since stay.
/// Returns who to notify.
async fn set_group_role(
    db: &mut deadpool_postgres::Object,
    space: Uuid,
    group: Uuid,
    by: Uuid,
    role: &str,
) -> Result<Vec<Uuid>, ApiError> {
    let tx = db.transaction().await?;
    lock_group(&*tx, group).await?;
    tx.execute("select 1 from spaces where id = $1 for update", &[&space])
        .await?;
    let Some(m) = membership(&*tx, space, by, &["list"]).await? else {
        return Err(not_found());
    };
    if m.role != "owner" {
        return Err(refused(StatusCode::FORBIDDEN, "not_owner"));
    }
    let stored = viewer_of(Some(role));
    let Some(link) = tx
        .query_opt(
            "select role from space_groups where space_id = $1 and group_id = $2",
            &[&space, &group],
        )
        .await?
    else {
        return Err(not_found());
    };
    if link.try_get::<_, Option<String>>("role")?.as_deref() == stored {
        return Ok(Vec::new());
    }
    tx.execute(
        "update space_groups set role = $3 where space_id = $1 and group_id = $2",
        &[&space, &group, &stored],
    )
    .await?;
    tx.execute(
        "update space_shares set role = $3
         where space_id = $1 and group_id = $2 and kind = 'invite'",
        &[&space, &group, &stored],
    )
    .await?;
    let changed = tx
        .query(
            "update space_members m set role = $3
             where m.space_id = $1 and not m.direct and m.role <> 'owner' and m.role <> $3
               and exists (select 1 from space_member_groups r
                 where r.space_id = $1 and r.user_id = m.user_id and r.group_id = $2)
               and ($3 = 'viewer' or not exists (select 1 from space_member_groups r
                 join space_groups sg on sg.space_id = r.space_id and sg.group_id = r.group_id
                 where r.space_id = $1 and r.user_id = m.user_id and sg.role = 'viewer'))
             returning m.user_id",
            &[&space, &group, &role],
        )
        .await?;
    // The people of the list see it at once, those of the group too.
    let mut notify = to_notify(&*tx, group).await?;
    notify.extend(member_ids(&*tx, space).await?);
    if stored.is_some() {
        for user in ids(&changed, "user_id")? {
            agents_look(&*tx, space, user).await?;
            notify.extend(withdraw_sent(&*tx, space, user).await?);
        }
    }
    notify.sort_unstable();
    notify.dedup();
    tx.commit().await?;
    Ok(notify)
}

/// `unlinkSpace`: stops sharing a list with a group (the list's owner, or an editor who shared it
/// with the group): those in it only through the group leave it (a new key). Returns who to
/// notify.
async fn unlink_space(
    db: &mut deadpool_postgres::Object,
    space: Uuid,
    group: Uuid,
    by: Uuid,
) -> Result<Vec<Uuid>, ApiError> {
    let tx = db.transaction().await?;
    lock_group(&*tx, group).await?;
    tx.execute("select 1 from spaces where id = $1 for update", &[&space])
        .await?;
    let Some(m) = membership(&*tx, space, by, &["list"]).await? else {
        return Err(not_found());
    };
    let Some(link) = tx
        .query_opt(
            "select added_by from space_groups where space_id = $1 and group_id = $2",
            &[&space, &group],
        )
        .await?
    else {
        return Err(not_found());
    };
    let added_by: Option<Uuid> = link.try_get("added_by")?;
    // Whoever shared it with the group, while they may still share: not once they only watch.
    if m.role != "owner" && !(m.role == "editor" && added_by == Some(by)) {
        return Err(refused(StatusCode::FORBIDDEN, "not_owner"));
    }
    let notify = to_notify(&*tx, group).await?;
    unlink(&*tx, space, group).await?;
    tx.commit().await?;
    Ok(notify)
}

/// `person`: a user as the apps get one (`UserInfo`).
fn person(key: &DataKey, r: &Row) -> Result<Map<String, Value>, ApiError> {
    let email: Option<Vec<u8>> = r.try_get("email")?;
    let mut p = Map::new();
    p.insert("id".into(), json!(r.try_get::<_, Uuid>("id")?.to_string()));
    p.insert("email".into(), json!(open_email(key, email.as_deref())?));
    p.insert(
        "publicKey".into(),
        json!(
            r.try_get::<_, Option<String>>("public_key")?
                .unwrap_or_default()
        ),
    );
    p.insert(
        "kemPublicKey".into(),
        json!(r.try_get::<_, Option<String>>("kem_public_key")?),
    );
    p.insert(
        "agentOf".into(),
        json!(
            r.try_get::<_, Option<Uuid>>("agent_of")?
                .map(|a| a.to_string())
        ),
    );
    Ok(p)
}

/// The columns `person` reads, of `users u` and `user_keys k`.
const PERSON: &str = "u.id, u.email_enc as email, k.public_key, k.kem_public_key, \
                      u.owner_id as agent_of";

/// `listGroups`: the groups the user is in and the group invitations waiting for them
/// (`GET /api/groups`); without user discovery the requests to join a group too.
async fn list_groups(
    db: &impl GenericClient,
    key: &DataKey,
    user: Uuid,
    discovery: bool,
) -> Result<Value, ApiError> {
    let mine = db
        .query(
            "select g.id, g.owner_id, gm.sealed, gm.sealed_by from group_members gm
             join groups g on g.id = gm.group_id where gm.user_id = $1
             order by gm.created_at, g.id",
            &[&user],
        )
        .await?;
    let groups = ids(&mine, "id")?;
    let owned: Vec<Uuid> = mine
        .iter()
        .filter(|g| g.try_get::<_, Uuid>("owner_id").ok() == Some(user))
        .map(|g| g.try_get("id"))
        .collect::<Result<_, _>>()?;
    let mut sealed_by: Vec<Uuid> = Vec::new();
    for g in &mine {
        if let Some(by) = g.try_get::<_, Option<Uuid>>("sealed_by")?
            && !sealed_by.contains(&by)
        {
            sealed_by.push(by);
        }
    }
    let (people, sealers, invited, spaces, missing) = if groups.is_empty() {
        Default::default()
    } else {
        (
            db.query(
                &format!(
                    "select gm.group_id, {PERSON}
                     from group_members gm join users u on u.id = gm.user_id
                     left join user_keys k on k.user_id = u.id
                     where gm.group_id = any($1) order by gm.created_at, u.id"
                ),
                &[&groups],
            )
            .await?,
            db.query(
                &format!(
                    "select {PERSON} from users u left join user_keys k on k.user_id = u.id
                     where u.id = any($1)"
                ),
                &[&sealed_by],
            )
            .await?,
            db.query(
                &format!(
                    "select gi.group_id, gi.id as invite_id, {PERSON}
                     from group_invites gi join users u on u.id = gi.to_user
                     left join user_keys k on k.user_id = u.id
                     where gi.group_id = any($1) order by gi.created_at, u.id"
                ),
                &[&owned],
            )
            .await?,
            db.query(
                "select sg.group_id, sg.space_id, sg.added_by, sg.role from space_groups sg
                 join space_members me on me.space_id = sg.space_id and me.user_id = $2
                 join spaces s on s.id = sg.space_id and s.deleted_at is null
                 where sg.group_id = any($1) order by sg.created_at, sg.space_id",
                &[&groups, &user],
            )
            .await?,
            db.query(
                "select sg.group_id, sg.space_id, gm.user_id from space_groups sg
                 join space_members me on me.space_id = sg.space_id and me.user_id = $2
                 join spaces s on s.id = sg.space_id and s.deleted_at is null
                 join group_members gm on gm.group_id = sg.group_id
                 join user_keys k on k.user_id = gm.user_id and k.kem_public_key is not null
                 where sg.group_id = any($1)
                   and not exists (select 1 from space_members m
                     where m.space_id = sg.space_id and m.user_id = gm.user_id)
                   and not exists (select 1 from space_shares sh where sh.space_id = sg.space_id
                     and sh.to_user = gm.user_id and sh.kind = 'invite')
                   and not exists (select 1 from space_group_optouts o
                     where o.space_id = sg.space_id and o.user_id = gm.user_id
                       and o.group_id = sg.group_id)
                 order by gm.user_id",
                &[&groups, &user],
            )
            .await?,
        )
    };
    let mut out = Vec::with_capacity(mine.len());
    for g in &mine {
        let id: Uuid = g.try_get("id")?;
        let by: Option<Uuid> = g.try_get("sealed_by")?;
        let sealer = match by {
            Some(by) => sealers
                .iter()
                .find(|r| r.try_get::<_, Uuid>("id").ok() == Some(by))
                .map(|r| person(key, r))
                .transpose()?,
            None => None,
        };
        let in_group = |r: &&Row| r.try_get::<_, Uuid>("group_id").ok() == Some(id);
        let members = people
            .iter()
            .filter(in_group)
            .map(|r| person(key, r).map(Value::Object))
            .collect::<Result<Vec<_>, _>>()?;
        let mut invites = Vec::new();
        for r in invited.iter().filter(in_group) {
            let mut p = person(key, r)?;
            p.insert(
                "inviteId".into(),
                json!(r.try_get::<_, Uuid>("invite_id")?.to_string()),
            );
            invites.push(Value::Object(p));
        }
        let mut shared = Vec::new();
        for s in spaces.iter().filter(in_group) {
            let space: Uuid = s.try_get("space_id")?;
            let missing: Vec<String> = missing
                .iter()
                .filter(|m| {
                    m.try_get::<_, Uuid>("group_id").ok() == Some(id)
                        && m.try_get::<_, Uuid>("space_id").ok() == Some(space)
                })
                .map(|m| m.try_get::<_, Uuid>("user_id").map(|u| u.to_string()))
                .collect::<Result<_, _>>()?;
            let mut link = Map::new();
            link.insert("id".into(), json!(space.to_string()));
            link.insert(
                "addedBy".into(),
                json!(
                    s.try_get::<_, Option<Uuid>>("added_by")?
                        .map(|u| u.to_string())
                ),
            );
            link.insert("missing".into(), json!(missing));
            if let Some(role) = viewer_of(s.try_get("role")?) {
                link.insert("role".into(), json!(role));
            }
            shared.push(Value::Object(link));
        }
        let mut info = Map::new();
        info.insert("id".into(), json!(id.to_string()));
        info.insert(
            "owner".into(),
            json!(g.try_get::<_, Uuid>("owner_id")?.to_string()),
        );
        info.insert("sealed".into(), json!(g.try_get::<_, String>("sealed")?));
        info.insert("sealedBy".into(), sealer.map_or(Value::Null, Value::Object));
        info.insert("members".into(), Value::Array(members));
        info.insert("invited".into(), Value::Array(invites));
        info.insert("spaces".into(), Value::Array(shared));
        if owned.contains(&id) {
            let pending = pending_of_group(db, key, id, user, discovery).await?;
            if !pending.is_empty() {
                info.insert("pending".into(), Value::Array(pending));
            }
        }
        out.push(Value::Object(info));
    }
    let mut answer = Map::new();
    answer.insert("groups".into(), Value::Array(out));
    answer.insert(
        "invites".into(),
        Value::Array(invites_to(db, key, user).await?),
    );
    if !discovery {
        answer.insert(
            "requests".into(),
            Value::Array(group_requests(db, key, user).await?),
        );
    }
    Ok(Value::Object(answer))
}

/// `invitesTo`: the group invitations waiting for the user, with the list invitations they carry.
async fn invites_to(
    db: &impl GenericClient,
    key: &DataKey,
    user: Uuid,
) -> Result<Vec<Value>, ApiError> {
    let rows = db
        .query(
            &format!(
                "select gi.id as invite_id, gi.group_id, gi.sealed, {PERSON}
                 from group_invites gi join users u on u.id = gi.from_user
                 join user_keys k on k.user_id = u.id
                 where gi.to_user = $1 order by gi.created_at, gi.id"
            ),
            &[&user],
        )
        .await?;
    if rows.is_empty() {
        return Ok(Vec::new());
    }
    let invites = ids(&rows, "invite_id")?;
    let shares = db
        .query(
            "select sh.id, sh.space_id, sh.sealed, sh.group_invite_id, sh.role from space_shares sh
             join spaces s on s.id = sh.space_id and s.deleted_at is null
             where sh.to_user = $1 and sh.group_invite_id = any($2)
             order by sh.created_at, sh.id",
            &[&user, &invites],
        )
        .await?;
    let mut out = Vec::with_capacity(rows.len());
    for r in &rows {
        let invite: Uuid = r.try_get("invite_id")?;
        let from = Value::Object(person(key, r)?);
        let mut carried = Vec::new();
        for sh in &shares {
            if sh.try_get::<_, Option<Uuid>>("group_invite_id")? != Some(invite) {
                continue;
            }
            let mut share = json!({
                "id": sh.try_get::<_, Uuid>("id")?.to_string(),
                "spaceId": sh.try_get::<_, Uuid>("space_id")?.to_string(),
                "kind": "invite",
                "sealed": sh.try_get::<_, String>("sealed")?,
                "from": from,
            });
            if let (Some(role), Some(share)) =
                (viewer_of(sh.try_get("role")?), share.as_object_mut())
            {
                share.insert("role".into(), json!(role));
            }
            carried.push(share);
        }
        out.push(json!({
            "id": invite.to_string(),
            "groupId": r.try_get::<_, Uuid>("group_id")?.to_string(),
            "from": from,
            "sealed": r.try_get::<_, String>("sealed")?,
            "shares": carried,
        }));
    }
    Ok(out)
}

// --- routes/groups.ts ---

/// GET /api/groups
pub(in crate::routes) async fn list(
    State(state): State<AppRef>,
    caller: Caller,
) -> Result<Json<Value>, ApiError> {
    let db = state.pool.get().await?;
    let discovery = discovery_on(&state.config);
    Ok(Json(
        list_groups(&**db, &state.data_key, caller.session.user.id, discovery).await?,
    ))
}

/// `NewGroupSchema`
#[derive(Deserialize)]
pub(in crate::routes) struct NewGroupBody {
    id: String,
    sealed: String,
}

/// POST /api/groups: a new group (its ID made by the app, as the sealed name names it), its name
/// sealed for its owner.
pub(in crate::routes) async fn create(
    State(state): State<AppRef>,
    caller: Caller,
    JsonBody(body): JsonBody<NewGroupBody>,
) -> Result<Response, ApiError> {
    let id = body_uuid(&body.id, "id")?;
    group_sealed(&body.sealed, "sealed")?;
    let me = caller.session.user.id;
    {
        let mut db = state.pool.get().await?;
        create_group(&mut db, me, id, &body.sealed).await?;
    }
    notify(&state, &[me], Some(caller.session.id)).await;
    Ok(no_content())
}

/// An item of a body's array as valibot's `v.object` takes one: only from a JSON object (serde
/// would build a struct from an array too, field by field).
fn object<T: DeserializeOwned>(item: Map<String, Value>, what: &str) -> Result<T, ApiError> {
    serde_json::from_value(Value::Object(item))
        .map_err(|err| ApiError::Invalid(format!("{what}: {err}")))
}

/// One of `GroupNamesSchema`'s names.
#[derive(Deserialize)]
struct Name {
    user: String,
    sealed: String,
}

/// `GroupNamesSchema`
#[derive(Deserialize)]
pub(in crate::routes) struct NamesBody {
    names: Vec<Map<String, Value>>,
}

/// PUT /api/groups/:id/names: the owner renames the group, sealing the name for each member.
pub(in crate::routes) async fn rename(
    State(state): State<AppRef>,
    caller: Caller,
    Path(id): Path<String>,
    JsonBody(body): JsonBody<NamesBody>,
) -> Result<Response, ApiError> {
    let names = body
        .names
        .into_iter()
        .enumerate()
        .map(|(i, n)| {
            let n: Name = object(n, &format!("names.{i}"))?;
            let user = body_uuid(&n.user, &format!("names.{i}.user"))?;
            group_sealed(&n.sealed, &format!("names.{i}.sealed"))?;
            Ok((user, n.sealed))
        })
        .collect::<Result<Vec<_>, ApiError>>()?;
    if names.len() > usize::try_from(MAX_GROUP_PEOPLE).unwrap_or(usize::MAX) {
        return Err(ApiError::Invalid("names: Invalid length".into()));
    }
    let group = path_id(&id)?;
    let users = {
        let mut db = state.pool.get().await?;
        rename_group(&mut db, group, caller.session.user.id, &names).await?
    };
    notify(&state, &users, Some(caller.session.id)).await;
    Ok(no_content())
}

/// One of `GroupInviteSchema`'s bundled list invitations.
#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct BundledShare {
    space_id: String,
    sealed: String,
}

/// `GroupInviteSchema`
#[derive(Deserialize)]
pub(in crate::routes) struct InviteBody {
    to: String,
    sealed: String,
    shares: Vec<Map<String, Value>>,
}

impl InviteBody {
    /// valibot's checks, in the schema's order.
    fn check(self) -> Result<Invite, ApiError> {
        let to = body_uuid(&self.to, "to")?;
        group_sealed(&self.sealed, "sealed")?;
        let shares = self
            .shares
            .into_iter()
            .enumerate()
            .map(|(i, sh)| {
                let sh: BundledShare = object(sh, &format!("shares.{i}"))?;
                let space = body_uuid(&sh.space_id, &format!("shares.{i}.spaceId"))?;
                share_sealed(&sh.sealed, &format!("shares.{i}.sealed"))?;
                Ok((space, sh.sealed))
            })
            .collect::<Result<Vec<_>, ApiError>>()?;
        if shares.len() > MAX_BUNDLED {
            return Err(ApiError::Invalid("shares: Invalid length".into()));
        }
        Ok(Invite {
            to,
            sealed: self.sealed,
            shares,
        })
    }
}

/// `unconfirmed`: an invitation shows the inviter's address: only a confirmed one (as for lists,
/// BePAS4kb).
async fn unconfirmed(state: &AppRef, user: Uuid) -> Result<bool, ApiError> {
    let db = state.pool.get().await?;
    let row = db
        .query_opt(
            "select email_enc is not null and not email_verified as refused
             from users where id = $1",
            &[&user],
        )
        .await?;
    Ok(row
        .map(|r| r.try_get::<_, bool>("refused"))
        .transpose()?
        .unwrap_or(false))
}

/// POST /api/groups/:id/invites: the owner invites someone, with the invitations to everything
/// already shared with the group that the owner can invite to (bundled: one Accept).
pub(in crate::routes) async fn invite(
    State(state): State<AppRef>,
    caller: Caller,
    Path(id): Path<String>,
    JsonBody(body): JsonBody<InviteBody>,
) -> Result<Response, ApiError> {
    let req = body.check()?;
    let group = path_id(&id)?;
    let me = caller.session.user.id;
    if unconfirmed(&state, me).await? {
        return Err(refused(StatusCode::FORBIDDEN, "email_unconfirmed"));
    }
    if !Limits::of(&state).invites.take(&me.to_string(), 1).await? {
        return Err(refused(StatusCode::TOO_MANY_REQUESTS, "too_many_invites"));
    }
    let users = {
        let mut db = state.pool.get().await?;
        invite_to_group(&mut db, group, me, &req).await?
    };
    notify(&state, &users, None).await;
    Ok(no_content())
}

/// DELETE /api/groups/invites/:id: withdraws (the owner) or declines (the invitee) a group
/// invitation.
pub(in crate::routes) async fn drop_invite(
    State(state): State<AppRef>,
    caller: Caller,
    Path(id): Path<String>,
) -> Result<Response, ApiError> {
    let invite = path_id(&id)?;
    let users = {
        let mut db = state.pool.get().await?;
        drop_group_invite(&mut db, invite, caller.session.user.id).await?
    };
    notify(&state, &users, Some(caller.session.id)).await;
    Ok(no_content())
}

/// POST /api/groups/invites/:id/accept
pub(in crate::routes) async fn accept_invite(
    State(state): State<AppRef>,
    caller: Caller,
    Path(id): Path<String>,
) -> Result<Response, ApiError> {
    let invite = path_id(&id)?;
    let users = {
        let mut db = state.pool.get().await?;
        accept_group_invite(&mut db, invite, caller.session.user.id).await?
    };
    notify(&state, &users, Some(caller.session.id)).await;
    Ok(no_content())
}

/// DELETE /api/groups/:id/members/:user: the owner takes someone out, or a member leaves.
pub(in crate::routes) async fn leave(
    State(state): State<AppRef>,
    caller: Caller,
    Path((id, user)): Path<(String, String)>,
) -> Result<Response, ApiError> {
    let (group, user) = (path_id(&id)?, path_id(&user)?);
    let users = {
        let mut db = state.pool.get().await?;
        leave_group(&mut db, group, caller.session.user.id, user).await?
    };
    notify(&state, &users, Some(caller.session.id)).await;
    Ok(no_content())
}

/// `GroupOwnerSchema`
#[derive(Deserialize)]
pub(in crate::routes) struct OwnerBody {
    to: String,
}

/// POST /api/groups/:id/owner: hands the group to another member.
pub(in crate::routes) async fn make_owner(
    State(state): State<AppRef>,
    caller: Caller,
    Path(id): Path<String>,
    JsonBody(body): JsonBody<OwnerBody>,
) -> Result<Response, ApiError> {
    let to = body_uuid(&body.to, "to")?;
    let group = path_id(&id)?;
    let users = {
        let mut db = state.pool.get().await?;
        make_group_owner(&mut db, group, caller.session.user.id, to).await?
    };
    notify(&state, &users, Some(caller.session.id)).await;
    Ok(no_content())
}

/// DELETE /api/groups/:id: the owner ends the group.
pub(in crate::routes) async fn end(
    State(state): State<AppRef>,
    caller: Caller,
    Path(id): Path<String>,
) -> Result<Response, ApiError> {
    let group = path_id(&id)?;
    let users = {
        let mut db = state.pool.get().await?;
        end_group(&mut db, group, caller.session.user.id).await?
    };
    notify(&state, &users, Some(caller.session.id)).await;
    Ok(no_content())
}

/// `SpaceGroupSchema`
#[derive(Deserialize)]
pub(in crate::routes) struct SpaceGroupBody {
    group: String,
    #[serde(default, deserialize_with = "present")]
    role: Option<String>,
}

/// POST /api/spaces/:id/groups: shares a list with everyone in a group. Asked for a role, it
/// answers with the one the link has now (a link from before keeps its own), so the app knows the
/// server noted it (one from before the roles answers nothing).
pub(in crate::routes) async fn link(
    State(state): State<AppRef>,
    caller: Caller,
    Path(id): Path<String>,
    JsonBody(body): JsonBody<SpaceGroupBody>,
) -> Result<Response, ApiError> {
    let group = body_uuid(&body.group, "group")?;
    let role = checks::role(body.role.as_deref())?;
    let space = path_id(&id)?;
    let (users, linked) = {
        let mut db = state.pool.get().await?;
        link_space(&mut db, space, group, caller.session.user.id, role).await?
    };
    notify(&state, &users, Some(caller.session.id)).await;
    Ok(match (role, linked) {
        (None, None) => no_content(),
        (_, linked) => Json(json!({ "role": linked.unwrap_or("editor") })).into_response(),
    })
}

/// PUT /api/spaces/:id/groups/:group: the list's owner says what the group's people may do.
pub(in crate::routes) async fn set_role(
    State(state): State<AppRef>,
    caller: Caller,
    Path((id, group)): Path<(String, String)>,
    JsonBody(body): JsonBody<RoleBody>,
) -> Result<Response, ApiError> {
    let role = body.check()?;
    let (space, group) = (path_id(&id)?, path_id(&group)?);
    let users = {
        let mut db = state.pool.get().await?;
        set_group_role(&mut db, space, group, caller.session.user.id, role).await?
    };
    notify(&state, &users, Some(caller.session.id)).await;
    Ok(no_content())
}

/// DELETE /api/spaces/:id/groups/:group: stops sharing a list with a group.
pub(in crate::routes) async fn unlink_route(
    State(state): State<AppRef>,
    caller: Caller,
    Path((id, group)): Path<(String, String)>,
) -> Result<Response, ApiError> {
    let (space, group) = (path_id(&id)?, path_id(&group)?);
    let users = {
        let mut db = state.pool.get().await?;
        unlink_space(&mut db, space, group, caller.session.user.id).await?
    };
    notify(&state, &users, Some(caller.session.id)).await;
    Ok(no_content())
}
