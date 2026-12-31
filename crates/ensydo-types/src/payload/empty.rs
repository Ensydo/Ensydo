//! The empty values of a record's fields: one that has such a value is never null, and a payload
//! that says null there means the empty value.

use serde_json::{Map, Value};

/// The empty value of field `name` of a record of type `kind`: what a record without the field is
/// read as. `None` for one that may be null, one that's always there and one merged by entry.
#[must_use]
pub fn empty_value(kind: &str, name: &str) -> Option<Value> {
    Some(match (kind, name) {
        ("item", "kind") => "task".into(),
        ("item", "body") | ("list", "description") => "".into(),
        ("item", "priority") => 0.into(),
        ("item", "someday" | "evening" | "cancelled" | "checklistMode") => false.into(),
        ("item", "reminders" | "deadlineReminders" | "tags") => Value::Array(Vec::new()),
        _ => return None,
    })
}

/// Whether [`fill_empty`] changes `payload`.
#[must_use]
pub fn has_null_for_empty(payload: &Map<String, Value>) -> bool {
    let null = |kind: &str, fields: &Map<String, Value>| {
        (fields.iter()).any(|(name, v)| v.is_null() && empty_value(kind, name).is_some())
    };
    let Some(fields) = payload.get("fields").and_then(Value::as_object) else {
        return false;
    };
    match payload.get("type").and_then(Value::as_str) {
        Some(kind @ ("item" | "list")) => null(kind, fields),
        Some("template") => {
            let content = fields.get("content").and_then(Value::as_object);
            let tasks = content.and_then(|c| c.get("tasks")?.as_array());
            let mut tasks = tasks.into_iter().flatten();
            content.is_some_and(|c| null("list", c))
                || tasks.any(|t| {
                    (t.get("fields").and_then(Value::as_object)).is_some_and(|f| null("item", f))
                })
        }
        _ => false,
    }
}

/// Gives each field of a record's `payload` that is null its empty value, if it has one, in its
/// place and with its time: a task's, a list's, and those a template holds of a list and its
/// tasks.
pub fn fill_empty(payload: &mut Map<String, Value>) {
    fn fill(kind: &str, fields: &mut Map<String, Value>) {
        for (name, v) in fields.iter_mut().filter(|(_, v)| v.is_null()) {
            if let Some(empty) = empty_value(kind, name) {
                *v = empty;
            }
        }
    }
    let kind = match payload.get("type").and_then(Value::as_str) {
        Some("item") => "item",
        Some("list") => "list",
        Some("template") => "template",
        _ => return,
    };
    let Some(Value::Object(fields)) = payload.get_mut("fields") else {
        return;
    };
    if kind != "template" {
        return fill(kind, fields);
    }
    let Some(Value::Object(content)) = fields.get_mut("content") else {
        return;
    };
    fill("list", content);
    let tasks = content.get_mut("tasks").and_then(Value::as_array_mut);
    for task in tasks.into_iter().flatten() {
        if let Some(Value::Object(fields)) = task.get_mut("fields") {
            fill("item", fields);
        }
    }
}
