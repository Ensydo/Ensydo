//! Pull, push and forget over the records table. The messages are `ensydo_types::protocol`'s; the routes are
//! `routes/sync.rs`.

use std::collections::{BTreeMap, BTreeSet};
use std::sync::{Mutex, PoisonError};
use std::time::Duration;

use ensydo_types::js::{Record, True};
use ensydo_types::protocol::{
    Accepted, ForgetRequest, ForgetResponse, Forgotten, MAX_PULL_BYTES, PULL_PAGE_SIZE,
    PullResponse, PurgedRecord, PushRecord, PushRequest, PushResponse, Pushed, ServerRecord,
    SpaceInfo, SpaceKind, SpaceRole,
};
use http::StatusCode;
use tokio::time::Instant;
use tokio_postgres::GenericClient;
use tokio_postgres::types::ToSql;
use uuid::Uuid;

use crate::data_key::DataKey;
use crate::error::ApiError;

/// quotas.ts `DEFAULT_LIMITS`, the parts sync uses (`config.limits` is only set by TS's tests).
pub mod limits {
    const MB: u64 = 1024 * 1024;
    /// Records in the lists an account owns (shared lists count for their owner).
    pub const RECORDS: u64 = 250_000;
    /// What those records' ciphertexts may add up to.
    pub const RECORD_BYTES: u64 = 1024 * MB;
    /// Markers of deleted records those lists may keep; past it new records wait on the device.
    pub const MARKERS: u64 = 1_000_000;
    /// Lists an account may own.
    pub const LISTS: u64 = 1000;
    /// Records an account may push per [`WRITE_WINDOW`].
    pub const WRITES: u64 = 20_000;
    /// Ciphertext an account may push per [`WRITE_WINDOW`].
    pub const WRITE_BYTES: u64 = 256 * MB;
    /// `WRITE_WINDOW_MS`
    pub const WRITE_WINDOW: std::time::Duration = std::time::Duration::from_secs(10 * 60);
}

/// A push the server refuses as a whole: the client sent something it must never send
/// (`PushRejected`). Its message is the answer's `error`.
#[derive(Debug, thiserror::Error)]
pub enum SyncError {
    /// `PushRejected`: the status and the message.
    #[error("{message} ({status})")]
    Rejected {
        /// 400, 403 or 413.
        status: StatusCode,
        /// The answer's `error`.
        message: String,
    },
    /// Anything else.
    #[error(transparent)]
    Api(#[from] ApiError),
}

impl From<tokio_postgres::Error> for SyncError {
    fn from(err: tokio_postgres::Error) -> Self {
        Self::Api(err.into())
    }
}

fn rejected(status: StatusCode, message: impl Into<String>) -> SyncError {
    SyncError::Rejected {
        status,
        message: message.into(),
    }
}

/// `isLegacyDerivedId`: an unkeyed derived ID (UUIDv8, variant 10).
#[must_use]
pub fn is_legacy_derived_id(id: &str) -> bool {
    let b = id.as_bytes();
    b.get(14) == Some(&b'8') && b.get(19).is_some_and(|c| b"89ab".contains(c))
}

/// `isOldKeyedId`: keyed with todo's labels (UUIDv8, variant bits 111).
#[must_use]
pub fn is_old_keyed_id(id: &str) -> bool {
    let b = id.as_bytes();
    b.get(14) == Some(&b'8') && b.get(19).is_some_and(|c| b"ef".contains(c))
}

/// `isOldDerivedId`
#[must_use]
pub fn is_old_derived_id(id: &str) -> bool {
    is_legacy_derived_id(id) || is_old_keyed_id(id)
}

/// A timestamp column as `Date#toISOString` writes it (UTC, milliseconds).
#[must_use]
pub fn iso(column: &str) -> String {
    format!("to_char({column} at time zone 'UTC', 'YYYY-MM-DD\"T\"HH24:MI:SS.MS\"Z\"')")
}

fn uuid(id: &str) -> Result<Uuid, SyncError> {
    // The routes only let UUIDs through: anything else is a bug.
    Uuid::parse_str(id).map_err(|e| SyncError::Api(ApiError::Internal(format!("uuid: {e}"))))
}

fn uuids<'a>(ids: impl IntoIterator<Item = &'a String>) -> Result<Vec<Uuid>, SyncError> {
    ids.into_iter().map(|id| uuid(id)).collect()
}

fn seq(n: i64) -> u64 {
    u64::try_from(n).unwrap_or(0)
}

fn pg_seq(n: u64) -> i64 {
    i64::try_from(n).unwrap_or(i64::MAX)
}

/// A pushed record as the server has it: `bytes` of ciphertext, `None` for a tombstone.
struct Current {
    seq: u64,
    bytes: Option<i64>,
    fixed: bool,
}

/// A row of records: key_id and ciphertext are null for a purged record's tombstone.
#[derive(Debug, Clone)]
struct Row {
    space_id: String,
    id: String,
    key_id: Option<String>,
    seq: u64,
    ciphertext: Option<Vec<u8>>,
    trashed: bool,
}

impl Row {
    fn read(r: &tokio_postgres::Row) -> Result<Self, tokio_postgres::Error> {
        Ok(Self {
            space_id: r.try_get::<_, Uuid>("space_id")?.to_string(),
            id: r.try_get::<_, Uuid>("id")?.to_string(),
            key_id: r.try_get("key_id")?,
            seq: seq(r.try_get("seq")?),
            ciphertext: r.try_get("ciphertext")?,
            trashed: r.try_get::<_, Option<bool>>("trashed")?.unwrap_or(false),
        })
    }

    /// `toServerRecord`
    fn server_record(&self) -> ServerRecord {
        ServerRecord {
            space_id: self.space_id.clone(),
            id: self.id.clone(),
            key_id: self.key_id.clone().unwrap_or_default(),
            seq: self.seq,
            ciphertext: self.ciphertext.clone().unwrap_or_default(),
            trashed: self.trashed.then_some(true),
        }
    }

    /// `toPurged`
    fn purged(&self) -> PurgedRecord {
        PurgedRecord {
            space_id: self.space_id.clone(),
            id: self.id.clone(),
            seq: self.seq,
        }
    }
}

const ROW: &str = "space_id, id, key_id, seq, ciphertext, trashed_at is not null as trashed";

/// Bytes of the newer versions a push's purges may bring back; the app goes on as if a purge
/// were done when its answer names nothing, so past this the push is refused.
const MAX_PURGE_CONFLICT_BYTES: usize = 4 * MAX_PULL_BYTES;

/// The records a push or forget was too old for, as they are now: each once, in the order they
/// were named, up to [`MAX_PULL_BYTES`] of ciphertext as a pull (at least one). One left out
/// stays as it was on the device, whose next pull or push brings it.
async fn newer(
    tx: &impl GenericClient,
    keys: &[(String, String)],
    max_bytes: usize,
) -> Result<Vec<ServerRecord>, ApiError> {
    if keys.is_empty() {
        return Ok(Vec::new());
    }
    let parsed = |id: &String| {
        Uuid::parse_str(id).map_err(|err| ApiError::Internal(format!("a record's ID: {err}")))
    };
    let spaces: Vec<Uuid> = keys
        .iter()
        .map(|k| parsed(&k.0))
        .collect::<Result<_, _>>()?;
    let ids: Vec<Uuid> = keys
        .iter()
        .map(|k| parsed(&k.1))
        .collect::<Result<_, _>>()?;
    let rows = tx
        .query(
            &format!(
                "select {ROW} from (
                   select r.*, n, row_number() over (order by n) as at,
                     sum(octet_length(r.ciphertext)) over (order by n) as total
                   from (select space_id, id, min(n) as n
                         from unnest($1::uuid[], $2::uuid[]) with ordinality as f(space_id, id, n)
                         group by space_id, id) f
                   join records r using (space_id, id)) r
                 where at = 1 or total <= $3::bigint
                 order by n"
            ),
            &[&spaces, &ids, &i64::try_from(max_bytes).unwrap_or(i64::MAX)],
        )
        .await?;
    rows.iter()
        .map(|r| Ok(Row::read(r)?.server_record()))
        .collect()
}

/// pending-shares.ts `readyCondition` ($1: the user, $2: discovery).
const READY: &str = "exists (
    select 1 from pending_shares p join users u on u.email_hmac = p.email_hmac
    where p.space_id = s.id and p.from_user = $1 and p.expires_at > now()
      and ($2 or u.id = p.accepted_by)
      and u.email_verified and u.owner_id is null
      and exists (select 1 from user_keys k where k.user_id = u.id and k.kem_public_key is not null)
      and not exists (select 1 from space_members x where x.space_id = s.id and x.user_id = u.id))";

/// sharing.ts `staleInvites` ($1: the user).
const STALE_INVITES: &str = "exists (
    select 1 from space_shares sh
    join user_keys kt on kt.user_id = sh.to_user
    join user_keys kf on kf.user_id = sh.from_user
    where sh.space_id = s.id and sh.from_user = $1 and sh.kind = 'invite'
      and kt.kem_at is not null
      and (greatest(kt.kem_at, kf.created_at) > sh.created_at or sh.sealed = ''))";

fn kind(text: &str) -> SpaceKind {
    match text {
        "personal" => SpaceKind::Personal,
        "profile" => SpaceKind::Profile,
        _ => SpaceKind::List,
    }
}

fn role(text: &str) -> SpaceRole {
    match text {
        "owner" => SpaceRole::Owner,
        "editor" => SpaceRole::Editor,
        _ => SpaceRole::Viewer,
    }
}

