//! `repeat.ts`: when a repeating task comes round again. Rules are JSON objects as the TS spreads
//! them (`RepeatSchema` and `RepeatEndSchema` fields, plus whatever a newer client added), so a
//! rule keeps its keys and their order. Dates are UTC midnights in days, with no zone in the
//! arithmetic; only [`advance_past`] reads the host's zone ([`Zone`]).
//! Tests: `packages/kernel/test/repeat.test.ts`.

use serde_json::{Map, Value};

use crate::dates::{days_from_civil, days_in_month, is_date, iso_date};
use crate::js::{cmp_utf16, distinct, truthy};
use crate::zone::Zone;

/// A rule (`Repeat` or `RepeatRule`), as a JS object.
pub type Rule = Map<String, Value>;

/// What a date the TS can't read gives.
#[derive(Debug, thiserror::Error, PartialEq, Eq)]
pub enum RepeatError {
    /// `toISOString` of an invalid date: a JS `RangeError`.
    #[error("Invalid time value")]
    InvalidDate,
}

type Result<T> = std::result::Result<T, RepeatError>;

/// `parts`: a date's year, month and day (`date.split('-').map(Number)`).
fn parts(date: &str) -> Result<(i64, i64, i64)> {
    let mut it = date.split('-').map(str::parse::<i64>);
    match (it.next(), it.next(), it.next(), it.next()) {
        (Some(Ok(y)), Some(Ok(m)), Some(Ok(d)), None) => Ok((y, m, d)),
        _ => Err(RepeatError::InvalidDate),
    }
}

/// `toDays`: the date as days since 1970-01-01 (`Date.parse` of its UTC midnight).
fn to_days(date: &str) -> Result<i64> {
    if !is_date(date) {
        return Err(RepeatError::InvalidDate);
    }
    let (y, m, d) = parts(date)?;
    Ok(days_from_civil(y, m, d))
}

/// `fromDays`: `toISOString().slice(0, 10)` of a day since 1970-01-01.
fn from_days(days: i64) -> String {
    iso_date(days)
}

/// `week`: Monday-based week number, so "every 2 weeks on Mon and Fri" groups Mon–Sun.
fn week(days: i64) -> i64 {
    (days + 3).div_euclid(7)
}

/// `weekday`: 0 Sunday … 6 Saturday (1970-01-01 was a Thursday); negative before it, as JS's `%`.
fn weekday(days: i64) -> i64 {
    (days + 4) % 7
}

/// `lastDay`: the number of days in `month` (1–12) of `year`.
fn last_day(year: i64, month: i64) -> i64 {
    days_in_month(year, month)
}

/// `addMonths`: `months` later on day `day` of the month, or its last day when that's shorter.
fn add_months(date: &str, months: i64, day: i64) -> Result<String> {
    let (y, m, _) = parts(date)?;
    let total = y * 12 + (m - 1) + months;
    let year = total.div_euclid(12);
    let month = total % 12;
    let day = day.min(last_day(year, month + 1));
    Ok(from_days(days_from_civil(year, month + 1, day)))
}

fn str_of<'a>(rule: &'a Rule, key: &str) -> Option<&'a str> {
    rule.get(key).and_then(Value::as_str)
}

fn num_of(rule: &Rule, key: &str) -> Option<i64> {
    rule.get(key).and_then(|v| {
        v.as_i64().or_else(|| {
            #[expect(
                clippy::cast_possible_truncation,
                reason = "the schema's numbers here are small integers"
            )]
            v.as_f64().map(|f| f as i64)
        })
    })
}

fn is_freq(rule: &Rule, freq: &str) -> bool {
    str_of(rule, "freq") == Some(freq)
}

fn from_done(rule: &Rule) -> bool {
    str_of(rule, "from") == Some("done")
}

/// `onLast`: a monthly rule on the month's last day.
fn on_last(rule: &Rule) -> bool {
    is_freq(rule, "monthly") && rule.get("last") == Some(&Value::Bool(true))
}

