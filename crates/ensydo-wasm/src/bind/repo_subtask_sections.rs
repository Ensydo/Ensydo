//! `repo/subtask-sections.ts` on `ensydo-kernel`'s `repo::subtask_sections`.

use ensydo_kernel::repo::subtask_sections;
use wasm_bindgen::prelude::*;

use super::repo::{on, run};
use super::sync::{SyncEngineJs, records_from_js};

/// `alignSubtaskSections(engine, records?)`
#[wasm_bindgen(js_name = "repo_subtask_sections__alignSubtaskSections")]
pub fn align_subtask_sections(
    engine: &SyncEngineJs,
    records: &JsValue,
) -> Result<js_sys::Promise, JsValue> {
    let records = records_from_js(records)?;
    Ok(run(engine, |e| async move {
        let n = subtask_sections::align_subtask_sections(&e, records.as_deref())
            .await
            .map_err(on(&e))?;
        #[expect(
            clippy::cast_precision_loss,
            reason = "a count of records, far below 2^53"
        )]
        Ok(JsValue::from(n as f64))
    }))
}
