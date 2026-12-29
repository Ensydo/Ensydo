//! RRULE: ical.js 2.2's reading of a rule (`Recur._stringToData`, which throws on a broken one,
//! failing the whole file) and its expansion into wall-clock times, as `ICAL.RecurIterator`
//! yields them for `calendar.ts`. The expansion is RFC 5545's (the period's candidate days and
//! times, then BYSETPOS), not a line-by-line port of ical.js's iterator: they agree on the rules
//! calendars write (`fixtures/calendar.fixture.json` holds what ical.js gives). Where ical.js
//! loops forever on a rule that never matches, this gives up after 28 empty years.

use std::collections::BTreeSet;

use super::Work;
use super::ics::{ParseError, Time, date_from_ical, date_time_from_ical, strict_int};
use crate::dates::{civil_from_days, days_from_civil, days_in_month, utc_weekday};

/// A wall-clock time in seconds since 1970-01-01T00:00 (no zone)
pub(super) type WallSecs = i64;

const DAY: i64 = 86_400;
/// Consecutive periods without an occurrence before a rule counts as exhausted: ical.js stops
/// YEARLY rules after 28 empty years and MONTHLY after 336 empty months
const EMPTY_SPAN: i64 = 28 * 366 * DAY;
/// Periods looked at, at most, matching or not: a rule that seldom or never matches
/// (`FREQ=SECONDLY;BYSECOND=1;INTERVAL=2`) stops here, where ical.js runs on
const MAX_PERIODS: u32 = 1_000_000;

/// FREQ
#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord)]
pub(super) enum Freq {
    Secondly,
    Minutely,
    Hourly,
    Daily,
    Weekly,
    Monthly,
    Yearly,
}

/// A parsed RRULE (`ICAL.Recur`)
#[derive(Debug, Clone, Default)]
pub struct Recur {
    freq: Option<Freq>,
    interval: i64,
    /// COUNT; 0 means none (ical.js reads a falsy count as unbounded)
    count: i64,
    /// UNTIL as `fromICAL` left it; read as a time when the rule is expanded
    until: Option<String>,
    /// WKST, 0 Sunday … 6 Saturday
    wkst: i64,
    by_second: Vec<i64>,
    by_minute: Vec<i64>,
    by_hour: Vec<i64>,
    /// (ordinal or 0, weekday 0 Sunday … 6 Saturday)
    by_day: Vec<(i64, i64)>,
    by_monthday: Vec<i64>,
    by_yearday: Vec<i64>,
    by_weekno: Vec<i64>,
    by_month: Vec<i64>,
    by_setpos: Vec<i64>,
    /// The BY parts' names in the order the text first had them (`Recur.parts`' key order)
    by_order: Vec<&'static str>,
}

/// `Number(s)` for the range checks of `parseNumericValue` (NaN passes them)
fn js_to_number(s: &str) -> f64 {
    let t = s.trim();
    if t.is_empty() {
        return 0.0;
    }
    if t.chars()
        .any(|c| c.is_ascii_alphabetic() && c != 'e' && c != 'E')
    {
        return f64::NAN;
    }
    t.parse().unwrap_or(f64::NAN)
}

/// `parseNumericValue(type, min, max, value)`
fn numeric(value: &str, min: i64, max: i64) -> Result<i64, ParseError> {
    let n = strict_int(value.strip_prefix('+').unwrap_or(value))?;
    let v = js_to_number(value);
    #[expect(clippy::cast_precision_loss, reason = "small range bounds")]
    if v < min as f64 || v > max as f64 {
        return Err(ParseError);
    }
    Ok(n)
}

/// `DOW_MAP` as 0 Sunday … 6 Saturday
fn weekday(name: &str) -> Option<i64> {
    ["SU", "MO", "TU", "WE", "TH", "FR", "SA"]
        .iter()
        .position(|d| *d == name)
        .and_then(|i| i64::try_from(i).ok())
}

/// `VALID_BYDAY_PART`: `^([+-])?(5[0-3]|[1-4][0-9]|[1-9])?(SU|MO|…)$`
fn by_day(part: &str) -> Result<(i64, i64), ParseError> {
    let day = part
        .get(part.len().saturating_sub(2)..)
        .and_then(weekday)
        .ok_or(ParseError)?;
    let head = part.get(..part.len() - 2).ok_or(ParseError)?;
    let (sign, digits) = match head.strip_prefix('-') {
        Some(d) => (-1, d),
        None => (1, head.strip_prefix('+').unwrap_or(head)),
    };
    if digits.is_empty() {
        return Ok((0, day));
    }
    let ok = digits.bytes().all(|b| b.is_ascii_digit()) && !digits.starts_with('0');
    let n: i64 = digits.parse().map_err(|_| ParseError)?;
    if !ok || !(1..=53).contains(&n) {
        return Err(ParseError);
    }
    Ok((sign * n, day))
}

/// A list part's values, without repeats (a `Set` keeps the first)
fn list<T: Ord + Copy>(
    value: &str,
    read: impl Fn(&str) -> Result<T, ParseError>,
) -> Result<Vec<T>, ParseError> {
    let mut seen = BTreeSet::new();
    let mut out = Vec::new();
    for part in value.split(',') {
        let v = read(part)?;
        if seen.insert(v) {
            out.push(v);
        }
    }
    Ok(out)
}

