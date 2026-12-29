//! Activity (`screens::activity`, mRBdsDZS) on a core: the history of the user's lists as
//! cards, a filter as a new key over the same kept history, and a change read while it shows
//! joining the timeline.
#![cfg(feature = "screens")]
#![expect(
    clippy::unwrap_used,
    clippy::panic,
    reason = "a test: a panic fails it"
)]

use ensydo_core::screens::activity::{ActivityScreen, Filters, Kind};
use ensydo_core::screens::{self, Language, Screen, ScreenKey};
use ensydo_core::{Answer, Core, Effect, Event, Request, StorageOp};
use ensydo_kernel::sync::storage::LocalRecord;
use serde_json::{Value, json};

/// 2026-12-15 12:00 in Berlin.
const NOON: i64 = 1_797_332_400_000;
const HOUR: f64 = 3_600_000.0;

fn record(id: &str, space: &str, payload: &Value) -> LocalRecord {
    LocalRecord {
        id: id.into(),
        space_id: space.into(),
        key_id: "k1".into(),
        payload: payload.as_object().cloned(),
        seq: 1,
        dirty: false,
        rev: 1,
        synced: None,
        pending: None,
        sent: Vec::new(),
    }
}

fn list(id: &str, name: &str) -> LocalRecord {
    record(
        id,
        id,
        &json!({ "type": "list", "schema": 4, "t": "00000000100aadev1",
                 "fields": { "name": name, "order": id } }),
    )
}

fn task(id: &str, list: &str, title: &str) -> LocalRecord {
    record(
        id,
        list,
        &json!({ "type": "item", "schema": 4, "t": "00000000100aadev1",
                 "fields": { "kind": "task", "title": title, "order": id, "deletedAt": null } }),
    )
}

/// A history chunk by `by` in `list`: `entries` of `[item, kind, hours ago]`.
fn chunk(id: &str, list: &str, by: &str, entries: &[(&str, &str, f64)]) -> LocalRecord {
    #[expect(clippy::cast_precision_loss, reason = "a time in ms: under 2^53")]
    let noon = NOON as f64;
    let entries: Vec<Value> = entries
        .iter()
        .map(|(item, k, ago)| json!({ "at": noon - ago * HOUR, "item": item, "k": k }))
        .collect();
    record(
        id,
        list,
        &json!({ "type": "log", "schema": 4, "by": by, "t": "00000000100aadev1", "entries": entries }),
    )
}

/// The read of every record among `requests` (asked after the spaces' own).
fn asked_all(requests: &[Request]) -> u32 {
    requests
        .iter()
        .find_map(|r| match (&r.effect, r.id) {
            (Effect::Storage(StorageOp::All), Some(id)) => Some(id),
            _ => None,
        })
        .unwrap_or_else(|| panic!("{requests:?}"))
}

fn asked(requests: &[Request]) -> (u32, StorageOp) {
    requests
        .iter()
        .find_map(|r| match (&r.effect, r.id) {
            (Effect::Storage(op), Some(id)) => Some((id, op.clone())),
            _ => None,
        })
        .unwrap()
}

fn key(filters: Filters) -> ScreenKey {
    ScreenKey::Activity { filters, limit: 0 }
}

fn model(core: &Core, key: &ScreenKey) -> ActivityScreen {
    match core.screen(key) {
        Some(Screen::Activity(s)) => (**s).clone(),
        other => panic!("no Activity: {other:?}"),
    }
}

fn lines(s: &ActivityScreen) -> Vec<String> {
    s.cards
        .iter()
        .flat_map(|c| {
            c.lines.iter().map(|l| {
                format!(
                    "{} {} {}",
                    c.item,
                    l.kind,
                    l.by.as_ref().map_or("?", |p| p.id.as_str())
                )
            })
        })
        .collect()
}

/// A core with l1 (shared with bob) and l2, their tasks and history, Activity shown as `shown`.
fn started(shown: &ScreenKey) -> Core {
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
        server: None,
        email: None,
    }));
    let (id, _) = asked(&out);
    let all = core.resolve(id, Answer::Meta { value: None }).unwrap();
    let show = core.update(Event::Screens(screens::Event::Show { key: shown.clone() }));
    let (id, op) = asked(&show);
    assert_eq!(
        op,
        StorageOp::GetMeta {
            key: "spaces".into()
        }
    );
    let spaces = json!([
        { "id": "u1", "kind": "personal", "role": "owner", "members": 1 },
        { "id": "l1", "kind": "list", "role": "owner", "members": 2 },
    ]);
    core.resolve(
        id,
        Answer::Meta {
            value: Some(spaces.to_string()),
        },
    )
    .unwrap();
    let id = asked_all(&all);
    core.resolve(
        id,
        Answer::Records {
            records: vec![
                list("l1", "Home"),
                list("l2", "Work"),
                task("t1", "l1", "Paint the fence"),
                task("t2", "l2", "Send the report"),
                chunk(
                    "g1",
                    "l1",
                    "bob",
                    &[("t1", "created", 3.0), ("t1", "completed", 1.0)],
                ),
                chunk("g2", "l2", "u1", &[("t2", "created", 2.0)]),
            ],
        },
    )
    .unwrap();
    core
}

