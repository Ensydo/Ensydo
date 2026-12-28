//! `habits.ts`: habits' check-ins and statistics, and a habit resolved from its records
//! (`resolveHabit`). Dates are local calendar dates (`YYYY-MM-DD`), compared as strings; the day
//! arithmetic is on UTC midnights (`Date.UTC`), with no zone in it.
//! Tests: `packages/kernel/test/habits.test.ts`, `view.test.ts`.

use crate::sorted::sort_shared;
use indexmap::IndexMap;
use serde_json::{Map, Value};

use crate::dates::{days_from_civil, is_date, iso_date, utc_weekday};
use crate::js::{cmp_utf16, distinct, num_value, to_number, truthy};
use crate::merge::time_of;
use crate::routines::routine_of;
use crate::schema::is_personal_only;

type Obj = Map<String, Value>;

/// What a date the TS can't read gives.
#[derive(Debug, thiserror::Error, PartialEq, Eq)]
pub enum HabitError {
    /// `toISOString` of an invalid date: a JS `RangeError`.
    #[error("Invalid time value")]
    InvalidDate,
}

type Result<T> = std::result::Result<T, HabitError>;

/// `parse`: a date's day since 1970-01-01 (`Date.UTC` of its parts).
pub(crate) fn parse(date: &str) -> Result<i64> {
    let part = |from: usize, to: usize| -> Result<i64> {
        let s: String = date.chars().skip(from).take(to - from).collect();
        let s = s.trim();
        // (`+''` is 0.)
        if s.is_empty() {
            return Ok(0);
        }
        s.parse::<i64>().map_err(|_| HabitError::InvalidDate)
    };
    let year = part(0, 4)?;
    // `Date.UTC` reads years 0 to 99 as 1900 to 1999.
    let year = if (0..=99).contains(&year) {
        year + 1900
    } else {
        year
    };
    Ok(days_from_civil(year, part(5, 7)?, part(8, 10)?))
}

/// `habits.ts` `shiftDate`: the date `n` days after `date` (before, when negative).
///
/// # Errors
/// When `date` isn't one.
pub fn shift_date(date: &str, n: i64) -> Result<String> {
    Ok(iso_date(parse(date)? + n))
}

/// `habits.ts` `weekdayOf`: 0 = Sunday.
///
/// # Errors
/// When `date` isn't one.
pub fn weekday_of(date: &str) -> Result<i64> {
    Ok(utc_weekday(parse(date)?))
}

/// `habits.ts` `weekOf`: the first day of `date`'s week: its Monday (`start` 1) or Sunday (0).
///
/// # Errors
/// When `date` isn't one.
pub fn week_of(date: &str, start: i64) -> Result<String> {
    shift_date(date, -((weekday_of(date)? + 7 - start) % 7))
}

/// One day's check-ins (`HabitDays` value).
#[derive(Debug, Clone, PartialEq)]
pub struct Day {
    /// How much, in the routine's unit.
    pub count: f64,
    /// Skipped that day.
    pub skipped: bool,
    /// Credited to someone else (a user ID), if set.
    pub for_user: Option<String>,
}

impl Day {
    /// Whether anything was checked in, or it was skipped.
    #[must_use]
    pub fn checked_in(&self) -> bool {
        self.count > 0.0 || self.skipped
    }
}

/// `habits.ts` `HabitDays`: check-ins by local date, in the order JS keeps them.
pub type HabitDays = IndexMap<String, Day>;

/// `HabitDays` as JSON.
#[must_use]
pub fn days_json(days: &HabitDays) -> Value {
    Value::Object(
        days.iter()
            .map(|(date, d)| {
                let mut o = Obj::new();
                o.insert("count".into(), num_value(d.count));
                o.insert("skipped".into(), Value::Bool(d.skipped));
                if let Some(u) = &d.for_user {
                    o.insert("for".into(), Value::from(u.clone()));
                }
                (date.clone(), Value::Object(o))
            })
            .collect(),
    )
}

/// `HabitDays` from JSON (what isn't an object is no day, nor is one without a date).
#[must_use]
pub fn days_from_json(v: Option<&Value>) -> HabitDays {
    v.and_then(Value::as_object)
        .into_iter()
        .flatten()
        .filter(|(date, _)| is_date(date))
        .map(|(date, c)| {
            (
                date.clone(),
                Day {
                    count: to_number(c.get("count")),
                    skipped: truthy(c.get("skipped")),
                    for_user: c.get("for").and_then(Value::as_str).map(str::to_owned),
                },
            )
        })
        .collect()
}

