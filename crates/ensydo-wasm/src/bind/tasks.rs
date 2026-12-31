//! `tasks.ts`, on `ensydo-kernel`'s `tasks`: the kernel reads the tasks as JSON and answers with
//! indexes, so what comes back are the view's own task objects; the arrays kept while nothing
//! changed (`Picks`, `allTags`) are kept here. Today is the host's (`localDate()`), names sort by
//! the host's collation (`localeCompare`).

use std::cell::{OnceCell, RefCell};
use std::cmp::Ordering;
use std::collections::{BTreeMap, BTreeSet};
use std::rc::Rc;

use ensydo_kernel::matching::Word;
use ensydo_kernel::tasks::{self as kernel, Obj, SearchText, When};
use ensydo_kernel::zone::Zone;
use js_sys::{Array, Function, Object, WeakMap};
use serde_json::Value;
use wasm_bindgen::prelude::*;

use super::r#match::{word_out, words_in};
use super::picks::{From, PickState};
use super::repeat::JsZone;
use crate::convert::{call, collate, get, items, obj, obj_keys, object, plain, string_of};

/// JS objects, and the kernel's reading of each.
pub struct Objs {
    /// As JS has them
    pub js: Vec<JsValue>,
    /// As the kernel reads them
    pub obj: Vec<Obj>,
}

impl Objs {
    /// The items of a JS array.
    pub fn of(value: &JsValue) -> Result<Self, JsValue> {
        Self::from_items(items(value)?)
    }

    /// The items of a JS array, read in one go with only these `keys` (every key the kernel's
    /// reading looks at, nested ones too): a save works a long list's sections out again, and
    /// reading each task whole, its description included, was nearly all of that (`TvcCSzE8`).
    pub fn with_keys(value: &JsValue, keys: &[&str]) -> Result<Self, JsValue> {
        let js = items(value)?;
        let list: Array = js.iter().collect();
        let keys: Array = keys.iter().map(|k| JsValue::from(*k)).collect();
        let text = js_sys::JSON::stringify_with_replacer(&list, &keys)?
            .as_string()
            .ok_or_else(|| plain("not a JSON value"))?;
        let read: Vec<Value> = serde_json::from_str(&text).map_err(plain)?;
        let obj = read
            .into_iter()
            .map(|v| match v {
                Value::Object(m) => m,
                _ => Obj::new(),
            })
            .collect();
        Ok(Self { js, obj })
    }

    /// These objects.
    pub fn from_items(js: Vec<JsValue>) -> Result<Self, JsValue> {
        let obj = js.iter().map(obj).collect::<Result<_, _>>()?;
        Ok(Self { js, obj })
    }

    /// The kernel's readings, borrowed.
    #[must_use]
    pub fn refs(&self) -> Vec<&Obj> {
        self.obj.iter().collect()
    }

    /// The JS objects at these indexes, as an array.
    #[must_use]
    pub fn pick(&self, indexes: impl IntoIterator<Item = usize>) -> Array {
        indexes.into_iter().filter_map(|i| self.js.get(i)).collect()
    }
}

/// The host's today (`localDate()`).
#[must_use]
pub fn today_now() -> String {
    JsZone.local_date(crate::host::now())
}

/// A `today = localDate()` argument.
pub fn today_of(value: &JsValue) -> Result<String, JsValue> {
    if value.is_undefined() {
        Ok(today_now())
    } else {
        string_of(value)
    }
}

/// `localDate(new Date(iso))`
#[must_use]
pub fn day_of(iso: &str) -> String {
    JsZone.local_date(js_sys::Date::parse(iso))
}

/// A JS `Set` (or any iterable) of strings.
fn string_set(value: &JsValue) -> Result<Vec<String>, JsValue> {
    Ok(items(value)?
        .iter()
        .filter_map(JsValue::as_string)
        .collect())
}

/// The IDs of sections (objects with an `id`).
fn section_ids(sections: &[JsValue]) -> Result<Vec<String>, JsValue> {
    sections
        .iter()
        .map(|s| Ok(get(s, "id")?.as_string().unwrap_or_default()))
        .collect()
}

fn strs(v: &[String]) -> Vec<&str> {
    v.iter().map(String::as_str).collect()
}

/// A list's open tasks, done tasks and sections.
struct ListParts {
    open: Objs,
    done: Objs,
    sections: Vec<JsValue>,
}

impl ListParts {
    fn of(list: &JsValue) -> Result<Self, JsValue> {
        Ok(Self {
            open: Objs::of(&get(list, "open")?)?,
            done: Objs::of(&get(list, "done")?)?,
            sections: items(&get(list, "sections")?)?,
        })
    }
}

/// `view.lists`
fn lists(view: &JsValue) -> Result<Vec<JsValue>, JsValue> {
    items(&get(view, "lists")?)
}

/// `tasks.ts` `unreadComments`
#[wasm_bindgen(js_name = "tasks__unreadComments")]
pub fn unread_comments(task: &JsValue, me: &JsValue) -> Result<Array, JsValue> {
    let comments = items(&get(task, "comments")?)?;
    let picked = kernel::unread_comments(&obj(task)?, me.as_string().as_deref());
    Ok(picked.into_iter().filter_map(|i| comments.get(i)).collect())
}

/// `tasks.ts` `sectionKey`
#[wasm_bindgen(js_name = "tasks__sectionKey")]
pub fn section_key(t: &JsValue, known: &JsValue) -> Result<JsValue, JsValue> {
    let known = string_set(known)?;
    let set: BTreeSet<&str> = known.iter().map(String::as_str).collect();
    let t = obj(t)?;
    Ok(kernel::section_key(&t, &set).map_or(JsValue::NULL, JsValue::from))
}

