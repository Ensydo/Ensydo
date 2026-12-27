//! `keys.ts`, on `ensydo-kernel`'s `keys`, and the post-quantum parts it forwards to `pq.ts` on
//! `ensydo-kernel`'s `pq` (device links, `sealForUser`/`openFromUser`, `deriveKemIdentity`). Not
//! bound: `loginKeysWith` (any labels; the kernel knows its two sets) and `reminderTokenWith`
//! (takes libsodium).

use ensydo_kernel::keys::{self as k, KeyError, SealedKey, record_ids};
use ensydo_kernel::pq;
use ensydo_types::keys::{KdfParams, KeyBlob, LoginSlot, PasskeySlot, RecoverySlot, UnlockSlot};
use wasm_bindgen::prelude::*;
use zeroize::Zeroizing;

use crate::convert::{
    bytes, from_js, get, int, key_error, object, opt_bytes, plain, promise, resolve, settled,
    to_js, uint, vali_error,
};
use crate::host::HostRandom;

/// An `IdKeySource`: the key itself, or an object whose `idKey()` resolves to it.
pub(crate) async fn id_key(source: JsValue) -> Result<Vec<u8>, JsValue> {
    if source.is_instance_of::<js_sys::Uint8Array>() {
        return Ok(js_sys::Uint8Array::new(&source).to_vec());
    }
    let key = resolve(crate::convert::call(&source, "idKey", &[])?).await?;
    opt_bytes(&key).ok_or_else(|| plain("idKey() gave no key"))
}

/// The KDF parameters given, or `DEFAULT_KDF`.
fn kdf_or_default(params: JsValue) -> Result<KdfParams, JsValue> {
    if params.is_undefined() {
        Ok(k::DEFAULT_KDF)
    } else {
        from_js(params)
    }
}

/// `DEFAULT_KDF`-free `{ authKey, wrapKey }`.
fn login_keys(keys: &k::LoginKeyPair) -> Result<JsValue, JsValue> {
    object(&[
        ("authKey", keys.auth_key.clone().into()),
        ("wrapKey", bytes(keys.wrap_key.as_slice())),
    ])
}

/// `generateKey`
#[wasm_bindgen(js_name = "keys__generateKey")]
pub fn generate_key() -> js_sys::Promise {
    settled(Ok(bytes(k::generate_key(&mut HostRandom).as_slice())))
}

/// `deriveKek`
#[wasm_bindgen(js_name = "keys__deriveKek")]
pub fn derive_kek(passphrase: &str, salt: &[u8], params: JsValue) -> js_sys::Promise {
    settled((|| {
        let params: KdfParams = from_js(params)?;
        let kek = k::derive_kek(passphrase, salt, &params).map_err(key_error)?;
        Ok(bytes(kek.as_slice()))
    })())
}

/// `seal`
#[wasm_bindgen(js_name = "keys__seal")]
pub fn seal(key: &[u8], plaintext: &[u8], aad: &[u8]) -> js_sys::Promise {
    settled(
        k::seal(&mut HostRandom, key, plaintext, aad)
            .map_err(key_error)
            .and_then(|s| to_js(&s)),
    )
}

/// `open`: `undefined` when it doesn't open.
#[wasm_bindgen(js_name = "keys__open")]
pub fn open(key: &[u8], sealed: &JsValue, aad: &[u8]) -> js_sys::Promise {
    settled((|| {
        let nonce = get(sealed, "nonce")?.as_string().unwrap_or_default();
        let ciphertext = get(sealed, "ciphertext")?.as_string().unwrap_or_default();
        Ok(k::open(key, &nonce, &ciphertext, aad).map_or(JsValue::UNDEFINED, |b| bytes(&b)))
    })())
}

/// `wrapMasterKey`
#[wasm_bindgen(js_name = "keys__wrapMasterKey")]
pub fn wrap_master_key(master_key: &[u8], passphrase: &str, params: JsValue) -> js_sys::Promise {
    settled((|| {
        let params = kdf_or_default(params)?;
        let slot = k::wrap_master_key(&mut HostRandom, master_key, passphrase, params)
            .map_err(key_error)?;
        to_js(&slot)
    })())
}

/// `kdfFallbacks`
#[wasm_bindgen(js_name = "keys__kdfFallbacks")]
pub fn kdf_fallbacks(target: JsValue) -> Result<JsValue, JsValue> {
    to_js(&k::kdf_fallbacks(kdf_or_default(target)?))
}

/// `strongEnough`
#[wasm_bindgen(js_name = "keys__strongEnough")]
pub fn strong_enough(kdf: JsValue, target: JsValue) -> Result<bool, JsValue> {
    Ok(k::strong_enough(&from_js(kdf)?, &kdf_or_default(target)?))
}

