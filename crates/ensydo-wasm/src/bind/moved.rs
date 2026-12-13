//! `repo/moved.ts`, on `ensydo-kernel`'s `moved`: the pure parts the sync engine uses
//! (`changedSince`, `rescuedIds`). The rest (`rejoinMoved`, `mergeIntoMoved`, `movedIds`,
//! `moveComment`) works on the repo and isn't ported.

use ensydo_kernel::moved;
use ensydo_kernel::sync::engine::Rescued;
use serde_json::Value;
use wasm_bindgen::prelude::*;

use crate::convert::{json_in, json_out, object, plain};

fn obj(value: &JsValue) -> Result<Option<ensydo_kernel::merge::Obj>, JsValue> {
    if value.is_null() || value.is_undefined() {
        return Ok(None);
    }
    match json_in(value)? {
        Value::Object(o) => Ok(Some(o)),
        _ => Err(js_sys::TypeError::new("not a payload").into()),
    }
}

/// `changedSince`: `{ payload, synced }` or `null`.
#[wasm_bindgen(js_name = "repo_moved__changedSince")]
pub fn changed_since(
    next: &JsValue,
    copied: &JsValue,
    synced: &JsValue,
) -> Result<JsValue, JsValue> {
    let (Some(next), Some(copied)) = (obj(next)?, obj(copied)?) else {
        return Err(js_sys::TypeError::new("not a payload").into());
    };
    match moved::changed_since(&next, &copied, obj(synced)?.as_ref()).map_err(plain)? {
        Some(c) => object(&[
            ("payload", json_out(&Value::Object(c.payload))?),
            ("synced", json_out(&Value::Object(c.synced))?),
        ]),
        None => Ok(JsValue::NULL),
    }
}

/// `rescuedIds`
#[wasm_bindgen(js_name = "repo_moved__rescuedIds")]
pub fn rescued_ids(kept: &JsValue) -> Result<JsValue, JsValue> {
    let kept: Vec<Rescued> = serde_json::from_value(json_in(kept)?).map_err(plain)?;
    crate::convert::to_js(&moved::rescued_ids(&kept))
}
