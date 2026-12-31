//! `repo/attachments.ts`: a task's attachments. Encrypted files ([`crate::files`]), their
//! entries on items and comments, their text for search, and the sweeps that delete the files of
//! removed ones and upload again the ones the server lost. Tested by `attachments.test.ts` and
//! `repo/duplicate-files.test.ts` on the WASM shim.

use crate::sorted::CollectSorted as _;
use std::collections::BTreeMap;

use indexmap::{IndexMap, IndexSet};
use serde_json::{Map, Value, json};

use super::gone::{item_here, went};
use super::write::{PRUNED, update_entries, update_entries_once};
use super::{Result, fail, fields_of, iso_string, parse_date, truthy, type_of};
use crate::file_types::type_by_name;
use crate::files::{decrypt_file, encrypt_file};
use crate::hlc::parse_hlc;
use crate::ids::new_id;
use crate::merge::Obj;
use crate::moved::copy_files;
use crate::quickadd::text::{is_space, trim, trim_end};
use crate::sync::engine::{EngineError, FILE_WAIT_MS, FileCheck, SyncEngine};
use crate::sync::shell::{Shell, ShellRandom};
use crate::sync::storage::{LocalRecord, StorageAdapter};
use crate::sync::transport::{
    FileRef, FileTransport, Progress, Transport, TransportError, transient,
};
use crate::view::attachments_of;

/// `ATTACHMENT_TEXT_VERSION`: what the current way of reading files' text tries (schema.ts
/// `textV`): 1 their own text, 2 OCR.
pub const ATTACHMENT_TEXT_VERSION: u32 = 1;
/// `ATTACHMENT_TEXT_FILE`: the most text kept per file, in UTF-8 bytes.
pub const ATTACHMENT_TEXT_FILE: usize = 24 * 1024;
/// `ATTACHMENT_TEXT_RECORD`: the most text kept per record (all its files together), in UTF-8
/// bytes: the whole record is encrypted and pushed again on every edit.
pub const ATTACHMENT_TEXT_RECORD: usize = 128 * 1024;

/// `REMOVED_GRACE_MS`: how long an attachment has been removed before the sweep deletes its file
/// (past any Undo).
const REMOVED_GRACE_MS: f64 = 60.0 * 60.0 * 1000.0;
/// `MISSING_BATCH`: files asked about at a time (the server's limit).
const MISSING_BATCH: usize = 500;

/// A file `addAttachment` attaches.
pub struct NewFile<'a> {
    /// Its name.
    pub name: &'a str,
    /// Its MIME type; empty: by the name's ending.
    pub kind: &'a str,
    /// The file.
    pub data: &'a [u8],
    /// When it was picked (several picked together keep their order); else `now`.
    pub added_at: Option<String>,
    /// The attachments it takes the place of (an edited picture's original, a drawing's versions
    /// before): marked removed in the same write, so nobody sees both, or neither.
    pub replaces: &'a [String],
    /// How much of it is uploaded (0 to 1), where the transport can tell.
    pub progress: Option<Progress>,
}

/// `attachmentRefs`' entries: a file, its record and its size (bytes before encryption).
#[derive(Debug, Clone, PartialEq)]
pub struct AttachmentRef {
    /// Its space.
    pub space: String,
    /// The file's ID.
    pub id: String,
    /// Its record (item or comment).
    pub item: String,
    /// Its size, as a JS number.
    pub size: f64,
}

impl AttachmentRef {
    fn file(&self) -> FileRef {
        FileRef {
            space: self.space.clone(),
            id: self.id.clone(),
        }
    }
}

fn is_item_or_comment(p: &Obj) -> bool {
    matches!(type_of(p), "item" | "comment")
}

/// `s.slice(0, n)` in UTF-16 code units; a surrogate pair cut in half is left out (Rust strings
/// can't hold half of one).
pub(crate) fn slice_u16(s: &str, n: usize) -> &str {
    let mut units = 0;
    for (at, c) in s.char_indices() {
        units += c.len_utf16();
        if units > n {
            return s.get(..at).unwrap_or(s);
        }
    }
    s
}

