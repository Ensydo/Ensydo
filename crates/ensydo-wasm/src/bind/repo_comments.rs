//! `repo/comments.ts` on `ensydo-kernel`'s `repo::comments`.
//! A comment's files are uploaded through the engine's JS `files`.

use std::rc::Rc;

use ensydo_kernel::repo::comments::{self, CommentAt, CommentChange, CommentFile, CommentValues};
use ensydo_kernel::repo::iso_string;
use ensydo_kernel::sync::engine::EngineError;
use ensydo_kernel::sync::transport::Progress;
use serde_json::Value;
use wasm_bindgen::prelude::*;

use super::repo::{obj_in, obj_out, on, run};
use super::sync::SyncEngineJs;
use crate::convert::{get, json_in, plain};

/// A value as JSON, `None` for `undefined`.
pub(crate) fn opt_json(value: &JsValue) -> Result<Option<Value>, JsValue> {
    if value.is_undefined() {
        Ok(None)
    } else {
        json_in(value).map(Some)
    }
}

/// `currentDate().toISOString()`
pub(crate) fn now_iso() -> Result<String, JsValue> {
    iso_string(crate::host::now()).map_err(|e| js_sys::RangeError::new(&e.to_string()).into())
}

/// `createComment(engine, itemId, values)`
#[wasm_bindgen(js_name = "repo_comments__createComment")]
pub fn create_comment(
    engine: &SyncEngineJs,
    item_id: String,
    values: &JsValue,
) -> Result<js_sys::Promise, JsValue> {
    // `{ name, type, data }[]`
    let mut files: Vec<(String, String, Vec<u8>)> = Vec::new();
    let list = get(values, "files")?;
    if js_sys::Array::is_array(&list) {
        for f in js_sys::Array::from(&list).iter() {
            let data = get(&f, "data")?
                .dyn_into::<js_sys::Uint8Array>()
                .map_err(|_| plain("file.data must be a Uint8Array"))?
                .to_vec();
            files.push((
                get(&f, "name")?.as_string().unwrap_or_default(),
                get(&f, "type")?.as_string().unwrap_or_default(),
                data,
            ));
        }
    }
    let heard = get(values, "onProgress")?
        .dyn_into::<js_sys::Function>()
        .ok();
    let attachments = get(values, "attachments")?;
    let values = CommentValues {
        body: opt_json(&get(values, "body")?)?,
        author: opt_json(&get(values, "author")?)?,
        created_at: get(values, "createdAt")?.as_string(),
        via: opt_json(&get(values, "via")?)?,
        attachments: if attachments.is_object() {
            Some(obj_in(&attachments)?)
        } else {
            None
        },
        id: get(values, "id")?.as_string(),
        uploaded: Vec::new(),
        uploaded_in: None,
    };
    let now = now_iso()?;
    Ok(run(engine, |e| async move {
        let progress = heard.map(|f| -> Progress {
            Rc::new(move |fraction: f64| {
                // The transport calls it; what it throws doesn't stop the upload.
                let _ = f.call1(&JsValue::UNDEFINED, &fraction.into());
            })
        });
        let files: Vec<CommentFile<'_>> = files
            .iter()
            .map(|(name, kind, data)| CommentFile { name, kind, data })
            .collect();
        let id = comments::create_comment_with_files(&e, &item_id, values, &files, progress, &now)
            .await
            .map_err(on(&e))?;
        Ok(id.into())
    }))
}

/// `commentPayload(values, t)`
#[wasm_bindgen(js_name = "repo_comments__commentPayload")]
pub fn comment_payload(values: &JsValue, t: &str) -> Result<JsValue, JsValue> {
    obj_out(comments::comment_payload(&obj_in(values)?, t))
}

