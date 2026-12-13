//! Port of `packages/core/src/repo/trash.ts`, what the ported repo calls of it
//! ([`purge_items`]). Purging lists and what expired isn't ported yet.

use super::Result;
use super::comments::comments_of;
use crate::sync::engine::SyncEngine;
use crate::sync::shell::Shell;
use crate::sync::storage::StorageAdapter;
use crate::sync::transport::Transport;

/// `purgeItems`: deletes items for good, with their comments.
///
/// # Errors
/// The engine's.
pub async fn purge_items<St: StorageAdapter, T: Transport, Sh: Shell>(
    engine: &SyncEngine<St, T, Sh>,
    ids: &[String],
) -> Result<()> {
    let mut all = ids.to_vec();
    all.extend(
        comments_of(engine, ids, None)
            .await?
            .into_iter()
            .map(|c| c.id),
    );
    engine.purge(&all, &[], &[]).await
}
