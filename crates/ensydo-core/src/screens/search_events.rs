//! Search finds calendar events (`search-events.ts` `searchEvents`, zwPKuwNj): the shown
//! calendars' events whose title, location or notes have every word typed (the kernel's matcher,
//! as tasks are found: case, accents, umlauts). A repeating event is one hit, at its next
//! occurrence (or its last one, once all are past): the occurrences are what the calendars keep.
//! Upcoming first, soonest first; then past ones, the latest first.
//!
//! Each calendar's texts are folded once per parse ([`Index`], kept with the occurrences), not per
//! keystroke, and a series that shares its text is matched once, however many times it repeats.

use std::collections::BTreeMap;
use std::sync::Arc;

use ensydo_kernel::calendar::{CalendarEvent, CalendarOccurrence, When};
use ensydo_kernel::js::cmp_num;
use ensydo_kernel::matching::{Folded, Word, folded, has};
use ensydo_kernel::zone::Zone as _;
use serde::{Deserialize, Serialize};

use super::Cx;
use super::calendar_event::minutes;
use super::row::days_between;
use super::zone::Tz;

/// How many events a search shows (`searchEvents(…, 5)`).
pub(super) const MOST_EVENTS: usize = 5;

/// A found event, as search's row shows it: its title and when (`eventWhen`: "Tomorrow 09:00",
/// "Friday", "3 Dec"), which the shell words.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct EventHit {
    /// `<calendar id>/<occurrence key>`: what opens its details (the calendar event screen's key).
    pub key: String,
    /// SUMMARY, '' if none (the shell shows "Untitled").
    pub title: String,
    /// Its calendar's colour (a palette name).
    pub color: String,
    /// Its day (`eventDay`): an all-day one's first date, else its start's local date.
    pub date: String,
    /// Days from today to `date` (0 today, 1 tomorrow, -1 yesterday): the shell's `dayLabel`.
    pub days: i64,
    /// `date` is in today's year (`dayLabel` leaves the year out).
    pub this_year: bool,
    /// When a timed one starts, minutes from midnight; none for an all-day one.
    pub start: Option<i64>,
}

/// One event's occurrences with the same text (an overridden one has its own).
#[derive(Debug, Clone)]
pub(super) struct Entry {
    uid: String,
    text: Folded,
    /// Its occurrences, as indices into the parse's.
    occurrences: Vec<usize>,
}

/// A calendar's occurrences grouped by event and text, folded (`indexOf`).
pub(super) type Index = Vec<Entry>;

/// The search index of `all` (a calendar's parse).
pub(super) fn index_of(all: &[CalendarOccurrence]) -> Index {
    let mut by: BTreeMap<(String, String), usize> = BTreeMap::new();
    // A series' occurrences hold the same event: its texts are read once
    let mut seen: BTreeMap<*const CalendarEvent, usize> = BTreeMap::new();
    let mut out: Index = Vec::new();
    for (i, o) in all.iter().enumerate() {
        if o.status == "cancelled" {
            continue;
        }
        let event = Arc::as_ptr(&o.event);
        if let Some(e) = seen.get(&event).and_then(|&at| out.get_mut(at)) {
            e.occurrences.push(i);
            continue;
        }
        let text = [
            Some(o.title.as_str()),
            o.location.as_deref(),
            o.description.as_deref(),
        ]
        .into_iter()
        .flatten()
        .filter(|t| !t.is_empty())
        .collect::<Vec<_>>()
        .join("\n");
        let at = *by
            .entry((o.uid.clone(), text))
            .or_insert_with_key(|(uid, text)| {
                out.push(Entry {
                    uid: uid.clone(),
                    text: folded(text),
                    occurrences: Vec::new(),
                });
                out.len() - 1
            });
        seen.insert(event, at);
        if let Some(e) = out.get_mut(at) {
            e.occurrences.push(i);
        }
    }
    out
}

/// A shown calendar's parse, as search reads it.
pub(super) struct Shown<'a> {
    /// The calendar's id.
    pub id: &'a str,
    /// Its colour.
    pub color: &'a str,
    /// Its occurrences.
    pub occurrences: &'a [CalendarOccurrence],
    /// Their index.
    pub index: &'a Index,
}

fn start_ms(o: &CalendarOccurrence, tz: &Tz) -> f64 {
    match &o.start {
        When::Ms(ms) => *ms,
        When::Date(d) => tz.local_ms(d, "00:00"),
    }
}

fn end_ms(o: &CalendarOccurrence, tz: &Tz) -> f64 {
    match &o.end {
        When::Ms(ms) => *ms,
        When::Date(d) => tz.local_ms(d, "00:00"),
    }
}

/// The shown calendars' events that have all of `words`, at most `limit` (`searchEvents`).
pub(super) fn search(shown: &[Shown<'_>], words: &[Word], cx: &Cx, limit: usize) -> Vec<EventHit> {
    if words.is_empty() {
        return Vec::new();
    }
    // Per calendar and event: the occurrence to show, and whether it's still to come (or under way).
    let mut best: BTreeMap<(&str, &str), (&Shown<'_>, &CalendarOccurrence, f64, bool)> =
        BTreeMap::new();
    for c in shown {
        for entry in c.index {
            if !words.iter().all(|w| has(&entry.text, w)) {
                continue;
            }
            for o in entry
                .occurrences
                .iter()
                .filter_map(|&i| c.occurrences.get(i))
            {
                let start = start_ms(o, &cx.tz);
                let ahead = end_ms(o, &cx.tz) > cx.now;
                let key = (c.id, entry.uid.as_str());
                let better = best.get(&key).is_none_or(|&(_, _, had, had_ahead)| {
                    (ahead && !had_ahead)
                        || (ahead == had_ahead && if ahead { start < had } else { start > had })
                });
                if better {
                    best.insert(key, (c, o, start, ahead));
                }
            }
        }
    }
    let mut ahead: Vec<_> = best.values().filter(|x| x.3).collect();
    let mut past: Vec<_> = best.values().filter(|x| !x.3).collect();
    ahead.sort_by(|a, b| cmp_num(a.2, b.2));
    past.sort_by(|a, b| cmp_num(b.2, a.2));
    ahead
        .into_iter()
        .chain(past)
        .take(limit)
        .map(|&(c, o, start, _)| hit(c, o, start, cx))
        .collect()
}

fn hit(c: &Shown<'_>, o: &CalendarOccurrence, start: f64, cx: &Cx) -> EventHit {
    let date = match &o.start {
        When::Date(d) if o.all_day => d.clone(),
        _ => cx.tz.local_date(start),
    };
    EventHit {
        key: format!("{}/{}", c.id, o.key),
        title: o.title.clone(),
        color: c.color.to_owned(),
        days: days_between(&cx.today, &date).unwrap_or(0),
        this_year: date.get(..4) == cx.today.get(..4),
        start: (!o.all_day).then(|| minutes(&cx.tz, start)),
        date,
    }
}
