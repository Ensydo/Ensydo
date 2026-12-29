//! What a paired watch shows (`apps/web` `native/snapshot.ts`, its `today`, `upcoming`, `inbox`
//! and `lists`): which tasks, in which order, and how much of each.
#![cfg(feature = "screens")]
#![expect(
    clippy::unwrap_used,
    clippy::panic,
    reason = "a test: a panic fails it"
)]

use ensydo_core::screens::row::AreaName;
use ensydo_core::screens::watch::{Watch, WatchTask};
use ensydo_core::screens::{self, Language, Screen, ScreenKey};
use ensydo_core::{Answer, Core, Effect, Event, StorageOp};
use ensydo_kernel::sync::storage::LocalRecord;
use serde_json::{Value, json};

/// 2026-12-15 12:00 in Berlin.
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

fn list(id: &str, fields: &Value) -> LocalRecord {
    record(id, id, "list", fields)
}

/// A task of list `space`, titled as its id unless `fields` say otherwise.
fn task(id: &str, space: &str, fields: &Value) -> LocalRecord {
    let mut f = json!({ "kind": "task", "title": id, "order": "b" });
    f.as_object_mut()
        .unwrap()
        .extend(fields.as_object().unwrap().clone());
    record(id, space, "item", &f)
}

fn on(date: &str) -> Value {
    json!({ "date": date, "time": null })
}

fn watch(records: Vec<LocalRecord>) -> Watch {
    let mut core = Core::new();
    let ask = |out: &[ensydo_core::Request], meta: bool| {
        out.iter()
            .find_map(|r| match (&r.effect, r.id) {
                (Effect::Storage(op), Some(id))
                    if matches!(op, StorageOp::GetMeta { .. }) == meta =>
                {
                    Some(id)
                }
                _ => None,
            })
            .unwrap()
    };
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
    let out = core
        .resolve(ask(&out, true), Answer::Meta { value: None })
        .unwrap();
    core.update(Event::Screens(screens::Event::Show {
        key: ScreenKey::Watch,
    }));
    core.resolve(ask(&out, false), Answer::Records { records })
        .unwrap();
    match core.screens().shown().get(&ScreenKey::Watch) {
        Some(Screen::Watch(w)) => w.as_ref().clone(),
        other => panic!("{other:?}"),
    }
}

fn ids(tasks: &[WatchTask]) -> Vec<&str> {
    tasks.iter().map(|t| t.id.as_str()).collect()
}

#[test]
fn today_and_the_next_days_by_the_first_of_start_and_deadline() {
    let w = watch(vec![
        list("home", &json!({ "name": "Home", "order": "a" })),
        list(
            "gone",
            &json!({ "name": "Gone", "order": "b", "deletedAt": "2026-12-01T00:00:00.000Z" }),
        ),
        list(
            "old",
            &json!({ "name": "Old", "order": "c", "archivedAt": "2026-12-01T00:00:00.000Z" }),
        ),
        task("today", "home", &json!({ "start": on("2026-12-15") })),
        task(
            "urgent",
            "home",
            &json!({ "start": on("2026-12-15"), "priority": 3, "order": "c" }),
        ),
        task(
            "late",
            "home",
            &json!({ "start": on("2026-12-20"), "deadline": on("2026-12-14") }),
        ),
        task(
            "tomorrow",
            "home",
            &json!({ "start": { "date": "2026-12-16", "time": "09:30" } }),
        ),
        task("last", "home", &json!({ "deadline": on("2026-12-22") })),
        task("beyond", "home", &json!({ "start": on("2026-12-23") })),
        task("undated", "home", &json!({})),
        task(
            "someday",
            "home",
            &json!({ "start": on("2026-12-15"), "someday": true }),
        ),
        task(
            "done",
            "home",
            &json!({ "start": on("2026-12-15"), "completedAt": "2026-12-15T08:00:00.000Z" }),
        ),
        task(
            "trash",
            "home",
            &json!({ "start": on("2026-12-15"), "deletedAt": "2026-12-15T08:00:00.000Z" }),
        ),
        task("in-gone", "gone", &json!({ "start": on("2026-12-15") })),
        task("in-old", "old", &json!({ "start": on("2026-12-15") })),
    ]);
    assert_eq!(ids(&w.today), ["late", "urgent", "today"]);
    assert_eq!(ids(&w.upcoming), ["tomorrow", "last"]);
    let [late, urgent, _] = w.today.as_slice() else {
        panic!()
    };
    assert!(late.late && !urgent.late);
    assert_eq!(late.due.as_ref().unwrap().date, "2026-12-14");
    // What it's ticked for is its start, not the deadline it's listed by.
    assert_eq!(late.occ, "2026-12-20");
    assert_eq!(urgent.priority, 3);
    let next = w.upcoming.first().unwrap().due.as_ref().unwrap();
    assert_eq!((next.days, next.time.as_deref()), (1, Some("09:30")));
    assert_eq!(w.upcoming.last().unwrap().occ, "");
    // Midnight in Berlin.
    assert_eq!(w.next_day_at, Some(1_797_375_600_000));
}

