//! The repo layer's core (`repo/write.ts`, `repo/lists.ts`, `repo/items.ts`,
//! `repo/complete.ts`), `repo/acts.rs` and what it calls of `members.ts`, `repo/trash.ts`
//! and `order.ts`, on `ensydo-kernel`'s `repo`. The engine argument is the WASM engine
//! (`bind/sync.rs`); payloads and values cross as JSON. What a JS callback (`moved`, `ids`)
//! throws reaches the caller as the same value. `now` defaults to the host's clock, as
//! `currentDate()` does.

use std::rc::Rc;

use ensydo_kernel::merge::Obj;
use ensydo_kernel::repo::items::{self, AlongTask, CopyIds, Moved, RandomIds};
use ensydo_kernel::repo::{self, acts, complete, gone, list_acts, lists, write};
use ensydo_kernel::sync::engine::EngineError;
use indexmap::IndexMap;
use serde_json::Value;
use wasm_bindgen::prelude::*;

use super::repeat::JsZone;
use super::sync::{Engine, SyncEngineJs, carry, error_of};
use crate::convert::{get, json_in, json_out, object, plain, resolve};

/// A JS object as JSON (`null` or `undefined` throw, as TS reading a field of them does).
pub(crate) fn obj_in(value: &JsValue) -> Result<Obj, JsValue> {
    if !value.is_object() {
        return Err(js_sys::TypeError::new("Cannot read properties of a non-object").into());
    }
    match json_in(value)? {
        Value::Object(o) => Ok(o),
        _ => Err(js_sys::TypeError::new("not an object").into()),
    }
}

/// Changes to a record as JSON. In TS a key set to `undefined` removes the field, which the
/// kernel's `changes` can't say yet: such a key throws rather than being dropped unseen.
pub(crate) fn changes_in(value: &JsValue) -> Result<Obj, JsValue> {
    if value.is_object() {
        for entry in js_sys::Object::entries(value.unchecked_ref()).iter() {
            let pair = js_sys::Array::from(&entry);
            if pair.get(1).is_undefined() {
                let key = pair.get(0).as_string().unwrap_or_default();
                return Err(plain(format!(
                    "changes.{key} is undefined: removing a field isn't ported (crates/ensydo-wasm)"
                )));
            }
        }
    }
    obj_in(value)
}

/// An object of objects (`{ [lineId]: changes }`).
fn entries_in(value: &JsValue) -> Result<IndexMap<String, Obj>, JsValue> {
    Ok(obj_in(value)?
        .into_iter()
        .map(|(k, v)| (k, v.as_object().cloned().unwrap_or_default()))
        .collect())
}

pub(crate) fn obj_out(o: Obj) -> Result<JsValue, JsValue> {
    json_out(&Value::Object(o))
}

/// A string or `undefined`/`null` as `None`.
fn opt_string(value: &JsValue) -> Option<String> {
    value.as_string()
}

/// `{ id, changes }[]`
fn updates_in(value: &JsValue) -> Result<Vec<items::Update>, JsValue> {
    if !js_sys::Array::is_array(value) {
        return Err(js_sys::TypeError::new("updates must be an array").into());
    }
    js_sys::Array::from(value)
        .iter()
        .map(|u| {
            let id = get(&u, "id")?.as_string().unwrap_or_default();
            Ok((id, changes_in(&get(&u, "changes")?)?))
        })
        .collect()
}

fn updates_out(updates: Vec<items::Update>) -> Result<JsValue, JsValue> {
    let out = js_sys::Array::new();
    for (id, changes) in updates {
        out.push(&object(&[
            ("id", id.into()),
            ("changes", obj_out(changes)?),
        ])?);
    }
    Ok(out.into())
}

pub(crate) fn strings_out(list: &[String]) -> JsValue {
    list.iter()
        .map(|s| JsValue::from(s.as_str()))
        .collect::<js_sys::Array>()
        .into()
}

/// An array of strings, `None` for `undefined`.
pub(crate) fn opt_strings(value: &JsValue) -> Option<Vec<String>> {
    js_sys::Array::is_array(value).then(|| {
        js_sys::Array::from(value)
            .iter()
            .filter_map(|v| v.as_string())
            .collect()
    })
}

/// A `Date` argument in ms, the host's clock when it's left out.
pub(crate) fn date_ms(value: &JsValue) -> f64 {
    if value.is_undefined() {
        crate::host::now()
    } else {
        value
            .dyn_ref::<js_sys::Date>()
            .map_or(f64::NAN, js_sys::Date::get_time)
    }
}

/// A time in ms, the host's clock when it's left out.
pub(crate) fn time_ms(value: &JsValue) -> f64 {
    if value.is_undefined() {
        crate::host::now()
    } else if value.is_null() {
        0.0
    } else {
        value.as_f64().unwrap_or(f64::NAN)
    }
}

