//! `repo/shown.ts` on `ensydo-kernel`'s `repo::shown`.

use ensydo_kernel::repo::shown;
use wasm_bindgen::prelude::*;

use super::repo::obj_in;
use super::sync::{record_from_js, record_js};
use crate::convert::{get, json_out};

fn has(object: &JsValue, key: &str) -> Result<bool, JsValue> {
    js_sys::Reflect::has(object, &key.into())
}

fn kernel_error(e: impl std::fmt::Display) -> JsValue {
    js_sys::Error::new(&e.to_string()).into()
}

/// `changedId(change)`
#[wasm_bindgen(js_name = "repo_shown__changedId")]
pub fn changed_id(change: &JsValue) -> Result<JsValue, JsValue> {
    if has(change, "gone")? {
        get(change, "gone")
    } else if has(change, "record")? {
        get(&get(change, "record")?, "id")
    } else {
        get(change, "id")
    }
}

/// `withShownFields(rec, change, me)`: `rec` itself for a record without fields.
#[wasm_bindgen(js_name = "repo_shown__withShownFields")]
pub fn with_shown_fields(rec: &JsValue, change: &JsValue, me: &str) -> Result<JsValue, JsValue> {
    let record = record_from_js(rec)?;
    let Some(payload) = record
        .payload
        .as_ref()
        .filter(|p| shown::has_fields(Some(p)))
    else {
        return Ok(rec.clone());
    };
    let fields = get(change, "fields")?;
    let given = match fields.dyn_ref::<js_sys::Function>() {
        Some(f) => {
            let current = json_out(payload.get("fields").unwrap_or(&serde_json::Value::Null))?;
            f.call1(&JsValue::UNDEFINED, &current)?
        }
        None => fields,
    };
    let space = get(change, "spaceId")?.as_string();
    let out = shown::with_shown_fields(&record, &obj_in(&given)?, space.as_deref(), me)
        .map_err(kernel_error)?;
    record_js(&out)
}

/// `newRecord(ref, payload)`
#[wasm_bindgen(js_name = "repo_shown__newRecord")]
pub fn new_record(reference: &JsValue, payload: &JsValue) -> Result<JsValue, JsValue> {
    let text = |name: &str| -> Result<String, JsValue> {
        Ok(get(reference, name)?.as_string().unwrap_or_default())
    };
    let out = shown::new_record(
        &text("id")?,
        &text("spaceId")?,
        &text("keyId")?,
        &obj_in(payload)?,
    )
    .map_err(kernel_error)?;
    record_js(&out)
}

/// `sameShown(a, b)`
#[wasm_bindgen(js_name = "repo_shown__sameShown")]
pub fn same_shown(a: &JsValue, b: &JsValue) -> Result<bool, JsValue> {
    let read = |v: &JsValue| -> Result<_, JsValue> {
        if v.is_undefined() {
            Ok(None)
        } else {
            record_from_js(v).map(Some)
        }
    };
    Ok(shown::same_shown(read(a)?.as_ref(), read(b)?.as_ref()))
}