impl Recur {
    /// `Recur._stringToData(string, true)` and the `Recur` it decorates into: errors where
    /// ical.js throws (an unknown FREQ, a bad number, BYDAY or WKST)
    pub fn parse(s: &str) -> Result<Self, ParseError> {
        let mut r = Self {
            interval: 1,
            wkst: 1,
            ..Self::default()
        };
        for item in s.split(';') {
            let mut parts = item.split('=');
            let name = parts.next().unwrap_or("").to_uppercase();
            let value = parts.next();
            let known = [
                "BYSECOND",
                "BYMINUTE",
                "BYHOUR",
                "BYDAY",
                "BYMONTHDAY",
                "BYYEARDAY",
                "BYWEEKNO",
                "BYMONTH",
                "BYSETPOS",
                "FREQ",
                "COUNT",
                "INTERVAL",
                "UNTIL",
                "WKST",
            ];
            let Some(&part) = known.iter().find(|&&k| k == name) else {
                continue;
            };
            let value = value.ok_or(ParseError)?;
            if part.starts_with("BY") && !r.by_order.contains(&part) {
                r.by_order.push(part);
            }
            match name.as_str() {
                "FREQ" => {
                    r.freq = Some(match value {
                        "SECONDLY" => Freq::Secondly,
                        "MINUTELY" => Freq::Minutely,
                        "HOURLY" => Freq::Hourly,
                        "DAILY" => Freq::Daily,
                        "WEEKLY" => Freq::Weekly,
                        "MONTHLY" => Freq::Monthly,
                        "YEARLY" => Freq::Yearly,
                        _ => return Err(ParseError),
                    });
                }
                "COUNT" => r.count = strict_int(value)?,
                // Clamped: a step of a million years or seconds is as good as none
                "INTERVAL" => r.interval = strict_int(value)?.clamp(1, 1_000_000),
                "UNTIL" => {
                    r.until = Some(if value.chars().count() > 10 {
                        date_time_from_ical(value)
                    } else {
                        date_from_ical(value)
                    });
                }
                "WKST" => r.wkst = weekday(value).ok_or(ParseError)?,
                "BYDAY" => r.by_day = list(value, by_day)?,
                "BYSECOND" => r.by_second = list(value, |v| numeric(v, 0, 60))?,
                "BYMINUTE" => r.by_minute = list(value, |v| numeric(v, 0, 59))?,
                "BYHOUR" => r.by_hour = list(value, |v| numeric(v, 0, 23))?,
                "BYMONTHDAY" => r.by_monthday = list(value, |v| numeric(v, -31, 31))?,
                "BYYEARDAY" => r.by_yearday = list(value, |v| numeric(v, -366, 366))?,
                "BYWEEKNO" => r.by_weekno = list(value, |v| numeric(v, -53, 53))?,
                "BYMONTH" => r.by_month = list(value, |v| numeric(v, 1, 12))?,
                _ => r.by_setpos = list(value, |v| numeric(v, -366, 366))?,
            }
        }
        Ok(r)
    }

    /// COUNT (`recur.count`; 0: none)
    pub fn count(&self) -> i64 {
        self.count
    }

    /// `Recur#toString()`: FREQ, COUNT, INTERVAL above 1, the BY parts (in the text's order),
    /// UNTIL and a WKST other than Monday. For the core's task import, which keeps a rule its
    /// repeats can't say in the description.
    pub fn to_ical(&self) -> String {
        const DAYS: [&str; 7] = ["SU", "MO", "TU", "WE", "TH", "FR", "SA"];
        let day = |d: i64| {
            usize::try_from(d)
                .ok()
                .and_then(|d| DAYS.get(d))
                .copied()
                .unwrap_or("")
        };
        let freq = match self.freq {
            Some(Freq::Secondly) => "SECONDLY",
            Some(Freq::Minutely) => "MINUTELY",
            Some(Freq::Hourly) => "HOURLY",
            Some(Freq::Daily) => "DAILY",
            Some(Freq::Weekly) => "WEEKLY",
            Some(Freq::Monthly) => "MONTHLY",
            Some(Freq::Yearly) => "YEARLY",
            None => "undefined",
        };
        let mut out = format!("FREQ={freq}");
        if self.count != 0 {
            out.push_str(&format!(";COUNT={}", self.count));
        }
        if self.interval > 1 {
            out.push_str(&format!(";INTERVAL={}", self.interval));
        }
        let join = |v: &[i64]| v.iter().map(i64::to_string).collect::<Vec<_>>().join(",");
        let by_day = || {
            let days = self.by_day.iter().map(|&(n, d)| {
                if n == 0 {
                    day(d).to_owned()
                } else {
                    format!("{n}{}", day(d))
                }
            });
            days.collect::<Vec<_>>().join(",")
        };
        for &name in &self.by_order {
            let value = match name {
                "BYSECOND" => join(&self.by_second),
                "BYMINUTE" => join(&self.by_minute),
                "BYHOUR" => join(&self.by_hour),
                "BYDAY" => by_day(),
                "BYMONTHDAY" => join(&self.by_monthday),
                "BYYEARDAY" => join(&self.by_yearday),
                "BYWEEKNO" => join(&self.by_weekno),
                "BYMONTH" => join(&self.by_month),
                _ => join(&self.by_setpos),
            };
            if !value.is_empty() {
                out.push_str(&format!(";{name}={value}"));
            }
        }
        if let Some(until) = &self.until {
            out.push_str(";UNTIL=");
            out.extend(until.chars().filter(|c| *c != '-' && *c != ':'));
        }
        if self.wkst != 1 {
            out.push_str(";WKST=");
            out.push_str(day(self.wkst));
        }
        out
    }

    /// UNTIL as a time (`Time.fromString`, which throws on a broken one)
    pub fn until(&self) -> Result<Option<Time>, ParseError> {
        self.until
            .as_deref()
            .map(super::ics::time_from_string)
            .transpose()
    }

    /// Whether ical.js's iterator rejects the rule's combination of parts (`init` throws)
    fn invalid(&self) -> bool {
        let yd = !self.by_yearday.is_empty();
        let wn = !self.by_weekno.is_empty();
        let md = !self.by_monthday.is_empty();
        (yd && (!self.by_month.is_empty() || wn || md))
            || (wn && md)
            || (self.freq == Some(Freq::Monthly) && (yd || wn))
            || (self.freq == Some(Freq::Weekly) && (yd || md))
            || (self.freq != Some(Freq::Yearly) && yd)
    }

