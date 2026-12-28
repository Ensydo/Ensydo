//! `routines.ts`: a habit's routine (kind, how often, how much, who) read from its fields
//! (`routineOf`, as JSON objects in the TS's key order), and what the apps work out from a
//! routine and its check-ins: periods, progress, due dates, day states, streaks and whose turn
//! a chore is ([`Routine`] and [`Track`], typed). Dates are local `YYYY-MM-DD` strings, compared
//! as strings, with the day arithmetic of `habits.ts`.
//! Tests: `packages/kernel/test/routines.test.ts`, `view.test.ts`, `habits-shared.test.ts` (on the
//! shim); `#[cfg(test)]` below.

use crate::sorted::sort_shared;
use std::collections::BTreeMap;

use indexmap::IndexMap;
use serde_json::{Map, Value};

use crate::dates::days_in_month;
use crate::habits::{
    Day, HabitData, HabitDays, HabitError, first_day, parse, shift_date, week_of, weekday_of,
};
use crate::js::{cmp_utf16, distinct, num_value, number_to_string, to_number, truthy};
use crate::merge::time_of;

type Result<T> = std::result::Result<T, HabitError>;

type Obj = Map<String, Value>;

/// `routines.ts` `ROUTINE_KINDS`.
pub const ROUTINE_KINDS: [&str; 3] = ["build", "avoid", "chore"];

fn obj(entries: Vec<(&str, Value)>) -> Value {
    Value::Object(
        entries
            .into_iter()
            .map(|(k, v)| (k.to_owned(), v))
            .collect(),
    )
}

/// `routines.ts` `ONCE`: a plain routine's amount.
fn once() -> Value {
    obj(vec![
        ("target", Value::from(1)),
        ("unit", Value::from("times")),
        ("step", Value::from(1)),
    ])
}

/// `routines.ts` `defaultStep`: a sensible tap step for a unit.
#[must_use]
pub fn default_step(unit: &str) -> u32 {
    match unit {
        "pages" | "min" => 5,
        "ml" => 250,
        _ => 1,
    }
}

/// `routines.ts` `oftenOfGoal`: a goal of the old shape as `often`.
#[must_use]
pub fn often_of_goal(goal: Option<&Value>) -> Value {
    let get = |k: &str| goal.and_then(|g| g.get(k));
    let per = get("per");
    let mut out = Obj::new();
    out.insert("type".into(), Value::from("times"));
    if let Some(per) = per {
        out.insert("per".into(), per.clone());
    }
    if let Some(count) = get("count") {
        out.insert("count".into(), count.clone());
    }
    if per.and_then(Value::as_str) == Some("day") && truthy(get("days")) {
        out.insert("days".into(), get("days").cloned().unwrap_or(Value::Null));
    }
    Value::Object(out)
}

fn is_period(v: Option<&Value>) -> bool {
    matches!(v.and_then(Value::as_str), Some("day" | "week" | "month"))
}

/// `[...new Set(days)].sort()`: unique, then in JS's default order (as strings).
fn unique_sorted(days: &Value) -> Value {
    let mut out: Vec<Value> = distinct(days.as_array().into_iter().flatten())
        .into_iter()
        .cloned()
        .collect();
    let key = |v: &Value| match v {
        Value::String(s) => s.clone(),
        Value::Number(n) => number_to_string(n.as_f64().unwrap_or(f64::NAN)),
        other => other.to_string(),
    };
    sort_shared(&mut out, |a, b| cmp_utf16(&key(a), &key(b)));
    Value::Array(out)
}

/// `readOften`: `often` as stored, checked: `None` for a shape this client doesn't know.
fn read_often(o: Option<&Value>) -> Option<Obj> {
    let o = o.filter(|o| truthy(Some(o)))?;
    let get = |k: &str| o.get(k);
    let ty = get("type").and_then(Value::as_str);
    if ty == Some("times") && is_period(get("per")) && get("count").is_some() {
        let mut out = Obj::new();
        out.insert("type".into(), Value::from("times"));
        out.insert("per".into(), get("per").cloned().unwrap_or(Value::Null));
        out.insert("count".into(), get("count").cloned().unwrap_or(Value::Null));
        if get("per").and_then(Value::as_str) == Some("day")
            && let Some(days) = get("days").filter(|d| truthy(Some(d)))
        {
            out.insert("days".into(), unique_sorted(days));
        }
        return Some(out);
    }
    if ty == Some("every") && is_period(get("unit")) && get("n").is_some() {
        let from = if get("from").and_then(Value::as_str) == Some("done") {
            "done"
        } else {
            "schedule"
        };
        let mut out = Obj::new();
        out.insert("type".into(), Value::from("every"));
        // As `count`: at least one.
        let n = get("n").filter(|n| to_number(Some(n)) >= 1.0);
        out.insert("n".into(), n.cloned().unwrap_or_else(|| Value::from(1)));
        out.insert("unit".into(), get("unit").cloned().unwrap_or(Value::Null));
        out.insert("from".into(), Value::from(from));
        return Some(out);
    }
    None
}

/// `readWho`: who does a chore.
fn read_who(w: Option<&Value>) -> Value {
    let Some(w) = w.filter(|w| truthy(Some(w))) else {
        return Value::Null;
    };
    match w.get("mode").and_then(Value::as_str) {
        Some("turns") => {
            let members = w.get("members").and_then(Value::as_array);
            let members = distinct(members.into_iter().flatten());
            let members = members.into_iter().cloned().collect();
            obj(vec![
                ("mode", Value::from("turns")),
                ("members", Value::Array(members)),
            ])
        }
        Some("one") if truthy(w.get("person")) => obj(vec![
            ("mode", Value::from("one")),
            ("person", w.get("person").cloned().unwrap_or(Value::Null)),
        ]),
        _ => obj(vec![("mode", Value::from("anyone"))]),
    }
}