/// `habits.ts` `HabitGoal`.
#[derive(Debug, Clone, PartialEq)]
pub struct Goal {
    /// `'day'` or `'week'`.
    pub per: String,
    /// Check-ins per day or week.
    pub count: f64,
    /// Daily goals: the weekdays (0 = Sunday), if only some.
    pub days: Option<Vec<i64>>,
}

impl Goal {
    /// A goal from JSON.
    #[must_use]
    pub fn from_json(v: Option<&Value>) -> Self {
        let get = |k: &str| v.and_then(|g| g.get(k));
        Self {
            per: get("per").and_then(Value::as_str).unwrap_or("").to_owned(),
            count: to_number(get("count")),
            days: get("days").filter(|d| truthy(Some(d))).map(|d| {
                distinct(d.as_array().into_iter().flatten())
                    .into_iter()
                    .filter_map(Value::as_i64)
                    .collect()
            }),
        }
    }
}

/// Where a habit's history starts at the earliest: what's worked out day by day has an end then.
/// Also the start of one whose start date can't be read, while nothing is checked in
/// ([`HabitData::start_unknown`]).
const EARLIEST: &str = "1970-01-01";

/// `habits.ts` `HabitData`: what the statistics need of a habit.
#[derive(Debug, Clone, PartialEq)]
pub struct HabitData {
    /// The goal.
    pub goal: Goal,
    /// When it started.
    pub start_date: String,
    /// The track's check-ins.
    pub checkins: HabitDays,
}

impl HabitData {
    /// `HabitData` from JSON (`routine`, if any, isn't read here).
    #[must_use]
    pub fn from_json(v: &Value) -> Self {
        let checkins = days_from_json(v.get("checkins"));
        let start_date = match v.get("startDate").and_then(Value::as_str) {
            None => String::new(),
            Some(date) if is_date(date) => date.max(EARLIEST).to_owned(),
            // Not a date: it starts with its first check-in, and nothing before it was missed.
            Some(_) => {
                let days = checkins.iter().filter(|(_, c)| c.checked_in());
                let first = days.map(|(date, _)| date.as_str()).min();
                first.unwrap_or(EARLIEST).max(EARLIEST).to_owned()
            }
        };
        Self {
            goal: Goal::from_json(v.get("goal")),
            start_date,
            checkins,
        }
    }

    /// Whether nothing says since when it's to be done: no start date after [`EARLIEST`] and no
    /// check-in.
    #[must_use]
    pub fn start_unknown(&self) -> bool {
        self.start_date == EARLIEST && !self.checkins.values().any(Day::checked_in)
    }
}

/// `habits.ts` `mergeDays`: day maps (`Record<date, HabitCheckin>`, stamped) merged as a sync
/// would: each day's count, skipped and `for` from whichever map set it last.
#[must_use]
pub fn merge_days(maps: &[Option<&Obj>]) -> HabitDays {
    struct Best {
        count: (f64, String),
        skipped: (bool, String),
        for_user: (Option<String>, String),
    }
    let mut best: IndexMap<String, Best> = IndexMap::new();
    for map in maps.iter().flatten() {
        for (date, e) in *map {
            let day = best.entry(date.clone()).or_insert_with(|| Best {
                count: (0.0, String::new()),
                skipped: (false, String::new()),
                for_user: (None, String::new()),
            });
            let s = e.as_object().cloned().unwrap_or_default();
            let f = e.get("fields");
            let field = |k: &str| f.and_then(|f| f.get(k)).filter(|v| !v.is_null());
            let ct = time_of(&s, "count");
            if cmp_utf16(&ct, &day.count.1).is_gt() {
                day.count = (field("count").map_or(0.0, |v| to_number(Some(v))), ct);
            }
            let st = time_of(&s, "skipped");
            if cmp_utf16(&st, &day.skipped.1).is_gt() {
                day.skipped = (field("skipped").is_some_and(|v| truthy(Some(v))), st);
            }
            let ft = time_of(&s, "for");
            if cmp_utf16(&ft, &day.for_user.1).is_gt() {
                day.for_user = (field("for").and_then(Value::as_str).map(str::to_owned), ft);
            }
        }
    }
    best.into_iter()
        .filter(|(_, d)| d.count.0 > 0.0 || d.skipped.0)
        .map(|(date, d)| {
            (
                date,
                Day {
                    count: d.count.0,
                    skipped: d.skipped.0,
                    for_user: d.for_user.0.filter(|u| !u.is_empty()),
                },
            )
        })
        .collect()
}