    /// The rule's occurrences from `start` (wall-clock, as `ICAL.Time.fromData`), in order:
    /// those matching the rule, from `start` on (`start` itself only if it matches), COUNT of
    /// them at most, none after `until` (wall-clock) when given. It ends when `work` is used up
    pub(super) fn iter<'a>(
        &'a self,
        start: Start,
        until: Option<WallSecs>,
        work: &'a Work,
    ) -> Occurrences<'a> {
        let readable = !self.invalid() && self.count >= 0 && !work.is_spent();
        let Some(freq) = self.freq.filter(|_| readable) else {
            return Occurrences::done(self, work);
        };
        let days = days_from_civil(start.year, start.month, start.day);
        let secs = if start.is_date {
            0
        } else {
            start.hour * 3_600 + start.minute * 60 + start.second
        };
        let t0 = days * DAY + secs;
        let (y, m, _) = civil_from_days(days + secs.div_euclid(DAY));
        let period = match freq {
            Freq::Yearly => y,
            Freq::Monthly => y * 12 + m - 1,
            Freq::Weekly => days - (utc_weekday(days) - self.wkst).rem_euclid(7),
            Freq::Daily => days,
            Freq::Hourly => t0.div_euclid(3_600) * 3_600,
            Freq::Minutely => t0.div_euclid(60) * 60,
            Freq::Secondly => t0,
        };
        let (_, s_m, s_d) = civil_from_days(days);
        Occurrences {
            rule: self,
            freq,
            start: t0,
            is_date: start.is_date,
            until,
            left: if self.count > 0 { self.count } else { -1 },
            period,
            begin: 0,
            days: 0..0,
            base: 0,
            queue: Vec::new(),
            empty_since: t0,
            done: false,
            periods: 0,
            work,
            started: false,
            parts: Parts::new(
                self,
                freq,
                &Defaults {
                    month: s_m,
                    monthday: s_d,
                    weekday: utc_weekday(days),
                    hour: secs / 3_600,
                    minute: secs / 60 % 60,
                    second: secs % 60,
                },
                start.is_date,
                work,
            ),
        }
    }

    fn no_day_parts(&self) -> bool {
        self.by_weekno.is_empty()
            && self.by_yearday.is_empty()
            && self.by_monthday.is_empty()
            && self.by_day.is_empty()
    }
}

/// Where a series starts, as its DTSTART's fields
#[derive(Debug, Clone, Copy)]
pub(super) struct Start {
    pub year: i64,
    pub month: i64,
    pub day: i64,
    pub hour: i64,
    pub minute: i64,
    pub second: i64,
    pub is_date: bool,
}

/// What a rule without the matching BY parts takes from its start (RFC 5545 3.3.10)
#[derive(Debug, Clone, Copy)]
struct Defaults {
    month: i64,
    monthday: i64,
    weekday: i64,
    hour: i64,
    minute: i64,
    second: i64,
}

/// What a period's days and times are matched against: the BY parts, or the start's own values
#[derive(Debug, Default)]
struct Parts {
    /// BYMONTH, or the start's month for a YEARLY rule with no day parts
    months: Vec<i64>,
    /// BYMONTHDAY, or the start's day for a YEARLY or MONTHLY rule with no day parts
    monthdays: Vec<i64>,
    /// BYDAY, or the start's weekday for a WEEKLY rule with no day parts
    weekdays: Vec<(i64, i64)>,
    /// The times in a day, or in the period when it's an hour, a minute or a second: seconds
    /// from its start, sorted
    times: Vec<i64>,
    /// What looking at one day costs ([`Work`])
    day_work: u64,
}

impl Parts {
    fn new(r: &Recur, freq: Freq, own: &Defaults, is_date: bool, work: &Work) -> Self {
        let plain = r.no_day_parts();
        let months = if r.by_month.is_empty() && freq == Freq::Yearly && plain {
            vec![own.month]
        } else {
            r.by_month.clone()
        };
        let monthdays = if plain && matches!(freq, Freq::Yearly | Freq::Monthly) {
            vec![own.monthday]
        } else {
            r.by_monthday.clone()
        };
        let weekdays = if plain && freq == Freq::Weekly {
            vec![(0, own.weekday)]
        } else {
            r.by_day.clone()
        };
        // The part an hour or finer period fixes counts from the period's start
        let part = |by: &[i64], fixed: bool, default: i64| match (fixed, by) {
            (true, _) => vec![0],
            (false, []) => vec![default],
            (false, by) => by.to_vec(),
        };
        let mut times = Vec::new();
        if is_date {
            times.push(0);
        } else {
            let mut hours = part(&r.by_hour, freq <= Freq::Hourly, own.hour);
            let mut minutes = part(&r.by_minute, freq <= Freq::Minutely, own.minute);
            let mut seconds = part(&r.by_second, freq == Freq::Secondly, own.second);
            // (Sorted first, the list is too, but for a second 60)
            for list in [&mut hours, &mut minutes, &mut seconds] {
                list.sort_unstable();
            }
            work.spend(TIME_WORK * count(hours.len() * minutes.len() * seconds.len()));
            for h in &hours {
                for m in &minutes {
                    times.extend(seconds.iter().map(|s| h * 3_600 + m * 60 + s));
                }
            }
            times.sort_unstable();
            times.dedup();
        }
        let listed = months.len()
            + monthdays.len()
            + weekdays.len()
            + r.by_yearday.len()
            + r.by_weekno.len();
        Self {
            months,
            monthdays,
            weekdays,
            times,
            // (A week's number takes the most working out)
            day_work: 20 + 2 * count(listed) + if r.by_weekno.is_empty() { 0 } else { 60 },
        }
    }
}

/// The occurrences of a rule, as wall-clock times
#[derive(Debug)]
pub(super) struct Occurrences<'a> {
    rule: &'a Recur,
    freq: Freq,
    start: WallSecs,
    is_date: bool,
    until: Option<WallSecs>,
    /// COUNT still to give; -1 for none
    left: i64,
    /// Periods looked at so far (`MAX_PERIODS`)
    periods: u32,
    /// Whether an occurrence was given yet. DTSTART counts as the first toward COUNT even when
    /// the rule doesn't match it (RFC 5545 3.3.10) in DAILY and finer rules; ical.js moves
    /// the start of coarser ones to their first match instead
    started: bool,
    /// The current period: a year, a month index (`y * 12 + m - 1`), the first day of a week,
    /// a day, or the first second of an hour, minute or second
    period: i64,
    /// Where the period being given starts (`period` is the one after it)
    begin: WallSecs,
    /// Its days still to look at: a day's times are listed when it's reached, never a whole
    /// period's at once
    days: std::ops::Range<i64>,
    /// What `parts.times` count from, in the day
    base: i64,
    /// The times found and still to give, latest first
    queue: Vec<WallSecs>,
    /// The start of the run of periods without an occurrence
    empty_since: WallSecs,
    done: bool,
    /// What it may take, with the file's other rules
    work: &'a Work,
    parts: Parts,
}

