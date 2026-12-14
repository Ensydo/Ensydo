//! `own-edits.ts`, on `ensydo-kernel`'s `own_edits`.

use ensydo_kernel::own_edits::{self, OWN_EDIT_LIVE_MS};
use serde_json::Value;
use wasm_bindgen::prelude::*;

use super::activity::received_in;
use crate::convert::{call, json_in, json_out};

/// `own-edits.ts` `ownEditsFrom`: `devices` is a `Map` of the user's device IDs; `now` is the
/// host's clock when not given.
#[wasm_bindgen(js_name = "own_edits__ownEditsFrom")]
pub fn own_edits_from(
    received: &JsValue,
    devices: &JsValue,
    here: &str,
    now: Option<f64>,
    live_ms: Option<f64>,
    since: Option<f64>,
) -> Result<JsValue, JsValue> {
    let out = own_edits::own_edits_from(
        &received_in(received)?,
        |d| {
            call(devices, "has", &[&d.into()])
                .ok()
                .is_some_and(|v| v.is_truthy())
        },
        here,
        now.unwrap_or_else(crate::host::now),
        live_ms.unwrap_or(OWN_EDIT_LIVE_MS),
        since.unwrap_or(0.0),
    );
    json_out(&Value::Array(out))
}

/// `own-edits.ts` `foldOwnEdits`
#[wasm_bindgen(js_name = "own_edits__foldOwnEdits")]
pub fn fold_own_edits(edits: &JsValue) -> Result<JsValue, JsValue> {
    let edits = match json_in(edits)? {
        Value::Array(a) => a,
        _ => Vec::new(),
    };
    json_out(&Value::Array(own_edits::fold_own_edits(&edits)))
}
