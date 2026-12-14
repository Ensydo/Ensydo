//! `nudge.ts`, on `ensydo-kernel`'s `nudge`: the daily overdue nudge. Records come in as JS
//! `LocalRecord`s, times as `Date`s or ms as the TS takes them.

use std::collections::BTreeSet;

use ensydo_kernel::habits::HabitRecord;
use ensydo_kernel::nudge::{self, NudgeDays, NudgeSetting, NudgeTime, Overdue};
use js_sys::{Array, Set};
use serde_json::Value;
use wasm_bindgen::prelude::*;

use super::repeat::JsZone;
use crate::convert::{get, items, json_in, json_out, object};

/// A JSON object, as the kernel reads one.
type Obj = serde_json::Map<String, Value>;

/// The records read once: ID, space and payload.
pub(crate) struct Records(Vec<(String, String, Option<Obj>)>);

impl Records {
    /// `LocalRecord`s (any iterable).
    pub(crate) fn read(records: &JsValue) -> Result<Self, JsValue> {
        let mut out = Vec::new();
        for r in items(records)? {
            let text = |k: &str| -> Result<String, JsValue> {
                Ok(get(&r, k)?.as_string().unwrap_or_default())
            };
            let payload = get(&r, "payload")?;
            let payload = if payload.is_undefined() || payload.is_null() {
                None
            } else {
                match json_in(&payload)? {
                    Value::Object(m) => Some(m),
                    _ => None,
                }
            };
            out.push((text("id")?, text("spaceId")?, payload));
        }
        Ok(Self(out))
    }

    /// As the kernel takes them.
    pub(crate) fn list(&self) -> Vec<HabitRecord<'_>> {
        self.0
            .iter()
            .map(|(id, space, payload)| HabitRecord {
                id,
                space_id: space,
                payload: payload.as_ref(),
            })
            .collect()
    }
}

/// A time as ms: a `Date`'s, a number, or `now` when not given (`currentTime()`).
pub(crate) fn ms_or_now(v: &JsValue) -> f64 {
    if v.is_undefined() {
        return crate::host::now();
    }
    if let Some(d) = v.dyn_ref::<js_sys::Date>() {
        return d.get_time();
    }
    v.as_f64().unwrap_or(f64::NAN)
}

/// A week start (`0 | 1`), 1 when not given.
pub(crate) fn week_start(v: &JsValue) -> i64 {
    if v.as_f64().is_some_and(|n| n == 0.0) {
        0
    } else {
        1
    }
}

/// A number, or `default` when not given.
pub(crate) fn number_or(v: &JsValue, default: f64) -> f64 {
    if v.is_undefined() {
        default
    } else {
        v.as_f64().unwrap_or(f64::NAN)
    }
}

/// A `ReadonlySet<string>` (or any iterable), empty when not given.
pub(crate) fn string_set(v: &JsValue) -> Result<BTreeSet<String>, JsValue> {
    Ok(items(v)?.iter().filter_map(JsValue::as_string).collect())
}

/// A `Date` of ms.
pub(crate) fn date_out(ms: f64) -> JsValue {
    js_sys::Date::new(&ms.into()).into()
}

pub(crate) fn error(e: &impl std::fmt::Display) -> JsValue {
    js_sys::RangeError::new(&e.to_string()).into()
}

fn setting_out(s: &NudgeSetting) -> Result<JsValue, JsValue> {
    object(&[
        ("days", s.days.name().into()),
        ("time", s.time.as_str().into()),
    ])
}

