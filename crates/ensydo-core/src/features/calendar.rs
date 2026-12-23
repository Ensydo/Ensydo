//! A task moved or resized on the calendar's hours (1GSQVFon): the web's
//! `calendar-page/place.svelte.ts` `grab`. The shell says where the finger let go, in minutes
//! from midnight; the snapping to [`SNAP`] and the change are worked out here, then written as
//! `actions.svelte.ts` `change` writes it (`itemChanges`, `withDefaultReminder`).
//!
//! The external calendars' records too (Settings › Calendars, `repo/calendars.ts`): a link that
//! worked added (`createCalendar`) or saved, a calendar's settings changed, removed and put back
//! (`updateCalendar`).
//!
//! Each runs as a task on the engine and ends in one [`SyncOp::Done`] for [`Call::Batch`] with
//! the task's id when it wrote it, then a push soon.

use std::rc::Rc;

use ensydo_kernel::event_reminders::event_notify_of;
use ensydo_kernel::js::truthy;
use ensydo_kernel::merge::Obj;
use ensydo_kernel::repo::calendars::create_calendar;
use ensydo_kernel::repo::items::{create_item, item_changes, update_item};
use ensydo_kernel::repo::settings::{
    default_reminder, settings_fields, settings_record_id, update_settings, with_default_reminder,
};
use ensydo_kernel::repo::write::update_fields;
use ensydo_kernel::sync::storage::StorageAdapter as _;
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};

use crate::boundary::{Effect, SyncOp};
use crate::feature::Effects;
use crate::features::batch::{Batches, Toast, UndoKeeper};
use crate::features::sync::{self, Call, Engine};
use crate::features::when::as_viewed;
use crate::screens::Screens;
use crate::screens::calendar_layers::{Changes, calendars_after, hidden_after};
use crate::screens::calendar_page::SNAP;
use crate::screens::calendars::CalendarWrite;

/// Minutes in a day.
const DAY_MIN: i64 = 24 * 60;

/// What the shell asks of this feature.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(
    tag = "event",
    rename_all = "camelCase",
    rename_all_fields = "camelCase"
)]
pub enum Event {
    /// Task `id` dropped on day `date`: at `minute` from midnight (where its top landed, before
    /// snapping) on the hours, or all day without one; with `keep`, at the time it has (a
    /// month's day: the web's `grab` there keeps `start.time`).
    Move {
        /// The time (ms).
        now: i64,
        /// The task.
        id: String,
        /// `YYYY-MM-DD`.
        date: String,
        /// Minutes from midnight, unsnapped; none: on the day's all-day row.
        #[serde(default)]
        minute: Option<i64>,
        /// The task's own time kept (`minute` is then unread).
        #[serde(default, skip_serializing_if = "std::ops::Not::not")]
        keep: bool,
        /// Plan mode's placing (`placeAt`): `minute` as it is, not snapped (a free stretch
        /// starts where an event ends, 10:20 say, and the task goes there, as the web's).
        #[serde(default, skip_serializing_if = "std::ops::Not::not")]
        exact: bool,
    },
    /// Task `id`'s bottom edge dragged to `end` minutes from midnight of its start's day, before
    /// snapping.
    Resize {
        /// The time (ms).
        now: i64,
        /// The task.
        id: String,
        /// Minutes from midnight, unsnapped.
        end: i64,
    },
    /// What the calendar shows, changed (`CalendarLayers.setMany`): the keys as a row or group
    /// of the `calendarLayers` screen carries them.
    Layers {
        /// The time (ms).
        now: i64,
        /// Keys to show and to hide.
        changes: Changes,
    },
    /// An external calendar's settings changed (Settings › Calendars, `updateCalendar`): only
    /// what's given. (A new link is tried first: the screens' `tryCalendar`.)
    Update {
        /// The time (ms).
        now: i64,
        /// The calendar.
        id: String,
        /// What changes.
        changes: CalendarChanges,
    },
    /// Remove calendar (`deletedAt`, `updateCalendar`). The shell's toast offers its Undo:
    /// [`Event::Restore`].
    Remove {
        /// The time (ms).
        now: i64,
        /// The calendar.
        id: String,
    },
    /// A removed calendar back (`deletedAt: null`): the Remove's Undo.
    Restore {
        /// The time (ms).
        now: i64,
        /// The calendar.
        id: String,
    },
    /// Make a task of event `key` (its details' button, the web's `Calendars.makeTask`): a task
    /// at the end of the Inbox with its title, day and time, length, and where, the call or its
    /// link and what it says in its notes ([`crate::screens::calendar_event::task_of`]). Ends in
    /// [`SyncOp::Done`] for [`Call::Batch`] with the new task's id.
    MakeTask {
        /// The time (ms).
        now: i64,
        /// The event, as the calendar page and the event screen name it.
        key: String,
        /// The shell's word for a task without a title.
        untitled: String,
    },
}

