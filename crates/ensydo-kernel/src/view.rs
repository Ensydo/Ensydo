//! `view.ts`: the view of the local data every app shows, worked out from the decrypted records.
//! Tests: `packages/core/src/view.test.ts`, `file-types.test.ts` (on the shim).

use std::cmp::Ordering;

use serde_json::{Map, Value};

use crate::file_types::type_by_name;
use crate::js::{cmp_utf16, truthy};

/// `view.ts` `cmp` on two values the TS compares with `<` and `>`: strings by UTF-16 code units;
/// anything else (`undefined`) compares equal.
pub(crate) fn cmp_values(a: Option<&Value>, b: Option<&Value>) -> Ordering {
    match (a.and_then(Value::as_str), b.and_then(Value::as_str)) {
        (Some(a), Some(b)) => cmp_utf16(a, b),
        _ => Ordering::Equal,
    }
}

/// An entry's `fields` object.
fn fields(entry: &Value) -> Option<&Map<String, Value>> {
    entry.get("fields").and_then(Value::as_object)
}

/// `view.ts` `checklistItems`: a task's checklist lines that aren't deleted, open ones by order,
/// then checked ones by order, as `{ id, text, done, order }`.
#[must_use]
pub fn checklist_items(lines: Option<&Map<String, Value>>) -> Vec<Value> {
    let mut items: Vec<Map<String, Value>> = lines
        .into_iter()
        .flatten()
        .filter_map(|(id, entry)| {
            let l = fields(entry)?;
            if truthy(l.get("deletedAt")) {
                return None;
            }
            let mut item = Map::new();
            item.insert("id".into(), Value::String(id.clone()));
            item.insert(
                "text".into(),
                l.get("text")
                    .filter(|v| !v.is_null())
                    .cloned()
                    .unwrap_or_else(|| Value::String(String::new())),
            );
            item.insert("done".into(), l.get("done").cloned().unwrap_or(Value::Null));
            if let Some(order) = l.get("order") {
                item.insert("order".into(), order.clone());
            }
            Some(item)
        })
        .collect();
    items.sort_by(|a, b| {
        cmp_values(a.get("order"), b.get("order"))
            .then_with(|| cmp_values(a.get("id"), b.get("id")))
    });
    let (open, done): (Vec<_>, Vec<_>) = items.into_iter().partition(|i| !truthy(i.get("done")));
    open.into_iter().chain(done).map(Value::Object).collect()
}

/// `view.ts` `attachmentsOf`: a task's (or comment's) attachments that aren't removed, oldest
/// first, a file stored without a type typed by its name's ending.
#[must_use]
pub fn attachments_of(entries: Option<&Map<String, Value>>) -> Vec<Value> {
    let mut out: Vec<Map<String, Value>> = entries
        .into_iter()
        .flatten()
        .filter_map(|(id, entry)| {
            let a = fields(entry)?;
            if truthy(a.get("deletedAt")) {
                return None;
            }
            let mut x = Map::new();
            x.insert("id".into(), Value::String(id.clone()));
            let put = |key: &str, x: &mut Map<String, Value>| {
                if let Some(v) = a.get(key) {
                    x.insert(key.into(), v.clone());
                }
            };
            put("name", &mut x);
            let ty = if truthy(a.get("type")) {
                a.get("type").cloned().unwrap_or(Value::Null)
            } else {
                Value::String(
                    type_by_name(a.get("name").and_then(Value::as_str).unwrap_or("")).to_owned(),
                )
            };
            x.insert("type".into(), ty);
            put("size", &mut x);
            put("key", &mut x);
            put("addedAt", &mut x);
            put("text", &mut x);
            put("textV", &mut x);
            Some(x)
        })
        .collect();
    out.sort_by(|a, b| cmp_values(a.get("addedAt"), b.get("addedAt")));
    out.into_iter().map(Value::Object).collect()
}
