//! `record-crypto.ts`, on `ensydo-kernel`'s `record_crypto`.

use ensydo_kernel::record_crypto::{self as rc, DecryptionError, RecordAddress};
use wasm_bindgen::prelude::*;

use crate::convert::{bytes, error, get, json_in, json_out, plain, settled};
use crate::host::HostRandom;

/// A `RecordAddress`'s three strings.
struct Address {
    space_id: String,
    id: String,
    key_id: String,
}

impl Address {
    fn read(address: &JsValue) -> Result<Self, JsValue> {
        let text = |name: &str| -> Result<String, JsValue> {
            get(address, name)?
                .as_string()
                .ok_or_else(|| plain(format!("the record address has no {name}")))
        };
        Ok(Self {
            space_id: text("spaceId")?,
            id: text("id")?,
            key_id: text("keyId")?,
        })
    }

    fn as_kernel(&self) -> RecordAddress<'_> {
        RecordAddress {
            space_id: &self.space_id,
            id: &self.id,
            key_id: &self.key_id,
        }
    }
}

#[expect(
    clippy::needless_pass_by_value,
    reason = "used as `map_err(decryption_error)`"
)]
fn decryption_error(e: DecryptionError) -> JsValue {
    error("DecryptionError", &e.to_string())
}

/// `recordAad`: `format` defaults to `RECORD_FORMAT_VERSION`.
#[wasm_bindgen(js_name = "record_crypto__recordAad")]
pub fn record_aad(address: &JsValue, format: Option<u8>) -> Result<js_sys::Uint8Array, JsValue> {
    let a = Address::read(address)?;
    let aad = rc::record_aad(&a.as_kernel(), format.unwrap_or(rc::RECORD_FORMAT_VERSION));
    Ok(js_sys::Uint8Array::from(aad.as_slice()))
}

/// `encryptBytes`
#[wasm_bindgen(js_name = "record_crypto__encryptBytes")]
pub fn encrypt_bytes(address: &JsValue, key: &[u8], plaintext: &[u8]) -> js_sys::Promise {
    settled((|| {
        let a = Address::read(address)?;
        let data =
            rc::encrypt_bytes(&mut HostRandom, &a.as_kernel(), key, plaintext).map_err(plain)?;
        Ok(bytes(&data))
    })())
}

/// `decryptBytes`
#[wasm_bindgen(js_name = "record_crypto__decryptBytes")]
pub fn decrypt_bytes(address: &JsValue, key: &[u8], data: &[u8]) -> js_sys::Promise {
    settled((|| {
        let a = Address::read(address)?;
        let plain = rc::decrypt_bytes(&a.as_kernel(), key, data).map_err(decryption_error)?;
        Ok(bytes(&plain))
    })())
}

/// `encryptJson`
#[wasm_bindgen(js_name = "record_crypto__encryptJson")]
pub fn encrypt_json(address: &JsValue, key: &[u8], value: &JsValue) -> js_sys::Promise {
    settled((|| {
        let a = Address::read(address)?;
        let value = json_in(value)?;
        let data = rc::encrypt_json(&mut HostRandom, &a.as_kernel(), key, &value).map_err(plain)?;
        Ok(bytes(&data))
    })())
}

/// `decryptJson`
#[wasm_bindgen(js_name = "record_crypto__decryptJson")]
pub fn decrypt_json(address: &JsValue, key: &[u8], data: &[u8]) -> js_sys::Promise {
    settled((|| {
        let a = Address::read(address)?;
        let value = rc::decrypt_json(&a.as_kernel(), key, data).map_err(decryption_error)?;
        json_out(&value)
    })())
}
