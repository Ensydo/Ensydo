//! The calendars against the web: `fixtures/calendars.fixture.json`, written by
//! `apps/web/src/lib/rust-calendar-today-fixtures.test.ts` from the real `calendars.svelte.ts`
//! (`refreshAfter`, `retryAfter`, `Calendars.between` split by `coversDay`) and
//! `calendar-fetch.ts` (`calendarLink`), and Settings' `normalizeCalendarUrl` and
//! `shortCalendarUrl` (`calendars.ts`). Today's cases run through the core: started in the
//! case's zone, the calendar records loaded, their files answered as kept, Today and Upcoming
//! shown, and the alarms' event reminders against `eventReminders`
//! (`@feature:calendars.notifications`).
#![cfg(feature = "screens")]
#![expect(
    clippy::unwrap_used,
    clippy::panic,
    reason = "the helpers outside #[test] fns; a panic fails the test"
)]

use ensydo_core::screens::calendars::{
    calendar_link, normalize_calendar_url, refresh_after, retry_after, short_calendar_url,
};
use ensydo_core::screens::{self, Language, Screen, ScreenKey};
use ensydo_core::{Answer, CachedCalendar, Core, Effect, Event, StorageOp};
use ensydo_kernel::sync::storage::LocalRecord;
use serde_json::{Value, json};

fn fixture() -> Value {
    let text = include_str!("../fixtures/calendars.fixture.json");
    serde_json::from_str(text).unwrap()
}

/// `start` sent and the kept screens' read answered (nothing kept): the requests that follow, the
/// read of every record among them.
fn started(core: &mut Core, start: Event) -> Vec<ensydo_core::Request> {
    let out = core.update(start);
    let id = out
        .iter()
        .find_map(|r| match (&r.effect, r.id) {
            (Effect::Storage(StorageOp::GetMeta { .. }), Some(id)) => Some(id),
            _ => None,
        })
        .unwrap_or_else(|| panic!("{out:?}"));
    core.resolve(id, Answer::Meta { value: None }).unwrap()
}

#[test]
fn calendars_are_due_again_as_on_the_web() {
    let f = fixture();
    for c in f["refreshAfter"].as_array().unwrap() {
        let (id, at) = (c["id"].as_str().unwrap(), c["at"].as_i64().unwrap());
        assert_eq!(refresh_after(id, at), c["ms"].as_i64().unwrap(), "{c}");
    }
    for c in f["retryAfter"].as_array().unwrap() {
        let error = c["error"].as_str().unwrap();
        assert_eq!(retry_after(error), c["ms"].as_i64().unwrap(), "{c}");
    }
}

#[test]
fn links_are_fetched_as_on_the_web() {
    for c in fixture()["links"].as_array().unwrap() {
        let got = calendar_link(c["raw"].as_str().unwrap());
        let href = c["href"].as_str();
        assert_eq!(got.is_some(), href.is_some(), "{c}");
        if c["exact"].as_bool().unwrap() {
            assert_eq!(got.as_deref(), href, "{c}");
        }
    }
}

#[test]
fn links_are_stored_and_shown_short_as_on_the_web() {
    for c in fixture()["links"].as_array().unwrap() {
        let raw = c["raw"].as_str().unwrap();
        let stored = normalize_calendar_url(raw);
        assert_eq!(stored.as_deref(), c["stored"].as_str(), "{c}");
        let short = short_calendar_url(stored.as_deref().unwrap_or(raw));
        assert_eq!(short, c["short"].as_str().unwrap(), "{c}");
    }
}

fn record(c: &Value) -> LocalRecord {
    let mut fields = c.clone();
    let fields = fields.as_object_mut().unwrap();
    for k in ["id", "body"] {
        fields.remove(k);
    }
    LocalRecord {
        id: c["id"].as_str().unwrap().into(),
        space_id: "p1".into(),
        key_id: "k1".into(),
        payload: json!({ "type": "calendar", "schema": 4, "t": "0000000070000dev1",
                         "fields": fields })
        .as_object()
        .cloned(),
        seq: 1,
        dirty: false,
        rev: 1,
        synced: None,
        pending: None,
        sent: Vec::new(),
    }
}

