//! `calendar.ts` and `calendar-hash.ts`: read-only calendar subscriptions. Parse an ICS file and
//! expand its events (with repeats, exceptions and overrides) into occurrences inside a time
//! window, and write events as an ICS file. A presentation helper: it matches the TS in
//! behaviour, not byte for byte. ical.js's part is ported in `ics` (the reader), `recur` (RRULE)
//! and `vtimezone` (a feed's own zones); the host's zones come from the shell ([`ZoneHost`]: `Intl`
//! on the web), so no zone data is bundled. Fixtures: `fixtures/calendar.fixture.json`
//! (`packages/kernel/test/rust-calendar-fixtures.test.ts`, what ical.js gives in Berlin and New York).

mod details;
mod ics;
mod recur;
mod task_event;
mod vtimezone;

pub use task_event::{IcsTask, IcsTaskStart, TASK_MINUTES, ics_name, task_event};

use std::cell::RefCell;
use std::collections::{BTreeMap, BTreeSet};

use indexmap::IndexMap;
use serde::{Serialize, Serializer};

use crate::dates::{civil_from_days, days_from_civil};
use crate::quickadd::{JsDate, Zone};
pub use details::{Attachment, EventAttendee, EventPerson, Geo, MAX_ATTENDEES};
use ics::{Component, ParseError, Property, Value, is_js_space};
use recur::{Start, fields};
use vtimezone::VTimezone;

const DAY_MS: f64 = 86_400_000.0;
/// Per rule: stops FREQ=SECONDLY and rules that start far in the past
const MAX_ITERATIONS: usize = 100_000;

/// The time zones the host knows (on the web `Intl`'s; the kernel bundles none)
pub trait ZoneHost {
    /// The IANA zone `name` (any case, as `Intl.DateTimeFormat`'s `timeZone` takes it), None
    /// when the host doesn't know it
    fn named(&self, name: &str) -> Option<Zone>;
    /// The host's own zone: floating times and all-day dates are local
    fn local(&self) -> Zone;
}

/// `CalendarParseError`: not an iCalendar file, or one that can't be read
#[derive(Debug, Clone, PartialEq, Eq, thiserror::Error)]
#[error("{0}")]
pub struct CalendarParseError(pub &'static str);

/// An occurrence's start or end: a local date (all-day) or epoch ms (timed)
#[derive(Debug, Clone, PartialEq)]
pub enum When {
    /// `YYYY-MM-DD`
    Date(String),
    /// Epoch ms
    Ms(f64),
}

impl Serialize for When {
    fn serialize<S: Serializer>(&self, s: S) -> Result<S::Ok, S::Error> {
        match self {
            Self::Date(d) => s.serialize_str(d),
            Self::Ms(ms) => js_number_json(*ms, s),
        }
    }
}

/// A JS number as JSON: integral ms as integers, NaN as `null` (what `JSON.stringify` writes)
fn js_number_json<S: Serializer>(n: f64, s: S) -> Result<S::Ok, S::Error> {
    if !n.is_finite() {
        return s.serialize_unit();
    }
    if n.fract() == 0.0 && n.abs() < 9.0e15 {
        #[expect(clippy::cast_possible_truncation, reason = "integral and below 2^53")]
        return s.serialize_i64(n as i64);
    }
    s.serialize_f64(n)
}

/// `CalendarOccurrence`
#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CalendarOccurrence {
    /// The event it comes from, the same for all occurrences of a series (not serialized): a
    /// host shares the details (`declinedBy` to `alarms`) between them, as calendar.ts does
    #[serde(skip)]
    pub series: usize,
    /// `${uid}` for single events, `${uid}/${recurrence start as ISO}` for repeats
    pub key: String,
    /// UID, '' if missing
    pub uid: String,
    /// SUMMARY, '' if missing
    pub title: String,
    /// Whether DTSTART is a date
    pub all_day: bool,
    /// Local date (all-day) or epoch ms
    pub start: When,
    /// Exclusive end: local date (all-day) or epoch ms
    pub end: When,
    /// LOCATION
    pub location: Option<String>,
    /// DESCRIPTION, plain text
    pub description: Option<String>,
    /// URL
    pub url: Option<String>,
    /// `confirmed`, `tentative` or `cancelled`
    pub status: &'static str,
    /// A video call link
    pub join_url: Option<String>,
    /// Addresses of the attendees who declined
    pub declined_by: Vec<String>,
    /// ORGANIZER
    pub organizer: Option<EventPerson>,
    /// ATTENDEEs with their answers
    pub attendees: Vec<EventAttendee>,
    /// TRANSP:TRANSPARENT
    pub free: bool,
    /// GEO or Apple's structured location
    pub geo: Option<Geo>,
    /// ATTACH links
    pub attachments: Vec<Attachment>,
    /// Its own reminders, minutes from its start
    pub alarms: Vec<i64>,
}

/// `ParsedCalendar`
#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct ParsedCalendar {
    /// X-WR-CALNAME
    pub name: Option<String>,
    /// COLOR / X-APPLE-CALENDAR-COLOR
    pub color: Option<String>,
    /// Sorted by start
    pub occurrences: Vec<CalendarOccurrence>,
}

// ---- Time zones ----

/// How a TZID turns wall-clock times into instants
#[derive(Clone)]
enum Resolver {
    Local,
    Utc,
    Iana(Zone),
    /// The feed's VTIMEZONE of that name
    Custom(String),
}

