//! Port of part of the TS core's `sync/engine.ts`: taking in what a pull brought. Decrypting
//! (`decryptAll`), merging into what's stored (`mergeStored`, `mergeIncoming`), records a move
//! left behind (`checkMoves`, `keepForMoved`) and the versions kept pending (`retryPending`).

use crate::sorted::CollectSorted as _;
use std::borrow::Cow;
use std::cell::Cell;
use std::collections::{BTreeMap, BTreeSet, VecDeque};
use std::future::poll_fn;

use ensydo_types::protocol::{MAX_PAYLOAD_BYTES, ServerRecord, SpaceInfo, SpaceKind, SpaceRole};
use indexmap::{IndexMap, IndexSet};
use serde_json::Value;
use zeroize::Zeroizing;

use super::ahead::Ahead;
use super::deletions::older_than;
use super::keyring::MayWrite;
use super::{
    CrowdedOut, EngineError, MERGE_IN_STEPS, MoveBase, OPEN_BATCH, QueuedPurge, RESCUED_TYPES,
    RecordRef, Rescued, Result, SyncEngine, meta, parse_key_id, space_key_id,
};
use crate::js::{cmp_utf16, stringify_fields};
use crate::keys::occurrence_record_id;
use crate::merge::{
    MergeError, Obj, Strategy, base_in_common, fields_merged_by, keep_moved_on, max_t, merge_base,
    merge_payloads, merge_restored, payloads_equal, set_fields, time_of,
};
use crate::moved::{CarriedText, carried_names, carried_once};
use crate::record_crypto::DecryptionError;
use crate::repo::items::MAX_FORMER_IDS;
use crate::repo::lists::list_payload;
use crate::schema::is_personal_only;
use crate::sync::open::{OpenJob, OpenResult};
use crate::sync::shell::{Received, Shell};
use crate::sync::storage::{Abort, LocalRecord, Steps, StorageAdapter, StorageError, made_here};
use crate::sync::transport::Transport;
use crate::sync::trash_mark::trash_parent_id;

/// What `mergeStored` takes: the server's record by ID, with its payload (`None`: can't be
/// merged yet).
pub(crate) type Ready = IndexMap<String, (ServerRecord, Option<Obj>)>;

fn kind(p: &Obj) -> &str {
    p.get("type").and_then(Value::as_str).unwrap_or("")
}

fn field<'p>(p: &'p Obj, name: &str) -> Option<&'p Value> {
    p.get("fields")?.as_object()?.get(name)
}

/// The IDs a task had before (`formerIds`).
fn former(p: &Obj) -> Vec<Value> {
    let ids = field(p, "formerIds").and_then(Value::as_array);
    ids.cloned().unwrap_or_default()
}

/// A non-empty string, as JS's truthiness takes it.
fn truthy_str(v: Option<&Value>) -> Option<&str> {
    v.and_then(Value::as_str).filter(|s| !s.is_empty())
}

fn space_kind_name(kind: SpaceKind) -> &'static str {
    match kind {
        SpaceKind::Personal => "personal",
        SpaceKind::List => "list",
        SpaceKind::Profile => "profile",
    }
}

/// Whether the server's version `r` is under an older version of its list's key than the copy
/// here, `cur` (9RlP1tPL). No app of ours writes that: a device without the newer key can't
/// merge the server's copy, so its push conflicts until it has the key, and then goes out under
/// it. A copy with unsent changes may name a newer key than the server's copy ever had (`write`
/// gives it the newest), so another member's edit under the older one still merges with it; not
/// into a member record, which says who gets the list's next key.
fn under_older_key(cur: &LocalRecord, r: &ServerRecord) -> bool {
    let Some(payload) = &cur.payload else {
        return false;
    };
    if cur.space_id != r.space_id || (cur.dirty && kind(payload) != "member") {
        return false;
    }
    match (parse_key_id(&cur.key_id), parse_key_id(&r.key_id)) {
        (Some((held_in, held)), Some((space, version))) => held_in == space && version < held,
        _ => false,
    }
}

/// What a record under its space's own ID can be: the list, or the profile.
fn own_kind(kind: &str) -> bool {
    matches!(kind, "list" | "profile")
}

/// A list with no name and the oldest time there is: what a device shows for a list whose own
/// record holds something else, so its tasks stay reachable. Any real version wins over it.
fn unnamed_list() -> Obj {
    let mut values = Obj::new();
    values.insert("name".into(), "".into());
    values.insert("order".into(), "a0".into());
    list_payload(&values, "0000000000000")
}

/// The repeating tasks among `ready`, by the ID of the completed copy of the day each is on: one
/// that has moved on since that day was finished isn't found by it. Without the copies that came
/// themselves.
fn finished_days(ready: &Ready) -> Result<IndexMap<String, (&str, &Obj)>> {
    let mut days = IndexMap::new();
    for (id, (r, payload)) in ready {
        let Some(p) = payload.as_ref().filter(|p| kind(p) == "item") else {
            continue;
        };
        let date = field(p, "start").and_then(|s| s.get("date")?.as_str());
        if let Some(date) = date
            && field(p, "repeat").is_some_and(Value::is_object)
        {
            let copy = occurrence_record_id(id, date, &time_of(p, "start"))?;
            if !ready.contains_key(&copy) {
                days.insert(copy, (r.space_id.as_str(), p));
            }
        }
    }
    Ok(days)
}

/// A completed copy made here that the server isn't known to have (`cur`), with the texts of its
/// `task` as another device synced it before that day was finished there: merged line by line from
/// the version the copy started from, which moves along, so that both devices' copies start from
/// the same one. (What a push without an answer sent of it stays noted in `sent`: if it did
/// arrive, that's what the server's merges from.)
/// `None`: nothing to change.
fn with_texts_of(
    cur: LocalRecord,
    (space_id, task): (&str, &Obj),
) -> std::result::Result<Option<LocalRecord>, MergeError> {
    let (Some(p), Some(base)) = (&cur.payload, &cur.synced) else {
        return Ok(None);
    };
    if cur.seq > 0
        || !cur.dirty
        || cur.space_id != space_id
        || kind(p) != "item"
        || truthy_str(field(p, "deletedAt")).is_some()
    {
        return Ok(None);
    }
    let merged = merge_payloads(p, task, Some(base))?;
    let (mut payload, mut synced) = (p.clone(), base.clone());
    for name in fields_merged_by("item", Strategy::Text) {
        for (to, from) in [(&mut payload, &merged), (&mut synced, task)] {
            let set = [(name.to_owned(), field(from, name).cloned())];
            *to = set_fields(to, &set, &mut |_: &str| time_of(from, name))?;
        }
    }
    if payload == *p && synced == *base {
        return Ok(None);
    }
    Ok(Some(LocalRecord {
        payload: Some(payload),
        synced: Some(synced),
        rev: cur.rev + 1,
        ..cur
    }))
}

/// `pauseForPage().then(hold)`: what `modifyInSteps` does between its steps. What `hold` threw
/// is kept in `failed`, for the engine to fail with rather than the storage's error.
struct HoldSteps<'e, St, T, Sh> {
    engine: &'e SyncEngine<St, T, Sh>,
    held: &'e Cell<i64>,
    failed: Option<EngineError>,
}

impl<St: StorageAdapter, T: Transport, Sh: Shell> Steps for HoldSteps<'_, St, T, Sh> {
    async fn pause(&mut self) -> std::result::Result<(), StorageError> {
        self.engine.shell.pause_for_page().await;
        self.engine.hold_for_merge(self.held).await.map_err(|e| {
            let message = e.to_string();
            self.failed = Some(e);
            StorageError(message)
        })
    }
}

