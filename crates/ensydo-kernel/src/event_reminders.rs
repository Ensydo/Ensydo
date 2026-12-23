//! `event-reminders.ts`: notifications for external calendars' events (Rv6Ratd8), per calendar:
//! off, the events' own alarms, or a fixed time before the start; all-day events at 9:00 that
//! day or never. Each device works the times out from its own copy of the calendars and keeps
//! them in its meta; the server gets a time and an opaque token (`reminders`), never the event.

use std::cmp::Ordering;
use std::rc::Rc;

use serde_json::{Map, Value};

use crate::zone::Zone;

/// The item IDs of event reminders start with this (record IDs are UUIDs, the nudge's has none).
pub const EVENT_ITEM_PREFIX: &str = "event:";

/// The choices, in the order Settings shows them; minutes as strings (`0`: at the start).
pub const EVENT_NOTIFY: [&str; 6] = ["off", "alarms", "0", "10", "30", "60"];

/// All-day events remind at this time of their first day.
pub const ALL_DAY_AT: &str = "09:00";

/// Event reminders kept per device, at most (the nearest).
pub const MAX_EVENT_REMINDERS: f64 = 500.0;

/// The characters of an event's title or location a reminder carries, at most: more than a
/// notification shows. The callers cut them before they copy an occurrence, as a series' title
/// may be long and is copied for each of its times.
pub const MAX_TEXT: usize = 1_000;

/// `isEventReminder`
#[must_use]
pub fn is_event_reminder(item_id: Option<&str>) -> bool {
    item_id.is_some_and(|id| id.starts_with(EVENT_ITEM_PREFIX))
}

/// `eventNotifyOf`: a calendar's setting as the app reads it; unknown values are off.
#[must_use]
pub fn event_notify_of(value: Option<&str>) -> &'static str {
    let value = value.unwrap_or("");
    EVENT_NOTIFY
        .iter()
        .find(|n| **n == value)
        .copied()
        .unwrap_or("off")
}

/// What `eventFireTimes` reads of a calendar.
#[derive(Debug, Clone, PartialEq)]
pub struct NotifySetting {
    /// `notify`, as stored (read through [`event_notify_of`])
    pub notify: Option<String>,
    /// `notifyAllDay`: whether all-day events remind
    pub notify_all_day: bool,
}

/// What `eventFireTimes` reads of an occurrence.
#[derive(Debug, Clone, PartialEq)]
pub struct Occurrence {
    /// `allDay`
    pub all_day: bool,
    /// Epoch ms (timed) or a local `YYYY-MM-DD` (all-day), as the occurrence has it.
    pub start: Value,
    /// Alarms in minutes from the start; none read as no alarms.
    pub alarms: Vec<f64>,
    /// `confirmed`, `tentative` or `cancelled`
    pub status: Option<String>,
}

/// The local date of an all-day start (empty when it isn't a string, as `split` would fail).
fn date_of(start: &Value) -> &str {
    start.as_str().unwrap_or("")
}

/// `eventFireTimes`: when an event reminds under a calendar's setting (ms, sorted, each once),
/// past ones included.
#[must_use]
pub fn event_fire_times(o: &Occurrence, calendar: &NotifySetting, zone: &dyn Zone) -> Vec<f64> {
    let notify = event_notify_of(calendar.notify.as_deref());
    if notify == "off" || o.status.as_deref() == Some("cancelled") {
        return Vec::new();
    }
    if o.all_day && !calendar.notify_all_day {
        return Vec::new();
    }
    let start = if o.all_day {
        zone.local_ms(date_of(&o.start), "00:00")
    } else {
        o.start.as_f64().unwrap_or(f64::NAN)
    };
    let mut times: Vec<f64> = if notify == "alarms" {
        o.alarms.iter().map(|min| start + min * 60_000.0).collect()
    } else if o.all_day {
        vec![zone.local_ms(date_of(&o.start), ALL_DAY_AT)]
    } else {
        let before: f64 = notify.parse().unwrap_or(f64::NAN);
        vec![start - before * 60_000.0]
    };
    times.retain(|t| t.is_finite());
    times.sort_by(f64::total_cmp);
    // `-0` and `0` are one in a JS Set, and sort the same; dedup by value.
    times.dedup_by(|a, b| a.total_cmp(b) == Ordering::Equal || (*a == 0.0 && *b == 0.0));
    times
}

/// A calendar whose events `eventReminders` lists.
#[derive(Debug, Clone, PartialEq)]
pub struct NotifyingCalendar {
    /// The calendar's ID
    pub id: String,
    /// Its name, for the notification's header
    pub name: String,
    /// How it notifies
    pub setting: NotifySetting,
    /// Hidden calendars don't remind
    pub hidden: bool,
}

