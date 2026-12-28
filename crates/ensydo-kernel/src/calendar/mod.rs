//! `calendar.ts` and `calendar-hash.ts`: read-only calendar subscriptions. Parse an ICS file and
//! expand its events (with repeats, exceptions and overrides) into occurrences inside a time
//! window, and write events as an ICS file. A presentation helper: it matches the TS in
//! behaviour, not byte for byte. ical.js's part is ported in `ics` (the reader), `recur` (RRULE)
//! and `vtimezone` (a feed's own zones); the host's zones come from the shell ([`ZoneHost`]: `Intl`
//! on the web), so no zone data is bundled. Fixtures: `fixtures/calendar.fixture.json`
//! (`packages/kernel/test/rust-calendar-fixtures.test.ts`, what ical.js gives in Berlin and New York).

mod details;
mod host_zone;
pub mod ics;
mod recur;
mod task_event;
mod vtimezone;

pub use task_event::{IcsTask, IcsTaskStart, TASK_MINUTES, ics_name, task_event};

use std::cell::{Cell, OnceCell, RefCell};
use std::collections::{BTreeMap, BTreeSet};
use std::ops::Deref;
use std::rc::Rc;
use std::sync::Arc;

use indexmap::IndexMap;
use serde::ser::{Serialize, SerializeStruct, Serializer};

use crate::dates::{civil_from_days, days_from_civil};
use crate::quickadd::{JsDate, Zone};
pub use details::{Attachment, EventAttendee, EventPerson, Geo, MAX_ATTENDEES};
use host_zone::HostZone;
use ics::{Component, ParseError, Property, Value, is_js_space};
use recur::{Start, fields};
use vtimezone::VTimezone;

const DAY_MS: f64 = 86_400_000.0;
/// Per rule: stops FREQ=SECONDLY and rules that start far in the past
const MAX_ITERATIONS: usize = 100_000;
/// Work the repeats and zones of one file may take together ([`Work`]): thousands of events that
/// repeat for decades fit. Past it, events that come later in the file have the occurrences
/// they list themselves only, and what takes a zone's offset that isn't known yet is left out
const MAX_WORK: u64 = 800_000_000;
/// What working out an occurrence costs ([`Work`])
const OCCURRENCE_WORK: u64 = 400;
/// What asking the host for a zone by its name costs ([`Work`])
const NAME_WORK: u64 = 50_000;
/// The seconds by which wall-clock times and instants differ at most, in any zone (the offsets
/// of a feed's own go up to 99 hours)
const ZONE_SLACK: i64 = 5 * 86_400;
/// A longer UID is replaced by its hash: it's in the key of each occurrence
const MAX_UID: usize = 1_024;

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

/// What is left of the work a file's repeats and zones may take. Everything that's looked at
/// counts, in units of about a nanosecond
#[derive(Debug)]
struct Work {
    left: Cell<u64>,
    refused: Cell<bool>,
}

impl Work {
    fn new(units: u64) -> Self {
        Self {
            left: Cell::new(units),
            refused: Cell::new(false),
        }
    }

    fn spend(&self, units: u64) {
        self.left.set(self.left.get().saturating_sub(units));
    }

    fn is_spent(&self) -> bool {
        self.left.get() == 0
    }

    /// Notes that a zone's offset couldn't be had: the time being worked out is wrong
    fn refuse(&self) {
        self.refused.set(true);
    }

    /// `ms`, worked out just now: Err when an offset it needs was refused
    fn checked(&self, ms: f64) -> Result<f64, ParseError> {
        if self.refused.take() {
            Err(ParseError)
        } else {
            Ok(ms)
        }
    }
}