/// The read of every record among `requests` (asked after the spaces' own).
fn asked_all(requests: &[ensydo_core::Request]) -> u32 {
    requests
        .iter()
        .find_map(|r| match (&r.effect, r.id) {
            (Effect::Storage(StorageOp::All), Some(id)) => Some(id),
            _ => None,
        })
        .unwrap_or_else(|| panic!("{requests:?}"))
}

fn storage_ask(out: &[ensydo_core::Request]) -> (u32, StorageOp) {
    let found: Vec<_> = out
        .iter()
        .filter_map(|r| match (&r.effect, r.id) {
            (Effect::Storage(op), Some(id)) => Some((id, op.clone())),
            _ => None,
        })
        .collect();
    let [one] = &found[..] else { panic!("{out:?}") };
    one.clone()
}

#[test]
fn today_and_upcoming_show_the_events_the_web_shows() {
    let f = fixture();
    let calendars = f["calendars"].as_array().unwrap();
    for case in f["cases"].as_array().unwrap() {
        let name = case["name"].as_str().unwrap();
        let now = case["now"].as_i64().unwrap();
        let mut core = Core::new();
        let out = started(
            &mut core,
            Event::Screens(screens::Event::Start {
                now,
                zone: case["zone"].as_str().unwrap().into(),
                me: Some("u1".into()),
                inbox_name: "Inbox".into(),
                language: Language {
                    language: "en".into(),
                    day_first: true,
                },
                week_starts_on: None,
                server: None,
                email: None,
            }),
        );
        let id = asked_all(&out);
        for key in [ScreenKey::today(), ScreenKey::upcoming(), ScreenKey::Alarms] {
            core.update(Event::Screens(screens::Event::Show { key }));
        }
        let out = core
            .resolve(
                id,
                Answer::Records {
                    records: calendars.iter().map(record).collect(),
                },
            )
            .unwrap();
        let (id, StorageOp::Calendars) = storage_ask(&out) else {
            panic!("{name}: {out:?}")
        };
        // Kept and fetched just now: shown, not fetched
        let kept = calendars
            .iter()
            .map(|c| CachedCalendar {
                id: c["id"].as_str().unwrap().into(),
                url: c["source"]["url"].as_str().unwrap().into(),
                body: c["body"].as_str().unwrap().as_bytes().to_vec(),
                fetched_at: now,
                ..CachedCalendar::default()
            })
            .collect();
        let out = core
            .resolve(id, Answer::Calendars { calendars: kept })
            .unwrap();
        assert!(
            !out.iter()
                .any(|r| matches!(r.effect, Effect::Calendar(_)) && r.id.is_some()),
            "{name}: {out:?}"
        );
        let Some(Screen::Today(today)) = core.screen(&ScreenKey::today()) else {
            panic!("{name}")
        };
        let got = serde_json::to_value(&today.events).unwrap();
        for part in ["chips", "rows"] {
            assert_eq!(got[part], case["events"][part], "{name}: {part}");
        }
        // Upcoming: the week by day, each day's events seen from it (`ScheduleBlock` with 7 days).
        let Some(Screen::Upcoming(upcoming)) = core.screen(&ScreenKey::upcoming()) else {
            panic!("{name}")
        };
        let got = serde_json::to_value(&upcoming.events.days).unwrap();
        assert_eq!(got, case["upcoming"], "{name}: upcoming");
        // @feature:calendars.notifications
        let Some(Screen::Alarms(alarms)) = core.screen(&ScreenKey::Alarms) else {
            panic!("{name}")
        };
        let got: Vec<Value> = alarms
            .events
            .iter()
            .map(|e| json!({ "id": e.id, "at": e.at, "title": e.title, "allDay": e.all_day, "calendar": e.calendar }))
            .collect();
        let want: Vec<Value> = case["events"]["reminders"]
            .as_array()
            .unwrap()
            .iter()
            .map(|r| json!({ "id": r["id"], "at": r["at"], "title": r["title"], "allDay": r["allDay"], "calendar": r["calendar"] }))
            .collect();
        assert!(!want.is_empty(), "{name}: the fixture names no reminder");
        assert_eq!(got, want, "{name}: event reminders");
    }
}