/// A calendar's settings as Settings › Calendars changes them (`CalendarSettingsDetail`):
/// each one given is written.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct CalendarChanges {
    /// Its name; an empty one (once trimmed) keeps the saved one, as the web's field does.
    pub name: Option<String>,
    /// Its colour (a palette name or `hue:…`).
    pub color: Option<String>,
    /// Hidden: not fetched or shown.
    pub hidden: Option<bool>,
    /// Its events show on Today and Upcoming.
    pub in_today: Option<bool>,
    /// When its events notify (`EVENT_NOTIFY`: `off`, `alarms`, minutes before); another value
    /// isn't written.
    pub notify: Option<String>,
    /// All-day events notify too.
    pub notify_all_day: Option<bool>,
}

impl CalendarChanges {
    /// The fields to write (`updateCalendar`'s `changes`), in the record's order.
    #[must_use]
    pub fn fields(&self) -> Obj {
        let mut c = Obj::new();
        if let Some(name) = self
            .name
            .as_deref()
            .map(str::trim)
            .filter(|n| !n.is_empty())
        {
            c.insert("name".into(), json!(name));
        }
        if let Some(color) = &self.color {
            c.insert("color".into(), json!(color));
        }
        if let Some(hidden) = self.hidden {
            c.insert("hidden".into(), json!(hidden));
        }
        if let Some(on) = self.in_today {
            c.insert("inToday".into(), json!(on));
        }
        if let Some(notify) = self
            .notify
            .as_deref()
            .filter(|n| event_notify_of(Some(n)) == *n)
        {
            c.insert("notify".into(), json!(notify));
        }
        if let Some(on) = self.notify_all_day {
            c.insert("notifyAllDay".into(), json!(on));
        }
        c
    }
}

/// Minutes from a finger's place, snapped and kept in the day (`minuteAt`).
#[must_use]
pub fn snapped(minute: i64) -> i64 {
    // `Math.round(minute / SNAP)`: an odd SNAP never lands on a half.
    let snapped = (minute + SNAP / 2).div_euclid(SNAP) * SNAP;
    snapped.clamp(0, DAY_MIN - SNAP)
}

/// Where a task added by a tap on the hours starts: the half hour the finger is in, kept in the day
/// (`CalendarTimeGrid.svelte`'s phone tap: `Math.floor(… * 2) * 30`, at most 23:30).
#[must_use]
pub fn new_at(minute: i64) -> i64 {
    (minute.div_euclid(30) * 30).clamp(0, DAY_MIN - 30)
}

/// How long a task added by a drag down the hours lasts: from [`new_at`] to the quarter hour after
/// where the finger was let go, a quarter hour at least, at most to midnight (`startMaking`).
#[must_use]
pub fn new_length(minute: i64, end: i64) -> i64 {
    let start = new_at(minute);
    (snapped(end) + SNAP).clamp(start + SNAP, DAY_MIN) - start
}

/// `HH:MM` for minutes from midnight (`hhmm`).
pub(crate) fn hhmm(min: i64) -> String {
    format!("{:02}:{:02}", min / 60, min % 60)
}

/// Minutes from midnight for `HH:MM` (`minutesOf`).
fn minutes_of(time: &str) -> Option<i64> {
    let (h, m) = time.split_once(':')?;
    Some(h.parse::<i64>().ok()? * 60 + m.parse::<i64>().ok()?)
}