/// What the occurrences of an event share: `CalendarOccurrence` without its key and times
#[derive(Debug, Clone, PartialEq)]
pub struct CalendarEvent {
    /// UID, '' if missing
    pub uid: String,
    /// SUMMARY, '' if missing
    pub title: String,
    /// Whether DTSTART is a date
    pub all_day: bool,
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

/// `CalendarOccurrence`: when it is, and its event's fields ([`Deref`]), written as one object
#[derive(Debug, Clone, PartialEq)]
pub struct CalendarOccurrence {
    /// `${uid}` for single events, `${uid}/${recurrence start as ISO}` for repeats
    pub key: String,
    /// Local date (all-day) or epoch ms
    pub start: When,
    /// Exclusive end: local date (all-day) or epoch ms
    pub end: When,
    /// The event it comes from, the same one for all occurrences of a series
    pub event: Arc<CalendarEvent>,
}

impl Deref for CalendarOccurrence {
    type Target = CalendarEvent;

    fn deref(&self) -> &CalendarEvent {
        &self.event
    }
}

impl Serialize for CalendarOccurrence {
    fn serialize<S: Serializer>(&self, s: S) -> Result<S::Ok, S::Error> {
        let e = &*self.event;
        let mut o = s.serialize_struct("CalendarOccurrence", 18)?;
        o.serialize_field("key", &self.key)?;
        o.serialize_field("uid", &e.uid)?;
        o.serialize_field("title", &e.title)?;
        o.serialize_field("allDay", &e.all_day)?;
        o.serialize_field("start", &self.start)?;
        o.serialize_field("end", &self.end)?;
        o.serialize_field("location", &e.location)?;
        o.serialize_field("description", &e.description)?;
        o.serialize_field("url", &e.url)?;
        o.serialize_field("status", &e.status)?;
        o.serialize_field("joinUrl", &e.join_url)?;
        o.serialize_field("declinedBy", &e.declined_by)?;
        o.serialize_field("organizer", &e.organizer)?;
        o.serialize_field("attendees", &e.attendees)?;
        o.serialize_field("free", &e.free)?;
        o.serialize_field("geo", &e.geo)?;
        o.serialize_field("attachments", &e.attachments)?;
        o.serialize_field("alarms", &e.alarms)?;
        o.end()
    }
}

/// `ParsedCalendar`
#[derive(Debug, Clone, PartialEq, serde::Serialize)]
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
    Custom(Rc<VTimezone>),
}

