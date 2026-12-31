//! Port of the parts of the TS core's `sync/engine.ts` about keys: the ID key, the identity,
//! the space keys, the key records and the move of records to their keyed IDs (`rekey`); plus
//! `reencrypt` and what it needs.
//!
//! Derivations TS caches as promises (`idKey`, `identity`, `kemIdentity`, `reminderKey`) are cached as values in
//! [`State`](super::State). Only what reads storage is `async`.

use std::collections::{BTreeMap, BTreeSet};

use indexmap::{IndexMap, IndexSet};
use serde_json::Value;
use zeroize::Zeroizing;

use ensydo_types::protocol::{Purge, SpaceRole};

use super::{
    EngineError, Forget, KEYED_IDS, QueuedPurge, RecordRef, Result, SyncEngine, meta, parse_key_id,
    space_key_id,
};
use crate::encoding::{from_base64, to_base64};
use crate::keys::{self, Identity, record_ids};
use crate::legacy_labels::derive_old_id_key;
use crate::merge::{Obj, merge_restored, payloads_equal, set_fields};
use crate::rekey::{
    CanonicalId, ListKey, ListKeyMap, RekeyContext, canonical_id, is_old_derived_id, may_need_rekey,
};
use crate::sodium::Key;
use crate::sorted::CollectSorted as _;
use crate::sync::gate::Gate;
use crate::sync::shell::{Shell, ShellRandom};
use crate::sync::storage::{Abort, LocalRecord, StorageAdapter};
use crate::sync::transport::Transport;

/// `KEY_BYTES`.
const KEY_BYTES: usize = 32;

/// The ID key a list's record holds: 32 bytes in base64. Anything else counts as none, on every
/// device alike.
fn list_key_of(list: &Obj) -> Option<ListKey> {
    let text = list.get("fields")?.as_object()?.get("idKey")?.as_str()?;
    let key = Zeroizing::new(from_base64(text).ok()?);
    (key.len() == KEY_BYTES).then_some(key)
}

/// `mayWrite`'s closure: which spaces this device may write.
pub struct MayWrite {
    personal_space: String,
    /// Spaces the last pull listed, `true` where the role is viewer.
    listed: BTreeMap<String, bool>,
}

impl MayWrite {
    /// The personal space, lists the last pull listed with write access, and lists the server
    /// never listed (made here; one deleted or left is refused there).
    #[must_use]
    pub fn can(&self, space_id: &str) -> bool {
        space_id == self.personal_space || !self.listed.get(space_id).copied().unwrap_or(false)
    }
}

/// Opens the `rekeyed` gate when dropped, so a cancelled rekey never leaves readers waiting.
/// Opens the rekey gate when the rekey ends. A rekey dropped before it finished (the shell
/// dropped the future; TS's promise can't be) may start again on the next call.
struct OpenOnDrop<'g> {
    gate: &'g Gate,
    state: &'g std::cell::RefCell<super::State>,
    done: bool,
}

impl Drop for OpenOnDrop<'_> {
    fn drop(&mut self) {
        if !self.done
            && let Ok(mut st) = self.state.try_borrow_mut()
        {
            st.rekey_started = false;
        }
        self.gate.open();
    }
}

/// Whether a record is one a device finds and checks the people of its list with: a member
/// record, or the list's own (its ID key gives their IDs).
fn names_people(r: &LocalRecord) -> bool {
    r.id == r.space_id || r.payload.as_ref().and_then(type_of) == Some("member")
}

fn type_of(p: &Obj) -> Option<&str> {
    p.get("type").and_then(Value::as_str)
}

fn p_str<'p>(p: &'p Obj, name: &str) -> Option<&'p str> {
    p.get(name).and_then(Value::as_str)
}

fn key_from(bytes: &Zeroizing<Vec<u8>>) -> Result<Key> {
    <[u8; KEY_BYTES]>::try_from(bytes.as_slice())
        .map(Zeroizing::new)
        .map_err(|_| EngineError::Other("The ID key kept here has the wrong length".into()))
}

fn list_key(key: &[u8]) -> ListKey {
    Zeroizing::new(key.to_vec())
}

/// `restoreOne` (engine.ts, a module function the backup restore uses too): a version of a
/// record merged into the one here; `None` where that changes nothing. New ones are dirty with
/// seq 0, so they're pushed like records made offline.
///
/// # Errors
/// A merge that fails.
pub(super) fn restore_one(
    cur: Option<LocalRecord>,
    space_id: &str,
    key_id: &str,
    payload: &Obj,
    id: &str,
) -> Result<Option<LocalRecord>> {
    // Another space's record under the same ID: leave it be (see mergeIncoming).
    if cur.as_ref().is_some_and(|c| c.space_id != space_id) {
        return Ok(None);
    }
    let Some(cur) = cur else {
        return Ok(Some(LocalRecord {
            id: id.to_owned(),
            space_id: space_id.to_owned(),
            key_id: key_id.to_owned(),
            payload: Some(payload.clone()),
            seq: 0,
            dirty: true,
            rev: 1,
            synced: None,
            pending: None,
            sent: Vec::new(),
        }));
    };
    let Some(here) = &cur.payload else {
        let (seq, rev) = (cur.seq, cur.rev);
        return Ok(Some(LocalRecord {
            id: id.to_owned(),
            space_id: space_id.to_owned(),
            key_id: key_id.to_owned(),
            payload: Some(payload.clone()),
            seq,
            dirty: true,
            rev: rev.saturating_add(1),
            synced: cur.synced,
            pending: cur.pending,
            sent: Vec::new(),
        }));
    };
    if type_of(here) != type_of(payload) {
        return Ok(None);
    }
    // The key here may be the one in use on the server; a key never changes (see mergeIncoming).
    if type_of(payload) == Some("key") {
        return Ok(None);
    }
    let merged = merge_restored(here, payload, cur.synced.as_ref())?;
    if payloads_equal(&merged, here) {
        return Ok(None);
    }
    Ok(Some(LocalRecord {
        payload: Some(merged),
        dirty: true,
        rev: cur.rev.saturating_add(1),
        // Not written on what was sent.
        sent: Vec::new(),
        ..cur
    }))
}

