//! `own-edits.ts`: the user's own edits from another of their devices, just made (a card on the
//! other open devices says what changed), worked out from what a sync brings in: every value's
//! HLC stamp ends in the ID of the device that wrote it. Tests:
//! `packages/core/src/own-edits.test.ts` (on the shim) and the unit tests below.
//!
//! Edits are JSON in the TS's `OwnEdit` shape (`device`, `listId`, `itemId`, `at`, `changes`;
//! a change is `kind`, then `field`, `old` and `new`, or `to`).

use indexmap::IndexMap;
use serde_json::{Map, Value};

use crate::hlc::parse_hlc;
use crate::js::{canonical_json, num_value, truthy};
use crate::merge::{Obj, time_of};
use crate::repo::parse_date;
use crate::sync::shell::Received;

/// `OWN_EDIT_FIELDS`: the task fields whose change is worth telling.
pub const OWN_EDIT_FIELDS: [&str; 10] = [
    "title",
    "body",
    "start",
    "deadline",
    "reminders",
    "repeat",
    "priority",
    "tags",
    "section",
    "assignee",
];

/// `OWN_EDIT_LIVE_MS`: how old an edit may be when it arrives and still count as "right now".
pub const OWN_EDIT_LIVE_MS: f64 = 120_000.0;

/// `same`: equal as canonical JSON, a missing value as `null`.
fn same(a: Option<&Value>, b: Option<&Value>) -> bool {
    canonical_json(a.unwrap_or(&Value::Null)) == canonical_json(b.unwrap_or(&Value::Null))
}

/// A stamp's device and wall time (ms).
#[derive(Clone)]
struct Own {
    device: String,
    wall: f64,
}

fn fields(p: &Obj) -> Obj {
    p.get("fields")
        .and_then(Value::as_object)
        .cloned()
        .unwrap_or_default()
}

fn change(kind: &str) -> Value {
    let mut o = Map::new();
    o.insert("kind".into(), kind.into());
    Value::Object(o)
}

fn edit(p: &Own, list_id: &str, item_id: &str, changes: Vec<Value>) -> Value {
    let mut o = Map::new();
    o.insert("device".into(), p.device.clone().into());
    o.insert("listId".into(), list_id.into());
    o.insert("itemId".into(), item_id.into());
    o.insert("at".into(), num_value(p.wall));
    o.insert("changes".into(), Value::Array(changes));
    Value::Object(o)
}

/// `own-edits.ts` `ownEditsFrom`: the edits in records a sync brought in that one of the user's
/// other devices (`is_device`, not `here`) made within `live_ms` of `now`, and not before
/// `since` (ms). One per record, its newest change's device and time.
#[must_use]
pub fn own_edits_from(
    received: &[Received],
    is_device: impl Fn(&str) -> bool,
    here: &str,
    now: f64,
    live_ms: f64,
    since: f64,
) -> Vec<Value> {
    // `Math.max`: NaN when either is.
    let from = if (now - live_ms).is_nan() || since.is_nan() {
        f64::NAN
    } else {
        (now - live_ms).max(since)
    };
    let own = |ts: &str| -> Option<Own> {
        if ts.is_empty() {
            return None;
        }
        let p = parse_hlc(ts).ok()?;
        if p.device == here || !is_device(&p.device) {
            return None;
        }
        #[expect(
            clippy::cast_precision_loss,
            reason = "ms since the epoch, within 2^53"
        )]
        let wall = p.wall as f64;
        (wall >= from || from.is_nan()).then_some(Own {
            device: p.device,
            wall,
        })
    };
    let mut out = Vec::new();
    for r in received {
        match r.after.get("type").and_then(Value::as_str) {
            Some("item") => {
                if let Some(e) = item_edit(r, &own) {
                    out.push(e);
                }
            }
            Some("comment") => {
                let f = fields(&r.after);
                if r.before.is_some() || truthy(f.get("deletedAt")) {
                    continue;
                }
                let Some(p) = own(r.after.get("t").and_then(Value::as_str).unwrap_or("")) else {
                    continue;
                };
                // A moved task's comments are copies with their first time: not new.
                let created = f
                    .get("createdAt")
                    .and_then(Value::as_str)
                    .map_or(f64::NAN, parse_date);
                if created < from {
                    continue;
                }
                let item = f.get("item").and_then(Value::as_str).unwrap_or("");
                out.push(edit(&p, &r.space_id, item, vec![change("comment")]));
            }
            _ => {}
        }
    }
    out
}