/// `calendar.ts` `Zones`: the feed's VTIMEZONEs, then the host's zones by name
struct Zones<'h> {
    host: &'h dyn ZoneHost,
    local: Zone,
    custom: BTreeMap<String, VTimezone>,
    cache: RefCell<BTreeMap<String, Resolver>>,
}

/// Common Windows zone names (Outlook) to IANA, from CLDR windowsZones
const WINDOWS_ZONES: &[(&str, &str)] = &[
    ("Dateline Standard Time", "Etc/GMT+12"),
    ("UTC-11", "Etc/GMT+11"),
    ("Hawaiian Standard Time", "Pacific/Honolulu"),
    ("Alaskan Standard Time", "America/Anchorage"),
    ("Pacific Standard Time", "America/Los_Angeles"),
    ("Pacific Standard Time (Mexico)", "America/Tijuana"),
    ("US Mountain Standard Time", "America/Phoenix"),
    ("Mountain Standard Time", "America/Denver"),
    ("Central America Standard Time", "America/Guatemala"),
    ("Central Standard Time", "America/Chicago"),
    ("Central Standard Time (Mexico)", "America/Mexico_City"),
    ("Canada Central Standard Time", "America/Regina"),
    ("SA Pacific Standard Time", "America/Bogota"),
    ("Eastern Standard Time", "America/New_York"),
    ("US Eastern Standard Time", "America/Indianapolis"),
    ("Atlantic Standard Time", "America/Halifax"),
    ("Newfoundland Standard Time", "America/St_Johns"),
    ("E. South America Standard Time", "America/Sao_Paulo"),
    ("Argentina Standard Time", "America/Buenos_Aires"),
    ("SA Western Standard Time", "America/La_Paz"),
    ("Pacific SA Standard Time", "America/Santiago"),
    ("Greenwich Standard Time", "Atlantic/Reykjavik"),
    ("GMT Standard Time", "Europe/London"),
    ("UTC", "Etc/UTC"),
    ("W. Europe Standard Time", "Europe/Berlin"),
    ("Central Europe Standard Time", "Europe/Budapest"),
    ("Central European Standard Time", "Europe/Warsaw"),
    ("Romance Standard Time", "Europe/Paris"),
    ("W. Central Africa Standard Time", "Africa/Lagos"),
    ("GTB Standard Time", "Europe/Bucharest"),
    ("FLE Standard Time", "Europe/Kiev"),
    ("E. Europe Standard Time", "Europe/Chisinau"),
    ("Egypt Standard Time", "Africa/Cairo"),
    ("South Africa Standard Time", "Africa/Johannesburg"),
    ("Israel Standard Time", "Asia/Jerusalem"),
    ("Turkey Standard Time", "Europe/Istanbul"),
    ("Arab Standard Time", "Asia/Riyadh"),
    ("Russian Standard Time", "Europe/Moscow"),
    ("E. Africa Standard Time", "Africa/Nairobi"),
    ("Arabian Standard Time", "Asia/Dubai"),
    ("Iran Standard Time", "Asia/Tehran"),
    ("Pakistan Standard Time", "Asia/Karachi"),
    ("India Standard Time", "Asia/Calcutta"),
    ("Bangladesh Standard Time", "Asia/Dhaka"),
    ("SE Asia Standard Time", "Asia/Bangkok"),
    ("China Standard Time", "Asia/Shanghai"),
    ("Singapore Standard Time", "Asia/Singapore"),
    ("W. Australia Standard Time", "Australia/Perth"),
    ("Taipei Standard Time", "Asia/Taipei"),
    ("Tokyo Standard Time", "Asia/Tokyo"),
    ("Korea Standard Time", "Asia/Seoul"),
    ("AUS Eastern Standard Time", "Australia/Sydney"),
    ("E. Australia Standard Time", "Australia/Brisbane"),
    ("New Zealand Standard Time", "Pacific/Auckland"),
];

/// `Date.UTC(y, m - 1, d, h, mi, s)`
#[expect(clippy::cast_precision_loss, reason = "date fields are small")]
fn utc_ms(y: i64, m: i64, d: i64, h: i64, mi: i64, s: i64) -> f64 {
    JsDate::utc(
        y as f64,
        (m - 1) as f64,
        d as f64,
        h as f64,
        mi as f64,
        s as f64,
        0.0,
    )
}

/// `new Date(y, m - 1, d, h, mi, s).getTime()` in `zone` (a gap moves forward, an overlap
/// takes the first): `zonedTimeToEpoch` and the floating times
#[expect(clippy::cast_precision_loss, reason = "date fields are small")]
fn zone_ms(zone: &Zone, y: i64, m: i64, d: i64, h: i64, mi: i64, s: i64) -> f64 {
    JsDate::local(
        zone,
        y as f64,
        (m - 1) as f64,
        d as f64,
        h as f64,
        mi as f64,
        s as f64,
        0.0,
    )
    .time()
}

/// `zonedTimeToEpoch`: the instant at which the wall clock of an IANA zone shows the given
/// time. In a DST gap the time moves forward by the gap; in an overlap the first one wins. None
/// for a zone the host doesn't know.
#[must_use]
#[expect(clippy::too_many_arguments, reason = "the TS function's arguments")]
pub fn zoned_time_to_epoch(
    host: &dyn ZoneHost,
    year: i64,
    month: i64,
    day: i64,
    hour: i64,
    minute: i64,
    second: i64,
    zone: &str,
) -> Option<f64> {
    let z = host.named(zone)?;
    Some(zone_ms(&z, year, month, day, hour, minute, second))
}

