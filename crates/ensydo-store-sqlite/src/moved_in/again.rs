//! A second move: the first was undone (a higher build of the old app on the old data), people
//! went on in the old app, and now the native app comes again. Its store from before the undo is
//! still there and may hold work of its own, so neither side is taken alone: a new store is made
//! of both, beside them, and neither is written.
//!
//! What the last move took is known by a keyed digest of each old record (`moved_rows`). One
//! that's unchanged since has nothing new: the native app's stands, also where that app deleted
//! it. One only the old app changed is taken as it is. Both changed: `join.rs`. A record only one
//! side has stays, and the lists' positions go back to where the server says it again if it was
//! deleted there. In doubt both versions stay (`rescued`). A deletion one app hasn't sent yet gives
//! way to what the other changed in that record or list since: sent, it would take that along.
//!
//! A move cut off starts again from both stores, never from one half joined: joining twice isn't
//! joining once.

use std::cell::{Cell, RefCell};
use std::collections::{BTreeMap, BTreeSet};

use ensydo_kernel::account::{self, DEVICE_COPY, STORE_OWNER};
use ensydo_kernel::local_crypto::LocalKey;
use ensydo_kernel::sync::engine::{Rescued, meta as kept};
use ensydo_kernel::sync::storage::LocalRecord;
use ensydo_types::payload::PAYLOAD_SCHEMA;
use serde_json::Value;
use zeroize::Zeroizing;

use super::join::{Rules, join};
use super::metas::{Metas, Restart, entries, join_metas, object, same_epoch, take_back};
use super::{
    DRAFT, Digests, LOCAL_RECOVERY, MoveIn, Read, digest, digest_before, entry_digest, extra_digest,
};
use crate::{META, Result, SqliteReader, SqliteStore, failed};

/// Records of the native app's that only it has, per transaction.
const REST: usize = 500;

/// Which device binding a second move took ([`MoveIn::bind_again`]).
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Binding {
    /// The old app's.
    Old,
    /// The native app's: the old one's doesn't open, or there is none.
    Native,
    /// None: they hold different master keys. The password says which is the account's, before
    /// anything is sent.
    Differ,
    /// None opens: the app asks for the password.
    Neither,
}

/// What became of a text being written in the old app ([`MoveIn::draft`]).
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Draft {
    /// It's in the new store.
    Taken,
    /// The last move took it already, and what this app made of it since stands.
    Had,
    /// This app has another one in its place, which stays.
    Other,
}

/// What one read of both sides found besides the records themselves. Both reads must find the
/// same.
#[derive(Default, PartialEq)]
struct Found {
    /// The old app's records.
    ids: BTreeSet<String>,
    /// Kept apart, in the order read.
    apart: BTreeMap<String, Vec<Rescued>>,
    /// Records the native app deleted, by their list.
    gone: BTreeMap<String, String>,
    /// Lists with a record that gave way to another one with its ID.
    clashed: BTreeSet<String>,
    /// Records the native app deleted that the old one changed since.
    back: BTreeSet<String>,
    /// The old app's records of each list whose deletion the native app hasn't sent yet, and
    /// whether the old one changed any of them since: then the list is back, whole.
    deleted: BTreeMap<String, (BTreeSet<String>, bool)>,
}

/// The deletions that haven't been sent and don't go out, as the other app has changed what they
/// would delete.
#[derive(Default)]
struct TakenBack {
    records: BTreeSet<String>,
    lists: BTreeSet<String>,
}

/// The list a record goes with: its own, or the one it's a key (or the like) of.
fn list_of(r: &LocalRecord) -> &str {
    let named = r.payload.as_ref().and_then(|p| p.get("spaceId"));
    named.and_then(Value::as_str).unwrap_or(&r.space_id)
}

/// The IDs in a queue of deletions: of lists, or of records. A move's, which is of the version it
/// copied, isn't among them: what changed since goes to the copy (`push_deletions`).
fn queued(metas: &Metas, key: &str) -> Result<BTreeSet<String>> {
    let plain = |e: &Value| e.get("base_seq").is_none_or(Value::is_null);
    let id = |e: &Value| {
        e.as_str()
            .or_else(|| e.get("id")?.as_str())
            .map(str::to_owned)
    };
    let all = entries(key, metas.get(key))?;
    Ok(all.iter().filter(|e| plain(e)).filter_map(id).collect())
}