/// What [`SyncEngine::leave_ticked`] found.
#[derive(Default)]
pub(crate) struct Ticked {
    /// Ticked by another device since the undo.
    pub stay: Vec<ServerRecord>,
    /// Not readable here yet.
    pub unread: IndexSet<String>,
}

/// The queued purges: each ID with the space it's deleted from.
fn purges_by_id(queue: Vec<QueuedPurge>) -> BTreeMap<String, String> {
    queue
        .into_iter()
        .map(|p| (p.purge.id, p.purge.space_id))
        .collect_map()
}

impl<St: StorageAdapter, T: Transport, Sh: Shell> SyncEngine<St, T, Sh> {
    /// `hold` (in `mergeStored`): waits for the shell's `beforeMerge`, and counts how long.
    ///
    /// # Errors
    /// What `beforeMerge` threw ([`EngineError::Shell`]); the wait isn't counted then.
    async fn hold_for_merge(&self, held: &Cell<i64>) -> Result<()> {
        let began = self.wall();
        self.shell.before_merge(held.get()).await?;
        let waited = (self.wall() - began).max(0);
        held.set(held.get() + waited);
        #[expect(clippy::cast_precision_loss, reason = "ms of waiting, far below 2^53")]
        let waited_ms = waited as f64;
        self.st().held_ms += waited_ms;
        Ok(())
    }

    /// `mergeStored`: merges incoming records into what's stored, telling `onReceived` what
    /// changed. Returns those left out as purged here meanwhile (`purgedHere`).
    ///
    /// A merge that fails aborts the storage transaction (TS throws inside it: [`Abort`]); its
    /// error is kept (per record: a retried call for that record clears it) and returned rather
    /// than the abort's. In steps, the steps written before stay, as in TS.
    pub(crate) async fn merge_stored(&self, ready: &Ready) -> Result<IndexSet<String>> {
        // By ID: a storage transaction that's retried calls back again.
        let mut received: IndexMap<String, Received> = IndexMap::new();
        let mut purged: IndexSet<String> = IndexSet::new();
        // By ID, as `received`: a retried call for one record must not clear another's error.
        let mut failed: IndexMap<String, EngineError> = IndexMap::new();
        // Copies here with changes that give way as a whole. They're kept (Rescued) before they're
        // written over, in a round of their own: a merge that ends early has lost none.
        let mut displaced: IndexMap<String, LocalRecord> = IndexMap::new();
        let mut kept: IndexMap<String, LocalRecord> = IndexMap::new();
        let days = finished_days(ready)?;
        let mut ids: Vec<String> = ready.keys().chain(days.keys()).cloned().collect();
        let may_write = self.may_write().await?;
        // Only where a task says that notes were brought over to it.
        let named = (ready.values()).any(|(_, payload)| {
            payload
                .as_ref()
                .is_some_and(|p| !carried_names(p).is_empty())
        });
        let carried = if named {
            self.carried_texts().await?
        } else {
            Vec::new()
        };
        // (Before the merge reads what's stored: what's written meanwhile is merged with.)
        let held = Cell::new(0_i64);
        self.hold_for_merge(&held).await?;
        self.clock_past(ready.values().filter_map(|(_, payload)| payload.as_ref()))
            .await?;
        loop {
            let mut merge =
                |cur: Option<LocalRecord>, id: &str| -> Result<Option<LocalRecord>, Abort> {
                    let Some((r, payload)) = ready.get(id) else {
                        let (Some(cur), Some(task)) = (cur, days.get(id).copied()) else {
                            return Ok(None);
                        };
                        failed.shift_remove(id);
                        // (Not told as received: the task itself is, with the same change.)
                        return with_texts_of(cur, task).map_err(|e| {
                            failed.insert(id.to_owned(), e.into());
                            Abort
                        });
                    };
                    // (Called again for a record when its write is retried, or done again: the last
                    // counts.)
                    purged.shift_remove(id);
                    received.shift_remove(id);
                    failed.shift_remove(id);
                    displaced.shift_remove(id);
                    // Purged here since this pull's records came (receive looked for queued purges
                    // before)
                    let here = self.st().purged_here.get(id).cloned();
                    if let Some(space) = here.filter(|_| cur.is_none()) {
                        if space == r.space_id {
                            purged.insert(id.to_owned());
                        } else {
                            self.leave_out(&space, &r.space_id, id);
                        }
                        return Ok(None);
                    }
                    // Another tab pulls into the same storage: it noted this one, this engine
                    // won't. What either noted isn't all there is.
                    if cur.as_ref().is_some_and(|c| c.seq >= r.seq) {
                        self.st().first_pull = false;
                    }
                    let mut gave_way = None;
                    let (next, fresh) = match self.merge_incoming(
                        cur.as_ref(),
                        r,
                        payload.as_ref(),
                        &may_write,
                        &carried,
                        &mut gave_way,
                    ) {
                        Ok(Some(next)) => next,
                        Ok(None) => return Ok(None),
                        Err(e) => {
                            failed.insert(id.to_owned(), e);
                            return Err(Abort);
                        }
                    };
                    // (Changed again since it was kept: kept again as it is now.)
                    if let Some(old) = gave_way.filter(|old| old.dirty)
                        && kept.get(id) != Some(&old)
                    {
                        displaced.insert(id.to_owned(), old);
                        return Ok(None);
                    }
                    if fresh && let Some(after) = &next.payload {
                        received.insert(
                            id.to_owned(),
                            Received {
                                space_id: next.space_id.clone(),
                                id: id.to_owned(),
                                // Not what another space held under the same ID (a squatted one, see
                                // mergeIncoming).
                                before: cur
                                    .as_ref()
                                    .filter(|c| c.space_id == next.space_id)
                                    .and_then(|c| c.payload.clone()),
                                after: after.clone(),
                                seq: Some(r.seq),
                            },
                        );
                    }
                    Ok(Some(next))
                };
            // Many at once (a pulled page): in steps, so the app's main thread isn't held for the
            // whole page (a0A0osC8: ~200 ms frames per page on a phone catching up). (Each step
            // reads what's stored again as it writes: modifyInSteps.)
            let mut stepped = None;
            if ids.len() >= MERGE_IN_STEPS {
                let mut steps = HoldSteps {
                    engine: self,
                    held: &held,
                    failed: None,
                };
                stepped = self
                    .storage
                    .modify_in_steps(&ids, &mut merge, &mut steps)
                    .await;
                // What `beforeMerge` threw between steps, as TS's caller sees it.
                if let Some(e) = steps.failed {
                    return Err(e);
                }
            }
            let done = match stepped {
                Some(result) => result,
                None => self.storage.modify(&ids, &mut merge).await,
            };
            // The merge's own error, as TS's caller sees what was thrown, rather than the abort.
            if let Some((_, e)) = std::mem::take(&mut failed).into_iter().next() {
                return Err(e);
            }
            done?;
            if displaced.is_empty() {
                break;
            }
            let old: Vec<LocalRecord> = displaced.values().cloned().collect();
            self.keep_changed(&old, &BTreeSet::new(), false).await?;
            ids = displaced.keys().cloned().collect();
            kept.extend(std::mem::take(&mut displaced));
        }
        self.note_crowded_out().await?;
        if !self.st().unanswered.is_empty() {
            let mut st = self.st();
            for id in ready.keys() {
                st.unanswered.remove(id);
            }
        }
        let received: Vec<Received> = received.into_values().collect();
        self.check_moves(&received).await?;
        // Only against a server that says which records it has in the trash: against an older
        // one every trashed record would look unmarked, and devices would push them to each
        // other.
        if !received.is_empty() && self.st().server_marks {
            let marks: Vec<(Received, bool)> = received
                .iter()
                .map(|x| {
                    let trashed = ready
                        .get(&x.id)
                        .is_some_and(|(r, _)| r.trashed == Some(true));
                    (x.clone(), trashed)
                })
                .collect();
            self.heal_trash_marks(&marks).await?;
        }
        if self.st().first_pull {
            // All of them, also those that changed nothing here (written here the same meanwhile).
            for (id, (_, payload)) in ready {
                if crate::rekey::may_need_rekey(id, payload.as_ref()) {
                    self.st().rekey_candidates.insert(id.clone());
                }
            }
        }
        for x in &received {
            if crate::rekey::may_need_rekey(&x.id, Some(&x.after)) {
                self.st().rekey_candidates.insert(x.id.clone());
            }
            // A list's ID key came (or changed), or someone's first member or habit log record:
            // what this device holds of the list's under other IDs is looked at again.
            let key_came = kind(&x.after) == "list"
                && truthy_str(field(&x.after, "idKey")).is_some()
                && x.before.as_ref().is_none_or(|b| {
                    kind(b) != "list" || field(b, "idKey") != field(&x.after, "idKey")
                });
            if key_came || (x.before.is_none() && matches!(kind(&x.after), "member" | "habitLog")) {
                self.st().rekey_spaces.insert(x.space_id.clone());
            }
        }
        if received
            .iter()
            .any(|x| matches!(kind(&x.after), "key" | "contact"))
        {
            self.keys_changed();
        }
        for x in &received {
            let replaced = kind(&x.after) == "key"
                && x.before
                    .as_ref()
                    .is_some_and(|b| kind(b) == "key" && b.get("key") != x.after.get("key"));
            if replaced
                && let (Some(space), Some(version)) = (
                    x.after.get("spaceId").and_then(Value::as_str),
                    x.after.get("version").and_then(Value::as_u64),
                )
            {
                self.key_replaced(space, version).await?;
            }
        }
        if !received.is_empty() {
            self.shell.on_received(&received);
        }
        Ok(purged)
    }

