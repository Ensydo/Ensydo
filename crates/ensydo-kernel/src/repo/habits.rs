//! Port of `packages/core/src/repo/habits.ts`, what the ported repo calls of it
//! ([`habit_records_of`]). Habits themselves aren't ported yet.

use indexmap::IndexSet;

use super::{Result, fields_of, str_field, type_of};
use crate::sync::engine::SyncEngine;
use crate::sync::shell::Shell;
use crate::sync::storage::{LocalRecord, StorageAdapter};
use crate::sync::transport::Transport;

/// `habitRecordsOf`: the records that go with these habits: their logs and this user's
/// habitPrefs, from `records` or else from storage.
///
/// # Errors
/// Storage failures.
pub async fn habit_records_of<St: StorageAdapter, T: Transport, Sh: Shell>(
    engine: &SyncEngine<St, T, Sh>,
    ids: &[String],
    records: Option<&[LocalRecord]>,
) -> Result<Vec<String>> {
    let set: IndexSet<&str> = ids.iter().map(String::as_str).collect();
    let owned;
    let pool = match records {
        Some(r) => r,
        None => {
            owned = engine.storage.all().await?;
            &owned
        }
    };
    Ok(pool
        .iter()
        .filter(|r| {
            r.payload.as_ref().is_some_and(|p| {
                matches!(type_of(p), "habitLog" | "habitPrefs")
                    && str_field(fields_of(p), "habit").is_some_and(|h| set.contains(h))
            })
        })
        .map(|r| r.id.clone())
        .collect())
}
