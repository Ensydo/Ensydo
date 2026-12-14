//! `schema.ts`: `parsePayload`, on `ensydo_types::payload`, and `isPersonalOnly`, on `ensydo-kernel`'s `schema`.

use ensydo_types::payload::{PAYLOAD_SCHEMA, PayloadError, parse_payload as parse};
use wasm_bindgen::prelude::*;

use crate::convert::{error_with, json_in, json_out, object};

/// What TS's `UnsupportedSchemaError` is constructed with: the other schema version, or
/// `type ${String(type)}` for a record type this version doesn't know.
fn unsupported_arg(raw: &JsValue) -> JsValue {
    let field = |name: &str| js_sys::Reflect::get(raw, &name.into()).unwrap_or(JsValue::UNDEFINED);
    let shape = raw.is_object();
    let schema = if shape {
        field("schema")
    } else {
        JsValue::UNDEFINED
    };
    #[expect(
        clippy::cast_precision_loss,
        reason = "PAYLOAD_SCHEMA is a small integer: exact in f64"
    )]
    if schema
        .as_f64()
        .is_some_and(|s| s.to_bits() != (PAYLOAD_SCHEMA as f64).to_bits())
    {
        return schema;
    }
    let kind = if shape {
        field("type")
    } else {
        JsValue::UNDEFINED
    };
    format!("type {}", String::from(js_sys::JsString::from(kind))).into()
}

/// valibot's `ValiError`, with one issue saying what didn't parse.
pub(super) fn vali_error(message: &str) -> JsValue {
    let issue = object(&[
        ("kind", "schema".into()),
        ("type", "payload".into()),
        ("message", message.into()),
    ])
    .unwrap_or_else(|_| message.into());
    error_with("ValiError", &js_sys::Array::of1(&issue), message)
}

/// `parsePayload(raw)`: throws `UnsupportedSchemaError` for another schema version or an unknown
/// type, valibot's `ValiError` for anything else invalid.
#[wasm_bindgen(js_name = "schema__parsePayload")]
pub fn parse_payload(raw: &JsValue) -> Result<JsValue, JsValue> {
    let json = json_in(raw).map_err(|_| vali_error("not JSON"))?;
    // isHlc's `now`: the host's clock (`currentTime()`), so a test's setHost reaches it.
    #[expect(clippy::cast_possible_truncation, reason = "the clock gives whole ms")]
    let now = crate::host::now() as i64;
    match parse(&json.to_string(), now) {
        Ok(payload) => {
            let value = serde_json::to_value(&payload).map_err(|e| vali_error(&e.to_string()))?;
            json_out(&value)
        }
        Err(PayloadError::Unsupported(_)) => Err(error_with(
            "UnsupportedSchemaError",
            &unsupported_arg(raw),
            "Unsupported payload schema",
        )),
        Err(PayloadError::Invalid(e)) => Err(vali_error(&e.to_string())),
    }
}

/// `schema.ts` `isPersonalOnly`
#[wasm_bindgen(js_name = "schema__isPersonalOnly")]
#[must_use]
pub fn is_personal_only(kind: &str) -> bool {
    ensydo_kernel::schema::is_personal_only(kind)
}