/// A new attachment entry's values (`addAttachment`'s and `createComment`'s): the name and the
/// MIME type cut to 255 UTF-16 units, the type by the name's ending when `kind` is empty.
#[must_use]
pub fn file_entry(name: &str, kind: &str, size: u64, key: &str, added_at: &str) -> Obj {
    let kind = if kind.is_empty() {
        type_by_name(name)
    } else {
        kind
    };
    let mut entry = Obj::new();
    entry.insert("name".into(), json!(slice_u16(name, 255)));
    entry.insert("type".into(), json!(slice_u16(kind, 255)));
    entry.insert("size".into(), json!(size));
    entry.insert("key".into(), json!(key));
    entry.insert("addedAt".into(), json!(added_at));
    entry.insert("deletedAt".into(), Value::Null);
    entry
}

/// Encrypts `data` with a new key and uploads it as the file `id` of the record `item` in `space`.
/// Returns the key (base64).
///
/// # Errors
/// `No file storage`; the upload's.
pub async fn seal_and_put<St: StorageAdapter, T: Transport, Sh: Shell>(
    engine: &SyncEngine<St, T, Sh>,
    space: &str,
    id: &str,
    item: &str,
    data: &[u8],
    progress: Option<Progress>,
) -> Result<String> {
    let sealed =
        encrypt_file(data, &mut ShellRandom(&engine.shell)).map_err(|e| fail(e.to_string()))?;
    engine
        .files()?
        .put(space, id, item, &sealed.data, progress)
        .await?;
    Ok(sealed.key)
}

/// `addAttachment`: attaches a file to an item or a comment (`item_id`: either). Encrypts,
/// uploads (needs a connection), then records it. Returns its ID.
///
/// # Errors
/// `No item <id>`, `No file storage`; the upload's and the engine's.
pub async fn add_attachment<St: StorageAdapter, T: Transport, Sh: Shell>(
    engine: &SyncEngine<St, T, Sh>,
    item_id: &str,
    file: NewFile<'_>,
    now: f64,
) -> Result<String> {
    let NewFile {
        name,
        kind,
        data,
        added_at,
        replaces,
        progress,
    } = file;
    let entry = NewEntry {
        name,
        kind,
        size: data.len() as u64,
        added_at,
        replaces,
    };
    let upload = async |space: &str, id: &str, item: &str| {
        seal_and_put(engine, space, id, item, data, progress).await
    };
    add_uploaded(engine, item_id, entry, now, upload).await
}

/// A file [`add_uploaded`] attaches: [`NewFile`] without its contents.
pub struct NewEntry<'a> {
    /// Its name.
    pub name: &'a str,
    /// Its MIME type; empty: by the name's ending.
    pub kind: &'a str,
    /// Its size before encryption.
    pub size: u64,
    /// When it was picked; else `now`.
    pub added_at: Option<String>,
    /// The attachments it takes the place of.
    pub replaces: &'a [String],
}

/// [`add_attachment`] around `upload`, which stores the file, encrypted, under the space, file ID
/// and record ID it's given, and returns the file's key: a shell that encrypts on another thread
/// hands over what it sealed there. The entry is written once `upload` is done.
///
/// # Errors
/// `No item <id>`; `upload`'s and the engine's.
pub async fn add_uploaded<St: StorageAdapter, T: Transport, Sh: Shell>(
    engine: &SyncEngine<St, T, Sh>,
    item_id: &str,
    file: NewEntry<'_>,
    now: f64,
    upload: impl AsyncFnOnce(&str, &str, &str) -> Result<String>,
) -> Result<String> {
    let record = engine.storage.get(item_id).await?;
    let record = match record.filter(|r| r.payload.as_ref().is_some_and(is_item_or_comment)) {
        Some(record) => record,
        None => item_here(engine, item_id).await?,
    };
    let item_id = record.id.as_str();
    let id = new_id(&mut ShellRandom(&engine.shell));
    let key = upload(&record.space_id, &id, item_id).await?;
    record_attachment(
        engine,
        &record.space_id,
        item_id,
        &id,
        file.name,
        file.kind,
        file.size,
        &key,
        file.added_at,
        file.replaces,
        now,
    )
    .await?;
    Ok(id)
}

