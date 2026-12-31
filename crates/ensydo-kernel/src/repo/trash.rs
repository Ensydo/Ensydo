//! Port of the TS core's `repo/trash.ts`: purging trashed lists and tasks, and what expired
//! in the trash. Tests: `sync/engine.test.ts` on the shim.

use crate::sorted::CollectSorted as _;
use std::collections::BTreeMap;

use indexmap::IndexSet;
use serde_json::Value;

use super::comments::comments_of;
use super::habits::habit_records_of;
use super::items::{descendant_ids, trash_tree};
use super::write::TRASH_DAYS;
use super::{DAY_MS, Result, fields_of, iso_string, parse_date, type_of};
use crate::js::{num_value, stringify, to_number};
use crate::merge::{Obj, max_t, time_of};
use crate::sync::engine::{QueuedPurge, SyncEngine, meta};
use crate::sync::shell::Shell;
use crate::sync::storage::{LocalRecord, StorageAdapter};
use crate::sync::transport::Transport;
use ensydo_types::protocol::SpaceRole;

/// `META_TRASH_SEEN`: per device, when it first saw each record in the trash (its `deletedAt`
/// then, and the time by this device's clock).
const META_TRASH_SEEN: &str = "trashSeen";

/// Types with a trash of their own that `purgeExpired` purges by themselves.
const PURGED: [&str; 8] = [
    "item",
    "section",
    "comment",
    "habit",
    "habitCategory",
    "calendar",
    "filter",
    "template",
];

/// `purgeItems`: deletes items for good, with their comments. Those first: deletions go out in
/// parts, and a device that hears of the task's alone takes the comment for one nobody had seen
/// (`commented_here`).
///
/// # Errors
/// The engine's.
pub async fn purge_items<St: StorageAdapter, T: Transport, Sh: Shell>(
    engine: &SyncEngine<St, T, Sh>,
    ids: &[String],
) -> Result<()> {
    let here = engine.storage.get_many(ids).await?;
    engine
        .may_change(here.iter().flatten().map(|r| r.space_id.as_str()))
        .await?;
    let comments = comments_of(engine, ids, None).await?;
    let mut all: Vec<String> = comments.into_iter().map(|c| c.id).collect();
    all.extend_from_slice(ids);
    engine.purge(&all, &[], &[]).await
}

/// `trashedOf`: the records of `ids` that are in the trash, of type `kind` ("item", "list"). A
/// Delete forever waits for its Undo to go: what was restored meanwhile (here, or on another
/// device) isn't to be deleted any more, nor what's in a list the user may only look at now, so
/// ask right before the purge.
///
/// # Errors
/// The storage's.
pub async fn trashed_of<St: StorageAdapter, T: Transport, Sh: Shell>(
    engine: &SyncEngine<St, T, Sh>,
    kind: &str,
    ids: &[String],
) -> Result<Vec<String>> {
    let may_write = engine.may_write().await?;
    Ok(engine
        .storage
        .get_many(ids)
        .await?
        .into_iter()
        .flatten()
        .filter(|r| {
            may_write.can(&r.space_id)
                && r.payload
                    .as_ref()
                    .is_some_and(|p| type_of(p) == kind && !deleted_at(p).is_empty())
        })
        .map(|r| r.id)
        .collect())
}

/// `takeBackCopy`: Undo of a copy the app made (a Duplicate, a repeating task's done one), `made`
/// its records' IDs, the copy's own first. Deleted for good, it takes along what anyone wrote in
/// it since (wfgdxuBA): so only one that's as it was made is, any other goes to the trash. One the
/// server may have goes there too, as another device may have written in it: it's deleted once a
/// sync has shown that none did ([`drop_taken_back`], fhuqhhzN).
///
/// # Errors
/// The engine's.
pub async fn take_back_copy<St: StorageAdapter, T: Transport, Sh: Shell>(
    engine: &SyncEngine<St, T, Sh>,
    made: &[String],
) -> Result<()> {
    take_back(engine, made, None).await
}

