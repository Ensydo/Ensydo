//! Attachments: encrypted files stored as they come under `<space>/<file>`, in FILES_DIR or in an
//! S3-compatible bucket ([`crate::storage`]); a port of files.ts. The server sees a file's list,
//! its item (a record ID) and its size, never its content.
//!
//! With billing on, an account on its free trial alone has the trial's smaller quota
//! (TRIAL_FILES_MB).

use std::collections::BTreeMap;
use std::path::Path;
use std::sync::{Arc, Mutex, PoisonError, Weak};
use std::time::Duration;

use axum::body::Body;
use deadpool_postgres::{Object, Pool};
use http::StatusCode;
use http_body_util::BodyExt;
use tokio::io::AsyncWriteExt;
use tokio::sync::{OwnedSemaphorePermit, Semaphore};
use tokio_postgres::GenericClient;
use uuid::Uuid;

use crate::config::FilesConfig;
use crate::error::ApiError;
use crate::storage::{Store, StoredFile, partial_of, remove};

/// How many files without an item [`clean_up_files`] looks up at a time.
const CLEANUP_BATCH: i64 = 500;

/// How long the cleanup waits for the store to delete one file: its row is locked meanwhile.
const CLEANUP_DELETE_TIMEOUT: Duration = Duration::from_secs(30);

/// quotas.ts `DEFAULT_LIMITS.files`: files one account's lists may hold.
pub const DEFAULT_MAX_FILES: u64 = 20_000;
/// quotas.ts `DEFAULT_LIMITS.lists`.
pub const DEFAULT_MAX_LISTS: u64 = 1_000;
/// Uploads one account may have running at once; more wait for their turn.
pub const MAX_UPLOADS: usize = 16;
/// How long an upload waits for its turn. The apps send all files picked together at once and
/// give a refused one up after about 20 s, so on a slow line the wait has to be here.
const UPLOAD_WAIT: Duration = Duration::from_secs(5 * 60);
/// How long an upload may send nothing before it's given up.
const UPLOAD_IDLE: Duration = Duration::from_secs(60);

/// `FileError`: a refusal, as `{ error: code }` with its status.
fn refused(status: StatusCode, code: &'static str) -> ApiError {
    ApiError::refused(status, code)
}

fn not_found() -> ApiError {
    refused(StatusCode::NOT_FOUND, "not_found")
}

fn no_access() -> ApiError {
    refused(StatusCode::FORBIDDEN, "no_access")
}

/// `maxEncrypted`: the biggest ciphertext a file of `max` bytes makes (secretstream: a header
/// and a tag per 64 KiB chunk).
#[must_use]
pub fn max_encrypted(max: u64) -> u64 {
    max + 24 + 17 * max.div_ceil(65_536).max(1)
}

/// Attachments as configured: the settings and the store.
pub struct Files {
    /// FILES_DIR and the limits.
    pub cfg: FilesConfig,
    /// The disk or the bucket.
    pub store: Store,
    /// The uploads running now, per account.
    uploads: Turns,
    /// Wakes the cleanup: a list was deleted, and its files count for nobody.
    pub list_deleted: tokio::sync::Notify,
}

/// Whose turn it is to upload: [`MAX_UPLOADS`] at once per account, the others in order. An
/// account's entry lives as long as one of its uploads runs or waits.
#[derive(Debug, Default)]
struct Turns(Mutex<BTreeMap<Uuid, Weak<Semaphore>>>);

impl Turns {
    /// A turn, until it's dropped; `None` when none came within `wait`.
    async fn take(&self, user: Uuid, wait: Duration) -> Option<OwnedSemaphorePermit> {
        let turns = {
            let mut map = self.0.lock().unwrap_or_else(PoisonError::into_inner);
            map.retain(|_, turns| turns.strong_count() > 0);
            let known = map.get(&user).and_then(Weak::upgrade);
            known.unwrap_or_else(|| {
                let new = Arc::new(Semaphore::new(MAX_UPLOADS));
                map.insert(user, Arc::downgrade(&new));
                new
            })
        };
        tokio::time::timeout(wait, turns.acquire_owned())
            .await
            .ok()?
            .ok()
    }
}

