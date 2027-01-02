//! The move from the Capacitor app (`com.ensydo.app` before the native app): its database, read
//! by the shell from the old WebView's `IndexedDB` and handed over as stored, written into a store
//! of this crate's beside the live one, and compared with the source again before the shell puts
//! it in place. The old data is only ever read.
//!
//! - [`storage_key`]: which storage key the old rows are opened with, as the web app's
//!   `Keyring.keepWith` decides (`apps/web/src/lib/local-key.ts`). The new store keeps it, unless
//!   the account had to sign in first ([`signed_in`]): then it's in the key that log-in's store has.
//! - [`MoveIn`]: the rows, in pages: [`MoveIn::records`] and [`MoveIn::meta`] write,
//!   [`MoveIn::check_records`] compares a second read of the source, [`MoveIn::finish`] checks
//!   the file and folds its journal in.
//!
//! - [`MoveIn::again`]: a second move, after the first was undone and the old app was used again:
//!   the native app's store as it was left is joined in (`moved_in/again.rs`).
//!
//! A row is JSON as the page writes it, bytes as `{"$b": base64}`. A row that doesn't open isn't
//! written (a store with one could not be read at all) but counted, so the shell can say so and
//! keep the old copy. Errors and counts never hold content.

mod again;
mod join;
mod metas;

use std::cell::Cell;

use ensydo_core::features::sync::random::Stream;
use ensydo_kernel::account::{self, DEVICE_COPY, Meta, STORE_OWNER};
use ensydo_kernel::js::canonical_json;
use ensydo_kernel::keys::{SealedKey, open_key_labelled};
use ensydo_kernel::local_crypto::{LocalKey, NONCE_BYTES, SealedRow, is_sealed_string};
use ensydo_kernel::merge::Obj;
use ensydo_kernel::random::Random;
use ensydo_kernel::sync::engine::{EngineError, meta as kept};
use ensydo_kernel::sync::storage::{LocalRecord, with_start};
use ensydo_types::payload::has_null_for_empty;
use ensydo_types::protocol::ServerRecord;
use rusqlite::{OptionalExtension, params};
use serde_json::{Map, Value};
use zeroize::Zeroizing;

use self::again::Again;
pub use self::again::{Binding, Draft};
use self::metas::LISTS;
use crate::{META, Nonces, Result, SqliteReader, SqliteStore, failed};

/// The old database's meta values the storage key doesn't seal (`local-key.ts` `PLAIN_META`):
/// its keys and its own bookkeeping. They're taken over by [`storage_key`], [`MoveIn::bind`] and
/// [`MoveIn::bind_local`], never copied as they are.
const NOT_COPIED: [&str; 9] = [
    STORE_OWNER,
    MOVED_OVER,
    "localKey",
    "localKeyMk",
    "atRest",
    "laterTagged",
    "sealedMasterKey",
    "sessionKeyCopy",
    "localKeys",
];

/// The meta values that hold something still to be done, or the only copy of it: one that doesn't
/// open is work lost, so it's counted. The others (positions, the clock, marks) are made again.
const WORK: [&str; 11] = [
    kept::PURGES,
    kept::SPACE_DELETES,
    kept::FORGETS,
    kept::RESCUED,
    kept::MOVE_BASES,
    kept::MOVES_TO_CHECK,
    kept::MADE_TWICE,
    kept::FOLLOWING,
    kept::CUT_MOVES,
    kept::MOVES,
    kept::FILES_TO_CHECK,
];

/// A local profile's recovery slot, as the native app keeps it.
const LOCAL_RECOVERY: &str = "localRecovery";

/// The kind of the notes on texts being written ([`MoveIn::took`]).
const DRAFT: &str = "draft";

/// The old storage key as the shell found it.
#[derive(Clone, Copy)]
pub struct OldKey<'a> {
    /// The key (base64), out of the Keystore where it was wrapped. `None`: there is none, or
    /// the Keystore has lost what opens it.
    pub stored: Option<&'a str>,
    /// The stored value was wrapped by the Keystore (whether or not it opened).
    pub wrapped: bool,
    /// `localKeyMk`: its copy sealed with the master key.
    pub copy: Option<&'a str>,
    /// The master key, if it's at hand.
    pub master: Option<&'a [u8]>,
    /// The old database's name (`ensydo-<user id>`), which the copy is bound to.
    pub db: &'a str,
}

