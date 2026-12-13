//! `history.ts`, on `ensydo-kernel`'s `history`: a task's and a list's log entries, and when a
//! chunk of them is pushed. `historyEvents` and `HistoryIndex` (reading the log back) aren't
//! ported.

use ensydo_kernel::history as h;
use ensydo_kernel::merge::Obj;
use serde_json::Value;
use wasm_bindgen::prelude::*;

use crate::convert::{int, json_in, json_out};

fn obj(value: &JsValue) -> Result<Option<Obj>, JsValue> {
    if value.is_null() || value.is_undefined() {
        return Ok(None);
    }
    match json_in(value)? {
        Value::Object(o) => Ok(Some(o)),
        _ => Err(js_sys::TypeError::new("not a payload").into()),
    }
}

fn payload(value: &JsValue) -> Result<Obj, JsValue> {
    obj(value)?.ok_or_else(|| js_sys::TypeError::new("not a payload").into())
}

fn entries(value: &JsValue) -> Result<Vec<Value>, JsValue> {
    match json_in(value)? {
        Value::Array(a) => Ok(a),
        _ => Err(js_sys::TypeError::new("not a list of entries").into()),
    }
}

fn out(entries: Vec<Value>) -> Result<JsValue, JsValue> {
    json_out(&Value::Array(entries))
}

/// `itemEntries`
#[wasm_bindgen(js_name = "history__itemEntries")]
pub fn item_entries(
    id: &str,
    before: &JsValue,
    after: &JsValue,
    at: f64,
) -> Result<JsValue, JsValue> {
    out(h::item_entries(
        id,
        obj(before)?.as_ref(),
        &payload(after)?,
        int(at)?,
    ))
}

/// `listEntries`
#[wasm_bindgen(js_name = "history__listEntries")]
pub fn list_entries(
    id: &str,
    before: &JsValue,
    after: &JsValue,
    at: f64,
) -> Result<JsValue, JsValue> {
    out(h::list_entries(
        id,
        obj(before)?.as_ref(),
        &payload(after)?,
        int(at)?,
    ))
}

/// `withVia`: without a `via`, the same array back.
#[wasm_bindgen(js_name = "history__withVia")]
pub fn with_via(list: JsValue, via: &JsValue) -> Result<JsValue, JsValue> {
    let Some(via) = via.as_string().filter(|v| !v.is_empty()) else {
        return Ok(list);
    };
    out(h::with_via(entries(&list)?, Some(&via)))
}

/// `appendEntries`
#[wasm_bindgen(js_name = "history__appendEntries")]
pub fn append_entries(list: &JsValue, add: &JsValue) -> Result<JsValue, JsValue> {
    out(h::append_entries(&entries(list)?, &entries(add)?))
}

/// `chunkRipe`: `holdMs` defaults to `HISTORY_HOLD_MS`.
#[wasm_bindgen(js_name = "history__chunkRipe")]
pub fn chunk_ripe(p: &JsValue, now: f64, hold_ms: Option<f64>) -> Result<bool, JsValue> {
    let hold = match hold_ms {
        Some(ms) => int(ms)?,
        None => h::HISTORY_HOLD_MS,
    };
    Ok(h::chunk_ripe(&payload(p)?, int(now)?, hold))
}

/// `chunkOpen`
#[wasm_bindgen(js_name = "history__chunkOpen")]
pub fn chunk_open(p: &JsValue) -> Result<bool, JsValue> {
    Ok(h::chunk_open(&payload(p)?))
}