    /// Stores what the merge left out for its ID, for when that is free ([`Self::let_in`]).
    async fn note_crowded_out(&self) -> Result<()> {
        let new = std::mem::take(&mut self.st().crowded_out);
        if new.is_empty() {
            return Ok(());
        }
        self.update_queue::<CrowdedOut>(meta::CROWDED_OUT, |mut all| {
            for (held, space, id) in &new {
                match all
                    .iter_mut()
                    .find(|c| c.held == *held && c.space == *space)
                {
                    Some(c) if c.ids.contains(id) => {}
                    Some(c) => c.ids.push(id.clone()),
                    None => all.push(CrowdedOut {
                        held: held.clone(),
                        space: space.clone(),
                        ids: vec![id.clone()],
                    }),
                }
            }
            all
        })
        .await
    }

    /// Leaves out what the server has as `id` in `space`, as `held` has that ID here (or had, and
    /// its deletion is still to go out).
    fn leave_out(&self, held: &str, space: &str, id: &str) {
        let left = (held.to_owned(), space.to_owned(), id.to_owned());
        self.st().crowded_out.insert(left);
    }

    /// Single records went (deleted for good, moved): where another list's record had to give way to
    /// one of them, that list is pulled again from the start, within this sync. Whether any was.
    /// Each ID once, until it's left out again, so nobody who takes others' IDs keeps a device
    /// pulling.
    pub(super) async fn let_in_freed(&self) -> Result<bool> {
        if std::mem::replace(&mut self.st().none_freed, true) {
            return Ok(false);
        }
        let all = self.queue::<CrowdedOut>(meta::CROWDED_OUT).await?;
        let ids: Vec<String> = all.iter().flat_map(|c| c.ids.iter().cloned()).collect();
        if ids.is_empty() {
            return Ok(false);
        }
        let here: BTreeMap<String, String> = self
            .storage
            .get_many(&ids)
            .await?
            .into_iter()
            .flatten()
            .map(|r| (r.id, r.space_id))
            .collect_map();
        // (Read after what's here: a purge is queued before its record goes.)
        let mut going = purges_by_id(self.queue(meta::PURGES).await?);
        going.extend(self.st().purged_here.clone());
        let waits = |held: &String, id: &String| match here.get(id) {
            Some(space) => space == held,
            None => going.contains_key(id),
        };
        let again: BTreeSet<String> = all
            .iter()
            .filter(|c| {
                let free = |id: &String| !waits(&c.held, id) && here.get(id) != Some(&c.space);
                c.ids.iter().any(free)
            })
            .map(|c| c.space.clone())
            .collect_set();
        // Still to go out, or to get a new ID (`revive`): looked at again then.
        if ids.iter().any(|id| going.contains_key(id)) || !self.st().to_revive.is_empty() {
            self.st().none_freed = false;
        }
        // First, so that a sync that ends in between still pulls them.
        if !again.is_empty() {
            self.refetch(&again.iter().cloned().collect::<Vec<_>>())
                .await?;
        }
        self.update_queue::<CrowdedOut>(meta::CROWDED_OUT, |mut list| {
            for c in &mut list {
                let was = all.iter().find(|w| w.held == c.held && w.space == c.space);
                let looked = was.map_or(&[][..], |w| &w.ids);
                c.ids
                    .retain(|id| !looked.contains(id) || waits(&c.held, id));
            }
            list
        })
        .await?;
        Ok(!again.is_empty())
    }

    /// Once for each device that synced before this version: its lists are pulled again from the
    /// start, for what was left out there without a note of it ([`CrowdedOut::ids`]).
    pub(super) async fn pull_left_out(&self) -> Result<()> {
        let done = self.storage.get_meta(meta::LEFT_OUT_PULLED).await?;
        if done.is_some_and(|s| !s.is_empty()) {
            return Ok(());
        }
        let cursors = self.cursors().await?;
        let lists: Vec<String> = cursors
            .keys()
            .filter(|id| **id != self.personal_space())
            .cloned()
            .collect();
        if !lists.is_empty() {
            self.refetch(&lists).await?;
        }
        self.storage.set_meta(meta::LEFT_OUT_PULLED, "1").await?;
        Ok(())
    }

    /// The space `gone` isn't here any more: those whose records had to give way to its own are
    /// pulled again from the start, within this sync. Once for each space that goes, so nobody
    /// who takes others' IDs keeps a device pulling.
    pub(super) async fn let_in(&self, gone: &str) -> Result<()> {
        let all = self.queue::<CrowdedOut>(meta::CROWDED_OUT).await?;
        if !all.iter().any(|c| c.held == gone || c.space == gone) {
            return Ok(());
        }
        let again: Vec<String> = all
            .into_iter()
            .filter(|c| c.held == gone && c.space != gone)
            .map(|c| c.space)
            .collect();
        if !again.is_empty() {
            self.st().start_over.extend(again.iter().cloned());
            self.refetch(&again).await?;
        }
        self.update_queue::<CrowdedOut>(meta::CROWDED_OUT, |mut all| {
            all.retain(|c| c.held != gone && c.space != gone);
            all
        })
        .await
    }

