//! `sync/open.ts`: opening records (decrypt, inflate, validate), on `ensydo-kernel`'s
//! `sync::open`. The time `parsePayload` checks timestamps against comes from the host.

use ensydo_kernel::sync::open::{OpenJob, OpenResult, open_records, results_json};
use serde_json::Value;
use wasm_bindgen::prelude::*;

use crate::convert::{bytes, get, json_out, object, opt_bytes, settled};

/// An `OpenJob` from TS: `{ address: { spaceId, id, keyId }, key, data }`.
fn job_in(v: &JsValue) -> Result<OpenJob, JsValue> {
    let address = get(v, "address")?;
    let text = |o: &JsValue, name: &str| -> Result<String, JsValue> {
        get(o, name)?
            .as_string()
            .ok_or_else(|| js_sys::TypeError::new(&format!("{name} isn't a string")).into())
    };
    Ok(OpenJob {
        space_id: text(&address, "spaceId")?,
        id: text(&address, "id")?,
        key_id: text(&address, "keyId")?,
        key: opt_bytes(&get(v, "key")?).unwrap_or_default().into(),
        data: opt_bytes(&get(v, "data")?).unwrap_or_default(),
    })
}

/// An `OpenResult` as TS's: `{ payload }`, `{ error: 'schema' }` or
/// `{ error: 'decrypt', reason }`.
fn result_out(r: OpenResult) -> Result<JsValue, JsValue> {
    match r {
        OpenResult::Payload(p) => object(&[("payload", json_out(&Value::Object(p))?)]),
        OpenResult::Schema => object(&[("error", "schema".into())]),
        OpenResult::Decrypt(reason) => {
            object(&[("error", "decrypt".into()), ("reason", reason.into())])
        }
    }
}

/// The jobs of a TS array, opened.
fn opened(jobs: &JsValue) -> Result<Vec<OpenResult>, JsValue> {
    let jobs = js_sys::Array::from(jobs)
        .iter()
        .map(|j| job_in(&j))
        .collect::<Result<Vec<_>, _>>()?;
    let now = crate::host::ms(crate::host::now().floor()).map_err(JsValue::from)?;
    Ok(open_records(&jobs, now))
}

/// `openRecords(jobs)`: each job's payload, or why it couldn't be opened.
#[wasm_bindgen(js_name = "sync_open__openRecords")]
pub fn open_records_js(jobs: &JsValue) -> js_sys::Promise {
    settled(opened(jobs).and_then(|results| {
        results
            .into_iter()
            .map(result_out)
            .collect::<Result<js_sys::Array, _>>()
            .map(JsValue::from)
    }))
}

/// `openRecordsPacked(jobs)`: [`open_records_js`]'s results as one block of bytes, for the
/// engine alone.
#[wasm_bindgen(js_name = "sync_open__openRecordsPacked")]
pub fn open_records_packed(jobs: &JsValue) -> js_sys::Promise {
    settled(opened(jobs).map(|results| bytes(results_json(&results).as_bytes())))
}