/// `calendar.ts` `Zones`: the feed's VTIMEZONEs, then the host's zones by name
struct Zones<'h> {
    host: &'h dyn ZoneHost,
    local: Zone,
    custom: BTreeMap<String, Rc<VTimezone>>,
    /// The host's, by name in lower case (None: it has no such zone)
    named: RefCell<BTreeMap<String, Option<Zone>>>,
    cache: RefCell<BTreeMap<String, Resolver>>,
    /// The last one looked up, by where its TZID is in memory: a list's values share theirs
    last: RefCell<Option<(*const str, Resolver)>>,
    /// What the file's repeats and zones may still take
    work: Rc<Work>,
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
    fn new(root: &Component, host: &'h dyn ZoneHost, work: Rc<Work>) -> Self {
        let mut custom = BTreeMap::new();
        for vtz in root.comps_named("vtimezone") {
            if let Some(p) = vtz.prop("tzid")
                && let Ok(Some(Value::Str(tzid))) = p.first()
            {
                custom.insert(tzid, Rc::new(VTimezone::new(vtz.clone())));
            }
        }
        Self {
            host,
            local: HostZone::counted(host.local(), &work),
            custom,
            named: RefCell::new(BTreeMap::new()),
            cache: RefCell::new(BTreeMap::new()),
            last: RefCell::new(None),
            work,
        }
    }

    /// The resolver for a TZID of the file (None: floating, the host's local zone); Err when
    /// there's no work left to find out
    fn get(&self, tzid: Option<&str>) -> Result<Resolver, ParseError> {
        let Some(tzid) = tzid.filter(|t| !t.is_empty()) else {
            return Ok(Resolver::Local);
        };
        if let Some((last, r)) = &*self.last.borrow()
            && std::ptr::eq(*last, tzid)
        {
            return Ok(r.clone());
        }
        let known = self.cache.borrow().get(tzid).cloned();
        let r = if let Some(r) = known {
            r
        } else {
            let r = self.build(tzid)?;
            self.cache.borrow_mut().insert(tzid.to_owned(), r.clone());
            r
        };
        *self.last.borrow_mut() = Some((tzid, r.clone()));
        Ok(r)
    }

    /// The host's zone `name`: one for all the ways a file writes it
    fn named(&self, name: &str) -> Result<Option<Zone>, ParseError> {
        let lower = name.to_ascii_lowercase();
        if let Some(known) = self.named.borrow().get(&lower) {
            return Ok(known.clone());
        }
        if self.work.is_spent() {
            return Err(ParseError);
        }
        self.work.spend(NAME_WORK);
        let zone = self.host.named(name);
        let zone = zone.map(|z| HostZone::counted(z, &self.work));
        self.named.borrow_mut().insert(lower, zone.clone());
        Ok(zone)
    }

    fn build(&self, tzid: &str) -> Result<Resolver, ParseError> {
        if let Some(tz) = self.custom.get(tzid) {
            return Ok(Resolver::Custom(Rc::clone(tz)));
        }
        if ["utc", "gmt", "z"]
            .iter()
            .any(|n| tzid.eq_ignore_ascii_case(n))
        {
            return Ok(Resolver::Utc);
        }
        if let Some(z) = self.named(tzid)? {
            return Ok(Resolver::Iana(z));
        }
        // "/mozilla.org/20050126_1/Europe/Berlin" and the like
        let parts: Vec<&str> = tzid.split('/').filter(|p| !p.is_empty()).collect();
        for n in [2, 1] {
            if parts.len() >= n
                && let Some(tail) = parts.get(parts.len() - n..)
                && let Some(z) = self.named(&tail.join("/"))?
            {
                return Ok(Resolver::Iana(z));
            }
        }
        let bare = tzid.strip_prefix('"').unwrap_or(tzid);
        let bare = bare.strip_suffix('"').unwrap_or(bare);
        if let Some((_, iana)) = WINDOWS_ZONES.iter().find(|(w, _)| *w == bare)
            && let Some(z) = self.named(iana)?
        {
            return Ok(Resolver::Iana(z));
        }
        Ok(Resolver::Local)
    }

    /// How much earlier (ms) a later wall-clock time can be, where the zone's clocks go back
    fn set_back(&self, start: &Moment<'_>) -> Result<f64, ParseError> {
        const HOUR: f64 = 3_600_000.0;
        if start.utc {
            return Ok(0.0);
        }
        Ok(match self.get(start.tzid)? {
            Resolver::Utc => 0.0,
            Resolver::Local | Resolver::Iana(_) => 4.0 * HOUR,
            // From one end of what can be written to the other
            Resolver::Custom(_) => 200.0 * HOUR,
        })
    }

    /// A wall-clock time as an instant (ms), by `resolver`
    #[expect(clippy::cast_precision_loss, reason = "offsets in seconds are small")]
    fn epoch(
        &self,
        resolver: &Resolver,
        (y, m, d, h, mi, s): (i64, i64, i64, i64, i64, i64),
    ) -> Result<f64, ParseError> {
        Ok(match resolver {
            Resolver::Local => self.work.checked(zone_ms(&self.local, y, m, d, h, mi, s))?,
            Resolver::Utc => utc_ms(y, m, d, h, mi, s),
            Resolver::Iana(z) => self.work.checked(zone_ms(z, y, m, d, h, mi, s))?,
            Resolver::Custom(tz) => {
                let wall = days_from_civil(y, m, d) * 86_400 + h * 3_600 + mi * 60 + s;
                utc_ms(y, m, d, h, mi, s) - tz.offset(wall, y, &self.work)? as f64 * 1000.0
            }
        })
    }

    /// `dateToLocalMs`: local midnight of a date
    fn date_ms(&self, y: i64, m: i64, d: i64) -> Result<f64, ParseError> {
        self.work.checked(zone_ms(&self.local, y, m, d, 0, 0, 0))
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
#[derive(Debug, Clone, Copy)]
struct Moment<'c> {
    is_date: bool,
    utc: bool,
    tzid: Option<&'c str>,
    y: i64,
    m: i64,
    d: i64,
    h: i64,
    mi: i64,
    s: i64,
}