/// [`take_back_copy`]. `undone`: the done copy of a tick undone then, which stays where another
/// device ticked the same date later (`purge_undone`).
pub(super) async fn take_back<St: StorageAdapter, T: Transport, Sh: Shell>(
    engine: &SyncEngine<St, T, Sh>,
    made: &[String],
    undone: Option<&str>,
) -> Result<()> {
    let Some(copy) = made.first() else {
        return Ok(());
    };
    let mut ids = vec![copy.clone()];
    ids.extend(descendant_ids(engine, copy).await?);
    let mut as_made =
        ids.iter().all(|id| made.contains(id)) && comments_of(engine, &ids, None).await?.is_empty();
    for id in &ids {
        if let Some(p) = engine.storage.get(id).await?.and_then(|r| r.payload) {
            // Nobody ever edits who made it, so its time is the copy's own.
            as_made &= max_t(&p)? == time_of(&p, "createdBy");
        }
    }
    // (No comments, or it wouldn't be as it was made.)
    match undone {
        // Gone already: deleted on another device.
        None if engine.storage.get(copy).await?.is_none() => return Ok(()),
        Some(at) if as_made => return engine.purge_undone(copy, at).await,
        None if as_made && !engine.ever_synced().await? => return purge_items(engine, &ids).await,
        _ => {}
    }
    #[expect(clippy::cast_precision_loss, reason = "ms since 1970: below 2^53")]
    let now = engine.shell.wall() as f64;
    let gone = trash_tree(engine, copy, now).await?;
    if !as_made {
        return Ok(());
    }
    // After it: cut off in between, the copy stays in the trash.
    let taken = format!("{} {}", iso_string(now)?, gone.join(" "));
    engine
        .update_queue::<String>(meta::TAKEN_BACK, |mut list| {
            list.push(taken.clone());
            list
        })
        .await
}

/// Right after a pull: deletes for good the copies [`take_back_copy`] put in the trash, where that
/// showed that nobody did anything else to them (`meta::TAKEN_BACK`). Any other stays in the
/// trash, whole. The deletion goes out at once and is never queued: one that waited would take
/// along what was written meanwhile.
///
/// # Errors
/// The engine's.
pub(crate) async fn drop_taken_back<St: StorageAdapter, T: Transport, Sh: Shell>(
    engine: &SyncEngine<St, T, Sh>,
) -> Result<()> {
    let all = engine.queue::<String>(meta::TAKEN_BACK).await?;
    if all.is_empty() {
        return Ok(());
    }
    let unread = engine.storage.pending().await?;
    let may_write = engine.may_write().await?;
    let mut settled: Vec<&String> = Vec::new();
    for taken in &all {
        let ids: Vec<String> = taken.split(' ').skip(1).map(str::to_owned).collect();
        let found = engine.storage.get_many(&ids).await?;
        let there: Vec<&LocalRecord> = found.iter().flatten().collect();
        // For later: what can't be read yet may be a comment on it, and a viewer deletes nothing.
        if there
            .iter()
            .any(|r| !may_write.can(&r.space_id) || unread.iter().any(|u| r.space_id == u.space_id))
        {
            continue;
        }
        let mut untouched = there.len() == ids.len();
        for r in &there {
            untouched &= only_taken_back(std::slice::from_ref(taken), r)?;
        }
        // What was added to it: comments, and subtasks wherever they are.
        for r in engine.storage.children_of(&ids).await? {
            untouched &= ids.contains(&r.id);
        }
        if !untouched || engine.purge_now(&there).await? {
            settled.push(taken);
        }
    }
    if !settled.is_empty() {
        engine
            .update_queue::<String>(meta::TAKEN_BACK, |mut list| {
                list.retain(|t| !settled.contains(&t));
                list
            })
            .await?;
    }
    Ok(())
}

/// Whether a record is of a copy taken back (`noted`: `meta::TAKEN_BACK`), with nothing else done
/// to it since the app made it.
pub(crate) fn only_taken_back(noted: &[String], r: &LocalRecord) -> Result<bool> {
    let Some(p) = &r.payload else {
        return Ok(false);
    };
    let at = deleted_at(p);
    let noted = noted.iter().any(|t| {
        let mut words = t.split(' ');
        words.next() == Some(&*at) && words.any(|id| id == r.id)
    });
    Ok(noted && as_made_but_trashed(p)?)
}

/// Whether nothing but its `deletedAt` was changed in a copy since the app made it.
fn as_made_but_trashed(p: &Obj) -> Result<bool> {
    let made = time_of(p, "createdBy");
    let mut p = p.clone();
    if let Some(Value::Object(ts)) = p.get_mut("ts") {
        ts.insert("deletedAt".into(), Value::String(made.clone()));
    }
    Ok(max_t(&p)? == made)
}

/// `purgeList`: deletes a list, its items and its keys for good.
///
/// # Errors
/// The engine's.
pub async fn purge_list<St: StorageAdapter, T: Transport, Sh: Shell>(
    engine: &SyncEngine<St, T, Sh>,
    id: &str,
) -> Result<()> {
    engine.may_change([id]).await?;
    engine.delete_space(id).await
}

