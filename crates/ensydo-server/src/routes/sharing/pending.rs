//! Pending shares (docs/architecture.md, "Pending shares"): inviting someone to a list or a group
//! by an email address with no account behind it yet (or one that isn't confirmed, or has no key
//! yet).
//!
//! Without user discovery (`discovery: false`; yHxA385P) the inviter learns nothing of the
//! account until its owner accepted the request (`accepted_by`).

use http::StatusCode;
use serde_json::{Map, Value, json};
use tokio_postgres::GenericClient;
use uuid::Uuid;

use super::lists::{membership, open_email, refused, viewer_of};
use crate::auth::{User, hash_token, new_token};
use crate::config::{Config, Signup};
use crate::data_key::DataKey;
use crate::error::ApiError;

/// `PENDING_TTL_MS` (= invitations.ts `INVITE_TTL_MS`): 14 days.
pub(super) const PENDING_TTL_MS: i64 = 14 * 24 * 60 * 60_000;
/// protocol-groups.ts `MAX_GROUP_PEOPLE`
const MAX_GROUP_PEOPLE: i32 = 50;

/// An ISO time as JS' `toISOString` writes it, from a timestamptz column.
pub(super) const ISO: &str = "to_char({} at time zone 'UTC', 'YYYY-MM-DD\"T\"HH24:MI:SS.MS\"Z\"')";

/// [`ISO`] for a column.
pub(super) fn iso(column: &str) -> String {
    ISO.replace("{}", column)
}

/// How a pending share went out: `PendingVia`.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(super) enum Via {
    /// The invitee got a sign-up link.
    Email,
    /// The admins were asked to invite them (invite-only servers).
    Admin,
}

impl Via {
    pub(super) const fn as_str(self) -> &'static str {
        match self {
            Self::Email => "email",
            Self::Admin => "admin",
        }
    }
}

/// `pendingVia`: with open sign-up and SMTP an email with a sign-up link; invite-only a request
/// to the admins; open sign-up without SMTP: not at all.
pub(super) fn pending_via(config: &Config, mail: bool) -> Option<Via> {
    if config.password_signup == Signup::Open {
        return mail.then_some(Via::Email);
    }
    Some(Via::Admin)
}

/// What to invite to: a list or a group.
#[derive(Debug, Clone, Copy)]
pub(super) enum Target {
    Space(Uuid),
    Group(Uuid),
}

/// The upsert both `createPending` and `createPendingGroup` make, on `column`'s conflict.
fn upsert(column: &str) -> String {
    format!(
        "insert into pending_shares ({column}, from_user, email_enc, email_hmac, via, token_hash,
           expires_at, role)
         values ($1, $2, $3, $4, $5, $6, now() + $7::bigint * interval '1 millisecond', $8)
         on conflict ({column}, email_hmac) do update set from_user = excluded.from_user,
           via = excluded.via, token_hash = excluded.token_hash, expires_at = excluded.expires_at,
           created_at = now(),
           role = case when excluded.role is not null or $9 then excluded.role
             else pending_shares.role end,
           accepted_at = case when pending_shares.from_user = excluded.from_user
             then pending_shares.accepted_at end,
           accepted_by = case when pending_shares.from_user = excluded.from_user
             then pending_shares.accepted_by end,
           declined_at = case when pending_shares.from_user = excluded.from_user
             then pending_shares.declined_at end
         returning role"
    )
}

