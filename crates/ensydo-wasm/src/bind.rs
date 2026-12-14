//! The bindings of the kernel's modules, one file per TS module (crates/AGENTS.md, "The WASM
//! shim"), so the slices that port different modules don't touch the same lines.

mod cold_path;
mod dates;
mod encoding;
mod file_types;
mod habits;
mod history;
mod ids;
mod keys;
mod legacy_labels;
mod links;
mod r#match;
mod merge;
mod moved;
mod order;
mod quickadd;
mod record_crypto;
mod rekey;
mod repeat;
mod repo;
mod repo_calendars;
mod repo_comments;
mod repo_filters;
mod repo_marks;
mod repo_settings;
mod repo_shown;
mod repo_subtask_sections;
mod repo_trash;
mod routines;
mod schema;
mod streak_reminder;
mod sync;
mod sync_open;
mod tags;
mod task_tree;
mod view;
