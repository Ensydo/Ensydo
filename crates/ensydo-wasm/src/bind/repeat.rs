//! `repeat.ts`, on `ensydo-kernel`'s `repeat`: rules go through JSON (key order kept), the host's
//! zone is JS's `Date`.

use ensydo_kernel::repeat::{self, RepeatError, Rule};
use ensydo_kernel::zone::Zone;
use serde_json::Value;
use wasm_bindgen::prelude::*;

use crate::convert::{get, json_in, json_out, object, plain};

/// The host's zone as the TS reads it: JS's `Date`, which follows the process's `TZ`.
pub struct JsZone;

impl Zone for JsZone {
    fn local_date(&self, ms: f64) -> String {
        // As `dates.ts` `localDate` writes it: the year as JS's `String()` (`NaN` too).
        let d = js_sys::Date::new(&JsValue::from(ms));
        let date = JsValue::from(d.clone());
        let part = |name: &str, add: f64| {
            let n = crate::convert::call(&date, name, &[])
                .ok()
                .and_then(|v| v.as_f64())
                .unwrap_or(f64::NAN)
                + add;
            ensydo_kernel::js::number_to_string(n)
        };
        let pad = |s: String| if s.len() < 2 { format!("0{s}") } else { s };
        format!(
            "{}-{}-{}",
            part("getFullYear", 0.0),
            pad(part("getMonth", 1.0)),
            pad(part("getDate", 0.0))
        )
    }

    fn local_ms(&self, date: &str, time: &str) -> f64 {
        js_sys::Date::new(&JsValue::from(format!("{date}T{time}"))).get_time()
    }

    fn local_time(&self, ms: f64) -> String {
        let d = js_sys::Date::new(&JsValue::from(ms));
        if d.get_time().is_nan() {
            return "NaN:NaN".into();
        }
        let pad = |n: f64| {
            let s = ensydo_kernel::js::number_to_string(n);
            if s.len() < 2 { format!("0{s}") } else { s }
        };
        format!(
            "{}:{}",
            pad(d.get_hours().into()),
            pad(d.get_minutes().into())
        )
    }
}

fn error(e: &RepeatError) -> JsValue {
    js_sys::RangeError::new(&e.to_string()).into()
}

/// A JS rule object.
fn rule_in(value: &JsValue) -> Result<Rule, JsValue> {
    match json_in(value)? {
        Value::Object(m) => Ok(m),
        _ => Err(plain("a repeat rule must be an object")),
    }
}

/// A rule, or `None` for `null`/`undefined` (and anything else falsy).
fn opt_rule_in(value: &JsValue) -> Result<Option<Rule>, JsValue> {
    if value.is_truthy() {
        rule_in(value).map(Some)
    } else {
        Ok(None)
    }
}

fn rule_out(rule: Rule) -> Result<JsValue, JsValue> {
    json_out(&Value::Object(rule))
}

/// `{ date, repeat }`, or `null`.
fn step_out(step: Option<(String, Rule)>) -> Result<JsValue, JsValue> {
    match step {
        None => Ok(JsValue::NULL),
        Some((date, rule)) => object(&[("date", date.into()), ("repeat", rule_out(rule)?)]),
    }
}

/// `repeat.ts` `monthEnd`
#[wasm_bindgen(js_name = "repeat__monthEnd")]
pub fn month_end(date: &str) -> Result<String, JsValue> {
    repeat::month_end(date).map_err(|e| error(&e))
}

/// `repeat.ts` `withLast`
#[wasm_bindgen(js_name = "repeat__withLast")]
pub fn with_last(rule: &JsValue, on: bool) -> Result<JsValue, JsValue> {
    rule_out(repeat::with_last(&rule_in(rule)?, on))
}

/// `repeat.ts` `anchored`
#[wasm_bindgen(js_name = "repeat__anchored")]
pub fn anchored(date: &str, rule: &JsValue) -> Result<JsValue, JsValue> {
    rule_out(repeat::anchored(date, &rule_in(rule)?).map_err(|e| error(&e))?)
}

/// `repeat.ts` `nextOccurrence`
#[wasm_bindgen(js_name = "repeat__nextOccurrence")]
pub fn next_occurrence(date: &str, rule: &JsValue) -> Result<String, JsValue> {
    repeat::next_occurrence(date, &rule_in(rule)?).map_err(|e| error(&e))
}

/// `repeat.ts` `nextDue`
#[wasm_bindgen(js_name = "repeat__nextDue")]
pub fn next_due(date: &str, rule: &JsValue, today: &str) -> Result<String, JsValue> {
    repeat::next_due(date, &rule_in(rule)?, today).map_err(|e| error(&e))
}

/// `repeat.ts` `advance`
#[wasm_bindgen(js_name = "repeat__advance")]
pub fn advance(date: &str, rule: &JsValue, today: &str) -> Result<JsValue, JsValue> {
    step_out(repeat::advance(date, &rule_in(rule)?, today).map_err(|e| error(&e))?)
}

/// `repeat.ts` `advancePast`: `now` is a `Date`.
#[wasm_bindgen(js_name = "repeat__advancePast")]
pub fn advance_past(due: &JsValue, rule: &JsValue, now: &js_sys::Date) -> Result<JsValue, JsValue> {
    let date = get(due, "date")?.as_string().unwrap_or_default();
    let time = get(due, "time")?.as_string();
    let step = repeat::advance_past(
        &date,
        time.as_deref(),
        &rule_in(rule)?,
        now.get_time(),
        &JsZone,
    )
    .map_err(|e| error(&e))?;
    step_out(step)
}

/// `repeat.ts` `joinRepeat`
#[wasm_bindgen(js_name = "repeat__joinRepeat")]
pub fn join_repeat(rule: &JsValue, end: &JsValue) -> Result<JsValue, JsValue> {
    let joined = repeat::join_repeat(opt_rule_in(rule)?.as_ref(), opt_rule_in(end)?.as_ref());
    joined.map_or(Ok(JsValue::NULL), rule_out)
}

/// `repeat.ts` `splitRepeat`: `{ repeat, repeatEnd }`.
#[wasm_bindgen(js_name = "repeat__splitRepeat")]
pub fn split_repeat(rule: &JsValue) -> Result<JsValue, JsValue> {
    let (r, end) = repeat::split_repeat(opt_rule_in(rule)?.as_ref());
    object(&[
        ("repeat", r.map_or(Ok(JsValue::NULL), rule_out)?),
        ("repeatEnd", end.map_or(Ok(JsValue::NULL), rule_out)?),
    ])
}