impl Moment<'_> {
    fn wall(&self) -> (i64, i64, i64, i64, i64, i64) {
        (self.y, self.m, self.d, self.h, self.mi, self.s)
    }
}

/// `momentOf(prop, value)`, `tzid` being the property's: None when the value isn't a time
fn moment_of<'c>(tzid: Option<&'c str>, value: &Value) -> Option<Moment<'c>> {
    let t = match value {
        Value::Time(t) | Value::Period(t) => *t,
        _ => return None,
    };
    let utc = !t.is_date && tzid.is_none_or(str::is_empty) && t.utc;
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
fn first_moment(prop: &Property) -> Result<Option<Moment<'_>>, ParseError> {
    Ok(prop.first()?.and_then(|v| match v {
        // A period's start counts only in RDATE lists (`valuesOf`)
        Value::Time(_) => moment_of(prop.param("tzid"), &v),
        _ => None,
    }))
}

fn moment_ms(mo: &Moment<'_>, zones: &Zones<'_>) -> Result<f64, ParseError> {
    if mo.is_date {
        return zones.date_ms(mo.y, mo.m, mo.d);
    }
    if mo.utc {
        return zones.epoch(&Resolver::Utc, mo.wall());
    }
    zones.epoch(&zones.get(mo.tzid)?, mo.wall())
}

// ---- Events ----

/// `RawEvent`
struct RawEvent<'c> {
    vevent: &'c Component,
    uid: String,
    start: Moment<'c>,
    end: Option<Moment<'c>>,
    duration: Option<i64>,
    /// What its occurrences share, worked out once
    shared: OnceCell<Arc<CalendarEvent>>,
    /// Whether it's the master of a series: its occurrences' keys end in their start
    repeats: bool,
}

/// The UID, or its hash when it's longer than [`MAX_UID`]
fn short_uid(uid: String) -> String {
    if uid.len() > MAX_UID {
        hash_of(&uid)
    } else {
        uid
    }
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
        uid: short_uid(vevent.text("uid").unwrap_or_default()),
        start,
        end,
        duration,
        shared: OnceCell::new(),
        repeats: false,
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

/// `Instance`: the wall-clock date of an instance (year, month, day), and its start
#[derive(Debug, Clone, Copy)]
struct Instance {
    date: (i64, i64, i64),
    start_ms: f64,
}

impl RawEvent<'_> {
    /// `extrasOf` and what `buildOccurrence` reads from the event itself
    fn shared(&self, span: f64, zones: &Zones<'_>) -> Result<&Arc<CalendarEvent>, ParseError> {
        if let Some(x) = self.shared.get() {
            return Ok(x);
        }
        let c = self.vevent;
        let organizer = details::organizer(c);
        let span_ms = if self.start.is_date {
            span * DAY_MS
        } else {
            span
        };
        let event = CalendarEvent {
            uid: self.uid.clone(),
            title: c.text("summary").unwrap_or_default(),
            all_day: self.start.is_date,
            location: c.text("location"),
            description: c.text("description"),
            url: c.text("url"),
            status: match c.string("status").to_uppercase().as_str() {
                "CANCELLED" => "cancelled",
                "TENTATIVE" => "tentative",
                _ => "confirmed",
            },
            join_url: details::join_url(c),
            declined_by: details::declined_by(c),
            attendees: details::attendees(c, organizer.as_ref()),
            organizer,
            free: c.string("transp").to_uppercase() == "TRANSPARENT",
            geo: details::geo(c),
            attachments: details::attachments(c),
            alarms: details::alarms(c, moment_ms(&self.start, zones)?, span_ms)?,
        };
        Ok(self.shared.get_or_init(|| Arc::new(event)))
    }

    /// The end of its instance at `at`, as ms
    fn end_ms(&self, span: f64, at: &Instance, zones: &Zones<'_>) -> Result<f64, ParseError> {
        if self.start.is_date {
            let (y, m, d) = end_date(at, span);
            zones.date_ms(y, m, d)
        } else {
            Ok(at.start_ms + span)
        }
    }

    /// `buildOccurrence`
    fn found(
        &self,
        span: f64,
        at: &Instance,
        key: String,
        zones: &Zones<'_>,
    ) -> Result<Found, ParseError> {
        let (start, end) = if self.start.is_date {
            let date = |(y, m, d)| When::Date(date_str(y, m, d));
            (date(at.date), date(end_date(at, span)))
        } else {
            (When::Ms(at.start_ms), When::Ms(at.start_ms + span))
        };
        Ok(Found {
            start_ms: at.start_ms,
            repeats: self.repeats,
            occurrence: CalendarOccurrence {
                key,
                start,
                end,
                // Where reading the event's details throws, it has no occurrences
                event: Arc::clone(self.shared(span, zones)?),
            },
        })
    }
}

