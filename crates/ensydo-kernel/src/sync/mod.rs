//! Port of `packages/core/src/sync/`: the sync engine and what it stands on. The shell provides
//! storage ([`storage::StorageAdapter`]), the server ([`transport::Transport`]) and the rest
//! ([`shell::Shell`]); the kernel names no async runtime.

pub mod engine;
pub mod gate;
pub mod open;
pub mod shell;
pub mod storage;
pub mod transport;
pub mod trash_mark;