/// The record write of `addAttachment`: the entry for the uploaded file `id` (its `size` in
/// plaintext bytes and its `key`) on the item or comment `item_id`. [`add_attachment`] calls it
/// after its upload; a shell that streams the file up in chunks calls it once the file is stored.
/// `space`: the list it was stored for. If the task was moved to another one while the file went
/// up, the file is copied there, as the move does with the files it finds. The attachments it
/// `replaces` are marked removed in the same write, as [`set_attachment_deleted`] does; one the
/// item doesn't have is skipped.
///
/// # Errors
/// `No item <id>`; the engine's; a file copy's other than a 404.
#[expect(
    clippy::too_many_arguments,
    reason = "addAttachment's own values, one per entry field"
)]
pub async fn record_attachment<St: StorageAdapter, T: Transport, Sh: Shell>(
    engine: &SyncEngine<St, T, Sh>,
    space: &str,
    item_id: &str,
    id: &str,
    name: &str,
    kind: &str,
    size: u64,
    key: &str,
    added_at: Option<String>,
    replaces: &[String],
    now: f64,
) -> Result<()> {
    let id_of = id.to_owned();
    let added_at = match added_at {
        Some(at) => at,
        None => iso_string(now)?,
    };
    let entry = file_entry(name, kind, size, key, &added_at);
    let mut removed = Obj::new();
    removed.insert("deletedAt".into(), json!(iso_string(now)?));
    let mut looks = 0;
    loop {
        let record = engine.storage.get(item_id).await?;
        let here = match record.filter(|r| r.payload.as_ref().is_some_and(is_item_or_comment)) {
            Some(record) => record,
            None => {
                let here = item_here(engine, item_id).await?;
                copy_files(engine, space, &here.space_id, &here.id, [&id_of]).await?;
                here
            }
        };
        let has = |old: &&String| {
            let attachments = here.payload.as_ref().map(fields_of);
            let attachments = attachments.and_then(|f| f.get("attachments"));
            attachments.is_some_and(|a| a.get(old.as_str()).is_some())
        };
        let mut changes = IndexMap::from([(id_of.clone(), entry.clone())]);
        for old in replaces.iter().filter(has) {
            changes.insert(old.clone(), removed.clone());
        }
        // Written only where it was just found: where the task went meanwhile, its file has to go
        // first.
        let done = update_entries_once(
            engine,
            item_id,
            here,
            "attachments",
            &changes,
            &|change| change.contains_key("key").then(|| change.clone()),
            &mut |_| Ok(Obj::new()),
            now,
        )
        .await;
        if !went(&done, &mut looks) {
            return done;
        }
    }
}

/// `setAttachmentDeleted`: removes an attachment (`deleted_at`) or restores it (`None`). Only the
/// entry changes: deleting the file is up to the caller, and [`delete_removed_files`] deletes what
/// that missed.
///
/// # Errors
/// `No item <id>`, `No attachments entry <id>`; the engine's.
pub async fn set_attachment_deleted<St: StorageAdapter, T: Transport, Sh: Shell>(
    engine: &SyncEngine<St, T, Sh>,
    item_id: &str,
    id: &str,
    deleted_at: Option<&str>,
    now: f64,
) -> Result<()> {
    let mut change = Obj::new();
    change.insert(
        "deletedAt".into(),
        deleted_at.map_or(Value::Null, Value::from),
    );
    let changes = IndexMap::from([(id.to_owned(), change)]);
    update_entries(engine, item_id, "attachments", &changes, &|_| None, now).await
}

/// `tidyText`: one space for runs of spaces, at most one empty line, no blanks at the ends.
#[must_use]
pub fn tidy_text(text: &str) -> String {
    // `\r\n?` → `\n`, then `[^\S\n]+` → ` `.
    let mut spaced = String::with_capacity(text.len());
    let mut chars = text.chars().peekable();
    while let Some(c) = chars.next() {
        if c == '\r' {
            chars.next_if_eq(&'\n');
            spaced.push('\n');
        } else if c != '\n' && is_space(c) {
            while chars
                .next_if(|&n| n != '\n' && n != '\r' && is_space(n))
                .is_some()
            {}
            spaced.push(' ');
        } else {
            spaced.push(c);
        }
    }
    // ` ?\n ?` → `\n`: a space before or after a line break goes.
    let mut lines = String::with_capacity(spaced.len());
    let mut chars = spaced.chars().peekable();
    while let Some(c) = chars.next() {
        if c == ' ' && chars.peek() == Some(&'\n') {
            continue;
        }
        lines.push(c);
        if c == '\n' {
            chars.next_if_eq(&' ');
        }
    }
    // `\n{3,}` → `\n\n`.
    let mut out = String::with_capacity(lines.len());
    let mut breaks = 0;
    for c in lines.chars() {
        breaks = if c == '\n' { breaks + 1 } else { 0 };
        if breaks <= 2 {
            out.push(c);
        }
    }
    trim(&out).to_owned()
}