/// What [`storage_key`] decided. Its `Debug` names the choice, never the key.
#[derive(Clone, PartialEq, Eq)]
pub enum KeyChoice {
    /// This one.
    Use {
        /// As stored (base64).
        key: Zeroizing<String>,
        /// The master key's copy holds it: a row that doesn't open with it is broken, never
        /// sealed with another key.
        confirmed: bool,
    },
    /// The master key has to decide first: sign in, or the recovery key.
    NeedsMaster,
    /// The Keystore's key isn't the one the master key's copy holds: nothing is moved.
    Mismatch,
    /// The key is gone and nothing else opens it.
    Lost,
    /// The database never had one (from before rows were sealed): the store gets a new one.
    New,
}

impl std::fmt::Debug for KeyChoice {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.write_str(match self {
            Self::Use { .. } => "Use",
            Self::NeedsMaster => "NeedsMaster",
            Self::Mismatch => "Mismatch",
            Self::Lost => "Lost",
            Self::New => "New",
        })
    }
}

/// The storage key the old rows are opened with. A key the Keystore opened is ours, unless the
/// master key's copy says otherwise. A plain one may have been planted in the files: the copy
/// decides, and while it can't be opened nothing is moved with it.
#[must_use]
pub fn storage_key(old: OldKey<'_>) -> KeyChoice {
    let set = |v: Option<&'_ str>| v.is_some_and(|v| !v.is_empty());
    let has_copy = set(old.copy);
    let copied = old
        .copy
        .filter(|_| has_copy)
        .and_then(|json| serde_json::from_str::<SealedKey>(json).ok())
        .zip(old.master)
        .and_then(|(sealed, master)| {
            open_key_labelled(master, &sealed, &format!("local:{}", old.db))
        })
        .map(|(key, _)| Zeroizing::new(ensydo_kernel::encoding::to_base64(&key)));
    let confirmed = |key| KeyChoice::Use {
        key,
        confirmed: true,
    };
    match (old.stored.filter(|_| set(old.stored)), copied) {
        (Some(stored), Some(copied)) if *stored == **copied => confirmed(copied),
        (Some(_), Some(_)) if old.wrapped => KeyChoice::Mismatch,
        (_, Some(copied)) => confirmed(copied),
        (Some(stored), None) if old.wrapped || !has_copy => KeyChoice::Use {
            key: Zeroizing::new(stored.to_owned()),
            confirmed: false,
        },
        (_, None) if has_copy => KeyChoice::NeedsMaster,
        (_, None) if old.wrapped => KeyChoice::Lost,
        (_, None) => KeyChoice::New,
    }
}

/// In a store moved after a log-in ([`MoveIn::over`]): it may be moved over again, as nobody has
/// used it until the shell says the move is through. Gone with its first normal open
/// ([`SqliteStore::in_use`]).
const MOVED_OVER: &str = "movedOver";

/// What [`signed_in`] found.
#[derive(Clone, PartialEq, Eq)]
pub enum SignedIn {
    /// Just signed in: the sealed master key and its device copy, for the moved store.
    Bound {
        /// As meta `sealedMasterKey`.
        sealed: String,
        /// As meta `sessionKeyCopy`.
        copy: String,
    },
    /// It holds no binding, or not theirs: they have to sign in again.
    Unbound,
    /// It holds records of its own: nothing may take its place.
    InUse,
}

impl std::fmt::Debug for SignedIn {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.write_str(match self {
            Self::Bound { .. } => "Bound",
            Self::Unbound => "Unbound",
            Self::InUse => "InUse",
        })
    }
}