/// The exclusive end date of an all-day instance of `span` days
fn end_date(at: &Instance, span: f64) -> (i64, i64, i64) {
    let (y, m, d) = at.date;
    #[expect(clippy::cast_possible_truncation, reason = "a day count")]
    let days = span as i64;
    civil_from_days(days_from_civil(y, m, d) + days)
}

/// An occurrence with what it's sorted by
struct Found {
    /// Its start as ms
    start_ms: f64,
    /// Whether it's one of a series ([`RawEvent::repeats`])
    repeats: bool,
    occurrence: CalendarOccurrence,
}

impl Found {
    /// The order of the result: by start, then by key
    fn order(&self, other: &Self) -> std::cmp::Ordering {
        self.start_ms
            .total_cmp(&other.start_ms)
            .then_with(|| locale_compare(&self.occurrence.key, &other.occurrence.key))
    }
}

/// The occurrences found so far: the first `max` in the result's order, and a few more
struct Kept {
    max: usize,
    found: Vec<Found>,
    /// The keys taken, and the number the next one like it gets
    used: BTreeMap<String, usize>,
    /// Whether `found[max - 1]` is the last one the result can hold: found later, what comes
    /// after it isn't kept
    full: bool,
}

impl Kept {
    /// Keeps an occurrence, its key made unique. `repeat`: its key says when it is (so nothing
    /// that's kept later needs to know the key was taken)
    fn push(&mut self, mut o: Found, repeat: bool) {
        if let Some(next) = self.used.get(&o.occurrence.key) {
            let mut n = *next;
            let mut key = format!("{}#{n}", o.occurrence.key);
            while self.used.contains_key(&key) {
                n += 1;
                key = format!("{}#{n}", o.occurrence.key);
            }
            self.used
                .insert(std::mem::replace(&mut o.occurrence.key, key), n + 1);
        }
        let last = self.max.checked_sub(1).and_then(|i| self.found.get(i));
        let late = self.full && last.is_some_and(|last| o.order(last).is_gt());
        if !(late && repeat) {
            self.used.insert(o.occurrence.key.clone(), 2);
        }
        if late {
            return;
        }
        self.found.push(o);
        if self.found.len() >= self.max.saturating_mul(2).max(1_000) {
            self.sort();
            for o in self.found.drain(self.max.min(self.found.len())..) {
                if o.repeats {
                    self.used.remove(&o.occurrence.key);
                }
            }
            self.full = self.found.len() == self.max;
        }
    }

    /// Whether nothing that starts at `start_ms` or later can be in the result any more
    fn is_past(&self, start_ms: f64) -> bool {
        let last = self.max.checked_sub(1).and_then(|i| self.found.get(i));
        self.full && last.is_some_and(|last| start_ms > last.start_ms)
    }

    fn sort(&mut self) {
        self.found.sort_by(Found::order);
    }
}

/// `isoOf`: the date, or the start as `toISOString` (which throws on an invalid time)
fn iso_of(at: &Instance, all_day: bool) -> Result<String, ParseError> {
    if all_day {
        let (y, m, d) = at.date;
        return Ok(date_str(y, m, d));
    }
    crate::repo::iso_string(at.start_ms).map_err(|_| ParseError)
}

fn instance_of(mo: &Moment<'_>, zones: &Zones<'_>) -> Result<Instance, ParseError> {
    Ok(Instance {
        date: (mo.y, mo.m, mo.d),
        start_ms: moment_ms(mo, zones)?,
    })
}