    /// Notes `lost` on a task again: the IDs of copies joined into it (`moved/join.rs`) that a merge
    /// left out, as another device joined a third copy into it at the same time and the last list
    /// of IDs wins. Without them, what's still changed under those IDs would find nothing.
    async fn keep_former(&self, space_id: &str, id: &str, lost: &[Value]) -> Result<()> {
        let viewer = |s: &SpaceInfo| s.id == space_id && s.role == SpaceRole::Viewer;
        if self.spaces().await?.iter().any(viewer) {
            return Ok(());
        }
        let Some(r) = self.storage.get(id).await? else {
            return Ok(());
        };
        let clock = self.edit_clock();
        let r = RecordRef {
            space_id: space_id.to_owned(),
            id: id.to_owned(),
            key_id: r.key_id,
        };
        let noted = self.write_many(
            std::slice::from_ref(&r),
            |cur, _| {
                let Some(cur) = cur.filter(|c| kind(c) == "item") else {
                    return Err(EngineError::Other(format!("No item {id}")));
                };
                let there = former(cur);
                let mut all = lost.to_vec();
                all.retain(|id| !there.contains(id));
                if all.is_empty() || all.len() + there.len() > MAX_FORMER_IDS {
                    return Ok(cur.clone());
                }
                all.extend(there);
                let set = [("formerIds".to_owned(), Some(Value::Array(all)))];
                Ok(set_fields(cur, &set, &mut |p: &str| clock(p))?)
            },
            false,
        );
        match noted.await {
            // No reason to stop the sync: too large, or gone meanwhile.
            Err(e @ (EngineError::RecordTooLarge { .. } | EngineError::Other(_))) => {
                self.shell.warn(&format!("Former IDs of {id}: {e}"));
                Ok(())
            }
            done => done,
        }
    }

    /// `checkMoves`: whether records a sync brought need a look for what a move left behind
    /// (`movesToCheck`): a moved task new here, or a comment or subtask new here whose task
    /// isn't.
    pub(crate) async fn check_moves(&self, received: &[Received]) -> Result<()> {
        let mut refs: IndexSet<String> = IndexSet::new();
        let mut logs: IndexMap<String, String> = IndexMap::new();
        for Received {
            space_id,
            id,
            before,
            after: p,
            ..
        } in received
        {
            // A moved routine by its own ID too: check-ins left behind are found from it
            // (`may_have_left_behind`). Its habitPrefs may be here before they say it was moved.
            if matches!(kind(p), "habit" | "habitPrefs") {
                let known = before.as_ref().map(former).unwrap_or_default();
                let mut new = former(p);
                new.retain(|id| !known.contains(id));
                if !new.is_empty() {
                    self.st().moves_to_check.insert(id.clone());
                    let new = new.iter().filter_map(Value::as_str).map(str::to_owned);
                    self.st().moves_to_check.extend(new);
                }
            }
            if let Some(before) = before {
                let mut lost = former(before);
                lost.retain(|id| !former(p).contains(id));
                if !lost.is_empty() && kind(p) == "item" {
                    self.keep_former(space_id, id, &lost).await?;
                }
                continue;
            }
            if kind(p) == "item"
                && let Some(former) = field(p, "formerIds").and_then(Value::as_array)
            {
                for id in former.iter().filter_map(Value::as_str) {
                    self.st().moves_to_check.insert(id.to_owned());
                }
            }
            // Check-ins, which may be of a routine that isn't here (below).
            if kind(p) == "habitLog"
                && let Some(habit) = truthy_str(field(p, "habit"))
            {
                logs.insert(id.clone(), habit.to_owned());
            }
            let reference = match kind(p) {
                "comment" => truthy_str(field(p, "item")),
                "item" => truthy_str(field(p, "parent")),
                _ => None,
            };
            if let Some(reference) = reference
                && !self.st().moves_to_check.contains(reference)
            {
                refs.insert(reference.to_owned());
            }
        }
        if !logs.is_empty() {
            let habits: Vec<String> = logs.values().cloned().collect();
            let found = self.storage.get_many(&habits).await?;
            for (id, habit) in logs.into_keys().zip(found) {
                if habit.is_none() {
                    self.st().moves_to_check.insert(id);
                }
            }
        }
        if refs.is_empty() {
            return self.store_moves_to_check().await;
        }
        let ids: Vec<String> = refs.into_iter().collect();
        let found = self.storage.get_many(&ids).await?;
        for (id, r) in ids.iter().zip(found) {
            if r.is_none() {
                self.st().moves_to_check.insert(id.clone());
            }
        }
        self.store_moves_to_check().await
    }

    /// `receive`: decrypts server records and merges them into local storage.
    pub(crate) async fn receive(&self, records: &[ServerRecord]) -> Result<()> {
        if records.is_empty() {
            return Ok(());
        }
        // Key records first: everything else needs them.
        let (mut ordered, others): (Vec<&ServerRecord>, Vec<&ServerRecord>) =
            records.iter().partition(|r| r.key_id == "master");
        ordered.extend(others);
        self.leave_ticked(records).await?;
        let purging = purges_by_id(self.queue(meta::PURGES).await?);
        let deleting: BTreeSet<String> = self
            .queue::<String>(meta::SPACE_DELETES)
            .await?
            .into_iter()
            .collect_set();
        // Deleted here, and the server doesn't know yet: don't bring it back.
        let wanted: Vec<&ServerRecord> = ordered
            .iter()
            .copied()
            .filter(|r| !purging.contains_key(&r.id) && !deleting.contains(&r.space_id))
            .collect();
        // (`&& r.ciphertext`: a Uint8Array is truthy even when empty, and a record here always
        // has one.)
        let purged_ones: Vec<ServerRecord> = ordered
            .iter()
            .copied()
            .filter(|r| purging.contains_key(&r.id))
            .cloned()
            .collect();
        self.keep_for_moved(&purged_ones).await?;
        // Another list's record under that ID isn't what was deleted: it's for once that's gone.
        for r in &purged_ones {
            if let Some(held) = purging.get(&r.id).filter(|s| **s != r.space_id) {
                self.leave_out(held, &r.space_id, &r.id);
            }
        }
        self.note_crowded_out().await?;
        // Written per group (a big one in parts, mergeStored), not per record: each write makes
        // the app re-read what it changed. Key records first: the others are decrypted with the
        // keys in them.
        let (master, others): (Vec<&ServerRecord>, Vec<&ServerRecord>) =
            wanted.iter().copied().partition(|r| r.key_id == "master");
        self.merge_all(&master).await?;
        self.merge_all(&others).await?;
        self.drop_purged_meanwhile(&wanted, &purging).await
    }

    /// Takes out again what another tab purged between `receive`'s look at the queue (`purging`) and
    /// the write: `purged_here` knows only this tab's purges. A moved comment that came back this
    /// way was taken along beside its copy by the next move, so it was there twice (wfgdxuBA). What
    /// came with it and hangs on it is looked at, as nothing else says that its task is gone.
    async fn drop_purged_meanwhile(
        &self,
        received: &[&ServerRecord],
        purging: &BTreeMap<String, String>,
    ) -> Result<()> {
        let mut since = purges_by_id(self.queue(meta::PURGES).await?);
        since.retain(|id, _| !purging.contains_key(id));
        let late: BTreeMap<String, ServerRecord> = received
            .iter()
            .filter(|r| since.get(&r.id) == Some(&r.space_id))
            .map(|r| (r.id.clone(), (*r).clone()))
            .collect_map();
        if late.is_empty() {
            return Ok(());
        }
        self.keep_for_moved(&late.values().cloned().collect::<Vec<_>>())
            .await?;
        // As received only: one changed here since stays. (And keys: others are read with them.)
        let back: Vec<LocalRecord> = self
            .storage
            .get_many(&late.keys().cloned().collect::<Vec<_>>())
            .await?
            .into_iter()
            .flatten()
            .filter(|c| {
                !c.dirty
                    && c.payload.as_ref().is_none_or(|p| kind(p) != "key")
                    && late
                        .get(&c.id)
                        .is_some_and(|r| r.seq == c.seq && r.space_id == c.space_id)
            })
            .collect();
        // Before they're gone here, as in `drop_purged`.
        self.note_checkins_of(&back, |id| late.contains_key(id))
            .await?;
        self.look_at_moves(&back.iter().map(|c| c.id.clone()).collect::<Vec<_>>())
            .await?;
        let back: Vec<(String, u64)> = back.into_iter().map(|c| (c.id, c.rev)).collect();
        self.storage.remove_unchanged(&back).await?;
        Ok(())
    }

