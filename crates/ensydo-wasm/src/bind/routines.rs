//! `routines.ts`, on `ensydo-kernel`'s `routines` (a habit's routine from its fields).

use serde_json::Value;
use wasm_bindgen::prelude::*;

use crate::convert::{json_in, json_out};

/// `routines.ts` `routineOf`
#[wasm_bindgen(js_name = "routines__routineOf")]
pub fn routine_of(fields: &JsValue, stamps: &JsValue) -> Result<JsValue, JsValue> {
    let Value::Object(f) = json_in(fields)? else {
        return Err(js_sys::TypeError::new("fields must be an object").into());
    };
    let stamps = if stamps.is_undefined() || stamps.is_null() {
        None
    } else {
        json_in(stamps)?.as_object().cloned()
    };
    json_out(&Value::Object(ensydo_kernel::routines::routine_of(
        &f,
        stamps.as_ref(),
    )))
}

/// `routines.ts` `oftenOfGoal`
#[wasm_bindgen(js_name = "routines__oftenOfGoal")]
pub fn often_of_goal(goal: &JsValue) -> Result<JsValue, JsValue> {
    json_out(&ensydo_kernel::routines::often_of_goal(Some(&json_in(
        goal,
    )?)))
}

/// `routines.ts` `defaultStep`
#[wasm_bindgen(js_name = "routines__defaultStep")]
#[must_use]
pub fn default_step(unit: &str) -> u32 {
    ensydo_kernel::routines::default_step(unit)
}
