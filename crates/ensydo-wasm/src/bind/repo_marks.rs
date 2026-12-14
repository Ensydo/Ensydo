//! `repo/marks.ts` on `ensydo-kernel`'s `repo::marks`.

use ensydo_kernel::repo::marks::{self, SpaceMark};
use serde_json::Value;
use wasm_bindgen::prelude::*;

use super::repo::{obj_in, on, run};
use super::repo_comments::{now_iso, opt_json};
use super::sync::SyncEngineJs;

/// `markRead(engine, itemId, at?)`
#[wasm_bindgen(js_name = "repo_marks__markRead")]
pub fn mark_read(
    engine: &SyncEngineJs,
    item_id: String,
    at: &JsValue,
) -> Result<js_sys::Promise, JsValue> {
    let at = if at.is_undefined() {
        now_iso()?
    } else {
        at.as_string().unwrap_or_default()
    };
    Ok(run(engine, |e| async move {
        marks::mark_read(&e, &item_id, &at).await.map_err(on(&e))?;
        Ok(JsValue::UNDEFINED)
    }))
}

fn spaces(
    engine: &SyncEngineJs,
    mark: SpaceMark,
    values: &JsValue,
) -> Result<js_sys::Promise, JsValue> {
    let values = obj_in(values)?;
    Ok(run(engine, |e| async move {
        marks::mark_spaces(&e, mark, &values)
            .await
            .map_err(on(&e))?;
        Ok(JsValue::UNDEFINED)
    }))
}

/// `markSeen(engine, marks)`
#[wasm_bindgen(js_name = "repo_marks__markSeen")]
pub fn mark_seen(engine: &SyncEngineJs, values: &JsValue) -> Result<js_sys::Promise, JsValue> {
    spaces(engine, SpaceMark::Seen, values)
}

/// `markLooked(engine, marks)`
#[wasm_bindgen(js_name = "repo_marks__markLooked")]
pub fn mark_looked(engine: &SyncEngineJs, values: &JsValue) -> Result<js_sys::Promise, JsValue> {
    spaces(engine, SpaceMark::Looked, values)
}

/// `registerDevice(engine, kind)`
#[wasm_bindgen(js_name = "repo_marks__registerDevice")]
pub fn register_device(engine: &SyncEngineJs, kind: String) -> js_sys::Promise {
    run(engine, |e| async move {
        let written = marks::register_device(&e, &kind).await.map_err(on(&e))?;
        Ok(written.into())
    })
}

/// `markReminderSeen(engine, itemId, at)`
#[wasm_bindgen(js_name = "repo_marks__markReminderSeen")]
pub fn mark_reminder_seen(engine: &SyncEngineJs, item_id: String, at: f64) -> js_sys::Promise {
    run(engine, |e| async move {
        marks::mark_reminder_seen(&e, &item_id, at)
            .await
            .map_err(on(&e))?;
        Ok(JsValue::UNDEFINED)
    })
}

/// `setFollow(engine, itemId, on)`
#[wasm_bindgen(js_name = "repo_marks__setFollow")]
pub fn set_follow(
    engine: &SyncEngineJs,
    item_id: String,
    value: &JsValue,
) -> Result<js_sys::Promise, JsValue> {
    let value = opt_json(value)?.unwrap_or(Value::Null);
    Ok(run(engine, |e| async move {
        marks::set_follow(&e, &item_id, &value)
            .await
            .map_err(on(&e))?;
        Ok(JsValue::UNDEFINED)
    }))
}

/// `setNotifyLevel(engine, listId, level)`
#[wasm_bindgen(js_name = "repo_marks__setNotifyLevel")]
pub fn set_notify_level(
    engine: &SyncEngineJs,
    list_id: String,
    level: &JsValue,
) -> Result<js_sys::Promise, JsValue> {
    let level = opt_json(level)?.unwrap_or(Value::Null);
    Ok(run(engine, |e| async move {
        marks::set_notify_level(&e, &list_id, &level)
            .await
            .map_err(on(&e))?;
        Ok(JsValue::UNDEFINED)
    }))
}
