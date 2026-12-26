#![forbid(unsafe_code)]
//! Ensydo's core: the apps' flows as state machines (`crates/docs/core-pattern.md`). A shell
//! sends [`Event`]s, carries out the [`Request`]s that come back, answers those with an id
//! ([`Core::resolve`]) and draws the [`View`]. No IO, no clock, no encoding: those are the
//! shell's and the binding crates' (`ensydo-core-wasm`, `ensydo-core-uniffi`).
//!
//! Like the kernel it builds on, inert for users until the switch.

#[cfg(feature = "screens")]
pub mod ago;
#[cfg(any(feature = "markdown", feature = "screens"))]
mod ahead;
pub mod boundary;
mod compute;
mod core;
pub mod exec;
pub mod feature;
pub mod features;
#[cfg(feature = "markdown")]
pub mod markdown;
#[cfg(feature = "screens")]
pub mod meaning;
#[cfg(feature = "screens")]
pub mod screens;
pub mod trace;

pub use boundary::{
    Answer, Bytes, CachedCalendar, ComputeOp, Computed, CoreError, Effect, KeyPair, PutRow,
    Request, RequestId, RevOf, SecretKey, ServerOp, StorageOp, SyncOp, TransferOp, View, ViewError,
    ViewItem,
};
pub use compute::compute;
pub use core::{Core, Event, Model, OpenList, Waiting};
pub use feature::{Effects, WrongAnswer};
pub use features::sync::Secrets;
pub use trace::{Divergence, Input, Step, replay, replay_with, run, run_with};
