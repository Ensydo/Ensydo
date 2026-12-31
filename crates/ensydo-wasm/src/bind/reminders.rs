//! `reminders.ts`, on `ensydo-kernel`'s `reminders`: when reminders fire, the server's schedule
//! as tokens, and finding a reminder's task by its token. `rememberReminderKey` and the stored
//! keys (the storage adapter's meta) aren't ported here.

use ensydo_kernel::asking;
use ensydo_kernel::keys as k;
use ensydo_kernel::legacy_labels::old_reminder_token;
use ensydo_kernel::nudge::{Habit, NUDGE_ITEM};
use ensydo_kernel::reminders::{self as kernel, FireTime, Scheduled};
use ensydo_kernel::streak_reminder::StreakSetting;
use js_sys::{Array, Map};
use serde_json::Value;
use wasm_bindgen::prelude::*;

use super::keys::fire_at;
use super::nudge::{Records, date_out, error, ms_or_now, number_or, string_set, week_start};
use super::repeat::JsZone;
use crate::convert::{collate, get, items, json_in, key_error, obj, object, settled};

/// `protocol.ts` `MAX_SCHEDULED_REMINDERS`
const MAX_SCHEDULED_REMINDERS: f64 = 2000.0;

fn tagged_out(t: &FireTime) -> Result<JsValue, JsValue> {
    object(&[("at", date_out(t.at)), ("source", t.source.name().into())])
}

fn dates_out(times: impl IntoIterator<Item = f64>) -> Array {
    times.into_iter().map(date_out).collect()
}

/// A due date (`{ date, time? }`) as the kernel reads it.
fn due_in(due: &JsValue) -> Result<Value, JsValue> {
    if due.is_undefined() || due.is_null() {
        return Ok(Value::Null);
    }
    json_in(due)
}

fn habit_in(h: &JsValue) -> Result<Habit, JsValue> {
    Ok(Habit::from_json(&json_in(h)?))
}

/// A `StreakSetting`, or none (`{ on: false }`) when not given.
fn streak_in(s: &JsValue) -> Result<StreakSetting, JsValue> {
    if s.is_undefined() {
        return Ok(StreakSetting {
            on: false,
            time: String::new(),
        });
    }
    Ok(StreakSetting {
        on: get(s, "on")?.is_truthy(),
        time: get(s, "time")?.as_string().unwrap_or_default(),
    })
}

/// `EventReminder`s as `(id, at)`.
fn events_in(events: &JsValue) -> Result<Vec<(String, f64)>, JsValue> {
    items(events)?
        .iter()
        .map(|e| {
            Ok((
                get(e, "id")?.as_string().unwrap_or_default(),
                get(e, "at")?.as_f64().unwrap_or(f64::NAN),
            ))
        })
        .collect()
}

/// `reminders.ts` `dueAnchor`
#[wasm_bindgen(js_name = "reminders__dueAnchor")]
pub fn due_anchor(due: &JsValue) -> Result<JsValue, JsValue> {
    Ok(date_out(kernel::due_anchor(&due_in(due)?, &JsZone)))
}

/// `reminders.ts` `reminderAt`
#[wasm_bindgen(js_name = "reminders__reminderAt")]
pub fn reminder_at(due: &JsValue, minutes: f64) -> Result<JsValue, JsValue> {
    Ok(date_out(kernel::reminder_at(
        &due_in(due)?,
        minutes,
        &JsZone,
    )))
}

/// `reminders.ts` `fireTimes`
#[wasm_bindgen(js_name = "reminders__fireTimes")]
pub fn fire_times(fields: &JsValue) -> Result<Array, JsValue> {
    Ok(dates_out(kernel::fire_times(&obj(fields)?, &JsZone)))
}

/// `reminders.ts` `taggedFireTimes`
#[wasm_bindgen(js_name = "reminders__taggedFireTimes")]
pub fn tagged_fire_times(fields: &JsValue) -> Result<Array, JsValue> {
    kernel::tagged_fire_times(&obj(fields)?, &JsZone)
        .iter()
        .map(tagged_out)
        .collect()
}

/// `habitTaggedTimes`'s arguments, defaults filled in as the TS does.
fn habit_times(
    h: &JsValue,
    now: &JsValue,
    week: &JsValue,
    days: &JsValue,
    streak: &JsValue,
    streak_today: Option<String>,
) -> Result<Vec<FireTime>, JsValue> {
    let now = ms_or_now(now);
    let today = streak_today.unwrap_or_else(|| ensydo_kernel::zone::Zone::local_date(&JsZone, now));
    #[expect(clippy::cast_precision_loss, reason = "a few days")]
    let horizon = kernel::REMINDER_HORIZON_DAYS as f64;
    kernel::habit_tagged_times(
        &habit_in(h)?,
        now,
        week_start(week),
        number_or(days, horizon),
        &streak_in(streak)?,
        &today,
        &JsZone,
    )
    .map_err(|e| error(&e))
}

