//! `legacy-labels.ts`, on `ensydo-kernel`'s `legacy_labels`: todo's labels, for what was sealed
//! or derived with them.

use ensydo_kernel::keys::{KeyError, LOGIN_KDF};
use ensydo_kernel::legacy_labels::{self as l, legacy_record_ids, old_keyed_record_ids};
use ensydo_types::keys::{KdfParams, LoginParams, LoginSlot, PasskeySlot};
use wasm_bindgen::prelude::*;

use crate::convert::{bytes, from_js, int, key_error, object, settled, to_js};

fn login_keys(keys: &ensydo_kernel::keys::LoginKeyPair) -> Result<JsValue, JsValue> {
    object(&[
        ("authKey", keys.auth_key.clone().into()),
        ("wrapKey", bytes(keys.wrap_key.as_slice())),
    ])
}

fn id(made: Result<String, KeyError>) -> js_sys::Promise {
    settled(made.map(JsValue::from).map_err(key_error))
}

/// `deriveOldLoginKeys`
#[wasm_bindgen(js_name = "legacy_labels__deriveOldLoginKeys")]
pub fn derive_old_login_keys(email: &str, password: &str, kdf: JsValue) -> js_sys::Promise {
    settled((|| {
        let kdf: KdfParams = if kdf.is_undefined() {
            LOGIN_KDF
        } else {
            from_js(kdf)?
        };
        login_keys(&l::derive_old_login_keys(email, password, &kdf).map_err(key_error)?)
    })())
}

/// `deriveAllLoginKeys`: `{ authKey, wrapKey, kdf, old? }`.
#[wasm_bindgen(js_name = "legacy_labels__deriveAllLoginKeys")]
pub fn derive_all_login_keys(email: &str, password: &str, params: JsValue) -> js_sys::Promise {
    settled((|| {
        let params: LoginParams = from_js(params)?;
        let all = l::derive_all_login_keys(email, password, &params).map_err(key_error)?;
        let mut entries = vec![
            ("authKey", JsValue::from(all.now.auth_key.clone())),
            ("wrapKey", bytes(all.now.wrap_key.as_slice())),
            ("kdf", to_js(&all.kdf)?),
        ];
        if let Some(old) = &all.old {
            entries.push(("old", login_keys(old)?));
        }
        object(&entries)
    })())
}

/// `loginSlotParams`
#[wasm_bindgen(js_name = "legacy_labels__loginSlotParams")]
pub fn login_slot_params(slot: JsValue) -> Result<JsValue, JsValue> {
    let slot: LoginSlot = from_js(slot)?;
    to_js(&l::login_slot_params(&slot))
}

/// `openOldPasskeySlot`
#[wasm_bindgen(js_name = "legacy_labels__openOldPasskeySlot")]
pub fn open_old_passkey_slot(
    slot: JsValue,
    prf_output: &[u8],
    credential_id: &str,
) -> js_sys::Promise {
    settled((|| {
        let slot: PasskeySlot = from_js(slot)?;
        let mk = l::open_old_passkey_slot(&slot, prf_output, credential_id).map_err(key_error)?;
        Ok(bytes(&mk))
    })())
}

/// `deriveOldReminderKey`
#[wasm_bindgen(js_name = "legacy_labels__deriveOldReminderKey")]
pub fn derive_old_reminder_key(master_key: &[u8]) -> js_sys::Promise {
    settled(
        l::derive_old_reminder_key(master_key)
            .map(|k| bytes(k.as_slice()))
            .map_err(key_error),
    )
}

/// `oldReminderToken(s, key, itemId, at)`: libsodium (`s`) isn't needed here.
#[wasm_bindgen(js_name = "legacy_labels__oldReminderToken")]
pub fn old_reminder_token(
    _sodium: &JsValue,
    key: &[u8],
    item_id: &str,
    at: f64,
) -> Result<String, JsValue> {
    l::old_reminder_token(key, item_id, int(at)?).map_err(key_error)
}