/// What a period and a time cost ([`Work`])
const PERIOD_WORK: u64 = 60;
const TIME_WORK: u64 = 5;

fn count(n: usize) -> u64 {
    u64::try_from(n).unwrap_or(u64::MAX)
}

impl<'a> Occurrences<'a> {
    /// Goes on to the last periods before `target` where that changes nothing from there on: how
    /// many occurrences (of the first `limit`, which is all that's read) were skipped is
    /// known, and that nothing before `target` ends the rule. Returns how many it counted;
    /// 0 when they don't matter
    pub fn skip_before(&mut self, target: WallSecs, limit: usize) -> usize {
        if self.done || target <= self.start {
            return 0;
        }
        let period_of = |t: WallSecs| {
            let days = t.div_euclid(DAY);
            let (y, m, _) = civil_from_days(days);
            match self.freq {
                Freq::Yearly => y,
                Freq::Monthly => y * 12 + m - 1,
                Freq::Weekly | Freq::Daily => days,
                Freq::Hourly | Freq::Minutely | Freq::Secondly => t,
            }
        };
        let step = self.step();
        let ahead = (period_of(target) - self.period) / step - 1;
        if ahead <= 0 {
            return 0;
        }
        let skipped = if self.one_each_period() {
            let ahead = usize::try_from(ahead).unwrap_or(usize::MAX);
            if self.left > 0 {
                // COUNT: the start is the first of them
                self.left -= i64::try_from(ahead).unwrap_or(i64::MAX).min(self.left);
            }
            self.started = true;
            ahead
        } else {
            let (Some(end), true) = (self.until, self.left < 0) else {
                return 0;
            };
            let periods = (period_of(end) - self.period) / step + 1;
            let days = match self.freq {
                Freq::Yearly => 366,
                Freq::Monthly => 31,
                Freq::Weekly => 7,
                _ => 1,
            };
            let times = i64::try_from(self.parts.times.len()).unwrap_or(i64::MAX);
            let most = periods.saturating_mul(days).saturating_mul(times);
            let few = usize::try_from(most).is_ok_and(|most| most <= limit);
            if !few || !(end - self.start <= EMPTY_SPAN || self.every_year()) {
                return 0;
            }
            0
        };
        self.period += ahead * step;
        self.empty_since = self.period_days().1;
        skipped
    }

    /// Whether each period has exactly one occurrence, the first one the start: a rule finer
    /// than MONTHLY without any BY part
    fn one_each_period(&self) -> bool {
        let r = self.rule;
        let seconds = match self.freq {
            Freq::Yearly | Freq::Monthly => return false,
            Freq::Weekly | Freq::Daily => DAY,
            _ if self.is_date => return false,
            _ => 1,
        };
        r.no_day_parts()
            && [&r.by_month, &r.by_hour, &r.by_minute, &r.by_second]
                .iter()
                .all(|by| by.is_empty())
            && r.by_setpos.is_empty()
            // (A longer step ends the rule like as many empty periods)
            && self.step() * seconds < EMPTY_SPAN
    }

    /// Whether the rule surely matches in every year or, on 29 February, at least every eighth
    fn every_year(&self) -> bool {
        let r = self.rule;
        let days = &self.parts.weekdays;
        let monthdays = &self.parts.monthdays;
        r.interval == 1
            && self.freq >= Freq::Daily
            && r.by_setpos.is_empty()
            && r.by_yearday.is_empty()
            && r.by_weekno.is_empty()
            && (r.no_day_parts()
                || match (days.is_empty(), monthdays.is_empty()) {
                    (false, true) => days.iter().any(|&(n, _)| n.abs() <= 4),
                    (true, false) => monthdays.iter().any(|n| (1..=28).contains(&n.abs())),
                    _ => false,
                })
    }

    fn done(rule: &'a Recur, work: &'a Work) -> Self {
        Occurrences {
            rule,
            freq: Freq::Yearly,
            start: 0,
            is_date: false,
            until: None,
            left: 0,
            period: 0,
            begin: 0,
            days: 0..0,
            base: 0,
            queue: Vec::new(),
            empty_since: 0,
            done: true,
            periods: 0,
            work,
            started: true,
            parts: Parts::default(),
        }
    }

    /// The days of the current period (days since 1970-01-01), and the period's start
    fn period_days(&self) -> (std::ops::Range<i64>, WallSecs) {
        let p = self.period;
        let days = match self.freq {
            Freq::Yearly => days_from_civil(p, 1, 1)..days_from_civil(p + 1, 1, 1),
            Freq::Monthly => {
                let (y, m) = (p.div_euclid(12), p.rem_euclid(12) + 1);
                days_from_civil(y, m, 1)..days_from_civil(y, m + 1, 1)
            }
            Freq::Weekly => p..p + 7,
            Freq::Daily => p..p + 1,
            Freq::Hourly | Freq::Minutely | Freq::Secondly => {
                let d = p.div_euclid(DAY);
                d..d + 1
            }
        };
        let begin = match self.freq {
            Freq::Hourly | Freq::Minutely | Freq::Secondly => p,
            _ => days.start * DAY,
        };
        (days, begin)
    }

    /// How far apart two periods are
    fn step(&self) -> i64 {
        let i = self.rule.interval;
        match self.freq {
            Freq::Yearly | Freq::Monthly | Freq::Daily => i,
            Freq::Weekly => 7 * i,
            Freq::Hourly => 3_600 * i,
            Freq::Minutely => 60 * i,
            Freq::Secondly => i,
        }
    }

