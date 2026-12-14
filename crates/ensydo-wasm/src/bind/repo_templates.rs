//! `repo/templates.ts` on `ensydo-kernel`'s `repo::templates`. `today` defaults to
//! `localDate()` in the host's zone, as the TS's does.

use ensydo_kernel::repo::templates;
use ensydo_kernel::zone::Zone;
use serde_json::json;
use wasm_bindgen::prelude::*;

use super::repeat::JsZone;
use super::repo::{changes_in, obj_in, obj_out, on, run};
use super::sync::SyncEngineJs;

/// `today = localDate()`
fn today_or(today: Option<String>) -> String {
    today.unwrap_or_else(|| JsZone.local_date(crate::host::now()))
}

/// `createTemplate(engine, values)`
#[wasm_bindgen(js_name = "repo_templates__createTemplate")]
pub fn create_template(
    engine: &SyncEngineJs,
    values: &JsValue,
) -> Result<js_sys::Promise, JsValue> {
    let values = obj_in(values)?;
    Ok(run(engine, |e| async move {
        let id = templates::create_template(&e, &values)
            .await
            .map_err(on(&e))?;
        Ok(id.into())
    }))
}

/// `updateTemplate(engine, id, changes)`
#[wasm_bindgen(js_name = "repo_templates__updateTemplate")]
pub fn update_template(
    engine: &SyncEngineJs,
    id: String,
    changes: &JsValue,
) -> Result<js_sys::Promise, JsValue> {
    let changes = changes_in(changes)?;
    Ok(run(engine, |e| async move {
        templates::update_template(&e, &id, changes)
            .await
            .map_err(on(&e))?;
        Ok(JsValue::UNDEFINED)
    }))
}

/// `listContent(engine, listId, today = localDate())`
#[wasm_bindgen(js_name = "repo_templates__listContent")]
pub fn list_content(
    engine: &SyncEngineJs,
    list_id: String,
    today: Option<String>,
) -> js_sys::Promise {
    let today = today_or(today);
    run(engine, |e| async move {
        let content = templates::list_content(&e, &list_id, &today)
            .await
            .map_err(on(&e))?;
        // (JSON.parse of the kernel's own JSON.)
        Ok(obj_out(content).unwrap_or(JsValue::NULL))
    })
}

/// `createListFrom(engine, values, content, today = localDate())`
#[wasm_bindgen(js_name = "repo_templates__createListFrom")]
pub fn create_list_from(
    engine: &SyncEngineJs,
    values: &JsValue,
    content: &JsValue,
    today: Option<String>,
) -> Result<js_sys::Promise, JsValue> {
    let values = obj_in(values)?;
    let content = obj_in(content)?;
    let today = today_or(today);
    Ok(run(engine, |e| async move {
        let id = templates::create_list_from(&e, &values, &content, &today)
            .await
            .map_err(on(&e))?;
        Ok(id.into())
    }))
}

/// `duplicateList(engine, listId, values)`: `{ id, summary }`.
#[wasm_bindgen(js_name = "repo_templates__duplicateList")]
pub fn duplicate_list(
    engine: &SyncEngineJs,
    list_id: String,
    values: &JsValue,
) -> Result<js_sys::Promise, JsValue> {
    let values = obj_in(values)?;
    let today = today_or(None);
    Ok(run(engine, |e| async move {
        let (id, summary) = templates::duplicate_list(&e, &list_id, &values, &today)
            .await
            .map_err(on(&e))?;
        let mut out = ensydo_kernel::merge::Obj::new();
        out.insert("id".into(), json!(id));
        out.insert("summary".into(), summary);
        Ok(obj_out(out).unwrap_or(JsValue::NULL))
    }))
}