/// `tasks.ts` `isApart`
#[wasm_bindgen(js_name = "tasks__isApart")]
pub fn is_apart(t: &JsValue, parent: &JsValue, known: &JsValue) -> Result<bool, JsValue> {
    let known = string_set(known)?;
    let set: BTreeSet<&str> = known.iter().map(String::as_str).collect();
    let parent = (!parent.is_undefined() && !parent.is_null())
        .then(|| obj(parent))
        .transpose()?;
    Ok(kernel::is_apart(&obj(t)?, parent.as_ref(), &set))
}

/// `tasks.ts` `subtasksWith`
#[wasm_bindgen(js_name = "tasks__subtasksWith")]
pub fn subtasks_with(
    parent: &JsValue,
    kids: &JsValue,
    known: &JsValue,
) -> Result<JsValue, JsValue> {
    let known = string_set(known)?;
    let set: BTreeSet<&str> = known.iter().map(String::as_str).collect();
    let k = Objs::of(kids)?;
    Ok(
        match kernel::subtasks_with(&obj(parent)?, &k.refs(), &set) {
            None => kids.clone(),
            Some(picked) => k.pick(picked).into(),
        },
    )
}

/// `tasks.ts` `subtasksAway`
#[wasm_bindgen(js_name = "tasks__subtasksAway")]
pub fn subtasks_away(
    parent: &JsValue,
    kids: &JsValue,
    sections: &JsValue,
) -> Result<Array, JsValue> {
    let sections = items(sections)?;
    let ids = section_ids(&sections)?;
    let k = Objs::of(kids)?;
    kernel::subtasks_away(&obj(parent)?, &k.refs(), &strs(&ids))
        .into_iter()
        .map(|(s, count)| {
            let section = s
                .and_then(|i| sections.get(i).cloned())
                .unwrap_or(JsValue::NULL);
            #[expect(clippy::cast_precision_loss, reason = "a count of tasks")]
            object(&[("section", section), ("count", JsValue::from(count as f64))])
        })
        .collect()
}

/// `tasks.ts` `sectionGroups`
#[wasm_bindgen(js_name = "tasks__sectionGroups")]
pub fn section_groups(list: &JsValue) -> Result<Array, JsValue> {
    let open = Objs::with_keys(
        &get(list, "open")?,
        &["id", "parent", "section", "completedAt"],
    )?;
    let sections = items(&get(list, "sections")?)?;
    let ids = section_ids(&sections)?;
    kernel::section_groups(&open.refs(), &strs(&ids))
        .into_iter()
        .map(|(s, tasks)| {
            let section = s
                .and_then(|i| sections.get(i).cloned())
                .unwrap_or(JsValue::NULL);
            object(&[("section", section), ("tasks", open.pick(tasks).into())])
        })
        .collect()
}

/// `tasks.ts` `orderAtEnd`
#[wasm_bindgen(js_name = "tasks__orderAtEnd")]
pub fn order_at_end(list: &JsValue, section: &JsValue) -> Result<String, JsValue> {
    let l = ListParts::of(list)?;
    let ids = section_ids(&l.sections)?;
    let all: Vec<&Obj> = l.open.obj.iter().chain(&l.done.obj).collect();
    kernel::order_at_end(&strs(&ids), &all, section.as_string().as_deref()).map_err(plain)
}

/// `tasks.ts` `daysLeft`
#[wasm_bindgen(js_name = "tasks__daysLeft")]
pub fn days_left(deleted_at: &str, trash_days: f64, now: &JsValue) -> f64 {
    let now = now.as_f64().unwrap_or_else(crate::host::now);
    kernel::days_left(js_sys::Date::parse(deleted_at), trash_days, now)
}

/// `tasks.ts` `listProgress`
#[wasm_bindgen(js_name = "tasks__listProgress")]
pub fn list_progress(list: &JsValue) -> Result<f64, JsValue> {
    let open = Objs::of(&get(list, "open")?)?;
    let done = Objs::of(&get(list, "done")?)?;
    Ok(kernel::list_progress(&open.refs(), &done.refs()))
}

/// The date a [`When`] names, as JS has it.
fn when_js(t: &JsValue, when: When, today: &str) -> Result<JsValue, JsValue> {
    match when {
        When::Start => get(t, "start"),
        When::Deadline => get(t, "deadline"),
        When::Today => object(&[("date", today.into()), ("time", JsValue::NULL)]),
    }
}

/// `tasks.ts` `whenOf`
#[wasm_bindgen(js_name = "tasks__whenOf")]
pub fn when_of(t: &JsValue, today: &JsValue) -> Result<JsValue, JsValue> {
    let today = today_of(today)?;
    when_js(t, kernel::when_of(&obj(t)?, &today), &today)
}

/// `tasks.ts` `missedDeadline`
#[wasm_bindgen(js_name = "tasks__missedDeadline")]
pub fn missed_deadline(t: &JsValue, today: &JsValue) -> Result<bool, JsValue> {
    Ok(kernel::missed_deadline(&obj(t)?, &today_of(today)?))
}

/// `tasks.ts` `overdueTask`
#[wasm_bindgen(js_name = "tasks__overdueTask")]
pub fn overdue_task(t: &JsValue, today: &JsValue) -> Result<bool, JsValue> {
    Ok(kernel::overdue_task(&obj(t)?, &today_of(today)?))
}

/// `tasks.ts` `overdueSince`
#[wasm_bindgen(js_name = "tasks__overdueSince")]
pub fn overdue_since(t: &JsValue) -> Result<JsValue, JsValue> {
    when_js(t, kernel::overdue_since(&obj(t)?), "")
}

/// `tasks.ts` `tagKey`
#[wasm_bindgen(js_name = "tasks__tagKey")]
#[must_use]
pub fn tag_key(tag: &str) -> String {
    ensydo_kernel::tags::tag_key(tag)
}

