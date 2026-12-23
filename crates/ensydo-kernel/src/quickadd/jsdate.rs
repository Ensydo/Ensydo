//! JavaScript's `Date` in a time zone: what `quickadd.ts` and chrono-node do with `new Date(…)`,
//! its local getters and setters, `Date.UTC`, as ECMA-262 defines them (a time value in ms, NaN
//! for an invalid date; local times in a gap move forward, in an overlap take the earlier). The
//! zone's offsets come from the host ([`Offsets`]), never from the system or a bundled tzdb.
#![expect(
    clippy::cast_possible_truncation,
    reason = "time values are integral and within ±8.64e15 ms, checked before each cast"
)]

use std::fmt;
use std::rc::Rc;

const MS_PER_DAY: f64 = 86_400_000.0;
/// ±8.64e15 ms: the range of a JS date
const MAX_TIME: f64 = 8.64e15;

/// What the kernel needs of a time zone: its offset from UTC at an instant. The host answers it
/// (on the web from `Intl`), so the kernel holds no time zone data of its own.
pub trait Offsets {
    /// The offset from UTC in ms at time value `t` (ms since the epoch, finite): what local
    /// time is ahead of UTC, e.g. 7,200,000 in Berlin in summer.
    fn offset_ms(&self, t: f64) -> f64;
}

/// A time zone: the host's offsets
#[derive(Clone)]
pub struct Zone(Rc<dyn Offsets>);

impl fmt::Debug for Zone {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.write_str("Zone")
    }
}

impl Zone {
    /// The zone whose offsets `offsets` gives
    #[must_use]
    pub fn new(offsets: impl Offsets + 'static) -> Self {
        Self(Rc::new(offsets))
    }

    /// The zone's offset at time value `t`, in ms (0 where the host has none).
    pub(crate) fn offset_at(&self, t: f64) -> f64 {
        let o = self.0.offset_ms(t.clamp(-MAX_TIME, MAX_TIME));
        if o.is_finite() { o } else { 0.0 }
    }

    /// `UTC(t)`: a local time value as a time value, as JS reads one: a gap moves forward (the
    /// offset from before it), an overlap takes the earlier instant.
    fn utc_of(&self, local: f64) -> f64 {
        if !local.is_finite() {
            return f64::NAN;
        }
        // The offsets a day either side; a zone changes its offset at most once in between.
        let before = self.offset_at(local - MS_PER_DAY);
        let after = self.offset_at(local + MS_PER_DAY);
        let fits = |o: f64| self.offset_at(local - o).total_cmp(&o).is_eq();
        match (fits(before), fits(after)) {
            (true, true) => (local - before).min(local - after),
            (true, false) => local - before,
            (false, true) => local - after,
            // A gap: read with the offset from before it
            (false, false) => local - before,
        }
    }
}

/// Offsets from jiff's time zone database (native hosts; the system's tzdb).
#[cfg(any(test, feature = "jiff-zone"))]
pub mod tzdb {
    use super::{Offsets, Zone};

    /// An IANA zone from jiff's database
    pub struct Named(jiff::tz::TimeZone);

    impl Offsets for Named {
        #[expect(
            clippy::cast_possible_truncation,
            reason = "clamped to jiff's range, integral ms"
        )]
        fn offset_ms(&self, t: f64) -> f64 {
            // jiff's range: years -9999 to 9999
            let t = t.clamp(-377_705_116_800_000.0, 253_402_207_200_000.0);
            jiff::Timestamp::from_millisecond(t as i64)
                .map(|ts| f64::from(self.0.to_offset(ts).seconds()) * 1000.0)
                .unwrap_or(0.0)
        }
    }

    /// The IANA zone `name` (`Europe/Berlin`); UTC when it isn't one.
    #[must_use]
    pub fn named(name: &str) -> Zone {
        Zone::new(Named(
            jiff::tz::TimeZone::get(name).unwrap_or(jiff::tz::TimeZone::UTC),
        ))
    }

    /// The IANA zone `name`, None when the database doesn't have it.
    #[must_use]
    pub fn get(name: &str) -> Option<Zone> {
        jiff::tz::TimeZone::get(name)
            .ok()
            .map(|z| Zone::new(Named(z)))
    }
}

