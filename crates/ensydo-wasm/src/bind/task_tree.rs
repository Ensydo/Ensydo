//! `task-tree.ts`, on `ensydo-kernel`'s `task_tree`: tasks are a JS `Map` of objects with `id`,
//! `listId`, `parent` and `deletedAt`; `subtasksOf` hands back those same objects.

use ensydo_kernel::task_tree::{self, TreeTask};
use indexmap::IndexMap;
use wasm_bindgen::prelude::*;

use crate::convert::get;

/// A task as the rule reads it, with the JS object it came from.
struct Node {
    id: String,
    list_id: String,
    parent: Option<String>,
    deleted: bool,
    js: JsValue,
}

impl TreeTask for Node {
    fn id(&self) -> &str {
        &self.id
    }
    fn list_id(&self) -> &str {
        &self.list_id
    }
    fn parent(&self) -> Option<&str> {
        self.parent.as_deref()
    }
    fn deleted(&self) -> bool {
        self.deleted
    }
}

fn node(js: JsValue) -> Result<Node, JsValue> {
    let text = |name: &str| -> Result<Option<String>, JsValue> { Ok(get(&js, name)?.as_string()) };
    Ok(Node {
        id: text("id")?.unwrap_or_default(),
        list_id: text("listId")?.unwrap_or_default(),
        parent: text("parent")?,
        deleted: get(&js, "deletedAt")?.is_truthy(),
        js,
    })
}

/// A JS `Map` of tasks, by its keys, in its order.
fn nodes(tasks: &js_sys::Map) -> Result<IndexMap<String, Node>, JsValue> {
    let mut out = IndexMap::new();
    for entry in tasks.entries() {
        let entry: js_sys::Array = entry?.into();
        out.insert(
            entry.get(0).as_string().unwrap_or_default(),
            node(entry.get(1))?,
        );
    }
    Ok(out)
}

fn id_or_null(id: Option<String>) -> JsValue {
    id.map_or(JsValue::NULL, JsValue::from)
}

/// `task-tree.ts` `validParent`
#[wasm_bindgen(js_name = "task_tree__validParent")]
pub fn valid_parent(t: JsValue, tasks: &js_sys::Map) -> Result<JsValue, JsValue> {
    let all = nodes(tasks)?;
    let lookup = |id: &str| all.get(id);
    Ok(id_or_null(task_tree::valid_parent(&node(t)?, &lookup)))
}

/// `task-tree.ts` `shownParent`
#[wasm_bindgen(js_name = "task_tree__shownParent")]
pub fn shown_parent(t: JsValue, tasks: &js_sys::Map) -> Result<JsValue, JsValue> {
    let all = nodes(tasks)?;
    let lookup = |id: &str| all.get(id);
    Ok(id_or_null(task_tree::shown_parent(&node(t)?, &lookup)))
}

/// `task-tree.ts` `subtasksOf`: a `Map` of the parents' IDs to arrays of the given task objects.
#[wasm_bindgen(js_name = "task_tree__subtasksOf")]
pub fn subtasks_of(tasks: &js_sys::Map) -> Result<js_sys::Map, JsValue> {
    let all = nodes(tasks)?;
    let out = js_sys::Map::new();
    for (parent, kids) in task_tree::subtasks_of(&all) {
        let arr: js_sys::Array = kids.iter().map(|k| k.js.clone()).collect();
        out.set(&parent.into(), &arr);
    }
    Ok(out)
}