impl<St: StorageAdapter, T: Transport, Sh: Shell> SyncEngine<St, T, Sh> {
    /// `idKey`: the key the personal space's derived record IDs are made with
    /// (`deriveIdKey`): from the master key, or the copy kept here (`META_ID_KEY`) while locked.
    ///
    /// # Errors
    /// `Locked` without both; when storage fails.
    pub async fn id_key(&self) -> Result<Key> {
        if let Some(key) = self.st().id_key.clone() {
            return Ok(key);
        }
        let master_key = self.st().master_key.clone();
        let Some(master_key) = master_key else {
            // Not cached: unlocking later has the master key.
            // TS keeps this one too (`idKeyCache`), until the engine goes away; its length is
            // checked here, as `Key` is 32 bytes (TS takes any).
            let key = match self.storage.get_meta(meta::ID_KEY).await? {
                Some(value) if !value.is_empty() => key_from(&Zeroizing::new(
                    from_base64(&value).map_err(|e| EngineError::Other(e.to_string()))?,
                ))?,
                _ => return Err(EngineError::Locked),
            };
            self.st().id_key = Some(key.clone());
            return Ok(key);
        };
        let key = keys::derive_id_key(master_key.as_slice())?;
        let value = to_base64(key.as_slice());
        if self.storage.get_meta(meta::ID_KEY).await?.as_deref() != Some(value.as_str()) {
            self.storage.set_meta(meta::ID_KEY, &value).await?;
        }
        self.st().id_key = Some(key.clone());
        Ok(key)
    }

    /// `oldIdKey`: the ID key from before (todo's labels, `deriveOldIdKey`), for finding what
    /// was made with it and never moves (areas: their IDs are spaces'). `None` while locked.
    ///
    /// # Errors
    /// For a master key of the wrong length.
    pub fn old_id_key(&self) -> Result<Option<Key>> {
        let master_key = self.st().master_key.clone();
        Ok(match master_key {
            Some(mk) => Some(derive_old_id_key(mk.as_slice())?),
            None => None,
        })
    }

    /// `listIdKey`: a list's ID key (`ListFields.idKey`): what its member and habit log record
    /// IDs are keyed with. With `create`, one is set where the list has none yet and this device
    /// may write it, made from this user's ID key and the list's ID, so their devices set the
    /// same one (members racing to set different ones end up with the newer, and rekey moves
    /// what used the other). One that isn't a key ([`list_key_of`]) counts as none. `None`: no
    /// list record here, or none set (and `create` couldn't).
    ///
    /// # Errors
    /// When storage fails, or `create` has to write and that fails.
    pub async fn list_id_key(&self, list_id: &str, create: bool) -> Result<Option<ListKey>> {
        // `None`: no list record; `Some(None)`: a list without an ID key.
        let read = async || -> Result<Option<Option<ListKey>>> {
            let r = self.storage.get(list_id).await?;
            Ok(r.filter(|r| r.space_id == list_id)
                .and_then(|r| r.payload)
                .filter(|p| type_of(p) == Some("list"))
                .map(|p| list_key_of(&p)))
        };
        let Some(has) = read().await? else {
            return Ok(None);
        };
        if has.is_some() {
            return Ok(has);
        }
        if !create || !self.may_write().await?.can(list_id) {
            return Ok(None);
        }
        let Some(key_id) = self.current_key_id(list_id).await? else {
            return Ok(None);
        };
        let id_key =
            to_base64(keys::list_id_key_for(self.id_key().await?.as_slice(), list_id)?.as_slice());
        let clock = self.edit_clock();
        let target = RecordRef {
            space_id: list_id.to_owned(),
            id: list_id.to_owned(),
            key_id,
        };
        self.write(&target, |cur: Option<&Obj>| match cur {
            Some(cur) if type_of(cur) == Some("list") && list_key_of(cur).is_none() => {
                Ok(set_fields(
                    cur,
                    &[("idKey".to_owned(), Some(Value::String(id_key.clone())))],
                    &mut |previous: &str| clock(previous),
                )?)
            }
            Some(cur) => Ok(cur.clone()),
            // TS returns `cur!` (nothing); the record was just read, so it's there.
            None => Err(EngineError::Other("The list record is gone".into())),
        })
        .await?;
        Ok(read().await?.flatten())
    }

    /// `spaceIdKey`: a space's key for derived record IDs: the user's ID key, or the list's
    /// ([`Self::list_id_key`]).
    ///
    /// # Errors
    /// As the one it takes it from.
    pub async fn space_id_key(&self, space_id: &str, create: bool) -> Result<Option<ListKey>> {
        if space_id == self.personal_space() {
            Ok(Some(list_key(self.id_key().await?.as_slice())))
        } else {
            self.list_id_key(space_id, create).await
        }
    }

    /// `mayWrite`: which spaces this device may write: the personal one, lists the last pull
    /// listed with write access, and lists the server never listed (made here; one deleted or
    /// left is refused there). A [`MayWrite`] whose `can` is TS's closure.
    ///
    /// # Errors
    /// When storage fails.
    pub async fn may_write(&self) -> Result<MayWrite> {
        let listed = self
            .spaces()
            .await?
            .into_iter()
            .map(|s| (s.id, s.role == SpaceRole::Viewer))
            .collect_map();
        Ok(MayWrite {
            personal_space: self.personal_space().to_owned(),
            listed,
        })
    }

    /// Refuses what the user is about to change in `spaces` where they may only look at one of them.
    /// By the role of the last pull: one that came since is the sync's to deal with
    /// (`settle_viewed`), and so is one that can't be read here: that never keeps anyone from
    /// writing in their own lists.
    ///
    /// # Errors
    /// `LookOnly`.
    pub(crate) async fn may_change(&self, spaces: impl IntoIterator<Item = &str>) -> Result<()> {
        let personal = self.personal_space();
        let shared: BTreeSet<&str> = spaces.into_iter().filter(|s| *s != personal).collect();
        if shared.is_empty() {
            return Ok(());
        }
        let Ok(may_write) = self.may_write().await else {
            return Ok(());
        };
        if shared.iter().all(|s| may_write.can(s)) {
            Ok(())
        } else {
            Err(EngineError::LookOnly)
        }
    }

