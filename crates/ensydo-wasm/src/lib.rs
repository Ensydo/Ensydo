//! The kernel's WASM binding: the ported kernel under the API of @ensydo/kernel (packages/kernel),
//! which the clients and the kernel's tests run on (crates/docs/wasm-shim.md).
//!
//! Each export is one export of a kernel module (packages/kernel/src/types). Its JS name is
//! `<module>__<export>`: the module's path without `.ts`, with `/` and `-` written `_`
//! (`sync/engine.ts` `applyPush` → `sync_engine__applyPush`; packages/kernel src/names.ts
//! `portName`). packages/kernel/dev/gen.ts writes the entry points from them and fails on an
//! export this crate lacks.
//!
//! Only the binding lives here: conversions between JS values and the kernel's types, and the
//! host (clock) the JS side provides. The logic is in the kernel crates.
#![forbid(unsafe_code)]

mod bind;
mod convert;
mod hlc;
mod host;