    /// Newer versions of finished copies whose tick was undone here, the purge still queued
    /// (`QueuedPurge.undone`): one another device ticked after the undo stays (`stay`):
    /// its purge is dropped, as the task is on its next date by that later tick too. Of the
    /// others the purge goes for the version now known; of one not readable here yet (`unread`)
    /// it waits.
    pub(crate) async fn leave_ticked(&self, records: &[ServerRecord]) -> Result<Ticked> {
        let mut out = Ticked::default();
        if records.is_empty() {
            return Ok(out);
        }
        let undone: BTreeMap<String, (String, String)> = self
            .queue::<QueuedPurge>(meta::PURGES)
            .await?
            .into_iter()
            .filter_map(|p| Some((p.purge.id, (p.purge.space_id, p.undone?))))
            .collect_map();
        let there: Vec<&ServerRecord> = records
            .iter()
            .filter(|r| undone.get(&r.id).is_some_and(|(s, _)| *s == r.space_id))
            .collect();
        if there.is_empty() {
            return Ok(out);
        }
        let payloads = self.decrypt_all(&there).await?;
        let mut stay: BTreeSet<String> = BTreeSet::new();
        let mut known: BTreeMap<String, u64> = BTreeMap::new();
        for (r, payload) in there.into_iter().zip(payloads) {
            let Some(payload) = payload else {
                out.unread.insert(r.id.clone());
                known.insert(r.id.clone(), older_than(r.seq));
                continue;
            };
            let ticked = time_of(&payload, "completedAt");
            if undone
                .get(&r.id)
                .is_some_and(|(_, at)| cmp_utf16(&ticked, at).is_gt())
            {
                stay.insert(r.id.clone());
                out.stay.push(r.clone());
            } else {
                known.insert(r.id.clone(), r.seq);
            }
        }
        self.st().purged_here.retain(|id, _| !stay.contains(id));
        self.update_queue::<QueuedPurge>(meta::PURGES, |queue| {
            queue
                .into_iter()
                .filter(|p| p.undone.is_none() || !stay.contains(&p.purge.id))
                .map(|mut p| {
                    if p.undone.is_some()
                        && let Some(&seq) = known.get(&p.purge.id)
                    {
                        p.purge.base_seq = Some(seq);
                    }
                    p
                })
                .collect()
        })
        .await?;
        Ok(out)
    }

    /// The texts of repeating tasks that were moved or deleted here since a day was finished
    /// (`records`, which aren't stored again), for the finished copies of that day: as
    /// [`Self::merge_stored`] does with the tasks that stay.
    async fn texts_to_finished(&self, records: &[ServerRecord]) -> Result<()> {
        let all: Vec<&ServerRecord> = records.iter().collect();
        let payloads = self.decrypt_all(&all).await?;
        let ready: Ready = (records.iter().zip(payloads))
            .map(|(r, payload)| (r.id.clone(), (r.clone(), payload)))
            .collect();
        let days = finished_days(&ready)?;
        let ids: Vec<String> = days.keys().cloned().collect();
        let here = self.storage.get_many(&ids).await?;
        let ids: Vec<String> = (ids.into_iter().zip(here))
            .filter_map(|(id, r)| r.map(|_| id))
            .collect();
        if ids.is_empty() {
            return Ok(());
        }
        self.clock_past(days.values().map(|(_, task)| *task))
            .await?;
        let mut failed = None;
        let done = self
            .storage
            .modify(&ids, &mut |cur, id| {
                let (Some(cur), Some(&task)) = (cur, days.get(id)) else {
                    return Ok(None);
                };
                with_texts_of(cur, task).map_err(|e| {
                    failed = Some(e);
                    Abort
                })
            })
            .await;
        if let Some(e) = failed {
            return Err(e.into());
        }
        done?;
        Ok(())
    }

    /// `keepForMoved`: newer versions of records a move here purged, which the server still has:
    /// what other devices changed since the version the move copied is kept (`Rescued`) for
    /// `rejoinMoved` to bring to the copy, as if it had been changed here. Otherwise the purge
    /// would throw it away. Returns those not readable here yet.
    pub(crate) async fn keep_for_moved(
        &self,
        records: &[ServerRecord],
    ) -> Result<IndexSet<String>> {
        let mut unread: IndexSet<String> = IndexSet::new();
        if records.is_empty() {
            return Ok(unread);
        }
        self.texts_to_finished(records).await?;
        let bases: BTreeMap<String, MoveBase> = self
            .queue::<MoveBase>(meta::MOVE_BASES)
            .await?
            .into_iter()
            .map(|b| (b.id.clone(), b))
            .collect_map();
        let newer: Vec<&ServerRecord> = records
            .iter()
            .filter(|r| {
                bases
                    .get(&r.id)
                    .is_some_and(|base| base.space_id == r.space_id && r.seq > base.seq)
            })
            .collect();
        if newer.is_empty() {
            return Ok(unread);
        }
        let payloads = self.decrypt_all(&newer).await?;
        #[expect(clippy::cast_precision_loss, reason = "a ms timestamp, far below 2^53")]
        let at = self.wall() as f64;
        // Changes still waiting to go to the copy are replaced by these: then from what was
        // copied. What was changed here after the copy (local) stays apart.
        let waiting: BTreeSet<String> = self
            .rescued()
            .await?
            .into_iter()
            .filter(|k| k.local != Some(true))
            .map(|k| k.id)
            .collect_set();
        let mut kept: Vec<Rescued> = Vec::new();
        let mut seen: BTreeMap<String, Obj> = BTreeMap::new();
        let mut built_on: BTreeMap<String, Obj> = BTreeMap::new();
        for (r, payload) in newer.iter().zip(payloads) {
            // Not readable here yet (written under a key version this device doesn't have yet):
            // its purge waits until it is (heldPurges), or what was changed there would be lost.
            let Some(payload) = payload else {
                unread.insert(r.id.clone());
                continue;
            };
            let Some(base) = bases.get(&r.id) else {
                continue;
            };
            let from = if waiting.contains(&r.id) {
                None
            } else {
                base.seen.as_ref()
            };
            let changed = match from {
                Some(from) => {
                    let from_base = merge_base(from)?;
                    crate::moved::changed_since(&payload, from, Some(&from_base))?
                }
                // This device's own push, whose answer it never got: what was copied was written on
                // it, so what the copy no longer has of it was changed here (Zyx6h8Tk).
                None => {
                    let sent = self.sent_base(&r.id, &base.sent, &payload)?;
                    let unknown = match &sent {
                        // (Its `seq` may be a version that came after the copy was made.)
                        None if made_here(0, base.synced.as_ref(), &base.sent) => {
                            Some(base_in_common(&base.payload, &payload)?)
                        }
                        _ => None,
                    };
                    let synced = (sent.as_ref().or(base.synced.as_ref())).or(unknown.as_ref());
                    let changed = crate::moved::changed_since(&payload, &base.payload, synced)?;
                    built_on.extend(sent.map(|sent| (r.id.clone(), sent)));
                    changed
                }
            };
            seen.insert(r.id.clone(), payload);
            if let Some(changed) = changed {
                kept.push(Rescued {
                    id: r.id.clone(),
                    space_id: r.space_id.clone(),
                    key_id: r.key_id.clone(),
                    payload: changed.payload,
                    synced: Some(changed.synced),
                    at,
                    context: None,
                    partial: Some(true),
                    local: None,
                    copies: None,
                    restored: None,
                });
            }
        }
        // Kept before they count as seen: a sync that ends in between looks at them again.
        if !kept.is_empty() {
            self.add_rescued(kept).await?;
        }
        let seqs: BTreeMap<String, u64> = newer
            .iter()
            .filter(|r| !unread.contains(&r.id))
            .map(|r| (r.id.clone(), r.seq))
            .collect_map();
        self.update_queue::<MoveBase>(meta::MOVE_BASES, |list| {
            list.into_iter()
                .map(|b| match seqs.get(&b.id) {
                    Some(&seq) => MoveBase {
                        seq,
                        seen: seen.get(&b.id).cloned().or(b.seen.clone()),
                        synced: built_on.get(&b.id).cloned().or(b.synced.clone()),
                        // What's there now is newer than any of them.
                        sent: Vec::new(),
                        ..b
                    },
                    None => b,
                })
                .collect()
        })
        .await?;
        // Those not readable yet: of an older version, never the one there. The server then leaves
        // the record and hands it back with every sync, until it can be read here.
        let older: BTreeMap<&str, u64> = newer
            .iter()
            .filter(|r| unread.contains(&r.id))
            .map(|r| (r.id.as_str(), older_than(r.seq)))
            .collect_map();
        self.update_queue::<QueuedPurge>(meta::PURGES, |queue| {
            queue
                .into_iter()
                .map(|mut p| {
                    // A move's without a base copied a version it didn't know the server had (the
                    // push's answer was lost). From now on it does: without a base, the purge
                    // would take what others synced to the record since (AfgZ1ESQ).
                    let first = p.purge.base_seq.is_none() && p.copies.is_some();
                    if let Some(&seq) = seqs.get(&p.purge.id)
                        && (first || p.purge.base_seq.is_some_and(|b| b != 0))
                    {
                        p.purge.base_seq = Some(seq);
                    } else if first && let Some(&seq) = older.get(p.purge.id.as_str()) {
                        p.purge.base_seq = Some(seq);
                    }
                    p
                })
                .collect()
        })
        .await?;
        Ok(unread)
    }