/// A `Date` argument with no default: `undefined` throws, as TS reading it does.
fn date_arg(value: &JsValue) -> Result<f64, JsValue> {
    if value.is_undefined() {
        return Err(js_sys::TypeError::new(
            "Cannot read properties of undefined (reading 'getTime')",
        )
        .into());
    }
    Ok(date_ms(value))
}

/// An options argument destructured with a `= {}` default: `null` throws, as TS's does.
fn options(value: &JsValue, name: &str) -> Result<JsValue, JsValue> {
    if value.is_null() {
        return Err(
            js_sys::TypeError::new(&format!("Cannot destructure '{name}' as it is null.")).into(),
        );
    }
    if value.is_undefined() {
        return Ok(JsValue::UNDEFINED);
    }
    get(value, name)
}

/// A Promise of a repo call on the engine: its value as JS, its error as TS's.
pub(crate) fn run<F, Fut>(engine: &SyncEngineJs, f: F) -> js_sys::Promise
where
    F: FnOnce(Rc<Engine>) -> Fut,
    Fut: Future<Output = Result<JsValue, (Rc<Engine>, EngineError)>> + 'static,
{
    let fut = f(engine.engine());
    super::sync::with_history(engine.engine(), async move {
        fut.await.map_err(|(e, err)| error_of(&e, err))
    })
}

/// Pairs an engine error with its engine, for [`run`].
pub(crate) fn on(e: &Rc<Engine>) -> impl Fn(EngineError) -> (Rc<Engine>, EngineError) + '_ {
    move |err| (e.clone(), err)
}

// ---- repo/write.ts

/// `withChanges(engine, cur, asked, next)`: `cur` with `asked` set by the engine's user (and what
/// an item's change also sets), stamped by `next`.
#[wasm_bindgen(js_name = "repo_write__withChanges")]
pub fn with_changes(
    engine: &SyncEngineJs,
    cur: &JsValue,
    asked: &JsValue,
    next: &js_sys::Function,
) -> Result<JsValue, JsValue> {
    let e = engine.engine();
    let failed = std::cell::RefCell::new(None);
    let result = write::changed_by(
        e.personal_space(),
        &obj_in(cur)?,
        &changes_in(asked)?,
        &mut super::merge::next_fn(next, &failed),
    );
    if let Some(thrown) = failed.into_inner() {
        return Err(thrown);
    }
    obj_out(result.map_err(|err| error_of(&e, err))?)
}

// ---- members.ts (the owner record)

/// `listOwner(engine, listId)`: `{ user, next, prior? }` or `null`.
#[wasm_bindgen(js_name = "members__listOwner")]
pub fn list_owner(engine: &SyncEngineJs, list_id: String) -> js_sys::Promise {
    run(engine, |e| async move {
        let owner = ensydo_kernel::members::list_owner(&e, &list_id)
            .await
            .map_err(on(&e))?;
        let Some(o) = owner else {
            return Ok(JsValue::NULL);
        };
        let next = o.next.map_or(JsValue::NULL, JsValue::from);
        let out = match o.prior {
            Some(p) => object(&[("user", o.user.into()), ("next", next), ("prior", p.into())]),
            None => object(&[("user", o.user.into()), ("next", next)]),
        };
        Ok(out.unwrap_or(JsValue::NULL))
    })
}

/// `setListOwner(engine, listId, user, next = null, prior?)`
#[wasm_bindgen(js_name = "members__setListOwner")]
pub fn set_list_owner(
    engine: &SyncEngineJs,
    list_id: String,
    user: String,
    next: &JsValue,
    prior: &JsValue,
) -> js_sys::Promise {
    let next = opt_string(next);
    let prior = (!prior.is_undefined()).then(|| opt_string(prior));
    run(engine, |e| async move {
        ensydo_kernel::members::set_list_owner(
            &e,
            &list_id,
            &user,
            next.as_deref(),
            prior.as_ref().map(Option::as_deref),
        )
        .await
        .map_err(on(&e))?;
        Ok(JsValue::UNDEFINED)
    })
}

// ---- repo/trash.ts

/// `purgeItems(engine, ids)`
#[wasm_bindgen(js_name = "repo_trash__purgeItems")]
pub fn purge_items(engine: &SyncEngineJs, ids: &JsValue) -> js_sys::Promise {
    let ids = opt_strings(ids).unwrap_or_default();
    run(engine, |e| async move {
        repo::trash::purge_items(&e, &ids).await.map_err(on(&e))?;
        Ok(JsValue::UNDEFINED)
    })
}

/// `takeBackCopy(engine, made)`
#[wasm_bindgen(js_name = "repo_trash__takeBackCopy")]
pub fn take_back_copy(engine: &SyncEngineJs, made: &JsValue) -> js_sys::Promise {
    let made = opt_strings(made).unwrap_or_default();
    run(engine, |e| async move {
        repo::trash::take_back_copy(&e, &made)
            .await
            .map_err(on(&e))?;
        Ok(JsValue::UNDEFINED)
    })
}