/// The store at `path`, where `user_id` has just signed in and nothing has synced: the moved
/// store takes its place and keeps its key and binding. Its journal is folded in when this returns.
///
/// A store whose values don't open with `key` is nobody's here: [`SignedIn::Unbound`].
///
/// # Errors
/// SQLite failed: that says nothing about the log-in, so it's tried again.
pub fn signed_in(
    path: &str,
    key: LocalKey,
    seed: &Zeroizing<[u8; 32]>,
    user_id: &str,
) -> Result<SignedIn> {
    let store = SqliteStore::open(path, key, seed)?;
    if store.count("records")? != 0 && stored_meta(&store, MOVED_OVER)?.is_none() {
        return Ok(SignedIn::InUse);
    }
    let opened = |name| -> Result<Option<String>> {
        let stored = stored_meta(&store, name)?;
        Ok(stored.and_then(|v| store.key.open_string(META, name, &v).ok()))
    };
    let (sealed, copy) = (opened("sealedMasterKey")?, opened(DEVICE_COPY)?);
    store
        .db
        .query_row("pragma wal_checkpoint(truncate)", [], |_| Ok(()))
        .map_err(failed)?;
    Ok(sealed
        .zip(copy)
        .filter(|(sealed, copy)| account::open_binding(sealed, copy, user_id).is_some())
        .map_or(SignedIn::Unbound, |(sealed, copy)| SignedIn::Bound {
            sealed,
            copy,
        }))
}

/// Takes what opens the master key without a password out of the store at `path`: its account was
/// signed out in the old app after an undo. The records stay, unsent ones too, for its next log-in.
/// Its journal is folded in when this returns.
///
/// # Errors
/// SQLite failed.
pub fn unbind(path: &str, key: LocalKey, seed: &Zeroizing<[u8; 32]>) -> Result<()> {
    let store = SqliteStore::open(path, key, seed)?;
    let tx = store.write()?;
    for name in ["sealedMasterKey", DEVICE_COPY] {
        store.set_meta(name, "")?;
    }
    tx.commit().map_err(failed)?;
    let busy: i64 = store
        .db
        .query_row("pragma wal_checkpoint(truncate)", [], |row| row.get(0))
        .map_err(failed)?;
    if busy != 0 {
        return Err(failed("The store is still in use"));
    }
    Ok(())
}

/// The meta value `name` as it's stored, sealed.
fn stored_meta(store: &SqliteStore, name: &str) -> Result<Option<String>> {
    store
        .db
        .query_row("select value from meta where key = ?", [name], |row| {
            row.get(0)
        })
        .optional()
        .map_err(failed)
}

/// How many rows of a page were taken and how many don't open.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq)]
pub struct Counts {
    /// Written, or the same as the source.
    pub good: u64,
    /// Rows that don't open with the storage key, or aren't records.
    pub unreadable: u64,
}

/// A store being filled from the old app's database, in a file of its own.
pub struct MoveIn {
    store: SqliteStore,
    /// What the old rows open with, where that isn't the store's own key.
    old_key: Option<LocalKey>,
    /// Records written by this run, for [`MoveIn::finish`].
    moved: Cell<u64>,
    /// Records of the second read that were the same, for [`MoveIn::finish`].
    compared: Cell<u64>,
    /// Old records that don't open, left out.
    lost: Cell<u64>,
    /// The native app's store, on a second move.
    again: Option<Again>,
}

impl MoveIn {
    /// A new store at `path`, which must not hold one yet, that belongs to `user_id` from its
    /// first moment, whatever keys come along ([`STORE_OWNER`]). `seed` as [`SqliteStore::open`]'s.
    ///
    /// # Errors
    /// SQLite can't set the file up, or it holds something already.
    pub fn open(
        path: &str,
        key: LocalKey,
        seed: &Zeroizing<[u8; 32]>,
        user_id: &str,
    ) -> Result<Self> {
        let store = SqliteStore::open(path, key, seed)?;
        if store.count("records")? != 0 || store.count("meta")? != 0 {
            return Err(failed("The file to move into isn't empty"));
        }
        // The one write that must survive a power cut, not only a crash.
        store
            .db
            .pragma_update(None, "synchronous", "full")
            .map_err(failed)?;
        store.set_meta(STORE_OWNER, user_id)?;
        Ok(Self {
            store,
            old_key: None,
            moved: Cell::new(0),
            compared: Cell::new(0),
            lost: Cell::new(0),
            again: None,
        })
    }

    /// As [`MoveIn::open`], for a store that takes the place of the one its account just signed in
    /// to ([`signed_in`]) and keeps that one's `key`: the old rows open with `old_key`.
    ///
    /// # Errors
    /// As [`MoveIn::open`]'s.
    pub fn over(
        path: &str,
        key: LocalKey,
        old_key: LocalKey,
        seed: &Zeroizing<[u8; 32]>,
        user_id: &str,
    ) -> Result<Self> {
        let into = Self::open(path, key, seed, user_id)?;
        into.store.set_meta(MOVED_OVER, "1")?;
        Ok(Self {
            old_key: Some(old_key),
            ..into
        })
    }