/// `routines.ts` `routineOf`: a habit's routine from its fields (`goal`, `kind`, `often`,
/// `amount`, `who`). Missing or unknown parts take their defaults; `stamps` (the record's
/// `t`/`ts`): a Do routine's `goal` changed after its `often` wins.
#[must_use]
pub fn routine_of(f: &Obj, stamps: Option<&Obj>) -> Obj {
    let kind = f
        .get("kind")
        .and_then(Value::as_str)
        .filter(|k| ROUTINE_KINDS.contains(k))
        .unwrap_or("build");
    let mut often = read_often(f.get("often"));
    if often.is_some()
        && kind == "build"
        && let Some(stamps) = stamps
    {
        let mut s = stamps.clone();
        s.insert("fields".into(), Value::Object(f.clone()));
        if cmp_utf16(&time_of(&s, "goal"), &time_of(&s, "often")).is_gt() {
            often = None;
        }
    }
    let mut often = match often {
        Some(o) => o,
        None => match often_of_goal(f.get("goal")) {
            Value::Object(o) => o,
            _ => Obj::new(),
        },
    };
    let times = often.get("type").and_then(Value::as_str) == Some("times");
    if kind == "avoid" && !times {
        often = match obj(vec![
            ("type", Value::from("times")),
            ("per", Value::from("day")),
            ("count", Value::from(0)),
        ]) {
            Value::Object(o) => o,
            _ => Obj::new(),
        };
    } else if kind == "avoid" && times && truthy(often.get("days")) {
        often.shift_remove("days");
    }
    let times = often.get("type").and_then(Value::as_str) == Some("times");
    if kind != "avoid" && times && to_number(often.get("count")) < 1.0 {
        often.insert("count".into(), Value::from(1));
    }
    // Copies: a routine is the caller's to change.
    let amount = f
        .get("amount")
        .filter(|a| !a.is_null())
        .cloned()
        .unwrap_or_else(once);
    let who = if kind == "chore" {
        read_who(f.get("who"))
    } else {
        Value::Null
    };
    let mut out = Obj::new();
    out.insert("kind".into(), Value::from(kind));
    out.insert("often".into(), Value::Object(often));
    out.insert("amount".into(), amount);
    out.insert("who".into(), who);
    out
}

// Typed routines ------------------------------------------------------------------------------

/// `routines.ts` `RoutineKind`: Do, Avoid or Chore.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Kind {
    /// `'build'`: a tap is done, a day without is missed.
    Build,
    /// `'avoid'`: a tap is a slip.
    Avoid,
    /// `'chore'`: due again some time after it was last done.
    Chore,
}

/// `routines.ts` `Period`.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Period {
    /// `'day'`
    Day,
    /// `'week'`
    Week,
    /// `'month'`
    Month,
}

impl Period {
    /// The TS name.
    #[must_use]
    pub const fn name(self) -> &'static str {
        match self {
            Self::Day => "day",
            Self::Week => "week",
            Self::Month => "month",
        }
    }
}

/// `routines.ts` `HabitOften`.
#[derive(Debug, Clone, PartialEq)]
pub enum Often {
    /// `count` times a `per` (on `days` only, 0 = Sunday, for a day); Avoid: at most.
    Times {
        /// Per day, week or month.
        per: Period,
        /// How many times.
        count: f64,
        /// The weekdays, when only some.
        days: Option<Vec<f64>>,
    },
    /// Once every `n` `unit`s, on schedule or after it's done (`from_done`).
    Every {
        /// How many units.
        n: f64,
        /// Days, weeks or months.
        unit: Period,
        /// `from: 'done'`.
        from_done: bool,
    },
}

impl Often {
    /// An `often` object as the routine functions read it: a `type` that isn't `'times'` reads
    /// as `'every'`, a `per` that isn't day or week as a month, a `unit` that isn't week or
    /// month as days (as the TS's `if`s fall through).
    #[must_use]
    pub fn from_json(v: Option<&Value>) -> Self {
        let get = |k: &str| v.and_then(|o| o.get(k));
        let period = |k: &str, other: Period| match get(k).and_then(Value::as_str) {
            Some("day") => Period::Day,
            Some("week") => Period::Week,
            Some("month") => Period::Month,
            _ => other,
        };
        if get("type").and_then(Value::as_str) == Some("times") {
            Self::Times {
                per: period("per", Period::Month),
                count: to_number(get("count")),
                days: get("days").filter(|d| truthy(Some(d))).map(|d| {
                    distinct(d.as_array().into_iter().flatten())
                        .into_iter()
                        .map(|x| to_number(Some(x)))
                        .collect()
                }),
            }
        } else {
            Self::Every {
                n: to_number(get("n")),
                unit: period("unit", Period::Day),
                from_done: get("from").and_then(Value::as_str) == Some("done"),
            }
        }
    }

    /// `type: 'every', from: 'done'`: no fixed periods.
    const fn after_done(&self) -> bool {
        matches!(
            self,
            Self::Every {
                from_done: true,
                ..
            }
        )
    }
}

/// `routines.ts` `HabitWho`: who does a chore.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Who {
    /// Anyone.
    Anyone,
    /// Taking turns, among `members` in the order shown.
    Turns(Vec<String>),
    /// Always this person.
    One(String),
}

/// `routines.ts` `Routine`, typed (only what the functions below read of `amount`: its target).
#[derive(Debug, Clone, PartialEq)]
pub struct Routine {
    /// Do, Avoid or Chore.
    pub kind: Kind,
    /// How often.
    pub often: Often,
    /// How much makes a time (`amount.target`), in the unit.
    pub target: f64,
    /// For chores in a list.
    pub who: Option<Who>,
}

impl Routine {
    /// A routine object (`routineOf`'s output) typed; unknown kinds read as Do.
    #[must_use]
    pub fn from_json(v: &Value) -> Self {
        let kind = match v.get("kind").and_then(Value::as_str) {
            Some("avoid") => Kind::Avoid,
            Some("chore") => Kind::Chore,
            _ => Kind::Build,
        };
        let target = v
            .get("amount")
            .filter(|a| !a.is_null())
            .map_or(1.0, |a| to_number(a.get("target")));
        let who = v.get("who").filter(|w| truthy(Some(w))).map(|w| {
            match w.get("mode").and_then(Value::as_str) {
                Some("turns") => Who::Turns(
                    w.get("members")
                        .and_then(Value::as_array)
                        .into_iter()
                        .flatten()
                        .filter_map(Value::as_str)
                        .map(str::to_owned)
                        .collect(),
                ),
                Some("one") => Who::One(
                    w.get("person")
                        .and_then(Value::as_str)
                        .unwrap_or("")
                        .to_owned(),
                ),
                _ => Who::Anyone,
            }
        });
        Self {
            kind,
            often: Often::from_json(v.get("often")),
            target,
            who,
        }
    }
}

/// `routines.ts` `RoutineTrack`: a resolved habit's `data`, its routine typed.
#[derive(Debug, Clone, PartialEq)]
pub struct Track {
    /// Goal, start date and check-ins.
    pub data: HabitData,
    /// `routineOfTrack`: its `routine`, or (unresolved) a Do routine of its goal.
    pub routine: Routine,
}