// ---- order.ts

/// `orderBetween(before, after)`
#[wasm_bindgen(js_name = "order__orderBetween")]
pub fn order_between(before: &JsValue, after: &JsValue) -> Result<String, JsValue> {
    // TS's `upper` takes two `undefined`s as the same key: `undefined1`, which isn't one.
    if before.is_undefined() && after.is_undefined() {
        return Err(js_sys::Error::new("invalid order key: undefined1").into());
    }
    ensydo_kernel::order::order_between(opt_string(before).as_deref(), opt_string(after).as_deref())
        .map_err(|e| js_sys::Error::new(&e.0).into())
}

// ---- repo/lists.ts

/// `createList(engine, values, id?)`
#[wasm_bindgen(js_name = "repo_lists__createList")]
pub fn create_list(
    engine: &SyncEngineJs,
    values: &JsValue,
    id: &JsValue,
) -> Result<js_sys::Promise, JsValue> {
    let values = obj_in(values)?;
    let id = opt_string(id);
    Ok(run(engine, |e| async move {
        let id = lists::create_list(&e, &values, id).await.map_err(on(&e))?;
        Ok(id.into())
    }))
}

/// `listPayload(values, t)`
#[wasm_bindgen(js_name = "repo_lists__listPayload")]
pub fn list_payload(values: &JsValue, t: &str) -> Result<JsValue, JsValue> {
    obj_out(lists::list_payload(&obj_in(values)?, t))
}

/// `createSection(engine, listId, values, id?)`
#[wasm_bindgen(js_name = "repo_lists__createSection")]
pub fn create_section(
    engine: &SyncEngineJs,
    list_id: String,
    values: &JsValue,
    id: &JsValue,
) -> Result<js_sys::Promise, JsValue> {
    let values = obj_in(values)?;
    let id = opt_string(id);
    Ok(run(engine, |e| async move {
        let id = lists::create_section(&e, &list_id, &values, id)
            .await
            .map_err(on(&e))?;
        Ok(id.into())
    }))
}

/// `sectionPayload(values, t)`
#[wasm_bindgen(js_name = "repo_lists__sectionPayload")]
pub fn section_payload(values: &JsValue, t: &str) -> Result<JsValue, JsValue> {
    obj_out(lists::section_payload(&obj_in(values)?, t))
}

/// `updateSection(engine, id, changes)`
#[wasm_bindgen(js_name = "repo_lists__updateSection")]
pub fn update_section(
    engine: &SyncEngineJs,
    id: String,
    changes: &JsValue,
) -> Result<js_sys::Promise, JsValue> {
    let changes = changes_in(changes)?;
    Ok(run(engine, |e| async move {
        lists::update_section(&e, &id, changes)
            .await
            .map_err(on(&e))?;
        Ok(JsValue::UNDEFINED)
    }))
}

/// `deleteSection(engine, id)`
#[wasm_bindgen(js_name = "repo_lists__deleteSection")]
pub fn delete_section(engine: &SyncEngineJs, id: String) -> js_sys::Promise {
    let now = crate::host::now();
    run(engine, |e| async move {
        lists::delete_section(&e, &id, now).await.map_err(on(&e))?;
        Ok(JsValue::UNDEFINED)
    })
}

/// `updateList(engine, id, changes, was?)`
#[wasm_bindgen(js_name = "repo_lists__updateList")]
pub fn update_list(
    engine: &SyncEngineJs,
    id: String,
    changes: &JsValue,
    was: Option<String>,
) -> Result<js_sys::Promise, JsValue> {
    let changes = changes_in(changes)?;
    Ok(run(engine, |e| async move {
        match was {
            Some(was) => lists::update_list_typed(&e, &id, changes, &was).await,
            None => lists::update_list(&e, &id, changes).await,
        }
        .map_err(on(&e))?;
        Ok(JsValue::UNDEFINED)
    }))
}

/// `deleteList(engine, id)`
#[wasm_bindgen(js_name = "repo_lists__deleteList")]
pub fn delete_list(engine: &SyncEngineJs, id: String) -> js_sys::Promise {
    let now = crate::host::now();
    run(engine, |e| async move {
        lists::delete_list(&e, &id, now).await.map_err(on(&e))?;
        Ok(JsValue::UNDEFINED)
    })
}

/// `markRoutineLists(engine)`
#[wasm_bindgen(js_name = "repo_lists__markRoutineLists")]
pub fn mark_routine_lists(engine: &SyncEngineJs) -> js_sys::Promise {
    run(engine, |e| async move {
        let marked = lists::mark_routine_lists(&e).await.map_err(on(&e))?;
        Ok(marked.into())
    })
}

// ---- repo/items.ts

