//! `repo/trash.ts` on `ensydo-kernel`'s `repo::trash` (`purgeItems` is in `repo.rs`).

use ensydo_kernel::repo::trash;
use wasm_bindgen::prelude::*;

use super::repo::{on, opt_strings, run, time_ms};
use super::sync::SyncEngineJs;

/// `purgeList(engine, id)`
#[wasm_bindgen(js_name = "repo_trash__purgeList")]
pub fn purge_list(engine: &SyncEngineJs, id: String) -> js_sys::Promise {
    run(engine, |e| async move {
        trash::purge_list(&e, &id).await.map_err(on(&e))?;
        Ok(JsValue::UNDEFINED)
    })
}

/// `trashedOf(engine, kind, ids)`
#[wasm_bindgen(js_name = "repo_trash__trashedOf")]
pub fn trashed_of(engine: &SyncEngineJs, kind: String, ids: &JsValue) -> js_sys::Promise {
    let ids = opt_strings(ids).unwrap_or_default();
    run(engine, |e| async move {
        let there = trash::trashed_of(&e, &kind, &ids).await.map_err(on(&e))?;
        let out: js_sys::Array = there.iter().map(JsValue::from).collect();
        Ok(out.into())
    })
}

/// `purgeExpired(engine, now?)`
#[wasm_bindgen(js_name = "repo_trash__purgeExpired")]
pub fn purge_expired(engine: &SyncEngineJs, now: &JsValue) -> js_sys::Promise {
    let now = time_ms(now);
    run(engine, |e| async move {
        let expired = trash::purge_expired(&e, now).await.map_err(on(&e))?;
        #[expect(
            clippy::cast_precision_loss,
            reason = "a count of records, far below 2^53"
        )]
        Ok(JsValue::from(expired.purged.len() as f64))
    })
}