/// A JS `Date`: a time value in ms since the epoch, NaN when invalid
#[derive(Clone, Copy, Debug)]
pub struct JsDate {
    t: f64,
}

/// `TimeClip`
fn time_clip(t: f64) -> f64 {
    if !t.is_finite() || t.abs() > MAX_TIME {
        f64::NAN
    } else {
        t.trunc() + 0.0
    }
}

/// Days since 1970-01-01 of a proleptic Gregorian date (month 1–12)
fn days_from_civil(y: f64, m: f64, d: f64) -> f64 {
    let y = if m <= 2.0 { y - 1.0 } else { y };
    let era = (y / 400.0).floor();
    let yoe = y - era * 400.0;
    let mp = (m + 9.0) % 12.0;
    let doy = ((153.0 * mp + 2.0) / 5.0).floor() + d - 1.0;
    let doe = yoe * 365.0 + (yoe / 4.0).floor() - (yoe / 100.0).floor() + doy;
    era * 146_097.0 + doe - 719_468.0
}

/// The date (year, month 1–12, day) of a day number
fn civil_from_days(z: f64) -> (f64, f64, f64) {
    let z = z + 719_468.0;
    let era = (z / 146_097.0).floor();
    let doe = z - era * 146_097.0;
    let yoe = ((doe - (doe / 1460.0).floor() + (doe / 36_524.0).floor()
        - (doe / 146_096.0).floor())
        / 365.0)
        .floor();
    let y = yoe + era * 400.0;
    let doy = doe - (365.0 * yoe + (yoe / 4.0).floor() - (yoe / 100.0).floor());
    let mp = ((5.0 * doy + 2.0) / 153.0).floor();
    let d = doy - ((153.0 * mp + 2.0) / 5.0).floor() + 1.0;
    let m = if mp < 10.0 { mp + 3.0 } else { mp - 9.0 };
    (if m <= 2.0 { y + 1.0 } else { y }, m, d)
}

/// `MakeDay(year, month, date)` (month 0-based, may overflow)
fn make_day(year: f64, month: f64, date: f64) -> f64 {
    if !year.is_finite() || !month.is_finite() || !date.is_finite() {
        return f64::NAN;
    }
    let (year, month, date) = (year.trunc(), month.trunc(), date.trunc());
    let ym = year + (month / 12.0).floor();
    let mn = month.rem_euclid(12.0);
    days_from_civil(ym, mn + 1.0, 1.0) + date - 1.0
}

/// `MakeTime`
fn make_time(h: f64, m: f64, s: f64, ms: f64) -> f64 {
    if !h.is_finite() || !m.is_finite() || !s.is_finite() || !ms.is_finite() {
        return f64::NAN;
    }
    h.trunc() * 3_600_000.0 + m.trunc() * 60_000.0 + s.trunc() * 1000.0 + ms.trunc()
}

/// The local fields of a local time value: (year, month 0–11, date, hours, minutes, seconds, ms, weekday)
fn fields(local: f64) -> [f64; 8] {
    if !local.is_finite() {
        return [f64::NAN; 8];
    }
    let day = (local / MS_PER_DAY).floor();
    let in_day = local - day * MS_PER_DAY;
    let (y, m, d) = civil_from_days(day);
    let weekday = (day + 4.0).rem_euclid(7.0);
    [
        y,
        m - 1.0,
        d,
        (in_day / 3_600_000.0).floor(),
        ((in_day / 60_000.0).floor()) % 60.0,
        ((in_day / 1000.0).floor()) % 60.0,
        in_day % 1000.0,
        weekday,
    ]
}

/// The year as `new Date(y, …)` and `Date.UTC` read it: 0–99 is 1900–1999.
fn full_year(y: f64) -> f64 {
    let t = y.trunc();
    if y.is_finite() && (0.0..=99.0).contains(&t) {
        1900.0 + t
    } else {
        y
    }
}

impl JsDate {
    /// `new Date(ms)`
    #[must_use]
    pub fn from_time(t: f64) -> Self {
        Self { t: time_clip(t) }
    }