/// `createItem(engine, listId, values, id?, lines?)`
#[wasm_bindgen(js_name = "repo_items__createItem")]
pub fn create_item(
    engine: &SyncEngineJs,
    list_id: String,
    values: &JsValue,
    id: &JsValue,
    lines: &JsValue,
) -> Result<js_sys::Promise, JsValue> {
    let mut values = obj_in(values)?;
    let id = opt_string(id);
    let lines = if lines.is_undefined() || lines.is_null() {
        None
    } else {
        Some(entries_in(lines)?)
    };
    Ok(run(engine, |e| async move {
        if let Some(lines) = lines.filter(|l| !l.is_empty()) {
            values.insert("checklist".into(), items::new_checklist(&lines, &e.now()));
        }
        let id = items::create_item(&e, &list_id, &values, id)
            .await
            .map_err(on(&e))?;
        Ok(id.into())
    }))
}

/// `addedAs(engine, id)`
#[wasm_bindgen(js_name = "repo_items__addedAs")]
pub fn added_as(engine: &SyncEngineJs, id: String) -> js_sys::Promise {
    run(engine, |e| async move {
        let there = gone::added_as(&e, &id).await.map_err(on(&e))?;
        Ok(there.map_or(JsValue::UNDEFINED, JsValue::from))
    })
}

/// `addedBefore(engine, id)`
#[wasm_bindgen(js_name = "repo_items__addedBefore")]
pub fn added_before(engine: &SyncEngineJs, id: String) -> js_sys::Promise {
    run(engine, |e| async move {
        let there = gone::added_before(&e, &id).await.map_err(on(&e))?;
        Ok(there.map_or(JsValue::UNDEFINED, JsValue::from))
    })
}

/// `itemPayload(me, values, t)`
#[wasm_bindgen(js_name = "repo_items__itemPayload")]
pub fn item_payload(me: &str, values: &JsValue, t: &str) -> Result<JsValue, JsValue> {
    obj_out(items::item_payload(me, &obj_in(values)?, t))
}

/// `updateItem(engine, id, changes, was?)`
#[wasm_bindgen(js_name = "repo_items__updateItem")]
pub fn update_item(
    engine: &SyncEngineJs,
    id: String,
    changes: &JsValue,
    was: Option<String>,
) -> Result<js_sys::Promise, JsValue> {
    let changes = changes_in(changes)?;
    Ok(run(engine, |e| async move {
        match was {
            Some(was) => items::update_item_typed(&e, &id, changes, &was).await,
            None => items::update_item(&e, &id, changes).await,
        }
        .map_err(on(&e))?;
        Ok(JsValue::UNDEFINED)
    }))
}

/// `updateItems(engine, updates, { along = true })`
#[wasm_bindgen(js_name = "repo_items__updateItems")]
pub fn update_items(
    engine: &SyncEngineJs,
    updates: &JsValue,
    opts: &JsValue,
) -> Result<js_sys::Promise, JsValue> {
    let updates = updates_in(updates)?;
    let along = options(opts, "along")?;
    let along = along.is_undefined() || along.is_truthy();
    Ok(run(engine, |e| async move {
        items::update_items(&e, updates, along)
            .await
            .map_err(on(&e))?;
        Ok(JsValue::UNDEFINED)
    }))
}

/// `withSubtasksAlong(engine, updates)`
#[wasm_bindgen(js_name = "repo_items__withSubtasksAlong")]
pub fn with_subtasks_along(
    engine: &SyncEngineJs,
    updates: &JsValue,
) -> Result<js_sys::Promise, JsValue> {
    let updates = updates_in(updates)?;
    Ok(run(engine, |e| async move {
        let out = items::with_subtasks_along(&e, updates)
            .await
            .map_err(on(&e))?;
        Ok(updates_out(out).unwrap_or(JsValue::NULL))
    }))
}

/// An `AlongTask` from JS, `None` for `undefined`.
fn along_in(value: &JsValue) -> Option<AlongTask> {
    if !value.is_object() {
        return None;
    }
    let text = |k: &str| get(value, k).ok().and_then(|v| v.as_string());
    Some(AlongTask {
        id: text("id").unwrap_or_default(),
        section: text("section"),
        completed_at: text("completedAt"),
    })
}

/// `subtasksAlong(updates, taskOf, kidsOf)`
#[wasm_bindgen(js_name = "repo_items__subtasksAlong")]
pub fn subtasks_along(
    updates: &JsValue,
    task_of: &js_sys::Function,
    kids_of: &js_sys::Function,
) -> Result<JsValue, JsValue> {
    let list = updates_in(updates)?;
    let thrown: std::cell::RefCell<Option<JsValue>> = std::cell::RefCell::new(None);
    let call = |f: &js_sys::Function, id: &str| match f.call1(&JsValue::UNDEFINED, &id.into()) {
        Ok(v) => v,
        Err(e) => {
            thrown.borrow_mut().get_or_insert(e);
            JsValue::UNDEFINED
        }
    };
    let out = items::subtasks_along(list, &|id| along_in(&call(task_of, id)), &|id| {
        let v = call(kids_of, id);
        if js_sys::Array::is_array(&v) {
            js_sys::Array::from(&v)
                .iter()
                .filter_map(|k| along_in(&k))
                .collect()
        } else {
            Vec::new()
        }
    });
    if let Some(e) = thrown.into_inner() {
        return Err(e);
    }
    updates_out(out)
}

