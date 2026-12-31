//! The reminders a phone fires itself (task 9XB7nBy1): what the native app's alarm shows and
//! when its next alarm goes off, with the app closed and offline. The Capacitor app's snapshot
//! carried the same (`apps/web` `native/snapshot.ts`: the reminders of the last 12 h and of the
//! next 35 days); the native app's shell schedules these and shows them, and computes no time.
//!
//! Worked out from the records as they are (the TS core's `reminders.ts` `reminderTimeline`,
//! the kernel's [`asking_timeline`], with those that keep asking): routines' times, the streak reminder, tasks' start and
//! deadline reminders and snoozes. Those of the last 12 h are the ones that fired and still wait
//! (the task still open, the routine not done today), so a reminder the phone missed (switched
//! off, no alarm) shows once it can, but for one seen on another device (`reminderSeen`: tapped,
//! swiped away, Done or Snooze there). Fixtures: `fixtures/reminders.fixture.json` (`alarms`),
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

use std::collections::{BTreeMap, BTreeSet};

use ensydo_kernel::asking::{self, asking_timeline};
use ensydo_kernel::habits::HabitRecord;
use ensydo_kernel::nudge::{candidates, mornings_from, nudge_setting, overdue_head};
use ensydo_kernel::reminders::{
    REMINDER_HORIZON_DAYS, Scheduled, Source, TimelineEntry, scheduled_reminders,
};
use ensydo_kernel::routines::{Track, day_progress};
use ensydo_kernel::tasks::Obj;
use ensydo_kernel::view::ViewData;
use ensydo_kernel::zone::Zone as _;
use serde::{Deserialize, Serialize};
use serde_json::Value;

use super::Cx;
use super::arrange::plain_title;
use super::glance::time_format;
use super::reminders::{Note, Subject, counts_to, note, reminded_earlier, subject};
use super::routine_taps::step_of;
use super::row::{DateFact, fact_on};
use super::watch;

/// How far back reminders still show: the Capacitor app's `LOOK_BACK_MS` (`Reminders.kt`).
pub const LOOK_BACK_MS: f64 = 12.0 * 3_600_000.0;
const DAY_MS: f64 = 86_400_000.0;

/// How far back what was seen is told, counted from when the reminder fired: a notification that
/// has been on screen for longer stays.
pub const SEEN_MS: f64 = 35.0 * DAY_MS;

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
    /// What its notification says under the title (`reminder-text.ts` `taskLine`,
    /// `routineLine`): the facts, the shell words them. A routine's counts are in taps.
    pub note: Note,
    /// The start's or the deadline's wall clock (`YYYY-MM-DDTHH:mm`) while it's still ahead of
    /// the reminder: its notification counts down to it (`countdownTo`).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub until: Option<String>,
    /// The start of a task's description as plain text, for the opened notification. Content:
    /// never in a log.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub notes: Option<String>,
    /// Without a description, its checklist's progress.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub checked: Option<Progress>,
    /// A routine's goal for the day in taps, when it's more than one.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub goal: Option<Progress>,
    /// Its task keeps asking until it's done or put off (BgjFBfdv): where it stands. `None` for
    /// one that comes once.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub asked: Option<Asked>,
}

/// Where a reminder that keeps asking stands, for "Asked at 8:00 and 8:10. Asks again at 8:20.".
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Asked {
    /// How many times it asked, this one included: 1 is the reminder itself.
    pub times: u32,
    /// When it asked first (`HH:MM`, local).
    pub first: String,
    /// When it asks this time (`HH:MM`, local).
    pub now: String,
    /// When it asks again (`HH:MM`, local); `None`: this is the last time.
    pub next: Option<String>,
    /// How long after this one it asks again (ms), with [`Self::next`]: once that's past, this one
    /// has nothing left to say, and only the newer one shows.
    pub next_in: Option<f64>,
}

impl Asked {
    /// `a` of a reminder that asks at `at` (ms), on the clock of `tz`.
    #[must_use]
    pub fn of(a: &asking::Asked, at: f64, tz: &super::zone::Tz) -> Self {
        Self {
            times: a.before + 1,
            first: tz.local_time(a.first),
            now: tz.local_time(at),
            next: a.next.map(|n| tz.local_time(n)),
            next_in: a.next.map(|n| n - at),
        }
    }
}

/// So many done, of so many.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Progress {
    /// Done.
    pub done: usize,
    /// Of.
    pub total: usize,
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

