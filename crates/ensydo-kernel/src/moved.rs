//! Port of `packages/core/src/repo/moved.ts`: the pure parts the engine uses ([`changed_since`],
//! [`rescued_ids`]), how a kept record merges into its moved copy ([`merge_into_moved`]) and
//! the IDs of moved copies ([`MovedIds`]). What brings a purged task's kept changes over to
//! where it moved (`rejoinMoved`, `moveComment`) is the repo layer's and stays TS.

use serde_json::Value;

use crate::js::{canonical_json, cmp_utf16};
use crate::keys::moved_record_id;
use crate::legacy_labels::old_moved_id;
use crate::merge::{
    MERGE_STRATEGIES, MergeError, Obj, Strategy, merge_base, merge_entry, merge_text, set_fields,
    time_of,
};
use crate::repo::items::CopyIds;
use crate::sync::engine::{Rescued, SyncEngine};
use crate::sync::shell::Shell;
use crate::sync::storage::StorageAdapter;
use crate::sync::transport::Transport;

/// What [`changed_since`] returns: a kept record for `mergeIntoMoved` and its synced version.
#[derive(Debug, Clone, PartialEq)]
pub struct Changed {
    /// The payload with only the changed values (and their times).
    pub payload: Obj,
    /// Its synced version, with no time: whatever is here counts.
    pub synced: Obj,
}

/// `MERGE_STRATEGIES[type][name]`, none (last write wins) if unlisted.
fn strategy_of(record_type: &str, name: &str) -> Option<Strategy> {
    MERGE_STRATEGIES
        .iter()
        .find(|(t, _)| *t == record_type)
        .and_then(|(_, s)| s.iter().find(|(n, _)| *n == name))
        .map(|(_, s)| *s)
}

/// `canonicalJson(a) !== canonicalJson(b)` where either may be `undefined`.
fn differs(a: Option<&Value>, b: Option<&Value>) -> bool {
    match (a, b) {
        (None, None) => false,
        (Some(x), Some(y)) => canonical_json(x) != canonical_json(y),
        _ => true,
    }
}

/// `changedSince`: what a newer version of a record (`next`, from the server) brings that the
/// version a move here copied (`copied`, with `synced`, its last synced version) doesn't have, as
/// a kept record for `mergeIntoMoved`: values newer than the copied ones (last write wins, as a
/// merge would), text that differs, entries that differ. `None` when there's nothing, or for
/// records moves don't rejoin.
///
/// # Errors
/// When `mergeBase` of `copied` refuses it.
pub fn changed_since(
    next: &Obj,
    copied: &Obj,
    synced: Option<&Obj>,
) -> Result<Option<Changed>, MergeError> {
    let kind = next.get("type").and_then(Value::as_str);
    if kind != copied.get("type").and_then(Value::as_str)
        || !matches!(kind, Some("item" | "comment"))
    {
        return Ok(None);
    }
    let kind = kind.unwrap_or_default();
    let empty = Obj::new();
    let fields_of = |p: &'_ Obj| -> Obj {
        p.get("fields")
            .and_then(Value::as_object)
            .cloned()
            .unwrap_or_default()
    };
    let copied_fields = fields_of(copied);
    let mut fields = Obj::new();
    let mut ts = Obj::new();
    for (name, value) in &fields_of(next) {
        match strategy_of(kind, name) {
            Some(Strategy::Entries) => {
                let was = copied_fields
                    .get(name)
                    .and_then(Value::as_object)
                    .unwrap_or(&empty);
                let changed: Obj = value
                    .as_object()
                    .unwrap_or(&empty)
                    .iter()
                    .filter(|(id, e)| differs(Some(e), was.get(id.as_str())))
                    .map(|(id, e)| (id.clone(), e.clone()))
                    .collect();
                if !changed.is_empty() {
                    fields.insert(name.clone(), Value::Object(changed));
                }
            }
            strategy => {
                let newer = if strategy == Some(Strategy::Text) {
                    differs(Some(value), copied_fields.get(name))
                } else {
                    cmp_utf16(&time_of(next, name), &time_of(copied, name)).is_gt()
                };
                if !newer {
                    continue;
                }
                fields.insert(name.clone(), value.clone());
                ts.insert(name.clone(), Value::String(time_of(next, name)));
            }
        }
    }
    if fields.is_empty() {
        return Ok(None);
    }
    let mut payload = next.clone();
    payload.insert("ts".to_owned(), Value::Object(ts));
    payload.insert("fields".to_owned(), Value::Object(fields));
    // No time: whatever is here counts (mergeIntoMoved goes by what's newer than `synced.t`).
    let mut base = match synced {
        Some(s) if s.get("type").and_then(Value::as_str) == Some(kind) => s.clone(),
        _ => merge_base(copied)?,
    };
    base.insert("t".to_owned(), Value::String(String::new()));
    Ok(Some(Changed {
        payload,
        synced: base,
    }))
}