/// `updateChecklist(engine, id, changes, now = currentTime())`
#[wasm_bindgen(js_name = "repo_items__updateChecklist")]
pub fn update_checklist(
    engine: &SyncEngineJs,
    id: String,
    changes: &JsValue,
    now: &JsValue,
) -> Result<js_sys::Promise, JsValue> {
    let changes = entries_in(changes)?;
    let now = time_ms(now);
    Ok(run(engine, |e| async move {
        items::update_checklist(&e, &id, &changes, now)
            .await
            .map_err(on(&e))?;
        Ok(JsValue::UNDEFINED)
    }))
}

/// `changeChecklist(engine, id, change, now = currentTime())`: one change to task `id`'s
/// checklist (`repo/checklist.rs`, the kernel half of the core's `checklist` Events, DR-2); the
/// line it wrote, or null when there was nothing to do.
#[wasm_bindgen(js_name = "repo_checklist__changeChecklist")]
pub fn change_checklist(
    engine: &SyncEngineJs,
    id: String,
    change: JsValue,
    now: &JsValue,
) -> Result<js_sys::Promise, JsValue> {
    let change: repo::checklist::Change = crate::convert::from_js(change)?;
    let now = time_ms(now);
    Ok(run(engine, |e| async move {
        let line = repo::checklist::change(&e, &id, &change, now)
            .await
            .map_err(on(&e))?;
        Ok(line.map_or(JsValue::NULL, |l| JsValue::from_str(&l)))
    }))
}

/// `setChecklistMode(engine, id, mode, now = currentTime())`: task `id`'s notes become a checklist
/// or its checklist becomes notes (`repo/checklist.rs` `set_mode`, the kernel half of the core's
/// `checklist` `Mode` Event, DR-2); whether there was anything to do.
#[wasm_bindgen(js_name = "repo_checklist__setChecklistMode")]
pub fn set_checklist_mode(
    engine: &SyncEngineJs,
    id: String,
    mode: JsValue,
    now: &JsValue,
) -> Result<js_sys::Promise, JsValue> {
    let mode: repo::checklist::Mode = crate::convert::from_js(mode)?;
    let now = time_ms(now);
    Ok(run(engine, |e| async move {
        let wrote = repo::checklist::set_mode(&e, &id, &mode, now)
            .await
            .map_err(on(&e))?;
        Ok(wrote.is_some().into())
    }))
}

/// `deleteItem(engine, id)`
#[wasm_bindgen(js_name = "repo_items__deleteItem")]
pub fn delete_item(engine: &SyncEngineJs, id: String) -> js_sys::Promise {
    let now = crate::host::now();
    run(engine, |e| async move {
        items::delete_item(&e, &id, now).await.map_err(on(&e))?;
        Ok(JsValue::UNDEFINED)
    })
}

/// `CopyIds` from JS: `(oldId, underId) => Promise<string>`.
struct JsIds {
    f: JsValue,
    engine: Rc<Engine>,
}

impl CopyIds for JsIds {
    async fn copy_id(&mut self, old_id: &str, under_id: &str) -> repo::Result<String> {
        let Some(f) = self.f.dyn_ref::<js_sys::Function>() else {
            let thrown = js_sys::TypeError::new("ids is not a function");
            return Err(carry(&self.engine, thrown.into()));
        };
        let called = f.call2(&JsValue::UNDEFINED, &old_id.into(), &under_id.into());
        match resolve(called.map_err(|e| carry(&self.engine, e))?).await {
            Ok(v) => Ok(v.as_string().unwrap_or_default()),
            Err(e) => Err(carry(&self.engine, e)),
        }
    }
}

/// `moved` of moveTree from JS (or none).
struct JsMoved {
    f: Option<js_sys::Function>,
    engine: Rc<Engine>,
}

impl Moved for JsMoved {
    async fn moved(&mut self, from: &str, to: &str) -> repo::Result<()> {
        let Some(f) = &self.f else {
            return Ok(());
        };
        let called = f.call2(&JsValue::UNDEFINED, &from.into(), &to.into());
        resolve(called.map_err(|e| carry(&self.engine, e))?)
            .await
            .map_err(|e| carry(&self.engine, e))?;
        Ok(())
    }
}

