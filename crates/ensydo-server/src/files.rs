//! Attachments: encrypted files stored as they come under `<space>/<file>` in FILES_DIR
//! (files.ts, storage.ts' `DiskStore`). The server sees a file's list, its item (a record ID) and
//! its size, never its content.
//!
//! The S3 store (FILES_S3_*) isn't ported yet: the server refuses to start with it (main.rs).
//! Billing isn't either, so no account is on the trial's smaller quota (TRIAL_FILES_MB).

use std::io::ErrorKind;
use std::path::{Path, PathBuf};

use axum::body::{Body, Bytes};
use deadpool_postgres::{Object, Pool};
use futures_util::Stream;
use http::StatusCode;
use http_body_util::BodyExt;
use tokio::io::{AsyncReadExt, AsyncWriteExt};
use tokio_postgres::GenericClient;
use uuid::Uuid;

use crate::config::FilesConfig;
use crate::error::ApiError;

/// quotas.ts `DEFAULT_LIMITS.files`: files one account's lists may hold.
pub const DEFAULT_MAX_FILES: u64 = 20_000;
/// quotas.ts `DEFAULT_LIMITS.lists`.
pub const DEFAULT_MAX_LISTS: u64 = 1_000;
/// How much of a file is read at a time when it's sent.
const CHUNK: usize = 64 * 1024;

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

/// FILES_DIR on the server's disk: `DiskStore`.
struct Disk<'a>(&'a Path);

impl Disk<'_> {
    fn path(&self, space: Uuid, id: Uuid) -> PathBuf {
        self.0.join(space.to_string()).join(id.to_string())
    }

    /// `partialOf`: a temporary name per upload, so concurrent uploads of one ID don't share a
    /// file.
    fn partial(&self, space: Uuid, id: Uuid) -> PathBuf {
        let tag: String = crate::random::bytes::<6>()
            .iter()
            .map(|b| format!("{b:02x}"))
            .collect();
        self.0
            .join(space.to_string())
            .join(format!("{id}.{tag}.partial"))
    }

    /// `copy`: through a temporary name, so a half-copied file is never there under its key.
    /// False when `from` isn't there.
    async fn copy(&self, from: (Uuid, Uuid), to: (Uuid, Uuid)) -> Result<bool, ApiError> {
        let target = self.path(to.0, to.1);
        if let Some(dir) = target.parent() {
            tokio::fs::create_dir_all(dir).await.map_err(io)?;
        }
        let partial = self.partial(to.0, to.1);
        match tokio::fs::copy(self.path(from.0, from.1), &partial).await {
            Ok(_) => {}
            Err(err) => {
                remove(&partial).await;
                return if err.kind() == ErrorKind::NotFound {
                    Ok(false)
                } else {
                    Err(io(err))
                };
            }
        }
        if let Err(err) = tokio::fs::rename(&partial, &target).await {
            remove(&partial).await;
            return Err(io(err));
        }
        Ok(true)
    }

    async fn delete(&self, space: Uuid, id: Uuid) -> Result<(), ApiError> {
        match tokio::fs::remove_file(self.path(space, id)).await {
            Err(err) if err.kind() != ErrorKind::NotFound => Err(io(err)),
            _ => Ok(()),
        }
    }
}

#[expect(clippy::needless_pass_by_value, reason = "called as `map_err(io)`")]
fn io(err: std::io::Error) -> ApiError {
    ApiError::Internal(format!("files: {err}"))
}

/// `rm(path, { force: true })`.
async fn remove(path: &Path) {
    if let Err(err) = tokio::fs::remove_file(path).await
        && err.kind() != ErrorKind::NotFound
    {
        tracing::warn!("couldn't remove {}: {err}", path.display());
    }
}

fn store(cfg: &FilesConfig) -> Disk<'_> {
    Disk(Path::new(&cfg.dir))
}

