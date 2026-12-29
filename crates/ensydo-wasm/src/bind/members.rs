//! `members.ts`'s member records on `ensydo-kernel`'s `members` (the owner record's
//! `listOwner`/`setListOwner` are in `bind/repo.rs`, with what `createList` calls).

use std::rc::Rc;

use ensydo_kernel::members;
use ensydo_kernel::sync::engine::EngineError;
use wasm_bindgen::prelude::*;

use super::sharing::{user_in, version_out};
use super::sync::{Engine, SyncEngineJs, error_of};
use crate::convert::{get, promise};

/// A Promise of a call on the engine that answers yes or no (or a number), as TS's.
fn run<F, Fut, T>(engine: &SyncEngineJs, f: F) -> js_sys::Promise
where
    F: FnOnce(Rc<Engine>) -> Fut,
    Fut: Future<Output = (Rc<Engine>, Result<T, EngineError>)> + 'static,
    T: Into<JsValue>,
{
    let fut = f(engine.engine());
    promise(async move {
        let (e, out) = fut.await;
        super::sync::store_history(&e);
        out.map(Into::into).map_err(|err| error_of(&e, err))
    })
}

/// `vouch(engine, listId, { id, publicKey }, removed = false)`
#[wasm_bindgen(js_name = "members__vouch")]
pub fn vouch(
    engine: &SyncEngineJs,
    list_id: String,
    user: &JsValue,
    removed: Option<bool>,
) -> Result<js_sys::Promise, JsValue> {
    let id = get(user, "id")?.as_string().unwrap_or_default();
    let public_key = get(user, "publicKey")?.as_string().unwrap_or_default();
    Ok(run(engine, |e| async move {
        let out = members::vouch(&e, &list_id, &id, &public_key, removed.unwrap_or(false)).await;
        (e, out)
    }))
}

/// `confirmKeys(engine, listId)`
#[wasm_bindgen(js_name = "members__confirmKeys")]
pub fn confirm_keys(engine: &SyncEngineJs, list_id: String) -> js_sys::Promise {
    run(engine, |e| async move {
        let out = members::confirm_keys(&e, &list_id).await;
        (e, out)
    })
}

/// `heldVersion(engine, listId, userId)`
#[wasm_bindgen(js_name = "members__heldVersion")]
pub fn held_version(engine: &SyncEngineJs, list_id: String, user_id: String) -> js_sys::Promise {
    run(engine, |e| async move {
        let out = members::held_version(&e, &list_id, &user_id)
            .await
            .map(version_out);
        (e, out)
    })
}

/// `vouchForSelf(engine, listId)`
#[wasm_bindgen(js_name = "members__vouchForSelf")]
pub fn vouch_for_self(engine: &SyncEngineJs, list_id: String) -> js_sys::Promise {
    run(engine, |e| async move {
        let out = members::vouch_for_self(&e, &list_id).await;
        (e, out)
    })
}

/// `vouched(engine, listId, user)`
#[wasm_bindgen(js_name = "members__vouched")]
pub fn vouched(
    engine: &SyncEngineJs,
    list_id: String,
    user: &JsValue,
) -> Result<js_sys::Promise, JsValue> {
    let user = user_in(user)?;
    Ok(run(engine, |e| async move {
        let out = members::vouched(&e, &list_id, &user).await;
        (e, out)
    }))
}

/// `namedIn(engine, listId, userId)`
#[wasm_bindgen(js_name = "members__namedIn")]
pub fn named_in(engine: &SyncEngineJs, list_id: String, user_id: String) -> js_sys::Promise {
    run(engine, |e| async move {
        let out = members::named_in(&e, &list_id, &user_id).await;
        (e, out)
    })
}

/// `namedWithKey(engine, listId, user)`
#[wasm_bindgen(js_name = "members__namedWithKey")]
pub fn named_with_key(
    engine: &SyncEngineJs,
    list_id: String,
    user: &JsValue,
) -> Result<js_sys::Promise, JsValue> {
    let user = user_in(user)?;
    Ok(run(engine, |e| async move {
        let out = members::named_with_key(&e, &list_id, &user.id, &user.public_key).await;
        (e, out)
    }))
}

/// `notedIn(engine, listId, userId)`
#[wasm_bindgen(js_name = "members__notedIn")]
pub fn noted_in(engine: &SyncEngineJs, list_id: String, user_id: String) -> js_sys::Promise {
    run(engine, |e| async move {
        let out = members::noted_in(&e, &list_id, &user_id).await;
        (e, out)
    })
}

/// `everShared(engine, listId)`
#[wasm_bindgen(js_name = "members__everShared")]
pub fn ever_shared(engine: &SyncEngineJs, list_id: String) -> js_sys::Promise {
    run(engine, |e| async move {
        let out = members::ever_shared(&e, &list_id).await;
        (e, out)
    })
}
