//! `sharing.ts` on `ensydo-kernel`'s `sharing`. The engine argument is the WASM engine
//! (`bind/sync.rs`); users, contacts and share messages cross as plain objects. `NoKemKeyError`
//! and `BadShareError` are the core's own classes (runtime.ts installs them).

use std::rc::Rc;

use ensydo_kernel::js::number_to_string;
use ensydo_kernel::merge::Obj;
use ensydo_kernel::sharing::{self, Contact, KeyStatus, SharingError, UserInfo};
use serde_json::Value;
use wasm_bindgen::prelude::*;

use super::sync::{Engine, SyncEngineJs, error_of};
use crate::convert::{error_with, get, json_in, json_out, object};

/// A Promise of a call on the engine.
fn run<F, Fut>(engine: &SyncEngineJs, f: F) -> js_sys::Promise
where
    F: FnOnce(Rc<Engine>) -> Fut,
    Fut: Future<Output = Result<JsValue, JsValue>> + 'static,
{
    super::sync::with_history(engine.engine(), f(engine.engine()))
}

/// A sharing error as what TS throws.
pub(super) fn sharing_error(e: &Engine, err: SharingError) -> JsValue {
    let message = err.to_string();
    match err {
        SharingError::Engine(err) => error_of(e, err),
        SharingError::NoKemKey => error_with("NoKemKeyError", &JsValue::UNDEFINED, &message),
        SharingError::BadShare(why) => error_with("BadShareError", &why.into(), &message),
    }
}

/// A kernel error as TS's, for [`run`].
fn on<E: Into<SharingError>>(e: &Engine) -> impl Fn(E) -> JsValue + '_ {
    move |err| sharing_error(e, err.into())
}

/// A string property, `None` for anything else (null, undefined).
fn text(value: &JsValue, name: &str) -> Result<Option<String>, JsValue> {
    Ok(get(value, name)?.as_string())
}

/// A `UserInfo` (`kemPublicKey` null or missing: `None`).
pub(super) fn user_in(value: &JsValue) -> Result<UserInfo, JsValue> {
    Ok(UserInfo {
        id: text(value, "id")?.unwrap_or_default(),
        email: text(value, "email")?,
        public_key: text(value, "publicKey")?.unwrap_or_default(),
        kem_public_key: text(value, "kemPublicKey")?,
    })
}

/// A JS number as a key version (what isn't one: 0).
fn version_in(value: &JsValue) -> u64 {
    value
        .as_f64()
        .filter(|n| n.fract() == 0.0 && *n >= 0.0)
        .and_then(|n| number_to_string(n).parse().ok())
        .unwrap_or(0)
}

/// A key version as a JS number (`JsValue::from(u64)` is a BigInt).
pub(super) fn version_out(v: u64) -> JsValue {
    #[expect(clippy::cast_precision_loss, reason = "key versions stay below 2^53")]
    JsValue::from(v as f64)
}

/// A `Contact` as TS's.
fn contact_out(c: Contact) -> Result<JsValue, JsValue> {
    let opt = |s: Option<String>| s.map_or(JsValue::NULL, JsValue::from);
    object(&[
        ("userId", c.user_id.into()),
        ("email", opt(c.email)),
        ("publicKey", c.public_key.into()),
        ("kemPublicKey", opt(c.kem_public_key)),
        ("verified", c.verified.into()),
        ("keyEpoch", c.key_epoch.into()),
    ])
}

/// `getContact(engine, userId)`
#[wasm_bindgen(js_name = "sharing__getContact")]
pub fn get_contact(engine: &SyncEngineJs, user_id: String) -> js_sys::Promise {
    run(engine, |e| async move {
        let c = sharing::get_contact(&e, &user_id).await.map_err(on(&e))?;
        c.map_or(Ok(JsValue::NULL), contact_out)
    })
}

/// `listContacts(engine)`: sorted by email with the host's `localeCompare`.
#[wasm_bindgen(js_name = "sharing__listContacts")]
pub fn list_contacts(engine: &SyncEngineJs) -> js_sys::Promise {
    run(engine, |e| async move {
        let collate = |a: &str, b: &str| {
            let n = js_sys::JsString::from(a).locale_compare(
                b,
                &js_sys::Array::new(),
                &js_sys::Object::new(),
            );
            n.cmp(&0)
        };
        let contacts = sharing::list_contacts(&e, collate).await.map_err(on(&e))?;
        let out = js_sys::Array::new();
        for c in contacts {
            out.push(&contact_out(c)?);
        }
        Ok(out.into())
    })
}

