//! `view.ts`, on `ensydo-kernel`'s `view`. The kernel works the view out of the records; this
//! keeps the JS objects of what didn't change from view to view (the same task, list, habit or
//! array object when it's the same as before), as the TS's view does, and the records'
//! objects for `reminderRecords`.

use ensydo_kernel::js::truthy;
use std::cell::RefCell;
use std::collections::BTreeSet;
use std::rc::Rc;

use ensydo_kernel::mentions::Mentions;
use ensydo_kernel::view::{self as kernel, ListOwners, Record, ViewOptions};
use indexmap::IndexMap;
use js_sys::{Array, Function, Map, Object, Reflect};
use serde_json::Value;
use wasm_bindgen::prelude::*;

use super::links::{LinkIndex, Source, State};
use crate::convert::{fields_out, get, json_in, json_out, plain};

type Obj = serde_json::Map<String, Value>;

/// A JS `Record<string, Entry>` (or `undefined`).
fn entries(value: &JsValue) -> Result<Option<serde_json::Map<String, Value>>, JsValue> {
    if value.is_undefined() || value.is_null() {
        return Ok(None);
    }
    Ok(match json_in(value)? {
        Value::Object(m) => Some(m),
        _ => None,
    })
}

/// `view.ts` `attachmentsOf`
#[wasm_bindgen(js_name = "view__attachmentsOf")]
pub fn attachments_of(entries_: &JsValue) -> Result<JsValue, JsValue> {
    let out = ensydo_kernel::view::attachments_of(entries(entries_)?.as_ref());
    json_out(&Value::Array(out))
}

/// `view.ts` `checklistItems`
#[wasm_bindgen(js_name = "view__checklistItems")]
pub fn checklist_items(lines: &JsValue) -> Result<JsValue, JsValue> {
    let out = ensydo_kernel::view::checklist_items(entries(lines)?.as_ref());
    json_out(&Value::Array(out))
}

/// `Object.is(a, b)`
fn same(a: &JsValue, b: &JsValue) -> bool {
    Object::is(a, b)
}

/// Whether two arrays hold the same objects (`sameItems`).
fn same_items(a: &[JsValue], b: &[JsValue]) -> bool {
    a.len() == b.len() && a.iter().zip(b).all(|(x, y)| same(x, y))
}

/// A JS array of these.
fn array(items: &[JsValue]) -> JsValue {
    items.iter().collect::<Array>().into()
}

/// A JS `Map` of these.
fn js_map<'a>(entries: impl IntoIterator<Item = (&'a str, JsValue)>) -> JsValue {
    let m = Map::new();
    for (k, v) in entries {
        m.set(&k.into(), &v);
    }
    m.into()
}

/// The items of a JS iterable (an error if it isn't one).
fn items(iterable: &JsValue) -> Result<Vec<JsValue>, JsValue> {
    match js_sys::try_iter(iterable)? {
        Some(it) => it.collect(),
        None => Err(js_sys::TypeError::new("not iterable").into()),
    }
}

/// How many records or tasks cross at once as one JSON text ([`records_of`], [`tasks_out`]): a
/// crossing for each was much of a large account's first view, all in one would be a huge string.
const AT_ONCE: usize = 200;

/// `LocalRecord`s as the kernel reads them, their payloads through one JSON text. History comes
/// without its payload: the view shows none of it, and on a large account it's as much text as
/// the tasks (copied here right after the start: zQK6zDIE).
fn records_of(records: &[JsValue]) -> Result<Vec<Record>, JsValue> {
    let payloads = Array::new();
    let [kind, log] = ["type", "log"].map(JsValue::from);
    for r in records {
        let payload = get(r, "payload")?;
        let history = payload.is_object() && Reflect::get(&payload, &kind)? == log;
        payloads.push(&if history { JsValue::NULL } else { payload });
    }
    let Value::Array(payloads) = json_in(&payloads)? else {
        return Ok(Vec::new());
    };
    records
        .iter()
        .zip(payloads)
        .map(|(r, payload)| {
            let text = |name: &str| get(r, name).map(|v| v.as_string().unwrap_or_default());
            Ok(Record {
                id: text("id")?,
                space_id: text("spaceId")?,
                // (None, `undefined` and `null` in JS, is `null` in the text.)
                payload: match payload {
                    Value::Object(m) => Some(m),
                    _ => None,
                },
            })
        })
        .collect()
}

/// A task of the kernel's view as JS: with every field (the view leaves the defaults out).
fn task_out(t: &Obj) -> Result<JsValue, JsValue> {
    js_sys::JSON::parse(&kernel::whole_task_json(t))
}

