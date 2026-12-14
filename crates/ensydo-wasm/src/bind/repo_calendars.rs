//! `repo/calendars.ts` on `ensydo-kernel`'s `repo::calendars`.

use ensydo_kernel::repo::{calendars, write};
use wasm_bindgen::prelude::*;

use super::repo::{changes_in, obj_in, on, run};
use super::sync::SyncEngineJs;

/// `createCalendar(engine, values)`
#[wasm_bindgen(js_name = "repo_calendars__createCalendar")]
pub fn create_calendar(
    engine: &SyncEngineJs,
    values: &JsValue,
) -> Result<js_sys::Promise, JsValue> {
    let values = obj_in(values)?;
    Ok(run(engine, |e| async move {
        let id = calendars::create_calendar(&e, &values)
            .await
            .map_err(on(&e))?;
        Ok(id.into())
    }))
}

/// `updateCalendar(engine, id, changes)`
#[wasm_bindgen(js_name = "repo_calendars__updateCalendar")]
pub fn update_calendar(
    engine: &SyncEngineJs,
    id: String,
    changes: &JsValue,
) -> Result<js_sys::Promise, JsValue> {
    let changes = changes_in(changes)?;
    Ok(run(engine, |e| async move {
        write::update_fields(&e, "calendar", &id, changes)
            .await
            .map_err(on(&e))?;
        Ok(JsValue::UNDEFINED)
    }))
}