    /// The first of `days` that passes the day-level parts; `days` goes on after it
    fn next_day(&self, days: &mut std::ops::Range<i64>) -> Option<i64> {
        while let Some(d) = days.next() {
            self.work.spend(self.parts.day_work);
            if self.day_matches(d) {
                return Some(d);
            }
            let (y, m, _) = civil_from_days(d);
            if !self.parts.months.is_empty() && !self.parts.months.contains(&m) {
                days.start = days_from_civil(y, m + 1, 1).min(days.end);
            }
        }
        None
    }

    /// Whether day `d` passes the day-level parts
    fn day_matches(&self, d: i64) -> bool {
        let r = self.rule;
        let (y, m, md) = civil_from_days(d);
        let months = &self.parts.months;
        if !months.is_empty() && !months.contains(&m) {
            return false;
        }
        if !r.by_weekno.is_empty() && !self.weekno_matches(d, y) {
            return false;
        }
        if !r.by_yearday.is_empty() {
            let yd = d - days_from_civil(y, 1, 1) + 1;
            let len = days_from_civil(y + 1, 1, 1) - days_from_civil(y, 1, 1);
            if !r.by_yearday.iter().any(|&n| n == yd || n == yd - len - 1) {
                return false;
            }
        }
        let monthdays = &self.parts.monthdays;
        if !monthdays.is_empty() {
            let dim = days_in_month(y, m);
            if !monthdays.iter().any(|&n| n == md || n == md - dim - 1) {
                return false;
            }
        }
        let days = &self.parts.weekdays;
        if !days.is_empty() {
            let wd = utc_weekday(d);
            // Ordinals count within the month (MONTHLY, or YEARLY with BYMONTH), else the year
            let in_month =
                self.freq == Freq::Monthly || (self.freq == Freq::Yearly && !r.by_month.is_empty());
            let ordinals = matches!(self.freq, Freq::Monthly | Freq::Yearly);
            let (first, last) = if in_month {
                (days_from_civil(y, m, 1), days_from_civil(y, m + 1, 1) - 1)
            } else {
                (days_from_civil(y, 1, 1), days_from_civil(y + 1, 1, 1) - 1)
            };
            let hit = days.iter().any(|&(n, day)| {
                day == wd
                    && (n == 0
                        || !ordinals
                        || (n > 0 && (d - first) / 7 + 1 == n)
                        || (n < 0 && (last - d) / 7 + 1 == -n))
            });
            if !hit {
                return false;
            }
        }
        true
    }

    /// BYWEEKNO: the day's week number (weeks start on WKST, week 1 has four days of its year)
    fn weekno_matches(&self, d: i64, y: i64) -> bool {
        let week1 = |year: i64| {
            let jan1 = days_from_civil(year, 1, 1);
            let off = (utc_weekday(jan1) - self.rule.wkst).rem_euclid(7);
            if off <= 3 { jan1 - off } else { jan1 + 7 - off }
        };
        let (mut wy, mut start) = (y, week1(y));
        if d < start {
            wy = y - 1;
            start = week1(wy);
        } else if d >= week1(y + 1) {
            wy = y + 1;
            start = week1(wy);
        }
        let n = (d - start) / 7 + 1;
        let weeks = (week1(wy + 1) - start) / 7;
        self.rule
            .by_weekno
            .iter()
            .any(|&w| w == n || w == n - weeks - 1)
    }

    /// What the period's times count from in its day; None when the hour, minute or second the
    /// period fixes isn't in its BY part
    fn times_base(&self, begin: WallSecs) -> Option<i64> {
        if self.is_date {
            return Some(0);
        }
        let r = self.rule;
        let in_day = begin.rem_euclid(DAY);
        let f = self.freq;
        let fits = |by: &[i64], v: i64| by.is_empty() || by.contains(&v);
        let ok = (f > Freq::Hourly || fits(&r.by_hour, in_day / 3_600))
            && (f > Freq::Minutely || fits(&r.by_minute, in_day / 60 % 60))
            && (f > Freq::Secondly || fits(&r.by_second, in_day % 60));
        ok.then_some(if f > Freq::Hourly { 0 } else { in_day })
    }

    /// For HOURLY and finer rules: the next period worth looking at when the current one's day,
    /// hour or minute can't match (so a rule limited to one month doesn't step through every
    /// second of the others)
    fn skip_to(&self, begin: WallSecs) -> Option<i64> {
        let step = match self.freq {
            Freq::Hourly => 3_600,
            Freq::Minutely => 60,
            Freq::Secondly => 1,
            _ => return None,
        } * self.rule.interval;
        let r = self.rule;
        let in_day = begin.rem_euclid(DAY);
        let unit = if !self.day_matches(begin.div_euclid(DAY)) {
            DAY
        } else if self.freq < Freq::Hourly
            && !r.by_hour.is_empty()
            && !r.by_hour.contains(&(in_day / 3_600))
        {
            3_600
        } else if self.freq < Freq::Minutely
            && !r.by_minute.is_empty()
            && !r.by_minute.contains(&(in_day / 60 % 60))
        {
            60
        } else {
            return None;
        };
        // The first period at or after the next unit's start
        let next_unit = (begin.div_euclid(unit) + 1) * unit;
        let k = (next_unit - begin + step - 1) / step;
        Some(begin + k.max(1) * step)
    }

    /// BYSETPOS: the times it picks from the period's days, latest first. They're counted, not
    /// listed: each matching day has the same times.
    fn picked(&self, mut days: std::ops::Range<i64>) -> Vec<WallSecs> {
        let days: Vec<i64> = std::iter::from_fn(|| self.next_day(&mut days)).collect();
        let times = &self.parts.times;
        let len = i64::try_from(days.len() * times.len()).unwrap_or(i64::MAX);
        let mut picked: Vec<WallSecs> = self
            .rule
            .by_setpos
            .iter()
            .filter_map(|&p| {
                let i = usize::try_from(if p > 0 { p - 1 } else { len + p }).ok()?;
                let day = days.get(i.checked_div(times.len())?)?;
                let time = times.get(i.checked_rem(times.len())?)?;
                Some(day * DAY + self.base + time)
            })
            .filter(|&t| t >= self.start)
            .collect();
        picked.sort_unstable();
        picked.dedup();
        picked.reverse();
        picked
    }

