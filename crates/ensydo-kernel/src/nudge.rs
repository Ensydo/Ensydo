//! Port of the TS core's `nudge.ts`: the daily overdue nudge, worked out from the decrypted
//! records (overdue tasks, chores past due, Do routines behind), and when it comes. Times are ms;
//! the host's zone comes in as a [`Zone`]. Tests: `nudge.test.ts` on the shim, and below.

use crate::sorted::CollectSorted as _;
use std::collections::{BTreeMap, BTreeSet};

use indexmap::IndexMap;
use serde_json::{Map, Value};

use crate::habits::{
    HabitDays, HabitError, HabitRecord, days_from_json, resolve_habits, shift_date, weekday_of,
};
use crate::js::{cmp_num, cmp_utf16, to_number, truthy};
use crate::routines::{Kind, Often, days_between, next_due_date, routine_day_state, turn_of};
use crate::streak_reminder::StreakHabit;
use crate::zone::Zone;

type Obj = Map<String, Value>;
type Result<T> = std::result::Result<T, HabitError>;

/// `NudgeDays`: on which days it comes.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum NudgeDays {
    /// `'off'`
    Off,
    /// `'daily'`
    Daily,
    /// `'weekdays'`: Monday to Friday.
    Weekdays,
}

impl NudgeDays {
    /// The TS name.
    #[must_use]
    pub const fn name(self) -> &'static str {
        match self {
            Self::Off => "off",
            Self::Daily => "daily",
            Self::Weekdays => "weekdays",
        }
    }
}

/// `NudgeSetting`
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct NudgeSetting {
    /// On which days.
    pub days: NudgeDays,
    /// `HH:mm`, local wall-clock time.
    pub time: String,
}

/// `NUDGE_ITEM`: the item ID the nudge's reminders carry.
pub const NUDGE_ITEM: &str = "overdue-nudge";
/// `MISSED_IN_A_ROW`: a Do routine is behind after this many due days missed in a row.
pub const MISSED_IN_A_ROW: i64 = 3;
/// How far back a routine's missed days are looked for.
const LOOK_BACK_DAYS: i64 = 62;
/// `DEFAULT_NUDGE.time`
const DEFAULT_TIME: &str = "09:00";

/// `nudgeSettingOf`: the setting from a settings record's fields (missing or unknown: the
/// default, every day at 9:00).
#[must_use]
pub fn nudge_setting_of(fields: Option<&Value>) -> NudgeSetting {
    let get = |k: &str| fields.and_then(|f| f.get(k));
    let days = match get("overdueNudge").and_then(Value::as_str) {
        Some("off") => NudgeDays::Off,
        Some("weekdays") => NudgeDays::Weekdays,
        _ => NudgeDays::Daily,
    };
    let time = match get("overdueNudgeTime") {
        None | Some(Value::Null) => DEFAULT_TIME.to_owned(),
        Some(Value::String(s)) => s.clone(),
        Some(v) => v.to_string(),
    };
    NudgeSetting { days, time }
}

