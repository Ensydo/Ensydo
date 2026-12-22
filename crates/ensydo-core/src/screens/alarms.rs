//! The reminders a phone fires itself (task 9XB7nBy1): what the native app's alarm shows and
//! when its next alarm goes off, with the app closed and offline. The Capacitor app's snapshot
//! carried the same (`apps/web` `native/snapshot.ts`: the reminders of the last 12 h and of the
//! next 35 days); the native app's shell schedules these and shows them, and computes no time.
//!
//! Worked out from the records as they are (the TS core's `reminders.ts` `reminderTimeline`,
//! the kernel's [`reminder_timeline`]): routines' times, the streak reminder, tasks' start and
//! deadline reminders and snoozes. Those of the last 12 h are the ones that fired and still wait
//! (the task still open, the routine not done today), so a reminder the phone missed (switched
//! off, no alarm) shows once it can. Fixtures: `fixtures/reminders.fixture.json` (`alarms`),
//! written by `apps/web/src/lib/rust-reminders-fixtures.test.ts`.
//!
//! The daily overdue nudge (`nudge.ts`, the web's `native/snapshot.ts`) rides along: each
//! morning's nudge over the same days, with what's overdue then as the records are now, which
//! the shell words (`nudge-text.ts`) and shows. The nudge needs every task, so it's worked out
//! only when the alarms are, and those again only when a dated task changes ([`concerns`]).
//!
//! External calendars' event reminders ride along too (Rv6Ratd8, `calendars.svelte.ts`
//! `storeReminders`, the kernel's `event_reminders`): worked out from the occurrences the core
//! keeps of each shown calendar that notifies, over the same days, so they fire with the app
//! closed. A calendar's fetch, or a change to its record (its setting, hidden, removed), works
//! the alarms out again, and those of a calendar that no longer notifies are gone.

use std::collections::BTreeSet;

use ensydo_kernel::habits::HabitRecord;
use ensydo_kernel::nudge::{candidates, mornings_from, nudge_setting, overdue_head};
use ensydo_kernel::reminders::{
    REMINDER_HORIZON_DAYS, Scheduled, Source, TimelineEntry, reminder_timeline, scheduled_reminders,
};
use ensydo_kernel::tasks::Obj;
use ensydo_kernel::view::ViewData;
use ensydo_kernel::zone::Zone as _;
use serde::{Deserialize, Serialize};
use serde_json::Value;

use super::Cx;
use super::arrange::plain_title;
use super::reminders::{Subject, subject};
use super::row::{DateFact, fact_on};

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

/// Task titles a nudge names; the rest are counted (`nudge-text.ts` `NUDGE_TITLES`).
pub const NUDGE_TITLES: usize = 4;

/// One morning's overdue nudge: when, and what's overdue then.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Nudge {
    /// When it fires (ms).
    pub at: i64,
    /// Its day (`YYYY-MM-DD`): the alarm's occurrence.
    pub date: String,
    /// Its wall-clock time (`YYYY-MM-DDTHH:mm`): the nudge's time is floating.
    pub local: String,
    /// How many tasks are overdue.
    pub tasks: usize,
    /// The first [`NUDGE_TITLES`] of them, oldest first, as plain text (empty: untitled).
    pub titles: Vec<String>,
    /// The routines behind, the longest first.
    pub routines: Vec<NudgeRoutine>,
}

/// A routine behind in a nudge.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct NudgeRoutine {
    /// Its name (empty: untitled).
    pub name: String,
    /// `due` (a chore past due) or `missed` (a Do routine's due days missed).
    pub why: String,
    /// Days past due, or due days missed in a row.
    pub days: i64,
}

/// An external calendar's event reminder (Rv6Ratd8, `event-reminders.ts` `EventReminder`, the
/// web's `native/snapshot.ts`): no Done or Snooze, a tap opens the app. Never in a log: it
/// carries the event's title.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct EventAlarm {
    /// `event:<calendar id>/<occurrence key>` (`EVENT_ITEM_PREFIX`).
    pub id: String,
    /// When it fires (ms), in the zone the core was given.
    pub at: i64,
    /// Its wall-clock time (`YYYY-MM-DDTHH:mm`) for an all-day event's (9:00 wherever the phone
    /// is, like a dated task's); `None` for a timed one's, which is at an instant.
    pub local: Option<String>,
    /// Which occurrence: the day it starts (`YYYY-MM-DD`, local).
    pub occ: String,
    /// SUMMARY, as the feed has it ('' if none: the shell says "Untitled").
    pub title: String,
    /// The calendar's name (the notification's header).
    pub calendar: String,
    /// Where; `None` when blank.
    pub location: Option<String>,
    /// An all-day event.
    pub all_day: bool,
    /// When it starts, seen from the reminder's day (`eventLine`): its day, and its time when
    /// it's timed.
    pub start: DateFact,
}