    /// What the old rows open with.
    fn old_key(&self) -> &LocalKey {
        self.old_key.as_ref().unwrap_or(&self.store.key)
    }

    /// Writes a page of the old `records`, in one transaction, each opened (or, from before rows
    /// were sealed, read) and sealed again.
    ///
    /// # Errors
    /// The page isn't a list, or SQLite failed. None of the page is kept then.
    pub fn records(&self, page: &str) -> Result<Counts> {
        let mut counts = Counts::default();
        let mut written = 0;
        let tx = self.store.write()?;
        for row in rows(page)? {
            let Some((r, taken)) = self.open_and_digest(&row)? else {
                counts.unreadable += 1;
                continue;
            };
            let id = r.id.clone();
            if let Some(r) = self.joined(r, &taken, Read::First)? {
                self.store.put(&r)?;
                written += 1;
            }
            self.store.note_taken(&id, &taken.now)?;
            counts.good += 1;
        }
        tx.commit().map_err(failed)?;
        self.moved.set(self.moved.get() + written);
        self.lost.set(self.lost.get() + counts.unreadable);
        Ok(counts)
    }

    /// Compares a page of a second read of the old `records` with what was written.
    ///
    /// # Errors
    /// A record is missing or differs, the page isn't a list, or SQLite failed.
    pub fn check_records(&self, page: &str) -> Result<Counts> {
        let mut counts = Counts::default();
        let mut same = 0;
        for row in rows(page)? {
            let Some((r, taken)) = self.open_and_digest(&row)? else {
                counts.unreadable += 1;
                continue;
            };
            let id = r.id.clone();
            let r = self.joined(r, &taken, Read::Second)?;
            if SqliteReader::get(&self.store, &id)? != r
                || self.store.taken(&id)? != Some(taken.now)
            {
                return Err(failed("A moved record isn't the old one"));
            }
            same += u64::from(r.is_some());
            counts.good += 1;
        }
        self.compared.set(self.compared.get() + same);
        Ok(counts)
    }

    /// [`MoveIn::records`] and [`MoveIn::check_records`] in one, for a copy of what can be read
    /// (a store of its own that a backup is made from): a record the store doesn't give back as
    /// it was is left out and counted, and the others still come.
    ///
    /// # Errors
    /// The page isn't a list, or `SQLite` can't keep it.
    pub fn copy_records(&self, page: &str) -> Result<Counts> {
        let rows = rows(page)?;
        let records: Vec<_> = rows.iter().filter_map(|row| self.open_old(row)).collect();
        // All at once is far faster: one by one only where that shows a bad one.
        let good = if self.put_same(&records)? {
            records.len()
        } else {
            let mut good = 0;
            for r in &records {
                good += usize::from(self.put_same(std::slice::from_ref(r))?);
            }
            good
        };
        let counts = Counts {
            good: u64::try_from(good).map_err(failed)?,
            unreadable: u64::try_from(rows.len().saturating_sub(good)).map_err(failed)?,
        };
        self.moved.set(self.moved.get() + counts.good);
        self.compared.set(self.compared.get() + counts.good);
        self.lost.set(self.lost.get() + counts.unreadable);
        Ok(counts)
    }

    /// Writes `records` if the store then gives each back as it is; else none of them, and false.
    fn put_same(&self, records: &[LocalRecord]) -> Result<bool> {
        let tx = self.store.write()?;
        for r in records {
            // (One the store refuses is as bad as one it changes.)
            if self.store.put(r).is_err()
                || SqliteReader::get(&self.store, &r.id)
                    .ok()
                    .flatten()
                    .as_ref()
                    != Some(r)
            {
                return Ok(false);
            }
        }
        tx.commit().map_err(failed)?;
        Ok(true)
    }

