//! Port of the TS core's `sync/trash-mark.ts`: the trash mark a pushed record carries
//! (`PushRecord.trashed`). Tested by `sync/trash-mark.test.ts` on the WASM shim.

use serde_json::Value;

use crate::js::cmp_utf16;
use crate::merge::{Obj, time_of};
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

/// Whether a record of this type can be in the trash on its own (a list aside).
#[must_use]
pub(crate) fn has_own_trash(p: &Obj) -> bool {
    OWN_TRASH.contains(&kind(p))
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
    trashed_by(r, parent).is_some()
}

/// The record whose `deletedAt` has this one in the trash: itself, or its parent.
fn trashed_by<'r>(r: &'r LocalRecord, parent: Option<&'r LocalRecord>) -> Option<&'r LocalRecord> {
    if in_trash(&r.id, &r.space_id, r.payload.as_ref()) {
        return Some(r);
    }
    // TS's `!!of`: an empty parent ID is none.
    let of = trash_parent_id(r.payload.as_ref()).filter(|of| !of.is_empty())?;
    parent.filter(|parent| {
        parent.id == of
            && parent.space_id == r.space_id
            && in_trash(&parent.id, &parent.space_id, parent.payload.as_ref())
    })
}

/// Whether a record the server has goes out as trashed anew (`PushRecord.trashed_anew`): it (or
/// its parent) went into the trash here after the last version synced.
#[must_use]
pub fn trashed_anew(r: &LocalRecord, parent: Option<&LocalRecord>) -> bool {
    r.seq > 0 && trashed_by(r, parent).is_some_and(deleted_at_set_here)
}

/// Whether a record's `deletedAt` was set here after the last version synced, which is known: by
/// that version's own time for it, which its base keeps (`merge_base`) unless it's the newest one
/// in it. A base from before that has only the newest, so an edit elsewhere can hide a change.
#[must_use]
pub fn deleted_at_set_here(r: &LocalRecord) -> bool {
    let (Some(p), Some(synced)) = (r.payload.as_ref().filter(|_| r.dirty), &r.synced) else {
        return false;
    };
    let synced = synced
        .get("ts")
        .and_then(|ts| ts.get("deletedAt"))
        .or_else(|| synced.get("t"))
        .and_then(Value::as_str)
        .unwrap_or("");
    cmp_utf16(&time_of(p, "deletedAt"), synced).is_gt()
}

/// `trashFlipped`: a write that takes a task or habit into the trash or out of it.
#[must_use]
pub fn trash_flipped(before: Option<&Obj>, after: &Obj) -> bool {
    if kind(after) != "item" && kind(after) != "habit" {
        return false;
    }
    before.is_some_and(|b| kind(b) == kind(after) && deleted(Some(b)) != deleted(Some(after)))
}
