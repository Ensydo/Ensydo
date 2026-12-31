//! Port of the TS core's `reminders.ts`: when tasks' and habits' reminders fire, worked out
//! from the decrypted records (nothing is logged), the schedule the server gets as opaque
//! tokens, and which records have a part in them. Times are ms; the host's zone comes in as a
//! [`Zone`]. Tests: `reminders.test.ts` on the shim, and below.

use std::collections::BTreeSet;

use indexmap::IndexMap;
use serde_json::{Map, Value, json};

use crate::asking::asking_timeline;
use crate::dates::add_days;
use crate::habits::{HabitError, HabitRecord, shift_date};
use crate::js::{cmp_utf16, distinct, to_number, truthy};
use crate::nudge::{Habit, NUDGE_ITEM, nudge_setting, nudge_times};
use crate::repeat::{
    RepeatError, Rule, advance, anchored, dates_only, join_repeat, next_occurrence,
};
use crate::repo::{iso_string, parse_date};
use crate::routines::{day_progress, is_due_on};
use crate::streak_reminder::{StreakSetting, streak_ends_on, streak_fire_times, streak_setting_of};
use crate::zone::Zone;

type Obj = Map<String, Value>;

/// A date that isn't one, where JS throws a `RangeError`.
#[derive(Debug, thiserror::Error, PartialEq, Eq)]
pub enum ReminderError {
    /// `Invalid time value`
    #[error("Invalid time value")]
    InvalidDate,
}

impl From<HabitError> for ReminderError {
    fn from(_: HabitError) -> Self {
        Self::InvalidDate
    }
}

impl From<RepeatError> for ReminderError {
    fn from(_: RepeatError) -> Self {
        Self::InvalidDate
    }
}

type Result<T> = std::result::Result<T, ReminderError>;

/// `REMINDER_HORIZON_DAYS`: how many days ahead habits' and on-schedule repeats' reminders are
/// worked out.
pub const REMINDER_HORIZON_DAYS: i64 = 35;
/// A repeat's occurrences in the schedule, at most: a daily one over the horizon.
const MAX_OCCURRENCES: f64 = 37.0;
const DAY_MS: f64 = 86_400_000.0;
/// The most reminders of a task's start, and of its deadline, that fire: its first ones. The
/// record keeps them all.
const MAX_FIRING: usize = 200;

/// `ReminderSource`: what a reminder is for.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Source {
    /// `'start'`
    Start,
    /// `'deadline'`
    Deadline,
    /// `'snooze'`
    Snooze,
    /// `'habit'`
    Habit,
    /// `'streak'`
    Streak,
}

impl Source {
    /// The TS name.
    #[must_use]
    pub const fn name(self) -> &'static str {
        match self {
            Self::Start => "start",
            Self::Deadline => "deadline",
            Self::Snooze => "snooze",
            Self::Habit => "habit",
            Self::Streak => "streak",
        }
    }
}

/// `FireTime`: when a reminder fires (ms), and what for.
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct FireTime {
    /// When, in ms.
    pub at: f64,
    /// What for.
    pub source: Source,
}

/// JS's `Math.min` of two numbers (NaN if either is).
fn js_min(a: f64, b: f64) -> f64 {
    if a.is_nan() || b.is_nan() {
        f64::NAN
    } else {
        a.min(b)
    }
}

/// JS's `Math.max` of two numbers (NaN if either is).
fn js_max(a: f64, b: f64) -> f64 {
    if a.is_nan() || b.is_nan() {
        f64::NAN
    } else {
        a.max(b)
    }
}

fn text_of(v: Option<&Value>) -> &str {
    v.and_then(Value::as_str).unwrap_or("")
}

/// `dueAnchor`: a due date's time in this zone (its time, or midnight for an all-day one).
#[must_use]
pub fn due_anchor(due: &Value, zone: &dyn Zone) -> f64 {
    let time = match due.get("time") {
        None | Some(Value::Null) => "00:00",
        Some(t) => t.as_str().unwrap_or(""),
    };
    zone.local_ms(text_of(due.get("date")), time)
}

