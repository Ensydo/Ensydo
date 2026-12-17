//! `order.ts` `ordersBetween`, on `ensydo-kernel`'s `order` (`orderBetween` is in `repo.rs`), and
//! `cmpText`, on its `js::cmp_text`.

#![expect(
    clippy::needless_pass_by_value,
    reason = "wasm-bindgen hands optional JS strings over as owned `Option<String>`"
)]

use std::cmp::Ordering;

use ensydo_kernel::js::cmp_text;
use ensydo_kernel::order;
use js_sys::Array;
use wasm_bindgen::prelude::*;

use crate::convert::plain;

/// `order.ts` `ordersBetween`. `n` is a JS number: as `generateNKeysBetween` counts it, 0 is no
/// keys and anything else at least one (one more per whole step above 1, so -1 is one key and 2.5
/// three). A fractional `n` between two keys isn't followed into the library's recursion.
#[wasm_bindgen(js_name = "order__ordersBetween")]
pub fn orders_between(
    before: Option<String>,
    after: Option<String>,
    n: f64,
) -> Result<Array, JsValue> {
    let count = if n == 0.0 {
        0
    } else {
        let more = (n - 1.0).ceil();
        // `more` is checked to be a small whole number first.
        #[expect(
            clippy::cast_possible_truncation,
            clippy::cast_sign_loss,
            reason = "checked"
        )]
        let more = if more > 0.0 && more <= f64::from(u32::MAX) {
            more as usize
        } else {
            0
        };
        more + 1
    };
    Ok(
        order::orders_between(before.as_deref(), after.as_deref(), count)
            .map_err(plain)?
            .into_iter()
            .map(JsValue::from)
            .collect(),
    )
}

/// `order.ts` `cmpText`: strings by UTF-16 code units, before anything that isn't one.
#[wasm_bindgen(js_name = "order__cmpText")]
#[must_use]
pub fn cmp_text_js(a: &JsValue, b: &JsValue) -> f64 {
    match cmp_text(a.as_string().as_deref(), b.as_string().as_deref()) {
        Ordering::Less => -1.0,
        Ordering::Equal => 0.0,
        Ordering::Greater => 1.0,
    }
}