/// The changes `event` makes to `task` (as the view has it), as `grab`'s drop passes them to
/// `change`; `None` when it changes nothing.
#[must_use]
pub fn changes(task: &Obj, event: &Event) -> Option<Obj> {
    let c = match event {
        Event::Move {
            date,
            minute,
            keep,
            exact,
            ..
        } => {
            let time = if *keep {
                task.get("start")
                    .and_then(|s| s.get("time"))
                    .cloned()
                    .unwrap_or(Value::Null)
            } else {
                minute.map_or(Value::Null, |m| {
                    json!(hhmm(if *exact {
                        m.clamp(0, DAY_MIN - 1)
                    } else {
                        snapped(m)
                    }))
                })
            };
            json!({ "start": { "date": date, "time": time }, "someday": false })
        }
        Event::Resize { end, .. } => {
            let start = task
                .get("start")
                .and_then(|s| s.get("time"))
                .and_then(Value::as_str)
                .and_then(minutes_of)?;
            let duration = (snapped(*end) - start).max(SNAP);
            // (A point, stretched to any length, gets that duration.)
            if task.get("duration").and_then(Value::as_i64) == Some(duration) {
                return None;
            }
            json!({ "duration": duration })
        }
        Event::Layers { .. }
        | Event::MakeTask { .. }
        | Event::Update { .. }
        | Event::Remove { .. }
        | Event::Restore { .. } => return None,
    };
    match c {
        Value::Object(o) => Some(o),
        _ => None,
    }
}

/// Handles an [`Event`]: starts the write on the engine.
pub fn update(
    batches: &Batches,
    screens: &Screens,
    host: &mut sync::Host,
    event: Event,
    fx: &mut Effects<'_>,
) {
    match event {
        Event::Layers { now, changes } => return layers(host, now, changes, fx),
        Event::MakeTask {
            now,
            ref key,
            ref untitled,
        } => {
            if let Some((list, values)) = screens.event_task(now, key, untitled) {
                make_task(host, now, list, values, batches.keeper(), fx);
            }
            return;
        }
        Event::Update { now, id, changes } => {
            return write(
                host,
                now,
                CalendarWrite::Update {
                    id,
                    changes: changes.fields(),
                },
                fx,
            );
        }
        Event::Remove { now, id } => {
            // Always written (the shell's Undo toast is already up): a clock out of `Date`'s
            // range is clamped into it, so the date always formats.
            let at = iso(now.clamp(-MAX_DATE_MS, MAX_DATE_MS)).unwrap_or_default();
            let changes = one("deletedAt", json!(at));
            return write(host, now, CalendarWrite::Update { id, changes }, fx);
        }
        Event::Restore { now, id } => {
            let changes = one("deletedAt", Value::Null);
            return write(host, now, CalendarWrite::Update { id, changes }, fx);
        }
        Event::Move { .. } | Event::Resize { .. } => {}
    }
    let (Event::Move { now, ref id, .. } | Event::Resize { now, ref id, .. }) = event else {
        return;
    };
    let id = id.clone();
    host.run_edit(now, fx, move |engine| async move {
        let done = match engine {
            Some(engine) => run(&engine, &id, &event).await,
            None => Err("the engine isn't open".to_owned()),
        };
        let (wrote, error) = match done {
            Ok(true) => (vec![id], None),
            Ok(false) => (Vec::new(), None),
            Err(e) => (Vec::new(), Some(e)),
        };
        let pushes = !wrote.is_empty();
        let mut out = vec![Effect::Sync(SyncOp::Done {
            call: Call::Batch {
                ids: wrote,
                undo: None,
                undid: None,
            },
            error,
        })];
        if pushes {
            out.push(Effect::Sync(SyncOp::PushSoon));
        }
        out
    });
}

/// The engine task: true when it wrote the task.
async fn run(engine: &Rc<Engine>, id: &str, event: &Event) -> Result<bool, String> {
    let engine = engine.as_ref();
    let record = engine.storage.get(id).await.map_err(|e| e.to_string())?;
    let Some(stored) = record
        .and_then(|r| r.payload)
        .filter(|p| p.get("type").and_then(Value::as_str) == Some("item"))
        .and_then(|p| p.get("fields").and_then(Value::as_object).cloned())
        .filter(|f| !truthy(f.get("deletedAt")))
    else {
        return Ok(false);
    };
    let task = as_viewed(&stored);
    let Some(changes) = changes(&task, event) else {
        return Ok(false);
    };
    let reminder = default_reminder(engine).await.map_err(|e| e.to_string())?;
    let written =
        with_default_reminder(Some(&task), &item_changes(&task, &changes), Some(&reminder));
    update_item(engine, id, written)
        .await
        .map_err(|e| e.to_string())?;
    Ok(true)
}