    /// Lists the next times of the period being given; false when it has none left
    fn fill(&mut self) -> bool {
        if !self.rule.by_setpos.is_empty() {
            let days = std::mem::take(&mut self.days);
            if !days.is_empty() {
                self.work.spend(PERIOD_WORK);
                self.queue = self.picked(days);
            }
            return !self.queue.is_empty();
        }
        // No day before the start's has a time (a leap second runs over into the next day)
        self.days.start = self.days.start.max(self.start.div_euclid(DAY) - 1);
        loop {
            let mut days = std::mem::take(&mut self.days);
            let found = self.next_day(&mut days);
            self.days = days;
            let Some(d) = found else {
                return false;
            };
            let from = d * DAY + self.base;
            self.work.spend(TIME_WORK * count(self.parts.times.len()));
            let times = self.parts.times.iter().rev().map(|t| from + t);
            self.queue.extend(times.take_while(|&t| t >= self.start));
            if !self.queue.is_empty() {
                return true;
            }
        }
    }
}

impl Iterator for Occurrences<'_> {
    type Item = WallSecs;

    fn next(&mut self) -> Option<WallSecs> {
        if self.done || self.left == 0 {
            return None;
        }
        loop {
            if let Some(t) = self.queue.pop() {
                if self.until.is_some_and(|u| t > u) {
                    self.done = true;
                    return None;
                }
                if !self.started {
                    self.started = true;
                    if t != self.start && self.freq <= Freq::Daily && self.left > 0 {
                        self.left -= 1;
                        if self.left == 0 {
                            self.done = true;
                            return None;
                        }
                    }
                }
                if self.left > 0 {
                    self.left -= 1;
                }
                self.work.spend(TIME_WORK);
                return Some(t);
            }
            if self.fill() {
                self.empty_since = self.begin;
                continue;
            }
            let (days, begin) = self.period_days();
            self.periods += 1;
            self.work.spend(PERIOD_WORK);
            if self.periods > MAX_PERIODS
                || self.work.is_spent()
                || begin - self.empty_since > EMPTY_SPAN
                || self.until.is_some_and(|u| begin > u + 366 * DAY)
            {
                self.done = true;
                return None;
            }
            if let Some(next) = self.skip_to(begin) {
                self.period = next;
                continue;
            }
            if let Some(base) = self.times_base(begin) {
                (self.begin, self.days, self.base) = (begin, days, base);
            }
            self.period += self.step();
        }
    }
}

/// A wall-clock time's fields: (year, month, day, hour, minute, second)
pub(super) fn fields(t: WallSecs) -> (i64, i64, i64, i64, i64, i64) {
    let (y, m, d) = civil_from_days(t.div_euclid(DAY));
    let s = t.rem_euclid(DAY);
    (y, m, d, s / 3_600, s / 60 % 60, s % 60)
}

/// A time's wall-clock seconds (its fields as written, run over as `Date.UTC` runs them)
pub(super) fn wall(t: &Time) -> WallSecs {
    days_from_civil(t.year, t.month, t.day) * DAY + t.hour * 3_600 + t.minute * 60 + t.second
}

#[cfg(test)]
mod tests {
    use super::*;

    /// 2026-01-01T00:00:00
    const NEW_YEAR: Start = Start {
        year: 2026,
        month: 1,
        day: 1,
        hour: 0,
        minute: 0,
        second: 0,
        is_date: false,
    };

    /// A rule that names every second of a year
    fn every_second(more: &str) -> Recur {
        let all = |n: u32| (0..=n).map(|i| i.to_string()).collect::<Vec<_>>().join(",");
        let (hours, sixty) = (all(23), all(59));
        let times = format!("BYHOUR={hours};BYMINUTE={sixty};BYSECOND={sixty}");
        Recur::parse(&format!(
            "FREQ=YEARLY;BYDAY=MO,TU,WE,TH,FR,SA,SU;{times}{more}"
        ))
        .unwrap()
    }

    #[test]
    fn a_period_is_listed_a_day_at_a_time() {
        let (rule, work) = (every_second(""), Work::new(u64::MAX));
        let mut times = rule.iter(NEW_YEAR, None, &work);
        let start = wall_of(2026, 1, 1);
        assert_eq!(times.next(), Some(start));
        assert!(times.queue.len() < 86_400, "{}", times.queue.len());
        // On into the next day
        assert_eq!(times.nth(86_399), Some(start + DAY));
        assert!(times.queue.len() < 86_400, "{}", times.queue.len());
    }

    #[test]
    fn setpos_counts_through_a_whole_period() {
        let rule = every_second(";BYSETPOS=2,-1,366");
        let work = Work::new(u64::MAX);
        let mut times = rule.iter(NEW_YEAR, None, &work);
        let start = wall_of(2026, 1, 1);
        assert_eq!(times.next(), Some(start + 1));
        assert_eq!(times.next(), Some(start + 365));
        assert_eq!(times.next(), Some(wall_of(2027, 1, 1) - 1));
        assert_eq!(times.next(), Some(wall_of(2027, 1, 1) + 1));
    }

    #[test]
    fn an_expansion_ends_when_the_work_is_used_up() {
        let rule = Recur::parse("FREQ=DAILY;INTERVAL=2;BYMONTH=2").unwrap();
        let work = Work::new(10_000);
        let found = rule.iter(NEW_YEAR, None, &work).count();
        assert!((1..100).contains(&found), "{found}");
        assert!(work.is_spent());
        assert_eq!(rule.iter(NEW_YEAR, None, &work).count(), 0);
    }

    /// What it takes to go through a rule for ten years
    fn spent(rule: &str) -> u64 {
        let work = Work::new(1_000_000_000);
        let rule = Recur::parse(rule).unwrap();
        let until = Some(wall_of(2036, 1, 1));
        let _ = rule.iter(NEW_YEAR, until, &work).count();
        1_000_000_000 - work.left.get()
    }