/// `matchKey`: to match an EXDATE or RECURRENCE-ID against an instance
#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord)]
enum MatchKey {
    Date(i64, i64, i64),
    /// The bits of the epoch ms (one zero, one NaN)
    Ms(u64),
}

impl MatchKey {
    fn ms(ms: f64) -> Self {
        Self::Ms(if ms.is_nan() { f64::NAN } else { ms + 0.0 }.to_bits())
    }

    fn date((y, m, d): (i64, i64, i64)) -> Self {
        Self::Date(y, m, d)
    }

    fn of(mo: &Moment<'_>, zones: &Zones<'_>) -> Result<Self, ParseError> {
        Ok(if mo.is_date {
            Self::date((mo.y, mo.m, mo.d))
        } else {
            Self::ms(moment_ms(mo, zones)?)
        })
    }

    /// The one instances are told apart by
    fn instance(at: &Instance, all_day: bool) -> Self {
        if all_day {
            Self::date(at.date)
        } else {
            Self::ms(at.start_ms)
        }
    }
}

/// `valuesOf`: every value of every `name` property, as moments (an RDATE period by its start)
fn values_of<'c>(c: &'c Component, name: &'c str) -> Result<Vec<Moment<'c>>, ParseError> {
    let mut out = Vec::new();
    for p in c.props_named(name) {
        let tzid = p.param("tzid");
        for v in p.all()? {
            if let Some(mo) = moment_of(tzid, &v) {
                out.push(mo);
            }
        }
    }
    Ok(out)
}

/// The window an event's repeats are wanted in: from (what is over by then isn't needed) and to
#[derive(Debug, Clone, Copy)]
struct Window {
    from: f64,
    to: f64,
}

/// What to do after an instance
enum Next {
    Go,
    /// Later ones of the same rule aren't needed
    EndRule,
    /// No more of the event is needed
    End,
}

/// `expand`: hands `each` the instances of one series (no overrides applied) up to the window's
/// end, until it doesn't want more; those of a rule that start before `window.from` are left out
fn expand(
    ev: &RawEvent<'_>,
    zones: &Zones<'_>,
    window: Window,
    each: &mut dyn FnMut(&Instance) -> Result<Next, ParseError>,
) -> Result<(), ParseError> {
    let to = window.to;
    let start = &ev.start;
    let all_day = start.is_date;
    let c = ev.vevent;
    let resolver = if start.utc {
        Resolver::Utc
    } else {
        zones.get(start.tzid)?
    };
    let to_instance = |w: (i64, i64, i64, i64, i64, i64)| -> Result<Instance, ParseError> {
        Ok(Instance {
            date: (w.0, w.1, w.2),
            start_ms: if all_day {
                zones.date_ms(w.0, w.1, w.2)?
            } else {
                zones.epoch(&resolver, w)?
            },
        })
    };
    let mut listed = vec![to_instance(start.wall())?];
    for mo in values_of(c, "rdate")? {
        if mo.is_date != all_day {
            continue;
        }
        let at = if mo.utc {
            Instance {
                date: (mo.y, mo.m, mo.d),
                start_ms: moment_ms(&mo, zones)?,
            }
        } else {
            to_instance(mo.wall())?
        };
        listed.push(at);
    }
    let mut rules = Vec::new();
    for p in c.props_named("rrule") {
        let Some(Value::Recur(rule)) = p.first()? else {
            continue;
        };
        // UNTIL is compared here as an instant, not as a wall-clock time
        let until_ms = match rule.until()? {
            None => f64::INFINITY,
            Some(u) if u.is_date => {
                let next = days_from_civil(u.year, u.month, u.day) + 1;
                let (y, m, d) = civil_from_days(next);
                zones.date_ms(y, m, d)? - 1.0
            }
            Some(u) if u.utc => utc_ms(u.year, u.month, u.day, u.hour, u.minute, u.second),
            Some(u) => zones.epoch(
                &resolver,
                (u.year, u.month, u.day, u.hour, u.minute, u.second),
            )?,
        };
        rules.push((rule, until_ms));
    }
    // The event can be read: a repeat that can't from here on ends it, and what came before stays
    let mut seen = BTreeSet::new();
    let mut add = |at: &Instance| -> Result<Next, ParseError> {
        if seen.insert(MatchKey::instance(at, all_day)) {
            each(at)
        } else {
            Ok(Next::Go)
        }
    };
    for at in &listed {
        if matches!(add(at)?, Next::End) {
            return Ok(());
        }
    }
    let from = Start {
        year: start.y,
        month: start.m,
        day: start.d,
        hour: start.h,
        minute: start.mi,
        second: start.s,
        is_date: all_day,
    };
    // The window as wall-clock times, wider than any zone moves them: a rule starts there, and
    // one that seldom matches stops looking there
    #[expect(
        clippy::cast_possible_truncation,
        reason = "a time value, within ±8.64e15 ms"
    )]
    let secs = |ms: f64| (ms.abs() <= 8.64e15).then(|| (ms / 1000.0).floor() as i64);
    let first = secs(window.from).map(|s| s - ZONE_SLACK);
    let bound = secs(to).map(|s| s + 2 * 86_400);
    for (rule, until_ms) in &rules {
        let mut times = rule.iter(from, bound, &zones.work);
        let skipped = first.map_or(0, |first| times.skip_before(first, MAX_ITERATIONS));
        for t in times.take(MAX_ITERATIONS.saturating_sub(skipped)) {
            if first.is_some_and(|first| t < first) {
                continue;
            }
            zones.work.spend(OCCURRENCE_WORK);
            // A time a VTIMEZONE can't place ends the series there (calendar.ts keeps what it has)
            let Ok(at) = to_instance(fields(t)) else {
                break;
            };
            if at.start_ms > *until_ms || at.start_ms >= to {
                break;
            }
            match add(&at)? {
                Next::Go => {}
                Next::EndRule => break,
                Next::End => return Ok(()),
            }
        }
    }
    Ok(())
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
    parse_within(ics, from, to, max, host, &Rc::new(Work::new(MAX_WORK)))
}

