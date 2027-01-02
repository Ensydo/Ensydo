//! External calendars' events (`apps/web` `workspace/calendars.svelte.ts` and `calendars.ts`):
//! when each calendar is fetched, what's kept of it on the device, its occurrences, and the
//! events Today and Upcoming show (the Schedule).
//!
//! - **The shell only fetches.** The core asks [`CalendarOp::Fetch`] with the link (`webcal://`
//!   already `https://`; any other scheme fails as `invalid_url` without asking) and the kept
//!   copy's validators; the shell carries it out as `calendar-fetch.ts` `fetchCalendarWith`
//!   does (10 MB, 20 s, 5 redirects, the headers, `user:pass@` as Basic auth) and answers
//!   [`Answer::Fetched`], [`Answer::FetchFailed`] or, offline, [`Answer::Failed`].
//! - **The core decides when.** A shown calendar is due with nothing kept for its link, 1–2 h
//!   after it was last fetched or found unchanged ([`refresh_after`]), or after a failure
//!   [`retry_after`]. Offline isn't kept as an error: tried again a minute later. It tells
//!   [`CalendarOp::WakeAt`] when the next one is due: the shell sends `tick` then.
//! - **Kept on the device**, sealed, never synced ([`StorageOp::Calendars`] and the writes
//!   after it): read once the records name a calendar, so an offline start shows its events.
//!   An unchanged file (a 304, the same body or the same `calendarContentHash`) only has its
//!   time and validators written ([`StorageOp::TouchCalendar`]).
//! - **Parsed once per file, day and zone**, in the core's step, over local midnight 30 days
//!   back to 400 ahead; screens read what's kept, never parse.

use std::cmp::Ordering;
use std::collections::{BTreeMap, BTreeSet};
use std::sync::{Arc, OnceLock};

use ensydo_kernel::calendar::{CalendarOccurrence, When, ZoneHost, content_hash, parse_calendar};
use ensydo_kernel::dates::add_days;
use ensydo_kernel::event_reminders::{
    ALL_DAY_AT, EVENT_NOTIFY, EventOccurrence, MAX_EVENT_REMINDERS, MAX_TEXT, NotifySetting,
    NotifyingCalendar, Occurrence, event_notify_of, event_reminders,
};
use ensydo_kernel::js::{cmp_num, cmp_utf16, truthy};
use ensydo_kernel::matching::Word;
use ensydo_kernel::merge::Obj;
use ensydo_kernel::order::order_between;
use ensydo_kernel::quickadd::Zone as JsZone;
use ensydo_kernel::view::ViewData;
use ensydo_kernel::zone::Zone as _;
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use url::Url;

use super::Cx;
use super::calendar_event::{EventTime, minutes};
use super::colors::PALETTE;
use super::row::days_between;
use super::search_events::{self, EventHit, MOST_EVENTS, Shown};
use super::zone::Tz;
use crate::ago::{Ago, ago_ms};
use crate::boundary::{Answer, CachedCalendar, Effect, StorageOp};
use crate::feature::{Effects, WrongAnswer};

const MINUTE: i64 = 60_000;
const HOUR: i64 = 60 * MINUTE;
/// `REFRESH_MS`: a calendar is fetched again after an hour, plus up to an hour of jitter.
const REFRESH_MS: i64 = HOUR;
/// `RETRY_MS`: after a failure.
const RETRY_MS: i64 = 15 * MINUTE;
/// `BACKOFF_MS`: after the host refused (429, 403).
const BACKOFF_MS: i64 = 6 * HOUR;
/// Offline (no answer): tried again then (the web's next minute tick).
const OFFLINE_MS: i64 = MINUTE;
/// `PAST_DAYS`, `FUTURE_DAYS`: occurrences are kept from 30 days back to 400 ahead.
const PAST_DAYS: f64 = 30.0;
const FUTURE_DAYS: f64 = 400.0;
/// `parseCalendar`'s default.
const MAX_OCCURRENCES: i64 = 5000;

/// What the calendars ask of the shell.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(tag = "op", rename_all = "camelCase", rename_all_fields = "camelCase")]
pub enum CalendarOp {
    /// Fetch a calendar's file (`fetchCalendarWith`). Answer: [`Answer::Fetched`],
    /// [`Answer::FetchFailed`], or [`Answer::Failed`] when offline.
    Fetch {
        /// The calendar's id (for the shell's logs and locks).
        id: String,
        /// The link, `https://` or `http://`, maybe with `user:pass@`.
        url: String,
        /// Send as `If-None-Match`.
        etag: Option<String>,
        /// Send as `If-Modified-Since`.
        last_modified: Option<String>,
    },
    /// A notification: send `tick` at `at` (ms), when the next calendar is due; `None`: none is.
    WakeAt {
        /// When.
        at: Option<i64>,
    },
}

/// `refreshAfter`: how long after `at` a calendar is due again, 1–2 h, the same for the same
/// check (FNV-1a of `${id}:${at}`: per code point, its first UTF-16 unit, as `for (const ch of
/// …) ch.charCodeAt(0)` reads it).
#[must_use]
pub fn refresh_after(id: &str, at: i64) -> i64 {
    let mut h: u32 = 2_166_136_261;
    for ch in format!("{id}:{at}").chars() {
        let mut units = [0u16; 2];
        let unit = ch
            .encode_utf16(&mut units)
            .first()
            .copied()
            .unwrap_or_default();
        h = (h ^ u32::from(unit)).wrapping_mul(16_777_619);
    }
    REFRESH_MS + i64::from(h % 1000) * (HOUR / 1000)
}

/// `retryAfter`: how long after a failure (its code) a calendar is tried again.
#[must_use]
pub fn retry_after(error: &str) -> i64 {
    if error == "upstream:429" || error == "upstream:403" {
        BACKOFF_MS
    } else {
        RETRY_MS
    }
}

/// `calendarLink` as far as the core goes: the link as the user pasted it, `webcal(s)://`
/// meaning `https://`, and only `http(s)://` with a host. `None`: `invalid_url`. (The shell's
/// URL parser reads the rest; a link it can't read fails there with the same code.)
#[must_use]
pub fn calendar_link(raw: &str) -> Option<String> {
    let t = raw.trim();
    let scheme_end = t.find("://")?;
    let scheme = t.get(..scheme_end)?.to_ascii_lowercase();
    let rest = t.get(scheme_end + 3..)?;
    let url = match scheme.as_str() {
        "webcal" | "webcals" => format!("https://{rest}"),
        "http" | "https" => t.to_owned(),
        _ => return None,
    };
    let authority = rest.split(['/', '?', '#']).next().unwrap_or_default();
    let host = authority.rsplit('@').next().unwrap_or_default();
    let host = host.split(':').next().unwrap_or_default();
    (!host.is_empty() && !host.contains(char::is_whitespace)).then_some(url)
}

/// A failed fetch as one code: `upstream:404` (`errorCode`).
fn error_code(error: &str, upstream_status: Option<u16>) -> String {
    match upstream_status {
        Some(status) if error == "upstream" && status != 0 => format!("upstream:{status}"),
        _ => error.to_owned(),
    }
}

/// `s` without the ASCII prefix `p` in any case (`/^p/i`).
fn strip_prefix_ci<'a>(s: &'a str, p: &str) -> Option<&'a str> {
    s.get(..p.len())
        .filter(|head| head.eq_ignore_ascii_case(p))
        .and_then(|_| s.get(p.len()..))
}