/// Finishes the deletions the app was closed in the middle of before this start: queued for the
/// server, with what they delete still here. Left so, it would still be in the trash, could be
/// restored and worked with, and would go for good with the next sync, with what was put in it since
/// (AfgZ1ESQ). A list that's out of the trash was restored that way: it stays. What's in a list the
/// user may only look at now is the sync's (`settle_viewed`), and doesn't hold up the others.
///
/// # Errors
/// The engine's.
pub(crate) async fn finish_cut_deletions<St: StorageAdapter, T: Transport, Sh: Shell>(
    engine: &SyncEngine<St, T, Sh>,
) -> Result<()> {
    let may_write = engine.may_write().await?;
    for id in engine.queue::<String>(meta::SPACE_DELETES).await? {
        let list = engine.storage.get(&id).await?;
        let restored = list
            .and_then(|l| l.payload)
            .is_some_and(|p| type_of(&p) == "list" && deleted_at(&p).is_empty());
        if restored {
            engine
                .update_queue::<String>(meta::SPACE_DELETES, |mut queue| {
                    queue.retain(|q| *q != id);
                    queue
                })
                .await?;
        } else if may_write.can(&id) && !engine.storage.by_space(&id).await?.is_empty() {
            engine.delete_space(&id).await?;
        }
    }
    // Not a move's: `finish_cut_moves` decides those. And only what's in the trash: other records
    // (a day's check-in) can be here again under the ID of a purged one.
    let queued: Vec<String> = engine
        .queue::<QueuedPurge>(meta::PURGES)
        .await?
        .into_iter()
        .filter(|q| q.copies.is_none())
        .map(|q| q.purge.id)
        .collect();
    if queued.is_empty() {
        return Ok(());
    }
    let mut ids: Vec<String> = Vec::new();
    let mut habits: Vec<String> = Vec::new();
    for r in engine
        .storage
        .get_many(&queued)
        .await?
        .into_iter()
        .flatten()
    {
        let Some(p) = r.payload.as_ref() else {
            continue;
        };
        let kind = type_of(p);
        if !PURGED.contains(&kind) || deleted_at(p).is_empty() || !may_write.can(&r.space_id) {
            continue;
        }
        if kind == "habit" {
            habits.push(r.id.clone());
        }
        ids.push(r.id);
    }
    if !habits.is_empty() {
        ids.extend(habit_records_of(engine, &habits, None).await?);
    }
    if ids.is_empty() {
        return Ok(());
    }
    purge_items(engine, &ids).await
}

/// `parseSeen`: the saved `trashSeen`, `{}` when it's missing or not an object.
fn parse_seen(saved: Option<&str>) -> Obj {
    match saved.filter(|s| !s.is_empty()) {
        None => Obj::new(),
        Some(s) => match serde_json::from_str::<Value>(s) {
            Ok(Value::Object(o)) => o,
            _ => Obj::new(),
        },
    }
}

/// A payload's `deletedAt`, empty if it has none.
fn deleted_at(p: &Obj) -> &str {
    fields_of(p)
        .get("deletedAt")
        .and_then(Value::as_str)
        .unwrap_or("")
}

/// What [`purge_expired`] deleted for good.
#[derive(Debug, Clone, PartialEq, Eq, Default)]
pub struct Expired {
    /// What it purged: tasks, lists and the rest, with the comments, logs and prefs that went
    /// along (`purgeExpired` returns how many).
    pub purged: Vec<String>,
    /// The records of the lists purged, for the screens to read again.
    pub in_lists: Vec<String>,
}