/// [`task_out`] of many, through one JSON text. Their notes, most of a large account's text, are
/// the records' own strings, not written, read and kept once more.
fn tasks_out(
    tasks: &[(&String, &Obj)],
    records: &IndexMap<String, JsValue>,
) -> Result<Array, JsValue> {
    let mut text = String::from("[");
    for (i, (_, t)) in tasks.iter().enumerate() {
        if i > 0 {
            text.push(',');
        }
        text.push_str(&kernel::whole_task_json_without_body(t));
    }
    text.push(']');
    // Its own error, not JSON.parse's: that one quotes the text, which is decrypted content.
    let out: Array = js_sys::JSON::parse(&text)
        .map_err(|_| plain("the view's tasks"))?
        .unchecked_into();
    let [payload, fields, body] = ["payload", "fields", "body"].map(JsValue::from);
    for ((id, t), js) in tasks.iter().zip(out.iter()) {
        let Some(text) = t.get("body") else { continue };
        let own = records
            .get(*id)
            .map(|r| Reflect::get(&Reflect::get(&Reflect::get(r, &payload)?, &fields)?, &body));
        let own = match own.transpose()? {
            Some(own) if own.is_string() => own,
            _ => json_out(text)?,
        };
        Reflect::set(&js, &body, &own)?;
    }
    Ok(out)
}

/// JS objects kept by ID with the value they were made from.
#[derive(Default)]
struct Objects {
    by_id: IndexMap<String, (Obj, JsValue)>,
    /// What a pass over all of a part keeps (`of`); it takes `by_id`'s place at `settle`.
    next: Option<IndexMap<String, (Obj, JsValue)>>,
}

/// The object for `value`, made from `before`'s if there was one: the same if it's the same.
fn object_of(before: Option<&(Obj, JsValue)>, value: &Obj) -> Result<JsValue, JsValue> {
    match before {
        Some((v, js)) if v == value => Ok(js.clone()),
        Some((v, js)) => changed(value, v, js),
        None => fields_out(value),
    }
}

impl Objects {
    /// The object for `value`, kept in place (a part changed object by object).
    fn keep(&mut self, id: &str, value: &Obj) -> Result<JsValue, JsValue> {
        if let Some((v, js)) = self.by_id.get(id)
            && v == value
        {
            return Ok(js.clone());
        }
        let js = object_of(self.by_id.get(id), value)?;
        self.by_id
            .insert(id.to_owned(), (value.clone(), js.clone()));
        Ok(js)
    }

    /// The object for `value` in a pass over all of a part: the one before if that was made
    /// from the same value. What the pass didn't meet goes at `settle`.
    fn of(&mut self, id: &str, value: &Obj) -> Result<JsValue, JsValue> {
        let Self { by_id, next } = self;
        let next = next.get_or_insert_with(IndexMap::new);
        if let Some((_, js)) = next.get(id).filter(|(v, _)| v == value) {
            return Ok(js.clone());
        }
        let js = object_of(by_id.get(id), value)?;
        next.insert(id.to_owned(), (value.clone(), js.clone()));
        Ok(js)
    }

    /// The end of a pass (`of`): only what it met is kept.
    fn settle(&mut self) {
        if let Some(next) = self.next.take() {
            self.by_id = next;
        }
    }
}

/// A new object for `value`, which was `old` (made as `old_js`): its fields that are the same
/// keep their objects, as the TS's spread of the task made from the record does, and so do the
/// items with IDs (comments, checklist lines, attachments) of an array that changed.
fn changed(value: &Obj, old: &Obj, old_js: &JsValue) -> Result<JsValue, JsValue> {
    let js = fields_out(value)?;
    for (k, v) in value {
        let Some(before) = old.get(k).filter(|b| b.is_object() || b.is_array()) else {
            continue;
        };
        let key = JsValue::from(k.as_str());
        let before_js = Reflect::get(old_js, &key)?;
        if before == v {
            Reflect::set(&js, &key, &before_js)?;
            continue;
        }
        let (Some(items), Some(before)) = (v.as_array(), before.as_array()) else {
            continue;
        };
        let now = Array::from(&Reflect::get(&js, &key)?);
        let before_items = Array::from(&before_js);
        let id_of = |x: &Value| x.get("id").and_then(Value::as_str).map(str::to_owned);
        for (i, item) in (0u32..).zip(items) {
            let Some(id) = id_of(item) else {
                continue;
            };
            let same = (0u32..)
                .zip(before)
                .find(|(_, b)| id_of(b).as_deref() == Some(id.as_str()) && *b == item);
            if let Some((j, _)) = same {
                now.set(i, before_items.get(j));
            }
        }
    }
    Ok(js)
}

/// An array kept from view to view: the same one while it holds the same objects.
#[derive(Default)]
struct Kept {
    items: Vec<JsValue>,
    js: Option<JsValue>,
}

impl Kept {
    fn of(&mut self, items: Vec<JsValue>) -> JsValue {
        if let Some(js) = self.js.as_ref().filter(|_| same_items(&self.items, &items)) {
            return js.clone();
        }
        let js = array(&items);
        self.items = items;
        self.js = Some(js.clone());
        js
    }
}

/// A JS `Map` kept from view to view: the same one while its entries are.
#[derive(Default)]
struct KeptMap<V: PartialEq> {
    value: Option<IndexMap<String, V>>,
    js: Option<JsValue>,
}

