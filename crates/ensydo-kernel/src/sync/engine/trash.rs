//! Port of the TS core's `sync/trash-sync.ts`: keeping the server's trash marks right
//! (`trash_mark.rs`, 5iguuKMi): what the engine does around them beyond the push itself. TS's
//! `TrashContext` is the engine itself here (storage, personal space, `roles()`, `touch`).

use crate::sorted::CollectSorted as _;
use std::collections::BTreeMap;

use ensydo_types::protocol::SpaceRole;
use indexmap::{IndexMap, IndexSet};
use serde_json::Value;

use super::deletions::as_base;
use super::{Result, SyncEngine, meta};
use crate::hlc::parse_hlc;
use crate::merge::{Obj, Strategy, fields_merged_by, time_of};
use crate::repo::{fields_of, type_of};
use crate::sync::shell::{Received, Shell};
use crate::sync::storage::{LocalRecord, StorageAdapter};
use crate::sync::transport::Transport;
use crate::sync::trash_mark::{in_trash, trash_mark, trash_parent_id};

/// A record's identity, as `Pick<LocalRecord, 'id' | 'spaceId' | 'payload'>` in TS: the rest of
/// the fields are never read by `trash_mark`.
fn bare(id: &str, space_id: &str, payload: &Obj) -> LocalRecord {
    LocalRecord {
        id: id.to_owned(),
        space_id: space_id.to_owned(),
        key_id: String::new(),
        payload: Some(payload.clone()),
        seq: 0,
        dirty: false,
        rev: 0,
        synced: None,
        pending: None,
        sent: Vec::new(),
    }
}

/// Whether a record waits to go out as the server has it, for its mark alone. A base says only of
/// texts and sets what they were, so everything else goes by the times: one that the base doesn't
/// name may be of a change that hasn't been sent. Only in someone else's comment or check-ins it's
/// theirs, where this device (`device`) didn't write it.
fn only_marked(r: &LocalRecord, me: &str, device: &str) -> bool {
    let (Some(p), Some(was)) = (&r.payload, &r.synced) else {
        return false;
    };
    if r.seq == 0 || !r.sent.is_empty() || !as_base(p, was) {
        return false;
    }
    let fields = fields_of(p);
    let whose = match type_of(p) {
        "comment" => "author",
        "habitLog" | "habitPrefs" => "user",
        _ => "",
    };
    let whose = fields.get(whose).and_then(Value::as_str);
    let theirs = whose.is_some_and(|user| user != me);
    let sent = times(was);
    // Deleting it isn't only theirs: a base names that time.
    let deleted = time_of(p, "deletedAt");
    if !deleted.is_empty() && !sent.contains(&&*deleted) {
        return false;
    }
    let as_sent = |of: &Obj| {
        times(of)
            .iter()
            .all(|t| sent.contains(t) || (theirs && parse_hlc(t).is_ok_and(|t| t.device != device)))
    };
    if !as_sent(p) {
        return false;
    }
    for name in fields_merged_by(type_of(p), Strategy::Entries) {
        let Some(entries) = fields.get(name).and_then(Value::as_object) else {
            continue;
        };
        if !entries.values().all(|e| e.as_object().is_none_or(as_sent)) {
            return false;
        }
    }
    true
}

/// The times a record, an entry of one or a base names.
fn times(of: &Obj) -> Vec<&str> {
    let mut all = Vec::new();
    all.extend(of.get("t").and_then(Value::as_str));
    if let Some(ts) = of.get("ts").and_then(Value::as_object) {
        for t in ts.values() {
            all.extend(t.as_str());
        }
    }
    all
}

impl<St: StorageAdapter, T: Transport, Sh: Shell> SyncEngine<St, T, Sh> {
    /// `markable`: whether this device may set a record's mark: a space it may write; a list's
    /// own record only as its owner (the server keeps no one else's mark there). Returns the
    /// roles to decide with.
    async fn markable(&self) -> Result<BTreeMap<String, SpaceRole>> {
        Ok(self
            .spaces()
            .await?
            .into_iter()
            .map(|s| (s.id, s.role))
            .collect_map())
    }