/// [`parse_calendar`], with the work its repeats and zones may take
fn parse_within(
    ics: &str,
    from: f64,
    to: f64,
    max: i64,
    host: &dyn ZoneHost,
    work: &Rc<Work>,
) -> Result<ParsedCalendar, CalendarParseError> {
    let root = parse_text(ics)?
        .filter(|r| r.name == "vcalendar")
        .ok_or(CalendarParseError("Not an iCalendar file"))?;
    let zones = Zones::new(&root, host, Rc::clone(work));

    let mut masters = Vec::new();
    let mut overrides: IndexMap<String, Vec<(RawEvent<'_>, Moment<'_>)>> = IndexMap::new();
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
            None => masters.push(RawEvent {
                repeats: vevent.has("rrule") || vevent.has("rdate"),
                ..ev
            }),
        }
    }

    // Whatever `max` leaves out: a negative one (`slice(0, -n)`) counts from the end, which needs
    // them all
    let mut kept = Kept {
        max: usize::try_from(max)
            .ok()
            .filter(|m| *m > 0)
            .unwrap_or(usize::MAX),
        found: Vec::new(),
        used: BTreeMap::new(),
        full: false,
    };
    let window = Window { from, to };
    // Overridden instances (moved, changed or cancelled) are replaced by the override
    let replaced: BTreeMap<&String, Result<BTreeSet<MatchKey>, ParseError>> = overrides
        .iter()
        .map(|(uid, list)| {
            let keys = list.iter().map(|(_, rid)| MatchKey::of(rid, &zones));
            (uid, keys.collect())
        })
        .collect();

    let mut master_uids = BTreeSet::new();
    for ev in &masters {
        master_uids.insert(&ev.uid);
        // A broken event is skipped
        let _ = series(ev, replaced.get(&ev.uid), &zones, window, max, &mut kept);
    }
    for list in overrides.values() {
        for (ev, rid) in list {
            // An override that cancels an occurrence only hides the original
            if ev.vevent.string("status").to_uppercase() == "CANCELLED"
                && master_uids.contains(&ev.uid)
            {
                continue;
            }
            let one = || -> Result<Option<Found>, ParseError> {
                let at = instance_of(&ev.start, &zones)?;
                let origin = instance_of(rid, &zones)?;
                let span = span_of(ev, &zones)?;
                if !in_window(ev, span, &at, &zones, window)? {
                    return Ok(None);
                }
                let key = format!("{}/{}", ev.uid, iso_of(&origin, rid.is_date)?);
                ev.found(span, &at, key, &zones).map(Some)
            };
            if let Ok(Some(o)) = one() {
                kept.push(o, false);
            }
        }
    }

    kept.sort();
    let mut found = kept.found;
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
        occurrences: found.into_iter().map(|o| o.occurrence).collect(),
    })
}