/// `spacesOf`: every space the user belongs to, the personal space first, then by ID, with
/// what there is to say about each (only when there's something: most spaces have nothing).
///
/// # Errors
/// The database fails.
pub async fn spaces_of(
    db: &impl GenericClient,
    user: Uuid,
    discovery: bool,
) -> Result<Vec<SpaceInfo>, ApiError> {
    let sql = format!(
        "select s.id, s.kind, m.role,
          (select count(*)::int from space_members x where x.space_id = s.id) as members,
          (select x.user_id::text from space_members x where x.space_id = s.id and x.role = 'owner'
            and s.kind = 'list') as owner_id,
          case when m.role = 'owner' then {rekey} end as rekey_at,
          (select array_agg(d.user_id::text order by d.deleted_at, d.user_id)
            from deleted_members d where d.space_id = s.id) as gone,
          (select left(md5(string_agg(
              concat_ws(' ', x.user_id, x.role, u.email_hmac, k.public_key, k.kem_at, u.owner_id), ',' order by x.user_id)), 12)
            from space_members x join users u on u.id = x.user_id
            left join user_keys k on k.user_id = x.user_id
            where x.space_id = s.id) as members_tag,
          s.kind = 'list' and {READY} as ready,
          s.kind = 'list' and m.role in ('owner', 'editor') and {STALE_INVITES} as resend,
          s.kind = 'list' and exists (select 1 from view_links l where l.space_id = s.id
            and (l.expires_at is null or l.expires_at > now())) as link
        from space_members m join spaces s on s.id = m.space_id
        where m.user_id = $1 and s.deleted_at is null
        order by s.kind = 'personal' desc, s.id",
        rekey = iso("s.rekey_at"),
    );
    let rows = db.query(&sql, &[&user, &discovery]).await?;
    rows.iter()
        .map(|r| {
            let kind = kind(r.try_get("kind")?);
            let role = role(r.try_get("role")?);
            let members = u32::try_from(r.try_get::<_, i32>("members")?).unwrap_or(0);
            let shared = members > 1;
            let owner: Option<String> = r.try_get("owner_id")?;
            Ok(SpaceInfo {
                id: r.try_get::<_, Uuid>("id")?.to_string(),
                kind,
                role,
                // Someone else's profile: its viewers see its owner and themselves (sharing.ts
                // members), so not how many others there are or when that changes.
                members: if kind == SpaceKind::Profile && role != SpaceRole::Owner {
                    2
                } else {
                    members
                },
                // Only shared spaces have members to ask for, and an owner other than this user
                // to name.
                members_tag: if shared && (kind != SpaceKind::Profile || role == SpaceRole::Owner) {
                    r.try_get("members_tag")?
                } else {
                    None
                },
                owner: owner.filter(|_| shared),
                rekey: r.try_get("rekey_at")?,
                deleted: r.try_get("gone")?,
                pending_ready: r
                    .try_get::<_, Option<bool>>("ready")?
                    .unwrap_or(false)
                    .then_some(True),
                resend: r
                    .try_get::<_, Option<bool>>("resend")?
                    .unwrap_or(false)
                    .then_some(True),
                inbox: None,
                link: r
                    .try_get::<_, Option<bool>>("link")?
                    .unwrap_or(false)
                    .then_some(True),
            })
        })
        .collect::<Result<_, tokio_postgres::Error>>()
        .map_err(ApiError::from)
}

/// pending-shares.ts `requestsTag` ($1: the user).
const REQUESTS_TAG: &str = "(select string_agg(concat_ws(' ', p.id, p.from_user, f.email_hmac, k.public_key, p.accepted_by), ','
      order by p.id)
    from pending_shares p join users me on me.id = $1 and me.email_hmac = p.email_hmac
    join users f on f.id = p.from_user join user_keys k on k.user_id = f.id
    join spaces s on s.id = p.space_id and s.deleted_at is null
    where me.email_verified and p.expires_at > now() and p.declined_at is null
      and (p.accepted_by is null or p.accepted_by = me.id) and p.from_user <> me.id
      and not exists (select 1 from space_members x where x.space_id = p.space_id
        and x.user_id = me.id))";

/// pending-shares.ts `groupRequestsTag` ($1: the user).
const GROUP_REQUESTS_TAG: &str = "(select string_agg(concat_ws(' ', p.id, p.from_user, f.email_hmac, k.public_key, p.accepted_by), ','
      order by p.id)
    from pending_shares p join users me on me.id = $1 and me.email_hmac = p.email_hmac
    join users f on f.id = p.from_user join user_keys k on k.user_id = f.id
    join groups g on g.id = p.group_id
    where me.email_verified and p.expires_at > now() and p.declined_at is null
      and (p.accepted_by is null or p.accepted_by = me.id) and p.from_user <> me.id
      and not exists (select 1 from group_members x where x.group_id = p.group_id
        and x.user_id = me.id))";

/// groups.ts `groupsTag`: changes whenever `GET /api/groups` would answer differently. '' for
/// someone in no group and invited to none.
async fn groups_tag(
    db: &impl GenericClient,
    user: Uuid,
    discovery: bool,
) -> Result<String, ApiError> {
    let requests = if discovery {
        "null::text"
    } else {
        GROUP_REQUESTS_TAG
    };
    let sql = format!(
        "with g as (select group_id from group_members where user_id = $1),
          s as (select space_id from space_groups where group_id in (select group_id from g)),
          r as (select {requests} as requests)
        select case when not exists (select 1 from g)
            and not exists (select 1 from group_invites where to_user = $1)
            and (select requests from r) is null then null
          else left(md5(concat_ws('|',
            (select requests from r),
            (select string_agg(concat_ws(' ', p.id, p.accepted_by, p.expires_at > now(),
                exists (select 1 from users u join user_keys k on k.user_id = u.id
                  where k.kem_public_key is not null and u.email_hmac = p.email_hmac and u.email_verified and u.owner_id is null
                    and ($2 or u.id = p.accepted_by))), ',' order by p.id)
              from pending_shares p join groups o on o.id = p.group_id and o.owner_id = $1),
            (select string_agg(concat_ws(' ', id, owner_id), ',' order by id)
              from groups where id in (select group_id from g)),
            (select string_agg(concat_ws(' ', group_id, user_id, md5(sealed), sealed_by), ','
                order by group_id, user_id)
              from group_members where group_id in (select group_id from g)),
            (select string_agg(id::text, ',' order by id) from group_invites
              where group_id in (select group_id from g) or to_user = $1),
            (select string_agg(concat_ws(' ', space_id, group_id, added_by), ',' order by space_id, group_id)
              from space_groups where group_id in (select group_id from g)),
            (select string_agg(concat_ws(' ', space_id, user_id), ',' order by space_id, user_id)
              from space_members where space_id in (select space_id from s)),
            (select string_agg(id::text, ',' order by id) from space_shares
              where kind = 'invite' and space_id in (select space_id from s)),
            (select string_agg(concat_ws(' ', space_id, user_id, group_id), ','
                order by space_id, user_id, group_id)
              from space_group_optouts where group_id in (select group_id from g)),
            (select string_agg(id::text, ',' order by id) from spaces
              where deleted_at is not null and id in (select space_id from s))
          )), 12) end as tag"
    );
    let row = db.query_opt(&sql, &[&user, &discovery]).await?;
    Ok(row
        .map(|r| r.try_get::<_, Option<String>>("tag"))
        .transpose()?
        .flatten()
        .unwrap_or_default())
}

/// `sharesTag`: a short hash of what `GET /api/shares` returns this user, so clients fetch the
/// shares only when it changes. '' without any. Without user discovery the share requests count
/// too, and groups' changes always.
///
/// # Errors
/// The database fails.
pub async fn shares_tag(
    db: &impl GenericClient,
    user: Uuid,
    discovery: bool,
) -> Result<String, ApiError> {
    let requests = if discovery { "null" } else { REQUESTS_TAG };
    let sql = format!(
        "select left(md5(string_agg(
            concat_ws(' ', sh.id, sh.from_user, u.email_hmac, k.public_key, u.owner_id), ',' order by sh.id)), 12) as tag,
          {requests}::text as requests
        from space_shares sh join users u on u.id = sh.from_user
        join user_keys k on k.user_id = u.id
        join spaces s on s.id = sh.space_id and s.deleted_at is null
        where sh.to_user = $1 and sh.group_invite_id is null and (sh.kind <> 'invite' or exists (
          select 1 from space_members f where f.space_id = sh.space_id and f.user_id = sh.from_user
            and f.role in ('owner', 'editor')))"
    );
    let row = db.query_opt(&sql, &[&user]).await?;
    let tag: Option<String> = row
        .as_ref()
        .map(|r| r.try_get("tag"))
        .transpose()?
        .flatten();
    let requests: Option<String> = row
        .as_ref()
        .map(|r| r.try_get("requests"))
        .transpose()?
        .flatten();
    let groups = groups_tag(db, user, discovery).await?;
    let requests = requests.filter(|r| !r.is_empty());
    if requests.is_none() && groups.is_empty() {
        return Ok(tag.unwrap_or_default());
    }
    let groups = if groups.is_empty() {
        String::new()
    } else {
        format!("|g:{groups}")
    };
    let text = format!(
        "{}|{}{groups}",
        tag.unwrap_or_default(),
        requests.unwrap_or_default()
    );
    let row = db
        .query_one("select left(md5($1::text), 12) as tag", &[&text])
        .await?;
    Ok(row.try_get("tag")?)
}

/// `syncEpoch`: the database's sync epoch, created on first use (the documented dumps leave it
/// out, so a restored one starts a new one).
///
/// # Errors
/// The database fails.
pub async fn sync_epoch(db: &impl GenericClient) -> Result<String, ApiError> {
    for _ in 0..3 {
        let row = db
            .query_opt(
                "with made as (insert into sync_epoch default values on conflict do nothing returning epoch)
                 select epoch from made union all select epoch from sync_epoch limit 1",
                &[],
            )
            .await?;
        if let Some(row) = row {
            return Ok(row.try_get::<_, Uuid>("epoch")?.to_string());
        }
        // Another request's insert came first and this one waited for it: its row is committed
        // now, but this statement's snapshot is older and doesn't show it. The next one does.
    }
    Err(ApiError::Internal("no sync epoch".into()))
}

