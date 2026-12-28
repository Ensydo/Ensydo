//! `merge.ts` and `canonical.ts`, on `ensydo-kernel`'s `merge` and `js`. Payloads cross as JSON
//! (`json_in`/`json_out`): what `JSON.stringify` keeps of them is what the TS merges.

use ensydo_kernel::merge::{self as m, MergeError, Obj};
use serde_json::Value;
use wasm_bindgen::prelude::*;

use crate::convert::{json_in, json_out, plain};

fn merge_error(e: MergeError) -> JsValue {
    match e {
        // TS reads `MERGE_STRATEGIES[type]` of an unknown type: a TypeError there.
        MergeError::UnknownType(_) => js_sys::TypeError::new(&e.to_string()).into(),
        _ => plain(e),
    }
}

/// A payload (any JSON object).
fn obj(value: &JsValue) -> Result<Obj, JsValue> {
    match json_in(value)? {
        Value::Object(o) => Ok(o),
        _ => Err(js_sys::TypeError::new("not a payload").into()),
    }
}

/// A payload or nothing (`null`, `undefined`).
fn opt_obj(value: &JsValue) -> Result<Option<Obj>, JsValue> {
    if value.is_null() || value.is_undefined() {
        Ok(None)
    } else {
        obj(value).map(Some)
    }
}

fn out(o: Obj) -> Result<JsValue, JsValue> {
    json_out(&Value::Object(o))
}

/// `next(previous)`, the JS callback, as the kernel's: what it throws (or a non-string) is kept
/// in `failed` and thrown once the kernel is done.
pub(crate) fn next_fn<'f>(
    next: &'f js_sys::Function,
    failed: &'f std::cell::RefCell<Option<JsValue>>,
) -> impl FnMut(&str) -> String + 'f {
    move |previous| match next.call1(&JsValue::UNDEFINED, &previous.into()) {
        Ok(t) => t.as_string().unwrap_or_else(|| {
            failed
                .borrow_mut()
                .get_or_insert_with(|| plain("the clock gave no timestamp"));
            String::new()
        }),
        Err(e) => {
            failed.borrow_mut().get_or_insert(e);
            String::new()
        }
    }
}

/// The kernel's result, or what a callback threw during it.
pub(crate) fn checked(
    result: Result<Obj, MergeError>,
    failed: std::cell::RefCell<Option<JsValue>>,
) -> Result<Obj, JsValue> {
    if let Some(e) = failed.into_inner() {
        return Err(e);
    }
    result.map_err(merge_error)
}

/// `p` itself when the kernel gave back what it got (TS returns the same object then).
fn same_or(given: &JsValue, before: &Obj, after: Obj) -> Result<JsValue, JsValue> {
    if *before == after {
        Ok(given.clone())
    } else {
        out(after)
    }
}

/// `changes` as the kernel takes them: `undefined` removes a value.
fn changes(changes: &JsValue) -> Result<Vec<(String, Option<Value>)>, JsValue> {
    let mut out = Vec::new();
    for entry in js_sys::Object::entries(changes.unchecked_ref()).iter() {
        let pair: js_sys::Array = entry.unchecked_into();
        let name = pair.get(0).as_string().unwrap_or_default();
        let value = pair.get(1);
        let value = if value.is_undefined() {
            None
        } else {
            Some(json_in(&value)?)
        };
        out.push((name, value));
    }
    Ok(out)
}

/// `timeOf`
#[wasm_bindgen(js_name = "merge__timeOf")]
pub fn time_of(s: &JsValue, name: &str) -> Result<String, JsValue> {
    Ok(m::time_of(&obj(s)?, name))
}

/// `oldProfileName`
#[wasm_bindgen(js_name = "merge__oldProfileName")]
pub fn old_profile_name(p: &JsValue) -> Result<JsValue, JsValue> {
    Ok(m::old_profile_name(&obj(p)?).map_or(JsValue::NULL, JsValue::from))
}

/// `normalize`
#[wasm_bindgen(js_name = "merge__normalize")]
pub fn normalize(p: &JsValue) -> Result<JsValue, JsValue> {
    let before = obj(p)?;
    let after = m::normalize(&before).map_err(merge_error)?;
    same_or(p, &before, after)
}

/// `mergeText`
#[wasm_bindgen(js_name = "merge__mergeText")]
pub fn merge_text(older: &str, base: &str, newer: &str) -> String {
    m::merge_text(older, base, newer)
}

/// `mergeTyped`
#[wasm_bindgen(js_name = "merge__mergeTyped")]
pub fn merge_typed(stored: &str, was: &str, text: &str) -> String {
    m::merge_typed(stored, was, text).0
}

