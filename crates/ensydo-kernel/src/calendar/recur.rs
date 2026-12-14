//! RRULE: ical.js 2.2's reading of a rule (`Recur._stringToData`, which throws on a broken one,
//! failing the whole file) and its expansion into wall-clock times, as `ICAL.RecurIterator`
//! yields them for `calendar.ts`. The expansion is RFC 5545's (the period's candidate days and
//! times, then BYSETPOS), not a line-by-line port of ical.js's iterator: they agree on the rules
//! calendars write (`fixtures/calendar.fixture.json` holds what ical.js gives). Where ical.js
//! loops forever on a rule that never matches, this gives up after 28 empty years.

use std::collections::BTreeSet;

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
pub(super) struct Recur {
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
            if !known.contains(&name.as_str()) {
                continue;
            }
            let value = value.ok_or(ParseError)?;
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
    /// them at most, none after `until` (wall-clock) when given
    pub fn iter(&self, start: Start, until: Option<WallSecs>) -> Occurrences<'_> {
        let Some(freq) = self.freq.filter(|_| !self.invalid() && self.count >= 0) else {
            return Occurrences::done(self);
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
            queue: Vec::new(),
            empty_since: t0,
            done: false,
            periods: 0,
            started: false,
            defaults: Defaults {
                month: s_m,
                monthday: s_d,
                weekday: utc_weekday(days),
                hour: secs / 3_600,
                minute: secs / 60 % 60,
                second: secs % 60,
            },
        }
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
    /// The current period's occurrences still to give, latest first
    queue: Vec<WallSecs>,
    /// The start of the run of periods without an occurrence
    empty_since: WallSecs,
    done: bool,
    defaults: Defaults,
}

impl<'a> Occurrences<'a> {
    fn done(rule: &'a Recur) -> Self {
        Occurrences {
            rule,
            freq: Freq::Yearly,
            start: 0,
            is_date: false,
            until: None,
            left: 0,
            period: 0,
            queue: Vec::new(),
            empty_since: 0,
            done: true,
            periods: 0,
            started: true,
            defaults: Defaults {
                month: 1,
                monthday: 1,
                weekday: 0,
                hour: 0,
                minute: 0,
                second: 0,
            },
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

    fn advance(&mut self) {
        let i = self.rule.interval;
        self.period += match self.freq {
            Freq::Yearly | Freq::Monthly | Freq::Daily => i,
            Freq::Weekly => 7 * i,
            Freq::Hourly => 3_600 * i,
            Freq::Minutely => 60 * i,
            Freq::Secondly => i,
        };
    }

    /// Whether day `d` passes the day-level parts
    fn day_matches(&self, d: i64) -> bool {
        let r = self.rule;
        let (y, m, md) = civil_from_days(d);
        let months = self.months();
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
        let monthdays = self.monthdays();
        if !monthdays.is_empty() {
            let dim = days_in_month(y, m);
            if !monthdays.iter().any(|&n| n == md || n == md - dim - 1) {
                return false;
            }
        }
        let days = self.weekdays();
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

    /// BYMONTH, or the start's month for a YEARLY rule with no day parts
    fn months(&self) -> Vec<i64> {
        let r = &self.rule;
        if r.by_month.is_empty() && self.freq == Freq::Yearly && self.no_day_parts() {
            vec![self.defaults.month]
        } else {
            r.by_month.clone()
        }
    }

    /// BYMONTHDAY, or the start's day for a YEARLY or MONTHLY rule with no day parts
    fn monthdays(&self) -> Vec<i64> {
        if self.no_day_parts() && matches!(self.freq, Freq::Yearly | Freq::Monthly) {
            vec![self.defaults.monthday]
        } else {
            self.rule.by_monthday.clone()
        }
    }

    /// BYDAY, or the start's weekday for a WEEKLY rule with no day parts
    fn weekdays(&self) -> Vec<(i64, i64)> {
        if self.no_day_parts() && self.freq == Freq::Weekly {
            vec![(0, self.defaults.weekday)]
        } else {
            self.rule.by_day.clone()
        }
    }

    fn no_day_parts(&self) -> bool {
        let r = self.rule;
        r.by_weekno.is_empty()
            && r.by_yearday.is_empty()
            && r.by_monthday.is_empty()
            && r.by_day.is_empty()
    }

    /// The times of day for a day of the current period, in seconds, sorted
    fn times(&self, begin: WallSecs) -> Vec<i64> {
        if self.is_date {
            return vec![0];
        }
        let r = self.rule;
        let in_day = begin.rem_euclid(DAY);
        let part = |by: &[i64], own: Option<i64>, default: i64| -> Vec<i64> {
            match own {
                // The period fixes it: BY parts only filter
                Some(v) => {
                    if by.is_empty() || by.contains(&v) {
                        vec![v]
                    } else {
                        Vec::new()
                    }
                }
                None if by.is_empty() => vec![default],
                None => by.to_vec(),
            }
        };
        let f = self.freq;
        let hours = part(
            &r.by_hour,
            (f <= Freq::Hourly).then_some(in_day / 3_600),
            self.defaults.hour,
        );
        let minutes = part(
            &r.by_minute,
            (f <= Freq::Minutely).then_some(in_day / 60 % 60),
            self.defaults.minute,
        );
        let seconds = part(
            &r.by_second,
            (f == Freq::Secondly).then_some(in_day % 60),
            self.defaults.second,
        );
        let mut out = Vec::new();
        for h in &hours {
            for m in &minutes {
                out.extend(seconds.iter().map(|s| h * 3_600 + m * 60 + s));
            }
        }
        out.sort_unstable();
        out.dedup();
        out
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

    /// The current period's candidates, sorted, BYSETPOS applied
    fn candidates(&self) -> Vec<WallSecs> {
        let (days, begin) = self.period_days();
        let times = self.times(begin);
        let mut out = Vec::new();
        for d in days {
            if self.day_matches(d) {
                out.extend(times.iter().map(|t| d * DAY + t));
            }
        }
        let setpos = &self.rule.by_setpos;
        if setpos.is_empty() {
            return out;
        }
        let len = i64::try_from(out.len()).unwrap_or(i64::MAX);
        let mut picked: Vec<WallSecs> = setpos
            .iter()
            .filter_map(|&p| {
                let i = if p > 0 { p - 1 } else { len + p };
                usize::try_from(i).ok().and_then(|i| out.get(i).copied())
            })
            .collect();
        picked.sort_unstable();
        picked.dedup();
        picked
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
                return Some(t);
            }
            let (_, begin) = self.period_days();
            self.periods += 1;
            if self.periods > MAX_PERIODS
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
            let mut found: Vec<WallSecs> = self
                .candidates()
                .into_iter()
                .filter(|&t| t >= self.start)
                .collect();
            self.advance();
            if found.is_empty() {
                continue;
            }
            self.empty_since = begin;
            found.reverse();
            self.queue = found;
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