/// `renewSyncEpoch`: a new sync epoch (the admin CLI's `new-epoch`, after restoring a dump that
/// kept `sync_epoch`): every device pulls everything again and pushes what the database lacks.
///
/// # Errors
/// The database fails.
pub async fn renew_sync_epoch(db: &impl GenericClient) -> Result<String, ApiError> {
    let row = db
        .query_one(
            "insert into sync_epoch (epoch) values (gen_random_uuid())
             on conflict (one) do update set epoch = excluded.epoch, created_at = now()
             returning epoch",
            &[],
        )
        .await?;
    Ok(row.try_get::<_, Uuid>("epoch")?.to_string())
}

/// Records still under unkeyed derived IDs, per space kind: `legacyIds` (the admin CLI's
/// `legacy-ids`).
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct LegacyIds {
    /// The spaces' kind (`personal`, `list`, …).
    pub kind: String,
    /// Records with contents.
    pub live: i32,
    /// Tombstones.
    pub tombstones: i32,
    /// In how many spaces.
    pub spaces: i32,
}

/// `legacyIds`: records under the first generation's unkeyed derived IDs (version digit 8,
/// variant 8, 9, a or b) in spaces that aren't deleted, per space kind; only in `only` when given.
///
/// # Errors
/// The database fails.
pub async fn legacy_ids(
    db: &impl GenericClient,
    only: Option<&[Uuid]>,
) -> Result<Vec<LegacyIds>, ApiError> {
    let rows = db
        .query(
            "select s.kind, count(*) filter (where r.ciphertext is not null)::int as live,
               count(*) filter (where r.ciphertext is null)::int as tombstones,
               count(distinct r.space_id)::int as spaces
             from records r join spaces s on s.id = r.space_id and s.deleted_at is null
             where substr(r.id::text, 15, 1) = '8' and substr(r.id::text, 20, 1) in ('8', '9', 'a', 'b')
               and ($1::uuid[] is null or s.id = any($1))
             group by 1 order by 1",
            &[&only],
        )
        .await?;
    rows.iter()
        .map(|r| {
            Ok(LegacyIds {
                kind: r.try_get("kind")?,
                live: r.try_get("live")?,
                tombstones: r.try_get("tombstones")?,
                spaces: r.try_get("spaces")?,
            })
        })
        .collect()
}

/// Records per format and space owner: `recordFormats`.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct RecordFormat {
    /// The space owner's address; `None` for spaces without an owner (or an owner without one).
    pub email: Option<String>,
    /// The first byte of the ciphertext.
    pub format: i32,
    /// How many records.
    pub records: i32,
}

/// `recordFormats`: records per format (the first byte of their ciphertext) and space owner, for
/// the admin (`formats`). Sorted here, the addresses being sealed in the database: by address,
/// those without one last, then by format.
///
/// # Errors
/// The database fails, or an address doesn't open with `key`.
pub async fn record_formats(
    db: &impl GenericClient,
    key: &DataKey,
) -> Result<Vec<RecordFormat>, ApiError> {
    let rows = db
        .query(
            "select (array_agg(u.email_enc))[1] as email_enc, get_byte(r.ciphertext, 0) as format,
               count(*)::int as records
             from records r
             join spaces s on s.id = r.space_id and s.deleted_at is null
             left join space_members m on m.space_id = s.id and m.role = 'owner'
             left join users u on u.id = m.user_id
             where r.ciphertext is not null
             group by u.id, 2",
            &[],
        )
        .await?;
    let mut out = rows
        .iter()
        .map(|r| {
            let sealed: Option<Vec<u8>> = r.try_get("email_enc")?;
            Ok(RecordFormat {
                email: sealed.map(|s| key.open_email(&s)).transpose()?,
                format: r.try_get("format")?,
                records: r.try_get("records")?,
            })
        })
        .collect::<Result<Vec<_>, ApiError>>()?;
    out.sort_by(|a, b| {
        a.email
            .is_none()
            .cmp(&b.email.is_none())
            .then_with(|| {
                locale_compare(
                    a.email.as_deref().unwrap_or(""),
                    b.email.as_deref().unwrap_or(""),
                )
            })
            .then_with(|| a.format.cmp(&b.format))
    });
    Ok(out)
}

/// Close to `String.prototype.localeCompare` (ICU's root collation) for addresses: spaces and
/// punctuation before digits before letters, letters case-insensitively first; the code points
/// break ties. (No ICU here: other scripts sort by code point within the letters.)
fn locale_compare(a: &str, b: &str) -> std::cmp::Ordering {
    fn weight(c: char) -> (u8, String) {
        let class = if c.is_alphabetic() {
            2
        } else if c.is_numeric() {
            1
        } else {
            0
        };
        (class, c.to_lowercase().collect())
    }
    a.chars()
        .map(weight)
        .cmp(b.chars().map(weight))
        .then_with(|| a.cmp(b))
}

/// The highest seq handed out so far in a space, and the mark of a deleted server copy.
#[derive(Debug, Clone, Copy)]
struct Counted {
    seq: u64,
    reset: Option<u64>,
}

/// `lastSeqs`
async fn last_seqs(
    db: &impl GenericClient,
    ids: &[Uuid],
) -> Result<BTreeMap<String, Counted>, ApiError> {
    if ids.is_empty() {
        return Ok(BTreeMap::new());
    }
    let rows = db
        .query(
            "select id, seq, reset_seq from spaces where id = any($1)",
            &[&ids],
        )
        .await?;
    rows.iter()
        .map(|r| {
            Ok((
                r.try_get::<_, Uuid>("id")?.to_string(),
                Counted {
                    seq: seq(r.try_get("seq")?),
                    reset: r.try_get::<_, Option<i64>>("reset_seq")?.map(seq),
                },
            ))
        })
        .collect::<Result<_, tokio_postgres::Error>>()
        .map_err(ApiError::from)
}

/// `atMarks`: cursors in lists whose server copy was deleted go to the mark at least.
fn at_marks(cursors: &mut Record<u64>, counted: &BTreeMap<String, Counted>) {
    for (id, cursor) in &mut cursors.0 {
        if let Some(reset) = counted.get(id).and_then(|c| c.reset)
            && *cursor < reset
        {
            *cursor = reset;
        }
    }
}

/// `originalsSeen`: of shadowed records, those whose original is in a list the user is in.
async fn originals_seen(
    db: &impl GenericClient,
    user: Uuid,
    ids: &BTreeSet<Uuid>,
) -> Result<BTreeSet<String>, ApiError> {
    if ids.is_empty() {
        return Ok(BTreeSet::new());
    }
    let ids: Vec<Uuid> = ids.iter().copied().collect();
    let rows = db
        .query(
            "select distinct o.id from records o
             join spaces s on s.id = o.space_id and s.kind <> 'personal'
             join space_members m on m.space_id = o.space_id and m.user_id = $1
             where o.id = any($2) and not o.shadowed and o.ciphertext is not null",
            &[&user, &ids],
        )
        .await?;
    rows.iter()
        .map(|r| Ok(r.try_get::<_, Uuid>("id")?.to_string()))
        .collect::<Result<_, tokio_postgres::Error>>()
        .map_err(ApiError::from)
}

/// `pull`: records newer than the client's cursor in each space the user belongs to, up to
/// [`PULL_PAGE_SIZE`] and [`MAX_PULL_BYTES`] of ciphertext (at least one record): the personal
/// space first, then the others in ID order. Spaces the client has no cursor for start at 0.
///
/// # Errors
/// The database fails.
pub async fn pull(
    db: &impl GenericClient,
    user: Uuid,
    since: &Record<u64>,
    known_epoch: Option<&str>,
    discovery: bool,
) -> Result<PullResponse, ApiError> {
    pull_page(
        db,
        user,
        since,
        known_epoch,
        discovery,
        PULL_PAGE_SIZE,
        MAX_PULL_BYTES,
    )
    .await
}