/// The last tags `allTags` returned, and their array (not to be changed)
type LastTags = (Vec<(String, f64)>, Option<JsValue>);

thread_local! {
    static LAST_TAGS: RefCell<LastTags> = const { RefCell::new((Vec::new(), None)) };
    /// Per list's `open` or `done` array its tags' tally, `[tag, open, tag, open, …]`: an edit
    /// makes a new array for its own list only, and counting every task again took longer than
    /// the rest of opening the search at 19 000 tasks (zQK6zDIE)
    static TAG_PARTS: WeakMap = WeakMap::new();
}

/// The tally of a list's `open` or `done` ([`kernel::tag_tally`]), kept with the array
fn tally_of(part: &JsValue) -> Result<Vec<(String, f64)>, JsValue> {
    let kept = part
        .dyn_ref::<Object>()
        .map(|p| TAG_PARTS.with(|m| m.get(p)));
    if let Some(kept) = kept.as_ref().and_then(|k| k.dyn_ref::<Array>()) {
        return Ok((0..kept.length() / 2)
            .filter_map(|i| Some((kept.get(2 * i).as_string()?, kept.get(2 * i + 1).as_f64()?)))
            .collect());
    }
    let tasks = items(part)?
        .iter()
        .map(tag_fields)
        .collect::<Result<Vec<_>, _>>()?;
    let tally = kernel::tag_tally(&tasks.iter().collect::<Vec<_>>());
    if let Some(p) = part.dyn_ref::<Object>() {
        let keep = Array::new();
        for (tag, open) in &tally {
            keep.push(&tag.into());
            keep.push(&(*open).into());
        }
        TAG_PARTS.with(|m| m.set(p, &keep));
    }
    Ok(tally)
}

/// What `all_tags` reads of a task: its tags that are text, and whether `completedAt` is truthy.
/// Read as such, not the whole task as JSON: at 10 000 tasks a `JSON.stringify` of each was most
/// of the phone's search letter (eZLsZ4zG).
fn tag_fields(t: &JsValue) -> Result<Obj, JsValue> {
    let mut o = Obj::new();
    if !t.is_object() {
        return Ok(o);
    }
    let tags = get(t, "tags")?;
    if let Some(tags) = tags.dyn_ref::<Array>() {
        let tags = tags.iter().filter_map(|v| v.as_string()).map(Value::String);
        o.insert("tags".to_owned(), Value::Array(tags.collect()));
    }
    let done = get(t, "completedAt")?.is_truthy();
    o.insert("completedAt".to_owned(), Value::Bool(done));
    Ok(o)
}

/// `tasks.ts` `allTags`
#[wasm_bindgen(js_name = "tasks__allTags")]
pub fn all_tags(view: &JsValue) -> Result<JsValue, JsValue> {
    let mut tallies = Vec::new();
    for l in lists(view)? {
        for k in ["open", "done"] {
            tallies.push(tally_of(&get(&l, k)?)?);
        }
    }
    let out = kernel::merge_tags(tallies, &collate);
    LAST_TAGS.with(|last| {
        let mut last = last.borrow_mut();
        if let Some(js) = &last.1
            && last.0 == out
        {
            return Ok(js.clone());
        }
        let js: JsValue = out
            .iter()
            .map(|(tag, open)| object(&[("tag", tag.into()), ("open", (*open).into())]))
            .collect::<Result<Array, _>>()?
            .into();
        *last = (out, Some(js.clone()));
        Ok(js)
    })
}

/// What the views' `keeper`s and `sorter`s read of a task, whichever they are: not its notes and
/// comments, which were most of opening Today or Upcoming with many tasks (kqIAHkga).
const VIEW_KEYS: [&str; 13] = [
    "id",
    "kind",
    "start",
    "deadline",
    "date",
    "time",
    "someday",
    "priority",
    "order",
    "tags",
    "touched",
    "completedAt",
    "lookOnly",
];

/// A Rust sorter for `Picks`: by the kernel's order of the tasks' readings ([`VIEW_KEYS`]).
fn sorter(by: impl Fn(&Obj, &Obj) -> Ordering) -> impl Fn(&Array) -> Result<Array, JsValue> {
    move |flat: &Array| {
        let o = Objs::with_keys(flat, &VIEW_KEYS)?;
        let mut idx: Vec<usize> = (0..o.js.len()).collect();
        idx.sort_by(|&a, &b| match (o.obj.get(a), o.obj.get(b)) {
            (Some(a), Some(b)) => by(a, b),
            _ => Ordering::Equal,
        });
        Ok(o.pick(idx))
    }
}

/// A `keep` over the kernel's reading of a task ([`VIEW_KEYS`]).
fn keeper(f: impl Fn(&Obj) -> bool) -> impl FnMut(&JsValue, &JsValue) -> Result<bool, JsValue> {
    let keys = key_list(&VIEW_KEYS);
    move |t: &JsValue, _l: &JsValue| Ok(f(&obj_keys(t, &keys)?))
}

macro_rules! picks {
    ($($name:ident),*) => {
        thread_local! {
            $(static $name: RefCell<PickState> = RefCell::new(PickState::default());)*
        }
    };
}
picks!(
    TAGGED, ASSIGNED, TODAYS, UPCOMING, ANYTIME, NOTES, SOMEDAY, DONE, DONE_TODAY
);

/// `pick` with these `Picks`.
fn pick(
    picks: &'static std::thread::LocalKey<RefCell<PickState>>,
    view: &JsValue,
    key: &str,
    keep: &mut super::picks::Keep<'_>,
    from: From,
    order: Option<&super::picks::Order<'_>>,
) -> Result<JsValue, JsValue> {
    picks.with(|p| p.borrow_mut().pick(view, key, keep, from, order, None))
}

