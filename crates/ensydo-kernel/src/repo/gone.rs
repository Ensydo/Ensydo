//! An edit of a task that has just gone: another device moved it to another list (a new record,
//! which names the old one in `formerIds`), and that came with a sync between somebody asking for
//! the edit and its write. The edit goes to where the task is now (xPVCgqqw). A routine's too, once
//! this user moved it, on this device or another ([`habit_here`], 1gWBt7gI).

use std::collections::BTreeMap;

use super::{Result, fail, fields_of, str_field, truthy, type_of};
use crate::js::cmp_utf16;
use crate::merge::Obj;
use crate::moved::{former_ids, former_ids_in, set_by_move};
use crate::sorted::CollectSorted as _;
use crate::sync::engine::{EngineError, SyncEngine};
use crate::sync::shell::Shell;
use crate::sync::storage::{LocalRecord, StorageAdapter};
use crate::sync::transport::Transport;
use ensydo_types::protocol::{SpaceInfo, SpaceRole};
use serde_json::Value;

/// How often an edit looks for its task when that went just before the write.
pub(super) const LOOKS: usize = 5;

/// Whether an edit that ended as `done` is to look for its task again: the task was there when the
/// edit looked, and a sync dropped it before the write, which wrote nothing. `looks` counts them.
pub(crate) fn went<R>(done: &Result<R>, looks: &mut usize) -> bool {
    *looks += 1;
    *looks < LOOKS && matches!(done, Err(EngineError::Went(_)))
}

fn is_item(r: &LocalRecord) -> bool {
    r.payload.as_ref().is_some_and(|p| type_of(p) == "item")
}

/// Finds tasks by the ID an edit was asked for. What it takes to find a gone one (every record)
/// is read once, and only where the edit would fail otherwise.
#[derive(Default)]
pub(crate) struct Lookup {
    /// The user's lists and every record, once a task was gone.
    read: Option<(BTreeMap<String, SpaceInfo>, Vec<LocalRecord>)>,
}

impl Lookup {
    /// The record of the task `id`, or if it's gone, of the task it was moved to. Its ID is the
    /// one to write to. A record this device can't read (yet) isn't gone: nothing stands in for
    /// it.
    ///
    /// # Errors
    /// The storage's.
    pub(crate) async fn find<St: StorageAdapter, T: Transport, Sh: Shell>(
        &mut self,
        engine: &SyncEngine<St, T, Sh>,
        id: &str,
    ) -> Result<Option<LocalRecord>> {
        if let Some(there) = engine.storage.get(id).await? {
            return Ok(Some(there).filter(is_item));
        }
        if self.read.is_none() {
            let spaces = engine.spaces().await?;
            let spaces = spaces.into_iter().map(|s| (s.id.clone(), s)).collect_map();
            self.read = Some((spaces, engine.storage.all().await?));
        }
        Ok(self
            .read
            .as_ref()
            .and_then(|(spaces, all)| moved_from(spaces, all, id))
            .cloned())
    }

    /// [`Lookup::find`], an error for none.
    ///
    /// # Errors
    /// `No item …`; the storage's.
    pub(crate) async fn item<St: StorageAdapter, T: Transport, Sh: Shell>(
        &mut self,
        engine: &SyncEngine<St, T, Sh>,
        id: &str,
    ) -> Result<LocalRecord> {
        self.find(engine, id)
            .await?
            .ok_or_else(|| fail(format!("No item {id}")))
    }
}

/// [`Lookup::item`] for one task.
///
/// # Errors
/// `No item …`; the storage's.
pub(crate) async fn item_here<St: StorageAdapter, T: Transport, Sh: Shell>(
    engine: &SyncEngine<St, T, Sh>,
    id: &str,
) -> Result<LocalRecord> {
    Lookup::default().item(engine, id).await
}

/// [`Lookup::find`] for one task.
///
/// # Errors
/// The storage's.
pub(crate) async fn find_item<St: StorageAdapter, T: Transport, Sh: Shell>(
    engine: &SyncEngine<St, T, Sh>,
    id: &str,
) -> Result<Option<LocalRecord>> {
    Lookup::default().find(engine, id).await
}

/// Puts in place of each of `ids` that's gone the ID of the task it was moved to: for whoever reads
/// a task before writing it. One that's nowhere stays; two that are one task now become one.
///
/// # Errors
/// The storage's.
pub async fn ids_here<St: StorageAdapter, T: Transport, Sh: Shell>(
    engine: &SyncEngine<St, T, Sh>,
    ids: &mut Vec<String>,
) -> Result<()> {
    let mut lookup = Lookup::default();
    let mut here: Vec<String> = Vec::with_capacity(ids.len());
    for id in ids.drain(..) {
        let id = lookup.find(engine, &id).await?.map_or(id, |r| r.id);
        if !here.contains(&id) {
            here.push(id);
        }
    }
    *ids = here;
    Ok(())
}

/// [`ids_here`] for one task.
///
/// # Errors
/// The storage's.
pub async fn id_here<St: StorageAdapter, T: Transport, Sh: Shell>(
    engine: &SyncEngine<St, T, Sh>,
    id: &str,
) -> Result<String> {
    Ok(find_item(engine, id)
        .await?
        .map_or_else(|| id.to_owned(), |r| r.id))
}

/// The ID of what's there of a task added under `id`: `id` itself while there's a record of it
/// (also one this device can't read yet), else that of the task it was moved to; none where it's
/// nowhere. `create_item` only looks under the ID itself, as finding a moved one reads every
/// record; whoever adds one that may have been added before asks [`added_before`].
///
/// # Errors
/// The storage's.
pub async fn added_as<St: StorageAdapter, T: Transport, Sh: Shell>(
    engine: &SyncEngine<St, T, Sh>,
    id: &str,
) -> Result<Option<String>> {
    if engine.storage.get(id).await?.is_some() {
        return Ok(Some(id.to_owned()));
    }
    Ok(find_item(engine, id).await?.map(|r| r.id))
}

