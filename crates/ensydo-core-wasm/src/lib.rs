#![forbid(unsafe_code)]
//! The core's web binding: [`Core`] as a JS class over `ensydo_core::Core`. Events and answers
//! come in, and requests go out, as JSON plus one byte buffer (`ensydo_types::parts`, the
//! boundary encoding of `crates/docs/core-pattern.md`). Driven by
//! `packages/kernel/test/rust-core.test.ts`.

use ensydo_core::CoreError;
use ensydo_types::parts::{PartsError, from_parts, to_parts};
use serde_json::json;
use wasm_bindgen::prelude::*;

// A refused call is an Error whose message is JSON with an `error` code, so a shell can follow
// the driver contract (crates/docs/core-pattern.md) without reading prose:
// - `decode`: the input isn't an event or an answer; the request stays open, answer it again
//   with `failed`.
// - `encode`: the output couldn't be written (never in practice).
// - `unknownRequest`, `wrongAnswer` (with `id`): the core refused the answer; log it, read the view.

fn decode(e: &PartsError) -> JsError {
    JsError::new(&json!({ "error": "decode", "message": e.to_string() }).to_string())
}

fn encode(e: &PartsError) -> JsError {
    JsError::new(&json!({ "error": "encode", "message": e.to_string() }).to_string())
}

fn refused(e: &CoreError) -> JsError {
    JsError::new(&serde_json::to_string(e).unwrap_or_else(|_| e.to_string()))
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

/// Runs a computation the core asked for (`{"effect":"compute","op":…}`, JSON and bytes, as the
/// core sent it): its answer out, for `Core.resolve` under the request's id. Argon2id takes
/// seconds on a slow device: call it in a worker (the web's KDF worker), never on the main thread
/// nor through the [`Core`] object.
///
/// # Errors
/// `decode` when the input isn't a computation.
#[wasm_bindgen]
pub fn compute(json: &str, bytes: &[u8]) -> Result<Message, JsError> {
    let op: ensydo_core::ComputeOp = from_parts(json, bytes).map_err(|e| decode(&e))?;
    let answer = ensydo_core::compute(op);
    Ok(to_parts(&answer).map_err(|e| encode(&e))?.into())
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
    /// `decode` when the input isn't an event.
    pub fn update(&mut self, json: &str, bytes: &[u8]) -> Result<Message, JsError> {
        let event = from_parts(json, bytes).map_err(|e| decode(&e))?;
        let requests = self.0.update(event);
        Ok(to_parts(&requests).map_err(|e| encode(&e))?.into())
    }

    /// Answers request `id`; the requests that follow.
    ///
    /// # Errors
    /// `decode` when the input isn't an answer; `unknownRequest` or `wrongAnswer` when the core
    /// refuses it.
    pub fn resolve(&mut self, id: u32, json: &str, bytes: &[u8]) -> Result<Message, JsError> {
        let answer = from_parts(json, bytes).map_err(|e| decode(&e))?;
        let requests = self.0.resolve(id, answer).map_err(|e| refused(&e))?;
        Ok(to_parts(&requests).map_err(|e| encode(&e))?.into())
    }

    /// The view as JSON (a view carries no bytes).
    ///
    /// # Errors
    /// Never in practice (serializing the view can't fail).
    pub fn view(&self) -> Result<String, JsError> {
        Ok(to_parts(&self.0.view()).map_err(|e| encode(&e))?.0)
    }
}