    /// Writes the old `meta` values (sync positions, the clock, what waits to be done), but not
    /// the keys ([`NOT_COPIED`]). `unreadable` counts only those that hold work ([`WORK`]).
    ///
    /// # Errors
    /// The page isn't a list, or SQLite failed. None of the page is kept then.
    pub fn meta(&self, page: &str) -> Result<Counts> {
        let mut counts = Counts::default();
        let tx = self.store.write()?;
        for row in rows(page)? {
            let key = row.get("key").and_then(Value::as_str);
            if key.is_some_and(|k| NOT_COPIED.contains(&k)) {
                continue;
            }
            let value = key.zip(row.get("value").and_then(Value::as_str));
            let opened = value.and_then(|(key, value)| Some((key, self.open_meta(key, value)?)));
            if let Some((key, value)) = opened {
                self.take_meta(key, value)?;
                counts.good += 1;
            } else if key.is_some_and(|k| WORK.contains(&k)) {
                if self.again.is_some() {
                    // Joined without it, what was still to be done there would be forgotten.
                    return Err(failed("An old meta value that holds work doesn't open"));
                }
                counts.unreadable += 1;
            }
        }
        tx.commit().map_err(failed)?;
        Ok(counts)
    }

    /// Keeps an old meta value: as it is, or on a second move until it's joined
    /// ([`MoveIn::finish`]). The entries of a list are noted as taken, for the next move.
    fn take_meta(&self, key: &str, value: String) -> Result<()> {
        if LISTS.contains(&key) {
            for entry in metas::entries(key, Some(&value)).unwrap_or_default() {
                let (id, taken) = entry_digest(&self.store.key, key, &entry)?;
                self.store.note_taken(&id, &taken)?;
            }
        }
        match &self.again {
            Some(again) => again.take_meta(key, value),
            None => self.store.set_meta(key, &value),
        }
    }

    /// Takes an account's binding over: the sealed master key and its device copy, so the app
    /// starts unlocked. False when they don't open: nothing is written, and the app asks for the
    /// password as the old one did.
    ///
    /// # Errors
    /// SQLite failed.
    pub fn bind(&self, user_id: &str, sealed: &str, copy: &str) -> Result<bool> {
        if account::open_binding(sealed, copy, user_id).is_none() {
            return Ok(false);
        }
        let tx = self.store.write()?;
        self.store.set_meta("sealedMasterKey", sealed)?;
        self.store.set_meta(DEVICE_COPY, copy)?;
        tx.commit().map_err(failed)?;
        Ok(true)
    }

    /// Takes a local profile's master key over (the old `localKeys`): bound to this device as
    /// the native app binds one, and its recovery slot (JSON) once its key is known.
    ///
    /// # Errors
    /// The key can't be sealed, or SQLite failed.
    pub fn bind_local(&self, user_id: &str, master: &[u8], recovery: Option<&str>) -> Result<()> {
        // A stream of its own: the store's is in use while a value is sealed.
        let seed = {
            let mut nonces = self
                .store
                .nonces
                .try_borrow_mut()
                .map_err(|_| failed("The store's nonces are in use"))?;
            Zeroizing::new(nonces.array::<32>())
        };
        let mut rng = Nonces(Stream::new(&seed));
        let tx = self.store.write()?;
        ready(account::bind_local(
            &mut rng,
            &StoreMeta(&self.store),
            user_id,
            master,
        ))?
        .map_err(failed)?;
        if let Some(slot) = recovery {
            match &self.again {
                Some(again) => self.slot_again(again, slot)?,
                None => self.store.set_meta(LOCAL_RECOVERY, slot)?,
            }
            self.took(LOCAL_RECOVERY, "", slot)?;
        }
        tx.commit().map_err(failed)
    }

    /// Notes (as a keyed digest) that this move took `content`: something of the old app's, `id` of
    /// its `kind`, that isn't a record or a meta value. A move after an undo knows it again.
    ///
    /// # Errors
    /// SQLite failed.
    pub fn took(&self, kind: &str, id: &str, content: &str) -> Result<()> {
        let (id, now) = extra_digest(&self.store.key, kind, id, content)?;
        self.store.note_taken(&id, &now)
    }

    /// A small value the old app sealed as text (its `localStorage`: table `localStorage`), opened;
    /// one from before they were sealed as it is, `None` when it doesn't open.
    #[must_use]
    pub fn open_text(&self, table: &str, id: &str, stored: &str) -> Option<Zeroizing<String>> {
        if !is_sealed_string(stored) {
            return Some(Zeroizing::new(stored.to_owned()));
        }
        let opened = self.old_key().open_string(table, id, stored).ok()?;
        Some(Zeroizing::new(opened))
    }

