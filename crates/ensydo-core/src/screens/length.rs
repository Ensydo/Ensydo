//! How long a task takes, as the When picker's Time page sets it (`DueEditor.svelte`
//! `phoneDuration`): the lengths it offers, which one is picked, what the start and its length
//! come to, and a length typed in words (`dates.ts` `parseDuration`). Facts only; the shell words
//! them (`durationLabel`). Vectors: `fixtures/when.fixture.json`.

use ensydo_kernel::merge::Obj;
use serde::{Deserialize, Serialize};
use serde_json::Value;

use super::row::{DateFact, fact_on};

const DAY_MIN: u64 = 24 * 60;

/// The lengths offered with a time, in minutes (`PHONE_DURATIONS`).
pub const LENGTHS: [u64; 6] = [15, 30, 45, 60, 120, 180];

/// The lengths offered without a time: how many days it takes, in minutes (`DAY_DURATIONS`).
pub const DAY_LENGTHS: [u64; 4] = [2 * DAY_MIN, 3 * DAY_MIN, 5 * DAY_MIN, 7 * DAY_MIN];

/// How a length is said (`durationLabel`): "2 days", else hours and minutes ("45 min", "1 h",
/// "1 h 15 min").
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct LengthWord {
    /// Whole days, from two on; 0: said in hours and minutes.
    pub days: u64,
    /// Hours.
    pub hours: u64,
    /// Minutes beside the hours.
    pub minutes: u64,
}

/// A length the Time page offers.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct LengthChoice {
    /// In minutes.
    pub minutes: u64,
    /// How it's said.
    pub word: LengthWord,
    /// It's the task's.
    pub on: bool,
}

/// The Time page's Duration and what the Start time tile says of it.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Length {
    /// The lengths offered: hours and minutes with a time, days without one.
    pub choices: Vec<LengthChoice>,
    /// The length picked; none: None is. Without a time only one over a day counts
    /// (`pickedLen`): one left from a time since taken away isn't the task's.
    pub picked: Option<LengthWord>,
    /// The picked one isn't among [`Self::choices`]: the Custom tile shows it.
    pub other: bool,
    /// The start it counts from (today's draft too).
    pub from: Option<DateFact>,
    /// When it ends (`HH:MM`), for a timed start with a length.
    pub ends: Option<String>,
    /// The last day of a task over several days.
    pub last_day: Option<DateFact>,
}

/// `durationLabel`'s parts of `minutes`.
#[must_use]
pub const fn length_word(minutes: u64) -> LengthWord {
    if minutes >= 2 * DAY_MIN && minutes.is_multiple_of(DAY_MIN) {
        return LengthWord {
            days: minutes / DAY_MIN,
            hours: 0,
            minutes: 0,
        };
    }
    LengthWord {
        days: 0,
        hours: minutes / 60,
        minutes: minutes % 60,
    }
}

/// When a start at `time` (`HH:MM`) with `duration` minutes ends, `HH:MM` (`dueLabel`).
pub(crate) fn ends_at(time: &str, duration: u64) -> Option<String> {
    let (h, m) = time.split_once(':')?;
    let at = h.parse::<u64>().ok()?.checked_mul(60)? + m.parse::<u64>().ok()?;
    let end = (at % DAY_MIN + duration % DAY_MIN) % DAY_MIN;
    Some(format!("{:02}:{:02}", end / 60, end % 60))
}

/// The last day of an all-day start on `date` taking `duration` minutes; none when it's over
/// within the day.
pub(crate) fn last_day(date: &str, duration: u64, today: &str) -> Option<DateFact> {
    if duration <= DAY_MIN {
        return None;
    }
    let span = i64::try_from(duration.div_ceil(DAY_MIN)).ok()? - 1;
    let last = ensydo_kernel::habits::shift_date(date, span).ok()?;
    fact_on(&last, None, today)
}

