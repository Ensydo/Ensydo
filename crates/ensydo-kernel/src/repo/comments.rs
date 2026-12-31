//! Port of the TS core's `repo/comments.ts`: comments on a task, with their files
//! ([`create_comment_with_files`]). Tests: `sync/engine.test.ts` and `attachments.test.ts` on the
//! shim.

use indexmap::IndexSet;
use serde_json::{Value, json};

use super::attachments::{file_entry, seal_and_put};
use super::gone::{find_item, id_here, item_here};
use super::items::CopyIds;
use super::write::{fresh, key_id_for, update_fields, update_fields_typed};
use super::{Result, fields_of, iso_string, parse_date, str_field, type_of};
use crate::ids::new_id;
use crate::merge::Obj;
use crate::moved::{MovedIds, copy_files};
use crate::sync::engine::{RecordRef, SyncEngine};
use crate::sync::shell::{Shell, ShellRandom};
use crate::sync::storage::{LocalRecord, StorageAdapter};
use crate::sync::transport::{Progress, Transport};
use ensydo_types::payload::PAYLOAD_SCHEMA;

/// `createComment`'s values without the files: `body`, `author`, and optionally `createdAt`
/// (the caller's now otherwise), `via`, `attachments` (files already uploaded) and `id`.
#[derive(Debug, Clone, Default)]
pub struct CommentValues {
    /// The text (`None`: left out, as JS drops an `undefined`).
    pub body: Option<Value>,
    /// Who wrote it (a personal space ID).
    pub author: Option<Value>,
    /// When; `None`: [`create_comment`]'s `now`.
    pub created_at: Option<String>,
    /// Came through an AI app (default: the engine's `via`).
    pub via: Option<Value>,
    /// Files already there (moving a task).
    pub attachments: Option<Obj>,
    /// The comment's ID, chosen ahead.
    pub id: Option<String>,
    /// Files the caller uploaded under the comment's ID (`id`) itself, streamed: their IDs and
    /// entries ([`file_entry`]), stamped with the comment like the files it uploads, before them.
    pub uploaded: Vec<(String, Obj)>,
    /// The list `uploaded` is stored for. If the task was moved to another one while the files went
    /// up, they're copied there, as the move does with the files it finds.
    pub uploaded_in: Option<String>,
}

/// A file of `createComment`'s `values.files`.
#[derive(Debug, Clone, Copy)]
pub struct CommentFile<'a> {
    /// Its name.
    pub name: &'a str,
    /// Its MIME type; empty: by the name's ending.
    pub kind: &'a str,
    /// The file.
    pub data: &'a [u8],
}

/// A file [`create_comment_uploading`] uploads: [`CommentFile`] without its contents.
#[derive(Debug, Clone, Copy)]
pub struct CommentEntry<'a> {
    /// Its name.
    pub name: &'a str,
    /// Its MIME type; empty: by the name's ending.
    pub kind: &'a str,
    /// Its size before encryption.
    pub size: u64,
}

/// `createComment` without files: comments a task. `now` is the ISO time `createdAt` defaults
/// to. Returns the comment's ID.
///
/// # Errors
/// `No item …`; the engine's.
pub async fn create_comment<St: StorageAdapter, T: Transport, Sh: Shell>(
    engine: &SyncEngine<St, T, Sh>,
    item_id: &str,
    values: CommentValues,
    now: &str,
) -> Result<String> {
    create_comment_with_files(engine, item_id, values, &[], None, now).await
}