    /// A row of the old database's other tables (`sealed-store.ts`: drafts, previews, calendars),
    /// opened: its JSON, bytes in it as `{"$u8": base64}`.
    #[must_use]
    pub fn open_json(&self, table: &str, id: &str, sealed: &[u8]) -> Option<Zeroizing<String>> {
        let plain = self.old_key().open_bytes(table, id, sealed).ok()?;
        let text = std::str::from_utf8(&plain).ok()?;
        Some(Zeroizing::new(text.to_owned()))
    }

    /// The file whole and sound: as many records as were written and compared, `SQLite`'s own check, and its
    /// journal folded in, so the one file is all there is to put in place. The shell syncs the
    /// file and its folder afterwards. With a record left out, the next sync asks for everything
    /// again: past the old positions the server would never send its copy of it.
    ///
    /// Records without their schema's number are refused: the engine takes them for ones from
    /// before schema 4 and removes them all (`SyncEngine::create`).
    ///
    /// # Errors
    /// One of them isn't so.
    pub fn finish(self) -> Result<u64> {
        if self.again.is_some() {
            self.join_rest()?;
        } else if self.lost.get() > 0 {
            self.start_over()?;
        }
        if self.moved.get() > 0 && SqliteReader::get_meta(&self.store, kept::SCHEMA)?.is_none() {
            return Err(failed("The moved records' schema isn't known"));
        }
        if self.compared.get() != self.moved.get() {
            return Err(failed("Not every moved record was compared"));
        }
        let kept = self.store.count("records")?;
        if kept != self.moved.get() {
            return Err(failed("The moved store doesn't hold every record written"));
        }
        let sound: String = self
            .store
            .db
            .query_row("pragma integrity_check", [], |row| row.get(0))
            .map_err(failed)?;
        if sound != "ok" {
            return Err(failed("The moved store's file is damaged"));
        }
        let busy: i64 = self
            .store
            .db
            .query_row("pragma wal_checkpoint(truncate)", [], |row| row.get(0))
            .map_err(failed)?;
        if busy != 0 {
            return Err(failed("The moved store's journal is still in use"));
        }
        Ok(kept)
    }

    /// Every list pulled from its start. They stay named: only a list with a position is noticed
    /// as gone (`pull.rs`).
    fn start_over(&self) -> Result<()> {
        let stored = SqliteReader::get_meta(&self.store, kept::CURSORS)?;
        let known: Map<String, Value> = stored
            .and_then(|v| serde_json::from_str(&v).ok())
            .unwrap_or_default();
        let from_start: Map<String, Value> =
            known.into_iter().map(|(id, _)| (id, 0.into())).collect();
        let from_start = Value::Object(from_start).to_string();
        self.store.set_meta(kept::CURSORS, &from_start)
    }

    /// An old meta value, opened; one from before they were sealed as it is.
    fn open_meta(&self, key: &str, value: &str) -> Option<String> {
        if is_sealed_string(value) {
            self.old_key().open_string(META, key, value).ok()
        } else {
            Some(value.to_owned())
        }
    }

    /// An old row as a record, read as the store reads its own (`with_start`).
    fn open_old(&self, row: &Value) -> Option<LocalRecord> {
        with_start(self.open_stored(row)?).ok()
    }

    /// An old row as a record, with what the next move knows it by; none if it doesn't open.
    fn open_and_digest(&self, row: &Value) -> Result<Option<(LocalRecord, Digests)>> {
        let Some(stored) = self.open_stored(row) else {
            return Ok(None);
        };
        let before = digest_before(&self.store.key, &stored)?;
        let Ok(r) = with_start(stored) else {
            return Ok(None);
        };
        let now = digest(&self.store.key, &r)?;
        Ok(Some((r, Digests { now, before })))
    }

    /// An old row as a record, just as it's stored.
    fn open_stored(&self, row: &Value) -> Option<LocalRecord> {
        let row = row.as_object()?;
        let r = if row.contains_key("ct") {
            self.old_key().open_record(&sealed_row(row)?).ok()?
        } else {
            plain_row(row)?
        };
        // Nothing the old app sent is looked for here: the texts get joined first.
        Some(LocalRecord {
            sent: Vec::new(),
            ..r
        })
    }
}