/// `normalizeCalendarUrl` (`apps/web/src/lib/calendars.ts`): a pasted link as it's stored,
/// `webcal(s)://` as `https://` and the rest as `new URL(…).href` writes it; `None` when it isn't
/// an `http(s)` link. Fixtures: `calendars.fixture.json` `links` (`stored`).
#[must_use]
pub fn normalize_calendar_url(raw: &str) -> Option<String> {
    let t = raw.trim();
    let rest = strip_prefix_ci(t, "webcals://").or_else(|| strip_prefix_ci(t, "webcal://"));
    let link = rest.map_or_else(|| t.to_owned(), |rest| format!("https://{rest}"));
    let url = Url::parse(&link).ok()?;
    matches!(url.scheme(), "http" | "https").then(|| url.into())
}

/// `shortCalendarUrl` (`apps/web/src/lib/calendars.ts`): a calendar's link, short: its host, then
/// `/…/` and its last part (`calendar.google.com/…/basic.ics`), so a secret in its path or a
/// password in it isn't shown. Fixtures: `calendars.fixture.json` `links` (`short`).
#[must_use]
pub fn short_calendar_url(url: &str) -> String {
    let Ok(u) = Url::parse(url) else {
        return url.to_owned();
    };
    let host = match (u.host_str(), u.port()) {
        (Some(host), Some(port)) => format!("{host}:{port}"),
        (Some(host), None) => host.to_owned(),
        (None, _) => String::new(),
    };
    let parts: Vec<&str> = u.path().split('/').filter(|p| !p.is_empty()).collect();
    match parts.as_slice() {
        [] => host,
        [one] => format!("{host}/{one}"),
        [.., last] => format!("{host}/\u{2026}/{last}"),
    }
}

/// A calendar record as the view has it.
#[derive(Debug, Clone, PartialEq)]
struct Cal {
    id: String,
    name: String,
    color: String,
    url: String,
    hidden: bool,
    in_today: bool,
    order: Option<String>,
    notify: &'static str,
    notify_all_day: bool,
}

fn calendars_of(view: &ViewData) -> Vec<Cal> {
    let text = |o: &serde_json::Map<String, Value>, k: &str| {
        o.get(k)
            .and_then(Value::as_str)
            .unwrap_or_default()
            .to_owned()
    };
    view.calendars
        .iter()
        .map(|o| Cal {
            id: text(o, "id"),
            name: text(o, "name"),
            color: text(o, "color"),
            url: o
                .get("source")
                .and_then(|s| s.get("url"))
                .and_then(Value::as_str)
                .unwrap_or_default()
                .to_owned(),
            hidden: truthy(o.get("hidden")),
            in_today: truthy(o.get("inToday")),
            order: o.get("order").and_then(Value::as_str).map(str::to_owned),
            notify: event_notify_of(o.get("notify").and_then(Value::as_str)),
            // `notifyAllDay` defaults to on (`FIELD_DEFAULTS.calendar`)
            notify_all_day: o.get("notifyAllDay").and_then(Value::as_bool) != Some(false),
        })
        .collect()
}

/// A kept file, in memory.
#[derive(Debug, Clone, PartialEq)]
struct Entry {
    url: String,
    body: Option<Arc<str>>,
    hash: Option<String>,
    etag: Option<String>,
    last_modified: Option<String>,
    fetched_at: i64,
    checked_at: i64,
    error: Option<String>,
}

impl Entry {
    /// Nothing kept yet for `url`.
    fn empty(url: &str) -> Self {
        Self {
            url: url.to_owned(),
            body: None,
            hash: None,
            etag: None,
            last_modified: None,
            fetched_at: 0,
            checked_at: 0,
            error: None,
        }
    }

    fn from_cached(c: CachedCalendar) -> (String, Self) {
        let body = (!c.body.is_empty()).then(|| Arc::from(String::from_utf8_lossy(&c.body)));
        (
            c.id,
            Self {
                url: c.url,
                body,
                hash: c.hash,
                etag: c.etag,
                last_modified: c.last_modified,
                fetched_at: c.fetched_at,
                checked_at: c.checked_at,
                error: c.error,
            },
        )
    }

    fn to_cached(&self, id: &str) -> CachedCalendar {
        CachedCalendar {
            id: id.to_owned(),
            url: self.url.clone(),
            body: self
                .body
                .as_deref()
                .map(|b| b.as_bytes().to_vec())
                .unwrap_or_default(),
            hash: self.hash.clone(),
            etag: self.etag.clone(),
            last_modified: self.last_modified.clone(),
            fetched_at: self.fetched_at,
            checked_at: self.checked_at,
            error: self.error.clone(),
        }
    }

    /// `lastChecked`: when it was last fetched or found unchanged.
    fn seen(&self) -> i64 {
        self.fetched_at.max(self.checked_at)
    }
}

/// `unchanged`: the fetch found what's kept, a good copy with the same content. A forced fetch
/// stores and reads it again all the same.
fn unchanged(entry: &Entry, next: &Entry, force: bool) -> bool {
    let Some(body) = entry.body.as_deref() else {
        return false;
    };
    if force || entry.error.is_some() || next.error.is_some() {
        return false;
    }
    next.body.as_deref() == Some(body) || (entry.hash.is_some() && next.hash == entry.hash)
}

/// A file's occurrences, for the day and zone they were worked out in.
#[derive(Debug, Clone)]
struct Parsed {
    body: Arc<str>,
    day: String,
    zone: String,
    name: Option<String>,
    occurrences: Vec<CalendarOccurrence>,
    /// Their texts folded for search, at the first search after the parse.
    search: OnceLock<search_events::Index>,
}

/// Whether the kept files have been read.
#[derive(Debug, Default, Clone, Copy, PartialEq, Eq)]
enum Cache {
    #[default]
    Unread,
    Reading,
    Read,
}

/// The calendars' state, in the screens' (`Calendars` on the web).
#[derive(Debug, Default)]
pub struct Calendars {
    cache: Cache,
    entries: BTreeMap<String, Entry>,
    parsed: BTreeMap<String, Parsed>,
    /// Fetching now.
    running: BTreeSet<String>,
    /// Offline: not tried again before.
    held: BTreeMap<String, i64>,
    /// To fetch now whether due or not (Refresh).
    forced: BTreeSet<String>,
    /// The last `WakeAt` told.
    pub(super) wake_at: Option<i64>,
    /// The link tried last before it's added or saved, and how that went.
    check: Option<CalendarCheck>,
    /// Counts the tries: the answer to an earlier one (or one forgotten) is dropped.
    tries: u64,
    /// A tried link that worked, for the calendar feature to write ([`take_write`]).
    write: Option<CalendarWrite>,
}

/// What a calendar's fetch waits for (in [`super::Waiting`]).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Fetching {
    /// The calendar's id.
    pub id: String,
    /// Its link when asked (the record's).
    pub url: String,
    /// Forced (Refresh): the whole file again.
    pub force: bool,
}

/// What a link is tried for (`tryCalendar`, then `createCalendar` or `updateCalendar`).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(
    tag = "then",
    rename_all = "camelCase",
    rename_all_fields = "camelCase"
)]
pub enum Then {
    /// A new calendar (Settings' Add calendar).
    Add {
        /// Its name as typed; empty: the feed's own (`X-WR-CALNAME`), else the link's host.
        #[serde(default)]
        name: String,
        /// Its colour (a palette name or `hue:…`).
        color: String,
    },
    /// A calendar's new link (Change link).
    Link {
        /// The calendar's id.
        id: String,
    },
}

/// What a tried link waits for (in [`super::Waiting`]).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Trying {
    /// Which try ([`Calendars`]' count).
    pub n: u64,
    /// The link as it's stored.
    pub url: String,
    /// What it's for.
    pub then: Then,
}

