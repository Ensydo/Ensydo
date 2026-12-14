//! `view.ts`, on `ensydo-kernel`'s `view`. The kernel works the view out of the records; this
//! keeps the JS objects of what didn't change from view to view (the same task, list, habit or
//! array object when it's the same as before), as the TS's view does, and the records'
//! objects for `reminderRecords`.

use std::cell::RefCell;
use std::rc::Rc;

use ensydo_kernel::view::{self as kernel, Record, ViewData, ViewOptions};
use indexmap::IndexMap;
use js_sys::{Array, Function, Map, Object};
use serde_json::Value;
use wasm_bindgen::prelude::*;

use super::links::{LinkIndex, Source, State};
use crate::convert::{get, json_in, json_out};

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

/// A `LocalRecord` as the kernel reads it.
fn record_of(r: &JsValue) -> Result<Record, JsValue> {
    let text = |name: &str| get(r, name).map(|v| v.as_string().unwrap_or_default());
    let payload = get(r, "payload")?;
    let payload = if payload.is_undefined() || payload.is_null() {
        None
    } else {
        match json_in(&payload)? {
            Value::Object(m) => Some(m),
            _ => None,
        }
    };
    Ok(Record {
        id: text("id")?,
        space_id: text("spaceId")?,
        payload,
    })
}

/// JS objects kept by ID with the value they were made from.
#[derive(Default)]
struct Objects {
    by_id: IndexMap<String, (Obj, JsValue)>,
}

impl Objects {
    /// The object for `value`: the one before if that was made from the same value.
    fn of(
        &self,
        id: &str,
        value: &Obj,
        next: &mut IndexMap<String, (Obj, JsValue)>,
    ) -> Result<JsValue, JsValue> {
        if let Some((_, js)) = next.get(id).filter(|(v, _)| v == value) {
            return Ok(js.clone());
        }
        let js = match self.by_id.get(id) {
            Some((v, js)) if v == value => js.clone(),
            Some((v, js)) => changed(value, v, js)?,
            None => json_out(&Value::Object(value.clone()))?,
        };
        next.insert(id.to_owned(), (value.clone(), js.clone()));
        Ok(js)
    }
}

/// A new object for `value`, which was `old` (made as `old_js`): its fields that are the same
/// keep their objects, as the TS's spread of the task made from the record does, and so do the
/// items with IDs (comments, checklist lines, attachments) of an array that changed.
fn changed(value: &Obj, old: &Obj, old_js: &JsValue) -> Result<JsValue, JsValue> {
    let js = json_out(&Value::Object(value.clone()))?;
    for (k, v) in value {
        let Some(before) = old.get(k).filter(|b| b.is_object() || b.is_array()) else {
            continue;
        };
        let key = JsValue::from(k.as_str());
        let before_js = js_sys::Reflect::get(old_js, &key)?;
        if before == v {
            js_sys::Reflect::set(&js, &key, &before_js)?;
            continue;
        }
        let (Some(items), Some(before)) = (v.as_array(), before.as_array()) else {
            continue;
        };
        let now = Array::from(&js_sys::Reflect::get(&js, &key)?);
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
    tasks: [Vec<JsValue>; 3],
    /// `open`, `done` and `trashed`
    arrays: Vec<JsValue>,
    /// `sections`: its objects, and the array
    sections: (Vec<JsValue>, JsValue),
    js: JsValue,
}

/// The array of `items`: `before`'s if it holds the same objects.
fn kept_array(before: Option<(&[JsValue], &JsValue)>, items: &[JsValue]) -> JsValue {
    match before {
        Some((b, js)) if same_items(b, items) => js.clone(),
        _ => array(items),
    }
}

/// What's kept from view to view.
#[derive(Default)]
struct Shown {
    tasks: Objects,
    lists: IndexMap<String, ListJs>,
    habits: Objects,
    others: Objects,
    subtasks: IndexMap<String, (Vec<JsValue>, JsValue)>,
    subtask_map: Option<JsValue>,
    arrays: IndexMap<&'static str, Kept>,
    maps: IndexMap<&'static str, KeptMap<Value>>,
    profiles: KeptMap<JsValue>,
    profile_objects: Objects,
    sections: Objects,
}

/// The `ViewOptions` callbacks.
struct Options {
    inbox_name: Option<Function>,
    me: Option<Function>,
    watched: Option<Function>,
}

/// `view.ts` `ViewBuilder`
#[wasm_bindgen(js_name = "view__ViewBuilder")]
pub struct ViewBuilder {
    kernel: kernel::ViewBuilder,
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
        Self {
            kernel: kernel::ViewBuilder::new(),
            options: Options {
                inbox_name: callback(options, "inboxName"),
                me: callback(options, "me"),
                watched: callback(options, "watched"),
            },
            records: IndexMap::new(),
            reminders: IndexMap::new(),
            reminders_changed: true,
            reminder_array: Array::new().into(),
            view: None,
            links: Rc::new(RefCell::new(State {
                inner: ensydo_kernel::links::LinkIndex::new(),
                source: Source::View(Rc::new(ViewData::default())),
            })),
            links_js: None,
            shown: Shown::default(),
        }
    }

    /// `watchedChanged()`: the view after the watched lists changed.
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
        self.apply(next.into_values().collect(), removed)
    }

    /// `update(changed, removed = [])`: the view after these records came or changed and those
    /// went.
    pub fn update(&mut self, changed: &JsValue, removed: &JsValue) -> Result<JsValue, JsValue> {
        let removed = if removed.is_undefined() {
            Vec::new()
        } else {
            items(removed)?
                .iter()
                .map(|id| id.as_string().unwrap_or_default())
                .collect()
        };
        self.apply(items(changed)?, removed)
    }
}