/// Writes [`Event::MakeTask`]'s task: `createItem` in the Inbox, with its toast and Undo.
fn make_task(
    host: &mut sync::Host,
    now: i64,
    list: String,
    values: Obj,
    keeper: UndoKeeper,
    fx: &mut Effects<'_>,
) {
    host.run_task(now, fx, move |engine| async move {
        let done = match engine {
            Some(engine) => create_item(engine.as_ref(), &list, &values, None)
                .await
                .map_err(|e| e.to_string()),
            None => Err("the engine isn't open".to_owned()),
        };
        let (ids, undo, error) = match done {
            Ok(id) => {
                let undo = keeper.created(vec![id.clone()], Toast::TaskMade { task: id.clone() });
                (vec![id], Some(undo), None)
            }
            Err(e) => (Vec::new(), None, Some(e)),
        };
        let pushes = !ids.is_empty();
        let mut out = vec![Effect::Sync(SyncOp::Done {
            call: Call::Batch {
                ids,
                undo,
                undid: None,
            },
            error,
        })];
        if pushes {
            out.push(Effect::Sync(SyncOp::PushSoon));
        }
        out
    });
}

/// Writes [`Event::Layers`]: `calendarHidden` on the settings record when it changes, and each
/// switched calendar's own `hidden` (`updateCalendar`).
fn layers(host: &mut sync::Host, now: i64, changes: Changes, fx: &mut Effects<'_>) {
    host.run_edit(now, fx, move |engine| async move {
        let done = match engine {
            Some(engine) => write_layers(&engine, &changes).await,
            None => Err("the engine isn't open".to_owned()),
        };
        let (wrote, error) = match done {
            Ok(ids) => (ids, None),
            Err(e) => (Vec::new(), Some(e)),
        };
        let pushes = !wrote.is_empty();
        let mut out = vec![Effect::Sync(SyncOp::Done {
            call: Call::Batch {
                ids: wrote,
                undo: None,
                undid: None,
            },
            error,
        })];
        if pushes {
            out.push(Effect::Sync(SyncOp::PushSoon));
        }
        out
    });
}

/// Writes an external calendar: a new one (a tried link, `createCalendar`), or changes to one
/// that's there (`updateCalendar`; none that's gone, or nothing to change, writes nothing).
/// Ends in one [`SyncOp::Done`] for [`Call::Batch`] with its id when it wrote, then a push soon.
pub fn write(host: &mut sync::Host, now: i64, w: CalendarWrite, fx: &mut Effects<'_>) {
    host.run_edit(now, fx, move |engine| async move {
        let done = match engine {
            Some(engine) => write_calendar(&engine, w).await,
            None => Err("the engine isn't open".to_owned()),
        };
        let (wrote, error) = match done {
            Ok(id) => (id.into_iter().collect::<Vec<_>>(), None),
            Err(e) => (Vec::new(), Some(e)),
        };
        let pushes = !wrote.is_empty();
        let mut out = vec![Effect::Sync(SyncOp::Done {
            call: Call::Batch {
                ids: wrote,
                undo: None,
                undid: None,
            },
            error,
        })];
        if pushes {
            out.push(Effect::Sync(SyncOp::PushSoon));
        }
        out
    });
}

/// The engine task: the id written, if any.
async fn write_calendar(engine: &Rc<Engine>, w: CalendarWrite) -> Result<Option<String>, String> {
    let engine = engine.as_ref();
    let e = |e: ensydo_kernel::sync::engine::EngineError| e.to_string();
    match w {
        CalendarWrite::Create(values) => {
            create_calendar(engine, &values).await.map(Some).map_err(e)
        }
        CalendarWrite::Update { id, changes } => {
            if changes.is_empty() {
                return Ok(None);
            }
            let record = engine.storage.get(&id).await.map_err(|e| e.to_string())?;
            let there = record
                .and_then(|r| r.payload)
                .filter(|p| p.get("type").and_then(Value::as_str) == Some("calendar"));
            let Some(payload) = there else {
                return Ok(None);
            };
            let mut changes = changes;
            // An unchanged name isn't written (the web's `next !== c.name`).
            if changes
                .get("name")
                .is_some_and(|n| payload.get("fields").and_then(|f| f.get("name")) == Some(n))
            {
                changes.remove("name");
            }
            if changes.is_empty() {
                return Ok(None);
            }
            update_fields(engine, "calendar", &id, changes)
                .await
                .map_err(e)?;
            Ok(Some(id))
        }
    }
}