/// A link tried before it's added or saved (`tryCalendar`), as Settings' form shows it.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CalendarCheck {
    /// The calendar whose link it is ([`Then::Link`]); `None`: a new calendar.
    pub id: Option<String>,
    /// Being fetched now ("Checking…").
    pub checking: bool,
    /// Why it can't be used: an error code as [`CalendarStatus::error`]'s, plus `invalid_url`
    /// and `offline` (`calendarError` words them).
    pub error: Option<String>,
    /// It worked and is written: the form closes.
    pub done: bool,
}

/// A tried link's write, which the calendar feature carries out.
#[derive(Debug, Clone, PartialEq)]
pub enum CalendarWrite {
    /// `createCalendar`'s values.
    Create(Obj),
    /// `updateCalendar(id, changes)`.
    Update {
        /// The calendar's id.
        id: String,
        /// Its new fields.
        changes: Obj,
    },
}

/// The shell's zones for `parse_calendar`: the user's for local times, jiff's database for a
/// feed's TZIDs.
struct Host<'a>(&'a Tz);

impl ZoneHost for Host<'_> {
    fn named(&self, name: &str) -> Option<JsZone> {
        Tz::get(name).map(JsZone::new)
    }
    fn local(&self) -> JsZone {
        JsZone::new(self.0.clone())
    }
}

#[expect(
    clippy::cast_possible_truncation,
    reason = "ms, < 2^53; NaN reads as 0"
)]
const fn ms_i(ms: f64) -> i64 {
    ms as i64
}

fn now_of(cx: &Cx) -> i64 {
    ms_i(cx.now)
}

impl Calendars {
    /// The file's occurrences for today's window; parsed again only when the file, the day or
    /// the zone changed. Returns whether they changed, `Err` when it isn't a calendar.
    fn parse(&mut self, id: &str, body: &Arc<str>, cx: &Cx) -> Result<bool, ()> {
        if let Some(p) = self.parsed.get(id)
            && Arc::ptr_eq(&p.body, body)
            && p.day == cx.today
            && p.zone == cx.tz.name()
        {
            return Ok(false);
        }
        let from = cx.tz.local_ms(&add_days(&cx.today, -PAST_DAYS), "00:00");
        let to = cx.tz.local_ms(&add_days(&cx.today, FUTURE_DAYS), "00:00");
        let parsed =
            parse_calendar(body, from, to, MAX_OCCURRENCES, &Host(&cx.tz)).map_err(|_| ())?;
        self.parsed.insert(
            id.to_owned(),
            Parsed {
                body: Arc::clone(body),
                day: cx.today.clone(),
                zone: cx.tz.name().to_owned(),
                name: parsed.name,
                occurrences: parsed.occurrences,
                search: OnceLock::new(),
            },
        );
        Ok(true)
    }

    /// The kept file for `c`'s link.
    fn entry(&self, c: &Cal) -> Option<&Entry> {
        self.entries.get(&c.id).filter(|e| e.url == c.url)
    }

    /// When `c` is due (ms), `None` while it's fetched.
    fn due_at(&self, c: &Cal) -> Option<i64> {
        if self.running.contains(&c.id) {
            return None;
        }
        if self.forced.contains(&c.id) {
            return Some(i64::MIN);
        }
        let held = self.held.get(&c.id).copied().unwrap_or(i64::MIN);
        let Some(entry) = self.entry(c) else {
            return Some(held);
        };
        let seen = entry.seen();
        let wait = entry
            .error
            .as_deref()
            .map_or_else(|| refresh_after(&c.id, seen), retry_after);
        // `now - seen > wait`: due the ms after
        Some(held.max(seen.saturating_add(wait).saturating_add(1)))
    }
}

/// Keeps the calendars in step with the records and the clock: reads the kept files once the
/// records name a calendar, forgets those of calendars that are gone, works out the shown ones'
/// occurrences and fetches what's due. Returns whether what the screens show changed.
pub(super) fn step(s: &mut Calendars, view: &ViewData, cx: &Cx, fx: &mut Effects<'_>) -> bool {
    let cals = calendars_of(view);
    match s.cache {
        Cache::Unread if cals.is_empty() => return false,
        Cache::Unread => {
            s.cache = Cache::Reading;
            fx.ask(
                Effect::Storage(StorageOp::Calendars),
                crate::Waiting::Screens(super::Waiting::CalendarCache),
            );
            return false;
        }
        Cache::Reading => return false,
        Cache::Read => {}
    }
    let mut changed = false;
    let ids: BTreeSet<&str> = cals.iter().map(|c| c.id.as_str()).collect();
    let gone: Vec<String> = s
        .entries
        .keys()
        .chain(s.parsed.keys())
        .filter(|id| !ids.contains(id.as_str()))
        .cloned()
        .collect::<BTreeSet<_>>()
        .into_iter()
        .collect();
    if !gone.is_empty() {
        let kept: Vec<String> = gone
            .iter()
            .filter(|id| s.entries.contains_key(*id))
            .cloned()
            .collect();
        for id in &gone {
            s.entries.remove(id);
            s.parsed.remove(id);
            s.held.remove(id);
        }
        changed = true;
        if !kept.is_empty() {
            fx.ask(
                Effect::Storage(StorageOp::RemoveCalendars { ids: kept }),
                crate::Waiting::Screens(super::Waiting::CalendarWrite),
            );
        }
    }
    s.forced.retain(|id| ids.contains(id.as_str()));
    let shown: Vec<&Cal> = cals.iter().filter(|c| !c.hidden).collect();
    // What's kept shows at once (a cold start offline too); nothing from another link.
    for c in &shown {
        match s.entry(c).and_then(|e| e.body.clone()) {
            Some(body) => changed |= s.parse(&c.id, &body, cx).unwrap_or(false),
            None => changed |= s.parsed.remove(&c.id).is_some(),
        }
    }
    let now = now_of(cx);
    for c in &shown {
        if s.due_at(c).is_some_and(|at| at <= now) {
            let force = s.forced.remove(&c.id);
            s.held.remove(&c.id);
            fetch(s, c, force, cx, fx);
            changed = true;
        }
    }
    // Refresh asked for a hidden calendar: nothing to fetch.
    s.forced.clear();
    let next = shown.iter().filter_map(|c| s.due_at(c)).min();
    if next != s.wake_at {
        s.wake_at = next;
        fx.tell(Effect::Calendar(CalendarOp::WakeAt { at: next }));
    }
    changed
}

/// Fetches `c` (or fails it at once when its link isn't one).
fn fetch(s: &mut Calendars, c: &Cal, force: bool, cx: &Cx, fx: &mut Effects<'_>) {
    let Some(url) = calendar_link(&c.url) else {
        let failed = Answer::FetchFailed {
            error: "invalid_url".into(),
            upstream_status: None,
        };
        apply(s, &c.id, &c.url, force, failed, cx, fx);
        return;
    };
    // Forced: the whole file again, not "unchanged since"
    let validators = s
        .entry(c)
        .filter(|e| e.body.is_some() && !force)
        .map(|e| (e.etag.clone(), e.last_modified.clone()));
    let (etag, last_modified) = validators.unwrap_or_default();
    s.running.insert(c.id.clone());
    fx.ask(
        Effect::Calendar(CalendarOp::Fetch {
            id: c.id.clone(),
            url,
            etag,
            last_modified,
        }),
        crate::Waiting::Screens(super::Waiting::CalendarFetch(Fetching {
            id: c.id.clone(),
            url: c.url.clone(),
            force,
        })),
    );
}