    fn may(&self, roles: &BTreeMap<String, SpaceRole>, id: &str, space_id: &str) -> bool {
        if space_id == self.personal_space() {
            return true;
        }
        let role = roles.get(space_id);
        if id == space_id {
            return role == Some(&SpaceRole::Owner);
        }
        matches!(role, Some(SpaceRole::Owner | SpaceRole::Editor))
    }

    /// `followTrash`: marks the comments of tasks, and the log and prefs of habits, that went
    /// into the trash or came back out, to be pushed again with their parent's mark: a restored
    /// task's comments must lose theirs, or the server would empty them from the trash with the
    /// rest. Those in a list the user may only view wait until they may write there
    /// ([`Self::mark_owed`]). `flipped`: ID → (type, space).
    pub(crate) async fn trash_follow(
        &self,
        flipped: &IndexMap<String, (String, String)>,
    ) -> Result<()> {
        let items: Vec<String> = flipped
            .iter()
            .filter(|(_, (kind, _))| kind == "item")
            .map(|(id, _)| id.clone())
            .collect();
        // A habit's log is in its space; its prefs follow it only there too (trashMark).
        let habit_spaces: IndexSet<&String> = flipped
            .values()
            .filter(|(kind, _)| kind == "habit")
            .map(|(_, space)| space)
            .collect();
        let mut candidates = if items.is_empty() {
            Vec::new()
        } else {
            self.storage.children_of(&items).await?
        };
        for space in habit_spaces {
            candidates.extend(self.storage.by_space(space).await?);
        }
        let viewed = self.viewed().await?;
        let (mut now, mut later) = (IndexSet::new(), IndexSet::new());
        for r in candidates {
            let follows = trash_parent_id(r.payload.as_ref())
                .and_then(|p| flipped.get(p))
                .is_some_and(|(_, space)| *space == r.space_id);
            if follows {
                let ids = if viewed.contains(&r.space_id) {
                    &mut later
                } else {
                    &mut now
                };
                ids.insert(r.id);
            }
        }
        self.owe_marks(&later, true).await?;
        let now: Vec<String> = now.into_iter().collect();
        self.touch(&now).await
    }

    /// The lists the user may only view. (Not one whose role isn't known yet: it may turn out to
    /// be one they may write in.)
    async fn viewed(&self) -> Result<Vec<String>> {
        let mut lists = Vec::new();
        for s in self.spaces().await? {
            if s.role == SpaceRole::Viewer {
                lists.push(s.id);
            }
        }
        Ok(lists)
    }

    /// Notes records whose mark the server needs, of a list the user may only view
    /// ([`meta::OWED_MARKS`]), or forgets them (`owed` false).
    async fn owe_marks(&self, ids: &IndexSet<String>, owed: bool) -> Result<()> {
        if ids.is_empty() {
            return Ok(());
        }
        self.update_queue::<String>(meta::OWED_MARKS, |mut list| {
            list.retain(|id| !ids.contains(id));
            if owed {
                list.extend(ids.iter().cloned());
            }
            list
        })
        .await
    }

    /// Before a push: the noted records ([`Self::owe_marks`]) go out with their mark, but for
    /// those in lists the user may still only view. Those that are gone are forgotten.
    pub(crate) async fn mark_owed(&self) -> Result<()> {
        let owed = self.queue::<String>(meta::OWED_MARKS).await?;
        if owed.is_empty() {
            return Ok(());
        }
        let viewed = self.viewed().await?;
        let mut due: IndexSet<String> = owed.iter().cloned().collect();
        for r in self.storage.get_many(&owed).await?.into_iter().flatten() {
            if viewed.contains(&r.space_id) {
                due.swap_remove(&r.id);
            }
        }
        let ids: Vec<String> = due.iter().cloned().collect();
        self.touch(&ids).await?;
        // After it: cut off in between, they go out twice, which changes nothing.
        self.owe_marks(&due, false).await
    }