/// `rescuedIds`: the IDs a kept record is about: its own, and a comment's task (what a move
/// takes it to).
#[must_use]
pub fn rescued_ids(kept: &[Rescued]) -> Vec<String> {
    let mut ids = Vec::new();
    for k in kept {
        ids.push(k.id.clone());
        if k.payload.get("type").and_then(Value::as_str) == Some("comment")
            && let Some(item) = k
                .payload
                .get("fields")
                .and_then(|f| f.get("item"))
                .and_then(Value::as_str)
        {
            ids.push(item.to_owned());
        }
    }
    ids
}

/// `MOVED_ITEM` and `MOVED_COMMENT`: values the move set for the copy, with the time of the
/// move: the old list's section, parent, order and people don't apply where it went, so changes
/// to them there are left out.
fn set_by_move(is_item: bool, name: &str) -> bool {
    if is_item {
        matches!(
            name,
            "section" | "parent" | "order" | "formerIds" | "assignee" | "assignedBy"
        )
    } else {
        name == "item"
    }
}

/// `mergeIntoMoved`: a copy made by a move (`copy`) with the changes in `kept` that weren't
/// synced, a version of the record it was copied from: what's newer there than its last synced
/// version (`synced`, whose `t` is the newest time it had), as fresh edits from `clock`, so they
/// win everywhere. `None` when there's nothing to bring (TS returns `copy` itself then).
///
/// A value of the copy no newer than the move (`formerIds`' time, or a comment's `item`'s) is one
/// the move took along, so a change from `kept` wins over it; one changed since wins if it's
/// newer. Text merges line by line against the synced version; entries keep their own times, so
/// they merge as always. Tests: below, and `sync/engine.test.ts` `mergeIntoMoved` on the shim
/// (counted by `pass-share.ts`; gated once that file passes in full).
///
/// # Errors
/// What `mergeEntry` and `setFields` fail with (an unknown record type, a malformed entry).
pub fn merge_into_moved(
    copy: &Obj,
    kept: &Obj,
    synced: Option<&Obj>,
    clock: &mut dyn FnMut(&str) -> String,
) -> Result<Option<Obj>, MergeError> {
    let kind = kept.get("type").and_then(Value::as_str).unwrap_or_default();
    let is_item = kind == "item";
    let base = synced.filter(|s| s.get("type").and_then(Value::as_str) == Some(kind));
    let since = base
        .and_then(|b| b.get("t"))
        .and_then(Value::as_str)
        .unwrap_or_default();
    let made_at = time_of(copy, if is_item { "formerIds" } else { "item" });
    let empty = Obj::new();
    let fields = |p: &'_ Obj| -> Obj {
        p.get("fields")
            .and_then(Value::as_object)
            .cloned()
            .unwrap_or_default()
    };
    let (copy_fields, kept_fields) = (fields(copy), fields(kept));
    let base_fields = base.map(fields);
    let mut changes: Vec<(String, Option<Value>)> = Vec::new();
    for (name, value) in &kept_fields {
        if set_by_move(is_item, name) {
            continue;
        }
        let strategy = strategy_of(kind, name);
        if strategy == Some(Strategy::Entries) {
            let there = copy_fields
                .get(name)
                .and_then(Value::as_object)
                .unwrap_or(&empty);
            let mut next: Option<Obj> = None;
            // Entry by entry and property by property, by their own times: what the copy has
            // newer stays, so all of them can go (a time filter would miss lines added here
            // before a pull brought newer changes from elsewhere).
            for (id, e) in value.as_object().unwrap_or(&empty) {
                let had = there.get(id);
                let merged = match (had.and_then(Value::as_object), e.as_object()) {
                    (Some(h), Some(e)) => Value::Object(merge_entry(h, e)?),
                    _ => e.clone(),
                };
                if differs(Some(&merged), had) {
                    next.get_or_insert_with(|| there.clone())
                        .insert(id.clone(), merged);
                }
            }
            if let Some(next) = next {
                changes.push((name.clone(), Some(Value::Object(next))));
            }
            continue;
        }
        let time = time_of(kept, name);
        // `base && (base.fields[name] ?? '')`: text against the synced version, whatever its time.
        let was = base_fields.as_ref().map(|f| match f.get(name) {
            None | Some(Value::Null) => Value::String(String::new()),
            Some(v) => v.clone(),
        });
        let was_text = was.as_ref().and_then(Value::as_str);
        let merges = strategy == Some(Strategy::Text) && was_text.is_some();
        if cmp_utf16(&time, since).is_le() && !merges {
            continue;
        }
        let theirs = copy_fields.get(name);
        let their_time = time_of(copy, name);
        let mut next = value.clone();
        if let (Some(Strategy::Text), Some(was), Some(Value::String(t)), Value::String(v)) =
            (strategy, was_text, theirs, value)
        {
            next = Value::String(if cmp_utf16(&their_time, &time).is_gt() {
                merge_text(v, was, t)
            } else {
                merge_text(t, was, v)
            });
        } else if cmp_utf16(&their_time, &made_at).is_gt() && cmp_utf16(&their_time, &time).is_gt()
        {
            continue;
        }
        if differs(Some(&next), theirs) {
            changes.push((name.clone(), Some(next)));
        }
    }
    if changes.is_empty() {
        return Ok(None);
    }
    set_fields(copy, &changes, clock).map(Some)
}

