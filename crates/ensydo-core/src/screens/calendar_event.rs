//! An external calendar's event as its details show it (the web's `EventDetails.svelte`): when,
//! from which calendar, the user's own answer, the call and its service, where (and the map it
//! opens), the guests, what it says with its links, its attachments, its link, and what Add to
//! calendar hands a calendar app.

use ensydo_kernel::calendar::When;
use ensydo_kernel::dates::add_days;
use ensydo_kernel::js::cmp_utf16;
use ensydo_kernel::view::ViewData;
use ensydo_kernel::zone::Zone as _;
use serde::{Deserialize, Serialize};

use super::Cx;
use super::calendars::{self, Calendars};
use super::event_text::{
    DescPart, description_parts, description_text, event_href, join_service, location_href,
    parts_text,
};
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

/// A guest, or the organizer (the web's guest list).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Guest {
    /// Their name, or their address without one (`nameOf`).
    pub name: String,
    /// Their address as a `mailto:` link, when it's one.
    pub mail: Option<String>,
    /// Their answer: `yes`, `no`, `maybe` or `pending`; none for an organizer who isn't a guest.
    pub status: Option<String>,
    /// They organize it.
    pub organizer: bool,
}

/// The guests' answers counted, organizer included (`answerCounts`; "3 yes · 1 maybe").
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Answers {
    /// Said yes.
    pub yes: u32,
    /// Said no.
    pub no: u32,
    /// Said maybe.
    pub maybe: u32,
}

/// An attachment that opens (`http(s)` only).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct EventAttachment {
    /// Its name, or its link without one.
    pub name: String,
    /// Its link.
    pub url: String,
}

/// What Add to calendar hands a calendar app (the web's `addToCalendar` event).
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AddToCalendar {
    /// Its title, '' if none (the shell says "Untitled").
    pub title: String,
    /// It takes whole days.
    pub all_day: bool,
    /// Its start (epoch ms); an all-day one's first day at midnight UTC, as calendar apps take it.
    pub begin: i64,
    /// Its end (exclusive, epoch ms; all-day: the day after its last at midnight UTC).
    pub end: i64,
    /// Where.
    pub location: Option<String>,
    /// What it says, as text with its links (`descriptionText`).
    pub description: Option<String>,
    /// Its call's link, or its own.
    pub url: Option<String>,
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
    /// The call's service ("Proton Meet": "Join Proton Meet"), when it's one the web names.
    pub join_service: Option<String>,
    /// Where; none when blank.
    pub location: Option<String>,
    /// Where the location opens (`locationHref`): its own link, a map pin or a map search.
    pub location_url: Option<String>,
    /// Who organizes it, when the feed says.
    pub organizer: Option<Guest>,
    /// The other guests, in the feed's order.
    pub guests: Vec<Guest>,
    /// Their answers counted.
    pub answers: Answers,
    /// What it says, as text and links (`descriptionParts`; the join block out when there's a
    /// call button); empty when it says nothing.
    pub description: Vec<DescPart>,
    /// Its attachments that open.
    pub attachments: Vec<EventAttachment>,
    /// Its link (`http(s)` only), unless it's the call's.
    pub url: Option<String>,
    /// What Add to calendar hands a calendar app.
    pub add: AddToCalendar,
}