/// accounts.ts, after a deleted account's rows went: its stored files, one by one. A failure is
/// only logged: without a row, the hourly cleanup can't find the file again.
pub async fn delete_stored(cfg: &FilesConfig, files: &[(Uuid, Uuid)]) {
    let disk = store(cfg);
    for &(space, id) in files {
        if let Err(err) = disk.delete(space, id).await {
            tracing::warn!("deleting a stored file failed: {err}");
        }
    }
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
async fn check_quota(
    db: &impl GenericClient,
    cfg: &FilesConfig,
    owner: Uuid,
    adding: u64,
) -> Result<(), ApiError> {
    let used = u64::try_from(used_bytes(db, owner).await?).unwrap_or(0) + adding;
    if used > cfg.quota_bytes {
        return Err(refused(StatusCode::PAYLOAD_TOO_LARGE, "quota"));
    }
    // Many tiny files fill the table and the disk's inodes long before the quota (quotas.ts).
    let max = cfg.max_files.unwrap_or(DEFAULT_MAX_FILES);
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
async fn add_row(db: &mut Object, cfg: &FilesConfig, f: NewFile) -> Result<bool, ApiError> {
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
    let max_lists = cfg.max_lists.unwrap_or(DEFAULT_MAX_LISTS);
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
        check_quota(&*tx, cfg, owner, 0).await?;
    }
    tx.commit().await?;
    Ok(added)
}

/// `recordStored`: records a stored file (`add_row`). When it can't be, the stored file goes
/// again, unless another upload or copy of the same file was recorded meanwhile.
async fn record_stored(db: &mut Object, cfg: &FilesConfig, f: NewFile) -> Result<bool, ApiError> {
    match add_row(db, cfg, f).await {
        Ok(added) => Ok(added),
        Err(err) => {
            if !exists(&***db, f.space, f.id).await? {
                store(cfg).delete(f.space, f.id).await?;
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
/// # Errors
/// A refusal (`too_large`, `no_access`, `exists`, `quota`, …), or the disk or database fails.
pub async fn put_file(
    db: &mut Object,
    cfg: &FilesConfig,
    req: Upload,
    body: Body,
) -> Result<(), ApiError> {
    let limit = max_encrypted(cfg.max_file_bytes);
    let too_large = || refused(StatusCode::PAYLOAD_TOO_LARGE, "too_large");
    if req.length.is_some_and(|n| n > limit) {
        return Err(too_large());
    }
    may_add(&***db, req.space, req.user).await?;
    if exists(&***db, req.space, req.id).await? {
        return Err(refused(StatusCode::CONFLICT, "exists"));
    }
    let holder = quota_holder(&***db, req.space, req.user).await?;
    check_quota(&***db, cfg, holder, req.length.unwrap_or(0)).await?;

    let disk = store(cfg);
    let partial = disk.partial(req.space, req.id);
    if let Some(dir) = partial.parent() {
        tokio::fs::create_dir_all(dir).await.map_err(io)?;
    }
    let written = write_limited(&partial, body, limit).await;
    let size = match written {
        Ok(size) => size,
        Err(err) => {
            remove(&partial).await;
            return Err(err.unwrap_or_else(too_large));
        }
    };
    if let Err(err) = tokio::fs::rename(&partial, disk.path(req.space, req.id)).await {
        remove(&partial).await;
        return Err(io(err));
    }
    let file = NewFile {
        space: req.space,
        id: req.id,
        item: req.item,
        user: req.user,
        size,
    };
    // Another upload of this ID was recorded meanwhile: its row stays, and so does the file.
    if !record_stored(db, cfg, file).await? {
        return Err(refused(StatusCode::CONFLICT, "exists"));
    }
    Ok(())
}

/// Writes the body to `path`, stopping past `limit` bytes (`Err(None)`). Its size.
async fn write_limited(path: &Path, body: Body, limit: u64) -> Result<u64, Option<ApiError>> {
    let mut out = tokio::fs::File::create(path)
        .await
        .map_err(|e| Some(io(e)))?;
    let mut body = body;
    let mut size: u64 = 0;
    while let Some(frame) = body.frame().await {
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

/// A file to send: its size and its bytes as they're read.
pub struct StoredFile {
    /// Its size.
    pub size: u64,
    /// Its bytes.
    pub stream: Body,
}

/// `getFile`: a file, for a member of its list.
///
/// # Errors
/// `not_found` for someone outside the list or a file that isn't there; the disk or database
/// fails.
pub async fn get_file(
    db: &impl GenericClient,
    cfg: &FilesConfig,
    space: Uuid,
    id: Uuid,
    user: Uuid,
) -> Result<StoredFile, ApiError> {
    if role_in(db, space, user).await?.is_none() {
        return Err(not_found());
    }
    get_list_file(db, cfg, space, id).await
}

/// `getListFile`: a list's file, for whoever may read the list (a member, or its read-only link).
///
/// # Errors
/// As [`get_file`].
pub async fn get_list_file(
    db: &impl GenericClient,
    cfg: &FilesConfig,
    space: Uuid,
    id: Uuid,
) -> Result<StoredFile, ApiError> {
    if !exists(db, space, id).await? {
        return Err(not_found());
    }
    let path = store(cfg).path(space, id);
    let file = match tokio::fs::File::open(&path).await {
        Ok(file) => file,
        Err(err) if err.kind() == ErrorKind::NotFound => return Err(not_found()),
        Err(err) => return Err(io(err)),
    };
    let size = file.metadata().await.map_err(io)?.len();
    Ok(StoredFile {
        size,
        stream: Body::from_stream(read_chunks(file)),
    })
}

/// A file's bytes, a chunk at a time.
fn read_chunks(file: tokio::fs::File) -> impl Stream<Item = std::io::Result<Bytes>> {
    futures_util::stream::unfold(Some(file), |file| async move {
        let mut file = file?;
        let mut buf = vec![0u8; CHUNK];
        match file.read(&mut buf).await {
            Ok(0) => None,
            Ok(n) => {
                buf.truncate(n);
                Some((Ok(Bytes::from(buf)), Some(file)))
            }
            Err(err) => Some((Err(err), None)),
        }
    })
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
    db: &impl GenericClient,
    cfg: &FilesConfig,
    space: Uuid,
    id: Uuid,
    user: Uuid,
) -> Result<(), ApiError> {
    if !writes(role_in(db, space, user).await?.as_deref()) {
        return Err(no_access());
    }
    db.execute(
        "delete from files where space_id = $1 and id = $2",
        &[&space, &id],
    )
    .await?;
    store(cfg).delete(space, id).await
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
/// gone: that one moves to the new item.
///
/// # Errors
/// `not_found` for a source the user can't read or that isn't there, `no_access`, `quota`; the
/// disk or database fails.
pub async fn copy_file_to(db: &mut Object, cfg: &FilesConfig, req: Copy) -> Result<(), ApiError> {
    if role_in(&***db, req.from, req.user).await?.is_none() {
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
    may_add(&***db, req.space, req.user).await?;
    // There already: a task moved away and back (Undo) finds the row of its first record, which
    // the move purges. The row follows the new item, with a new day's grace for its record to be
    // pushed (the cleanup), or the cleanup deletes the file under it. A copy from another list
    // under the same file ID (only a move back does that) always takes the row; otherwise a row
    // whose item is still there stays as it is. One statement, so the cleanup either sees the new
    // row or ran before.
    let back = req.from != req.space && req.source == req.id;
    let moved = db
        .query_opt(
            "update files f set item_id = $3, created_at = now()
             where f.space_id = $1 and f.id = $2
               and ($4 or not exists (
                 select 1 from records r
                 where r.space_id = f.space_id and r.id = f.item_id and r.ciphertext is not null))
             returning 1",
            &[&req.space, &req.id, &req.item, &back],
        )
        .await?;
    if moved.is_some() || exists(&***db, req.space, req.id).await? {
        return Ok(());
    }
    let holder = quota_holder(&***db, req.space, req.user).await?;
    check_quota(&***db, cfg, holder, size).await?;
    // Copied first, then recorded: a row never points at a file that isn't there.
    if !store(cfg)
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
    record_stored(db, cfg, file).await?;
    Ok(())
}

/// `cleanUpFiles`: deletes files whose item is gone (purged, its list deleted, or never pushed
/// within `grace_hours`). How many.
///
/// # Errors
/// The disk or database fails.
pub async fn clean_up_files(
    db: &impl GenericClient,
    cfg: &FilesConfig,
    grace_hours: i32,
) -> Result<usize, ApiError> {
    let orphans = db
        .query(
            "delete from files f
             where f.created_at < now() - make_interval(hours => $1)
               and not exists (
                 select 1 from records r
                 where r.space_id = f.space_id and r.id = f.item_id and r.ciphertext is not null)
             returning space_id, id",
            &[&grace_hours],
        )
        .await?;
    for row in &orphans {
        store(cfg)
            .delete(row.try_get("space_id")?, row.try_get("id")?)
            .await?;
    }
    Ok(orphans.len())
}

/// `startFileCleanup`: runs the cleanup every hour, one process at a time.
pub fn start_file_cleanup(pool: Pool, cfg: FilesConfig) {
    tokio::spawn(async move {
        let mut every = tokio::time::interval(std::time::Duration::from_secs(60 * 60));
        loop {
            every.tick().await;
            let run = crate::db::exclusive(&pool, crate::db::locks::FILE_CLEANUP, || async {
                let db = pool.get().await.map_err(|e| e.to_string())?;
                clean_up_files(&**db, &cfg, 24)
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

    #[test]
    fn paths_are_ids_only() {
        let disk = Disk(Path::new("/data/files"));
        let (space, id) = (Uuid::nil(), Uuid::max());
        assert_eq!(
            disk.path(space, id),
            Path::new(
                "/data/files/00000000-0000-0000-0000-000000000000/ffffffff-ffff-ffff-ffff-ffffffffffff"
            )
        );
        let partial = disk.partial(space, id);
        assert!(partial.starts_with("/data/files/00000000-0000-0000-0000-000000000000"));
        assert!(partial.to_string_lossy().ends_with(".partial"));
    }
}
