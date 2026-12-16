//! The user's time zone, from a database the core carries (`tzdb` feature, which the native
//! binding turns on), so a phone's dates and reminders don't depend on the host's zone data. The
//! host names the zone (`Europe/Berlin`); a name the database doesn't know, or a build without
//! it, reads as UTC.
//!
//! It answers the kernel's two zone questions as JS's `Date` would in that zone: `dates.ts`'
//! local dates and times ([`ensydo_kernel::zone::Zone`]) and quick add's offsets
//! ([`ensydo_kernel::quickadd::Offsets`]).

use ensydo_kernel::quickadd::Offsets;
use ensydo_kernel::zone::Zone;
use jiff::Timestamp;
use jiff::civil::{Date, DateTime, Time};
use jiff::tz::TimeZone;

/// An IANA time zone.
#[derive(Debug, Clone, PartialEq)]
pub struct Tz {
    name: String,
    zone: TimeZone,
}

impl Default for Tz {
    fn default() -> Self {
        Self::utc()
    }
}

/// jiff's range in ms (years -9999 to 9999).
const MIN_MS: f64 = -377_705_116_800_000.0;
const MAX_MS: f64 = 253_402_207_200_000.0;

impl Tz {
    /// UTC.
    #[must_use]
    pub fn utc() -> Self {
        Self {
            name: "UTC".into(),
            zone: TimeZone::UTC,
        }
    }

    /// The zone named `name`, or UTC when the database doesn't have it.
    #[must_use]
    pub fn named(name: &str) -> Self {
        Self::get(name).unwrap_or_else(Self::utc)
    }

    /// The zone named `name`, `None` when the database doesn't have it.
    #[must_use]
    pub fn get(name: &str) -> Option<Self> {
        TimeZone::get(name).ok().map(|zone| Self {
            name: name.to_owned(),
            zone,
        })
    }

    /// Its name, as the host gave it (`UTC` for the fallback).
    #[must_use]
    pub fn name(&self) -> &str {
        &self.name
    }

    /// The local date and time of `ms`, `None` outside jiff's range or for NaN.
    fn civil(&self, ms: f64) -> Option<DateTime> {
        if !(MIN_MS..=MAX_MS).contains(&ms) {
            return None;
        }
        #[expect(
            clippy::cast_possible_truncation,
            reason = "in jiff's range; JS floors a Date's ms the same way"
        )]
        let ts = Timestamp::from_millisecond(ms.floor() as i64).ok()?;
        Some(self.zone.to_datetime(ts))
    }

    /// The offset from UTC at `ms`, in ms.
    #[must_use]
    pub fn offset_at(&self, ms: f64) -> f64 {
        let ms = ms.clamp(MIN_MS, MAX_MS);
        #[expect(clippy::cast_possible_truncation, reason = "clamped to jiff's range")]
        let ts = Timestamp::from_millisecond(ms as i64);
        ts.map(|ts| f64::from(self.zone.to_offset(ts).seconds()) * 1000.0)
            .unwrap_or(0.0)
    }

    /// The local hour (0–23) at `ms`.
    #[must_use]
    pub fn local_hour(&self, ms: f64) -> i64 {
        #[expect(clippy::cast_possible_truncation, reason = "an hour of the day")]
        let h = ((ms + self.offset_at(ms)) / 3_600_000.0)
            .floor()
            .rem_euclid(24.0) as i64;
        h
    }

    /// The ms at which the next local full hour starts after `ms` (when [`Zone::local_hour`]
    /// changes, give or take a change of offset within the hour).
    #[must_use]
    pub fn next_hour(&self, ms: f64) -> f64 {
        let offset = self.offset_at(ms);
        ((ms + offset) / 3_600_000.0)
            .floor()
            .mul_add(3_600_000.0, 3_600_000.0)
            - offset
    }

    /// The ms at which the local day after the one holding `ms` starts: when "today" changes.
    #[must_use]
    pub fn next_midnight(&self, ms: f64) -> Option<i64> {
        let day = self.civil(ms)?.date().tomorrow().ok()?;
        let ts = self
            .zone
            .to_ambiguous_timestamp(day.to_datetime(Time::midnight()))
            .compatible()
            .ok()?;
        Some(ts.as_millisecond())
    }
}

/// `YYYY-MM-DD`, as `Date` reads one (four-digit year).
fn parse_date(s: &str) -> Option<Date> {
    let b = s.as_bytes();
    if b.len() != 10 || b.get(4) != Some(&b'-') || b.get(7) != Some(&b'-') {
        return None;
    }
    let y: i16 = s.get(0..4)?.parse().ok()?;
    let m: i8 = s.get(5..7)?.parse().ok()?;
    let d: i8 = s.get(8..10)?.parse().ok()?;
    Date::new(y, m, d).ok()
}