/// `fetchDue` after the answer: keeps what came, or only the time when it's unchanged.
fn apply(
    s: &mut Calendars,
    id: &str,
    url: &str,
    force: bool,
    answer: Answer,
    cx: &Cx,
    fx: &mut Effects<'_>,
) {
    let now = now_of(cx);
    let entry = s.entries.get(id).filter(|e| e.url == url).cloned();
    let kept = entry.clone().filter(|e| e.body.is_some());
    let mut next = match (answer, kept) {
        (
            Answer::FetchFailed {
                error,
                upstream_status,
            },
            _,
        ) => Entry {
            fetched_at: now,
            error: Some(error_code(&error, upstream_status)),
            ..entry.clone().unwrap_or_else(|| Entry::empty(url))
        },
        (Answer::Fetched { status: 304, .. }, Some(kept)) => Entry {
            fetched_at: now,
            error: None,
            ..kept
        },
        (
            Answer::Fetched {
                etag,
                last_modified,
                body,
                ..
            },
            _,
        ) => {
            let body = String::from_utf8_lossy(&body).into_owned();
            Entry {
                url: url.to_owned(),
                hash: Some(content_hash(&body)),
                body: Some(Arc::from(body)),
                etag,
                last_modified,
                fetched_at: now,
                checked_at: 0,
                error: None,
            }
        }
        _ => return,
    };
    // Unchanged (a 304, or the same content: Google and iCloud don't answer 304): not parsed or
    // stored again; only the time and new validators are kept.
    if let Some(mut entry) = entry
        && unchanged(&entry, &next, force)
    {
        entry.checked_at = now;
        entry.etag = next.etag;
        entry.last_modified = next.last_modified;
        fx.ask(
            Effect::Storage(StorageOp::TouchCalendar {
                id: id.to_owned(),
                checked_at: now,
                etag: entry.etag.clone(),
                last_modified: entry.last_modified.clone(),
            }),
            crate::Waiting::Screens(super::Waiting::CalendarWrite),
        );
        s.entries.insert(id.to_owned(), entry);
        return;
    }
    if next.error.is_none()
        && let Some(body) = next.body.clone()
        && s.parse(id, &body, cx).is_err()
    {
        next.body = s
            .entries
            .get(id)
            .filter(|e| e.url == url)
            .and_then(|e| e.body.clone());
        next.error = Some("not_calendar".into());
    }
    fx.ask(
        Effect::Storage(StorageOp::PutCalendar {
            calendar: Box::new(next.to_cached(id)),
        }),
        crate::Waiting::Screens(super::Waiting::CalendarWrite),
    );
    s.entries.insert(id.to_owned(), next);
}

/// The kept files, read: shown at once, then what's due is fetched.
pub(super) fn cache_read(
    s: &mut Calendars,
    answer: Answer,
    view: &ViewData,
    cx: Option<&Cx>,
    fx: &mut Effects<'_>,
) -> Result<bool, WrongAnswer> {
    match answer {
        Answer::Calendars { calendars } => {
            s.entries = calendars.into_iter().map(Entry::from_cached).collect();
        }
        // Unreadable: fetched again.
        Answer::Failed { .. } => s.entries.clear(),
        _ => {
            // Asked again at the next step rather than waiting for good.
            s.cache = Cache::Unread;
            return Err(WrongAnswer);
        }
    }
    s.cache = Cache::Read;
    Ok(cx.is_some_and(|cx| step(s, view, cx, fx)))
}

/// Reads the calendar files kept on the device ahead of the records, when they weren't read
/// yet: a cold start that shows kept screens then works its first Today out with their events,
/// rather than replacing the kept one with one without them until the files are read.
pub(super) fn read_ahead(s: &mut Calendars, fx: &mut Effects<'_>) {
    if matches!(s.cache, Cache::Unread) {
        s.cache = Cache::Reading;
        fx.ask(
            Effect::Storage(StorageOp::Calendars),
            crate::Waiting::Screens(super::Waiting::CalendarCache),
        );
    }
}

/// A fetch's answer. Kept when the calendar still has that link (it may be gone, or changed).
pub(super) fn fetched(
    s: &mut Calendars,
    w: &Fetching,
    answer: Answer,
    view: &ViewData,
    cx: Option<&Cx>,
    fx: &mut Effects<'_>,
) -> Result<bool, WrongAnswer> {
    // No longer on its way, whatever came back: fetched again when due.
    s.running.remove(&w.id);
    if !matches!(
        answer,
        Answer::Fetched { .. } | Answer::FetchFailed { .. } | Answer::Failed { .. }
    ) {
        return Err(WrongAnswer);
    }
    let Some(cx) = cx else { return Ok(true) };
    let still = calendars_of(view)
        .into_iter()
        .any(|c| c.id == w.id && c.url == w.url && !c.hidden);
    if still {
        if matches!(answer, Answer::Failed { .. }) {
            // Offline or the shell couldn't: not kept as an error; tried again soon.
            s.held
                .insert(w.id.clone(), now_of(cx).saturating_add(OFFLINE_MS));
        } else {
            apply(s, &w.id, &w.url, w.force, answer, cx, fx);
        }
    }
    step(s, view, cx, fx);
    Ok(true)
}

/// Refresh: fetches one calendar (`reload`) or every shown one (`reloadAll`) now, not waiting
/// for its time, and a file that looks unchanged is read again too.
pub(super) fn refresh(s: &mut Calendars, id: Option<&str>, view: &ViewData) {
    let cals = calendars_of(view);
    for c in cals.iter().filter(|c| !c.hidden) {
        if id.is_none_or(|id| id == c.id) && !s.running.contains(&c.id) {
            s.forced.insert(c.id.clone());
        }
    }
}

/// `tryCalendar`: fetches `raw` (as it's stored) once before it's added or saved; the answer
/// comes to [`tried`]. A link that isn't one fails at once; a calendar's own link again is done.
pub(super) fn try_link(
    s: &mut Calendars,
    raw: &str,
    then: Then,
    view: &ViewData,
    fx: &mut Effects<'_>,
) {
    s.tries = s.tries.saturating_add(1);
    s.write = None;
    let id = match &then {
        Then::Link { id } => Some(id.clone()),
        Then::Add { .. } => None,
    };
    let check = |checking, error: Option<&str>, done| CalendarCheck {
        id: id.clone(),
        checking,
        error: error.map(str::to_owned),
        done,
    };
    let Some(url) = normalize_calendar_url(raw) else {
        s.check = Some(check(false, Some("invalid_url"), false));
        return;
    };
    if let Some(id) = &id
        && calendars_of(view)
            .iter()
            .any(|c| c.id == *id && c.url == url)
    {
        s.check = Some(check(false, None, true));
        return;
    }
    s.check = Some(check(true, None, false));
    fx.ask(
        Effect::Calendar(CalendarOp::Fetch {
            id: id.clone().unwrap_or_default(),
            url: url.clone(),
            etag: None,
            last_modified: None,
        }),
        crate::Waiting::Screens(super::Waiting::CalendarTry(Trying {
            n: s.tries,
            url,
            then,
        })),
    );
}

/// A tried link's answer: an error for the form, or the write ([`take_write`]) with the name
/// the web gives a new calendar (`name.trim() || res.name?.trim() || hostname`), the next order
/// and `viaServer: false` (this app fetches it, as the web's `fetchesDirectly`). Returns whether
/// the form's check changed.
pub(super) fn tried(
    s: &mut Calendars,
    w: &Trying,
    answer: Answer,
    view: &ViewData,
    cx: Option<&Cx>,
) -> Result<bool, WrongAnswer> {
    let error = match answer {
        Answer::FetchFailed {
            error,
            upstream_status,
        } => Some(error_code(&error, upstream_status)),
        // No answer from the network (`NetworkError` on the web); anything else went wrong in
        // the shell, which the web rethrows: a generic code ("Couldn't fetch the calendar.").
        Answer::Failed { message } if message == "offline" => Some("offline".to_owned()),
        Answer::Failed { .. } => Some("other".to_owned()),
        Answer::Fetched { body, .. } => {
            let body = String::from_utf8_lossy(&body);
            // No day and zone yet: nothing to parse it against, so it isn't taken.
            match cx.map_or(Err(()), |cx| parse_file(&body, cx)) {
                Err(()) => Some("not_calendar".to_owned()),
                Ok(name) => {
                    if w.n == s.tries {
                        s.write = Some(write_of(w, name, view));
                    }
                    None
                }
            }
        }
        _ => return Err(WrongAnswer),
    };
    // A later try, or the form closed: dropped.
    if w.n != s.tries {
        return Ok(false);
    }
    let id = match &w.then {
        Then::Link { id } => Some(id.clone()),
        Then::Add { .. } => None,
    };
    s.check = Some(CalendarCheck {
        id,
        checking: false,
        done: error.is_none(),
        error,
    });
    Ok(true)
}