/// `movedIds(engine)`: the ID of a record's copy under another task (`movedRecordId`), or the one
/// from todo's label from before the rename to Ensydo where this device has a copy under it
/// already: one record, not two. Tests: `sync/engine.test.ts`'s moveTree with `movedIds` on the
/// shim (counted by `pass-share.ts`; gated once that file passes in full).
pub struct MovedIds<'e, St, T, Sh>(pub &'e SyncEngine<St, T, Sh>);

impl<St: StorageAdapter, T: Transport, Sh: Shell> CopyIds for MovedIds<'_, St, T, Sh> {
    async fn copy_id(&mut self, record_id: &str, under_id: &str) -> crate::repo::Result<String> {
        let old = old_moved_id(record_id, under_id)?;
        Ok(if self.0.storage.get(&old).await?.is_some() {
            old
        } else {
            moved_record_id(record_id, under_id)?
        })
    }
}

#[cfg(test)]
mod tests {
    use serde_json::json;

    use super::*;

    fn obj(v: Value) -> Obj {
        match v {
            Value::Object(o) => o,
            _ => Obj::new(),
        }
    }

    fn item(title: (&str, &str), body: (&str, &str)) -> Obj {
        obj(json!({
            "type": "item", "t": "3",
            "ts": { "title": title.1, "body": body.1 },
            "fields": { "title": title.0, "body": body.0 },
        }))
    }

    #[test]
    fn nothing_newer_is_none() {
        let a = item(("a", "1"), ("x", "1"));
        assert_eq!(changed_since(&a, &a, None), Ok(None));
    }

    #[test]
    fn other_types_are_none() {
        let a = obj(json!({ "type": "list", "t": "1", "fields": {} }));
        assert_eq!(changed_since(&a, &a, None), Ok(None));
        let c = obj(json!({ "type": "comment", "t": "1", "fields": {} }));
        assert_eq!(changed_since(&a, &c, None), Ok(None));
    }