/// `deriveOldIdKey`
#[wasm_bindgen(js_name = "legacy_labels__deriveOldIdKey")]
pub fn derive_old_id_key(master_key: &[u8]) -> js_sys::Promise {
    settled(
        l::derive_old_id_key(master_key)
            .map(|k| bytes(k.as_slice()))
            .map_err(key_error),
    )
}

/// `oldKeyedRecordIds.seen`
#[wasm_bindgen(js_name = "legacy_labels__oldKeyedRecordIds_seen")]
pub fn old_keyed_seen(old_id_key: &[u8], space_id: &str, epoch: &JsValue) -> js_sys::Promise {
    id(old_keyed_record_ids::seen(
        old_id_key,
        space_id,
        epoch.as_string().as_deref(),
    ))
}

/// `oldKeyedRecordIds.looked`
#[wasm_bindgen(js_name = "legacy_labels__oldKeyedRecordIds_looked")]
pub fn old_keyed_looked(old_id_key: &[u8], space_id: &str, epoch: &JsValue) -> js_sys::Promise {
    id(old_keyed_record_ids::looked(
        old_id_key,
        space_id,
        epoch.as_string().as_deref(),
    ))
}

/// `oldKeyedRecordIds.member`
#[wasm_bindgen(js_name = "legacy_labels__oldKeyedRecordIds_member")]
pub fn old_keyed_member(list_id_key: &[u8], user_id: &str) -> js_sys::Promise {
    id(old_keyed_record_ids::member(list_id_key, user_id))
}

/// `oldKeyedRecordIds.foldedArea`
#[wasm_bindgen(js_name = "legacy_labels__oldKeyedRecordIds_foldedArea")]
pub fn old_keyed_folded_area(old_id_key: &[u8], list_id: &str) -> js_sys::Promise {
    id(old_keyed_record_ids::folded_area(old_id_key, list_id))
}

/// `oldPersonalAreaIds`
#[wasm_bindgen(js_name = "legacy_labels__oldPersonalAreaIds")]
pub fn old_personal_area_ids(old_id_key: &[u8], personal_space: &str) -> js_sys::Promise {
    settled(
        l::old_personal_area_ids(old_id_key, personal_space)
            .map_err(key_error)
            .and_then(|ids| to_js(&ids)),
    )
}

/// `oldDerivedIds.moved`
#[wasm_bindgen(js_name = "legacy_labels__oldDerivedIds_moved")]
pub fn old_derived_moved(record_id: &str, under_id: &str) -> js_sys::Promise {
    id(l::old_moved_id(record_id, under_id))
}

/// `oldDerivedIds.occurrence`
#[wasm_bindgen(js_name = "legacy_labels__oldDerivedIds_occurrence")]
pub fn old_derived_occurrence(item_id: &str, date: &str, due_time: &str) -> js_sys::Promise {
    id(l::old_occurrence_id(item_id, date, due_time))
}

/// `legacyRecordIds.seen`
#[wasm_bindgen(js_name = "legacy_labels__legacyRecordIds_seen")]
pub fn legacy_seen(personal_space: &str, space_id: &str, epoch: &JsValue) -> js_sys::Promise {
    id(legacy_record_ids::seen(
        personal_space,
        space_id,
        epoch.as_string().as_deref(),
    ))
}

/// `legacyRecordIds.looked`
#[wasm_bindgen(js_name = "legacy_labels__legacyRecordIds_looked")]
pub fn legacy_looked(personal_space: &str, space_id: &str, epoch: &JsValue) -> js_sys::Promise {
    id(legacy_record_ids::looked(
        personal_space,
        space_id,
        epoch.as_string().as_deref(),
    ))
}

/// `legacyRecordIds.member`
#[wasm_bindgen(js_name = "legacy_labels__legacyRecordIds_member")]
pub fn legacy_member(list_id: &str, user_id: &str) -> js_sys::Promise {
    id(legacy_record_ids::member(list_id, user_id))
}
