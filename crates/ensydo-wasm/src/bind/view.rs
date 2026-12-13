//! `view.ts`, on `ensydo-kernel`'s `view`.

use serde_json::Value;
use wasm_bindgen::prelude::*;

use crate::convert::{json_in, json_out};

/// A JS `Record<string, Entry>` (or `undefined`).
fn entries(value: &JsValue) -> Result<Option<serde_json::Map<String, Value>>, JsValue> {
    if value.is_undefined() || value.is_null() {
        return Ok(None);
    }
    Ok(match json_in(value)? {
        Value::Object(m) => Some(m),
        _ => None,
    })
}

/// `view.ts` `attachmentsOf`
#[wasm_bindgen(js_name = "view__attachmentsOf")]
pub fn attachments_of(entries_: &JsValue) -> Result<JsValue, JsValue> {
    let out = ensydo_kernel::view::attachments_of(entries(entries_)?.as_ref());
    json_out(&Value::Array(out))
}

/// `view.ts` `checklistItems`
#[wasm_bindgen(js_name = "view__checklistItems")]
pub fn checklist_items(lines: &JsValue) -> Result<JsValue, JsValue> {
    let out = ensydo_kernel::view::checklist_items(entries(lines)?.as_ref());
    json_out(&Value::Array(out))
}