impl Track {
    /// A track from JSON (`HabitData` with or without its `routine`).
    #[must_use]
    pub fn from_json(v: &Value) -> Self {
        let routine = match v.get("routine").filter(|r| !r.is_null()) {
            Some(r) => Routine::from_json(r),
            None => {
                let mut f = Obj::new();
                if let Some(goal) = v.get("goal") {
                    f.insert("goal".into(), goal.clone());
                }
                Routine::from_json(&Value::Object(routine_of(&f, None)))
            }
        };
        Self {
            data: HabitData::from_json(v),
            routine,
        }
    }

    fn first_day(&self) -> String {
        first_day(&self.data)
    }

    /// `amountOn`
    fn amount_on(&self, date: &str) -> f64 {
        self.data.checkins.get(date).map_or(0.0, |c| c.count)
    }

    fn skipped(&self, date: &str) -> bool {
        self.data.checkins.get(date).is_some_and(|c| c.skipped)
    }

    /// `datesOf`: the days with check-ins, sorted.
    fn dates(&self) -> Vec<&String> {
        let mut out: Vec<&String> = self.data.checkins.keys().collect();
        sort_shared(&mut out, |a, b| cmp_utf16(a, b));
        out
    }

    /// `timesIn` of a day.
    fn times_on(&self, date: &str) -> f64 {
        times_in(self.amount_on(date), self.routine.target)
    }
}

// JS numbers ----------------------------------------------------------------------------------

/// `a === b` of two JS numbers.
#[expect(clippy::float_cmp, reason = "JS's `===`, exactly")]
fn same(a: f64, b: f64) -> bool {
    a == b
}

/// `Math.min`, NaN when either is.
fn js_min(a: f64, b: f64) -> f64 {
    if a.is_nan() || b.is_nan() {
        f64::NAN
    } else {
        a.min(b)
    }
}

/// `Math.max`, NaN when either is.
fn js_max(a: f64, b: f64) -> f64 {
    if a.is_nan() || b.is_nan() {
        f64::NAN
    } else {
        a.max(b)
    }
}

/// A JS number truthy.
fn nonzero(n: f64) -> bool {
    n != 0.0 && !n.is_nan()
}

/// A whole JS number as an integer for the day arithmetic (fractions cut, NaN as 0: dates the
/// TS can't write either).
#[expect(
    clippy::cast_possible_truncation,
    reason = "day and month counts, whole numbers far within i64"
)]
fn whole(n: f64) -> i64 {
    n as i64
}

/// An integer as a JS number.
#[expect(clippy::cast_precision_loss, reason = "day counts, far within 2^53")]
fn float(n: i64) -> f64 {
    n as f64
}

/// `timesIn`: how many times a day's amount makes (40 pages with a target of 20 are 2).
fn times_in(amount: f64, target: f64) -> f64 {
    (amount / target).floor()
}

// Dates ---------------------------------------------------------------------------------------

/// `+date.slice(from, to)` as an integer (`''` is 0); an error when it isn't a number.
fn date_part(date: &str, from: usize, to: usize) -> Result<i64> {
    let s: String = date.chars().skip(from).take(to - from).collect();
    let s = s.trim();
    if s.is_empty() {
        return Ok(0);
    }
    s.parse::<i64>().map_err(|_| HabitError::InvalidDate)
}

/// `routines.ts` `daysBetween`: days from `a` to `b` (negative when `b` is before).
///
/// # Errors
/// When either isn't a date.
pub fn days_between(a: &str, b: &str) -> Result<i64> {
    Ok(parse(b)? - parse(a)?)
}

fn month_start(date: &str) -> String {
    let ym: String = date.chars().take(7).collect();
    format!("{ym}-01")
}

/// `monthIndex`
fn month_index(date: &str) -> Result<i64> {
    Ok(date_part(date, 0, 4)? * 12 + date_part(date, 5, 7)? - 1)
}

/// `routines.ts` `addMonths`: `n` months after `date`, on the same day or the month's last
/// when it's shorter.
///
/// # Errors
/// When `date` isn't one.
pub fn add_months(date: &str, n: i64) -> Result<String> {
    let i = month_index(date)? + n;
    let year = i.div_euclid(12);
    let month0 = i - year * 12;
    // `Date.UTC` reads years 0 to 99 as 1900 to 1999.
    let utc_year = if (0..=99).contains(&year) {
        year + 1900
    } else {
        year
    };
    let day = date_part(date, 8, 10)?.min(days_in_month(utc_year, month0 + 1));
    Ok(format!("{year:04}-{:02}-{day:02}", month0 + 1))
}

/// `routines.ts` `addInterval`: `n` days, weeks or months after `date`.
///
/// # Errors
/// When `date` isn't one.
pub fn add_interval(date: &str, n: i64, unit: Period) -> Result<String> {
    match unit {
        Period::Day => shift_date(date, n),
        Period::Week => shift_date(date, 7 * n),
        Period::Month => add_months(date, n),
    }
}

fn month_end(date: &str) -> Result<String> {
    shift_date(&add_months(&month_start(date), 1)?, -1)
}

/// `routines.ts` `hoursMinutes`: minutes as hours and minutes.
#[must_use]
pub fn hours_minutes(min: f64) -> (f64, f64) {
    ((min / 60.0).floor(), min % 60.0)
}

/// `routines.ts` `goalFor`: the `goal` to store next to `often`, for clients that only know
/// `goal` (a JSON `HabitGoal`).
#[must_use]
pub fn goal_for(kind: Kind, often: &Often) -> Value {
    let count = |n: f64| num_value(js_min(99.0, js_max(1.0, n)));
    let goal = |per: &str, n: Value| obj(vec![("per", Value::from(per)), ("count", n)]);
    match often {
        Often::Times {
            per,
            count: c,
            days,
        } if kind == Kind::Build => match per {
            Period::Day => {
                let mut g = goal("day", count(*c));
                if let (Some(days), Value::Object(o)) = (days, &mut g) {
                    o.insert(
                        "days".into(),
                        Value::Array(days.iter().map(|d| num_value(*d)).collect()),
                    );
                }
                g
            }
            Period::Week => goal("week", count(*c)),
            // `Math.round`: halves up.
            Period::Month => goal("week", count((c * 7.0 / 30.0 + 0.5).floor())),
        },
        Often::Every {
            n,
            unit: Period::Day,
            ..
        } if kind != Kind::Avoid && same(*n, 1.0) => goal("day", Value::from(1)),
        _ if kind == Kind::Avoid => goal("day", Value::from(1)),
        _ => goal("week", Value::from(1)),
    }
}