/// `mergeEntry`
#[wasm_bindgen(js_name = "merge__mergeEntry")]
pub fn merge_entry(a: &JsValue, b: &JsValue) -> Result<JsValue, JsValue> {
    out(m::merge_entry(&obj(a)?, &obj(b)?).map_err(merge_error)?)
}

/// `maxT`
#[wasm_bindgen(js_name = "merge__maxT")]
pub fn max_t(p: &JsValue) -> Result<String, JsValue> {
    m::max_t(&obj(p)?).map_err(merge_error)
}

/// `mergePayloads`
#[wasm_bindgen(js_name = "merge__mergePayloads")]
pub fn merge_payloads(a: &JsValue, b: &JsValue, base: &JsValue) -> Result<JsValue, JsValue> {
    let base = opt_obj(base)?;
    let (pa, pb) = (obj(a)?, obj(b)?);
    let merged = m::merge_payloads(&pa, &pb, base.as_ref()).map_err(merge_error)?;
    // TS hands back `a` or `b` itself where one wins whole (keys, logs).
    if merged == pa {
        Ok(a.clone())
    } else if merged == pb {
        Ok(b.clone())
    } else {
        out(merged)
    }
}

/// `keepMovedOn`: `clock()` is called only when values are set; otherwise `merged` comes back
/// as it is (the same object, as TS).
#[wasm_bindgen(js_name = "merge__keepMovedOn")]
pub fn keep_moved_on(
    merged: JsValue,
    a: &JsValue,
    b: &JsValue,
    clock: &js_sys::Function,
) -> Result<JsValue, JsValue> {
    let set = std::cell::Cell::new(false);
    let failed = std::cell::RefCell::new(None);
    let next = std::cell::RefCell::new(None::<js_sys::Function>);
    let result = m::keep_moved_on(obj(&merged)?, &obj(a)?, &obj(b)?, || {
        set.set(true);
        match clock.call0(&JsValue::UNDEFINED) {
            Ok(f) => *next.borrow_mut() = f.dyn_into().ok(),
            Err(e) => *failed.borrow_mut() = Some(e),
        }
        |previous: &str| {
            let f = next.borrow().clone();
            match f {
                Some(f) => next_fn(&f, &failed)(previous),
                None => {
                    failed
                        .borrow_mut()
                        .get_or_insert_with(|| plain("the clock gave no function"));
                    String::new()
                }
            }
        }
    });
    let result = checked(result, failed)?;
    if set.get() { out(result) } else { Ok(merged) }
}

/// `setFields`
#[wasm_bindgen(js_name = "merge__setFields")]
pub fn set_fields(
    p: &JsValue,
    change: &JsValue,
    next: &js_sys::Function,
) -> Result<JsValue, JsValue> {
    let failed = std::cell::RefCell::new(None);
    let result = m::set_fields(&obj(p)?, &changes(change)?, &mut next_fn(next, &failed));
    out(checked(result, failed)?)
}

/// `setEntry`
#[wasm_bindgen(js_name = "merge__setEntry")]
pub fn set_entry(
    e: &JsValue,
    change: &JsValue,
    next: &js_sys::Function,
) -> Result<JsValue, JsValue> {
    let failed = std::cell::RefCell::new(None);
    let result = m::set_entry(&obj(e)?, &changes(change)?, &mut next_fn(next, &failed));
    out(checked(result, failed)?)
}

/// `mergeBase`
#[wasm_bindgen(js_name = "merge__mergeBase")]
pub fn merge_base(p: &JsValue) -> Result<JsValue, JsValue> {
    let before = obj(p)?;
    let after = m::merge_base(&before).map_err(merge_error)?;
    same_or(p, &before, after)
}

/// `payloadsEqual`
#[wasm_bindgen(js_name = "merge__payloadsEqual")]
pub fn payloads_equal(a: &JsValue, b: &JsValue) -> Result<bool, JsValue> {
    Ok(m::payloads_equal(&obj(a)?, &obj(b)?))
}

/// `canonical.ts` `canonicalJson`: `undefined` for what `JSON.stringify` gives none.
#[wasm_bindgen(js_name = "canonical__canonicalJson")]
pub fn canonical_json(value: &JsValue) -> Result<JsValue, JsValue> {
    if js_sys::JSON::stringify(value)?.is_undefined() {
        return Ok(JsValue::UNDEFINED);
    }
    Ok(ensydo_kernel::js::canonical_json(&json_in(value)?).into())
}
