#![forbid(unsafe_code)]
//! The core's native binding: [`Core`] as a UniFFI object over `ensydo_core::Core`. Events and
//! answers come in, and requests go out, as JSON plus one byte buffer (`ensydo_types::parts`,
//! the boundary encoding of `crates/docs/core-pattern.md`), the same face as `ensydo-core-wasm`.
//! Driven by a Kotlin JVM test in `kotlin/`.

use std::sync::Mutex;

use ensydo_types::parts::{from_parts, to_parts};

uniffi::setup_scaffolding!();

/// A failed call, as a Kotlin exception.
#[derive(Debug, thiserror::Error, uniffi::Error)]
#[uniffi(flat_error)]
pub enum CoreError {
    /// Bad JSON or a refused answer.
    #[error("{0}")]
    Call(String),
    /// A call panicked earlier and left the core unusable.
    #[error("the core is poisoned")]
    Poisoned,
}

/// What a call hands back: JSON, and the bytes its `{"$bytes":[offset,length]}` markers point into.
#[derive(uniffi::Record)]
pub struct Message {
    /// The JSON.
    pub json: String,
    /// The byte buffer the JSON's markers point into.
    pub bytes: Vec<u8>,
}

impl From<(String, Vec<u8>)> for Message {
    fn from((json, bytes): (String, Vec<u8>)) -> Self {
        Self { json, bytes }
    }
}

fn call(e: &impl std::fmt::Display) -> CoreError {
    CoreError::Call(e.to_string())
}

/// The core, as a Kotlin class. UniFFI objects are shared (`Arc`), so it sits behind a lock.
#[derive(uniffi::Object)]
pub struct Core(Mutex<ensydo_core::Core>);

#[uniffi::export]
impl Core {
    /// A core with nothing open.
    #[uniffi::constructor]
    #[expect(clippy::new_without_default, reason = "a Kotlin class has no Default")]
    #[must_use]
    pub fn new() -> Self {
        Self(Mutex::new(ensydo_core::Core::new()))
    }

    /// An event in (JSON and bytes), the requests out.
    ///
    /// # Errors
    /// When the input isn't an event.
    #[expect(
        clippy::needless_pass_by_value,
        reason = "UniFFI makes a Kotlin ByteArray of a Vec<u8> only"
    )]
    pub fn update(&self, json: &str, bytes: Vec<u8>) -> Result<Message, CoreError> {
        let event = from_parts(json, &bytes).map_err(|e| call(&e))?;
        let requests = self
            .0
            .lock()
            .map_err(|_| CoreError::Poisoned)?
            .update(event);
        Ok(to_parts(&requests).map_err(|e| call(&e))?.into())
    }

    /// Answers request `id`; the requests that follow.
    ///
    /// # Errors
    /// When the input isn't an answer, or the request isn't open.
    #[expect(
        clippy::needless_pass_by_value,
        reason = "UniFFI makes a Kotlin ByteArray of a Vec<u8> only"
    )]
    pub fn resolve(&self, id: u32, json: &str, bytes: Vec<u8>) -> Result<Message, CoreError> {
        let answer = from_parts(json, &bytes).map_err(|e| call(&e))?;
        let requests = self
            .0
            .lock()
            .map_err(|_| CoreError::Poisoned)?
            .resolve(id, answer)
            .map_err(|e| call(&e))?;
        Ok(to_parts(&requests).map_err(|e| call(&e))?.into())
    }

    /// The view as JSON (a view carries no bytes).
    ///
    /// # Errors
    /// When the core is poisoned.
    pub fn view(&self) -> Result<String, CoreError> {
        let view = self.0.lock().map_err(|_| CoreError::Poisoned)?.view();
        Ok(to_parts(&view).map_err(|e| call(&e))?.0)
    }
}