/// [`Length`] of a task that takes `duration` minutes (0 or none: no length) from `start`, the
/// start the picker works from; empty without one.
pub(crate) fn length(start: Option<&Obj>, duration: Option<u64>, today: &str) -> Length {
    let text = |k: &str| {
        start
            .and_then(|s| s.get(k))
            .and_then(Value::as_str)
            .filter(|s| !s.is_empty())
    };
    let Some(date) = text("date") else {
        return Length::default();
    };
    let time = text("time");
    let picked = duration.filter(|d| *d > if time.is_some() { 0 } else { DAY_MIN });
    let offered: &[u64] = if time.is_some() {
        &LENGTHS
    } else {
        &DAY_LENGTHS
    };
    Length {
        choices: offered
            .iter()
            .map(|minutes| LengthChoice {
                minutes: *minutes,
                word: length_word(*minutes),
                on: picked == Some(*minutes),
            })
            .collect(),
        picked: picked.map(length_word),
        other: picked.is_some_and(|d| !offered.contains(&d)),
        from: fact_on(date, time.map(str::to_owned), today),
        ends: time.zip(picked).and_then(|(t, d)| ends_at(t, d)),
        last_day: picked
            .filter(|_| time.is_none())
            .and_then(|d| last_day(date, d, today)),
    }
}

/// `parseDuration`: a length typed as "75", "1:15", "1h 15m", "1,5 h" or "3 days", in minutes;
/// none when it reads as none, or is under 5 minutes or over 366 days.
#[must_use]
pub fn parse_length(text: &str) -> Option<u64> {
    let text = text.trim().to_lowercase().replacen(',', ".", 1);
    let minutes = clock(&text).or_else(|| words(&text))?;
    (5..=366 * DAY_MIN).contains(&minutes).then_some(minutes)
}

/// "1:15": one or two digits, a colon, two digits.
fn clock(text: &str) -> Option<u64> {
    let (h, m) = text.split_once(':')?;
    let digits = |s: &str| s.bytes().all(|b| b.is_ascii_digit());
    if !(1..=2).contains(&h.len()) || m.len() != 2 || !digits(h) || !digits(m) {
        return None;
    }
    Some(h.parse::<u64>().ok()? * 60 + m.parse::<u64>().ok()?)
}

/// "75", "3 days", "1h 15m", "1.5 hours", "20 min" (minutes after hours need their word).
fn words(text: &str) -> Option<u64> {
    let (n, unit, rest) = part(text)?;
    let whole = || n.parse::<u64>().ok();
    match unit {
        "d" | "day" | "days" | "tag" | "tage" if rest.is_empty() => whole()?.checked_mul(DAY_MIN),
        "h" | "hr" | "hrs" | "hour" | "hours" | "std" | "std." | "stunde" | "stunden" => {
            let hours = to_minutes(n)?;
            if rest.is_empty() {
                return Some(hours);
            }
            let (m, unit, end) = part(rest)?;
            (end.is_empty() && is_minutes(unit))
                .then(|| m.parse::<u64>().ok())?
                .and_then(|m| hours.checked_add(m))
        }
        unit if rest.is_empty() && (unit.is_empty() || is_minutes(unit)) => whole(),
        _ => None,
    }
}

/// A minute's word.
fn is_minutes(unit: &str) -> bool {
    matches!(
        unit,
        "m" | "min" | "mins" | "minute" | "minutes" | "minuten"
    )
}

/// The number `text` starts with, the word after it, and what's left.
fn part(text: &str) -> Option<(&str, &str, &str)> {
    let n = text
        .find(|c: char| !c.is_ascii_digit() && c != '.')
        .unwrap_or(text.len());
    let (number, rest) = text.split_at_checked(n)?;
    if number.is_empty() {
        return None;
    }
    let rest = rest.trim_start();
    let u = rest
        .find(|c: char| c.is_whitespace() || c.is_ascii_digit())
        .unwrap_or(rest.len());
    let (unit, rest) = rest.split_at_checked(u)?;
    Some((number, unit, rest.trim_start()))
}

/// Hours, with a fraction or not, as whole minutes (`Math.round`); none for one no length reaches.
fn to_minutes(hours: &str) -> Option<u64> {
    let digits = |s: &str| !s.is_empty() && s.bytes().all(|b| b.is_ascii_digit());
    let well_formed = match hours.split_once('.') {
        Some((whole, part)) => digits(whole) && digits(part),
        None => digits(hours),
    };
    let minutes = (hours.parse::<f64>().ok().filter(|_| well_formed)? * 60.0 + 0.5).floor();
    #[expect(
        clippy::cast_possible_truncation,
        clippy::cast_sign_loss,
        reason = "not negative, and small as checked here"
    )]
    (minutes < 1e9).then_some(minutes as u64)
}