/// The feed's own name, `Err` when it isn't a calendar (`parseCalendar` over today's window).
fn parse_file(body: &str, cx: &Cx) -> Result<Option<String>, ()> {
    let from = cx.tz.local_ms(&add_days(&cx.today, -PAST_DAYS), "00:00");
    let to = cx.tz.local_ms(&add_days(&cx.today, FUTURE_DAYS), "00:00");
    parse_calendar(body, from, to, MAX_OCCURRENCES, &Host(&cx.tz))
        .map(|p| p.name)
        .map_err(|_| ())
}

/// What a tried link that worked writes.
fn write_of(w: &Trying, feed_name: Option<String>, view: &ViewData) -> CalendarWrite {
    let source = json!({ "kind": "ics", "url": w.url });
    match &w.then {
        Then::Add { name, color } => {
            let host = Url::parse(&w.url)
                .ok()
                .and_then(|u| u.host_str().map(str::to_owned))
                .unwrap_or_default();
            let feed = feed_name
                .map(|n| n.trim().to_owned())
                .filter(|n| !n.is_empty());
            let name = Some(name.trim().to_owned())
                .filter(|n| !n.is_empty())
                .or(feed)
                .unwrap_or(host);
            let last = calendars_of(view).into_iter().last().and_then(|c| c.order);
            let order = order_between(last.as_deref(), None)
                .or_else(|_| order_between(None, None))
                .unwrap_or_default();
            let mut values = Obj::new();
            values.insert("name".into(), json!(name));
            values.insert("color".into(), json!(color));
            values.insert("source".into(), source);
            // Fetched by this app, never through the server (T4DvURTL)
            values.insert("viaServer".into(), json!(false));
            values.insert("order".into(), json!(order));
            CalendarWrite::Create(values)
        }
        Then::Link { id } => {
            let mut changes = Obj::new();
            changes.insert("source".into(), source);
            changes.insert("viaServer".into(), json!(false));
            CalendarWrite::Update {
                id: id.clone(),
                changes,
            }
        }
    }
}

/// The form closed: its check is forgotten, and an answer still on its way dropped.
pub(super) fn forget_check(s: &mut Calendars) -> bool {
    s.tries = s.tries.saturating_add(1);
    s.write = None;
    s.check.take().is_some()
}

/// The write a tried link left, once.
pub(super) fn take_write(s: &mut Calendars) -> Option<CalendarWrite> {
    s.write.take()
}

// ---- What the screens show ----

/// An event as a day of the Schedule shows it (Today's, or one of Upcoming's): facts, which the
/// shell words.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct EventRow {
    /// `${calendar id}/${occurrence key}`: unique across calendars.
    pub key: String,
    /// The calendar's id.
    pub calendar_id: String,
    /// SUMMARY, '' if none (the shell shows "Untitled").
    pub title: String,
    /// The calendar's colour (a palette name).
    pub color: String,
    /// Marked free (TRANSP:TRANSPARENT): drawn lighter.
    pub free: bool,
    /// A video call's link.
    pub join_url: Option<String>,
    /// An all-day event.
    pub all_day: bool,
    /// When it starts (ms; an all-day one at local midnight).
    pub start_ms: i64,
    /// When it ends, exclusive (ms; an all-day one at local midnight).
    pub end_ms: i64,
    /// An all-day event's first and last date (`YYYY-MM-DD`).
    pub start_date: Option<String>,
    /// The last date it covers (the exclusive end's day before).
    pub last_date: Option<String>,
    /// It began before its day (today on Today).
    pub began_before: bool,
    /// It goes on after its day.
    pub ends_after: bool,
    /// A timed event that has ended.
    pub past: bool,
    /// When, seen from its day (`calendars.ts` `eventTime(e, day)`): the row's time at its end.
    pub time: EventTime,
}

/// Today's events (`ScheduleBlock` with one day): those covering the whole day as chips on
/// top (all-day, or started before today), then the day's rows, each by start, then title.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TodayEvents {
    /// All-day ones and those that began before today.
    pub chips: Vec<EventRow>,
    /// The rest.
    pub rows: Vec<EventRow>,
    /// How many (chips and rows): the Schedule heading's count.
    #[serde(default)]
    pub count: usize,
    /// When one of them ends (and shows as past): send a `tick` then. The model changes only
    /// then; a "now" line between starts is the shell's to move.
    pub next_change_at: Option<i64>,
}

impl TodayEvents {
    /// As a board has them ([`super::smart_board::set_events`]): the day `today` with its events
    /// (none without any), and when one of them ends.
    pub(super) fn into_days(self, today: &str) -> (Vec<ScheduleDay>, Option<i64>) {
        let day = (self.count > 0).then(|| ScheduleDay {
            date: today.to_owned(),
            days: 0,
            chips: self.chips,
            rows: self.rows,
        });
        (day.into_iter().collect(), self.next_change_at)
    }
}

/// A day of Upcoming's schedule (`ScheduleBlock`'s `byDay` entry): its events as Today's, seen
/// from that day.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ScheduleDay {
    /// The day, `YYYY-MM-DD`.
    pub date: String,
    /// How far from today (0 is today, 1 tomorrow): the shell words its heading (`dayLabel`).
    pub days: i64,
    /// All-day ones and those that began before the day.
    pub chips: Vec<EventRow>,
    /// The rest, by start, then title.
    pub rows: Vec<EventRow>,
}

/// Upcoming's events (`ScheduleBlock` with seven days): the days from today on that have any.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct UpcomingEvents {
    /// The week's days with events, in order.
    pub days: Vec<ScheduleDay>,
    /// How many events the days show (an event on two days counts twice): the Schedule
    /// heading's count.
    #[serde(default)]
    pub count: usize,
    /// When one of them ends (and shows as past), or the day does: send a `tick` then.
    pub next_change_at: Option<i64>,
    /// Each day's events go under that day's group among the tasks (grouped by date), not in a
    /// Schedule of their own after them ([`super::upcoming::set_events`]).
    #[serde(default)]
    pub by_day: bool,
}

/// `localeCompare` without a locale: case-insensitive first, lowercase before uppercase.
pub(crate) fn collate(a: &str, b: &str) -> Ordering {
    cmp_utf16(&a.to_lowercase(), &b.to_lowercase()).then_with(|| cmp_utf16(b, a))
}

fn ms_of(w: &When, tz: &Tz) -> f64 {
    match w {
        When::Ms(ms) => *ms,
        When::Date(d) => tz.local_ms(d, "00:00"),
    }
}

fn date_of(w: &When) -> &str {
    match w {
        When::Date(d) => d,
        When::Ms(_) => "",
    }
}