/// `createComment`: comments a task. `files` are uploaded under the comment's ID first (needs a
/// connection), so nobody sees the comment without them, each with its own `addedAt` in the order
/// sent (`createdAt` plus its index in ms); `progress` hears how much of them all is up. Returns the
/// comment's ID: another than the chosen one when it had to follow its task to another list.
///
/// # Errors
/// `No item …`, `No file storage`; the uploads' and the engine's.
pub async fn create_comment_with_files<St: StorageAdapter, T: Transport, Sh: Shell>(
    engine: &SyncEngine<St, T, Sh>,
    item_id: &str,
    values: CommentValues,
    files: &[CommentFile<'_>],
    progress: Option<Progress>,
    now: &str,
) -> Result<String> {
    let entries: Vec<CommentEntry<'_>> = files
        .iter()
        .map(|f| CommentEntry {
            name: f.name,
            kind: f.kind,
            size: f.data.len() as u64,
        })
        .collect();
    let upload = async |i: usize, to: UploadTo<'_>, heard: Option<Progress>| {
        let data = files.get(i).map_or(&[][..], |f| f.data);
        seal_and_put(engine, to.space, to.id, to.item, data, heard).await
    };
    create_comment_uploading(engine, item_id, values, &entries, progress, now, upload).await
}

/// Where [`create_comment_uploading`]'s `upload` stores a file.
#[derive(Debug, Clone, Copy)]
pub struct UploadTo<'a> {
    /// The list.
    pub space: &'a str,
    /// The file's ID.
    pub id: &'a str,
    /// The comment's ID.
    pub item: &'a str,
}

