//! Port of the TS core's `repo/filters.ts`: saved filters, records of the personal space.
//! Tests: `sync/engine.test.ts` on the shim.

use serde_json::{Value, json};

use super::Result;
use super::calendars::create_personal;
use super::write::{update_fields, update_fields_typed, update_fields_with};
use crate::merge::Obj;
use crate::sync::engine::SyncEngine;
use crate::sync::shell::Shell;
use crate::sync::storage::StorageAdapter;
use crate::sync::transport::Transport;

/// `createFilter`: adds a saved filter, in the personal space. Returns its ID.
///
/// # Errors
/// The engine's.
pub async fn create_filter<St: StorageAdapter, T: Transport, Sh: Shell>(
    engine: &SyncEngine<St, T, Sh>,
    values: &Obj,
) -> Result<String> {
    let defaults = json!({ "icon": null, "description": "", "deletedAt": null });
    create_personal(engine, "filter", defaults, values).await
}

/// `updateFilter`: changes a saved filter; removing one sets `deletedAt`. `was`: its fields as the
/// screen that made the changes had them: only what it changed since is written, a rule at a time,
/// and a description typed over that one keeps what came into it since.
///
/// # Errors
/// `No filter …`; the engine's.
pub async fn update_filter<St: StorageAdapter, T: Transport, Sh: Shell>(
    engine: &SyncEngine<St, T, Sh>,
    id: &str,
    mut changes: Obj,
    was: Option<&Obj>,
) -> Result<()> {
    let Some(was) = was else {
        return update_fields(engine, "filter", id, changes).await;
    };
    changes.retain(|k, v| was.get(k) != Some(v));
    if let (Some(text), Some(over)) = (
        changes.get("description").cloned(),
        was.get("description").and_then(Value::as_str),
    ) {
        changes.remove("description");
        let mut one = Obj::new();
        one.insert("description".into(), text);
        update_fields_typed(engine, "filter", id, "description", one, over).await?;
    }
    if changes.is_empty() {
        return Ok(());
    }
    update_fields_with(engine, "filter", id, |stored| {
        let mut changes = changes.clone();
        if let Some(now) = changes.get("rules").and_then(Value::as_object)
            && let Some(then) = was.get("rules").and_then(Value::as_object)
            && let Some(there) = stored.get("rules").and_then(Value::as_object)
        {
            let rules = rules_over(there, then, now);
            changes.insert("rules".into(), Value::Object(rules));
        }
        changes
    })
    .await
}

/// The rules `stored` with what changed from `then` to `now`: a rule either has as it was stays
/// the other's; of a list both changed, what was added is added and what was let go goes.
fn rules_over(stored: &Obj, then: &Obj, now: &Obj) -> Obj {
    let mut out = stored.clone();
    let mut keys: Vec<&String> = then.keys().collect();
    keys.extend(now.keys().filter(|k| !then.contains_key(*k)));
    for k in keys {
        let (a, b) = (then.get(k), now.get(k));
        if a == b {
            continue;
        }
        let list = |v: Option<&Value>| match v {
            None => Some(Vec::new()),
            Some(v) => v.as_array().cloned(),
        };
        let next = match (list(stored.get(k)), list(a), list(b)) {
            (Some(has), Some(a), Some(b)) => {
                let mut all: Vec<Value> = has
                    .into_iter()
                    .filter(|v| b.contains(v) || !a.contains(v))
                    .collect();
                for v in b {
                    if !a.contains(&v) && !all.contains(&v) {
                        all.push(v);
                    }
                }
                (!all.is_empty()).then_some(Value::Array(all))
            }
            _ => b.cloned(),
        };
        match next {
            Some(v) => out.insert(k.clone(), v),
            None => out.remove(k),
        };
    }
    out
}

#[cfg(test)]
mod tests {
    use serde_json::json;

    use super::{Obj, rules_over};

    fn over(
        stored: serde_json::Value,
        then: serde_json::Value,
        now: serde_json::Value,
    ) -> serde_json::Value {
        let obj = |v: serde_json::Value| -> Obj { v.as_object().unwrap().clone() };
        rules_over(&obj(stored), &obj(then), &obj(now)).into()
    }

    #[test]
    fn only_the_rules_changed_since_are_written() {
        // Another device added a tag and a status; this one a list, and let a priority go.
        assert_eq!(
            over(
                json!({ "tags": ["a", "b"], "status": "all", "priorities": [1, 3], "newer": 1 }),
                json!({ "tags": ["a"], "priorities": [1, 3] }),
                json!({ "tags": ["a"], "priorities": [3], "lists": ["l"] }),
            ),
            json!({ "tags": ["a", "b"], "status": "all", "priorities": [3], "newer": 1, "lists": ["l"] })
        );
    }

    #[test]
    fn a_list_both_changed_keeps_both_changes() {
        assert_eq!(
            over(
                json!({ "tags": ["a", "b"] }),
                json!({ "tags": ["a"] }),
                json!({ "tags": ["c"] }),
            ),
            json!({ "tags": ["b", "c"] })
        );
    }

    #[test]
    fn a_rule_let_go_goes() {
        assert_eq!(
            over(
                json!({ "tags": ["a"], "status": "done", "lists": ["l"] }),
                json!({ "tags": ["a"], "status": "done" }),
                json!({}),
            ),
            json!({ "lists": ["l"] })
        );
    }
}