fn item_edit(r: &Received, own: &impl Fn(&str) -> Option<Own>) -> Option<Value> {
    let after = &r.after;
    let f = fields(after);
    let at = |p: &Own, changes| edit(p, &r.space_id, &r.id, changes);
    let before = r
        .before
        .as_ref()
        .filter(|b| b.get("type").and_then(Value::as_str) == Some("item"));
    let Some(before) = before else {
        // New here: made on that device, or moved there from another list (a copy, which keeps
        // its values' times: the move's is formerIds').
        let moved = f
            .get("formerIds")
            .and_then(Value::as_array)
            .is_some_and(|a| !a.is_empty());
        let p = own(&time_of(after, if moved { "formerIds" } else { "title" }))?;
        if truthy(f.get("deletedAt")) {
            return None;
        }
        if moved {
            let mut c = Map::new();
            c.insert("kind".into(), "moved".into());
            c.insert("to".into(), r.space_id.clone().into());
            return Some(at(&p, vec![Value::Object(c)]));
        }
        // A repeating task's done occurrence.
        if truthy(f.get("completedAt")) {
            let kind = if truthy(f.get("cancelled")) {
                "cancelled"
            } else {
                "completed"
            };
            return Some(at(&p, vec![change(kind)]));
        }
        return Some(at(&p, vec![change("created")]));
    };
    let was = fields(before);
    let mut changes = Vec::new();
    let mut newest: Option<(Own, String)> = None;
    let mut changed = |name: &str| {
        let ts = time_of(after, name);
        if ts <= time_of(before, name) || same(was.get(name), f.get(name)) {
            return false;
        }
        let Some(p) = own(&ts) else {
            return false;
        };
        if newest.as_ref().is_none_or(|(_, t)| ts > *t) {
            newest = Some((p, ts));
        }
        true
    };
    if changed("completedAt") {
        let kind = if !truthy(f.get("completedAt")) {
            "reopened"
        } else if truthy(f.get("cancelled")) {
            "cancelled"
        } else {
            "completed"
        };
        changes.push(change(kind));
    }
    if changed("deletedAt") {
        let kind = if truthy(f.get("deletedAt")) {
            "deleted"
        } else {
            "restored"
        };
        changes.push(change(kind));
    }
    for name in OWN_EDIT_FIELDS {
        if changed(name) {
            let mut c = Map::new();
            let kind = if name == "assignee" {
                "assigned"
            } else {
                "edited"
            };
            c.insert("kind".into(), kind.into());
            c.insert("field".into(), name.into());
            c.insert("old".into(), was.get(name).cloned().unwrap_or(Value::Null));
            c.insert("new".into(), f.get(name).cloned().unwrap_or(Value::Null));
            changes.push(Value::Object(c));
        }
    }
    let (p, _) = newest?;
    (!changes.is_empty()).then(|| at(&p, changes))
}

fn kind_of(c: &Value) -> &str {
    c.get("kind").and_then(Value::as_str).unwrap_or("")
}

/// `changeKey`: what a later change of the same thing replaces.
fn change_key(c: &Value) -> String {
    match kind_of(c) {
        "edited" | "assigned" => format!(
            "f:{}",
            c.get("field")
                .and_then(Value::as_str)
                .unwrap_or("undefined")
        ),
        "completed" | "cancelled" | "reopened" => "done".to_owned(),
        "deleted" | "restored" => "trash".to_owned(),
        k => k.to_owned(),
    }
}

fn is_done(kind: &str) -> bool {
    kind == "completed" || kind == "cancelled"
}

/// `undoes`: whether `b` takes back `a` (done, then open again; trashed, then restored).
fn undoes(a: &Value, b: &Value) -> bool {
    let (a, b) = (kind_of(a), kind_of(b));
    if a == "deleted" || a == "restored" {
        a != b
    } else {
        is_done(a) != is_done(b)
    }
}

/// `own-edits.ts` `foldOwnEdits`: edits folded together by task, in the order they first came,
/// each field's first value before and last after; a change undone in the meantime is left
/// out; a task's last device and time count.
#[must_use]
pub fn fold_own_edits(edits: &[Value]) -> Vec<Value> {
    let mut by_task: IndexMap<String, Obj> = IndexMap::new();
    for e in edits {
        let Some(e) = e.as_object() else { continue };
        let item = e.get("itemId").and_then(Value::as_str).unwrap_or("");
        let new_changes = e
            .get("changes")
            .and_then(Value::as_array)
            .cloned()
            .unwrap_or_default();
        let Some(had) = by_task.get_mut(item) else {
            by_task.insert(item.to_owned(), e.clone());
            continue;
        };
        let mut changes = had
            .get("changes")
            .and_then(Value::as_array)
            .cloned()
            .unwrap_or_default();
        for c in new_changes {
            let key = change_key(&c);
            match changes.iter().position(|x| change_key(x) == key) {
                None => changes.push(c),
                Some(i) => {
                    if matches!(kind_of(&c), "edited" | "assigned") {
                        if let Some(Value::Object(x)) = changes.get_mut(i) {
                            match c.get("new") {
                                Some(n) => x.insert("new".into(), n.clone()),
                                None => x.remove("new"),
                            };
                        }
                    } else if changes.get(i).is_some_and(|x| undoes(x, &c)) {
                        changes.remove(i);
                    } else if let Some(x) = changes.get_mut(i) {
                        *x = c;
                    }
                }
            }
        }
        had.insert("changes".into(), Value::Array(changes));
        had.insert(
            "device".into(),
            e.get("device").cloned().unwrap_or(Value::Null),
        );
        let at = |o: &Obj| o.get("at").and_then(Value::as_f64).unwrap_or(f64::NAN);
        // `Math.max`: NaN when either is.
        let (a, b) = (at(had), at(e));
        let max = if a.is_nan() || b.is_nan() {
            f64::NAN
        } else {
            a.max(b)
        };
        had.insert("at".into(), num_value(max));
    }
    by_task
        .into_values()
        .map(|mut e| {
            let settled: Vec<Value> = e
                .get("changes")
                .and_then(Value::as_array)
                .into_iter()
                .flatten()
                .filter(|c| c.get("new").is_none() || !same(c.get("old"), c.get("new")))
                .cloned()
                .collect();
            e.insert("changes".into(), Value::Array(settled));
            Value::Object(e)
        })
        .collect()
}

