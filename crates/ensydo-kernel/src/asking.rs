//! A reminder that keeps asking until it's done or put off (BgjFBfdv): a task's `askEvery` field
//! (minutes; null, the default: off) makes each of its reminders, and its snooze, come back that
//! often. Nothing is counted or kept anywhere: the times are worked out from the record as it is,
//! so Done, a snooze or a delete on one device ends them on every device it syncs to, and a
//! restart or a changed clock can't bring a finished task's back.
//!
//! It ends by itself: after [`MAX_TIMES`] more times or [`MAX_MS`], whichever is first, and at the
//! task's next own reminder, which then asks for itself.

use std::collections::BTreeMap;

use serde_json::{Map, Value, json};

use crate::habits::HabitRecord;
use crate::js::truthy;
use crate::reminders::{ReminderError, TimelineEntry, item_reminds, reminder_timeline};
use crate::repo::parse_date;
use crate::zone::Zone;

/// What the apps offer, in minutes.
pub const CHOICES: [i64; 4] = [10, 15, 30, 60];
/// What the switch starts with.
pub const DEFAULT_EVERY: i64 = 10;
/// No more often than this, whatever the record says: Android lets an app's exact alarms through
/// about every 9 minutes while the phone sleeps.
const MIN_EVERY: f64 = 10.0;
/// No rarer than this: it would end before it came back.
const MAX_EVERY: f64 = 360.0;
/// How often a reminder comes back, at most.
pub const MAX_TIMES: u32 = 12;
/// How long after a reminder it still comes back, at most.
pub const MAX_MS: f64 = 6.0 * 3_600_000.0;
/// How far ahead the coming reminders' repeats are worked out: beyond, the reminder itself comes
/// alone, so a daily one doesn't fill the server's schedule and a phone's alarms with hundreds.
const AHEAD_MS: f64 = 7.0 * 86_400_000.0;
const MINUTE_MS: f64 = 60_000.0;

/// How often a task asks, in minutes; `None`: once.
#[must_use]
pub fn ask_every(fields: &Map<String, Value>) -> Option<f64> {
    let n = fields.get("askEvery").and_then(Value::as_f64)?;
    (n > 0.0).then(|| n.floor().clamp(MIN_EVERY, MAX_EVERY))
}

/// How many times a reminder comes back after the first, asking every `every` minutes.
#[must_use]
pub fn times(every: f64) -> u32 {
    let left = (MAX_MS / (every * MINUTE_MS)).floor();
    #[expect(
        clippy::cast_possible_truncation,
        clippy::cast_sign_loss,
        reason = "1 to 36"
    )]
    let left = left.max(0.0) as u32;
    left.min(MAX_TIMES)
}

/// Where a reminder of an asking task stands.
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct Asked {
    /// When it asked first (ms): the reminder itself.
    pub first: f64,
    /// How many times it asked before: 0 for the reminder itself.
    pub before: u32,
    /// When it asks again (ms); `None`: this is the last time.
    pub next: Option<f64>,
}

/// A reminder of the timeline, and where it stands when its task keeps asking.
#[derive(Debug, Clone, PartialEq)]
pub struct Entry {
    /// The reminder; a repeat has the source and the occurrence of the one it repeats.
    pub entry: TimelineEntry,
    /// `None` for a routine's, and a task's that asks once.
    pub asked: Option<Asked>,
}

/// How often an open task asks (ms), and until when it's snoozed (ms; NaN: it isn't).
struct Asks {
    every: f64,
    snoozed: f64,
}