/// `habits.ts` `sumDays`: everyone's days added up; skipped when anyone skipped.
#[must_use]
pub fn sum_days(people: &[&HabitDays]) -> HabitDays {
    let mut out = HabitDays::new();
    for days in people {
        for (date, c) in *days {
            let was = out.get(date).map_or((0.0, false), |d| (d.count, d.skipped));
            out.insert(
                date.clone(),
                Day {
                    count: was.0 + c.count,
                    skipped: was.1 || c.skipped,
                    for_user: None,
                },
            );
        }
    }
    out
}

/// `habits.ts` `HabitParts`: a habit's records.
#[derive(Debug, Clone)]
pub struct HabitParts<'a> {
    /// The habit's ID.
    pub id: &'a str,
    /// Its space.
    pub space_id: &'a str,
    /// The list it's in, `None` for a personal habit.
    pub list_id: Option<&'a str>,
    /// The habit record's fields.
    pub fields: &'a Obj,
    /// The habit record's payload (its `t`, `ts`), when known.
    pub stamps: Option<&'a Obj>,
    /// This user's habitPrefs payload for it.
    pub prefs: Option<&'a Obj>,
    /// Its habitLogs' fields.
    pub logs: Vec<&'a Obj>,
}

/// `habits.ts` `resolveHabit`: a habit with its check-ins and this user's parts, as the TS's
/// `ResolvedHabit` object. `me` is this user's ID: an Each-of-us habit shows their track.
#[must_use]
pub fn resolve_habit(parts: &HabitParts<'_>, me: Option<&str>) -> Obj {
    let f = parts.fields;
    // (An empty list ID is none, as the TS's truthiness has it.)
    let list_id = parts.list_id.filter(|l| !l.is_empty());
    let mut routine = routine_of(f, parts.stamps);
    // Who does it only means something in a list.
    if list_id.is_none() {
        routine.insert("who".into(), Value::Null);
    }
    let chore = routine.get("kind").and_then(Value::as_str) == Some("chore");
    // A chore has one track, whoever does it.
    let mode = if list_id.is_some() && !chore {
        f.get("mode")
            .filter(|m| !m.is_null())
            .cloned()
            .unwrap_or_else(|| Value::from("together"))
    } else {
        Value::from("together")
    };
    let together = mode.as_str() == Some("together");
    let mut joined: Vec<String> = f
        .get("joined")
        .and_then(Value::as_object)
        .into_iter()
        .flatten()
        .filter(|(_, j)| truthy(j.get("fields").and_then(|f| f.get("on"))))
        .map(|(user, _)| user.clone())
        .collect();
    sort_shared(&mut joined, |a, b| cmp_utf16(a, b));
    let mut logs_of: IndexMap<String, Vec<Option<&Obj>>> = IndexMap::new();
    for log in &parts.logs {
        let user = if list_id.is_some() {
            log.get("user")
                .and_then(Value::as_str)
                .unwrap_or("")
                .to_owned()
        } else {
            String::new()
        };
        logs_of
            .entry(user)
            .or_default()
            .push(log.get("days").and_then(Value::as_object));
    }
    let by_person: IndexMap<String, HabitDays> = logs_of
        .into_iter()
        .map(|(user, maps)| (user, merge_days(&maps)))
        .collect();
    let empty = HabitDays::new();
    let checkins = if list_id.is_none() {
        by_person.get("").cloned().unwrap_or_default()
    } else if together {
        sum_days(&by_person.values().collect::<Vec<_>>())
    } else {
        by_person.get(me.unwrap_or("")).unwrap_or(&empty).clone()
    };
    let me_in = me.filter(|m| !m.is_empty());
    let takes_part =
        list_id.is_none() || together || me_in.is_some_and(|m| joined.iter().any(|j| j == m));
    let mine =
        list_id.is_none() || me_in.is_some_and(|m| by_person.get(m).is_some_and(|d| !d.is_empty()));
    let personal = |k: &str| {
        parts
            .prefs
            .and_then(|p| p.get("fields"))
            .and_then(|f| f.get(k))
            .filter(|v| !v.is_null())
            .cloned()
    };
    let routine = Value::Object(routine);
    let mut data = Obj::new();
    data.insert("goal".into(), f.get("goal").cloned().unwrap_or(Value::Null));
    data.insert(
        "startDate".into(),
        f.get("startDate").cloned().unwrap_or(Value::Null),
    );
    data.insert("checkins".into(), days_json(&checkins));
    data.insert("routine".into(), routine.clone());
    let mut out = Obj::new();
    out.insert("id".into(), Value::from(parts.id));
    out.insert("spaceId".into(), Value::from(parts.space_id));
    out.insert(
        "listId".into(),
        parts.list_id.map_or(Value::Null, Value::from),
    );
    out.insert("fields".into(), Value::Object(f.clone()));
    out.insert("routine".into(), routine);
    out.insert("mode".into(), mode);
    out.insert(
        "joined".into(),
        Value::Array(joined.into_iter().map(Value::from).collect()),
    );
    out.insert("takesPart".into(), Value::Bool(takes_part));
    out.insert("mine".into(), Value::Bool(mine));
    out.insert(
        "reminders".into(),
        personal("reminders").unwrap_or_else(|| Value::Array(Vec::new())),
    );
    out.insert(
        "order".into(),
        personal("order")
            .or_else(|| f.get("order").cloned())
            .unwrap_or(Value::Null),
    );
    out.insert(
        "category".into(),
        personal("category").unwrap_or(Value::Null),
    );
    out.insert(
        "archivedAt".into(),
        personal("archivedAt").unwrap_or(Value::Null),
    );
    out.insert("data".into(), Value::Object(data));
    out.insert(
        "byPerson".into(),
        Value::Object(
            by_person
                .iter()
                .map(|(u, d)| (u.clone(), days_json(d)))
                .collect(),
        ),
    );
    out
}

