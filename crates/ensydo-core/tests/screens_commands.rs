//! The command palette's screen (6mdGTUh4): the open task's commands and the app's, in the web's
//! order (`workspace/commands.svelte.ts` `taskCommands`, `appCommands`).
#![cfg(feature = "screens")]

use ensydo_core::screens::commands::{self, Command};
use ensydo_core::screens::zone::Tz;
use ensydo_core::screens::{Cx, Language};
use ensydo_kernel::view::{ListOwners, Record, ViewData, ViewOptions, project};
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

fn the_list(id: &str, name: &str, extra: &Value) -> Record {
    let mut f = json!({ "name": name, "inbox": id == "inbox", "order": id });
    if let (Some(f), Some(e)) = (f.as_object_mut(), extra.as_object()) {
        f.extend(e.clone());
    }
    record("list", id, id, &f)
}

fn item(id: &str, list: &str, fields: &Value) -> Record {
    let mut f = json!({ "kind": "task", "title": id, "order": id });
    if let (Some(f), Some(e)) = (f.as_object_mut(), fields.as_object()) {
        f.extend(e.clone());
    }
    record("item", id, list, &f)
}

fn view(with_inbox: bool) -> ViewData {
    let watched = IndexMap::new();
    let mut records = vec![
        the_list("l1", "Work", &json!({})),
        the_list("l2", "", &json!({})),
        the_list("r", "Gym", &json!({ "forRoutine": true })),
        item("a", "l1", &json!({})),
        item(
            "done",
            "l1",
            &json!({ "completedAt": "2026-12-03T10:00:00.000Z", "cancelled": true,
                "start": { "date": "2026-12-03", "time": null } }),
        ),
        item("n", "l1", &json!({ "kind": "note" })),
        item(
            "gone",
            "l1",
            &json!({ "deletedAt": "2026-12-04T10:00:00.000Z" }),
        ),
    ];
    if with_inbox {
        records.push(the_list("inbox", "Inbox", &json!({})));
    }
    project(
        records,
        &ViewOptions {
            inbox_name: "Inbox",
            me: Some("u1"),
            watched: &watched,
            owners: &ListOwners::default(),
            german: false,
        },
    )
}

fn cx(today: &str) -> Cx {
    Cx {
        now: 1_781_000_000_000.0,
        today: today.into(),
        tz: Tz::named("Europe/Berlin"),
        me: Some("u1".into()),
        inbox_name: "Inbox".into(),
        language: Language::default(),
        week_start: 1,
        email: None,
        people: std::sync::Arc::default(),
        emails: std::sync::Arc::default(),
    }
}

/// Each command as a short line, to compare the order.
fn lines(task: Option<&str>, today: &str) -> Vec<String> {
    commands::build(&view(true), &cx(today), task)
        .commands
        .iter()
        .map(|c| match c {
            Command::Complete { done, .. } => format!("complete done={done}"),
            Command::WontDo { .. } => "wontDo".into(),
            Command::Date { day, start } => format!("date {day:?} {start}"),
            Command::Duplicate { .. } => "duplicate".into(),
            Command::Priority { level } => format!("priority {level}"),
            Command::Move { list_id, name, .. } => format!("move {list_id} {name:?}"),
            Command::NewTask => "newTask".into(),
            Command::Go { place, list_id } => format!("go {place} {list_id:?}"),
            Command::Settings => "settings".into(),
        })
        .collect()
}

#[test]
fn without_a_task_only_the_apps_commands_with_the_hidden_views_left_out() {
    let got = lines(None, "2026-12-17");
    assert_eq!(
        got,
        vec![
            "newTask",
            "go inbox Some(\"inbox\")",
            "go today None",
            "go upcoming None",
            "go habits None",
            "go calendar None",
            "go updates None",
            "go reminders None",
            "go activity None",
            "go completed None",
            "settings",
        ]
    );
    // No Inbox: no Go to Inbox.
    let none = commands::build(&view(false), &cx("2026-12-17"), None);
    assert!(
        !none
            .commands
            .iter()
            .any(|c| matches!(c, Command::Go { place, .. } if place == "inbox"))
    );
}

#[test]
fn an_open_task_has_its_commands_first_in_the_webs_order() {
    // A Thursday: next week is Monday, 4 days on.
    let got = lines(Some("a"), "2026-12-17");
    assert_eq!(
        got[..13],
        [
            "complete done=false",
            "wontDo",
            "date Today {\"days\":0}",
            "date Tomorrow {\"days\":1}",
            "date NextWeek {\"days\":4}",
            "duplicate",
            "priority 0",
            "priority 1",
            "priority 2",
            "priority 3",
            // Every other list (not its own, not a routine's), the Inbox first.
            "move inbox \"Inbox\"",
            "move l2 \"\"",
            "newTask",
        ]
    );
    assert!(commands::build(&view(true), &cx("2026-12-17"), Some("a")).commands[0].is_task());
    assert!(!Command::NewTask.is_task());
}

#[test]
fn a_done_task_given_up_with_a_date_reopens_and_can_lose_its_date() {
    let got = lines(Some("done"), "2026-12-21");
    // Done: this one reopens it; given up already: no Won't do; with a start: No date. On a
    // Monday, next week is a week on.
    assert_eq!(
        got[..5],
        [
            "complete done=true",
            "date Today {\"days\":0}",
            "date Tomorrow {\"days\":1}",
            "date NextWeek {\"days\":7}",
            "date None null",
        ]
    );
}

#[test]
fn a_note_or_a_task_gone_has_none() {
    for id in ["n", "gone", "nowhere"] {
        assert_eq!(
            lines(Some(id), "2026-12-17"),
            lines(None, "2026-12-17"),
            "{id}"
        );
    }
}

#[test]
fn the_shell_reads_each_by_its_kind() {
    let c = commands::build(&view(true), &cx("2026-12-17"), Some("a"));
    let j = serde_json::to_value(&c).unwrap_or_default();
    assert_eq!(
        j["commands"][0],
        json!({ "kind": "complete", "done": false, "words": ["cmd_complete"] })
    );
    assert_eq!(
        j["commands"][4],
        json!({ "kind": "date", "day": "nextWeek", "start": { "days": 4 } })
    );
    assert_eq!(
        j["commands"][10],
        json!({ "kind": "move", "listId": "inbox", "name": "Inbox", "words": ["cmd_move"] })
    );
    assert_eq!(
        j["commands"][13],
        json!({ "kind": "go", "place": "inbox", "listId": "inbox" })
    );
    assert_eq!(j["commands"][14], json!({ "kind": "go", "place": "today" }));
}

#[test]
fn only_its_task_changes_it() {
    let t = |id: &str| json!({ "id": id }).as_object().cloned().unwrap_or_default();
    assert!(commands::concerns(Some("a"), &t("a")));
    assert!(!commands::concerns(Some("a"), &t("b")));
    assert!(!commands::concerns(None, &t("a")));
}