/// `repeat.ts` `monthEnd`: the last day of `date`'s month.
///
/// # Errors
/// When `date` isn't one.
pub fn month_end(date: &str) -> Result<String> {
    let (y, m, _) = parts(date)?;
    let head: String = date.chars().take(8).collect();
    Ok(format!("{head}{:02}", last_day(y, m)))
}

/// `repeat.ts` `withLast`: the rule with "on the month's last day" on or off. On, it keeps
/// `day: 31` too, so older clients (which strip `last`) still step from one month end to the next.
#[must_use]
pub fn with_last(rule: &Rule, on: bool) -> Rule {
    let mut rest = rule.clone();
    rest.shift_remove("last");
    rest.shift_remove("day");
    if on && is_freq(rule, "monthly") {
        rest.insert("last".into(), Value::Bool(true));
        rest.insert("day".into(), Value::from(31));
    }
    rest
}

/// `anchorDay`: the day of month a monthly or yearly rule keeps to from `date`.
fn anchor_day(date: &str, rule: &Rule) -> Result<i64> {
    if on_last(rule) {
        return Ok(31);
    }
    let (y, m, d) = parts(date)?;
    let day = if from_done(rule) {
        None
    } else {
        num_of(rule, "day")
    };
    Ok(match day {
        Some(day) if day > d && d == last_day(y, m) => day,
        _ => d,
    })
}

/// `repeat.ts` `anchored`: the rule with its day of month spelled out for stepping on from `date`.
///
/// # Errors
/// When `date` isn't one.
pub fn anchored(date: &str, rule: &Rule) -> Result<Rule> {
    let mut out = rule.clone();
    if on_last(rule) {
        out.insert("day".into(), Value::from(31));
        return Ok(out);
    }
    if !(is_freq(rule, "monthly") || is_freq(rule, "yearly")) || from_done(rule) {
        return Ok(out);
    }
    out.insert("day".into(), Value::from(anchor_day(date, rule)?));
    Ok(out)
}

/// `settle`: the rule as stored at `date`: `day` only while `date` falls short of it.
fn settle(date: &str, rule: Rule) -> Result<Rule> {
    if !rule.contains_key("day") || on_last(&rule) {
        return Ok(rule);
    }
    if (is_freq(&rule, "monthly") || is_freq(&rule, "yearly"))
        && !from_done(&rule)
        && anchor_day(date, &rule)? != parts(date)?.2
    {
        return Ok(rule);
    }
    let mut rest = rule;
    rest.shift_remove("day");
    Ok(rest)
}

/// The keys of a rule its dates are worked out from.
const DATE_KEYS: [&str; 9] = [
    "freq", "interval", "days", "from", "day", "last", "until", "left", "paused",
];

/// A rule with only what its dates are worked out from, each weekday once. The dates are the
/// same; stepping through many of them copies nothing else a record keeps in its rule. Never to
/// be stored.
#[must_use]
pub fn dates_only(rule: &Rule) -> Rule {
    let mut out = Rule::new();
    for key in DATE_KEYS {
        match rule.get(key) {
            Some(Value::Array(days)) => {
                let days = distinct(days).into_iter().cloned().collect();
                out.insert(key.into(), Value::Array(days));
            }
            Some(v) => {
                out.insert(key.into(), v.clone());
            }
            None => {}
        }
    }
    out
}