/// The digest of `content`, `id` of its `kind` in the old app, and the ID it's kept under, which no
/// record has.
fn extra_digest(key: &LocalKey, kind: &str, id: &str, content: &str) -> Result<(String, [u8; 32])> {
    let id = format!("extra\0{kind}\0{id}");
    let taken = key.seen_digest(&id, content).map_err(failed)?;
    Ok((id, taken))
}

/// Which read of the old records a page is of.
#[derive(Clone, Copy, PartialEq, Eq)]
enum Read {
    /// [`MoveIn::records`]
    First,
    /// [`MoveIn::check_records`]
    Second,
}

/// What `r` holds, as the next move knows it again ([`LocalKey::seen_digest`]): all but its
/// `rev`, which only counts, and a server version that waits to be read.
fn digest(key: &LocalKey, r: &LocalRecord) -> Result<[u8; 32]> {
    let object = |o: &Option<Obj>| o.clone().map_or(Value::Null, Value::Object);
    let held = Value::Array(vec![
        r.space_id.clone().into(),
        r.key_id.clone().into(),
        r.seq.into(),
        r.dirty.into(),
        object(&r.payload),
        object(&r.synced),
    ]);
    key.seen_digest(&r.id, &Zeroizing::new(canonical_json(&held)))
        .map_err(failed)
}

/// What a record's note from the last move is held against.
struct Digests {
    /// [`digest`]: what's noted now.
    now: [u8; 32],
    /// [`digest_before`]
    before: Option<[u8; 32]>,
}

impl Digests {
    /// Whether `noted` is of this very record.
    fn fit(&self, noted: Option<&[u8; 32]>) -> bool {
        noted.is_some_and(|n| *n == self.now || Some(n) == self.before.as_ref())
    }
}

/// The digest of a record just as it's `stored`, where a null in it is read as the field's empty
/// value: moves noted that one before.
fn digest_before(key: &LocalKey, stored: &LocalRecord) -> Result<Option<[u8; 32]>> {
    let mut held = stored.payload.iter().chain(&stored.synced);
    held.any(has_null_for_empty)
        .then(|| digest(key, stored))
        .transpose()
}

/// The digest of an entry of the list value `key`, and the ID it's kept under, which no record has.
fn entry_digest(key: &LocalKey, list: &str, entry: &Value) -> Result<(String, [u8; 32])> {
    let list = format!("meta\0{list}");
    let taken = key
        .seen_digest(&list, &Zeroizing::new(canonical_json(entry)))
        .map_err(failed)?;
    let id = format!("{list}\0{}", ensydo_kernel::encoding::to_base64(&taken));
    Ok((id, taken))
}

impl SqliteStore {
    /// Notes what a move took under `id`.
    fn note_taken(&self, id: &str, digest: &[u8; 32]) -> Result<()> {
        self.db
            .prepare_cached("insert or replace into moved_rows (id, digest) values (?, ?)")
            .and_then(|mut s| s.execute(params![id, digest.as_slice()]))
            .map(|_| ())
            .map_err(failed)
    }

    /// The app opens the store for use: from now on it's never moved over again ([`signed_in`]).
    ///
    /// # Errors
    /// SQLite failed.
    pub fn in_use(&self) -> Result<()> {
        self.db
            .execute("delete from meta where key = ?", [MOVED_OVER])
            .map(|_| ())
            .map_err(failed)
    }

    /// How many rows `table` (a name of ours) holds.
    fn count(&self, table: &'static str) -> Result<u64> {
        self.db
            .query_row(&format!("select count(*) from {table}"), [], |row| {
                row.get(0)
            })
            .map_err(failed)
    }
}

impl SqliteReader {
    /// Every note of what the moves so far took.
    fn each_taken(&self, mut f: impl FnMut(&str, &[u8; 32]) -> Result<()>) -> Result<()> {
        let mut query = self
            .db
            .prepare_cached("select id, digest from moved_rows")
            .map_err(failed)?;
        let mut rows = query.query([]).map_err(failed)?;
        while let Some(row) = rows.next().map_err(failed)? {
            let id: String = row.get(0).map_err(failed)?;
            f(&id, &row.get(1).map_err(failed)?)?;
        }
        Ok(())
    }

    /// What the last move took under `id`; none if it took nothing.
    fn taken(&self, id: &str) -> Result<Option<[u8; 32]>> {
        self.db
            .prepare_cached("select digest from moved_rows where id = ?")
            .and_then(|mut s| s.query_row([id], |row| row.get(0)).optional())
            .map_err(failed)
    }
}

