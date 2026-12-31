//! What was changed here in a list the user may only look at now: they were made a viewer while it
//! waited to go out, or wrote before this device heard of it. The server takes none of it, so it's
//! kept as drafts and the list goes back to how the others have it (TZUZD20X).
//!
//! By what's here, not by the role having changed: a sync cut off in the middle, or one of an
//! earlier version of the app, leaves the rest to the next one.

use std::collections::{BTreeMap, BTreeSet};

use ensydo_types::protocol::{SpaceKind, SpaceRole};
use serde::{Deserialize, Serialize};
use serde_json::Value;

use super::deletions::{Goes, as_base};
use super::{MoveBase, QueuedPurge, Rescued, Result, SyncEngine, meta};
use crate::hlc::parse_hlc;
use crate::merge::{Obj, times_in};
use crate::repo::trash::only_taken_back;
use crate::repo::{fields_of, str_field, type_of};
use crate::sorted::CollectSorted as _;
use crate::sync::shell::Shell;
use crate::sync::storage::{LocalRecord, StorageAdapter};
use crate::sync::transport::Transport;

/// What couldn't go out of a list the user may only look at, for the app to tell them.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct LookOnly {
    /// The list.
    pub space_id: String,
    /// The records kept as drafts: tasks and comments.
    pub kept: Vec<String>,
    /// The changed records no draft shows (a routine, a check-in, a section, the list's name), with
    /// their types.
    pub lost: BTreeMap<String, String>,
    /// Whether something moved into it, or out of it, or deleted there is back where it was.
    pub back: bool,
}

impl LookOnly {
    fn of(space_id: &str) -> Self {
        Self {
            space_id: space_id.to_owned(),
            ..Self::default()
        }
    }
}

impl<St: StorageAdapter, T: Transport, Sh: Shell> SyncEngine<St, T, Sh> {
    /// Before a push: takes what can't go out of the lists the user may only look at. Each step
    /// may be the last one before the app is gone, and the next sync then does them again: what
    /// was moved in goes back first (its purge would delete the only copy the others have), then
    /// changes are kept, the list is to be pulled from the start, and only then they're taken out.
    ///
    /// `done`: the lists this sync did that for, so that nothing keeps it pulling.
    pub(super) async fn settle_viewed(&self, done: &mut BTreeSet<String>) -> Result<()> {
        self.taken_out().await?;
        let viewed: BTreeSet<String> = self
            .spaces()
            .await?
            .into_iter()
            .filter(|s| s.kind == SpaceKind::List && s.role == SpaceRole::Viewer)
            .map(|s| s.id)
            .filter(|id| !done.contains(id))
            .collect_set();
        if viewed.is_empty() {
            return Ok(());
        }
        self.history_written().await?;
        let mut dirty = self.storage.dirty().await?;
        let device = self.device();
        dirty.retain(|r| viewed.contains(&r.space_id) && !only_marked(r, &device));
        let queue = self.queue::<QueuedPurge>(meta::PURGES).await?;

        // Moved in from another list and never sent.
        let lost = self.moved_into(&viewed, &dirty, &queue).await?;
        // Deleted there, or moved out of there: the purge would be refused.
        let deleted_in: BTreeSet<String> = queue
            .iter()
            .map(|p| &p.purge.space_id)
            .filter(|s| viewed.contains(*s))
            .cloned()
            .collect_set();
        let mut told: BTreeMap<String, LookOnly> = BTreeMap::new();
        for space in lost.values().chain(&deleted_in) {
            told.entry(space.clone())
                .or_insert_with(|| LookOnly::of(space))
                .back = true;
        }
        if dirty.is_empty() && told.is_empty() {
            return Ok(());
        }
        done.extend(told.keys().cloned());
        done.extend(dirty.iter().map(|r| r.space_id.clone()));
        self.tell(told).await?;
        let mut made_of = self.queue::<MoveBase>(meta::MOVE_BASES).await?;
        let back = self
            .take_back(&queue, lost.into_keys().collect_set())
            .await?;
        made_of.retain(|b| back.contains(&b.id));
        if !deleted_in.is_empty() {
            let spaces: Vec<String> = deleted_in.iter().cloned().collect();
            self.refetch(&spaces).await?;
            self.unqueue_deletions(|s| deleted_in.contains(s)).await?;
        }

        // The list itself stays here until the server's version comes: without it, all of it would
        // be gone from the screen should the connection break off now.
        let (own, records): (Vec<_>, Vec<_>) = dirty.into_iter().partition(|r| r.id == r.space_id);
        self.look_at_as_it_is(own).await?;
        // What was copied in was only copied: where it came from still has it.
        let copied: BTreeSet<String> = queue
            .iter()
            .flat_map(|p| p.copies.iter().flatten().cloned())
            .collect_set();
        // One that was only moved is back where it was, as it was: no draft of it. (Not known any
        // more should the app be gone in between: then it's one too many.)
        self.remove_keeping(records, async |now: &[LocalRecord]| {
            let changed: Vec<LocalRecord> = now
                .iter()
                .filter(|r| !made_of.iter().any(|b| only_moved(r, b, &device)))
                .cloned()
                .collect();
            self.keep_viewed(&changed, &copied).await?;
            self.refetch_of(now).await
        })
        .await?;
        self.taken_out().await
    }