/// `moveItem(engine, id, listId, members?)`
#[wasm_bindgen(js_name = "repo_items__moveItem")]
pub fn move_item(
    engine: &SyncEngineJs,
    id: String,
    list_id: String,
    members: &JsValue,
) -> js_sys::Promise {
    let members = opt_strings(members);
    run(engine, |e| async move {
        let copy = items::move_item(&e, &id, &list_id, members.as_deref())
            .await
            .map_err(on(&e))?;
        Ok(copy.into())
    })
}

/// `descendantIds(engine, id)`
#[wasm_bindgen(js_name = "repo_items__descendantIds")]
pub fn descendant_ids(engine: &SyncEngineJs, id: String) -> js_sys::Promise {
    run(engine, |e| async move {
        let ids = items::descendant_ids(&e, &id).await.map_err(on(&e))?;
        Ok(strings_out(&ids))
    })
}

/// `trashTree(engine, id)`
#[wasm_bindgen(js_name = "repo_items__trashTree")]
pub fn trash_tree(engine: &SyncEngineJs, id: String) -> js_sys::Promise {
    let now = crate::host::now();
    run(engine, |e| async move {
        let ids = items::trash_tree(&e, &id, now).await.map_err(on(&e))?;
        Ok(strings_out(&ids))
    })
}

/// `moveTree(engine, id, listId, parent = null, moved?, members?, ids = randomIds)`
#[wasm_bindgen(js_name = "repo_items__moveTree")]
pub fn move_tree(
    engine: &SyncEngineJs,
    id: String,
    list_id: String,
    parent: &JsValue,
    moved: JsValue,
    members: &JsValue,
    ids: JsValue,
) -> js_sys::Promise {
    let parent = opt_string(parent);
    let members = opt_strings(members);
    let moved = moved.dyn_into::<js_sys::Function>().ok();
    let ids = (!ids.is_undefined()).then_some(ids);
    run(engine, |e| async move {
        let mut moved = JsMoved {
            f: moved,
            engine: e.clone(),
        };
        let copy = match ids {
            Some(f) => {
                let mut ids = JsIds {
                    f,
                    engine: e.clone(),
                };
                items::move_tree(
                    &e,
                    &id,
                    &list_id,
                    parent.as_deref(),
                    &mut moved,
                    members.as_deref(),
                    &mut ids,
                )
                .await
            }
            None => {
                let mut ids = RandomIds(&e.shell);
                items::move_tree(
                    &e,
                    &id,
                    &list_id,
                    parent.as_deref(),
                    &mut moved,
                    members.as_deref(),
                    &mut ids,
                )
                .await
            }
        }
        .map_err(on(&e))?;
        Ok(copy.into())
    })
}

/// `restoreItem(engine, id, moved?)`: `{ id, inbox }`, or `null` when it isn't in the trash.
#[wasm_bindgen(js_name = "repo_items__restoreItem")]
pub fn restore_item(engine: &SyncEngineJs, id: String, moved: JsValue) -> js_sys::Promise {
    let moved = moved.dyn_into::<js_sys::Function>().ok();
    run(engine, |e| async move {
        let mut moved = JsMoved {
            f: moved,
            engine: e.clone(),
        };
        let done = items::restore_item(&e, &id, &mut moved)
            .await
            .map_err(on(&e))?;
        Ok(done.map_or(JsValue::NULL, |d| {
            let inbox = d.inbox.map_or(JsValue::NULL, JsValue::from);
            object(&[("id", d.id.into()), ("inbox", inbox)]).unwrap_or(JsValue::NULL)
        }))
    })
}

/// `itemChanges(task, changes)`
#[wasm_bindgen(js_name = "repo_items__itemChanges")]
pub fn item_changes(task: &JsValue, changes: &JsValue) -> Result<JsValue, JsValue> {
    obj_out(items::item_changes(&obj_in(task)?, &obj_in(changes)?))
}

/// `changeItem(engine, id, changes)`
#[wasm_bindgen(js_name = "repo_items__changeItem")]
pub fn change_item(
    engine: &SyncEngineJs,
    id: String,
    changes: &JsValue,
) -> Result<js_sys::Promise, JsValue> {
    let changes = changes_in(changes)?;
    Ok(run(engine, |e| async move {
        items::change_item(&e, &id, &changes)
            .await
            .map_err(on(&e))?;
        Ok(JsValue::UNDEFINED)
    }))
}

/// `duplicateItem(engine, id, { next })`: `{ id, ids, filesLeft }`.
#[wasm_bindgen(js_name = "repo_items__duplicateItem")]
pub fn duplicate_item(
    engine: &SyncEngineJs,
    id: String,
    opts: &JsValue,
) -> Result<js_sys::Promise, JsValue> {
    let n = options(opts, "next")?;
    let next = (!n.is_undefined()).then(|| n.as_string());
    Ok(run(engine, |e| async move {
        let made = items::duplicate_item(&e, &id, next).await.map_err(on(&e))?;
        let ids: js_sys::Array = made.ids.into_iter().map(JsValue::from).collect();
        Ok(object(&[
            ("id", made.id.into()),
            ("ids", ids.into()),
            ("filesLeft", made.files_left.into()),
        ])
        .unwrap_or(JsValue::NULL))
    }))
}

