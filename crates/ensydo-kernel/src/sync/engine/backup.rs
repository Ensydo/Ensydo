//! Port of the backup part of the TS core's `sync/engine.ts`: [`SyncEngine::backup_records`]
//! (every record encrypted as the server stores it), [`SyncEngine::restore_backup`] (merging a
//! backup's records into this device's data, another user's included) and what it moves
//! (`renameRecord`, `moveRecord`, `ownCopy`, `ownLists`, `backupOwnLists`).

use std::collections::BTreeMap;

use ensydo_types::payload::PAYLOAD_SCHEMA;
use ensydo_types::protocol::{SpaceKind, SpaceRole};
use indexmap::{IndexMap, IndexSet};
use serde::{Deserialize, Serialize};
use serde_json::{Map, Value, json};
use zeroize::Zeroizing;

use super::{
    EngineError, OPEN_BATCH, RecordRef, Result, joined_mark, meta, parse_key_id, remade_mark,
    space_key_id,
};
use crate::encoding::{from_base64, to_base64};
use crate::js::truthy;
use crate::keys::{derive_id_key, generate_key, list_id_key_for, record_ids};
use crate::legacy_labels::{derive_old_id_key, old_personal_area_ids};
use crate::merge::{Obj, max_t, merge_entry, normalize, out_of_trash};
use crate::record_crypto::{RecordAddress, encrypt_json};
use crate::schema::is_personal_only;
use crate::sorted::CollectSorted as _;
use crate::sync::open::{OpenJob, OpenResult};
use crate::sync::shell::{Shell, ShellRandom};
use crate::sync::storage::{Abort, LocalRecord, StorageAdapter};
use crate::sync::transport::Transport;
use crate::sync::trash_mark::in_trash;
use crate::view::{ListOwners, inbox};

use super::SyncEngine;
use super::keyring::restore_one;
use super::revived::{former_ids, may_revive};

/// `BackupRecord` (`backup.ts`): a record in a backup, as the server stores it, without its seq.
/// Field names are TS's own (`space_id`, `key_id`).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct BackupRecord {
    /// Its space.
    pub space_id: String,
    /// Its ID.
    pub id: String,
    /// Its key ID.
    pub key_id: String,
    /// The encrypted payload.
    pub ciphertext: Vec<u8>,
    /// The server had it as it is here when the backup was made. Backups from before it was noted
    /// don't say: false.
    pub sent: bool,
}

/// What [`SyncEngine::backup_records`] returns.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct BackupRecords {
    /// The records, key records first.
    pub records: Vec<BackupRecord>,
    /// Records with neither a key here nor a server version: left out.
    pub skipped: usize,
}

/// A space of the backup's device (`Pick<SpaceInfo, 'id' | 'kind' | 'role'>`).
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
pub struct BackupSpace {
    /// What it is.
    pub kind: SpaceKind,
    /// The backup's user's role in it.
    pub role: SpaceRole,
}

/// `restoreBackup`'s `backup` argument.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct BackupInfo {
    /// The user who made the backup.
    pub user_id: String,
    /// The spaces the backup's device knew, by ID.
    pub spaces: IndexMap<String, BackupSpace>,
}

impl BackupInfo {
    /// Whether list `id` was its user's own, as far as it says (one it doesn't name was).
    fn owns(&self, id: &str) -> bool {
        let list = self.spaces.get(id);
        list.is_none_or(|s| s.role == SpaceRole::Owner)
    }
}

/// `restoreBackup`'s `opts`. Its `Debug` shows no key.
#[derive(Clone, Default)]
pub struct RestoreOptions {
    /// The master key the backup was made with, when it isn't this engine's (VF8OYsDA).
    pub master_key: Option<crate::sodium::Key>,
    /// Another user's backup goes into an account that has data of its own.
    pub join: bool,
    /// Keeps which records it brought ([`SyncEngine::brought`]).
    pub keep: bool,
}

/// The records a backup of the user `from` brought here, by the IDs they have now.
#[derive(Serialize, Deserialize)]
struct Brought {
    from: String,
    ids: Vec<String>,
}

crate::keys::redacted_debug!(RestoreOptions);

/// What `restoreBackup` returns.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize)]
pub struct RestoreResult {
    /// Records that changed or came new.
    pub restored: usize,
    /// Records already here as in the backup.
    pub unchanged: usize,
    /// Records left out, profiles aside.
    pub skipped: usize,
    /// The backup's list IDs to the ones they got here (attachments go to those).
    pub spaces: IndexMap<String, String>,
    /// Joining: the backup's records that got new IDs here (theirs were taken), by their old ones.
    pub items: IndexMap<String, String>,
}

/// This user's Inbox and "Personal" area (`{ inbox, area }`).
#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub(crate) struct OwnLists {
    pub inbox: Option<String>,
    pub area: Option<String>,
}

/// What becomes of a backup's space here (`fate`).
#[derive(Clone, Copy, PartialEq, Eq)]
enum Fate {
    Keep,
    Copy,
}

/// A record ready to merge: where it goes and what it holds.
struct Ready {
    space_id: String,
    key_id: String,
    payload: Obj,
    sent: bool,
}

/// A list's record for [`inbox::pick`] and [`first_area`] (`{ id, payload? }`).
struct ListRec<'a> {
    id: &'a str,
    payload: Option<&'a Obj>,
}

type Moves = IndexMap<String, IndexMap<String, String>>;

fn type_of(p: &Obj) -> &str {
    p.get("type").and_then(Value::as_str).unwrap_or("")
}

fn fields_of(p: &Obj) -> Option<&Obj> {
    p.get("fields").and_then(Value::as_object)
}

/// `p.fields[name]` as a string.
fn field_str<'a>(p: &'a Obj, name: &str) -> Option<&'a str> {
    fields_of(p)?.get(name)?.as_str()
}

fn obj(v: Value) -> Obj {
    match v {
        Value::Object(m) => m,
        _ => Map::new(),
    }
}

fn b64(text: &str) -> Result<Zeroizing<Vec<u8>>> {
    from_base64(text)
        .map(Zeroizing::new)
        .map_err(|e| EngineError::Other(e.to_string()))
}

/// The `swap` of `renameRecord` and `moveRecord`: every string value that is a key of `map`
/// becomes its value, in nested arrays and objects too.
pub(super) fn swap(x: &Value, map: &IndexMap<String, String>) -> Value {
    match x {
        Value::String(s) => Value::String(map.get(s).cloned().unwrap_or_else(|| s.clone())),
        Value::Array(a) => Value::Array(a.iter().map(|v| swap(v, map)).collect()),
        Value::Object(o) => {
            Value::Object(o.iter().map(|(k, v)| (k.clone(), swap(v, map))).collect())
        }
        other => other.clone(),
    }
}

/// Gives `to` the place of the user `from` among those who take part in a routine (`joined`, whose
/// keys are user IDs, which [`swap`] leaves alone), with its times: the newer of the two where
/// `to` has one already.
fn take_over_joined(habit: &mut Obj, from: &str, to: &str) -> Result<()> {
    let joined = habit
        .get_mut("fields")
        .and_then(|f| f.get_mut("joined"))
        .and_then(Value::as_object_mut);
    let Some(joined) = joined else {
        return Ok(());
    };
    if let Some(theirs) = joined.shift_remove(from) {
        let both = match (joined.get(to).and_then(Value::as_object), &theirs) {
            (Some(own), Value::Object(theirs)) => Value::Object(merge_entry(own, theirs)?),
            _ => theirs,
        };
        joined.insert(to.to_owned(), both);
    }
    Ok(())
}

