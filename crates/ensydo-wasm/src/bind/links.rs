//! `links.ts`, on `ensydo-kernel`'s `links`: the index reads its JS iterables of tasks, lists and
//! filters when first asked, as the TS does.

use ensydo_kernel::links::{self, LinkSource, LinkTask};
use ensydo_kernel::mentions::Mentions;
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
pub(crate) struct JsSource {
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

/// What an index reads: JS iterables, or a view's tasks, lists and filters (`view.links`).
pub(crate) enum Source {
    /// Given to `new LinkIndex`.
    Js(JsSource),
    /// A `ViewBuilder`'s view, as the kernel's builder has it now.
    View(std::rc::Rc<std::cell::RefCell<ensydo_kernel::view::ViewBuilder>>),
}

impl LinkSource for Source {
    fn tasks(&self) -> Vec<LinkTask> {
        match self {
            Self::Js(s) => s.tasks(),
            Self::View(v) => v.borrow().view().tasks(),
        }
    }
    fn lists(&self) -> Vec<String> {
        match self {
            Self::Js(s) => s.lists(),
            Self::View(v) => v.borrow().view().lists(),
        }
    }
    fn filters(&self) -> Vec<String> {
        match self {
            Self::Js(s) => s.filters(),
            Self::View(v) => v.borrow().view().filters(),
        }
    }
}

/// An index and what it reads.
pub(crate) struct State {
    /// The kernel's index.
    pub(crate) inner: links::LinkIndex,
    /// What it reads.
    pub(crate) source: Source,
    /// What links to each of a view's tasks.
    pub(crate) mentions: Mentions,
}

/// `links.ts` `LinkIndex`
#[wasm_bindgen(js_name = "links__LinkIndex")]
pub struct LinkIndex {
    state: std::rc::Rc<std::cell::RefCell<State>>,
}

fn or_null(id: Option<String>) -> JsValue {
    id.map_or(JsValue::NULL, JsValue::from)
}

impl LinkIndex {
    /// An index on a state its maker keeps too (`view.links`, which each view sets anew).
    pub(crate) fn shared(state: std::rc::Rc<std::cell::RefCell<State>>) -> Self {
        Self { state }
    }

    /// Runs `f` on the index and what it reads.
    fn with<T>(&self, f: impl FnOnce(&mut links::LinkIndex, &Source) -> T) -> T {
        let mut state = self.state.borrow_mut();
        let State { inner, source, .. } = &mut *state;
        f(inner, source)
    }
}

#[wasm_bindgen(js_class = "links__LinkIndex")]
impl LinkIndex {
    /// `new LinkIndex(tasks, lists, filters = [])`
    #[wasm_bindgen(constructor)]
    #[must_use]
    pub fn new(tasks: JsValue, lists: JsValue, filters: Option<js_sys::Object>) -> Self {
        Self::shared(std::rc::Rc::new(std::cell::RefCell::new(State {
            inner: links::LinkIndex::new(),
            source: Source::Js(JsSource {
                tasks,
                lists,
                filters: filters.map_or_else(|| js_sys::Array::new().into(), JsValue::from),
            }),
            mentions: Mentions::default(),
        })))
    }

    /// `changeTask(before, after)`
    #[wasm_bindgen(js_name = "changeTask")]
    pub fn change_task(&mut self, before: &JsValue, after: &JsValue) {
        self.with(|inner, _| {
            inner.change_task(link_task(before).as_ref(), link_task(after).as_ref());
        });
    }

    /// `setLists(lists)` (on `view.links`: read again from the view)
    #[wasm_bindgen(js_name = "setLists")]
    pub fn set_lists(&mut self, lists: JsValue) {
        let mut state = self.state.borrow_mut();
        if let Source::Js(s) = &mut state.source {
            s.lists = lists;
        }
        state.inner.set_lists();
    }

    /// `setFilters(filters)` (on `view.links`: read again from the view)
    #[wasm_bindgen(js_name = "setFilters")]
    pub fn set_filters(&mut self, filters: JsValue) {
        let mut state = self.state.borrow_mut();
        if let Source::Js(s) = &mut state.source {
            s.filters = filters;
        }
        state.inner.set_filters();
    }

    /// `taskCode(id)`
    #[wasm_bindgen(js_name = "taskCode")]
    pub fn task_code(&mut self, id: &str) -> String {
        self.with(|inner, source| inner.task_code(id, source))
    }

    /// `listCode(id)`
    #[wasm_bindgen(js_name = "listCode")]
    pub fn list_code(&mut self, id: &str) -> String {
        self.with(|inner, source| inner.list_code(id, source))
    }

    /// `filterCode(id)`
    #[wasm_bindgen(js_name = "filterCode")]
    pub fn filter_code(&mut self, id: &str) -> String {
        self.with(|inner, source| inner.filter_code(id, source))
    }

    /// `task(code)`
    pub fn task(&mut self, code: &str) -> JsValue {
        or_null(self.with(|inner, source| inner.task(code, source)))
    }

    /// `list(code)`
    pub fn list(&mut self, code: &str) -> JsValue {
        or_null(self.with(|inner, source| inner.list(code, source)))
    }

    /// `filter(code)`
    pub fn filter(&mut self, code: &str) -> JsValue {
        or_null(self.with(|inner, source| inner.filter(code, source)))
    }

    /// `listOf(taskId)`
    #[wasm_bindgen(js_name = "listOf")]
    pub fn list_of(&mut self, task: &str) -> JsValue {
        or_null(self.with(|inner, source| inner.list_of(task, source)))
    }

    /// `readMentions(count)`
    #[wasm_bindgen(js_name = "readMentions")]
    pub fn read_mentions(&mut self, count: usize) -> bool {
        let State {
            source, mentions, ..
        } = &mut *self.state.borrow_mut();
        match source {
            Source::View(v) => mentions.read(v.borrow().view(), count),
            Source::Js(_) => true,
        }
    }

    /// `mentionsOf(taskId, servers)`
    #[wasm_bindgen(js_name = "mentionsOf")]
    #[expect(
        clippy::needless_pass_by_value,
        reason = "wasm-bindgen hands a JS array over as a Vec"
    )]
    pub fn mentions_of(&mut self, task: &str, servers: Vec<String>) -> Vec<String> {
        let State {
            inner,
            source,
            mentions,
        } = &mut *self.state.borrow_mut();
        let Source::View(v) = source else {
            return Vec::new();
        };
        let servers: Vec<&str> = servers.iter().map(String::as_str).collect();
        mentions.to(task, &servers, v.borrow().view(), inner)
    }
}
