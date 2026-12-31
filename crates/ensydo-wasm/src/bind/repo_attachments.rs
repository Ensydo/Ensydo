//! `repo/attachments.ts`, on `ensydo-kernel`'s `repo::attachments`. The engine argument is the
//! WASM engine (`bind/sync.rs`), whose `files` is the JS `FileTransport`; what it or a JS
//! callback (`onProgress`, `read`) throws reaches the caller as the same value. `now` defaults to
//! the host's clock, as `currentTime()` does.

use std::collections::BTreeMap;
use std::future::Future;
use std::rc::Rc;

use ensydo_kernel::repo::attachments::{self as at, AttachmentRef, NewEntry};
use ensydo_kernel::sync::engine::EngineError;
use ensydo_kernel::sync::transport::{FileRef, Progress};
use wasm_bindgen::prelude::*;

use ensydo_kernel::sync::storage::LocalRecord;

use super::contents::Contents;
use super::sync::{Engine, SyncEngineJs, carry, error_of};
use crate::convert::{bytes, get, object, plain, resolve};

/// `LocalRecord[]` from JS: `undefined` throws, as TS iterating it does.
fn records_from_js(v: &JsValue) -> Result<Vec<LocalRecord>, JsValue> {
    super::sync::records_from_js(v)?
        .ok_or_else(|| js_sys::TypeError::new("records is not iterable").into())
}

/// A Promise of a call on the engine: its value as JS, its error as TS's.
fn run<F, Fut>(engine: &SyncEngineJs, f: F) -> js_sys::Promise
where
    F: FnOnce(Rc<Engine>) -> Fut,
    Fut: Future<Output = Result<JsValue, (Rc<Engine>, EngineError)>> + 'static,
{
    let fut = f(engine.engine());
    super::sync::with_history(engine.engine(), async move {
        fut.await.map_err(|(e, err)| error_of(&e, err))
    })
}

/// Pairs an engine error with its engine, for [`run`].
fn on(e: &Rc<Engine>) -> impl Fn(EngineError) -> (Rc<Engine>, EngineError) + '_ {
    move |err| (e.clone(), err)
}

/// A time in ms, the host's clock when it's left out.
fn time_ms(value: &JsValue) -> f64 {
    if value.is_undefined() {
        crate::host::now()
    } else if value.is_null() {
        0.0
    } else {
        value.as_f64().unwrap_or(f64::NAN)
    }
}

fn num(n: u32) -> JsValue {
    JsValue::from(f64::from(n))
}

fn file_ref_js(f: &FileRef) -> Result<JsValue, JsValue> {
    object(&[
        ("space", f.space.as_str().into()),
        ("id", f.id.as_str().into()),
    ])
}

fn refs_out(refs: &[AttachmentRef]) -> Result<JsValue, JsValue> {
    let out = js_sys::Array::new();
    for r in refs {
        out.push(&object(&[
            ("space", r.space.as_str().into()),
            ("id", r.id.as_str().into()),
            ("item", r.item.as_str().into()),
            ("size", r.size.into()),
        ])?);
    }
    Ok(out.into())
}

fn refs_in(value: &JsValue) -> Result<Vec<AttachmentRef>, JsValue> {
    if !js_sys::Array::is_array(value) {
        return Err(js_sys::TypeError::new("refs must be an array").into());
    }
    js_sys::Array::from(value)
        .iter()
        .map(|r| {
            let text = |name: &str| -> Result<String, JsValue> {
                Ok(get(&r, name)?.as_string().unwrap_or_default())
            };
            Ok(AttachmentRef {
                space: text("space")?,
                id: text("id")?,
                item: text("item")?,
                size: get(&r, "size")?.as_f64().unwrap_or(0.0),
            })
        })
        .collect()
}

/// `addAttachment(engine, itemId, { name, type, data | sealed, addedAt?, replaces?, onProgress? },
/// now)`
#[wasm_bindgen(js_name = "repo_attachments__addAttachment")]
pub fn add_attachment(
    engine: &SyncEngineJs,
    item_id: String,
    file: &JsValue,
    now: &JsValue,
) -> Result<js_sys::Promise, JsValue> {
    let name = get(file, "name")?.as_string().unwrap_or_default();
    let kind = get(file, "type")?.as_string().unwrap_or_default();
    let contents = Contents::of(file)?;
    let added_at = get(file, "addedAt")?.as_string();
    let replaces: Vec<String> = match get(file, "replaces")?.dyn_into::<js_sys::Array>() {
        Ok(ids) => ids.iter().filter_map(|id| id.as_string()).collect(),
        Err(_) => Vec::new(),
    };
    let heard = get(file, "onProgress")?.dyn_into::<js_sys::Function>().ok();
    let now = time_ms(now);
    Ok(run(engine, |e| async move {
        let progress = heard.map(|f| -> Progress {
            Rc::new(move |fraction: f64| {
                // What the app's callback throws doesn't stop the upload (it's the transport's to call).
                let _ = f.call1(&JsValue::UNDEFINED, &fraction.into());
            })
        });
        let file = NewEntry {
            name: &name,
            kind: &kind,
            size: contents.size(),
            added_at,
            replaces: &replaces,
        };
        let upload = async |space: &str, id: &str, item: &str| {
            contents.upload(&e, space, id, item, progress).await
        };
        let id = at::add_uploaded(&e, &item_id, file, now, upload)
            .await
            .map_err(on(&e))?;
        Ok(id.into())
    }))
}