/// `reminders.ts` `habitFireTimes`
#[wasm_bindgen(js_name = "reminders__habitFireTimes")]
pub fn habit_fire_times(
    h: &JsValue,
    now: &JsValue,
    week: &JsValue,
    days: &JsValue,
    streak: &JsValue,
) -> Result<Array, JsValue> {
    Ok(dates_out(
        habit_times(h, now, week, days, streak, None)?
            .iter()
            .map(|t| t.at),
    ))
}

/// `reminders.ts` `habitTaggedTimes`
#[wasm_bindgen(js_name = "reminders__habitTaggedTimes")]
pub fn habit_tagged_times(
    h: &JsValue,
    now: &JsValue,
    week: &JsValue,
    days: &JsValue,
    streak: &JsValue,
    streak_today: Option<String>,
) -> Result<Array, JsValue> {
    habit_times(h, now, week, days, streak, streak_today)?
        .iter()
        .map(tagged_out)
        .collect()
}

fn scheduled(
    records: &JsValue,
    now: &JsValue,
    max: &JsValue,
    week: &JsValue,
    events: &JsValue,
    watched: &JsValue,
) -> Result<Vec<Scheduled>, JsValue> {
    let r = Records::read(records)?;
    kernel::scheduled_reminders(
        &r.list(),
        ms_or_now(now),
        number_or(max, MAX_SCHEDULED_REMINDERS),
        week_start(week),
        &events_in(events)?,
        &string_set(watched)?,
        &JsZone,
    )
    .map_err(|e| error(&e))
}

/// `reminders.ts` `scheduledReminders`
#[wasm_bindgen(js_name = "reminders__scheduledReminders")]
pub fn scheduled_reminders(
    records: &JsValue,
    now: &JsValue,
    max: &JsValue,
    week: &JsValue,
    events: &JsValue,
    watched: &JsValue,
) -> Result<Array, JsValue> {
    scheduled(records, now, max, week, events, watched)?
        .iter()
        .map(|s| {
            let mut out = vec![
                ("space_id", s.space_id.as_str().into()),
                ("item_id", s.item_id.as_str().into()),
                ("fire_at", s.fire_at.as_str().into()),
            ];
            if s.again {
                out.push(("again", true.into()));
            }
            object(&out)
        })
        .collect()
}

/// `{ token, fire_at }` with the reminder key, and `again: true` for a repeat.
fn token_out(key: &[u8], id: &str, fire: &str, again: bool) -> Result<JsValue, JsValue> {
    let token = k::reminder_token(key, id, fire_at(&fire.into())?).map_err(key_error)?;
    let mut out = vec![("token", token.into()), ("fire_at", fire.into())];
    if again {
        out.push(("again", true.into()));
    }
    object(&out)
}

/// `reminders.ts` `reminderSchedule`
#[wasm_bindgen(js_name = "reminders__reminderSchedule")]
pub fn reminder_schedule(
    records: &JsValue,
    key: &[u8],
    now: &JsValue,
    max: &JsValue,
    week: &JsValue,
    watched: &JsValue,
) -> js_sys::Promise {
    settled((|| {
        let all = scheduled(records, now, max, week, &JsValue::UNDEFINED, watched)?;
        Ok(all
            .iter()
            .map(|s| token_out(key, &s.item_id, &s.fire_at, s.again))
            .collect::<Result<Array, JsValue>>()?
            .into())
    })())
}

/// `reminders.ts` `eventSchedule`
#[wasm_bindgen(js_name = "reminders__eventSchedule")]
pub fn event_schedule(
    events: &JsValue,
    key: &[u8],
    now: &JsValue,
    max: &JsValue,
) -> js_sys::Promise {
    settled((|| {
        let events = events_in(events)?;
        let coming = kernel::coming_events(
            &events,
            ms_or_now(now),
            number_or(max, MAX_SCHEDULED_REMINDERS),
            &collate,
        );
        let mut out = Array::new();
        for (id, at) in coming {
            let fire = ensydo_kernel::repo::iso_string(*at).map_err(|e| error(&e))?;
            out.push(&token_out(key, id, &fire, false)?);
        }
        Ok(std::mem::take(&mut out).into())
    })())
}

/// The bytes of a key argument, or none for `null`/`undefined`.
fn key_of(v: &JsValue) -> Option<Vec<u8>> {
    v.dyn_ref::<js_sys::Uint8Array>()
        .map(js_sys::Uint8Array::to_vec)
}