    /// `new Date(y, month, day, h, m, s, ms)` in `zone`
    #[expect(
        clippy::too_many_arguments,
        reason = "the Date constructor's arguments"
    )]
    #[must_use]
    pub fn local(
        zone: &Zone,
        y: f64,
        month: f64,
        day: f64,
        h: f64,
        m: f64,
        s: f64,
        ms: f64,
    ) -> Self {
        let local = make_day(full_year(y), month, day) * MS_PER_DAY + make_time(h, m, s, ms);
        Self::from_time(zone.utc_of(local))
    }

    /// `new Date(y, month, day)` in `zone`
    #[must_use]
    pub fn ymd(zone: &Zone, y: f64, month: f64, day: f64) -> Self {
        Self::local(zone, y, month, day, 0.0, 0.0, 0.0, 0.0)
    }

    /// `Date.UTC(…)`
    #[must_use]
    pub fn utc(y: f64, month: f64, day: f64, h: f64, m: f64, s: f64, ms: f64) -> f64 {
        time_clip(make_day(full_year(y), month, day) * MS_PER_DAY + make_time(h, m, s, ms))
    }

    /// `getTime()`
    #[must_use]
    pub fn time(self) -> f64 {
        self.t
    }

    fn local_fields(self, zone: &Zone) -> [f64; 8] {
        if self.t.is_nan() {
            return [f64::NAN; 8];
        }
        fields(self.t + zone.offset_at(self.t))
    }

    /// `getFullYear()`
    #[must_use]
    pub fn year(self, zone: &Zone) -> f64 {
        self.local_fields(zone)[0]
    }
    /// `getMonth()` (0–11)
    #[must_use]
    pub fn month(self, zone: &Zone) -> f64 {
        self.local_fields(zone)[1]
    }
    /// `getDate()`
    #[must_use]
    pub fn date(self, zone: &Zone) -> f64 {
        self.local_fields(zone)[2]
    }
    /// `getHours()`
    #[must_use]
    pub fn hours(self, zone: &Zone) -> f64 {
        self.local_fields(zone)[3]
    }
    /// `getMinutes()`
    #[must_use]
    pub fn minutes(self, zone: &Zone) -> f64 {
        self.local_fields(zone)[4]
    }
    /// `getSeconds()`
    #[must_use]
    pub fn seconds(self, zone: &Zone) -> f64 {
        self.local_fields(zone)[5]
    }
    /// `getMilliseconds()`
    #[must_use]
    pub fn millis(self, zone: &Zone) -> f64 {
        self.local_fields(zone)[6]
    }
    /// `getDay()` (0 = Sunday)
    #[must_use]
    pub fn day(self, zone: &Zone) -> f64 {
        self.local_fields(zone)[7]
    }
    /// `getTimezoneOffset()`: minutes from local time to UTC
    #[must_use]
    pub fn timezone_offset(self, zone: &Zone) -> f64 {
        if self.t.is_nan() {
            return f64::NAN;
        }
        -zone.offset_at(self.t) / 60_000.0
    }

    /// Sets local fields: `None` keeps a field (each setter's optional arguments).
    #[expect(clippy::too_many_arguments, reason = "the local fields")]
    fn set(
        &mut self,
        zone: &Zone,
        y: Option<f64>,
        mo: Option<f64>,
        d: Option<f64>,
        h: Option<f64>,
        mi: Option<f64>,
        s: Option<f64>,
        ms: Option<f64>,
    ) {
        // setFullYear on an invalid date starts from +0; the others stay invalid.
        let f = if self.t.is_nan() {
            if y.is_none() {
                return;
            }
            fields(0.0)
        } else {
            self.local_fields(zone)
        };
        let [fy, fm, fd, fh, fmi, fs, fms, _] = f;
        let day = make_day(y.unwrap_or(fy), mo.unwrap_or(fm), d.unwrap_or(fd));
        let time = make_time(
            h.unwrap_or(fh),
            mi.unwrap_or(fmi),
            s.unwrap_or(fs),
            ms.unwrap_or(fms),
        );
        self.t = time_clip(zone.utc_of(day * MS_PER_DAY + time));
    }

    /// `setFullYear(y)`
    pub fn set_year(&mut self, zone: &Zone, y: f64) {
        self.set(zone, Some(y), None, None, None, None, None, None);
    }
    /// `setMonth(m)`
    pub fn set_month(&mut self, zone: &Zone, m: f64) {
        self.set(zone, None, Some(m), None, None, None, None, None);
    }
    /// `setDate(d)`
    pub fn set_date(&mut self, zone: &Zone, d: f64) {
        self.set(zone, None, None, Some(d), None, None, None, None);
    }
    /// `setHours(h)`
    pub fn set_hours(&mut self, zone: &Zone, h: f64) {
        self.set(zone, None, None, None, Some(h), None, None, None);
    }
    /// `setMinutes(m)`
    pub fn set_minutes(&mut self, zone: &Zone, m: f64) {
        self.set(zone, None, None, None, None, Some(m), None, None);
    }
    /// `setSeconds(s)`
    pub fn set_seconds(&mut self, zone: &Zone, s: f64) {
        self.set(zone, None, None, None, None, None, Some(s), None);
    }
    /// `setMilliseconds(ms)`
    pub fn set_millis(&mut self, zone: &Zone, ms: f64) {
        self.set(zone, None, None, None, None, None, None, Some(ms));
    }

    /// `getUTCFullYear()`, `getUTCMonth()`, `getUTCDate()`, `getUTCHours()`, `getUTCMinutes()`
    #[must_use]
    pub fn utc_fields(self) -> [f64; 8] {
        fields(self.t)
    }

    /// `setUTCFullYear(y)`
    pub fn set_utc_year(&mut self, y: f64) {
        let [_, m, d, h, mi, s, ms, _] = if self.t.is_nan() {
            fields(0.0)
        } else {
            fields(self.t)
        };
        self.t = time_clip(make_day(y, m, d) * MS_PER_DAY + make_time(h, mi, s, ms));
    }

    /// `localDate` (`dates.ts`): "2026-10-11"
    #[must_use]
    pub fn local_date(self, zone: &Zone) -> String {
        let [y, m, d, ..] = self.local_fields(zone);
        format!("{}-{}-{}", js_number(y), pad2(m + 1.0), pad2(d))
    }
}