/// [`reminder_timeline`] with the repeats of the tasks that keep asking, in the same order.
///
/// # Errors
/// When `now` isn't a time.
pub fn asking_timeline(
    records: &[HabitRecord<'_>],
    from: f64,
    to: f64,
    now: f64,
    week_start: i64,
    zone: &dyn Zone,
) -> Result<Vec<Entry>, ReminderError> {
    let asks: BTreeMap<&str, Asks> = records
        .iter()
        .filter_map(|r| {
            let p = r
                .payload
                .filter(|p| p.get("type").and_then(Value::as_str) == Some("item"))?;
            let f = p.get("fields").and_then(Value::as_object)?;
            let every = ask_every(f).filter(|_| item_reminds(f))? * MINUTE_MS;
            let snoozed = f
                .get("snoozedUntil")
                .filter(|s| truthy(Some(s)))
                .map_or(f64::NAN, |s| parse_date(s.as_str().unwrap_or("")));
            Some((r.id, Asks { every, snoozed }))
        })
        .collect();
    let plain = |entry| Entry { entry, asked: None };
    if asks.is_empty() {
        let all = reminder_timeline(records, from, to, now, week_start, zone)?;
        return Ok(all.into_iter().map(plain).collect());
    }
    // Wider by as long as one asks: those before `from` whose repeats are in it, and those after
    // `to` that end the ones in it.
    let wide = reminder_timeline(records, from - MAX_MS, to + MAX_MS, now, week_start, zone)?;
    let mut own: BTreeMap<&str, Vec<f64>> = BTreeMap::new();
    for e in &wide {
        if asks.contains_key(e.id.as_str()) {
            own.entry(&e.id).or_default().push(e.at);
        }
    }
    let mut out = Vec::with_capacity(wide.len());
    for (i, e) in wide.iter().enumerate() {
        let Some(a) = asks.get(e.id.as_str()) else {
            out.push(plain(e.clone()));
            continue;
        };
        // One before the snooze: put off, it waits for the snooze's own.
        let put_off = e.at < a.snoozed;
        // Two at the same time (a start's and a deadline's): one of them asks.
        let twin = wide
            .iter()
            .skip(i + 1)
            .take_while(|o| o.at <= e.at)
            .any(|o| o.id == e.id);
        if put_off || twin {
            out.push(plain(e.clone()));
            continue;
        }
        let takes_over = own
            .get(e.id.as_str())
            .and_then(|times| times.iter().copied().find(|&at| at > e.at))
            .unwrap_or(f64::INFINITY);
        let last = if e.at > now + AHEAD_MS {
            0
        } else {
            times(a.every / MINUTE_MS)
        };
        let at = |n: u32| f64::from(n).mul_add(a.every, e.at);
        let asks_at = |n: u32| (n <= last && at(n) < takes_over).then(|| at(n));
        for before in 0..=last {
            let Some(at) = asks_at(before) else { break };
            let asked = Asked {
                first: e.at,
                before,
                next: asks_at(before + 1),
            };
            out.push(Entry {
                entry: TimelineEntry { at, ..e.clone() },
                asked: Some(asked),
            });
        }
    }
    out.retain(|e| e.entry.at >= from && e.entry.at <= to);
    // (Stable: those of one time stay in the timeline's order.)
    out.sort_by(|a, b| {
        let (a, b) = (&a.entry, &b.entry);
        a.at.total_cmp(&b.at)
            .then_with(|| crate::js::cmp_utf16(&a.id, &b.id))
    });
    Ok(out)
}

/// Where the reminder of a task with these `fields` stands that fired at `at` (ms), for a device
/// that was only told the time (Web Push); `None` when none of its reminders is at `at` (any
/// more) or it asks once.
#[must_use]
pub fn asked_at(fields: &Map<String, Value>, at: f64, zone: &dyn Zone) -> Option<Asked> {
    ask_every(fields)?;
    let payload = json!({ "type": "item", "fields": fields });
    let record = HabitRecord {
        id: "",
        space_id: "",
        payload: payload.as_object(),
    };
    asking_timeline(&[record], at, at, at, 1, zone)
        .ok()?
        .into_iter()
        .find_map(|e| e.asked)
}

#[cfg(test)]
mod tests {
    use super::*;

    /// `len` characters from `from` on of a time as ISO.
    fn cut(ms: f64, from: usize, len: usize) -> String {
        let iso = crate::repo::iso_string(ms).unwrap();
        iso.chars().skip(from).take(len).collect()
    }

    /// UTC.
    struct Utc;
    impl Zone for Utc {
        fn local_ms(&self, date: &str, time: &str) -> f64 {
            parse_date(&format!("{date}T{time}:00.000Z"))
        }
        fn local_date(&self, ms: f64) -> String {
            cut(ms, 0, 10)
        }
        fn local_time(&self, ms: f64) -> String {
            cut(ms, 11, 5)
        }
    }

    /// A time of 2026-07-01, or of the day `T` names.
    fn t(s: &str) -> f64 {
        let (date, time) = s.split_once('T').unwrap_or(("2026-07-01", s));
        Utc.local_ms(date, time)
    }

    /// Take the tablets, at 8:00 on 2026-07-01, with `extra` fields.
    fn tablets(extra: &Value) -> Value {
        let mut f = json!({
            "title": "Take the tablets",
            "start": { "date": "2026-07-01", "time": "08:00" },
            "reminders": [0],
            "askEvery": 10,
        });
        for (k, v) in extra.as_object().into_iter().flatten() {
            f[k] = v.clone();
        }
        json!({ "type": "item", "fields": f })
    }

    fn asks(payloads: &[Value], from: &str, to: &str, now: &str) -> Vec<Entry> {
        let ids = ["a", "b"];
        let records: Vec<HabitRecord<'_>> = payloads
            .iter()
            .zip(ids)
            .map(|(p, id)| HabitRecord {
                id,
                space_id: "s",
                payload: p.as_object(),
            })
            .collect();
        asking_timeline(&records, t(from), t(to), t(now), 1, &Utc).unwrap()
    }

    /// The times of `payload`'s reminders from `from` to `to`, as `HH:MM`.
    fn at(payload: Value, from: &str, to: &str, now: &str) -> Vec<String> {
        asks(&[payload], from, to, now)
            .iter()
            .map(|e| cut(e.entry.at, 11, 5))
            .collect()
    }

    #[test]
    fn it_is_off_unless_the_task_says_how_often() {
        for off in [json!(null), json!(0), json!(-10), json!("10"), json!([10])] {
            let task = tablets(&json!({ "askEvery": off }));
            assert_eq!(at(task.clone(), "00:00", "23:00", "07:00"), ["08:00"]);
            assert_eq!(asks(&[task], "00:00", "23:00", "07:00")[0].asked, None);
        }
        let every = |v: Value| ask_every(json!({ "askEvery": v }).as_object().unwrap());
        assert_eq!(every(json!(1)), Some(10.0));
        assert_eq!(every(json!(15.7)), Some(15.0));
        assert_eq!(every(json!(1e9)), Some(360.0));
    }

    #[test]
    fn it_comes_back_and_says_where_it_stands() {
        let all = asks(&[tablets(&json!({}))], "07:00", "08:20", "07:00");
        let asked: Vec<Asked> = all.iter().filter_map(|e| e.asked).collect();
        let first = t("08:00");
        assert_eq!(
            asked,
            [
                Asked {
                    first,
                    before: 0,
                    next: Some(t("08:10"))
                },
                Asked {
                    first,
                    before: 1,
                    next: Some(t("08:20"))
                },
                Asked {
                    first,
                    before: 2,
                    next: Some(t("08:30"))
                },
            ]
        );
        assert!(all.iter().all(|e| e.entry.occ == "2026-07-01"));
    }

    #[test]
    fn it_ends() {
        let day = |every: i64| {
            at(
                tablets(&json!({ "askEvery": every })),
                "00:00",
                "23:59",
                "07:00",
            )
        };
        assert_eq!(
            (day(10).len(), day(10).last().unwrap().as_str()),
            (13, "10:00")
        );
        assert_eq!(
            (day(15).len(), day(15).last().unwrap().as_str()),
            (13, "11:00")
        );
        assert_eq!(
            (day(30).len(), day(30).last().unwrap().as_str()),
            (13, "14:00")
        );
        assert_eq!(
            (day(60).len(), day(60).last().unwrap().as_str()),
            (7, "14:00")
        );
        let last = asks(&[tablets(&json!({}))], "10:00", "23:00", "07:00");
        assert_eq!(last[0].asked.unwrap().next, None);
    }

    #[test]
    fn the_next_reminder_takes_over() {
        // An hour before and at the time: the first asks up to the second.
        let two = tablets(&json!({ "reminders": [-60, 0], "askEvery": 30 }));
        assert_eq!(
            at(two.clone(), "00:00", "08:30", "06:00"),
            ["07:00", "07:30", "08:00", "08:30"]
        );
        let all = asks(&[two], "07:30", "08:00", "06:00");
        assert_eq!(all[0].asked.unwrap().next, None);
        assert_eq!(all[1].asked.unwrap().before, 0);
        // The start's and the deadline's at once: one of them asks.
        let both = tablets(&json!({
            "deadline": { "date": "2026-07-01", "time": "08:00" }, "deadlineReminders": [0],
        }));
        assert_eq!(
            at(both, "00:00", "08:10", "07:00"),
            ["08:00", "08:00", "08:10"]
        );
    }

    #[test]
    fn what_is_done_deleted_or_put_off_asks_no_more() {
        for gone in [
            json!({ "completedAt": "2026-07-01T08:05:00.000Z" }),
            json!({ "deletedAt": "2026-07-01T08:05:00.000Z" }),
            json!({ "start": null }),
        ] {
            assert!(at(tablets(&gone), "00:00", "23:00", "08:06").is_empty());
        }
        // In an hour: nothing until then, and it asks again from there.
        let later = tablets(&json!({ "snoozedUntil": "2026-07-01T09:05:00.000Z" }));
        assert_eq!(at(later, "00:00", "09:20", "08:06"), ["09:05", "09:15"]);
        // A list in the trash.
        let list = json!({ "type": "list", "fields": { "deletedAt": "2026-07-01T08:05:00.000Z" } });
        assert!(asks(&[tablets(&json!({})), list], "00:00", "23:00", "08:06").is_empty());
    }

    #[test]
    fn a_repeating_task_asks_each_day_a_week_ahead() {
        let daily = tablets(
            &json!({ "repeat": { "every": 1, "unit": "day", "freq": "daily", "interval": 1 }, "askEvery": 60 }),
        );
        let all = asks(
            std::slice::from_ref(&daily),
            "2026-07-01T07:00",
            "2026-07-20T23:00",
            "07:00",
        );
        let on = |d: &str| all.iter().filter(|e| e.entry.occ == d).count();
        assert_eq!(
            (on("2026-07-02"), on("2026-07-07"), on("2026-07-09")),
            (7, 7, 1)
        );
        // Done today (moved on to tomorrow): quiet for the rest of today.
        let mut moved = daily;
        moved["fields"]["start"]["date"] = json!("2026-07-02");
        assert!(at(moved, "08:00", "23:00", "08:30").is_empty());
    }

    #[test]
    fn a_push_that_only_says_when_is_placed() {
        let task = tablets(&json!({}));
        let f = task["fields"].as_object().unwrap();
        assert_eq!(asked_at(f, t("08:00"), &Utc).unwrap().before, 0);
        assert_eq!(asked_at(f, t("08:20"), &Utc).unwrap().before, 2);
        assert_eq!(asked_at(f, t("08:21"), &Utc), None);
        assert_eq!(asked_at(f, t("10:10"), &Utc), None);
        let once = tablets(&json!({ "askEvery": null }));
        assert_eq!(
            asked_at(once["fields"].as_object().unwrap(), t("08:00"), &Utc),
            None
        );
    }
}