/// `tasks.ts` `taggedTasks`
#[wasm_bindgen(js_name = "tasks__taggedTasks")]
pub fn tagged_tasks(view: &JsValue, tag: &str, today: &JsValue) -> Result<JsValue, JsValue> {
    let today = today_of(today)?;
    let key = format!("{today}\n{}", ensydo_kernel::tags::tag_key(tag));
    let order = sorter(|a, b| kernel::by_due(a, b, &today));
    let mut keep = keeper(|t| kernel::tagged_within(t, tag));
    pick(&TAGGED, view, &key, &mut keep, From::Open, Some(&order))
}

/// `tasks.ts` `taggedWithin`
#[wasm_bindgen(js_name = "tasks__taggedWithin")]
pub fn tagged_within(t: &JsValue, tag: &str) -> Result<bool, JsValue> {
    Ok(kernel::tagged_within(&obj(t)?, tag))
}

/// `tasks.ts` `assignedTasks`
#[wasm_bindgen(js_name = "tasks__assignedTasks")]
pub fn assigned_tasks(
    view: &JsValue,
    user_id: &str,
    member: &JsValue,
    today: &JsValue,
) -> Result<JsValue, JsValue> {
    let today = today_of(today)?;
    let member: Option<Function> = member.clone().dyn_into().ok();
    let user = JsValue::from(user_id);
    let is_member = |list: &JsValue| -> Result<JsValue, JsValue> {
        match &member {
            Some(f) => f.call2(&JsValue::NULL, list, &user),
            None => Ok(JsValue::TRUE),
        }
    };
    let key = format!("{today}\n{user_id}");
    let order = sorter(|a, b| kernel::by_due(a, b, &today));
    let mut keep = |t: &JsValue, _l: &JsValue| -> Result<bool, JsValue> {
        Ok(get(t, "assignee")?.as_string().as_deref() == Some(user_id)
            && is_member(&get(t, "listId")?)?.is_truthy())
    };
    let list_key = |l: &JsValue| string_of(&is_member(&get(l, "id")?)?);
    ASSIGNED.with(|p| {
        p.borrow_mut().pick(
            view,
            &key,
            &mut keep,
            From::Open,
            Some(&order),
            Some(&list_key),
        )
    })
}

/// `tasks.ts` `withTag`
#[wasm_bindgen(js_name = "tasks__withTag")]
pub fn with_tag(tags: &JsValue, tag: &str) -> Result<JsValue, JsValue> {
    let list = string_set(tags)?;
    Ok(match kernel::with_tag(&list, tag) {
        None => tags.clone(),
        Some(out) => out.into_iter().map(JsValue::from).collect::<Array>().into(),
    })
}

/// `tasks.ts` `inToday`
#[wasm_bindgen(js_name = "tasks__inToday")]
pub fn in_today(t: &JsValue, today: &JsValue) -> Result<bool, JsValue> {
    let t = DUE_KEYS.with(|keys| obj_keys(t, keys))?;
    Ok(kernel::in_today(&t, &today_of(today)?))
}

/// `tasks.ts` `todayTasks`
#[wasm_bindgen(js_name = "tasks__todayTasks")]
pub fn today_tasks(view: &JsValue, today: &JsValue) -> Result<JsValue, JsValue> {
    let today = today_of(today)?;
    let order = sorter(|a, b| kernel::by_due(a, b, &today));
    let mut keep = keeper(|t| kernel::in_today(t, &today));
    pick(&TODAYS, view, &today, &mut keep, From::Open, Some(&order))
}

/// `tasks.ts` `upcomingTasks`
#[wasm_bindgen(js_name = "tasks__upcomingTasks")]
pub fn upcoming_tasks(view: &JsValue, today: &JsValue) -> Result<JsValue, JsValue> {
    let today = today_of(today)?;
    let order = sorter(|a, b| kernel::by_due(a, b, &today));
    let mut keep = keeper(|t| kernel::in_upcoming(t, &today));
    pick(&UPCOMING, view, &today, &mut keep, From::Open, Some(&order))
}

/// `tasks.ts` `inUpcoming`
#[wasm_bindgen(js_name = "tasks__inUpcoming")]
pub fn in_upcoming(t: &JsValue, today: &JsValue) -> Result<bool, JsValue> {
    let t = DUE_KEYS.with(|keys| obj_keys(t, keys))?;
    Ok(kernel::in_upcoming(&t, &today_of(today)?))
}

/// `tasks.ts` `anytimeTasks`
#[wasm_bindgen(js_name = "tasks__anytimeTasks")]
pub fn anytime_tasks(view: &JsValue, today: &JsValue) -> Result<JsValue, JsValue> {
    let today = today_of(today)?;
    let mut keep = keeper(|t| kernel::in_anytime(t, &today));
    pick(&ANYTIME, view, &today, &mut keep, From::Open, None)
}

/// `tasks.ts` `noteTasks`
#[wasm_bindgen(js_name = "tasks__noteTasks")]
pub fn note_tasks(view: &JsValue) -> Result<JsValue, JsValue> {
    let order = sorter(kernel::by_touched);
    let mut keep = keeper(kernel::is_note);
    pick(&NOTES, view, "", &mut keep, From::Open, Some(&order))
}

/// `tasks.ts` `inSomeday`
#[wasm_bindgen(js_name = "tasks__inSomeday")]
pub fn in_someday(t: &JsValue, today: &JsValue) -> Result<bool, JsValue> {
    Ok(kernel::in_someday(&obj(t)?, &today_of(today)?))
}

