#![forbid(unsafe_code)]
//! The trial slice of the core-pattern decision (`crates/docs/adr-001-core-pattern.md`): load a
//! list, complete a task, ask the shell to push. Built twice with the same behaviour, so the two
//! shapes can be compared on the same code:
//!
//! - [`own`]: our own pattern, `update(event)` returns effect requests with ids,
//!   `resolve(id, output)` answers one, continuations are explicit states.
//! - [`crux`]: the same with `crux_core` (its `App`, `Command` and async continuations).
//!
//! Both speak the same serializable boundary ([`boundary`]): what the shells see is identical, so
//! one TS and one Kotlin test drive both. The storage effects are the proposed async boundary
//! for `packages/core/src/sync/storage.ts` (`StorageAdapter`); see [`boundary::StorageOp`].
//!
//! A trial: nothing ships it. The record edit is simplified (no `setFields` stamping, no history
//! log); the kernel port (R4) owns the real one.

pub mod boundary;
pub mod crux;
pub mod logic;
pub mod own;

pub use boundary::{
    Effect, Event, Output, PutRow, Record, Request, StorageOp, StorageOutput, SyncOp, ViewItem,
    ViewModel,
};

/// What both cores offer a shell: events in, effect requests out, answers back in, a view.
///
/// Mirrors no TS: today the web app calls `packages/core` functions directly and awaits the
/// `StorageAdapter`; this is the shape that replaces those awaits.
pub trait TrialCore {
    /// Handles an event from the shell; returns the effects it asks for.
    fn update(&mut self, event: Event) -> Vec<Request>;
    /// Answers the request `id` with `output`; returns the effects that follow.
    ///
    /// # Errors
    /// [`ResolveError`] when no request has that id, or the output is of the wrong kind.
    fn resolve(&mut self, id: u32, output: Output) -> Result<Vec<Request>, ResolveError>;
    /// What the shell shows.
    fn view(&self) -> ViewModel;
}

/// Why an answer from the shell was refused.
#[derive(Debug, thiserror::Error, PartialEq, Eq)]
pub enum ResolveError {
    /// No open request has this id (answered twice, or never asked).
    #[error("no open request {0}")]
    Unknown(u32),
    /// The output doesn't fit the request (a storage answer to a render, ...).
    #[error("request {0} got an output of the wrong kind")]
    WrongOutput(u32),
}

/// A JSON face for either core, as both binding crates expose it: events, outputs and requests
/// cross the boundary as JSON strings (`boundary`'s serde shapes).
pub struct JsonCore<C: TrialCore> {
    core: C,
}

/// A JSON call that failed: bad JSON, or a refused answer.
#[derive(Debug, thiserror::Error)]
pub enum JsonError {
    /// The JSON didn't parse as the expected type.
    #[error("bad JSON: {0}")]
    Json(#[from] serde_json::Error),
    /// The answer was refused.
    #[error(transparent)]
    Resolve(#[from] ResolveError),
}

impl<C: TrialCore> JsonCore<C> {
    /// Wraps a core.
    pub fn new(core: C) -> Self {
        Self { core }
    }

    /// [`TrialCore::update`] with an [`Event`] as JSON; returns the requests as JSON.
    ///
    /// # Errors
    /// [`JsonError::Json`] when `event` isn't an [`Event`].
    pub fn update(&mut self, event: &str) -> Result<String, JsonError> {
        let requests = self.core.update(serde_json::from_str(event)?);
        Ok(serde_json::to_string(&requests)?)
    }

    /// [`TrialCore::resolve`] with an [`Output`] as JSON; returns the requests as JSON.
    ///
    /// # Errors
    /// [`JsonError`] when `output` isn't an [`Output`] or is refused.
    pub fn resolve(&mut self, id: u32, output: &str) -> Result<String, JsonError> {
        let requests = self.core.resolve(id, serde_json::from_str(output)?)?;
        Ok(serde_json::to_string(&requests)?)
    }

    /// [`TrialCore::view`] as JSON.
    ///
    /// # Errors
    /// Only if serialization fails, which a [`ViewModel`] can't.
    pub fn view(&self) -> Result<String, JsonError> {
        Ok(serde_json::to_string(&self.core.view())?)
    }
}
