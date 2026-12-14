//! The bindings of the kernel's modules, one file per TS module (crates/AGENTS.md, "The WASM
//! shim"), so the slices that port different modules don't touch the same lines.

mod activity;
mod api_keys;
mod cold_path;
mod dates;
mod encoding;
mod evening;
mod file_types;
mod forge;
mod habits;
mod history;
mod ids;
mod keys;
mod legacy_labels;
mod links;
mod r#match;
mod merge;
mod money;
mod moved;
mod order;
mod own_edits;
mod quickadd;
mod record_crypto;
mod redact;
mod rekey;
mod repeat;
mod repo;
mod routines;
mod schema;
mod streak_reminder;
mod sync;
mod tags;
mod task_tree;
mod view;