/// `clipText`: the start of `text` that fits in `bytes` UTF-8 bytes, cut between characters.
#[must_use]
pub fn clip_text(text: &str, bytes: usize) -> &str {
    if bytes >= text.len() {
        return text;
    }
    let mut end = bytes;
    while end > 0 && !text.is_char_boundary(end) {
        end -= 1;
    }
    text.get(..end).unwrap_or_default()
}

/// `setAttachmentText`: records an attachment's text (`''`: none found) and what was tried
/// (`text_v`), so search finds what's in the file. Tidied and capped: a file's text to
/// [`ATTACHMENT_TEXT_FILE`], and to what's left of [`ATTACHMENT_TEXT_RECORD`] after the record's
/// other files. Returns the text kept.
///
/// # Errors
/// `No item <id>`, `No attachment <id>`; the engine's.
pub async fn set_attachment_text<St: StorageAdapter, T: Transport, Sh: Shell>(
    engine: &SyncEngine<St, T, Sh>,
    record_id: &str,
    id: &str,
    text: &str,
    text_v: f64,
    now: f64,
) -> Result<String> {
    let record = engine.storage.get(record_id).await?;
    let Some(p) = record.and_then(|r| r.payload).filter(is_item_or_comment) else {
        return Err(fail(format!("No item {record_id}")));
    };
    let entries = match fields_of(&p).get("attachments") {
        Some(Value::Object(e)) => e.clone(),
        _ => Map::new(),
    };
    if !truthy(entries.get(id)) {
        return Err(fail(format!("No attachment {id}")));
    }
    let others: usize = entries
        .iter()
        .filter(|(other, a)| other.as_str() != id && !truthy(entry_fields(a).get("deletedAt")))
        .map(|(_, a)| match entry_fields(a).get("text") {
            Some(Value::String(t)) => t.len(),
            _ => 0,
        })
        .sum();
    let room = ATTACHMENT_TEXT_FILE.min(ATTACHMENT_TEXT_RECORD.saturating_sub(others));
    let tidy = tidy_text(text);
    let kept = trim_end(clip_text(&tidy, room)).to_owned();
    let mut change = Obj::new();
    change.insert("text".into(), Value::from(kept.as_str()));
    change.insert("textV".into(), crate::js::num_value(text_v));
    let changes = IndexMap::from([(id.to_owned(), change)]);
    update_entries(engine, record_id, "attachments", &changes, &|_| None, now).await?;
    Ok(kept)
}

/// An entry's `fields` (an empty object for anything else).
fn entry_fields(entry: &Value) -> &Obj {
    static EMPTY: std::sync::OnceLock<Obj> = std::sync::OnceLock::new();
    match entry.get("fields") {
        Some(Value::Object(f)) => f,
        _ => EMPTY.get_or_init(Obj::new),
    }
}

/// `readAttachment`: downloads and decrypts an attachment.
///
/// # Errors
/// `No file storage`, the download's, and `decryptFile`'s (as plain errors).
pub async fn read_attachment<St: StorageAdapter, T: Transport, Sh: Shell>(
    engine: &SyncEngine<St, T, Sh>,
    space_id: &str,
    id: &str,
    key: &str,
) -> Result<Vec<u8>> {
    let data = engine.files()?.get(space_id, id).await?;
    decrypt_file(&data, key).map_err(|e| fail(e.to_string()))
}

/// `attachmentRefs`: the files of every task and comment here that isn't removed.
#[must_use]
pub fn attachment_refs(records: &[LocalRecord]) -> Vec<AttachmentRef> {
    let mut refs = Vec::new();
    for r in records {
        let Some(p) = r.payload.as_ref().filter(|p| is_item_or_comment(p)) else {
            continue;
        };
        let entries = match fields_of(p).get("attachments") {
            Some(Value::Object(e)) => Some(e),
            _ => None,
        };
        for a in attachments_of(entries) {
            // `a.size || 0`
            let size = a.get("size").and_then(Value::as_f64).unwrap_or(0.0);
            refs.push(AttachmentRef {
                space: r.space_id.clone(),
                id: a.get("id").and_then(Value::as_str).unwrap_or("").to_owned(),
                item: r.id.clone(),
                size: if size.is_nan() { 0.0 } else { size },
            });
        }
    }
    refs
}