/// `checkKey(engine, user)`: `{ status, verified }`.
#[wasm_bindgen(js_name = "sharing__checkKey")]
pub fn check_key(engine: &SyncEngineJs, user: &JsValue) -> Result<js_sys::Promise, JsValue> {
    let user = user_in(user)?;
    Ok(run(engine, |e| async move {
        key_check_out(sharing::check_key(&e, &user).await.map_err(on(&e))?)
    }))
}

/// `peekKey(engine, user)`: `{ status, verified }`, as `checkKey` without taking a key.
#[wasm_bindgen(js_name = "sharing__peekKey")]
pub fn peek_key(engine: &SyncEngineJs, user: &JsValue) -> Result<js_sys::Promise, JsValue> {
    let user = user_in(user)?;
    Ok(run(engine, |e| async move {
        key_check_out(sharing::peek_key(&e, &user).await.map_err(on(&e))?)
    }))
}

/// `{ status, verified }` of a key check.
fn key_check_out(c: sharing::KeyCheck) -> Result<JsValue, JsValue> {
    let status = match c.status {
        KeyStatus::New => "new",
        KeyStatus::Known => "known",
        KeyStatus::Changed => "changed",
    };
    object(&[("status", status.into()), ("verified", c.verified.into())])
}

/// `trustContact(engine, user, verified)`
#[wasm_bindgen(js_name = "sharing__trustContact")]
pub fn trust_contact(
    engine: &SyncEngineJs,
    user: &JsValue,
    verified: bool,
) -> Result<js_sys::Promise, JsValue> {
    let user = user_in(user)?;
    Ok(run(engine, |e| async move {
        sharing::trust_contact(&e, &user, verified)
            .await
            .map_err(on(&e))?;
        Ok(JsValue::UNDEFINED)
    }))
}

/// `canSeal(user)`
#[wasm_bindgen(js_name = "sharing__canSeal")]
pub fn can_seal(user: &JsValue) -> Result<bool, JsValue> {
    Ok(sharing::can_seal(
        text(user, "publicKey")?.as_deref(),
        text(user, "kemPublicKey")?.as_deref(),
    ))
}

/// `profileKeySettled(engine, spaceId)`
#[wasm_bindgen(js_name = "sharing__profileKeySettled")]
pub fn profile_key_settled(engine: &SyncEngineJs, space_id: String) -> js_sys::Promise {
    run(engine, |e| async move {
        let settled = sharing::profile_key_settled(&e, &space_id)
            .await
            .map_err(on(&e))?;
        Ok(settled.into())
    })
}

/// `sealSpaceKey(engine, spaceId, recipient, extra = {})`
#[wasm_bindgen(js_name = "sharing__sealSpaceKey")]
pub fn seal_space_key(
    engine: &SyncEngineJs,
    space_id: String,
    recipient: &JsValue,
    extra: &JsValue,
) -> Result<js_sys::Promise, JsValue> {
    let recipient = user_in(recipient)?;
    let extra: Obj = if extra.is_undefined() {
        Obj::new()
    } else {
        match json_in(extra)? {
            Value::Object(o) => o,
            _ => Obj::new(),
        }
    };
    Ok(run(engine, |e| async move {
        let sealed = sharing::seal_space_key(&e, &space_id, &recipient, &extra)
            .await
            .map_err(on(&e))?;
        Ok(sealed.into())
    }))
}

/// `openSpaceKey(engine, { spaceId, sealed, from })`: the share message, as valibot gives it.
#[wasm_bindgen(js_name = "sharing__openSpaceKey")]
pub fn open_space_key(engine: &SyncEngineJs, share: &JsValue) -> Result<js_sys::Promise, JsValue> {
    let space_id = text(share, "spaceId")?.unwrap_or_default();
    let sealed = text(share, "sealed")?.unwrap_or_default();
    let from = text(&get(share, "from")?, "publicKey")?.unwrap_or_default();
    Ok(run(engine, |e| async move {
        let message = sharing::open_space_key(&e, &space_id, &sealed, &from)
            .await
            .map_err(on(&e))?;
        json_out(&Value::Object(message.json.clone()))
    }))
}