    /// In the lists the user may only view, records that wait to go out for their mark alone wait
    /// no more: the server takes none of them. They'd count as changes the user made when logging
    /// out, and be kept as such when the list goes. They're noted instead ([`Self::owe_marks`]).
    /// What the user changed stays unsent, and so does what can't be told from it.
    pub(crate) async fn unmark_viewed(&self) -> Result<()> {
        let viewed = self.viewed().await?;
        if viewed.is_empty() {
            return Ok(());
        }
        let (me, device) = (self.personal_space(), self.device());
        let marked = |r: &LocalRecord| {
            r.dirty && viewed.contains(&r.space_id) && only_marked(r, me, &device)
        };
        let mut ids = Vec::new();
        let mut owed = IndexSet::new();
        for r in self.storage.dirty().await? {
            if marked(&r) {
                // (A list's own record is its owner's to mark.)
                if r.id != r.space_id {
                    owed.insert(r.id.clone());
                }
                ids.push(r.id);
            }
        }
        self.owe_marks(&owed, true).await?;
        for chunk in ids.chunks(49) {
            self.storage
                .modify(chunk, &mut |cur, _| {
                    Ok(cur
                        .filter(|c| marked(c))
                        .map(|c| LocalRecord { dirty: false, ..c }))
                })
                .await?;
        }
        Ok(())
    }

    /// `backfillTrashMarks` (trash-sync.ts): once per device, what's in the trash goes out again
    /// with the mark, so the server can empty it (records trashed before the mark, or by an app
    /// without it). Only records it has synced, in spaces it may write; the rest goes out with
    /// the mark when it's pushed anyway.
    pub(crate) async fn trash_backfill(&self) -> Result<()> {
        let roles = self.markable().await?;
        let (first, unsure) = {
            let mut st = self.st();
            (
                st.first_pull && st.server_marks,
                std::mem::take(&mut st.trash_unsure),
            )
        };
        if first {
            // Every record came with the server's mark, and was compared with it as it did.
            return self.trash_settle(&roles, &unsure).await;
        }
        let records = self.storage.all().await?;
        let by_id: BTreeMap<&str, &LocalRecord> =
            records.iter().map(|r| (r.id.as_str(), r)).collect_map();
        let due: Vec<String> = records
            .iter()
            .filter(|r| {
                r.payload.is_some()
                    && r.seq > 0
                    && !r.dirty
                    && self.may(&roles, &r.id, &r.space_id)
                    && trash_mark(
                        r,
                        by_id
                            .get(trash_parent_id(r.payload.as_ref()).unwrap_or(""))
                            .copied(),
                    )
            })
            .map(|r| r.id.clone())
            .collect();
        self.touch(&due).await
    }

    /// The marks a first pull couldn't judge when their records came (`trash_unsure`), now that
    /// their tasks and lists are here: the wrong ones go out again.
    async fn trash_settle(
        &self,
        roles: &BTreeMap<String, SpaceRole>,
        unsure: &BTreeMap<String, bool>,
    ) -> Result<()> {
        if unsure.is_empty() {
            return Ok(());
        }
        let ids: Vec<String> = unsure.keys().cloned().collect();
        let records: Vec<LocalRecord> = self
            .storage
            .get_many(&ids)
            .await?
            .into_iter()
            .flatten()
            .filter(|r| {
                r.payload.is_some() && r.seq > 0 && !r.dirty && self.may(roles, &r.id, &r.space_id)
            })
            .collect();
        let of: IndexSet<String> = records
            .iter()
            .filter_map(|r| trash_parent_id(r.payload.as_ref()))
            .map(ToOwned::to_owned)
            .collect();
        let of: Vec<String> = of.into_iter().collect();
        let parents = self.storage.get_many(&of).await?;
        let parents: BTreeMap<&str, &LocalRecord> = parents
            .iter()
            .flatten()
            .map(|r| (r.id.as_str(), r))
            .collect_map();
        let wrong: Vec<String> = records
            .iter()
            .filter(|r| {
                let of = trash_parent_id(r.payload.as_ref()).filter(|of| !of.is_empty());
                let parent = of.and_then(|of| parents.get(of).copied());
                let trashed = unsure.get(&r.id) == Some(&true);
                // (Its task isn't here at all: it can only be told to be in the trash.)
                let known = of.is_none() || parent.is_some_and(|p| p.payload.is_some());
                let mark = trash_mark(r, parent);
                mark != trashed && (known || mark)
            })
            .map(|r| r.id.clone())
            .collect();
        self.touch(&wrong).await
    }