/// `{ key: value }`.
fn one(key: &str, value: Value) -> Obj {
    let mut o = Obj::new();
    o.insert(key.into(), value);
    o
}

/// `Date`'s range, ±8.64e15 ms.
const MAX_DATE_MS: i64 = 8_640_000_000_000_000;

/// `new Date(now).toISOString()`.
fn iso(now: i64) -> Result<String, String> {
    #[expect(clippy::cast_precision_loss, reason = "ms of a date, far below 2^53")]
    ensydo_kernel::repo::iso_string(now as f64).map_err(|e| e.to_string())
}

async fn write_layers(engine: &Rc<Engine>, changes: &Changes) -> Result<Vec<String>, String> {
    let engine = engine.as_ref();
    let e = |e: ensydo_kernel::sync::engine::EngineError| e.to_string();
    let mut ids = Vec::new();
    let fields = settings_fields(engine).await.map_err(e)?;
    let current: Vec<String> = fields
        .as_ref()
        .and_then(|f| f.get("calendarHidden"))
        .and_then(Value::as_array)
        .map(|a| {
            a.iter()
                .filter_map(Value::as_str)
                .map(str::to_owned)
                .collect()
        })
        .unwrap_or_default();
    if let Some(hidden) = hidden_after(&current, changes) {
        let mut c = Obj::new();
        c.insert("calendarHidden".into(), json!(hidden));
        update_settings(engine, &c).await.map_err(e)?;
        ids.push(settings_record_id(engine).await.map_err(e)?);
    }
    for (id, hidden) in calendars_after(changes) {
        // Only a calendar that's there and switches (`c.hidden === on`): Show all leaves the
        // shown ones as they are.
        let record = engine.storage.get(&id).await.map_err(|e| e.to_string())?;
        let Some(fields) = record
            .and_then(|r| r.payload)
            .filter(|p| p.get("type").and_then(Value::as_str) == Some("calendar"))
            .and_then(|p| p.get("fields").and_then(Value::as_object).cloned())
            .filter(|f| !truthy(f.get("deletedAt")))
        else {
            continue;
        };
        if truthy(fields.get("hidden")) == hidden {
            continue;
        }
        let mut c = Obj::new();
        c.insert("hidden".into(), json!(hidden));
        update_fields(engine, "calendar", &id, c).await.map_err(e)?;
        ids.push(id);
    }
    Ok(ids)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn task(v: Value) -> Obj {
        match v {
            Value::Object(o) => o,
            _ => Obj::new(),
        }
    }

    fn moved(minute: Option<i64>) -> Event {
        Event::Move {
            now: 0,
            id: "t".into(),
            date: "2026-12-18".into(),
            minute,
            keep: false,
            exact: false,
        }
    }

    #[test]
    fn a_move_snaps_to_the_quarter_hour_and_stays_in_the_day() {
        let t = task(json!({ "someday": true }));
        let c = changes(&t, &moved(Some(9 * 60 + 8))).unwrap();
        assert_eq!(c["start"], json!({ "date": "2026-12-18", "time": "09:15" }));
        assert_eq!(c["someday"], json!(false));
        let late = changes(&t, &moved(Some(DAY_MIN + 40))).unwrap();
        assert_eq!(late["start"]["time"], json!("23:45"));
        let early = changes(&t, &moved(Some(-30))).unwrap();
        assert_eq!(early["start"]["time"], json!("00:00"));
    }

    /// `calendar-layout.test.ts` "snaps positions to 15 minutes within the day" (`minuteAt` at
    /// 48 px an hour), its pixels as minutes: 48·9 + 10 px is 552.5 minutes.
    #[test]
    fn a_new_task_starts_at_the_half_hour_under_the_finger() {
        assert_eq!(new_at(9 * 60 + 40), 9 * 60 + 30);
        assert_eq!(new_at(9 * 60 + 29), 9 * 60);
        assert_eq!(new_at(-3), 0);
        assert_eq!(new_at(24 * 60 - 1), 23 * 60 + 30);
    }

    /// `startMaking`'s `end`: `max(start + 15, min(1440, minuteAt(y) + 15))`.
    #[test]
    fn a_new_task_dragged_down_lasts_to_the_quarter_hour_after_the_finger() {
        assert_eq!(new_length(9 * 60 + 10, 10 * 60 + 20), 90);
        assert_eq!(
            new_length(9 * 60 + 10, 9 * 60),
            15,
            "dragged up: a quarter hour"
        );
        assert_eq!(new_length(23 * 60 + 40, 30 * 60), 30, "to midnight at most");
    }

    #[test]
    fn snapped_is_the_webs_minute_at() {
        assert_eq!(snapped(0), 0);
        assert_eq!(snapped(552), 9 * 60 + 15);
        assert_eq!(snapped(553), 9 * 60 + 15);
        assert_eq!(snapped(-25), 0);
        assert_eq!(snapped(30 * 60), DAY_MIN - SNAP);
    }

    #[test]
    fn a_move_to_the_all_day_row_takes_the_time_away() {
        let t = task(json!({ "start": { "date": "2026-12-17", "time": "10:00" } }));
        let c = changes(&t, &moved(None)).unwrap();
        assert_eq!(c["start"], json!({ "date": "2026-12-18", "time": null }));
    }

    /// A month's day: the web's `time: d.task.start?.time ?? null`.
    #[test]
    fn a_move_to_a_months_day_keeps_its_time() {
        let keep = Event::Move {
            now: 0,
            id: "t".into(),
            date: "2026-12-18".into(),
            minute: Some(60),
            keep: true,
            exact: false,
        };
        let timed = task(json!({ "start": { "date": "2026-12-17", "time": "10:00" } }));
        assert_eq!(
            changes(&timed, &keep).unwrap()["start"],
            json!({ "date": "2026-12-18", "time": "10:00" })
        );
        let untimed = task(json!({ "someday": true }));
        assert_eq!(
            changes(&untimed, &keep).unwrap()["start"],
            json!({ "date": "2026-12-18", "time": null })
        );
    }

    #[test]
    fn a_resize_snaps_its_end_and_lasts_at_least_a_quarter_hour() {
        let t = task(json!({ "start": { "date": "2026-12-17", "time": "10:00" }, "duration": 30 }));
        let resize = |end| Event::Resize {
            now: 0,
            id: "t".into(),
            end,
        };
        assert_eq!(
            changes(&t, &resize(11 * 60 + 20)).unwrap()["duration"],
            json!(75)
        );
        assert_eq!(changes(&t, &resize(9 * 60)).unwrap()["duration"], json!(15));
        assert_eq!(changes(&t, &resize(10 * 60 + 28)), None, "same length");
        let untimed = task(json!({ "start": { "date": "2026-12-17", "time": null } }));
        assert_eq!(changes(&untimed, &resize(600)), None);
    }

    #[test]
    fn plan_modes_placing_keeps_the_minute() {
        let t = task(json!({}));
        let place = |minute| Event::Move {
            now: 0,
            id: "t".into(),
            date: "2026-12-18".into(),
            minute: Some(minute),
            keep: false,
            exact: true,
        };
        // A free stretch from 10:20 (an event ends then): not 10:15, under the event.
        let c = changes(&t, &place(10 * 60 + 20)).unwrap();
        assert_eq!(c["start"], json!({ "date": "2026-12-18", "time": "10:20" }));
        let late = changes(&t, &place(DAY_MIN + 5)).unwrap();
        assert_eq!(late["start"]["time"], json!("23:59"));
        let read = |v: Value| serde_json::from_value::<crate::core::Event>(v).unwrap();
        assert_eq!(
            read(
                json!({ "feature": "calendar", "event": "move", "now": 0, "id": "t",
                         "date": "2026-12-18", "minute": 620, "exact": true })
            ),
            crate::core::Event::Calendar(place(620))
        );
    }

    #[test]
    fn the_native_apps_events_read() {
        let read = |v: Value| serde_json::from_value::<crate::core::Event>(v).unwrap();
        let m = read(
            json!({ "feature": "calendar", "event": "move", "now": 1, "id": "t", "date": "2026-12-18", "minute": null }),
        );
        assert_eq!(
            m,
            crate::core::Event::Calendar(Event::Move {
                now: 1,
                id: "t".into(),
                date: "2026-12-18".into(),
                minute: None,
                keep: false,
                exact: false,
            })
        );
        let r = read(
            json!({ "feature": "calendar", "event": "resize", "now": 1, "id": "t", "end": 615 }),
        );
        assert_eq!(
            r,
            crate::core::Event::Calendar(Event::Resize {
                now: 1,
                id: "t".into(),
                end: 615
            })
        );
    }
}