/// A record as `resolveHabits` reads it.
#[derive(Debug, Clone)]
pub struct HabitRecord<'a> {
    /// The record's ID.
    pub id: &'a str,
    /// Its space.
    pub space_id: &'a str,
    /// Its payload, if decrypted.
    pub payload: Option<&'a Obj>,
}

fn payload_type(p: &Obj) -> &str {
    p.get("type").and_then(Value::as_str).unwrap_or("")
}

fn fields_of(p: &Obj) -> Option<&Obj> {
    p.get("fields").and_then(Value::as_object)
}

/// `habits.ts` `resolveHabits`: every habit among the records, resolved, by ID. `me` defaults
/// to the space of a personal-only record among them.
#[must_use]
pub fn resolve_habits(records: &[HabitRecord<'_>], me: Option<&str>) -> IndexMap<String, Obj> {
    let mut habits: IndexMap<&str, (&str, &Obj, &Obj)> = IndexMap::new();
    let mut prefs: IndexMap<String, &Obj> = IndexMap::new();
    let mut logs: IndexMap<String, Vec<(&str, &Obj)>> = IndexMap::new();
    let mut personal_space: Option<&str> = me;
    for r in records {
        let Some(p) = r.payload else { continue };
        let ty = payload_type(p);
        if personal_space.is_none() && is_personal_only(ty) {
            personal_space = Some(r.space_id);
        }
        let Some(f) = fields_of(p) else { continue };
        let habit = || {
            f.get("habit")
                .and_then(Value::as_str)
                .unwrap_or("")
                .to_owned()
        };
        match ty {
            "habit" => {
                habits.insert(r.id, (r.space_id, f, p));
            }
            "habitPrefs" => {
                prefs.insert(habit(), p);
            }
            "habitLog" => logs.entry(habit()).or_default().push((r.space_id, f)),
            _ => {}
        }
    }
    let mut out = IndexMap::new();
    for (id, (space_id, f, p)) in &habits {
        let list_id = match personal_space {
            Some(s) if s != *space_id => Some(*space_id),
            _ => None,
        };
        let parts = HabitParts {
            id,
            space_id,
            list_id,
            fields: f,
            stamps: Some(p),
            prefs: prefs.get(*id).copied(),
            // Only logs in the habit's own space: anyone can name a habit in theirs.
            logs: logs
                .get(*id)
                .into_iter()
                .flatten()
                .filter(|(s, _)| s == space_id)
                .map(|(_, f)| *f)
                .collect(),
        };
        out.insert((*id).to_owned(), resolve_habit(&parts, personal_space));
    }
    out
}

/// `habits.ts` `firstDay`: where its history starts: the start date, or an earlier day filled in
/// (not before 1970).
#[must_use]
pub fn first_day(h: &HabitData) -> String {
    let mut first = h.start_date.clone();
    for (date, c) in &h.checkins {
        if cmp_utf16(date, &first).is_lt() && c.checked_in() {
            first.clone_from(date);
        }
    }
    if !first.is_empty() && cmp_utf16(&first, EARLIEST).is_lt() {
        return EARLIEST.to_owned();
    }
    first
}

/// `habits.ts` `isDue`: whether the habit is to be done on `date` (weekly goals: any day).
///
/// # Errors
/// When `date` isn't one.
pub fn is_due(goal: &Goal, date: &str) -> Result<bool> {
    if goal.per == "week" {
        return Ok(true);
    }
    match &goal.days {
        None => Ok(true),
        // (An invalid date's weekday is NaN, on none of them.)
        Some(days) => Ok(weekday_of(date).is_ok_and(|d| days.contains(&d))),
    }
}

/// `habits.ts` `dayTarget`: how many check-ins make a day done.
#[must_use]
pub fn day_target(goal: &Goal) -> f64 {
    if goal.per == "day" { goal.count } else { 1.0 }
}

/// `habits.ts` `dayState`: how a day went (`'none'`, `'off'`, `'skipped'`, `'done'`,
/// `'partial'`, `'open'`, `'missed'`).
///
/// # Errors
/// When `date` isn't one.
pub fn day_state(h: &HabitData, date: &str, today: &str) -> Result<&'static str> {
    day_state_from(h, date, today, &first_day(h))
}