    #[test]
    fn days_and_periods_count_as_work() {
        // The same days of ten years, all of them looked at in both, with a period for each or not
        let daily = spent("FREQ=DAILY;BYMONTHDAY=1");
        let monthly = spent("FREQ=MONTHLY;BYMONTHDAY=1");
        assert!(monthly > 3_650 * 5, "{monthly}");
        assert!(daily > monthly + 3_400 * PERIOD_WORK, "{daily} {monthly}");
    }

    #[test]
    fn the_times_a_rule_lists_count_as_work() {
        let all = |n: u32| (0..=n).map(|i| i.to_string()).collect::<Vec<_>>().join(",");
        let lists = format!(
            "BYHOUR={};BYMINUTE={};BYSECOND={}",
            all(23),
            all(59),
            all(59)
        );
        let rule = Recur::parse(&format!("FREQ=YEARLY;{lists}")).unwrap();
        let work = Work::new(10_000_000);
        let _ = rule.iter(NEW_YEAR, None, &work);
        assert!(work.left.get() <= 10_000_000 - 86_400);
    }

    #[test]
    fn a_rule_skipped_ahead_goes_on_as_if_stepped_through() {
        let start = Start {
            year: 1996,
            month: 2,
            day: 29,
            hour: 9,
            ..NEW_YEAR
        };
        let until = wall_of(2027, 3, 1);
        let target = wall_of(2026, 1, 1);
        let (mut skipping, mut counted) = (0, 0);
        for text in [
            "FREQ=DAILY",
            "FREQ=DAILY;INTERVAL=3",
            "FREQ=DAILY;COUNT=11000",
            "FREQ=DAILY;COUNT=500",
            "FREQ=DAILY;BYDAY=MO,TU,WE,TH,FR",
            "FREQ=DAILY;BYDAY=MO,TU;COUNT=4000",
            "FREQ=WEEKLY",
            "FREQ=WEEKLY;INTERVAL=2;WKST=SU",
            "FREQ=WEEKLY;INTERVAL=2;BYDAY=MO,SU;BYHOUR=8,20",
            "FREQ=WEEKLY;COUNT=1600;INTERVAL=1",
            "FREQ=MONTHLY",
            "FREQ=MONTHLY;BYDAY=-1FR",
            "FREQ=MONTHLY;BYMONTHDAY=31;INTERVAL=5",
            "FREQ=YEARLY",
            "FREQ=YEARLY;INTERVAL=3",
            "FREQ=YEARLY;BYMONTH=10;BYDAY=-1SU",
            "FREQ=YEARLY;BYMONTHDAY=29;BYMONTH=2;BYDAY=SU",
            "FREQ=HOURLY;INTERVAL=5",
            "FREQ=HOURLY;INTERVAL=4;COUNT=66000",
            "FREQ=HOURLY;INTERVAL=5;BYDAY=SA",
            "FREQ=HOURLY",
        ] {
            let rule = Recur::parse(text).unwrap();
            let work = Work::new(u64::MAX);
            let limit = 100_000;
            let all = rule.iter(start, Some(until), &work).take(limit);
            let all: Vec<_> = all.filter(|&t| t >= target).collect();
            let mut times = rule.iter(start, Some(until), &work);
            let first = times.period;
            let skipped = times.skip_before(target, limit);
            skipping += u32::from(times.period != first);
            counted += u32::from(skipped > 0);
            let rest = times.take(limit.saturating_sub(skipped));
            let rest: Vec<_> = rest.filter(|&t| t >= target).collect();
            assert_eq!(rest, all, "{text}");
        }
        assert_eq!((skipping, counted), (15, 10));
    }

    fn wall_of(y: i64, m: i64, d: i64) -> WallSecs {
        days_from_civil(y, m, d) * DAY
    }

    /// The first `n` times of a rule that starts on New Year 2025 at 9:00, as `year-month-day hour:minute`
    fn first_times(text: &str, n: usize) -> Vec<String> {
        times_from((2025, 1, 1), text, n)
    }

    fn times_of(text: &str, start: Start, until: Option<WallSecs>, n: usize) -> Vec<String> {
        let rule = Recur::parse(text).unwrap();
        let work = Work::new(u64::MAX);
        let times = rule.iter(start, until, &work).take(n);
        times
            .map(|t| {
                let (y, m, d) = civil_from_days(t.div_euclid(DAY));
                let minutes = t.rem_euclid(DAY) / 60;
                let (h, min) = (minutes / 60, minutes % 60);
                format!("{y}-{m:02}-{d:02} {h:02}:{min:02}")
            })
            .collect()
    }

    // ical.js gets these two wrong, so the fixtures don't cover them. The dates are those of
    // python-dateutil's rrule
    #[test]
    fn a_rule_by_week_number_finds_the_weeks_of_the_calendar() {
        for (rule, want) in [
            // The example of RFC 5545: Monday of week 20
            (
                "BYWEEKNO=20;BYDAY=MO",
                ["2025-05-12", "2026-05-11", "2027-05-17", "2028-05-15"],
            ),
            // Week 1 can start in the old year, and the last one end in the new
            (
                "BYWEEKNO=1;BYDAY=MO",
                ["2025-12-29", "2027-01-04", "2028-01-03", "2029-01-01"],
            ),
            (
                "BYWEEKNO=-1;BYDAY=MO",
                ["2025-12-22", "2026-12-28", "2027-12-27", "2028-12-25"],
            ),
            // Only some years have a week 53
            (
                "BYWEEKNO=53;BYDAY=MO",
                ["2026-12-28", "2032-12-27", "2037-12-28", "2043-12-28"],
            ),
            // and its Friday is in the next one
            (
                "BYWEEKNO=53;BYDAY=FR",
                ["2027-01-01", "2032-12-31", "2038-01-01", "2044-01-01"],
            ),
            // A week that starts on Sunday
            (
                "BYWEEKNO=20;BYDAY=SU;WKST=SU",
                ["2025-05-11", "2026-05-17", "2027-05-16", "2028-05-14"],
            ),
        ] {
            let want = want.map(|day| format!("{day} 09:00"));
            assert_eq!(
                first_times(&format!("FREQ=YEARLY;{rule}"), 4),
                want,
                "{rule}"
            );
        }
    }