impl Files {
    /// The attachments FILES_DIR and FILES_S3_* describe (`storeOf`).
    ///
    /// # Errors
    /// As [`Store::of`].
    pub fn new(cfg: FilesConfig) -> Result<Self, String> {
        Ok(Self {
            store: Store::of(&cfg)?,
            cfg,
            uploads: Turns::default(),
            list_deleted: tokio::sync::Notify::new(),
        })
    }
}

#[expect(clippy::needless_pass_by_value, reason = "called as `map_err(io)`")]
fn io(err: std::io::Error) -> ApiError {
    ApiError::Internal(format!("files: {err}"))
}

/// `roleIn`: the user's role in a space (of any kind) that isn't deleted.
async fn role_in(
    db: &impl GenericClient,
    space: Uuid,
    user: Uuid,
) -> Result<Option<String>, ApiError> {
    Ok(db
        .query_opt(
            "select m.role from space_members m join spaces s on s.id = m.space_id
             where m.space_id = $1 and m.user_id = $2
               and s.kind in ('personal', 'list', 'profile') and s.deleted_at is null",
            &[&space, &user],
        )
        .await?
        .map(|r| r.try_get::<_, String>("role"))
        .transpose()?)
}

fn writes(role: Option<&str>) -> bool {
    matches!(role, Some("owner" | "editor"))
}

/// `mayAdd`: the user owns or edits the list, or the server doesn't know it yet (made offline,
/// its records not pushed yet); such a list is made with the file's row (`add_row`).
async fn may_add(db: &impl GenericClient, space: Uuid, user: Uuid) -> Result<(), ApiError> {
    if writes(role_in(db, space, user).await?.as_deref()) {
        return Ok(());
    }
    let known = db
        .query_opt("select 1 from spaces where id = $1", &[&space])
        .await?
        .is_some();
    // Agents make no lists (docs/decisions.md, "Agents").
    let agent = db
        .query_opt(
            "select 1 from users where id = $1 and owner_id is not null",
            &[&user],
        )
        .await?
        .is_some();
    if known || agent {
        return Err(no_access());
    }
    Ok(())
}

/// `usedBytes`: what the files in the lists (and personal space) `owner` owns add up to.
///
/// # Errors
/// The database fails.
pub async fn used_bytes(db: &impl GenericClient, owner: Uuid) -> Result<i64, ApiError> {
    Ok(db
        .query_one(
            "select coalesce(sum(f.size), 0)::bigint as used
             from space_members m join files f on f.space_id = m.space_id
             where m.user_id = $1 and m.role = 'owner'",
            &[&owner],
        )
        .await?
        .try_get("used")?)
}

/// `quotaHolder`: whose quota a file in `space` counts against: its owner's, or the uploader's
/// for a list the server doesn't know yet (it becomes theirs).
async fn quota_holder(db: &impl GenericClient, space: Uuid, user: Uuid) -> Result<Uuid, ApiError> {
    Ok(db
        .query_opt(
            "select user_id from space_members where space_id = $1 and role = 'owner'",
            &[&space],
        )
        .await?
        .map(|r| r.try_get::<_, Uuid>("user_id"))
        .transpose()?
        .unwrap_or(user))
}

/// `checkQuota`: whether `owner`'s lists can take `adding` more bytes (0: the new row is in
/// already).
pub(crate) async fn check_quota(
    db: &impl GenericClient,
    files: &Files,
    owner: Uuid,
    adding: u64,
) -> Result<(), ApiError> {
    let used = u64::try_from(used_bytes(db, owner).await?).unwrap_or(0) + adding;
    if used > files.cfg.quota_bytes {
        return Err(refused(StatusCode::PAYLOAD_TOO_LARGE, "quota"));
    }
    // The free trial's smaller quota (TRIAL_FILES_MB), looked up only past it.
    if let Some(trial) = files.cfg.trial_quota_bytes
        && used > trial
        && crate::billing::trial_only(
            &crate::billing::plan_of(db, owner).await?,
            jiff::Timestamp::now().as_millisecond(),
        )
    {
        return Err(refused(StatusCode::PAYLOAD_TOO_LARGE, "quota"));
    }
    // Many tiny files fill the table and the disk's inodes long before the quota (quotas.ts).
    let max = files.cfg.max_files.unwrap_or(DEFAULT_MAX_FILES);
    let n: i64 = db
        .query_one(
            "select count(*)::bigint as n
             from space_members m join files f on f.space_id = m.space_id
             where m.user_id = $1 and m.role = 'owner'",
            &[&owner],
        )
        .await?
        .try_get("n")?;
    // With the new row in (add_row): over only past the limit.
    if u64::try_from(n).unwrap_or(0) + u64::from(adding > 0) > max {
        return Err(refused(StatusCode::PAYLOAD_TOO_LARGE, "too_many_files"));
    }
    Ok(())
}