/// `tasks.ts` `somedayTasks`
#[wasm_bindgen(js_name = "tasks__somedayTasks")]
pub fn someday_tasks(view: &JsValue, today: &JsValue) -> Result<JsValue, JsValue> {
    let today = today_of(today)?;
    let mut keep = keeper(|t| kernel::in_someday(t, &today));
    pick(&SOMEDAY, view, &today, &mut keep, From::Open, None)
}

/// `tasks.ts` `doneTasks(view, keep = () => true, key?, picks = done)`: a caller's own `picks`
/// (a `Picks`) is asked as the TS asks it, sorted by a JS comparator over the kernel's order.
#[wasm_bindgen(js_name = "tasks__doneTasks")]
pub fn done_tasks(
    view: &JsValue,
    keep: &JsValue,
    key: &JsValue,
    picks: &JsValue,
) -> Result<JsValue, JsValue> {
    let keep_fn: Option<Function> = keep.clone().dyn_into().ok();
    let mut keep = |t: &JsValue, _l: &JsValue| -> Result<bool, JsValue> {
        match &keep_fn {
            Some(f) => Ok(f.call1(&JsValue::NULL, t)?.is_truthy()),
            None => Ok(true),
        }
    };
    let order = sorter(kernel::newest_done);
    if key.is_undefined() {
        let mut all = Vec::new();
        for l in lists(view)? {
            for t in items(&get(&l, "done")?)? {
                if keep(&t, &l)? {
                    all.push(t);
                }
            }
        }
        return Ok(order(&all.into_iter().collect())?.into());
    }
    let key = string_of(key)?;
    if !picks.is_undefined() {
        let keep = match keep_fn {
            Some(f) => f.into(),
            None => Closure::<dyn Fn() -> bool>::new(|| true).into_js_value(),
        };
        let compare = Closure::<dyn Fn(JsValue, JsValue) -> f64>::new(|a: JsValue, b: JsValue| {
            match (obj(&a), obj(&b)) {
                (Ok(a), Ok(b)) => match kernel::newest_done(&a, &b) {
                    Ordering::Less => -1.0,
                    Ordering::Equal => 0.0,
                    Ordering::Greater => 1.0,
                },
                _ => 0.0,
            }
        })
        .into_js_value();
        let options = object(&[("from", "done".into()), ("order", compare)])?;
        return call(picks, "pick", &[view, &key.into(), &keep, &options]);
    }
    pick(&DONE, view, &key, &mut keep, From::Done, Some(&order))
}

/// `tasks.ts` `todayDone`
#[wasm_bindgen(js_name = "tasks__todayDone")]
pub fn today_done(view: &JsValue, today: &JsValue) -> Result<JsValue, JsValue> {
    let today = today_of(today)?;
    let order = sorter(kernel::newest_done);
    let mut keep = keeper(|t| kernel::done_today(t, &today, &day_of));
    pick(
        &DONE_TODAY,
        view,
        &today,
        &mut keep,
        From::Done,
        Some(&order),
    )
}

/// `tasks.ts` `allGroups`
#[wasm_bindgen(js_name = "tasks__allGroups")]
pub fn all_groups(view: &JsValue) -> Result<Array, JsValue> {
    let out = Array::new();
    for list in lists(view)? {
        let open = get(&list, "open")?;
        if items(&open)?.is_empty() {
            continue;
        }
        out.push(&object(&[("list", list), ("tasks", open)])?);
    }
    Ok(out)
}

/// `tasks.ts` `completedGroups`
#[wasm_bindgen(js_name = "tasks__completedGroups")]
pub fn completed_groups(view: &JsValue, cancelled: &JsValue) -> Result<Array, JsValue> {
    let mut done = Vec::new();
    for l in lists(view)? {
        done.extend(items(&get(&l, "done")?)?);
    }
    let done = Objs::from_items(done)?;
    let cancelled = cancelled.as_bool().unwrap_or(false);
    kernel::completed_groups(&done.refs(), cancelled, &day_of)
        .into_iter()
        .map(|(day, tasks)| object(&[("day", day.into()), ("tasks", done.pick(tasks).into())]))
        .collect()
}

thread_local! {
    /// A part's (a list's open or done tasks) most recently changed, kept while the part is the
    /// same array (`recentParts`): `{ limit, top }`
    static RECENT_PARTS: WeakMap = WeakMap::new();
    /// `recentTasks`' last answer for a view's lists (`recentViews`): `{ limit, top }`
    static RECENT_VIEWS: WeakMap = WeakMap::new();
}

/// `recentOf(part, limit)`: a part's own most recently changed, kept while it's the same array.
fn recent_of(part: &JsValue, limit: f64) -> Result<Vec<JsValue>, JsValue> {
    // The length and the kept top first, as the TS does: reading the whole part into Rust on
    // each call made every one of them walk all of a list's tasks (mTrFyq8z).
    let length = get(part, "length")?.as_f64();
    if length.is_some_and(|n| n <= limit) {
        return items(part);
    }
    let key = part.dyn_ref::<Object>();
    if let Some(key) = key {
        let had = RECENT_PARTS.with(|parts| parts.get(key));
        if !had.is_undefined() && get(&had, "limit")?.as_f64().is_some_and(|l| l >= limit) {
            let top: Array = get(&had, "top")?.dyn_into()?;
            #[expect(
                clippy::cast_possible_truncation,
                clippy::cast_sign_loss,
                reason = "a count"
            )]
            return Ok(top
                .slice(0, limit.min(f64::from(u32::MAX)) as u32)
                .iter()
                .collect());
        }
    }
    let all = items(part)?;
    #[expect(clippy::cast_precision_loss, reason = "a count of tasks")]
    if all.len() as f64 <= limit {
        return Ok(all);
    }
    let o = recent_objs(all)?;
    let refs = o.refs();
    let top: Array = kernel::recent_tasks(&[&refs], limit)
        .into_iter()
        .filter_map(|(_, i)| o.js.get(i))
        .collect();
    if let Some(key) = key {
        let entry = object(&[("limit", limit.into()), ("top", top.clone().into())])?;
        RECENT_PARTS.with(|parts| parts.set(key, &entry));
    }
    Ok(top.iter().collect())
}

