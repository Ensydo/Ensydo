//! `file-types.ts`, on `ensydo-kernel`'s `file_types`.

use wasm_bindgen::prelude::*;

/// `file-types.ts` `typeByName`
#[wasm_bindgen(js_name = "file_types__typeByName")]
#[must_use]
pub fn type_by_name(name: &str) -> String {
    ensydo_kernel::file_types::type_by_name(name).to_owned()
}