/// A file to record: its list, its ID, its item, the uploader and its size.
#[derive(Debug, Clone, Copy)]
pub struct NewFile {
    /// The list.
    pub space: Uuid,
    /// The file.
    pub id: Uuid,
    /// The item (record) it's attached to.
    pub item: Uuid,
    /// Who uploaded or copied it.
    pub user: Uuid,
    /// Its size, encrypted.
    pub size: u64,
}

async fn exists(db: &impl GenericClient, space: Uuid, id: Uuid) -> Result<bool, ApiError> {
    Ok(db
        .query_opt(
            "select 1 from files where space_id = $1 and id = $2",
            &[&space, &id],
        )
        .await?
        .is_some())
}

/// `addRow`: records a stored file within its list owner's quota, and makes its list if the
/// server doesn't know it yet, within the lists limit. One at a time per owner, so two uploads
/// can't both fit the quota's last bit. False if the file ID is taken.
async fn add_row(db: &mut Object, files: &Files, f: NewFile) -> Result<bool, ApiError> {
    let tx = db.transaction().await?;
    // The uploader's row (for the lists limit) and the owner's (for the quota), in one order, so
    // two people uploading into each other's lists don't deadlock. Users before spaces, as pushes.
    let holder = quota_holder(&*tx, f.space, f.user).await?;
    let mut users = vec![f.user, holder];
    users.sort_unstable();
    users.dedup();
    tx.execute(
        "select 1 from users where id = any($1) order by id for update",
        &[&users],
    )
    .await?;
    let max_lists = files.cfg.max_lists.unwrap_or(DEFAULT_MAX_LISTS);
    if !crate::sync::create_lists(&*tx, f.user, &[f.space], Some(max_lists)).await? {
        return Err(refused(StatusCode::PAYLOAD_TOO_LARGE, "too_many_lists"));
    }
    // Its owner can't change hands now (makeOwner and deleting an account lock the list).
    tx.execute("select 1 from spaces where id = $1 for share", &[&f.space])
        .await?;
    let owner = quota_holder(&*tx, f.space, f.user).await?;
    // Handed over since the first look (rare): that one's quota, under their lock too.
    if owner != holder {
        tx.execute("select 1 from users where id = $1 for update", &[&owner])
            .await?;
    }
    // Under the lock, so a list left or deleted since may_add takes no file.
    if !writes(role_in(&*tx, f.space, f.user).await?.as_deref()) {
        return Err(no_access());
    }
    let size = i64::try_from(f.size).unwrap_or(i64::MAX);
    let added = tx
        .query_opt(
            "insert into files (space_id, id, item_id, size) values ($1, $2, $3, $4)
             on conflict do nothing returning id",
            &[&f.space, &f.id, &f.item, &size],
        )
        .await?
        .is_some();
    // Checked with the new row in, so the transaction rolls it back when over.
    if added {
        check_quota(&*tx, files, owner, 0).await?;
    } else {
        // Of two at once, the later write is the file: the row counts the larger one.
        tx.execute(
            "update files set size = $3 where space_id = $1 and id = $2 and size < $3",
            &[&f.space, &f.id, &size],
        )
        .await?;
    }
    tx.commit().await?;
    Ok(added)
}

