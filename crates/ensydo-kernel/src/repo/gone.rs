//! An edit of a task that has just gone: another device moved it to another list (a new record,
//! which names the old one in `formerIds`), and that came with a sync between somebody asking for
//! the edit and its write. The edit goes to where the task is now (xPVCgqqw).

use std::collections::BTreeMap;

use super::{Result, fail, type_of};
use crate::js::cmp_utf16;
use crate::moved::former_ids;
use crate::sorted::CollectSorted as _;
use crate::sync::engine::SyncEngine;
use crate::sync::shell::Shell;
use crate::sync::storage::{LocalRecord, StorageAdapter};
use crate::sync::transport::Transport;
use ensydo_types::protocol::{SpaceInfo, SpaceRole};

fn is_item(r: &LocalRecord) -> bool {
    r.payload.as_ref().is_some_and(|p| type_of(p) == "item")
}

/// The record of the task `id`, or if it's gone, of the task it was moved to. Its ID is the one
/// to write to.
///
/// # Errors
/// `No item …`; the storage's.
pub(crate) async fn item_here<St: StorageAdapter, T: Transport, Sh: Shell>(
    engine: &SyncEngine<St, T, Sh>,
    id: &str,
) -> Result<LocalRecord> {
    find_item(engine, id)
        .await?
        .ok_or_else(|| fail(format!("No item {id}")))
}

/// [`item_here`], `None` for no item.
///
/// # Errors
/// The storage's.
pub(crate) async fn find_item<St: StorageAdapter, T: Transport, Sh: Shell>(
    engine: &SyncEngine<St, T, Sh>,
    id: &str,
) -> Result<Option<LocalRecord>> {
    match engine.storage.get(id).await? {
        Some(r) if r.payload.is_some() => Ok(Some(r).filter(is_item)),
        gone => moved_from(engine, id, gone.map(|r| r.space_id).as_deref()).await,
    }
}

/// The task that was moved from `id`, which was in `space`. Of several (moved at once on two
/// devices) the one in that list, as `rejoin_moved` picks it; then one in a list only this user is
/// in, before one of a shared list, whose members could write any ID into `formerIds`; else the
/// same one on every device. Never one that can only be viewed.
///
/// Reads every record, but only where the edit would fail otherwise.
async fn moved_from<St: StorageAdapter, T: Transport, Sh: Shell>(
    engine: &SyncEngine<St, T, Sh>,
    id: &str,
    space: Option<&str>,
) -> Result<Option<LocalRecord>> {
    // A list the server doesn't know (not synced yet) is this user's own.
    let spaces: BTreeMap<String, SpaceInfo> = engine
        .spaces()
        .await?
        .into_iter()
        .map(|s| (s.id.clone(), s))
        .collect_map();
    let viewed = |s: &str| spaces.get(s).is_some_and(|s| s.role == SpaceRole::Viewer);
    let shared = |s: &str| spaces.get(s).is_some_and(|s| s.members > 1);
    let rank = |r: &LocalRecord| (Some(r.space_id.as_str()) != space, shared(&r.space_id));
    let all = engine.storage.all().await?;
    Ok(all
        .into_iter()
        .filter(|r| is_item(r) && !viewed(&r.space_id))
        .filter(|r| former_ids(r).any(|former| former == id))
        .min_by(|a, b| rank(a).cmp(&rank(b)).then_with(|| cmp_utf16(&a.id, &b.id))))
}
