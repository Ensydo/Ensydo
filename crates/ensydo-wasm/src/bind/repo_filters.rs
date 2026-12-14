//! `repo/filters.ts` on `ensydo-kernel`'s `repo::filters`.

use ensydo_kernel::repo::{filters, write};
use wasm_bindgen::prelude::*;

use super::repo::{changes_in, obj_in, on, run};
use super::sync::SyncEngineJs;

/// `createFilter(engine, values)`
#[wasm_bindgen(js_name = "repo_filters__createFilter")]
pub fn create_filter(engine: &SyncEngineJs, values: &JsValue) -> Result<js_sys::Promise, JsValue> {
    let values = obj_in(values)?;
    Ok(run(engine, |e| async move {
        let id = filters::create_filter(&e, &values).await.map_err(on(&e))?;
        Ok(id.into())
    }))
}

/// `updateFilter(engine, id, changes)`
#[wasm_bindgen(js_name = "repo_filters__updateFilter")]
pub fn update_filter(
    engine: &SyncEngineJs,
    id: String,
    changes: &JsValue,
) -> Result<js_sys::Promise, JsValue> {
    let changes = changes_in(changes)?;
    Ok(run(engine, |e| async move {
        write::update_fields(&e, "filter", &id, changes)
            .await
            .map_err(on(&e))?;
        Ok(JsValue::UNDEFINED)
    }))
}
