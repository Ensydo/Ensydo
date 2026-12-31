//! `repo/calendars.ts` on `ensydo-kernel`'s `repo::calendars`.

use ensydo_kernel::repo::calendars;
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
        calendars::update_calendar(&e, &id, changes)
            .await
            .map_err(on(&e))?;
        Ok(JsValue::UNDEFINED)
    }))
}

/// `addCalendar(engine, url, names, color, viaServer)`
#[wasm_bindgen(js_name = "repo_calendars__addCalendar")]
pub fn add_calendar(
    engine: &SyncEngineJs,
    url: String,
    names: Vec<String>,
    color: String,
    via_server: bool,
) -> js_sys::Promise {
    run(engine, move |e| async move {
        let new = calendars::NewCalendar {
            url: &url,
            names: &names,
            color: &color,
            via_server,
        };
        let id = calendars::add_calendar(&e, &new).await.map_err(on(&e))?;
        Ok(id.into())
    })
}

/// `showCalendars(engine, show, hide)`
#[wasm_bindgen(js_name = "repo_calendars__showCalendars")]
pub fn show_calendars(
    engine: &SyncEngineJs,
    show: Vec<String>,
    hide: Vec<String>,
) -> js_sys::Promise {
    run(engine, move |e| async move {
        calendars::show_calendars(&e, &show, &hide)
            .await
            .map_err(on(&e))?;
        Ok(JsValue::UNDEFINED)
    })
}
