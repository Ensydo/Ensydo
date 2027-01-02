//! What a restored backup brings back although the server deleted it for good (zrVb0iBW): the
//! server never takes a deleted record's ID again, so the record comes back under a new one.
//!
//! [`SyncEngine::restore_backup`] marks what it writes that wasn't here ([`meta::REVIVING`]).
//! Once the server says such a record was deleted, [`SyncEngine::drop_purged`] leaves it here,
//! and the sync's next look ([`SyncEngine::revive`]) copies it under its new ID.

use std::collections::{BTreeMap, BTreeSet};

use ensydo_types::protocol::{Purge, PurgedRecord};
use indexmap::IndexMap;
use serde_json::{Value, json};

use super::keyring::{MayWrite, restore_one};
use super::restored::{
    field, id_about, note_former, renamed, renamed_in_place, type_of, under_new_id,
};
use super::{EngineError, FileCheck, MoveBase, QueuedPurge, Result, SyncEngine, meta};
use crate::keys::{record_ids, revived_id};
use crate::merge::{Obj, max_t, merge_restored};
use crate::moved::live_files;
use crate::sorted::CollectSorted as _;
use crate::sync::shell::Shell;
use crate::sync::storage::{Abort, LocalRecord, StorageAdapter};
use crate::sync::transport::{FileRef, FileTransport as _, Transport, TransportError, transient};
use crate::sync::trash_mark::in_trash;

/// How often a record may have been deleted for good and brought back and still be found by the
/// ID it began with.
const MAX_REVIVED: usize = 16;

/// How many syncs, since the app started, may end over a server that has trouble giving a file to
/// what came back; from then on it comes back without waiting for that.
const MAX_FILE_TROUBLE: u8 = 3;

/// The types that come back: what a user makes, under a random ID. (A habit's logs and the
/// user's parts of it have derived ones, and come along with it.) Never keys, or who owns a list or is in it.
pub(super) fn may_revive(p: &Obj) -> bool {
    matches!(
        type_of(p),
        "item"
            | "section"
            | "comment"
            | "habit"
            | "habitLog"
            | "habitPrefs"
            | "habitCategory"
            | "filter"
            | "template"
            | "calendar"
    )
}

/// The record an entry of [`meta::RESTORED`] is about.
fn restored_id(entry: &Value) -> Option<&str> {
    entry.get(0)?.as_str()
}

fn text<'p>(p: &'p Obj, name: &str) -> Option<&'p str> {
    field(p, name).and_then(Value::as_str)
}

pub(super) fn former_ids(p: &Obj) -> impl Iterator<Item = &str> {
    field(p, "formerIds")
        .and_then(Value::as_array)
        .into_iter()
        .flatten()
        .filter_map(Value::as_str)
}

/// Which habit this is a part of, for one of its logs or the user's own parts of it.
fn habit_part(p: &Obj) -> Option<&str> {
    matches!(type_of(p), "habitLog" | "habitPrefs")
        .then(|| text(p, "habit"))
        .flatten()
}

/// What [`SyncEngine::copies_of_revived`] works out: the ID each record goes on under, and what
/// its values and other records' may name by it.
struct Plan {
    ids: IndexMap<String, String>,
    refs: IndexMap<String, String>,
}

impl<St: StorageAdapter, T: Transport, Sh: Shell> SyncEngine<St, T, Sh> {
    /// The ID the record `id` of the space `space_id` comes back under. In a list it's the same
    /// for everyone in it, so two of them who restore it make one; in the personal space it's
    /// keyed, as every derived ID there.
    async fn revived_as(&self, id: &str, space_id: &str) -> Result<String> {
        Ok(if space_id == self.personal_space() {
            record_ids::revived(self.id_key().await?.as_slice(), id)?
        } else {
            revived_id(id, space_id)?
        })
    }

    /// The ID that the record `id` of a backup has here, in `space_id`: its own, or the one it
    /// came back under after it was deleted for good (a habit's log only since the app started).
    /// `None` if it's not here.
    ///
    /// # Errors
    /// When storage or a key derivation fails.
    pub async fn restored_as(&self, id: &str, space_id: &str) -> Result<Option<String>> {
        let mut id = id.to_owned();
        for _ in 0..=MAX_REVIVED {
            if let Some(r) = self.storage.get(&id).await? {
                return Ok((r.space_id == space_id).then_some(id));
            }
            let known = self.st().revived.get(&id).cloned();
            id = match known {
                Some(to) => to,
                None => self.revived_as(&id, space_id).await?,
            };
        }
        Ok(None)
    }

