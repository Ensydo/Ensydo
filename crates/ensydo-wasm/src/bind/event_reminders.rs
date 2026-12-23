//! `event-reminders.ts`, on `ensydo-kernel`'s `event_reminders`: when external calendars'
//! events remind. Calendars and occurrences come in as the TS's plain objects.

use ensydo_kernel::event_reminders::{
    self as kernel, EventOccurrence, NotifySetting, NotifyingCalendar, Occurrence,
};
use js_sys::{Array, Function, JsString};
use serde_json::Value;
use wasm_bindgen::prelude::*;

use super::repeat::JsZone;
use crate::convert::{collate, get, items, json_in, json_out};

/// A string property, or none.
fn text(o: &JsValue, name: &str) -> Result<Option<String>, JsValue> {
    Ok(get(o, name)?.as_string())
}

/// A property as JSON (`undefined` as `null`).
fn value(o: &JsValue, name: &str) -> Result<Value, JsValue> {
    let v = get(o, name)?;
    if v.is_undefined() {
        return Ok(Value::Null);
    }
    json_in(&v)
}

/// A text as JSON, cut to what a notification can show before it's copied: a series' reminders
/// each carry their own.
fn brief(o: &JsValue, name: &str) -> Result<Value, JsValue> {
    match get(o, name)?.dyn_ref::<JsString>() {
        #[expect(clippy::cast_possible_truncation, reason = "a small constant")]
        Some(text) => Ok(text.slice(0, kernel::MAX_TEXT as u32).as_string().into()),
        None => value(o, name),
    }
}

fn setting_in(calendar: &JsValue) -> Result<NotifySetting, JsValue> {
    Ok(NotifySetting {
        notify: text(calendar, "notify")?,
        notify_all_day: get(calendar, "notifyAllDay")?.is_truthy(),
    })
}

fn occurrence_in(o: &JsValue) -> Result<Occurrence, JsValue> {
    let alarms = items(&get(o, "alarms")?)?
        .iter()
        .map(|a| a.as_f64().unwrap_or(f64::NAN))
        .collect();
    Ok(Occurrence {
        all_day: get(o, "allDay")?.is_truthy(),
        start: value(o, "start")?,
        alarms,
        status: text(o, "status")?,
    })
}

/// `event-reminders.ts` `isEventReminder`
#[wasm_bindgen(js_name = "event_reminders__isEventReminder")]
#[must_use]
pub fn is_event_reminder(item_id: &JsValue) -> bool {
    kernel::is_event_reminder(item_id.as_string().as_deref())
}

/// `event-reminders.ts` `eventNotifyOf`
#[wasm_bindgen(js_name = "event_reminders__eventNotifyOf")]
#[must_use]
pub fn event_notify_of(value: &JsValue) -> String {
    kernel::event_notify_of(value.as_string().as_deref()).to_owned()
}

/// `event-reminders.ts` `eventFireTimes`
#[wasm_bindgen(js_name = "event_reminders__eventFireTimes")]
pub fn event_fire_times(o: &JsValue, calendar: &JsValue) -> Result<Array, JsValue> {
    let times = kernel::event_fire_times(&occurrence_in(o)?, &setting_in(calendar)?, &JsZone);
    Ok(times.into_iter().map(JsValue::from).collect())
}

/// `event-reminders.ts` `eventReminders`
#[wasm_bindgen(js_name = "event_reminders__eventReminders")]
pub fn event_reminders(
    calendars: &JsValue,
    from: f64,
    days: f64,
    skip: &JsValue,
    max: &JsValue,
) -> Result<JsValue, JsValue> {
    // The JS objects, for `skip`, beside what the kernel reads of them.
    let mut js: Vec<(JsValue, Vec<JsValue>)> = Vec::new();
    let mut list = Vec::new();
    for entry in items(calendars)? {
        let calendar = get(&entry, "calendar")?;
        let occurrences = items(&get(&entry, "occurrences")?)?;
        let read = occurrences
            .iter()
            .map(|o| {
                Ok(EventOccurrence {
                    key: text(o, "key")?.unwrap_or_default(),
                    title: brief(o, "title")?,
                    end: value(o, "end")?,
                    location: brief(o, "location")?,
                    fire: occurrence_in(o)?,
                })
            })
            .collect::<Result<Vec<_>, JsValue>>()?;
        list.push((
            NotifyingCalendar {
                id: text(&calendar, "id")?.unwrap_or_default(),
                name: text(&calendar, "name")?.unwrap_or_default(),
                setting: setting_in(&calendar)?,
                hidden: get(&calendar, "hidden")?.is_truthy(),
            },
            read,
        ));
        js.push((calendar, occurrences));
    }
    let skip = skip.dyn_ref::<Function>();
    let mut failed: Option<JsValue> = None;
    // A default for `undefined` only: `slice(0, null)` keeps none.
    let max = if max.is_undefined() {
        kernel::MAX_EVENT_REMINDERS
    } else {
        max.as_f64().unwrap_or(0.0)
    };
    let out = {
        let mut skips = |ci: usize, oi: usize| -> bool {
            let (Some(f), Some((calendar, occurrences))) = (skip, js.get(ci)) else {
                return false;
            };
            let Some(o) = occurrences.get(oi) else {
                return false;
            };
            match f.call2(&JsValue::UNDEFINED, o, calendar) {
                Ok(v) => v.is_truthy(),
                Err(e) => {
                    failed.get_or_insert(e);
                    false
                }
            }
        };
        kernel::event_reminders(&list, from, days, &mut skips, max, &JsZone, &collate)
    };
    if let Some(e) = failed {
        return Err(e);
    }
    let out = Array::from_iter(
        out.into_iter()
            .map(|r| json_out(&Value::Object(r)))
            .collect::<Result<Vec<_>, _>>()?,
    );
    Ok(out.into())
}

/// `event-reminders.ts` `readEventReminders`
#[wasm_bindgen(js_name = "event_reminders__readEventReminders")]
pub fn read_event_reminders(json: &JsValue) -> Result<JsValue, JsValue> {
    json_out(&Value::Array(kernel::read_event_reminders(
        json.as_string().as_deref(),
    )))
}