/// `recordStored`: records a stored file (`add_row`). When it can't be, the stored file goes
/// again, unless another upload or copy of the same file was recorded meanwhile.
async fn record_stored(pool: &Pool, files: &Files, f: NewFile) -> Result<bool, ApiError> {
    // The file is stored: a busy pool gets more than one chance, or it would lie there unrecorded
    // until the app sends it again.
    let mut db = pool.get().await;
    for _ in 0..2 {
        if db.is_err() {
            db = pool.get().await;
        }
    }
    let mut db = db?;
    match add_row(&mut db, files, f).await {
        Ok(added) => Ok(added),
        Err(err) => {
            if !exists(&**db, f.space, f.id).await? {
                files.store.delete(f.space, f.id).await?;
            }
            Err(err)
        }
    }
}

/// An upload: where it goes, for which item, by whom, and its declared length.
#[derive(Debug, Clone, Copy)]
pub struct Upload {
    /// The list.
    pub space: Uuid,
    /// The file.
    pub id: Uuid,
    /// Its item.
    pub item: Uuid,
    /// The uploader.
    pub user: Uuid,
    /// `content-length`, if sent.
    pub length: Option<u64>,
}

/// `putFile`: stores an uploaded (encrypted) file. Stored first, then recorded: a row never
/// points at a file that isn't there, so an upload whose write failed can be tried again under
/// the same ID. Of two uploads of one ID at once, the second write wins the file and the first
/// the row: both are the same file.
///
/// The body comes at the client's pace, so no database connection is held while it's read (as
/// across argon2), nor while it waits for its turn: an account has at most [`MAX_UPLOADS`]
/// running. One that waited or stalled too long gets a 503, after which every app keeps the file
/// to try again (a 4xx is final when it restores files).
///
/// # Errors
/// A refusal (`too_large`, `no_access`, `exists`, `quota`, …), or the disk or database fails.
pub async fn put_file(pool: &Pool, files: &Files, req: Upload, body: Body) -> Result<(), ApiError> {
    let limit = max_encrypted(files.cfg.max_file_bytes);
    let too_large = || refused(StatusCode::PAYLOAD_TOO_LARGE, "too_large");
    if req.length.is_some_and(|n| n > limit) {
        return Err(too_large());
    }
    let Some(_turn) = files.uploads.take(req.user, UPLOAD_WAIT).await else {
        return Err(refused(StatusCode::SERVICE_UNAVAILABLE, "busy"));
    };
    may_put(pool, files, &req, req.length.unwrap_or(0)).await?;

    let partial = partial_of(Path::new(&files.cfg.dir), req.space, req.id);
    if let Some(dir) = partial.parent() {
        tokio::fs::create_dir_all(dir).await.map_err(io)?;
    }
    let written = write_limited(&partial, body, limit, UPLOAD_IDLE).await;
    let size = match written {
        Ok(size) => size,
        Err(err) => {
            remove(&partial).await;
            return Err(err.unwrap_or_else(too_large));
        }
    };
    // Again, now that it's here: they may have left the list meanwhile, or the file came another
    // way, and the store would overwrite it.
    if let Err(err) = may_put(pool, files, &req, size).await {
        remove(&partial).await;
        return Err(err);
    }
    if let Err(err) = files.store.put(req.space, req.id, &partial, size).await {
        remove(&partial).await;
        return Err(err);
    }
    let file = NewFile {
        space: req.space,
        id: req.id,
        item: req.item,
        user: req.user,
        size,
    };
    // Another upload of this ID was recorded meanwhile: its row stays, and so does the file.
    if !record_stored(pool, files, file).await? {
        return Err(refused(StatusCode::CONFLICT, "exists"));
    }
    Ok(())
}

/// Whether an upload of `size` bytes may be stored: the uploader writes to the list, the file
/// isn't there yet and it fits the quota. On a connection of its own, given back at once.
async fn may_put(pool: &Pool, files: &Files, req: &Upload, size: u64) -> Result<(), ApiError> {
    let db = pool.get().await?;
    may_add(&**db, req.space, req.user).await?;
    if exists(&**db, req.space, req.id).await? {
        return Err(refused(StatusCode::CONFLICT, "exists"));
    }
    let holder = quota_holder(&**db, req.space, req.user).await?;
    check_quota(&**db, files, holder, size).await
}

