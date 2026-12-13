//! Port of `packages/core/src/sync/trash-mark.ts`: the trash mark a pushed record carries
//! (`PushRecord.trashed`). Tested by `sync/trash-mark.test.ts` on the WASM shim.

use serde_json::Value;

use crate::merge::Obj;
use crate::sync::storage::LocalRecord;

/// `OWN_TRASH`: types with a trash of their own (`deletedAt`).
const OWN_TRASH: [&str; 8] = [
    "item",
    "section",
    "comment",
    "habit",
    "habitCategory",
    "calendar",
    "filter",
    "template",
];

fn kind(p: &Obj) -> &str {
    p.get("type").and_then(Value::as_str).unwrap_or("")
}

fn field<'p>(p: &'p Obj, name: &str) -> Option<&'p Value> {
    p.get("fields")?.as_object()?.get(name)
}

/// `deleted`: a payload with a truthy `deletedAt`.
fn deleted(p: Option<&Obj>) -> bool {
    p.and_then(|p| field(p, "deletedAt"))
        .is_some_and(|d| match d {
            Value::String(s) => !s.is_empty(),
            Value::Null | Value::Bool(false) => false,
            Value::Number(n) => n.as_f64().is_some_and(|n| n != 0.0),
            _ => true,
        })
}

/// `inTrash`: in the trash on its own.
#[must_use]
pub fn in_trash(id: &str, space_id: &str, payload: Option<&Obj>) -> bool {
    let Some(p) = payload else {
        return false;
    };
    if kind(p) == "list" {
        return id == space_id && deleted(Some(p));
    }
    OWN_TRASH.contains(&kind(p)) && deleted(Some(p))
}

/// `trashParentId`: the record whose trash this one follows.
#[must_use]
pub fn trash_parent_id(payload: Option<&Obj>) -> Option<&str> {
    let p = payload?;
    let name = match kind(p) {
        "comment" => "item",
        "habitLog" | "habitPrefs" => "habit",
        _ => return None,
    };
    field(p, name)?.as_str()
}

/// `trashMark`: whether the record goes out marked trashed; `parent` is its parent's record.
#[must_use]
pub fn trash_mark(r: &LocalRecord, parent: Option<&LocalRecord>) -> bool {
    if in_trash(&r.id, &r.space_id, r.payload.as_ref()) {
        return true;
    }
    // TS's `!!of`: an empty parent ID is none.
    let Some(of) = trash_parent_id(r.payload.as_ref()).filter(|of| !of.is_empty()) else {
        return false;
    };
    parent.is_some_and(|parent| {
        parent.id == of
            && parent.space_id == r.space_id
            && in_trash(&parent.id, &parent.space_id, parent.payload.as_ref())
    })
}

/// `trashFlipped`: a write that takes a task or habit into the trash or out of it.
#[must_use]
pub fn trash_flipped(before: Option<&Obj>, after: &Obj) -> bool {
    if kind(after) != "item" && kind(after) != "habit" {
        return false;
    }
    before.is_some_and(|b| kind(b) == kind(after) && deleted(Some(b)) != deleted(Some(after)))
}