impl<'h> Zones<'h> {
    fn new(root: &Component, host: &'h dyn ZoneHost) -> Self {
        let mut custom = BTreeMap::new();
        for vtz in root.comps_named("vtimezone") {
            if let Some(p) = vtz.prop("tzid")
                && let Ok(Some(Value::Str(tzid))) = p.first()
            {
                custom.insert(tzid, VTimezone::new(vtz.clone()));
            }
        }
        Self {
            host,
            local: host.local(),
            custom,
            cache: RefCell::new(BTreeMap::new()),
        }
    }

    /// The resolver for a TZID (None: floating, the host's local zone)
    fn get(&self, tzid: Option<&str>) -> Resolver {
        let Some(tzid) = tzid.filter(|t| !t.is_empty()) else {
            return Resolver::Local;
        };
        if let Some(r) = self.cache.borrow().get(tzid) {
            return r.clone();
        }
        let r = self.build(tzid);
        self.cache.borrow_mut().insert(tzid.to_owned(), r.clone());
        r
    }

    fn build(&self, tzid: &str) -> Resolver {
        if self.custom.contains_key(tzid) {
            return Resolver::Custom(tzid.to_owned());
        }
        if ["utc", "gmt", "z"]
            .iter()
            .any(|n| tzid.eq_ignore_ascii_case(n))
        {
            return Resolver::Utc;
        }
        if let Some(z) = self.host.named(tzid) {
            return Resolver::Iana(z);
        }
        // "/mozilla.org/20050126_1/Europe/Berlin" and the like
        let parts: Vec<&str> = tzid.split('/').filter(|p| !p.is_empty()).collect();
        for n in [2, 1] {
            if parts.len() >= n
                && let Some(tail) = parts.get(parts.len() - n..)
                && let Some(z) = self.host.named(&tail.join("/"))
            {
                return Resolver::Iana(z);
            }
        }
        let bare = tzid.strip_prefix('"').unwrap_or(tzid);
        let bare = bare.strip_suffix('"').unwrap_or(bare);
        if let Some((_, iana)) = WINDOWS_ZONES.iter().find(|(w, _)| *w == bare)
            && let Some(z) = self.host.named(iana)
        {
            return Resolver::Iana(z);
        }
        Resolver::Local
    }

    /// A wall-clock time as an instant (ms), by `resolver`
    #[expect(clippy::cast_precision_loss, reason = "offsets in seconds are small")]
    fn epoch(
        &self,
        resolver: &Resolver,
        (y, m, d, h, mi, s): (i64, i64, i64, i64, i64, i64),
    ) -> Result<f64, ParseError> {
        Ok(match resolver {
            Resolver::Local => zone_ms(&self.local, y, m, d, h, mi, s),
            Resolver::Utc => utc_ms(y, m, d, h, mi, s),
            Resolver::Iana(z) => zone_ms(z, y, m, d, h, mi, s),
            Resolver::Custom(tzid) => {
                let Some(tz) = self.custom.get(tzid) else {
                    return Ok(zone_ms(&self.local, y, m, d, h, mi, s));
                };
                let wall = days_from_civil(y, m, d) * 86_400 + h * 3_600 + mi * 60 + s;
                utc_ms(y, m, d, h, mi, s) - tz.offset(wall, y)? as f64 * 1000.0
            }
        })
    }

    /// `dateToLocalMs`: local midnight of a date
    fn date_ms(&self, y: i64, m: i64, d: i64) -> f64 {
        zone_ms(&self.local, y, m, d, 0, 0, 0)
    }
}

// ---- Dates ----

/// `String(n).padStart(len, '0')`
fn pad(n: i64, len: usize) -> String {
    format!("{n:0>len$}")
}

/// `dateStr`: `YYYY-MM-DD`
fn date_str(y: i64, m: i64, d: i64) -> String {
    format!("{}-{}-{}", pad(y, 4), pad(m, 2), pad(d, 2))
}

/// The fields of a `YYYY-MM-DD` this module wrote
fn date_fields(date: &str) -> (i64, i64, i64) {
    let mut it = date.splitn(3, '-').map(|p| p.parse::<i64>().unwrap_or(0));
    (
        it.next().unwrap_or(0),
        it.next().unwrap_or(1),
        it.next().unwrap_or(1),
    )
}

/// `addDays`
fn add_days(date: &str, days: i64) -> String {
    let (y, m, d) = date_fields(date);
    let (y, m, d) = civil_from_days(days_from_civil(y, m, d) + days);
    date_str(y, m, d)
}

/// `daysBetween`
fn days_between(a: (i64, i64, i64), b: (i64, i64, i64)) -> i64 {
    days_from_civil(b.0, b.1, b.2) - days_from_civil(a.0, a.1, a.2)
}

/// `String(ms)` in keys
fn ms_key(ms: f64) -> String {
    js_number(ms)
}

/// `String(n)` for the integral numbers dates are made of (NaN too)
fn js_number(n: f64) -> String {
    if n.is_nan() {
        "NaN".to_owned()
    } else if n.is_finite() && n.abs() < 1e21 && n.fract() == 0.0 {
        #[expect(clippy::cast_possible_truncation, reason = "integral and below 1e21")]
        let i = n as i128;
        i.to_string()
    } else {
        format!("{n}")
    }
}

/// A DTSTART, DTEND, EXDATE, RDATE or RECURRENCE-ID: `Moment`
#[derive(Debug, Clone)]
struct Moment {
    is_date: bool,
    utc: bool,
    tzid: Option<String>,
    y: i64,
    m: i64,
    d: i64,
    h: i64,
    mi: i64,
    s: i64,
}

