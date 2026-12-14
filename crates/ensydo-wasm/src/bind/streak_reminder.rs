//! `streak-reminder.ts`, on `ensydo-kernel`'s `streak_reminder`: habits and settings go through
//! JSON, times are JS `Date`s, the host's zone and clock are JS's (`repeat`'s [`JsZone`]).

use ensydo_kernel::habits::HabitError;
use ensydo_kernel::streak_reminder::{self, StreakHabit, StreakSetting};
use ensydo_kernel::zone::Zone;
use serde_json::Value;
use wasm_bindgen::prelude::*;

use super::repeat::JsZone;
use crate::convert::{int, json_in, json_out};

fn error(e: &HabitError) -> JsValue {
    js_sys::RangeError::new(&e.to_string()).into()
}

fn habit(h: &JsValue) -> Result<StreakHabit, JsValue> {
    Ok(StreakHabit::from_json(&json_in(h)?))
}

/// A `StreakSetting` object.
fn setting(s: &JsValue) -> Result<StreakSetting, JsValue> {
    let s = json_in(s)?;
    Ok(StreakSetting {
        on: ensydo_kernel::js::truthy(s.get("on")),
        time: s
            .get("time")
            .and_then(Value::as_str)
            .unwrap_or_default()
            .to_owned(),
    })
}

fn setting_json(s: &StreakSetting) -> Result<JsValue, JsValue> {
    json_out(&serde_json::json!({ "on": s.on, "time": s.time }))
}

/// A week start (`0 | 1`), 1 when not given.
fn week_start(start: Option<f64>) -> Result<i64, JsValue> {
    start.map_or(Ok(1), int)
}

/// A `Date`'s time in ms (NaN for anything else).
fn time_of(d: &JsValue) -> f64 {
    d.dyn_ref::<js_sys::Date>()
        .map_or(f64::NAN, js_sys::Date::get_time)
}

/// `today`, or `dates.ts` `localDate(at)` when not given.
fn today_or(today: Option<String>, at: f64) -> String {
    today.unwrap_or_else(|| JsZone.local_date(at))
}

/// `streak-reminder.ts` `streakSettingOf`
#[wasm_bindgen(js_name = "streak_reminder__streakSettingOf")]
pub fn streak_setting_of(fields: &JsValue) -> Result<JsValue, JsValue> {
    let fields = if fields.is_undefined() || fields.is_null() {
        None
    } else {
        Some(json_in(fields)?)
    };
    setting_json(&streak_reminder::streak_setting_of(fields.as_ref()))
}

/// `streak-reminder.ts` `streakSetting`
#[wasm_bindgen(js_name = "streak_reminder__streakSetting")]
pub fn streak_setting(records: &JsValue) -> Result<JsValue, JsValue> {
    // (Any iterable, as the TS's `for … of`.)
    // Only the settings record goes through JSON, not every record's payload.
    for r in js_sys::Array::from(records).iter() {
        let payload = crate::convert::get(&r, "payload")?;
        if payload.is_object()
            && crate::convert::get(&payload, "type")?
                .as_string()
                .as_deref()
                == Some("settings")
        {
            let record = json_in(&r)?;
            return setting_json(&streak_reminder::streak_setting([&record]));
        }
    }
    setting_json(&streak_reminder::streak_setting_of(None))
}

/// `streak-reminder.ts` `streakEndsOn`
#[wasm_bindgen(js_name = "streak_reminder__streakEndsOn")]
pub fn streak_ends_on(
    h: &JsValue,
    date: &str,
    today: &str,
    start: Option<f64>,
) -> Result<bool, JsValue> {
    streak_reminder::streak_ends_on(&habit(h)?, date, today, week_start(start)?)
        .map_err(|e| error(&e))
}

/// `streak-reminder.ts` `streakFireTimes`
#[wasm_bindgen(js_name = "streak_reminder__streakFireTimes")]
pub fn streak_fire_times(
    h: &JsValue,
    s: &JsValue,
    now: &JsValue,
    start: Option<f64>,
    days: Option<f64>,
    today: Option<String>,
) -> Result<js_sys::Array, JsValue> {
    let now = time_of(now);
    let today = today_or(today, now);
    #[expect(clippy::cast_precision_loss, reason = "10")]
    let days = days.unwrap_or(streak_reminder::STREAK_HORIZON_DAYS as f64);
    let times = streak_reminder::streak_fire_times(
        &habit(h)?,
        &setting(s)?,
        now,
        week_start(start)?,
        days,
        &today,
        &JsZone,
    )
    .map_err(|e| error(&e))?;
    Ok(times
        .into_iter()
        .map(|t| JsValue::from(js_sys::Date::new(&JsValue::from(t))))
        .collect())
}

/// `streak-reminder.ts` `isStreakReminder`
#[wasm_bindgen(js_name = "streak_reminder__isStreakReminder")]
pub fn is_streak_reminder(
    h: &JsValue,
    at: &JsValue,
    s: &JsValue,
    today: Option<String>,
    start: Option<f64>,
) -> Result<bool, JsValue> {
    let today = today_or(today, crate::host::now());
    streak_reminder::is_streak_reminder(
        &habit(h)?,
        time_of(at),
        &setting(s)?,
        &today,
        week_start(start)?,
        &JsZone,
    )
    .map_err(|e| error(&e))
}