/// `storeSpaceKey(engine, { spaceId, version, key, keys? })`
#[wasm_bindgen(js_name = "sharing__storeSpaceKey")]
pub fn store_space_key(
    engine: &SyncEngineJs,
    message: &JsValue,
) -> Result<js_sys::Promise, JsValue> {
    let space_id = text(message, "spaceId")?.unwrap_or_default();
    let version = version_in(&get(message, "version")?);
    let key = text(message, "key")?.unwrap_or_default();
    let mut keys = Vec::new();
    let older = get(message, "keys")?;
    if older.is_object() {
        for k in js_sys::Array::from(&older).iter() {
            keys.push((
                version_in(&get(&k, "version")?),
                text(&k, "key")?.unwrap_or_default(),
            ));
        }
    }
    Ok(run(engine, |e| async move {
        sharing::store_space_key(&e, &space_id, version, &key, &keys)
            .await
            .map_err(on(&e))?;
        Ok(JsValue::UNDEFINED)
    }))
}

/// `storeProfileKey(engine, { spaceId, key })`
#[wasm_bindgen(js_name = "sharing__storeProfileKey")]
pub fn store_profile_key(
    engine: &SyncEngineJs,
    message: &JsValue,
) -> Result<js_sys::Promise, JsValue> {
    let space_id = text(message, "spaceId")?.unwrap_or_default();
    let key = text(message, "key")?.unwrap_or_default();
    Ok(run(engine, |e| async move {
        sharing::store_profile_key(&e, &space_id, &key)
            .await
            .map_err(on(&e))?;
        Ok(JsValue::UNDEFINED)
    }))
}

/// `rotateSpaceKey(engine, spaceId)`: the new version.
#[wasm_bindgen(js_name = "sharing__rotateSpaceKey")]
pub fn rotate_space_key(engine: &SyncEngineJs, space_id: String) -> js_sys::Promise {
    run(engine, |e| async move {
        let v = sharing::rotate_space_key(&e, &space_id, None)
            .await
            .map_err(on(&e))?;
        Ok(version_out(v))
    })
}

/// `setPlacement(engine, listId, parent)`
#[wasm_bindgen(js_name = "sharing__setPlacement")]
pub fn set_placement(engine: &SyncEngineJs, list_id: String, parent: &JsValue) -> js_sys::Promise {
    let parent = parent.as_string();
    run(engine, |e| async move {
        sharing::set_placement(&e, &list_id, parent.as_deref())
            .await
            .map_err(on(&e))?;
        Ok(JsValue::UNDEFINED)
    })
}

/// `ensureProfile(engine, spaceId)`
#[wasm_bindgen(js_name = "sharing__ensureProfile")]
pub fn ensure_profile(engine: &SyncEngineJs, space_id: String) -> js_sys::Promise {
    run(engine, |e| async move {
        sharing::ensure_profile(&e, &space_id)
            .await
            .map_err(on(&e))?;
        Ok(JsValue::UNDEFINED)
    })
}

/// `updateProfile(engine, spaceId, changes)`: an undefined value removes the field.
#[wasm_bindgen(js_name = "sharing__updateProfile")]
pub fn update_profile(
    engine: &SyncEngineJs,
    space_id: String,
    changes: &JsValue,
) -> Result<js_sys::Promise, JsValue> {
    let mut values = Vec::new();
    for entry in js_sys::Object::entries(changes.unchecked_ref()).iter() {
        let pair = js_sys::Array::from(&entry);
        let value = pair.get(1);
        values.push((
            pair.get(0).as_string().unwrap_or_default(),
            if value.is_undefined() {
                None
            } else {
                Some(json_in(&value)?)
            },
        ));
    }
    Ok(run(engine, |e| async move {
        sharing::update_profile(&e, &space_id, &values)
            .await
            .map_err(on(&e))?;
        Ok(JsValue::UNDEFINED)
    }))
}

/// `setContactProfile(engine, userId, spaceId)`
#[wasm_bindgen(js_name = "sharing__setContactProfile")]
pub fn set_contact_profile(
    engine: &SyncEngineJs,
    user_id: String,
    space_id: String,
) -> js_sys::Promise {
    run(engine, |e| async move {
        sharing::set_contact_profile(&e, &user_id, &space_id)
            .await
            .map_err(on(&e))?;
        Ok(JsValue::UNDEFINED)
    })
}