/// The native app's store and what the joining found.
pub(super) struct Again {
    native: SqliteStore,
    /// When the move began (ms).
    now: f64,
    device: String,
    metas: Metas,
    /// Lists this app deleted, which the server doesn't know yet.
    deleting: BTreeSet<String>,
    /// The old app's, as they come; whole before the first record.
    old: RefCell<Metas>,
    same_epoch: Cell<Option<bool>>,
    /// Meta values the old app changed and this one didn't: they're the newer ones.
    newer: RefCell<BTreeSet<String>>,
    first: RefCell<Found>,
    second: RefCell<Found>,
}

impl Again {
    pub(super) fn take_meta(&self, key: &str, value: String) -> Result<()> {
        // (Unsent drafts and texts typed last come after them, and say nothing about one.)
        if self.same_epoch.get().is_some() && [kept::EPOCH, kept::SCHEMA].contains(&key) {
            return Err(failed("The meta values come before the records"));
        }
        let mut old = self.old.try_borrow_mut().map_err(failed)?;
        old.insert(key.to_owned(), value);
        Ok(())
    }

    /// Whether both counted on the same server data, once all meta values are here.
    fn epoch(&self) -> Result<bool> {
        if let Some(same) = self.same_epoch.get() {
            return Ok(same);
        }
        let old = self.old.try_borrow().map_err(failed)?;
        // The engine removes every record of a store in another format.
        let schema = PAYLOAD_SCHEMA.to_string();
        if old.get(kept::SCHEMA) != Some(&schema) {
            return Err(failed("The old records are in another format"));
        }
        let same = same_epoch(&self.metas, &old);
        self.same_epoch.set(Some(same));
        Ok(same)
    }

    /// Whether the native app's `r` is still what the last move took.
    fn untouched(&self, r: &LocalRecord) -> Result<bool> {
        let Some(noted) = self.native.taken(&r.id)? else {
            return Ok(false);
        };
        let key = &self.native.key;
        if noted == digest(key, r)? {
            return Ok(true);
        }
        let stored = self.native.as_stored(&r.id)?;
        let before = stored.map(|r| digest_before(key, &r)).transpose()?;
        Ok(before.flatten() == Some(noted))
    }

    /// The record an old one becomes; none for one the native app deleted.
    fn joined(&self, old: LocalRecord, now: &Digests, read: Read) -> Result<Option<LocalRecord>> {
        let rules = Rules {
            same_epoch: self.epoch()?,
            device: &self.device,
            now: self.now,
        };
        let taken = self.native.taken(&old.id)?;
        let unchanged = now.fit(taken.as_ref());
        let native = SqliteReader::get(&self.native, &old.id)?;
        let mut found = match read {
            Read::First => &self.first,
            Read::Second => &self.second,
        }
        .try_borrow_mut()
        .map_err(failed)?;
        found.ids.insert(old.id.clone());
        let Some(native) = native else {
            // Whether anything in it changed is known only at the end: until then all of it is in.
            if self.deleting.contains(list_of(&old)) {
                let list = found.deleted.entry(list_of(&old).to_owned()).or_default();
                list.0.insert(old.id.clone());
                list.1 |= !unchanged;
                return Ok(Some(old));
            }
            if unchanged {
                found.gone.insert(old.id, old.space_id);
                return Ok(None);
            }
            found.back.insert(old.id.clone());
            return Ok(Some(old));
        };
        let is_key = |r: &LocalRecord| {
            let kind = r.payload.as_ref().and_then(|p| p.get("type"));
            kind.and_then(Value::as_str) == Some("key")
        };
        // (Two keys are always compared: a different one must never slip in.)
        if !(is_key(&old) && is_key(&native)) {
            if unchanged {
                return Ok(Some(native));
            }
            if self.untouched(&native)? {
                return Ok(Some(old));
            }
        }
        let joined = join(&old, &native, rules)?;
        if !joined.apart.is_empty() {
            found.apart.insert(old.id, joined.apart);
        }
        found.clashed.extend(joined.other_space);
        Ok(Some(joined.record))
    }
}