impl<V: PartialEq> KeptMap<V> {
    fn of(
        &mut self,
        value: IndexMap<String, V>,
        to_js: impl Fn(&V) -> Result<JsValue, JsValue>,
    ) -> Result<JsValue, JsValue> {
        if let (Some(before), Some(js)) = (&self.value, &self.js)
            && before.len() == value.len()
            && before.iter().zip(&value).all(|(a, b)| a == b)
        {
            return Ok(js.clone());
        }
        let entries = value
            .iter()
            .map(|(k, v)| Ok((k.as_str(), to_js(v)?)))
            .collect::<Result<Vec<_>, JsValue>>()?;
        let js = js_map(entries);
        self.value = Some(value);
        self.js = Some(js.clone());
        Ok(js)
    }
}

/// A list's JS object and what it was made of.
struct ListJs {
    fields: Obj,
    /// The task IDs in `open`, `done` and `trashed`, as their arrays hold them
    ids: [Vec<String>; 3],
    /// `open`, `done` and `trashed`
    arrays: Vec<JsValue>,
    /// `sections`: its objects, and the array
    sections: (Vec<JsValue>, JsValue),
    /// Its sections' IDs (their objects are kept in `Shown::sections`)
    section_ids: Vec<String>,
    js: JsValue,
}

/// The array of `items`: `before`'s if it holds the same objects.
fn kept_array(before: Option<(&[JsValue], &JsValue)>, items: &[JsValue]) -> JsValue {
    match before {
        Some((b, js)) if same_items(b, items) => js.clone(),
        _ => array(items),
    }
}

/// `u32` of an index into a JS array (which holds fewer than 2^32 items).
fn at(i: usize) -> u32 {
    u32::try_from(i).unwrap_or(u32::MAX)
}

/// A stretch spliced at most this long: past it, the array is made anew.
const SPLICE_LIMIT: usize = 64;

/// The array of the tasks `ids`, where `before` was the array of `had`: the same while no task in
/// it changed; else, as `view.ts` `patchBuckets` does, a copy with only the stretch that changed
/// spliced and the tasks of `fresh` (a new object, the same place) set anew. So a change costs
/// a few calls into JS, not one for each task the list holds (iwSTm6K1).
fn patched(
    before: Option<(&[String], &JsValue)>,
    ids: &[String],
    fresh: &BTreeSet<String>,
    object: &dyn Fn(&str) -> JsValue,
) -> JsValue {
    let anew = || array(&ids.iter().map(|id| object(id)).collect::<Vec<_>>());
    let Some((had, js)) = before else {
        return anew();
    };
    let start = had.iter().zip(ids).take_while(|(a, b)| a == b).count();
    let (had_rest, ids_rest) = (
        had.get(start..).unwrap_or(&[]),
        ids.get(start..).unwrap_or(&[]),
    );
    let end = had_rest
        .iter()
        .rev()
        .zip(ids_rest.iter().rev())
        .take_while(|(a, b)| a == b)
        .count();
    let gone = had_rest.len() - end;
    let came = ids_rest.get(..ids_rest.len() - end).unwrap_or(&[]);
    if gone + came.len() > SPLICE_LIMIT {
        return anew();
    }
    let kept: Vec<usize> = if fresh.is_empty() {
        Vec::new()
    } else {
        (0..start)
            .chain(start + came.len()..ids.len())
            .filter(|i| ids.get(*i).is_some_and(|id| fresh.contains(id)))
            .collect()
    };
    if gone == 0 && came.is_empty() && kept.is_empty() {
        return js.clone();
    }
    let out = Array::from(js).slice(0, at(had.len()));
    if gone > 0 || !came.is_empty() {
        let items: Vec<JsValue> = came.iter().map(|id| object(id)).collect();
        out.splice_many(at(start), at(gone), &items);
    }
    for i in kept {
        if let Some(id) = ids.get(i) {
            out.set(at(i), object(id));
        }
    }
    out.into()
}

/// `view.ts` `MapWindow`: a new read-only object over the same JS `Map`, so a view that changed
/// has a new `tasks` (or `subtasks`) while nothing is copied, and an older view reads the map as
/// it is now, as the TS's does.
fn window(map: &Map) -> Result<JsValue, JsValue> {
    let w = Object::new();
    let proto = Object::get_prototype_of(map.as_ref());
    let method = |name: &str| -> Result<JsValue, JsValue> {
        let f: Function = Reflect::get(&proto, &name.into())?.dyn_into()?;
        Ok(f.bind0(map.as_ref()).into())
    };
    for name in ["get", "has", "entries", "keys", "values"] {
        let f = method(name)?;
        Reflect::set(&w, &name.into(), &f)?;
    }
    // (`forEach` hands its callback the window, as `MapWindow`'s does.)
    let for_each: JsValue = FOR_EACH.with(|f| f.bind2(&JsValue::NULL, map.as_ref(), &w).into());
    Reflect::set(&w, &"forEach".into(), &for_each)?;
    let entries = method("entries")?;
    Reflect::set(&w, &js_sys::Symbol::iterator(), &entries)?;
    let size = Reflect::get_own_property_descriptor(&proto, &"size".into())?;
    let getter: Function = Reflect::get(&size, &"get".into())?.dyn_into()?;
    let descriptor = Object::new();
    let getter: JsValue = getter.bind0(map.as_ref()).into();
    Reflect::set(&descriptor, &"get".into(), &getter)?;
    Object::define_property(&w, &"size".into(), &descriptor);
    Ok(w.into())
}