/// Whether occurrence `o` overlaps the local days from `from` to `to` (exclusive), which start
/// at `start` and end at `end` (ms): `Calendars.between`'s test.
fn overlaps(o: &CalendarOccurrence, from: &str, to: &str, start: f64, end: f64) -> bool {
    match (&o.start, &o.end) {
        (When::Date(a), When::Date(b)) if o.all_day => {
            cmp_utf16(a, to).is_lt() && cmp_utf16(b, from).is_gt()
        }
        (When::Ms(a), When::Ms(b)) if !o.all_day => *a < end && (*b > start || *a >= start),
        _ => false,
    }
}

/// The occurrences of the shown calendars on each of the `count` days from `first`: for each
/// day, its date and those that overlap it (`between(day, day + 1)` with the filter `inToday`),
/// not cancelled, by start, then title. One pass over the occurrences: those that overlap the
/// days at all go to each day they overlap.
fn days_events<'a>(
    s: &'a Calendars,
    cals: &'a [Cal],
    first: &str,
    count: u32,
    tz: &Tz,
) -> Vec<(String, Vec<(&'a Cal, &'a CalendarOccurrence)>)> {
    // The days' bounds: `count + 1` midnights.
    let dates: Vec<String> = (0..=count).map(|i| add_days(first, f64::from(i))).collect();
    let bounds: Vec<f64> = dates.iter().map(|d| tz.local_ms(d, "00:00")).collect();
    let (Some(last), Some(&end)) = (dates.last(), bounds.last()) else {
        return Vec::new();
    };
    let start = bounds.first().copied().unwrap_or(end);
    let mut out: Vec<(String, Vec<(&Cal, &CalendarOccurrence)>)> = dates
        .iter()
        .take(dates.len().saturating_sub(1))
        .map(|d| (d.clone(), Vec::new()))
        .collect();
    for c in cals.iter().filter(|c| !c.hidden && c.in_today) {
        let Some(parsed) = s.parsed.get(&c.id) else {
            continue;
        };
        for o in &parsed.occurrences {
            if o.status == "cancelled" || !overlaps(o, first, last, start, end) {
                continue;
            }
            let days = dates.windows(2).zip(bounds.windows(2));
            for ((d, b), (_, found)) in days.zip(out.iter_mut()) {
                if let ([day, next], [from, to]) = (d, b)
                    && overlaps(o, day, next, *from, *to)
                {
                    found.push((c, o));
                }
            }
        }
    }
    for (_, found) in &mut out {
        found.sort_by(|(_, a), (_, b)| {
            cmp_num(ms_of(&a.start, tz), ms_of(&b.start, tz))
                .then_with(|| collate(&a.title, &b.title))
        });
    }
    out
}

/// An event the calendar page shows: an occurrence with its calendar's id and colour.
pub(super) struct RangeEvent<'a> {
    /// The calendar's id.
    pub calendar_id: String,
    /// The calendar's colour.
    pub color: String,
    /// The occurrence.
    pub occ: &'a CalendarOccurrence,
    /// The user declined it (`Calendars.declined`): an attendee who declined is one of their
    /// addresses, the calendar's name as they gave it or as its feed has it.
    pub declined: bool,
}

/// `Calendars.own`: the account's address, the calendar's name and its feed's, as answers name
/// them (trimmed, lower case).
fn own_of(c: &Cal, parsed: &Parsed, email: Option<&str>) -> Vec<String> {
    [email, Some(c.name.as_str()), parsed.name.as_deref()]
        .into_iter()
        .flatten()
        .map(|a| a.trim().to_lowercase())
        .filter(|a| !a.is_empty())
        .collect()
}

/// An event found by its key on the calendar page, with its calendar's name and colour and the
/// user's own addresses.
pub(super) struct Found<'a> {
    /// The calendar's name.
    pub name: String,
    /// The calendar's colour.
    pub color: String,
    /// The occurrence.
    pub occ: &'a CalendarOccurrence,
    /// `Calendars.own`.
    pub own: Vec<String>,
}

/// The event `key` (`<calendar id>/<occurrence key>`, as the calendar page keys it) of a shown
/// calendar, from what's parsed; none when it's gone, cancelled or its calendar hidden.
pub(super) fn find<'a>(
    s: &'a Calendars,
    view: &ViewData,
    key: &str,
    email: Option<&str>,
) -> Option<Found<'a>> {
    let (id, occ) = key.split_once('/')?;
    let c = calendars_of(view)
        .into_iter()
        .find(|c| c.id == id && !c.hidden)?;
    let parsed = s.parsed.get(id)?;
    let o = parsed
        .occurrences
        .iter()
        .find(|o| o.key == occ && o.status != "cancelled")?;
    Some(Found {
        own: own_of(&c, parsed, email),
        name: c.name,
        color: c.color,
        occ: o,
    })
}

/// `Calendars.between(from, to)`: the shown calendars' occurrences overlapping these local days
/// (`to` exclusive), not cancelled, by start, then title. From what's parsed (never parses).
pub(super) fn between<'a>(
    s: &'a Calendars,
    view: &ViewData,
    from: &str,
    to: &str,
    tz: &Tz,
    email: Option<&str>,
) -> Vec<RangeEvent<'a>> {
    let start = tz.local_ms(from, "00:00");
    let end = tz.local_ms(to, "00:00");
    let mut out = Vec::new();
    for c in calendars_of(view).into_iter().filter(|c| !c.hidden) {
        let Some(parsed) = s.parsed.get(&c.id) else {
            continue;
        };
        let own = own_of(&c, parsed, email);
        for o in &parsed.occurrences {
            if o.status == "cancelled" {
                continue;
            }
            if overlaps(o, from, to, start, end) {
                out.push(RangeEvent {
                    calendar_id: c.id.clone(),
                    color: c.color.clone(),
                    occ: o,
                    declined: o.declined_by.iter().any(|a| own.contains(a)),
                });
            }
        }
    }
    out.sort_by(|a, b| {
        cmp_num(ms_of(&a.occ.start, tz), ms_of(&b.occ.start, tz))
            .then_with(|| collate(&a.occ.title, &b.occ.title))
    });
    out
}

/// Search's events (`searchEvents`): the shown calendars' events with all of `words`, from what's
/// parsed (never parses); each calendar's texts are folded at its first search.
pub(super) fn search(s: &Calendars, view: &ViewData, cx: &Cx, words: &[Word]) -> Vec<EventHit> {
    if words.is_empty() {
        return Vec::new();
    }
    let cals: Vec<Cal> = calendars_of(view)
        .into_iter()
        .filter(|c| !c.hidden)
        .collect();
    let shown: Vec<Shown<'_>> = cals
        .iter()
        .filter_map(|c| {
            let p = s.parsed.get(&c.id)?;
            Some(Shown {
                id: &c.id,
                color: &c.color,
                occurrences: &p.occurrences,
                index: p
                    .search
                    .get_or_init(|| search_events::index_of(&p.occurrences)),
            })
        })
        .collect();
    search_events::search(&shown, words, cx, MOST_EVENTS)
}

/// Whether the event reminders are known: no shown calendar notifies, or the kept files have been
/// read (before that, [`event_alarms`] would leave a notifying calendar's events out).
pub(super) fn events_known(s: &Calendars, view: &ViewData) -> bool {
    s.cache == Cache::Read
        || !calendars_of(view)
            .iter()
            .any(|c| !c.hidden && c.notify != "off")
}

