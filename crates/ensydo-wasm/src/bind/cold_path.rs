//! `cold-path.ts`, on `ensydo-kernel`'s `cold_path`: the guard is a JS function.

use std::rc::Rc;

use wasm_bindgen::prelude::*;

/// `cold-path.ts` `guardColdPaths`: `null` removes the guard.
#[wasm_bindgen(js_name = "cold_path__guardColdPaths")]
pub fn guard_cold_paths(guard: Option<js_sys::Function>) {
    ensydo_kernel::cold_path::guard_cold_paths(guard.map(|f| {
        Rc::new(move |name: &str| {
            // Unlike the TS, what the guard throws doesn't stop the builder: nothing here can
            // rethrow it (the app's guard only records the name).
            let _ = f.call1(&JsValue::UNDEFINED, &name.into());
        }) as ensydo_kernel::cold_path::Guard
    }));
}

/// `cold-path.ts` `coldPath`: runs `f` after telling the guard.
#[wasm_bindgen(js_name = "cold_path__coldPath")]
pub fn cold_path(name: &str, f: &js_sys::Function) -> Result<JsValue, JsValue> {
    ensydo_kernel::cold_path::cold_path(name, || f.call0(&JsValue::UNDEFINED))
}
