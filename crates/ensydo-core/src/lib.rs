#![forbid(unsafe_code)]
//! Ensydo's core: the apps' flows as state machines (`crates/docs/core-pattern.md`). A shell
//! sends [`Event`]s, carries out the [`Request`]s that come back, answers those with an id
//! ([`Core::resolve`]) and draws the [`View`]. No IO, no clock, no encoding: those are the
//! shell's and the binding crates' (`ensydo-core-wasm`, `ensydo-core-uniffi`).
//!
//! Like the kernel it builds on, inert for users until the switch.

pub mod boundary;
mod core;
pub mod feature;
pub mod features;
pub mod trace;

pub use boundary::{
    Answer, CoreError, Effect, PutRow, Request, RequestId, StorageAnswer, StorageOp, SyncOp, View,
    ViewError, ViewItem,
};
pub use core::{Core, Event, Model, OpenList, Waiting};
pub use feature::{Effects, WrongAnswer};
pub use trace::{Divergence, Input, Step, replay, run};
