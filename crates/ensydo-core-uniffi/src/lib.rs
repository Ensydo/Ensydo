#![forbid(unsafe_code)]
//! The core's native binding: [`Core`] as a UniFFI object over `ensydo_core::Core`. Events and
//! answers come in, and requests go out, as JSON plus one byte buffer (`ensydo_types::parts`,
//! the boundary encoding of `crates/docs/core-pattern.md`), the same face as `ensydo-core-wasm`.
//! Driven by a Kotlin JVM test in `kotlin/`.

use std::sync::Mutex;
use std::sync::mpsc;

use ensydo_types::parts::{from_parts, to_parts};

uniffi::setup_scaffolding!();

/// A refused call, as a Kotlin exception with a subclass per case, so a shell can follow the
/// driver contract (crates/docs/core-pattern.md) without reading messages.
#[derive(Debug, thiserror::Error, uniffi::Error)]
pub enum CoreError {
    /// The input isn't an event or an answer. The request stays open: answer it again with
    /// `failed`.
    #[error("{reason}")]
    Decode {
        /// What was wrong.
        reason: String,
    },
    /// The output couldn't be written (never in practice).
    #[error("{reason}")]
    Encode {
        /// What was wrong.
        reason: String,
    },
    /// No open request has this id: answered twice, or never asked. Log it, read the view.
    #[error("no open request {id}")]
    UnknownRequest {
        /// The id.
        id: u32,
    },
    /// The answer didn't fit the request; its flow ended. Log it, read the view.
    #[error("request {id} got the wrong kind of answer")]
    WrongAnswer {
        /// The id.
        id: u32,
    },
    /// A call panicked earlier and left the core unusable.
    #[error("the core is poisoned")]
    Poisoned,
}

impl From<ensydo_core::CoreError> for CoreError {
    fn from(e: ensydo_core::CoreError) -> Self {
        match e {
            ensydo_core::CoreError::UnknownRequest { id } => Self::UnknownRequest { id },
            ensydo_core::CoreError::WrongAnswer { id } => Self::WrongAnswer { id },
        }
    }
}

fn decode(e: &impl std::fmt::Display) -> CoreError {
    CoreError::Decode {
        reason: e.to_string(),
    }
}

fn encode(e: &impl std::fmt::Display) -> CoreError {
    CoreError::Encode {
        reason: e.to_string(),
    }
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

/// A call into the core, run on its thread.
type Job = Box<dyn FnOnce(&mut ensydo_core::Core) + Send>;

/// The core, as a Kotlin class. UniFFI objects are shared across threads (`Send + Sync`), but the
/// core isn't `Send`: the sync engine it hosts keeps `Rc`s and futures that aren't
/// (`crates/docs/core-pattern.md`, "Hosting the sync engine"). So the core lives on a thread of
/// its own and every call is sent there and waited for; only JSON and bytes cross. The lock keeps
/// one call at a time (the driver contract's rule 4). The thread ends with the object.
#[derive(uniffi::Object)]
pub struct Core(Mutex<mpsc::Sender<Job>>);

impl Core {
    /// Runs `f` on the core's thread and waits for what it returns. A core whose thread is gone
    /// (a call panicked) is poisoned.
    fn call<T: Send + 'static>(
        &self,
        f: impl FnOnce(&mut ensydo_core::Core) -> T + Send + 'static,
    ) -> Result<T, CoreError> {
        let jobs = self.0.lock().map_err(|_| CoreError::Poisoned)?;
        let (done, result) = mpsc::sync_channel(1);
        let job: Job = Box::new(move |core| {
            // The caller waits for it; if it's gone, there's no one to tell.
            let _sent = done.send(f(core));
        });
        jobs.send(job).map_err(|_| CoreError::Poisoned)?;
        result.recv().map_err(|_| CoreError::Poisoned)
    }
}

#[uniffi::export]
impl Core {
    /// A core with nothing open, on a thread of its own.
    #[uniffi::constructor]
    #[expect(clippy::new_without_default, reason = "a Kotlin class has no Default")]
    #[must_use]
    pub fn new() -> Self {
        let (jobs, inbox) = mpsc::channel::<Job>();
        std::thread::spawn(move || {
            let mut core = ensydo_core::Core::new();
            for job in inbox {
                job(&mut core);
            }
        });
        Self(Mutex::new(jobs))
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
        let event = from_parts(json, &bytes).map_err(|e| decode(&e))?;
        let requests = self.call(move |core| core.update(event))?;
        Ok(to_parts(&requests).map_err(|e| encode(&e))?.into())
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
        let answer = from_parts(json, &bytes).map_err(|e| decode(&e))?;
        let requests = self.call(move |core| core.resolve(id, answer))??;
        Ok(to_parts(&requests).map_err(|e| encode(&e))?.into())
    }

    /// The view as JSON (a view carries no bytes).
    ///
    /// # Errors
    /// When the core is poisoned.
    pub fn view(&self) -> Result<String, CoreError> {
        let view = self.call(|core| core.view())?;
        Ok(to_parts(&view).map_err(|e| encode(&e))?.0)
    }
}
