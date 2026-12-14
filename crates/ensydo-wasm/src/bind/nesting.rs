//! `nesting.ts` on `ensydo-kernel`'s `nesting`: its areas so far.

use ensydo_kernel::nesting::{self, AreaValues};
use wasm_bindgen::prelude::*;

use super::repo::{on, run};
use super::sync::SyncEngineJs;
use crate::convert::{get, object};

/// An optional string property.
fn opt_text(o: &JsValue, name: &str) -> Result<Option<String>, JsValue> {
    Ok(get(o, name)?.as_string())
}

/// `createArea(engine, values, id?)`
#[wasm_bindgen(js_name = "nesting__createArea")]
pub fn create_area(
    engine: &SyncEngineJs,
    values: &JsValue,
    id: Option<String>,
) -> Result<js_sys::Promise, JsValue> {
    let values = AreaValues {
        name: opt_text(values, "name")?.unwrap_or_default(),
        order: opt_text(values, "order")?.unwrap_or_default(),
        icon: opt_text(values, "icon")?,
        color: opt_text(values, "color")?,
    };
    Ok(run(engine, |e| async move {
        let id = nesting::create_area(&e, &values, id)
            .await
            .map_err(on(&e))?;
        Ok(id.into())
    }))
}

/// `ensurePersonalArea(engine, name, view?)`: the view, when given, is worked out again here.
#[wasm_bindgen(js_name = "nesting__ensurePersonalArea")]
pub fn ensure_personal_area(engine: &SyncEngineJs, name: String) -> js_sys::Promise {
    run(engine, |e| async move {
        let made = nesting::ensure_personal_area(&e, &name)
            .await
            .map_err(on(&e))?;
        Ok(match made {
            Some((id, order)) => {
                object(&[("id", id.into()), ("order", order.into())]).unwrap_or(JsValue::NULL)
            }
            None => JsValue::NULL,
        })
    })
}