/// `repeat.ts` `nextOccurrence`: the occurrence after `date`.
///
/// # Errors
/// When `date` isn't one.
pub fn next_occurrence(date: &str, rule: &Rule) -> Result<String> {
    // (Without one the TS's date arithmetic gives NaN: an invalid date.)
    let n = num_of(rule, "interval").ok_or(RepeatError::InvalidDate)?;
    match str_of(rule, "freq") {
        Some("daily") => Ok(from_days(to_days(date)? + n)),
        Some("weekly") => {
            let start = to_days(date)?;
            let listed: Vec<i64> = rule
                .get("days")
                .and_then(Value::as_array)
                .map(|a| a.iter().filter_map(Value::as_i64).collect())
                .unwrap_or_default();
            let has_days = rule
                .get("days")
                .and_then(Value::as_array)
                .is_some_and(|a| !a.is_empty());
            let days = if has_days {
                listed
            } else {
                vec![weekday(start)]
            };
            let mut d = start + 1;
            while d <= start + 7 * n + 7 {
                if (week(d) - week(start)).checked_rem(n) == Some(0) && days.contains(&weekday(d)) {
                    return Ok(from_days(d));
                }
                d += 1;
            }
            Ok(from_days(start + 7 * n))
        }
        Some("monthly") => {
            if on_last(rule) && !from_done(rule) && month_end(date)? != date {
                return month_end(date);
            }
            add_months(date, n, anchor_day(date, rule)?)
        }
        Some("yearly") => add_months(date, 12 * n, anchor_day(date, rule)?),
        // (The TS's switch falls through: undefined.)
        _ => Err(RepeatError::InvalidDate),
    }
}

/// `repeat.ts` `nextDue`: where a repeating task goes when completed: the next occurrence after
/// its due date, not before `today` (with `from: 'done'`, counted from `today`).
///
/// # Errors
/// When a date isn't one.
pub fn next_due(date: &str, rule: &Rule, today: &str) -> Result<String> {
    if from_done(rule) {
        return next_occurrence(today, rule);
    }
    let rule = anchored(date, &dates_only(rule))?;
    let mut next = next_occurrence(date, &rule)?;
    let mut i = 0;
    while cmp_utf16(&next, today).is_lt() && i < 10_000 {
        next = next_occurrence(&next, &rule)?;
        i += 1;
    }
    Ok(next)
}

/// `until` is set and `date` is past it.
fn past_until(rule: &Rule, date: &str) -> bool {
    str_of(rule, "until").is_some_and(|until| cmp_utf16(date, until).is_gt())
}

/// `repeat.ts` `advance`: the rule and due date a repeating task moves to after this occurrence,
/// or `None` when the repeat ends (paused, last of its count, or past `until`).
///
/// # Errors
/// When a date isn't one.
pub fn advance(date: &str, rule: &Rule, today: &str) -> Result<Option<(String, Rule)>> {
    if truthy(rule.get("paused")) {
        return Ok(None);
    }
    if num_of(rule, "left").is_some_and(|left| left <= 1) {
        return Ok(None);
    }
    let next = next_due(date, rule, today)?;
    if past_until(rule, &next) {
        return Ok(None);
    }
    let mut out = settle(&next, anchored(date, rule)?)?;
    if let Some(left) = num_of(&out, "left") {
        out.insert("left".into(), Value::from(left - 1));
    }
    Ok(Some((next, out)))
}

/// `repeat.ts` `advancePast`: like [`advance`], but an on-schedule rule also passes the
/// occurrences that have come already by `now` (ms) in the host's zone.
///
/// # Errors
/// When a date isn't one.
pub fn advance_past(
    due_date: &str,
    due_time: Option<&str>,
    rule: &Rule,
    now: f64,
    zone: &impl Zone,
) -> Result<Option<(String, Rule)>> {
    let today = zone.local_date(now);
    let Some(step) = advance(due_date, rule, &today)? else {
        return Ok(None);
    };
    if from_done(rule) {
        return Ok(Some(step));
    }
    let time = due_time.unwrap_or("00:00");
    let anchor = anchored(due_date, rule)?;
    let stepped = dates_only(&anchor);
    let mut date = step.0.clone();
    let mut i = 0;
    while zone.local_ms(&date, time) <= now && i < 10_000 {
        date = next_occurrence(&date, &stepped)?;
        i += 1;
    }
    if past_until(rule, &date) {
        return Ok(None);
    }
    if date == step.0 {
        return Ok(Some(step));
    }
    let left = step.1.get("left").cloned();
    let mut out = settle(&date, anchor)?;
    if let Some(left) = left {
        out.insert("left".into(), left);
    }
    Ok(Some((date, out)))
}