/// [`day_state`] with the habit's [`first_day`] worked out once: finding it reads every
/// check-in, so a run of days (a streak, a month) passes it in.
fn day_state_from(h: &HabitData, date: &str, today: &str, first: &str) -> Result<&'static str> {
    if cmp_utf16(date, today).is_gt() {
        return Ok("none");
    }
    let c = h.checkins.get(date);
    let count = c.map_or(0.0, |c| if c.count.is_nan() { 0.0 } else { c.count });
    if cmp_utf16(date, first).is_lt() {
        return Ok("none");
    }
    if count >= day_target(&h.goal) {
        return Ok("done");
    }
    if c.is_some_and(|c| c.skipped) {
        return Ok("skipped");
    }
    if !is_due(&h.goal, date)? {
        return Ok("off");
    }
    if count > 0.0 {
        return Ok("partial");
    }
    if h.goal.per == "week" {
        return Ok("none");
    }
    Ok(if date == today { "open" } else { "missed" })
}

/// `habits.ts` `weekProgress`: check-ins in the week starting on `first`, and the goal for it
/// (lowered by skipped days): `(count, target)`.
///
/// # Errors
/// When `first` isn't a date.
pub fn week_progress(h: &HabitData, first: &str) -> Result<(f64, f64)> {
    let mut count = 0.0;
    let mut skipped = 0.0;
    for i in 0..7 {
        if let Some(c) = h.checkins.get(&shift_date(first, i)?) {
            // (`c?.count ?? 0`)
            if !c.count.is_nan() {
                count += c.count;
            }
            if c.skipped {
                skipped += 1.0;
            }
        }
    }
    Ok((count, (h.goal.count - skipped).max(0.0)))
}

/// `runs`: the current and best streak, in days (daily goals) or weeks (weekly goals).
fn runs(h: &HabitData, today: &str, start: i64) -> Result<(u32, u32)> {
    let mut current = 0;
    let mut best = 0;
    let first = first_day(h);
    if h.goal.per == "week" {
        let start_week = week_of(&first, start)?;
        let this_week = week_of(today, start)?;
        let mut w = start_week.clone();
        while cmp_utf16(&w, &this_week).is_le() {
            let (count, target) = week_progress(h, &w)?;
            if count >= target {
                current += 1;
            } else if w != start_week && w != this_week {
                // The first (partial) week and this one (still going) don't break a streak.
                current = 0;
            }
            best = best.max(current);
            w = shift_date(&w, 7)?;
        }
        return Ok((current, best));
    }
    let mut d = first.clone();
    // (Without a start date: `undefined <= today` is false.)
    while !d.is_empty() && cmp_utf16(&d, today).is_le() {
        let state = day_state_from(h, &d, today, &first)?;
        if state == "done" {
            current += 1;
        } else if (state == "missed" || state == "partial") && d != today {
            current = 0;
        }
        best = best.max(current);
        d = shift_date(&d, 1)?;
    }
    Ok((current, best))
}

