//! The bindings of the kernel's modules, one file per TS module (crates/AGENTS.md, "The WASM
//! shim"), so the slices that port different modules don't touch the same lines.

// One `mod` per file in src/bind/, written by build.rs (crates/AGENTS.md, "Module lists").
include!(concat!(env!("OUT_DIR"), "/bind_modules.rs"));