/// [`create_comment_with_files`] around `upload`, which stores the file at that index of `files`,
/// encrypted, and returns its key: a shell that encrypts on another thread hands over what it
/// sealed there.
///
/// # Errors
/// `No item …`; `upload`'s and the engine's.
pub async fn create_comment_uploading<St: StorageAdapter, T: Transport, Sh: Shell>(
    engine: &SyncEngine<St, T, Sh>,
    item_id: &str,
    values: CommentValues,
    files: &[CommentEntry<'_>],
    progress: Option<Progress>,
    now: &str,
    upload: impl AsyncFn(usize, UploadTo<'_>, Option<Progress>) -> Result<String>,
) -> Result<String> {
    let mut item = item_here(engine, item_id).await?;
    let id = match values.id {
        Some(id) => id,
        None => new_id(&mut ShellRandom(&engine.shell)),
    };
    let created_at = values.created_at.unwrap_or_else(|| now.to_owned());
    // The files, by the list they went up to.
    let mut up: Vec<(String, Vec<String>)> = Vec::new();
    if let Some(from) = values.uploaded_in {
        up.push((
            from,
            values.uploaded.iter().map(|(id, _)| id.clone()).collect(),
        ));
    }
    let to = item.space_id.clone();
    let mut uploaded: Obj = values
        .uploaded
        .into_iter()
        .map(|(id, entry)| (id, Value::Object(entry)))
        .collect();
    #[expect(clippy::cast_precision_loss, reason = "file sizes stay below 2^53")]
    let total = files.iter().map(|f| f.size).sum::<u64>() as f64;
    let mut before = 0.0;
    let mut here = Vec::with_capacity(files.len());
    let created_ms = parse_date(&created_at);
    for (i, file) in files.iter().enumerate() {
        let file_id = new_id(&mut ShellRandom(&engine.shell));
        #[expect(clippy::cast_precision_loss, reason = "file sizes stay below 2^53")]
        let size = file.size as f64;
        let heard = progress.clone().map(|p| -> Progress {
            let all = if total == 0.0 { 1.0 } else { total };
            std::rc::Rc::new(move |done: f64| p((before + done * size) / all))
        });
        let place = UploadTo {
            space: &to,
            id: &file_id,
            item: &id,
        };
        let key = upload(i, place, heard).await?;
        before += size;
        // `i && Number.isFinite(ms) ? new Date(ms + i).toISOString() : createdAt`
        #[expect(clippy::cast_precision_loss, reason = "a few files")]
        let added_at = if i > 0 && created_ms.is_finite() {
            iso_string(created_ms + i as f64)?
        } else {
            created_at.clone()
        };
        let entry = file_entry(file.name, file.kind, file.size, &key, &added_at);
        here.push(file_id.clone());
        uploaded.insert(file_id, Value::Object(entry));
    }
    if !here.is_empty() {
        // That took a while: the task may have moved to another list meanwhile.
        item = item_here(engine, item_id).await?;
        up.push((to, here));
    }
    let item = follow_files(engine, item_id, item, &id, &up).await?;
    let t = engine.now();
    let mut attachments = values.attachments.unwrap_or_default();
    for (file_id, a) in uploaded {
        if let Value::Object(a) = a {
            attachments.insert(file_id, Value::Object(fresh(&a, &t, "attachments")));
        }
    }
    let mut fields = Obj::new();
    fields.insert("item".into(), json!(item.id));
    if let Some(body) = values.body {
        fields.insert("body".into(), body);
    }
    if let Some(author) = values.author {
        fields.insert("author".into(), author);
    }
    fields.insert("createdAt".into(), json!(created_at));
    fields.insert("attachments".into(), Value::Object(attachments));
    // `values.via ?? engine.via`, when truthy.
    let via = match values.via {
        Some(v) if !v.is_null() => Some(v),
        _ => engine.via.clone().map(Value::String),
    }
    .filter(|v| super::truthy(Some(v)));
    if let Some(via) = via {
        fields.insert("via".into(), via);
    }
    let payload = comment_payload(&fields, &t);
    let r = RecordRef {
        space_id: item.space_id.clone(),
        id: id.clone(),
        key_id: key_id_for(engine, &item.space_id).await?,
    };
    if !up.is_empty() {
        // Its task may be moving right now: noted first, so that a comment that misses the move
        // follows also when the app is closed before the look below.
        engine.look_at_moves(std::slice::from_ref(&item.id)).await?;
    }
    engine.write(&r, |_| Ok(payload.clone())).await?;
    // Moved in the moment before the write, the task didn't take it along: it follows now, under
    // the ID a move gives it. The comment is stored: nothing here may fail it, or it's sent twice.
    if !matches!(engine.storage.get(&item.id).await, Ok(Some(_))) {
        if let Err(e) = engine.look_at_moves(std::slice::from_ref(&item.id)).await {
            engine.shell.warn(&format!(
                "a comment's moved task isn't noted for a restart: {e}"
            ));
        }
        engine.rejoin_moved().await;
        if let Ok(Some(copy)) = moved_copy(engine, item_id, &id).await {
            return Ok(copy);
        }
    }
    Ok(id)
}

/// The ID of the comment's copy on its task (`item_id`), if that moved and has one.
async fn moved_copy<St: StorageAdapter, T: Transport, Sh: Shell>(
    engine: &SyncEngine<St, T, Sh>,
    item_id: &str,
    comment: &str,
) -> Result<Option<String>> {
    let Some(now) = find_item(engine, item_id).await? else {
        return Ok(None);
    };
    let copy = MovedIds(engine).copy_id(comment, &now.id).await?;
    Ok(engine.storage.get(&copy).await?.map(|_| copy))
}

/// Where `author`'s comment `id` is now: its own ID, or if it's gone because its task (`item_id`) was
/// moved, its copy's on the task there. A move gives that a new random ID and keeps who wrote it and
/// when (`created_at`), so it's found by those; of several written at the same moment (an import's)
/// it's the one that says `was`. `None`: nowhere, or can't tell which.
///
/// # Errors
/// The storage's.
pub async fn comment_here<St: StorageAdapter, T: Transport, Sh: Shell>(
    engine: &SyncEngine<St, T, Sh>,
    id: &str,
    item_id: &str,
    author: &str,
    created_at: &str,
    was: Option<&str>,
) -> Result<Option<String>> {
    if engine.storage.get(id).await?.is_some() {
        return Ok(Some(id.to_owned()));
    }
    let item = id_here(engine, item_id).await?;
    let mut same = comments_of(engine, &[item], None).await?;
    let says = |r: &LocalRecord, field: &str, value: &str| {
        r.payload
            .as_ref()
            .is_some_and(|p| str_field(fields_of(p), field) == Some(value))
    };
    same.retain(|r| says(r, "author", author) && says(r, "createdAt", created_at));
    if same.len() > 1 {
        same.retain(|r| was.is_some_and(|w| says(r, "body", w)));
    }
    Ok(match same.as_slice() {
        [one] => Some(one.id.clone()),
        _ => None,
    })
}

/// The task a comment is for, with the comment's files (`up`, by the list they went up to) copied to
/// the list it's in now, as a move does with those it finds.
///
/// # Errors
/// `No item …`; a file copy's, then nothing may be written.
async fn follow_files<St: StorageAdapter, T: Transport, Sh: Shell>(
    engine: &SyncEngine<St, T, Sh>,
    item_id: &str,
    mut item: LocalRecord,
    comment: &str,
    up: &[(String, Vec<String>)],
) -> Result<LocalRecord> {
    let mut there = String::new();
    // Looked up again after each copy: the task can move once more meanwhile.
    while item.space_id != there && up.iter().any(|(from, _)| *from != item.space_id) {
        for (from, files) in up.iter().filter(|(from, _)| *from != item.space_id) {
            copy_files(engine, from, &item.space_id, comment, files).await?;
        }
        there = item.space_id;
        item = item_here(engine, item_id).await?;
    }
    Ok(item)
}

/// `commentPayload`: a new comment's payload as `createComment` writes it, its values stamped
/// `t` (`attachments` `{}` when missing).
#[must_use]
pub fn comment_payload(values: &Obj, t: &str) -> Obj {
    let mut values = values.clone();
    if values.get("attachments").is_none_or(Value::is_null) {
        values.insert("attachments".into(), json!({}));
    }
    let mut p = Obj::new();
    p.insert("type".into(), json!("comment"));
    p.insert("schema".into(), json!(PAYLOAD_SCHEMA));
    p.extend(fresh(&values, t, "comment"));
    p
}

/// `editComment`: changes a comment's text, `edited_at` its ISO time. `was`: the text it was typed
/// over; what came into it since stays.
///
/// # Errors
/// `No comment …`; the engine's.
pub async fn edit_comment<St: StorageAdapter, T: Transport, Sh: Shell>(
    engine: &SyncEngine<St, T, Sh>,
    id: &str,
    body: Value,
    edited_at: Value,
    was: Option<&str>,
) -> Result<()> {
    let mut changes = Obj::new();
    changes.insert("body".into(), body);
    changes.insert("editedAt".into(), edited_at);
    match was {
        Some(was) => update_fields_typed(engine, "comment", id, "body", changes, was).await,
        None => update_fields(engine, "comment", id, changes).await,
    }
}

/// `deleteComment`: deletes a comment (restorable by setting `deletedAt` back to null).
///
/// # Errors
/// `No comment …`; the engine's.
pub async fn delete_comment<St: StorageAdapter, T: Transport, Sh: Shell>(
    engine: &SyncEngine<St, T, Sh>,
    id: &str,
    deleted_at: Value,
) -> Result<()> {
    let mut changes = Obj::new();
    changes.insert("deletedAt".into(), deleted_at);
    update_fields(engine, "comment", id, changes).await
}

/// `commentsOf`: the comments on the tasks `item_ids`, from `records` or else from storage
/// (`childrenOf`).
///
/// # Errors
/// Storage failures.
pub async fn comments_of<St: StorageAdapter, T: Transport, Sh: Shell>(
    engine: &SyncEngine<St, T, Sh>,
    item_ids: &[String],
    records: Option<&[LocalRecord]>,
) -> Result<Vec<LocalRecord>> {
    let ids: IndexSet<&str> = item_ids.iter().map(String::as_str).collect();
    let on = |r: &LocalRecord| {
        r.payload.as_ref().is_some_and(|p| {
            type_of(p) == "comment"
                && str_field(fields_of(p), "item").is_some_and(|i| ids.contains(i))
        })
    };
    Ok(match records {
        Some(r) => r.iter().filter(|r| on(r)).cloned().collect(),
        None => {
            let parents: Vec<String> = ids.iter().map(|s| (*s).to_owned()).collect();
            let mut pool = engine.storage.children_of(&parents).await?;
            pool.retain(|r| on(r));
            pool
        }
    })
}
