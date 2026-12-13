#![forbid(unsafe_code)]
//! Ensydo's kernel: the parts of `packages/core` that need byte parity with TS (keys, nesting,
//! the sync engine), ported module by module. Each public function names the TS it mirrors and the
//! fixtures that check it (crates/AGENTS.md, "Porting from TS").
//!
//! Like `ensydo-types`, it's inert for users until the switch: the apps keep running the TS core,
//! the WASM shim runs this crate only in tests.
//!
//! The shell hands in time and randomness ([`random::Random`]); nothing here reads a clock or the
//! OS's random source.

pub mod encoding;
pub mod ids;
pub mod keys;
pub mod legacy_labels;
pub mod random;
pub mod sodium;
