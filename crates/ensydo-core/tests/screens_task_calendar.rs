//! Add to calendar (`tasks.add-to-calendar`, the web's `addTaskToCalendar`): a dated task as the
//! event a calendar app takes, with its .ics file; an undated one is none.
#![cfg(feature = "screens")]
#![expect(clippy::unwrap_used, reason = "a test: a panic fails it")]

use ensydo_core::screens::{self, Language, task_calendar};
use ensydo_core::{Answer, Core, Effect, Event, Request, StorageOp};
use ensydo_kernel::sync::storage::LocalRecord;
use serde_json::{Value, json};

const NOON: i64 = 1_797_332_400_000;

fn record(id: &str, space: &str, kind: &str, fields: &Value) -> LocalRecord {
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

/// The read of every record among `requests` (asked after the spaces' own).
fn asked_all(requests: &[Request]) -> u32 {
    requests
        .iter()
        .find_map(|r| match (&r.effect, r.id) {
            (Effect::Storage(StorageOp::All), Some(id)) => Some(id),
            _ => None,
        })
        .unwrap()
}

fn asked(requests: &[Request]) -> u32 {
    requests
        .iter()
        .find_map(|r| match (&r.effect, r.id) {
            (Effect::Storage(_), Some(id)) => Some(id),
            _ => None,
        })
        .unwrap()
}

fn loaded() -> Core {
    let mut core = Core::new();
    let out = core.update(Event::Screens(screens::Event::Start {
        now: NOON,
        zone: "Europe/Berlin".into(),
        me: Some("u1".into()),
        inbox_name: "Inbox".into(),
        language: Language {
            language: "en".into(),
            day_first: true,
        },
        week_starts_on: None,
        server: Some("https://app.ensydo.com".into()),
        email: None,
    }));
    let meta = asked(&out);
    let id = asked_all(&core.resolve(meta, Answer::Meta { value: None }).unwrap());
    core.resolve(
        id,
        Answer::Records {
            records: vec![
                record("list1", "list1", "list", &json!({ "name": "Trip", "order": "a1" })),
                record(
                    "timed",
                    "list1",
                    "item",
                    &json!({ "kind": "task", "title": "Plan [the route](https://x.org)", "order": "b0",
                             "body": "Maps, snacks", "duration": 90,
                             "start": { "date": "2026-12-22", "time": "09:30" } }),
                ),
                record(
                    "allday",
                    "list1",
                    "item",
                    &json!({ "kind": "task", "title": "Pack", "order": "b1",
                             "start": { "date": "2026-12-31", "time": null } }),
                ),
                record(
                    "undated",
                    "list1",
                    "item",
                    &json!({ "kind": "task", "title": "Someday", "order": "b2" }),
                ),
            ],
        },
    )
    .unwrap();
    core
}

fn calendar(core: &Core, id: &str) -> Option<Value> {
    core.task_calendar(task_calendar::CalendarInput {
        id: id.into(),
        now: 1_797_332_400_000.0,
    })
    .map(|t| serde_json::to_value(t).unwrap())
}

#[test]
fn a_timed_task_is_an_event_at_its_local_time() {
    let core = loaded();
    let c = calendar(&core, "timed").unwrap();
    assert_eq!(c["title"], "Plan the route");
    assert_eq!(c["description"], "Maps, snacks");
    assert_eq!(c["allDay"], false);
    // 09:30 in Berlin is 08:30 UTC, for 90 minutes.
    assert_eq!(c["begin"], 1_797_928_200_000_i64);
    assert_eq!(c["end"], 1_797_933_600_000_i64);
    assert_eq!(c["name"], "Plan the route.ics");
    let ics = c["ics"].as_str().unwrap();
    assert!(ics.contains("UID:timed@ensydo\r\n"), "{ics}");
    assert!(ics.contains("DTSTART:20261222T083000Z\r\n"), "{ics}");
    assert!(ics.contains("DESCRIPTION:Maps\\, snacks\r\n"), "{ics}");
}

#[test]
fn a_task_without_a_time_is_all_day_and_an_undated_one_none() {
    let core = loaded();
    let c = calendar(&core, "allday").unwrap();
    assert_eq!(c["allDay"], true);
    // Midnight UTC of the 31st, to the 1st's.
    assert_eq!(c["begin"], 1_798_675_200_000_i64);
    assert_eq!(c["end"], 1_798_761_600_000_i64);
    assert!(
        c["ics"]
            .as_str()
            .unwrap()
            .contains("DTSTART;VALUE=DATE:20261231\r\n")
    );
    assert_eq!(c["description"], Value::Null);
    assert_eq!(calendar(&core, "undated"), None);
    assert_eq!(calendar(&core, "gone"), None);
}
