//! What the phone gives the watch app, worked out of a projected view (mirrors the Capacitor
//! app's snapshot, `apps/web/src/lib/native/snapshot.ts`).
#![cfg(feature = "screens")]
#![expect(clippy::unwrap_used, reason = "tests: a panic fails the test")]

use ensydo_core::screens::Cx;
use ensydo_core::screens::watch::{self, MAX_INBOX, MAX_LISTS, Watch, WatchCount};
use ensydo_core::screens::zone::Tz;
use ensydo_kernel::view::{Record, ViewData, ViewOptions, project};
use ensydo_types::protocol::SpaceInfo;
use indexmap::IndexMap;
use serde_json::{Value, json};

fn record(kind: &str, id: &str, space: &str, fields: &Value) -> Record {
    Record {
        id: id.into(),
        space_id: space.into(),
        payload: json!({ "type": kind, "schema": 4, "t": "00000000100aa", "fields": fields })
            .as_object()
            .cloned(),
    }
}

fn the_list(id: &str, name: &str, order: &str) -> Record {
    record(
        "list",
        id,
        id,
        &json!({ "name": name, "inbox": id == "inbox", "order": order, "deletedAt": null }),
    )
}

fn item(id: &str, list: &str, fields: &Value) -> Record {
    let mut f = json!({ "kind": "task", "title": id, "order": id });
    f.as_object_mut()
        .unwrap()
        .extend(fields.as_object().unwrap().clone());
    record("item", id, list, &f)
}

fn on(date: &str) -> Value {
    json!({ "date": date, "time": null })
}

fn view(records: Vec<Record>) -> ViewData {
    let watched = IndexMap::new();
    project(
        records,
        &ViewOptions {
            inbox_name: "Inbox",
            me: Some("u1"),
            watched: &watched,
        },
    )
}

fn built_with(records: Vec<Record>, spaces: &[SpaceInfo]) -> Watch {
    let cx = Cx {
        now: 1_781_000_000_000.0,
        today: "2026-12-15".into(),
        tz: Tz::named("Europe/Berlin"),
        me: Some("u1".into()),
        inbox_name: "Inbox".into(),
        language: ensydo_core::screens::Language::default(),
        week_start: 1,
        email: None,
        people: std::sync::Arc::default(),
        emails: std::sync::Arc::default(),
    };
    watch::build(&view(records), spaces, None, &cx)
}

fn built(records: Vec<Record>) -> Watch {
    built_with(records, &[])
}

fn ids(tasks: &[watch::WatchTask]) -> Vec<&str> {
    tasks.iter().map(|t| t.task.id.as_str()).collect()
}

/// What a task says of its date: the day's word and the time; `None`: nothing.
fn said(t: &watch::WatchTask) -> Value {
    let v = serde_json::to_value(t).unwrap();
    json!([
        v.pointer("/due/word"),
        v.pointer("/due/time"),
        v.get("late")
    ])
}

// @feature:capture.watch
#[test]
fn today_and_the_next_days() {
    let w = built(vec![
        the_list("inbox", "Inbox", "a0"),
        the_list("work", "Work", "a1"),
        item("late", "work", &json!({ "start": on("2026-12-14") })),
        item(
            "timed",
            "work",
            &json!({ "start": { "date": "2026-12-15", "time": "14:30" }, "priority": 2 }),
        ),
        item(
            "deadline",
            "work",
            &json!({ "start": on("2026-12-20"), "deadline": on("2026-12-15") }),
        ),
        item(
            "tomorrow",
            "work",
            &json!({ "start": { "date": "2026-12-16", "time": "08:00" } }),
        ),
        item("week", "work", &json!({ "start": on("2026-12-22") })),
        item("later", "work", &json!({ "start": on("2026-12-23") })),
        item(
            "done",
            "work",
            &json!({ "start": on("2026-12-15"), "completedAt": 5 }),
        ),
        item(
            "someday",
            "work",
            &json!({ "deadline": on("2026-12-15"), "someday": true }),
        ),
        item(
            "note",
            "work",
            &json!({ "start": on("2026-12-15"), "kind": "note" }),
        ),
    ]);
    assert_eq!(ids(&w.today), ["late", "deadline", "timed"]);
    assert_eq!(ids(&w.upcoming), ["tomorrow", "week"]);
    assert_eq!(w.upcoming[0].date, "2026-12-16");
    // Overdue ones say their day, the others only a time: their day is the heading.
    assert_eq!(said(&w.today[0]), json!(["yesterday", null, true]));
    assert_eq!(said(&w.today[1]), json!([null, null, false]));
    let time = |t: &watch::WatchTask| t.due.due.as_ref().unwrap().time.clone();
    assert_eq!(time(&w.today[2]).as_deref(), Some("14:30"));
    assert_eq!(time(&w.upcoming[0]).as_deref(), Some("08:00"));
    assert!(!w.upcoming[0].due.late);
    assert_eq!(w.upcoming[1].due.due, None);
    // The box ticks off the start's day.
    assert_eq!(w.today[1].task.occ, "2026-12-20");
    assert!(w.inbox.is_empty());
    assert_eq!(w.time_format, "auto");
}