/// `repeat.ts` `joinRepeat`: the stored fields `repeat` and `repeatEnd` as one rule.
#[must_use]
pub fn join_repeat(repeat: Option<&Rule>, end: Option<&Rule>) -> Option<Rule> {
    let mut out = repeat?.clone();
    for (k, v) in end.into_iter().flatten() {
        out.insert(k.clone(), v.clone());
    }
    Some(out)
}

/// `repeat.ts` `splitRepeat`: a rule as the two stored fields; `repeatEnd` is `None` when there
/// is no end and no pause.
#[must_use]
pub fn split_repeat(rule: Option<&Rule>) -> (Option<Rule>, Option<Rule>) {
    let Some(rule) = rule else {
        return (None, None);
    };
    let mut repeat = rule.clone();
    let until = repeat.shift_remove("until");
    let left = repeat.shift_remove("left");
    let paused = repeat.shift_remove("paused");
    let mut end = Rule::new();
    if let Some(u) = until {
        end.insert("until".into(), u);
    }
    if let Some(l) = left {
        end.insert("left".into(), l);
    }
    if truthy(paused.as_ref())
        && let Some(p) = paused
    {
        end.insert("paused".into(), p);
    }
    let has_end = end.contains_key("until")
        || end.contains_key("left")
        || end.get("paused") == Some(&Value::Bool(true));
    (Some(repeat), has_end.then_some(end))
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    fn rule(v: Value) -> Rule {
        match v {
            Value::Object(m) => m,
            _ => Rule::new(),
        }
    }

    #[test]
    fn dates_round_trip() {
        for d in [
            "1970-01-01",
            "2026-02-28",
            "2028-02-29",
            "1969-12-31",
            "2400-03-01",
        ] {
            assert_eq!(from_days(to_days(d).unwrap()), d);
        }
        assert_eq!(weekday(to_days("2026-10-19").unwrap()), 1);
    }

    #[test]
    fn monthly_keeps_to_its_day() {
        let r = rule(json!({"freq": "monthly", "interval": 1}));
        let a = anchored("2026-01-31", &r).unwrap();
        assert_eq!(next_occurrence("2026-01-31", &a).unwrap(), "2026-02-28");
        assert_eq!(next_occurrence("2026-02-28", &a).unwrap(), "2026-03-31");
        assert_eq!(month_end("2028-02-01").unwrap(), "2028-02-29");
    }

    #[test]
    fn weekly_on_listed_days() {
        let r = rule(json!({"freq": "weekly", "interval": 2, "days": [1, 5]}));
        // Mon 2026-10-19 → Fri the same week
        assert_eq!(next_occurrence("2026-10-19", &r).unwrap(), "2026-10-23");
        assert_eq!(next_occurrence("2026-10-23", &r).unwrap(), "2026-11-02");
    }

    #[test]
    fn with_last_and_split() {
        let r = rule(json!({"freq": "monthly", "interval": 1}));
        let on = with_last(&r, true);
        assert_eq!(
            Value::Object(on.clone()),
            json!({"freq": "monthly", "interval": 1, "last": true, "day": 31})
        );
        assert_eq!(with_last(&on, false), r);
        let full = rule(json!({"freq": "daily", "interval": 1, "left": 3}));
        let (rep, end) = split_repeat(Some(&full));
        assert_eq!(rep, Some(rule(json!({"freq": "daily", "interval": 1}))));
        assert_eq!(end, Some(rule(json!({"left": 3}))));
    }

    #[test]
    fn dates_only_gives_the_same_dates() {
        let r = rule(json!({"freq": "weekly", "interval": 2, "days": [5, 1, 5, 1], "note": "x"}));
        let d = dates_only(&r);
        assert_eq!(
            Value::Object(d.clone()),
            json!({"freq": "weekly", "interval": 2, "days": [5, 1]})
        );
        let mut date = "2026-10-19".to_owned();
        for _ in 0..10 {
            let next = next_occurrence(&date, &r).unwrap();
            assert_eq!(next_occurrence(&date, &d).unwrap(), next);
            date = next;
        }
    }
}