/// `oldSlot`: whether `labels` isn't 2.
#[wasm_bindgen(js_name = "keys__oldSlot")]
pub fn old_slot(slot: &JsValue) -> Result<bool, JsValue> {
    let labels = get(slot, "labels")?.as_f64();
    let two = labels == Some(2.0);
    Ok(k::old_slot(two.then_some(ensydo_types::js::Num)))
}

/// `sameKdf`
#[wasm_bindgen(js_name = "keys__sameKdf")]
pub fn same_kdf(a: JsValue, b: JsValue) -> Result<bool, JsValue> {
    Ok(k::same_kdf(&from_js(a)?, &from_js(b)?))
}

/// `acceptableLoginKdf`
#[wasm_bindgen(js_name = "keys__acceptableLoginKdf")]
pub fn acceptable_login_kdf(kdf: JsValue) -> Result<bool, JsValue> {
    Ok(k::acceptable_login_kdf(&from_js(kdf)?))
}

/// `checkedLoginParams`: `null` for anything that isn't acceptable login parameters.
#[wasm_bindgen(js_name = "keys__checkedLoginParams")]
pub fn checked_login_params(answer: &JsValue) -> Result<JsValue, JsValue> {
    let answer = crate::convert::json_in(answer).unwrap_or(serde_json::Value::Null);
    match k::checked_login_params(&answer) {
        Some(params) => to_js(&params),
        None => Ok(JsValue::NULL),
    }
}

/// `loginSlotKdf`
#[wasm_bindgen(js_name = "keys__loginSlotKdf")]
pub fn login_slot_kdf(slot: JsValue) -> Result<JsValue, JsValue> {
    let slot: LoginSlot = from_js(slot)?;
    to_js(&k::login_slot_kdf(&slot))
}

/// `deriveLoginKeys`
#[wasm_bindgen(js_name = "keys__deriveLoginKeys")]
pub fn derive_login_keys(email: &str, password: &str, kdf: JsValue) -> js_sys::Promise {
    settled((|| {
        let kdf: KdfParams = from_js(kdf)?;
        login_keys(&k::derive_login_keys(email, password, &kdf).map_err(key_error)?)
    })())
}

/// `newLoginKeys`
#[wasm_bindgen(js_name = "keys__newLoginKeys")]
pub fn new_login_keys(email: &str, password: &str, target: JsValue) -> js_sys::Promise {
    settled((|| {
        let target = kdf_or_default(target)?;
        let (keys, kdf) = k::new_login_keys(email, password, target).map_err(key_error)?;
        object(&[
            ("authKey", keys.auth_key.clone().into()),
            ("wrapKey", bytes(keys.wrap_key.as_slice())),
            ("kdf", to_js(&kdf)?),
        ])
    })())
}

/// `wrapWithLoginKey`
#[wasm_bindgen(js_name = "keys__wrapWithLoginKey")]
pub fn wrap_with_login_key(master_key: &[u8], wrap_key: &[u8], kdf: JsValue) -> js_sys::Promise {
    settled((|| {
        let kdf: KdfParams = from_js(kdf)?;
        let slot = k::wrap_with_login_key(&mut HostRandom, master_key, wrap_key, &kdf)
            .map_err(key_error)?;
        to_js(&slot)
    })())
}

/// `v.parse(KeyBlobSchema, blob)`: a blob that isn't one, or whose slot's Argon2 parameters are
/// outside the schema's bounds, throws valibot's `ValiError` before Argon2 runs.
fn parse_key_blob(value: JsValue) -> Result<KeyBlob, JsValue> {
    let blob: KeyBlob = from_js(value).map_err(|_| vali_error("Invalid key blob"))?;
    let kdf = match &blob.passphrase {
        UnlockSlot::Passphrase(slot) => Some(&slot.kdf),
        UnlockSlot::Login(slot) => slot.kdf.as_ref(),
    };
    if kdf.is_some_and(|kdf| !k::kdf_in_schema(kdf)) {
        return Err(vali_error("Invalid key derivation parameters"));
    }
    Ok(blob)
}

/// `unwrapWithLoginKey`
#[wasm_bindgen(js_name = "keys__unwrapWithLoginKey")]
pub fn unwrap_with_login_key(
    blob: JsValue,
    wrap_key: &[u8],
    old_wrap_key: &JsValue,
) -> js_sys::Promise {
    settled((|| {
        let blob = parse_key_blob(blob)?;
        let old = opt_bytes(old_wrap_key);
        let mk = k::unwrap_with_login_key(&blob, wrap_key, old.as_deref()).map_err(key_error)?;
        Ok(bytes(&mk))
    })())
}

