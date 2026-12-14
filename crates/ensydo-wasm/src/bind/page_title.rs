//! `page-title.ts`, on `ensydo-kernel`'s `page_title`.

use wasm_bindgen::prelude::*;

/// `page-title.ts` `decodeEntities`
#[wasm_bindgen(js_name = "page_title__decodeEntities")]
#[must_use]
pub fn decode_entities(text: &str) -> String {
    ensydo_kernel::page_title::decode_entities(text)
}

/// `page-title.ts` `pageTitle`
#[wasm_bindgen(js_name = "page_title__pageTitle")]
#[must_use]
pub fn page_title(html: &str) -> JsValue {
    ensydo_kernel::page_title::page_title(html).map_or(JsValue::NULL, JsValue::from)
}