/// `Calendars.storeReminders`' `eventReminders` (`event-reminders.ts`, the kernel's
/// [`event_reminders`]): the event reminders of the shown calendars that notify, from `from` up
/// to `days` ahead, the nearest [`MAX_EVENT_REMINDERS`], but for the events the user declined
/// (`Calendars.declined`), as the kernel's JSON (`EventReminder`). From what's parsed (never
/// parses): a hidden, removed or `off` calendar has none, so its alarms go.
pub(super) fn event_alarms(
    s: &Calendars,
    view: &ViewData,
    cx: &Cx,
    from: f64,
    days: f64,
) -> Vec<serde_json::Map<String, Value>> {
    let mut input: Vec<(NotifyingCalendar, Vec<EventOccurrence>)> = Vec::new();
    let mut declined: Vec<Vec<bool>> = Vec::new();
    for c in calendars_of(view) {
        // (The kernel passes these over too: not copied for nothing.)
        if c.hidden || c.notify == "off" {
            continue;
        }
        let Some(parsed) = s.parsed.get(&c.id) else {
            continue;
        };
        let own = own_of(&c, parsed, cx.email.as_deref());
        let when = |w: &When| match w {
            When::Ms(ms) => ensydo_kernel::js::num_value(*ms),
            When::Date(d) => Value::from(d.as_str()),
        };
        let brief = |text: &str| Value::from(text.chars().take(MAX_TEXT).collect::<String>());
        let occurrences: Vec<EventOccurrence> = parsed
            .occurrences
            .iter()
            .map(|o| EventOccurrence {
                key: o.key.clone(),
                title: brief(&o.title),
                end: when(&o.end),
                location: o.location.as_deref().map_or(Value::Null, brief),
                fire: Occurrence {
                    all_day: o.all_day,
                    start: when(&o.start),
                    #[expect(clippy::cast_precision_loss, reason = "minutes, far below 2^53")]
                    alarms: o.alarms.iter().map(|&m| m as f64).collect(),
                    status: Some(o.status.to_owned()),
                },
            })
            .collect();
        declined.push(
            parsed
                .occurrences
                .iter()
                .map(|o| o.declined_by.iter().any(|a| own.contains(a)))
                .collect(),
        );
        input.push((
            NotifyingCalendar {
                setting: NotifySetting {
                    notify: Some(c.notify.to_owned()),
                    notify_all_day: c.notify_all_day,
                },
                id: c.id,
                name: c.name,
                hidden: c.hidden,
            },
            occurrences,
        ));
    }
    let mut skip = |ci: usize, oi: usize| {
        declined
            .get(ci)
            .and_then(|d| d.get(oi))
            .copied()
            .unwrap_or(false)
    };
    event_reminders(
        &input,
        from,
        days,
        &mut skip,
        MAX_EVENT_REMINDERS,
        &cx.tz,
        &|a, b| collate(a, b),
    )
}

/// Today's events, from what's parsed (never parses).
pub(super) fn today(s: &Calendars, view: &ViewData, cx: &Cx) -> TodayEvents {
    let cals = calendars_of(view);
    let mut out = TodayEvents::default();
    for (day, found) in days_events(s, &cals, &cx.today, 1, &cx.tz) {
        let (chips, rows) = schedule_of(found, &day, cx, &mut out.next_change_at);
        out.count = chips.len() + rows.len();
        out.chips = chips;
        out.rows = rows;
    }
    out
}

/// The next timed event of today ([`super::tiles`]).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct NextEvent {
    /// Its title, '' if none (the shell shows "Untitled").
    pub title: String,
    /// When it starts, in minutes from midnight.
    pub start: i64,
    /// When it starts (ms).
    pub start_ms: i64,
}

/// Whether the user has a calendar.
pub(super) fn any(view: &ViewData) -> bool {
    !calendars_of(view).is_empty()
}

/// Today's next event that starts after now, from what's parsed; none when the rest have begun.
pub(super) fn next_today(s: &Calendars, view: &ViewData, cx: &Cx) -> Option<NextEvent> {
    #[expect(clippy::cast_possible_truncation, reason = "ms, < 2^53")]
    let now = cx.now as i64;
    today(s, view, cx)
        .rows
        .into_iter()
        .find(|e| e.start_ms > now)
        .map(|e| NextEvent {
            #[expect(clippy::cast_precision_loss, reason = "ms, < 2^53")]
            start: minutes(&cx.tz, e.start_ms as f64),
            title: e.title,
            start_ms: e.start_ms,
        })
}

/// The week Upcoming shows (`ScheduleBlock` with seven days): each day from today on with events,
/// its chips and rows as Today's, their times seen from that day. From what's parsed.
pub(super) fn upcoming(s: &Calendars, view: &ViewData, cx: &Cx) -> UpcomingEvents {
    let cals = calendars_of(view);
    // The week moves on at midnight: a day leaves, another comes, each is a day nearer.
    let mut out = UpcomingEvents {
        next_change_at: cx.tz.next_midnight(cx.now),
        ..UpcomingEvents::default()
    };
    let week = days_events(s, &cals, &cx.today, WEEK, &cx.tz);
    for (days, (date, found)) in (0..).zip(week) {
        if found.is_empty() {
            continue;
        }
        let (chips, rows) = schedule_of(found, &date, cx, &mut out.next_change_at);
        out.count += chips.len() + rows.len();
        out.days.push(ScheduleDay {
            date,
            days,
            chips,
            rows,
        });
    }
    out
}

/// Upcoming's days (`ScheduleBlock`'s `days={7}`).
const WEEK: u32 = 7;

/// Day `day`'s events (`ScheduleBlock`'s `byDay` entry) from those [`days_events`] `found` on
/// it: its chips and its rows, each seen from `day` (`eventTime(e, day)`); `next` is lowered to
/// when one of them ends that hasn't yet.
fn schedule_of(
    found: Vec<(&Cal, &CalendarOccurrence)>,
    day: &str,
    cx: &Cx,
    next: &mut Option<i64>,
) -> (Vec<EventRow>, Vec<EventRow>) {
    let tz = &cx.tz;
    let now = cx.now;
    let mut out = TodayEvents::default();
    for (c, o) in found {
        let start = ms_of(&o.start, tz);
        let end = ms_of(&o.end, tz);
        let (began_before, ends_after, start_date, last_date) = if o.all_day {
            let last = add_days(date_of(&o.end), -1.0);
            (
                cmp_utf16(date_of(&o.start), day).is_lt(),
                cmp_utf16(&last, day).is_gt(),
                Some(date_of(&o.start).to_owned()),
                Some(last),
            )
        } else {
            (
                cmp_utf16(&tz.local_date(start), day).is_lt(),
                cmp_utf16(&tz.local_date(end - 1.0), day).is_gt(),
                None,
                None,
            )
        };
        let time = if o.all_day {
            match &last_date {
                Some(last) if cmp_utf16(last, day).is_gt() => EventTime::Until {
                    days: days_between(&cx.today, last).unwrap_or(0),
                    this_year: last.get(..4) == cx.today.get(..4),
                    day: last.clone(),
                },
                _ => EventTime::AllDay,
            }
        } else if began_before && ends_after {
            EventTime::AllDay
        } else if ends_after {
            EventTime::From {
                start: minutes(tz, start),
            }
        } else if began_before {
            EventTime::UntilTime {
                end: minutes(tz, end),
            }
        } else if end > start {
            EventTime::Between {
                start: minutes(tz, start),
                end: minutes(tz, end),
            }
        } else {
            EventTime::At {
                start: minutes(tz, start),
            }
        };
        let past = !o.all_day && end <= now;
        if !o.all_day && !past {
            let at = ms_i(end);
            *next = Some(next.map_or(at, |n| n.min(at)));
        }
        let row = EventRow {
            key: format!("{}/{}", c.id, o.key),
            calendar_id: c.id.clone(),
            title: o.title.clone(),
            color: c.color.clone(),
            free: o.free,
            join_url: o.join_url.clone(),
            all_day: o.all_day,
            start_ms: ms_i(start),
            end_ms: ms_i(end),
            start_date,
            last_date,
            began_before,
            ends_after,
            past,
            time,
        };
        // `coversDay`: all-day, or a timed one that began before the day
        if o.all_day || began_before {
            out.chips.push(row);
        } else {
            out.rows.push(row);
        }
    }
    (out.chips, out.rows)
}