/// The IDs of the tasks a try to add was begun for (local meta, a JSON array, the newest last).
const BEGUN: &str = "addsBegun";
/// How many of them are kept.
const KEEP_BEGUN: usize = 200;

/// The ID of the task that's there from an earlier try to add it under `id`: as [`added_as`], but
/// without reading every record on a first try. None where there's none: then this counts as a
/// try, so call it right before adding.
///
/// # Errors
/// The storage's.
pub async fn added_before<St: StorageAdapter, T: Transport, Sh: Shell>(
    engine: &SyncEngine<St, T, Sh>,
    id: &str,
) -> Result<Option<String>> {
    if engine.storage.get(id).await?.is_some() {
        return Ok(Some(id.to_owned()));
    }
    let mut again = false;
    engine
        .storage
        .update_meta(BEGUN, &mut |kept| {
            // (Marks that can't be read are none: they never hold up an add.)
            let kept = kept.and_then(|k| serde_json::from_str::<Vec<Value>>(&k).ok());
            let mut begun = kept.unwrap_or_default();
            begun.retain(Value::is_string);
            again = begun.iter().any(|b| b.as_str() == Some(id));
            if again {
                return None;
            }
            begun.push(Value::from(id));
            let old = begun.len().saturating_sub(KEEP_BEGUN);
            Some(Value::from(begun.split_off(old)).to_string())
        })
        .await?;
    if again {
        added_as(engine, id).await
    } else {
        Ok(None)
    }
}

/// The ID of the routine that was `id` when an edit of it was asked for: `id` while there's a
/// record of it (also one this device can't read yet), else the one this user moved it to. One
/// that's nowhere stays.
///
/// Only this user's own habitPrefs say where it went: everyone who can edit a list can write any
/// ID into a routine's `formerIds` there, and the edit would go to them.
///
/// # Errors
/// The storage's.
pub async fn habit_here<St: StorageAdapter, T: Transport, Sh: Shell>(
    engine: &SyncEngine<St, T, Sh>,
    id: &str,
) -> Result<String> {
    if engine.storage.get(id).await?.is_some() {
        return Ok(id.to_owned());
    }
    let me = engine.personal_space();
    let own = engine.storage.by_space(me).await?;
    let to: Vec<String> = own
        .iter()
        .filter_map(|r| r.payload.as_ref())
        .filter_map(|p| habit_moved_from(p, id))
        .map(str::to_owned)
        .collect();
    if to.is_empty() {
        return Ok(id.to_owned());
    }
    let spaces = engine.spaces().await?;
    let viewed = |s: &str| {
        spaces
            .iter()
            .any(|i| i.id == s && i.role == SpaceRole::Viewer)
    };
    let there = engine.storage.get_many(&to).await?;
    Ok(there
        .into_iter()
        .flatten()
        .filter(|r| r.payload.as_ref().is_some_and(|p| type_of(p) == "habit"))
        .filter(|r| !viewed(&r.space_id))
        // Moved at once on two devices: one that's still only this user's first, then the same one
        // on every device (as `moved.rs` `routine_gone_to`).
        .min_by(|a, b| {
            (a.space_id != me)
                .cmp(&(b.space_id != me))
                .then_with(|| cmp_utf16(&a.id, &b.id))
        })
        .map_or_else(|| id.to_owned(), |r| r.id))
}

/// The routine that `p`, a record of the user's personal space, says they moved `id` to.
pub(crate) fn habit_moved_from<'a>(p: &'a Obj, id: &str) -> Option<&'a str> {
    (type_of(p) == "habitPrefs" && former_ids_in(p).any(|former| former == id))
        .then(|| str_field(fields_of(p), "habit"))
        .flatten()
}

/// What of `changes`, asked for the task `id`, is set on `record`, where it is now: all of it, but
/// after a move nothing the move itself sets (the old list's section, parent, order and people
/// mean nothing where it went).
#[must_use]
pub fn changes_here(id: &str, record: &str, changes: &Obj) -> Obj {
    let mut here = changes.clone();
    if id != record {
        here.retain(|name, _| !set_by_move("item", name));
    }
    here
}

/// The task that was moved from `id`. Of several (moved at once on two devices) one in a list only
/// this user is in comes first: members of a shared one could write any ID into `formerIds`. Then
/// one that isn't in the trash, then the same one on every device. Never one that can only be
/// viewed.
fn moved_from<'a>(
    spaces: &BTreeMap<String, SpaceInfo>,
    all: &'a [LocalRecord],
    id: &str,
) -> Option<&'a LocalRecord> {
    // A list the server doesn't know (not synced yet) is this user's own.
    let viewed = |s: &str| spaces.get(s).is_some_and(|s| s.role == SpaceRole::Viewer);
    let shared = |s: &str| spaces.get(s).is_some_and(|s| s.members > 1);
    let trashed = |r: &LocalRecord| {
        r.payload
            .as_ref()
            .is_some_and(|p| truthy(fields_of(p).get("deletedAt")))
    };
    all.iter()
        .filter(|r| is_item(r) && !viewed(&r.space_id))
        .filter(|r| former_ids(r).any(|former| former == id))
        .min_by(|a, b| {
            shared(&a.space_id)
                .cmp(&shared(&b.space_id))
                .then_with(|| trashed(a).cmp(&trashed(b)))
                .then_with(|| cmp_utf16(&a.id, &b.id))
        })
}