/// `createPending` / `createPendingGroup`: stores (or renews) a pending share. `Via::Email`
/// comes with a sign-up link token (only its hash is stored), which is returned, with the role
/// noted (`viewer` or none). `role`: how the address joins a list (TZUZD20X); without one, or an
/// `editor` not said by the list's owner, an address invited to look before stays that.
pub(super) async fn create_pending(
    db: &mut deadpool_postgres::Object,
    key: &DataKey,
    target: Target,
    from: &User,
    email: &str,
    via: Via,
    role: Option<&str>,
) -> Result<(Option<String>, Option<&'static str>), ApiError> {
    let hmac = key.email_lookup(email)?;
    let token = (via == Via::Email).then(new_token);
    let token_hash = token.as_deref().map(hash_token);
    let sealed = key.seal_email(email)?;
    let self_invite = from
        .email
        .as_deref()
        .is_some_and(|e| e.to_lowercase() == email);
    let mut raises = false;
    let column = match target {
        Target::Space(space) => {
            let Some(m) = membership(&***db, space, from.id, &["list"]).await? else {
                return Err(refused(StatusCode::NOT_FOUND, "not_found"));
            };
            if m.role != "owner" && m.role != "editor" {
                return Err(refused(StatusCode::FORBIDDEN, "not_owner"));
            }
            if from.agent_of.is_some() {
                return Err(refused(StatusCode::FORBIDDEN, "agent_cannot_invite"));
            }
            if self_invite {
                return Err(refused(StatusCode::BAD_REQUEST, "self"));
            }
            let member = db
                .query_opt(
                    "select 1 from space_members m join users u on u.id = m.user_id
                     where m.space_id = $1 and u.email_hmac = $2",
                    &[&space, &hmac],
                )
                .await?;
            if member.is_some() {
                return Err(refused(StatusCode::CONFLICT, "already_member"));
            }
            raises = m.role == "owner" && role == Some("editor");
            "space_id"
        }
        Target::Group(_) => {
            if from.agent_of.is_some() {
                return Err(refused(StatusCode::FORBIDDEN, "agent_cannot_invite"));
            }
            if self_invite {
                return Err(refused(StatusCode::BAD_REQUEST, "self"));
            }
            // What a group's people may do is each list's.
            if role.is_some() {
                return Err(refused(StatusCode::BAD_REQUEST, "wrong_kind"));
            }
            "group_id"
        }
    };
    let tx = db.transaction().await?;
    let id = match target {
        Target::Space(space) | Target::Group(space) => space,
    };
    if let Target::Group(group) = target {
        let Some(row) = tx
            .query_opt(
                "select g.owner_id,
                   (select count(*)::int from group_members where group_id = g.id)
                   + (select count(*)::int from group_invites where group_id = g.id)
                   + (select count(*)::int from pending_shares q where q.group_id = g.id
                       and q.email_hmac <> $3 and q.expires_at > now()) as people
                 from groups g join group_members gm on gm.group_id = g.id and gm.user_id = $2
                 where g.id = $1 for no key update of g",
                &[&group, &from.id, &hmac],
            )
            .await?
        else {
            return Err(refused(StatusCode::NOT_FOUND, "not_found"));
        };
        if row.try_get::<_, Uuid>("owner_id")? != from.id {
            return Err(refused(StatusCode::FORBIDDEN, "not_owner"));
        }
        let member = tx
            .query_opt(
                "select 1 from group_members m join users u on u.id = m.user_id
                 where m.group_id = $1 and u.email_hmac = $2",
                &[&group, &hmac],
            )
            .await?;
        if member.is_some() {
            return Err(refused(StatusCode::CONFLICT, "already_member"));
        }
        if row.try_get::<_, i32>("people")? >= MAX_GROUP_PEOPLE {
            return Err(refused(StatusCode::CONFLICT, "group_full"));
        }
    }
    tx.execute("delete from pending_shares where expires_at < now()", &[])
        .await?;
    let row = tx
        .query_one(
            &upsert(column),
            &[
                &id,
                &from.id,
                &sealed,
                &hmac,
                &via.as_str(),
                &token_hash,
                &PENDING_TTL_MS,
                &viewer_of(role),
                &raises,
            ],
        )
        .await?;
    let noted = viewer_of(row.try_get("role")?);
    tx.commit().await?;
    Ok((token, noted))
}

/// The list's owner says how an address invited by email joins it (TZUZD20X).
pub(super) async fn set_pending_role(
    db: &impl GenericClient,
    space: Uuid,
    by: Uuid,
    id: Uuid,
    role: &str,
) -> Result<(), ApiError> {
    let Some(m) = membership(db, space, by, &["list"]).await? else {
        return Err(refused(StatusCode::NOT_FOUND, "not_found"));
    };
    if m.role != "owner" {
        return Err(refused(StatusCode::FORBIDDEN, "not_owner"));
    }
    let set = db
        .execute(
            "update pending_shares set role = $3
             where id = $1 and space_id = $2 and expires_at > now()",
            &[&id, &space, &viewer_of(Some(role))],
        )
        .await?;
    if set == 0 {
        return Err(refused(StatusCode::NOT_FOUND, "not_found"));
    }
    Ok(())
}

