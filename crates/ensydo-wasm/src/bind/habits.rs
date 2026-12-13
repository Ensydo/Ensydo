//! `habits.ts`, on `ensydo-kernel`'s `habits`: habits, goals and check-ins go through JSON.

use ensydo_kernel::habits::{self, Goal, HabitData, HabitError, HabitParts, HabitRecord};
use serde_json::{Map, Value};
use wasm_bindgen::prelude::*;

use crate::convert::{get, int, json_in, json_out, object};

type Obj = Map<String, Value>;

fn error(e: &HabitError) -> JsValue {
    js_sys::RangeError::new(&e.to_string()).into()
}

fn data(h: &JsValue) -> Result<HabitData, JsValue> {
    Ok(HabitData::from_json(&json_in(h)?))
}

/// A JS object (or `null`/`undefined`: none) as JSON.
fn opt_obj(v: &JsValue) -> Result<Option<Obj>, JsValue> {
    if v.is_undefined() || v.is_null() {
        return Ok(None);
    }
    Ok(match json_in(v)? {
        Value::Object(m) => Some(m),
        _ => None,
    })
}

/// A week start (`0 | 1`), 1 when not given.
fn week_start(start: Option<f64>) -> Result<i64, JsValue> {
    start.map_or(Ok(1), int)
}

/// `habits.ts` `shiftDate`
#[wasm_bindgen(js_name = "habits__shiftDate")]
pub fn shift_date(date: &str, n: f64) -> Result<String, JsValue> {
    habits::shift_date(date, int(n)?).map_err(|e| error(&e))
}

/// `habits.ts` `weekdayOf`
#[wasm_bindgen(js_name = "habits__weekdayOf")]
#[must_use]
pub fn weekday_of(date: &str) -> f64 {
    // (`getUTCDay` of an invalid date is NaN.)
    #[expect(clippy::cast_precision_loss, reason = "0 to 6")]
    habits::weekday_of(date).map_or(f64::NAN, |d| d as f64)
}

/// `habits.ts` `weekOf`
#[wasm_bindgen(js_name = "habits__weekOf")]
pub fn week_of(date: &str, start: Option<f64>) -> Result<String, JsValue> {
    habits::week_of(date, week_start(start)?).map_err(|e| error(&e))
}

/// `habits.ts` `firstDay`
#[wasm_bindgen(js_name = "habits__firstDay")]
pub fn first_day(h: &JsValue) -> Result<String, JsValue> {
    Ok(habits::first_day(&data(h)?))
}

/// `habits.ts` `isDue`
#[wasm_bindgen(js_name = "habits__isDue")]
pub fn is_due(goal: &JsValue, date: &str) -> Result<bool, JsValue> {
    let goal = Goal::from_json(Some(&json_in(goal)?));
    habits::is_due(&goal, date).map_err(|e| error(&e))
}

/// `habits.ts` `dayTarget`
#[wasm_bindgen(js_name = "habits__dayTarget")]
pub fn day_target(goal: &JsValue) -> Result<f64, JsValue> {
    Ok(habits::day_target(&Goal::from_json(Some(&json_in(goal)?))))
}

/// `habits.ts` `dayState`
#[wasm_bindgen(js_name = "habits__dayState")]
pub fn day_state(h: &JsValue, date: &str, today: &str) -> Result<String, JsValue> {
    habits::day_state(&data(h)?, date, today)
        .map(str::to_owned)
        .map_err(|e| error(&e))
}

/// `habits.ts` `weekProgress`: `{ count, target }`.
#[wasm_bindgen(js_name = "habits__weekProgress")]
pub fn week_progress(h: &JsValue, first: &str) -> Result<JsValue, JsValue> {
    let (count, target) = habits::week_progress(&data(h)?, first).map_err(|e| error(&e))?;
    object(&[("count", count.into()), ("target", target.into())])
}

/// `habits.ts` `habitStats`
#[wasm_bindgen(js_name = "habits__habitStats")]
pub fn habit_stats(h: &JsValue, today: &str, start: Option<f64>) -> Result<JsValue, JsValue> {
    let stats = habits::habit_stats(&data(h)?, today, week_start(start)?).map_err(|e| error(&e))?;
    json_out(&Value::Object(stats))
}

/// `habits.ts` `mergeDays`
#[wasm_bindgen(js_name = "habits__mergeDays")]
pub fn merge_days(maps: &js_sys::Array) -> Result<JsValue, JsValue> {
    let maps = maps
        .iter()
        .map(|m| opt_obj(&m))
        .collect::<Result<Vec<_>, _>>()?;
    let refs: Vec<Option<&Obj>> = maps.iter().map(Option::as_ref).collect();
    json_out(&habits::days_json(&habits::merge_days(&refs)))
}

/// `habits.ts` `sumDays`
#[wasm_bindgen(js_name = "habits__sumDays")]
pub fn sum_days(people: &js_sys::Array) -> Result<JsValue, JsValue> {
    let people = people
        .iter()
        .map(|d| Ok(habits::days_from_json(Some(&json_in(&d)?))))
        .collect::<Result<Vec<_>, JsValue>>()?;
    json_out(&habits::days_json(&habits::sum_days(
        &people.iter().collect::<Vec<_>>(),
    )))
}

/// `habits.ts` `resolveHabit`
#[wasm_bindgen(js_name = "habits__resolveHabit")]
pub fn resolve_habit(parts: &JsValue, me: &JsValue) -> Result<JsValue, JsValue> {
    let text = |k: &str| -> Result<Option<String>, JsValue> { Ok(get(parts, k)?.as_string()) };
    let id = text("id")?.unwrap_or_default();
    let space_id = text("spaceId")?.unwrap_or_default();
    let list_id = text("listId")?;
    let fields = opt_obj(&get(parts, "fields")?)?.unwrap_or_default();
    let stamps = opt_obj(&get(parts, "stamps")?)?;
    let prefs = opt_obj(&get(parts, "prefs")?)?;
    let logs = js_sys::Array::from(&get(parts, "logs")?)
        .iter()
        .map(|l| opt_obj(&l))
        .collect::<Result<Vec<_>, _>>()?;
    let parts = HabitParts {
        id: &id,
        space_id: &space_id,
        list_id: list_id.as_deref(),
        fields: &fields,
        stamps: stamps.as_ref(),
        prefs: prefs.as_ref(),
        logs: logs.iter().flatten().collect(),
    };
    json_out(&Value::Object(habits::resolve_habit(
        &parts,
        me.as_string().as_deref(),
    )))
}

/// `habits.ts` `resolveHabits`: a `Map` by habit ID.
#[wasm_bindgen(js_name = "habits__resolveHabits")]
pub fn resolve_habits(records: &JsValue, me: &JsValue) -> Result<js_sys::Map, JsValue> {
    let mut read = Vec::new();
    for r in js_sys::try_iter(records)?.into_iter().flatten() {
        let r = r?;
        let id = get(&r, "id")?.as_string().unwrap_or_default();
        let space = get(&r, "spaceId")?.as_string().unwrap_or_default();
        read.push((id, space, opt_obj(&get(&r, "payload")?)?));
    }
    let records: Vec<HabitRecord<'_>> = read
        .iter()
        .map(|(id, space, payload)| HabitRecord {
            id,
            space_id: space,
            payload: payload.as_ref(),
        })
        .collect();
    let out = js_sys::Map::new();
    for (id, habit) in habits::resolve_habits(&records, me.as_string().as_deref()) {
        out.set(&id.into(), &json_out(&Value::Object(habit))?);
    }
    Ok(out)
}