    /// Notes that a restore writes those of `records` that aren't here, before it does. How new
    /// one was in the backup only if it was `sent`: what never was is known nowhere else.
    pub(super) async fn mark_reviving<'r>(
        &self,
        records: impl Iterator<Item = (&'r String, &'r Obj, bool)>,
    ) -> Result<()> {
        let of: IndexMap<String, (&Obj, bool)> = records
            .filter(|(_, p, _)| may_revive(p))
            .map(|(id, p, sent)| (id.clone(), (p, sent)))
            .collect();
        let ids: Vec<String> = of.keys().cloned().collect();
        let here = self.storage.get_many(&ids).await?;
        let mut new: BTreeSet<String> = BTreeSet::new();
        let mut times: BTreeMap<String, String> = BTreeMap::new();
        for ((id, (p, sent)), r) in of.into_iter().zip(here) {
            if r.is_none() {
                if sent {
                    times.insert(id.clone(), max_t(p)?);
                }
                new.insert(id);
            }
        }
        self.forget_restored(&new).await?;
        self.note_restored(&times).await?;
        self.note_reviving(&new).await
    }

    /// Notes the newest time each of these had in the backup ([`meta::RESTORED`]).
    async fn note_restored(&self, new: &BTreeMap<String, String>) -> Result<()> {
        if new.is_empty() {
            return Ok(());
        }
        self.update_queue::<Value>(meta::RESTORED, |mut noted| {
            noted.retain(|e| restored_id(e).is_none_or(|id| !new.contains_key(id)));
            noted.extend(new.iter().map(|(id, t)| json!([id, t])));
            noted
        })
        .await
    }

    /// The newest time each record had in the backup that brought it here, until it's synced.
    pub(super) async fn restored_times(&self) -> Result<BTreeMap<String, String>> {
        let noted = self.queue::<Value>(meta::RESTORED).await?;
        Ok(noted
            .iter()
            .filter_map(|e| Some((restored_id(e)?.to_owned(), e.get(1)?.as_str()?.to_owned())))
            .collect_map())
    }

    pub(super) async fn forget_restored(&self, done: &BTreeSet<String>) -> Result<()> {
        if self
            .restored_times()
            .await?
            .keys()
            .all(|id| !done.contains(id))
        {
            return Ok(());
        }
        self.update_queue::<Value>(meta::RESTORED, |mut noted| {
            noted.retain(|e| restored_id(e).is_none_or(|id| !done.contains(id)));
            noted
        })
        .await
    }

    async fn note_reviving(&self, new: &BTreeSet<String>) -> Result<()> {
        if new.is_empty() {
            return Ok(());
        }
        self.update_queue::<String>(meta::REVIVING, |mut marked| {
            marked.retain(|id| !new.contains(id));
            marked.extend(new.iter().cloned());
            marked
        })
        .await
    }

    /// Forgets the marks of what the server has by now. Before every pull: one that starts over
    /// (`restart`) makes everything look as if the server never had it.
    pub(super) async fn settle_reviving(&self) -> Result<()> {
        let marked = self.queue::<String>(meta::REVIVING).await?;
        if marked.is_empty() {
            return Ok(());
        }
        let done: BTreeSet<String> = self
            .storage
            .get_many(&marked)
            .await?
            .into_iter()
            .flatten()
            .filter(|r| r.seq > 0)
            .map(|r| r.id)
            .collect_set();
        self.forget_restored(&done).await?;
        self.unmark_reviving(&done).await
    }

    pub(super) async fn unmark_reviving(&self, done: &BTreeSet<String>) -> Result<()> {
        // (Looked at first: mostly there are none, and then nothing is written.)
        if done.is_empty() || self.reviving().await?.is_disjoint(done) {
            return Ok(());
        }
        self.update_queue::<String>(meta::REVIVING, |mut marked| {
            marked.retain(|id| !done.contains(id));
            marked
        })
        .await
    }

    /// The marked ones, for [`Self::revives`].
    pub(super) async fn reviving(&self) -> Result<BTreeSet<String>> {
        Ok(self
            .queue::<String>(meta::REVIVING)
            .await?
            .into_iter()
            .collect_set())
    }

    /// Whether this record, deleted for good on the server, comes back: a restore brought it, the
    /// server never took it since, and the user may write there. One in the trash stays gone.
    pub(super) fn revives(
        r: &LocalRecord,
        marked: &BTreeSet<String>,
        may_write: &MayWrite,
    ) -> bool {
        r.seq == 0
            && marked.contains(&r.id)
            && may_write.can(&r.space_id)
            && r.payload.as_ref().is_some_and(may_revive)
            && !in_trash(&r.id, &r.space_id, r.payload.as_ref())
    }

    /// A restore wrote these over a move's purges that are still to go out (the copy the move made
    /// is gone): they're records of their own again, and nothing of them goes to a copy.
    pub(super) async fn take_back_moves(&self, ids: &BTreeSet<String>) -> Result<()> {
        if ids.is_empty() {
            return Ok(());
        }
        self.update_queue::<QueuedPurge>(meta::PURGES, |mut queue| {
            for p in queue.iter_mut().filter(|p| ids.contains(&p.purge.id)) {
                p.copies = None;
            }
            queue
        })
        .await?;
        self.update_queue::<MoveBase>(meta::MOVE_BASES, |mut list| {
            list.retain(|b| !ids.contains(&b.id));
            list
        })
        .await
    }

    /// A restore wrote these over purges of them that are still to go out, or a move being taken
    /// back leaves them after all: those don't go out any more, nor again should the server start
    /// over. (Sent already, the server's answer to the push brings them back.)
    pub(crate) async fn take_back_purges(&self, ids: &BTreeSet<String>) -> Result<()> {
        if ids.is_empty() {
            return Ok(());
        }
        self.update_queue::<QueuedPurge>(meta::PURGES, |queue| {
            queue
                .into_iter()
                .filter(|p| p.copies.is_some() || !ids.contains(&p.purge.id))
                .collect()
        })
        .await?;
        self.update_queue::<Value>(meta::PURGE_LOG, |mut log| {
            log.retain(|e| {
                !e.get("id")
                    .and_then(Value::as_str)
                    .is_some_and(|id| ids.contains(id))
            });
            log
        })
        .await?;
        let mut st = self.st();
        st.purged_here.retain(|id, _| !ids.contains(id));
        st.refused_purges.retain(|id, _| !ids.contains(id));
        Ok(())
    }

    /// Brings back what a restore wrote and the server says it deleted for good
    /// (`State::to_revive`), each under a new ID, with what names it. After a pull's last page,
    /// which may bring what a task became when it was moved: that one isn't made a second time,
    /// what the backup had of it goes the way of any change to a moved task. Broken off, it does
    /// the same again: the old records stay until their copies are there.
    pub(super) async fn revive(&self) -> Result<()> {
        self.give_files().await?;
        let purged: BTreeMap<String, PurgedRecord> = std::mem::take(&mut self.st().to_revive);
        if purged.is_empty() {
            return Ok(());
        }
        // Giving the files over takes a while. So it's worked out again after that, until there's
        // nothing left to give: what the user deleted for good or moved meanwhile stays so, and
        // what they added to it, or put into it, goes along.
        let mut given: BTreeSet<(String, String)> = BTreeSet::new();
        let (all, marked, may_write, plan) = loop {
            let all = self.storage.all().await?;
            let marked = self.reviving().await?;
            let may_write = self.may_write().await?;
            let back = Self::coming_back(&all, &purged, &marked, &may_write);
            let plan = self.copies_of_revived(&all, &back).await?;
            if !self.files_of_revived(&all, &plan, &mut given).await? {
                break (all, marked, may_write, plan);
            }
        };
        let back = Self::coming_back(&all, &purged, &marked, &may_write);

        // Parts of a habit the server hasn't answered about yet (the push broke off in between):
        // they wait for it.
        let here: BTreeMap<&str, &LocalRecord> =
            all.iter().map(|r| (r.id.as_str(), r)).collect_map();
        let waits = |id: &str| {
            back.get(id)
                .and_then(|r| habit_part(r.payload.as_ref()?))
                .filter(|h| !back.contains_key(h))
                .and_then(|h| here.get(h))
                .is_some_and(|h| Self::revives(h, &marked, &may_write))
        };
        let (waiting, answered): (Vec<&PurgedRecord>, Vec<&PurgedRecord>) = purged
            .values()
            .filter(|p| !plan.ids.contains_key(&p.id))
            .partition(|p| waits(&p.id));
        self.st()
            .to_revive
            .extend(waiting.into_iter().map(|p| (p.id.clone(), p.clone())));
        // The others go as anything the server deleted does. (Not one it has again by now: it was
        // set back to an earlier state.)
        let gone: Vec<PurgedRecord> = answered
            .into_iter()
            .filter(|p| here.get(p.id.as_str()).is_none_or(|r| r.seq == 0))
            .cloned()
            .collect();
        let ids = gone.iter().map(|p| p.id.clone()).collect_set();
        self.unmark_reviving(&ids).await?;
        // (What's kept of them says how old it was in the backup.)
        let had = self.drop_purged(&gone).await?;
        self.forget_restored(&ids).await?;
        self.log_purges(&had).await?;
        if plan.ids.is_empty() {
            return Ok(());
        }

        let going: Vec<LocalRecord> = all
            .iter()
            .filter(|r| r.seq == 0 && plan.ids.contains_key(&r.id))
            .cloned()
            .collect();
        // A habit's logs that the server has under its old ID stay there, unseen.
        let logs: Vec<String> = all
            .iter()
            .filter(|r| r.seq > 0 && plan.ids.contains_key(&r.id))
            .map(|r| r.id.clone())
            .collect();

        // The copies may have been deleted for good too, after an earlier restore.
        let new = plan
            .ids
            .values()
            .filter(|to| !here.contains_key(to.as_str()));
        let new = new.cloned().collect_set();
        let mut times = self.restored_times().await?;
        let as_old = plan
            .ids
            .iter()
            .filter(|(_, to)| new.contains(*to))
            .filter_map(|(id, to)| Some((to.clone(), times.remove(id)?)))
            .collect_map();
        self.note_restored(&as_old).await?;
        self.note_reviving(&new).await?;
        // (Deleted for good here again, with the purge not sent yet.)
        self.take_back_purges(&plan.ids.values().cloned().collect_set())
            .await?;
        let removed: Vec<Purge> = going
            .iter()
            .map(|r| Purge {
                space_id: r.space_id.clone(),
                id: r.id.clone(),
                base_seq: None,
            })
            .collect();
        let logs = self.storage.get_many(&logs).await?;
        let logs: Vec<LocalRecord> = logs.into_iter().flatten().collect();
        self.copy_revived(&logs, &plan).await?;
        // (One edited while this runs is copied again, as it is then.)
        self.remove_keeping(going, async |now: &[LocalRecord]| {
            self.copy_revived(now, &plan).await?;
            self.name_revived(&all, &plan, &may_write).await
        })
        .await?;
        self.log_purges(&removed).await?;
        self.st()
            .revived
            .extend(plan.ids.iter().map(|(from, to)| (from.clone(), to.clone())));
        let removed = removed.iter().map(|p| p.id.clone()).collect_set();
        self.forget_restored(&removed).await?;
        self.unmark_reviving(&removed).await?;
        self.swap_brought(
            &plan
                .ids
                .iter()
                .map(|(from, to)| (from.clone(), Some(to.clone())))
                .collect(),
            &[],
        )
        .await?;
        self.save_clock().await
    }

    /// Those of `purged` that come back, by ID.
    fn coming_back<'r>(
        all: &'r [LocalRecord],
        purged: &BTreeMap<String, PurgedRecord>,
        marked: &BTreeSet<String>,
        may_write: &MayWrite,
    ) -> BTreeMap<&'r str, &'r LocalRecord> {
        all.iter()
            .filter(|r| {
                purged.get(&r.id).is_some_and(|p| p.space_id == r.space_id)
                    && Self::revives(r, marked, may_write)
            })
            .map(|r| (r.id.as_str(), r))
            .collect_map()
    }

    /// Which of `back` (by ID, of `all` that's here) come back, and as what: not a task that's
    /// in another list by now, or a comment without its task, or a habit that was moved.
    async fn copies_of_revived(
        &self,
        all: &[LocalRecord],
        back: &BTreeMap<&str, &LocalRecord>,
    ) -> Result<Plan> {
        let here: BTreeMap<&str, &LocalRecord> =
            all.iter().map(|r| (r.id.as_str(), r)).collect_map();
        let payloads = || {
            all.iter()
                .filter(|r| !back.contains_key(r.id.as_str()))
                .filter_map(|r| Some((r, r.payload.as_ref()?)))
        };
        // The tasks here that were one of these before.
        let mut became: BTreeMap<&str, Vec<&str>> = BTreeMap::new();
        for (r, p) in payloads().filter(|(_, p)| type_of(p) == "item") {
            for was in former_ids(p).filter(|was| back.contains_key(was)) {
                became.entry(was).or_default().push(&r.id);
            }
        }
        // A habit moved to another list says nothing of where it was: known by its name and start.
        let habit = |p: &Obj| (field(p, "name").cloned(), field(p, "startDate").cloned());
        let habits: Vec<(&str, _)> = payloads()
            .filter(|(r, p)| {
                type_of(p) == "habit" && !in_trash(&r.id, &r.space_id, r.payload.as_ref())
            })
            .map(|(r, p)| (r.space_id.as_str(), habit(p)))
            .collect();

        let mut ids: IndexMap<String, String> = IndexMap::new();
        for r in back.values() {
            let Some(p) = &r.payload else { continue };
            let kind = type_of(p);
            if matches!(kind, "comment" | "habitLog" | "habitPrefs")
                || (kind == "habit"
                    && habits
                        .iter()
                        .any(|(space, h)| *space != r.space_id && *h == habit(p)))
            {
                continue;
            }
            // Brought back before, maybe more than once: the one that's here.
            let first = self.revived_as(&r.id, &r.space_id).await?;
            let mut to = first.clone();
            for _ in 0..MAX_REVIVED {
                if here.contains_key(to.as_str()) {
                    break;
                }
                to = self.revived_as(&to, &r.space_id).await?;
            }
            let there = here.get(to.as_str());
            // One it can't be merged into (not readable yet): what's here goes to Drafts.
            if there.is_some_and(|t| t.payload.is_none() || t.space_id != r.space_id) {
                continue;
            }
            if there.is_none() {
                to = first;
            }
            let moved = became
                .get(r.id.as_str())
                .is_some_and(|now| now.iter().any(|id| *id != to));
            if !moved {
                ids.insert(r.id.clone(), to);
            }
        }
        for r in back.values() {
            let Some(p) = r.payload.as_ref().filter(|p| type_of(p) == "comment") else {
                continue;
            };
            let on = text(p, "item").is_some_and(|t| {
                ids.contains_key(t) || (here.contains_key(t) && !back.contains_key(t))
            });
            if on {
                let to = self.revived_as(&r.id, &r.space_id).await?;
                ids.insert(r.id.clone(), to);
            }
        }
        // One whose new ID was deleted for good as well (restored twice) goes on to the next.
        let follow = |to: &String| {
            let mut to = to;
            while let Some(next) = ids.get(to) {
                to = next;
            }
            to.clone()
        };
        let mut ids: IndexMap<String, String> = ids
            .iter()
            .map(|(from, to)| (from.clone(), follow(to)))
            .collect();

        let mut refs = ids.clone();
        for (from, to) in &ids {
            let kind = here
                .get(from.as_str())
                .and_then(|r| r.payload.as_ref())
                .map(type_of);
            // As the settings name what's hidden in a view.
            let marks: &[&str] = match kind {
                Some("habit") => &["habit:"],
                Some("filter") => &["filter:"],
                Some("calendar") => &["calendar:"],
                Some("habitCategory") => &["cat:"],
                _ => &[],
            };
            for mark in marks {
                refs.insert(format!("{mark}{from}"), format!("{mark}{to}"));
            }
        }
        // A habit's logs go with it, wherever the server has them: their IDs are made from its.
        for r in all {
            let Some(p) = r.payload.as_ref().filter(|p| type_of(p) == "habitLog") else {
                continue;
            };
            let habit =
                text(p, "habit").filter(|h| here.get(h).is_some_and(|h| h.space_id == r.space_id));
            let (Some(to), Some(user), Some(year)) = (
                habit.and_then(|h| refs.get(h)),
                text(p, "user"),
                field(p, "year").and_then(Value::as_i64),
            ) else {
                continue;
            };
            if let Some(key) = self.space_id_key(&r.space_id, true).await? {
                ids.insert(
                    r.id.clone(),
                    record_ids::habit_log(key.as_slice(), to, user, year)?,
                );
            }
        }
        // The user's own parts of it: brought by the restore too. (Others: `name_revived`.)
        let id_key = self.id_key().await?;
        for r in back.values() {
            let Some(p) = r.payload.as_ref().filter(|p| type_of(p) == "habitPrefs") else {
                continue;
            };
            if let Some(to) = id_about(p, &ids, id_key.as_slice())? {
                ids.insert(r.id.clone(), to);
            }
        }
        Ok(Plan { ids, refs })
    }

    /// Has the server keep the files of what comes back for its copies: as those of a record
    /// deleted for good they'd go within the hour, uploaded again by the restore or not. One it
    /// doesn't have is looked for once the copy is there (`restore_files`). Whether there were any
    /// that aren't among those `given` before, by ID and record.
    ///
    /// # Errors
    /// When the server can't be reached, or has trouble (a few times): the next sync does all of
    /// it again.
    async fn files_of_revived(
        &self,
        all: &[LocalRecord],
        plan: &Plan,
        given: &mut BTreeSet<(String, String)>,
    ) -> Result<bool> {
        let Some(files) = self.transport.files() else {
            return Ok(false);
        };
        let mut left = Vec::new();
        let before = given.len();
        for r in all.iter().filter(|r| r.seq == 0) {
            let (Some(to), Some(p)) = (plan.ids.get(&r.id), &r.payload) else {
                continue;
            };
            if !matches!(type_of(p), "item" | "comment") {
                continue;
            }
            for id in live_files(p) {
                if !given.insert((id.clone(), to.clone())) {
                    continue;
                }
                let file = FileRef {
                    space: r.space_id.clone(),
                    id,
                };
                match files.copy(&file, &r.space_id, to, None).await {
                    Ok(()) => {}
                    Err(e @ TransportError::Http { .. }) => {
                        // (Whatever it says: a refusal mustn't stop the sync for good.)
                        let give = transient(&e);
                        if give && self.st().file_trouble < MAX_FILE_TROUBLE {
                            self.st().file_trouble += 1;
                            return Err(e.into());
                        }
                        left.push(FileCheck {
                            file,
                            item: to.clone(),
                            since: Some(self.wall()),
                            give,
                        });
                    }
                    Err(e) => return Err(e.into()),
                }
            }
        }
        self.look_for_files(left).await?;
        Ok(given.len() > before)
    }

    /// Asks again for the files the server had trouble giving to what came back
    /// ([`FileCheck::give`]). One it doesn't have any more is looked for as any other.
    async fn give_files(&self) -> Result<()> {
        let mut waiting = self.queue::<FileCheck>(meta::FILES_TO_CHECK).await?;
        waiting.retain(|f| f.give);
        let Some(files) = self.transport.files().filter(|_| !waiting.is_empty()) else {
            return Ok(());
        };
        let mut answered: Vec<FileRef> = Vec::new();
        for f in waiting {
            match files.copy(&f.file, &f.file.space, &f.item, None).await {
                Err(e) if transient(&e) => {}
                _ => answered.push(f.file),
            }
        }
        if answered.is_empty() {
            return Ok(());
        }
        self.update_queue::<FileCheck>(meta::FILES_TO_CHECK, |mut queue| {
            for f in &mut queue {
                f.give &= !answered.contains(&f.file);
            }
            queue
        })
        .await
    }

    /// Writes the copies of `records`, each merged into the one that's there, if any (from this
    /// backup restored before, here or on another device).
    async fn copy_revived(&self, records: &[LocalRecord], plan: &Plan) -> Result<()> {
        let mut copies: IndexMap<&String, (&LocalRecord, Obj)> = IndexMap::new();
        for r in records {
            if let (Some(to), Some(p)) = (plan.ids.get(&r.id), &r.payload) {
                let mut p = renamed(p, &plan.refs);
                // Two that go on as one (the original and what it came back as before, both
                // restored): what each has counts.
                if let Some((_, other)) = copies.get(to) {
                    let both = merge_restored(other, &p, None)?;
                    p = self.later_written(both, other, &p)?;
                    for was in former_ids(other) {
                        note_former(&mut p, was);
                    }
                }
                note_former(&mut p, &r.id);
                copies.insert(to, (r, p));
            }
        }
        let to: Vec<String> = copies.keys().map(|id| (*id).clone()).collect();
        let mut failed: Option<EngineError> = None;
        let done = self
            .storage
            .modify(&to, &mut |cur, id| {
                let Some((r, p)) = copies.get(&id.to_owned()) else {
                    return Ok(None);
                };
                let there = cur.as_ref().and_then(|c| c.payload.clone());
                let merged = restore_one(self, cur.clone(), &r.space_id, &r.key_id, p, id)
                    .map_err(|e| {
                        failed = Some(e);
                        Abort
                    })?;
                // Links to any of the tasks it was go on working, whichever list of them is newer.
                let Some(mut next) = merged.clone().or(cur).filter(|c| c.space_id == r.space_id)
                else {
                    return Ok(merged);
                };
                let Some(now) = next.payload.as_mut() else {
                    return Ok(merged);
                };
                let known = now.clone();
                for was in there.iter().flat_map(former_ids).chain(former_ids(p)) {
                    note_former(now, was);
                }
                if *now == known {
                    return Ok(merged);
                }
                next.dirty = true;
                next.rev += u64::from(merged.is_none());
                Ok(Some(next))
            })
            .await;
        if let Some(e) = failed {
            return Err(e);
        }
        Ok(done?)
    }

    /// Has the other records here (`all`) name the copies: tasks in a section or under a task
    /// that came back, comments, saved filters, settings, the user's marks on a task or habit.
    /// Not which tasks one was before, or the activity.
    async fn name_revived(
        &self,
        all: &[LocalRecord],
        plan: &Plan,
        may_write: &MayWrite,
    ) -> Result<()> {
        let id_key = self.id_key().await?;
        let mut names: IndexMap<String, &LocalRecord> = IndexMap::new();
        for r in all {
            let Some(p) = &r.payload else { continue };
            let kind = type_of(p);
            let own = r.space_id == self.personal_space()
                && matches!(
                    kind,
                    "filter" | "settings" | "follow" | "read" | "reminderSeen" | "habitPrefs"
                );
            let other = matches!(kind, "item" | "comment" | "habit" | "template");
            if plan.ids.contains_key(&r.id)
                || plan.ids.values().any(|to| *to == r.id)
                || !(own || other && may_write.can(&r.space_id))
                || renamed(p, &plan.refs) == *p
            {
                continue;
            }
            let to = id_about(p, &plan.ids, id_key.as_slice())?;
            names.insert(to.unwrap_or_else(|| r.id.clone()), r);
        }
        let order: Vec<String> = names.keys().cloned().collect();
        let now = self.now();
        let mut failed: Option<EngineError> = None;
        let done = self
            .storage
            .modify(&order, &mut |cur, id| {
                let Some(r) = names.get(id) else {
                    return Ok(None);
                };
                let done = if r.id != id {
                    under_new_id(self, cur, r, id, &plan.refs)
                } else {
                    let Some(c) = cur else { return Ok(None) };
                    let Some(p) = &c.payload else { return Ok(None) };
                    renamed_in_place(p, &plan.refs, &now).map(|next| {
                        (next != *p).then(|| LocalRecord {
                            payload: Some(next),
                            dirty: true,
                            rev: c.rev + 1,
                            ..c.clone()
                        })
                    })
                };
                done.map_err(|e| {
                    failed = Some(e);
                    Abort
                })
            })
            .await;
        if let Some(e) = failed {
            return Err(e);
        }
        Ok(done?)
    }
}
