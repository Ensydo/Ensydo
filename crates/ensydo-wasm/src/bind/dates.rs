//! `dates.ts`, on `ensydo-kernel`'s `dates`: local dates in the host's zone (JS's `Date`).

use ensydo_kernel::dates;
use ensydo_kernel::zone::Zone;
use js_sys::Date;
use wasm_bindgen::prelude::*;

use super::repeat::JsZone;
use crate::convert::obj;

/// A `d = currentDate()` argument.
fn date_or_now(d: &JsValue) -> Date {
    if d.is_undefined() {
        Date::new(&JsValue::from(crate::host::now()))
    } else {
        Date::new(d)
    }
}

/// `dates.ts` `localDate`
#[wasm_bindgen(js_name = "dates__localDate")]
#[must_use]
pub fn local_date(d: &JsValue) -> String {
    JsZone.local_date(date_or_now(d).get_time())
}

/// `dates.ts` `addDays`
#[wasm_bindgen(js_name = "dates__addDays")]
#[must_use]
pub fn add_days(date: &str, days: f64) -> String {
    dates::add_days(date, days)
}

/// `dates.ts` `isOverdue`
#[wasm_bindgen(js_name = "dates__isOverdue")]
pub fn is_overdue(due: &JsValue, now: &JsValue) -> Result<bool, JsValue> {
    let now = date_or_now(now);
    let today = JsZone.local_date(now.get_time());
    let minutes = f64::from(now.get_hours()) * 60.0 + f64::from(now.get_minutes());
    Ok(dates::is_overdue(&obj(due)?, &today, minutes))
}

/// `dates.ts` `compareDue`
#[wasm_bindgen(js_name = "dates__compareDue")]
pub fn compare_due(a: &JsValue, b: &JsValue) -> Result<f64, JsValue> {
    let due = |v: &JsValue| -> Result<_, JsValue> { v.is_truthy().then(|| obj(v)).transpose() };
    let (a, b) = (due(a)?, due(b)?);
    Ok(match dates::compare_due(a.as_ref(), b.as_ref()) {
        std::cmp::Ordering::Less => -1.0,
        std::cmp::Ordering::Equal => 0.0,
        std::cmp::Ordering::Greater => 1.0,
    })
}