    /// `mergeAll`: decrypts a group of records and merges them into local storage in one go.
    pub(crate) async fn merge_all(&self, records: &[&ServerRecord]) -> Result<()> {
        if records.is_empty() {
            return Ok(());
        }
        let payloads = self.decrypt_all(records).await?;
        // Two lists may have records under one ID (one is a restored copy of the other): the last one
        // goes in first, as if the others came with a page of their own after it, so neither takes
        // the other's place unnoticed.
        let mut passes: Vec<Ready> = Vec::new();
        for (r, payload) in records.iter().zip(payloads) {
            let mut next = Some(((*r).clone(), payload));
            for pass in &mut passes {
                let Some(entry) = next.take() else { break };
                let space = entry.0.space_id.clone();
                next = pass
                    .insert(entry.0.id.clone(), entry)
                    .filter(|(was, _)| was.space_id != space);
            }
            if let Some(entry) = next {
                passes.push(Ready::from_iter([(entry.0.id.clone(), entry)]));
            }
        }
        for incoming in &passes {
            let purged = self.merge_stored(incoming).await?;
            // A move here may have copied them: what's newer goes to the copy, as receive does.
            if !purged.is_empty() {
                let again: Vec<ServerRecord> = purged
                    .iter()
                    .filter_map(|id| Some(incoming.get(id)?.0.clone()))
                    .collect();
                self.keep_for_moved(&again).await?;
            }
        }
        self.save_clock().await
    }

    /// `retryPending`: merges again the server versions kept pending (a key, or a newer app,
    /// was missing).
    pub(crate) async fn retry_pending(&self) -> Result<()> {
        // Key records first, as in receive: the others may need the keys in them.
        let pending: Vec<ServerRecord> = self
            .storage
            .pending()
            .await?
            .into_iter()
            .filter_map(|l| l.pending)
            .collect();
        let (master, others): (Vec<&ServerRecord>, Vec<&ServerRecord>) =
            pending.iter().partition(|r| r.key_id == "master");
        for group in [master, others] {
            // Together, not one by one: a first sync can leave thousands here (their list's key
            // came later), and every write makes the app read again what it changed.
            let payloads = self.decrypt_all(&group).await?;
            let mut ready: Ready = IndexMap::new();
            for (r, payload) in group.iter().zip(payloads) {
                if payload.is_some() {
                    ready.insert(r.id.clone(), ((*r).clone(), payload));
                }
            }
            if ready.is_empty() {
                continue;
            }
            self.merge_stored(&ready).await?;
        }
        self.save_clock().await
    }

    /// `keyFits`: the master key only encrypts the personal space; a space key only its own
    /// space.
    pub(crate) fn key_fits(&self, space_id: &str, key_id: &str) -> bool {
        if key_id == "master" {
            return space_id == self.personal_space();
        }
        parse_key_id(key_id).is_some_and(|(space, _)| space == space_id)
    }

    /// `decryptAll`: payloads of server records, in order; `None` where one can't be merged yet
    /// (unknown key, newer schema) or never (tampered with: kept pending, so it isn't lost
    /// silently).
    pub(crate) async fn decrypt_all(&self, records: &[&ServerRecord]) -> Result<Vec<Option<Obj>>> {
        let mut out: Vec<Option<Obj>> = records.iter().map(|_| None).collect();
        let mut jobs: Vec<(usize, OpenJob)> = Vec::new();
        let mut failed: Vec<(&ServerRecord, String)> = Vec::new();
        // Opened with a profile share's key: only a profile record may come out (profileKey).
        let mut profile_only: BTreeSet<usize> = BTreeSet::new();
        let mut kinds: Option<BTreeMap<String, SpaceKind>> = None;
        for (i, r) in records.iter().copied().enumerate() {
            if !self.key_fits(&r.space_id, &r.key_id) {
                self.shell.warn(&format!(
                    "record {} uses key {}, which doesn't belong to its space",
                    r.id, r.key_id
                ));
                continue;
            }
            let mut key = self.key_for(&r.key_id).await?;
            if key.is_none() && r.key_id == space_key_id(&r.space_id, 1) {
                if kinds.is_none() {
                    kinds = Some(
                        self.spaces()
                            .await?
                            .into_iter()
                            .map(|s| (s.id, s.kind))
                            .collect_map(),
                    );
                }
                // Only where the server lists a profile: never a list's records (tD53bfvE).
                if kinds.as_ref().and_then(|k| k.get(&r.space_id)) == Some(&SpaceKind::Profile) {
                    key = self.profile_key(&r.space_id).await?;
                }
                if key.is_some() {
                    profile_only.insert(i);
                }
            }
            let Some(key) = key else {
                continue;
            };
            // Failed with this very key before: not opened again (an unpacking bomb costs every
            // time).
            let tried = self
                .st()
                .unopenable
                .get(&format!("{}:{}", r.id, r.seq))
                .cloned();
            if tried.is_some_and(|t| t.as_slice() == key.as_slice()) {
                continue;
            }
            jobs.push((
                i,
                OpenJob {
                    space_id: r.space_id.clone(),
                    id: r.id.clone(),
                    key_id: r.key_id.clone(),
                    key: Zeroizing::new(key.to_vec()),
                    data: r.ciphertext.clone(),
                },
            ));
        }
        let mut jobs = jobs.into_iter().peekable();
        // Two at a time: a worker opens the next batch while this thread takes in the one before.
        let mut under_way = VecDeque::new();
        loop {
            while under_way.len() < 2 && jobs.peek().is_some() {
                let (used, batch): (Vec<_>, Vec<_>) = jobs
                    .by_ref()
                    .take(OPEN_BATCH)
                    .map(|(i, j)| ((i, j.key.clone()), j))
                    .unzip();
                under_way.push_back((used, Ahead::new(self.shell.open_records(batch))));
            }
            let Some((used, mut first)) = under_way.pop_front() else {
                break;
            };
            let results = poll_fn(|cx| {
                let first = first.poll(cx);
                for (_, next) in &mut under_way {
                    next.start(cx);
                }
                first
            })
            .await?;
            if results.len() != used.len() {
                self.shell.warn(&format!(
                    "openRecords gave {} results for {} records",
                    results.len(),
                    used.len()
                ));
            }
            for ((i, key), res) in used.into_iter().zip(results) {
                let Some(r) = records.get(i).copied() else {
                    continue;
                };
                match res {
                    OpenResult::Payload(p) => {
                        if let Some((space_id, version)) = parse_key_id(&r.key_id) {
                            let mut st = self.st();
                            let newest = st.key_versions.get(&space_id).copied();
                            if kind(&p) == "member" || newest.is_some_and(|n| version < n) {
                                st.rekeyable.insert(space_id);
                            }
                        }
                        if !profile_only.contains(&i) || kind(&p) == "profile" {
                            if let Some(slot) = out.get_mut(i) {
                                *slot = Some(p);
                            }
                        } else {
                            self.shell.warn(&format!(
                                "record {} is a {} under a profile key",
                                r.id,
                                kind(&p)
                            ));
                        }
                    }
                    OpenResult::Schema => {}
                    OpenResult::Decrypt(reason) => {
                        let at = format!("{}:{}", r.id, r.seq);
                        if reason == DecryptionError::Decrypt.to_string() {
                            self.st().other_key.insert(at.clone());
                            if let Some((space_id, version)) = parse_key_id(&r.key_id) {
                                let mut st = self.st();
                                let seen = st.parted.entry(space_id).or_default();
                                *seen = version.max(*seen);
                            }
                        }
                        failed.push((r, reason));
                        self.st().unopenable.insert(at, key);
                    }
                }
            }
        }
        if !failed.is_empty() {
            self.warn_unreadable(&failed).await?;
        }
        Ok(out)
    }