    /// Which of several changes go, by the list each is in: those the user may only look at stay
    /// out, and don't keep the others from going. All of them go where that's every one, for the
    /// write to refuse ([`Self::may_change`]).
    pub(crate) async fn that_may_change(&self, spaces: &[&str]) -> Vec<bool> {
        let all = vec![true; spaces.len()];
        let Some(first) = spaces.first() else {
            return all;
        };
        if spaces.iter().all(|s| s == first) {
            return all;
        }
        let Ok(may_write) = self.may_write().await else {
            return all;
        };
        let go: Vec<bool> = spaces.iter().map(|s| may_write.can(s)).collect();
        if go.contains(&true) { go } else { all }
    }

    /// Those of `ids` an action for several goes on with: not the ones in lists the user may only
    /// look at, unless they all are (it's refused then). What isn't here stays among them.
    ///
    /// # Errors
    /// When storage fails.
    pub async fn changeable(&self, ids: Vec<String>) -> Result<Vec<String>> {
        if ids.len() < 2 {
            return Ok(ids);
        }
        let here = self.storage.get_many(&ids).await?;
        let personal = self.personal_space();
        let spaces: Vec<&str> = here
            .iter()
            .map(|r| r.as_ref().map_or(personal, |r| r.space_id.as_str()))
            .collect();
        let go = self.that_may_change(&spaces).await;
        let kept = ids.into_iter().zip(go).filter(|(_, go)| *go);
        Ok(kept.map(|(id, _)| id).collect())
    }

    /// `identity`: the user's sharing key pair (derived from the master key); needs the engine
    /// unlocked.
    ///
    /// # Errors
    /// `Locked` while locked.
    pub fn identity(&self) -> Result<Identity> {
        let master_key = self.master_key()?;
        if let Some(identity) = self.st().identity.clone() {
            return Ok(identity);
        }
        let identity = keys::derive_identity(master_key.as_slice())?;
        self.st().identity = Some(identity.clone());
        Ok(identity)
    }

    /// Gives the engine another identity key pair than its own: an app's from before the
    /// identity reset (its `todoiden` key pair), as `test-world.ts` `user({ old: true })` makes
    /// one by replacing `identity`. `None` takes the engine's own again (its `restart`). Only the
    /// shim's tests call it.
    pub fn give_identity(&self, identity: Option<Identity>) {
        self.st().identity = identity;
    }

    /// Gives the engine an identity epoch in place of the stored one (`user({ old: true })`
    /// replaces `identityEpoch` with 1); `None` reads the stored one again. Only the shim's tests
    /// call it.
    pub fn give_identity_epoch(&self, epoch: Option<u32>) {
        self.st().given_epoch = epoch;
    }

    /// `kemIdentity`: the user's post-quantum sharing key pair (`deriveKemIdentity`, oy3ABmLw);
    /// needs the engine unlocked. `shareIdentity` is this and [`Self::identity`] together.
    ///
    /// # Errors
    /// `Locked` while locked.
    pub fn kem_identity(&self) -> Result<crate::pq::KemKeyPair> {
        let master_key = self.master_key()?;
        if let Some(identity) = self.st().kem_identity.clone() {
            return Ok(identity);
        }
        let identity = crate::pq::derive_kem_identity(master_key.as_slice())?;
        self.st().kem_identity = Some(identity.clone());
        Ok(identity)
    }

    /// `reminderKey`: the key reminder tokens are made with (derived from the master key);
    /// needs it unlocked.
    ///
    /// # Errors
    /// `Locked` while locked.
    pub fn reminder_key(&self) -> Result<Key> {
        let master_key = self.master_key()?;
        if let Some(key) = self.st().reminder_key.clone() {
            return Ok(key);
        }
        let key = keys::derive_reminder_key(master_key.as_slice())?;
        self.st().reminder_key = Some(key.clone());
        Ok(key)
    }

    /// `oldReminderKey`: the one tokens were made with before (todo's): a push or an email link
    /// sent before still names its task with it. Needs the engine unlocked.
    ///
    /// # Errors
    /// `Locked` while locked.
    pub fn old_reminder_key(&self) -> Result<Key> {
        let master_key = self.master_key()?;
        Ok(crate::legacy_labels::derive_old_reminder_key(
            master_key.as_slice(),
        )?)
    }

    /// `newApiKey`: a new API key for this user: the master key sealed under it, the name sealed
    /// with the master key. Needs the engine unlocked.
    ///
    /// # Errors
    /// `Locked` while locked.
    pub fn new_api_key(&self, name: &str) -> Result<keys::NewApiKey> {
        let master_key = self.master_key()?;
        Ok(keys::new_api_key(
            &mut ShellRandom(&self.shell),
            self.personal_space(),
            master_key.as_slice(),
            name,
        )?)
    }

    /// `apiKeyName`: an API key's name (`ApiKeyInfo.name`), or `None` if it doesn't open here.
    ///
    /// # Errors
    /// `Locked` while locked.
    pub fn api_key_name(&self, key_id: &str, sealed: &keys::SealedKey) -> Result<Option<String>> {
        let master_key = self.master_key()?;
        Ok(keys::open_api_key_name(
            master_key.as_slice(),
            key_id,
            sealed,
        ))
    }

    /// `spaceKey`: a space's key of a version, if this device has it (for passing it on to a new
    /// member).
    ///
    /// # Errors
    /// When storage fails.
    pub async fn space_key(&self, space_id: &str, version: u64) -> Result<Option<Key>> {
        self.key_for(&space_key_id(space_id, version)).await
    }

    /// `keyRecordId`: the ID of a space key's record, by space and version (each is a hash,
    /// cached).
    pub(crate) async fn key_record_id(&self, space_id: &str, version: u64) -> Result<String> {
        let k = (space_id.to_owned(), version);
        if let Some(id) = self.st().key_record_ids.get(&k) {
            return Ok(id.clone());
        }
        let id = record_ids::key(self.id_key().await?.as_slice(), space_id, version)?;
        self.st().key_record_ids.insert(k, id.clone());
        Ok(id)
    }