// ---- repo/complete.ts

/// `completeItem(engine, id, now = currentDate(), cancelled = false)`: the copy's ID or `null`.
#[wasm_bindgen(js_name = "repo_complete__completeItem")]
pub fn complete_item(
    engine: &SyncEngineJs,
    id: String,
    now: &JsValue,
    cancelled: &JsValue,
) -> js_sys::Promise {
    let now = date_ms(now);
    let cancelled = cancelled.is_truthy();
    run(engine, |e| async move {
        let copy = complete::complete_item(&e, &id, now, cancelled, &JsZone)
            .await
            .map_err(on(&e))?;
        Ok(copy.map_or(JsValue::NULL, JsValue::from))
    })
}

/// `completeChanges(fields, now, cancelled = false)`: `{ changes, copy }`.
#[wasm_bindgen(js_name = "repo_complete__completeChanges")]
pub fn complete_changes(
    fields: &JsValue,
    now: &JsValue,
    cancelled: &JsValue,
) -> Result<JsValue, JsValue> {
    let (changes, copy) = complete::complete_changes(
        &obj_in(fields)?,
        date_arg(now)?,
        cancelled.is_truthy(),
        &JsZone,
    )
    .map_err(|e| plain(e.to_string()))?;
    object(&[("changes", obj_out(changes)?), ("copy", copy.into())])
}

/// `skipChanges(fields, now)`: the changes or `null`.
#[wasm_bindgen(js_name = "repo_complete__skipChanges")]
pub fn skip_changes(fields: &JsValue, now: &JsValue) -> Result<JsValue, JsValue> {
    let changes = complete::skip_changes(&obj_in(fields)?, date_arg(now)?, &JsZone)
        .map_err(|e| plain(e.to_string()))?;
    changes.map_or(Ok(JsValue::NULL), obj_out)
}

/// `undoComplete(engine, id, before, copy)`
#[wasm_bindgen(js_name = "repo_complete__undoComplete")]
pub fn undo_complete(
    engine: &SyncEngineJs,
    id: String,
    before: &JsValue,
    copy: String,
) -> Result<js_sys::Promise, JsValue> {
    let before = obj_in(before)?;
    Ok(run(engine, |e| async move {
        complete::undo_complete(&e, &id, &before, &copy)
            .await
            .map_err(on(&e))?;
        Ok(JsValue::UNDEFINED)
    }))
}

/// `skipItem(engine, id, now = currentDate())`
#[wasm_bindgen(js_name = "repo_complete__skipItem")]
pub fn skip_item(engine: &SyncEngineJs, id: String, now: &JsValue) -> js_sys::Promise {
    let now = date_ms(now);
    run(engine, |e| async move {
        let skipped = complete::skip_item(&e, &id, now, &JsZone)
            .await
            .map_err(on(&e))?;
        Ok(skipped.into())
    })
}

// ---- repo/acts.rs

/// A value of `repo/acts.rs` as JS keeps it for the Undo.
fn kept_out(value: &impl serde::Serialize) -> Result<JsValue, EngineError> {
    let value = serde_json::to_value(value).map_err(|e| EngineError::Other(e.to_string()))?;
    json_out(&value).map_err(|_| EngineError::Other("not a JSON value".to_owned()))
}

/// What [`kept_out`] gave, given back.
fn kept_in<T: serde::de::DeserializeOwned>(value: &JsValue) -> Result<T, JsValue> {
    serde_json::from_value(json_in(value)?).map_err(|e| plain(e.to_string()))
}

/// `finishItem(engine, id, now = currentDate(), cancelled = false)`: `{ id, was, copy, left }`.
#[wasm_bindgen(js_name = "repo_acts__finishItem")]
pub fn finish_item(
    engine: &SyncEngineJs,
    id: String,
    now: &JsValue,
    cancelled: &JsValue,
) -> js_sys::Promise {
    let now = date_ms(now);
    let cancelled = cancelled.is_truthy();
    run(engine, |e| async move {
        let done = acts::finish(&e, &id, now, cancelled, &JsZone)
            .await
            .map_err(on(&e))?;
        kept_out(&done).map_err(on(&e))
    })
}

/// `undoFinish(engine, done)`: `done` as `finishItem` gave them.
#[wasm_bindgen(js_name = "repo_acts__undoFinish")]
pub fn undo_finish(engine: &SyncEngineJs, done: &JsValue) -> Result<js_sys::Promise, JsValue> {
    let done: Vec<acts::Finished> = kept_in(done)?;
    Ok(run(engine, |e| async move {
        acts::undo_finish(&e, done, &mut Vec::new())
            .await
            .map_err(on(&e))?;
        Ok(JsValue::UNDEFINED)
    }))
}

