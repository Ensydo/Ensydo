//! `redact.ts`, on `ensydo-kernel`'s `redact`.

use ensydo_kernel::redact;
use wasm_bindgen::prelude::*;

/// `redact.ts` `redact`
#[wasm_bindgen(js_name = "redact__redact")]
#[must_use]
pub fn redact(text: &str) -> String {
    redact::redact(text)
}

/// `redact.ts` `redactIds`
#[wasm_bindgen(js_name = "redact__redactIds")]
#[must_use]
pub fn redact_ids(text: &str) -> String {
    redact::redact_ids(text)
}

/// `redact.ts` `telemetryPath`
#[wasm_bindgen(js_name = "redact__telemetryPath")]
#[must_use]
pub fn telemetry_path(path: &str) -> String {
    redact::telemetry_path(path)
}

/// `redact.ts` `telemetryUrl`: `own` is an array of origins.
#[wasm_bindgen(js_name = "redact__telemetryUrl")]
#[must_use]
pub fn telemetry_url(url: &str, own: &JsValue) -> String {
    let own: Vec<String> = js_sys::Array::from(own)
        .iter()
        .filter_map(|o| o.as_string())
        .collect();
    redact::telemetry_url(url, &own)
}