impl MoveIn {
    /// As [`MoveIn::open`], for a move after one that was undone: the records and meta values of
    /// the store at `native`, which this app used until then, are joined in. That store's `key`
    /// is kept; the old rows open with `old_key` if that's another. It's only read, its journal
    /// folded in first; nothing else may have it open until the move is through. The meta values
    /// come before the records. `now` in ms.
    ///
    /// # Errors
    /// As [`MoveIn::open`]'s; the store at `native` doesn't open whole, is somebody else's or of
    /// another format.
    pub fn again(
        path: &str,
        native: &str,
        key: LocalKey,
        old_key: Option<LocalKey>,
        seeds: (&Zeroizing<[u8; 32]>, &Zeroizing<[u8; 32]>),
        user_id: &str,
        now: f64,
    ) -> Result<Self> {
        let native = SqliteStore::open(native, key.clone(), seeds.1)?;
        let busy: i64 = native
            .db
            .query_row("pragma wal_checkpoint(truncate)", [], |row| row.get(0))
            .map_err(failed)?;
        if busy != 0 {
            return Err(failed("The native app's store is still in use"));
        }
        native
            .db
            .pragma_update(None, "query_only", true)
            .map_err(failed)?;
        let metas = native.metas()?;
        let holds = |name: &str, want: &str| metas.get(name).is_some_and(|v| v == want);
        if !holds(STORE_OWNER, user_id) {
            return Err(failed("The native app's store is somebody else's"));
        }
        if native.count("records")? > 0 && !holds(kept::SCHEMA, &PAYLOAD_SCHEMA.to_string()) {
            return Err(failed("The native app's records are in another format"));
        }
        let into = Self::open(path, key, seeds.0, user_id)?;
        // What the moves before took, also of what doesn't open or isn't there this time.
        let tx = into.store.write()?;
        native.each_taken(|id, taken| into.store.note_taken(id, taken))?;
        tx.commit().map_err(failed)?;
        Ok(Self {
            old_key,
            again: Some(Again {
                device: metas.get(kept::DEVICE).cloned().unwrap_or_default(),
                deleting: queued(&metas, kept::SPACE_DELETES)?,
                native,
                now,
                metas,
                old: RefCell::default(),
                same_epoch: Cell::new(None),
                newer: RefCell::default(),
                first: RefCell::default(),
                second: RefCell::default(),
            }),
            ..into
        })
    }

    /// The record an old one becomes here: itself on a first move.
    pub(super) fn joined(
        &self,
        old: LocalRecord,
        now: &Digests,
        read: Read,
    ) -> Result<Option<LocalRecord>> {
        match &self.again {
            Some(again) => again.joined(old, now, read),
            None => Ok(Some(old)),
        }
    }

    /// Takes one of the two apps' device bindings over ([`MoveIn::bind`]): the old one's, which
    /// was used last, if both hold the same master key.
    ///
    /// # Errors
    /// SQLite failed, or this isn't a second move.
    pub fn bind_again(&self, user_id: &str, sealed: &str, copy: &str) -> Result<Binding> {
        let again = self.second_move()?;
        let old = account::open_binding(sealed, copy, user_id);
        let native = again.binding(user_id);
        let (binding, sealed, copy) = match (old, native) {
            (Some(old), Some((native, ..))) if *old != *native => return Ok(Binding::Differ),
            (Some(_), _) => (Binding::Old, sealed, copy),
            (None, Some((_, sealed, copy))) => (Binding::Native, sealed, copy),
            (None, None) => return Ok(Binding::Neither),
        };
        self.bind(user_id, sealed, copy)?;
        Ok(binding)
    }

    /// Whether a local profile's `master` key is the one its records here were made under, or
    /// none is known here. There is no server and no password to ask: with another, nothing is
    /// joined.
    ///
    /// # Errors
    /// This isn't a second move.
    pub fn same_master(&self, user_id: &str, master: &[u8]) -> Result<bool> {
        let native = self.second_move()?.binding(user_id);
        Ok(native.is_none_or(|(native, ..)| native.as_slice() == master))
    }

    /// Whether the last move took this very `content` already ([`MoveIn::took`]).
    ///
    /// # Errors
    /// SQLite failed.
    pub fn had_before(&self, kind: &str, id: &str, content: &str) -> Result<bool> {
        let (id, now) = extra_digest(&self.store.key, kind, id, content)?;
        let before = self.again.as_ref().map(|a| a.native.taken(&id));
        Ok(before.transpose()?.flatten() == Some(now))
    }

    /// Which recovery slot a local profile has from now on, of the old app's `slot` and this one's:
    /// the old app's if it was made since the last move, as that app was used last; else this
    /// one's, which may be newer. Both open with the same master key ([`MoveIn::same_master`]).
    pub(super) fn slot_again(&self, again: &Again, slot: &str) -> Result<()> {
        let native = again.metas.get(LOCAL_RECOVERY).filter(|v| !v.is_empty());
        if native.is_some() && self.had_before(LOCAL_RECOVERY, "", slot)? {
            return Ok(());
        }
        again.take_meta(LOCAL_RECOVERY, slot.to_owned())?;
        let mut newer = again.newer.try_borrow_mut().map_err(failed)?;
        newer.insert(LOCAL_RECOVERY.to_owned());
        Ok(())
    }