thread_local! {
    /// `MapWindow#forEach(fn, thisArg)` once bound to a map and its window: one function for
    /// every window (the app's CSP has no 'unsafe-eval' for a `new Function`).
    static FOR_EACH: Function = Closure::<dyn Fn(Map, JsValue, JsValue, JsValue) -> Result<(), JsValue>>::new(
        |map: Map, window: JsValue, f: JsValue, this: JsValue| {
            let f: Function = f.dyn_into()?;
            let mut thrown = None;
            map.for_each(&mut |value, key| {
                if thrown.is_none()
                    && let Err(e) = f.call3(&this, &value, &key, &window)
                {
                    thrown = Some(e);
                }
            });
            thrown.map_or(Ok(()), Err)
        },
    )
    .into_js_value()
    .unchecked_into();
}

/// What's kept from view to view.
#[derive(Default)]
struct Shown {
    /// The tasks' objects by ID. What each was made of isn't kept beside it (a whole copy of the
    /// account, zQK6zDIE): the kernel's delta brings a changed task as it was.
    tasks: IndexMap<String, JsValue>,
    /// The tasks' objects by ID, changed in place: each view's `tasks` is a window on it.
    task_map: Map,
    lists: IndexMap<String, ListJs>,
    sections: Objects,
    inbox: Option<JsValue>,
    subtasks: IndexMap<String, (Vec<JsValue>, JsValue)>,
    /// The subtasks by parent, changed in place: a new window when some parent's changed.
    subtask_map: Map,
    subtask_window: Option<JsValue>,
    /// The objects of each part with IDs (habits, categories, calendars, filters, templates)
    objects: IndexMap<&'static str, Objects>,
    arrays: IndexMap<&'static str, Kept>,
    maps: IndexMap<&'static str, KeptMap<Value>>,
    profiles: KeptMap<JsValue>,
    profile_objects: Objects,
    /// The parts' JS values as of the last view, by name
    parts: IndexMap<&'static str, JsValue>,
    /// The task IDs in `trashedTasks`, as its array holds them
    trash_ids: Vec<String>,
    /// The saved filters' IDs, in order (`view.links` reads them again when they change)
    filter_ids: Vec<String>,
}

/// The `ViewOptions` callbacks.
struct Options {
    inbox_name: Option<Function>,
    me: Option<Function>,
    german: Option<Function>,
    watched: Option<Function>,
    spaces: Option<Function>,
}

/// `view.ts` `ViewBuilder`
#[wasm_bindgen(js_name = "view__ViewBuilder")]
pub struct ViewBuilder {
    /// The kernel's builder, which `view.links` reads too
    kernel: Rc<RefCell<kernel::ViewBuilder>>,
    options: Options,
    /// The records' objects, by ID (a new object for one is a change)
    records: IndexMap<String, JsValue>,
    /// The records that have a part in reminders, by ID
    reminders: IndexMap<String, JsValue>,
    reminders_changed: bool,
    reminder_array: JsValue,
    view: Option<JsValue>,
    links: Rc<RefCell<State>>,
    links_js: Option<JsValue>,
    shown: Shown,
    /// A build failed partway: the next makes every object anew, as the first does.
    broken: bool,
    /// Records came in by `stage` since the last view: the next `update` builds.
    staged: bool,
}

/// A callback of `options`, if it has one.
fn callback(options: &JsValue, name: &str) -> Option<Function> {
    if options.is_undefined() || options.is_null() {
        return None;
    }
    get(options, name).ok()?.dyn_into().ok()
}

#[wasm_bindgen(js_class = "view__ViewBuilder")]
impl ViewBuilder {
    /// `new ViewBuilder(options = {})`
    #[wasm_bindgen(constructor)]
    #[must_use]
    pub fn new(options: &JsValue) -> Self {
        let kernel = Rc::new(RefCell::new(kernel::ViewBuilder::new()));
        Self {
            options: Options {
                inbox_name: callback(options, "inboxName"),
                me: callback(options, "me"),
                german: callback(options, "german"),
                watched: callback(options, "watched"),
                spaces: callback(options, "spaces"),
            },
            records: IndexMap::new(),
            reminders: IndexMap::new(),
            reminders_changed: true,
            reminder_array: Array::new().into(),
            view: None,
            links: Rc::new(RefCell::new(State {
                inner: ensydo_kernel::links::LinkIndex::new(),
                source: Source::View(Rc::clone(&kernel)),
                mentions: Mentions::default(),
            })),
            kernel,
            links_js: None,
            shown: Shown::default(),
            broken: false,
            staged: false,
        }
    }

    /// `watchedChanged()`: the view after the watched lists or the spaces changed.
    #[wasm_bindgen(js_name = "watchedChanged")]
    pub fn watched_changed(&mut self) -> Result<JsValue, JsValue> {
        self.build()
    }

    /// `view`: the view as of the last change (empty before any).
    #[wasm_bindgen(getter)]
    pub fn view(&mut self) -> Result<JsValue, JsValue> {
        match &self.view {
            Some(v) => Ok(v.clone()),
            None => self.build(),
        }
    }

