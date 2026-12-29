//! Calendar dates as days since 1970-01-01 (UTC midnights), the arithmetic `repeat.ts`,
//! `habits.ts` and `routines.ts` do with `Date.UTC` and `toISOString`, with no zone in it. The
//! host's zone is [`crate::zone`]'s. Also `dates.ts`: `addDays`, `isOverdue` and `compareDue`.

use std::cmp::Ordering;

use serde_json::{Map, Value};

use crate::js::{cmp_text, cmp_utf16, number, number_to_string};

/// Days since 1970-01-01 of a proleptic Gregorian date; `month` and `day` may run over, as
/// `Date.UTC`'s do.
pub fn days_from_civil(year: i64, month: i64, day: i64) -> i64 {
    let y = year + (month - 1).div_euclid(12);
    let m = (month - 1).rem_euclid(12) + 1;
    let y = if m <= 2 { y - 1 } else { y };
    let era = y.div_euclid(400);
    let yoe = y - era * 400;
    let mp = (m + 9) % 12;
    let doy = (153 * mp + 2) / 5;
    let doe = yoe * 365 + yoe / 4 - yoe / 100 + doy;
    era * 146_097 + doe - 719_468 + day - 1
}

/// The date of a day since 1970-01-01: (year, month, day).
pub fn civil_from_days(days: i64) -> (i64, i64, i64) {
    let z = days + 719_468;
    let era = z.div_euclid(146_097);
    let doe = z - era * 146_097;
    let yoe = (doe - doe / 1460 + doe / 36_524 - doe / 146_096) / 365;
    let doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
    let mp = (5 * doy + 2) / 153;
    let d = doy - (153 * mp + 2) / 5 + 1;
    let m = if mp < 10 { mp + 3 } else { mp - 9 };
    (yoe + era * 400 + i64::from(m <= 2), m, d)
}

/// `new Date(days * 86_400_000).toISOString().slice(0, 10)`: `YYYY-MM-DD` (`±YYYYYY-MM-DD`
/// outside years 0–9999, cut to 10 characters as the TS's `slice` cuts it).
#[must_use]
pub fn iso_date(days: i64) -> String {
    let (y, m, d) = civil_from_days(days);
    let year = if (0..=9999).contains(&y) {
        format!("{y:04}")
    } else if y < 0 {
        format!("-{:06}", -y)
    } else {
        format!("+{y:06}")
    };
    format!("{year}-{m:02}-{d:02}").chars().take(10).collect()
}

/// Whether `date` is written `YYYY-MM-DD`, with a month from 1 to 12 and a day from 1 to 31. A
/// record's dates aren't checked when it's read: what doesn't fit here is skipped where it's used.
#[must_use]
pub fn is_date(date: &str) -> bool {
    let two = |from: usize| date.get(from..from + 2).and_then(|s| s.parse::<u8>().ok());
    date.len() == 10
        && date.bytes().enumerate().all(|(i, b)| match i {
            4 | 7 => b == b'-',
            _ => b.is_ascii_digit(),
        })
        && two(5).is_some_and(|m| (1..=12).contains(&m))
        && two(8).is_some_and(|d| (1..=31).contains(&d))
}

/// The number of days in `month` (1–12) of `year`.
#[must_use]
pub fn days_in_month(year: i64, month: i64) -> i64 {
    days_from_civil(year, month + 1, 1) - days_from_civil(year, month, 1)
}

/// The weekday of a day since 1970-01-01: 0 Sunday … 6 Saturday (`getUTCDay`).
#[must_use]
pub fn utc_weekday(days: i64) -> i64 {
    (days + 4).rem_euclid(7)
}

/// `dates.ts` `localDate` of a date's parts: the year as JS's `String()`, month and day padded to
/// two digits.
#[must_use]
pub fn local_date_of(year: f64, month: f64, day: f64) -> String {
    let pad = |n: f64| {
        let s = number_to_string(n);
        if s.encode_utf16().count() < 2 {
            format!("0{s}")
        } else {
            s
        }
    };
    format!("{}-{}-{}", number_to_string(year), pad(month), pad(day))
}

/// JS's `Date`'s range: ±100,000,000 days from 1970.
const MAX_DAYS: f64 = 100_000_000.0;

/// `dates.ts` `addDays`: `localDate(new Date(y, m - 1, d + days))` of the date's parts (as
/// `Number` reads them). A local date has no zone in it: midnight moved by a gap stays on its day.
/// `NaN-NaN-NaN` for what JS can't read, years 0–99 as 1900–1999 (as `new Date(y, …)` takes them).
#[must_use]
pub fn add_days(date: &str, days: f64) -> String {
    let mut parts = date.split('-').map(number);
    let mut part = || parts.next().unwrap_or(f64::NAN);
    let (y, m, d) = (part(), part(), part());
    let all = [y, m, d, days];
    if all.iter().any(|n| !n.is_finite()) {
        return "NaN-NaN-NaN".into();
    }
    // As `new Date(y, m - 1, d + days)`: the month and the day are summed first, then truncated.
    let [y, m, d] = [y, m - 1.0, d + days].map(f64::trunc);
    let y = if (0.0..=99.0).contains(&y) {
        y + 1900.0
    } else {
        y
    };
    let whole = |n: f64| {
        // Ranges checked: well inside i64.
        #[expect(clippy::cast_possible_truncation, reason = "a whole number in range")]
        let i = n as i64;
        i
    };
    if [y, m, d].iter().any(|n| n.abs() > MAX_DAYS * 2.0) {
        return "NaN-NaN-NaN".into();
    }
    let n = days_from_civil(whole(y), whole(m) + 1, whole(d));
    #[expect(clippy::cast_precision_loss, reason = "days in JS's range")]
    if (n as f64).abs() > MAX_DAYS {
        return "NaN-NaN-NaN".into();
    }
    let (y, m, d) = civil_from_days(n);
    #[expect(clippy::cast_precision_loss, reason = "a date's parts")]
    local_date_of(y as f64, m as f64, d as f64)
}