async fn pull_page(
    db: &impl GenericClient,
    user: Uuid,
    since: &Record<u64>,
    known_epoch: Option<&str>,
    discovery: bool,
    limit: usize,
    max_bytes: usize,
) -> Result<PullResponse, ApiError> {
    let spaces = spaces_of(db, user, discovery).await?;
    let shares = shares_tag(db, user, discovery).await?;
    // Looked up by key here, not in `Record` (one by one), with up to 10,000 cursors.
    let sent: BTreeMap<&str, u64> = since
        .0
        .iter()
        .map(|(id, seq)| (id.as_str(), *seq))
        .collect();
    let mut cursors = Record(
        spaces
            .iter()
            .map(|s| (s.id.clone(), sent.get(s.id.as_str()).copied().unwrap_or(0)))
            .collect(),
    );
    let epoch = sync_epoch(db).await?;
    let ids: Vec<Uuid> = spaces
        .iter()
        .filter_map(|s| Uuid::parse_str(&s.id).ok())
        .collect();
    let counted = last_seqs(db, &ids).await?;
    let current = known_epoch == Some(epoch.as_str());
    // A client of this epoch that has seen seqs the database never handed out: it went back in
    // time (a dump restored without a new epoch). It starts over, but the epoch stays.
    let ahead = current
        .then(|| {
            cursors
                .0
                .iter()
                .find(|(id, seq)| counted.get(id).is_some_and(|c| *seq > c.seq))
        })
        .flatten();
    // A list whose server copy was deleted that this client knew before: it starts over and
    // pushes what it has.
    let reset = current
        && since.0.iter().any(|(id, seq)| {
            counted
                .get(id)
                .and_then(|c| c.reset)
                .is_some_and(|m| *seq < m)
        });
    if ahead.is_some() || reset {
        if let Some((id, seq)) = ahead {
            tracing::warn!(
                "sync: a client is ahead of the database (seq {seq} in a space at {}): it starts over; after restoring a dump, run `ensydo-server new-epoch`",
                counted.get(id).map_or(0, |c| c.seq)
            );
        }
        return Ok(PullResponse {
            pushed: Vec::new(),
            spaces,
            records: vec![],
            purged: vec![],
            cursors,
            more: false,
            epoch: Some(epoch),
            restart: Some(True),
            shares: Some(shares),
            identity: None,
            trash: None,
        });
    }
    if spaces.is_empty() {
        return Ok(PullResponse {
            pushed: Vec::new(),
            spaces,
            records: vec![],
            purged: vec![],
            cursors,
            more: false,
            epoch: Some(epoch),
            restart: None,
            shares: Some(shares),
            identity: None,
            trash: None,
        });
    }
    at_marks(&mut cursors, &counted);
    let at: Vec<i64> = cursors.0.iter().map(|(_, c)| pg_seq(*c)).collect();
    let page_limit = i64::try_from(limit + 1).unwrap_or(i64::MAX);
    let max_bytes = i64::try_from(max_bytes).unwrap_or(i64::MAX);
    // The page's keys come first (a few rows per space off the (space_id, seq) index), then only
    // the page's rows are read in full, as far as they fit in max_bytes.
    let rows = db
        .query(
            "with c as (
              select * from unnest($1::uuid[], $2::bigint[])
                with ordinality as t(space_id, cursor, ord)
            ), page as (
              select k.space_id, k.id, k.seq, c.ord from c
              cross join lateral (
                select r.space_id, r.id, r.seq from records r
                where r.space_id = c.space_id and r.seq > c.cursor
                order by r.seq limit $3
              ) k
              order by c.ord, k.seq limit $3
            ), sized as (
              select r.space_id, r.id, r.key_id, r.seq, r.ciphertext, r.trashed_at is not null as trashed,
                r.shadowed, p.ord,
                count(*) over () as page_rows,
                coalesce(sum(octet_length(r.ciphertext)) over (
                  order by p.ord, p.seq rows between unbounded preceding and 1 preceding), 0) as before
              from page p join records r on r.space_id = p.space_id and r.id = p.id
            )
            select space_id, id, key_id, seq, ciphertext, trashed, shadowed, ord, page_rows::int as page_rows
            from sized
            where before < $4::bigint
            order by ord, seq",
            &[&ids, &at, &page_limit, &max_bytes],
        )
        .await?;
    let total = rows.len();
    let first_page_rows: usize = rows
        .first()
        .map(|r| r.try_get::<_, i32>("page_rows"))
        .transpose()?
        .map_or(0, |n| usize::try_from(n).unwrap_or(0));
    let mut page = Vec::with_capacity(total.min(limit));
    let mut shadowed = BTreeSet::new();
    let mut last_ord = 0i64;
    for r in rows.iter().take(limit) {
        let row = Row::read(r)?;
        if r.try_get::<_, bool>("shadowed")? && row.ciphertext.is_some() {
            shadowed.insert(uuid(&row.id).map_err(|_| ApiError::Internal("id".into()))?);
        }
        last_ord = r.try_get("ord")?;
        page.push((row, r.try_get::<_, bool>("shadowed")?));
    }
    let hidden = originals_seen(db, user, &shadowed).await?;
    let mut records = Vec::new();
    let mut purged = Vec::new();
    // Where each space's cursor is: every row moves one.
    let places: BTreeMap<String, usize> = cursors
        .0
        .iter()
        .enumerate()
        .map(|(i, (id, _))| (id.clone(), i))
        .collect();
    for (row, is_shadowed) in &page {
        if row.ciphertext.is_none() {
            purged.push(row.purged());
        } else if !(*is_shadowed && hidden.contains(&row.id)) {
            records.push(row.server_record());
        }
        match places
            .get(&row.space_id)
            .and_then(|i| cursors.0.get_mut(*i))
        {
            Some(cursor) => cursor.1 = row.seq,
            None => cursors.insert(row.space_id.clone(), row.seq),
        }
    }
    // Once the page is full, every space after the last one in it counts as more to come.
    // Cut short by size: the rest comes with the next page.
    let cut = total > 0 && first_page_rows > total;
    let spaces_count = i64::try_from(spaces.len()).unwrap_or(i64::MAX);
    let more = cut || total > limit || (page.len() == limit && last_ord < spaces_count);
    at_marks(&mut cursors, &counted);
    Ok(PullResponse {
        pushed: Vec::new(),
        spaces,
        records,
        purged,
        cursors,
        more,
        epoch: Some(epoch),
        restart: None,
        shares: Some(shares),
        identity: None,
        trash: None,
    })
}

/// quotas.ts `RecordQuota`: the record quota, checked on push. An account's usage is the sum of
/// its owned spaces' counters (`space_usage`, migrations 065 and 066: kept by a trigger in the writing
/// transaction, recounted now and then by `jobs::reconcile_usage`), never a scan of its records.
/// A measurement is still kept in memory and pushes are added to it, so a push of many records
/// reads it once; it's read again after a while and on every push once near the limit. The markers
/// deleted records leave have a limit of their own, which only new records stop at: deleting and
/// editing always go. They're only measured, so a purge shows at the next reading.
pub struct RecordQuota {
    records: u64,
    bytes: u64,
    markers: u64,
    usage: Mutex<BTreeMap<Uuid, Usage>>,
}

#[derive(Debug, Clone, Copy)]
struct Usage {
    records: i64,
    bytes: i64,
    markers: i64,
    at: Instant,
}

/// What a push adds to an owner's usage (`bytes` may be negative: it shrinks).
#[derive(Debug, Clone, Copy, Default)]
pub struct Growth {
    /// New records.
    pub records: i64,
    /// Ciphertext bytes.
    pub bytes: i64,
}

/// Edits of existing records may go this far past the quota, so an account at its limit can
/// still tidy up; only new records stop at the limit (`EDIT_HEADROOM`).
const EDIT_HEADROOM: f64 = 1.05;
/// How long a measured usage is trusted while it's well below the limit (`FRESH_MS`).
const FRESH: Duration = Duration::from_secs(10 * 60);
/// Closer than this to the limit, usage is measured on every push that grows it (`NEAR`).
const NEAR: f64 = 0.9;

#[expect(clippy::cast_precision_loss, reason = "limits far below 2^52")]
fn as_f64(n: i64) -> f64 {
    n as f64
}

#[expect(clippy::cast_precision_loss, reason = "limits far below 2^52")]
fn limit_f64(n: u64) -> f64 {
    n as f64
}

impl Default for RecordQuota {
    fn default() -> Self {
        Self::new(limits::RECORDS, limits::RECORD_BYTES, limits::MARKERS)
    }
}

impl RecordQuota {
    /// A quota of `records`, their `bytes` and deleted ones' `markers` per owner.
    #[must_use]
    pub fn new(records: u64, bytes: u64, markers: u64) -> Self {
        Self {
            records,
            bytes,
            markers,
            usage: Mutex::new(BTreeMap::new()),
        }
    }

    /// `allows`: whether `owner` may add `add`; counts it in when so. `unwritten`: what the same
    /// push counted in for them before and hasn't written yet, which a measurement can't see.
    ///
    /// # Errors
    /// The database fails.
    pub async fn allows(
        &self,
        db: &impl GenericClient,
        owner: Uuid,
        add: Growth,
        unwritten: Growth,
    ) -> Result<bool, ApiError> {
        if add.records <= 0 && add.bytes <= 0 {
            return Ok(true);
        }
        let (max_records, max_bytes) = (limit_f64(self.records), limit_f64(self.bytes));
        let max_markers = limit_f64(self.markers);
        let now = Instant::now();
        let known = self
            .usage
            .lock()
            .unwrap_or_else(PoisonError::into_inner)
            .get(&owner)
            .copied();
        let stale = known.is_none_or(|u| {
            as_f64(u.records + add.records) > max_records * NEAR
                || as_f64(u.bytes + add.bytes) > max_bytes * NEAR
                || as_f64(u.markers) > max_markers * NEAR
                || now.duration_since(u.at) > FRESH
        });
        let mut u = match known {
            Some(u) if !stale => u,
            _ => {
                let row = db
                    .query_one(
                        "select coalesce(sum(u.records), 0)::bigint as records,
                           coalesce(sum(u.bytes), 0)::bigint as bytes,
                           coalesce(sum(u.markers), 0)::bigint as markers
                         from space_members m join space_usage u on u.space_id = m.space_id
                         where m.user_id = $1 and m.role = 'owner'",
                        &[&owner],
                    )
                    .await?;
                Usage {
                    records: row.try_get::<_, i64>("records")? + unwritten.records,
                    bytes: row.try_get::<_, i64>("bytes")? + unwritten.bytes,
                    markers: row.try_get("markers")?,
                    at: now,
                }
            }
        };
        let headroom = if add.records > 0 { 1.0 } else { EDIT_HEADROOM };
        let refused = (add.records > 0
            && (as_f64(u.records + add.records) > max_records || as_f64(u.markers) >= max_markers))
            || (add.bytes > 0 && as_f64(u.bytes + add.bytes) > max_bytes * headroom);
        if !refused {
            u.records += add.records;
            u.bytes += add.bytes;
        }
        let mut usage = self.usage.lock().unwrap_or_else(PoisonError::into_inner);
        if usage.len() > 10_000 {
            usage.clear();
        }
        usage.insert(owner, u);
        Ok(!refused)
    }
}