    /// `personalRekeyed`, as a method: starts the move of the personal space's records off
    /// legacy IDs on the first call after [`unlock`](Self::unlock) (TS starts it in `unlock`),
    /// and waits for it when it's running. Locked: nothing to wait for.
    ///
    /// TS's promise never rejects (`rekeyPersonal` catches), so this never fails either; the
    /// `Result` is for callers' `?`.
    pub(crate) async fn personal_rekeyed(&self) -> Result<()> {
        let start = {
            let mut st = self.st();
            let start = st.master_key.is_some() && !st.rekey_started;
            if start {
                st.rekey_started = true;
            }
            start
        };
        if start {
            self.rekeyed.shut();
            let mut open = OpenOnDrop {
                gate: &self.rekeyed,
                state: &self.state,
                done: false,
            };
            // Boxed: `rekey_personal` reaches back here (rekey → currentKeyId → profileSourced
            // → personalRecord), so the futures would contain themselves.
            Box::pin(self.rekey_personal()).await;
            open.done = true;
        } else if self.rekeyed.is_shut() {
            // `rekey_personal` itself never gets here: it only touches personal-space records
            // (`rekey` reads no key records for them), so it never waits for itself.
            self.rekeyed.wait().await;
        }
        Ok(())
    }

    /// `personalRecord`: a record of the personal space by ID (a derived one: `keyRecordId`,
    /// `settingsRecordId`, ...), or `None` if there is none. Only the personal space's: before
    /// IDs were keyed, a member of a shared list could predict them and squat one there
    /// (docs/decisions.md). Waits for the records under legacy IDs to have moved
    /// ([`Self::personal_rekeyed`]).
    ///
    /// # Errors
    /// When storage fails.
    pub async fn personal_record(&self, id: &str) -> Result<Option<LocalRecord>> {
        self.personal_rekeyed().await?;
        let r = self.storage.get(id).await?;
        Ok(r.filter(|r| r.space_id == self.personal_space()))
    }

    /// `currentKeyId`: the key ID new writes in a space use: its newest key version, if this
    /// device knows it. The search starts at the version found last time (rotated lists needn't
    /// go through every older key on each write), but still checks that it's there and that no
    /// newer one is.
    ///
    /// # Errors
    /// When storage fails.
    pub async fn current_key_id(&self, space_id: &str) -> Result<Option<String>> {
        // Nothing is written with a key a profile share brought (keyFor, tD53bfvE).
        if self.profile_sourced(space_id).await? {
            return Ok(None);
        }
        let has = async |version: u64| -> Result<bool> {
            let id = self.key_record_id(space_id, version).await?;
            Ok(self
                .personal_record(&id)
                .await?
                .and_then(|r| r.payload)
                .is_some_and(|p| {
                    type_of(&p) == Some("key") && p_str(&p, "from") != Some("profile")
                }))
        };
        let known = self.st().key_versions.get(space_id).copied();
        let mut found: Option<u64> = None;
        let mut version = match known {
            Some(known) if known > 0 && has(known).await? => known + 1,
            _ => 1,
        };
        if version > 1 {
            found = Some(version - 1);
        }
        while has(version).await? {
            found = Some(version);
            version += 1;
        }
        match found {
            Some(found) => {
                self.st().key_versions.insert(space_id.to_owned(), found);
            }
            None => {
                self.st().key_versions.remove(space_id);
            }
        }
        Ok(found.map(|v| space_key_id(space_id, v)))
    }

    // ---- moving records to their keyed IDs ----

    /// `rekeyPersonal`: moves the personal space's records off legacy derived IDs, once (later
    /// ones come in pulls: [`Self::rekey_received`]). Never fails: reads of the personal space
    /// wait for it.
    async fn rekey_personal(&self) {
        let run = async || -> Result<()> {
            if self.storage.get_meta(meta::KEYED_IDS).await?.as_deref() == Some(KEYED_IDS) {
                return Ok(());
            }
            let records = self.storage.by_space(self.personal_space()).await?;
            self.rekey(&records).await?;
            Ok(())
        };
        if let Err(err) = run().await {
            self.shell
                .warn(&format!("moving records to keyed IDs failed: {err}"));
        }
    }

    /// `rekeyLists`: the lists' member and habit log records too, once, after the first pull: a
    /// list may have its ID key from another member's device already, which this one would
    /// otherwise race.
    pub(crate) async fn rekey_lists(&self) -> Result<bool> {
        if self.storage.get_meta(meta::KEYED_IDS).await?.as_deref() == Some(KEYED_IDS) {
            return Ok(false);
        }
        let records = if self.st().first_pull {
            // What the pull noted, and what was written here: that's all there is.
            let ids: Vec<String> = self.st().rekey_candidates.iter().cloned().collect();
            let mut records: IndexMap<String, LocalRecord> = IndexMap::new();
            for r in self.storage.get_many(&ids).await?.into_iter().flatten() {
                records.insert(r.id.clone(), r);
            }
            for r in self.storage.dirty().await? {
                records.insert(r.id.clone(), r);
            }
            records.into_values().collect()
        } else {
            self.storage.all().await?
        };
        let moved_keys = self.rekey(&records).await?;
        if !moved_keys {
            // Looked at just now: `rekey_received` needn't again (with keys moved, more of them
            // can be read).
            let mut st = self.st();
            st.rekey_candidates.clear();
            st.rekey_spaces.clear();
        }
        self.storage.set_meta(meta::KEYED_IDS, KEYED_IDS).await?;
        // The personal space's tombstones under legacy IDs go too, once this device has pulled.
        self.storage.set_meta(meta::FORGET_TOMBSTONES, "1").await?;
        Ok(moved_keys)
    }