impl Moment {
    fn wall(&self) -> (i64, i64, i64, i64, i64, i64) {
        (self.y, self.m, self.d, self.h, self.mi, self.s)
    }
}

/// `momentOf(prop, value)`: None when the value isn't a time
fn moment_of(prop: &Property, value: &Value) -> Option<Moment> {
    let t = match value {
        Value::Time(t) | Value::Period(t) => *t,
        _ => return None,
    };
    let tzid = prop.param("tzid").map(str::to_owned);
    let utc = !t.is_date && tzid.as_deref().is_none_or(str::is_empty) && t.utc;
    let time = !t.is_date;
    Some(Moment {
        is_date: t.is_date,
        utc,
        tzid,
        y: t.year,
        m: t.month,
        d: t.day,
        h: if time { t.hour } else { 0 },
        mi: if time { t.minute } else { 0 },
        s: if time { t.second } else { 0 },
    })
}

/// `momentOf(prop)` of the first value; Err where reading it throws
fn first_moment(prop: &Property) -> Result<Option<Moment>, ParseError> {
    Ok(prop.first()?.and_then(|v| match v {
        // A period's start counts only in RDATE lists (`valuesOf`)
        Value::Time(_) => moment_of(prop, &v),
        _ => None,
    }))
}

fn moment_ms(mo: &Moment, zones: &Zones<'_>) -> Result<f64, ParseError> {
    if mo.is_date {
        return Ok(zones.date_ms(mo.y, mo.m, mo.d));
    }
    if mo.utc {
        return zones.epoch(&Resolver::Utc, mo.wall());
    }
    zones.epoch(&zones.get(mo.tzid.as_deref()), mo.wall())
}

// ---- Events ----

/// `RawEvent`
struct RawEvent<'c> {
    vevent: &'c Component,
    uid: String,
    start: Moment,
    end: Option<Moment>,
    duration: Option<i64>,
    /// `extrasOf`, worked out once per event
    extras: RefCell<Option<Extras>>,
}

/// What every occurrence of an event shares
#[derive(Clone)]
struct Extras {
    join_url: Option<String>,
    declined_by: Vec<String>,
    organizer: Option<EventPerson>,
    attendees: Vec<EventAttendee>,
    free: bool,
    geo: Option<Geo>,
    attachments: Vec<Attachment>,
    alarms: Vec<i64>,
}

/// `rawEvent`: None without a DTSTART time; Err where reading one throws
fn raw_event(vevent: &Component) -> Result<Option<RawEvent<'_>>, ParseError> {
    let Some(start_prop) = vevent.prop("dtstart") else {
        return Ok(None);
    };
    let Some(start) = first_moment(start_prop)? else {
        return Ok(None);
    };
    let end = match vevent.prop("dtend") {
        Some(p) => first_moment(p)?,
        None => None,
    };
    let duration = match vevent.prop("duration").map(Property::first).transpose()? {
        Some(Some(Value::Duration(s))) => Some(s),
        _ => None,
    };
    Ok(Some(RawEvent {
        vevent,
        uid: vevent.text("uid").unwrap_or_default(),
        start,
        end,
        duration,
        extras: RefCell::new(None),
    }))
}

/// `spanOf`: days for all-day events, ms for timed
fn span_of(ev: &RawEvent<'_>, zones: &Zones<'_>) -> Result<f64, ParseError> {
    let s = &ev.start;
    if s.is_date {
        if let Some(e) = &ev.end {
            let days = days_between((s.y, s.m, s.d), (e.y, e.m, e.d));
            if days >= 1 {
                #[expect(clippy::cast_precision_loss, reason = "day counts are small")]
                return Ok(days as f64);
            }
        } else if let Some(sec) = ev.duration.filter(|&d| d > 0) {
            #[expect(clippy::cast_precision_loss, reason = "durations are small")]
            return Ok((sec as f64 / 86_400.0).ceil().max(1.0));
        }
        return Ok(1.0);
    }
    if let Some(e) = &ev.end {
        let ms = moment_ms(e, zones)? - moment_ms(s, zones)?;
        return Ok(if ms > 0.0 { ms } else { 0.0 });
    }
    #[expect(clippy::cast_precision_loss, reason = "durations are small")]
    Ok(ev
        .duration
        .filter(|&d| d > 0)
        .map_or(0.0, |d| d as f64 * 1000.0))
}

/// `Instance`: the wall-clock date of an instance, and its start
#[derive(Debug, Clone)]
struct Instance {
    date: String,
    start_ms: f64,
}

