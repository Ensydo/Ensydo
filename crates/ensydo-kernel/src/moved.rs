//! Port of `packages/core/src/repo/moved.ts`, its pure parts the engine uses: [`changed_since`]
//! and [`rescued_ids`]. What brings a purged task's kept changes over to where it moved
//! (`rejoinMoved`, `mergeIntoMoved`, `movedIds`, `moveComment`) is the repo layer's and stays TS.

use serde_json::Value;

use crate::js::{canonical_json, cmp_utf16};
use crate::merge::{MERGE_STRATEGIES, MergeError, Obj, Strategy, merge_base, time_of};
use crate::sync::engine::Rescued;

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
}