/// `usesLoginKey`: whether the blob's first slot is a login slot.
#[wasm_bindgen(js_name = "keys__usesLoginKey")]
pub fn uses_login_key(blob: &JsValue) -> Result<bool, JsValue> {
    // TS: `'login' in blob.passphrase`, whatever the rest of the blob holds.
    let slot = get(blob, "passphrase")?;
    Ok(slot.is_object() && js_sys::Reflect::has(&slot, &"login".into())?)
}

/// `unwrapMasterKey`
#[wasm_bindgen(js_name = "keys__unwrapMasterKey")]
pub fn unwrap_master_key(blob: JsValue, passphrase: &str) -> js_sys::Promise {
    settled((|| {
        let blob = parse_key_blob(blob)?;
        let mk = k::unwrap_master_key(&mut HostRandom, &blob, passphrase).map_err(key_error)?;
        Ok(bytes(&mk))
    })())
}

/// `openPassphraseSlot`
#[wasm_bindgen(js_name = "keys__openPassphraseSlot")]
pub fn open_passphrase_slot(blob: JsValue, passphrase: &str) -> js_sys::Promise {
    settled((|| {
        let blob = parse_key_blob(blob)?;
        let (mk, relabeled) =
            k::open_passphrase_slot(&mut HostRandom, &blob, passphrase).map_err(key_error)?;
        let relabeled = match relabeled {
            Some(slot) => to_js(&slot)?,
            None => JsValue::NULL,
        };
        object(&[("masterKey", bytes(&mk)), ("relabeled", relabeled)])
    })())
}

/// `generateRecoveryKey`
#[wasm_bindgen(js_name = "keys__generateRecoveryKey")]
pub fn generate_recovery_key() -> js_sys::Promise {
    settled(
        k::generate_recovery_key(&mut HostRandom)
            .map(JsValue::from)
            .map_err(key_error),
    )
}

/// `parseRecoveryKey`
#[wasm_bindgen(js_name = "keys__parseRecoveryKey")]
pub fn parse_recovery_key(input: &str) -> Result<js_sys::Uint8Array, JsValue> {
    let key = k::parse_recovery_key(input).map_err(key_error)?;
    Ok(js_sys::Uint8Array::from(key.as_slice()))
}

/// `sameRecoveryKey`
#[wasm_bindgen(js_name = "keys__sameRecoveryKey")]
pub fn same_recovery_key(a: &str, b: &str) -> bool {
    k::same_recovery_key(a, b)
}

/// `recoveryWrappingKey`
#[wasm_bindgen(js_name = "keys__recoveryWrappingKey")]
pub fn recovery_wrapping_key(recovery_key: &str, label: Option<String>) -> js_sys::Promise {
    let label = label.unwrap_or_else(|| k::RECOVERY_LABEL.to_owned());
    settled(
        k::recovery_wrapping_key(recovery_key, &label)
            .map(|key| bytes(key.as_slice()))
            .map_err(key_error),
    )
}

/// `wrapWithRecoveryKey`
#[wasm_bindgen(js_name = "keys__wrapWithRecoveryKey")]
pub fn wrap_with_recovery_key(master_key: &[u8], recovery_key: &str) -> js_sys::Promise {
    settled(
        k::wrap_with_recovery_key(&mut HostRandom, master_key, recovery_key)
            .map_err(key_error)
            .and_then(|slot| to_js(&slot)),
    )
}

/// `unwrapWithRecoveryKey`
#[wasm_bindgen(js_name = "keys__unwrapWithRecoveryKey")]
pub fn unwrap_with_recovery_key(blob: JsValue, recovery_key: &str) -> js_sys::Promise {
    settled((|| {
        let blob: KeyBlob = from_js(blob)?;
        let mk = k::unwrap_with_recovery_key(&blob, recovery_key).map_err(key_error)?;
        Ok(bytes(&mk))
    })())
}

/// `unwrapRecoverySlot`
#[wasm_bindgen(js_name = "keys__unwrapRecoverySlot")]
pub fn unwrap_recovery_slot(slot: JsValue, recovery_key: &str) -> js_sys::Promise {
    settled((|| {
        let slot: RecoverySlot = from_js(slot)?;
        let mk = k::unwrap_recovery_slot(&slot, recovery_key).map_err(key_error)?;
        Ok(bytes(&mk))
    })())
}

/// `passkeyWrappingKey`
#[wasm_bindgen(js_name = "keys__passkeyWrappingKey")]
pub fn passkey_wrapping_key(prf_output: &[u8], context: Option<String>) -> js_sys::Promise {
    let context = context.unwrap_or_else(|| "ensypkey".to_owned());
    settled(
        k::passkey_wrapping_key(prf_output, &context)
            .map(|key| bytes(key.as_slice()))
            .map_err(key_error),
    )
}

