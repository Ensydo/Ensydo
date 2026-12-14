//! `files.ts`, on `ensydo-kernel`'s `files`: attachments' encryption.

use ensydo_kernel::files::{self, FileError};
use wasm_bindgen::prelude::*;

use crate::convert::{bytes, object, plain, settled};
use crate::host::HostRandom;

/// A `decryptFile` error: `Uint8Array.set`'s overrun is a `RangeError`, the rest plain `Error`s.
fn file_error(e: FileError) -> JsValue {
    match e {
        FileError::OutOfBounds => js_sys::RangeError::new(&e.to_string()).into(),
        _ => plain(e),
    }
}

/// `encryptedSize`
#[wasm_bindgen(js_name = "files__encryptedSize")]
pub fn encrypted_size(size: f64) -> js_sys::Promise {
    settled(Ok(files::encrypted_size(size).into()))
}

/// `encryptFile`: the key from the host's random bytes, then the header.
#[wasm_bindgen(js_name = "files__encryptFile")]
pub fn encrypt_file(data: &[u8]) -> js_sys::Promise {
    settled((|| {
        let made = files::encrypt_file(data, &mut HostRandom).map_err(plain)?;
        object(&[("key", made.key.into()), ("data", bytes(&made.data))])
    })())
}

/// `decryptFile`
#[wasm_bindgen(js_name = "files__decryptFile")]
pub fn decrypt_file(data: &[u8], key: &str) -> js_sys::Promise {
    settled(
        files::decrypt_file(data, key)
            .map(|plain| bytes(&plain))
            .map_err(file_error),
    )
}