/// A field of a JSON object as a string (`None` when it's missing or not a string).
fn text<'a>(o: &'a Map<String, Value>, key: &str) -> Option<&'a str> {
    o.get(key).and_then(Value::as_str)
}

/// `dates.ts` `isOverdue`: an earlier day, or today at a time that has passed. `today` and
/// `minutes` (since local midnight) are the host's now.
#[must_use]
pub fn is_overdue(due: &Map<String, Value>, today: &str, minutes: f64) -> bool {
    let date = text(due, "date");
    if date != Some(today) {
        return date.is_some_and(|d| cmp_utf16(d, today) == Ordering::Less);
    }
    let Some(time) = text(due, "time").filter(|t| !t.is_empty()) else {
        return false;
    };
    let mut hm = time.split(':').map(number);
    let h = hm.next().unwrap_or(f64::NAN);
    let m = hm.next().unwrap_or(f64::NAN);
    minutes > h * 60.0 + m
}

/// `dates.ts` `compareDue`: by date, then time (all-day first); `None` (`null`) last.
#[must_use]
pub fn compare_due(a: Option<&Map<String, Value>>, b: Option<&Map<String, Value>>) -> Ordering {
    let (Some(a), Some(b)) = (a, b) else {
        return match (a, b) {
            (Some(_), None) => Ordering::Less,
            (None, Some(_)) => Ordering::Greater,
            _ => Ordering::Equal,
        };
    };
    let (da, db) = (text(a, "date"), text(b, "date"));
    if da != db {
        // `a.date < b.date ? -1 : 1`, with a date that isn't a string after those that are (the
        // TS gives 1 both ways there, which no sort can follow).
        return cmp_text(da, db);
    }
    cmp_utf16(
        text(a, "time").unwrap_or_default(),
        text(b, "time").unwrap_or_default(),
    )
}

#[cfg(test)]
mod tests {
    use serde_json::json;

    use super::*;

    #[test]
    fn as_dates_ts() {
        assert_eq!(add_days("2026-10-19", 13.0), "2026-11-01");
        assert_eq!(add_days("2026-03-01", -1.0), "2026-02-28");
        assert_eq!(add_days("2026-12-31", 1.0), "2027-01-01");
        assert_eq!(add_days("0050-01-01", 0.0), "1950-01-01");
        assert_eq!(add_days("x", 1.0), "NaN-NaN-NaN");
        // The day and the days are summed before truncating, as `new Date(y, m - 1, d + days)`.
        assert_eq!(add_days("2026-03-01", -0.5), "2026-02-28");
        assert_eq!(add_days("2026-0.5-01", 0.0), "2026-01-01");
        let due = |v: Value| v.as_object().cloned().unwrap_or_default();
        let at9 = due(json!({"date": "2026-10-19", "time": "09:00"}));
        assert!(!is_overdue(&at9, "2026-10-19", 9.0 * 60.0));
        assert!(is_overdue(&at9, "2026-10-19", 9.0 * 60.0 + 1.0));
        assert!(is_overdue(&at9, "2026-10-20", 0.0));
        let half_past = due(json!({"date": "2026-10-19", "time": "09:30"}));
        assert!(!is_overdue(&half_past, "2026-10-19", 9.0 * 60.0 + 30.0));
        assert!(is_overdue(&half_past, "2026-10-19", 9.0 * 60.0 + 31.0));
        let all_day = due(json!({"date": "2026-10-19", "time": null}));
        assert!(!is_overdue(&all_day, "2026-10-19", 1439.0));
        assert_eq!(compare_due(Some(&all_day), Some(&at9)), Ordering::Less);
        assert_eq!(compare_due(None, Some(&at9)), Ordering::Greater);
        assert_eq!(compare_due(None, None), Ordering::Equal);
    }

    #[test]
    fn days_round_trip() {
        for (y, m, d) in [
            (1970, 1, 1),
            (2026, 2, 28),
            (2028, 2, 29),
            (1969, 12, 31),
            (2400, 3, 1),
        ] {
            assert_eq!(civil_from_days(days_from_civil(y, m, d)), (y, m, d));
        }
        assert_eq!(days_from_civil(1970, 1, 1), 0);
        assert_eq!(days_from_civil(2026, 2, 31), days_from_civil(2026, 3, 3));
        assert_eq!(iso_date(days_from_civil(2026, 10, 19)), "2026-10-19");
        assert_eq!(utc_weekday(days_from_civil(2026, 10, 19)), 1);
        assert_eq!(days_in_month(2028, 2), 29);
    }

    #[test]
    fn what_is_a_date() {
        for d in ["2026-10-19", "0000-01-01", "2026-02-31"] {
            assert!(is_date(d), "{d}");
        }
        for d in [
            "",
            "x",
            "2026-13-01",
            "2026-00-01",
            "2026-01-32",
            "2026-1-01",
            "-026-01-01",
            "2026-01-0\u{e9}",
            "2026-01-01T00:00",
        ] {
            assert!(!is_date(d), "{d}");
        }
    }
}