/// `firstArea`: of these lists' records, the first of `ids` that is an area that isn't deleted.
fn first_area(lists: &[ListRec<'_>], ids: &[String]) -> Option<String> {
    for id in ids {
        let p = lists.iter().find(|l| l.id == id).and_then(|l| l.payload);
        if let Some(p) = p
            && type_of(p) == "list"
            && field_str(p, "kind") == Some("area")
            && !truthy(fields_of(p).and_then(|f| f.get("deletedAt")))
        {
            return Some(id.clone());
        }
    }
    None
}

/// `personalAreaIds`: the "Personal" area's IDs a user with `master_key` may have
/// (`ensurePersonalArea`'s, earlier labels').
fn personal_area_ids(master_key: &[u8], personal_space: &str) -> Result<Vec<String>> {
    let mut ids = vec![record_ids::personal_area(
        derive_id_key(master_key)?.as_slice(),
        personal_space,
    )?];
    ids.extend(old_personal_area_ids(
        derive_old_id_key(master_key)?.as_slice(),
        personal_space,
    )?);
    Ok(ids)
}

/// What was moved to another list here, with the purge of the old record still to go out.
#[derive(Default)]
struct MovedAway {
    /// All of it, by its old ID
    moves: IndexSet<String>,
    /// What the tasks here were before they were moved: each says so itself. (A move of several
    /// has one list of copies, which doesn't say which is whose.)
    tasks: IndexSet<String>,
    /// Those with a copy here: a habit has one, and its logs go with it.
    others: IndexSet<String>,
    /// The lists that tasks here are in, by the IDs they had before a move, whether its purge went
    /// out or not (only lists the user may write in)
    went_to: IndexMap<String, IndexSet<String>>,
}

impl MovedAway {
    /// Whether the record `id` of a list that comes back as the new list `copy` went on in another one.
    /// (In a list that keeps its ID, the server says so when the record is pushed again.)
    fn left(&self, id: &str, p: &Obj, copy: &str) -> bool {
        let task = match type_of(p) {
            "item" => Some(id),
            "comment" => field_str(p, "item"),
            _ => None,
        };
        task.is_some_and(|t| self.task_left(t, copy))
    }

    /// [`Self::left`] of the task `id`.
    fn task_left(&self, id: &str, copy: &str) -> bool {
        let to = self.went_to.get(id);
        to.is_some_and(|to| to.iter().any(|s| s != copy))
    }

    /// Whether the record `id` of a backup is here, in another list. (A comment goes with its task.)
    fn has(&self, id: &str, p: &Obj) -> bool {
        self.moves.contains(id)
            && match type_of(p) {
                "item" => self.tasks.contains(id),
                "comment" => field_str(p, "item").is_some_and(|t| self.tasks.contains(t)),
                _ => self.others.contains(id),
            }
    }
}

impl<St: StorageAdapter, T: Transport, Sh: Shell> SyncEngine<St, T, Sh> {
    /// `backupRecords`: every record here encrypted as the server would store it, for a backup
    /// (backup.ts): all of them, whatever a view has read. A server version that can't be read
    /// here (a newer client's) goes in as it came. Records with neither (no key here yet) are
    /// left out and counted.
    ///
    /// # Errors
    /// `Locked`, or when storage or a key derivation fails.
    pub async fn backup_records(&self) -> Result<BackupRecords> {
        self.master_key()?;
        let mut records: Vec<BackupRecord> = Vec::new();
        let mut skipped = 0;
        let mut step = 0usize;
        for r in self.storage.all().await? {
            // Sodium is synchronous: let the page breathe now and then.
            step += 1;
            if step.is_multiple_of(500) {
                self.shell.pause_for_page().await;
            }
            let profile = r.payload.as_ref().is_some_and(|p| type_of(p) == "profile")
                && r.key_id == space_key_id(&r.space_id, 1);
            let mut key = None;
            if r.payload.is_some() {
                key = self.key_for(&r.key_id).await?;
                if key.is_none() && profile {
                    key = self.profile_key(&r.space_id).await?;
                }
            }
            if let (Some(key), Some(payload)) = (key, &r.payload) {
                let address = RecordAddress {
                    space_id: &r.space_id,
                    id: &r.id,
                    key_id: &r.key_id,
                };
                let ciphertext = encrypt_json(
                    &mut ShellRandom(&self.shell),
                    &address,
                    key.as_slice(),
                    &Value::Object(payload.clone()),
                )
                .map_err(|e| EngineError::Other(e.to_string()))?;
                records.push(BackupRecord {
                    space_id: r.space_id.clone(),
                    id: r.id.clone(),
                    key_id: r.key_id.clone(),
                    ciphertext,
                    sent: r.seq > 0 && !r.dirty,
                });
            } else if let Some(p) = &r.pending {
                records.push(BackupRecord {
                    space_id: p.space_id.clone(),
                    id: p.id.clone(),
                    key_id: p.key_id.clone(),
                    ciphertext: p.ciphertext.clone(),
                    sent: true,
                });
            } else {
                skipped += 1;
            }
        }
        // Key records first: restoring needs them for everything else.
        records.sort_by_key(|r| r.key_id != "master");
        Ok(BackupRecords { records, skipped })
    }
}

impl<St: StorageAdapter, T: Transport, Sh: Shell> SyncEngine<St, T, Sh> {
    /// Opens `jobs` in batches of [`OPEN_BATCH`] (the loops of `restoreBackup` and
    /// `backupOwnLists`).
    ///
    /// # Errors
    /// What `openRecords` threw.
    async fn open_in_batches(&self, jobs: &[OpenJob]) -> Result<Vec<OpenResult>> {
        let mut out = Vec::with_capacity(jobs.len());
        for batch in jobs.chunks(OPEN_BATCH) {
            out.extend(self.shell.open_records(batch.to_vec()).await?);
        }
        Ok(out)
    }

    /// `restoreBackup`'s `fate`: what becomes of a backup's space here (kept (moved, for another
    /// account), copied, or left out).
    async fn backup_fate(
        &self,
        space_id: &str,
        from: &str,
        backup: &BackupInfo,
        listed: &[ensydo_types::protocol::SpaceInfo],
        pulled: bool,
        deleted: &IndexSet<String>,
    ) -> Result<Option<Fate>> {
        if space_id == from {
            return Ok(Some(Fate::Keep));
        }
        // A space the backup's device never synced was made there, by the user.
        let was = backup.spaces.get(space_id).copied().unwrap_or(BackupSpace {
            kind: SpaceKind::List,
            role: SpaceRole::Owner,
        });
        if was.kind == SpaceKind::Profile {
            return Ok(None);
        }
        // Another account's backup.
        if from != self.personal_space() {
            return Ok(Some(if was.role == SpaceRole::Owner {
                Fate::Keep
            } else {
                Fate::Copy
            }));
        }
        // Deleted for good on this device: it comes back as a task does, but the old one stays
        // deleted, whether the server knows yet or there is none (zrVb0iBW).
        if deleted.contains(space_id) {
            return Ok(Some(Fate::Copy));
        }
        if let Some(now) = listed.iter().find(|s| s.id == space_id) {
            return Ok(
                (now.kind == SpaceKind::List && now.role != SpaceRole::Viewer)
                    .then_some(Fate::Keep),
            );
        }
        if !pulled {
            return Ok((was.role == SpaceRole::Owner).then_some(Fate::Keep));
        }
        // Made here since the last pull: not on the server yet.
        if self.is_here(space_id).await? {
            return Ok(Some(Fate::Keep));
        }
        Ok(Some(Fate::Copy))
    }

    /// Whether this list is here itself, not only something about it.
    async fn is_here(&self, space_id: &str) -> Result<bool> {
        let list = self.storage.get(space_id).await?;
        Ok(list.is_some_and(|r| r.space_id == space_id))
    }

    /// The lists that are this user's alone: nobody else is in them, and they have no link. Only
    /// into such a one does a restore put what it didn't put there on this device before.
    async fn mine_alone(&self) -> Result<IndexSet<String>> {
        Ok(self
            .spaces()
            .await?
            .into_iter()
            .filter(|s| {
                s.kind == SpaceKind::List
                    && s.role == SpaceRole::Owner
                    && s.members <= 1
                    && s.link.is_none()
            })
            .map(|s| s.id)
            .collect())
    }

    /// The copy of the backup's list `space_id` that another of the user's devices restored and
    /// this one has by now: a list with that list's records (they keep their IDs in a copy) that
    /// wasn't there beside it in the backup. A second one would stay empty, as the IDs are taken.
    /// Only one that's the user's alone: whoever else is in a list could have put them there.
    /// One in the trash counts, as when this device restores again: its tasks are there with it.
    async fn copied_elsewhere(
        &self,
        records: &[BackupRecord],
        space_id: &str,
        deleted: &IndexSet<String>,
    ) -> Result<Option<String>> {
        let ids: Vec<String> = records
            .iter()
            .filter(|r| r.space_id == space_id && r.id != space_id)
            .map(|r| r.id.clone())
            .collect();
        let mut found: IndexMap<String, usize> = IndexMap::new();
        for r in self.storage.get_many(&ids).await?.into_iter().flatten() {
            if r.space_id != space_id {
                *found.entry(r.space_id).or_default() += 1;
            }
        }
        let mine = self.mine_alone().await?;
        let mut best: Option<(String, usize)> = None;
        for (id, n) in found {
            if mine.contains(&id)
                && !records.iter().any(|r| r.space_id == id)
                && !deleted.contains(&id)
                && best.as_ref().is_none_or(|(_, most)| n > *most)
                && self.is_here(&id).await?
            {
                best = Some((id, n));
            }
        }
        Ok(best.map(|(id, _)| id))
    }

    /// The lists deleted for good on this device: the deletion waits to go out (without a server
    /// for good), or went out (the last pull may still list them). Not one that's here: handed
    /// over and left, it was logged as deleted, and the user is in it again; or it's their
    /// Personal area, made again.
    async fn deleted_here(&self) -> Result<IndexSet<String>> {
        let mut ids: IndexSet<String> = self
            .queue::<String>(meta::SPACE_DELETES)
            .await?
            .into_iter()
            .collect();
        let sent = self
            .deletion_log::<super::pull::IdOnly>(meta::SPACE_DELETE_LOG)
            .await?;
        ids.extend(sent.into_iter().map(|d| d.id));
        let mut gone = IndexSet::new();
        for id in ids {
            if !self.is_here(&id).await? {
                gone.insert(id);
            }
        }
        Ok(gone)
    }

    /// Which of the records that moves here copied and purged (`moves`: each with the copies made
    /// of it) went on under another ID that's still here.
    /// With `copying` (a list comes back as a new one), also where moved tasks are now.
    async fn moved_away(
        &self,
        moves: IndexMap<String, Vec<String>>,
        copying: bool,
    ) -> Result<MovedAway> {
        if moves.is_empty() && !copying {
            return Ok(MovedAway::default());
        }
        let may_write = self.may_write().await?;
        let all = self.storage.all().await?;
        let here: IndexSet<&str> = all.iter().map(|r| r.id.as_str()).collect();
        // Moved more than once: the last copy counts.
        let on = |copies: &[String]| {
            let mut seen: IndexSet<&str> = copies.iter().map(String::as_str).collect();
            let mut next = 0;
            while let Some(&id) = seen.get_index(next) {
                if here.contains(id) {
                    return true;
                }
                seen.extend(moves.get(id).into_iter().flatten().map(String::as_str));
                next += 1;
            }
            false
        };
        let mut went_to: IndexMap<String, IndexSet<String>> = IndexMap::new();
        for r in all.iter().filter(|r| may_write.can(&r.space_id)) {
            let Some(p) = r.payload.as_ref().filter(|p| type_of(p) == "item") else {
                continue;
            };
            for id in former_ids(p) {
                went_to
                    .entry(id.to_owned())
                    .or_default()
                    .insert(r.space_id.clone());
            }
        }
        Ok(MovedAway {
            went_to,
            tasks: all
                .iter()
                .filter_map(|r| r.payload.as_ref())
                .filter(|p| type_of(p) == "item")
                .flat_map(former_ids)
                .map(str::to_owned)
                .collect(),
            others: moves
                .iter()
                .filter(|(_, copies)| on(copies))
                .map(|(id, _)| id.clone())
                .collect(),
            moves: moves.keys().cloned().collect(),
        })
    }

    /// `restoreBackup`: restores a backup's records (backup.ts) into this device's data, merged
    /// like a sync merges the server's versions: nothing here is overwritten, newer values win
    /// field by field, and whatever changed or is new goes out with the next sync. Needs the
    /// master key the backup was made with (the engine's). `backup.user_id` is the user who made
    /// it. For another user (a new account: the server lost its data, or there was none)
    /// everything moves (`moveRecord`): the personal space's records to this one's, under IDs
    /// derived from it, and each list to a new space ID, as the server may still have the old
    /// one; values naming the old user or spaces name the new ones.
    ///
    /// A list the user isn't in any more (left, removed, handed over and left, deleted), or for
    /// another account one the user didn't own, comes back as a new list of the user's own
    /// (HGEceSWA): same name, all its records, a new space ID and a new key, the user its owner;
    /// the old list isn't touched, and nothing is pushed into a space the server would refuse.
    /// Whether the user is still in a list is the last pull's word: before any (local mode) the
    /// lists keep their IDs, but those deleted for good here (`deleted_here`).
    ///
    /// Left out: lists the user is still in but may only view, profile spaces, what was moved to
    /// another list here and is still there (`moved_away`), and records that can't be read (counted
    /// in `skipped`, all but the profiles). `spaces` maps the backup's list IDs to the ones they got here (attachments
    /// go to those).
    ///
    /// `opts.master_key`: the master key the backup was made with, when it isn't this engine's (a
    /// local profile's data added to an account that has keys of its own, VF8OYsDA).
    /// `opts.join`: another user's backup goes into an account that has data of its own, which
    /// it adds to and changes nothing of: its settings stay out, and its Inbox's tasks and
    /// sections go into this account's Inbox instead of making a second one, its "Personal"
    /// area's lists into this account's "Personal" area the same way. Restored again, it decides
    /// the same.
    ///
    /// # Errors
    /// `Locked`, or when storage, a key derivation or a merge fails.
    #[expect(
        clippy::too_many_lines,
        reason = "one TS method, ported in its order of storage calls"
    )]
    pub async fn restore_backup(
        &self,
        records: &[BackupRecord],
        backup: &BackupInfo,
        opts: &RestoreOptions,
    ) -> Result<RestoreResult> {
        let engine_key = self.master_key()?;
        // Else one the backup has counts as here, and the next pull drops it.
        self.drop_pushed_away().await?;
        // What the backup's own records (its key records among them) are opened with.
        let master_key = opts.master_key.clone().unwrap_or(engine_key);
        let from = backup.user_id.as_str();
        let moving = from != self.personal_space();
        let join = moving && opts.join;
        // Joining: the backup's Inbox and Personal area are found first, as what becomes of them
        // decides their key records'.
        let own = if join {
            Some(
                self.backup_own_lists(records, backup, master_key.as_slice())
                    .await?,
            )
        } else {
            None
        };
        let listed = self.spaces().await?;
        // The server's word on which lists the user is in: none before the first pull.
        let pulled = self.storage.get_meta(meta::SPACES).await?.is_some();
        let deleted = self.deleted_here().await?;
        // The backup's spaces and where they go here: for another account the same new ones each
        // time, so restoring it again (to retry its attachments) merges instead of copying.
        let mut moves = self.moves().await?;
        let mut moved: IndexMap<String, String> = moves.entry(from.to_owned()).or_default().clone();
        // Joining: the backup's Inbox and Personal area that go into this account's (by their
        // IDs), with the key ID their records take there; decided once (joinedMark), so a
        // restore again decides the same.
        let mut joined: IndexMap<String, String> = IndexMap::new();
        let mut join_keys: IndexMap<String, String> = IndexMap::new();
        if let Some(own) = &own {
            let here = self.own_lists().await?;
            for (from_list, here_list) in [(&own.inbox, &here.inbox), (&own.area, &here.area)] {
                let Some(from_list) = from_list else {
                    continue;
                };
                let before = moved
                    .get(from_list)
                    .filter(|s| !s.is_empty() && !deleted.contains(*s))
                    .cloned();
                let mut to: Option<String> = None;
                if let Some(before) = before {
                    if moved.get(&joined_mark(from_list)) == Some(&before) {
                        to = Some(before);
                    }
                } else if let Some(h) = here_list
                    && self.current_key_id(h).await?.is_some()
                {
                    moved.insert(joined_mark(from_list), h.clone());
                    moved.insert(from_list.clone(), h.clone());
                    to = Some(h.clone());
                }
                let key_id = match &to {
                    Some(to) => self.current_key_id(to).await?,
                    None => None,
                };
                let (Some(to), Some(key_id)) = (to, key_id) else {
                    continue;
                };
                joined.insert(from_list.clone(), to);
                join_keys.insert(from_list.clone(), key_id);
            }
        }
        // A record of a backup's list itself that joins one here: left out (the one here stays).
        let joined_own = |r: &BackupRecord, p: &Obj| -> bool {
            let kind = type_of(p);
            (r.id == r.space_id && joined.contains_key(&r.id))
                || (kind == "key"
                    && p.get("spaceId")
                        .and_then(Value::as_str)
                        .is_some_and(|s| joined.contains_key(s)))
                || (matches!(kind, "owner" | "placement" | "notify" | "listLayout")
                    && field_str(p, "list").is_some_and(|l| joined.contains_key(l)))
        };
        let mut spaces: IndexMap<String, String> = IndexMap::new();
        spaces.insert(from.to_owned(), self.personal_space().to_owned());
        // The backup's lists that come back as new ones of the user's own (by their old IDs).
        let mut copies: IndexSet<String> = IndexSet::new();
        // Another account's that came here before and was deleted for good here, made again:
        // what had gone on from there in another list stays out, as with `copies`.
        let mut remade: IndexSet<String> = IndexSet::new();
        let mut decided: IndexSet<String> = IndexSet::new();
        decided.insert(from.to_owned());
        for r in records {
            if decided.contains(&r.space_id) {
                continue;
            }
            decided.insert(r.space_id.clone());
            let Some(f) = self
                .backup_fate(&r.space_id, from, backup, &listed, pulled, &deleted)
                .await?
            else {
                continue;
            };
            if f == Fate::Copy {
                copies.insert(r.space_id.clone());
            }
            let to = if moving || f == Fate::Copy {
                // Not into one that's gone by now: nothing comes back in it, or it never syncs.
                let before = match moved.get(&r.space_id) {
                    Some(id) if deleted.contains(id) => None,
                    // (Nor one given away since that they may only view: it takes nothing.)
                    Some(id) => match listed.iter().find(|s| &s.id == id) {
                        Some(now) => (now.role != SpaceRole::Viewer).then(|| id.clone()),
                        None if pulled && !self.is_here(id).await? => None,
                        None => Some(id.clone()),
                    },
                    None => None,
                };
                let before = match before {
                    None if !moving => {
                        self.copied_elsewhere(records, &r.space_id, &deleted)
                            .await?
                    }
                    before => before,
                };
                let mark = remade_mark(&r.space_id);
                let again = moving
                    && match &before {
                        // (Restored into once more.)
                        Some(id) => moved.get(&mark) == Some(id),
                        // (Not one a restore that was cut off had only named: it was never here.)
                        None => moved
                            .get(&r.space_id)
                            .is_some_and(|id| deleted.contains(id)),
                    };
                let id = match before {
                    Some(id) => id,
                    None => crate::ids::new_id(&mut ShellRandom(&self.shell)),
                };
                if again {
                    remade.insert(r.space_id.clone());
                    moved.insert(mark, id.clone());
                }
                moved.insert(r.space_id.clone(), id.clone());
                id
            } else {
                r.space_id.clone()
            };
            spaces.insert(r.space_id.clone(), to);
        }
        if moving || !copies.is_empty() {
            moves.insert(from.to_owned(), moved.clone());
            self.storage
                .set_meta(meta::MOVES, &serde_json::to_string(&moves)?)
                .await?;
        }
        // Joining: what the backup's IDs become here. Its lists' records keep theirs, except one
        // this account has already in another space (a local profile restored from this
        // account's backup, VF8OYsDA), which gets a new one, so it comes over instead of being
        // left out; values naming it name the new one. Decided once, like the spaces.
        let mut ids = spaces.clone();
        let mut items: IndexMap<String, String> = IndexMap::new();
        if join {
            let listed_records: Vec<&BackupRecord> = records
                .iter()
                .filter(|r| {
                    r.space_id != from && r.id != r.space_id && spaces.contains_key(&r.space_id)
                })
                .collect();
            let here = self
                .storage
                .get_many(
                    &listed_records
                        .iter()
                        .map(|r| r.id.clone())
                        .collect::<Vec<_>>(),
                )
                .await?;
            for (k, r) in listed_records.iter().enumerate() {
                let cur = here.get(k).and_then(Option::as_ref);
                let taken = moved.get(&r.id).is_some_and(|s| !s.is_empty());
                if !taken && cur.is_none_or(|c| Some(&c.space_id) == spaces.get(&r.space_id)) {
                    continue;
                }
                // `moved[r.id] ??= newId()`: one there is kept, even an empty one.
                let id = match moved.get(&r.id) {
                    Some(id) => id.clone(),
                    None => {
                        let id = crate::ids::new_id(&mut ShellRandom(&self.shell));
                        moved.insert(r.id.clone(), id.clone());
                        id
                    }
                };
                items.insert(r.id.clone(), id.clone());
                ids.insert(r.id.clone(), id);
            }
            if !items.is_empty() {
                moves.insert(from.to_owned(), moved.clone());
                self.storage
                    .set_meta(meta::MOVES, &serde_json::to_string(&moves)?)
                    .await?;
            }
        }
        // Which of the lists that come back under a new ID is the Inbox: only that one keeps the
        // mark, which anyone in a list could give it.
        let its_inbox = match &own {
            Some(own) => own.inbox.clone(),
            None if moving || !copies.is_empty() => {
                self.backup_own_lists(records, backup, master_key.as_slice())
                    .await?
                    .inbox
            }
            None => None,
        };
        // Within the account only the copied lists' IDs change.
        let renamed: IndexMap<String, String> = copies
            .iter()
            .filter_map(|id| spaces.get(id).map(|to| (id.clone(), to.clone())))
            .collect();
        let copied_to: IndexSet<String> = renamed.values().cloned().collect();
        // Purges still to go out here. What the user deleted for good comes back, as it does once
        // the purge went out (`revived.rs`); what they moved to another list doesn't, as long as
        // it's there.
        let mut purging: IndexSet<String> = IndexSet::new();
        let mut moves_out: IndexMap<String, Vec<String>> = IndexMap::new();
        // When those were last put in the trash or taken out of it.
        let mut trashed: BTreeMap<String, String> = BTreeMap::new();
        for p in self.queue::<super::QueuedPurge>(meta::PURGES).await? {
            if let Some(at) = p.trashed {
                trashed.insert(p.purge.id.clone(), at);
            }
            if let Some(copies) = p.copies {
                moves_out.insert(p.purge.id.clone(), copies);
            }
            purging.insert(p.purge.id);
        }
        let moved_away = self
            .moved_away(moves_out, !copies.is_empty() || !remade.is_empty())
            .await?;
        // The backup's list keys, from its key records: what its other records are opened with.
        let mut keys: IndexMap<String, Zeroizing<Vec<u8>>> = IndexMap::new();
        let mut restored = 0usize;
        let mut unchanged = 0usize;
        let mut skipped = 0usize;
        // Profiles stay out on purpose, their keys too: nothing the user would miss.
        let is_profile = |id: &str| {
            let was = backup.spaces.get(id).map(|s| s.kind);
            !spaces.contains_key(id) && was == Some(SpaceKind::Profile)
        };
        let mut written: Vec<String> = Vec::new();
        let mut brought: Vec<String> = Vec::new();
        // Key records first: the others are opened with the keys in them.
        let groups: [Vec<&BackupRecord>; 2] = [
            records.iter().filter(|r| r.key_id == "master").collect(),
            records.iter().filter(|r| r.key_id != "master").collect(),
        ];
        for group in groups {
            let mut jobs: Vec<(&BackupRecord, OpenJob)> = Vec::new();
            for r in group {
                let fits = if r.key_id == "master" {
                    r.space_id == from
                } else {
                    parse_key_id(&r.key_id).is_some_and(|(space, _)| space == r.space_id)
                };
                let key: Option<Zeroizing<Vec<u8>>> = if r.key_id == "master" {
                    Some(Zeroizing::new(master_key.to_vec()))
                } else if let Some(k) = keys.get(&r.key_id) {
                    Some(k.clone())
                } else if moving {
                    None
                } else {
                    self.key_for(&r.key_id)
                        .await?
                        .map(|k| Zeroizing::new(k.to_vec()))
                };
                let Some(key) = key.filter(|_| fits && spaces.contains_key(&r.space_id)) else {
                    skipped += usize::from(!is_profile(&r.space_id));
                    continue;
                };
                jobs.push((
                    r,
                    OpenJob {
                        space_id: r.space_id.clone(),
                        id: r.id.clone(),
                        key_id: r.key_id.clone(),
                        key,
                        data: r.ciphertext.clone(),
                    },
                ));
            }
            let mut opened: Vec<(&BackupRecord, Obj)> = Vec::new();
            let open_jobs: Vec<OpenJob> = jobs.iter().map(|(_, j)| j.clone()).collect();
            let results = self.open_in_batches(&open_jobs).await?;
            for ((r, _), res) in jobs.iter().zip(results) {
                match res {
                    OpenResult::Payload(payload) => opened.push((r, payload)),
                    _ => skipped += 1,
                }
            }
            let mut ready: IndexMap<String, Ready> = IndexMap::new();
            for (r, payload) in opened {
                let kind = type_of(&payload).to_owned();
                if r.space_id != from && is_personal_only(&kind) {
                    skipped += 1;
                    continue;
                }
                if kind == "key" {
                    let key_space = payload.get("spaceId").and_then(Value::as_str).unwrap_or("");
                    // A key of a list left out goes too.
                    if !spaces.contains_key(key_space) {
                        skipped += usize::from(!is_profile(key_space));
                        continue;
                    }
                    // A profile share's key opens no list's records (keyFor, tD53bfvE); a copy
                    // from an app before then has lost its mark, not its place.
                    let apart = payload.get("from").and_then(Value::as_str) == Some("profile")
                        || r.id
                            == record_ids::profile_key(self.id_key().await?.as_slice(), key_space)?;
                    if !apart {
                        let version = payload.get("version").and_then(Value::as_u64).unwrap_or(0);
                        let key = payload.get("key").and_then(Value::as_str).unwrap_or("");
                        keys.insert(space_key_id(key_space, version), b64(key)?);
                    }
                }
                // Joining an account's data: its settings stay as they are, and the backup's
                // Inbox goes into the Inbox here (its key above still opens its tasks).
                if joined_own(r, &payload) || (join && kind == "settings") {
                    continue;
                }
                // A copy gets a key of its own (below) and the user for its owner, and no
                // members.
                let copied = |s: Option<&str>| s.is_some_and(|s| copies.contains(s));
                if (kind == "key" && copied(payload.get("spaceId").and_then(Value::as_str)))
                    || (kind == "owner" && copied(field_str(&payload, "list")))
                    || (kind == "member" && copies.contains(&r.space_id))
                {
                    continue;
                }
                let next = if moving {
                    self.move_record(r, &payload, from, &ids).await?
                } else if !renamed.is_empty() {
                    Some(self.rename_record(r, &payload, &renamed).await?)
                } else {
                    Some((r.id.clone(), payload))
                };
                let copy = spaces
                    .get(&r.space_id)
                    .filter(|_| copies.contains(&r.space_id) || remade.contains(&r.space_id));
                let Some((next_id, mut next_payload)) = next.filter(|(id, p)| {
                    (!purging.contains(id) || may_revive(p) && !moved_away.has(id, p))
                        && !copy.is_some_and(|to| moved_away.left(id, p, to))
                }) else {
                    skipped += 1;
                    continue;
                };
                // A subtask of one that's left out comes in top-level: under a task that isn't in
                // its list it would show nowhere there. As old as in the backup, so what was done
                // with it here since stays.
                if type_of(&next_payload) == "item"
                    && let Some(parent) = field_str(&next_payload, "parent")
                    && copy.map_or_else(
                        || purging.contains(parent) && moved_away.tasks.contains(parent),
                        |to| moved_away.task_left(parent, to),
                    )
                    && self.storage.get(parent).await?.is_none()
                    && let Some(f) = next_payload
                        .get_mut("fields")
                        .and_then(Value::as_object_mut)
                {
                    f.insert("parent".into(), Value::Null);
                }
                let old = parse_key_id(&r.key_id);
                let space_here = |s: &str| spaces.get(s).cloned().unwrap_or_else(|| s.to_owned());
                let key_id = match &old {
                    None => "master".to_owned(),
                    Some((old_space, old_version)) => {
                        if let Some(k) = join_keys.get(old_space) {
                            k.clone()
                        } else if copies.contains(old_space) {
                            space_key_id(&space_here(old_space), 1)
                        } else {
                            space_key_id(&space_here(old_space), *old_version)
                        }
                    }
                };
                // Its ID key, as a list made here would have: the old one is the other members'
                // too.
                if type_of(&next_payload) == "list" && copied_to.contains(&next_id) {
                    let id_key = self.id_key().await?;
                    let list_key = list_id_key_for(id_key.as_slice(), &next_id)?;
                    let mut fields = fields_of(&next_payload).cloned().unwrap_or_default();
                    fields.insert(
                        "idKey".into(),
                        Value::String(to_base64(list_key.as_slice())),
                    );
                    next_payload.insert("fields".into(), Value::Object(fields));
                }
                if type_of(&next_payload) == "list"
                    && next_id != r.id
                    && its_inbox.as_ref() != Some(&r.id)
                    && let Some(f) = next_payload
                        .get_mut("fields")
                        .and_then(Value::as_object_mut)
                {
                    f.shift_remove("inbox");
                }
                ready.insert(
                    next_id,
                    Ready {
                        space_id: space_here(&r.space_id),
                        key_id,
                        payload: next_payload,
                        // (To the server of the account it's from.)
                        sent: r.sent && !moving,
                    },
                );
            }
            if ready.is_empty() {
                continue;
            }
            // (Not `clock_past`, which leaves one whose stamps can't be read to the merge: a record
            // that isn't on this device is stored without one. Opening it has refused such already.)
            for r in ready.values() {
                self.hlc_receive(&max_t(&r.payload)?)?;
            }
            // On disk before they are (`clock_past`).
            if self.clock_ahead() {
                self.save_clock().await?;
            }
            // By ID: a storage transaction that's retried calls back again.
            let mut changed: IndexSet<String> = IndexSet::new();
            // Their ID is another record's here (in another space, or of another type): left out.
            let mut taken: IndexSet<String> = IndexSet::new();
            let mut failed: Option<EngineError> = None;
            let ready_ids: Vec<String> = ready.keys().cloned().collect();
            // A copy's key goes in with its list, in one transaction: with the app killed between
            // the two, the list would stay on this device, as nothing goes out without its key.
            let mut owned: IndexMap<String, (String, RecordRef, Obj)> = IndexMap::new();
            for (id, r) in &ready {
                if copied_to.contains(id) && type_of(&r.payload) == "list" {
                    for (to, payload) in self.missing_of_copy(id).await? {
                        owned.insert(to.id.clone(), (id.clone(), to, payload));
                    }
                }
            }
            // After the lists: one whose ID is taken gets none.
            let ids: Vec<String> = ready_ids.iter().chain(owned.keys()).cloned().collect();
            self.mark_reviving(ready.iter().map(|(id, r)| (id, &r.payload, r.sent)))
                .await?;
            let device = self.hlc.borrow().device().to_owned();
            // A merge that fails aborts the transaction (TS throws inside it): its error is
            // returned rather than the abort's.
            let done = self
                .storage
                .modify(&ids, &mut |cur, id| {
                    if let Some((list, to, payload)) = owned.get(id) {
                        let has = cur.as_ref().is_some_and(|c| c.payload.is_some());
                        return Ok((!has && !taken.contains(list)).then(|| LocalRecord {
                            id: to.id.clone(),
                            space_id: to.space_id.clone(),
                            key_id: to.key_id.clone(),
                            payload: Some(payload.clone()),
                            seq: cur.as_ref().map_or(0, |c| c.seq),
                            dirty: true,
                            rev: cur.as_ref().map_or(0, |c| c.rev) + 1,
                            synced: cur.as_ref().and_then(|c| c.synced.clone()),
                            pending: cur.and_then(|c| c.pending),
                            sent: Vec::new(),
                        }));
                    }
                    let Some(next) = ready.get(id) else {
                        return Ok(None);
                    };
                    taken.shift_remove(id);
                    if cur.as_ref().is_some_and(|c| {
                        c.space_id != next.space_id
                            || c.payload
                                .as_ref()
                                .is_some_and(|p| type_of(p) != type_of(&next.payload))
                    }) {
                        changed.shift_remove(id);
                        taken.insert(id.to_owned());
                        return Ok(None);
                    }
                    match restore_one(self, cur, &next.space_id, &next.key_id, &next.payload, id) {
                        Ok(Some(mut next)) => {
                            changed.insert(id.to_owned());
                            // The server may still have it in the trash: merged with that, it
                            // would go back there. In this write, so whatever comes next (an edit,
                            // another purge, a sync that's on) finds it so. Its content is as old
                            // as in the backup: the newest wins.
                            if next.seq == 0
                                && let (Some(since), Some(p)) = (trashed.get(id), &next.payload)
                                && !in_trash(id, &next.space_id, Some(p))
                                && let Ok(back) = out_of_trash(p, since, &device)
                            {
                                next.payload = Some(back);
                            }
                            Ok(Some(next))
                        }
                        Ok(None) => {
                            changed.shift_remove(id);
                            Ok(None)
                        }
                        Err(e) => {
                            failed = Some(e);
                            Err(Abort)
                        }
                    }
                })
                .await;
            if let Some(e) = failed {
                return Err(e);
            }
            done?;
            if !owned.is_empty() {
                self.keys_changed();
            }
            let back = changed.iter().filter(|id| purging.contains(*id));
            let back = back.cloned().collect_set();
            self.take_back_moves(&back).await?;
            self.take_back_purges(&back).await?;
            restored += changed.len();
            unchanged += ready.len() - changed.len() - taken.len();
            skipped += taken.len();
            written.extend(changed);
            brought.extend(ready_ids.into_iter().filter(|id| !taken.contains(id)));
            self.save_clock().await?;
        }
        // Before the rekey, which swaps the IDs it moves.
        if opts.keep && !brought.is_empty() {
            self.update_queue::<Brought>(meta::BROUGHT, |mut all| {
                let mut ids: IndexSet<String> = brought.iter().cloned().collect();
                if let Some(i) = all.iter().position(|b| b.from == from) {
                    ids.extend(all.swap_remove(i).ids);
                }
                all.push(Brought {
                    from: from.to_owned(),
                    ids: ids.into_iter().collect(),
                });
                all
            })
            .await?;
        }
        // Those an app from before the key went in with the list was killed in the middle of.
        for id in &copied_to {
            self.own_copy(id).await?;
        }
        // A backup from before IDs were keyed has the legacy ones.
        let again: Vec<LocalRecord> = self
            .storage
            .get_many(&written)
            .await?
            .into_iter()
            .flatten()
            .collect();
        self.rekey(&again).await?;
        spaces.shift_remove(from);
        Ok(RestoreResult {
            restored,
            unchanged,
            skipped,
            spaces,
            items,
        })
    }

    /// The IDs a restore of `from`'s backup gave its lists and records here
    /// ([`meta::MOVES`]), to keep with what's restored: logging out forgets them with the store.
    ///
    /// # Errors
    /// When storage fails.
    pub async fn moved_ids(&self, from: &str) -> Result<Option<IndexMap<String, String>>> {
        Ok(self.moves().await?.shift_remove(from))
    }

    async fn moves(&self) -> Result<Moves> {
        Ok(match self.storage.get_meta(meta::MOVES).await? {
            // `JSON.parse(meta ?? '{}')`: only a missing one is empty (an empty string throws).
            Some(saved) => serde_json::from_str(&saved)?,
            None => IndexMap::new(),
        })
    }

    /// What [`Self::moved_ids`] gave in an earlier store of this account, for the next restore of
    /// `from`'s backup: it merges into the same lists instead of making them again. A store that
    /// knows its own keeps them. Only what's still here and this user's alone counts: a list
    /// deleted since (in the trash too) would swallow what comes, and one shared, given a link or
    /// handed over would show it to others unasked. Such a list is made again.
    ///
    /// # Errors
    /// When storage fails.
    pub async fn remember_moved(
        &self,
        from: &str,
        mut moved: IndexMap<String, String>,
    ) -> Result<()> {
        let mut moves = self.moves().await?;
        if moves.contains_key(from) {
            return Ok(());
        }
        let mine = self.mine_alone().await?;
        let to: Vec<String> = moved.values().cloned().collect();
        let found: Vec<LocalRecord> = self
            .storage
            .get_many(&to)
            .await?
            .into_iter()
            .flatten()
            .collect();
        let lists: IndexSet<&str> = found
            .iter()
            .filter(|r| r.id == r.space_id && mine.contains(&r.id))
            .filter(|r| {
                let fields = r.payload.as_ref().and_then(fields_of);
                !truthy(fields.and_then(|f| f.get("deletedAt")))
            })
            .map(|r| r.id.as_str())
            .collect();
        // A list's records only with the list: made again, it takes them under new IDs.
        let here: IndexSet<&str> = found
            .iter()
            .filter(|r| lists.contains(r.space_id.as_str()))
            .map(|r| r.id.as_str())
            .collect();
        moved.retain(|_, id| here.contains(id.as_str()));
        if moved.is_empty() {
            return Ok(());
        }
        moves.insert(from.to_owned(), moved);
        self.storage
            .set_meta(meta::MOVES, &serde_json::to_string(&moves)?)
            .await?;
        Ok(())
    }

    /// The records that restores of `from`'s backups brought here ([`RestoreOptions::keep`]), as
    /// they are now: without those deleted for good on this device since, and by the copies'
    /// IDs where they were moved to another list. One the server alone says is gone stays in.
    /// `None` without such a restore here.
    ///
    /// # Errors
    /// When storage fails.
    pub async fn brought(&self, from: &str) -> Result<Option<Vec<String>>> {
        let all = self.queue::<Brought>(meta::BROUGHT).await?;
        Ok(all.into_iter().find(|b| b.from == from).map(|b| b.ids))
    }

    /// The server has everything [`Self::brought`] names: no longer looked after, only that it
    /// was brought.
    ///
    /// # Errors
    /// When storage fails.
    pub async fn all_brought(&self, from: &str) -> Result<()> {
        self.update_queue::<Brought>(meta::BROUGHT, |mut all| {
            for b in all.iter_mut().filter(|b| b.from == from) {
                b.ids.clear();
            }
            all
        })
        .await
    }

    /// This device deletes the records `ids` for good (or has them under the ID beside them
    /// now), after moving them to `copies`, if any: what a restore brought is there now
    /// ([`Self::brought`]).
    pub(crate) async fn swap_brought(
        &self,
        ids: &IndexMap<String, Option<String>>,
        copies: &[String],
    ) -> Result<()> {
        if ids.is_empty() {
            return Ok(());
        }
        self.update_queue::<Brought>(meta::BROUGHT, |mut all| {
            for b in &mut all {
                let had = b.ids.len();
                b.ids.retain_mut(|id| match ids.get(id) {
                    None => true,
                    Some(Some(to)) => {
                        id.clone_from(to);
                        true
                    }
                    Some(None) => false,
                });
                if b.ids.len() < had {
                    b.ids.extend_from_slice(copies);
                }
            }
            all
        })
        .await
    }

    /// `backupOwnLists`: the lists of a backup made by `from` that join this account's own
    /// (`restoreBackup`'s join): its Inbox (of its user's own lists, the one its settings name, else
    /// the first by order marked as it, not deleted) and its "Personal" area (`ensurePersonalArea`'s, by
    /// its worked-out ID). Opens the backup's key records and each list's own record for it, with
    /// `master_key` (the backup's).
    pub(crate) async fn backup_own_lists(
        &self,
        records: &[BackupRecord],
        backup: &BackupInfo,
        master_key: &[u8],
    ) -> Result<OwnLists> {
        let from = backup.user_id.as_str();
        let job = |r: &BackupRecord, key: &[u8]| OpenJob {
            space_id: r.space_id.clone(),
            id: r.id.clone(),
            key_id: r.key_id.clone(),
            key: Zeroizing::new(key.to_vec()),
            data: r.ciphertext.clone(),
        };
        let mut keys: IndexMap<String, Zeroizing<Vec<u8>>> = IndexMap::new();
        let master_jobs: Vec<OpenJob> = records
            .iter()
            .filter(|r| r.key_id == "master" && r.space_id == from)
            .map(|r| job(r, master_key))
            .collect();
        let mut inbox = None;
        // What the backup's own records say of its lists.
        let mut own_payloads = Vec::new();
        for res in self.open_in_batches(&master_jobs).await? {
            let OpenResult::Payload(p) = res else {
                continue;
            };
            if type_of(&p) == "settings" {
                inbox = (p.get("fields").and_then(|f| f.get("inbox")))
                    .and_then(Value::as_str)
                    .map(str::to_owned);
            }
            if type_of(&p) == "key" && p.get("from").and_then(Value::as_str) != Some("profile") {
                let space = p.get("spaceId").and_then(Value::as_str).unwrap_or("");
                let version = p.get("version").and_then(Value::as_u64).unwrap_or(0);
                let key = p.get("key").and_then(Value::as_str).unwrap_or("");
                keys.insert(space_key_id(space, version), b64(key)?);
            }
            if matches!(type_of(&p), "key" | "owner" | "inviteTimes") {
                own_payloads.push(p);
            }
        }
        let lists: Vec<(&BackupRecord, OpenJob)> = records
            .iter()
            .filter(|r| r.id == r.space_id && r.space_id != from && backup.owns(&r.id))
            .filter_map(|r| keys.get(&r.key_id).map(|k| (r, job(r, k.as_slice()))))
            .collect();
        let list_jobs: Vec<OpenJob> = lists.iter().map(|(_, j)| j.clone()).collect();
        let results = self.open_in_batches(&list_jobs).await?;
        let opened: Vec<(&str, Option<Obj>)> = lists
            .iter()
            .zip(results)
            .map(|((r, _), res)| {
                (
                    r.id.as_str(),
                    match res {
                        OpenResult::Payload(p) => Some(p),
                        _ => None,
                    },
                )
            })
            .collect();
        let areas = personal_area_ids(master_key, from)?;
        let recs: Vec<ListRec<'_>> = opened
            .iter()
            .map(|(id, p)| ListRec {
                id,
                payload: p.as_ref(),
            })
            .collect();
        Ok(OwnLists {
            inbox: inbox::pick(
                recs.iter().map(|l| (l.id, l.payload)),
                &ListOwners::naming(inbox).with_personal(from, &own_payloads),
            ),
            area: first_area(&recs, &areas),
        })
    }

    /// `ownLists`: this user's Inbox and "Personal" area here, as the app finds them, if there
    /// are.
    pub(crate) async fn own_lists(&self) -> Result<OwnLists> {
        let lists: Vec<LocalRecord> = self
            .storage
            .list_records()
            .await?
            .into_iter()
            .filter(|r| r.id == r.space_id)
            .collect();
        let old_key = self.old_id_key()?;
        let mut areas = vec![record_ids::personal_area(
            self.id_key().await?.as_slice(),
            self.personal_space(),
        )?];
        if let Some(old_key) = old_key {
            areas.extend(old_personal_area_ids(
                old_key.as_slice(),
                self.personal_space(),
            )?);
        }
        let recs: Vec<ListRec<'_>> = lists
            .iter()
            .map(|r| ListRec {
                id: &r.id,
                payload: r.payload.as_ref(),
            })
            .collect();
        let owners = self.list_owners().await?;
        Ok(OwnLists {
            inbox: inbox::pick(recs.iter().map(|l| (l.id, l.payload)), &owners),
            area: first_area(&recs, &areas),
        })
    }

    /// `ownCopy`: a list restored as a copy (`restoreBackup`), once its list record is here: a
    /// new key of its own (version 1; the old one is known to whoever else was in it) and the
    /// user for its owner. Nothing if it has both already (restored again).
    pub(crate) async fn own_copy(&self, list_id: &str) -> Result<()> {
        let list = self.storage.get(list_id).await?;
        let is_list = list.is_some_and(|l| {
            l.space_id == list_id && l.payload.as_ref().is_some_and(|p| type_of(p) == "list")
        });
        if !is_list {
            return Ok(());
        }
        let missing = self.missing_of_copy(list_id).await?;
        if missing.is_empty() {
            return Ok(());
        }
        let refs: Vec<RecordRef> = missing.iter().map(|(to, _)| to.clone()).collect();
        self.write_many(
            &refs,
            |cur, to| {
                let new = missing.iter().find(|(r, _)| r.id == to.id);
                cur.or(new.map(|(_, p)| p))
                    .cloned()
                    .ok_or_else(|| EngineError::Other("Not a copy's record".into()))
            },
            true,
        )
        .await
    }

    /// The key and the owner record a copy (`own_copy`) doesn't have yet, as they'd be written.
    async fn missing_of_copy(&self, list_id: &str) -> Result<Vec<(RecordRef, Obj)>> {
        let id_key = self.id_key().await?;
        let me = self.personal_space().to_owned();
        let own = |id: String| RecordRef {
            space_id: me.clone(),
            id,
            key_id: "master".to_owned(),
        };
        let key_ref = own(record_ids::key(id_key.as_slice(), list_id, 1)?);
        let owner_ref = own(record_ids::owner(id_key.as_slice(), list_id)?);
        let here = async |id: &str| -> Result<bool> {
            Ok(self
                .storage
                .get(id)
                .await?
                .is_some_and(|r| r.payload.is_some()))
        };
        let mut missing = Vec::new();
        if !here(&key_ref.id).await? {
            let key = to_base64(generate_key(&mut ShellRandom(&self.shell)).as_slice());
            let payload = json!({
                "type": "key",
                "schema": PAYLOAD_SCHEMA,
                "spaceId": list_id,
                "version": 1,
                "key": key,
                "t": self.now(),
            });
            missing.push((key_ref, normalize(&obj(payload))?));
        }
        if !here(&owner_ref.id).await? {
            let t = (self.edit_clock())("");
            let payload = json!({
                "type": "owner",
                "schema": PAYLOAD_SCHEMA,
                "t": t,
                "fields": { "list": list_id, "user": me },
            });
            missing.push((owner_ref, normalize(&obj(payload))?));
        }
        Ok(missing)
    }

    /// `renameRecord`: a record of a backup restored into the same account where some lists come
    /// back as copies (`restoreBackup`): values naming a copied list name its copy; the list's
    /// record takes the copy's ID, and personal records whose ID is derived from a list
    /// (placements, notify marks, view types) get the copy's.
    pub(crate) async fn rename_record(
        &self,
        r: &BackupRecord,
        payload: &Obj,
        renamed: &IndexMap<String, String>,
    ) -> Result<(String, Obj)> {
        let p = obj(swap(&Value::Object(payload.clone()), renamed));
        if r.space_id != self.personal_space() {
            let id = renamed.get(&r.id).unwrap_or(&r.id).clone();
            return Ok((id, p));
        }
        let was = type_of(payload);
        let now = type_of(&p);
        if matches!(was, "placement" | "notify" | "listLayout")
            && matches!(now, "placement" | "notify" | "listLayout")
            && field_str(payload, "list").is_some_and(|l| renamed.contains_key(l))
        {
            let list = field_str(&p, "list").unwrap_or("").to_owned();
            let id_key = self.id_key().await?;
            let id = match now {
                "placement" => record_ids::placement(id_key.as_slice(), &list)?,
                "listLayout" => record_ids::list_layout(id_key.as_slice(), &list)?,
                _ => record_ids::notify(id_key.as_slice(), &list)?,
            };
            return Ok((id, p));
        }
        Ok((r.id.clone(), p))
    }

    /// `moveRecord`: a record of a backup made under another user ID, as this user's
    /// (`restoreBackup`): values equal to the old user or space IDs (assignee, createdBy, a
    /// list's parent, a placement's list, a key's space, ...) become the new ones, and so does
    /// the old user among those who take part in a routine; a list's record takes its space's new
    /// ID, and records whose ID is derived (keys, settings, placements, ...) get theirs from the
    /// new values. Ones about the old server's users
    /// (contacts, agents, other users' lists and who's in a shared list), sync positions (seen)
    /// and devices are dropped (`None`).
    pub(crate) async fn move_record(
        &self,
        r: &BackupRecord,
        payload: &Obj,
        from: &str,
        spaces: &IndexMap<String, String>,
    ) -> Result<Option<(String, Obj)>> {
        let me = self.personal_space();
        let mut p = obj(swap(&Value::Object(payload.clone()), spaces));
        let kind = type_of(&p).to_owned();
        if kind == "habit" {
            take_over_joined(&mut p, from, me)?;
        }
        // A habit's log, in any space: its ID is derived from the user's, which rekey works out
        // once it's in (in a list, with the list's ID key).
        if kind == "habitLog" {
            return Ok(Some((r.id.clone(), p)));
        }
        // Who's in a shared list, by the old server's user IDs.
        if kind == "member" {
            return Ok(None);
        }
        if r.space_id != from {
            let id = spaces.get(&r.id).unwrap_or(&r.id).clone();
            return Ok(Some((id, p)));
        }
        let str_field = |k: &str| field_str(&p, k).map(str::to_owned);
        match kind.as_str() {
            // Addresses invited on the old server (invited) too: its pending shares aren't here.
            "contact" | "agent" | "seen" | "looked" | "device" | "invited" | "expected"
            | "inviteTimes" => Ok(None),
            "key" => {
                // A profile's key, like the contact that names it, is about the old server's
                // users.
                if p.get("from").and_then(Value::as_str) == Some("profile") {
                    return Ok(None);
                }
                let space = p.get("spaceId").and_then(Value::as_str).unwrap_or("");
                let version = p.get("version").and_then(Value::as_u64).unwrap_or(0);
                let id = record_ids::key(self.id_key().await?.as_slice(), space, version)?;
                Ok(Some((id, p)))
            }
            "settings" => {
                let id = record_ids::settings(self.id_key().await?.as_slice())?;
                Ok(Some((id, p)))
            }
            // Who owns another user's list is about the old server's users.
            "owner" | "placement" | "notify" | "listLayout" => {
                if kind == "owner" && str_field("user").as_deref() != Some(me) {
                    return Ok(None);
                }
                let Some(list) = str_field("list").filter(|l| !l.is_empty()) else {
                    return Ok(None);
                };
                let id_key = self.id_key().await?;
                let id = match kind.as_str() {
                    "placement" => record_ids::placement(id_key.as_slice(), &list)?,
                    "owner" => record_ids::owner(id_key.as_slice(), &list)?,
                    "listLayout" => record_ids::list_layout(id_key.as_slice(), &list)?,
                    _ => record_ids::notify(id_key.as_slice(), &list)?,
                };
                Ok(Some((id, p)))
            }
            "habitPrefs" => {
                let habit = str_field("habit").unwrap_or_default();
                let id = record_ids::habit_prefs(self.id_key().await?.as_slice(), &habit)?;
                Ok(Some((id, p)))
            }
            "read" | "follow" | "reminderSeen" => {
                let Some(item) = str_field("item").filter(|i| !i.is_empty()) else {
                    return Ok(None);
                };
                let id_key = self.id_key().await?;
                let id = match kind.as_str() {
                    "read" => record_ids::read(id_key.as_slice(), &item)?,
                    "follow" => record_ids::follow(id_key.as_slice(), &item)?,
                    _ => record_ids::reminder_seen(id_key.as_slice(), &item)?,
                };
                Ok(Some((id, p)))
            }
            // Records with random IDs (templates, habits, filters, ...).
            _ => Ok(Some((r.id.clone(), p))),
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn personal_only_as_the_table() {
        assert!(is_personal_only("key"));
        assert!(is_personal_only("template"));
        assert!(!is_personal_only("item"));
        assert!(!is_personal_only("member"));
        // `PERSONAL_ONLY[type] ?? false`.
        assert!(!is_personal_only("somethingNewer"));
    }

    #[test]
    fn the_newer_of_two_who_become_one_person_counts() {
        let at = |t: &str, on: bool| json!({ "t": t, "fields": { "on": on } });
        let after = |joined: Value| {
            let mut p = obj(json!({ "type": "habit", "fields": { "joined": joined } }));
            take_over_joined(&mut p, "old", "me").unwrap();
            p["fields"]["joined"].clone()
        };
        // (The account was in the old user's list itself.)
        assert_eq!(
            after(json!({ "old": at("t2", true), "me": at("t1", false), "bob": at("t1", true) })),
            json!({ "me": at("t2", true), "bob": at("t1", true) })
        );
        assert_eq!(
            after(json!({ "old": at("t1", true), "me": at("t2", false) })),
            json!({ "me": at("t2", false) })
        );
        let others = json!({ "bob": at("t1", true) });
        assert_eq!(after(others.clone()), others);
        let mut own = obj(json!({ "type": "habit", "fields": { "name": "Run" } }));
        let was = own.clone();
        take_over_joined(&mut own, "old", "me").unwrap();
        assert_eq!(own, was);
    }

    #[test]
    fn first_area_in_the_order_of_ids() {
        let area = obj(json!({ "type": "list", "fields": { "kind": "area" } }));
        let gone = obj(json!({ "type": "list", "fields": { "kind": "area", "deletedAt": "t" } }));
        let recs = [
            ListRec {
                id: "a",
                payload: Some(&area),
            },
            ListRec {
                id: "b",
                payload: Some(&gone),
            },
            ListRec {
                id: "c",
                payload: Some(&area),
            },
        ];
        let ids = |v: &[&str]| v.iter().map(|s| (*s).to_owned()).collect::<Vec<_>>();
        assert_eq!(
            first_area(&recs, &ids(&["b", "c", "a"])).as_deref(),
            Some("c")
        );
        assert_eq!(first_area(&recs, &ids(&["b", "q"])), None);
    }
}
