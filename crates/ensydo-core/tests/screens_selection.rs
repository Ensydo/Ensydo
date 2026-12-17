//! The selection's screen (wACw0oRv): what the bulk bar shows for the tasks selected (the web's
//! `SelectionBar.svelte` facts over `sel.pickedTasks`).
#![cfg(feature = "screens")]

use ensydo_core::screens::selection::{self, Selection};
use ensydo_kernel::view::{Record, ViewData, ViewOptions, project};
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

fn the_list(id: &str) -> Record {
    record(
        "list",
        id,
        id,
        &json!({ "name": id, "inbox": id == "inbox", "order": "a0" }),
    )
}

fn item(id: &str, list: &str, fields: &Value) -> Record {
    let mut f = json!({ "kind": "task", "title": id, "order": id });
    if let (Some(f), Some(e)) = (f.as_object_mut(), fields.as_object()) {
        f.extend(e.clone());
    }
    record("item", id, list, &f)
}

fn view() -> ViewData {
    let watched = IndexMap::new();
    project(
        vec![
            the_list("inbox"),
            the_list("l1"),
            the_list("l2"),
            item(
                "a",
                "l1",
                &json!({ "pinnedAt": "2026-12-01T10:00:00.000Z" }),
            ),
            item(
                "b",
                "l1",
                &json!({ "pinnedAt": "2026-12-02T10:00:00.000Z" }),
            ),
            item(
                "c",
                "l1",
                &json!({ "completedAt": "2026-12-03T10:00:00.000Z" }),
            ),
            item("d", "l2", &json!({})),
            item("n", "l2", &json!({ "kind": "note" })),
            item(
                "gone",
                "l1",
                &json!({ "deletedAt": "2026-12-04T10:00:00.000Z" }),
            ),
        ],
        &ViewOptions {
            inbox_name: "Inbox",
            me: Some("u1"),
            watched: &watched,
        },
    )
}

fn of(ids: &[&str]) -> Selection {
    let ids: Vec<String> = ids.iter().map(|s| (*s).to_owned()).collect();
    selection::build(&view(), &ids)
}

#[test]
fn one_list_all_pinned() {
    assert_eq!(
        of(&["b", "a"]),
        Selection {
            ids: vec!["b".into(), "a".into()],
            list_id: Some("l1".into()),
            open: 2,
            pinned: true,
            to_note: true,
            to_task: false,
        }
    );
}

#[test]
fn several_lists_some_done_not_all_pinned() {
    assert_eq!(
        of(&["a", "c", "d"]),
        Selection {
            ids: vec!["a".into(), "c".into(), "d".into()],
            list_id: None,
            open: 2,
            pinned: false,
            to_note: true,
            to_task: false,
        }
    );
}

#[test]
fn deleted_and_unknown_tasks_drop_out() {
    assert_eq!(
        of(&["gone", "c", "nope"]),
        Selection {
            ids: vec!["c".into()],
            list_id: Some("l1".into()),
            open: 0,
            pinned: false,
            to_note: false,
            to_task: false,
        }
    );
    assert_eq!(of(&["gone"]), Selection::default());
}

#[test]
fn its_json_is_what_the_shell_reads() {
    assert_eq!(
        serde_json::to_value(of(&["a", "d"])).ok(),
        Some(
            json!({ "ids": ["a", "d"], "listId": null, "open": 2, "pinned": false,
                    "toNote": true, "toTask": false })
        )
    );
}

#[test]
fn notes_among_them_offer_turning_into_tasks() {
    let s = of(&["n", "c"]);
    // The done task stays as it is: only the note turns.
    assert!(s.to_task);
    assert!(!s.to_note);
    let s = of(&["n", "d"]);
    assert!(s.to_task && s.to_note);
}