/// An occurrence as `eventReminders` copies it into a reminder.
#[derive(Debug, Clone, PartialEq)]
pub struct EventOccurrence {
    /// The occurrence's key
    pub key: String,
    /// Its title, copied as it is
    pub title: Value,
    /// Its end, copied as it is
    pub end: Value,
    /// Its location, copied as it is
    pub location: Value,
    /// What its fire times are worked out from
    pub fire: Occurrence,
}

/// `eventReminders`: the coming event reminders of every shown calendar that notifies, from
/// `from` up to `days` ahead, the nearest `max`, as JSON objects in the TS's key order. `skip`
/// gets the calendar's and the occurrence's index and leaves those events out; `collate` is the
/// host's `localeCompare`.
pub fn event_reminders(
    calendars: &[(NotifyingCalendar, Vec<EventOccurrence>)],
    from: f64,
    days: f64,
    skip: &mut dyn FnMut(usize, usize) -> bool,
    max: f64,
    zone: &dyn Zone,
    collate: &dyn Fn(&str, &str) -> Ordering,
) -> Vec<Map<String, Value>> {
    let to = from + days * 86_400_000.0;
    // Written out only once they're cut to the nearest: a calendar can have many more.
    let mut out: Vec<(f64, Rc<str>, &NotifyingCalendar, &EventOccurrence)> = Vec::new();
    for (ci, (calendar, occurrences)) in calendars.iter().enumerate() {
        if calendar.hidden || event_notify_of(calendar.setting.notify.as_deref()) == "off" {
            continue;
        }
        for (oi, o) in occurrences.iter().enumerate() {
            let times: Vec<f64> = event_fire_times(&o.fire, &calendar.setting, zone)
                .into_iter()
                .filter(|t| *t >= from && *t < to)
                .collect();
            if times.is_empty() || skip(ci, oi) {
                continue;
            }
            let id: Rc<str> = format!("{EVENT_ITEM_PREFIX}{}/{}", calendar.id, o.key).into();
            out.extend(times.into_iter().map(|at| (at, id.clone(), calendar, o)));
        }
    }
    out.sort_by(|a, b| a.0.total_cmp(&b.0).then_with(|| collate(&a.1, &b.1)));
    out.truncate(crate::reminders::slice_end(out.len(), max));
    out.into_iter()
        .map(|(at, id, calendar, o)| {
            let mut r = Map::new();
            r.insert("id".into(), Value::from(&*id));
            r.insert("at".into(), number(at));
            r.insert("title".into(), o.title.clone());
            r.insert("allDay".into(), Value::Bool(o.fire.all_day));
            r.insert("start".into(), o.fire.start.clone());
            r.insert("end".into(), o.end.clone());
            r.insert("calendar".into(), Value::from(calendar.name.clone()));
            r.insert("location".into(), o.location.clone());
            r
        })
        .collect()
}

/// A time as JSON, an integer where it is one (as JS writes it).
fn number(ms: f64) -> Value {
    crate::js::num_value(ms)
}

/// `readEventReminders`: the event reminders kept in meta (none if missing or unreadable).
#[must_use]
pub fn read_event_reminders(json: Option<&str>) -> Vec<Value> {
    let Some(json) = json.filter(|j| !j.is_empty()) else {
        return Vec::new();
    };
    let Ok(Value::Array(list)) = serde_json::from_str::<Value>(json) else {
        return Vec::new();
    };
    list.into_iter()
        .filter(|r| {
            let id = r.get("id").and_then(Value::as_str);
            id.is_some() && is_event_reminder(id) && r.get("at").and_then(Value::as_f64).is_some()
        })
        .collect()
}

#[cfg(test)]
mod tests {
    use super::*;

    /// UTC as the zone: local dates and times are UTC's.
    struct Utc;

    impl Zone for Utc {
        fn local_date(&self, _ms: f64) -> String {
            String::new()
        }

        fn local_ms(&self, date: &str, time: &str) -> f64 {
            let mut d = date.split('-').map(|x| x.parse::<i64>().unwrap_or(-1));
            let (y, m, day) = (
                d.next().unwrap_or(0),
                d.next().unwrap_or(0),
                d.next().unwrap_or(0),
            );
            let mut t = time.split(':').map(|x| x.parse::<i64>().unwrap_or(0));
            let (h, mi) = (t.next().unwrap_or(0), t.next().unwrap_or(0));
            if !(1..=12).contains(&m) || !(1..=31).contains(&day) {
                return f64::NAN;
            }
            #[expect(clippy::cast_precision_loss, reason = "test dates")]
            let days = crate::dates::days_from_civil(y, m, day) as f64;
            #[expect(clippy::cast_precision_loss, reason = "test times")]
            let minutes = (h * 60 + mi) as f64;
            days * 86_400_000.0 + minutes * 60_000.0
        }