/// A calendar in Settings, with how its fetching goes (`CalendarState`).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CalendarStatus {
    /// The record's id.
    pub id: String,
    /// The name the user gave it.
    pub name: String,
    /// Its colour (a palette name).
    pub color: String,
    /// Its link.
    pub url: String,
    /// Hidden: not fetched or shown.
    pub hidden: bool,
    /// Its events show on Today.
    pub in_today: bool,
    /// The feed's own name (X-WR-CALNAME), for a new calendar.
    pub feed_name: Option<String>,
    /// When it was last fetched or found unchanged (ms), `None` if never.
    pub fetched_at: Option<i64>,
    /// The last fetch's error code (`calendarError` words it), `None` if it worked.
    pub error: Option<String>,
    /// Fetching now.
    pub loading: bool,
    /// Its link, short (`shortCalendarUrl`): the host and the last part, no password or token.
    pub short_url: String,
    /// When its events notify (`eventNotifyOf`: `off`, `alarms`, minutes before as a string).
    pub notify: String,
    /// All-day events notify too.
    pub notify_all_day: bool,
    /// How long ago it was last fetched (`timeAgo`), `None` under a minute or never
    /// ([`Self::fetched_at`] says which).
    pub updated_ago: Option<Ago>,
}

/// The calendars in Settings (`ScreenKey::Calendars`).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CalendarsScreen {
    /// In the sidebar's order.
    pub calendars: Vec<CalendarStatus>,
    /// Some shown calendar is being fetched.
    pub refreshing: bool,
    /// When all shown calendars were last fetched (the oldest), `None` if one never was.
    pub updated_at: Option<i64>,
    /// A new calendar's colour (`freeColor`): the first of the palette's no calendar has.
    pub fresh_color: String,
    /// The link tried last in the form (Add calendar, Change link), while the form is open.
    pub check: Option<CalendarCheck>,
    /// A calendar's notification choices, in Settings' order (`calendarNotifyChoices`).
    pub notify_choices: Vec<NotifyChoice>,
    /// When all-day events notify on their first day (`ALL_DAY_AT`, `HH:MM`).
    pub all_day_at: String,
}

/// How the shown calendars' fetching goes, under them in the calendar's layers
/// (`CalendarLayers.svelte`'s `calendar-updated` and `calendar-update-failed`).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Feeds {
    /// Some shown calendar is being fetched ("Checking…"); the rest is said once it's done.
    pub refreshing: bool,
    /// How long ago all were last fetched (the oldest), `None` under a minute.
    pub updated_ago: Option<Ago>,
    /// The names of those whose last fetch failed ("Couldn't update …"), in the sidebar's order.
    pub failed: Vec<String>,
}

/// [`Feeds`], as the web's `updated`: `None` with no calendar shown, or one never fetched and
/// none being fetched.
pub(super) fn feeds(s: &Calendars, view: &ViewData, cx: &Cx) -> Option<Feeds> {
    let all = screen(s, view, cx);
    let shown = || all.calendars.iter().filter(|c| !c.hidden);
    if shown().next().is_none() || (!all.refreshing && all.updated_at.is_none()) {
        return None;
    }
    let failed = shown().filter(|c| !all.refreshing && c.error.is_some());
    Some(Feeds {
        refreshing: all.refreshing,
        failed: failed.map(|c| c.name.clone()).collect(),
        #[expect(clippy::cast_precision_loss, reason = "ms of a date, far below 2^53")]
        updated_ago: all.updated_at.and_then(|at| ago_ms(at as f64, cx.now)),
    })
}

/// One of a calendar's notification choices (`EVENT_NOTIFY`), as `calendarNotifyLabel` says it.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct NotifyChoice {
    /// What's stored: `off`, `alarms` (as the calendar sets them) or minutes before as a string
    /// (`0`: at the start).
    pub value: String,
    /// Minutes before, said as a reminder is (`reminderLabel(-minutes, true)`); `None` for `off`,
    /// `alarms` and `0`, which have words of their own.
    pub before: Option<super::task::ReminderWord>,
}

/// [`EVENT_NOTIFY`] with how each is said.
fn notify_choices() -> Vec<NotifyChoice> {
    EVENT_NOTIFY
        .iter()
        .map(|&value| NotifyChoice {
            value: value.to_owned(),
            before: value
                .parse::<i64>()
                .ok()
                .filter(|&m| m > 0)
                .map(|m| super::task::reminder_word(-m, true)),
        })
        .collect()
}

/// The Settings screen.
pub(super) fn screen(s: &Calendars, view: &ViewData, cx: &Cx) -> CalendarsScreen {
    let cals = calendars_of(view);
    let fresh_color = PALETTE
        .iter()
        .map(|(name, ..)| *name)
        .find(|name| !cals.iter().any(|c| c.color == *name))
        .unwrap_or("blue")
        .to_owned();
    let calendars: Vec<CalendarStatus> = cals
        .into_iter()
        .map(|c| {
            let entry = s.entry(&c);
            let fetched_at = entry.map(Entry::seen).filter(|&at| at != 0);
            CalendarStatus {
                feed_name: s.parsed.get(&c.id).and_then(|p| p.name.clone()),
                #[expect(clippy::cast_precision_loss, reason = "ms of a date, far below 2^53")]
                updated_ago: fetched_at.and_then(|at| ago_ms(at as f64, cx.now)),
                fetched_at,
                short_url: short_calendar_url(&c.url),
                notify: c.notify.to_owned(),
                notify_all_day: c.notify_all_day,
                error: entry.and_then(|e| e.error.clone()),
                loading: s.running.contains(&c.id),
                id: c.id,
                name: c.name,
                color: c.color,
                url: c.url,
                hidden: c.hidden,
                in_today: c.in_today,
            }
        })
        .collect();
    let shown = || calendars.iter().filter(|c| !c.hidden);
    let updated_at = shown()
        .map(|c| c.fetched_at)
        .try_fold(None, |oldest: Option<i64>, at| {
            at.map(|at| Some(oldest.map_or(at, |o| o.min(at))))
        })
        .flatten();
    CalendarsScreen {
        refreshing: shown().any(|c| c.loading),
        updated_at,
        calendars,
        fresh_color,
        check: s.check.clone(),
        notify_choices: notify_choices(),
        all_day_at: ALL_DAY_AT.to_owned(),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn links_become_https_and_other_schemes_fail() {
        assert_eq!(
            calendar_link(" webcal://cal.example/a.ics ").as_deref(),
            Some("https://cal.example/a.ics")
        );
        assert_eq!(
            calendar_link("WEBCALS://u:p@cal.example/a.ics").as_deref(),
            Some("https://u:p@cal.example/a.ics")
        );
        assert!(calendar_link("http://cal.example:8080/a").is_some());
        assert_eq!(calendar_link("ftp://cal.example/a"), None);
        assert_eq!(calendar_link("https:///a"), None);
        assert_eq!(calendar_link("cal.example/a.ics"), None);
    }

    #[test]
    fn retries_back_off_after_a_refusal() {
        assert_eq!(retry_after("upstream:429"), BACKOFF_MS);
        assert_eq!(retry_after("upstream:403"), BACKOFF_MS);
        assert_eq!(retry_after("timeout"), RETRY_MS);
        assert_eq!(error_code("upstream", Some(404)), "upstream:404");
        assert_eq!(error_code("timeout", None), "timeout");
    }

    #[test]
    fn collates_without_case_first() {
        assert!(collate("apple", "Banana").is_lt());
        assert!(collate("a", "A").is_lt());
        assert!(collate("b", "a").is_gt());
    }
}