/// The store as the kernel's account flows read and write its meta values.
struct StoreMeta<'a>(&'a SqliteStore);

impl Meta for StoreMeta<'_> {
    async fn get_meta(&self, key: &str) -> std::result::Result<Option<String>, EngineError> {
        Ok(self.0.reads.get_meta(key)?)
    }
    async fn set_meta(&self, key: &str, value: &str) -> std::result::Result<(), EngineError> {
        Ok(self.0.set_meta(key, value)?)
    }
}

/// A future that never waits (the store answers at once), run to its end.
fn ready<F: Future>(f: F) -> Result<F::Output> {
    let mut f = std::pin::pin!(f);
    let mut cx = std::task::Context::from_waker(std::task::Waker::noop());
    match f.as_mut().poll(&mut cx) {
        std::task::Poll::Ready(v) => Ok(v),
        std::task::Poll::Pending => Err(failed("The store didn't answer at once")),
    }
}

fn rows(page: &str) -> Result<Vec<Value>> {
    // The parser's own message may quote the page: never passed on.
    serde_json::from_str(page).map_err(|_| failed("The page isn't a list of rows"))
}

/// `{"$b": base64}`
fn bytes(v: Option<&Value>) -> Option<Vec<u8>> {
    ensydo_kernel::encoding::from_base64(v?.get("$b")?.as_str()?).ok()
}

/// The columns every stored form has: `rev` and `dirty` may be missing in the oldest rows.
struct Columns {
    id: String,
    space_id: String,
    key_id: String,
    seq: u64,
    rev: u64,
    dirty: bool,
}

fn columns(row: &Map<String, Value>) -> Option<Columns> {
    let text = |k: &str| row.get(k).and_then(Value::as_str).map(str::to_owned);
    let num = |k: &str| match row.get(k) {
        None | Some(Value::Null) => Some(0),
        Some(v) => v.as_u64(),
    };
    Some(Columns {
        id: text("id")?,
        space_id: text("spaceId")?,
        key_id: text("keyId")?,
        seq: num("seq")?,
        rev: num("rev")?,
        dirty: match row.get("dirty") {
            None | Some(Value::Null) => false,
            Some(v) => v.as_bool()?,
        },
    })
}

fn sealed_row(row: &Map<String, Value>) -> Option<SealedRow> {
    let c = columns(row)?;
    let n: [u8; NONCE_BYTES] = bytes(row.get("n"))?.try_into().ok()?;
    // The index columns are made anew when the record is written.
    Some(SealedRow {
        id: c.id,
        space_id: c.space_id,
        key_id: c.key_id,
        seq: c.seq,
        rev: c.rev,
        dirty: c.dirty,
        n,
        ct: bytes(row.get("ct"))?,
        ..SealedRow::default()
    })
}

/// `Some(None)` for a missing value or null, `None` for anything but an object.
fn object(v: Option<&Value>) -> Option<Option<Obj>> {
    match v {
        None | Some(Value::Null) => Some(None),
        Some(Value::Object(o)) => Some(Some(o.clone())),
        Some(_) => None,
    }
}

fn plain_row(row: &Map<String, Value>) -> Option<LocalRecord> {
    let c = columns(row)?;
    let pending = match row.get("pending") {
        None | Some(Value::Null) => None,
        Some(p) => Some(pending_of(p)?),
    };
    Some(LocalRecord {
        id: c.id,
        space_id: c.space_id,
        key_id: c.key_id,
        payload: object(row.get("payload"))?,
        seq: c.seq,
        dirty: c.dirty,
        rev: c.rev,
        synced: object(row.get("synced"))?,
        pending,
        sent: Vec::new(),
    })
}

fn pending_of(p: &Value) -> Option<ServerRecord> {
    let text = |k: &str| p.get(k).and_then(Value::as_str).map(str::to_owned);
    Some(ServerRecord {
        space_id: text("space_id")?,
        id: text("id")?,
        key_id: text("key_id")?,
        seq: p.get("seq").and_then(Value::as_u64)?,
        ciphertext: bytes(p.get("ciphertext"))?,
        trashed: match p.get("trashed") {
            None | Some(Value::Null) => None,
            Some(t) => Some(t.as_bool()?),
        },
    })
}
