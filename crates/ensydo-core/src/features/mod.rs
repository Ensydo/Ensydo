//! The features, one module each: its `Event`, its `Waiting`, and `update` and `resolve`
//! (`crates/docs/core-pattern.md`, "A feature").

pub mod account;
#[cfg(feature = "screens")]
pub mod add;
pub mod complete;
pub mod files;
pub mod list;
pub mod records;
pub mod sharing;
pub mod sync;