    /// Takes a text the old app has under the meta value `key` while it's being written.
    ///
    /// # Errors
    /// SQLite failed.
    pub fn draft(&self, key: &str, text: &str) -> Result<Draft> {
        let had = self.had_before(DRAFT, key, text)?;
        if let Some(again) = &self.again {
            let native = again.metas.get(key).filter(|v| !v.is_empty());
            if had || native.is_some_and(|v| v == text) {
                self.took(DRAFT, key, text)?;
                return Ok(Draft::Had);
            }
            if let Some(native) = native {
                let (id, digest) = extra_digest(&self.store.key, DRAFT, key, native)?;
                if again.native.taken(&id)? != Some(digest) {
                    return Ok(Draft::Other);
                }
                let mut newer = again.newer.try_borrow_mut().map_err(failed)?;
                newer.insert(key.to_owned());
            }
        }
        self.took(DRAFT, key, text)?;
        self.take_meta(key, text.to_owned())?;
        Ok(Draft::Taken)
    }

    /// How many records of the old app's were left out, as they were deleted in this app and
    /// nobody has changed them since.
    #[must_use]
    pub fn left_out(&self) -> usize {
        let found = self.again.as_ref().and_then(|a| a.first.try_borrow().ok());
        found.map_or(0, |f| {
            let deleted = f.deleted.values().filter(|(_, changed)| !changed);
            f.gone.len() + deleted.map(|(ids, _)| ids.len()).sum::<usize>()
        })
    }

    /// How many versions were kept apart, as they couldn't be joined.
    #[must_use]
    pub fn kept_apart(&self) -> usize {
        let found = self.again.as_ref().and_then(|a| a.first.try_borrow().ok());
        found.map_or(0, |f| f.apart.values().map(Vec::len).sum())
    }

    fn second_move(&self) -> Result<&Again> {
        self.again
            .as_ref()
            .ok_or_else(|| failed("There's no other store to join"))
    }

    /// The end of a second move: the records only the native app has, both sides' meta values as
    /// one set, and that the second read of everything came to the same as the first.
    pub(super) fn join_rest(&self) -> Result<()> {
        let again = self.second_move()?;
        again.epoch()?;
        if again.first != again.second {
            return Err(failed("The second read of both apps' data differs"));
        }
        let found = again.first.try_borrow().map_err(failed)?;
        let mut back = self.lists_again(&found)?;
        let rest: Vec<String> = again
            .native
            .versions()?
            .into_iter()
            .map(|(id, ..)| id)
            .filter(|id| !found.ids.contains(id))
            .collect();
        let mut left = again.unsent()?;
        for ids in rest.chunks(REST) {
            let tx = self.store.write()?;
            for r in again.native.get_many(ids)?.into_iter().flatten() {
                self.store.put(&r)?;
                self.moved.set(self.moved.get() + 1);
                left.see(again, &r)?;
            }
            tx.commit().map_err(failed)?;
        }
        for ids in rest.chunks(REST) {
            if self.store.get_many(ids)? != again.native.get_many(ids)? {
                return Err(failed("A record of the native app's isn't as it was"));
            }
            let same = u64::try_from(ids.len()).map_err(failed)?;
            self.compared.set(self.compared.get() + same);
        }
        left.add_to(&mut back);
        self.join_metas(again, &found, &back)?;
        for c in again.native.calendars()? {
            self.store.put_calendar(&c)?;
        }
        Ok(())
    }

    /// Lists the native app deleted and hasn't sent: one the old app changed nothing in goes, and
    /// one it did is back. Returns those, with every record that's back.
    fn lists_again(&self, found: &Found) -> Result<TakenBack> {
        let mut back = TakenBack {
            records: found.back.clone(),
            lists: BTreeSet::new(),
        };
        for (list, (ids, changed)) in &found.deleted {
            if *changed {
                back.lists.insert(list.clone());
                back.records.extend(ids.iter().cloned());
                continue;
            }
            self.store
                .remove(&ids.iter().cloned().collect::<Vec<_>>())?;
            let gone = u64::try_from(ids.len()).map_err(failed)?;
            self.moved.set(self.moved.get().saturating_sub(gone));
            self.compared.set(self.compared.get().saturating_sub(gone));
        }
        Ok(back)
    }