/// `withdrawPending`: the list's owner, or whoever sent it.
pub(super) async fn withdraw_pending(
    db: &impl GenericClient,
    space: Uuid,
    by: Uuid,
    id: Uuid,
) -> Result<(), ApiError> {
    let Some(m) = membership(db, space, by, &["list"]).await? else {
        return Err(refused(StatusCode::NOT_FOUND, "not_found"));
    };
    let owner = m.role == "owner";
    let gone = db
        .execute(
            "delete from pending_shares where id = $1 and space_id = $2
               and ($3 or from_user = $4)",
            &[&id, &space, &owner, &by],
        )
        .await?;
    if gone == 0 {
        return Err(refused(StatusCode::NOT_FOUND, "not_found"));
    }
    Ok(())
}

/// `withdrawPendingGroup`: a group's pending share, by its owner.
pub(super) async fn withdraw_pending_group(
    db: &impl GenericClient,
    group: Uuid,
    by: Uuid,
    id: Uuid,
) -> Result<(), ApiError> {
    let gone = db
        .execute(
            "delete from pending_shares p using groups g
             where p.id = $1 and p.group_id = $2 and g.id = p.group_id and g.owner_id = $3",
            &[&id, &group, &by],
        )
        .await?;
    if gone == 0 {
        return Err(refused(StatusCode::NOT_FOUND, "not_found"));
    }
    Ok(())
}

/// `pendingDone`: the real invitation went out (or they joined): the pending share for this
/// user is done.
pub(super) async fn pending_done(
    tx: &impl GenericClient,
    space: Uuid,
    user: Uuid,
) -> Result<(), ApiError> {
    tx.execute(
        "delete from pending_shares p using users u
         where u.id = $1 and p.space_id = $2 and p.email_hmac = u.email_hmac",
        &[&user, &space],
    )
    .await?;
    Ok(())
}

/// `pendingGroupDone`: the group invitation went out (or they joined): the group's pending share
/// for them is done.
pub(super) async fn pending_group_done(
    tx: &impl GenericClient,
    group: Uuid,
    user: Uuid,
) -> Result<(), ApiError> {
    tx.execute(
        "delete from pending_shares p using users u
         where u.id = $2 and p.group_id = $1 and p.email_hmac = u.email_hmac",
        &[&group, &user],
    )
    .await?;
    Ok(())
}

/// What the server knows of the account behind an email: `accountState`.
pub(super) enum Account {
    /// Nobody has it.
    None,
    /// An account: its kind (`unconfirmed`, `no_key`, `ready`), id, locale and address.
    Some {
        kind: &'static str,
        id: Uuid,
        locale: String,
        email: String,
    },
}

/// `accountState`
pub(super) async fn account_state(
    db: &impl GenericClient,
    key: &DataKey,
    email: &str,
) -> Result<Account, ApiError> {
    let hmac = key.email_lookup(email)?;
    let Some(row) = db
        .query_opt(
            "select u.id, u.email_enc, u.locale, u.email_verified as verified,
               exists (select 1 from user_keys k where k.user_id = u.id
                 and k.kem_public_key is not null) as key
             from users u where u.email_hmac = $1 and u.owner_id is null
             order by u.email_verified desc, u.created_at limit 1",
            &[&hmac],
        )
        .await?
    else {
        return Ok(Account::None);
    };
    let verified: bool = row.try_get("verified")?;
    let has_key: bool = row.try_get("key")?;
    let sealed: Option<Vec<u8>> = row.try_get("email_enc")?;
    let kind = match (verified, has_key) {
        (false, _) => "unconfirmed",
        (true, true) => "ready",
        (true, false) => "no_key",
    };
    Ok(Account::Some {
        kind,
        id: row.try_get("id")?,
        locale: row.try_get("locale")?,
        email: open_email(key, sealed.as_deref())?.unwrap_or_default(),
    })
}

/// `pendingOf`: the pending shares of a list: all of them for its owner, the ones they sent for
/// anyone else. `user` is there once the invitee can get the invitation (and without user
/// discovery only once they accepted it).
pub(super) async fn pending_of(
    db: &impl GenericClient,
    key: &DataKey,
    space: Uuid,
    viewer: Uuid,
    all: bool,
    discovery: bool,
) -> Result<Vec<Value>, ApiError> {
    pending_rows(db, key, "space_id", space, viewer, all, discovery).await
}