/// `wrapWithPasskey`
#[wasm_bindgen(js_name = "keys__wrapWithPasskey")]
pub fn wrap_with_passkey(
    master_key: &[u8],
    prf_output: &[u8],
    credential_id: &str,
) -> js_sys::Promise {
    settled(
        k::wrap_with_passkey(&mut HostRandom, master_key, prf_output, credential_id)
            .map_err(key_error)
            .and_then(|slot| to_js(&slot)),
    )
}

/// `unwrapWithPasskey`
#[wasm_bindgen(js_name = "keys__unwrapWithPasskey")]
pub fn unwrap_with_passkey(
    slot: JsValue,
    prf_output: &[u8],
    credential_id: &str,
    old_prf_output: &JsValue,
) -> js_sys::Promise {
    settled((|| {
        let slot: PasskeySlot = from_js(slot)?;
        let old = opt_bytes(old_prf_output);
        let mk = k::unwrap_with_passkey(&slot, prf_output, credential_id, old.as_deref())
            .map_err(key_error)?;
        Ok(bytes(&mk))
    })())
}

/// `newAgentPairing`
#[wasm_bindgen(js_name = "keys__newAgentPairing")]
pub fn new_agent_pairing(payload: JsValue) -> js_sys::Promise {
    settled((|| {
        let payload: k::AgentPairingPayload = from_js(payload)?;
        let p = k::new_agent_pairing(&mut HostRandom, &payload).map_err(key_error)?;
        object(&[
            ("code", p.code.into()),
            ("auth", p.auth.into()),
            ("sealed", to_js(&p.sealed)?),
        ])
    })())
}

/// `agentPairingAuth`
#[wasm_bindgen(js_name = "keys__agentPairingAuth")]
pub fn agent_pairing_auth(code: &str) -> js_sys::Promise {
    settled(
        k::agent_pairing_auth(code)
            .map(JsValue::from)
            .map_err(key_error),
    )
}

/// `openAgentPairing`
#[wasm_bindgen(js_name = "keys__openAgentPairing")]
pub fn open_agent_pairing(code: &str, agent_id: &str, sealed: JsValue) -> js_sys::Promise {
    settled((|| {
        let sealed: SealedKey = from_js(sealed)?;
        let payload = k::open_agent_pairing(code, agent_id, &sealed).map_err(key_error)?;
        to_js(&payload)
    })())
}

/// `newAgentKey`
#[wasm_bindgen(js_name = "keys__newAgentKey")]
pub fn new_agent_key(payload: JsValue, name: &str) -> js_sys::Promise {
    settled((|| {
        let payload: k::AgentPairingPayload = from_js(payload)?;
        let key = k::new_agent_key(&mut HostRandom, &payload, name).map_err(key_error)?;
        object(&[
            ("agentKey", key.agent_key.into()),
            ("id", key.id.into()),
            ("auth", key.auth.into()),
            ("sealed", to_js(&key.sealed)?),
            ("name", to_js(&key.name)?),
        ])
    })())
}

/// `agentKeyAuth`
#[wasm_bindgen(js_name = "keys__agentKeyAuth")]
pub fn agent_key_auth(agent_key: &str) -> js_sys::Promise {
    settled(
        k::agent_key_auth(agent_key)
            .map(JsValue::from)
            .map_err(key_error),
    )
}

/// `openAgentKey`
#[wasm_bindgen(js_name = "keys__openAgentKey")]
pub fn open_agent_key(
    agent_key: &str,
    agent_id: &str,
    key_id: &str,
    sealed: JsValue,
) -> js_sys::Promise {
    settled((|| {
        let sealed: SealedKey = from_js(sealed)?;
        let payload = k::open_agent_key(agent_key, agent_id, key_id, &sealed).map_err(key_error)?;
        to_js(&payload)
    })())
}

/// `newApiKey`
#[wasm_bindgen(js_name = "keys__newApiKey")]
pub fn new_api_key(user_id: &str, master_key: &[u8], name: &str) -> js_sys::Promise {
    settled((|| {
        let key = k::new_api_key(&mut HostRandom, user_id, master_key, name).map_err(key_error)?;
        object(&[
            ("apiKey", key.api_key.into()),
            ("id", key.id.into()),
            ("auth", key.auth.into()),
            ("sealed", to_js(&key.sealed)?),
            ("name", to_js(&key.name)?),
        ])
    })())
}

/// `apiKeyAuth`
#[wasm_bindgen(js_name = "keys__apiKeyAuth")]
pub fn api_key_auth(api_key: &str) -> js_sys::Promise {
    settled(
        k::api_key_auth(api_key)
            .map(JsValue::from)
            .map_err(key_error),
    )
}