/// `removedBefore`: removed before `cutoff` by both its `deletedAt` and its stamp's clock, so a
/// device whose clock runs late can't make a removal look old while its Undo is still open.
fn removed_before(entry: &Value, deleted_at: &str, cutoff: f64) -> Result<bool> {
    let stamp = entry
        .get("ts")
        .and_then(|ts| ts.get("deletedAt"))
        .filter(|v| !v.is_null())
        .or_else(|| entry.get("t"))
        .and_then(Value::as_str)
        .unwrap_or("");
    if parse_date(deleted_at) >= cutoff || parse_date(deleted_at).is_nan() {
        return Ok(false);
    }
    let wall = parse_hlc(stamp).map_err(|e| fail(e.to_string()))?.wall;
    #[expect(clippy::cast_precision_loss, reason = "HLC walls are ms, below 2^53")]
    Ok((wall as f64) < cutoff)
}

/// `removedFileRefs`: the files of removed attachments (removed more than an hour ago, or a
/// tombstone) in lists this user may delete files of (`roles`: `owner` or `editor`), unless the
/// same file is attached and not removed elsewhere here.
///
/// # Errors
/// A stamp that isn't an HLC (`parseHlc` throws).
pub fn removed_file_refs(
    records: &[LocalRecord],
    roles: &BTreeMap<String, String>,
    now: f64,
) -> Result<Vec<FileRef>> {
    let cutoff = now - REMOVED_GRACE_MS;
    let live: IndexSet<(String, String)> = attachment_refs(records)
        .into_iter()
        .map(|r| (r.space, r.id))
        .collect();
    let mut out: IndexMap<(String, String), FileRef> = IndexMap::new();
    for r in records {
        let Some(p) = r.payload.as_ref().filter(|p| is_item_or_comment(p)) else {
            continue;
        };
        if !matches!(
            roles.get(&r.space_id).map(String::as_str),
            Some("owner" | "editor")
        ) {
            continue;
        }
        let Some(Value::Object(entries)) = fields_of(p).get("attachments") else {
            continue;
        };
        for (id, entry) in entries {
            let deleted_at = match entry_fields(entry).get("deletedAt") {
                Some(Value::String(d)) if !d.is_empty() => d,
                _ => continue,
            };
            if deleted_at != PRUNED && !removed_before(entry, deleted_at, cutoff)? {
                continue;
            }
            let key = (r.space_id.clone(), id.clone());
            if !live.contains(&key) {
                out.insert(
                    key,
                    FileRef {
                        space: r.space_id.clone(),
                        id: id.clone(),
                    },
                );
            }
        }
    }
    Ok(out.into_values().collect())
}

fn keys(files: &[FileRef]) -> IndexSet<(String, String)> {
    files
        .iter()
        .map(|f| (f.space.clone(), f.id.clone()))
        .collect()
}