/// `pendingOfGroup`: the pending shares of a group (gpdH6hma), for its owner, who alone invites
/// to it.
pub(super) async fn pending_of_group(
    db: &impl GenericClient,
    key: &DataKey,
    group: Uuid,
    owner: Uuid,
    discovery: bool,
) -> Result<Vec<Value>, ApiError> {
    pending_rows(db, key, "group_id", group, owner, true, discovery).await
}

/// `pendingRows`: the pending shares whose `column` (`space_id` or `group_id`) is `id`.
async fn pending_rows(
    db: &impl GenericClient,
    key: &DataKey,
    column: &str,
    id: Uuid,
    viewer: Uuid,
    all: bool,
    discovery: bool,
) -> Result<Vec<Value>, ApiError> {
    let query = format!(
        "select p.id, p.email_enc, p.via, p.from_user, p.role, {expires} as expires_at,
           u.id as user_id, u.email_enc as user_email, k.public_key, k.kem_public_key
         from pending_shares p
         left join lateral (
           select u.id, u.email_enc from users u
           where u.email_hmac = p.email_hmac and u.email_verified and u.owner_id is null
             and exists (select 1 from user_keys k where k.user_id = u.id
               and k.kem_public_key is not null)
             and ($4 or u.id = p.accepted_by)
           order by u.created_at limit 1) u on true
         left join user_keys k on k.user_id = u.id
         where p.{column} = $1 and p.expires_at > now()
           and ($3 or p.from_user = $2)
         order by p.created_at",
        expires = iso("p.expires_at")
    );
    let rows = db.query(&query, &[&id, &viewer, &all, &discovery]).await?;
    let mut out = Vec::with_capacity(rows.len());
    for r in &rows {
        let email: Option<Vec<u8>> = r.try_get("email_enc")?;
        let user_id: Option<Uuid> = r.try_get("user_id")?;
        let public_key: Option<String> = r.try_get("public_key")?;
        let mut p = Map::new();
        p.insert("id".into(), json!(r.try_get::<_, Uuid>("id")?.to_string()));
        p.insert(
            "email".into(),
            json!(open_email(key, email.as_deref())?.unwrap_or_default()),
        );
        p.insert("via".into(), json!(r.try_get::<_, String>("via")?));
        p.insert(
            "invitedBy".into(),
            json!(r.try_get::<_, Uuid>("from_user")?.to_string()),
        );
        p.insert(
            "expiresAt".into(),
            json!(r.try_get::<_, String>("expires_at")?),
        );
        if let Some(role) = viewer_of(r.try_get("role")?) {
            p.insert("role".into(), json!(role));
        }
        if let (Some(id), Some(public_key)) = (user_id, public_key) {
            let user_email: Option<Vec<u8>> = r.try_get("user_email")?;
            p.insert(
                "user".into(),
                json!({
                    "id": id.to_string(),
                    "email": open_email(key, user_email.as_deref())?,
                    "publicKey": public_key,
                    "kemPublicKey": r.try_get::<_, Option<String>>("kem_public_key")?,
                }),
            );
        }
        out.push(Value::Object(p));
    }
    Ok(out)
}

/// `pendingInviters`: who sent pending shares to this user's email (their devices have an
/// invitation to send). Without user discovery only those the user accepted.
pub(super) async fn pending_inviters(
    db: &impl GenericClient,
    user: Uuid,
    discovery: bool,
) -> Result<Vec<Uuid>, ApiError> {
    db.query(
        "select distinct p.from_user from pending_shares p
         join users u on p.email_hmac = u.email_hmac
         where u.id = $1 and p.expires_at > now()
           and ($2 or p.accepted_by = u.id)",
        &[&user, &discovery],
    )
    .await?
    .iter()
    .map(|r| r.try_get("from_user").map_err(Into::into))
    .collect()
}

/// `shareRequests`: the share requests waiting for this user (without user discovery): who asks
/// and for which list, `accepted` once the user said yes.
pub(super) async fn share_requests(
    db: &impl GenericClient,
    key: &DataKey,
    user: Uuid,
) -> Result<Vec<Value>, ApiError> {
    requests(db, key, user, RequestsTo::List).await
}

