//! Port of `packages/core/src/repo/comments.ts`, what the ported repo calls of it
//! ([`comments_of`]). Writing comments isn't ported yet.

use indexmap::IndexSet;

use super::{Result, fields_of, str_field, type_of};
use crate::sync::engine::SyncEngine;
use crate::sync::shell::Shell;
use crate::sync::storage::{LocalRecord, StorageAdapter};
use crate::sync::transport::Transport;

/// `commentsOf`: the comments on the tasks `item_ids`, from `records` or else from storage
/// (`childrenOf`).
///
/// # Errors
/// Storage failures.
pub async fn comments_of<St: StorageAdapter, T: Transport, Sh: Shell>(
    engine: &SyncEngine<St, T, Sh>,
    item_ids: &[String],
    records: Option<Vec<LocalRecord>>,
) -> Result<Vec<LocalRecord>> {
    let ids: IndexSet<&str> = item_ids.iter().map(String::as_str).collect();
    let pool = match records {
        Some(r) => r,
        None => {
            let parents: Vec<String> = ids.iter().map(|s| (*s).to_owned()).collect();
            engine.storage.children_of(&parents).await?
        }
    };
    Ok(pool
        .into_iter()
        .filter(|r| {
            r.payload.as_ref().is_some_and(|p| {
                type_of(p) == "comment"
                    && str_field(fields_of(p), "item").is_some_and(|i| ids.contains(i))
            })
        })
        .collect())
}