    /// `reset(records)`: everything anew from these records.
    pub fn reset(&mut self, records: &JsValue) -> Result<JsValue, JsValue> {
        let mut next: IndexMap<String, JsValue> = IndexMap::new();
        for r in items(records)? {
            let id = get(&r, "id")?.as_string().unwrap_or_default();
            next.insert(id, r);
        }
        let removed: Vec<String> = self
            .records
            .keys()
            .filter(|id| !next.contains_key(*id))
            .cloned()
            .collect();
        let next: Vec<JsValue> = next.into_values().collect();
        self.apply(&next, removed)
    }

    /// `update(changed, removed = [])`: the view after these records came or changed and those
    /// went.
    pub fn update(&mut self, changed: &JsValue, removed: &JsValue) -> Result<JsValue, JsValue> {
        let removed = removed_ids(removed)?;
        self.apply(&items(changed)?, removed)
    }

    /// `stage(changed, removed = [])`: takes these records in without working out the view; the
    /// next `update` does, once, for all that came in since (a big read in steps).
    pub fn stage(&mut self, changed: &JsValue, removed: &JsValue) -> Result<(), JsValue> {
        let removed = removed_ids(removed)?;
        if self.take(&items(changed)?, removed)? {
            self.staged = true;
        }
        Ok(())
    }
}

/// `removed = []`: the IDs.
fn removed_ids(removed: &JsValue) -> Result<Vec<String>, JsValue> {
    if removed.is_undefined() {
        return Ok(Vec::new());
    }
    Ok(items(removed)?
        .iter()
        .map(|id| id.as_string().unwrap_or_default())
        .collect())
}

impl ViewBuilder {
    /// `update`, on what it was handed.
    fn apply(&mut self, changed: &[JsValue], removed: Vec<String>) -> Result<JsValue, JsValue> {
        // Nothing new (the records as they were: jwrTKxzX) and nothing staged: the same view.
        let touched = self.take(changed, removed)? || self.staged;
        match &self.view {
            Some(view) if !touched => Ok(view.clone()),
            _ => self.build(),
        }
    }

    /// Takes the records in (the kernel keeps what changed until its next view); whether any
    /// was new.
    fn take(&mut self, changed: &[JsValue], removed: Vec<String>) -> Result<bool, JsValue> {
        let mut touched = false;
        {
            let mut kernel = self.kernel.borrow_mut();
            for id in removed {
                // (Which record comes first doesn't count: `swap_remove` takes no walk.)
                if self.records.swap_remove(&id).is_none() {
                    continue;
                }
                touched = true;
                kernel.remove(&id);
                if self.reminders.shift_remove(&id).is_some() {
                    self.reminders_changed = true;
                }
            }
            for some in changed.chunks(AT_ONCE) {
                for (record, r) in records_of(some)?.into_iter().zip(some) {
                    let id = record.id.clone();
                    if self.records.get(&id).is_some_and(|old| same(old, r)) {
                        continue;
                    }
                    touched = true;
                    let concerns =
                        ensydo_kernel::reminders::concerns_reminders(record.payload.as_ref());
                    self.records.insert(id.clone(), r.clone());
                    // (Nobody reads the kernel's records back here: `self.records` are the whole ones.)
                    kernel.add(ensydo_kernel::view::compact(record));
                    if concerns {
                        self.reminders.insert(id, r.clone());
                        self.reminders_changed = true;
                    } else if self.reminders.shift_remove(&id).is_some() {
                        self.reminders_changed = true;
                    }
                }
            }
        }
        Ok(touched)
    }

    /// `ViewBuilder#build`: the kernel patches its view with what changed (`update`), and this
    /// makes new objects only for what its delta names; the rest keep theirs. So a change costs
    /// what it touches, not what the account holds (iwSTm6K1).
    fn build(&mut self) -> Result<JsValue, JsValue> {
        self.staged = false;
        let built = self.patch();
        // (The kernel's delta is spent: the next makes everything anew rather than leave an
        // object of before.)
        self.broken |= built.is_err();
        built
    }