impl RawEvent<'_> {
    fn extras(&self, span: f64, zones: &Zones<'_>) -> Result<Extras, ParseError> {
        if let Some(x) = self.extras.borrow().as_ref() {
            return Ok(x.clone());
        }
        let c = self.vevent;
        let organizer = details::organizer(c);
        let span_ms = if self.start.is_date {
            span * DAY_MS
        } else {
            span
        };
        let x = Extras {
            join_url: details::join_url(c),
            declined_by: details::declined_by(c),
            attendees: details::attendees(c, organizer.as_ref()),
            organizer,
            free: c.string("transp").to_uppercase() == "TRANSPARENT",
            geo: details::geo(c),
            attachments: details::attachments(c),
            alarms: details::alarms(c, moment_ms(&self.start, zones)?, span_ms)?,
        };
        *self.extras.borrow_mut() = Some(x.clone());
        Ok(x)
    }

    /// `buildOccurrence`
    fn occurrence(
        &self,
        span: f64,
        at: &Instance,
        key: String,
        zones: &Zones<'_>,
    ) -> Result<CalendarOccurrence, ParseError> {
        let c = self.vevent;
        let all_day = self.start.is_date;
        let (start, end) = if all_day {
            #[expect(clippy::cast_possible_truncation, reason = "a day count")]
            let end = add_days(&at.date, span as i64);
            (When::Date(at.date.clone()), When::Date(end))
        } else {
            (When::Ms(at.start_ms), When::Ms(at.start_ms + span))
        };
        let status = match c.string("status").to_uppercase().as_str() {
            "CANCELLED" => "cancelled",
            "TENTATIVE" => "tentative",
            _ => "confirmed",
        };
        let x = self.extras(span, zones)?;
        Ok(CalendarOccurrence {
            series: std::ptr::from_ref(self.vevent).addr(),
            key,
            uid: self.uid.clone(),
            title: c.text("summary").unwrap_or_default(),
            all_day,
            start,
            end,
            location: c.text("location"),
            description: c.text("description"),
            url: c.text("url"),
            status,
            join_url: x.join_url,
            declined_by: x.declined_by,
            organizer: x.organizer,
            attendees: x.attendees,
            free: x.free,
            geo: x.geo,
            attachments: x.attachments,
            alarms: x.alarms,
        })
    }
}

/// `isoOf`: the date, or the start as `toISOString` (which throws on an invalid time)
fn iso_of(at: &Instance, all_day: bool) -> Result<String, ParseError> {
    if all_day {
        return Ok(at.date.clone());
    }
    crate::repo::iso_string(at.start_ms).map_err(|_| ParseError)
}

fn instance_of(mo: &Moment, zones: &Zones<'_>) -> Result<Instance, ParseError> {
    Ok(Instance {
        date: date_str(mo.y, mo.m, mo.d),
        start_ms: moment_ms(mo, zones)?,
    })
}

/// `matchKey`: to match an EXDATE or RECURRENCE-ID against an instance
fn match_key(mo: &Moment, zones: &Zones<'_>) -> Result<String, ParseError> {
    Ok(if mo.is_date {
        format!("d:{}", date_str(mo.y, mo.m, mo.d))
    } else {
        format!("t:{}", ms_key(moment_ms(mo, zones)?))
    })
}

fn instance_keys(at: &Instance, all_day: bool) -> Vec<String> {
    let date = format!("d:{}", at.date);
    if all_day {
        vec![date]
    } else {
        vec![format!("t:{}", ms_key(at.start_ms)), date]
    }
}

/// `valuesOf`: every value of every `name` property, as moments (an RDATE period by its start)
fn values_of(c: &Component, name: &str) -> Result<Vec<Moment>, ParseError> {
    let mut out = Vec::new();
    for p in c.props_named(name) {
        for v in p.all()? {
            if let Some(mo) = moment_of(p, &v) {
                out.push(mo);
            }
        }
    }
    Ok(out)
}

/// `expand`: the instances of one series (no overrides applied), up to `to`
fn expand(ev: &RawEvent<'_>, zones: &Zones<'_>, to: f64) -> Result<Vec<Instance>, ParseError> {
    let start = &ev.start;
    let all_day = start.is_date;
    let c = ev.vevent;
    let resolver = if start.utc {
        Resolver::Utc
    } else {
        zones.get(start.tzid.as_deref())
    };
    let to_instance = |w: (i64, i64, i64, i64, i64, i64)| -> Result<Instance, ParseError> {
        Ok(Instance {
            date: date_str(w.0, w.1, w.2),
            start_ms: if all_day {
                zones.date_ms(w.0, w.1, w.2)
            } else {
                zones.epoch(&resolver, w)?
            },
        })
    };
    let first = to_instance(start.wall())?;
    let mut seen = BTreeSet::new();
    seen.extend(instance_keys(&first, all_day).into_iter().take(1));
    let mut out = vec![first];
    let mut add = |at: Instance, out: &mut Vec<Instance>| {
        if let Some(k) = instance_keys(&at, all_day).into_iter().next()
            && seen.insert(k)
        {
            out.push(at);
        }
    };
    for mo in values_of(c, "rdate")? {
        if mo.is_date != all_day {
            continue;
        }
        let at = if mo.utc {
            Instance {
                date: date_str(mo.y, mo.m, mo.d),
                start_ms: moment_ms(&mo, zones)?,
            }
        } else {
            to_instance(mo.wall())?
        };
        add(at, &mut out);
    }
    for p in c.props_named("rrule") {
        let Some(Value::Recur(rule)) = p.first()? else {
            continue;
        };
        // UNTIL is compared here as an instant, not as a wall-clock time
        let until_ms = match rule.until()? {
            None => f64::INFINITY,
            Some(u) if u.is_date => {
                let next = add_days(&date_str(u.year, u.month, u.day), 1);
                let (y, m, d) = date_fields(&next);
                zones.date_ms(y, m, d) - 1.0
            }
            Some(u) if u.utc => utc_ms(u.year, u.month, u.day, u.hour, u.minute, u.second),
            Some(u) => zones.epoch(
                &resolver,
                (u.year, u.month, u.day, u.hour, u.minute, u.second),
            )?,
        };
        let from = Start {
            year: start.y,
            month: start.m,
            day: start.d,
            hour: start.h,
            minute: start.mi,
            second: start.s,
            is_date: all_day,
        };
        // The window's end as a wall-clock time, two days late for any zone: a rule that
        // seldom matches stops looking there
        #[expect(
            clippy::cast_possible_truncation,
            reason = "a time value, within ±8.64e15 ms"
        )]
        let bound = (to.abs() <= 8.64e15).then(|| (to / 1000.0).floor() as i64 + 2 * 86_400);
        for t in rule.iter(from, bound).take(MAX_ITERATIONS) {
            // A time a VTIMEZONE can't place ends the series there (calendar.ts keeps what it has)
            let Ok(at) = to_instance(fields(t)) else {
                break;
            };
            if at.start_ms > until_ms || at.start_ms >= to {
                break;
            }
            add(at, &mut out);
        }
    }
    Ok(out)
}