/// `tasks.ts` `recentTasks`
#[wasm_bindgen(js_name = "tasks__recentTasks")]
pub fn recent_tasks(view: &JsValue, limit: &JsValue) -> Result<Array, JsValue> {
    let limit = if limit.is_undefined() {
        8.0
    } else {
        limit.as_f64().unwrap_or(f64::NAN)
    };
    if limit <= 0.0 {
        return Ok(Array::new());
    }
    // The same lists (a new array whenever a list's tasks change): the same tasks, without a walk
    // over every list on each call (`recentViews`; a list switch at many lists, mTrFyq8z).
    let all = get(view, "lists")?;
    let key = all.dyn_ref::<Object>();
    if let Some(key) = key {
        let had = RECENT_VIEWS.with(|views| views.get(key));
        if !had.is_undefined() && get(&had, "limit")?.as_f64() == Some(limit) {
            return Ok(Array::from(&get(&had, "top")?).slice(0, u32::MAX));
        }
    }
    let mut parts: Vec<Objs> = Vec::new();
    for l in items(&all)? {
        parts.push(recent_objs(recent_of(&get(&l, "open")?, limit)?)?);
        parts.push(recent_objs(recent_of(&get(&l, "done")?, limit)?)?);
    }
    let refs: Vec<Vec<&Obj>> = parts.iter().map(Objs::refs).collect();
    let slices: Vec<&[&Obj]> = refs.iter().map(Vec::as_slice).collect();
    let top: Array = kernel::recent_tasks(&slices, limit)
        .into_iter()
        .filter_map(|(p, i)| parts.get(p).and_then(|part| part.js.get(i)))
        .collect();
    if let Some(key) = key {
        let entry = object(&[
            ("limit", limit.into()),
            ("top", top.slice(0, u32::MAX).into()),
        ])?;
        RECENT_VIEWS.with(|views| views.set(key, &entry));
    }
    Ok(top)
}

/// `tasks.ts` `searchLists`
#[wasm_bindgen(js_name = "tasks__searchLists")]
pub fn search_lists(lists: &JsValue, query: &str) -> Result<Array, JsValue> {
    let all = items(lists)?;
    let names: Vec<String> = all
        .iter()
        .map(|l| Ok(get(l, "name")?.as_string().unwrap_or_default()))
        .collect::<Result<_, JsValue>>()?;
    Ok(kernel::search_lists(&strs(&names), query)
        .into_iter()
        .filter_map(|i| all.get(i))
        .collect())
}

/// `tasks.ts` `searchTags`
#[wasm_bindgen(js_name = "tasks__searchTags")]
pub fn search_tags(tags: &JsValue, query: &str) -> Result<JsValue, JsValue> {
    let all = items(tags)?;
    let names: Vec<String> = all
        .iter()
        .map(|t| Ok(get(t, "tag")?.as_string().unwrap_or_default()))
        .collect::<Result<_, JsValue>>()?;
    Ok(match kernel::search_tags(&strs(&names), query) {
        None => tags.clone(),
        Some(picked) => picked
            .into_iter()
            .filter_map(|i| all.get(i))
            .collect::<Array>()
            .into(),
    })
}

/// `tasks.ts` `searchFields`
#[wasm_bindgen(js_name = "tasks__searchFields")]
pub fn search_fields(t: &JsValue) -> Result<Array, JsValue> {
    Ok(kernel::search_fields(&obj(t)?)
        .into_iter()
        .map(JsValue::from)
        .collect())
}

/// The most search texts kept: past it they're all dropped and worked out again as needed.
const MAX_TEXTS: usize = 1 << 18;

thread_local! {
    /// A number per task object (`searchTexts` is a `WeakMap` by task in the TS; the texts are
    /// Rust's, so the task gets a number and the text is kept by it).
    static TEXT_IDS: WeakMap = WeakMap::new();
    /// What search keeps of each task by its number, and the next number
    static TEXTS: RefCell<(u32, BTreeMap<u32, Rc<Searchable>>)> =
        const { RefCell::new((0, BTreeMap::new())) };
    /// Drops a task's text once its object is collected, as the TS's `WeakMap` lets it go (a
    /// `FinalizationRegistry`; `None` where the host has none, and the cap alone bounds them).
    static GONE: Option<JsValue> = gone_registry();
}

/// `new FinalizationRegistry((id) => TEXTS.delete(id))`
fn gone_registry() -> Option<JsValue> {
    let class: Function = get(&js_sys::global(), "FinalizationRegistry")
        .ok()?
        .dyn_into()
        .ok()?;
    let forget = Closure::<dyn Fn(JsValue)>::new(|id: JsValue| {
        #[expect(
            clippy::cast_possible_truncation,
            clippy::cast_sign_loss,
            reason = "our own numbers"
        )]
        if let Some(id) = id.as_f64().map(|n| n as u32) {
            TEXTS.with(|texts| texts.borrow_mut().1.remove(&id));
        }
    })
    .into_js_value();
    js_sys::Reflect::construct(&class, &Array::of1(&forget)).ok()
}

/// A JS array of these keys (`obj_keys`).
fn key_list(keys: &[&str]) -> JsValue {
    keys.iter()
        .copied()
        .map(JsValue::from)
        .collect::<Array>()
        .into()
}