    /// `rekeyReceived`: the records a sync step brought that may belong elsewhere (`receive`):
    /// under legacy IDs (from a device that hasn't moved them yet, or a forget that came back),
    /// and the member and habit log records of lists whose ID key or such records came in (a
    /// viewer's old copies go once the new ones are here).
    pub(crate) async fn rekey_received(&self) -> Result<bool> {
        let (ids, spaces) = {
            let mut st = self.st();
            if st.rekey_candidates.is_empty() && st.rekey_spaces.is_empty() {
                return Ok(false);
            }
            let ids: Vec<String> = st.rekey_candidates.iter().cloned().collect();
            let spaces: Vec<String> = st.rekey_spaces.iter().cloned().collect();
            st.rekey_candidates.clear();
            st.rekey_spaces.clear();
            (ids, spaces)
        };
        let mut records: IndexMap<String, LocalRecord> = IndexMap::new();
        for r in self.storage.get_many(&ids).await?.into_iter().flatten() {
            records.insert(r.id.clone(), r);
        }
        for space in &spaces {
            for r in self.storage.by_space(space).await? {
                records.insert(r.id.clone(), r);
            }
        }
        let records: Vec<LocalRecord> = records.into_values().collect();
        self.rekey(&records).await
    }

    /// `rekey`: moves records to the IDs they belong under (`canonicalId`): those under legacy
    /// derived IDs (unkeyed hashes of public values the server could work out and match between
    /// people) to keyed ones, and a list's member and habit log records to where its ID key puts
    /// them. Each is merged into the record there (written, if there's none), then removed here,
    /// and deleted on the server for good once its replacement is there (`pushForgets`):
    /// nothing goes before its content is in the new one. A tombstone would keep the old ID, so
    /// those of earlier generations are forgotten, not purged. In lists this device may only
    /// view, it writes nothing: an old copy goes once the new one has come from someone who may.
    /// True if a key record moved (records waiting for its key can be read now).
    pub(crate) async fn rekey(&self, records: &[LocalRecord]) -> Result<bool> {
        let personal = self.personal_space().to_owned();
        let todo: Vec<&LocalRecord> = records
            .iter()
            .filter(|r| r.payload.is_some() && may_need_rekey(&r.id, r.payload.as_ref()))
            .collect();
        if todo.is_empty() {
            return Ok(false);
        }
        let mut moved_keys = false;
        let lists: IndexSet<&str> = todo
            .iter()
            .filter(|r| r.space_id != personal)
            .map(|r| r.space_id.as_str())
            .collect();
        let mut list_keys = ListKeyMap::default();
        // Where member and habit log records still have legacy IDs, the list gets an ID key
        // first.
        for id in lists {
            let legacy = todo
                .iter()
                .any(|r| r.space_id == id && is_old_derived_id(&r.id));
            let key = match self.list_id_key(id, legacy).await {
                Ok(key) => key,
                // About this list's record alone: its others stay where they are, and the rest
                // of the sync goes on.
                Err(err @ (EngineError::RecordTooLarge { .. } | EngineError::Merge(_))) => {
                    self.shell
                        .warn(&format!("list {id} could not get an ID key: {err}"));
                    None
                }
                Err(err) => return Err(err),
            };
            list_keys.0.insert(id.to_owned(), key);
        }
        let master_key = self.master_key()?;
        let id_key = self.id_key().await?;
        let old_id_key = derive_old_id_key(master_key.as_slice())?;
        let epoch = self.epoch().await?;
        let ctx = RekeyContext {
            personal_space: &personal,
            id_key: id_key.as_slice(),
            old_id_key: old_id_key.as_slice(),
            epoch: epoch.as_deref(),
            list_keys: &list_keys,
        };
        let writable = self.may_write().await?;
        let mut swapped: IndexMap<String, Option<String>> = IndexMap::new();
        for r in todo {
            let Some(payload) = &r.payload else {
                continue;
            };
            let to = match canonical_id(&ctx, &r.space_id, &r.id, payload).await? {
                CanonicalId::NotRekeyed => continue,
                CanonicalId::To(to) if to == r.id => continue,
                other => other,
            };
            let can_write = writable.can(&r.space_id);
            if let CanonicalId::To(to) = &to {
                if can_write {
                    let key_id = if r.space_id == personal {
                        r.key_id.clone()
                    } else {
                        self.current_key_id(&r.space_id)
                            .await?
                            .unwrap_or_else(|| r.key_id.clone())
                    };
                    let mut failed = None;
                    // A merge that fails aborts the transaction (TS throws inside it): its error
                    // is returned rather than the abort's.
                    let done = self
                        .storage
                        .modify(std::slice::from_ref(to), &mut |cur, id| {
                            // Called again when the shell retries: the last call counts.
                            failed = None;
                            restore_one(cur, &r.space_id, &key_id, payload, id).map_err(|e| {
                                failed = Some(e);
                                Abort
                            })
                        })
                        .await;
                    if let Some(err) = failed {
                        return Err(err);
                    }
                    done?;
                    if type_of(payload) == Some("key") {
                        moved_keys = true;
                    }
                } else {
                    let there = self.storage.get(to).await?;
                    if !there.is_some_and(|t| t.space_id == r.space_id && t.seq > 0) {
                        continue;
                    }
                }
            }
            if r.seq > 0 && can_write {
                if is_old_derived_id(&r.id) {
                    let forget = Forget {
                        space_id: r.space_id.clone(),
                        id: r.id.clone(),
                        seq: r.seq,
                        to: match &to {
                            CanonicalId::To(to) => Some(to.clone()),
                            _ => None,
                        },
                    };
                    self.update_queue::<Forget>(meta::FORGETS, |queue| {
                        let mut next: Vec<Forget> =
                            queue.into_iter().filter(|f| f.id != r.id).collect();
                        next.push(forget.clone());
                        next
                    })
                    .await?;
                } else {
                    self.update_queue::<QueuedPurge>(meta::PURGES, |mut queue| {
                        if !queue.iter().any(|q| q.purge.id == r.id) {
                            queue.push(QueuedPurge {
                                purge: Purge {
                                    space_id: r.space_id.clone(),
                                    id: r.id.clone(),
                                    base_seq: None,
                                },
                                copies: None,
                                joined: Vec::new(),
                                restored: false,
                                undone: None,
                                trashed: None,
                                gone_with: None,
                            });
                        }
                        queue
                    })
                    .await?;
                }
            }
            self.storage.remove(std::slice::from_ref(&r.id)).await?;
            let to = match to {
                CanonicalId::To(to) => Some(to),
                _ => None,
            };
            swapped.insert(r.id.clone(), to);
        }
        // In one go: there may be thousands.
        self.swap_brought(&swapped, &[]).await?;
        self.save_clock().await?;
        Ok(moved_keys)
    }