    /// Of the queued purges, the copies in `viewed` lists they wait for, each with its list: never
    /// sent, or joined into one there with changes that weren't (its own copies then).
    async fn moved_into(
        &self,
        viewed: &BTreeSet<String>,
        dirty: &[LocalRecord],
        queue: &[QueuedPurge],
    ) -> Result<BTreeMap<String, String>> {
        let copies: BTreeSet<String> = queue
            .iter()
            .flat_map(|p| p.copies.iter().flatten().cloned())
            .collect_set();
        let copies: Vec<String> = copies.into_iter().collect();
        let mut lost: BTreeMap<String, String> = self
            .storage
            .get_many(&copies)
            .await?
            .into_iter()
            .flatten()
            .filter(|r| r.seq == 0 && viewed.contains(&r.space_id))
            .map(|r| (r.id, r.space_id))
            .collect_map();
        for p in queue {
            let Some(into) = dirty.iter().find(|r| p.joined.contains(&r.id)) else {
                continue;
            };
            for c in p.copies.iter().flatten() {
                lost.entry(c.clone())
                    .or_insert_with(|| into.space_id.clone());
            }
        }
        Ok(lost)
    }

    /// Keeps what was changed here in `records`, and notes what to tell the user.
    async fn keep_viewed(&self, records: &[LocalRecord], copied: &BTreeSet<String>) -> Result<()> {
        // With them the tasks of their comments, though those stay: a comment is put back on its
        // task, and that may be gone by then.
        let going: BTreeSet<String> = records
            .iter()
            .flat_map(|r| {
                let p = r.payload.as_ref().filter(|p| type_of(p) == "comment");
                let on = p.and_then(|p| str_field(fields_of(p), "item"));
                [Some(r.id.clone()), on.map(str::to_owned)]
            })
            .flatten()
            .collect_set();
        self.keep_changed(records, &going, Goes::Viewed).await?;

        let device = self.device();
        let taken_back = self.queue::<String>(meta::TAKEN_BACK).await?;
        let mut told: BTreeMap<String, LookOnly> = BTreeMap::new();
        for r in records {
            let Some(p) = r.payload.as_ref().filter(|_| r.dirty) else {
                continue;
            };
            // (As `keep_changed` leaves it out: copied with its list.)
            let as_copied = r.seq == 0 && r.synced.as_ref().is_some_and(|was| as_base(p, was));
            if as_copied || only_marked(r, &device) || only_taken_back(&taken_back, r)? {
                continue;
            }
            let of = told
                .entry(r.space_id.clone())
                .or_insert_with(|| LookOnly::of(&r.space_id));
            match type_of(p) {
                "item" | "comment" => of.kept.push(r.id.clone()),
                // Written by the app beside a change, which is told of itself.
                "log" | "member" => {}
                _ if copied.contains(&r.id) => {}
                kind => {
                    of.lost.insert(r.id.clone(), kind.to_owned());
                }
            }
        }
        told.retain(|_, of| !of.kept.is_empty() || !of.lost.is_empty());
        self.tell(told).await
    }

    /// Has the lists of `records` pulled from the start.
    async fn refetch_of(&self, records: &[LocalRecord]) -> Result<()> {
        let spaces: BTreeSet<String> = records.iter().map(|r| r.space_id.clone()).collect_set();
        self.refetch(&spaces.into_iter().collect::<Vec<_>>()).await
    }

    /// The lists' own records, changed here (a name, a colour): not to be sent, and the server's
    /// version takes their place as it is (`merge_incoming`).
    async fn look_at_as_it_is(&self, own: Vec<LocalRecord>) -> Result<()> {
        if own.is_empty() {
            return Ok(());
        }
        self.keep_viewed(&own, &BTreeSet::new()).await?;
        self.refetch_of(&own).await?;
        let ids: Vec<String> = own.into_iter().map(|r| r.id).collect();
        self.storage
            .modify(&ids, &mut |cur: Option<LocalRecord>, _id: &str| {
                Ok(cur.map(|cur| LocalRecord {
                    seq: 0,
                    synced: Some(Obj::new()),
                    sent: Vec::new(),
                    dirty: false,
                    rev: cur.rev + 1,
                    ..cur
                }))
            })
            .await?;
        Ok(())
    }