/// `nudgeSetting`: the setting, from the records (the settings record's).
#[must_use]
pub fn nudge_setting(records: &[HabitRecord<'_>]) -> NudgeSetting {
    for r in records {
        if let Some(p) = r.payload
            && p.get("type").and_then(Value::as_str) == Some("settings")
        {
            return nudge_setting_of(p.get("fields"));
        }
    }
    nudge_setting_of(None)
}

/// `OverdueTask`: open and started on an earlier day, or past its deadline.
#[derive(Debug, Clone, PartialEq)]
pub struct OverdueTask {
    /// The task's ID.
    pub id: String,
    /// Its space.
    pub space_id: String,
    /// `title ?? ''`
    pub title: Value,
    /// `priority ?? 0`
    pub priority: Value,
    /// Its start or its deadline, whichever is earlier.
    pub since: String,
}

/// `BehindRoutine`: a chore past due, or a Do routine with its last due days missed.
#[derive(Debug, Clone, PartialEq)]
pub struct BehindRoutine {
    /// The habit's ID.
    pub id: String,
    /// Its space.
    pub space_id: String,
    /// `fields.name ?? ''`
    pub name: Value,
    /// `'due'` or `'missed'`.
    pub why: &'static str,
    /// Days past due, or due days missed in a row.
    pub days: i64,
}

/// `Overdue`
#[derive(Debug, Clone, PartialEq, Default)]
pub struct Overdue {
    /// The oldest first, then higher priority.
    pub tasks: Vec<OverdueTask>,
    /// The longest behind first.
    pub routines: Vec<BehindRoutine>,
}

/// A `habits.ts` `ResolvedHabit`, as the nudge and the reminders read it.
#[derive(Debug, Clone)]
pub struct Habit {
    /// `id`
    pub id: String,
    /// `spaceId`
    pub space_id: String,
    /// `listId`, when it's in a list.
    pub list_id: Option<String>,
    /// `fields.name ?? ''`
    pub name: Value,
    /// `reminders`: this user's times, `HH:mm`.
    pub reminders: Vec<String>,
    /// `byPerson`
    pub by_person: IndexMap<String, HabitDays>,
    /// Routine, track and flags.
    pub streak: StreakHabit,
}

impl Habit {
    /// A `ResolvedHabit` as JSON.
    #[must_use]
    pub fn from_json(h: &Value) -> Self {
        let text = |k: &str| h.get(k).and_then(Value::as_str).unwrap_or("").to_owned();
        Self {
            id: text("id"),
            space_id: text("spaceId"),
            list_id: h
                .get("listId")
                .and_then(Value::as_str)
                .filter(|s| !s.is_empty())
                .map(str::to_owned),
            name: match h.get("fields").and_then(|f| f.get("name")) {
                None | Some(Value::Null) => Value::from(""),
                Some(v) => v.clone(),
            },
            reminders: h
                .get("reminders")
                .and_then(Value::as_array)
                .into_iter()
                .flatten()
                .map(|t| t.as_str().map_or_else(|| t.to_string(), str::to_owned))
                .collect(),
            by_person: h
                .get("byPerson")
                .and_then(Value::as_object)
                .into_iter()
                .flatten()
                .map(|(k, v)| (k.clone(), days_from_json(Some(v))))
                .collect(),
            streak: StreakHabit::from_json(h),
        }
    }

    /// `resolveHabits(records, me)`, typed.
    #[must_use]
    pub fn all(records: &[HabitRecord<'_>], me: Option<&str>) -> Vec<Self> {
        resolve_habits(records, me)
            .into_values()
            .map(|h| Self::from_json(&Value::Object(h)))
            .collect()
    }
}

/// What can be overdue, worked out once for any number of days.
pub struct Candidates {
    tasks: Vec<OverdueTask>,
    routines: Vec<Habit>,
    /// Each routine's day states so far, by day (a day before the morning asked about reads the
    /// same whichever later morning asks).
    states: Vec<BTreeMap<String, &'static str>>,
}

/// `meOf`: this user's ID, the space of a personal-only record.
fn me_of(records: &[HabitRecord<'_>]) -> Option<String> {
    records
        .iter()
        .find(|r| {
            matches!(
                r.payload
                    .and_then(|p| p.get("type"))
                    .and_then(Value::as_str),
                Some("settings" | "habitPrefs" | "reminderSeen")
            )
        })
        .map(|r| r.space_id.to_owned())
}

fn fields(p: &Obj) -> Option<&Obj> {
    p.get("fields").and_then(Value::as_object)
}

fn type_of(p: &Obj) -> Option<&str> {
    p.get("type").and_then(Value::as_str)
}

/// `candidates(records, watched)`
#[must_use]
pub fn candidates(records: &[HabitRecord<'_>], watched: &BTreeSet<String>) -> Candidates {
    let mut closed: BTreeSet<&str> = watched.iter().map(String::as_str).collect_set();
    for r in records {
        if let Some(p) = r.payload
            && type_of(p) == Some("list")
        {
            let f = fields(p);
            if truthy(f.and_then(|f| f.get("deletedAt")))
                || truthy(f.and_then(|f| f.get("archivedAt")))
            {
                closed.insert(r.space_id);
            }
        }
    }
    let mut tasks = Vec::new();
    for r in records {
        let Some(p) = r.payload else { continue };
        if type_of(p) != Some("item") || closed.contains(r.space_id) {
            continue;
        }
        let empty = Obj::new();
        let f = fields(p).unwrap_or(&empty);
        let task = match f.get("kind") {
            None | Some(Value::Null) => true,
            Some(k) => k.as_str() == Some("task"),
        };
        if !task || truthy(f.get("completedAt")) || truthy(f.get("deletedAt")) {
            continue;
        }
        let date = |k: &str| {
            f.get(k)
                .and_then(|d| d.get("date"))
                .and_then(Value::as_str)
                .filter(|d| !d.is_empty())
        };
        let Some(since) = [date("start"), date("deadline")]
            .into_iter()
            .flatten()
            .min_by(|a, b| cmp_utf16(a, b))
        else {
            continue;
        };
        let or = |k: &str, d: Value| match f.get(k) {
            None | Some(Value::Null) => d,
            Some(v) => v.clone(),
        };
        tasks.push(OverdueTask {
            id: r.id.to_owned(),
            space_id: r.space_id.to_owned(),
            title: or("title", Value::from("")),
            priority: or("priority", Value::from(0)),
            since: since.to_owned(),
        });
    }
    // In the order `overdueFrom` gives them (oldest first, then higher priority), once: a
    // stable sort, so a morning's (those since an earlier day) is this list's head, in its order.
    tasks.sort_by(by_age_then_priority);
    let me = me_of(records);
    let routines: Vec<Habit> = Habit::all(records, me.as_deref())
        .into_iter()
        .filter(|h| {
            let s = &h.streak;
            if s.archived || s.deleted || !s.takes_part || s.routine.kind == Kind::Avoid {
                return false;
            }
            if h.list_id.as_deref().is_some_and(|l| closed.contains(l)) {
                return false;
            }
            let turn = if h.list_id.is_some() && s.routine.kind == Kind::Chore {
                turn_of(&h.by_person, &s.routine, None).filter(|t| !t.is_empty())
            } else {
                None
            };
            match (turn, me.as_deref()) {
                (Some(turn), Some(me)) if !me.is_empty() => turn == me,
                _ => true,
            }
        })
        .collect();
    let states = vec![BTreeMap::new(); routines.len()];
    Candidates {
        tasks,
        routines,
        states,
    }
}

/// `behind`: how far a routine is behind on the morning of `date` (`(why, days)`).
fn behind(
    h: &Habit,
    date: &str,
    week_start: i64,
    states: &mut BTreeMap<String, &'static str>,
) -> Result<Option<(&'static str, i64)>> {
    let r = &h.streak.routine;
    let track = &h.streak.track;
    if track.data.start_unknown() {
        return Ok(None);
    }
    if r.kind == Kind::Chore
        && matches!(
            r.often,
            Often::Every {
                from_done: true,
                ..
            }
        )
    {
        let due = next_due_date(track, None)?.filter(|d| !d.is_empty());
        return Ok(match due {
            Some(due) if cmp_utf16(&due, date).is_lt() => Some(("due", days_between(&due, date)?)),
            _ => None,
        });
    }
    let mut missed = 0;
    let mut first = date.to_owned();
    for i in 1..=LOOK_BACK_DAYS {
        let day = shift_date(date, -i)?;
        let state = match states.get(&day) {
            Some(s) => *s,
            None => {
                let s = routine_day_state(track, &day, date, week_start)?;
                states.insert(day.clone(), s);
                s
            }
        };
        if state == "off" {
            continue;
        }
        if state != "missed" && state != "overdue" {
            break;
        }
        missed += 1;
        first = day;
    }
    if r.kind == Kind::Chore {
        return Ok(if missed > 0 {
            Some(("due", days_between(&first, date)?))
        } else {
            None
        });
    }
    Ok((missed >= MISSED_IN_A_ROW).then_some(("missed", missed)))
}

/// `overdueFrom`
///
/// # Errors
/// When a date isn't one.
pub fn overdue_from(c: &mut Candidates, date: &str, week_start: i64) -> Result<Overdue> {
    overdue_head(c, date, week_start, usize::MAX).map(|(_, o)| o)
}

/// The oldest first, then higher priority (one that isn't a number as 0, so the order is total).
fn by_age_then_priority(a: &OverdueTask, b: &OverdueTask) -> std::cmp::Ordering {
    let priority = |p: &Value| {
        let n = to_number(Some(p));
        if n.is_nan() { 0.0 } else { n }
    };
    cmp_utf16(&a.since, &b.since)
        .then_with(|| cmp_num(priority(&b.priority), priority(&a.priority)))
}

/// [`overdue_from`] with at most the first `most` tasks, and how many there are in all: what a
/// nudge's text needs, without copying every overdue task for each morning.
///
/// # Errors
/// When a date isn't one.
pub fn overdue_head(
    c: &mut Candidates,
    date: &str,
    week_start: i64,
    most: usize,
) -> Result<(usize, Overdue)> {
    // The candidates are in order, oldest first: those since an earlier day are the head.
    let count = c
        .tasks
        .partition_point(|t| cmp_utf16(&t.since, date).is_lt());
    let tasks: Vec<OverdueTask> = c.tasks.iter().take(count.min(most)).cloned().collect();
    let mut routines = Vec::new();
    for (h, states) in c.routines.iter().zip(c.states.iter_mut()) {
        // A routine that can't be worked out is left out, not the others with it.
        if let Ok(Some((why, days))) = behind(h, date, week_start, states) {
            routines.push(BehindRoutine {
                id: h.id.clone(),
                space_id: h.space_id.clone(),
                name: h.name.clone(),
                why,
                days,
            });
        }
    }
    routines.sort_by_key(|r| std::cmp::Reverse(r.days));
    Ok((count, Overdue { tasks, routines }))
}

/// `overdueOn`: what's overdue on the morning of `date`.
///
/// # Errors
/// When a date isn't one.
pub fn overdue_on(
    records: &[HabitRecord<'_>],
    date: &str,
    week_start: i64,
    watched: &BTreeSet<String>,
) -> Result<Overdue> {
    overdue_from(&mut candidates(records, watched), date, week_start)
}

/// `nudgeDay`: whether the nudge comes on a day (weekdays: Monday to Friday).
fn nudge_day(s: &NudgeSetting, date: &str) -> bool {
    match s.days {
        NudgeDays::Off => false,
        NudgeDays::Daily => true,
        // `new Date(\`${date}T12:00\`).getDay()`: NaN (not a weekend) for what isn't a date.
        NudgeDays::Weekdays => weekday_of(date).map_or(true, |d| d != 0 && d != 6),
    }
}

/// `NudgeTime`: one morning's nudge (ms) and its day.
#[derive(Debug, Clone, PartialEq)]
pub struct NudgeTime {
    /// When, in ms.
    pub at: f64,
    /// The day.
    pub date: String,
}

/// `morningsFrom`
///
/// # Errors
/// When a date isn't one.
pub fn mornings_from(
    c: &mut Candidates,
    now: f64,
    week_start: i64,
    days: f64,
    setting: &NudgeSetting,
    zone: &dyn Zone,
) -> Result<Vec<NudgeTime>> {
    if setting.days == NudgeDays::Off || (c.tasks.is_empty() && c.routines.is_empty()) {
        return Ok(Vec::new());
    }
    let today = zone.local_date(now);
    let mut out = Vec::new();
    let mut found = false;
    let mut i = 0_i64;
    #[expect(clippy::cast_precision_loss, reason = "a few days")]
    while (i as f64) < days {
        let date = shift_date(&today, i)?;
        i += 1;
        if !nudge_day(setting, &date) {
            continue;
        }
        let at = zone.local_ms(&date, &setting.time);
        if at.is_nan() || at <= now {
            continue;
        }
        if !found {
            let (count, o) = overdue_head(c, &date, week_start, 0)?;
            found = count > 0 || !o.routines.is_empty();
        }
        if found {
            out.push(NudgeTime { at, date });
        }
    }
    Ok(out)
}

/// `nudgeTimes`: when the nudge comes after `now`, over the next `days` days.
///
/// # Errors
/// When a date isn't one.
pub fn nudge_times(
    records: &[HabitRecord<'_>],
    now: f64,
    week_start: i64,
    days: f64,
    setting: &NudgeSetting,
    watched: &BTreeSet<String>,
    zone: &dyn Zone,
) -> Result<Vec<NudgeTime>> {
    mornings_from(
        &mut candidates(records, watched),
        now,
        week_start,
        days,
        setting,
        zone,
    )
}

/// `nudges`: `nudgeTimes`, each with what's overdue then.
///
/// # Errors
/// When a date isn't one.
pub fn nudges(
    records: &[HabitRecord<'_>],
    now: f64,
    week_start: i64,
    days: f64,
    setting: &NudgeSetting,
    watched: &BTreeSet<String>,
    zone: &dyn Zone,
) -> Result<Vec<(NudgeTime, Overdue)>> {
    let mut c = candidates(records, watched);
    let times = mornings_from(&mut c, now, week_start, days, setting, zone)?;
    times
        .into_iter()
        .map(|t| {
            let o = overdue_from(&mut c, &t.date, week_start)?;
            Ok((t, o))
        })
        .collect()
}

#[cfg(test)]
mod tests {
    use serde_json::json;

    use super::*;
    use crate::routines::Period;

    #[test]
    fn setting_of() {
        assert_eq!(nudge_setting_of(None).days, NudgeDays::Daily);
        assert_eq!(nudge_setting_of(None).time, "09:00");
        let s = nudge_setting_of(Some(
            &json!({"overdueNudge": "weekdays", "overdueNudgeTime": "07:30"}),
        ));
        assert_eq!((s.days, s.time.as_str()), (NudgeDays::Weekdays, "07:30"));
        assert_eq!(
            nudge_setting_of(Some(&json!({"overdueNudge": "nope"}))).days,
            NudgeDays::Daily
        );
    }

    #[test]
    fn overdue_tasks_oldest_first_then_priority() {
        let a = json!({"type": "item", "fields": {"title": "a", "start": {"date": "2026-01-03"}, "priority": 1}});
        let b = json!({"type": "item", "fields": {"title": "b", "deadline": {"date": "2026-01-02"}, "start": {"date": "2026-01-05"}}});
        let c = json!({"type": "item", "fields": {"title": "c", "start": {"date": "2026-01-03"}, "priority": 3}});
        let done = json!({"type": "item", "fields": {"start": {"date": "2026-01-01"}, "completedAt": "x"}});
        let ps = [a, b, c, done];
        let records: Vec<HabitRecord<'_>> = ps
            .iter()
            .zip(["a", "b", "c", "d"])
            .map(|(p, id)| HabitRecord {
                id,
                space_id: "s",
                payload: p.as_object(),
            })
            .collect();
        let o = overdue_on(&records, "2026-01-04", 1, &BTreeSet::new()).unwrap_or_default();
        let ids: Vec<&str> = o.tasks.iter().map(|t| t.id.as_str()).collect();
        assert_eq!(ids, ["b", "c", "a"]);
    }

    #[test]
    fn a_routine_that_cant_be_worked_out_leaves_the_others() {
        let h = json!({"type": "habit", "fields": {"name": "h", "goal": {"per": "day", "count": 1}, "startDate": "2025-12-01"}});
        let records: Vec<HabitRecord<'_>> = ["a", "b"]
            .into_iter()
            .map(|id| HabitRecord {
                id,
                space_id: "s",
                payload: h.as_object(),
            })
            .collect();
        let mut c = candidates(&records, &BTreeSet::new());
        let bad = &mut c.routines[0].streak;
        let done = json!({ "count": 1 });
        let day = days_from_json(Some(&json!({ "2026-01-01": done })))["2026-01-01"].clone();
        bad.track.data.checkins.insert("!".into(), day);
        bad.routine.kind = Kind::Chore;
        bad.routine.often = Often::Every {
            n: 1.0,
            unit: Period::Day,
            from_done: true,
        };
        bad.track.routine = bad.routine.clone();
        let (_, o) = overdue_head(&mut c, "2026-01-04", 1, 5).unwrap();
        let ids: Vec<&str> = o.routines.iter().map(|r| r.id.as_str()).collect();
        assert_eq!(ids, ["b"]);
    }
}
