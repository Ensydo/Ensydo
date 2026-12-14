//! `picks.ts`: the tasks a view collects from every list, worked out per list only when that
//! list's tasks changed, and the same tasks as last time as the very same array. Which arrays are
//! the same is a matter of JS objects, so this is the shell's: the kernel decides what's kept
//! (`tasks.rs`, `filters.rs`), this keeps the arrays.

use std::collections::BTreeMap;

use js_sys::{Array, Function, Object};
use wasm_bindgen::prelude::*;

use crate::convert::{call, get, items, string_of};

/// Which of a list's tasks a view looks at (`PickFrom`)
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum From {
    /// `'open'`
    Open,
    /// `'done'`
    Done,
    /// `'all'`
    All,
}

impl From {
    /// As `#of` reads it: `undefined` is the default `'open'`, anything but `'open'` and
    /// `'done'` takes both.
    fn parse(value: &JsValue) -> Self {
        if value.is_undefined() {
            return Self::Open;
        }
        match value.as_string().as_deref() {
            Some("open") => Self::Open,
            Some("done") => Self::Done,
            _ => Self::All,
        }
    }
}

struct ListPick {
    open: JsValue,
    done: JsValue,
    key: String,
    tasks: Array,
}

struct Last {
    key: String,
    parts: Vec<Array>,
    tasks: JsValue,
}

/// What a `keep` callback says of a task in a list.
pub type Keep<'a> = dyn FnMut(&JsValue, &JsValue) -> Result<bool, JsValue> + 'a;
/// Puts the tasks in order (a copy).
pub type Order<'a> = dyn Fn(&Array) -> Result<Array, JsValue> + 'a;
/// What `keep` depends on per list besides the key.
pub type ListKey<'a> = dyn Fn(&JsValue) -> Result<String, JsValue> + 'a;

/// `sameItems`: the same objects in the same order.
fn same_items(a: &Array, b: &Array) -> bool {
    a.length() == b.length() && a.iter().zip(b.iter()).all(|(x, y)| Object::is(&x, &y))
}

/// A list's ID as a `Map` key.
fn list_id(list: &JsValue) -> Result<String, JsValue> {
    let id = get(list, "id")?;
    Ok(id.as_string().unwrap_or_else(|| format!("{id:?}")))
}

/// `Picks`' state.
#[derive(Default)]
pub struct PickState {
    lists: BTreeMap<String, ListPick>,
    last: Option<Last>,
}

impl PickState {
    /// `Picks.pick(view, key, keep, { from, order, listKey })`
    ///
    /// # Errors
    /// What a callback throws, or a view that isn't one.
    pub fn pick(
        &mut self,
        view: &JsValue,
        key: &str,
        keep: &mut Keep<'_>,
        from: From,
        order: Option<&Order<'_>>,
        list_key: Option<&ListKey<'_>>,
    ) -> Result<JsValue, JsValue> {
        let mut parts = Vec::new();
        for l in items(&get(view, "lists")?)? {
            let k = match list_key {
                Some(f) => format!("{key}\n{}", f(&l)?),
                None => key.to_owned(),
            };
            parts.push(self.of(&l, k, keep, from)?);
        }
        if let Some(last) = &self.last
            && last.key == key
            && last.parts.len() == parts.len()
            && last.parts.iter().zip(&parts).all(|(a, b)| Object::is(a, b))
        {
            return Ok(last.tasks.clone());
        }
        let flat: Array = match parts.as_slice() {
            [one] => one.clone(),
            _ => parts.iter().flat_map(|p| p.iter()).collect(),
        };
        let tasks: JsValue = match order {
            Some(order) => order(&flat)?.into(),
            None => flat.into(),
        };
        self.last = Some(Last {
            key: key.to_owned(),
            parts,
            tasks: tasks.clone(),
        });
        Ok(tasks)
    }

    fn of(
        &mut self,
        list: &JsValue,
        key: String,
        keep: &mut Keep<'_>,
        from: From,
    ) -> Result<Array, JsValue> {
        let open = if from == From::Done {
            JsValue::UNDEFINED
        } else {
            get(list, "open")?
        };
        let done = if from == From::Open {
            JsValue::UNDEFINED
        } else {
            get(list, "done")?
        };
        let id = list_id(list)?;
        let had = self.lists.get(&id);
        if let Some(had) = had
            && had.key == key
            && Object::is(&had.open, &open)
            && Object::is(&had.done, &done)
        {
            return Ok(had.tasks.clone());
        }
        let found = Array::new();
        for t in items(&open)?.into_iter().chain(items(&done)?) {
            if keep(&t, list)? {
                found.push(&t);
            }
        }
        // The same tasks: the same array, so the whole view's needn't be put together again.
        let tasks = match had {
            Some(had) if had.key == key && same_items(&had.tasks, &found) => had.tasks.clone(),
            _ => found,
        };
        self.lists.insert(
            id,
            ListPick {
                open,
                done,
                key,
                tasks: tasks.clone(),
            },
        );
        Ok(tasks)
    }
}

/// `picks.ts` `Picks`
#[wasm_bindgen(js_name = "picks__Picks")]
#[derive(Default)]
pub struct Picks {
    state: PickState,
}

#[wasm_bindgen(js_class = "picks__Picks")]
impl Picks {
    /// `new Picks()`
    #[wasm_bindgen(constructor)]
    #[must_use]
    pub fn new() -> Self {
        Self::default()
    }

    /// `pick(view, key, keep, { from = 'open', order, listKey } = {})`
    ///
    /// # Errors
    /// What a callback throws.
    pub fn pick(
        &mut self,
        view: &JsValue,
        key: &JsValue,
        keep: &Function,
        options: &JsValue,
    ) -> Result<JsValue, JsValue> {
        let option = |name: &str| -> Result<JsValue, JsValue> {
            if options.is_undefined() || options.is_null() {
                Ok(JsValue::UNDEFINED)
            } else {
                get(options, name)
            }
        };
        let from = From::parse(&option("from")?);
        let order = option("order")?;
        let list_key: Option<Function> = option("listKey")?.dyn_into().ok();
        let key = key.as_string().unwrap_or_default();
        let mut keep = |t: &JsValue, l: &JsValue| Ok(keep.call2(&JsValue::NULL, t, l)?.is_truthy());
        // `[...flat].sort(order)`
        let sort =
            |flat: &Array| call(&flat.slice(0, flat.length()), "sort", &[&order])?.dyn_into();
        let by_list = |l: &JsValue| -> Result<String, JsValue> {
            let f = list_key.as_ref().ok_or_else(JsValue::undefined)?;
            let v = f.call1(&JsValue::NULL, l)?;
            string_of(&v)
        };
        self.state.pick(
            view,
            &key,
            &mut keep,
            from,
            order.is_truthy().then_some(&sort as &Order<'_>),
            list_key.is_some().then_some(&by_list as &ListKey<'_>),
        )
    }
}