/// `openApiKey`
#[wasm_bindgen(js_name = "keys__openApiKey")]
pub fn open_api_key(
    api_key: &str,
    user_id: &str,
    key_id: &str,
    sealed: JsValue,
) -> js_sys::Promise {
    settled((|| {
        let sealed: SealedKey = from_js(sealed)?;
        let mk = k::open_api_key(api_key, user_id, key_id, &sealed).map_err(key_error)?;
        Ok(bytes(&mk))
    })())
}

/// `sealApiKeyName`
#[wasm_bindgen(js_name = "keys__sealApiKeyName")]
pub fn seal_api_key_name(master_key: &[u8], key_id: &str, name: &str) -> js_sys::Promise {
    settled(
        k::seal_api_key_name(&mut HostRandom, master_key, key_id, name)
            .map_err(key_error)
            .and_then(|s| to_js(&s)),
    )
}

/// `openApiKeyName`: `null` when it doesn't open.
#[wasm_bindgen(js_name = "keys__openApiKeyName")]
pub fn open_api_key_name(master_key: &[u8], key_id: &str, sealed: JsValue) -> js_sys::Promise {
    settled((|| {
        let sealed: SealedKey = from_js(sealed)?;
        Ok(k::open_api_key_name(master_key, key_id, &sealed).map_or(JsValue::NULL, JsValue::from))
    })())
}

/// `sealKey`
#[wasm_bindgen(js_name = "keys__sealKey")]
pub fn seal_key(wrapping_key: &[u8], key: &[u8], context: &str) -> js_sys::Promise {
    settled(
        k::seal_key(&mut HostRandom, wrapping_key, key, context)
            .map_err(key_error)
            .and_then(|s| to_js(&s)),
    )
}

/// `openKey`: `undefined` when it doesn't open.
#[wasm_bindgen(js_name = "keys__openKey")]
pub fn open_key(wrapping_key: &[u8], sealed: JsValue, context: &str) -> js_sys::Promise {
    settled((|| {
        let sealed: SealedKey = from_js(sealed)?;
        Ok(k::open_key(wrapping_key, &sealed, context).map_or(JsValue::UNDEFINED, |b| bytes(&b)))
    })())
}

/// `openKeyLabelled`: `{ key, old }`, `undefined` when it doesn't open.
#[wasm_bindgen(js_name = "keys__openKeyLabelled")]
pub fn open_key_labelled(wrapping_key: &[u8], sealed: JsValue, context: &str) -> js_sys::Promise {
    settled((|| {
        let sealed: SealedKey = from_js(sealed)?;
        match k::open_key_labelled(wrapping_key, &sealed, context) {
            Some((key, old)) => object(&[("key", bytes(&key)), ("old", old.into())]),
            None => Ok(JsValue::UNDEFINED),
        }
    })())
}

/// A record ID from an `IdKeySource` (`personalId`): the key resolved first.
macro_rules! personal_ids {
    ($($js:literal $name:ident ($($arg:ident: $ty:ty),*) => $make:expr;)*) => {$(
        #[doc = concat!("`", $js, "`")]
        #[wasm_bindgen(js_name = $js)]
        pub fn $name(key: JsValue, $($arg: $ty),*) -> js_sys::Promise {
            promise(async move {
                let key = id_key(key).await?;
                let make: &dyn Fn(&[u8]) -> Result<String, k::KeyError> = &$make;
                Ok(make(&key).map_err(key_error)?.into())
            })
        }
    )*};
}

personal_ids! {
    "keys__agentRecordId" agent_record_id(agent_id: String) =>
        |key| record_ids::agent(key, &agent_id);
    "keys__profileKeyRecordId" profile_key_record_id(space_id: String) =>
        |key| record_ids::profile_key(key, &space_id);
    "keys__settingsRecordId" settings_record_id() => record_ids::settings;
    "keys__contactRecordId" contact_record_id(user_id: String) =>
        |key| record_ids::contact(key, &user_id);
    "keys__readRecordId" read_record_id(item_id: String) => |key| record_ids::read(key, &item_id);
    "keys__followRecordId" follow_record_id(item_id: String) =>
        |key| record_ids::follow(key, &item_id);
    "keys__notifyRecordId" notify_record_id(list_id: String) =>
        |key| record_ids::notify(key, &list_id);
    "keys__listLayoutRecordId" list_layout_record_id(list_id: String) =>
        |key| record_ids::list_layout(key, &list_id);
    "keys__seenRecordId" seen_record_id(space_id: String, epoch: Option<String>) =>
        |key| record_ids::seen(key, &space_id, epoch.as_deref());
    "keys__lookedRecordId" looked_record_id(space_id: String, epoch: Option<String>) =>
        |key| record_ids::looked(key, &space_id, epoch.as_deref());
    "keys__reminderSeenRecordId" reminder_seen_record_id(item_id: String) =>
        |key| record_ids::reminder_seen(key, &item_id);
    "keys__deviceRecordId" device_record_id(device_id: String) =>
        |key| record_ids::device(key, &device_id);
    "keys__habitPrefsRecordId" habit_prefs_record_id(habit_id: String) =>
        |key| record_ids::habit_prefs(key, &habit_id);
    "keys__ownerRecordId" owner_record_id(list_id: String) =>
        |key| record_ids::owner(key, &list_id);
    "keys__invitedRecordId" invited_record_id(list_id: String, email: String) =>
        |key| record_ids::invited(key, &list_id, &email);
    "keys__expectedRecordId" expected_record_id(list_id: String, from: String) =>
        |key| record_ids::expected(key, &list_id, &from);
    "keys__viewLinkRecordId" view_link_record_id(list_id: String) =>
        |key| record_ids::view_link(key, &list_id);
    "keys__foldedAreaId" folded_area_id(list_id: String) =>
        |key| record_ids::folded_area(key, &list_id);
    "keys__personalAreaId" personal_area_id(personal_space: String) =>
        |key| record_ids::personal_area(key, &personal_space);
    "keys__placementRecordId" placement_record_id(list_id: String) =>
        |key| record_ids::placement(key, &list_id);
}