/// `moveToList(engine, id, { list, parent?, members?, notebook? }, earlier?, moved?)`:
/// `{ id, tree }`.
#[wasm_bindgen(js_name = "repo_acts__moveToList")]
pub fn move_to_list(
    engine: &SyncEngineJs,
    id: String,
    to: &JsValue,
    earlier: &JsValue,
    moved: JsValue,
) -> Result<js_sys::Promise, JsValue> {
    let list = get(to, "list")?.as_string().unwrap_or_default();
    let parent = opt_string(&get(to, "parent")?);
    let members = opt_strings(&get(to, "members")?);
    let notebook = get(to, "notebook")?.is_truthy();
    let earlier: Vec<(String, Obj)> = if earlier.is_undefined() {
        Vec::new()
    } else {
        kept_in(earlier)?
    };
    let moved = moved.dyn_into::<js_sys::Function>().ok();
    Ok(run(engine, |e| async move {
        let mut moved = JsMoved {
            f: moved,
            engine: e.clone(),
        };
        let to = acts::MoveTo {
            list: &list,
            parent: parent.as_deref(),
            members: members.as_deref(),
            notebook,
        };
        let (copy, tree) = acts::move_to_list(&e, &id, &to, &earlier, &mut moved)
            .await
            .map_err(on(&e))?;
        let tree = kept_out(&tree).map_err(on(&e))?;
        object(&[("id", copy.into()), ("tree", tree)])
            .map_err(|_| (e.clone(), EngineError::Other("not an object".to_owned())))
    }))
}

// ---- repo/list_acts.rs

/// `archiveList(engine, id, archived, withLists)`: what `putBackLists` takes.
#[wasm_bindgen(js_name = "repo_list_acts__archiveList")]
pub fn archive_list(
    engine: &SyncEngineJs,
    id: String,
    archived: bool,
    with_lists: bool,
) -> js_sys::Promise {
    let now = crate::host::now();
    run(engine, move |e| async move {
        let back = list_acts::archive_list(&e, &id, archived, with_lists, now).await;
        kept_out(&back.map_err(on(&e))?).map_err(on(&e))
    })
}

/// `trashList(engine, id, withLists)`: what `putBackLists` takes.
#[wasm_bindgen(js_name = "repo_list_acts__trashList")]
pub fn trash_list(engine: &SyncEngineJs, id: String, with_lists: bool) -> js_sys::Promise {
    let now = crate::host::now();
    run(engine, move |e| async move {
        let back = list_acts::trash_list(&e, &id, with_lists, now).await;
        kept_out(&back.map_err(on(&e))?).map_err(on(&e))
    })
}

/// `trashLists(engine, ids)`: what `putBackLists` takes.
#[wasm_bindgen(js_name = "repo_list_acts__trashLists")]
pub fn trash_lists(engine: &SyncEngineJs, ids: Vec<String>) -> js_sys::Promise {
    let now = crate::host::now();
    run(engine, move |e| async move {
        let back = list_acts::trash_lists(&e, ids, now).await;
        kept_out(&back.map_err(on(&e))?).map_err(on(&e))
    })
}

/// `putBackLists(engine, back)`
#[wasm_bindgen(js_name = "repo_list_acts__putBackLists")]
pub fn put_back_lists(engine: &SyncEngineJs, back: &JsValue) -> Result<js_sys::Promise, JsValue> {
    let back: list_acts::ListsBack = kept_in(back)?;
    Ok(run(engine, |e| async move {
        let mut wrote = Vec::new();
        list_acts::put_back_lists(&e, back, &mut wrote)
            .await
            .map_err(on(&e))?;
        Ok(JsValue::UNDEFINED)
    }))
}

/// `placeList(engine, shown, id, to)`
#[wasm_bindgen(js_name = "repo_list_acts__placeList")]
pub fn place_list(
    engine: &SyncEngineJs,
    shown: Vec<String>,
    id: String,
    to: f64,
) -> js_sys::Promise {
    run(engine, move |e| async move {
        list_acts::place_list(&e, &shown, &id, to)
            .await
            .map_err(on(&e))?;
        Ok(JsValue::UNDEFINED)
    })
}

/// `newArea(engine, name, icon, color, personal)`: the new area's ID.
#[wasm_bindgen(js_name = "repo_list_acts__newArea")]
pub fn new_area(
    engine: &SyncEngineJs,
    name: String,
    icon: Option<String>,
    color: Option<String>,
    personal: String,
) -> js_sys::Promise {
    run(engine, |e| async move {
        let mut wrote = Vec::new();
        let id = list_acts::new_area(&e, name, (icon, color), &personal, &mut wrote).await;
        Ok(id.map_err(on(&e))?.into())
    })
}
