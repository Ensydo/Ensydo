//! `devices.ts`, on `ensydo-kernel`'s `devices`.

use ensydo_kernel::devices::{self as kernel, Device};
use wasm_bindgen::prelude::*;

use crate::convert::{get, object};

/// A `Device` as the TS writes it.
fn device_out(d: &Device) -> Result<JsValue, JsValue> {
    match d {
        Device::App => object(&[("kind", "app".into())]),
        Device::Cli => object(&[("kind", "cli".into())]),
        Device::Extension { browser } => {
            object(&[("kind", "extension".into()), ("browser", (*browser).into())])
        }
        Device::Browser { browser, os } => object(&[
            ("kind", "browser".into()),
            ("browser", (*browser).into()),
            ("os", os.map_or(JsValue::NULL, JsValue::from)),
        ]),
    }
}

/// `devices.ts` `deviceOf`
#[wasm_bindgen(js_name = "devices__deviceOf")]
pub fn device_of(ua: &str) -> Result<JsValue, JsValue> {
    device_out(&kernel::device_of(ua))
}

/// `devices.ts` `coarseUserAgent`
#[wasm_bindgen(js_name = "devices__coarseUserAgent")]
#[must_use]
pub fn coarse_user_agent(ua: &JsValue, extension: Option<bool>) -> JsValue {
    kernel::coarse_user_agent(ua.as_string().as_deref(), extension.unwrap_or(false))
        .map_or(JsValue::NULL, JsValue::from)
}

/// `devices.ts` `mobileDevice`
#[wasm_bindgen(js_name = "devices__mobileDevice")]
pub fn mobile_device(d: &JsValue) -> Result<bool, JsValue> {
    let kind = get(d, "kind")?.as_string().unwrap_or_default();
    let os = get(d, "os")?.as_string();
    Ok(match kind.as_str() {
        "app" => true,
        "browser" => matches!(os.as_deref(), Some("Android" | "iOS")),
        _ => false,
    })
}