/// The kernel's `EventReminder` (JSON) as an [`EventAlarm`]; `None` when it isn't one.
fn event_alarm(r: &serde_json::Map<String, Value>, cx: &Cx) -> Option<EventAlarm> {
    let at = r.get("at")?.as_f64()?;
    let all_day = r.get("allDay").and_then(Value::as_bool).unwrap_or(false);
    let today = cx.tz.local_date(at);
    let (date, time) = if all_day {
        (r.get("start")?.as_str()?.to_owned(), None)
    } else {
        let start = r.get("start")?.as_f64()?;
        (cx.tz.local_date(start), Some(cx.tz.local_time(start)))
    };
    let text = |k: &str| r.get(k).and_then(Value::as_str).unwrap_or_default();
    #[expect(clippy::cast_possible_truncation, reason = "ms of a date, whole")]
    Some(EventAlarm {
        id: text("id").to_owned(),
        at: at as i64,
        local: all_day.then(|| format!("{today}T{}", cx.tz.local_time(at))),
        start: fact_on(&date, time, &today)?,
        occ: date,
        title: text("title").to_owned(),
        calendar: text("calendar").to_owned(),
        location: Some(text("location").trim())
            .filter(|l| !l.is_empty())
            .map(str::to_owned),
        all_day,
    })
}

/// The reminders this device fires, earliest first.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Alarms {
    /// From 12 h ago (those that fired and still wait) to [`REMINDER_HORIZON_DAYS`] ahead.
    pub reminders: Vec<Alarm>,
    /// The overdue nudges from 12 h back (those that fired and still wait) on, earliest first; none when the nudge is off or nothing will be
    /// overdue.
    #[serde(default)]
    pub nudges: Vec<Nudge>,
    /// The shown calendars' event reminders over the same days, earliest first; none for a
    /// calendar that's hidden, removed or set to off.
    #[serde(default)]
    pub events: Vec<EventAlarm>,
    /// The first one still to come (a reminder or a nudge): a tick then works the list out
    /// again from that moment.
    pub next_change_at: Option<f64>,
}