// Periods and progress ------------------------------------------------------------------------

/// `routines.ts` `DateRange`: a stretch of days, both ends included.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct DateRange {
    /// The first day.
    pub start: String,
    /// The last day.
    pub end: String,
}

/// `routines.ts` `periodOf`: the period `date` falls in; `None` for every N after it's done.
///
/// # Errors
/// When a date isn't one.
pub fn period_of(t: &Track, date: &str, week_start: i64) -> Result<Option<DateRange>> {
    let range = |start: String, end: String| Ok(Some(DateRange { start, end }));
    match &t.routine.often {
        Often::Times { per, .. } => match per {
            Period::Day => range(date.to_owned(), date.to_owned()),
            Period::Week => {
                let start = week_of(date, week_start)?;
                let end = shift_date(&start, 6)?;
                range(start, end)
            }
            Period::Month => range(month_start(date), month_end(date)?),
        },
        Often::Every {
            from_done: true, ..
        } => Ok(None),
        Often::Every { n, unit, .. } => {
            // (No blocks of fewer than one: the TS throws a RangeError on NaN dates there.)
            if n.is_nan() || *n < 1.0 {
                return Err(HabitError::InvalidDate);
            }
            let from = &t.data.start_date;
            if *unit == Period::Month {
                let k = (float(month_index(date)? - month_index(from)?) / n).floor();
                let start = add_months(&month_start(from), whole(k * n))?;
                let end = shift_date(&add_months(&start, whole(*n))?, -1)?;
                return range(start, end);
            }
            let (base, len) = if *unit == Period::Week {
                (week_of(from, week_start)?, 7.0 * n)
            } else {
                (from.clone(), *n)
            };
            let k = (float(days_between(&base, date)?) / len).floor();
            let start = shift_date(&base, whole(k * len))?;
            let end = shift_date(&start, whole(len - 1.0))?;
            range(start, end)
        }
    }
}

/// `routines.ts` `dayProgress`: how much of a day's goal is done.
#[derive(Debug, Clone, PartialEq)]
pub struct DayProgress {
    /// Checked in, in the unit.
    pub amount: f64,
    /// Of this much.
    pub need: f64,
    /// 0–1, for the ring.
    pub fraction: f64,
}

/// `routines.ts` `dayProgress`.
#[must_use]
pub fn day_progress(t: &Track, date: &str) -> DayProgress {
    let r = &t.routine;
    let amount = t.amount_on(date);
    let day_count = match &r.often {
        Often::Times {
            per: Period::Day,
            count,
            ..
        } => Some(*count),
        _ => None,
    };
    if r.kind == Kind::Avoid {
        let need = day_count.map_or(0.0, |c| c * r.target);
        let fraction = if nonzero(need) {
            js_min(1.0, amount / need)
        } else if nonzero(amount) {
            1.0
        } else {
            0.0
        };
        return DayProgress {
            amount,
            need,
            fraction,
        };
    }
    let need = day_count.map_or(r.target, |c| c * r.target);
    DayProgress {
        amount,
        need,
        fraction: js_min(1.0, amount / need),
    }
}

/// `routines.ts` `periodProgress`: where a period stands.
#[derive(Debug, Clone, PartialEq)]
pub struct PeriodProgress {
    /// The period.
    pub range: DateRange,
    /// Times done.
    pub times: f64,
    /// Checked in, in the unit.
    pub amount: f64,
    /// Do: times needed; Avoid: the limit, in the unit.
    pub need: f64,
    /// Met (Avoid: within the limit).
    pub met: bool,
}

/// The check-ins from `start` to `end`, in order: looked up day by day, or found among all of
/// them where the period has more days than there are check-ins (a period may be centuries long).
fn checkins_in<'t>(t: &'t Track, start: &str, end: &str) -> Result<Vec<&'t Day>> {
    let days = &t.data.checkins;
    let len = days_between(start, end)? + 1;
    if usize::try_from(len).unwrap_or(0) <= days.len() {
        return Ok((0..len)
            .filter_map(|i| days.get(&shift_date(start, i).ok()?))
            .collect());
    }
    let mut out: Vec<(&String, &Day)> = days
        .iter()
        .filter(|(date, _)| cmp_utf16(date, start).is_ge() && cmp_utf16(date, end).is_le())
        .collect();
    sort_shared(&mut out, |a, b| cmp_utf16(a.0, b.0));
    Ok(out.into_iter().map(|(_, day)| day).collect())
}

/// `routines.ts` `periodProgress`: counts days up to `up_to` only (`None`: all).
///
/// # Errors
/// When a date isn't one.
pub fn period_progress(
    t: &Track,
    date: &str,
    week_start: i64,
    up_to: Option<&str>,
) -> Result<Option<PeriodProgress>> {
    let r = &t.routine;
    let Some(range) = period_of(t, date, week_start)? else {
        return Ok(None);
    };
    let mut times = 0.0;
    let mut amount = 0.0;
    let mut skipped = 0_i64;
    let end = match up_to {
        Some(u) if !u.is_empty() && cmp_utf16(u, &range.end).is_lt() => u.to_owned(),
        _ => range.end.clone(),
    };
    for c in checkins_in(t, &range.start, &end)? {
        amount += c.count;
        times += times_in(c.count, r.target);
        if c.skipped {
            skipped += 1;
        }
    }
    let count = match &r.often {
        Often::Times { count, .. } => *count,
        Often::Every { .. } => 1.0,
    };
    if r.kind == Kind::Avoid {
        let need = count * r.target;
        return Ok(Some(PeriodProgress {
            range,
            times,
            amount,
            need,
            met: amount <= need,
        }));
    }
    // A day's goal: skipping it is the day's; N times a week or month: a skipped day lowers it
    // by one. A block of every N: only skipping all of it passes it.
    let len = days_between(&range.start, &range.end)? + 1;
    let need = if range.start == range.end {
        count
    } else if matches!(r.often, Often::Every { .. }) {
        if skipped >= len { 0.0 } else { 1.0 }
    } else {
        js_max(0.0, count - float(skipped))
    };
    Ok(Some(PeriodProgress {
        range,
        times,
        amount,
        need,
        met: times >= need,
    }))
}

// Due dates -----------------------------------------------------------------------------------