/// `String(n)` for the integral numbers dates are made of (NaN too)
#[must_use]
pub fn js_number(n: f64) -> String {
    if n.is_nan() {
        "NaN".to_owned()
    } else if n.is_finite() && n.abs() < 1e21 {
        format!("{}", n as i64)
    } else {
        format!("{n}")
    }
}

/// `String(n).padStart(2, '0')`
#[must_use]
pub fn pad2(n: f64) -> String {
    format!("{:0>2}", js_number(n))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn behaves_as_js() {
        let berlin = tzdb::named("Europe/Berlin");
        // new Date(2026, 9, 11, 10, 0).getTime() in Berlin
        let d = JsDate::local(&berlin, 2026.0, 9.0, 11.0, 10.0, 0.0, 0.0, 0.0);
        assert_eq!(d.time(), 1_791_705_600_000.0);
        assert_eq!(d.day(&berlin), 0.0);
        assert_eq!(d.local_date(&berlin), "2026-10-11");
        // A gap moves forward: 2026-03-29 02:30 is 03:30
        let gap = JsDate::local(&berlin, 2026.0, 2.0, 29.0, 2.0, 30.0, 0.0, 0.0);
        assert_eq!(gap.hours(&berlin), 3.0);
        // Overflow: the 32nd of December is January 1st
        assert_eq!(
            JsDate::ymd(&berlin, 2026.0, 11.0, 32.0).local_date(&berlin),
            "2027-01-01"
        );
        // Day 0 is the month before's last
        assert_eq!(JsDate::ymd(&berlin, 2026.0, 2.0, 0.0).date(&berlin), 28.0);
        let mut e = d;
        e.set_month(&berlin, 13.0);
        assert_eq!(e.local_date(&berlin), "2027-02-11");
        assert_eq!(
            JsDate::utc(2026.0, 0.0, 1.0, 0.0, 0.0, 0.0, 0.0),
            1_767_225_600_000.0
        );
        assert_eq!(
            JsDate::from_time(f64::NAN).local_date(&berlin),
            "NaN-NaN-NaN"
        );
        assert_eq!(d.timezone_offset(&berlin), -120.0);
    }
}
