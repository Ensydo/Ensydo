//! `money.ts`, on `ensydo-kernel`'s `money`.

use wasm_bindgen::prelude::*;

/// `money.ts` `formatMoney`
#[wasm_bindgen(js_name = "money__formatMoney")]
#[must_use]
pub fn format_money(amount: f64, currency: &str, locale: &str) -> String {
    ensydo_kernel::money::format_money(amount, currency, locale)
}