    #[test]
    fn newer_values_and_differing_text_are_kept() {
        let copied = item(("a", "1"), ("x", "1"));
        let next = item(("b", "2"), ("y", "1"));
        let changed = changed_since(&next, &copied, None).unwrap().unwrap();
        assert_eq!(
            changed.payload.get("fields"),
            Some(&json!({ "title": "b", "body": "y" }))
        );
        assert_eq!(
            changed.payload.get("ts"),
            Some(&json!({ "title": "2", "body": "1" }))
        );
        assert_eq!(changed.synced.get("t"), Some(&json!("")));
        // Without a synced version: the copied one's merge base (its text fields).
        assert_eq!(changed.synced.get("fields"), Some(&json!({ "body": "x" })));
    }

    #[test]
    fn older_values_are_left_out_and_synced_is_taken_as_is() {
        let copied = item(("a", "5"), ("x", "1"));
        let next = item(("b", "2"), ("x", "1"));
        assert_eq!(changed_since(&next, &copied, None), Ok(None));
        let next = item(("a", "5"), ("y", "1"));
        let synced = obj(json!({ "type": "item", "t": "4", "fields": { "body": "w" } }));
        let changed = changed_since(&next, &copied, Some(&synced))
            .unwrap()
            .unwrap();
        assert_eq!(changed.synced.get("fields"), Some(&json!({ "body": "w" })));
        assert_eq!(changed.synced.get("t"), Some(&json!("")));
    }

    #[test]
    fn entries_that_differ_are_kept_by_id() {
        let line = |text: &str| json!({ "t": "1", "fields": { "text": text } });
        let mk = |a: &str, b: &str| {
            obj(json!({
                "type": "item", "t": "1", "ts": {},
                "fields": { "checklist": { "a": line(a), "b": line(b) } },
            }))
        };
        let changed = changed_since(&mk("x", "NEW"), &mk("x", "y"), None)
            .unwrap()
            .unwrap();
        assert_eq!(
            changed.payload.get("fields"),
            Some(&json!({ "checklist": { "b": line("NEW") } }))
        );
        assert_eq!(changed.payload.get("ts"), Some(&json!({})));
    }

    #[test]
    fn rescued_ids_add_a_comments_task() {
        let kept = |id: &str, payload: Value| Rescued {
            id: id.to_owned(),
            space_id: "s".to_owned(),
            key_id: "master".to_owned(),
            payload: obj(payload),
            synced: None,
            at: 0.0,
            context: None,
            partial: None,
            local: None,
        };
        let list = [
            kept("t", json!({ "type": "item", "fields": {} })),
            kept("c", json!({ "type": "comment", "fields": { "item": "t" } })),
        ];
        assert_eq!(rescued_ids(&list), ["t", "c", "t"]);
    }

    /// A clock that stamps every value `t9` (later than every time below).
    fn clock() -> impl FnMut(&str) -> String {
        |_: &str| "t9".to_owned()
    }

    fn payload(fields: Value, t: &str, ts: Value) -> Obj {
        let mut p = obj(json!({ "type": "item", "schema": 1, "t": t }));
        p.insert("ts".into(), ts);
        p.insert("fields".into(), fields);
        p
    }