    fn join_metas(&self, again: &Again, found: &Found, back: &TakenBack) -> Result<()> {
        let restart = Restart {
            all: self.lost.get() > 0,
            spaces: (found.gone.values().chain(&found.clashed))
                .chain(&back.lists)
                .cloned()
                .collect(),
        };
        let join = || -> Result<Metas> {
            let apart = found.apart.values().flatten();
            let apart: Vec<Value> = apart
                .map(|r| serde_json::to_value(r).map_err(failed))
                .collect::<Result<_>>()?;
            let taken = |key: &str, entry: &Value| {
                let (id, _) = entry_digest(&again.native.key, key, entry)?;
                Ok(again.native.taken(&id)?.is_some())
            };
            let old = again.old.try_borrow().map_err(failed)?;
            let mut all = join_metas(&again.native.metas()?, &old, taken, &restart, &apart)?;
            take_back(&mut all, &back.records, &back.lists)?;
            for key in again.newer.try_borrow().map_err(failed)?.iter() {
                if let Some(value) = old.get(key) {
                    all.insert(key.clone(), value.clone());
                }
            }
            Ok(all)
        };
        let joined = join()?;
        let tx = self.store.write()?;
        for (key, value) in &joined {
            self.store.set_meta(key, value)?;
        }
        tx.commit().map_err(failed)?;
        let stored = self.store.metas()?;
        if join()?.iter().any(|(k, v)| stored.get(k) != Some(v)) {
            return Err(failed("A joined meta value isn't as it was written"));
        }
        // What says how far each list is pulled reads as the engine reads it.
        object(kept::CURSORS, &stored).map(|_| ())
    }
}

/// What the old app deleted and hasn't sent, held against the records only the native app has.
struct Unsent {
    records: BTreeSet<String>,
    lists: BTreeSet<String>,
    back: TakenBack,
    /// The records of those lists.
    of_lists: Vec<(String, String)>,
}

impl Unsent {
    /// Looks at a record only the native app has: one it changed since the last move stays, and
    /// its list does.
    fn see(&mut self, again: &Again, r: &LocalRecord) -> Result<()> {
        let list = list_of(r);
        let in_list = self.lists.contains(list);
        if !in_list && !self.records.contains(&r.id) {
            return Ok(());
        }
        let changed = !again.untouched(r)?;
        if in_list {
            self.of_lists.push((list.to_owned(), r.id.clone()));
            if changed {
                self.back.lists.insert(list.to_owned());
            }
        } else if changed {
            self.back.records.insert(r.id.clone());
        }
        Ok(())
    }

    fn add_to(self, all: &mut TakenBack) {
        let Self { back, of_lists, .. } = self;
        // (With the list's keys, whose deletion is queued by itself.)
        let of_back = of_lists.into_iter().filter(|(l, _)| back.lists.contains(l));
        all.records.extend(of_back.map(|(_, id)| id));
        all.records.extend(back.records);
        all.lists.extend(back.lists);
    }
}

impl Again {
    /// The old app's deletions that wait to be sent. (One the last move took already isn't joined
    /// anyway.)
    fn unsent(&self) -> Result<Unsent> {
        let old = self.old.try_borrow().map_err(failed)?;
        Ok(Unsent {
            records: queued(&old, kept::PURGES)?,
            lists: queued(&old, kept::SPACE_DELETES)?,
            back: TakenBack::default(),
            of_lists: Vec::new(),
        })
    }

    /// The native app's device binding and the master key it holds, if it opens.
    fn binding(&self, user_id: &str) -> Option<(Zeroizing<Vec<u8>>, &str, &str)> {
        let sealed = self.metas.get("sealedMasterKey")?;
        let copy = self.metas.get(DEVICE_COPY)?;
        let master = account::open_binding(sealed, copy, user_id)?;
        Some((master, sealed, copy))
    }
}

impl SqliteReader {
    /// Every meta value, opened.
    fn metas(&self) -> Result<Metas> {
        let mut query = self
            .db
            .prepare_cached("select key, value from meta")
            .map_err(failed)?;
        let rows = query
            .query_map([], |row| Ok((row.get(0)?, row.get(1)?)))
            .map_err(failed)?;
        rows.map(|row| {
            let (key, value): (String, String) = row.map_err(failed)?;
            let value = self.key.open_string(META, &key, &value).map_err(failed)?;
            Ok((key, value))
        })
        .collect()
    }
}