/// `Date.UTC` of a `YYYY-MM-DD` day, at midnight.
fn utc_midnight(date: &str) -> i64 {
    let n =
        |r: std::ops::Range<usize>| date.get(r).and_then(|s| s.parse::<i64>().ok()).unwrap_or(0);
    let (y, m, d) = (n(0..4), n(5..7), n(8..10));
    // Days from 1970-01-01 (Howard Hinnant's days_from_civil).
    let y = if m <= 2 { y - 1 } else { y };
    let era = y.div_euclid(400);
    let yoe = y - era * 400;
    let mp = (m + 9) % 12;
    let doy = (153 * mp + 2) / 5 + d - 1;
    let doe = yoe * 365 + yoe / 4 - yoe / 100 + doy;
    (era * 146_097 + doe - 719_468) * 86_400_000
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
    let join_url = o.join_url.as_deref().and_then(web_link).map(str::to_owned);
    let location = o
        .location
        .as_deref()
        .map(str::trim)
        .filter(|l| !l.is_empty())
        .map(str::to_owned);
    let guest = |name: Option<&str>, email: &str, status: Option<&str>, organizer: bool| Guest {
        name: name
            .map(str::trim)
            .filter(|n| !n.is_empty())
            .unwrap_or(email)
            .to_owned(),
        mail: (!email.is_empty())
            .then(|| event_href(&format!("mailto:{email}")))
            .flatten(),
        status: status.map(str::to_owned),
        organizer,
    };
    // The organizer's guest entry (with an answer), else the ORGANIZER alone.
    let organizer = o
        .attendees
        .iter()
        .find(|a| a.organizer)
        .map(|a| guest(a.name.as_deref(), &a.email, Some(a.status), true))
        .or_else(|| {
            o.organizer
                .as_ref()
                .map(|p| guest(p.name.as_deref(), &p.email, None, true))
        });
    let guests = o
        .attendees
        .iter()
        .filter(|a| !a.organizer)
        .map(|a| guest(a.name.as_deref(), &a.email, Some(a.status), false))
        .collect();
    let mut answers = Answers::default();
    for a in &o.attendees {
        match a.status {
            "yes" => answers.yes += 1,
            "no" => answers.no += 1,
            "maybe" => answers.maybe += 1,
            _ => {}
        }
    }
    let attachments = o
        .attachments
        .iter()
        .filter(|a| web_link(&a.url).is_some())
        .map(|a| EventAttachment {
            name: Some(a.name.trim())
                .filter(|n| !n.is_empty())
                .unwrap_or(&a.url)
                .to_owned(),
            url: a.url.clone(),
        })
        .collect();
    #[expect(clippy::cast_possible_truncation, reason = "epoch ms of a parsed date")]
    let (begin, end) = match (&o.start, &o.end) {
        (When::Date(s), When::Date(e)) => (utc_midnight(s), utc_midnight(e)),
        (When::Ms(s), When::Ms(e)) => (*s as i64, *e as i64),
        _ => return None,
    };
    // Parsed once: the card's parts, and Add to calendar's text from them.
    let description =
        description_parts(o.description.as_deref(), o.join_url.as_deref()).unwrap_or_default();
    let text = parts_text(&description);
    let add = AddToCalendar {
        title: o.title.clone(),
        all_day: o.all_day,
        begin,
        end,
        location: location.clone(),
        description: (!text.is_empty()).then_some(text),
        url: o.join_url.clone().or_else(|| o.url.clone()),
    };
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
        join_service: join_service(join_url.as_deref()).map(str::to_owned),
        join_url,
        location_url: location_href(location.as_deref(), o.geo.map(|g| (g.lat, g.lon))),
        location,
        organizer,
        guests,
        answers,
        description,
        attachments,
        add,
        url: o
            .url
            .as_deref()
            .and_then(web_link)
            .filter(|u| o.join_url.as_deref() != Some(*u))
            .map(str::to_owned),
    })
}

/// What Make a task writes for event `key` (the web's `Calendars.makeTask`): a task at the end
/// of the Inbox with the event's title (`untitled`, the shell's word, without one), its day and
/// time (all day: its first day), as long as it is when that's 5 minutes to a day, and in its
/// notes where it is, the call's link or its own, then what it says with its links. The Inbox's
/// id and the values; none when the event or the Inbox is gone.
#[must_use]
pub fn task_of(
    s: &Calendars,
    view: &ViewData,
    cx: &Cx,
    key: &str,
    untitled: &str,
) -> Option<(String, serde_json::Map<String, serde_json::Value>)> {
    use serde_json::{Value, json};
    let inbox = view.inbox.clone()?;
    let list = view.all_lists.get(&inbox)?;
    let o = calendars::find(s, view, key, cx.email.as_deref())?.occ;
    let (start, duration) = match (&o.start, &o.end) {
        (When::Date(day), _) => (json!({ "date": day, "time": null }), Value::Null),
        (When::Ms(start), When::Ms(end)) => {
            let at = minutes(&cx.tz, *start);
            let time = format!("{:02}:{:02}", at / 60, at % 60);
            #[expect(clippy::cast_possible_truncation, reason = "minutes of an event")]
            let long = ((end - start) / 60_000.0).round() as i64;
            (
                json!({ "date": cx.tz.local_date(*start), "time": time }),
                if (5..=24 * 60).contains(&long) {
                    json!(long)
                } else {
                    Value::Null
                },
            )
        }
        _ => return None,
    };
    let text = description_text(o.description.as_deref(), o.join_url.as_deref());
    let body = [
        o.location.as_deref(),
        o.join_url.as_deref().or(o.url.as_deref()),
        Some(text.as_str()),
    ]
    .into_iter()
    .flatten()
    .map(str::trim)
    .filter(|s| !s.is_empty())
    .collect::<Vec<_>>()
    .join("\n\n");
    let sections: Vec<&str> = list
        .fields
        .get("sections")
        .and_then(Value::as_array)
        .into_iter()
        .flatten()
        .filter_map(|s| s.get("id")?.as_str())
        .collect();
    let tasks: Vec<&ensydo_kernel::tasks::Obj> = list
        .open
        .iter()
        .chain(&list.done)
        .filter_map(|id| view.tasks.get(id))
        .collect();
    let order = ensydo_kernel::tasks::order_at_end(&sections, &tasks, None).ok()?;
    let mut values = serde_json::Map::new();
    let title = if o.title.is_empty() {
        untitled
    } else {
        &o.title
    };
    values.insert("title".into(), json!(title));
    values.insert("body".into(), json!(body));
    values.insert("start".into(), start);
    values.insert("duration".into(), duration);
    values.insert("order".into(), json!(order));
    Some((inbox, values))
}