/// Whether an event's instance overlaps the window
fn in_window(
    ev: &RawEvent<'_>,
    span: f64,
    at: &Instance,
    zones: &Zones<'_>,
    Window { from, to }: Window,
) -> Result<bool, ParseError> {
    let start = at.start_ms;
    Ok(!(start >= to || (start < from && ev.end_ms(span, at, zones)? <= from)))
}

/// Keeps a master event's occurrences in the window, its overrides' originals (`replaced`) and
/// EXDATEs left out
fn series(
    ev: &RawEvent<'_>,
    replaced: Option<&Result<BTreeSet<MatchKey>, ParseError>>,
    zones: &Zones<'_>,
    window: Window,
    max: i64,
    kept: &mut Kept,
) -> Result<(), ParseError> {
    let span = span_of(ev, zones)?;
    let all_day = ev.start.is_date;
    let has_series = ev.repeats || replaced.is_some();
    let mut excluded = BTreeSet::new();
    for mo in values_of(ev.vevent, "exdate")? {
        excluded.insert(MatchKey::of(&mo, zones)?);
    }
    let replaced = match replaced {
        Some(Ok(keys)) => Some(keys),
        Some(Err(_)) => return Err(ParseError),
        None => None,
    };
    let left_out = |key| excluded.contains(&key) || replaced.is_some_and(|r| r.contains(&key));
    let mut count = 0_i64;
    // What starts this long before the window is over by then
    let early = Window {
        from: window.from - if all_day { span * DAY_MS } else { span },
        ..window
    };
    let set_back = zones.set_back(&ev.start)?;
    expand(ev, zones, early, &mut |at| {
        if left_out(MatchKey::date(at.date)) || (!all_day && left_out(MatchKey::ms(at.start_ms))) {
            return Ok(Next::Go);
        }
        if !in_window(ev, span, at, zones, window)? {
            return Ok(Next::Go);
        }
        if has_series && kept.is_past(at.start_ms - set_back) {
            return Ok(Next::EndRule);
        }
        // (One that comes after a full result is only counted: its key says when it is, so none
        // that's kept needs to know it was taken)
        if !(has_series && kept.is_past(at.start_ms)) {
            let key = if has_series {
                format!("{}/{}", ev.uid, iso_of(at, all_day)?)
            } else {
                ev.uid.clone()
            };
            kept.push(ev.found(span, at, key, zones)?, has_series);
        }
        count += 1;
        Ok(if count < max { Next::Go } else { Next::End })
    })
}

/// `a.localeCompare(b)` for keys, near enough (the kernel has no collator): as ICU's root order,
/// punctuation and symbols before digits before letters, case-insensitive first, then lower
/// case before upper case
fn locale_compare(a: &str, b: &str) -> std::cmp::Ordering {
    fn key(s: &str) -> impl Iterator<Item = (u8, char)> + '_ {
        s.chars().flat_map(char::to_lowercase).map(|c| {
            let class = if c.is_alphabetic() {
                2
            } else if c.is_numeric() {
                1
            } else {
                0
            };
            (class, c)
        })
    }
    key(a).cmp(key(b)).then_with(|| b.cmp(a))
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
    hash_of(&content)
}

/// BLAKE2b-128 as hex.
pub(crate) fn hash_of(text: &str) -> String {
    let hash = crate::sodium::generichash16(&[text.as_bytes()], None).unwrap_or([0; 16]);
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
