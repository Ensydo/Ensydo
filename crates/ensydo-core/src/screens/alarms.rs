//! The reminders a phone fires itself (task 9XB7nBy1): what the native app's alarm shows and
//! when its next alarm goes off, with the app closed and offline. The Capacitor app's snapshot
//! carried the same (`apps/web` `native/snapshot.ts`: the reminders of the last 12 h and of the
//! next 35 days); the native app's shell schedules these and shows them, and computes no time.
//!
//! Worked out from the records as they are (`packages/core` `reminders.ts` `reminderTimeline`,
//! the kernel's [`reminder_timeline`]): routines' times, the streak reminder, tasks' start and
//! deadline reminders and snoozes. Those of the last 12 h are the ones that fired and still wait
//! (the task still open, the routine not done today), so a reminder the phone missed (switched
//! off, no alarm) shows once it can. Fixtures: `fixtures/reminders.fixture.json` (`alarms`),
//! written by `apps/web/src/lib/rust-reminders-fixtures.test.ts`.

use ensydo_kernel::habits::HabitRecord;
use ensydo_kernel::reminders::{REMINDER_HORIZON_DAYS, Source, TimelineEntry, reminder_timeline};
use ensydo_kernel::tasks::Obj;
use ensydo_kernel::view::ViewData;
use ensydo_kernel::zone::Zone as _;
use serde::{Deserialize, Serialize};
use serde_json::Value;

use super::Cx;
use super::reminders::{Subject, subject};

/// How far back reminders still show: the Capacitor app's `LOOK_BACK_MS` (`Reminders.kt`).
pub const LOOK_BACK_MS: f64 = 12.0 * 3_600_000.0;
const DAY_MS: f64 = 86_400_000.0;

/// One reminder to fire.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Alarm {
    /// The task's or the routine's id.
    pub id: String,
    /// When it fires (ms), in the zone the core was given.
    pub at: f64,
    /// What for: `start`, `deadline`, `snooze`, `habit`, `streak`.
    pub source: String,
    /// Which occurrence: a task's start date (empty without one), a routine's day.
    pub occ: String,
    /// Its wall-clock time (`YYYY-MM-DDTHH:mm`) when it's floating (due dates and routines'
    /// times are, a snooze isn't): shown once by it, so a zone change doesn't show it again, and
    /// after travelling east one whose time has now passed here still shows.
    pub local: Option<String>,
    /// What it's of; `None` when that isn't in the view.
    pub subject: Option<Subject>,
}

/// The reminders this device fires, earliest first.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Alarms {
    /// From 12 h ago (those that fired and still wait) to [`REMINDER_HORIZON_DAYS`] ahead.
    pub reminders: Vec<Alarm>,
    /// The first one still to come: a tick then works the list out again from that moment.
    pub next_change_at: Option<f64>,
}

/// The alarms at `cx.now`, from the records that have a part in reminders (any others are
/// passed over).
#[must_use]
pub fn build(records: &[HabitRecord<'_>], view: &ViewData, cx: &Cx) -> Alarms {
    let now = cx.now;
    #[expect(clippy::cast_precision_loss, reason = "a few days")]
    let ahead = REMINDER_HORIZON_DAYS as f64 * DAY_MS;
    let timeline = reminder_timeline(
        records,
        now - LOOK_BACK_MS,
        now + ahead,
        now,
        cx.week_start,
        &cx.tz,
    )
    .unwrap_or_default();
    let alarm = |e: &TimelineEntry| Alarm {
        id: e.id.clone(),
        at: e.at,
        source: e.source.name().to_owned(),
        occ: e.occ.clone(),
        local: (e.source != Source::Snooze)
            .then(|| format!("{}T{}", cx.tz.local_date(e.at), cx.tz.local_time(e.at))),
        subject: subject(view, e),
    };
    let reminders: Vec<Alarm> = timeline.iter().map(alarm).collect();
    let next_change_at = reminders.iter().map(|a| a.at).find(|&at| at > now);
    Alarms {
        reminders,
        next_change_at,
    }
}

/// Whether a change to task `t` (the view's, as it was or is now) can move the alarms: it has
/// reminders. The alarms are shown for as long as the core runs, so a write to any other task
/// keeps them as they are instead of working the timeline out again.
#[must_use]
pub fn concerns(t: &Obj) -> bool {
    let some = |k: &str| {
        t.get(k)
            .and_then(Value::as_array)
            .is_some_and(|a| !a.is_empty())
    };
    some("reminders") || some("deadlineReminders")
}