// @feature:capture.watch
#[test]
fn the_inbox_as_its_list_has_it() {
    let w = built(vec![
        the_list("inbox", "Inbox", "a0"),
        record(
            "section",
            "s2",
            "inbox",
            &json!({ "name": "Second", "order": "b" }),
        ),
        record(
            "section",
            "s1",
            "inbox",
            &json!({ "name": "First", "order": "a" }),
        ),
        item("a", "inbox", &json!({ "section": "s2" })),
        item("b", "inbox", &json!({ "section": "s1" })),
        item(
            "c",
            "inbox",
            &json!({ "start": on("2026-12-15"), "someday": false }),
        ),
        item("d", "inbox", &json!({ "section": "gone" })),
        item("sub", "inbox", &json!({ "parent": "c" })),
        item("orphan", "inbox", &json!({ "parent": "done" })),
        item("done", "inbox", &json!({ "completedAt": 5 })),
        // Each other's parents, which a merge can leave: one is on top.
        item("x", "inbox", &json!({ "parent": "y" })),
        item("y", "inbox", &json!({ "parent": "x" })),
    ]);
    assert_eq!(ids(&w.inbox), ["c", "d", "orphan", "x", "b", "a"]);
    // In the Inbox today's says so.
    assert_eq!(said(&w.inbox[0]), json!(["today", null, false]));
    assert_eq!(w.inbox[1].due.due, None);
    assert_eq!(w.inbox[1].date, "");
}

// @feature:capture.watch
#[test]
fn a_tasks_details_are_short() {
    let w = built(vec![
        the_list("inbox", "Inbox", "a0"),
        item(
            "a",
            "inbox",
            &json!({ "body": "ä".repeat(300), "title": "**Bold** plan" }),
        ),
        item(
            "b",
            "inbox",
            &json!({
                "body": "One\n\n- two",
                "checklistMode": true,
                "checklist": {
                    "l1": { "fields": { "text": "First", "done": true, "order": "a" } },
                    "l2": { "fields": { "text": " ", "done": false, "order": "b" } },
                    "l3": { "fields": { "text": "Third", "done": false, "order": "c" } },
                    "l4": { "fields": { "text": "4", "done": true, "order": "d" } },
                    "l5": { "fields": { "text": "5", "done": false, "order": "e" } },
                    "l6": { "fields": { "text": "6", "done": false, "order": "f" } },
                },
            }),
        ),
        item("c", "inbox", &json!({})),
    ]);
    assert_eq!(w.inbox[0].notes, format!("{}…", "ä".repeat(200)));
    assert_eq!(w.inbox[0].checklist_count, None);
    assert_eq!(w.inbox[1].notes, "One two");
    let lines: Vec<(&str, bool)> = w.inbox[1]
        .checklist
        .iter()
        .map(|l| (l.text.as_str(), l.done))
        .collect();
    assert_eq!(
        lines,
        [
            ("Third", false),
            ("5", false),
            ("6", false),
            ("First", true)
        ]
    );
    assert_eq!(
        w.inbox[1].checklist_count,
        Some(WatchCount { done: 2, total: 5 })
    );
    assert_eq!(w.inbox[2].notes, "");
}

// @feature:capture.watch
#[test]
fn the_lists_a_task_can_go_to() {
    let mut records = vec![
        the_list("inbox", "Inbox", "a0"),
        the_list("b", "Books", "a1"),
    ];
    records.extend((0..80).map(|n| item(&format!("t{n:03}"), "inbox", &json!({}))));
    let w = built(records.clone());
    assert_eq!(w.inbox.len(), MAX_INBOX);
    let lists: Vec<(&str, &str, bool)> = w
        .lists
        .iter()
        .map(|l| (l.id.as_str(), l.name.as_str(), l.inbox))
        .collect();
    // The Inbox's name is the shell's word.
    assert_eq!(lists, [("inbox", "", true), ("b", "Books", false)]);
    records.extend((0..80).map(|n| the_list(&format!("l{n}"), "More", "a2")));
    assert_eq!(built(records).lists.len(), MAX_LISTS);
}
