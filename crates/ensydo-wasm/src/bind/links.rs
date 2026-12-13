//! `links.ts`, on `ensydo-kernel`'s `links`: the index reads its JS iterables of tasks, lists and
//! filters when first asked, as the TS does.

use ensydo_kernel::links::{self, LinkSource, LinkTask};
use wasm_bindgen::prelude::*;

use crate::convert::get;

/// `link_task` of a JS `{ id, listId, formerIds? }`.
pub fn link_task(t: &JsValue) -> Option<LinkTask> {
    if t.is_undefined() || t.is_null() {
        return None;
    }
    let text = |name: &str| get(t, name).ok().and_then(|v| v.as_string());
    let former_ids = get(t, "formerIds")
        .ok()
        .filter(|v| !v.is_undefined() && !v.is_null())
        .map(|v| {
            js_sys::Array::from(&v)
                .iter()
                .filter_map(|x| x.as_string())
                .collect()
        })
        .unwrap_or_default();
    Some(LinkTask {
        id: text("id").unwrap_or_default(),
        list_id: text("listId").unwrap_or_default(),
        former_ids,
    })
}

/// The items of a JS iterable (empty if it isn't one).
fn items(iterable: &JsValue) -> Vec<JsValue> {
    match js_sys::try_iter(iterable) {
        Ok(Some(it)) => it.filter_map(Result::ok).collect(),
        _ => Vec::new(),
    }
}

/// The `id`s of the objects in a JS iterable.
fn ids(iterable: &JsValue) -> Vec<String> {
    items(iterable)
        .iter()
        .filter_map(|x| get(x, "id").ok().and_then(|v| v.as_string()))
        .collect()
}

/// The JS iterables an index reads.
struct JsSource {
    tasks: JsValue,
    lists: JsValue,
    filters: JsValue,
}

impl LinkSource for JsSource {
    fn tasks(&self) -> Vec<LinkTask> {
        items(&self.tasks).iter().filter_map(link_task).collect()
    }
    fn lists(&self) -> Vec<String> {
        ids(&self.lists)
    }
    fn filters(&self) -> Vec<String> {
        ids(&self.filters)
    }
}

/// `links.ts` `linkCode`
#[wasm_bindgen(js_name = "links__linkCode")]
#[must_use]
pub fn link_code(id: &str) -> String {
    links::link_code(id)
}

/// `links.ts` `LinkIndex`
#[wasm_bindgen(js_name = "links__LinkIndex")]
pub struct LinkIndex {
    inner: links::LinkIndex,
    source: JsSource,
}

fn or_null(id: Option<String>) -> JsValue {
    id.map_or(JsValue::NULL, JsValue::from)
}

#[wasm_bindgen(js_class = "links__LinkIndex")]
impl LinkIndex {
    /// `new LinkIndex(tasks, lists, filters = [])`
    #[wasm_bindgen(constructor)]
    #[must_use]
    pub fn new(tasks: JsValue, lists: JsValue, filters: Option<js_sys::Object>) -> Self {
        Self {
            inner: links::LinkIndex::new(),
            source: JsSource {
                tasks,
                lists,
                filters: filters.map_or_else(|| js_sys::Array::new().into(), JsValue::from),
            },
        }
    }

    /// `changeTask(before, after)`
    #[wasm_bindgen(js_name = "changeTask")]
    pub fn change_task(&mut self, before: &JsValue, after: &JsValue) {
        self.inner
            .change_task(link_task(before).as_ref(), link_task(after).as_ref());
    }

    /// `setLists(lists)`
    #[wasm_bindgen(js_name = "setLists")]
    pub fn set_lists(&mut self, lists: JsValue) {
        self.source.lists = lists;
        self.inner.set_lists();
    }

    /// `setFilters(filters)`
    #[wasm_bindgen(js_name = "setFilters")]
    pub fn set_filters(&mut self, filters: JsValue) {
        self.source.filters = filters;
        self.inner.set_filters();
    }

    /// `taskCode(id)`
    #[wasm_bindgen(js_name = "taskCode")]
    pub fn task_code(&mut self, id: &str) -> String {
        self.inner.task_code(id, &self.source)
    }

    /// `listCode(id)`
    #[wasm_bindgen(js_name = "listCode")]
    pub fn list_code(&mut self, id: &str) -> String {
        self.inner.list_code(id, &self.source)
    }

    /// `filterCode(id)`
    #[wasm_bindgen(js_name = "filterCode")]
    pub fn filter_code(&mut self, id: &str) -> String {
        self.inner.filter_code(id, &self.source)
    }

    /// `task(code)`
    pub fn task(&mut self, code: &str) -> JsValue {
        or_null(self.inner.task(code, &self.source))
    }

    /// `list(code)`
    pub fn list(&mut self, code: &str) -> JsValue {
        or_null(self.inner.list(code, &self.source))
    }

    /// `filter(code)`
    pub fn filter(&mut self, code: &str) -> JsValue {
        or_null(self.inner.filter(code, &self.source))
    }

    /// `listOf(taskId)`
    #[wasm_bindgen(js_name = "listOf")]
    pub fn list_of(&mut self, task: &str) -> JsValue {
        or_null(self.inner.list_of(task, &self.source))
    }
}