/// `before` given (truthy) and `d` not before it.
fn not_before(d: &str, before: Option<&str>) -> bool {
    before.is_some_and(|b| !b.is_empty() && !cmp_utf16(d, b).is_lt())
}

/// The last day with check-ins that `fits`.
fn last_date(t: &Track, fits: impl Fn(&str) -> bool) -> Option<String> {
    let days = t.data.checkins.keys().filter(|d| fits(d));
    days.max_by(|a, b| cmp_utf16(a, b)).cloned()
}

/// `routines.ts` `lastDone`: the last day it was done (its target reached), before `before`.
#[must_use]
pub fn last_done(t: &Track, before: Option<&str>) -> Option<String> {
    last_date(t, |d| !not_before(d, before) && t.times_on(d) >= 1.0)
}

/// `lastAnchor`: the last day it was done or, for Do, skipped, before `before`.
fn last_anchor(t: &Track, before: Option<&str>) -> Option<String> {
    let build = t.routine.kind == Kind::Build;
    last_date(t, |d| {
        !not_before(d, before) && (t.times_on(d) >= 1.0 || (build && t.skipped(d)))
    })
}

/// `routines.ts` `nextDueDate`: when a routine counted from its last time is due next; `None`
/// for others.
///
/// # Errors
/// When a date isn't one.
pub fn next_due_date(t: &Track, before: Option<&str>) -> Result<Option<String>> {
    let Often::Every {
        n,
        unit,
        from_done: true,
    } = &t.routine.often
    else {
        return Ok(None);
    };
    Ok(Some(match last_anchor(t, before) {
        Some(last) => add_interval(&last, whole(*n), *unit)?,
        None => t.first_day(),
    }))
}

/// `routines.ts` `dueIn`: days until it's due (negative: overdue); `None` for others.
///
/// # Errors
/// When a date isn't one.
pub fn due_in(t: &Track, today: &str) -> Result<Option<i64>> {
    next_due_date(t, None)?
        .map(|due| days_between(today, &due))
        .transpose()
}

/// `routines.ts` `isDueOn`: whether the routine is something to do on `date`.
///
/// # Errors
/// When a date isn't one.
pub fn is_due_on(t: &Track, date: &str, week_start: i64) -> Result<bool> {
    let r = &t.routine;
    if r.kind == Kind::Avoid || cmp_utf16(date, &t.first_day()).is_lt() {
        return Ok(false);
    }
    match &r.often {
        Often::Every {
            from_done: true, ..
        } => Ok(next_due_date(t, Some(date))?.is_some_and(|due| !cmp_utf16(date, &due).is_lt())),
        Often::Times {
            per: Period::Day,
            days,
            ..
        } => Ok(match days {
            None => true,
            Some(days) => weekday_of(date).is_ok_and(|w| days.iter().any(|d| same(*d, float(w)))),
        }),
        _ => Ok(
            period_progress(t, date, week_start, Some(&shift_date(date, -1)?))?
                .is_some_and(|p| !p.met),
        ),
    }
}

// Day states ----------------------------------------------------------------------------------

/// `routines.ts` `routineDayState`: how a day went, for the month grid (`'none'`, `'off'`,
/// `'skipped'`, `'done'`, `'partial'`, `'open'`, `'missed'`, `'kept'`, `'slip'`, `'over'`,
/// `'overdue'`).
///
/// # Errors
/// When a date isn't one.
pub fn routine_day_state(
    t: &Track,
    date: &str,
    today: &str,
    week_start: i64,
) -> Result<&'static str> {
    routine_day_state_from(t, date, today, week_start, &t.first_day())
}

/// [`routine_day_state`] with the routine's first day (`firstDay`) worked out once: finding it
/// reads every check-in, so a run of days (a streak, a month, a year) passes it in.
///
/// # Errors
/// When a date isn't one.
pub fn routine_day_state_from(
    t: &Track,
    date: &str,
    today: &str,
    week_start: i64,
    first: &str,
) -> Result<&'static str> {
    if cmp_utf16(date, today).is_gt() || cmp_utf16(date, first).is_lt() {
        return Ok("none");
    }
    let r = &t.routine;
    let amount = t.amount_on(date);
    let skipped = t.skipped(date);
    let times = times_in(amount, r.target);
    if r.kind == Kind::Avoid {
        if !nonzero(amount) {
            return Ok("kept");
        }
        let met = period_progress(t, date, week_start, Some(date))?.is_some_and(|p| p.met);
        return Ok(if met { "slip" } else { "over" });
    }
    match &r.often {
        Often::Every {
            from_done: true, ..
        } => {
            if times >= 1.0 {
                return Ok("done");
            }
            if skipped && r.kind == Kind::Build {
                return Ok("skipped");
            }
            if amount > 0.0 {
                return Ok("partial");
            }
            if next_due_date(t, Some(date))?.is_some_and(|due| cmp_utf16(date, &due).is_lt()) {
                return Ok("off");
            }
            if date == today {
                return Ok("open");
            }
            Ok(if r.kind == Kind::Chore {
                "overdue"
            } else {
                "missed"
            })
        }
        Often::Times {
            per: Period::Day,
            count,
            days,
        } => {
            if times >= *count {
                return Ok("done");
            }
            if skipped {
                return Ok("skipped");
            }
            if let Some(days) = days
                && !weekday_of(date).is_ok_and(|w| days.iter().any(|d| same(*d, float(w))))
            {
                return Ok("off");
            }
            if amount > 0.0 {
                return Ok("partial");
            }
            Ok(if date == today { "open" } else { "missed" })
        }
        _ => {
            if times >= 1.0 {
                return Ok("done");
            }
            if skipped {
                return Ok("skipped");
            }
            Ok(if amount > 0.0 { "partial" } else { "none" })
        }
    }
}

// Streaks -------------------------------------------------------------------------------------

/// `routines.ts` `RoutineStats`: a routine's numbers for its card and details.
#[derive(Debug, Clone, PartialEq)]
pub struct RoutineStats {
    /// Periods (or days kept, or times on time) in a row up to today; `None` for chores.
    pub streak: Option<f64>,
    /// The best run; `None` for chores.
    pub best: Option<f64>,
    /// What the streak counts (`'day'`, `'week'`, `'month'`, `'interval'`, `'time'`).
    pub unit: Option<&'static str>,
    /// All check-ins, in the unit.
    pub total: f64,
    /// Times done by their due date (`count`), of all times done (`of`).
    pub on_time: Option<(f64, f64)>,
}