/// `reminderAt`: when a reminder `minutes` from a due date fires. For an all-day due, whole days
/// and a time of day on the wall clock (`new Date(y, m - 1, d + days, 0, rest)`); for a timed
/// due, a span of real time.
#[must_use]
pub fn reminder_at(due: &Value, minutes: f64, zone: &dyn Zone) -> f64 {
    if truthy(due.get("time")) {
        return time_clip(due_anchor(due, zone) + minutes * 60_000.0);
    }
    let days = (minutes / 1440.0).floor();
    let date = add_days(text_of(due.get("date")), days);
    let rest = minutes - days * 1440.0;
    if !rest.is_finite() {
        return f64::NAN;
    }
    // `rest` is in [0, 1440): the hour and minute on that day (`MakeTime` drops a fraction).
    let whole = rest.floor();
    let time = format!("{:02}:{:02}", (whole / 60.0).floor(), whole % 60.0);
    zone.local_ms(&date, &time)
}

/// `TimeClip` (`new Date(ms)`): NaN outside JS's range, else truncated.
fn time_clip(ms: f64) -> f64 {
    if !ms.is_finite() || ms.abs() > 8.64e15 {
        f64::NAN
    } else {
        ms.trunc() + 0.0
    }
}

/// How many `.slice(0, max)` keeps of `len`: a negative `max` counts from the end.
pub(crate) fn slice_end(len: usize, max: f64) -> usize {
    if max.is_nan() {
        return 0;
    }
    let max = max.trunc();
    #[expect(clippy::cast_precision_loss, reason = "a list's length")]
    let len_f = len as f64;
    let end = if max < 0.0 {
        (len_f + max).max(0.0)
    } else {
        max.min(len_f)
    };
    #[expect(
        clippy::cast_possible_truncation,
        clippy::cast_sign_loss,
        reason = "in 0..=len"
    )]
    let end = end as usize;
    end
}

/// An item's reminders, in minutes from its start and its deadline: read from its fields once for
/// all of a repeat's occurrences.
struct Offsets {
    start: Vec<f64>,
    deadline: Vec<f64>,
}

impl Offsets {
    fn of(fields: &Obj) -> Self {
        // (`new Set(...)`)
        let list = |k: &str| -> Vec<f64> {
            distinct(
                fields
                    .get(k)
                    .and_then(Value::as_array)
                    .into_iter()
                    .flatten(),
            )
            .into_iter()
            .take(MAX_FIRING)
            .map(|m| to_number(Some(m)))
            .collect()
        };
        Self {
            start: list("reminders"),
            deadline: list("deadlineReminders"),
        }
    }

    /// `taggedFireTimes` with these dates.
    fn fire_times(
        &self,
        start: Option<&Value>,
        deadline: Option<&Value>,
        snoozed: Option<&Value>,
        zone: &dyn Zone,
    ) -> Vec<FireTime> {
        let mut times = Vec::new();
        for (due, minutes, source) in [
            (start, &self.start, Source::Start),
            (deadline, &self.deadline, Source::Deadline),
        ] {
            if let Some(d) = due.filter(|d| truthy(Some(d))) {
                times.extend(minutes.iter().map(|m| FireTime {
                    at: reminder_at(d, *m, zone),
                    source,
                }));
            }
        }
        if let Some(s) = snoozed.filter(|s| truthy(Some(s))) {
            let at = match s {
                Value::Number(n) => n.as_f64().unwrap_or(f64::NAN),
                Value::String(s) => parse_date(s),
                _ => f64::NAN,
            };
            times.push(FireTime {
                at,
                source: Source::Snooze,
            });
        }
        times.retain(|t| !t.at.is_nan());
        times.sort_by(|a, b| a.at.total_cmp(&b.at));
        times
    }

    /// `taggedFireTimes` of the item as it is.
    fn now(&self, f: &Obj, zone: &dyn Zone) -> Vec<FireTime> {
        self.fire_times(
            f.get("start"),
            f.get("deadline"),
            f.get("snoozedUntil"),
            zone,
        )
    }