/// `keyRecordId`
#[wasm_bindgen(js_name = "keys__keyRecordId")]
pub fn key_record_id(key: JsValue, space_id: String, version: f64) -> js_sys::Promise {
    promise(async move {
        let key = id_key(key).await?;
        let version = uint(version)?;
        Ok(record_ids::key(&key, &space_id, version)
            .map_err(key_error)?
            .into())
    })
}

/// `habitLogRecordId`: keyed with the list's ID key (or the user's, for the personal space).
#[wasm_bindgen(js_name = "keys__habitLogRecordId")]
pub fn habit_log_record_id(
    key: JsValue,
    habit_id: String,
    user_id: String,
    year: f64,
) -> js_sys::Promise {
    promise(async move {
        let key = id_key(key).await?;
        let year = int(year)?;
        Ok(record_ids::habit_log(&key, &habit_id, &user_id, year)
            .map_err(key_error)?
            .into())
    })
}

/// `memberRecordId`
#[wasm_bindgen(js_name = "keys__memberRecordId")]
pub fn member_record_id(list_id_key: &[u8], user_id: &str) -> js_sys::Promise {
    settled(
        record_ids::member(list_id_key, user_id)
            .map(JsValue::from)
            .map_err(key_error),
    )
}

/// `movedRecordId`
#[wasm_bindgen(js_name = "keys__movedRecordId")]
pub fn moved_record_id(record_id: &str, under_id: &str) -> js_sys::Promise {
    settled(
        k::moved_record_id(record_id, under_id)
            .map(JsValue::from)
            .map_err(key_error),
    )
}

/// `occurrenceRecordId`
#[wasm_bindgen(js_name = "keys__occurrenceRecordId")]
pub fn occurrence_record_id(item_id: &str, date: &str, due_time: &str) -> js_sys::Promise {
    settled(
        k::occurrence_record_id(item_id, date, due_time)
            .map(JsValue::from)
            .map_err(key_error),
    )
}

/// `deriveIdentity`: `{ publicKey, secretKey }`.
#[wasm_bindgen(js_name = "keys__deriveIdentity")]
pub fn derive_identity(master_key: &[u8]) -> js_sys::Promise {
    settled((|| {
        let id = k::derive_identity(master_key).map_err(key_error)?;
        object(&[
            ("publicKey", id.public_key.clone().into()),
            ("secretKey", bytes(id.secret_key.as_slice())),
        ])
    })())
}

/// `deriveReminderKey`
#[wasm_bindgen(js_name = "keys__deriveReminderKey")]
pub fn derive_reminder_key(master_key: &[u8]) -> js_sys::Promise {
    settled(
        k::derive_reminder_key(master_key)
            .map(|key| bytes(key.as_slice()))
            .map_err(key_error),
    )
}

/// A reminder's time as TS reads it: a number as it is, a string through `Date.parse`.
pub(crate) fn fire_at(at: &JsValue) -> Result<i64, JsValue> {
    let ms = match at.as_f64() {
        Some(ms) => ms,
        None => js_sys::Date::parse(&at.as_string().unwrap_or_default()),
    };
    int(ms)
}

/// `reminderToken`
#[wasm_bindgen(js_name = "keys__reminderToken")]
pub fn reminder_token(key: &[u8], item_id: &str, fire_at_ms: &JsValue) -> js_sys::Promise {
    settled((|| {
        let at = fire_at(fire_at_ms)?;
        Ok(k::reminder_token(key, item_id, at)
            .map_err(key_error)?
            .into())
    })())
}