/// The alarms at `cx.now`, from the records that have a part in reminders (any others are
/// passed over), the nudges from `all` the records, but for lists in `watched`, and the
/// calendars' event reminders `events` gives over the alarms' days (the kernel's
/// `eventReminders`, from [`LOOK_BACK_MS`] back to [`REMINDER_HORIZON_DAYS`] ahead).
#[must_use]
pub fn build(
    records: &[HabitRecord<'_>],
    all: &[HabitRecord<'_>],
    watched: &BTreeSet<String>,
    view: &ViewData,
    cx: &Cx,
    events: &dyn Fn(f64, f64) -> Vec<serde_json::Map<String, Value>>,
) -> Alarms {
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
    let nudges = nudges_of(all, watched, cx);
    // The same days as the reminders': from 12 h back to the horizon ahead.
    let events: Vec<EventAlarm> = events(now - LOOK_BACK_MS, (LOOK_BACK_MS + ahead) / DAY_MS)
        .iter()
        .filter_map(|r| event_alarm(r, cx))
        .collect();
    #[expect(clippy::cast_precision_loss, reason = "ms, < 2^53")]
    let next_change_at = reminders
        .iter()
        .map(|a| a.at)
        .find(|&at| at > now)
        .into_iter()
        .chain(nudges.iter().map(|n| n.at as f64).find(|&at| at > now))
        .chain(events.iter().map(|e| e.at as f64).find(|&at| at > now))
        .min_by(f64::total_cmp);
    Alarms {
        reminders,
        nudges,
        events,
        next_change_at,
    }
}

/// The nudges over the alarms' days (`snapshot.ts`: `HORIZON_DAYS + 1` from 12 h back), each with
/// what's overdue then: how many tasks, the first [`NUDGE_TITLES`] of them, the routines behind.
fn nudges_of(all: &[HabitRecord<'_>], watched: &BTreeSet<String>, cx: &Cx) -> Vec<Nudge> {
    #[expect(clippy::cast_precision_loss, reason = "a few days")]
    let days = (REMINDER_HORIZON_DAYS + 1) as f64;
    let text = |v: &Value| v.as_str().map(plain_title).unwrap_or_default();
    // From 12 h back, as the reminders: one the phone missed (switched off, the alarm late)
    // still shows once it can. The candidates are worked out once for every morning.
    let mut c = candidates(all, watched);
    let setting = nudge_setting(all);
    let week = cx.week_start;
    let mornings = mornings_from(&mut c, cx.now - LOOK_BACK_MS, week, days, &setting, &cx.tz)
        .unwrap_or_default();
    mornings
        .into_iter()
        .filter_map(|t| {
            let (count, o) = overdue_head(&mut c, &t.date, week, NUDGE_TITLES).ok()?;
            Some((t, count, o))
        })
        .filter(|(_, count, o)| *count > 0 || !o.routines.is_empty())
        .map(|(t, count, o)| {
            #[expect(clippy::cast_possible_truncation, reason = "a finite time in ms")]
            let at = t.at as i64;
            Nudge {
                at,
                local: format!("{}T{}", cx.tz.local_date(t.at), cx.tz.local_time(t.at)),
                date: t.date,
                tasks: count,
                titles: o.tasks.iter().map(|t| text(&t.title)).collect(),
                routines: o
                    .routines
                    .iter()
                    .map(|r| NudgeRoutine {
                        name: text(&r.name),
                        why: r.why.to_owned(),
                        days: r.days,
                    })
                    .collect(),
            }
        })
        .collect()
}

/// `protocol.ts` `MAX_SCHEDULED_REMINDERS`: the most the server takes of each kind.
pub const MAX_SCHEDULED: f64 = 2000.0;

/// What the server is told of this user's reminders (`reminders.ts` `uploadReminders`, a1jkqT0O):
/// when each fires, so it can send them (Web Push, the reminder emails) to the user's other
/// devices and inbox. The server only gets each one's time and a token made with the reminder
/// key ([`crate::features::reminder`]), never which task.
#[derive(Debug, Clone, PartialEq)]
pub struct Schedule {
    /// The coming reminders of tasks and routines and the overdue nudges, the nearest
    /// [`MAX_SCHEDULED`] (`scheduledReminders`): what each is of (the task's, the routine's id,
    /// `NUDGE_ITEM`) and when (ISO).
    pub reminders: Vec<Scheduled>,
    /// The calendars' event reminders this device works out (`storeReminders`' `eventReminders`:
    /// from a day back by the hour, to the horizon), as `(id, ms)`; `None` while the kept
    /// calendar files aren't read yet (the server keeps what it has then).
    pub events: Option<Vec<(String, f64)>>,
}

impl super::Screens {
    /// The [`Schedule`] at `now` from the records as they are, as the web's sync loop uploads it
    /// after each sync (its `reminding` records: those with a part in reminders); `None` before
    /// every record was read.
    pub(crate) fn reminder_schedule(&self, now: i64) -> Option<Schedule> {
        let cx = self.cx.as_ref().filter(|_| self.loaded)?;
        let v = self.builder.view();
        let records: Vec<HabitRecord<'_>> = self
            .reminder_ids
            .iter()
            .filter_map(|id| self.builder.get(id))
            .map(|r| HabitRecord {
                id: &r.id,
                space_id: &r.space_id,
                payload: r.payload.as_ref(),
            })
            .collect();
        #[expect(clippy::cast_precision_loss, reason = "ms, < 2^53")]
        let at = now as f64;
        let watched = watched_lists(&self.spaces);
        let reminders = scheduled_reminders(
            &records,
            at,
            MAX_SCHEDULED,
            cx.week_start,
            &[],
            &watched,
            &cx.tz,
        )
        .ok()?;
        const HOUR_MS: f64 = 3_600_000.0;
        let events = super::calendars::events_known(&self.calendars, v).then(|| {
            #[expect(clippy::cast_precision_loss, reason = "a few days")]
            let days = (REMINDER_HORIZON_DAYS + 1) as f64;
            let from = (at / HOUR_MS).floor() * HOUR_MS - DAY_MS;
            super::calendars::event_alarms(&self.calendars, v, cx, from, days)
                .iter()
                .filter_map(|r| Some((r.get("id")?.as_str()?.to_owned(), r.get("at")?.as_f64()?)))
                .collect()
        });
        Some(Schedule { reminders, events })
    }
}

/// The lists this user only watches (`nudge.ts` `watchedLists`): no nudge for them (6p0xZrPZ).
#[must_use]
pub fn watched_lists(spaces: &[ensydo_types::protocol::SpaceInfo]) -> BTreeSet<String> {
    use ensydo_types::protocol::{SpaceKind, SpaceRole};
    spaces
        .iter()
        .filter(|s| s.kind == SpaceKind::List && s.role == SpaceRole::Viewer)
        .map(|s| s.id.clone())
        .collect()
}

/// Whether a change to task `t` (the view's, as it was or is now) can move the alarms: it has
/// reminders, or a start or a deadline (it can be overdue, for the nudge). The alarms are shown
/// for as long as the core runs, so a write to any other task keeps them as they are instead of
/// working the timeline out again.
#[must_use]
pub fn concerns(t: &Obj) -> bool {
    let some = |k: &str| {
        t.get(k)
            .and_then(Value::as_array)
            .is_some_and(|a| !a.is_empty())
    };
    let dated = |k: &str| t.get(k).is_some_and(|v| !v.is_null());
    some("reminders") || some("deadlineReminders") || dated("start") || dated("deadline")
}