    fn field<'a>(p: &'a Obj, name: &str) -> Option<&'a Value> {
        p.get("fields").and_then(|f| f.get(name))
    }

    #[test]
    fn merge_into_moved_takes_what_changed_here_unless_the_copy_changed_it_later() {
        // The engine test's case: synced at t0, the move at t3; here the title at t1 (before the
        // move) and the priority at t5 (after the copy's own change at t4); `order` is the move's.
        let synced = payload(json!({ "title": "a", "body": "x" }), "t0", json!({}));
        let kept = payload(
            json!({ "title": "b", "body": "x", "priority": 2, "order": "z" }),
            "t0",
            json!({ "title": "t1", "priority": "t5", "order": "t1" }),
        );
        let copy = payload(
            json!({ "title": "a", "body": "x", "priority": 1, "formerIds": ["old"], "order": "a" }),
            "t3",
            json!({ "priority": "t4" }),
        );
        let merged = merge_into_moved(&copy, &kept, Some(&synced), &mut clock())
            .unwrap()
            .unwrap();
        assert_eq!(field(&merged, "title"), Some(&json!("b")));
        assert_eq!(field(&merged, "priority"), Some(&json!(2)));
        assert_eq!(field(&merged, "order"), Some(&json!("a")));
        // The copy's own later change wins over an older one from here.
        let later = payload(
            json!({ "title": "c", "body": "x", "formerIds": ["old"] }),
            "t3",
            json!({ "title": "t5" }),
        );
        let merged = merge_into_moved(&later, &kept, Some(&synced), &mut clock())
            .unwrap()
            .unwrap();
        assert_eq!(field(&merged, "title"), Some(&json!("c")));
        assert_eq!(field(&merged, "priority"), Some(&json!(2)));
        // Nothing changed here since the sync: nothing to bring (TS: the copy itself).
        assert_eq!(
            merge_into_moved(&copy, &synced, Some(&synced), &mut clock()).unwrap(),
            None
        );
    }

    #[test]
    fn merge_into_moved_merges_text_by_line_and_entries_by_their_times() {
        let synced = payload(json!({ "body": "one\ntwo" }), "t0", json!({}));
        let line =
            |text: &str, t: &str| json!({ "t": t, "fields": { "text": text, "order": "a" } });
        // Here: a line added to the body and a checklist line edited and one added, before the move.
        let kept = payload(
            json!({
                "body": "zero\none\ntwo",
                "checklist": { "l1": line("milk", "t2"), "l2": line("eggs", "t1") },
            }),
            "t0",
            json!({ "body": "t1", "checklist": "t1" }),
        );
        // There: a line appended after the move, and l1 edited later still.
        let copy = payload(
            json!({
                "body": "one\ntwo\nthree",
                "formerIds": ["old"],
                "checklist": { "l1": line("oat milk", "t4") },
            }),
            "t3",
            json!({ "body": "t4" }),
        );
        let merged = merge_into_moved(&copy, &kept, Some(&synced), &mut clock())
            .unwrap()
            .unwrap();
        assert_eq!(
            field(&merged, "body"),
            Some(&json!("zero\none\ntwo\nthree"))
        );
        let checklist = field(&merged, "checklist").unwrap();
        assert_eq!(checklist["l1"]["fields"]["text"], json!("oat milk"));
        assert_eq!(checklist["l2"]["fields"]["text"], json!("eggs"));
    }

    #[test]
    fn merge_into_moved_leaves_out_what_the_move_set() {
        let synced = payload(json!({ "title": "a" }), "t0", json!({}));
        let kept = payload(
            json!({ "title": "a", "section": "s1", "parent": "p1", "assignee": "bob" }),
            "t0",
            json!({ "section": "t1", "parent": "t1", "assignee": "t1" }),
        );
        let copy = payload(
            json!({ "title": "a", "formerIds": ["old"] }),
            "t3",
            json!({}),
        );
        assert_eq!(
            merge_into_moved(&copy, &kept, Some(&synced), &mut clock()).unwrap(),
            None
        );
    }

    #[test]
    fn merge_into_moved_for_a_comment_and_without_a_synced_version() {
        let comment = |body: &str, t: &str, ts: Value| {
            let mut p = obj(json!({ "type": "comment", "schema": 1, "t": t }));
            p.insert("ts".into(), ts);
            p.insert(
                "fields".into(),
                json!({ "item": "x", "author": "a", "body": body, "createdAt": "2026-11-01T00:00:00.000Z" }),
            );
            p
        };
        // The copy was made at t3 (its `item`'s time); the body edited here at t2, before it.
        let copy = comment("hi", "t1", json!({ "item": "t3" }));
        let kept = comment("hello", "t1", json!({ "body": "t2", "item": "t2" }));
        // No synced version: everything here counts, and text isn't merged, it wins.
        let merged = merge_into_moved(&copy, &kept, None, &mut clock())
            .unwrap()
            .unwrap();
        assert_eq!(field(&merged, "body"), Some(&json!("hello")));
        // `item` is the move's.
        assert_eq!(field(&merged, "item"), Some(&json!("x")));
        // Edited on the copy after the move: the copy's stays.
        let edited = comment("hey", "t1", json!({ "item": "t3", "body": "t4" }));
        assert_eq!(
            merge_into_moved(&edited, &kept, None, &mut clock()).unwrap(),
            None
        );
    }
}