        fn local_time(&self, _ms: f64) -> String {
            String::new()
        }
    }

    const DAY: f64 = 86_400_000.0;
    const MIN: f64 = 60_000.0;

    fn setting(notify: &str, all_day: bool) -> NotifySetting {
        NotifySetting {
            notify: Some(notify.into()),
            notify_all_day: all_day,
        }
    }

    fn timed(start: f64, alarms: &[f64]) -> Occurrence {
        Occurrence {
            all_day: false,
            start: number(start),
            alarms: alarms.to_vec(),
            status: Some("confirmed".into()),
        }
    }

    #[test]
    fn reads_unknown_settings_as_off() {
        assert_eq!(event_notify_of(Some("30")), "30");
        assert_eq!(event_notify_of(Some("15")), "off");
        assert_eq!(event_notify_of(None), "off");
    }

    #[test]
    fn fires_before_the_start_or_by_alarms() {
        let start = 100.0 * DAY;
        let o = timed(start, &[-15.0, -15.0, -60.0, f64::NAN]);
        assert_eq!(
            event_fire_times(&o, &setting("10", true), &Utc),
            vec![start - 10.0 * MIN]
        );
        assert_eq!(
            event_fire_times(&o, &setting("alarms", true), &Utc),
            vec![start - 60.0 * MIN, start - 15.0 * MIN]
        );
        let cancelled = Occurrence {
            status: Some("cancelled".into()),
            ..o
        };
        assert!(event_fire_times(&cancelled, &setting("10", true), &Utc).is_empty());
    }

    #[test]
    fn fires_all_day_events_at_nine_or_never() {
        let o = Occurrence {
            all_day: true,
            start: Value::from("2026-12-11"),
            alarms: vec![-900.0],
            status: None,
        };
        let midnight = Utc.local_ms("2026-12-11", "00:00");
        assert_eq!(
            event_fire_times(&o, &setting("30", true), &Utc),
            vec![midnight + 9.0 * 60.0 * MIN]
        );
        assert_eq!(
            event_fire_times(&o, &setting("alarms", true), &Utc),
            vec![midnight - 15.0 * 60.0 * MIN]
        );
        assert!(event_fire_times(&o, &setting("30", false), &Utc).is_empty());
    }

    #[test]
    fn lists_the_nearest_coming_ones() {
        let cal = |id: &str, notify: &str, hidden: bool| NotifyingCalendar {
            id: id.into(),
            name: "Work".into(),
            setting: setting(notify, true),
            hidden,
        };
        let occ = |key: &str, start: f64| EventOccurrence {
            key: key.into(),
            title: Value::from(key),
            end: number(start + 60.0 * MIN),
            location: Value::Null,
            fire: timed(start, &[]),
        };
        let now = 10.0 * DAY;
        let occurrences = vec![
            occ("past", now - 60.0 * MIN),
            occ("b", now + 60.0 * MIN),
            occ("a", now + 60.0 * MIN),
            occ("far", now + 40.0 * DAY),
            occ("declined", now + 2.0 * DAY),
        ];
        let calendars = vec![
            (cal("c1", "0", false), occurrences.clone()),
            (cal("hidden", "0", true), occurrences.clone()),
            (cal("off", "off", false), occurrences),
        ];
        let out = event_reminders(
            &calendars,
            now,
            35.0,
            &mut |_, oi| oi == 4,
            MAX_EVENT_REMINDERS,
            &Utc,
            &|a: &str, b: &str| a.cmp(b),
        );
        let ids: Vec<&str> = out
            .iter()
            .filter_map(|r| r.get("id").and_then(Value::as_str))
            .collect();
        assert_eq!(ids, vec!["event:c1/a", "event:c1/b"]);
        let one = event_reminders(
            &calendars,
            now,
            35.0,
            &mut |_, _| false,
            1.0,
            &Utc,
            &|a: &str, b: &str| a.cmp(b),
        );
        assert_eq!(one.len(), 1);
    }

    #[test]
    fn reads_back_only_event_reminders() {
        assert!(read_event_reminders(Some("not json")).is_empty());
        assert!(read_event_reminders(Some("{\"a\":1}")).is_empty());
        assert!(read_event_reminders(None).is_empty());
        let kept = read_event_reminders(Some(
            r#"[{"id":"task-1","at":1},{"id":"event:x","at":"no"},{"id":"event:y","at":2}]"#,
        ));
        assert_eq!(kept.len(), 1);
    }
}
