//! Port of `packages/core/src/repo/comments.ts`: comments on a task. Uploading a comment's
//! files (`values.files`) isn't ported: that needs the file crypto (`files.ts`). Tests:
//! `sync/engine.test.ts` on the shim.

use indexmap::IndexSet;
use serde_json::{Value, json};

use super::write::{fresh, key_id_for, update_fields};
use super::{Result, fail, fields_of, str_field, type_of};
use crate::ids::new_id;
use crate::merge::Obj;
use crate::sync::engine::{RecordRef, SyncEngine};
use crate::sync::shell::{Shell, ShellRandom};
use crate::sync::storage::{LocalRecord, StorageAdapter};
use crate::sync::transport::Transport;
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
    let item = engine
        .storage
        .get(item_id)
        .await?
        .filter(|r| r.payload.as_ref().is_some_and(|p| type_of(p) == "item"))
        .ok_or_else(|| fail(format!("No item {item_id}")))?;
    let id = match values.id {
        Some(id) => id,
        None => new_id(&mut ShellRandom(&engine.shell)),
    };
    let created_at = values.created_at.unwrap_or_else(|| now.to_owned());
    let t = engine.now();
    let mut fields = Obj::new();
    fields.insert("item".into(), json!(item_id));
    if let Some(body) = values.body {
        fields.insert("body".into(), body);
    }
    if let Some(author) = values.author {
        fields.insert("author".into(), author);
    }
    fields.insert("createdAt".into(), json!(created_at));
    fields.insert(
        "attachments".into(),
        Value::Object(values.attachments.unwrap_or_default()),
    );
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
    engine.write(&r, |_| Ok(payload.clone())).await?;
    Ok(id)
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

/// `editComment`: changes a comment's text, `edited_at` its ISO time.
///
/// # Errors
/// `No comment …`; the engine's.
pub async fn edit_comment<St: StorageAdapter, T: Transport, Sh: Shell>(
    engine: &SyncEngine<St, T, Sh>,
    id: &str,
    body: Value,
    edited_at: Value,
) -> Result<()> {
    let mut changes = Obj::new();
    changes.insert("body".into(), body);
    changes.insert("editedAt".into(), edited_at);
    update_fields(engine, "comment", id, changes).await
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
