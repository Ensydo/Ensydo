//! The engine's pure helpers (sync/trash_mark.rs, sync/storage.rs). Their TS tests
//! (`sync/trash-mark.test.ts`, `sync/storage.test.ts`) run on the WASM shim as well.
#![cfg(test)]

use ensydo_kernel::sync::storage::{LocalRecord, is_cold, parent_of, with_start};
use ensydo_kernel::sync::trash_mark::{in_trash, trash_flipped, trash_mark, trash_parent_id};
use serde_json::{Value, json};

fn record(id: &str, space: &str, payload: Value) -> LocalRecord {
    LocalRecord {
        id: id.into(),
        space_id: space.into(),
        key_id: "master".into(),
        payload: match payload {
            Value::Object(p) => Some(p),
            _ => None,
        },
        seq: 0,
        dirty: false,
        rev: 0,
        synced: None,
        pending: None,
        sent: Vec::new(),
    }
}

#[test]
fn marks_the_trash_as_ts() {
    let task = record(
        "t",
        "l",
        json!({"type":"item","t":"1","fields":{"deletedAt":"2026-01-01"}}),
    );
    let comment = record(
        "c",
        "l",
        json!({"type":"comment","t":"1","fields":{"item":"t"}}),
    );
    let elsewhere = record(
        "c2",
        "p",
        json!({"type":"comment","t":"1","fields":{"item":"t"}}),
    );
    let list = record(
        "l",
        "l",
        json!({"type":"list","t":"1","fields":{"deletedAt":"x"}}),
    );
    let copy = record(
        "x",
        "l",
        json!({"type":"list","t":"1","fields":{"deletedAt":"x"}}),
    );
    assert!(in_trash(&task.id, &task.space_id, task.payload.as_ref()));
    assert!(in_trash(&list.id, &list.space_id, list.payload.as_ref()));
    assert!(!in_trash(&copy.id, &copy.space_id, copy.payload.as_ref()));
    assert_eq!(trash_parent_id(comment.payload.as_ref()), Some("t"));
    assert!(trash_mark(&comment, Some(&task)));
    assert!(!trash_mark(&elsewhere, Some(&task)));
    assert!(!trash_mark(&comment, None));
    let restored = json!({"type":"item","t":"2","fields":{"deletedAt":null}});
    assert!(trash_flipped(
        task.payload.as_ref(),
        restored.as_object().unwrap()
    ));
    assert!(!trash_flipped(None, restored.as_object().unwrap()));
}

#[test]
fn reads_records_as_ts() {
    let old = record(
        "t",
        "l",
        json!({"type":"item","t":"1","fields":{"due":"2026-01-02","parent":"p","completedAt":"2026-01-01T00:00:00.000Z"}}),
    );
    let read = with_start(old).unwrap();
    let fields = &read.payload.as_ref().unwrap()["fields"];
    assert_eq!(fields["start"], "2026-01-02");
    assert!(fields.get("due").is_none());
    assert_eq!(parent_of(&read), Some("p"));
    assert!(is_cold(&read, "2026-02-01"));
    assert!(!is_cold(&read, "2025-12-01"));
}