/// The reminders of a task or a routine seen, up to one.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct SeenUntil {
    /// The task's or the routine's id.
    pub id: String,
    /// When the latest one seen fired (ms).
    pub at: f64,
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
    /// The latest reminder seen of each task and routine, here or on another device
    /// (`remindersSeen`), of the last [`SEEN_MS`]: those still on screen go (the web's `finished`).
    #[serde(default)]
    pub seen: Vec<SeenUntil>,
    /// The first one still to come (a reminder or a nudge): a tick then works the list out
    /// again from that moment.
    pub next_change_at: Option<f64>,
    /// The clock its times are shown on: the synced setting, `auto`, `24` or `12`.
    pub time_format: String,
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
    settings: Option<&Obj>,
    cx: &Cx,
    events: &dyn Fn(f64, f64) -> Vec<serde_json::Map<String, Value>>,
) -> Alarms {
    let now = cx.now;
    #[expect(clippy::cast_precision_loss, reason = "a few days")]
    let ahead = REMINDER_HORIZON_DAYS as f64 * DAY_MS;
    let timeline = asking_timeline(
        records,
        now - LOOK_BACK_MS,
        now + ahead,
        now,
        cx.week_start,
        &cx.tz,
    )
    .unwrap_or_default();
    // What a repeat's or a routine's many alarms share is worked out once.
    let mut details: BTreeMap<&str, Details> = BTreeMap::new();
    let mut tracks: BTreeMap<&str, Option<Tapped<'_>>> = BTreeMap::new();
    let mut reminders: Vec<Alarm> = Vec::with_capacity(timeline.len());
    let seen_until = |id: &str| view.reminders_seen.get(id).and_then(Value::as_f64);
    for asking::Entry { entry: e, asked } in &timeline {
        // It has asked again since: only the newest shows, so a phone that was off rings once.
        if asked.and_then(|a| a.next).is_some_and(|next| next <= now) {
            continue;
        }
        // Seen on another device: not shown here any more. (One still to come is never seen.)
        if e.at <= now && seen_until(&e.id).is_some_and(|at| at >= e.at) {
            continue;
        }
        let habit = e.kind == "habit";
        let (note, goal) = if habit {
            let track = tracks
                .entry(&e.id)
                .or_insert_with(|| Tapped::of(view, &e.id));
            routine_said(track.as_ref(), e, cx)
        } else {
            (note(view, e, cx), None)
        };
        let more = if habit {
            Details::default()
        } else {
            details
                .entry(&e.id)
                .or_insert_with(|| Details::of(view.tasks.get(&e.id)))
                .clone()
        };
        reminders.push(Alarm {
            id: e.id.clone(),
            at: e.at,
            source: e.source.name().to_owned(),
            occ: e.occ.clone(),
            local: (e.source != Source::Snooze)
                .then(|| format!("{}T{}", cx.tz.local_date(e.at), cx.tz.local_time(e.at))),
            subject: subject(view, e),
            note,
            until: counts_to(view, e, cx),
            notes: more.notes,
            checked: more.checked,
            goal,
            asked: asked.as_ref().map(|a| Asked::of(a, e.at, &cx.tz)),
        });
    }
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
    let seen = view
        .reminders_seen
        .iter()
        .filter_map(|(id, at)| Some((id, at.as_f64()?)))
        .filter(|&(_, at)| at > now - SEEN_MS)
        .map(|(id, at)| SeenUntil { id: id.clone(), at })
        .collect();
    Alarms {
        reminders,
        nudges,
        events,
        seen,
        next_change_at,
        time_format: time_format(settings),
    }
}

/// What a task's opened notification adds (`snapshot.ts` `expanded`): its description's start,
/// else its checklist's progress.
#[derive(Clone, Default)]
struct Details {
    notes: Option<String>,
    checked: Option<Progress>,
}

impl Details {
    fn of(t: Option<&Obj>) -> Self {
        let notes = t.and_then(watch::notes);
        let checked = t
            .filter(|_| notes.is_none())
            .and_then(watch::checked)
            .map(|(done, total)| Progress { done, total });
        Self { notes, checked }
    }
}

/// A routine of the view with its track and how much a tap adds.
struct Tapped<'a> {
    routine: &'a Obj,
    track: Track,
    step: f64,
}

impl<'a> Tapped<'a> {
    fn of(view: &'a ViewData, id: &str) -> Option<Self> {
        let routine = view
            .habits
            .iter()
            .find(|h| h.get("id").and_then(Value::as_str) == Some(id))?;
        Some(Self {
            routine,
            track: Track::from_json(routine.get("data").unwrap_or(&Value::Null)),
            step: step_of(routine),
        })
    }
}

/// A routine's line on its notification (`routineLine`), for its own day, a coming one too, and
/// its goal then: both in taps (`snapshot.ts`: 20 pages, 5 a tap, are 4).
fn routine_said(t: Option<&Tapped<'_>>, e: &TimelineEntry, cx: &Cx) -> (Note, Option<Progress>) {
    let streak = e.source == Source::Streak;
    let Some(t) = t else {
        let note = if streak {
            Note::RoutineStreak
        } else {
            Note::Routine
        };
        return (note, None);
    };
    let day = cx.tz.local_date(e.at);
    let target = (day_progress(&t.track, &day).need / t.step).ceil();
    let checked_in = t.track.data.checkins.get(&day).map_or(0.0, |d| d.count);
    let count = (checked_in / t.step).floor();
    let note = if streak {
        Note::RoutineStreak
    } else if target > 1.0 && count > 0.0 {
        Note::RoutineGoal { count, target }
    } else if reminded_earlier(t.routine, e, cx) {
        Note::RoutineOpen
    } else {
        Note::Routine
    };
    #[expect(
        clippy::cast_possible_truncation,
        clippy::cast_sign_loss,
        reason = "whole and not negative; `as` stops at the type's ends"
    )]
    let goal = (target > 1.0).then_some(Progress {
        done: count.max(0.0) as usize,
        total: target as usize,
    });
    (note, goal)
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