/// `deleteRemovedFiles`: deletes the files of removed attachments that are still on the server
/// ([`removed_file_refs`], asked with the server's `missing`). Without `missing` (an older
/// server), nothing. Returns how many were deleted; a refused delete is tried again next time.
///
/// # Errors
/// When the server can't be asked, `No file storage`; storage's.
pub async fn delete_removed_files<St: StorageAdapter, T: Transport, Sh: Shell>(
    engine: &SyncEngine<St, T, Sh>,
    now: f64,
) -> Result<u32> {
    let files = engine.files()?;
    // As TS: no `missing`, nothing read and nothing deleted.
    if !files.has_missing() {
        return Ok(0);
    }
    let mut roles: BTreeMap<String, String> = engine
        .spaces()
        .await?
        .into_iter()
        .filter_map(|s| {
            let role = serde_json::to_value(s.role).ok()?;
            Some((s.id, role.as_str()?.to_owned()))
        })
        .collect_map();
    roles.insert(engine.personal_space().to_owned(), "owner".to_owned());
    // Every record, not a view's: a file still attached to any of them must stay.
    // The records with files are all it takes to tell; they were read over a while, though.
    let refs = removed_file_refs(&engine.storage.trashed_or_filed().await?, &roles, now)?;
    let mut there: Vec<FileRef> = Vec::new();
    for batch in refs.chunks(MISSING_BATCH) {
        // `has_missing` said yes; a `None` here still means there is none.
        let Some(gone) = files.missing(batch).await else {
            return Ok(0);
        };
        let gone = keys(&gone?);
        there.extend(
            batch
                .iter()
                .filter(|f| !gone.contains(&(f.space.clone(), f.id.clone())))
                .cloned(),
        );
    }
    // Rarely any (a delete that was missed): so look at every record as it is now before a file
    // goes, as one attached again meanwhile must stay.
    if there.is_empty() {
        return Ok(0);
    }
    let now_removed = keys(&removed_file_refs(
        &engine.storage.all().await?,
        &roles,
        now,
    )?);
    let mut deleted = 0;
    for f in &there {
        if !now_removed.contains(&(f.space.clone(), f.id.clone())) {
            continue;
        }
        match files.delete(&f.space, &f.id).await {
            Ok(()) => deleted += 1,
            // Refused or failed: the next run asks again.
            Err(TransportError::Http { .. }) => {}
            Err(e) => return Err(e.into()),
        }
    }
    Ok(deleted)
}

/// `missingFiles`: the files of the records here ([`attachment_refs`]; `of`: only these) the
/// server has no record of, in lists the user may add files to. Without the server's `missing`,
/// every file counts as missing.
///
/// # Errors
/// When the server can't be asked, `No file storage`; storage's.
pub async fn missing_files<St: StorageAdapter, T: Transport, Sh: Shell>(
    engine: &SyncEngine<St, T, Sh>,
    of: Option<Vec<AttachmentRef>>,
) -> Result<Vec<AttachmentRef>> {
    let refs = match of {
        Some(refs) => refs,
        None => attachment_refs(&engine.storage.all().await?),
    };
    let mut out = Vec::new();
    for batch in refs.chunks(MISSING_BATCH) {
        let asked: Vec<FileRef> = batch.iter().map(AttachmentRef::file).collect();
        let missing = match engine.files()?.missing(&asked).await {
            Some(answer) => keys(&answer?),
            None => keys(&asked),
        };
        out.extend(
            batch
                .iter()
                .filter(|r| missing.contains(&(r.space.clone(), r.id.clone())))
                .cloned(),
        );
    }
    Ok(out)
}

/// `restoreFiles`' answer: files uploaded, and files the server refused or failed to store.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Default)]
pub struct Restored {
    /// Uploaded again.
    pub uploaded: u32,
    /// Refused (no longer allowed, over the quota) or failed.
    pub failed: u32,
}

/// What [`restore_files`] keeps between uploads.
struct Round {
    out: Restored,
    /// Files a 5xx kept from the server: asked about again with the next call.
    again: IndexSet<String>,
    /// The server said the list doesn't sync now (402): nothing more goes up this round.
    paused: bool,
}

/// One file's upload in `restoreFiles`: `None` when this device has no copy of it, else the
/// server's answer to the `put`.
pub type Sent = Option<std::result::Result<(), TransportError>>;

async fn upload(
    put: &impl AsyncFn(&AttachmentRef) -> Result<Sent>,
    round: &mut Round,
    r: &AttachmentRef,
) -> Result<()> {
    if round.paused {
        round.again.insert(r.id.clone());
        return Ok(());
    }
    let Some(sent) = put(r).await? else {
        return Ok(());
    };
    match sent {
        Ok(()) => round.out.uploaded += 1,
        // 409: another device was first.
        Err(TransportError::Http { status: 409, .. }) => {}
        Err(TransportError::Http { status: 402, .. }) => {
            round.paused = true;
            round.again.insert(r.id.clone());
        }
        Err(e @ TransportError::Http { .. }) => {
            round.out.failed += 1;
            if transient(&e) {
                round.again.insert(r.id.clone());
            }
        }
        Err(e) => return Err(EngineError::Transport(e)),
    }
    Ok(())
}