impl ViewBuilder {
    /// `update`, on what it was handed.
    fn apply(&mut self, changed: Vec<JsValue>, removed: Vec<String>) -> Result<JsValue, JsValue> {
        // Nothing new (the records as they were: jwrTKxzX): the same view.
        let mut touched = false;
        for id in removed {
            if self.records.shift_remove(&id).is_none() {
                continue;
            }
            touched = true;
            self.kernel.remove(&id);
            if self.reminders.shift_remove(&id).is_some() {
                self.reminders_changed = true;
            }
        }
        for r in changed {
            let record = record_of(&r)?;
            let id = record.id.clone();
            if self.records.get(&id).is_some_and(|old| same(old, &r)) {
                continue;
            }
            touched = true;
            let concerns = ensydo_kernel::reminders::concerns_reminders(record.payload.as_ref());
            self.records.insert(id.clone(), r.clone());
            self.kernel.add(record);
            if concerns {
                self.reminders.insert(id, r);
                self.reminders_changed = true;
            } else if self.reminders.shift_remove(&id).is_some() {
                self.reminders_changed = true;
            }
        }
        match &self.view {
            Some(view) if !touched => Ok(view.clone()),
            _ => self.build(),
        }
    }

    /// `ViewBuilder#build`: the view of the records there are, with the objects of what didn't
    /// change.
    #[expect(clippy::too_many_lines, reason = "the view's parts, one by one")]
    fn build(&mut self) -> Result<JsValue, JsValue> {
        let inbox_name = match &self.options.inbox_name {
            Some(f) => f.call0(&JsValue::NULL)?.as_string().unwrap_or_default(),
            None => "Inbox".to_owned(),
        };
        let me = match &self.options.me {
            Some(f) => f.call0(&JsValue::NULL)?.as_string(),
            None => self.kernel.personal_guess().map(str::to_owned),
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
        let data = Rc::new(self.kernel.build(&ViewOptions {
            inbox_name: &inbox_name,
            me: me.as_deref(),
            watched: &watched,
        }));
        let shown = &mut self.shown;

        // The tasks: the same object for one that's the same.
        let mut next = IndexMap::new();
        let mut tasks: IndexMap<&str, JsValue> = IndexMap::new();
        for (id, t) in &data.tasks {
            tasks.insert(id, shown.tasks.of(id, t, &mut next)?);
        }
        shown.tasks.by_id = next;
        let objects = |ids: &[String]| -> Vec<JsValue> {
            ids.iter()
                .filter_map(|id| tasks.get(id.as_str()).cloned())
                .collect()
        };

        // The lists: the same object while its fields and tasks are.
        let mut lists: IndexMap<String, ListJs> = IndexMap::new();
        let mut sections_next = IndexMap::new();
        for (id, l) in &data.all_lists {
            let before = shown.lists.get(id);
            let ts = [objects(&l.open), objects(&l.done), objects(&l.trashed)];
            // Each bucket, and the sections, the same array while they hold the same objects.
            let arrays: Vec<JsValue> = ts
                .iter()
                .enumerate()
                .map(|(i, items)| {
                    let b =
                        before.and_then(|b| Some((b.tasks.get(i)?.as_slice(), b.arrays.get(i)?)));
                    kept_array(b, items)
                })
                .collect();
            let section_objects = l
                .fields
                .get("sections")
                .and_then(Value::as_array)
                .into_iter()
                .flatten()
                .filter_map(Value::as_object)
                .map(|o| {
                    let sid = o.get("id").and_then(Value::as_str).unwrap_or("");
                    shown.sections.of(sid, o, &mut sections_next)
                })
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
                    js_sys::Reflect::set(&js, &"sections".into(), &sections)?;
                    for (name, a) in ["open", "done", "trashed"].iter().zip(&arrays) {
                        js_sys::Reflect::set(&js, &(*name).into(), a)?;
                    }
                    js
                }
            };
            lists.insert(
                id.clone(),
                ListJs {
                    fields: l.fields.clone(),
                    tasks: ts,
                    arrays,
                    sections: (section_objects, sections),
                    js,
                },
            );
        }
        shown.lists = lists;
        shown.sections.by_id = sections_next;
        let list_objects = |ids: &[String]| -> Vec<JsValue> {
            ids.iter()
                .filter_map(|id| shown.lists.get(id).map(|l| l.js.clone()))
                .collect()
        };
        let mut kept = |name: &'static str, items: Vec<JsValue>| -> JsValue {
            shown.arrays.entry(name).or_default().of(items)
        };
        let lists_js = kept("lists", list_objects(&data.lists));
        let archived_lists = kept("archivedLists", list_objects(&data.archived_lists));
        let trashed_lists = kept("trashedLists", list_objects(&data.trashed_lists));
        let trashed_tasks = kept("trashedTasks", objects(&data.trashed_tasks));
        let inbox = data
            .inbox
            .as_ref()
            .and_then(|id| shown.lists.get(id))
            .map_or(JsValue::NULL, |l| l.js.clone());

        // Subtasks: the same map until some parent's subtasks change.
        // Each parent's subtasks the same array while they're the same objects.
        let mut subtasks: IndexMap<String, (Vec<JsValue>, JsValue)> = IndexMap::new();
        let mut all_kept = true;
        for (parent, kids) in &data.subtasks {
            let kids = objects(kids);
            let before = shown.subtasks.get(parent);
            let js = kept_array(before.map(|(b, js)| (b.as_slice(), js)), &kids);
            all_kept &= before.is_some_and(|(_, b)| same(b, &js));
            subtasks.insert(parent.clone(), (kids, js));
        }
        let subtask_map = match &shown.subtask_map {
            Some(js) if all_kept && shown.subtasks.len() == subtasks.len() => js.clone(),
            _ => {
                let js = js_map(subtasks.iter().map(|(k, (_, v))| (k.as_str(), v.clone())));
                shown.subtask_map = Some(js.clone());
                js
            }
        };
        shown.subtasks = subtasks;

        // Habits and the other parts with IDs: the same object for one that's the same.
        let entities = |objects: &mut Objects,
                        arrays: &mut IndexMap<&'static str, Kept>,
                        parts: &[(&'static str, &Vec<Obj>)]|
         -> Result<Vec<JsValue>, JsValue> {
            let mut next = IndexMap::new();
            let mut out = Vec::new();
            for (name, items) in parts {
                let mut js = Vec::new();
                for o in *items {
                    let id = o.get("id").and_then(Value::as_str).unwrap_or("");
                    js.push(objects.of(id, o, &mut next)?);
                }
                out.push(arrays.entry(name).or_default().of(js));
            }
            objects.by_id = next;
            Ok(out)
        };
        let habits = entities(
            &mut shown.habits,
            &mut shown.arrays,
            &[
                ("habits", &data.habits),
                ("archivedHabits", &data.archived_habits),
            ],
        )?;
        let others = entities(
            &mut shown.others,
            &mut shown.arrays,
            &[
                ("habitCategories", &data.habit_categories),
                ("calendars", &data.calendars),
                ("filters", &data.filters),
                ("templates", &data.templates),
            ],
        )?;
        let part =
            |parts: &[JsValue], i: usize| parts.get(i).cloned().unwrap_or(JsValue::UNDEFINED);

        let value = |v: &Value| json_out(v);
        let mut map = |name: &'static str, m: &IndexMap<String, Value>| {
            shown.maps.entry(name).or_default().of(m.clone(), value)
        };
        let profile_spaces = map("profileSpaces", &data.profile_spaces)?;
        let follows = map("follows", &data.follows)?;
        let notify_levels = map("notifyLevels", &data.notify_levels)?;
        let seen = map("seen", &data.seen)?;
        let looked = map("looked", &data.looked)?;
        let reminders_seen = map("remindersSeen", &data.reminders_seen)?;
        let devices = map("devices", &data.devices)?;
        // A profile that's the same keeps its object (the TS copies the map's entries).
        let mut profile_next = IndexMap::new();
        let mut profile_objects: IndexMap<String, JsValue> = IndexMap::new();
        for (space, p) in &data.profiles {
            let js = shown.profile_objects.of(space, p, &mut profile_next)?;
            profile_objects.insert(space.clone(), js);
        }
        shown.profile_objects.by_id = profile_next;
        let profiles = shown.profiles.of(profile_objects, |js| Ok(js.clone()))?;

        if self.reminders_changed {
            self.reminder_array = array(&self.reminders.values().cloned().collect::<Vec<_>>());
            self.reminders_changed = false;
        }
        // One index for every view, reading the newest: kept, and told what changed (not built
        // anew, which a tap after any change would pay for: the hot-path guard).
        {
            let mut links = self.links.borrow_mut();
            let links = &mut *links;
            if let Source::View(before) = &links.source {
                kernel::follow_links(&mut links.inner, before, &data);
            }
            links.source = Source::View(Rc::clone(&data));
        }
        let links = match &self.links_js {
            Some(js) => js.clone(),
            None => {
                let js: JsValue = LinkIndex::shared(Rc::clone(&self.links)).into();
                self.links_js = Some(js.clone());
                js
            }
        };

        let view = crate::convert::object(&[
            ("calendars", part(&others, 1)),
            ("filters", part(&others, 2)),
            ("templates", part(&others, 3)),
            ("habits", part(&habits, 0)),
            ("archivedHabits", part(&habits, 1)),
            ("habitCategories", part(&others, 0)),
            ("profiles", profiles),
            ("profileSpaces", profile_spaces),
            ("inbox", inbox),
            ("lists", lists_js),
            ("archivedLists", archived_lists),
            ("trashedLists", trashed_lists),
            ("trashedTasks", trashed_tasks),
            ("tasks", js_map(tasks.iter().map(|(k, v)| (*k, v.clone())))),
            ("subtasks", subtask_map),
            ("links", links),
            ("follows", follows),
            ("notifyLevels", notify_levels),
            ("seen", seen),
            ("looked", looked),
            ("remindersSeen", reminders_seen),
            ("devices", devices),
            ("reminderRecords", self.reminder_array.clone()),
        ])?;
        self.view = Some(view.clone());
        Ok(view)
    }
}

/// `view.ts` `project(records, options)`: the view of these records, built at once.
#[wasm_bindgen(js_name = "view__project")]
pub fn project(records: &JsValue, options: &JsValue) -> Result<JsValue, JsValue> {
    ViewBuilder::new(options).reset(records)
}

/// `view.ts` `inboxIdOf(records)`
#[wasm_bindgen(js_name = "view__inboxIdOf")]
pub fn inbox_id_of(records: &JsValue) -> Result<JsValue, JsValue> {
    let records = items(records)?
        .iter()
        .map(record_of)
        .collect::<Result<Vec<_>, JsValue>>()?;
    Ok(kernel::inbox_id_of(&records).map_or(JsValue::NULL, JsValue::from))
}