    /// `taggedFireTimes(shifted(f, date))`: as if the item had moved on to the occurrence on
    /// `date` (its deadline moved along, no snooze).
    fn on(&self, f: &Obj, date: &str, zone: &dyn Zone) -> Vec<FireTime> {
        let moved = |due: Option<&Value>, date: String| {
            let time = due.and_then(|d| d.get("time")).cloned();
            json!({ "date": date, "time": time })
        };
        let start = moved(f.get("start"), date.to_owned());
        let deadline = f.get("deadline").filter(|d| truthy(Some(d))).map(|d| {
            let first = parse_date(&start_date(f));
            let shift = ((parse_date(date) - first) / DAY_MS + 0.5).floor();
            moved(Some(d), add_days(text_of(d.get("date")), shift))
        });
        self.fire_times(Some(&start), deadline.as_ref(), None, zone)
    }
}

/// `taggedFireTimes`: the times an item's reminders fire (before its start and its deadline,
/// and a snooze), in order.
#[must_use]
pub fn tagged_fire_times(fields: &Obj, zone: &dyn Zone) -> Vec<FireTime> {
    Offsets::of(fields).now(fields, zone)
}

/// `fireTimes`
#[must_use]
pub fn fire_times(fields: &Obj, zone: &dyn Zone) -> Vec<f64> {
    tagged_fire_times(fields, zone)
        .iter()
        .map(|f| f.at)
        .collect()
}

/// `reminds`: a habit whose own reminders fire.
fn reminds(h: &Habit) -> bool {
    let s = &h.streak;
    !s.archived && !s.deleted && s.takes_part && !h.reminders.is_empty()
}

/// `habitDayTimes`: a habit's reminder times on a day, if it's due then and not done (or
/// skipped) yet.
fn habit_day_times(h: &Habit, date: &str, week_start: i64, zone: &dyn Zone) -> Result<Vec<f64>> {
    let t = &h.streak.track;
    if !is_due_on(t, date, week_start)? || t.data.checkins.get(date).is_some_and(|d| d.skipped) {
        return Ok(Vec::new());
    }
    if day_progress(t, date).fraction >= 1.0 {
        return Ok(Vec::new());
    }
    let mut seen: Vec<&str> = Vec::new();
    let mut times = Vec::new();
    for time in &h.reminders {
        if seen.contains(&time.as_str()) {
            continue;
        }
        seen.push(time);
        let at = zone.local_ms(date, time);
        if !at.is_nan() {
            times.push(at);
        }
    }
    times.sort_by(f64::total_cmp);
    Ok(times)
}

/// `habitTaggedTimes`: when a habit's reminders fire in the coming `days` days, with what each
/// is for (a streak reminder at the same time as one of the user's is the streak's).
/// `streak_today`: the day the streak is worked out on.
///
/// # Errors
/// When a date isn't one.
pub fn habit_tagged_times(
    h: &Habit,
    now: f64,
    week_start: i64,
    days: f64,
    streak: &StreakSetting,
    streak_today: &str,
    zone: &dyn Zone,
) -> Result<Vec<FireTime>> {
    let today = zone.local_date(now);
    let mut by_time: IndexMap<u64, FireTime> = IndexMap::new();
    if reminds(h) {
        let mut i = 0_i64;
        #[expect(clippy::cast_precision_loss, reason = "a few days")]
        while (i as f64) < days {
            for at in habit_day_times(h, &shift_date(&today, i)?, week_start, zone)? {
                if at > now {
                    by_time.insert(
                        at.to_bits(),
                        FireTime {
                            at,
                            source: Source::Habit,
                        },
                    );
                }
            }
            i += 1;
        }
    }
    for at in streak_fire_times(&h.streak, streak, now, week_start, days, streak_today, zone)? {
        by_time.insert(
            at.to_bits(),
            FireTime {
                at,
                source: Source::Streak,
            },
        );
    }
    let mut out: Vec<FireTime> = by_time.into_values().collect();
    out.sort_by(|a, b| a.at.total_cmp(&b.at));
    Ok(out)
}

