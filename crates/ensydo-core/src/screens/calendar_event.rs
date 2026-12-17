//! An external calendar's event as its details show it (the web's `EventDetails.svelte`): when,
//! from which calendar, the user's own answer, the call, where, what it says and its link.

use ensydo_kernel::calendar::When;
use ensydo_kernel::dates::add_days;
use ensydo_kernel::js::cmp_utf16;
use ensydo_kernel::view::ViewData;
use ensydo_kernel::zone::Zone as _;
use serde::{Deserialize, Serialize};

use super::Cx;
use super::calendars::{self, Calendars};
use super::row::days_between;
use super::zone::Tz;

/// When an event happens, seen from a day (`eventTime(e, day)`): the details from the day it
/// starts, Today's rows from today. Minutes are from midnight; the shell writes them as its clock
/// does.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(tag = "kind", rename_all = "camelCase")]
pub enum EventTime {
    /// All day ("All day").
    AllDay,
    /// All day over several days, up to and with `day` ("until Tuesday": `dayLabel(day, start)`).
    #[serde(rename_all = "camelCase")]
    Until {
        /// Its last day, `YYYY-MM-DD`.
        day: String,
        /// Days from its first day to its last.
        days: i64,
        /// The last day is in its first day's year (`dayLabel(day, start)`).
        this_year: bool,
    },
    /// From `start` to `end` ("09:00–09:30").
    #[serde(rename_all = "camelCase")]
    Between {
        /// Its start.
        start: i64,
        /// Its end.
        end: i64,
    },
    /// At `start`, no length ("09:00").
    #[serde(rename_all = "camelCase")]
    At {
        /// Its start.
        start: i64,
    },
    /// From `start` on into a later day ("09:00–").
    #[serde(rename_all = "camelCase")]
    From {
        /// Its start.
        start: i64,
    },
    /// Began on an earlier day, ends at `end` on the day it's seen from ("until 11:00"); only
    /// Today's rows ([`super::calendars::EventRow`]) say it.
    #[serde(rename_all = "camelCase")]
    UntilTime {
        /// Its end.
        end: i64,
    },
}

/// The screen [`super::ScreenKey::CalendarEvent`].
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CalendarEvent {
    /// Its key on the calendar page.
    pub key: String,
    /// The title, '' if none (the shell shows "Untitled").
    pub title: String,
    /// The calendar's name.
    pub calendar: String,
    /// The calendar's colour (a stored colour, `null`: neutral).
    pub color: Option<String>,
    /// The day it starts, `YYYY-MM-DD` (the shell's day label).
    pub date: String,
    /// Days from today to [`Self::date`] (Today, Tomorrow, a weekday...).
    pub days: i64,
    /// [`Self::date`] is in this year (its label leaves the year out).
    pub this_year: bool,
    /// When, seen from that day.
    pub time: EventTime,
    /// Marked tentative by its calendar.
    pub tentative: bool,
    /// The user's own answer as a guest (`myAnswer`): `yes`, `no`, `maybe` or `pending`.
    pub answer: Option<String>,
    /// Its video call's link (`http(s)` only).
    pub join_url: Option<String>,
    /// Where; none when blank.
    pub location: Option<String>,
    /// What it says, as the feed has it (the web's link and HTML handling isn't done yet).
    pub description: Option<String>,
    /// Its link (`http(s)` only), unless it's the call's.
    pub url: Option<String>,
}

/// `webLink`: a link the shell may open, `http(s)://` only (a feed's `mailto:` or an app's scheme
/// isn't).
fn web_link(s: &str) -> Option<&str> {
    let head = s.get(..8).unwrap_or(s).to_ascii_lowercase();
    (head.starts_with("http://") || head.starts_with("https://")).then_some(s)
}

/// `minutesOf` of an instant's local time.
pub(super) fn minutes(tz: &Tz, ms: f64) -> i64 {
    let time = tz.local_time(ms);
    let (h, m) = time.split_once(':').unwrap_or((&time, "0"));
    h.parse::<i64>().unwrap_or(0) * 60 + m.parse::<i64>().unwrap_or(0)
}

/// Event `key`'s details; none when it's gone (its calendar removed, hidden or refreshed
/// without it).
pub(super) fn build(s: &Calendars, view: &ViewData, cx: &Cx, key: &str) -> Option<CalendarEvent> {
    let found = calendars::find(s, view, key, cx.email.as_deref())?;
    let o = found.occ;
    let (date, time) = match (&o.start, &o.end) {
        (When::Date(start), When::Date(end)) if o.all_day => {
            let last = add_days(end, -1.0);
            let time = if cmp_utf16(&last, start).is_gt() {
                EventTime::Until {
                    days: days_between(start, &last).unwrap_or(0),
                    this_year: last.get(..4) == start.get(..4),
                    day: last,
                }
            } else {
                EventTime::AllDay
            };
            (start.clone(), time)
        }
        (When::Ms(start), When::Ms(end)) => {
            let day = cx.tz.local_date(*start);
            let start_at = minutes(&cx.tz, *start);
            let time = if cmp_utf16(&cx.tz.local_date(end - 1.0), &day).is_gt() {
                EventTime::From { start: start_at }
            } else if end > start {
                EventTime::Between {
                    start: start_at,
                    end: minutes(&cx.tz, *end),
                }
            } else {
                EventTime::At { start: start_at }
            };
            (day, time)
        }
        _ => return None,
    };
    let answer = o
        .attendees
        .iter()
        .find(|a| found.own.contains(&a.email))
        .map(|a| a.status.to_owned());
    Some(CalendarEvent {
        days: days_between(&cx.today, &date).unwrap_or(0),
        this_year: date.get(..4) == cx.today.get(..4),
        key: key.to_owned(),
        title: o.title.clone(),
        calendar: found.name,
        color: Some(found.color).filter(|c| !c.is_empty()),
        date,
        time,
        tentative: o.status == "tentative",
        answer,
        join_url: o.join_url.as_deref().and_then(web_link).map(str::to_owned),
        location: o
            .location
            .as_deref()
            .map(str::trim)
            .filter(|l| !l.is_empty())
            .map(str::to_owned),
        description: o.description.clone(),
        url: o
            .url
            .as_deref()
            .and_then(web_link)
            .filter(|u| o.join_url.as_deref() != Some(*u))
            .map(str::to_owned),
    })
}