    /// The first times of a rule that begins on this day at 9:00
    fn times_from((year, month, day): (i64, i64, i64), text: &str, n: usize) -> Vec<String> {
        let start = Start {
            year,
            month,
            day,
            hour: 9,
            ..NEW_YEAR
        };
        times_of(text, start, None, n)
    }

    // Examples of RFC 5545 (3.8.5.3); python-dateutil's rrule gives the same dates
    #[test]
    fn every_second_week_depends_on_the_day_a_week_begins() {
        let every = "FREQ=WEEKLY;INTERVAL=2;COUNT=4;BYDAY=TU,SU;WKST";
        assert_eq!(
            times_from((1997, 8, 5), &format!("{every}=MO"), 9),
            [
                "1997-08-05 09:00",
                "1997-08-10 09:00",
                "1997-08-19 09:00",
                "1997-08-24 09:00"
            ]
        );
        assert_eq!(
            times_from((1997, 8, 5), &format!("{every}=SU"), 9),
            [
                "1997-08-05 09:00",
                "1997-08-17 09:00",
                "1997-08-19 09:00",
                "1997-08-31 09:00"
            ]
        );
    }

    #[test]
    fn a_yearly_rule_counts_its_weekdays_in_the_year() {
        // The 20th Monday and the last Thursday: not those of the start's month
        assert_eq!(
            times_from((1997, 5, 19), "FREQ=YEARLY;BYDAY=20MO", 3),
            ["1997-05-19 09:00", "1998-05-18 09:00", "1999-05-17 09:00"]
        );
        assert_eq!(
            times_from((1997, 5, 19), "FREQ=YEARLY;BYDAY=-1TH", 3),
            ["1997-12-25 09:00", "1998-12-31 09:00", "1999-12-30 09:00"]
        );
    }

    #[test]
    fn times_written_in_any_order_or_twice_come_once_and_in_order() {
        assert_eq!(
            times_from((1997, 9, 2), "FREQ=DAILY;BYHOUR=17,9,9", 3),
            ["1997-09-02 09:00", "1997-09-02 17:00", "1997-09-03 09:00"]
        );
        // The first and the last of a month with only one
        assert_eq!(
            times_from((1997, 9, 2), "FREQ=MONTHLY;BYDAY=1TU;BYSETPOS=1,-1", 3),
            ["1997-09-02 09:00", "1997-10-07 09:00", "1997-11-04 09:00"]
        );
    }

    #[test]
    fn a_repeat_until_a_time_has_the_one_at_that_time() {
        let start = Start {
            hour: 9,
            ..NEW_YEAR
        };
        let until = wall_of(2026, 1, 3) + 9 * 3_600;
        assert_eq!(
            times_of("FREQ=DAILY", start, Some(until), 9),
            ["2026-01-01 09:00", "2026-01-02 09:00", "2026-01-03 09:00"]
        );
    }

    #[test]
    fn an_hourly_rule_keeps_to_the_hours_and_minutes_it_names() {
        for (rule, want) in [
            (
                "FREQ=HOURLY;BYHOUR=9,17",
                ["01-01 09:00", "01-01 17:00", "01-02 09:00", "01-02 17:00"],
            ),
            (
                "FREQ=HOURLY;INTERVAL=3;BYHOUR=9,18",
                ["01-01 09:00", "01-01 18:00", "01-02 09:00", "01-02 18:00"],
            ),
            (
                "FREQ=HOURLY;BYDAY=WE;BYHOUR=9",
                ["01-01 09:00", "01-08 09:00", "01-15 09:00", "01-22 09:00"],
            ),
            (
                "FREQ=MINUTELY;BYHOUR=9;BYMINUTE=0,30",
                ["01-01 09:00", "01-01 09:30", "01-02 09:00", "01-02 09:30"],
            ),
            (
                "FREQ=MINUTELY;INTERVAL=20;BYHOUR=9,11",
                ["01-01 09:00", "01-01 09:20", "01-01 09:40", "01-01 11:00"],
            ),
        ] {
            let want = want.map(|time| format!("2025-{time}"));
            assert_eq!(first_times(rule, 4), want, "{rule}");
        }
    }

    #[test]
    fn writes_a_rule_as_ical_js_to_string_does() {
        let ical = |s: &str| Recur::parse(s).unwrap().to_ical();
        // ical.js: COUNT before the parts, INTERVAL only above 1.
        assert_eq!(
            ical("FREQ=MONTHLY;BYDAY=2TH;COUNT=6"),
            "FREQ=MONTHLY;COUNT=6;BYDAY=2TH"
        );
        assert_eq!(
            ical("FREQ=WEEKLY;INTERVAL=1;BYDAY=MO,WE"),
            "FREQ=WEEKLY;BYDAY=MO,WE"
        );
        assert_eq!(
            ical("FREQ=MONTHLY;INTERVAL=2;BYMONTHDAY=-1;BYDAY=-1SU"),
            "FREQ=MONTHLY;INTERVAL=2;BYMONTHDAY=-1;BYDAY=-1SU"
        );
        // A part written twice keeps its first place and its last values.
        assert_eq!(
            ical("FREQ=YEARLY;BYMONTH=1;BYDAY=MO;BYMONTH=2;COUNT=2"),
            "FREQ=YEARLY;COUNT=2;BYMONTH=2;BYDAY=MO"
        );
        assert_eq!(
            ical("FREQ=YEARLY;UNTIL=20300115"),
            "FREQ=YEARLY;UNTIL=20300115"
        );
        assert_eq!(
            ical("FREQ=DAILY;UNTIL=20300115T080000Z;WKST=SU;X-NAME=1"),
            "FREQ=DAILY;UNTIL=20300115T080000Z;WKST=SU"
        );
        assert_eq!(ical("FREQ=DAILY;COUNT=3").len(), 18);
        assert_eq!(Recur::parse("FREQ=DAILY;COUNT=3").unwrap().count(), 3);
    }
}
