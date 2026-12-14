//! `calendar-hash.ts`, on `ensydo-kernel`'s `calendar::content_hash`.

use ensydo_kernel::calendar;
use wasm_bindgen::prelude::*;

use crate::convert::settled;

/// `calendarContentHash`
#[wasm_bindgen(js_name = "calendar_hash__calendarContentHash")]
pub fn calendar_content_hash(body: &str) -> js_sys::Promise {
    settled(Ok(calendar::content_hash(body).into()))
}