    /// [`ViewBuilder::build`], which may fail partway.
    #[expect(clippy::too_many_lines, reason = "the view's parts, one by one")]
    fn patch(&mut self) -> Result<JsValue, JsValue> {
        let inbox_name = match &self.options.inbox_name {
            Some(f) => f.call0(&JsValue::NULL)?.as_string().unwrap_or_default(),
            None => "Inbox".to_owned(),
        };
        let german = match &self.options.german {
            Some(f) => f.call0(&JsValue::NULL)?.is_truthy(),
            None => false,
        };
        let me = match &self.options.me {
            Some(f) => f.call0(&JsValue::NULL)?.as_string(),
            None => self.kernel.borrow().personal_guess().map(str::to_owned),
        };
        let mut watched: IndexMap<String, Option<String>> = IndexMap::new();
        if let Some(f) = &self.options.watched {
            for entry in items(&f.call0(&JsValue::NULL)?)? {
                let entry = Array::from(&entry);
                if let Some(list) = entry.get(0).as_string() {
                    watched.insert(list, entry.get(1).as_string());
                }
            }
        }
        let owners = match &self.options.spaces {
            Some(f) => list_owners(&f.call0(&JsValue::NULL)?)?,
            None => ListOwners::default(),
        };
        let delta = self.kernel.borrow_mut().update(&ViewOptions {
            inbox_name: &inbox_name,
            me: me.as_deref(),
            watched: &watched,
            owners: &owners,
            german,
        });
        let kernel = self.kernel.borrow();
        let data = kernel.view();
        if self.broken {
            self.shown = Shown::default();
            let mut links = self.links.borrow_mut();
            links.inner = ensydo_kernel::links::LinkIndex::new();
            // (Read again whole when it had been: nobody asks for it in steps a second time.)
            let read = links.mentions.ready();
            links.mentions = Mentions::default();
            if read {
                links.mentions.read(data, usize::MAX);
            }
        }
        let full = delta.full || std::mem::take(&mut self.broken);
        let shown = &mut self.shown;

        // The tasks that changed: a new object each (its fields that are the same keep theirs),
        // and the lists, parents and trash they were or are in to look at again.
        let mut places: Vec<(Option<String>, Option<String>)> = Vec::new();
        // The tasks with a new object
        let mut fresh: BTreeSet<String> = BTreeSet::new();
        let mut lists: BTreeSet<&str> = delta.lists.iter().map(String::as_str).collect();
        let mut parents: BTreeSet<&str> = delta.subtasks.iter().map(String::as_str).collect();
        let mut trash = delta.trashed_tasks || full;
        let text = |o: &Obj, k: &str| o.get(k).and_then(Value::as_str).map(str::to_owned);
        if full {
            let all: Vec<(&String, &Obj)> = data.tasks.iter().collect();
            for some in all.chunks(AT_ONCE) {
                for ((id, _), js) in some.iter().zip(tasks_out(some, &self.records)?.iter()) {
                    shown.task_map.set(&JsValue::from(id.as_str()), &js);
                    shown.tasks.insert((*id).clone(), js);
                }
            }
            lists.extend(data.all_lists.keys().map(String::as_str));
            parents.extend(data.subtasks.keys().map(String::as_str));
        }
        for c in delta.tasks.iter().filter(|_| !full) {
            let key = JsValue::from(c.id.as_str());
            if let Some(old) = &c.was {
                trash |= truthy(old.get("deletedAt"));
                places.push((text(old, "listId"), text(old, "parent")));
            }
            match data.tasks.get(&c.id) {
                Some(t) => {
                    trash |= truthy(t.get("deletedAt"));
                    places.push((text(t, "listId"), text(t, "parent")));
                    let js = match (&c.was, shown.tasks.get(&c.id)) {
                        (Some(old), Some(js)) if old == t => js.clone(),
                        (Some(old), Some(js)) => {
                            changed(&kernel::whole_task(t), &kernel::whole_task(old), js)?
                        }
                        _ => task_out(t)?,
                    };
                    if !shown.tasks.get(&c.id).is_some_and(|had| same(had, &js)) {
                        fresh.insert(c.id.clone());
                        shown.task_map.set(&key, &js);
                        shown.tasks.insert(c.id.clone(), js);
                    }
                }
                None => {
                    shown.tasks.swap_remove(&c.id);
                    shown.task_map.delete(&key);
                }
            }
        }
        for (list, parent) in &places {
            lists.extend(list.as_deref());
            parents.extend(parent.as_deref());
        }
        let tasks = &shown.tasks;
        let object = |id: &str| tasks.get(id).cloned().unwrap_or(JsValue::UNDEFINED);
        let objects =
            |ids: &[String]| -> Vec<JsValue> { ids.iter().map(|id| object(id)).collect() };

        // The lists: the same object while its fields and tasks are.
        let mut lists_came_or_went = full;
        for id in &lists {
            let before = shown.lists.get(*id);
            let Some(l) = data.all_lists.get(*id) else {
                if let Some(b) = shown.lists.swap_remove(*id) {
                    for s in &b.section_ids {
                        shown.sections.by_id.swap_remove(s);
                    }
                    lists_came_or_went = true;
                }
                continue;
            };
            lists_came_or_went |= before.is_none();
            let ids = [l.open.clone(), l.done.clone(), l.trashed.clone()];
            // Each bucket the same array while its tasks are; the sections while their objects are.
            let arrays: Vec<JsValue> = ids
                .iter()
                .enumerate()
                .map(|(i, ids)| {
                    let b = before.and_then(|b| Some((b.ids.get(i)?.as_slice(), b.arrays.get(i)?)));
                    patched(b, ids, &fresh, &object)
                })
                .collect();
            let section_fields: Vec<&Obj> = l
                .fields
                .get("sections")
                .and_then(Value::as_array)
                .into_iter()
                .flatten()
                .filter_map(Value::as_object)
                .collect();
            let section_ids: Vec<String> = section_fields
                .iter()
                .map(|o| o.get("id").and_then(Value::as_str).unwrap_or("").to_owned())
                .collect();
            for gone in before
                .into_iter()
                .flat_map(|b| &b.section_ids)
                .filter(|s| !section_ids.contains(s))
            {
                shown.sections.by_id.swap_remove(gone);
            }
            let section_objects = section_fields
                .iter()
                .zip(&section_ids)
                .map(|(o, sid)| shown.sections.keep(sid, o))
                .collect::<Result<Vec<_>, JsValue>>()?;
            let sections = kept_array(
                before.map(|b| (b.sections.0.as_slice(), &b.sections.1)),
                &section_objects,
            );
            let same_list = before.filter(|b| {
                b.fields == l.fields
                    && same(&b.sections.1, &sections)
                    && b.arrays.len() == arrays.len()
                    && b.arrays.iter().zip(&arrays).all(|(a, k)| same(a, k))
            });
            let js = match same_list {
                Some(b) => b.js.clone(),
                None => {
                    let mut fields = l.fields.clone();
                    fields.shift_remove("sections");
                    let js = json_out(&Value::Object(fields))?;
                    Reflect::set(&js, &"sections".into(), &sections)?;
                    for (name, a) in ["open", "done", "trashed"].iter().zip(&arrays) {
                        Reflect::set(&js, &(*name).into(), a)?;
                    }
                    js
                }
            };
            shown.lists.insert(
                (*id).to_owned(),
                ListJs {
                    fields: l.fields.clone(),
                    ids,
                    arrays,
                    sections: (section_objects, sections),
                    section_ids,
                    js,
                },
            );
        }
        let list_objects = |shown_lists: &IndexMap<String, ListJs>, ids: &[String]| {
            ids.iter()
                .filter_map(|id| shown_lists.get(id).map(|l| l.js.clone()))
                .collect::<Vec<_>>()
        };
        // The lists in order, when some list's object or the order changed.
        if full || delta.list_order || !lists.is_empty() {
            for (name, ids) in [
                ("lists", &data.lists),
                ("archivedLists", &data.archived_lists),
                ("trashedLists", &data.trashed_lists),
            ] {
                let js = shown
                    .arrays
                    .entry(name)
                    .or_default()
                    .of(list_objects(&shown.lists, ids));
                shown.parts.insert(name, js);
            }
            shown.inbox = data
                .inbox
                .as_ref()
                .and_then(|id| shown.lists.get(id))
                .map(|l| l.js.clone());
        }
        if trash {
            let before = shown
                .parts
                .get("trashedTasks")
                .map(|js| (shown.trash_ids.as_slice(), js));
            let js = patched(before, &data.trashed_tasks, &fresh, &object);
            shown.trash_ids.clone_from(&data.trashed_tasks);
            shown.parts.insert("trashedTasks", js);
        }

        // Subtasks: each parent's the same array while they're the same objects; a new window on
        // the map when some parent's changed.
        let mut subtasks_changed = shown.subtask_window.is_none();
        for parent in &parents {
            let key = JsValue::from(*parent);
            let before = shown.subtasks.get(*parent);
            match data.subtasks.get(*parent) {
                Some(kids) => {
                    let kids = objects(kids);
                    let js = kept_array(before.map(|(b, js)| (b.as_slice(), js)), &kids);
                    if before.is_some_and(|(_, b)| same(b, &js)) {
                        continue;
                    }
                    shown.subtask_map.set(&key, &js);
                    shown.subtasks.insert((*parent).to_owned(), (kids, js));
                }
                None => {
                    if shown.subtasks.swap_remove(*parent).is_none() {
                        continue;
                    }
                    shown.subtask_map.delete(&key);
                }
            }
            subtasks_changed = true;
        }
        if subtasks_changed {
            shown.subtask_window = Some(window(&shown.subtask_map)?);
        }

        // Habits and the other parts with IDs, when theirs changed: the same object for one
        // that's the same.
        let parts: [(&'static str, bool, &Vec<Obj>); 6] = [
            ("habits", delta.habits, &data.habits),
            ("archivedHabits", delta.habits, &data.archived_habits),
            ("habitCategories", delta.habits, &data.habit_categories),
            ("calendars", delta.calendars, &data.calendars),
            ("filters", delta.filters, &data.filters),
            ("templates", delta.templates, &data.templates),
        ];
        for (name, changed, items) in parts {
            if !full && !changed {
                continue;
            }
            // (Habits and archived habits share their objects: a habit moves between them.)
            let group = if name == "archivedHabits" {
                "habits"
            } else {
                name
            };
            let objects = shown.objects.entry(group).or_default();
            let mut js = Vec::new();
            for o in items {
                let id = o.get("id").and_then(Value::as_str).unwrap_or("");
                js.push(objects.of(id, o)?);
            }
            let js = shown.arrays.entry(name).or_default().of(js);
            shown.parts.insert(name, js);
        }
        for objects in shown.objects.values_mut() {
            objects.settle();
        }

        let value = |v: &Value| json_out(v);
        let maps: [(&'static str, bool, &IndexMap<String, Value>); 8] = [
            ("profileSpaces", delta.profile_spaces, &data.profile_spaces),
            ("follows", delta.follows, &data.follows),
            ("notifyLevels", delta.notify_levels, &data.notify_levels),
            ("listLayouts", delta.list_layouts, &data.list_layouts),
            ("seen", delta.seen, &data.seen),
            ("looked", delta.looked, &data.looked),
            ("remindersSeen", delta.reminders_seen, &data.reminders_seen),
            ("devices", delta.devices, &data.devices),
        ];
        for (name, changed, m) in maps {
            if full || changed {
                let js = shown.maps.entry(name).or_default().of(m.clone(), value)?;
                shown.parts.insert(name, js);
            }
        }
        if full || delta.profiles {
            // A profile that's the same keeps its object (the TS copies the map's entries).
            let mut profile_objects: IndexMap<String, JsValue> = IndexMap::new();
            for (space, p) in &data.profiles {
                profile_objects.insert(space.clone(), shown.profile_objects.of(space, p)?);
            }
            shown.profile_objects.settle();
            let js = shown.profiles.of(profile_objects, |js| Ok(js.clone()))?;
            shown.parts.insert("profiles", js);
        }

        if self.reminders_changed {
            self.reminder_array = array(&self.reminders.values().cloned().collect::<Vec<_>>());
            self.reminders_changed = false;
        }
        // One index for every view, reading the kernel's view as it is: told of each task that
        // came, went or moved, and of lists and saved filters that came or went (not built anew,
        // which a tap after any change would pay for: the hot-path guard).
        let filter_ids: Option<Vec<String>> = (full || delta.filters).then(|| {
            data.filters
                .iter()
                .map(|f| f.get("id").and_then(Value::as_str).unwrap_or("").to_owned())
                .collect()
        });
        {
            let State {
                inner: index,
                mentions,
                ..
            } = &mut *self.links.borrow_mut();
            if !full {
                for c in &delta.tasks {
                    mentions.change(&c.id, data);
                }
                if lists_came_or_went {
                    index.set_lists();
                }
                if filter_ids
                    .as_ref()
                    .is_some_and(|ids| *ids != shown.filter_ids)
                {
                    index.set_filters();
                }
                if index.tasks_read() {
                    for c in delta.tasks.iter().filter(|c| c.before != c.after) {
                        index.change_task(c.before.as_ref(), c.after.as_ref());
                    }
                }
            }
        }
        if let Some(ids) = filter_ids {
            shown.filter_ids = ids;
        }
        let links = match &self.links_js {
            Some(js) => js.clone(),
            None => {
                let js: JsValue = LinkIndex::shared(Rc::clone(&self.links)).into();
                self.links_js = Some(js.clone());
                js
            }
        };

        let part = |name: &str| shown.parts.get(name).cloned().unwrap_or(JsValue::UNDEFINED);
        let view = crate::convert::object(&[
            ("calendars", part("calendars")),
            ("filters", part("filters")),
            ("templates", part("templates")),
            ("habits", part("habits")),
            ("archivedHabits", part("archivedHabits")),
            ("habitCategories", part("habitCategories")),
            ("profiles", part("profiles")),
            ("profileSpaces", part("profileSpaces")),
            ("inbox", shown.inbox.clone().unwrap_or(JsValue::NULL)),
            ("lists", part("lists")),
            ("archivedLists", part("archivedLists")),
            ("trashedLists", part("trashedLists")),
            ("trashedTasks", part("trashedTasks")),
            ("tasks", window(&shown.task_map)?),
            (
                "subtasks",
                shown.subtask_window.clone().unwrap_or(JsValue::UNDEFINED),
            ),
            ("links", links),
            ("follows", part("follows")),
            ("notifyLevels", part("notifyLevels")),
            ("listLayouts", part("listLayouts")),
            ("seen", part("seen")),
            ("looked", part("looked")),
            ("remindersSeen", part("remindersSeen")),
            ("devices", part("devices")),
            ("reminderRecords", self.reminder_array.clone()),
        ])?;
        drop(kernel);
        self.view = Some(view.clone());
        Ok(view)
    }
}

/// `view.ts` `project(records, options)`: the view of these records, built at once.
#[wasm_bindgen(js_name = "view__project")]
pub fn project(records: &JsValue, options: &JsValue) -> Result<JsValue, JsValue> {
    ViewBuilder::new(options).reset(records)
}

/// Whose the lists of these spaces are (`SpaceInfo[]`, or null: not known).
fn list_owners(spaces: &JsValue) -> Result<ListOwners, JsValue> {
    if spaces.is_undefined() || spaces.is_null() {
        return Ok(ListOwners::default());
    }
    let mut all = Vec::new();
    for s in items(spaces)? {
        all.push(
            serde_json::from_value(json_in(&s)?).map_err(|e| JsValue::from_str(&e.to_string()))?,
        );
    }
    Ok(ListOwners::of(&all))
}

/// `view.ts` `inboxIdOf(records, spaces)`
#[wasm_bindgen(js_name = "view__inboxIdOf")]
pub fn inbox_id_of(records: &JsValue, spaces: &JsValue) -> Result<JsValue, JsValue> {
    let mut all = Vec::new();
    for some in items(records)?.chunks(AT_ONCE) {
        all.extend(records_of(some)?);
    }
    Ok(kernel::inbox_id_of(&all, &list_owners(spaces)?).map_or(JsValue::NULL, JsValue::from))
}