    /// `warnUnreadable`: says which records can't be decrypted, and why, once per version of
    /// each: the reason, the key (its version) and the kind of space, never their content.
    async fn warn_unreadable(&self, failed: &[(&ServerRecord, String)]) -> Result<()> {
        let fresh: Vec<&(&ServerRecord, String)> = failed
            .iter()
            .filter(|(r, _)| {
                !self
                    .st()
                    .told_unreadable
                    .contains(&format!("{}:{}", r.id, r.seq))
            })
            .collect();
        if fresh.is_empty() {
            return Ok(());
        }
        let kinds: BTreeMap<String, SpaceKind> = self
            .spaces()
            .await?
            .into_iter()
            .map(|s| (s.id, s.kind))
            .collect_map();
        for (r, reason) in fresh {
            self.st()
                .told_unreadable
                .insert(format!("{}:{}", r.id, r.seq));
            let key = if r.key_id == "master" {
                "master key".to_owned()
            } else {
                match parse_key_id(&r.key_id) {
                    Some((_, version)) => format!("key v{version}"),
                    None => "key vundefined".to_owned(),
                }
            };
            let space = if r.space_id == self.personal_space() {
                "personal"
            } else {
                kinds
                    .get(&r.space_id)
                    .map_or("unknown", |k| space_kind_name(*k))
            };
            self.shell.warn(&format!(
                "record {} failed to decrypt: {reason} ({key}, {space} space, seq {})",
                r.id, r.seq
            ));
        }
        Ok(())
    }