/// `parseText`: the first VCALENDAR (None: no component at all)
fn parse_text(ics: &str) -> Result<Option<Component>, CalendarParseError> {
    let text = ics.strip_prefix('\u{feff}').unwrap_or(ics);
    let text = text.replace("\r\n", "\n").replace('\r', "\n");
    let is_begin = |l: &str| {
        l.get(..15)
            .is_some_and(|h| h.eq_ignore_ascii_case("BEGIN:VCALENDAR"))
    };
    if !text.split(['\n', '\u{2028}', '\u{2029}']).any(is_begin) {
        return Err(CalendarParseError("Not an iCalendar file"));
    }
    let attempt = |t: &str| -> Result<Option<Component>, ParseError> {
        let whole = |l: &str, word: &str| {
            let l = l.trim_end_matches(is_js_space);
            l.eq_ignore_ascii_case(word)
        };
        let begins = t
            .split('\n')
            .filter(|l| whole(l, "BEGIN:VCALENDAR"))
            .count();
        let ends = t.split('\n').filter(|l| whole(l, "END:VCALENDAR")).count();
        let fixed;
        let t = if ends < begins {
            fixed = format!("{}\nEND:VCALENDAR\n", t.trim_end_matches(is_js_space));
            fixed.as_str()
        } else {
            t
        };
        // Several VCALENDARs in one file: use the first
        Ok(ics::parse(t)?.into_iter().next())
    };
    if let Ok(root) = attempt(&text) {
        return Ok(root);
    }
    // Drop lines the parser rejects (no property name or colon), then retry
    let unfolded = text.replace("\n ", "").replace("\n\t", "");
    let kept: Vec<&str> = unfolded
        .split('\n')
        .filter(|l| l.is_empty() || looks_like_a_property(l))
        .collect();
    attempt(&kept.join("\n")).map_err(|_| CalendarParseError("Could not parse the iCalendar file"))
}

/// `/^[A-Za-z0-9-]+[:;]/`
fn looks_like_a_property(l: &str) -> bool {
    let name = l
        .find(|c: char| !(c.is_ascii_alphanumeric() || c == '-'))
        .unwrap_or(l.len());
    name > 0 && matches!(l.get(name..=name), Some(":" | ";"))
}