/// `setAttachmentDeleted(engine, itemId, id, deletedAt, now)`
#[wasm_bindgen(js_name = "repo_attachments__setAttachmentDeleted")]
pub fn set_attachment_deleted(
    engine: &SyncEngineJs,
    item_id: String,
    id: String,
    deleted_at: Option<String>,
    now: &JsValue,
) -> js_sys::Promise {
    let now = time_ms(now);
    run(engine, |e| async move {
        at::set_attachment_deleted(&e, &item_id, &id, deleted_at.as_deref(), now)
            .await
            .map_err(on(&e))?;
        Ok(JsValue::UNDEFINED)
    })
}

/// `tidyText`
#[wasm_bindgen(js_name = "repo_attachments__tidyText")]
#[must_use]
pub fn tidy_text(text: &str) -> String {
    at::tidy_text(text)
}

/// `clipText(text, bytes)`: nothing for `bytes <= 0`.
#[wasm_bindgen(js_name = "repo_attachments__clipText")]
#[must_use]
pub fn clip_text(text: &str, bytes: f64) -> String {
    if bytes.is_nan() || bytes <= 0.0 {
        return String::new();
    }
    #[expect(
        clippy::cast_possible_truncation,
        clippy::cast_sign_loss,
        reason = "positive, floored, and saturating past usize::MAX"
    )]
    let bytes = bytes.floor() as usize;
    at::clip_text(text, bytes).to_owned()
}

/// `setAttachmentText(engine, recordId, id, text, textV = ATTACHMENT_TEXT_VERSION, now)`
#[wasm_bindgen(js_name = "repo_attachments__setAttachmentText")]
pub fn set_attachment_text(
    engine: &SyncEngineJs,
    record_id: String,
    id: String,
    text: String,
    text_v: Option<f64>,
    now: &JsValue,
) -> js_sys::Promise {
    let text_v = text_v.unwrap_or(f64::from(at::ATTACHMENT_TEXT_VERSION));
    let now = time_ms(now);
    run(engine, |e| async move {
        let kept = at::set_attachment_text(&e, &record_id, &id, &text, text_v, now)
            .await
            .map_err(on(&e))?;
        Ok(kept.into())
    })
}

/// `readAttachment(engine, spaceId, id, key)`
#[wasm_bindgen(js_name = "repo_attachments__readAttachment")]
pub fn read_attachment(
    engine: &SyncEngineJs,
    space_id: String,
    id: String,
    key: String,
) -> js_sys::Promise {
    run(engine, |e| async move {
        let data = at::read_attachment(&e, &space_id, &id, &key)
            .await
            .map_err(on(&e))?;
        Ok(bytes(&data))
    })
}

/// `attachmentRefs(records)`
#[wasm_bindgen(js_name = "repo_attachments__attachmentRefs")]
pub fn attachment_refs(records: &JsValue) -> Result<JsValue, JsValue> {
    refs_out(&at::attachment_refs(&records_from_js(records)?))
}

/// `removedFileRefs(records, roles, now)`: `roles` a `Map` of space ID to role.
#[wasm_bindgen(js_name = "repo_attachments__removedFileRefs")]
pub fn removed_file_refs(
    records: &JsValue,
    roles: &js_sys::Map,
    now: &JsValue,
) -> Result<JsValue, JsValue> {
    let records = records_from_js(records)?;
    let mut by_space = BTreeMap::new();
    roles.for_each(&mut |role, space| {
        if let (Some(space), Some(role)) = (space.as_string(), role.as_string()) {
            by_space.insert(space, role);
        }
    });
    let refs = at::removed_file_refs(&records, &by_space, time_ms(now))
        .map_err(|e| plain(e.to_string()))?;
    let out = js_sys::Array::new();
    for f in &refs {
        out.push(&file_ref_js(f)?);
    }
    Ok(out.into())
}

/// `deleteRemovedFiles(engine, now)`
#[wasm_bindgen(js_name = "repo_attachments__deleteRemovedFiles")]
pub fn delete_removed_files(engine: &SyncEngineJs, now: &JsValue) -> js_sys::Promise {
    let now = time_ms(now);
    run(engine, |e| async move {
        let n = at::delete_removed_files(&e, now).await.map_err(on(&e))?;
        Ok(num(n))
    })
}

/// `missingFiles(engine, of?)`
#[wasm_bindgen(js_name = "repo_attachments__missingFiles")]
pub fn missing_files(engine: &SyncEngineJs, of: &JsValue) -> Result<js_sys::Promise, JsValue> {
    let of = if of.is_undefined() || of.is_null() {
        None
    } else {
        Some(refs_in(of)?)
    };
    Ok(run(engine, |e| async move {
        let refs = at::missing_files(&e, of).await.map_err(on(&e))?;
        refs_out(&refs).map_err(|t| (e.clone(), carry(&e, t)))
    }))
}

/// `restoreFiles(engine, read)`: `{ uploaded, failed }`, or `null` when there was nothing to do.
#[wasm_bindgen(js_name = "repo_attachments__restoreFiles")]
pub fn restore_files(engine: &SyncEngineJs, read: js_sys::Function) -> js_sys::Promise {
    run(engine, |e| async move {
        let read = async |id: &str| -> Result<Option<Vec<u8>>, EngineError> {
            let answer = match read.call1(&JsValue::UNDEFINED, &id.into()) {
                Ok(p) => resolve(p).await,
                Err(thrown) => Err(thrown),
            }
            .map_err(|thrown| carry(&e, thrown))?;
            // `if (!data) return`
            Ok(answer
                .dyn_into::<js_sys::Uint8Array>()
                .ok()
                .map(|b| b.to_vec()))
        };
        let done = at::restore_files(&e, read).await.map_err(on(&e))?;
        match done {
            None => Ok(JsValue::NULL),
            Some(r) => object(&[("uploaded", num(r.uploaded)), ("failed", num(r.failed))])
                .map_err(|t| (e.clone(), carry(&e, t))),
        }
    })
}
