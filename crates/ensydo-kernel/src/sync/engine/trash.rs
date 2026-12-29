//! Port of the TS core's `sync/trash-sync.ts`: keeping the server's trash marks right
//! (`trash_mark.rs`, 5iguuKMi): what the engine does around them beyond the push itself. TS's
//! `TrashContext` is the engine itself here (storage, personal space, `roles()`, `touch`).

use crate::sorted::CollectSorted as _;
use std::collections::BTreeMap;

use ensydo_types::protocol::SpaceRole;
use indexmap::{IndexMap, IndexSet};

use super::{Result, SyncEngine};
use crate::sync::shell::{Received, Shell};
use crate::sync::storage::{LocalRecord, StorageAdapter};
use crate::sync::transport::Transport;
use crate::sync::trash_mark::{in_trash, trash_mark, trash_parent_id};

/// A record's identity, as `Pick<LocalRecord, 'id' | 'spaceId' | 'payload'>` in TS: the rest of
/// the fields are never read by `trash_mark`.
fn bare(id: &str, space_id: &str, payload: &crate::merge::Obj) -> LocalRecord {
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
    /// rest. `flipped`: ID → (type, space).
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
        let followers: IndexSet<String> = candidates
            .into_iter()
            .filter(|r| {
                flipped
                    .get(trash_parent_id(r.payload.as_ref()).unwrap_or(""))
                    .is_some_and(|(_, space)| *space == r.space_id)
            })
            .map(|r| r.id)
            .collect();
        let ids: Vec<String> = followers.into_iter().collect();
        self.touch(&ids).await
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
            let kind = x.after.get("type").and_then(serde_json::Value::as_str);
            let before_kind = x
                .before
                .as_ref()
                .and_then(|b| b.get("type"))
                .and_then(serde_json::Value::as_str);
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