/// `groupRequests`: the requests to join a group waiting for this user (as share requests, for
/// a group; `GET /api/groups` `requests`).
pub(super) async fn group_requests(
    db: &impl GenericClient,
    key: &DataKey,
    user: Uuid,
) -> Result<Vec<Value>, ApiError> {
    requests(db, key, user, RequestsTo::Group).await
}

/// What requests are for: a list's (`requestRows`) or a group's (`groupRequestRows`).
#[derive(Clone, Copy)]
enum RequestsTo {
    List,
    Group,
}

/// The share or group requests waiting for `user`, as the apps get them.
async fn requests(
    db: &impl GenericClient,
    key: &DataKey,
    user: Uuid,
    to: RequestsTo,
) -> Result<Vec<Value>, ApiError> {
    let (column, field, target) = match to {
        RequestsTo::List => (
            "space_id",
            "spaceId",
            "join spaces s on s.id = p.space_id and s.deleted_at is null
             where me.email_verified and p.expires_at > now() and p.declined_at is null
               and (p.accepted_by is null or p.accepted_by = me.id) and p.from_user <> me.id
               and not exists (select 1 from space_members x where x.space_id = p.space_id
                 and x.user_id = me.id)",
        ),
        RequestsTo::Group => (
            "group_id",
            "groupId",
            "join groups g on g.id = p.group_id
             where me.email_verified and p.expires_at > now() and p.declined_at is null
               and (p.accepted_by is null or p.accepted_by = me.id) and p.from_user <> me.id
               and not exists (select 1 from group_members x where x.group_id = p.group_id
                 and x.user_id = me.id)",
        ),
    };
    let query = format!(
        "select p.id, p.{column} as target, f.id as from_id, f.email_enc as from_email,
           k.public_key, k.kem_public_key, {expires} as expires_at,
           p.accepted_by is not distinct from me.id as accepted, p.role
         from pending_shares p join users me on me.id = $1 and me.email_hmac = p.email_hmac
         join users f on f.id = p.from_user join user_keys k on k.user_id = f.id
         {target}
         order by p.created_at",
        expires = iso("p.expires_at")
    );
    let rows = db.query(&query, &[&user]).await?;
    let mut out = Vec::with_capacity(rows.len());
    for r in &rows {
        let email: Option<Vec<u8>> = r.try_get("from_email")?;
        let mut req = Map::new();
        req.insert("id".into(), json!(r.try_get::<_, Uuid>("id")?.to_string()));
        req.insert(
            field.into(),
            json!(r.try_get::<_, Uuid>("target")?.to_string()),
        );
        req.insert(
            "from".into(),
            json!({
                "id": r.try_get::<_, Uuid>("from_id")?.to_string(),
                "email": open_email(key, email.as_deref())?,
                "publicKey": r.try_get::<_, String>("public_key")?,
                "kemPublicKey": r.try_get::<_, Option<String>>("kem_public_key")?,
            }),
        );
        req.insert(
            "expiresAt".into(),
            json!(r.try_get::<_, String>("expires_at")?),
        );
        if let Some(role) = viewer_of(r.try_get("role")?) {
            req.insert("role".into(), json!(role));
        }
        if r.try_get::<_, bool>("accepted")? {
            req.insert("accepted".into(), json!(true));
        }
        out.push(Value::Object(req));
    }
    Ok(out)
}

/// `answerRequest`: accepting sets `accepted_at` (the inviter learns the account), declining
/// `declined_at`. Returns the inviters to wake (none for a decline).
pub(super) async fn answer_request(
    db: &impl GenericClient,
    user: Uuid,
    id: Uuid,
    accept: bool,
) -> Result<Vec<Uuid>, ApiError> {
    let rows = db
        .query(
            "update pending_shares p
             set accepted_at = case when $3 then now() end,
               accepted_by = case when $3 then me.id end,
               declined_at = case when not $3 then now() end
             from users me
             where p.id = $1 and me.id = $2 and me.email_hmac = p.email_hmac
               and me.email_verified
               and p.expires_at > now() and p.declined_at is null and p.accepted_by is null
               and p.from_user <> me.id
             returning p.from_user",
            &[&id, &user, &accept],
        )
        .await?;
    if rows.is_empty() {
        return Err(refused(StatusCode::NOT_FOUND, "not_found"));
    }
    if !accept {
        return Ok(Vec::new());
    }
    rows.iter()
        .map(|r| r.try_get("from_user").map_err(Into::into))
        .collect()
}
