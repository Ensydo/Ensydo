//! `repo/keep.ts` on `ensydo-kernel`'s `keep` and `repo::keep`: Google Keep's notes.

use ensydo_kernel::keep;
use ensydo_kernel::repo::keep as repo;
use ensydo_kernel::sync::engine::EngineError;
use wasm_bindgen::prelude::*;

use super::repo::{on, run};
use super::sync::SyncEngineJs;
use crate::convert::{from_js, to_js};

/// `isKeepNote(text)`
#[wasm_bindgen(js_name = "repo_keep__isKeepNote")]
#[must_use]
pub fn is_keep_note(text: &str) -> bool {
    keep::is_note_text(text)
}

/// `keepPreview(input)`: `null` when it holds nothing of Keep's.
#[wasm_bindgen(js_name = "repo_keep__keepPreview")]
pub fn keep_preview(input: JsValue) -> Result<JsValue, JsValue> {
    match keep::preview(&from_js(input)?) {
        Some(p) => to_js(&p),
        None => Ok(JsValue::NULL),
    }
}

/// `importKeep(engine, input, progress?)`
#[wasm_bindgen(js_name = "repo_keep__importKeep")]
pub fn import_keep(
    engine: &SyncEngineJs,
    input: JsValue,
    progress: Option<js_sys::Function>,
) -> Result<js_sys::Promise, JsValue> {
    let input = from_js(input)?;
    Ok(run(engine, |e| async move {
        let made = repo::import_keep(&e, &input, crate::host::now(), |done, total| {
            if let Some(f) = &progress {
                // What the bar throws isn't the import's.
                let _ = f.call2(&JsValue::NULL, &JsValue::from(done), &JsValue::from(total));
            }
        })
        .await
        .map_err(on(&e))?;
        let out =
            to_js(&made).map_err(|_| on(&e)(EngineError::Other("No import result".into())))?;
        Ok(out)
    }))
}
