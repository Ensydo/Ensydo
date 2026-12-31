//! `repo/comments.ts` on `ensydo-kernel`'s `repo::comments`.
//! A comment's files are uploaded through the engine's JS `files`.

use std::rc::Rc;

use ensydo_kernel::repo::comments::{self, CommentEntry, CommentValues, UploadTo};
use ensydo_kernel::repo::iso_string;
use ensydo_kernel::sync::engine::EngineError;
use ensydo_kernel::sync::transport::Progress;
use serde_json::Value;
use wasm_bindgen::prelude::*;

use super::contents::Contents;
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
    // `{ name, type, data | sealed }[]`
    let mut files: Vec<(String, String, Contents)> = Vec::new();
    let list = get(values, "files")?;
    if js_sys::Array::is_array(&list) {
        for f in js_sys::Array::from(&list).iter() {
            files.push((
                get(&f, "name")?.as_string().unwrap_or_default(),
                get(&f, "type")?.as_string().unwrap_or_default(),
                Contents::of(&f)?,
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
        let entries: Vec<CommentEntry<'_>> = files
            .iter()
            .map(|(name, kind, contents)| CommentEntry {
                name,
                kind,
                size: contents.size(),
            })
            .collect();
        let upload = async |i: usize, to: UploadTo<'_>, heard: Option<Progress>| match files.get(i)
        {
            Some((_, _, c)) => c.upload(&e, to.space, to.id, to.item, heard).await,
            None => Err(EngineError::Other("No such file".into())),
        };
        let id = comments::create_comment_uploading(
            &e, &item_id, values, &entries, progress, &now, upload,
        )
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

/// A field's new value: `undefined` (TS: remove the field) throws, as `changes_in` does.
pub(crate) fn defined(value: &JsValue, name: &str) -> Result<Value, JsValue> {
    opt_json(value)?.ok_or_else(|| {
        plain(format!(
            "changes.{name} is undefined: removing a field isn't ported (crates/ensydo-wasm)"
        ))
    })
}