/// `HH:MM`, `HH:MM:SS` or `HH:MM:SS.sss`, as `Date` reads them after a `T`.
fn parse_time(s: &str) -> Option<Time> {
    let num = |r: std::ops::Range<usize>| -> Option<i8> {
        let part = s.get(r)?;
        if part.len() == 2 && part.bytes().all(|c| c.is_ascii_digit()) {
            part.parse().ok()
        } else {
            None
        }
    };
    let b = s.as_bytes();
    if b.get(2) != Some(&b':') {
        return None;
    }
    let (h, m) = (num(0..2)?, num(3..5)?);
    let (sec, milli) = match s.len() {
        5 => (0, 0),
        8 if b.get(5) == Some(&b':') => (num(6..8)?, 0),
        12 if b.get(5) == Some(&b':') && b.get(8) == Some(&b'.') => {
            let ms = s.get(9..12)?;
            if !ms.bytes().all(|c| c.is_ascii_digit()) {
                return None;
            }
            (num(6..8)?, ms.parse::<i32>().ok()?)
        }
        _ => return None,
    };
    Time::new(h, m, sec, milli.saturating_mul(1_000_000)).ok()
}

fn pad2(n: i8) -> String {
    format!("{n:02}")
}

impl Zone for Tz {
    fn local_date(&self, ms: f64) -> String {
        // `dates.ts` `localDate` on an invalid Date: every part NaN.
        self.civil(ms).map_or_else(
            || "NaN-NaN-NaN".into(),
            |d| format!("{:04}-{}-{}", d.year(), pad2(d.month()), pad2(d.day())),
        )
    }

    fn local_ms(&self, date: &str, time: &str) -> f64 {
        let (Some(d), Some(t)) = (parse_date(date), parse_time(time)) else {
            return f64::NAN;
        };
        // A time in a gap moves forward, one in a fold takes the earlier: as `Date` does.
        match self
            .zone
            .to_ambiguous_timestamp(d.to_datetime(t))
            .compatible()
        {
            #[expect(clippy::cast_precision_loss, reason = "ms within jiff's range, < 2^53")]
            Ok(ts) => ts.as_millisecond() as f64,
            Err(_) => f64::NAN,
        }
    }

    fn local_time(&self, ms: f64) -> String {
        self.civil(ms).map_or_else(
            || "NaN:NaN".into(),
            |d| format!("{}:{}", pad2(d.hour()), pad2(d.minute())),
        )
    }
}

impl Offsets for Tz {
    fn offset_ms(&self, t: f64) -> f64 {
        self.offset_at(t)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn berlin_and_new_york_across_dst() {
        let berlin = Tz::named("Europe/Berlin");
        // 2026-03-29 02:30 doesn't exist in Berlin: Date moves it to 03:30 (+02:00).
        let gap = berlin.local_ms("2026-03-29", "02:30");
        assert_eq!(berlin.local_time(gap), "03:30");
        // 2026-10-25 02:30 happens twice: Date takes the first (+02:00).
        let fold = berlin.local_ms("2026-10-25", "02:30");
        assert!((berlin.offset_at(fold) - 7_200_000.0).abs() < 1.0);
        let ny = Tz::named("America/New_York");
        let ms = ny.local_ms("2026-12-15", "23:30");
        assert_eq!(ny.local_date(ms), "2026-12-15");
        assert_eq!(berlin.local_date(ms), "2026-12-16");
        assert_eq!(berlin.local_time(ms), "05:30");
    }

    #[test]
    fn unknown_zones_are_utc_and_bad_input_is_nan() {
        let z = Tz::named("Mars/Olympus");
        assert_eq!(z.name(), "UTC");
        assert_eq!(z.local_date(0.0), "1970-01-01");
        assert!(z.local_ms("2026-02-30", "10:00").is_nan());
        assert!(z.local_ms("2026-02-03", "1:00").is_nan());
        assert_eq!(z.local_date(f64::NAN), "NaN-NaN-NaN");
        assert_eq!(z.local_time(f64::NAN), "NaN:NaN");
    }

    #[test]
    fn the_next_midnight_is_local() {
        let berlin = Tz::named("Europe/Berlin");
        let noon = berlin.local_ms("2026-03-28", "12:00");
        #[expect(clippy::cast_precision_loss, reason = "test ms")]
        let next = berlin.next_midnight(noon).map_or(f64::NAN, |n| n as f64);
        assert_eq!(berlin.local_date(next), "2026-03-29");
        assert_eq!(berlin.local_time(next), "00:00");
        assert!((next - noon - 12.0 * 3_600_000.0).abs() < 1.0);
    }
}
