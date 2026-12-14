//! `watch.ts`, on `ensydo-kernel`'s `watch`.

use serde_json::{Map, Value};
use wasm_bindgen::prelude::*;

use crate::convert::{get, items};

/// What `routineOnlyList` reads of a list or habit: its strings and flags as they are, and of its
/// arrays (tasks, sections) only whether they hold anything. Not the whole object as JSON: its
/// tasks may hold text JSON can't carry (a lone surrogate), and needn't be copied.
fn fields(value: &JsValue, keys: &[&str]) -> Result<Map<String, Value>, JsValue> {
    let mut out = Map::new();
    for key in keys {
        let v = get(value, key)?;
        let read = if let Some(s) = v.as_string() {
            Value::String(s)
        } else if let Some(b) = v.as_bool() {
            Value::Bool(b)
        } else if js_sys::Array::is_array(&v) {
            let filled = js_sys::Array::from(&v).length() > 0;
            Value::Array(if filled {
                vec![Value::Null]
            } else {
                Vec::new()
            })
        } else if v.is_undefined() || v.is_null() || v.as_f64() == Some(0.0) {
            Value::Null
        } else {
            // Something else truthy (a number, an object).
            Value::Bool(true)
        };
        out.insert((*key).to_owned(), read);
    }
    Ok(out)
}

/// `watch.ts` `routineOnlyList`
#[wasm_bindgen(js_name = "watch__routineOnlyList")]
pub fn routine_only_list(view: &JsValue, list_id: &str) -> Result<bool, JsValue> {
    let read = |key: &str, keys: &[&str]| -> Result<Vec<_>, JsValue> {
        items(&get(view, key)?)?
            .iter()
            .map(|v| fields(v, keys))
            .collect()
    };
    let lists = read(
        "lists",
        &[
            "id",
            "inbox",
            "kind",
            "description",
            "open",
            "done",
            "trashed",
            "sections",
            "parent",
            "sharedParent",
        ],
    )?;
    let habits = [
        read("habits", &["listId"])?,
        read("archivedHabits", &["listId"])?,
    ];
    Ok(ensydo_kernel::watch::routine_only_list(
        &lists,
        habits.iter().flatten(),
        list_id,
    ))
}