#[test]
fn the_inbox_is_its_top_level_tasks_by_section() {
    let section = |id: &str, order: &str| {
        record(
            id,
            "inbox",
            "section",
            &json!({ "name": id, "order": order }),
        )
    };
    let w = watch(vec![
        list("inbox", &json!({ "name": "", "inbox": true, "order": "a" })),
        section("second", "b"),
        section("first", "a"),
        task("s2", "inbox", &json!({ "section": "second", "order": "a" })),
        task("s1", "inbox", &json!({ "section": "first", "order": "z" })),
        task("lost", "inbox", &json!({ "section": "gone", "order": "d" })),
        task("top", "inbox", &json!({ "order": "c" })),
        task("sub", "inbox", &json!({ "parent": "top", "order": "a" })),
        task("later", "inbox", &json!({ "someday": true, "order": "e" })),
        task(
            "ticked",
            "inbox",
            &json!({ "completedAt": "2026-12-15T08:00:00.000Z", "order": "f" }),
        ),
        task(
            "left",
            "inbox",
            &json!({ "parent": "ticked", "order": "f" }),
        ),
        task("note", "inbox", &json!({ "kind": "note", "order": "a" })),
    ]);
    assert_eq!(ids(&w.inbox), ["top", "lost", "later", "left", "s1", "s2"]);
}

#[test]
fn a_tasks_details_are_its_start() {
    let long = "é".repeat(250);
    let line = |text: &str, order: &str, done: bool| json!({ "t": "0000000070000dev1", "fields": { "text": text, "order": order, "done": done } });
    let lines = json!({
        "l1": line("[Milk](https://example.com)", "b", false),
        "l2": line("Bread", "a", true),
        "l3": line("  ", "c", false),
        "l4": line("Eggs", "d", false),
        "l5": line("Tea", "e", false),
        "l6": line("Salt", "f", false),
    });
    let today = on("2026-12-15");
    let w = watch(vec![
        list("home", &json!({ "name": "Home", "order": "a" })),
        task(
            "a",
            "home",
            &json!({ "start": today, "order": "a", "body": "# Buy\n\n- **now**",
                     "title": "See [the shop](https://example.com)",
                     "checklistMode": true, "checklist": lines }),
        ),
        task(
            "b",
            "home",
            &json!({ "start": today, "order": "b", "body": long, "title": long, "checklist": lines }),
        ),
        task("c", "home", &json!({ "start": today, "order": "c" })),
    ]);
    let [a, b, c] = w.today.as_slice() else {
        panic!("{:?}", ids(&w.today))
    };
    assert_eq!(a.title, "See the shop");
    assert_eq!(a.notes.as_deref(), Some("Buy now"));
    let list = a.checklist.as_ref().unwrap();
    let texts: Vec<_> = list
        .lines
        .iter()
        .map(|l| (l.text.as_str(), l.done))
        .collect();
    assert_eq!(
        texts,
        [
            ("Milk", false),
            ("Eggs", false),
            ("Tea", false),
            ("Salt", false)
        ]
    );
    assert_eq!((list.done, list.total), (1, 5));
    assert_eq!(b.title.chars().count(), 200);
    let notes = b.notes.as_ref().unwrap();
    assert!(notes.ends_with('…') && notes.chars().count() == 201);
    // (Lines from when it had a checklist, now shown as its description.)
    assert_eq!(b.checklist, None);
    assert_eq!((&c.notes, &c.checklist), (&None, &None));
}

#[test]
fn its_clock_is_the_settings() {
    let at = |fields: &Value| {
        watch(vec![
            list("u1", &json!({ "name": "Inbox" })),
            record("s1", "u1", "settings", fields),
        ])
        .time_format
    };
    assert_eq!(at(&json!({})), "auto");
    assert_eq!(at(&json!({ "timeFormat": "24" })), "24");
}

#[test]
fn lists_are_the_inbox_and_the_sidebars_with_their_areas() {
    let w = watch(vec![
        list("inbox", &json!({ "name": "", "inbox": true, "order": "z" })),
        list(
            "work",
            &json!({ "name": "Work", "kind": "area", "order": "b" }),
        ),
        list(
            "play",
            &json!({ "name": "Play", "kind": "area", "order": "a" }),
        ),
        list(
            "bugs",
            &json!({ "name": "Bugs", "parent": "work", "order": "a" }),
        ),
        list(
            "chess",
            &json!({ "name": "Chess", "parent": "play", "order": "b" }),
        ),
        list(
            "routine",
            &json!({ "name": "Run", "forRoutine": true, "order": "a" }),
        ),
    ]);
    let named = |name: &str| Some(AreaName::Named { name: name.into() });
    let lists: Vec<_> = w
        .lists
        .iter()
        .map(|l| (l.id.as_str(), l.name.as_str(), l.inbox, l.area.clone()))
        .collect();
    assert_eq!(
        lists,
        [
            ("inbox", "", true, None),
            ("chess", "Chess", false, named("Play")),
            ("bugs", "Bugs", false, named("Work")),
        ]
    );
}

#[test]
fn it_holds_only_so_many() {
    let mut records = vec![list(
        "inbox",
        &json!({ "name": "", "inbox": true, "order": "a" }),
    )];
    for i in 0..150 {
        let order = format!("b{i:03}");
        records.push(task(
            &format!("t{i:03}"),
            "inbox",
            &json!({ "start": on("2026-12-15"), "order": order }),
        ));
        records.push(task(
            &format!("u{i:03}"),
            "inbox",
            &json!({ "start": on("2026-12-16"), "order": order }),
        ));
        records.push(list(
            &format!("l{i:03}"),
            &json!({ "name": "L", "order": order }),
        ));
    }
    let w = watch(records);
    assert_eq!(
        (
            w.today.len(),
            w.upcoming.len(),
            w.inbox.len(),
            w.lists.len()
        ),
        (60, 100, 60, 50)
    );
    assert_eq!(w.today.last().unwrap().id, "t059");
}
