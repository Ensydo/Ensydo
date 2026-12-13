#![forbid(unsafe_code)]
//! The core's web binding: [`Core`] as a JS class over `ensydo_core::Core`. Events and answers
//! come in, and requests go out, as JSON plus one byte buffer (`ensydo_types::parts`, the
//! boundary encoding of `crates/docs/core-pattern.md`). Driven by
//! `packages/core/src/rust-core.test.ts`.

use ensydo_types::parts::{PartsError, from_parts, to_parts};
use wasm_bindgen::prelude::*;

fn js(e: &impl std::fmt::Display) -> JsError {
    JsError::new(&e.to_string())
}

/// What a call hands back: JSON, and the bytes its `{"$bytes":[offset,length]}` markers point into.
#[wasm_bindgen]
pub struct Message {
    json: String,
    bytes: Vec<u8>,
}

#[wasm_bindgen]
impl Message {
    /// The JSON.
    #[wasm_bindgen(getter)]
    #[must_use]
    pub fn json(&self) -> String {
        self.json.clone()
    }

    /// The byte buffer the JSON's markers point into.
    #[wasm_bindgen(getter)]
    #[must_use]
    pub fn bytes(&self) -> Vec<u8> {
        self.bytes.clone()
    }
}

impl From<(String, Vec<u8>)> for Message {
    fn from((json, bytes): (String, Vec<u8>)) -> Self {
        Self { json, bytes }
    }
}

/// The core, as a JS class.
#[wasm_bindgen]
pub struct Core(ensydo_core::Core);

#[wasm_bindgen]
impl Core {
    /// A core with nothing open.
    #[wasm_bindgen(constructor)]
    #[expect(clippy::new_without_default, reason = "a JS class has no Default")]
    #[must_use]
    pub fn new() -> Self {
        Self(ensydo_core::Core::new())
    }

    /// An event in (JSON and bytes), the requests out.
    ///
    /// # Errors
    /// When the input isn't an event.
    pub fn update(&mut self, json: &str, bytes: &[u8]) -> Result<Message, JsError> {
        let event = from_parts(json, bytes).map_err(|e: PartsError| js(&e))?;
        let requests = self.0.update(event);
        Ok(to_parts(&requests).map_err(|e| js(&e))?.into())
    }

    /// Answers request `id`; the requests that follow.
    ///
    /// # Errors
    /// When the input isn't an answer, or the request isn't open.
    pub fn resolve(&mut self, id: u32, json: &str, bytes: &[u8]) -> Result<Message, JsError> {
        let answer = from_parts(json, bytes).map_err(|e: PartsError| js(&e))?;
        let requests = self.0.resolve(id, answer).map_err(|e| js(&e))?;
        Ok(to_parts(&requests).map_err(|e| js(&e))?.into())
    }

    /// The view as JSON (a view carries no bytes).
    ///
    /// # Errors
    /// Never in practice (serializing the view can't fail).
    pub fn view(&self) -> Result<String, JsError> {
        Ok(to_parts(&self.0.view()).map_err(|e| js(&e))?.0)
    }
}