/// Writes the body to `path`, stopping past `limit` bytes (`Err(None)`) or when nothing comes
/// for `idle`. Its size.
async fn write_limited(
    path: &Path,
    body: Body,
    limit: u64,
    idle: Duration,
) -> Result<u64, Option<ApiError>> {
    let mut out = tokio::fs::File::create(path)
        .await
        .map_err(|e| Some(io(e)))?;
    let mut body = body;
    let mut size: u64 = 0;
    while let Some(frame) = tokio::time::timeout(idle, body.frame())
        .await
        .map_err(|_| Some(refused(StatusCode::SERVICE_UNAVAILABLE, "timeout")))?
    {
        // A body cut off or over the route's cap: the upload fails, nothing is kept.
        let frame = frame.map_err(|e| Some(ApiError::Internal(format!("upload: {e}"))))?;
        let Ok(data) = frame.into_data() else {
            continue;
        };
        size += data.len() as u64;
        if size > limit {
            return Err(None);
        }
        out.write_all(&data).await.map_err(|e| Some(io(e)))?;
    }
    out.flush().await.map_err(|e| Some(io(e)))?;
    out.sync_all().await.map_err(|e| Some(io(e)))?;
    Ok(size)
}

/// `getFile`: a file, for a member of its list.
///
/// # Errors
/// `not_found` for someone outside the list or a file that isn't there; the disk or database
/// fails.
pub async fn get_file(
    pool: &Pool,
    files: &Files,
    space: Uuid,
    id: Uuid,
    user: Uuid,
) -> Result<StoredFile, ApiError> {
    let role = role_in(&**pool.get().await?, space, user).await?;
    if role.is_none() {
        return Err(not_found());
    }
    get_list_file(pool, files, space, id).await
}

/// `getListFile`: a list's file, for whoever may read the list (a member, or its read-only link).
///
/// # Errors
/// As [`get_file`].
pub async fn get_list_file(
    pool: &Pool,
    files: &Files,
    space: Uuid,
    id: Uuid,
) -> Result<StoredFile, ApiError> {
    // No connection is held while the store answers.
    let there = exists(&**pool.get().await?, space, id).await?;
    if !there {
        return Err(not_found());
    }
    files.store.get(space, id).await?.ok_or_else(not_found)
}

/// `missingFiles`: of these files, the ones without a row in lists the user may add files to:
/// what a device uploads again after a restored database.
///
/// # Errors
/// The database fails.
pub async fn missing_files(
    db: &impl GenericClient,
    user: Uuid,
    files: &[(Uuid, Uuid)],
) -> Result<Vec<(Uuid, Uuid)>, ApiError> {
    if files.is_empty() {
        return Ok(vec![]);
    }
    let mut spaces: Vec<Uuid> = files.iter().map(|f| f.0).collect();
    spaces.sort_unstable();
    spaces.dedup();
    let writable: Vec<Uuid> = db
        .query(
            "select m.space_id from space_members m join spaces s on s.id = m.space_id
             where m.user_id = $1 and m.role in ('owner', 'editor')
               and m.space_id = any($2) and s.deleted_at is null",
            &[&user, &spaces],
        )
        .await?
        .iter()
        .map(|r| r.try_get::<_, Uuid>("space_id"))
        .collect::<Result<_, _>>()?;
    let asked: Vec<(Uuid, Uuid)> = files
        .iter()
        .filter(|f| writable.contains(&f.0))
        .copied()
        .collect();
    if asked.is_empty() {
        return Ok(vec![]);
    }
    let ids: Vec<Uuid> = asked.iter().map(|f| f.1).collect();
    let have: std::collections::BTreeSet<(Uuid, Uuid)> = db
        .query(
            "select space_id, id from files where space_id = any($1) and id = any($2)",
            &[&writable, &ids],
        )
        .await?
        .iter()
        .map(|r| Ok((r.try_get("space_id")?, r.try_get("id")?)))
        .collect::<Result<_, tokio_postgres::Error>>()?;
    Ok(asked.into_iter().filter(|f| !have.contains(f)).collect())
}