/// `parseCalendar`: the occurrences of the file's events inside `[from, to)` (an event counts
/// when it overlaps the window), sorted by start, at most `max` (5000 in the TS when not
/// given), with the calendar's name and colour
///
/// # Errors
/// [`CalendarParseError`] when the text isn't an iCalendar file or can't be read.
pub fn parse_calendar(
    ics: &str,
    from: f64,
    to: f64,
    max: i64,
    host: &dyn ZoneHost,
) -> Result<ParsedCalendar, CalendarParseError> {
    let root = parse_text(ics)?
        .filter(|r| r.name == "vcalendar")
        .ok_or(CalendarParseError("Not an iCalendar file"))?;
    let zones = Zones::new(&root, host);

    let mut masters = Vec::new();
    let mut overrides: IndexMap<String, Vec<(RawEvent<'_>, Moment)>> = IndexMap::new();
    for vevent in root.comps_named("vevent") {
        // A broken event is skipped
        let Ok(Some(ev)) = raw_event(vevent) else {
            continue;
        };
        let rid = match vevent.prop("recurrence-id").map(first_moment).transpose() {
            Ok(rid) => rid.flatten(),
            Err(_) => continue,
        };
        match rid {
            Some(rid) => overrides.entry(ev.uid.clone()).or_default().push((ev, rid)),
            None => masters.push(ev),
        }
    }

    let mut found: Vec<CalendarOccurrence> = Vec::new();
    let mut used = BTreeSet::new();
    let mut push = |o: CalendarOccurrence, found: &mut Vec<CalendarOccurrence>| -> bool {
        let start = when_ms(&o.start, &zones);
        let end = when_ms(&o.end, &zones);
        if start >= to || (end <= from && start < from) {
            return false;
        }
        let mut key = o.key.clone();
        let mut n = 2;
        while used.contains(&key) {
            key = format!("{}#{n}", o.key);
            n += 1;
        }
        used.insert(key.clone());
        found.push(CalendarOccurrence { key, ..o });
        true
    };

    let mut master_uids = BTreeSet::new();
    for ev in &masters {
        master_uids.insert(ev.uid.clone());
        let ovs = overrides.get(&ev.uid).map_or(&[][..], Vec::as_slice);
        // A broken event is skipped
        let _ = series(ev, ovs, &zones, to, max, &mut |o| push(o, &mut found));
    }
    for list in overrides.values() {
        for (ev, rid) in list {
            // An override that cancels an occurrence only hides the original
            if ev.vevent.string("status").to_uppercase() == "CANCELLED"
                && master_uids.contains(&ev.uid)
            {
                continue;
            }
            let one = || -> Result<CalendarOccurrence, ParseError> {
                let at = instance_of(&ev.start, &zones)?;
                let origin = instance_of(rid, &zones)?;
                let key = format!("{}/{}", ev.uid, iso_of(&origin, rid.is_date)?);
                ev.occurrence(span_of(ev, &zones)?, &at, key, &zones)
            };
            if let Ok(o) = one() {
                push(o, &mut found);
            }
        }
    }

    found.sort_by(|a, b| {
        when_ms(&a.start, &zones)
            .total_cmp(&when_ms(&b.start, &zones))
            .then_with(|| locale_compare(&a.key, &b.key))
    });
    let keep = if max < 0 {
        found
            .len()
            .saturating_sub(usize::try_from(-max).unwrap_or(usize::MAX))
    } else {
        usize::try_from(max).unwrap_or(usize::MAX)
    };
    found.truncate(keep);

    let color = root
        .text("color")
        .or_else(|| root.text("x-apple-calendar-color"));
    Ok(ParsedCalendar {
        name: root.text("x-wr-calname"),
        color,
        occurrences: found,
    })
}

/// A master event's occurrences, its overrides' originals and EXDATEs left out
fn series(
    ev: &RawEvent<'_>,
    overrides: &[(RawEvent<'_>, Moment)],
    zones: &Zones<'_>,
    to: f64,
    max: i64,
    push: &mut dyn FnMut(CalendarOccurrence) -> bool,
) -> Result<(), ParseError> {
    let span = span_of(ev, zones)?;
    let all_day = ev.start.is_date;
    let c = ev.vevent;
    let recurring = c.has("rrule") || c.has("rdate");
    let has_series = recurring || !overrides.is_empty();
    let instances = expand(ev, zones, to)?;
    let mut excluded = BTreeSet::new();
    for mo in values_of(c, "exdate")? {
        excluded.insert(match_key(&mo, zones)?);
    }
    // Overridden instances (moved, changed or cancelled) are replaced by the override
    let mut replaced = BTreeSet::new();
    for (_, rid) in overrides {
        replaced.insert(match_key(rid, zones)?);
    }
    let mut count = 0_i64;
    for at in &instances {
        let keys = instance_keys(at, all_day);
        if keys
            .iter()
            .any(|k| excluded.contains(k) || replaced.contains(k))
        {
            continue;
        }
        let key = if has_series {
            format!("{}/{}", ev.uid, iso_of(at, all_day)?)
        } else {
            ev.uid.clone()
        };
        if push(ev.occurrence(span, at, key, zones)?) {
            count += 1;
            if count >= max {
                break;
            }
        }
    }
    Ok(())
}

/// A start or end as ms: timed as is, all-day at local midnight
fn when_ms(w: &When, zones: &Zones<'_>) -> f64 {
    match w {
        When::Ms(ms) => *ms,
        When::Date(d) => {
            let (y, m, d) = date_fields(d);
            zones.date_ms(y, m, d)
        }
    }
}

/// `a.localeCompare(b)` for keys, near enough (the kernel has no collator): as ICU's root order,
/// punctuation and symbols before digits before letters, case-insensitive first, then lower
/// case before upper case
fn locale_compare(a: &str, b: &str) -> std::cmp::Ordering {
    let key = |s: &str| -> Vec<(u8, char)> {
        s.chars()
            .flat_map(char::to_lowercase)
            .map(|c| {
                let class = if c.is_alphabetic() {
                    2
                } else if c.is_numeric() {
                    1
                } else {
                    0
                };
                (class, c)
            })
            .collect()
    };
    key(a).cmp(&key(b)).then_with(|| b.cmp(a))
}

// ---- Writing ----

/// `IcsEvent`: an event or a dated task as an .ics file carries it
#[derive(Debug, Clone, PartialEq, serde::Deserialize, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct IcsEvent {
    /// UID
    pub uid: String,
    /// SUMMARY
    pub title: String,
    /// Dates (true) or instants
    pub all_day: bool,
    /// `YYYY-MM-DD` (all-day) or epoch ms
    pub start: IcsWhen,
    /// Exclusive end, as `start`
    pub end: IcsWhen,
    /// LOCATION
    #[serde(default)]
    pub location: Option<String>,
    /// DESCRIPTION
    #[serde(default)]
    pub description: Option<String>,
    /// URL (http(s) only is written)
    #[serde(default)]
    pub url: Option<String>,
}

/// `string | number`
#[derive(Debug, Clone, PartialEq, serde::Deserialize, serde::Serialize)]
#[serde(untagged)]
pub enum IcsWhen {
    /// A date
    Date(String),
    /// Epoch ms
    Ms(f64),
}

impl IcsWhen {
    fn date(&self) -> String {
        match self {
            Self::Date(d) => d.clone(),
            Self::Ms(ms) => js_number(*ms),
        }
    }

    fn ms(&self) -> f64 {
        match self {
            Self::Ms(ms) => *ms,
            Self::Date(d) => d.trim().parse().unwrap_or(f64::NAN),
        }
    }
}

/// The text type's `toICAL`: `\` `;` `,` and newlines escaped
fn escape_text(s: &str) -> String {
    let mut out = String::with_capacity(s.len());
    for c in s.chars() {
        match c {
            '\\' => out.push_str("\\\\"),
            ';' => out.push_str("\\;"),
            ',' => out.push_str("\\,"),
            '\n' => out.push_str("\\n"),
            _ => out.push(c),
        }
    }
    out
}

/// `foldline`: content lines of at most 75 UTF-8 bytes, continued with a space
fn fold(line: &str) -> String {
    let mut out = String::new();
    let mut chunk = String::new();
    for c in line.chars() {
        if chunk.len() + c.len_utf8() > 75 {
            out.push_str("\r\n ");
            out.push_str(&chunk);
            chunk.clear();
        }
        chunk.push(c);
    }
    out.push_str("\r\n ");
    out.push_str(&chunk);
    out.get(3..).unwrap_or("").to_owned()
}

/// `Time.fromJSDate(new Date(ms), true)` as ICS: `YYYYMMDDTHHMMSSZ`
fn ics_instant(ms: f64) -> String {
    let d = JsDate::from_time(ms);
    let [y, mo, day, h, mi, s, ..] = d.utc_fields();
    let n = |v: f64| js_number(v);
    format!(
        "{:0>4}{:0>2}{:0>2}T{:0>2}{:0>2}{:0>2}Z",
        n(y),
        n(mo + 1.0),
        n(day),
        n(h),
        n(mi),
        n(s)
    )
}

/// A `YYYY-MM-DD` date as ICS: `YYYYMMDD`
fn ics_date(date: &str) -> String {
    let mut it = date
        .split('-')
        .map(|p| p.trim().parse::<f64>().unwrap_or(f64::NAN));
    let mut part = |w: usize| {
        let n = js_number(it.next().unwrap_or(f64::NAN));
        format!("{n:0>w$}")
    };
    format!("{}{}{}", part(4), part(2), part(2))
}

/// `toIcs`: a one-off copy as an iCalendar file (METHOD:PUBLISH): calendar apps import it as a
/// new event, nothing syncs back. Timed events in UTC, all-day ones as dates.
#[must_use]
pub fn to_ics(events: &[IcsEvent], now: f64) -> String {
    let mut lines = vec![
        "BEGIN:VCALENDAR".to_owned(),
        fold("PRODID:-//Ensydo//Ensydo//EN"),
        fold("VERSION:2.0"),
        fold("CALSCALE:GREGORIAN"),
        fold("METHOD:PUBLISH"),
    ];
    let text = |name: &str, v: &str| fold(&format!("{name}:{}", escape_text(v)));
    for e in events {
        lines.push("BEGIN:VEVENT".to_owned());
        lines.push(text("UID", &e.uid));
        lines.push(fold(&format!("DTSTAMP:{}", ics_instant(now))));
        lines.push(text("SUMMARY", &e.title));
        if e.all_day {
            let start = e.start.date();
            let end = e.end.date();
            let end = if end > start {
                end
            } else {
                add_days(&start, 1)
            };
            lines.push(fold(&format!("DTSTART;VALUE=DATE:{}", ics_date(&start))));
            lines.push(fold(&format!("DTEND;VALUE=DATE:{}", ics_date(&end))));
        } else {
            let start = e.start.ms();
            lines.push(fold(&format!("DTSTART:{}", ics_instant(start))));
            lines.push(fold(&format!(
                "DTEND:{}",
                ics_instant(start.max(e.end.ms()))
            )));
        }
        let trimmed = |v: &Option<String>| {
            v.as_deref()
                .map(|s| s.trim_matches(is_js_space).to_owned())
                .filter(|s| !s.is_empty())
        };
        if let Some(l) = trimmed(&e.location) {
            lines.push(text("LOCATION", &l));
        }
        if let Some(d) = trimmed(&e.description) {
            lines.push(text("DESCRIPTION", &d));
        }
        if let Some(u) = e.url.as_deref().filter(|u| {
            u.get(..8)
                .is_some_and(|h| h.eq_ignore_ascii_case("https://"))
                || u.get(..7)
                    .is_some_and(|h| h.eq_ignore_ascii_case("http://"))
        }) {
            lines.push(fold(&format!("URL:{u}")));
        }
        lines.push("END:VEVENT".to_owned());
    }
    lines.push("END:VCALENDAR".to_owned());
    // `toString` joins with CRLF; the TS makes every line end CRLF and ends with one
    let body = lines
        .join("\r\n")
        .replace("\r\n", "\n")
        .replace('\n', "\r\n");
    format!("{body}\r\n")
}

// ---- calendar-hash.ts ----

/// `calendarContentHash`: a calendar file's content for "unchanged since the last fetch",
/// DTSTAMP lines left out (Google sets them to the time of the request); BLAKE2b-128 as hex
#[must_use]
pub fn content_hash(body: &str) -> String {
    let content = drop_dtstamps(body);
    let hash = crate::sodium::generichash16(&[content.as_bytes()], None).unwrap_or([0; 16]);
    base16ct::lower::encode_string(&hash)
}

/// `body.replace(/^DTSTAMP[:;][^\r\n]*\r?\n/gim, '')`
fn drop_dtstamps(body: &str) -> String {
    let mut out = String::with_capacity(body.len());
    let mut rest = body;
    let mut at_line_start = true;
    while !rest.is_empty() {
        if at_line_start
            && rest
                .get(..7)
                .is_some_and(|h| h.eq_ignore_ascii_case("DTSTAMP"))
            && matches!(rest.get(7..8), Some(":" | ";"))
        {
            let end = rest.find(['\r', '\n']).unwrap_or(rest.len());
            let after = rest.get(end..).unwrap_or("");
            let nl = if after.starts_with("\r\n") {
                Some(2)
            } else if after.starts_with('\n') {
                Some(1)
            } else {
                None
            };
            if let Some(n) = nl {
                rest = after.get(n..).unwrap_or("");
                continue;
            }
        }
        let Some(c) = rest.chars().next() else { break };
        out.push(c);
        at_line_start = matches!(c, '\n' | '\r' | '\u{2028}' | '\u{2029}');
        rest = rest.get(c.len_utf8()..).unwrap_or("");
    }
    out
}

#[cfg(test)]
mod parts_tests;
#[cfg(test)]
mod tests;
