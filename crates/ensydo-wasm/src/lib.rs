//! The WASM shim: the ported kernel under the TS core's API, so `packages/core`'s vitest tests run
//! against Rust (`shim/`, crates/AGENTS.md "The WASM shim").
//!
//! Each export stands in for one export of a core module. Its JS name is
//! `<module>__<export>`: the module's path under `packages/core/src` without `.ts`, with `/` and
//! `-` written `_` (`sync/engine.ts` `applyPush` → `sync_engine__applyPush`). The shim replaces
//! that export with it; every export without one throws "not ported" there. Porting a function
//! is adding its export here: the tests that only need ported code then pass, without a change to
//! them.
//!
//! Only the binding lives here: conversions between JS values and the kernel's types, and the
//! host (clock) the TS core reads itself. The logic is in the kernel crates.
#![forbid(unsafe_code)]

mod bind;
mod convert;
mod hlc;
mod host;
