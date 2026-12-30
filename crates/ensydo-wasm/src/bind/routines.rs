//! `routines.ts`, on `ensydo-kernel`'s `routines`: routines, tracks and habits go through JSON.

use ensydo_kernel::habits::{HabitDays, HabitError, days_from_json};
use ensydo_kernel::js::{num_value, to_number};
use ensydo_kernel::routine_place::{self, Spot};
use ensydo_kernel::routines::{self, Credit, DateRange, Kind, Often, Period, Routine, Track};
use indexmap::IndexMap;
use serde_json::Value;
use wasm_bindgen::prelude::*;

use crate::convert::{int, json_in, json_out};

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
    json_out(&Value::Object(routines::routine_of(&f, stamps.as_ref())))
}

/// `routines.ts` `defaultStep`
#[wasm_bindgen(js_name = "routines__defaultStep")]
#[must_use]
pub fn default_step(unit: &str) -> u32 {
    routines::default_step(unit)
}

fn error(e: &HabitError) -> JsValue {
    js_sys::RangeError::new(&e.to_string()).into()
}

/// A `RoutineTrack` (a resolved habit's `data`).
fn track(t: &JsValue) -> Result<Track, JsValue> {
    Ok(Track::from_json(&json_in(t)?))
}

/// A week start (`0 | 1`), 1 when not given.
fn week_start(start: Option<f64>) -> Result<i64, JsValue> {
    start.map_or(Ok(1), int)
}

/// An optional date (`undefined`, `null` and `''` count as none, as the TS's `!before`).
fn opt_date(v: Option<String>) -> Option<String> {
    v.filter(|s| !s.is_empty())
}

/// A string or `null`.
fn opt_string(s: Option<String>) -> JsValue {
    s.map_or(JsValue::NULL, JsValue::from)
}

fn range_json(r: &DateRange) -> Vec<(&'static str, Value)> {
    vec![
        ("start", Value::from(r.start.clone())),
        ("end", Value::from(r.end.clone())),
    ]
}

fn object_json(entries: Vec<(&str, Value)>) -> Value {
    Value::Object(
        entries
            .into_iter()
            .map(|(k, v)| (k.to_owned(), v))
            .collect(),
    )
}

/// A habit's `byPerson`: each person's days.
fn by_person(h: &Value) -> IndexMap<String, HabitDays> {
    h.get("byPerson")
        .and_then(Value::as_object)
        .into_iter()
        .flatten()
        .map(|(k, v)| (k.clone(), days_from_json(Some(v))))
        .collect()
}

fn credit_json(c: &Credit) -> Value {
    object_json(vec![
        ("date", Value::from(c.date.clone())),
        ("member", Value::from(c.member.clone())),
        ("by", Value::from(c.by.clone())),
    ])
}

/// `routines.ts` `hoursMinutes`
#[wasm_bindgen(js_name = "routines__hoursMinutes")]
pub fn hours_minutes(min: f64) -> Result<JsValue, JsValue> {
    let (h, m) = routines::hours_minutes(min);
    json_out(&object_json(vec![("h", num_value(h)), ("m", num_value(m))]))
}

/// `routines.ts` `goalFor`
#[wasm_bindgen(js_name = "routines__goalFor")]
pub fn goal_for(kind: &str, often: &JsValue) -> Result<JsValue, JsValue> {
    let kind = match kind {
        "avoid" => Kind::Avoid,
        "chore" => Kind::Chore,
        _ => Kind::Build,
    };
    json_out(&routines::goal_for(
        kind,
        &Often::from_json(Some(&json_in(often)?)),
    ))
}

/// `routines.ts` `placeAt`: where a new routine goes that + was let go at `spot` of; `null`: at the end
#[wasm_bindgen(js_name = "routines__placeAt")]
pub fn place_at(habits: &JsValue, lists: &JsValue, spot: &JsValue) -> Result<JsValue, JsValue> {
    let habits: Vec<_> = match json_in(habits)? {
        Value::Array(all) => all
            .into_iter()
            .filter_map(|h| match h {
                Value::Object(h) => Some(h),
                _ => None,
            })
            .collect(),
        _ => Vec::new(),
    };
    let lists = serde_json::from_value::<Vec<String>>(json_in(lists)?)
        .map_err(|e| js_sys::TypeError::new(&e.to_string()))?;
    let spot = serde_json::from_value::<Spot>(json_in(spot)?)
        .map_err(|e| js_sys::TypeError::new(&e.to_string()))?;
    let place = routine_place::place_at(&habits, &lists, &spot);
    json_out(&serde_json::to_value(place).unwrap_or(Value::Null))
}

/// `routines.ts` `daysBetween` (NaN when either isn't a date)
#[wasm_bindgen(js_name = "routines__daysBetween")]
#[must_use]
pub fn days_between(a: &str, b: &str) -> f64 {
    #[expect(clippy::cast_precision_loss, reason = "day counts, far within 2^53")]
    routines::days_between(a, b).map_or(f64::NAN, |d| d as f64)
}

/// `routines.ts` `addMonths`
#[wasm_bindgen(js_name = "routines__addMonths")]
pub fn add_months(date: &str, n: f64) -> Result<String, JsValue> {
    routines::add_months(date, int(n)?).map_err(|e| error(&e))
}

/// `routines.ts` `addInterval`
#[wasm_bindgen(js_name = "routines__addInterval")]
pub fn add_interval(date: &str, n: f64, unit: &str) -> Result<String, JsValue> {
    let unit = match unit {
        "week" => Period::Week,
        "month" => Period::Month,
        _ => Period::Day,
    };
    routines::add_interval(date, int(n)?, unit).map_err(|e| error(&e))
}