    /// `healTrashMarks`: after a pull, puts right what the server's marks say wrong (5iguuKMi). A
    /// task or habit restored elsewhere (an app without the mark doesn't push its comments
    /// again) takes its comments, log and prefs out of the trash here; and a record that came
    /// marked differently from what it is here (a conflict that kept the server's copy, a record
    /// pushed before the mark) goes out again with the right one. A task or habit out of the trash
    /// here that the server still has in it (a backup brought it back) takes its own along too: they
    /// may be here as synced, and nothing else would send them. `received`: each record as merged,
    /// with the server's mark on the version that came (`PushRecord.trashed`).
    pub(crate) async fn heal_trash_marks(&self, received: &[(Received, bool)]) -> Result<()> {
        let roles = self.markable().await?;
        let mut restored: IndexMap<String, (String, String)> = IndexMap::new();
        for (x, trashed) in received {
            let kind = x.after.get("type").and_then(Value::as_str);
            let before_kind = x
                .before
                .as_ref()
                .and_then(|b| b.get("type"))
                .and_then(Value::as_str);
            if matches!(kind, Some("item" | "habit"))
                && before_kind == kind
                && (in_trash(&x.id, &x.space_id, x.before.as_ref())
                    || (*trashed && self.may(&roles, &x.id, &x.space_id)))
                && !in_trash(&x.id, &x.space_id, Some(&x.after))
            {
                restored.insert(
                    x.id.clone(),
                    (kind.unwrap_or("").to_owned(), x.space_id.clone()),
                );
            }
        }
        if !restored.is_empty() {
            self.trash_follow(&restored).await?;
        }
        let came: BTreeMap<&str, &(Received, bool)> =
            received.iter().map(|x| (x.0.id.as_str(), x)).collect_map();
        let mut wrong: Vec<String> = Vec::new();
        let first = self.st().first_pull;
        for (x, trashed) in received {
            // (A first pull knows its lists' roles only after its first page.)
            let may = self.may(&roles, &x.id, &x.space_id);
            if !may && !first {
                continue;
            }
            let r = bare(&x.id, &x.space_id, &x.after);
            // (`of ? …` / `of && …`: an empty ID is none.)
            let of = trash_parent_id(Some(&x.after)).filter(|of| !of.is_empty());
            let parent = match of {
                Some(of) => match came.get(of) {
                    Some((p, _)) => Some(bare(&p.id, &p.space_id, &p.after)),
                    None => self.storage.get(of).await?,
                },
                None => None,
            };
            // Without its task or habit here (not pulled yet, or unreadable), this device can't
            // tell.
            let unknown = of.is_some() && parent.as_ref().is_none_or(|p| p.payload.is_none());
            if !unknown && trash_mark(&r, parent.as_ref()) == *trashed {
                // (It may have come before, on an earlier page.)
                self.st().trash_unsure.remove(&x.id);
                continue;
            }
            if first && (unknown || !may) {
                self.st().trash_unsure.insert(x.id.clone(), *trashed);
            } else if !unknown {
                wrong.push(x.id.clone());
            }
        }
        if !wrong.is_empty() {
            self.touch(&wrong).await?;
        }
        Ok(())
    }
}
