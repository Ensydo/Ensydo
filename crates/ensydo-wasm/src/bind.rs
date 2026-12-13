//! The bindings of the kernel's modules, one file per TS module (crates/AGENTS.md, "The WASM
//! shim"), so the slices that port different modules don't touch the same lines.

mod encoding;
mod history;
mod ids;
mod keys;
mod legacy_labels;
mod merge;
mod moved;
mod quickadd;
mod record_crypto;
mod rekey;
mod schema;
mod sync;
