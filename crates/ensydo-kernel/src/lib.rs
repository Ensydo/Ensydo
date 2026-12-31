#![forbid(unsafe_code)]
//! Ensydo's kernel: the parts of the TS core that needed byte parity with TS (keys, nesting,
//! the sync engine), ported module by module. Each public function names the TS it mirrors and the
//! fixtures that check it (crates/docs/porting.md).
//!
//! Like `ensydo-types`, it's inert for users until the switch: the apps keep running the TS core,
//! the WASM shim runs this crate only in tests.
//!
//! The shell hands in time and randomness ([`random::Random`]); nothing here reads a clock or the
//! OS's random source.

pub mod account;
pub mod activity;
pub mod agents;
pub mod api_keys;
pub mod areas;
pub mod backup;
pub mod calendar;
pub mod cold_path;
pub mod dates;
pub mod devices;
pub mod diff3;
pub mod encoding;
pub mod evening;
pub mod event_reminders;
pub mod export;
pub mod file_types;
pub mod files;
pub mod filters;
pub mod forge;
pub mod groups;
pub mod habits;
pub mod history;
pub mod hlc;
pub mod ids;
mod invite_times;
pub mod js;
pub mod keep;
pub mod keys;
pub mod late_lines;
pub mod legacy_labels;
pub mod link_titles;
pub mod links;
pub mod local_crypto;
pub mod matching;
pub mod members;
pub mod mentions;
pub mod merge;
pub mod money;
pub mod moved;
pub mod nesting;
pub mod nudge;
pub mod order;
pub mod own_edits;
pub mod page_title;
pub mod pq;
pub mod protocol_email;
pub mod protocol_groups;
pub mod quickadd;
pub mod random;
pub mod record_crypto;
pub mod redact;
pub mod rekey;
pub mod reminders;
pub mod repeat;
pub mod repo;
pub mod routine_place;
pub mod routines;
pub mod schema;
pub mod share_requests;
pub mod sharing;
pub mod shopping;
pub mod sodium;
mod sorted;
pub mod streak_reminder;
pub mod sync;
pub mod tags;
pub mod task_tree;
pub mod tasks;
pub mod view;
pub mod view_links;
pub mod watch;
pub mod zone;