/// spaces.ts `createLists`: makes the unknown spaces among `ids` lists the user owns, within the
/// number one account may own; false, creating none, past it. One at a time per user (it locks
/// the user row). Agents make no lists.
pub(crate) async fn create_lists(
    tx: &impl GenericClient,
    user: Uuid,
    ids: &[Uuid],
    max_lists: Option<u64>,
) -> Result<bool, ApiError> {
    let unknown = async || -> Result<Vec<Uuid>, ApiError> {
        let rows = tx
            .query("select id from spaces where id = any($1)", &[&ids])
            .await?;
        let known: BTreeSet<Uuid> = rows
            .iter()
            .map(|r| r.try_get::<_, Uuid>("id"))
            .collect::<Result<_, _>>()?;
        Ok(ids
            .iter()
            .filter(|id| !known.contains(id))
            .copied()
            .collect())
    };
    if ids.is_empty() || unknown().await?.is_empty() {
        return Ok(true);
    }
    tx.execute("select 1 from users where id = $1 for update", &[&user])
        .await?;
    // Again under the lock: another push or upload of this user may have just made one.
    let adding = unknown().await?;
    if let Some(max) = max_lists
        && !adding.is_empty()
    {
        let owned: i64 = tx
            .query_one(
                "select count(*)::bigint as n from space_members m join spaces s on s.id = m.space_id
                 where m.user_id = $1 and m.role = 'owner' and s.kind = 'list'
                   and s.deleted_at is null",
                &[&user],
            )
            .await?
            .try_get("n")?;
        if u64::try_from(owned).unwrap_or(0) + adding.len() as u64 > max {
            return Ok(false);
        }
    }
    for id in &adding {
        let created = tx
            .query_opt(
                "insert into spaces (id, kind)
                 select $1, 'list' where not exists (
                   select 1 from users where id = $2 and owner_id is not null)
                 on conflict do nothing returning id",
                &[id, &user],
            )
            .await?;
        if created.is_some() {
            tx.execute(
                "insert into space_members (space_id, user_id, role) values ($1, $2, 'owner')",
                &[id, &user],
            )
            .await?;
        }
    }
    Ok(true)
}

/// A space a push touches, locked.
#[derive(Debug, Clone)]
struct Space {
    kind: String,
    deleted: bool,
    role: Option<String>,
    seq: u64,
}

impl Space {
    fn writable(&self) -> bool {
        matches!(self.role.as_deref(), Some("owner" | "editor"))
    }
}

/// `keyFits`: the master key only encrypts the personal space; a space key only its own space.
fn key_fits(space_id: &str, space: &Space, key_id: &str) -> bool {
    if space.kind == "personal" {
        return key_id == "master";
    }
    key_id
        .strip_prefix(space_id)
        .is_some_and(|rest| rest.starts_with(':'))
}

/// `deleteListSpace`: a list goes with its records and members; its row stays with
/// `deleted_at`, so later pushes into it are refused. The caller holds the space's row lock.
///
/// # Errors
/// The database fails.
pub async fn delete_list_space(tx: &impl GenericClient, id: Uuid) -> Result<(), ApiError> {
    tx.execute("delete from records where space_id = $1", &[&id])
        .await?;
    tx.execute("delete from space_members where space_id = $1", &[&id])
        .await?;
    tx.execute("update spaces set deleted_at = now() where id = $1", &[&id])
        .await?;
    Ok(())
}

/// Pushes `items` to `list` unless it's there already: JS's `Set` order.
fn add_once(list: &mut Vec<String>, item: &str) {
    if !list.iter().any(|x| x == item) {
        list.push(item.to_owned());
    }
}

/// Whose doing it is that records go, and for whom ([`copies_of`]).
#[derive(Debug, Clone, Copy)]
pub enum Going {
    /// For everyone: the server's own doing (the trash, a deleted account).
    ForAll,
    /// For everyone, by this user: only what they may delete.
    By(Uuid),
    /// For this user alone: they are out of the list.
    For(Uuid),
}

/// The copies (`records.shadowed`) held back behind records that are about to go: every record in
/// `lists`, and these single `records` (space and ID). Only those in a list that someone in the
/// first record's list is in too: from nobody else was the copy ever held back. Asked before
/// anything is locked: the copies' lists are locked with the others, in one order ([`lock_with`]),
/// and the copies sent once the first records are gone ([`send_copies`]). One pushed just between
/// the two comes with its next change, or a pull from the start.
///
/// # Errors
/// The database fails.
pub async fn copies_of(
    tx: &impl GenericClient,
    lists: &[Uuid],
    records: &[(Uuid, Uuid)],
    going: Going,
) -> Result<Vec<(Uuid, Uuid)>, ApiError> {
    if lists.is_empty() && records.is_empty() {
        return Ok(Vec::new());
    }
    let (by, only) = match going {
        Going::ForAll => (None, None),
        Going::By(user) => (Some(user), None),
        Going::For(user) => (None, Some(user)),
    };
    let (spaces, ids): (Vec<Uuid>, Vec<Uuid>) = records.iter().copied().unzip();
    tx.query(COPIES, &[&lists, &spaces, &ids, &by, &only])
        .await?
        .iter()
        .map(|r| Ok((r.try_get("space_id")?, r.try_get("id")?)))
        .collect::<Result<_, tokio_postgres::Error>>()
        .map_err(ApiError::from)
}

/// [`copies_of`]: by the primary key to the records, by `records_id` to the others of their IDs.
pub const COPIES: &str = "
    with first as (
      select o.space_id, o.id from records o
      where o.space_id = any($1) and not o.shadowed and o.ciphertext is not null
      union
      select o.space_id, o.id from unnest($2::uuid[], $3::uuid[]) as g (space_id, id)
      join records o on o.space_id = g.space_id and o.id = g.id
      where not o.shadowed and o.ciphertext is not null
    )
    select distinct c.space_id, c.id from first f
    join records c on c.id = f.id and c.shadowed and c.ciphertext is not null
    where exists (
        select 1 from space_members a
        join space_members b on b.user_id = a.user_id and b.space_id = c.space_id
        where a.space_id = f.space_id and ($5::uuid is null or a.user_id = $5))
      and ($4::uuid is null or exists (
        select 1 from space_members m
        where m.space_id = f.space_id and m.user_id = $4 and m.role in ('owner', 'editor')))";

/// Locks `spaces` and those of `copies`, all in one go.
///
/// # Errors
/// The database fails.
pub async fn lock_with(
    tx: &impl GenericClient,
    spaces: &[Uuid],
    copies: &[(Uuid, Uuid)],
) -> Result<(), ApiError> {
    let all: BTreeSet<Uuid> = spaces
        .iter()
        .copied()
        .chain(copies.iter().map(|(space, _)| *space))
        .collect();
    lock_spaces(tx, &Vec::from_iter(all)).await
}

/// The lists these copies are in, each once: whose members to tell.
pub fn lists_of(copies: &[(Uuid, Uuid)]) -> Vec<Uuid> {
    let spaces: BTreeSet<Uuid> = copies.iter().map(|(space, _)| *space).collect();
    spaces.into_iter().collect()
}

/// Gives these copies the next seqs of their spaces, unchanged otherwise: who had the original was
/// never sent the copy, and has read past it. A caller that counts a space's seqs itself has written
/// them before.
///
/// # Errors
/// The database fails.
pub async fn send_copies(tx: &impl GenericClient, copies: &[(Uuid, Uuid)]) -> Result<(), ApiError> {
    if copies.is_empty() {
        return Ok(());
    }
    let (spaces, ids): (Vec<Uuid>, Vec<Uuid>) = copies.iter().copied().unzip();
    tx.execute(
        "with due as (
           select r.space_id, r.id, row_number() over (partition by r.space_id order by r.seq) as n
           from unnest($1::uuid[], $2::uuid[]) as c (space_id, id)
           join records r on r.space_id = c.space_id and r.id = c.id
           where r.ciphertext is not null
         ), counted as (
           update spaces s set seq = s.seq + d.n
           from (select space_id, count(*) as n from due group by space_id) d
           where s.id = d.space_id
           returning s.id, s.seq - d.n as before
         )
         update records r set seq = counted.before + due.n
         from due join counted on counted.id = due.space_id
         where r.space_id = due.space_id and r.id = due.id",
        &[&spaces, &ids],
    )
    .await?;
    Ok(())
}

/// Locks these spaces for this transaction, sorted so two can't deadlock. A statement of its own:
/// roles read by the next one are those after whoever held the lock before (a removal), where a
/// join that waits for the lock itself would still see the roles from before.
async fn lock_spaces(tx: &impl GenericClient, ids: &[Uuid]) -> Result<(), ApiError> {
    tx.execute(
        "select 1 from spaces where id = any($1) order by id for update",
        &[&ids],
    )
    .await?;
    Ok(())
}

/// `push`: applies a push in one transaction (see sync.ts for the rules: space deletions,
/// purges, writes at their base_seq, new lists, the record quota, shadowed copies).
///
/// # Errors
/// [`SyncError::Rejected`] for a push the server refuses whole, or the database fails.
pub async fn push(
    db: &mut deadpool_postgres::Object,
    user: Uuid,
    token: Option<&str>,
    req: &PushRequest,
    quota: &RecordQuota,
    max_lists: u64,
) -> Result<PushDone, SyncError> {
    let tx = db.transaction().await?;
    let (res, raised) = push_in(&tx, user, req, quota, max_lists).await?;
    if let (Some(token), Some(push_id)) = (token, &req.push_id) {
        note_push(&*tx, token, push_id, &res.accepted).await?;
    }
    tx.commit().await?;
    Ok(PushDone { res, raised })
}

/// What a push did ([`push`]).
#[derive(Debug, Clone)]
pub struct PushDone {
    /// The answer to the device.
    pub res: PushResponse,
    /// Other lists where copies came in the place of what it deleted ([`send_copies`]): their
    /// members are to be told.
    pub raised: Vec<Uuid>,
}

/// A session's place in `last_pushes` for a space: not the session's ID nor the hash its row has,
/// so nobody but the app (which has the token) can say whose the row is, or which rows are one
/// session's.
fn last_push_slot(token: &str, space: &str) -> Vec<u8> {
    crate::auth::hash_token(&format!("ensydo last push v1\0{token}\0{space}"))
}

/// A push's name as `last_pushes` has it: another one in each space it wrote to.
fn last_push_name(token: &str, space: &str, push_id: &str) -> Vec<u8> {
    crate::auth::hash_token(&format!("ensydo push name v1\0{token}\0{space}\0{push_id}"))
}