/// `periodRuns`: the current and best streak of a periodic Do routine.
fn period_runs(t: &Track, today: &str, ws: i64) -> Result<(f64, f64)> {
    let mut current = 0.0_f64;
    let mut best = 0.0_f64;
    let first = t.first_day();
    if let Often::Times {
        per: Period::Day, ..
    } = &t.routine.often
    {
        let mut d = first.clone();
        while cmp_utf16(&d, today).is_le() {
            let s = routine_day_state_from(t, &d, today, ws, &first)?;
            if s == "done" {
                current += 1.0;
            } else if (s == "missed" || s == "partial") && d != today {
                current = 0.0;
            }
            best = best.max(current);
            d = shift_date(&d, 1)?;
        }
        return Ok((current, best));
    }
    let period = |date: &str| -> Result<DateRange> {
        period_of(t, date, ws)?.ok_or(HabitError::InvalidDate)
    };
    let first_period = period(&first)?.start;
    let this_period = period(today)?.start;
    let mut p = period(&first)?;
    while cmp_utf16(&p.start, today).is_le() {
        let met = period_progress(t, &p.start, ws, None)?.is_some_and(|x| x.met);
        if met {
            current += 1.0;
        } else if p.start != first_period && p.start != this_period {
            // The first (partial) period and this one (still going) don't break a streak.
            current = 0.0;
        }
        best = best.max(current);
        let next = period(&shift_date(&p.end, 1)?)?;
        // (A period that doesn't move on would never end.)
        if !cmp_utf16(&next.start, &p.start).is_gt() {
            return Err(HabitError::InvalidDate);
        }
        p = next;
    }
    Ok((current, best))
}

/// `doneTimes`: the times an every-N-after-done routine was done, each with whether on time.
fn done_times(t: &Track) -> Result<Vec<bool>> {
    let Often::Every { n, unit, .. } = &t.routine.often else {
        return Ok(Vec::new());
    };
    let (n, unit) = (whole(*n), *unit);
    let first = t.first_day();
    let mut out = Vec::new();
    let mut due = first.clone();
    let mut started = false;
    for d in t.dates() {
        if cmp_utf16(d, &first).is_lt() {
            continue;
        }
        let on_time = !started || cmp_utf16(d, &due).is_le();
        if t.times_on(d) < 1.0 {
            // A skipped day (Do) on or before its due date starts the count again from there.
            if t.routine.kind == Kind::Build && t.skipped(d) && on_time {
                due = add_interval(d, n, unit)?;
            }
            continue;
        }
        // Before its first due date nothing is late; after, it's on time by the due date.
        out.push(on_time);
        started = true;
        due = add_interval(d, n, unit)?;
    }
    Ok(out)
}

/// `routines.ts` `routineStats`.
///
/// # Errors
/// When a date isn't one.
pub fn routine_stats(t: &Track, today: &str, week_start: i64) -> Result<RoutineStats> {
    let r = &t.routine;
    let total = t.data.checkins.values().map(|c| c.count).sum::<f64>();
    let none = |on_time| RoutineStats {
        streak: None,
        best: None,
        unit: None,
        total,
        on_time,
    };
    if r.kind == Kind::Avoid {
        let mut current = 0.0_f64;
        let mut best = 0.0_f64;
        let first = t.first_day();
        let mut d = first.clone();
        while cmp_utf16(&d, today).is_le() {
            current = if routine_day_state_from(t, &d, today, week_start, &first)? == "over" {
                0.0
            } else {
                current + 1.0
            };
            best = best.max(current);
            d = shift_date(&d, 1)?;
        }
        return Ok(RoutineStats {
            streak: Some(current),
            best: Some(best),
            unit: Some("day"),
            total,
            on_time: None,
        });
    }
    if r.often.after_done() {
        let times = done_times(t)?;
        let on_time = (
            float(i64::try_from(times.iter().filter(|x| **x).count()).unwrap_or(i64::MAX)),
            float(i64::try_from(times.len()).unwrap_or(i64::MAX)),
        );
        if r.kind == Kind::Chore {
            return Ok(none(Some(on_time)));
        }
        let mut current = 0.0_f64;
        let mut best = 0.0_f64;
        for x in times {
            current = if x { current + 1.0 } else { 1.0 };
            best = best.max(current);
        }
        // Overdue now (not today's due date: that's still open) ends it.
        if next_due_date(t, None)?.is_some_and(|due| cmp_utf16(today, &due).is_gt()) {
            current = 0.0;
        }
        return Ok(RoutineStats {
            streak: Some(current),
            best: Some(best),
            unit: Some("time"),
            total,
            on_time: Some(on_time),
        });
    }
    // A chore has no streak (what's done is what counts).
    if r.kind == Kind::Chore {
        return Ok(none(None));
    }
    let (current, best) = period_runs(t, today, week_start)?;
    let unit = match &r.often {
        Often::Times { per, .. } => per.name(),
        Often::Every { n, unit, .. } => {
            if same(*n, 1.0) {
                unit.name()
            } else {
                "interval"
            }
        }
    };
    Ok(RoutineStats {
        streak: Some(current),
        best: Some(best),
        unit: Some(unit),
        total,
        on_time: None,
    })
}

// Who -----------------------------------------------------------------------------------------

/// `routines.ts` `Credit`: someone's credit for a day.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Credit {
    /// The day.
    pub date: String,
    /// Who it counts for (a check-in's `for`, else whose log it is).
    pub member: String,
    /// Whose log it's in.
    pub by: String,
}

/// `routines.ts` `credits`: every day someone did the routine (`target` reached), sorted by
/// date, then member. `by_person`: a resolved habit's.
#[must_use]
pub fn credits(by_person: &IndexMap<String, HabitDays>, target: f64) -> Vec<Credit> {
    let mut out: Vec<Credit> = by_person
        .iter()
        .flat_map(|(by, days)| {
            days.iter()
                .filter(|(_, c)| times_in(c.count, target) >= 1.0)
                .map(|(date, c)| Credit {
                    date: date.clone(),
                    member: c.for_user.clone().unwrap_or_else(|| by.clone()),
                    by: by.clone(),
                })
        })
        .collect();
    sort_shared(&mut out, |a, b| {
        cmp_utf16(&a.date, &b.date).then_with(|| cmp_utf16(&a.member, &b.member))
    });
    out
}

/// `routines.ts` `lastBy`: who did it last and when.
#[must_use]
pub fn last_by(by_person: &IndexMap<String, HabitDays>, routine: &Routine) -> Option<Credit> {
    credits(by_person, routine.target).pop()
}