    /// `rekeyDirty`: moves dirty records under legacy derived IDs before a push: written after
    /// this device moved its records ([`Self::rekey_personal`]), by a build from before keyed
    /// IDs on the same storage (an old tab left open next to an updated one, DWeeKF6U). The
    /// server refuses them in the personal space, which stopped every push for good; moved,
    /// their changes go out under the keyed IDs. Never fails: one that can't move stays here,
    /// and the push leaves it out. True if any moved.
    pub(crate) async fn rekey_dirty(&self, dirty: &[LocalRecord]) -> bool {
        // Only the personal space's: a list's wait for a pull (rekeyLists), and the server takes
        // them.
        let legacy: Vec<LocalRecord> = dirty
            .iter()
            .filter(|r| {
                r.space_id == self.personal_space()
                    && is_old_derived_id(&r.id)
                    && may_need_rekey(&r.id, r.payload.as_ref())
            })
            .cloned()
            .collect();
        if legacy.is_empty() {
            return false;
        }
        if let Err(err) = self.rekey(&legacy).await {
            self.shell
                .warn(&format!("moving records to keyed IDs failed: {err}"));
        }
        true
    }

    // ---- stale keys, key records ----

    /// `staleRecords`: a list's records under an older version of its key than the newest this
    /// device has (written before a key rotation, or pulled so), once the newest is on the
    /// server: what `reencrypt` marks. Only records this device has read and has nothing unsent
    /// or unopened of.
    async fn stale_records(&self, space_id: &str, below: u64) -> Result<Vec<LocalRecord>> {
        if space_id == self.personal_space() {
            return Ok(Vec::new());
        }
        let Some(key_id) = self.current_key_id(space_id).await? else {
            return Ok(Vec::new());
        };
        let newest = parse_key_id(&key_id).map_or(0, |(_, v)| v);
        let below = below.min(newest);
        if newest == 0 || !self.key_on_server(&key_id).await? {
            return Ok(Vec::new());
        }
        Ok(self
            .storage
            .by_space(space_id)
            .await?
            .into_iter()
            .filter(|r| {
                let own = parse_key_id(&r.key_id);
                r.space_id == space_id
                    && r.payload.is_some()
                    && r.pending.is_none()
                    && !r.dirty
                    && r.seq > 0
                    && own.is_some_and(|(s, v)| s == space_id && v < below)
            })
            .collect())
    }

    /// The versions of lists' keys under which the server has records that don't open with the
    /// key this device holds for that version, though that's on the server too: someone else made
    /// another key of the same version (3ogqgHkQ). As of the last sync. Not the ones a key is
    /// missing for, a newer app wrote, or that open but don't unpack.
    ///
    /// # Errors
    /// When storage fails.
    pub async fn unopened(&self) -> Result<BTreeSet<(String, u64)>> {
        if self.st().other_key.is_empty() {
            return Ok(BTreeSet::new());
        }
        let pending = self.storage.pending().await?;
        let keys: BTreeSet<String> = {
            let st = self.st();
            pending
                .into_iter()
                .filter_map(|l| l.pending)
                .filter(|r| st.other_key.contains(&format!("{}:{}", r.id, r.seq)))
                .filter(|r| parse_key_id(&r.key_id).is_some_and(|(s, _)| s == r.space_id))
                .map(|r| r.key_id)
                .collect()
        };
        let mut out = BTreeSet::new();
        for key_id in keys {
            if self.key_on_server(&key_id).await?
                && let Some((space_id, version)) = parse_key_id(&key_id)
            {
                out.insert((space_id.clone(), version));
            }
        }
        Ok(out)
    }

    /// The newest version of each space's key under which this device found records sealed with
    /// another key of that version, since the app started ([`Self::unopened`] says what's still
    /// so).
    #[must_use]
    pub fn parted(&self) -> BTreeMap<String, u64> {
        self.st().parted.clone()
    }

    /// The lists something came in for since the last call that may have to be written again
    /// under their newest key: what a look at them found before no longer holds.
    #[must_use]
    pub fn take_rekeyable(&self) -> BTreeSet<String> {
        std::mem::take(&mut self.st().rekeyable)
    }

    /// `staleKeyCount`: how many of a list's records are under an older key version than its
    /// newest ([`Self::reencrypt`]).
    ///
    /// # Errors
    /// When storage fails.
    pub async fn stale_key_count(&self, space_id: &str) -> Result<usize> {
        Ok(self.stale_records(space_id, u64::MAX).await?.len())
    }

    /// `reencrypt`: has the next sync push up to `max` of a list's records under older key
    /// versions again, under the newest (YVQr8X52): after a key rotation, so nothing of the list
    /// stays under a key a former member holds. The content doesn't change; each goes out with
    /// the `base_seq` check like an edit, so a newer version from elsewhere is merged first. The
    /// caller makes sure every member holds the newest key (nesting.ts `reencryptLists`).
    /// Returns how many it marked. TS's default for `max` is
    /// [`REENCRYPT_STEP`](super::REENCRYPT_STEP).
    ///
    /// # Errors
    /// When storage fails.
    pub async fn reencrypt(&self, space_id: &str, max: usize) -> Result<usize> {
        let stale = self.stale_records(space_id, u64::MAX).await?;
        self.reencrypt_these(space_id, stale, max).await
    }

    /// [`Self::reencrypt`] for the records under key versions older than `below` only, without
    /// the list's own and its member records unless `people`: by those a device that has only the
    /// key before knows that the new one comes from someone in the list, so they wait until
    /// everyone holds that.
    ///
    /// # Errors
    /// When storage fails.
    pub async fn reencrypt_below(
        &self,
        space_id: &str,
        below: u64,
        people: bool,
        max: usize,
    ) -> Result<usize> {
        let stale = self.stale_records(space_id, below).await?;
        let these = stale.into_iter().filter(|r| people || !names_people(r));
        self.reencrypt_these(space_id, these, max).await
    }