thread_local! {
    /// What `recent_tasks` reads of a task.
    static RECENT_KEYS: JsValue = key_list(&["touched"]);
    /// What `in_today` and `in_upcoming` read of a task: its start and deadline's dates,
    /// and whether its list may only be looked at.
    static DUE_KEYS: JsValue = key_list(&["start", "deadline", "date", "lookOnly"]);
}

/// `Objs::from_items` of what `recent_tasks` reads: its `touched`, read as itself when it's
/// text or missing (each list's first few are read again whenever a list changes: a
/// `JSON.stringify` of every one of them grew with the lists, iwSTm6K1).
fn recent_objs(js: Vec<JsValue>) -> Result<Objs, JsValue> {
    let obj = RECENT_KEYS.with(|keys| {
        js.iter()
            .map(|t| {
                if !t.is_object() {
                    return obj_keys(t, keys);
                }
                let touched = get(t, "touched")?;
                if let Some(text) = touched.as_string() {
                    let mut o = Obj::new();
                    o.insert("touched".to_owned(), Value::String(text));
                    Ok(o)
                } else if touched.is_undefined() {
                    Ok(Obj::new())
                } else {
                    obj_keys(t, keys)
                }
            })
            .collect::<Result<_, _>>()
    })?;
    Ok(Objs { js, obj })
}

thread_local! {
    /// The keys `search_fields` reads, at any depth: the task's, its checklist items', its
    /// comments' and their attachments'.
    static SEARCH_KEYS: JsValue = key_list(&["title", "tags", "body", "checklist", "text", "attachments", "name", "comments"]);
}

/// What search keeps of a task object: its folded text, and what the order reads of it (its
/// `completedAt` and `touched`), read the first time it's found (the warm-up reads only what's
/// searched). A task object is never changed (a change is a new object), so they hold while the
/// object is the same, as the TS's `WeakMap` of texts did.
struct Searchable {
    text: SearchText,
    /// Whether it's done (`completedAt` is truthy: found done ones come after the open ones), and
    /// `completedAt ?? touched ?? ''` (the recently changed first among equally good ones)
    order: OnceCell<(bool, String)>,
}

/// What the order reads of a task object (`Searchable::done`, `Searchable::recent`).
fn order_fields(t: &JsValue) -> Result<(bool, String), JsValue> {
    let completed = get(t, "completedAt")?;
    let touched = get(t, "touched")?;
    let field = |v: &JsValue| -> Result<Option<Value>, JsValue> {
        Ok(if v.is_undefined() {
            None
        } else if v.is_null() {
            Some(Value::Null)
        } else {
            Some(Value::String(string_of(v)?))
        })
    };
    let recent = kernel::recent_of(field(&completed)?.as_ref(), field(&touched)?.as_ref());
    Ok((completed.is_truthy(), recent))
}

/// What search keeps of a task, kept while the task object is the same (`searchText`).
fn search_text(t: &JsValue) -> Result<Rc<Searchable>, JsValue> {
    let Some(key) = t.dyn_ref::<Object>() else {
        let o = obj(t)?;
        let completed = o.get("completedAt");
        let order = (
            ensydo_kernel::js::truthy(completed),
            kernel::recent_of(completed, o.get("touched")),
        );
        return Ok(Rc::new(Searchable {
            text: kernel::search_text(&o),
            order: OnceCell::from(order),
        }));
    };
    let id = TEXT_IDS.with(|ids| ids.get(key).as_f64());
    #[expect(
        clippy::cast_possible_truncation,
        clippy::cast_sign_loss,
        reason = "our own numbers"
    )]
    let id = id.map(|n| n as u32);
    if let Some(s) = id.and_then(|id| TEXTS.with(|texts| texts.borrow().1.get(&id).cloned())) {
        return Ok(s);
    }
    let s = Rc::new(Searchable {
        text: kernel::search_text(&SEARCH_KEYS.with(|keys| obj_keys(t, keys))?),
        order: OnceCell::new(),
    });
    TEXTS.with(|texts| {
        let mut texts = texts.borrow_mut();
        if texts.1.len() >= MAX_TEXTS {
            texts.1.clear();
        }
        let id = id.unwrap_or_else(|| {
            let id = texts.0;
            texts.0 = texts.0.wrapping_add(1);
            TEXT_IDS.with(|ids| ids.set(key, &f64::from(id).into()));
            GONE.with(|gone| {
                if let Some(gone) = gone {
                    // Best effort: without it the cap still bounds the texts.
                    drop(call(gone, "register", &[key, &f64::from(id).into()]));
                }
            });
            id
        });
        texts.1.insert(id, Rc::clone(&s));
    });
    Ok(s)
}

/// `tasks.ts` `prepareSearch`
#[wasm_bindgen(js_name = "tasks__prepareSearch")]
pub fn prepare_search(t: &JsValue) -> Result<(), JsValue> {
    search_text(t).map(drop)
}

/// `tasks.ts` `countMatches`
#[wasm_bindgen(js_name = "tasks__countMatches")]
pub fn count_matches(t: &JsValue, words: &JsValue, cap: &JsValue) -> Result<f64, JsValue> {
    let cap = cap.as_f64().unwrap_or(99.0);
    Ok(kernel::count_text_matches(
        &search_text(t)?.text,
        &words_in(words)?,
        cap,
    ))
}

/// The tasks of an array `searchTasks` was given, and what search keeps of each.
struct Prepared {
    /// The array, and its length then
    array: JsValue,
    len: u32,
    tasks: Vec<JsValue>,
    found: Vec<Rc<Searchable>>,
}