/// Deletes what was noted of pushes before the last month: of sessions that are gone, or that have
/// pushed nothing there since. Returns how many rows went.
///
/// # Errors
/// The database fails.
pub async fn sweep_last_pushes(db: &impl GenericClient) -> Result<u64, ApiError> {
    Ok(db
        .execute(
            // Rows a push is writing to are left for the next time: waiting for them in another
            // order than it takes them could be a deadlock.
            "delete from last_pushes where slot in (
               select slot from last_pushes
               where month < date_trunc('month', current_date) - interval '1 month'
               for update skip locked)",
            &[],
        )
        .await?)
}

/// Notes what was taken of a push that names itself, with what it wrote: its app may never hear
/// the answer, and asks with its next pull ([`pushed`]). An app pulls before it pushes again, so
/// the last one of a session in a space is enough. Where one wrote nothing it isn't noted, nor the
/// same push again (sent twice, it finds its own version there): it would take the first one's
/// place.
async fn note_push(
    tx: &impl GenericClient,
    token: &str,
    push_id: &str,
    accepted: &[Accepted],
) -> Result<(), SyncError> {
    let mut by_space: BTreeMap<&str, Vec<&Accepted>> = BTreeMap::new();
    for a in accepted {
        by_space.entry(&a.space_id).or_default().push(a);
    }
    for (space, took) in by_space {
        let ids = uuids(took.iter().map(|a| &a.id))?;
        let seqs: Vec<i64> = took.iter().map(|a| pg_seq(a.seq)).collect();
        tx.execute(
            "insert into last_pushes (slot, push, record_ids, seqs) values ($1, $2, $3, $4)
             on conflict (slot) do update
               set push = excluded.push, record_ids = excluded.record_ids, seqs = excluded.seqs,
                 month = excluded.month
               where last_pushes.push <> excluded.push",
            &[
                &last_push_slot(token, space),
                &last_push_name(token, space, push_id),
                &ids,
                &seqs,
            ],
        )
        .await?;
    }
    Ok(())
}

/// What was taken of the session's last push into each of `spaces`, where it's one of those
/// `asked` about. Read after the pull's page: a version in there written on top of that push's
/// means the push was noted.
///
/// # Errors
/// The database fails.
pub async fn pushed(
    db: &impl GenericClient,
    token: &str,
    spaces: &[SpaceInfo],
    asked: &[String],
) -> Result<Vec<Pushed>, ApiError> {
    if asked.is_empty() {
        return Ok(Vec::new());
    }
    let slots: BTreeMap<Vec<u8>, &str> = spaces
        .iter()
        .map(|s| (last_push_slot(token, &s.id), s.id.as_str()))
        .collect();
    let rows = db
        .query(
            "select slot, push, record_ids, seqs from last_pushes where slot = any($1)",
            &[&slots.keys().collect::<Vec<_>>()],
        )
        .await?;
    let mut took: BTreeMap<&str, Vec<Accepted>> = BTreeMap::new();
    for row in rows {
        let (slot, push): (Vec<u8>, Vec<u8>) = (row.try_get("slot")?, row.try_get("push")?);
        let Some(space) = slots.get(&slot) else {
            continue;
        };
        let named = |id: &&String| last_push_name(token, space, id) == push;
        let Some(push_id) = asked.iter().find(named) else {
            continue;
        };
        let ids: Vec<Uuid> = row.try_get("record_ids")?;
        let seqs: Vec<i64> = row.try_get("seqs")?;
        let there = ids.iter().zip(&seqs).map(|(id, n)| Accepted {
            space_id: (*space).to_owned(),
            id: id.to_string(),
            seq: seq(*n),
        });
        took.entry(push_id).or_default().extend(there);
    }
    let pushed = took.into_iter().map(|(push_id, accepted)| Pushed {
        push_id: push_id.to_owned(),
        accepted,
    });
    Ok(pushed.collect())
}

