//! Calendar dates as days since 1970-01-01 (UTC midnights), the arithmetic `repeat.ts`,
//! `habits.ts` and `routines.ts` do with `Date.UTC` and `toISOString`, with no zone in it. The
//! host's zone is [`crate::zone`]'s.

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

#[cfg(test)]
mod tests {
    use super::*;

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
}