/// `reminders.ts` `findReminder`
#[wasm_bindgen(js_name = "reminders__findReminder")]
pub fn find_reminder(
    records: &JsValue,
    key: &JsValue,
    token: &str,
    fire: &JsValue,
    old_key: &JsValue,
    events: &JsValue,
) -> js_sys::Promise {
    settled((|| {
        let key = key_of(key);
        let old_key = key_of(old_key);
        // A time that isn't whole ms (NaN from a bad payload) has no token of ours: not found,
        // where the TS hashes it and finds nothing.
        let Ok(at) = fire_at(fire) else {
            return Ok(JsValue::NULL);
        };
        let found = |space: &str, item: &str| -> Result<JsValue, JsValue> {
            object(&[("spaceId", space.into()), ("itemId", item.into())])
        };
        let with = |key: &[u8], id: &str| -> Result<bool, JsValue> {
            Ok(k::reminder_token(key, id, at).map_err(key_error)? == token)
        };
        if let Some(key) = &key {
            if with(key, NUDGE_ITEM)? {
                return found("", NUDGE_ITEM);
            }
            #[expect(clippy::cast_precision_loss, reason = "a time in ms")]
            let at_ms = at as f64;
            #[expect(clippy::float_cmp, reason = "JS's `e.at === at`")]
            for (id, e_at) in events_in(events)? {
                if e_at == at_ms && with(key, &id)? {
                    return found("", &id);
                }
            }
        }
        for r in items(records)? {
            let payload = get(&r, "payload")?;
            let kind = if payload.is_object() {
                get(&payload, "type")?.as_string()
            } else {
                None
            };
            if !matches!(kind.as_deref(), Some("item" | "habit")) {
                continue;
            }
            let id = get(&r, "id")?.as_string().unwrap_or_default();
            let new = match &key {
                Some(key) => with(key, &id)?,
                None => false,
            };
            let old = match &old_key {
                Some(old) => old_reminder_token(old, &id, at).map_err(key_error)? == token,
                None => false,
            };
            if new || old {
                return found(&get(&r, "spaceId")?.as_string().unwrap_or_default(), &id);
            }
        }
        Ok(JsValue::NULL)
    })())
}

/// `reminders.ts` `reminderTimeline`
#[wasm_bindgen(js_name = "reminders__reminderTimeline")]
pub fn reminder_timeline(
    records: &JsValue,
    from: f64,
    to: f64,
    now: &JsValue,
    week: &JsValue,
) -> Result<Array, JsValue> {
    let r = Records::read(records)?;
    kernel::reminder_timeline(
        &r.list(),
        from,
        to,
        ms_or_now(now),
        week_start(week),
        &JsZone,
    )
    .map_err(|e| error(&e))?
    .iter()
    .map(|e| {
        object(&[
            ("spaceId", e.space_id.as_str().into()),
            ("id", e.id.as_str().into()),
            ("type", e.kind.into()),
            ("source", e.source.name().into()),
            ("at", date_out(e.at)),
            ("occ", e.occ.as_str().into()),
        ])
    })
    .collect()
}

/// `asking::asked_at`: where a reminder of a task that keeps asking stands, or null.
#[wasm_bindgen(js_name = "reminders__askedAt")]
pub fn asked_at(fields: &JsValue, at: f64) -> Result<JsValue, JsValue> {
    let Some(asked) = asking::asked_at(&obj(fields)?, at, &JsZone) else {
        return Ok(JsValue::NULL);
    };
    object(&[
        ("times", (asked.before + 1).into()),
        ("first", date_out(asked.first)),
        ("next", asked.next.map_or(JsValue::NULL, date_out)),
    ])
}

/// `asking::times`: how long a reminder keeps asking every `every` minutes, in minutes.
#[wasm_bindgen(js_name = "reminders__asksFor")]
#[must_use]
pub fn asks_for(every: f64) -> f64 {
    f64::from(asking::times(every)) * every
}

/// `reminders.ts` `concernsReminders`
#[wasm_bindgen(js_name = "reminders__concernsReminders")]
pub fn concerns_reminders(r: &JsValue) -> Result<bool, JsValue> {
    let payload = get(r, "payload")?;
    if !payload.is_object() {
        return Ok(false);
    }
    Ok(kernel::concerns_reminders(Some(&obj(&payload)?)))
}

/// `reminders.ts` `itemReminds`
#[wasm_bindgen(js_name = "reminders__itemReminds")]
pub fn item_reminds(f: &JsValue) -> Result<bool, JsValue> {
    Ok(kernel::item_reminds(&obj(f)?))
}

/// `reminders.ts` `occurrences`
#[wasm_bindgen(js_name = "reminders__occurrences")]
pub fn occurrences(
    fields: &JsValue,
    now: &JsValue,
    until: &JsValue,
    max: &JsValue,
) -> Result<Array, JsValue> {
    kernel::tagged_occurrences(
        &obj(fields)?,
        ms_or_now(now),
        ms_or_now(until),
        number_or(max, 10.0),
        &JsZone,
    )
    .iter()
    .map(|(occ, fires)| {
        object(&[
            ("occ", occ.as_str().into()),
            ("times", dates_out(fires.iter().map(|f| f.at)).into()),
        ])
    })
    .collect()
}

/// `reminders.ts` `remindersSeen`
#[wasm_bindgen(js_name = "reminders__remindersSeen")]
pub fn reminders_seen(records: &JsValue) -> Result<Map, JsValue> {
    let r = Records::read(records)?;
    let out = Map::new();
    for (item, at) in kernel::reminders_seen(&r.list()) {
        out.set(&item.into(), &at.into());
    }
    Ok(out)
}