    /// Whether [`Self::reencrypt_below`] has anything to do.
    ///
    /// # Errors
    /// When storage fails.
    pub async fn stale_below(&self, space_id: &str, below: u64, people: bool) -> Result<bool> {
        let stale = self.stale_records(space_id, below).await?;
        Ok(stale.iter().any(|r| people || !names_people(r)))
    }

    /// Marks up to `max` of these records, found by [`Self::stale_records`].
    async fn reencrypt_these(
        &self,
        space_id: &str,
        stale: impl IntoIterator<Item = LocalRecord>,
        max: usize,
    ) -> Result<usize> {
        let key_id = self.current_key_id(space_id).await?;
        let ids: Vec<String> = stale.into_iter().take(max).map(|r| r.id).collect();
        let Some(key_id) = key_id.filter(|_| !ids.is_empty()) else {
            return Ok(0);
        };
        let newest = parse_key_id(&key_id).map_or(0, |(_, v)| v);
        let mut marked: IndexSet<String> = IndexSet::new();
        self.storage
            .modify(&ids, &mut |cur, id| {
                // As found above, unless a sync or an edit came in between. Called again when
                // the shell retries: the last call counts (TS's `marked` keeps an ID an earlier
                // call added, so it may count one it didn't mark; on purpose: the count is what
                // was marked).
                marked.shift_remove(id);
                let Some(cur) = cur else {
                    return Ok(None);
                };
                if cur.payload.is_none()
                    || cur.dirty
                    || cur.pending.is_some()
                    || cur.space_id != space_id
                {
                    return Ok(None);
                }
                let own = parse_key_id(&cur.key_id);
                if !own.is_some_and(|(s, v)| s == space_id && v < newest) {
                    return Ok(None);
                }
                marked.insert(id.to_owned());
                Ok(Some(LocalRecord {
                    key_id: key_id.clone(),
                    dirty: true,
                    rev: cur.rev + 1,
                    ..cur
                }))
            })
            .await?;
        Ok(marked.len())
    }

    /// Has the next sync push these records of a list again under its newest key, whatever they
    /// were under, unsent changes included ([`Self::reencrypt`] is for a whole list, once every
    /// member holds that key).
    ///
    /// # Errors
    /// When storage fails.
    pub async fn reencrypt_records(&self, space_id: &str, ids: &[String]) -> Result<()> {
        let Some(key_id) = self.current_key_id(space_id).await? else {
            return Ok(());
        };
        let newest = parse_key_id(&key_id).map_or(0, |(_, v)| v);
        if ids.is_empty() || !self.key_on_server(&key_id).await? {
            return Ok(());
        }
        self.storage
            .modify(ids, &mut |cur, _| {
                Ok(cur.and_then(|cur| {
                    let older =
                        parse_key_id(&cur.key_id).is_some_and(|(s, v)| s == space_id && v < newest);
                    (older && cur.space_id == space_id && cur.payload.is_some()).then(|| {
                        LocalRecord {
                            key_id: key_id.clone(),
                            dirty: true,
                            rev: cur.rev + 1,
                            ..cur
                        }
                    })
                }))
            })
            .await?;
        Ok(())
    }

    /// `keyReplaced`: the server had another key under a key record's ID than this device (both
    /// made the same version before syncing): this device now uses the server's. What it wrote
    /// under that key ID goes out again, encrypted with the new key (the plaintext is here), so
    /// nothing it wrote is left under a key no other device has.
    pub(crate) async fn key_replaced(&self, space_id: &str, version: u64) -> Result<()> {
        let key_id = space_key_id(space_id, version);
        self.st().space_keys.remove(&key_id);
        let ids: Vec<String> = self
            .storage
            .by_space(space_id)
            .await?
            .into_iter()
            .filter(|r| r.key_id == key_id && r.payload.is_some() && !r.dirty)
            .map(|r| r.id)
            .collect();
        if ids.is_empty() {
            return Ok(());
        }
        self.storage
            .modify(&ids, &mut |cur, _| {
                Ok(cur.and_then(|cur| {
                    (cur.payload.is_some() && cur.key_id == key_id && !cur.dirty).then(|| {
                        LocalRecord {
                            dirty: true,
                            rev: cur.rev + 1,
                            ..cur
                        }
                    })
                }))
            })
            .await?;
        Ok(())
    }

    /// `keyOnServer`: whether a space key's record is on the server (pushed or pulled), so
    /// records encrypted with it may go out: one under a key that may still lose to another
    /// device's (see `mergeIncoming`) waits for the next round.
    pub(crate) async fn key_on_server(&self, key_id: &str) -> Result<bool> {
        if key_id == "master" {
            return Ok(true);
        }
        let Some((space_id, version)) = parse_key_id(key_id) else {
            return Ok(false);
        };
        let id = self.key_record_id(&space_id, version).await?;
        Ok(self
            .personal_record(&id)
            .await?
            .is_some_and(|r| r.seq > 0 && !r.dirty))
    }

    /// `keyFor`: the key of a list (or of this user's own profile) to read and write that
    /// space's records with. Never one a profile share brought (tD53bfvE): those are stored
    /// apart (`profileKeyRecordId`, [`Self::profile_key`]) and serve only to read a profile.
    ///
    /// # Errors
    /// When storage fails.
    pub async fn key_for(&self, key_id: &str) -> Result<Option<Key>> {
        if key_id == "master" {
            return Ok(self.st().master_key.clone());
        }
        if let Some(cached) = self.st().space_keys.get(key_id) {
            return Ok(Some(cached.clone()));
        }
        let Some((space_id, version)) = parse_key_id(key_id) else {
            return Ok(None);
        };
        let id = self.key_record_id(&space_id, version).await?;
        let r = self.personal_record(&id).await?;
        let key = self.key_in(r.as_ref(), &space_id, version)?;
        // Brought by a profile share before such keys were stored apart (profileSourced).
        let from_profile = r
            .as_ref()
            .and_then(|r| r.payload.as_ref())
            .is_none_or(|p| type_of(p) != Some("key") || p_str(p, "from") == Some("profile"));
        let Some(key) = key.filter(|_| !from_profile) else {
            return Ok(None);
        };
        if self.profile_sourced(&space_id).await? {
            return Ok(None);
        }
        self.st().space_keys.insert(key_id.to_owned(), key.clone());
        Ok(Some(key))
    }