/// `deleteFile`: deletes a file (owners and editors).
///
/// # Errors
/// `no_access` for anyone else; the disk or database fails.
pub async fn delete_file(
    pool: &Pool,
    files: &Files,
    space: Uuid,
    id: Uuid,
    user: Uuid,
) -> Result<(), ApiError> {
    let db = pool.get().await?;
    if !writes(role_in(&**db, space, user).await?.as_deref()) {
        return Err(no_access());
    }
    db.execute(
        "delete from files where space_id = $1 and id = $2",
        &[&space, &id],
    )
    .await?;
    drop(db);
    files.store.delete(space, id).await
}

/// A copy: file `source` of list `from` into list `space` as file `id`, for `item`.
#[derive(Debug, Clone, Copy)]
pub struct Copy {
    /// The list it's in.
    pub from: Uuid,
    /// Its ID there.
    pub source: Uuid,
    /// The list it goes to.
    pub space: Uuid,
    /// Its ID there.
    pub id: Uuid,
    /// The item it's for.
    pub item: Uuid,
    /// Who copies it.
    pub user: Uuid,
}

/// `copyFileTo`: copies a file for another item: a task moved to another list (same ID), or a
/// duplicate (a new ID), so every task has a file of its own to delete. The user must be able to
/// read the source and write the target. Copying again is a no-op, but for a row whose item is
/// gone: that one moves to the new item. No database connection is held while the store copies.
///
/// # Errors
/// `not_found` for a source the user can't read or that isn't there, `no_access`, `quota`; the
/// disk or database fails.
pub async fn copy_file_to(pool: &Pool, files: &Files, req: Copy) -> Result<(), ApiError> {
    let mut db = pool.get().await?;
    if role_in(&**db, req.from, req.user).await?.is_none() {
        return Err(not_found());
    }
    let Some(src) = db
        .query_opt(
            "select size from files where space_id = $1 and id = $2",
            &[&req.from, &req.source],
        )
        .await?
    else {
        return Err(not_found());
    };
    let size = u64::try_from(src.try_get::<_, i64>("size")?).unwrap_or(0);
    may_add(&**db, req.space, req.user).await?;
    // There already: a task moved away and back (Undo) finds the row of its first record, which
    // the move purges. The row follows the new item, with a new day's grace for its record to be
    // pushed (the cleanup), or the cleanup deletes the file under it. A copy from another list
    // under the same file ID (only a move back does that) always takes the row; otherwise a row
    // whose item is still there stays as it is. One statement, so the cleanup either sees the new
    // row or ran before.
    let back = req.from != req.space && req.source == req.id;
    let moved = take_row(&mut db, files, &req, size, back).await?;
    if moved {
        drop(db);
        // The cleanup may have deleted the file and not got to its row (a stop, a lost answer):
        // copied again, the row never points at a file that isn't there. A source that's gone
        // leaves the one here as it is.
        let there = files
            .store
            .copy((req.from, req.source), (req.space, req.id))
            .await?;
        // Of a record that goes on under another ID in its list (a restored one) the file itself
        // stays where it is. If it's gone, so is its row, and the app uploads it again.
        if !there && (req.from, req.source) == (req.space, req.id) {
            pool.get()
                .await?
                .execute(
                    "delete from files where space_id = $1 and id = $2 and item_id = $3",
                    &[&req.space, &req.id, &req.item],
                )
                .await?;
            return Err(not_found());
        }
        // Deleted while it was copied: the copy goes too.
        let there = exists(&**pool.get().await?, req.space, req.id).await?;
        if !there {
            files.store.delete(req.space, req.id).await?;
        }
        return Ok(());
    }
    if exists(&**db, req.space, req.id).await? {
        return Ok(());
    }
    let holder = quota_holder(&**db, req.space, req.user).await?;
    check_quota(&**db, files, holder, size).await?;
    drop(db);
    // Copied first, then recorded: a row never points at a file that isn't there.
    if !files
        .store
        .copy((req.from, req.source), (req.space, req.id))
        .await?
    {
        return Err(not_found());
    }
    // Of two copies at once, the second finds the row taken; the file is the same.
    let file = NewFile {
        space: req.space,
        id: req.id,
        item: req.item,
        user: req.user,
        size,
    };
    record_stored(pool, files, file).await?;
    Ok(())
}