/// `habits.ts` `habitStats`: `{ streak, best, unit, total, rate }`.
///
/// # Errors
/// When a date isn't one.
pub fn habit_stats(h: &HabitData, today: &str, start: i64) -> Result<Obj> {
    let (current, best) = runs(h, today, start)?;
    let total: f64 = h.checkins.values().map(|c| c.count).sum();
    let mut met = 0_u32;
    let mut counted = 0_u32;
    if h.goal.per == "week" {
        let this_week = week_of(today, start)?;
        let first = first_day(h);
        for i in 0..12 {
            let w = shift_date(&this_week, -7 * i)?;
            if cmp_utf16(&shift_date(&w, 6)?, &first).is_lt() {
                break;
            }
            let (count, target) = week_progress(h, &w)?;
            if count >= target {
                met += 1;
            } else if w == this_week {
                continue;
            }
            counted += 1;
        }
    } else {
        let first = first_day(h);
        for i in 0..30 {
            let state = day_state_from(h, &shift_date(today, -i)?, today, &first)?;
            if state == "done" {
                met += 1;
            } else if state != "missed" && state != "partial" {
                continue;
            }
            if i == 0 && state != "done" {
                continue;
            }
            counted += 1;
        }
    }
    let mut out = Obj::new();
    out.insert("streak".into(), Value::from(current));
    out.insert("best".into(), Value::from(best));
    // (`h.goal.per`: undefined without one.)
    if !h.goal.per.is_empty() {
        out.insert("unit".into(), Value::from(h.goal.per.clone()));
    }
    out.insert("total".into(), num_value(total));
    out.insert(
        "rate".into(),
        if counted == 0 {
            Value::Null
        } else {
            num_value(f64::from(met) / f64::from(counted))
        },
    );
    Ok(out)
}

#[cfg(test)]
mod tests {
    use serde_json::json;

    use super::*;

    /// The routine `fields` in a list, with who did what on one day: `(user, count, skipped)`.
    fn in_a_list(fields: &Value, days: &[(&str, u32, bool)]) -> Obj {
        let logs: Vec<Value> = days
            .iter()
            .map(|(user, count, skipped)| {
                let at = "2026-12-28T10:00:00.000Z";
                let day = json!({ "fields": { "count": count, "skipped": skipped },
                                  "t": at });
                json!({ "user": user, "days": { "2026-12-28": day } })
            })
            .collect();
        let parts = HabitParts {
            id: "h",
            space_id: "s",
            list_id: Some("l"),
            fields: fields.as_object().unwrap(),
            stamps: None,
            prefs: None,
            logs: logs.iter().filter_map(Value::as_object).collect(),
        };
        resolve_habit(&parts, Some("ann"))
    }

    #[test]
    fn a_day_someone_skipped_is_skipped_for_everyone_who_does_it_together() {
        for (ann, bob) in [(true, false), (false, true)] {
            let habit = in_a_list(&json!({}), &[("ann", 0, ann), ("bob", 1, bob)]);
            assert_eq!(
                habit["data"]["checkins"],
                json!({ "2026-12-28": { "count": 1.0, "skipped": true } })
            );
        }
    }

    #[test]
    fn a_chore_is_done_for_everyone_whoever_did_it() {
        // Even one that was a habit each does for themselves before.
        let routine = |kind: &str| json!({ "kind": kind, "mode": "each" });
        let did = [("bob", 1, false)];
        let chore = in_a_list(&routine("chore"), &did);
        assert_eq!(chore["data"]["checkins"]["2026-12-28"]["count"], json!(1.0));
        assert_eq!(chore["takesPart"], json!(true));
        let habit = in_a_list(&routine("build"), &did);
        assert_eq!(habit["data"]["checkins"], json!({}));
        assert_eq!(habit["takesPart"], json!(false));
    }
}