thread_local! {
    /// The last array `searchTasks` was given, prepared (eZLsZ4zG): typing into search passes
    /// the same array again for each letter, and reading 10 000 tasks across the boundary per
    /// letter was most of the letter's time on a phone. With it a letter costs the matching in
    /// Rust and the found ones' way out, nothing per task. (An array is taken as unchanged while
    /// it is the same object of the same length: the apps never change one they searched.)
    static LAST: RefCell<Option<Rc<Prepared>>> = const { RefCell::new(None) };
}

/// The tasks of `tasks` (an array, or any iterable) and what search keeps of each.
fn prepared(tasks: &JsValue) -> Result<Rc<Prepared>, JsValue> {
    let array = tasks.dyn_ref::<Array>();
    let len = array.map(Array::length);
    if let Some(len) = len {
        let last = LAST.with(|last| {
            last.borrow()
                .as_ref()
                .filter(|p| p.len == len && Object::is(&p.array, tasks))
                .cloned()
        });
        if let Some(p) = last {
            return Ok(p);
        }
    }
    let js = match array {
        Some(a) => (0..a.length()).map(|i| a.get(i)).collect(),
        None => items(tasks)?,
    };
    let p = Rc::new(Prepared {
        array: tasks.clone(),
        len: len.unwrap_or(0),
        found: js.iter().map(search_text).collect::<Result<_, _>>()?,
        tasks: js,
    });
    if array.is_some() {
        LAST.with(|last| *last.borrow_mut() = Some(Rc::clone(&p)));
    }
    Ok(p)
}

/// `tasks.ts` `searchTasks`
#[wasm_bindgen(js_name = "tasks__searchTasks")]
pub fn search_tasks(tasks: &JsValue, query: &str) -> Result<JsValue, JsValue> {
    let p = prepared(tasks)?;
    let (ranked, words) = searched(&p.tasks, &p.found, query)?;
    let found: Array = ranked.into_iter().filter_map(|i| p.tasks.get(i)).collect();
    let words: Array = words.iter().map(word_out).collect::<Result<_, _>>()?;
    object(&[("tasks", found.into()), ("words", words.into())])
}

/// `searchTasks` over these tasks and what search keeps of each (`texts[i]` is `tasks[i]`'s):
/// the found ones' indexes, in order, and the words as used.
fn searched(
    tasks: &[JsValue],
    texts: &[Rc<Searchable>],
    query: &str,
) -> Result<(Vec<usize>, Vec<Word>), JsValue> {
    let refs: Vec<&SearchText> = texts.iter().map(|s| &s.text).collect();
    let (found, words) = kernel::match_texts(&refs, query);
    for &i in &found {
        if let (Some(s), Some(t)) = (texts.get(i), tasks.get(i))
            && s.order.get().is_none()
        {
            drop(s.order.set(order_fields(t)?));
        }
    }
    let order = |i: usize| texts.get(i).and_then(|s| s.order.get());
    let ranked = kernel::rank(
        &found,
        &refs,
        &words,
        &|i| order(i).is_some_and(|o| o.0),
        &|i| order(i).map(|o| o.1.clone()).unwrap_or_default(),
    );
    Ok((ranked, words))
}

/// `tasks.ts` `search`
#[wasm_bindgen(js_name = "tasks__search")]
pub fn search(view: &JsValue, query: &str) -> Result<Array, JsValue> {
    let mut all = Vec::new();
    for l in lists(view)? {
        all.extend(items(&get(&l, "open")?)?);
        all.extend(items(&get(&l, "done")?)?);
    }
    let texts: Vec<Rc<Searchable>> = all.iter().map(search_text).collect::<Result<_, _>>()?;
    Ok(searched(&all, &texts, query)?
        .0
        .into_iter()
        .filter_map(|i| all.get(i).cloned())
        .collect())
}

/// `tasks.ts` `reorder`
#[wasm_bindgen(js_name = "tasks__reorder")]
pub fn reorder(tasks: &JsValue, id: &str, to: f64) -> Result<Array, JsValue> {
    let pairs: Vec<(String, String)> = items(tasks)?
        .iter()
        .map(|t| {
            Ok((
                get(t, "id")?.as_string().unwrap_or_default(),
                get(t, "order")?.as_string().unwrap_or_default(),
            ))
        })
        .collect::<Result<_, JsValue>>()?;
    let refs: Vec<(&str, &str)> = pairs
        .iter()
        .map(|(a, b)| (a.as_str(), b.as_str()))
        .collect();
    kernel::reorder(&refs, id, to)
        .map_err(plain)?
        .into_iter()
        .map(|(id, order)| object(&[("id", id.into()), ("order", order.into())]))
        .collect()
}

/// `tasks.ts` `pinnedTasks`
#[wasm_bindgen(js_name = "tasks__pinnedTasks")]
pub fn pinned_tasks(tasks: &JsValue) -> Result<Array, JsValue> {
    let t = Objs::with_keys(tasks, &["id", "pinnedAt"])?;
    Ok(t.pick(kernel::pinned_tasks(&t.refs())))
}

/// `tasks.ts` `listRows`
#[wasm_bindgen(js_name = "tasks__listRows")]
pub fn list_rows(sections: &JsValue, tasks: &JsValue) -> Result<Array, JsValue> {
    let ids = section_ids(&items(sections)?)?;
    let t = Objs::of(tasks)?;
    kernel::list_rows(&strs(&ids), &t.refs())
        .into_iter()
        .map(|row| {
            let mut entries = vec![
                ("section", row.section.map_or(JsValue::NULL, JsValue::from)),
                ("pinned", row.pinned.into()),
                ("depth", row.depth.into()),
                (
                    "task",
                    t.js.get(row.task).cloned().unwrap_or(JsValue::UNDEFINED),
                ),
            ];
            if let Some(apart) = row.apart {
                entries.push(("apart", apart.into()));
            }
            object(&entries)
        })
        .collect()
}