/// `routines.ts` `turnOf`: whose turn a chore is (`None`: anyone). `in_list`: the list's
/// members now, when known.
#[must_use]
pub fn turn_of(
    by_person: &IndexMap<String, HabitDays>,
    routine: &Routine,
    in_list: Option<&[String]>,
) -> Option<String> {
    match routine.who.as_ref()? {
        Who::Anyone => None,
        Who::One(person) => Some(person.clone()),
        Who::Turns(members) => {
            let mut last: BTreeMap<&str, &str> = BTreeMap::new();
            let all = credits(by_person, routine.target);
            for c in &all {
                last.insert(&c.member, &c.date);
            }
            let when = |m: &str| last.get(m).copied().unwrap_or("");
            let mut turn: Option<&String> = None;
            for m in members {
                if in_list.is_some_and(|l| !l.contains(m)) {
                    continue;
                }
                if turn.is_none_or(|t| cmp_utf16(when(m), when(t)).is_lt()) {
                    turn = Some(m);
                }
            }
            turn.cloned()
        }
    }
}

#[cfg(test)]
mod tests {
    use serde_json::json;

    use super::*;

    /// A track of `routine` (a partial routine object, as `routines.test.ts`'s `track`) with
    /// check-ins: a number, or `"skip"`.
    fn track(routine: &Value, days: &[(&str, Value)], start: &str) -> Track {
        let mut r = json!({ "kind": "build", "amount": { "target": 1, "unit": "times", "step": 1 }, "who": null });
        for (k, v) in routine.as_object().into_iter().flatten() {
            r[k] = v.clone();
        }
        let checkins: Obj = days
            .iter()
            .map(|(d, c)| {
                let day = if c == "skip" {
                    json!({ "count": 0, "skipped": true })
                } else {
                    json!({ "count": c, "skipped": false })
                };
                ((*d).to_owned(), day)
            })
            .collect();
        Track::from_json(&json!({
            "goal": { "per": "day", "count": 1 },
            "startDate": start,
            "checkins": checkins,
            "routine": r,
        }))
    }

    #[test]
    fn months_keep_the_day_or_take_the_last() {
        assert_eq!(add_months("2026-01-31", 1).unwrap(), "2026-02-28");
        assert_eq!(add_months("2028-01-31", 1).unwrap(), "2028-02-29");
        assert_eq!(add_months("2026-11-15", 3).unwrap(), "2027-02-15");
        assert_eq!(add_months("2026-03-31", -1).unwrap(), "2026-02-28");
        assert_eq!(
            add_interval("2026-10-30", 2, Period::Week).unwrap(),
            "2026-11-13"
        );
        assert!(add_months("nope", 1).is_err());
        assert_eq!(days_between("2026-10-01", "2026-09-29").unwrap(), -2);
    }

    #[test]
    fn blocks_of_every_n_count_from_the_start() {
        let t = track(
            &json!({ "often": { "type": "every", "n": 2, "unit": "month", "from": "schedule" } }),
            &[],
            "2026-10-15",
        );
        let p = period_of(&t, "2026-12-03", 1).unwrap().unwrap();
        assert_eq!(
            (p.start.as_str(), p.end.as_str()),
            ("2026-12-01", "2027-01-31")
        );
        let t = track(
            &json!({ "often": { "type": "every", "n": 3, "unit": "day", "from": "schedule" } }),
            &[],
            "2026-10-01",
        );
        let p = period_of(&t, "2026-10-05", 1).unwrap().unwrap();
        assert_eq!(
            (p.start.as_str(), p.end.as_str()),
            ("2026-10-04", "2026-10-06")
        );
        let t = track(
            &json!({ "often": { "type": "every", "n": 3, "unit": "day", "from": "done" } }),
            &[],
            "2026-10-01",
        );
        assert_eq!(period_of(&t, "2026-10-05", 1).unwrap(), None);
    }

    #[test]
    fn blocks_of_none_are_an_error_not_a_hang() {
        for n in [json!(0), json!(null), json!(-2)] {
            let t = track(
                &json!({ "often": { "type": "every", "n": n, "unit": "day", "from": "schedule" } }),
                &[("2026-10-02", json!(1))],
                "2026-10-01",
            );
            assert!(period_of(&t, "2026-10-05", 1).is_err());
            assert!(routine_stats(&t, "2026-10-05", 1).is_err());
        }
    }

    #[test]
    fn a_skipped_day_lowers_a_weekly_goal() {
        let t = track(
            &json!({ "often": { "type": "times", "per": "week", "count": 3 } }),
            &[
                ("2026-10-05", json!(1)),
                ("2026-10-06", json!("skip")),
                ("2026-10-07", json!(1)),
            ],
            "2026-10-01",
        );
        let p = period_progress(&t, "2026-10-08", 1, None).unwrap().unwrap();
        assert_eq!((p.times, p.need, p.met), (2.0, 2.0, true));
        // Up to the day before: one done, two needed.
        let p = period_progress(&t, "2026-10-08", 1, Some("2026-10-06"))
            .unwrap()
            .unwrap();
        assert_eq!((p.times, p.need, p.met), (1.0, 2.0, false));
        assert!(is_due_on(&t, "2026-10-07", 1).unwrap());
        assert!(!is_due_on(&t, "2026-10-08", 1).unwrap());
    }

    #[test]
    fn a_daily_streak_runs_until_a_missed_day() {
        let t = track(
            &json!({ "often": { "type": "times", "per": "day", "count": 1 } }),
            &[
                ("2026-10-01", json!(1)),
                ("2026-10-02", json!(1)),
                ("2026-10-04", json!(1)),
                ("2026-10-05", json!(1)),
            ],
            "2026-10-01",
        );
        let s = routine_stats(&t, "2026-10-06", 1).unwrap();
        assert_eq!(
            (s.streak, s.best, s.unit),
            (Some(2.0), Some(2.0), Some("day"))
        );
        assert_eq!(
            routine_day_state(&t, "2026-10-03", "2026-10-06", 1).unwrap(),
            "missed"
        );
        assert_eq!(
            routine_day_state(&t, "2026-10-06", "2026-10-06", 1).unwrap(),
            "open"
        );
        assert_eq!(
            routine_day_state(&t, "2026-10-07", "2026-10-06", 1).unwrap(),
            "none"
        );
    }

