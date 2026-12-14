//! `evening.ts`, on `ensydo-kernel`'s `evening`.

use ensydo_kernel::evening;
use wasm_bindgen::prelude::*;

use crate::convert::{json_in, json_out};

/// `evening.ts` `isEvening`
#[wasm_bindgen(js_name = "evening__isEvening")]
pub fn is_evening(t: &JsValue, today: &str) -> Result<bool, JsValue> {
    Ok(evening::is_evening(&json_in(t)?, today))
}

/// `evening.ts` `splitEvening`: the same objects, in `{ day, evening }`, each in its order.
#[wasm_bindgen(js_name = "evening__splitEvening")]
pub fn split_evening(tasks: &js_sys::Array, today: &str) -> Result<JsValue, JsValue> {
    let day = js_sys::Array::new();
    let evening_part = js_sys::Array::new();
    for task in tasks.iter() {
        if evening::is_evening(&json_in(&task)?, today) {
            evening_part.push(&task);
        } else {
            day.push(&task);
        }
    }
    crate::convert::object(&[("day", day.into()), ("evening", evening_part.into())])
}

/// `evening.ts` `eveningCleared`
#[wasm_bindgen(js_name = "evening__eveningCleared")]
pub fn evening_cleared(task: &JsValue, changes: &JsValue) -> Result<JsValue, JsValue> {
    json_out(&evening::evening_cleared(
        &json_in(task)?,
        &json_in(changes)?,
    ))
}