    /// `keyIn`: the key in a key record, if it's one for this space and version, of the right
    /// length. (Sync here: the base64 decode needs no await.)
    fn key_in(&self, r: Option<&LocalRecord>, space_id: &str, version: u64) -> Result<Option<Key>> {
        let Some(r) = r else {
            return Ok(None);
        };
        let p = r.payload.as_ref();
        // The key record must say it's for this space and version: the server picks the record
        // IDs it hands out, so don't trust the ID alone.
        let Some(p) = p.filter(|p| {
            r.space_id == self.personal_space()
                && r.key_id == "master"
                && type_of(p) == Some("key")
                && p_str(p, "spaceId") == Some(space_id)
                && p.get("version").and_then(Value::as_u64) == Some(version)
        }) else {
            return Ok(None);
        };
        let Some(text) = p_str(p, "key") else {
            return Ok(None);
        };
        // One that isn't a key (a sender picks it) would fail every push: none instead, so only
        // that list's records wait.
        let Ok(bytes) = from_base64(text).map(Zeroizing::new) else {
            return Ok(None);
        };
        Ok(<[u8; KEY_BYTES]>::try_from(bytes.as_slice())
            .ok()
            .map(Zeroizing::new))
    }

    /// `profileKey`: the key a profile share brought for a space (account.ts `receiveShares`),
    /// to read the profile record in it: the one stored apart (`profileKeyRecordId`), else, from
    /// before those, the space's version 1 when a contact names the space as their profile
    /// ([`Self::profile_sourced`]). The server picks the space a share names and holds the key
    /// of a sender it made up, so such a key opens nothing but a profile record, in a space the
    /// server lists as a profile, and nothing is written with it (tD53bfvE).
    ///
    /// # Errors
    /// When storage fails.
    pub async fn profile_key(&self, space_id: &str) -> Result<Option<Key>> {
        let key_id = space_key_id(space_id, 1);
        if let Some(cached) = self.st().profile_keys.get(&key_id) {
            return Ok(Some(cached.clone()));
        }
        let apart_id = record_ids::profile_key(self.id_key().await?.as_slice(), space_id)?;
        let apart = self.personal_record(&apart_id).await?;
        let is_profile = apart
            .as_ref()
            .and_then(|a| a.payload.as_ref())
            .is_some_and(|p| type_of(p) == Some("key") && p_str(p, "from") == Some("profile"));
        let mut key = if is_profile {
            self.key_in(apart.as_ref(), space_id, 1)?
        } else {
            None
        };
        if key.is_none() && self.profile_sourced(space_id).await? {
            let id = self.key_record_id(space_id, 1).await?;
            let first = self.personal_record(&id).await?;
            key = self.key_in(first.as_ref(), space_id, 1)?;
        }
        if let Some(key) = &key {
            self.st().profile_keys.insert(key_id, key.clone());
        }
        Ok(key)
    }

    /// `profileSourced`: whether this space's key records (where list keys are) may hold a key a
    /// profile share brought: so before such keys were stored apart (tD53bfvE), and still on
    /// devices with an app from before then. Told apart by the contact record that names the
    /// space as their profile (`setContactProfile`, written only when a profile share is taken;
    /// the server can't write the personal space) without saying its key was stored apart
    /// (`oldProfileName`: one that says so may name a real list, which a fresh device the server
    /// held this user's records back from took a profile share for, YfK36e1f), unless a profile
    /// key stored apart for it differs from the space's version 1 (the share came later, and the
    /// key records came another way: joining the list). A profile key stored apart that is the
    /// same as version 1 means version 1 came with a profile share too (taken again since).
    /// Such a space serves no list: its key can be the server's, of a sender it made up. Real
    /// lists aren't named as profiles: an honest server refuses profile shares for them, and so
    /// does `receiveShares` for the lists the device knows (`mayBeProfile`).
    ///
    /// # Errors
    /// When storage fails.
    pub async fn profile_sourced(&self, space_id: &str) -> Result<bool> {
        let cached = self.st().profile_spaces.clone();
        let (named, apart) = match cached {
            Some(found) => found,
            None => {
                let mut named = BTreeSet::new();
                let mut apart = BTreeSet::new();
                for r in self.storage.by_space(self.personal_space()).await? {
                    let Some(p) = &r.payload else {
                        continue;
                    };
                    // Named by an app from before profile keys were stored apart
                    // (oldProfileName).
                    if type_of(p) == Some("contact")
                        && let Some(old) = crate::merge::old_profile_name(p)
                    {
                        named.insert(old);
                    }
                    if type_of(p) == Some("key")
                        && p_str(p, "from") == Some("profile")
                        && let Some(space) = p_str(p, "spaceId")
                    {
                        apart.insert(space.to_owned());
                    }
                }
                self.st().profile_spaces = Some((named.clone(), apart.clone()));
                (named, apart)
            }
        };
        if !named.contains(space_id) && !apart.contains(space_id) {
            return Ok(false);
        }
        let kept_id = record_ids::profile_key(self.id_key().await?.as_slice(), space_id)?;
        let kept = self
            .personal_record(&kept_id)
            .await?
            .and_then(|r| r.payload);
        if let Some(kept) = kept
            && type_of(&kept) == Some("key")
            && p_str(&kept, "from") == Some("profile")
        {
            let first_id = self.key_record_id(space_id, 1).await?;
            let first = self
                .personal_record(&first_id)
                .await?
                .and_then(|r| r.payload);
            // `first.key === kept.key`: both missing counts as the same, as in TS.
            return Ok(first
                .is_some_and(|f| type_of(&f) == Some("key") && f.get("key") == kept.get("key")));
        }
        Ok(named.contains(space_id))
    }
}
