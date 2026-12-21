//! `ids.ts` and `uuid.ts`, on `ensydo-kernel`'s `ids` and `encoding`.

use ensydo_kernel::ids;
use wasm_bindgen::prelude::*;

use crate::convert::{object, settled};
use crate::host::HostRandom;

/// `ids.ts` `newId`: a random UUIDv4 from the host's bytes.
#[wasm_bindgen(js_name = "ids__newId")]
pub fn new_id() -> js_sys::Promise {
    settled(Ok(ids::new_id(&mut HostRandom).into()))
}

/// `ids.ts` `newIdNow`: never `null` here, the kernel needs nothing loaded.
#[wasm_bindgen(js_name = "ids__newIdNow")]
pub fn new_id_now() -> String {
    ids::new_id(&mut HostRandom)
}

/// `uuid.ts` `randomUuid`: the same as `newId`, at once.
#[wasm_bindgen(js_name = "uuid__randomUuid")]
pub fn random_uuid() -> String {
    ids::new_id(&mut HostRandom)
}

/// `uuid.ts` `formatUuid`: 32 hex digits in the 8-4-4-4-12 groups. Cut as JS's `slice` cuts, so a
/// shorter string gives shorter (or empty) groups, not an error.
#[wasm_bindgen(js_name = "uuid__formatUuid")]
pub fn format_uuid(hex: &str) -> String {
    let units: Vec<u16> = hex.encode_utf16().collect();
    let slice = |from: usize, to: usize| {
        let to = to.min(units.len());
        String::from_utf16_lossy(units.get(from.min(to)..to).unwrap_or_default())
    };
    format!(
        "{}-{}-{}-{}-{}",
        slice(0, 8),
        slice(8, 12),
        slice(12, 16),
        slice(16, 20),
        slice(20, usize::MAX)
    )
}

/// `ids.ts` `newDeviceId`
#[wasm_bindgen(js_name = "ids__newDeviceId")]
pub fn new_device_id() -> js_sys::Promise {
    settled(Ok(ids::new_device_id(&mut HostRandom).into()))
}

/// `ids.ts` `appLoginSecret`: `{ verifier, challenge }`.
#[wasm_bindgen(js_name = "ids__appLoginSecret")]
pub fn app_login_secret() -> js_sys::Promise {
    let (verifier, challenge) = ids::app_login_secret(&mut HostRandom);
    settled(object(&[
        ("verifier", verifier.into()),
        ("challenge", challenge.into()),
    ]))
}

/// `ids.ts` `shortId`
#[wasm_bindgen(js_name = "ids__shortId")]
pub fn short_id(id: &str) -> String {
    ids::short_id(id)
}

/// `ids.ts` `fromShortId`: `null` if it isn't one.
#[wasm_bindgen(js_name = "ids__fromShortId")]
pub fn from_short_id(s: &str) -> JsValue {
    ids::from_short_id(s).map_or(JsValue::NULL, JsValue::from)
}