    /// `mergeIncoming`: what to store for a server version `r` (decrypted to `payload`, or
    /// `None` if it can't be yet) given what's stored (`cur`). `None`: leave it as it is. The
    /// flag says the payload is a new one, not the stored one carried over (TS compares object
    /// identity for it). `gave_way`: the copy here, where it isn't merged in but replaced.
    fn merge_incoming(
        &self,
        cur: Option<&LocalRecord>,
        r: &ServerRecord,
        payload: Option<&Obj>,
        may_write: &MayWrite,
        carried: &[CarriedText],
        gave_way: &mut Option<LocalRecord>,
    ) -> Result<Option<(LocalRecord, bool)>> {
        let personal = self.personal_space();
        // The personal space's record of this ID waits here until it can be read: it goes on
        // waiting while the copy here is merged (unless a version of that one has to wait).
        if let Some(c) = cur
            && r.space_id == c.space_id
            && let Some(waiting) = c.pending.as_ref().filter(|p| p.space_id != c.space_id)
        {
            let bare = LocalRecord {
                pending: None,
                ..c.clone()
            };
            let merged =
                self.merge_incoming(Some(&bare), r, payload, may_write, carried, gave_way)?;
            return Ok(merged.map(|(next, fresh)| {
                (
                    LocalRecord {
                        pending: next.pending.or_else(|| Some(waiting.clone())),
                        ..next
                    },
                    fresh,
                )
            }));
        }
        if r.space_id != personal
            && let Some(p) = payload
            && is_personal_only(kind(p))
        {
            // Keys, settings and the like live only in the personal space, which only the
            // user's own devices can write: this one was put into a shared space by someone
            // else.
            self.shell.warn(&format!(
                "record {} is a {} record outside the personal space",
                r.id,
                kind(p)
            ));
            return Ok(match cur {
                Some(c) if c.space_id == r.space_id && c.pending.is_some() => Some((
                    LocalRecord {
                        pending: None,
                        ..c.clone()
                    },
                    false,
                )),
                _ => None,
            });
        }
        let mut cur = cur;
        let mut waiting = None;
        if let Some(c) = cur
            && c.space_id != r.space_id
        {
            if r.space_id == personal {
                // Only the user's own devices write the personal space, so its record is the
                // real one (docs/decisions.md), once it opened. Until then it waits.
                if payload.is_none() && c.payload.is_some() {
                    let takes = c
                        .pending
                        .as_ref()
                        .is_none_or(|p| p.space_id == personal && p.seq < r.seq);
                    return Ok(takes.then(|| {
                        (
                            LocalRecord {
                                pending: Some(r.clone()),
                                ..c.clone()
                            },
                            false,
                        )
                    }));
                }
                self.shell.warn(&format!(
                    "record {} exists in two spaces, keeping the personal one",
                    r.id
                ));
                *gave_way = Some(c.clone());
                self.leave_out(personal, &c.space_id, &c.id);
                cur = None;
            } else if c.space_id == personal && c.payload.is_none() && payload.is_some() {
                // The other way round: the personal one came first and couldn't be read yet.
                waiting.clone_from(&c.pending);
                cur = None;
            } else {
                // IDs are unique across spaces; a clash means someone else picked the same ID.
                // Ignore it.
                self.shell.warn(&format!(
                    "record {} exists in two spaces, ignoring the copy in {}",
                    r.id, r.space_id
                ));
                self.leave_out(&c.space_id, &r.space_id, &r.id);
                return Ok(None);
            }
        }
        // A key waiting here to go out over the very version the server has: written over just as a
        // sync brought it, by a build from before `add_key` (sharing.rs). The server never takes
        // another, so its key is taken below: else this one, and what's under it, would wait for good.
        let written_over = |c: &LocalRecord| {
            let is_key = |p: Option<&Obj>| p.is_some_and(|p| kind(p) == "key");
            c.dirty && r.seq == c.seq && is_key(payload) && is_key(c.payload.as_ref())
        };
        if let Some(c) = cur
            && r.seq <= c.seq
            && !written_over(c)
        {
            // Already merged (e.g. our own push coming back); drop a stale pending copy.
            return Ok(match &c.pending {
                Some(pending) if pending.seq <= c.seq => Some((
                    LocalRecord {
                        pending: None,
                        ..c.clone()
                    },
                    false,
                )),
                _ => None,
            });
        }
        if let Some(c) = cur
            && under_older_key(c, r)
        {
            self.shell.warn(&format!(
                "record {} came back under an older key of its list, keeping the copy here",
                r.id
            ));
            // The copy here goes out again on top of it, where this user may write.
            let writes = may_write.can(&r.space_id);
            return Ok(Some((
                LocalRecord {
                    seq: r.seq,
                    dirty: c.dirty || writes,
                    rev: c.rev + u64::from(writes),
                    pending: None,
                    sent: Vec::new(),
                    ..c.clone()
                },
                false,
            )));
        }
        let Some(payload) = payload else {
            return Ok(Some(match cur {
                Some(c) => (
                    LocalRecord {
                        pending: Some(r.clone()),
                        ..c.clone()
                    },
                    false,
                ),
                None => (
                    LocalRecord {
                        id: r.id.clone(),
                        space_id: r.space_id.clone(),
                        key_id: r.key_id.clone(),
                        payload: None,
                        seq: 0,
                        dirty: false,
                        rev: 0,
                        synced: None,
                        pending: Some(r.clone()),
                        sent: Vec::new(),
                    },
                    false,
                ),
            }));
        };
        self.hlc_receive(&max_t(payload)?)?;
        // A record never changes its type.
        let is_own = r.id == r.space_id && r.space_id != personal;
        let mut payload = Cow::Borrowed(payload);
        if let Some(c) = cur
            && let Some(cp) = &c.payload
            && kind(cp) != kind(&payload)
        {
            if is_own && own_kind(kind(&payload)) && !own_kind(kind(cp)) {
                self.shell.warn(&format!(
                    "record {} is a {} here, taking the {}",
                    r.id,
                    kind(cp),
                    kind(&payload)
                ));
                *gave_way = Some(c.clone());
                cur = None;
            } else {
                self.shell.warn(&format!(
                    "record {} came back as a {}, keeping the {} here",
                    r.id,
                    kind(&payload),
                    kind(cp)
                ));
                // A list's own record goes out again, where this user may write: devices new to
                // the list need it.
                let writes = is_own && own_kind(kind(cp)) && may_write.can(&r.space_id);
                return Ok(Some((
                    LocalRecord {
                        seq: r.seq,
                        dirty: c.dirty || writes,
                        rev: c.rev + u64::from(writes),
                        pending: None,
                        sent: Vec::new(),
                        ..c.clone()
                    },
                    false,
                )));
            }
        } else if is_own && !own_kind(kind(&payload)) {
            self.shell.warn(&format!(
                "the record of list {} is a {}",
                r.id,
                kind(&payload)
            ));
            payload = Cow::Owned(unnamed_list());
        }
        let payload = payload.as_ref();
        let cur_payload = cur.and_then(|c| c.payload.as_ref());
        // A key on the server is the one in use: a different local one (made by this device for
        // the same version before it had synced) gives way, never the other way round
        // (docs/decisions.md, "A key on the server never changes"). One that already reached the
        // server stays: the server's copy then replaced it, which an honest server never does
        // (create_only, `fixed`), and taking it would re-encrypt everything under a key from
        // elsewhere.
        if let (Some(c), Some(cp)) = (cur, cur_payload)
            && kind(payload) == "key"
            && kind(cp) == "key"
            && cp.get("key") != payload.get("key")
        {
            if c.seq > 0 && !c.dirty {
                self.shell.warn(&format!(
                    "key record {} differs from the server's, keeping the one synced here",
                    r.id
                ));
                return Ok(c.pending.is_some().then(|| {
                    (
                        LocalRecord {
                            pending: None,
                            ..c.clone()
                        },
                        false,
                    )
                }));
            }
            self.shell.warn(&format!(
                "key record {} differs from the server's, taking the server's",
                r.id
            ));
        }
        let merging = cur_payload.filter(|cp| kind(payload) != "key" && kind(cp) == kind(payload));
        let (merged, dirty, fresh) = match merging {
            Some(cp) => {
                // Settings with nothing to push are their own base: the stored one may be from before
                // sets had one, and without it a hide made elsewhere meanwhile would be lost.
                let own = match cur {
                    Some(c) if !c.dirty && kind(cp) == "settings" => Some(merge_base(cp)?),
                    _ => None,
                };
                let sent = self.sent_base(&r.id, cur.map_or(&[][..], |c| &c.sent), payload)?;
                let base = own
                    .as_ref()
                    .or(sent.as_ref())
                    .or(cur.and_then(|c| c.synced.as_ref()));
                // The server has it though it never said so: what's written here and there stays.
                let unknown = match (base, cur) {
                    (None, Some(c))
                        if RESCUED_TYPES.contains(&kind(cp)) && made_here(c.seq, None, &c.sent) =>
                    {
                        Some(base_in_common(cp, payload)?)
                    }
                    _ => None,
                };
                let base = base.or(unknown.as_ref());
                // Another text of the same time, without a base: from a backup restored over a
                // deletion that was never sent. It goes by a restore's rule, as if it were restored
                // now.
                let merged = match base {
                    None => merge_restored(cp, payload, None)?,
                    base => merge_payloads(cp, payload, base)?,
                };
                // Nothing was changed here in a list this user may only view: the rest is for a
                // version that is sent, and this one never is. Those who may write there do it.
                let only_viewed = cur.is_some_and(|c| !c.dirty) && !may_write.can(&r.space_id);
                let merged = if only_viewed {
                    merged
                } else {
                    let merged = carried_once(merged, cp, payload, base, carried)?;
                    let merged = self.later_written(merged, cp, payload)?;
                    let merged = keep_moved_on(merged, cp, payload, || self.edit_clock())?;
                    self.late_lines(merged, cp, payload)?
                };
                // One the server has in the trash with its task or habit, waiting here to be sent,
                // may be so only for that mark (`trashed_anew`), which the payload doesn't show.
                let marked = r.trashed == Some(true)
                    && cur.is_some_and(|c| c.dirty)
                    && trash_parent_id(Some(cp)).is_some();
                let dirty = !only_viewed && (marked || !payloads_equal(&merged, payload));
                // Too large together, though neither is alone: no device would read it. The
                // server's version stays, and what was written here is kept as a draft. (Other
                // types stay merged here, and unsent: encrypt_for_push.)
                if dirty
                    && RESCUED_TYPES.contains(&kind(cp))
                    && stringify_fields(&merged).len() > MAX_PAYLOAD_BYTES
                {
                    self.shell.warn(&format!(
                        "record {} is too large with the changes made here, keeping them apart",
                        r.id
                    ));
                    *gave_way = cur.map(|c| LocalRecord {
                        dirty: true,
                        ..c.clone()
                    });
                    (payload.clone(), false, true)
                } else {
                    // `mergePayloads` hands back the stored payload itself only for a log it wins.
                    let carried = kind(cp) == "log" && merged == *cp;
                    (merged, dirty, !carried)
                }
            }
            // New here (nothing to merge with): the same object, no need to compare.
            None => (payload.clone(), false, true),
        };
        Ok(Some((
            LocalRecord {
                id: r.id.clone(),
                space_id: r.space_id.clone(),
                key_id: r.key_id.clone(),
                payload: Some(merged),
                seq: r.seq,
                dirty,
                rev: cur.map_or(0, |c| c.rev) + u64::from(dirty),
                synced: Some(merge_base(payload)?),
                pending: waiting,
                sent: Vec::new(),
            },
            fresh,
        )))
    }
}
