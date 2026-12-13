//! The repo layer's core (`repo/write.ts`, `repo/lists.ts`) and what it calls of `members.ts`,
//! `repo/comments.ts` and `repo/trash.ts`, on `ensydo-kernel`'s `repo`. The engine argument is
//! the WASM engine (`bind/sync.rs`); payloads and values cross as JSON. `now` is the host's
//! clock, as `currentTime()` is.

use std::rc::Rc;

use ensydo_kernel::merge::Obj;
use ensydo_kernel::repo::{self, lists, write};
use ensydo_kernel::sync::engine::EngineError;
use serde_json::Value;
use wasm_bindgen::prelude::*;

use super::sync::{Engine, SyncEngineJs, error_of, record_js};
use crate::convert::{get, json_in, json_out, object, plain, promise};

/// A JS object as JSON (`null` or `undefined` throw, as TS reading a field of them does).
fn obj_in(value: &JsValue) -> Result<Obj, JsValue> {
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
fn changes_in(value: &JsValue) -> Result<Obj, JsValue> {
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

fn obj_out(o: Obj) -> Result<JsValue, JsValue> {
    json_out(&Value::Object(o))
}

/// A string or `undefined`/`null` as `None`.
fn opt_string(value: &JsValue) -> Option<String> {
    value.as_string()
}

/// `{ id, changes }[]`
fn updates_in(value: &JsValue) -> Result<Vec<(String, Obj)>, JsValue> {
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

/// An array of strings, `None` for `undefined`.
fn opt_strings(value: &JsValue) -> Option<Vec<String>> {
    js_sys::Array::is_array(value).then(|| {
        js_sys::Array::from(value)
            .iter()
            .filter_map(|v| v.as_string())
            .collect()
    })
}

/// A Promise of a repo call on the engine: its value as JS, its error as TS's.
fn run<F, Fut>(engine: &SyncEngineJs, f: F) -> js_sys::Promise
where
    F: FnOnce(Rc<Engine>) -> Fut,
    Fut: Future<Output = Result<JsValue, (Rc<Engine>, EngineError)>> + 'static,
{
    let fut = f(engine.engine());
    promise(async move { fut.await.map_err(|(e, err)| error_of(&e, err)) })
}

/// Pairs an engine error with its engine, for [`run`].
fn on(e: &Rc<Engine>) -> impl Fn(EngineError) -> (Rc<Engine>, EngineError) + '_ {
    move |err| (e.clone(), err)
}

// ---- repo/write.ts

/// `keyIdFor(engine, listId)`
#[wasm_bindgen(js_name = "repo_write__keyIdFor")]
pub fn key_id_for(engine: &SyncEngineJs, list_id: String) -> js_sys::Promise {
    run(engine, |e| async move {
        let k = write::key_id_for(&e, &list_id).await.map_err(on(&e))?;
        Ok(k.into())
    })
}

/// `updateFields(engine, type, id, changes)`
#[wasm_bindgen(js_name = "repo_write__updateFields")]
pub fn update_fields(
    engine: &SyncEngineJs,
    kind: String,
    id: String,
    changes: &JsValue,
) -> Result<js_sys::Promise, JsValue> {
    let changes = changes_in(changes)?;
    Ok(run(engine, |e| async move {
        write::update_fields(&e, &kind, &id, changes)
            .await
            .map_err(on(&e))?;
        Ok(JsValue::UNDEFINED)
    }))
}

/// `updateFieldsMany(engine, type, updates)`
#[wasm_bindgen(js_name = "repo_write__updateFieldsMany")]
pub fn update_fields_many(
    engine: &SyncEngineJs,
    kind: String,
    updates: &JsValue,
) -> Result<js_sys::Promise, JsValue> {
    let updates = updates_in(updates)?;
    Ok(run(engine, |e| async move {
        write::update_fields_many(&e, &kind, updates)
            .await
            .map_err(on(&e))?;
        Ok(JsValue::UNDEFINED)
    }))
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

// ---- repo/comments.ts, repo/trash.ts

/// `commentsOf(engine, itemIds)` (records from storage; `records` given: not ported).
#[wasm_bindgen(js_name = "repo_comments__commentsOf")]
pub fn comments_of(
    engine: &SyncEngineJs,
    item_ids: &JsValue,
    records: &JsValue,
) -> Result<js_sys::Promise, JsValue> {
    if !records.is_undefined() {
        return Err(plain(
            "commentsOf with records isn't ported (crates/ensydo-wasm)",
        ));
    }
    let ids = opt_strings(item_ids).unwrap_or_default();
    Ok(run(engine, |e| async move {
        let found = repo::comments::comments_of(&e, &ids, None)
            .await
            .map_err(on(&e))?;
        let out = js_sys::Array::new();
        for r in &found {
            out.push(&record_js(r).unwrap_or(JsValue::NULL));
        }
        Ok(out.into())
    }))
}

/// `purgeItems(engine, ids)`
#[wasm_bindgen(js_name = "repo_trash__purgeItems")]
pub fn purge_items(engine: &SyncEngineJs, ids: &JsValue) -> js_sys::Promise {
    let ids = opt_strings(ids).unwrap_or_default();
    run(engine, |e| async move {
        repo::trash::purge_items(&e, &ids).await.map_err(on(&e))?;
        Ok(JsValue::UNDEFINED)
    })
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

/// `updateList(engine, id, changes)`
#[wasm_bindgen(js_name = "repo_lists__updateList")]
pub fn update_list(
    engine: &SyncEngineJs,
    id: String,
    changes: &JsValue,
) -> Result<js_sys::Promise, JsValue> {
    let changes = changes_in(changes)?;
    Ok(run(engine, |e| async move {
        lists::update_list(&e, &id, changes).await.map_err(on(&e))?;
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