/// `routines.ts` `periodOf`
#[wasm_bindgen(js_name = "routines__periodOf")]
pub fn period_of(t: &JsValue, date: &str, start: Option<f64>) -> Result<JsValue, JsValue> {
    match routines::period_of(&track(t)?, date, week_start(start)?).map_err(|e| error(&e))? {
        Some(r) => json_out(&object_json(range_json(&r))),
        None => Ok(JsValue::NULL),
    }
}

/// `routines.ts` `dayProgress`
#[wasm_bindgen(js_name = "routines__dayProgress")]
pub fn day_progress(t: &JsValue, date: &str) -> Result<JsValue, JsValue> {
    let p = routines::day_progress(&track(t)?, date);
    json_out(&object_json(vec![
        ("amount", num_value(p.amount)),
        ("need", num_value(p.need)),
        ("fraction", num_value(p.fraction)),
    ]))
}

/// `routines.ts` `periodProgress`
#[wasm_bindgen(js_name = "routines__periodProgress")]
pub fn period_progress(
    t: &JsValue,
    date: &str,
    start: Option<f64>,
    up_to: Option<String>,
) -> Result<JsValue, JsValue> {
    let up_to = opt_date(up_to);
    let p = routines::period_progress(&track(t)?, date, week_start(start)?, up_to.as_deref())
        .map_err(|e| error(&e))?;
    let Some(p) = p else {
        return Ok(JsValue::NULL);
    };
    let mut entries = range_json(&p.range);
    entries.extend([
        ("times", num_value(p.times)),
        ("amount", num_value(p.amount)),
        ("need", num_value(p.need)),
        ("met", Value::Bool(p.met)),
    ]);
    json_out(&object_json(entries))
}

/// `routines.ts` `nextDueDate`
#[wasm_bindgen(js_name = "routines__nextDueDate")]
pub fn next_due_date(t: &JsValue, before: Option<String>) -> Result<JsValue, JsValue> {
    routines::next_due_date(&track(t)?, opt_date(before).as_deref())
        .map(opt_string)
        .map_err(|e| error(&e))
}

/// `routines.ts` `dueIn`
#[wasm_bindgen(js_name = "routines__dueIn")]
pub fn due_in(t: &JsValue, today: &str) -> Result<JsValue, JsValue> {
    #[expect(clippy::cast_precision_loss, reason = "day counts, far within 2^53")]
    routines::due_in(&track(t)?, today)
        .map(|d| d.map_or(JsValue::NULL, |d| JsValue::from(d as f64)))
        .map_err(|e| error(&e))
}

/// `routines.ts` `isDueOn`
#[wasm_bindgen(js_name = "routines__isDueOn")]
pub fn is_due_on(t: &JsValue, date: &str, start: Option<f64>) -> Result<bool, JsValue> {
    routines::is_due_on(&track(t)?, date, week_start(start)?).map_err(|e| error(&e))
}

/// `routines.ts` `routineDayState`
#[wasm_bindgen(js_name = "routines__routineDayState")]
pub fn routine_day_state(
    t: &JsValue,
    date: &str,
    today: &str,
    start: Option<f64>,
) -> Result<String, JsValue> {
    routines::routine_day_state(&track(t)?, date, today, week_start(start)?)
        .map(str::to_owned)
        .map_err(|e| error(&e))
}

/// `routines.ts` `routineStats`
#[wasm_bindgen(js_name = "routines__routineStats")]
pub fn routine_stats(t: &JsValue, today: &str, start: Option<f64>) -> Result<JsValue, JsValue> {
    let s =
        routines::routine_stats(&track(t)?, today, week_start(start)?).map_err(|e| error(&e))?;
    let opt = |n: Option<f64>| n.map_or(Value::Null, num_value);
    json_out(&object_json(vec![
        ("streak", opt(s.streak)),
        ("best", opt(s.best)),
        ("unit", s.unit.map_or(Value::Null, Value::from)),
        ("total", num_value(s.total)),
        (
            "onTime",
            s.on_time.map_or(Value::Null, |(count, of)| {
                object_json(vec![("count", num_value(count)), ("of", num_value(of))])
            }),
        ),
    ]))
}

/// `routines.ts` `credits`
#[wasm_bindgen(js_name = "routines__credits")]
pub fn credits(by: &JsValue, amount: &JsValue) -> Result<JsValue, JsValue> {
    let target = if amount.is_undefined() {
        1.0
    } else {
        to_number(json_in(amount)?.get("target"))
    };
    let people = by_person(&object_json(vec![("byPerson", json_in(by)?)]));
    json_out(&Value::Array(
        routines::credits(&people, target)
            .iter()
            .map(credit_json)
            .collect(),
    ))
}

/// `routines.ts` `lastBy`
#[wasm_bindgen(js_name = "routines__lastBy")]
pub fn last_by(h: &JsValue) -> Result<JsValue, JsValue> {
    let h = json_in(h)?;
    let routine = Routine::from_json(h.get("routine").unwrap_or(&Value::Null));
    match routines::last_by(&by_person(&h), &routine) {
        Some(c) => json_out(&credit_json(&c)),
        None => Ok(JsValue::NULL),
    }
}

/// `routines.ts` `turnOf`
#[wasm_bindgen(js_name = "routines__turnOf")]
#[expect(
    clippy::needless_pass_by_value,
    reason = "wasm-bindgen hands over an owned array"
)]
pub fn turn_of(h: &JsValue, in_list: Option<Vec<String>>) -> Result<JsValue, JsValue> {
    let h = json_in(h)?;
    let routine = Routine::from_json(h.get("routine").unwrap_or(&Value::Null));
    Ok(opt_string(routines::turn_of(
        &by_person(&h),
        &routine,
        in_list.as_deref(),
    )))
}