/// The first settings record's streak setting (`streakSetting`).
fn streak_of(records: &[HabitRecord<'_>]) -> StreakSetting {
    for r in records {
        if let Some(p) = r.payload
            && p.get("type").and_then(Value::as_str) == Some("settings")
        {
            return streak_setting_of(p.get("fields"));
        }
    }
    streak_setting_of(None)
}

/// `TimelineEntry`: one reminder of a task or a habit.
#[derive(Debug, Clone, PartialEq)]
pub struct TimelineEntry {
    /// Its space.
    pub space_id: String,
    /// The task's or the habit's ID.
    pub id: String,
    /// `'item'` or `'habit'`.
    pub kind: &'static str,
    /// When, in ms.
    pub at: f64,
    /// What for.
    pub source: Source,
    /// Which occurrence: a task's start date (`""` without one), a habit's day.
    pub occ: String,
}

fn fields_of(p: &Obj) -> Option<&Obj> {
    p.get("fields").and_then(Value::as_object)
}

/// The start date of an item's fields (`f.start?.date ?? ''`).
fn start_date(f: &Obj) -> String {
    text_of(f.get("start").and_then(|s| s.get("date"))).to_owned()
}

/// `reminderTimeline`: the reminders of open tasks and of habits from `from` to `to`, in order.
/// Those up to `now` are the ones that fired and still wait. A record's dates that can't be read
/// have no reminders; every other date's and record's are there.
///
/// # Errors
/// When `now` isn't a time.
pub fn reminder_timeline(
    records: &[HabitRecord<'_>],
    from: f64,
    to: f64,
    now: f64,
    week_start: i64,
    zone: &dyn Zone,
) -> Result<Vec<TimelineEntry>> {
    let mut trashed: BTreeSet<&str> = BTreeSet::new();
    for r in records {
        if let Some(p) = r.payload
            && p.get("type").and_then(Value::as_str) == Some("list")
            && truthy(fields_of(p).and_then(|f| f.get("deletedAt")))
        {
            trashed.insert(r.space_id);
        }
    }
    let mut out = Vec::new();
    let streak = streak_of(records);
    let in_range = |t: f64| t >= from && t <= to;
    let horizon = now + DAY_MS * 35.0;
    let today = zone.local_date(now);
    shift_date(&today, 0)?;
    let habit_days = js_max(0.0, js_min(35.0, ((to - now) / DAY_MS).ceil() + 1.0));
    for h in Habit::all(records, None) {
        if h.list_id.as_deref().is_some_and(|l| trashed.contains(l)) {
            continue;
        }
        let entry = |at: f64, source: Source, occ: String| TimelineEntry {
            space_id: h.space_id.clone(),
            id: h.id.clone(),
            kind: "habit",
            at,
            source,
            occ,
        };
        if from <= now {
            let mut fired: IndexMap<u64, TimelineEntry> = IndexMap::new();
            if reminds(&h) {
                for t in habit_day_times(&h, &today, week_start, zone).unwrap_or_default() {
                    if t <= now && in_range(t) {
                        fired.insert(t.to_bits(), entry(t, Source::Habit, today.clone()));
                    }
                }
            }
            let at = zone.local_ms(&today, &streak.time);
            if streak.on
                && at <= now
                && in_range(at)
                && streak_ends_on(&h.streak, &today, &today, week_start).unwrap_or(false)
            {
                fired.insert(at.to_bits(), entry(at, Source::Streak, today.clone()));
            }
            out.extend(fired.into_values());
        }
        let coming = habit_tagged_times(&h, now, week_start, habit_days, &streak, &today, zone);
        for t in coming.unwrap_or_default() {
            if in_range(t.at) {
                out.push(entry(t.at, t.source, zone.local_date(t.at)));
            }
        }
    }
    for r in records {
        let Some(p) = r.payload else { continue };
        if p.get("type").and_then(Value::as_str) != Some("item") || trashed.contains(r.space_id) {
            continue;
        }
        let empty = Obj::new();
        let f = fields_of(p).unwrap_or(&empty);
        if !item_reminds(f) {
            continue;
        }
        let entry = |t: &FireTime, occ: &str| TimelineEntry {
            space_id: r.space_id.to_owned(),
            id: r.id.to_owned(),
            kind: "item",
            at: t.at,
            source: t.source,
            occ: occ.to_owned(),
        };
        let every = reminds_every_occurrence(f);
        if from <= now {
            let snoozed = match f.get("snoozedUntil") {
                Some(s) if truthy(Some(s)) => parse_date(s.as_str().unwrap_or("")),
                _ => f64::NAN,
            };
            let past = if every {
                past_occurrences(f, now, zone)
            } else {
                vec![(start_date(f), tagged_fire_times(f, zone))]
            };
            for (occ, fires) in &past {
                for t in fires {
                    if t.at > now || !in_range(t.at) {
                        continue;
                    }
                    if t.source != Source::Snooze && t.at < snoozed {
                        continue;
                    }
                    out.push(entry(t, occ));
                }
            }
        }
        let coming = if every {
            tagged_occurrences(f, now, js_min(to, horizon), MAX_OCCURRENCES, zone)
        } else {
            vec![(start_date(f), tagged_fire_times(f, zone))]
        };
        for (occ, fires) in &coming {
            for t in fires {
                if t.at > now && in_range(t.at) {
                    out.push(entry(t, occ));
                }
            }
        }
    }
    out.sort_by(|a, b| a.at.total_cmp(&b.at).then_with(|| cmp_utf16(&a.id, &b.id)));
    Ok(out)
}

/// `itemReminds`: an open task with reminders of its own, or a snooze.
#[must_use]
pub fn item_reminds(f: &Obj) -> bool {
    let task = match f.get("kind") {
        None | Some(Value::Null) => true,
        Some(k) => k.as_str() == Some("task"),
    };
    let some = |k: &str| {
        f.get(k)
            .and_then(Value::as_array)
            .is_some_and(|a| !a.is_empty())
    };
    task && !truthy(f.get("completedAt"))
        && !truthy(f.get("deletedAt"))
        && ((truthy(f.get("start")) && some("reminders"))
            || (truthy(f.get("deadline")) && some("deadlineReminders"))
            || truthy(f.get("snoozedUntil")))
}

/// A field as a repeat rule (`None` when it isn't an object).
fn rule_of(v: Option<&Value>) -> Option<&Rule> {
    v.and_then(Value::as_object)
}

/// `pastOccurrences`: an on-schedule repeat's occurrences from its open one up to today, each
/// with its reminders. A date that can't be worked out ends it.
fn past_occurrences(f: &Obj, now: f64, zone: &dyn Zone) -> Vec<(String, Vec<FireTime>)> {
    let first = start_date(f);
    let offsets = Offsets::of(f);
    let mut out = vec![(first.clone(), offsets.now(f, zone))];
    let joined = join_repeat(rule_of(f.get("repeat")), rule_of(f.get("repeatEnd")));
    let Some(Ok(rule)) = joined.map(|j| anchored(&first, &dates_only(&j))) else {
        return out;
    };
    let until = rule.get("until").and_then(Value::as_str);
    let today = zone.local_date(now);
    let mut date = first;
    for _ in 0..400 {
        let Ok(next) = next_occurrence(&date, &rule) else {
            break;
        };
        date = next;
        if cmp_utf16(&date, &today).is_gt() || until.is_some_and(|u| cmp_utf16(&date, u).is_gt()) {
            break;
        }
        out.push((date.clone(), offsets.on(f, &date, zone)));
    }
    out
}

/// `remindsEveryOccurrence`: an on-schedule repeat reminds at each occurrence.
#[must_use]
pub fn reminds_every_occurrence(f: &Obj) -> bool {
    let repeat = f.get("repeat");
    truthy(f.get("start"))
        && truthy(repeat)
        && repeat.and_then(|r| r.get("from")).and_then(Value::as_str) != Some("done")
        && !truthy(f.get("repeatEnd").and_then(|e| e.get("paused")))
}

/// `taggedOccurrences`: a task's reminders by occurrence (the current one, then a repeat's next
/// ones as if each were done on its day, up to `until`; at least one, at most `max`). A date that
/// can't be worked out ends it.
#[must_use]
pub fn tagged_occurrences(
    f: &Obj,
    now: f64,
    until: f64,
    max: f64,
    zone: &dyn Zone,
) -> Vec<(String, Vec<FireTime>)> {
    let offsets = Offsets::of(f);
    let mut out = vec![(start_date(f), offsets.now(f, zone))];
    let first = f.get("start").filter(|s| truthy(Some(s)));
    let rule = join_repeat(rule_of(f.get("repeat")), rule_of(f.get("repeatEnd")));
    let (Some(first), Some(rule)) = (first, rule) else {
        return out;
    };
    let mut rule = dates_only(&rule);
    let today = zone.local_date(now);
    let limit = zone.local_date(until);
    let mut date = text_of(first.get("date")).to_owned();
    let mut i = 1.0;
    while i < max {
        i += 1.0;
        let on = if cmp_utf16(&date, &today).is_gt() {
            date.clone()
        } else {
            today.clone()
        };
        let Ok(Some((next, repeat))) = advance(&date, &rule, &on) else {
            break;
        };
        out.push((next.clone(), offsets.on(f, &next, zone)));
        if cmp_utf16(&next, &limit).is_gt() {
            break;
        }
        date = next;
        rule = repeat;
    }
    out
}

/// `remindersSeen`: the latest reminder seen of each task, as ms by task ID.
#[must_use]
pub fn reminders_seen(records: &[HabitRecord<'_>]) -> IndexMap<String, f64> {
    let mut out: IndexMap<String, f64> = IndexMap::new();
    for r in records {
        let Some(p) = r.payload else { continue };
        if p.get("type").and_then(Value::as_str) != Some("reminderSeen") {
            continue;
        }
        let f = fields_of(p);
        let item = text_of(f.and_then(|f| f.get("item"))).to_owned();
        let at = to_number(f.and_then(|f| f.get("at")));
        if at > out.get(&item).copied().unwrap_or(-1.0) {
            out.insert(item, at);
        }
    }
    out
}

/// One of `scheduledReminders`: `space_id`, `item_id` and `fire_at` (ISO).
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Scheduled {
    /// The space (`""` for the nudge and events).
    pub space_id: String,
    /// The task, habit, `NUDGE_ITEM` or event.
    pub item_id: String,
    /// `toISOString()`
    pub fire_at: String,
    /// A task that keeps asking comes back with it ([`crate::asking`]): a push, never an email.
    pub again: bool,
}

/// `scheduledReminders`: every upcoming reminder of open tasks (with the repeats of those that
/// keep asking, [`crate::asking`]) and habits, the overdue nudge's
/// and this device's event reminders (`(id, at)`), the nearest `max` first.
///
/// # Errors
/// When `now` isn't a time.
pub fn scheduled_reminders(
    records: &[HabitRecord<'_>],
    now: f64,
    max: f64,
    week_start: i64,
    events: &[(String, f64)],
    watched: &BTreeSet<String>,
    zone: &dyn Zone,
) -> Result<Vec<Scheduled>> {
    let mut all: Vec<(f64, String, String, bool)> =
        asking_timeline(records, now, f64::INFINITY, now, week_start, zone)?
            .into_iter()
            .map(|r| {
                let again = r.asked.is_some_and(|a| a.before > 0);
                (r.entry.at, r.entry.space_id, r.entry.id, again)
            })
            .collect();
    #[expect(clippy::cast_precision_loss, reason = "a few days")]
    let days = REMINDER_HORIZON_DAYS as f64;
    for n in nudge_times(
        records,
        now,
        week_start,
        days,
        &nudge_setting(records),
        watched,
        zone,
    )? {
        all.push((n.at, String::new(), NUDGE_ITEM.to_owned(), false));
    }
    for (id, at) in events {
        if *at >= now {
            all.push((*at, String::new(), id.clone(), false));
        }
    }
    all.sort_by(|a, b| a.0.total_cmp(&b.0));
    let take = slice_end(all.len(), max);
    // (Nothing fires at a time there's no date for.)
    Ok(all
        .into_iter()
        .take(take)
        .filter_map(|(at, space_id, item_id, again)| {
            Some(Scheduled {
                space_id,
                item_id,
                fire_at: iso_string(at).ok()?,
                again,
            })
        })
        .collect())
}

/// `eventSchedule`'s order: the coming events (`(id, at)`), nearest first, ties by ID
/// (`localeCompare` through `collate`), at most `max`.
#[must_use]
pub fn coming_events<'a>(
    events: &'a [(String, f64)],
    now: f64,
    max: f64,
    collate: &dyn Fn(&str, &str) -> std::cmp::Ordering,
) -> Vec<&'a (String, f64)> {
    let mut out: Vec<&(String, f64)> = events.iter().filter(|e| e.1 >= now).collect();
    out.sort_by(|a, b| a.1.total_cmp(&b.1).then_with(|| collate(&a.0, &b.0)));
    out.truncate(slice_end(out.len(), max));
    out
}

/// `reminders.ts` `concernsReminders`: whether a record with this payload has a part in reminders
/// (habits and their logs and prefs, reminderSeen and settings records, lists in the trash or the
/// archive, and open tasks with a start, deadline or snooze).
#[must_use]
pub fn concerns_reminders(payload: Option<&Map<String, Value>>) -> bool {
    let Some(p) = payload else {
        return false;
    };
    let f = p.get("fields");
    let field = |k: &str| f.and_then(|f| f.get(k));
    match p.get("type").and_then(Value::as_str) {
        Some("habit" | "habitLog" | "habitPrefs" | "reminderSeen" | "settings") => true,
        Some("list") => truthy(field("deletedAt")) || truthy(field("archivedAt")),
        Some("item") => {
            let task = match field("kind") {
                None | Some(Value::Null) => true,
                Some(kind) => kind.as_str() == Some("task"),
            };
            task && !truthy(field("completedAt"))
                && !truthy(field("deletedAt"))
                && (truthy(field("start"))
                    || truthy(field("deadline"))
                    || truthy(field("snoozedUntil")))
        }
        _ => false,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn concerns(v: &Value) -> bool {
        concerns_reminders(v.as_object())
    }

    #[test]
    fn slices_as_js() {
        assert_eq!(slice_end(5, 2.0), 2);
        assert_eq!(slice_end(5, -1.0), 4);
        assert_eq!(slice_end(5, -9.0), 0);
        assert_eq!(slice_end(5, f64::INFINITY), 5);
        assert_eq!(slice_end(5, f64::NAN), 0);
        assert!(time_clip(1e16).is_nan());
    }

    #[test]
    fn as_the_ts() {
        assert!(concerns(&json!({"type": "habit", "fields": {}})));
        assert!(!concerns(
            &json!({"type": "list", "fields": {"deletedAt": null}})
        ));
        assert!(concerns(
            &json!({"type": "list", "fields": {"archivedAt": "x"}})
        ));
        assert!(concerns(
            &json!({"type": "item", "fields": {"start": {"date": "2026-01-01"}}})
        ));
        assert!(!concerns(
            &json!({"type": "item", "fields": {"kind": "note", "start": {}}})
        ));
        assert!(!concerns(
            &json!({"type": "item", "fields": {"start": {}, "completedAt": "x"}})
        ));
        assert!(!concerns(&json!({"type": "comment", "fields": {}})));
        assert!(!concerns_reminders(None));
    }
}