    /// Notes that what was kept from such a list is out of it: what's kept of the same record from
    /// now on was written since, and is a draft beside it (`add_rescued`).
    async fn taken_out(&self) -> Result<()> {
        let kept: Vec<String> = self
            .rescued()
            .await?
            .into_iter()
            .filter(|k| k.viewed == Some(false))
            .map(|k| k.id)
            .collect();
        if kept.is_empty() {
            return Ok(());
        }
        let here = self.storage.get_many(&kept).await?;
        let still: BTreeSet<String> = here
            .into_iter()
            .flatten()
            .filter(|r| r.dirty)
            .map(|r| r.id)
            .collect_set();
        self.update_queue::<Rescued>(meta::RESCUED, |mut list| {
            for k in &mut list {
                if k.viewed == Some(false) && !still.contains(&k.id) {
                    k.viewed = Some(true);
                }
            }
            list
        })
        .await
    }

    /// Adds to what the user is to be told, once for each record however often it's noted.
    async fn tell(&self, told: BTreeMap<String, LookOnly>) -> Result<()> {
        if told.is_empty() {
            return Ok(());
        }
        self.update_queue::<LookOnly>(meta::LOOK_ONLY, |mut all| {
            for (space, more) in &told {
                let Some(of) = all.iter_mut().find(|l| l.space_id == *space) else {
                    all.push(more.clone());
                    continue;
                };
                let new = |id: &&String| !of.kept.contains(id);
                let new: Vec<String> = more.kept.iter().filter(new).cloned().collect();
                of.kept.extend(new);
                of.lost.extend(more.lost.clone());
                of.back |= more.back;
            }
            all
        })
        .await
    }

    /// The lists the user may only look at with changes made here that couldn't go out, which they
    /// haven't been told yet.
    ///
    /// # Errors
    /// When storage fails.
    pub async fn look_only(&self) -> Result<Vec<LookOnly>> {
        self.queue(meta::LOOK_ONLY).await
    }

    /// The user was told `told` ([`Self::look_only`]). What came since, in the same list too, stays
    /// to be told, and only that.
    ///
    /// # Errors
    /// When storage fails.
    pub async fn forget_look_only(&self, told: &[LookOnly]) -> Result<()> {
        self.update_queue::<LookOnly>(meta::LOOK_ONLY, |mut all| {
            for t in told {
                for l in all.iter_mut().filter(|l| l.space_id == t.space_id) {
                    l.kept.retain(|id| !t.kept.contains(id));
                    l.lost.retain(|id, _| !t.lost.contains_key(id));
                    l.back &= !t.back;
                }
            }
            all.retain(|l| l.back || !(l.kept.is_empty() && l.lost.is_empty()));
            all
        })
        .await
    }
}

/// Whether a copy a move made is what the move copied (`of`), which had nothing unsent: only where
/// it is differs, and who made it is named where it wasn't.
fn only_moved(copy: &LocalRecord, of: &MoveBase, device: &str) -> bool {
    const PLACE: [&str; 6] = [
        "order",
        "parent",
        "section",
        "item",
        "formerIds",
        "createdBy",
    ];
    let Some(p) = &copy.payload else {
        return false;
    };
    let sent = of.sent.is_empty()
        && of
            .synced
            .as_ref()
            .is_some_and(|was| nothing_of(device, &of.payload, was));
    let rest = |p: &Obj| -> BTreeMap<String, Value> {
        fields_of(p)
            .iter()
            .filter(|(k, v)| !v.is_null() && !PLACE.contains(&k.as_str()))
            .map(|(k, v)| (k.clone(), v.clone()))
            .collect_map()
    };
    sent && type_of(p) == type_of(&of.payload) && rest(p) == rest(&of.payload)
}

/// Whether the server's version is to take a record's place as it is (`look_at_as_it_is`): marked by
/// an empty base, which no version of a record has.
pub(super) fn as_the_servers(r: &LocalRecord) -> bool {
    r.synced.as_ref().is_some_and(Obj::is_empty)
}

/// Whether a record waits to go out with nothing changed in it (a mark in the trash, an ID or key
/// it moved to): it may wait on, and goes should the user get to write there again.
fn only_marked(r: &LocalRecord, device: &str) -> bool {
    let (Some(p), Some(was)) = (&r.payload, &r.synced) else {
        return false;
    };
    r.seq > 0 && r.sent.is_empty() && nothing_of(device, p, was)
}

/// Whether nothing in a record was changed on this `device` since `was`, its last synced version.
///
/// That holds only the texts and sets, and the newest time of all: once a later change of someone
/// else is merged in, a value set here before it shows by its time alone. One set here and synced
/// long ago has such a time too, and counts as changed: better a draft too many than one missing.
fn nothing_of(device: &str, p: &Obj, was: &Obj) -> bool {
    let (true, Ok(times), Ok(known)) = (as_base(p, was), times_in(p), times_in(was)) else {
        return false;
    };
    times
        .iter()
        .all(|t| known.contains(t) || !parse_hlc(t).is_ok_and(|t| t.device == device))
}
