//! `watch.ts`: lists people may only watch (6p0xZrPZ). Tests: `packages/core/src/watch.test.ts`
//! (on the shim).

use serde_json::{Map, Value};

use crate::js::truthy;
use crate::quickadd::text::is_space;

/// `routineOnlyList`: whether people in a list may only watch it (a viewer), a list holding
/// routines and nothing else (no tasks, not even in the trash, no notes, sections or lists inside
/// it). `lists` are the view's lists as objects, `habits` its habits and archived habits.
#[must_use]
pub fn routine_only_list<'a>(
    lists: &[Map<String, Value>],
    habits: impl IntoIterator<Item = &'a Map<String, Value>>,
    list_id: &str,
) -> bool {
    let id = |v: Option<&Value>| v.and_then(Value::as_str) == Some(list_id);
    let Some(list) = lists.iter().find(|l| id(l.get("id"))) else {
        return false;
    };
    let description = list
        .get("description")
        .and_then(Value::as_str)
        .unwrap_or("");
    if truthy(list.get("inbox"))
        || list.get("kind").and_then(Value::as_str) != Some("list")
        || !description.trim_matches(is_space).is_empty()
    {
        return false;
    }
    let filled = |key: &str| {
        list.get(key)
            .and_then(Value::as_array)
            .is_some_and(|a| !a.is_empty())
    };
    if ["open", "done", "trashed", "sections"]
        .into_iter()
        .any(filled)
    {
        return false;
    }
    if lists
        .iter()
        .any(|l| id(l.get("parent")) || id(l.get("sharedParent")))
    {
        return false;
    }
    habits.into_iter().any(|h| id(h.get("listId")))
}

#[cfg(test)]
mod tests {
    use serde_json::json;

    use super::*;

    fn obj(v: Value) -> Map<String, Value> {
        match v {
            Value::Object(m) => m,
            _ => Map::new(),
        }
    }

    fn list(id: &str, extra: Value) -> Map<String, Value> {
        let mut l = obj(json!({
            "id": id, "inbox": false, "kind": "list", "description": "",
            "open": [], "done": [], "trashed": [], "sections": [],
            "parent": null, "sharedParent": null,
        }));
        l.extend(obj(extra));
        l
    }

    #[test]
    fn only_routines() {
        let habit = obj(json!({ "id": "h", "listId": "walk" }));
        let yes = |lists: &[Map<String, Value>]| routine_only_list(lists, [&habit], "walk");
        assert!(yes(&[list("walk", json!({}))]));
        assert!(!routine_only_list(&[list("walk", json!({}))], [], "walk"));
        assert!(!yes(&[list("walk", json!({ "open": [{}] }))]));
        assert!(!yes(&[list("walk", json!({ "description": "Why" }))]));
        // Only spaces isn't a description.
        assert!(yes(&[list(
            "walk",
            json!({ "description": " \u{feff}\n" })
        )]));
        assert!(!yes(&[list("walk", json!({ "inbox": true }))]));
        assert!(!yes(&[list("walk", json!({ "kind": "area" }))]));
        assert!(!yes(&[
            list("walk", json!({})),
            list("in", json!({ "parent": "walk" }))
        ]));
        assert!(!yes(&[list("other", json!({}))]));
    }
}