/// `purgeExpired`: purges what has been in the trash for more than TRASH_DAYS, by its
/// `deletedAt` and by when this device first saw it there (`now`, ms, by this device's clock).
/// Only where the user may: a shared list's owner deletes it, its editors purge in it. Spaces
/// the server doesn't know yet are the user's. Returns what it purged.
///
/// # Errors
/// The engine's.
pub async fn purge_expired<St: StorageAdapter, T: Transport, Sh: Shell>(
    engine: &SyncEngine<St, T, Sh>,
    now: f64,
) -> Result<Expired> {
    let cutoff = now - TRASH_DAYS * DAY_MS;
    let roles: BTreeMap<String, SpaceRole> = engine
        .spaces()
        .await?
        .into_iter()
        .map(|s| (s.id, s.role))
        .collect_map();
    let role = |space: &str| roles.get(space).copied().unwrap_or(SpaceRole::Owner);
    let seen = parse_seen(engine.storage.get_meta(META_TRASH_SEEN).await?.as_deref());
    let mut still_seen = Obj::new();
    let mut expired = |r: &LocalRecord, p: &Obj| -> bool {
        // `if (!deletedAt)`; a deletedAt that isn't a string never expires.
        let Some(deleted_at) = fields_of(p).get("deletedAt").and_then(Value::as_str) else {
            return false;
        };
        if deleted_at.is_empty() {
            return false;
        }
        let was = seen.get(&r.id).and_then(Value::as_array);
        let at = match was {
            Some(w) if w.first().and_then(Value::as_str) == Some(deleted_at) => w.get(1).cloned(),
            _ => Some(num_value(now)),
        };
        still_seen.insert(
            r.id.clone(),
            Value::Array(vec![
                Value::String(deleted_at.to_owned()),
                at.clone().unwrap_or(Value::Null),
            ]),
        );
        // `at < cutoff`: undefined never is.
        parse_date(deleted_at) < cutoff
            && at.is_some_and(|a| to_number(Some(&a)) < cutoff)
            && role(&r.space_id) != SpaceRole::Viewer
    };
    let mut items: Vec<String> = Vec::new();
    let mut lists: Vec<String> = Vec::new();
    let mut habits: Vec<String> = Vec::new();
    // The `deletedAt` each one goes for.
    let mut gone_at: BTreeMap<String, String> = BTreeMap::new();
    let records = engine.storage.trashed_or_filed().await?;
    for r in &records {
        let Some(p) = r.payload.as_ref() else {
            continue;
        };
        let kind = type_of(p);
        if kind == "list" && r.id == r.space_id && expired(r, p) && role(&r.id) == SpaceRole::Owner
        {
            lists.push(r.id.clone());
            gone_at.insert(r.id.clone(), deleted_at(p).to_owned());
        }
        if PURGED.contains(&kind) && expired(r, p) {
            items.push(r.id.clone());
            gone_at.insert(r.id.clone(), deleted_at(p).to_owned());
        }
    }
    // The records were read a while ago (`trashed_or_filed`): only what's in the trash still, as
    // it was then, goes. One restored meanwhile stays.
    let ids: Vec<String> = gone_at.keys().cloned().collect();
    let mut still: BTreeMap<String, LocalRecord> = BTreeMap::new();
    if !ids.is_empty() {
        for r in engine.storage.get_many(&ids).await?.into_iter().flatten() {
            // A newer version that waits for its key may be the restored one: nothing goes
            // before it can be read.
            let same = r.pending.is_none()
                && r.payload
                    .as_ref()
                    .is_some_and(|p| gone_at.get(&r.id).map(String::as_str) == Some(deleted_at(p)));
            if same {
                if r.payload.as_ref().is_some_and(|p| type_of(p) == "habit") {
                    habits.push(r.id.clone());
                }
                still.insert(r.id.clone(), r);
            }
        }
    }
    items.retain(|id| still.contains_key(id));
    lists.retain(|id| still.contains_key(id));
    // Comments go with their task, logs and habitPrefs with their habit.
    // Comments first, as in `purge_items`.
    let comments = comments_of(engine, &items, None).await?.into_iter();
    items = comments.map(|c| c.id).chain(items).collect();
    // (Reads every record: only when a habit goes.)
    if !habits.is_empty() {
        items.extend(habit_records_of(engine, &habits, None).await?);
    }
    if !items.is_empty() {
        let unique: Vec<String> = items
            .iter()
            .cloned()
            .collect::<IndexSet<_>>()
            .into_iter()
            .collect();
        engine.purge(&unique, &[], &[]).await?;
    }
    let mut in_lists: Vec<String> = Vec::new();
    for id in &lists {
        let records = engine.storage.by_space(id).await?;
        in_lists.extend(records.into_iter().map(|r| r.id).filter(|r| r != id));
        engine.delete_space(id).await?;
    }
    for id in items.iter().chain(&lists) {
        still_seen.shift_remove(id);
    }
    engine
        .storage
        .set_meta(META_TRASH_SEEN, &stringify(&Value::Object(still_seen)))
        .await?;
    items.extend(lists);
    Ok(Expired {
        purged: items,
        in_lists,
    })
}

#[cfg(test)]
mod tests {
    use super::parse_seen;

    #[test]
    fn parse_seen_takes_only_an_object() {
        assert!(parse_seen(None).is_empty());
        assert!(parse_seen(Some("")).is_empty());
        assert!(parse_seen(Some("not json")).is_empty());
        assert!(parse_seen(Some("5")).is_empty());
        assert!(parse_seen(Some("null")).is_empty());
        assert_eq!(parse_seen(Some(r#"{"a":["x",1]}"#)).len(), 1);
    }
}