/// A record of `kind` in space `space` (a list, a task).
fn item(id: &str, space: &str, kind: &str, fields: &Value) -> LocalRecord {
    LocalRecord {
        id: id.into(),
        space_id: space.into(),
        key_id: "k1".into(),
        payload: json!({ "type": kind, "schema": 4, "t": "0000000070000dev1", "fields": fields })
            .as_object()
            .cloned(),
        seq: 1,
        dirty: false,
        rev: 1,
        synced: None,
        pending: None,
        sent: Vec::new(),
    }
}

/// Upcoming by date as the web shows it (`withEventDays`): each day's events under that day's
/// group, above its tasks, a day with events and no tasks a group of its own, in date order
/// (6zRmgfRH, JYUtw1eS).
// @feature:calendars.events-under-day
#[test]
fn upcoming_by_date_puts_each_day_s_events_under_it_as_on_the_web() {
    let f = fixture();
    let c = &f["upcomingByDay"];
    let calendar = &c["calendar"];
    let now = c["now"].as_i64().unwrap();
    for (n, state) in c["states"].as_array().unwrap().iter().enumerate() {
        let mut core = Core::new();
        let out = started(
            &mut core,
            Event::Screens(screens::Event::Start {
                now,
                zone: c["zone"].as_str().unwrap().into(),
                me: Some("u1".into()),
                inbox_name: "Inbox".into(),
                language: Language {
                    language: "en".into(),
                    day_first: true,
                },
                week_starts_on: None,
                server: None,
                email: None,
            }),
        );
        let id = asked_all(&out);
        core.update(Event::Screens(screens::Event::Show {
            key: ScreenKey::upcoming(),
        }));
        let mut records = vec![
            record(calendar),
            item("l", "l", "list", &json!({ "name": "L", "order": "a" })),
        ];
        for t in state["tasks"].as_array().unwrap() {
            records.push(item(
                t["id"].as_str().unwrap(),
                "l",
                "item",
                &json!({ "kind": "task", "title": t["title"], "order": t["id"],
                        "start": { "date": t["date"], "time": null } }),
            ));
        }
        let out = core.resolve(id, Answer::Records { records }).unwrap();
        let (id, StorageOp::Calendars) = storage_ask(&out) else {
            panic!("{out:?}")
        };
        let kept = vec![CachedCalendar {
            id: calendar["id"].as_str().unwrap().into(),
            url: calendar["source"]["url"].as_str().unwrap().into(),
            body: calendar["body"].as_str().unwrap().as_bytes().to_vec(),
            fetched_at: now,
            ..CachedCalendar::default()
        }];
        core.resolve(id, Answer::Calendars { calendars: kept })
            .unwrap();
        let Some(Screen::Upcoming(u)) = core.screen(&ScreenKey::upcoming()) else {
            panic!("{n}")
        };
        assert!(u.events.by_day, "{n}");
        let groups = serde_json::to_value(&u.groups).unwrap();
        let got: Vec<Value> = groups
            .as_array()
            .unwrap()
            .iter()
            .map(|g| {
                let date = g["date"].as_str();
                let events: Vec<&str> = u
                    .events
                    .days
                    .iter()
                    .filter(|d| Some(d.date.as_str()) == date)
                    .flat_map(|d| d.chips.iter().chain(&d.rows))
                    .map(|e| e.title.as_str())
                    .collect();
                let tasks: Vec<&Value> = g["rows"]
                    .as_array()
                    .unwrap()
                    .iter()
                    .map(|r| &r["id"])
                    .collect();
                json!({ "date": date, "events": events, "tasks": tasks })
            })
            .collect();
        assert_eq!(Value::Array(got), state["groups"], "{n}");
    }
}