    #[test]
    fn avoid_counts_days_kept() {
        let t = track(
            &json!({ "kind": "avoid", "often": { "type": "times", "per": "day", "count": 0 } }),
            &[("2026-10-03", json!(1))],
            "2026-10-01",
        );
        assert_eq!(
            routine_day_state(&t, "2026-10-03", "2026-10-06", 1).unwrap(),
            "over"
        );
        assert_eq!(
            routine_day_state(&t, "2026-10-04", "2026-10-06", 1).unwrap(),
            "kept"
        );
        let s = routine_stats(&t, "2026-10-06", 1).unwrap();
        assert_eq!((s.streak, s.best), (Some(3.0), Some(3.0)));
        assert!(!is_due_on(&t, "2026-10-04", 1).unwrap());
    }

    #[test]
    fn chores_are_due_n_after_done_and_count_on_time() {
        let t = track(
            &json!({ "kind": "chore", "often": { "type": "every", "n": 7, "unit": "day", "from": "done" } }),
            &[("2026-10-01", json!(1)), ("2026-10-10", json!(1))],
            "2026-10-01",
        );
        assert_eq!(
            next_due_date(&t, None).unwrap().as_deref(),
            Some("2026-10-17")
        );
        assert_eq!(
            next_due_date(&t, Some("2026-10-10")).unwrap().as_deref(),
            Some("2026-10-08")
        );
        assert_eq!(due_in(&t, "2026-10-20").unwrap(), Some(-3));
        assert_eq!(
            routine_day_state(&t, "2026-10-09", "2026-10-20", 1).unwrap(),
            "overdue"
        );
        assert_eq!(
            routine_day_state(&t, "2026-10-05", "2026-10-20", 1).unwrap(),
            "off"
        );
        let s = routine_stats(&t, "2026-10-20", 1).unwrap();
        assert_eq!((s.streak, s.on_time), (None, Some((1.0, 2.0))));
        assert_eq!(last_done(&t, None).as_deref(), Some("2026-10-10"));
        assert_eq!(
            last_done(&t, Some("2026-10-10")).as_deref(),
            Some("2026-10-01")
        );
    }

    #[test]
    fn day_progress_counts_the_days_goal() {
        let t = track(
            &json!({ "often": { "type": "times", "per": "day", "count": 2 }, "amount": { "target": 20, "unit": "pages", "step": 5 } }),
            &[("2026-10-01", json!(30))],
            "2026-10-01",
        );
        let p = day_progress(&t, "2026-10-01");
        assert_eq!((p.amount, p.need, p.fraction), (30.0, 40.0, 0.75));
    }

    #[test]
    fn goals_for_older_clients() {
        let often = Often::from_json(Some(
            &json!({ "type": "times", "per": "month", "count": 8 }),
        ));
        assert_eq!(
            crate::js::stringify(&goal_for(Kind::Build, &often)),
            crate::js::stringify(&json!({ "per": "week", "count": 2 }))
        );
        let often = Often::from_json(Some(
            &json!({ "type": "every", "n": 1, "unit": "day", "from": "done" }),
        ));
        assert_eq!(
            crate::js::stringify(&goal_for(Kind::Chore, &often)),
            crate::js::stringify(&json!({ "per": "day", "count": 1 }))
        );
        assert_eq!(
            crate::js::stringify(&goal_for(Kind::Avoid, &often)),
            crate::js::stringify(&json!({ "per": "day", "count": 1 }))
        );
        let often = Often::from_json(Some(
            &json!({ "type": "times", "per": "day", "count": 300, "days": [1, 3] }),
        ));
        assert_eq!(
            crate::js::stringify(&goal_for(Kind::Build, &often)),
            crate::js::stringify(&json!({ "per": "day", "count": 99, "days": [1, 3] }))
        );
        assert_eq!(hours_minutes(90.0), (1.0, 30.0));
    }

    #[test]
    fn turns_go_to_whoever_did_it_longest_ago() {
        let days = |pairs: &[(&str, Option<&str>)]| -> HabitDays {
            pairs
                .iter()
                .map(|(d, f)| {
                    (
                        (*d).to_owned(),
                        Day {
                            count: 1.0,
                            skipped: false,
                            for_user: f.map(str::to_owned),
                        },
                    )
                })
                .collect()
        };
        let routine = Routine::from_json(&json!({
            "kind": "chore",
            "often": { "type": "every", "n": 7, "unit": "day", "from": "done" },
            "amount": { "target": 1, "unit": "times", "step": 1 },
            "who": { "mode": "turns", "members": ["me", "sam", "tom"] },
        }));
        let mut by: IndexMap<String, HabitDays> = IndexMap::new();
        assert_eq!(turn_of(&by, &routine, None).as_deref(), Some("me"));
        by.insert(
            "me".into(),
            days(&[("2026-10-01", None), ("2026-10-03", Some("tom"))]),
        );
        by.insert("sam".into(), days(&[("2026-10-02", None)]));
        // me 10-01, sam 10-02, tom 10-03 (done for him): me again.
        assert_eq!(turn_of(&by, &routine, None).as_deref(), Some("me"));
        // Someone who left gets no turn.
        assert_eq!(
            turn_of(&by, &routine, Some(&["sam".to_owned(), "tom".to_owned()])).as_deref(),
            Some("sam")
        );
        let all = credits(&by, 1.0);
        assert_eq!(
            all.iter()
                .map(|c| (c.date.as_str(), c.member.as_str()))
                .collect::<Vec<_>>(),
            [
                ("2026-10-01", "me"),
                ("2026-10-02", "sam"),
                ("2026-10-03", "tom")
            ]
        );
        assert_eq!(last_by(&by, &routine).map(|c| c.by), Some("me".to_owned()));
    }

    #[test]
    fn a_long_period_counts_what_a_short_one_does() {
        // 2,000 years, with three days checked in: found among those, not day by day.
        let days = [
            ("2026-10-02", json!(2)),
            ("2026-10-01", json!(1)),
            ("2026-10-04", json!("skip")),
            ("2026-10-09", json!(1)),
        ];
        let of = |n: i64| {
            let often =
                json!({ "often": { "type": "every", "n": n, "unit": "day", "from": "schedule" } });
            let t = track(&often, &days, "2026-10-01");
            period_progress(&t, "2026-10-03", 1, Some("2026-10-08"))
                .unwrap()
                .unwrap()
        };
        let (short, long) = (of(4), of(730_000));
        assert_eq!((short.amount, short.times), (3.0, 3.0));
        assert_eq!((long.amount, long.times), (3.0, 3.0));
        assert_eq!((long.need, long.met), (short.need, short.met));
    }
}
