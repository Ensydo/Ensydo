//! The features, one module each: its `Event`, its `Waiting`, and `update` and `resolve`
//! (`crates/docs/core-pattern.md`, "A feature").

#[cfg(feature = "screens")]
pub mod access;
pub mod account;
#[cfg(feature = "screens")]
pub mod add;
#[cfg(feature = "screens")]
pub mod batch;
#[cfg(feature = "screens")]
pub mod calendar;
#[cfg(feature = "screens")]
pub mod checklist;
#[cfg(feature = "screens")]
pub mod comments;
pub mod complete;
pub mod files;
pub mod list;
#[cfg(feature = "screens")]
pub mod lists;
pub mod records;
#[cfg(feature = "screens")]
pub mod reminder;
#[cfg(feature = "screens")]
pub mod routine;
#[cfg(feature = "screens")]
pub mod settings;
#[cfg(feature = "screens")]
pub mod shared;
pub mod sharing;
pub mod sync;
#[cfg(feature = "screens")]
pub mod updates;
#[cfg(feature = "screens")]
pub mod usage;
#[cfg(feature = "screens")]
pub mod when;