/// `restoreFiles`: uploads again the attachments the server may have lost and `read` has (this
/// device's encrypted copies): after a restart (a restored database), every file the server has
/// no record of, then clears the engine's mark; and after a push of records that waited
/// (`filesToCheck`), their files. `None` when there was nothing to do. A refusal is final, a 5xx,
/// 408 or 429 keeps the mark or the file's entry, and a 402 stops the round and keeps everything to do.
///
/// # Errors
/// When the server can't be reached (the mark and the list stay); what `read` throws.
pub async fn restore_files<St: StorageAdapter, T: Transport, Sh: Shell>(
    engine: &SyncEngine<St, T, Sh>,
    read: impl AsyncFn(&str) -> Result<Option<Vec<u8>>>,
) -> Result<Option<Restored>> {
    restore_files_with(engine, async |r: &AttachmentRef| {
        let Some(data) = read(&r.id).await? else {
            return Ok(None);
        };
        Ok(Some(
            engine
                .files()?
                .put(&r.space, &r.id, &r.item, &data, None)
                .await,
        ))
    })
    .await
}

/// [`restore_files`] with the upload of one file left to `put` (`restoreFiles`' `upload`
/// without its `read` and `put`): a shell that streams files from disk sends each one itself.
///
/// # Errors
/// As [`restore_files`]; what `put` returns as an error.
pub async fn restore_files_with<St: StorageAdapter, T: Transport, Sh: Shell>(
    engine: &SyncEngine<St, T, Sh>,
    put: impl AsyncFn(&AttachmentRef) -> Result<Sent>,
) -> Result<Option<Restored>> {
    let restart = engine.files_after_restart().await?;
    let checks = engine.files_to_check().await?;
    if !restart && checks.is_empty() {
        return Ok(None);
    }
    let refs = attachment_refs(&engine.storage.all().await?);
    // A move puts its files on the list before it writes their record: those stay on it.
    let waits = |c: &FileCheck| {
        c.since
            .is_some_and(|at| at.abs_diff(engine.wall()) < FILE_WAIT_MS)
            && !refs
                .iter()
                .any(|r| r.id == c.file.id && r.space == c.file.space)
    };
    let done: Vec<FileRef> = checks
        .iter()
        .filter(|c| !waits(c))
        .map(|c| c.file.clone())
        .collect();
    let mut round = Round {
        out: Restored::default(),
        again: IndexSet::new(),
        paused: false,
    };
    if restart {
        for r in missing_files(engine, Some(refs.clone())).await? {
            upload(&put, &mut round, &r).await?;
        }
        if round.again.is_empty() {
            engine.files_restored().await?;
        }
    }
    // After a restart every missing file went up just now, these too.
    if !restart {
        // Where the files are now: a record removed or moved since takes its files along.
        let of = refs
            .iter()
            .filter(|r| done.iter().any(|f| f.id == r.id))
            .cloned()
            .collect();
        for r in missing_files(engine, Some(of)).await? {
            upload(&put, &mut round, &r).await?;
        }
    }
    let done: Vec<FileRef> = done
        .into_iter()
        .filter(|f| !round.again.contains(&f.id))
        .collect();
    if !done.is_empty() {
        engine.files_checked(&done).await?;
    }
    Ok(Some(round.out))
}

#[cfg(test)]
mod tests {
    use super::*;

    /// What `tidyText`'s regexes give in JS (node).
    #[test]
    fn tidies_as_the_regexes_do() {
        for (text, want) in [
            ("a \n \n\n\n b", "a\n\nb"),
            ("\r\r\nx\t\u{a0} y\u{2028}z", "x y z"),
            ("  \n a  \n\n  b \n", "a\n\nb"),
            ("x \n\n \n y", "x\n\ny"),
            ("\u{feff}a\u{3000}b\n\n\n", "a b"),
        ] {
            assert_eq!(tidy_text(text), want, "{text:?}");
        }
    }

    #[test]
    fn clips_between_characters() {
        assert_eq!(clip_text("aé😀", 0), "");
        assert_eq!(clip_text("aé😀", 2), "a");
        assert_eq!(clip_text("aé😀", 3), "aé");
        assert_eq!(clip_text("aé😀", 6), "aé");
        assert_eq!(clip_text("aé😀", 7), "aé😀");
        assert_eq!(slice_u16("a😀b", 2), "a");
        assert_eq!(slice_u16("a😀b", 3), "a😀");
        assert_eq!(slice_u16("ab", 255), "ab");
    }
}
