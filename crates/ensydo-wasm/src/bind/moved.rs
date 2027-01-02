//! `repo/moved.ts`, on `ensydo-kernel`'s `moved`: the pure parts the sync engine uses
//! (`changedSince`, `rescuedIds`), `mergeIntoMoved` and `movedIds`. `rejoinMoved` and
//! `moveComment` are the kernel's too, called by the engine and `restoreDraft`; no app calls them.

use ensydo_kernel::moved;
use ensydo_kernel::repo::items::{CopyIds, NewIds};
use ensydo_kernel::sync::engine::Rescued;
use serde_json::Value;
use wasm_bindgen::prelude::*;

use super::merge::{checked, next_fn};
use super::sync::{SyncEngineJs, error_of};
use crate::convert::{json_in, json_out, object, plain, promise};

fn obj(value: &JsValue) -> Result<Option<ensydo_kernel::merge::Obj>, JsValue> {
    if value.is_null() || value.is_undefined() {
        return Ok(None);
    }
    match json_in(value)? {
        Value::Object(o) => Ok(Some(o)),
        _ => Err(js_sys::TypeError::new("not a payload").into()),
    }
}

/// `changedSince`: `{ payload, synced }` or `null`.
#[wasm_bindgen(js_name = "repo_moved__changedSince")]
pub fn changed_since(
    next: &JsValue,
    copied: &JsValue,
    synced: &JsValue,
) -> Result<JsValue, JsValue> {
    let (Some(next), Some(copied)) = (obj(next)?, obj(copied)?) else {
        return Err(js_sys::TypeError::new("not a payload").into());
    };
    match moved::changed_since(&next, &copied, obj(synced)?.as_ref()).map_err(plain)? {
        Some(c) => object(&[
            ("payload", json_out(&Value::Object(c.payload))?),
            ("synced", json_out(&Value::Object(c.synced))?),
        ]),
        None => Ok(JsValue::NULL),
    }
}

/// `rescuedIds`
#[wasm_bindgen(js_name = "repo_moved__rescuedIds")]
pub fn rescued_ids(kept: &JsValue) -> Result<JsValue, JsValue> {
    let kept: Vec<Rescued> = serde_json::from_value(json_in(kept)?).map_err(plain)?;
    crate::convert::to_js(&moved::rescued_ids(&kept))
}

/// `mergeIntoMoved(copy, kept, synced, clock)`: `copy` itself when there's nothing to bring.
#[wasm_bindgen(js_name = "repo_moved__mergeIntoMoved")]
pub fn merge_into_moved(
    copy: JsValue,
    kept: &JsValue,
    synced: &JsValue,
    clock: &js_sys::Function,
) -> Result<JsValue, JsValue> {
    let (Some(c), Some(k)) = (obj(&copy)?, obj(kept)?) else {
        return Err(js_sys::TypeError::new("not a payload").into());
    };
    let failed = std::cell::RefCell::new(None);
    let result =
        moved::merge_into_moved(&c, &k, obj(synced)?.as_ref(), &mut next_fn(clock, &failed));
    // The clock is only called when something is set, so `None` can't have failed.
    match result {
        Ok(None) => Ok(copy),
        Ok(Some(merged)) => json_out(&Value::Object(checked(Ok(merged), failed)?)),
        Err(e) => checked(Err(e), failed).map(|_| JsValue::UNDEFINED),
    }
}

/// `movedIds(engine)`: `(recordId, underId) => Promise<string>`.
#[wasm_bindgen(js_name = "repo_moved__movedIds")]
pub fn moved_ids(engine: &SyncEngineJs) -> JsValue {
    let e = engine.engine();
    Closure::<dyn Fn(String, String) -> js_sys::Promise>::new(
        move |record: String, under: String| {
            let e = e.clone();
            promise(async move {
                NewIds::Moved(&e)
                    .copy_id(&record, &under)
                    .await
                    .map(JsValue::from)
                    .map_err(|err| error_of(&e, err))
            })
        },
    )
    .into_js_value()
}
