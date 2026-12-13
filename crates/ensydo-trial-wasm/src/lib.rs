#![forbid(unsafe_code)]
//! The trial's web binding (crates/docs/adr-001-core-pattern.md): [`OwnCore`] and [`CruxCore`]
//! as JS classes with the JSON face of `ensydo_trial::JsonCore`. Driven by
//! `packages/core/src/rust-trial.test.ts`, which answers their storage requests with the TS
//! `MemoryStorage`.

use ensydo_trial::{JsonCore, JsonError};
use wasm_bindgen::prelude::*;

fn js(e: &JsonError) -> JsError {
    JsError::new(&e.to_string())
}

macro_rules! core_class {
    ($name:ident, $core:ty, $doc:literal) => {
        #[doc = $doc]
        #[wasm_bindgen]
        pub struct $name(JsonCore<$core>);

        #[wasm_bindgen]
        impl $name {
            /// A core with nothing open.
            #[wasm_bindgen(constructor)]
            #[expect(clippy::new_without_default, reason = "a JS class has no Default")]
            pub fn new() -> Self {
                Self(JsonCore::new(<$core>::new()))
            }

            /// An event as JSON in, the requests as JSON out.
            ///
            /// # Errors
            /// When `event` isn't an event.
            pub fn update(&mut self, event: &str) -> Result<String, JsError> {
                self.0.update(event).map_err(|e| js(&e))
            }

            /// Answers request `id` with an output as JSON; the requests that follow as JSON.
            ///
            /// # Errors
            /// When `output` isn't an output, or the request isn't open.
            pub fn resolve(&mut self, id: u32, output: &str) -> Result<String, JsError> {
                self.0.resolve(id, output).map_err(|e| js(&e))
            }

            /// The view model as JSON.
            ///
            /// # Errors
            /// Never in practice (serializing the view can't fail).
            pub fn view(&self) -> Result<String, JsError> {
                self.0.view().map_err(|e| js(&e))
            }
        }
    };
}

core_class!(
    OwnCore,
    ensydo_trial::own::OwnCore,
    "The slice in our own pattern."
);
core_class!(
    CruxCore,
    ensydo_trial::crux::CruxCore,
    "The slice with crux_core."
);