/// `fingerprint({ publicKey, kemPublicKey })`
#[wasm_bindgen(js_name = "keys__fingerprint")]
pub fn fingerprint(keys: &JsValue) -> js_sys::Promise {
    settled((|| {
        let public = get(keys, "publicKey")?.as_string().unwrap_or_default();
        let kem = get(keys, "kemPublicKey")?.as_string();
        Ok(k::fingerprint(&public, kem.as_deref())
            .map_err(key_error)?
            .into())
    })())
}

/// `derivedId`
#[wasm_bindgen(js_name = "keys__derivedId")]
pub fn derived_id(label: &str, input: &str) -> js_sys::Promise {
    settled(
        k::derived_id(label, input)
            .map(JsValue::from)
            .map_err(key_error),
    )
}

/// `hashId`
#[wasm_bindgen(js_name = "keys__hashId")]
pub fn hash_id(key: &JsValue, label: &str, input: &str, variant: u8, keep: u8) -> js_sys::Promise {
    let key = opt_bytes(key);
    settled(
        k::hash_id(key.as_deref(), label, input, variant, keep)
            .map(JsValue::from)
            .map_err(key_error),
    )
}

/// `deriveIdKey`
#[wasm_bindgen(js_name = "keys__deriveIdKey")]
pub fn derive_id_key(master_key: &[u8]) -> js_sys::Promise {
    settled(
        k::derive_id_key(master_key)
            .map(|key| bytes(key.as_slice()))
            .map_err(key_error),
    )
}

/// `listIdKeyFor`
#[wasm_bindgen(js_name = "keys__listIdKeyFor")]
pub fn list_id_key_for(id_key: &[u8], list_id: &str) -> js_sys::Promise {
    settled(
        k::list_id_key_for(id_key, list_id)
            .map(|key| bytes(key.as_slice()))
            .map_err(key_error),
    )
}

/// `keyBlob`: `{ v: 2, passphrase, recovery }`.
#[wasm_bindgen(js_name = "keys__keyBlob")]
pub fn key_blob(passphrase: JsValue, recovery: JsValue) -> Result<JsValue, JsValue> {
    let passphrase: UnlockSlot = from_js(passphrase)?;
    let recovery: RecoverySlot = from_js(recovery)?;
    to_js(&k::key_blob(passphrase, recovery))
}

/// `{ publicKey, secretKey }` of a device link key.
fn kem_key_pair(pair: &pq::KemKeyPair) -> Result<JsValue, JsValue> {
    object(&[
        ("publicKey", pair.public_key.as_str().into()),
        ("secretKey", bytes(pair.secret_key.as_slice())),
    ])
}

/// A device link's optional string argument (`keyHash`, `secret`): `undefined` is none, a string
/// itself, anything else a `WrongDeviceLinkError` (TS compares or decodes it, and fails).
fn link_arg(value: &JsValue) -> Result<Option<String>, JsValue> {
    if value.is_undefined() {
        return Ok(None);
    }
    value
        .as_string()
        .map(Some)
        .ok_or_else(|| key_error(KeyError::WrongDeviceLink))
}

/// A secret key argument's bytes, wiped when dropped.
fn secret_bytes(value: &JsValue) -> Option<Zeroizing<Vec<u8>>> {
    opt_bytes(value).map(Zeroizing::new)
}

/// `deriveKemIdentity`: `{ kemPublicKey, kemSecretKey }`.
#[wasm_bindgen(js_name = "keys__deriveKemIdentity")]
pub fn derive_kem_identity(master_key: &[u8]) -> js_sys::Promise {
    settled((|| {
        let id = pq::derive_kem_identity(master_key).map_err(key_error)?;
        object(&[
            ("kemPublicKey", id.public_key.as_str().into()),
            ("kemSecretKey", bytes(id.secret_key.as_slice())),
        ])
    })())
}

/// `identityKeys`: `{ publicKey, kemPublicKey }`.
#[wasm_bindgen(js_name = "keys__identityKeys")]
pub fn identity_keys(master_key: &[u8]) -> js_sys::Promise {
    settled((|| {
        let id = k::derive_identity(master_key).map_err(key_error)?;
        let kem = pq::derive_kem_identity(master_key).map_err(key_error)?;
        object(&[
            ("publicKey", id.public_key.as_str().into()),
            ("kemPublicKey", kem.public_key.as_str().into()),
        ])
    })())
}

/// `newDeviceLinkKey`: `{ publicKey, secretKey }`.
#[wasm_bindgen(js_name = "keys__newDeviceLinkKey")]
pub fn new_device_link_key() -> js_sys::Promise {
    settled(
        pq::new_device_link_key(&mut HostRandom)
            .map_err(key_error)
            .and_then(|pair| kem_key_pair(&pair)),
    )
}

