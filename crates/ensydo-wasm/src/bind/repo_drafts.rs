//! `repo/drafts.ts` on `ensydo-kernel`'s `repo::drafts`.

use ensydo_kernel::repo::drafts;
use ensydo_kernel::sync::engine::Rescued;
use wasm_bindgen::prelude::*;

use super::repo::{on, run};
use super::repo_comments::now_iso;
use super::sync::{SyncEngineJs, records_from_js};
use crate::convert::{get, json_in, json_out, plain};

/// `drafts(rescued, records = [])`
#[wasm_bindgen(js_name = "repo_drafts__drafts")]
pub fn drafts(rescued: &JsValue, records: &JsValue) -> Result<JsValue, JsValue> {
    let kept: Vec<Rescued> = serde_json::from_value(json_in(rescued)?).map_err(plain)?;
    let records = records_from_js(records)?.unwrap_or_default();
    let out: Vec<serde_json::Value> = drafts::drafts(&kept, &records)
        .iter()
        .map(drafts::Draft::to_json)
        .collect();
    json_out(&serde_json::Value::Array(out))
}

/// `draftFate(records, draft)`
#[wasm_bindgen(js_name = "repo_drafts__draftFate")]
pub fn draft_fate(records: &JsValue, draft: &JsValue) -> Result<JsValue, JsValue> {
    // Nothing happened to it: the user may only look at its list.
    if get(draft, "viewed")?.is_truthy() {
        return json_out(&serde_json::json!({ "how": "viewed", "by": null }));
    }
    let records = records_from_js(records)?.unwrap_or_default();
    let text = |name: &str| get(draft, name).map(|v| v.as_string());
    let kind = text("type")?.unwrap_or_default();
    let id = text("id")?.unwrap_or_default();
    let item = text("item")?;
    let space = text("spaceId")?.unwrap_or_default();
    json_out(&drafts::draft_fate(
        &records,
        &kind,
        &id,
        item.as_deref(),
        &space,
    ))
}

/// `restoreDraft(engine, id, inboxId)`
#[wasm_bindgen(js_name = "repo_drafts__restoreDraft")]
pub fn restore_draft(
    engine: &SyncEngineJs,
    id: String,
    inbox_id: String,
) -> Result<js_sys::Promise, JsValue> {
    let now = now_iso()?;
    Ok(run(engine, |e| async move {
        let task = drafts::restore_draft(&e, &id, &inbox_id, &now)
            .await
            .map_err(on(&e))?;
        Ok(JsValue::from_str(&task))
    }))
}

/// `letGoDraft(engine, id)`
#[wasm_bindgen(js_name = "repo_drafts__letGoDraft")]
pub fn let_go_draft(engine: &SyncEngineJs, id: String) -> Result<js_sys::Promise, JsValue> {
    Ok(run(engine, |e| async move {
        drafts::let_go_draft(&e, &id).await.map_err(on(&e))?;
        Ok(JsValue::UNDEFINED)
    }))
}