fn setting_in(v: &JsValue, records: &[HabitRecord<'_>]) -> Result<NudgeSetting, JsValue> {
    if v.is_undefined() {
        return Ok(nudge::nudge_setting(records));
    }
    // As `nudgeDay` reads a setting given: anything but off and daily is weekdays.
    let days = match get(v, "days")?.as_string().as_deref() {
        Some("off") => NudgeDays::Off,
        Some("daily") => NudgeDays::Daily,
        _ => NudgeDays::Weekdays,
    };
    Ok(NudgeSetting {
        days,
        time: get(v, "time")?.as_string().unwrap_or_default(),
    })
}

fn time_out(t: &NudgeTime) -> Result<JsValue, JsValue> {
    object(&[("at", date_out(t.at)), ("date", t.date.as_str().into())])
}

fn overdue_out(o: &Overdue) -> Result<JsValue, JsValue> {
    let tasks = o
        .tasks
        .iter()
        .map(|t| {
            object(&[
                ("id", t.id.as_str().into()),
                ("spaceId", t.space_id.as_str().into()),
                ("title", json_out(&t.title)?),
                ("priority", json_out(&t.priority)?),
                ("since", t.since.as_str().into()),
            ])
        })
        .collect::<Result<Array, JsValue>>()?;
    let routines = o
        .routines
        .iter()
        .map(|r| {
            #[expect(clippy::cast_precision_loss, reason = "a few days")]
            let days = r.days as f64;
            object(&[
                ("id", r.id.as_str().into()),
                ("spaceId", r.space_id.as_str().into()),
                ("name", json_out(&r.name)?),
                ("why", r.why.into()),
                ("days", days.into()),
            ])
        })
        .collect::<Result<Array, JsValue>>()?;
    object(&[("tasks", tasks.into()), ("routines", routines.into())])
}

/// `nudge.ts` `nudgeSettingOf`
#[wasm_bindgen(js_name = "nudge__nudgeSettingOf")]
pub fn nudge_setting_of(fields: &JsValue) -> Result<JsValue, JsValue> {
    let fields = if fields.is_undefined() || fields.is_null() {
        None
    } else {
        Some(json_in(fields)?)
    };
    setting_out(&nudge::nudge_setting_of(fields.as_ref()))
}

/// `nudge.ts` `nudgeSetting`
#[wasm_bindgen(js_name = "nudge__nudgeSetting")]
pub fn nudge_setting(records: &JsValue) -> Result<JsValue, JsValue> {
    let r = Records::read(records)?;
    setting_out(&nudge::nudge_setting(&r.list()))
}

/// `nudge.ts` `watchedLists`: the lists this user only watches.
#[wasm_bindgen(js_name = "nudge__watchedLists")]
pub fn watched_lists(spaces: &JsValue) -> Result<Set, JsValue> {
    let out = Set::new(&JsValue::UNDEFINED);
    for s in items(spaces)? {
        let is = |k: &str, v: &str| -> Result<bool, JsValue> {
            Ok(get(&s, k)?.as_string().as_deref() == Some(v))
        };
        if is("kind", "list")? && is("role", "viewer")? {
            out.add(&get(&s, "id")?);
        }
    }
    Ok(out)
}

/// `nudge.ts` `overdueOn`
#[wasm_bindgen(js_name = "nudge__overdueOn")]
pub fn overdue_on(
    records: &JsValue,
    date: &str,
    week: &JsValue,
    watched: &JsValue,
) -> Result<JsValue, JsValue> {
    let r = Records::read(records)?;
    let o = nudge::overdue_on(&r.list(), date, week_start(week), &string_set(watched)?)
        .map_err(|e| error(&e))?;
    overdue_out(&o)
}

/// `nudge.ts` `nudgeTimes`
#[wasm_bindgen(js_name = "nudge__nudgeTimes")]
pub fn nudge_times(
    records: &JsValue,
    now: &JsValue,
    week: &JsValue,
    days: &JsValue,
    setting: &JsValue,
    watched: &JsValue,
) -> Result<Array, JsValue> {
    let r = Records::read(records)?;
    let list = r.list();
    nudge::nudge_times(
        &list,
        ms_or_now(now),
        week_start(week),
        number_or(days, 35.0),
        &setting_in(setting, &list)?,
        &string_set(watched)?,
        &JsZone,
    )
    .map_err(|e| error(&e))?
    .iter()
    .map(time_out)
    .collect()
}

/// `nudge.ts` `nudges`
#[wasm_bindgen(js_name = "nudge__nudges")]
pub fn nudges(
    records: &JsValue,
    now: &JsValue,
    week: &JsValue,
    days: &JsValue,
    setting: &JsValue,
    watched: &JsValue,
) -> Result<Array, JsValue> {
    let r = Records::read(records)?;
    let list = r.list();
    nudge::nudges(
        &list,
        ms_or_now(now),
        week_start(week),
        number_or(days, 35.0),
        &setting_in(setting, &list)?,
        &string_set(watched)?,
        &JsZone,
    )
    .map_err(|e| error(&e))?
    .iter()
    .map(|(t, o)| {
        object(&[
            ("at", date_out(t.at)),
            ("date", t.date.as_str().into()),
            ("overdue", overdue_out(o)?),
        ])
    })
    .collect()
}