/// `editComment(engine, id, body, editedAt?, was?)`
#[wasm_bindgen(js_name = "repo_comments__editComment")]
pub fn edit_comment(
    engine: &SyncEngineJs,
    id: String,
    body: &JsValue,
    edited_at: &JsValue,
    was: Option<String>,
) -> Result<js_sys::Promise, JsValue> {
    let body = defined(body, "body")?;
    let edited_at = match opt_json(edited_at)? {
        Some(v) => v,
        None => Value::String(now_iso()?),
    };
    Ok(run(engine, |e| async move {
        comments::edit_comment(&e, &id, body, edited_at, was.as_deref())
            .await
            .map_err(on(&e))?;
        Ok(JsValue::UNDEFINED)
    }))
}

/// `deleteComment(engine, id, deletedAt)`
#[wasm_bindgen(js_name = "repo_comments__deleteComment")]
pub fn delete_comment(
    engine: &SyncEngineJs,
    id: String,
    deleted_at: &JsValue,
) -> Result<js_sys::Promise, JsValue> {
    let deleted_at = defined(deleted_at, "deletedAt")?;
    Ok(run(engine, |e| async move {
        comments::delete_comment(&e, &id, deleted_at)
            .await
            .map_err(on(&e))?;
        Ok(JsValue::UNDEFINED)
    }))
}

/// `{ id, task?, createdAt?, body? }`: a comment as it was shown.
struct Shown {
    id: String,
    on: Option<(String, String)>,
    says: Option<String>,
}

impl Shown {
    fn new(comment: &JsValue) -> Result<Self, JsValue> {
        let text = |key: &str| get(comment, key).map(|v| v.as_string());
        Ok(Self {
            id: text("id")?.ok_or_else(|| plain("comment.id must be a string"))?,
            on: text("task")?.zip(text("createdAt")?),
            says: text("body")?,
        })
    }

    fn at(&self) -> CommentAt<'_> {
        CommentAt {
            id: &self.id,
            on: self.on.as_ref().map(|(t, c)| (t.as_str(), c.as_str())),
            says: self.says.as_deref(),
        }
    }

    /// A change that found no comment of the user's own is an error to the web's screens.
    fn found(&self, change: &CommentChange) -> Result<JsValue, EngineError> {
        if *change == CommentChange::NotHere {
            return Err(EngineError::Other(format!("No comment {}", self.id)));
        }
        Ok(JsValue::UNDEFINED)
    }
}

/// `saveCommentEdit(engine, comment, typed, was?, editedAt?)`
#[wasm_bindgen(js_name = "repo_comments__saveCommentEdit")]
pub fn save_comment_edit(
    engine: &SyncEngineJs,
    comment: &JsValue,
    typed: String,
    was: Option<String>,
    edited_at: Option<String>,
) -> Result<js_sys::Promise, JsValue> {
    let shown = Shown::new(comment)?;
    let at = match edited_at {
        Some(at) => at,
        None => now_iso()?,
    };
    Ok(run(engine, |e| async move {
        let done = comments::save_comment_edit(&e, shown.at(), &typed, was.as_deref(), &at).await;
        done.and_then(|c| shown.found(&c)).map_err(on(&e))
    }))
}

/// `setCommentGone(engine, comment, deletedAt)`
#[wasm_bindgen(js_name = "repo_comments__setCommentGone")]
pub fn set_comment_gone(
    engine: &SyncEngineJs,
    comment: &JsValue,
    deleted_at: &JsValue,
) -> Result<js_sys::Promise, JsValue> {
    let shown = Shown::new(comment)?;
    let deleted_at = defined(deleted_at, "deletedAt")?;
    Ok(run(engine, |e| async move {
        let done = comments::set_comment_gone(&e, shown.at(), deleted_at.as_str()).await;
        done.and_then(|c| shown.found(&c)).map_err(on(&e))
    }))
}

/// A field's new value: `undefined` (TS: remove the field) throws, as `changes_in` does.
pub(crate) fn defined(value: &JsValue, name: &str) -> Result<Value, JsValue> {
    opt_json(value)?.ok_or_else(|| {
        plain(format!(
            "changes.{name} is undefined: removing a field isn't ported (crates/ensydo-wasm)"
        ))
    })
}