/// Gives the row a copy finds in the target list to its item (see [`copy_file_to`]); false when
/// there's none to take. The row counts at least the `size` it now stands for, within the list
/// owner's quota.
async fn take_row(
    db: &mut Object,
    files: &Files,
    req: &Copy,
    size: u64,
    back: bool,
) -> Result<bool, ApiError> {
    let size = i64::try_from(size).unwrap_or(i64::MAX);
    let tx = db.transaction().await?;
    // A row's size never goes down, so one that's large enough now stays so.
    let grows = tx
        .query_opt(
            "select 1 from files where space_id = $1 and id = $2 and size < $3",
            &[&req.space, &req.id, &size],
        )
        .await?
        .is_some();
    let holder = quota_holder(&*tx, req.space, req.user).await?;
    if grows {
        // As add_row: one at a time per owner.
        tx.execute("select 1 from users where id = $1 for update", &[&holder])
            .await?;
    }
    let moved = tx
        .query_opt(
            "update files f set item_id = $3, created_at = now(), size = greatest(f.size, $5)
             where f.space_id = $1 and f.id = $2
               and ($4 or not exists (
                 select 1 from records r
                 where r.space_id = f.space_id and r.id = f.item_id and r.ciphertext is not null))
             returning 1",
            &[&req.space, &req.id, &req.item, &back, &size],
        )
        .await?
        .is_some();
    if moved && grows {
        check_quota(&*tx, files, holder, 0).await?;
    }
    tx.commit().await?;
    Ok(moved)
}

/// `cleanUpFiles`: deletes files whose item is gone (purged, its list deleted, or never pushed
/// within `grace_hours`; those of a deleted list don't wait). How many. One the store fails to
/// delete keeps its row, so the next run tries it again; the others go meanwhile.
///
/// # Errors
/// The database fails.
pub async fn clean_up_files(
    db: &mut Object,
    files: &Files,
    grace_hours: i32,
) -> Result<usize, ApiError> {
    let mut deleted = 0;
    // Past the last one looked at, so those that fail don't come up again in this run.
    let mut after = (Uuid::nil(), Uuid::nil());
    loop {
        let orphans = db
            .query(
                "select f.space_id, f.id from files f
                 where (f.space_id, f.id) > ($2, $3)
                   and (f.created_at < now() - make_interval(hours => $1)
                     or exists (select 1 from spaces s
                                where s.id = f.space_id and s.deleted_at is not null))
                   and not exists (
                     select 1 from records r
                     where r.space_id = f.space_id and r.id = f.item_id
                       and r.ciphertext is not null)
                 order by f.space_id, f.id limit $4",
                &[&grace_hours, &after.0, &after.1, &CLEANUP_BATCH],
            )
            .await?;
        for row in &orphans {
            after = (row.try_get("space_id")?, row.try_get("id")?);
            // The row goes in a transaction that ends once the file is gone: a move back or an
            // Undo that takes the row meanwhile (copy_file_to) waits, and then copies anew.
            let tx = db.transaction().await?;
            let gone = tx
                .execute(
                    "delete from files f
                     where f.space_id = $2 and f.id = $3
                       and (f.created_at < now() - make_interval(hours => $1)
                         or exists (select 1 from spaces s
                                    where s.id = f.space_id and s.deleted_at is not null))
                       and not exists (
                         select 1 from records r
                         where r.space_id = f.space_id and r.id = f.item_id
                           and r.ciphertext is not null)",
                    &[&grace_hours, &after.0, &after.1],
                )
                .await?;
            if gone == 0 {
                continue;
            }
            let delete = files.store.delete(after.0, after.1);
            match tokio::time::timeout(CLEANUP_DELETE_TIMEOUT, delete).await {
                Ok(Ok(())) => {}
                Ok(Err(err)) => {
                    tracing::warn!("deleting a stored file failed, tried again next time: {err}");
                    continue;
                }
                Err(_) => {
                    tracing::warn!("deleting a stored file took too long, tried again next time");
                    continue;
                }
            }
            tx.commit().await?;
            deleted += 1;
        }
        if i64::try_from(orphans.len()).map_or(true, |n| n < CLEANUP_BATCH) {
            return Ok(deleted);
        }
    }
}

