//! `encoding.ts`, on `ensydo-kernel`'s `encoding`: base64 as libsodium writes it. `utf8`,
//! `fromUtf8` and `concat` are the platform's (`TextEncoder`, `Uint8Array`): packages/kernel
//! src/shell/encoding.ts.

use ensydo_kernel::encoding;
use wasm_bindgen::prelude::*;

use crate::convert::{bytes, error, settled};

/// `toBase64`
#[wasm_bindgen(js_name = "encoding__toBase64")]
pub fn to_base64(b: &[u8]) -> js_sys::Promise {
    settled(Ok(encoding::to_base64(b).into()))
}

/// `fromBase64`: libsodium's error ("incomplete input") for anything but padded base64.
#[wasm_bindgen(js_name = "encoding__fromBase64")]
pub fn from_base64(text: &str) -> js_sys::Promise {
    settled(
        encoding::from_base64(text)
            .map(|b| bytes(&b))
            .map_err(|e| error("Error", &e.to_string())),
    )
}