#[expect(clippy::too_many_lines, reason = "one transaction, as sync.ts `push`")]
async fn push_in(
    tx: &deadpool_postgres::Transaction<'_>,
    user: Uuid,
    req: &PushRequest,
    quota: &RecordQuota,
    max_lists: u64,
) -> Result<(PushResponse, Vec<Uuid>), SyncError> {
    let records = &req.records;
    let purges = &req.purges;
    let delete_spaces = &req.delete_spaces;
    let space_ids: BTreeSet<&String> = records
        .iter()
        .map(|r| &r.space_id)
        .chain(purges.iter().map(|p| &p.space_id))
        .chain(delete_spaces.iter())
        .collect();
    if space_ids.is_empty() {
        let nothing = PushResponse {
            accepted: vec![],
            conflicts: vec![],
            purged: vec![],
            deleted_spaces: vec![],
            refused: Some(vec![]),
            full: None,
            paused: None,
        };
        return Ok((nothing, vec![]));
    }
    // New lists, within the number one account may own.
    let mut record_spaces = Vec::new();
    for r in records {
        add_once(&mut record_spaces, &r.space_id);
    }
    if !create_lists(&**tx, user, &uuids(&record_spaces)?, Some(max_lists)).await? {
        return Err(rejected(StatusCode::PAYLOAD_TOO_LARGE, "too_many_lists"));
    }
    // Serialise writes per space, so seq order equals commit order within a space. Sorted, so
    // two pushes touching the same spaces can't deadlock.
    let ids = uuids(space_ids.iter().copied())?;
    let going = purges
        .iter()
        .map(|p| Ok((uuid(&p.space_id)?, uuid(&p.id)?)))
        .collect::<Result<Vec<_>, SyncError>>()?;
    let mut copies = copies_of(&**tx, &uuids(delete_spaces)?, &going, Going::By(user)).await?;
    lock_with(&**tx, &ids, &copies).await?;
    let rows = tx
        .query(
            "select s.id, s.kind, s.deleted_at is not null as deleted, m.role, s.seq from spaces s
             left join space_members m on m.space_id = s.id and m.user_id = $1
             where s.id = any($2)",
            &[&user, &ids],
        )
        .await?;
    let mut by_id: BTreeMap<String, Space> = BTreeMap::new();
    for r in &rows {
        by_id.insert(
            r.try_get::<_, Uuid>("id")?.to_string(),
            Space {
                kind: r.try_get("kind")?,
                deleted: r.try_get("deleted")?,
                role: r.try_get("role")?,
                seq: seq(r.try_get("seq")?),
            },
        );
    }
    // Each space counts its own seqs: the next one here, saved at the end.
    let mut counters: BTreeMap<String, u64> =
        by_id.iter().map(|(id, s)| (id.clone(), s.seq)).collect();
    let mut next_seq = |space: &str| -> i64 {
        let n = counters.get(space).copied().unwrap_or(0) + 1;
        counters.insert(space.to_owned(), n);
        pg_seq(n)
    };
    let mut deleted: BTreeSet<String> = by_id
        .iter()
        .filter(|(_, s)| s.deleted)
        .map(|(id, _)| id.clone())
        .collect();
    let mut refused: Vec<String> = Vec::new();
    let can_write = |id: &str| by_id.get(id).is_some_and(Space::writable);

    for id in delete_spaces {
        match by_id.get(id) {
            // Unknown (never pushed) or already deleted: nothing to do.
            None => {
                deleted.insert(id.clone());
            }
            Some(space) if space.deleted => {
                deleted.insert(id.clone());
            }
            Some(space) if space.kind != "list" || space.role.as_deref() != Some("owner") => {
                add_once(&mut refused, id);
            }
            Some(_) => {
                delete_list_space(&**tx, uuid(id)?).await?;
                deleted.insert(id.clone());
            }
        }
    }
    for r in records {
        // Spaces of pushed records were created above.
        if !deleted.contains(&r.space_id) && !can_write(&r.space_id) {
            return Err(rejected(
                StatusCode::FORBIDDEN,
                format!("No write access to space {}", r.space_id),
            ));
        }
    }
    for r in records {
        let space = by_id.get(&r.space_id);
        if !deleted.contains(&r.space_id)
            && !space.is_some_and(|s| key_fits(&r.space_id, s, &r.key_id))
        {
            return Err(rejected(
                StatusCode::BAD_REQUEST,
                format!("Key {} doesn't belong to space {}", r.key_id, r.space_id),
            ));
        }
        // Derived IDs in the personal space are keyed: a legacy one would let the server work
        // out whom and which lists it's about again.
        if space.is_some_and(|s| s.kind == "personal") && is_old_derived_id(&r.id) {
            return Err(rejected(StatusCode::BAD_REQUEST, "legacy_id"));
        }
    }

    let mut purged: Vec<PurgedRecord> = Vec::new();
    let mut conflicts: Vec<(String, String)> = Vec::new();
    let mut conflict_bytes = 0_usize;
    for p in purges {
        // Purges in a space the server never saw (created and purged before syncing) are no-ops.
        let Some(space) = by_id.get(&p.space_id) else {
            continue;
        };
        if deleted.contains(&p.space_id) {
            continue;
        }
        // Deleting a list is its owner's: nobody else purges its own record.
        let list_itself = p.id == p.space_id && space.kind == "list";
        if !space.writable() || (list_itself && space.role.as_deref() != Some("owner")) {
            add_once(&mut refused, &p.space_id);
            continue;
        }
        let (space_id, id) = (uuid(&p.space_id)?, uuid(&p.id)?);
        if space.kind == "personal" && is_old_derived_id(&p.id) {
            // A tombstone would keep the legacy ID: gone without one, as `forget` does.
            let gone = tx
                .query_opt(
                    "delete from records where space_id = $1 and id = $2 returning seq",
                    &[&space_id, &id],
                )
                .await?;
            if let Some(gone) = gone {
                purged.push(PurgedRecord {
                    space_id: p.space_id.clone(),
                    id: p.id.clone(),
                    seq: seq(gone.try_get("seq")?),
                });
            }
            continue;
        }
        let next = next_seq(&p.space_id);
        let row = match p.base_seq {
            None => {
                tx.query_opt(
                    "update records set key_id = null, ciphertext = null, trashed_at = null, seq = $3
                     where space_id = $1 and id = $2 and ciphertext is not null
                     returning space_id, id, seq",
                    &[&space_id, &id, &next],
                )
                .await?
            }
            Some(base) => {
                tx.query_opt(
                    "update records set key_id = null, ciphertext = null, trashed_at = null, seq = $3
                     where space_id = $1 and id = $2 and ciphertext is not null and seq = $4
                     returning space_id, id, seq",
                    &[&space_id, &id, &next, &pg_seq(base)],
                )
                .await?
            }
        };
        if let Some(row) = row {
            purged.push(PurgedRecord {
                space_id: p.space_id.clone(),
                id: p.id.clone(),
                seq: seq(row.try_get("seq")?),
            });
        } else if p.base_seq.is_some() {
            // Written since the version the move copied: that comes back, the record stays.
            let cur = tx
                .query_opt(
                    "select octet_length(ciphertext)::bigint as bytes from records
                     where space_id = $1 and id = $2 and ciphertext is not null",
                    &[&space_id, &id],
                )
                .await?;
            let key = (p.space_id.clone(), p.id.clone());
            if let Some(cur) = cur
                && !conflicts.contains(&key)
            {
                conflict_bytes += usize::try_from(cur.try_get::<_, i64>("bytes")?).unwrap_or(0);
                if conflict_bytes > MAX_PURGE_CONFLICT_BYTES {
                    return Err(rejected(
                        StatusCode::PAYLOAD_TOO_LARGE,
                        "too many newer records",
                    ));
                }
                conflicts.push(key);
            }
        }
    }

    let live: Vec<&PushRecord> = records
        .iter()
        .filter(|r| !deleted.contains(&r.space_id))
        .collect();
    // The purges' newer versions, all of them.
    let mut newer_rows = newer(&**tx, &conflicts, MAX_PURGE_CONFLICT_BYTES).await?;
    conflicts.clear();

    // The current rows of everything pushed, in one query (after the purges, so they show),
    // without their ciphertexts: only how long they are.
    let mut current: BTreeMap<(String, String), Current> = BTreeMap::new();
    if !live.is_empty() {
        let spaces = uuids(live.iter().map(|r| &r.space_id))?;
        let ids = uuids(live.iter().map(|r| &r.id))?;
        let found = tx
            .query(
                "select space_id, id, seq, fixed, octet_length(ciphertext)::bigint as bytes
                 from records
                 where (space_id, id) in (select * from unnest($1::uuid[], $2::uuid[]))",
                &[&spaces, &ids],
            )
            .await?;
        for r in &found {
            let key = (
                r.try_get::<_, Uuid>("space_id")?.to_string(),
                r.try_get::<_, Uuid>("id")?.to_string(),
            );
            let row = Current {
                seq: seq(r.try_get("seq")?),
                bytes: r.try_get("bytes")?,
                fixed: r.try_get("fixed")?,
            };
            current.insert(key, row);
        }
    }

    // Records of spaces whose owner is at the record quota stay on the device; the rest goes.
    let full = if live.is_empty() {
        Vec::new()
    } else {
        full_spaces(&**tx, &live, &current, quota, &by_id).await?
    };
    let writes: Vec<&PushRecord> = live
        .iter()
        .filter(|r| !full.contains(&r.space_id))
        .copied()
        .collect();

    // A new record in a shared space under an ID another one already has, from a member of that
    // one who can't edit it: dropped. From anyone else, its editors too: written, but shadowed
    // (pull never sends it to a member of the other one).
    let mut clashes = BTreeSet::new();
    let mut shadowed = BTreeSet::new();
    let mut created_ids: Vec<String> = Vec::new();
    for r in &writes {
        let personal = by_id.get(&r.space_id).is_some_and(|s| s.kind == "personal");
        if !current.contains_key(&(r.space_id.clone(), r.id.clone())) && !personal {
            add_once(&mut created_ids, &r.id);
        }
    }
    if !created_ids.is_empty() {
        let found = tx
            .query(
                "select r.id, m.role, r.ciphertext is not null as live from records r
                 join spaces s on s.id = r.space_id and s.kind <> 'personal'
                 left join space_members m on m.space_id = r.space_id and m.user_id = $1
                 where r.id = any($2)",
                &[&user, &uuids(&created_ids)?],
            )
            .await?;
        for r in &found {
            let id = r.try_get::<_, Uuid>("id")?.to_string();
            match r.try_get::<_, Option<String>>("role")?.as_deref() {
                Some(role) if role != "owner" && role != "editor" => {
                    clashes.insert(id);
                }
                _ if r.try_get::<_, bool>("live")? => {
                    shadowed.insert(id);
                }
                _ => {}
            }
        }
    }

    let mut accepted: Vec<Accepted> = Vec::new();
    for r in &writes {
        let key = (r.space_id.clone(), r.id.clone());
        let row = current.get(&key);
        // Record IDs are unique across spaces, so this is a member of two lists hiding an item
        // of one behind a copy in the other: dropped without a word.
        if row.is_none() && clashes.contains(&r.id) {
            continue;
        }
        if let Some(row) = row
            && row.bytes.is_none()
        {
            purged.push(PurgedRecord {
                space_id: r.space_id.clone(),
                id: r.id.clone(),
                seq: row.seq,
            });
            continue;
        }
        // A key never changes once it's on the server. Key records live in the personal space
        // only: elsewhere create_only is a plain write.
        let Some(space) = by_id.get(&r.space_id) else {
            continue;
        };
        let personal = space.kind == "personal";
        let fixed = personal && r.create_only == Some(true);
        if let Some(row) = row
            && (row.seq != r.base_seq || (personal && row.fixed) || fixed)
        {
            conflicts.push(key);
            continue;
        }
        // The trash mark: set (keeping the time it first went, unless it went anew), or cleared.
        // Deleting a list is its owner's: anyone else's mark on its own record leaves the owner's
        // as it was.
        let mark = if r.trashed != Some(true) {
            "clear"
        } else if r.id == r.space_id
            && space.kind == "list"
            && space.role.as_deref() != Some("owner")
        {
            "keep"
        } else if r.trashed_anew == Some(true) {
            "anew"
        } else {
            "set"
        };
        let was_shadowed = row.is_none() && shadowed.contains(&r.id);
        let next = next_seq(&r.space_id);
        let written = tx
            .query_one(
                "insert into records (space_id, id, key_id, seq, ciphertext, fixed, trashed_at, shadowed)
                 values ($1, $2, $3, $4, $5, $6, case when $7::text in ('set', 'anew') then now() end, $8)
                 on conflict (space_id, id) do update
                   set key_id = excluded.key_id, seq = excluded.seq, ciphertext = excluded.ciphertext,
                     trashed_at = case $7::text
                       when 'set' then coalesce(records.trashed_at, now())
                       when 'anew' then now()
                       when 'keep' then records.trashed_at end
                 returning seq",
                &[
                    &uuid(&r.space_id)?,
                    &uuid(&r.id)?,
                    &r.key_id,
                    &next,
                    &r.ciphertext,
                    &fixed,
                    &mark,
                    &was_shadowed,
                ],
            )
            .await?;
        let written_seq = seq(written.try_get("seq")?);
        // The same record twice in one push: the second sees the first's write.
        current.insert(
            key,
            Current {
                seq: written_seq,
                bytes: Some(i64::try_from(r.ciphertext.len()).unwrap_or(i64::MAX)),
                fixed,
            },
        );
        accepted.push(Accepted {
            space_id: r.space_id.clone(),
            id: r.id.clone(),
            seq: written_seq,
        });
    }
    for (id, space) in &by_id {
        let counter = counters.get(id).copied().unwrap_or(space.seq);
        if counter != space.seq {
            tx.execute(
                "update spaces set seq = $1 where id = $2",
                &[&pg_seq(counter), &uuid(id)?],
            )
            .await?;
        }
    }
    // Only for what really went: a deletion may have been refused.
    if !copies.is_empty() {
        let still = copies_of(&**tx, &uuids(delete_spaces)?, &going, Going::By(user)).await?;
        let still: BTreeSet<(Uuid, Uuid)> = still.into_iter().collect();
        copies.retain(|copy| !still.contains(copy));
    }
    send_copies(&**tx, &copies).await?;
    let raised = lists_of(&copies);
    let mut deleted_spaces = Vec::new();
    for id in delete_spaces {
        if !refused.contains(id) {
            add_once(&mut deleted_spaces, id);
        }
    }
    for r in records {
        if deleted.contains(&r.space_id) {
            add_once(&mut deleted_spaces, &r.space_id);
        }
    }
    newer_rows.extend(newer(&**tx, &conflicts, MAX_PULL_BYTES).await?);
    let res = PushResponse {
        accepted,
        conflicts: newer_rows,
        purged,
        deleted_spaces,
        refused: Some(refused),
        full: (!full.is_empty()).then_some(full),
        paused: None,
    };
    Ok((res, raised))
}