/// `deleteStoredFiles`: removes stored files of a list whose rows are gone already (a trial's
/// server copy, trial.rs). A failure is only logged, so the others still go: nothing finds it
/// again (no row), so it's for the admin.
pub async fn delete_stored_files(files: &Files, space: Uuid, ids: &[Uuid]) {
    for id in ids {
        if let Err(err) = files.store.delete(space, *id).await {
            tracing::warn!("deleting a stored file failed: {err}");
        }
    }
}

/// `startFileCleanup`: runs the cleanup every hour and after a list was deleted, one process at
/// a time.
pub fn start_file_cleanup(pool: Pool, files: Arc<Files>) {
    tokio::spawn(async move {
        let mut every = tokio::time::interval(Duration::from_secs(60 * 60));
        loop {
            tokio::select! {
                _ = every.tick() => {}
                // Those deleted within a minute go in one run.
                () = files.list_deleted.notified() => {
                    tokio::time::sleep(Duration::from_secs(60)).await;
                }
            }
            let run = crate::db::exclusive(&pool, crate::db::locks::FILE_CLEANUP, || async {
                let mut db = pool.get().await.map_err(|e| e.to_string())?;
                clean_up_files(&mut db, &files, 24)
                    .await
                    .map_err(|e| e.to_string())
            })
            .await;
            match run {
                Ok(Some(Ok(n))) if n > 0 => {
                    tracing::info!("deleted {n} attachment(s) whose task is gone");
                }
                Ok(Some(Err(err))) => tracing::error!("attachment cleanup failed: {err}"),
                Err(err) => tracing::error!("attachment cleanup failed: {err}"),
                _ => {}
            }
        }
    });
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn encrypted_sizes_as_files_ts() {
        // maxEncrypted(1 MiB) = 1048576 + 24 + 17 * 16
        assert_eq!(max_encrypted(1_048_576), 1_048_576 + 24 + 17 * 16);
        assert_eq!(max_encrypted(0), 24 + 17);
        assert_eq!(max_encrypted(65_537), 65_537 + 24 + 34);
    }

    #[tokio::test]
    async fn an_upload_over_the_limit_waits_for_its_turn() {
        let (turns, user) = (Turns::default(), Uuid::from_u128(1));
        let short = Duration::from_millis(50);
        let mut running = Vec::new();
        for _ in 0..MAX_UPLOADS {
            running.push(turns.take(user, short).await.expect("a turn"));
        }
        assert!(turns.take(user, short).await.is_none(), "no limit");
        assert!(turns.take(Uuid::from_u128(2), short).await.is_some());
        let (next, ()) = tokio::join!(turns.take(user, Duration::from_secs(5)), async {
            tokio::time::sleep(short).await;
            running.pop();
        });
        assert!(next.is_some(), "its turn never came");
        drop((next, running));
        assert!(turns.take(Uuid::from_u128(3), short).await.is_some());
        assert_eq!(turns.0.lock().unwrap().len(), 1, "accounts pile up");
    }

    #[tokio::test]
    async fn an_upload_that_stops_coming_ends() {
        use futures_util::StreamExt as _;
        let path = std::env::temp_dir().join(format!("ensydo-idle-{}", std::process::id()));
        let first = futures_util::stream::iter([Ok::<_, std::io::Error>("some")]);
        let body = Body::from_stream(first.chain(futures_util::stream::pending()));
        let ended = tokio::time::timeout(
            Duration::from_secs(5),
            write_limited(&path, body, 1000, Duration::from_millis(50)),
        )
        .await;
        remove(&path).await;
        assert!(matches!(
            ended.expect("waits for the rest for ever"),
            Err(Some(ApiError::Refused { status, .. })) if status == StatusCode::SERVICE_UNAVAILABLE
        ));
    }
}