// @feature:history.activity
#[test]
fn everything_in_my_lists_by_me_and_others_newest_first() {
    let all = key(Filters::default());
    let core = started(&all);
    let s = model(&core, &all);
    // A card per task (or list) per day; a list's own making is history too.
    assert_eq!(
        lines(&s),
        [
            "t1 completed bob",
            "t1 created bob",
            "t2 created u1",
            "l2 created u1",
            "l1 created ?"
        ]
    );
    assert_eq!(s.cards[0].task.as_ref().unwrap().title, "Paint the fence");
    let people: Vec<_> = s.people.iter().map(|p| p.person.id.as_str()).collect();
    assert_eq!(people, ["u1", "bob"]);
    let lists: Vec<_> = s.lists.iter().map(|l| l.name.as_str()).collect();
    assert_eq!(lists, ["Home", "Work"]);
    assert!(s.any && !s.filtering && s.empty.is_none());
}

#[test]
fn a_filter_is_a_new_key_over_the_same_history() {
    let all = key(Filters::default());
    let mut core = started(&all);
    let bob_done = key(Filters {
        people: vec!["bob".into()],
        kinds: vec![Kind::Completed],
        ..Filters::default()
    });
    // (The records aren't read again: the history kept for the shown key is.)
    let out = core.update(Event::Screens(screens::Event::Show {
        key: bob_done.clone(),
    }));
    assert!(
        !out.iter()
            .any(|r| matches!(r.effect, Effect::Storage(StorageOp::All))),
        "{out:?}"
    );
    core.update(Event::Screens(screens::Event::Hide { key: all }));
    let s = model(&core, &bob_done);
    assert_eq!(lines(&s), ["t1 completed bob"]);
    assert!(s.filtering && s.people[1].chosen);

    let work = key(Filters {
        lists: vec!["l2".into()],
        query: "REPORT".into(),
        ..Filters::default()
    });
    core.update(Event::Screens(screens::Event::Show { key: work.clone() }));
    assert_eq!(lines(&model(&core, &work)), ["t2 created u1"]);
}

// @feature:tasks.activity
#[test]
fn a_tasks_own_history_leaves_out_the_others_and_its_comments() {
    let t1 = key(Filters {
        task: "t1".into(),
        ..Filters::default()
    });
    let mut core = started(&t1);
    let out = core.update(Event::Screens(screens::Event::Changed {
        ids: vec!["g3".into()],
    }));
    let (id, _) = asked(&out);
    core.resolve(
        id,
        Answer::Many {
            records: vec![Some(chunk(
                "g3",
                "l1",
                "u1",
                &[("t1", "comment", 0.5), ("t2", "completed", 0.4)],
            ))],
        },
    )
    .unwrap();
    let s = model(&core, &t1);
    assert_eq!(lines(&s), ["t1 completed bob", "t1 created bob"]);
    assert!(s.empty.is_none() && !s.more);
    assert_eq!(s.total, Some(2));
    // (The shell writes it as `task`.)
    assert_eq!(
        serde_json::to_value(&t1).unwrap(),
        json!({ "screen": "activity", "task": "t1" })
    );
}

#[test]
fn a_change_read_while_it_shows_joins_the_timeline() {
    let all = key(Filters::default());
    let mut core = started(&all);
    let out = core.update(Event::Screens(screens::Event::Changed {
        ids: vec!["g3".into()],
    }));
    let (id, op) = asked(&out);
    assert!(matches!(op, StorageOp::GetMany { .. }), "{op:?}");
    core.resolve(
        id,
        Answer::Many {
            records: vec![Some(chunk("g3", "l2", "u1", &[("t2", "completed", 0.5)]))],
        },
    )
    .unwrap();
    let s = model(&core, &all);
    assert_eq!(lines(&s)[..2], ["t2 completed u1", "t2 created u1"]);
    assert_eq!(s.cards.len(), 4);
}

#[test]
fn the_key_reads_as_the_shell_writes_it() {
    let k: ScreenKey = serde_json::from_value(json!({
        "screen": "activity", "people": ["bob"], "kinds": ["comment"], "query": "x", "limit": 120
    }))
    .unwrap();
    assert_eq!(
        k,
        ScreenKey::Activity {
            filters: Filters {
                people: vec!["bob".into()],
                kinds: vec![Kind::Comment],
                query: "x".into(),
                ..Filters::default()
            },
            limit: 120,
        }
    );
    assert_eq!(
        serde_json::to_value(key(Filters::default())).unwrap(),
        json!({ "screen": "activity" })
    );
}