#[cfg(test)]
mod tests {
    use serde_json::json;

    use super::*;
    use crate::hlc::{HlcParts, format_hlc};

    fn stamp(wall: u64, device: &str) -> String {
        format_hlc(&HlcParts {
            wall,
            counter: 0,
            device: device.into(),
        })
    }

    fn obj(v: Value) -> Obj {
        match v {
            Value::Object(o) => o,
            _ => Map::new(),
        }
    }

    const NOW: f64 = 1_000_000.0;

    fn edits(r: &[Received]) -> Vec<Value> {
        own_edits_from(
            r,
            |d| d == "phone" || d == "here",
            "here",
            NOW,
            OWN_EDIT_LIVE_MS,
            0.0,
        )
    }

    #[test]
    fn tells_my_other_devices_live_edits() {
        let before = obj(json!({ "type": "item", "t": stamp(900_000, "here"),
            "fields": { "title": "a", "priority": 0 } }));
        let after = obj(json!({ "type": "item", "t": stamp(900_000, "here"),
            "ts": { "title": stamp(990_000, "phone") },
            "fields": { "title": "b", "priority": 0 } }));
        let r = Received {
            space_id: "L".into(),
            id: "t".into(),
            before: Some(before),
            after,
            seq: None,
        };
        assert_eq!(
            edits(std::slice::from_ref(&r)),
            vec![
                json!({ "device": "phone", "listId": "L", "itemId": "t", "at": 990_000.0,
                "changes": [{ "kind": "edited", "field": "title", "old": "a", "new": "b" }] })
            ]
        );
        // Too old, or from this device: nothing.
        assert!(
            own_edits_from(
                std::slice::from_ref(&r),
                |_| true,
                "phone",
                NOW,
                OWN_EDIT_LIVE_MS,
                0.0
            )
            .is_empty()
        );
        assert!(own_edits_from(&[r], |_| true, "here", NOW, 1000.0, 0.0).is_empty());
    }

    #[test]
    fn a_nan_since_takes_no_edit_out_as_math_max_does() {
        let r = Received {
            space_id: "L".into(),
            id: "t".into(),
            before: None,
            after: obj(
                json!({ "type": "item", "t": stamp(1, "phone"), "fields": { "title": "a" } }),
            ),
            seq: None,
        };
        let out = own_edits_from(&[r], |_| true, "here", NOW, OWN_EDIT_LIVE_MS, f64::NAN);
        assert_eq!(out.len(), 1);
    }

    #[test]
    fn new_moved_and_done_occurrences() {
        let new = |fields: Value| Received {
            space_id: "L".into(),
            id: "t".into(),
            before: None,
            after: obj(json!({ "type": "item", "t": stamp(990_000, "phone"), "fields": fields })),
            seq: None,
        };
        let kinds = |r| edits(&[r])[0]["changes"].clone();
        assert_eq!(
            kinds(new(json!({ "title": "a" }))),
            json!([{ "kind": "created" }])
        );
        assert_eq!(
            kinds(new(json!({ "title": "a", "formerIds": ["x"] }))),
            json!([{ "kind": "moved", "to": "L" }])
        );
        assert_eq!(
            kinds(new(
                json!({ "title": "a", "completedAt": "2026-01-01", "cancelled": true })
            )),
            json!([{ "kind": "cancelled" }])
        );
    }

    #[test]
    fn folds_by_task_and_drops_what_was_undone() {
        let e = |at: f64, changes: Value| json!({ "device": "phone", "listId": "L", "itemId": "t", "at": at, "changes": changes });
        let folded = fold_own_edits(&[
            e(
                1.0,
                json!([{ "kind": "edited", "field": "title", "old": "a", "new": "b" }, { "kind": "completed" }]),
            ),
            e(
                3.0,
                json!([{ "kind": "edited", "field": "title", "old": "b", "new": "c" }, { "kind": "reopened" }]),
            ),
            e(2.0, json!([{ "kind": "deleted" }])),
        ]);
        assert_eq!(
            folded,
            vec![e(
                3.0,
                json!([{ "kind": "edited", "field": "title", "old": "a", "new": "c" }, { "kind": "deleted" }])
            )]
        );
        let back = fold_own_edits(&[
            e(
                1.0,
                json!([{ "kind": "edited", "field": "title", "old": "a", "new": "b" }]),
            ),
            e(
                2.0,
                json!([{ "kind": "edited", "field": "title", "old": "b", "new": "a" }]),
            ),
        ]);
        assert_eq!(back, vec![e(2.0, json!([]))]);
    }
}