/// `fullSpaces`: of the spaces records are pushed into, the ones whose new records and growth
/// would take their owner past the record quota. Space by space, the personal space first, each
/// counted in when it fits.
async fn full_spaces(
    tx: &impl GenericClient,
    live: &[&PushRecord],
    current: &BTreeMap<(String, String), Current>,
    quota: &RecordQuota,
    spaces: &BTreeMap<String, Space>,
) -> Result<Vec<String>, ApiError> {
    let mut add: Vec<(String, Growth)> = Vec::new();
    for r in live {
        let row = current.get(&(r.space_id.clone(), r.id.clone()));
        if row.is_some_and(|row| row.bytes.is_none()) {
            continue;
        }
        let at = match add.iter().position(|(id, _)| *id == r.space_id) {
            Some(at) => at,
            None => {
                add.push((r.space_id.clone(), Growth::default()));
                add.len() - 1
            }
        };
        if let Some((_, a)) = add.get_mut(at) {
            if row.is_none() {
                a.records += 1;
            }
            let old = row.and_then(|row| row.bytes).unwrap_or(0);
            a.bytes += i64::try_from(r.ciphertext.len()).unwrap_or(i64::MAX) - old;
        }
    }
    let mut full = Vec::new();
    if add.is_empty() {
        return Ok(full);
    }
    let ids: Vec<Uuid> = add
        .iter()
        .filter_map(|(id, _)| Uuid::parse_str(id).ok())
        .collect();
    let owners: BTreeMap<String, Uuid> = tx
        .query(
            "select space_id, user_id from space_members
             where role = 'owner' and space_id = any($1)",
            &[&ids],
        )
        .await?
        .iter()
        .map(|r| {
            Ok((
                r.try_get::<_, Uuid>("space_id")?.to_string(),
                r.try_get::<_, Uuid>("user_id")?,
            ))
        })
        .collect::<Result<_, tokio_postgres::Error>>()?;
    // Stable: the personal space first, the rest in the order they came.
    let personal = |id: &str| u8::from(spaces.get(id).is_none_or(|s| s.kind != "personal"));
    add.sort_by_key(|(id, _)| personal(id));
    // What each owner's spaces counted in so far add, not written yet.
    let mut counted: BTreeMap<Uuid, Growth> = BTreeMap::new();
    for (id, a) in add {
        let Some(owner) = owners.get(&id).copied() else {
            continue;
        };
        let before = counted.get(&owner).copied().unwrap_or_default();
        if quota.allows(tx, owner, a, before).await? {
            counted.insert(
                owner,
                Growth {
                    records: before.records + a.records,
                    bytes: before.bytes + a.bytes,
                },
            );
        } else {
            full.push(id);
        }
    }
    Ok(full)
}

/// `forget`: deletes records under derived IDs of an earlier generation whose copies a device
/// moved to current ones, without a tombstone (see sync.ts for the rules).
///
/// # Errors
/// The database fails.
pub async fn forget(
    db: &mut deadpool_postgres::Object,
    user: Uuid,
    req: &ForgetRequest,
) -> Result<ForgetResponse, ApiError> {
    let tx = db.transaction().await?;
    let res = forget_in(&tx, user, req).await?;
    tx.commit().await?;
    Ok(res)
}

async fn forget_in(
    tx: &deadpool_postgres::Transaction<'_>,
    user: Uuid,
    req: &ForgetRequest,
) -> Result<ForgetResponse, ApiError> {
    let records: Vec<_> = req
        .records
        .iter()
        .filter(|r| is_old_derived_id(&r.id))
        .collect();
    let mut space_ids: BTreeSet<String> = records.iter().map(|r| r.space_id.clone()).collect();
    let tombstones = req.tombstones.filter(|t| *t > 0);
    if tombstones.is_some() {
        space_ids.insert(user.to_string());
    }
    let bad = |_| ApiError::Internal("uuid".into());
    // Locked like a push, so a push into the same space waits.
    let mut spaces: BTreeMap<String, Space> = BTreeMap::new();
    if !space_ids.is_empty() {
        let ids: Vec<Uuid> = space_ids
            .iter()
            .map(|id| Uuid::parse_str(id).map_err(bad))
            .collect::<Result<_, _>>()?;
        lock_spaces(&**tx, &ids).await?;
        let rows = tx
            .query(
                "select s.id, s.kind, m.role, s.seq from spaces s
                 join space_members m on m.space_id = s.id and m.user_id = $1
                 where s.id = any($2) and s.deleted_at is null",
                &[&user, &ids],
            )
            .await?;
        for r in &rows {
            spaces.insert(
                r.try_get::<_, Uuid>("id")?.to_string(),
                Space {
                    kind: r.try_get("kind")?,
                    deleted: false,
                    role: r.try_get("role")?,
                    seq: seq(r.try_get("seq")?),
                },
            );
        }
    }
    let writable = |id: &str| spaces.get(id).is_some_and(Space::writable);
    let in_list = |id: &str| spaces.get(id).is_some_and(|s| s.kind != "personal");
    let purge = |space: &str, id: &str| in_list(space) && is_legacy_derived_id(id);
    let mut forgotten = Vec::new();
    let mut conflicts = Vec::new();
    let to_purge: Vec<_> = records
        .iter()
        .filter(|r| writable(&r.space_id) && purge(&r.space_id, &r.id))
        .collect();
    let mut seqs: BTreeMap<String, u64> =
        spaces.iter().map(|(id, s)| (id.clone(), s.seq)).collect();
    for r in to_purge {
        let (space_id, id) = (
            Uuid::parse_str(&r.space_id).map_err(bad)?,
            Uuid::parse_str(&r.id).map_err(bad)?,
        );
        let next = seqs.get(&r.space_id).copied().unwrap_or(0) + 1;
        let row = tx
            .query_opt(
                "update records set key_id = null, ciphertext = null, trashed_at = null, seq = $3
                 where space_id = $1 and id = $2 and seq = $4 and ciphertext is not null
                 returning seq",
                &[&space_id, &id, &pg_seq(next), &pg_seq(r.seq)],
            )
            .await?;
        if row.is_some() {
            seqs.insert(r.space_id.clone(), next);
            tx.execute(
                "update spaces set seq = $1 where id = $2",
                &[&pg_seq(next), &space_id],
            )
            .await?;
            forgotten.push(Forgotten {
                space_id: r.space_id.clone(),
                id: r.id.clone(),
            });
            continue;
        }
        let cur = tx
            .query_opt(
                "select 1 from records
                 where space_id = $1 and id = $2 and ciphertext is not null",
                &[&space_id, &id],
            )
            .await?;
        match cur {
            Some(_) => conflicts.push((r.space_id.clone(), r.id.clone())),
            None => forgotten.push(Forgotten {
                space_id: r.space_id.clone(),
                id: r.id.clone(),
            }),
        }
    }
    let mine: Vec<_> = records
        .iter()
        .filter(|r| writable(&r.space_id) && !purge(&r.space_id, &r.id))
        .collect();
    if !mine.is_empty() {
        let space_col: Vec<Uuid> = mine
            .iter()
            .map(|r| Uuid::parse_str(&r.space_id).map_err(bad))
            .collect::<Result<_, _>>()?;
        let id_col: Vec<Uuid> = mine
            .iter()
            .map(|r| Uuid::parse_str(&r.id).map_err(bad))
            .collect::<Result<_, _>>()?;
        let seq_col: Vec<i64> = mine.iter().map(|r| pg_seq(r.seq)).collect();
        // Tombstones go whatever their seq: nothing to keep in them.
        tx.execute(
            "delete from records r using unnest($1::uuid[], $2::uuid[], $3::bigint[])
               as f(space_id, id, seq)
             where r.space_id = f.space_id and r.id = f.id and (r.seq = f.seq or r.ciphertext is null)",
            &[&space_col, &id_col, &seq_col],
        )
        .await?;
        let left = tx
            .query(
                "select space_id, id from records
                 where (space_id, id) in (select * from unnest($1::uuid[], $2::uuid[]))",
                &[&space_col, &id_col],
            )
            .await?;
        let mut changed = BTreeSet::new();
        for r in &left {
            let key = (
                r.try_get::<_, Uuid>("space_id")?.to_string(),
                r.try_get::<_, Uuid>("id")?.to_string(),
            );
            changed.insert(key.clone());
            conflicts.push(key);
        }
        // Gone now, or not there before either (another device forgot it first).
        for r in mine {
            if !changed.contains(&(r.space_id.clone(), r.id.clone())) {
                forgotten.push(Forgotten {
                    space_id: r.space_id.clone(),
                    id: r.id.clone(),
                });
            }
        }
    }
    if let Some(up_to) = tombstones
        && writable(&user.to_string())
    {
        tx.execute(
            "delete from records where space_id = $1 and ciphertext is null
               and seq <= $2
               and substr(id::text, 15, 1) = '8'
               and substr(id::text, 20, 1) in ('8', '9', 'a', 'b', 'e', 'f')",
            &[&user, &pg_seq(up_to)],
        )
        .await?;
    }
    Ok(ForgetResponse {
        forgotten,
        conflicts: newer(&**tx, &conflicts, MAX_PULL_BYTES).await?,
    })
}

/// `select distinct user_id from space_members where space_id in …`: who to tell about a push.
///
/// # Errors
/// The database fails.
pub async fn members_of(db: &impl GenericClient, spaces: &[Uuid]) -> Result<Vec<String>, ApiError> {
    if spaces.is_empty() {
        return Ok(vec![]);
    }
    let params: [&(dyn ToSql + Sync); 1] = [&spaces];
    let rows = db
        .query(
            "select distinct user_id from space_members where space_id = any($1)",
            &params,
        )
        .await?;
    rows.iter()
        .map(|r| Ok(r.try_get::<_, Uuid>("user_id")?.to_string()))
        .collect::<Result<_, tokio_postgres::Error>>()
        .map_err(ApiError::from)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn derived_ids() {
        assert!(is_legacy_derived_id("00000000-0000-8000-8000-000000000000"));
        assert!(is_legacy_derived_id("00000000-0000-8000-b000-000000000000"));
        assert!(!is_legacy_derived_id(
            "00000000-0000-8000-e000-000000000000"
        ));
        assert!(is_old_keyed_id("00000000-0000-8000-f000-000000000000"));
        assert!(!is_old_derived_id("00000000-0000-4000-8000-000000000000"));
        assert!(!is_old_derived_id("short"));
    }

    #[test]
    fn keys_fit_their_space() {
        let space = |kind: &str| Space {
            kind: kind.into(),
            deleted: false,
            role: Some("owner".into()),
            seq: 0,
        };
        let id = "0190a6f2-7b7c-7cc2-8f6e-3a1b2c3d4e5f";
        assert!(key_fits(id, &space("personal"), "master"));
        assert!(!key_fits(id, &space("personal"), &format!("{id}:1")));
        assert!(key_fits(id, &space("list"), &format!("{id}:1")));
        assert!(!key_fits(id, &space("list"), "master"));
        assert!(!key_fits(id, &space("list"), &format!("{id}1:1")));
    }
}