/// `deviceLinkKeyHash`
#[wasm_bindgen(js_name = "keys__deviceLinkKeyHash")]
pub fn device_link_key_hash(public_key: &str) -> js_sys::Promise {
    settled(
        pq::device_link_key_hash(public_key)
            .map(JsValue::from)
            .map_err(key_error),
    )
}

/// `deviceLinkSecret`
#[wasm_bindgen(js_name = "keys__deviceLinkSecret")]
pub fn device_link_secret() -> js_sys::Promise {
    settled(Ok(pq::device_link_secret(&mut HostRandom).into()))
}

/// `sealForDevice(masterKey, linkId, publicKey, keyHash?, secret?)`
#[wasm_bindgen(js_name = "keys__sealForDevice")]
pub fn seal_for_device(
    master_key: &[u8],
    link_id: &str,
    public_key: &str,
    key_hash: &JsValue,
    secret: &JsValue,
) -> js_sys::Promise {
    settled((|| {
        let (key_hash, secret) = (link_arg(key_hash)?, link_arg(secret)?);
        let sealed = pq::seal_for_device(
            &mut HostRandom,
            master_key,
            link_id,
            public_key,
            key_hash.as_deref(),
            secret.as_deref(),
        )
        .map_err(key_error)?;
        Ok(sealed.into())
    })())
}

/// `openFromDevice(sealed, linkId, { publicKey, secretKey }, secret?)`
#[wasm_bindgen(js_name = "keys__openFromDevice")]
pub fn open_from_device(
    sealed: &str,
    link_id: &str,
    key: &JsValue,
    secret: &JsValue,
) -> js_sys::Promise {
    settled((|| {
        let wrong = || key_error(KeyError::WrongDeviceLink);
        let public_key = get(key, "publicKey").map_err(|_| wrong())?;
        let public_key = public_key.as_string().ok_or_else(wrong)?;
        let secret_key =
            opt_bytes(&get(key, "secretKey").map_err(|_| wrong())?).ok_or_else(wrong)?;
        let secret = link_arg(secret)?;
        let mk = pq::open_from_device(sealed, link_id, &public_key, &secret_key, secret.as_deref())
            .map_err(key_error)?;
        Ok(bytes(&mk))
    })())
}

/// `sealForUser(message, { publicKey, kemPublicKey }, senderSecretKey)`: the message as
/// `JSON.stringify` writes it.
#[wasm_bindgen(js_name = "keys__sealForUser")]
pub fn seal_for_user(
    message: &JsValue,
    recipient: &JsValue,
    sender_secret_key: &[u8],
) -> js_sys::Promise {
    settled((|| {
        let json = js_sys::JSON::stringify(message)?
            .as_string()
            .unwrap_or_default();
        let public_key = get(recipient, "publicKey")?.as_string().unwrap_or_default();
        let kem_public_key = get(recipient, "kemPublicKey")?.as_string();
        let sealed = pq::seal_for_user(
            &mut HostRandom,
            json.as_bytes(),
            &public_key,
            kem_public_key.as_deref(),
            sender_secret_key,
        )
        .map_err(key_error)?;
        Ok(sealed.into())
    })())
}

/// `openFromUser(sealed, senderPublicKey, { publicKey, secretKey, kemPublicKey, kemSecretKey })`:
/// the message, `JSON.parse`d (what doesn't parse is a `WrongSenderError`, as in TS).
#[wasm_bindgen(js_name = "keys__openFromUser")]
pub fn open_from_user(
    sealed: &str,
    sender_public_key: &str,
    recipient: &JsValue,
) -> js_sys::Promise {
    settled((|| {
        let wrong = || key_error(KeyError::WrongSender);
        let string = |name: &str| -> Result<String, JsValue> {
            get(recipient, name)
                .ok()
                .and_then(|v| v.as_string())
                .ok_or_else(wrong)
        };
        let key = |name: &str| -> Result<Zeroizing<Vec<u8>>, JsValue> {
            get(recipient, name)
                .ok()
                .and_then(|v| secret_bytes(&v))
                .ok_or_else(wrong)
        };
        let (public_key, kem_public_key) = (string("publicKey")?, string("kemPublicKey")?);
        let (secret_key, kem_secret_key) = (key("secretKey")?, key("kemSecretKey")?);
        let plain = pq::open_from_user(
            sealed,
            sender_public_key,
            &pq::Recipient {
                public_key: &public_key,
                secret_key: &secret_key,
                kem_public_key: &kem_public_key,
                kem_secret_key: &kem_secret_key,
            },
        )
        .map_err(key_error)?;
        // TextDecoder: invalid UTF-8 as U+FFFD, a leading BOM dropped.
        let text = String::from_utf8_lossy(&plain);
        let text = text.strip_prefix('\u{feff}').unwrap_or(&text);
        js_sys::JSON::parse(text).map_err(|_| wrong())
    })())
}
