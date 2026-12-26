//! The move from the Capacitor app for the native shell (`ensydo_store_sqlite::moved_in`): the
//! shell reads the old `WebView`'s storage and hands its pages over as they came; which key opens
//! them, opening, sealing and comparing happen here.

use std::sync::Mutex;

use ensydo_kernel::account::open_binding;
use ensydo_kernel::encoding::{from_base64, to_base64};
use ensydo_kernel::keys::{open_passphrase, unwrap_recovery_slot};
use ensydo_kernel::local_crypto::LocalKey;
use ensydo_store_sqlite::moved_in as store;
use ensydo_types::keys::{KeyBlob, RecoverySlot, UnlockSlot};
use serde_json::{Map, Value};
use zeroize::Zeroizing;

use crate::StoreError;

/// The old app's keys, each out of the Keystore already where it was wrapped (`None`: missing,
/// or the Keystore lost what opens it; one that only failed for now is a retry, not `None`).
#[derive(uniffi::Record)]
pub struct OldKeys {
    /// The user's id; the old database is `ensydo-<user id>`.
    pub user_id: String,
    /// Meta `localKey`.
    pub storage_key: Option<String>,
    /// Whether `localKey` was wrapped by the Keystore.
    pub wrapped: bool,
    /// Meta `localKeyMk`.
    pub storage_key_copy: Option<String>,
    /// Meta `sealedMasterKey` (an account's).
    pub sealed_master_key: Option<String>,
    /// Meta `sessionKeyCopy` (an account's).
    pub session_key_copy: Option<String>,
    /// The master key (base64), where it's at hand itself: a local profile's `localKeys`, or
    /// after signing in or typing the recovery key.
    pub master_key: Option<String>,
}

/// Which storage key the old rows open with. Its `Debug` names the choice, never the key.
#[derive(Clone, PartialEq, Eq, uniffi::Enum)]
pub enum OldStorageKey {
    /// This one; the new store keeps it, but one moved after a log-in ([`MoveIn::over`]).
    Use {
        /// As stored (base64), for [`MoveIn::open`] and the device's keys.
        key: String,
        /// The master key says it's the right one: rows that don't open are broken.
        confirmed: bool,
    },
    /// Sign in or type the recovery key first: the master key has to say which is ours.
    NeedsMaster,
    /// The Keystore's key isn't the one the master key's copy holds: move nothing.
    Mismatch,
    /// Nothing opens the rows any more.
    Lost,
    /// There never was one: make one with `new_storage_key`.
    New,
}

impl std::fmt::Debug for OldStorageKey {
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

/// The rules of the web app's `Keyring.keepWith` for the old storage key.
#[uniffi::export]
#[must_use]
#[expect(
    clippy::needless_pass_by_value,
    reason = "UniFFI hands records over by value"
)]
pub fn old_storage_key(keys: OldKeys) -> OldStorageKey {
    let master = keys
        .master_key
        .as_deref()
        .and_then(|k| from_base64(k).ok())
        .map(Zeroizing::new)
        .or_else(|| {
            open_binding(
                keys.sealed_master_key.as_deref()?,
                keys.session_key_copy.as_deref()?,
                &keys.user_id,
            )
        });
    let choice = store::storage_key(store::OldKey {
        stored: keys.storage_key.as_deref(),
        wrapped: keys.wrapped,
        copy: keys.storage_key_copy.as_deref(),
        master: master.as_ref().map(|k| k.as_slice()),
        db: &format!("ensydo-{}", keys.user_id),
    });
    match choice {
        store::KeyChoice::Use { key, confirmed } => OldStorageKey::Use {
            key: key.to_string(),
            confirmed,
        },
        store::KeyChoice::NeedsMaster => OldStorageKey::NeedsMaster,
        store::KeyChoice::Mismatch => OldStorageKey::Mismatch,
        store::KeyChoice::Lost => OldStorageKey::Lost,
        store::KeyChoice::New => OldStorageKey::New,
    }
}

/// What a typed secret made of an old local profile's keys. Its `Debug` names the case, never the key.
#[derive(Clone, PartialEq, Eq, uniffi::Enum)]
pub enum OldMaster {
    /// The master key (base64), for [`OldKeys::master_key`] and [`MoveIn::bind_local`].
    Opened {
        /// As stored.
        key: String,
    },
    /// Not this secret: it may be typed again.
    Wrong,
    /// Nothing is kept there that a typed secret could open.
    Nothing,
}

impl std::fmt::Debug for OldMaster {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.write_str(match self {
            Self::Opened { .. } => "Opened",
            Self::Wrong => "Wrong",
            Self::Nothing => "Nothing",
        })
    }
}

/// A local profile's master key out of its old keys (meta `localKeys`, JSON) with what the person
/// typed: its recovery key, or for a profile from the time of the lock (`blob`) its passphrase or
/// recovery key. As the web app's `loadLocalKeys` and the unlock screen after it.
#[uniffi::export]
#[must_use]
pub fn old_local_master(local_keys: &str, typed: String) -> OldMaster {
    let typed = Zeroizing::new(typed);
    let Ok(kept) = serde_json::from_str::<Map<String, Value>>(local_keys) else {
        return OldMaster::Nothing;
    };
    let slot = |v: Option<&Value>| serde_json::from_value::<RecoverySlot>(v?.clone()).ok();
    let blob = kept
        .get("blob")
        .and_then(|b| serde_json::from_value::<KeyBlob>(b.clone()).ok());
    let recovery = blob
        .as_ref()
        .map(|b| b.recovery.clone())
        .or_else(|| slot(kept.get("recovery")));
    let passphrase = blob.as_ref().and_then(|b| match &b.passphrase {
        UnlockSlot::Passphrase(slot) => Some(slot),
        UnlockSlot::Login(_) => None,
    });
    if recovery.is_none() && passphrase.is_none() {
        return OldMaster::Nothing;
    }
    let opened = recovery
        .and_then(|slot| unwrap_recovery_slot(&slot, &typed).ok())
        .or_else(|| open_passphrase(passphrase?, &typed).ok());
    opened.map_or(OldMaster::Wrong, |k| OldMaster::Opened {
        key: to_base64(&k),
    })
}

/// A store right after its account signed in, before its first sync: the old app's data takes its place.
#[derive(Clone, PartialEq, Eq, uniffi::Enum)]
pub enum FreshStore {
    /// What binds it to this device (the master key in it, sealed), for [`OldKeys`] and [`MoveIn::bind`].
    Bound {
        /// As meta `sealedMasterKey`.
        sealed_master_key: String,
        /// As meta `sessionKeyCopy`.
        session_key_copy: String,
    },
    /// Nobody can open it, or not this user: they have to sign in again.
    Unbound,
    /// It holds records of its own: nothing may take its place.
    InUse,
}

impl std::fmt::Debug for FreshStore {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.write_str(match self {
            Self::Bound { .. } => "Bound",
            Self::Unbound => "Unbound",
            Self::InUse => "InUse",
        })
    }
}

/// What the store at `path` is to `user_id`, who has just signed in. Its journal is folded in.
/// One that `key` doesn't open is [`FreshStore::Unbound`].
///
/// # Errors
/// The store failed: tried again.
#[uniffi::export]
pub fn fresh_store(
    path: &str,
    key: &str,
    seed: Vec<u8>,
    user_id: &str,
) -> Result<FreshStore, StoreError> {
    let key = LocalKey::from_stored(key).map_err(|e| refused(&e.to_string()))?;
    let found = store::signed_in(path, key, &seed_of(seed)?, user_id).map_err(|e| refused(&e.0))?;
    Ok(match found {
        store::SignedIn::Bound { sealed, copy } => FreshStore::Bound {
            sealed_master_key: sealed,
            session_key_copy: copy,
        },
        store::SignedIn::Unbound => FreshStore::Unbound,
        store::SignedIn::InUse => FreshStore::InUse,
    })
}

/// Takes what opens the master key without a password out of the store at `path`; the records stay
/// for the account's next log-in.
///
/// # Errors
/// The key or the store's file isn't usable.
#[uniffi::export]
pub fn unbind_store(path: &str, key: &str, seed: Vec<u8>) -> Result<(), StoreError> {
    let key = LocalKey::from_stored(key).map_err(|e| refused(&e.to_string()))?;
    store::unbind(path, key, &seed_of(seed)?).map_err(|e| refused(&e.0))
}

pub(crate) fn seed_of(seed: Vec<u8>) -> Result<Zeroizing<[u8; 32]>, StoreError> {
    let seed = Zeroizing::new(seed);
    <[u8; 32]>::try_from(seed.as_slice())
        .map(Zeroizing::new)
        .map_err(|_| refused("the seed isn't 32 bytes"))
}

/// How many rows of a page were taken, and how many can't be read.
#[derive(Debug, Clone, Copy, PartialEq, Eq, uniffi::Record)]
pub struct MovedRows {
    /// Written, or the same as the source.
    pub good: u64,
    /// Not readable: left out, and to be told.
    pub unreadable: u64,
}

impl From<store::Counts> for MovedRows {
    fn from(c: store::Counts) -> Self {
        Self {
            good: c.good,
            unreadable: c.unreadable,
        }
    }
}

/// Fresh random seeds (32 bytes each) for the two stores of [`MoveIn::again`].
#[derive(uniffi::Record)]
pub struct JoinSeeds {
    /// For the new store.
    pub joined: Vec<u8>,
    /// For this app's.
    pub native: Vec<u8>,
}

/// Which device binding a second move took ([`MoveIn::bind_again`]).
#[derive(Debug, Clone, Copy, PartialEq, Eq, uniffi::Enum)]
pub enum MovedBinding {
    /// The old app's.
    Old,
    /// This app's: the old one's doesn't open, or there is none.
    Native,
    /// None: they hold different master keys. The password says which is the account's, before
    /// anything is sent.
    Differ,
    /// None opens: the app asks for the password.
    Neither,
}

/// What became of a text being written in the old app ([`MoveIn::draft`]).
#[derive(Debug, Clone, Copy, PartialEq, Eq, uniffi::Enum)]
pub enum MovedDraft {
    /// It's in the new store.
    Taken,
    /// The last move took it already, and what this app made of it since stands.
    Had,
    /// This app has another one in its place, which stays.
    Other,
}

/// A store being filled from the old app's data, beside the live one. Its errors never say what
/// a row holds.
#[derive(uniffi::Object)]
pub struct MoveIn(Mutex<Option<store::MoveIn>>);

impl MoveIn {
    fn with<T>(
        &self,
        f: impl FnOnce(&store::MoveIn) -> Result<T, ensydo_kernel::sync::storage::StorageError>,
    ) -> Result<T, StoreError> {
        let into = self.0.lock().map_err(|_| StoreError::Poisoned)?;
        let into = into.as_ref().ok_or_else(|| refused("already finished"))?;
        f(into).map_err(|e| refused(&e.0))
    }
}

pub(crate) fn refused(reason: &str) -> StoreError {
    StoreError::Open {
        reason: reason.to_owned(),
    }
}

#[uniffi::export]
impl MoveIn {
    /// A new store of `user_id`'s in the file at `path`, which must not hold anything. `key` and
    /// `seed` as `SqliteStore.open`'s.
    ///
    /// # Errors
    /// The key or seed isn't one, or the file can't be used.
    #[uniffi::constructor]
    pub fn open(path: &str, key: &str, seed: Vec<u8>, user_id: &str) -> Result<Self, StoreError> {
        let key = LocalKey::from_stored(key).map_err(|e| refused(&e.to_string()))?;
        let into =
            store::MoveIn::open(path, key, &seed_of(seed)?, user_id).map_err(|e| refused(&e.0))?;
        Ok(Self(Mutex::new(Some(into))))
    }

    /// As [`MoveIn::open`], to take the place of the store its account just signed in to
    /// ([`fresh_store`]) with that one's `key`: the old rows open with `old_key`.
    ///
    /// # Errors
    /// As [`MoveIn::open`]'s.
    #[uniffi::constructor]
    pub fn over(
        path: &str,
        key: &str,
        old_key: &str,
        seed: Vec<u8>,
        user_id: &str,
    ) -> Result<Self, StoreError> {
        let key = LocalKey::from_stored(key).map_err(|e| refused(&e.to_string()))?;
        let old_key = LocalKey::from_stored(old_key).map_err(|e| refused(&e.to_string()))?;
        let into = store::MoveIn::over(path, key, old_key, &seed_of(seed)?, user_id)
            .map_err(|e| refused(&e.0))?;
        Ok(Self(Mutex::new(Some(into))))
    }

    /// As [`MoveIn::open`], for a move after one that was undone: this app's store at `native`, as
    /// it was left, is joined in with that one's `key`; the old rows open with `old_key` if that's
    /// another. It's only read, and nothing else may have it open. The meta values come before the
    /// records. `now` in ms.
    ///
    /// # Errors
    /// As [`MoveIn::open`]'s; the store at `native` doesn't open whole, is somebody else's or of
    /// another format.
    #[uniffi::constructor]
    pub fn again(
        path: &str,
        native: &str,
        key: &str,
        old_key: Option<String>,
        seeds: JoinSeeds,
        user_id: &str,
        now: f64,
    ) -> Result<Self, StoreError> {
        let key = LocalKey::from_stored(key).map_err(|e| refused(&e.to_string()))?;
        let old_key = old_key
            .map(|k| LocalKey::from_stored(&k).map_err(|e| refused(&e.to_string())))
            .transpose()?;
        let seeds = (&seed_of(seeds.joined)?, &seed_of(seeds.native)?);
        let into = store::MoveIn::again(path, native, key, old_key, seeds, user_id, now)
            .map_err(|e| refused(&e.0))?;
        Ok(Self(Mutex::new(Some(into))))
    }

    /// Writes a page of the old `records` (a JSON list, bytes as `{"$b": base64}`), all or none.
    ///
    /// # Errors
    /// It isn't a list, or the store failed.
    pub fn records(&self, page: &str) -> Result<MovedRows, StoreError> {
        self.with(|m| m.records(page)).map(Into::into)
    }

    /// Compares a page of a second read of `records` with what was written.
    ///
    /// # Errors
    /// One is missing or differs.
    pub fn check_records(&self, page: &str) -> Result<MovedRows, StoreError> {
        self.with(|m| m.check_records(page)).map(Into::into)
    }

    /// Writes a page of `records` for a copy of what can be read, compared at once: one the
    /// store doesn't give back as it was is left out, as unreadable.
    ///
    /// # Errors
    /// It isn't a list, or the store failed.
    pub fn copy_records(&self, page: &str) -> Result<MovedRows, StoreError> {
        self.with(|m| m.copy_records(page)).map(Into::into)
    }

    /// Writes a page of the old `meta` values; the old keys among them are left out.
    /// `unreadable` counts only those that hold something still to be done.
    ///
    /// # Errors
    /// As [`MoveIn::records`].
    pub fn meta(&self, page: &str) -> Result<MovedRows, StoreError> {
        self.with(|m| m.meta(page)).map(Into::into)
    }

    /// Takes an account's device binding over, so the app starts unlocked; false when it doesn't
    /// open the master key (nothing is written then).
    ///
    /// # Errors
    /// The store failed.
    pub fn bind(&self, user_id: &str, sealed: &str, copy: &str) -> Result<bool, StoreError> {
        self.with(|m| m.bind(user_id, sealed, copy))
    }

    /// Takes one of the two apps' device bindings over on a second move ([`MoveIn::again`]): the old
    /// one's, which was used last, if both hold the same master key.
    ///
    /// # Errors
    /// The store failed.
    pub fn bind_again(
        &self,
        user_id: &str,
        sealed: &str,
        copy: &str,
    ) -> Result<MovedBinding, StoreError> {
        let binding = self.with(|m| m.bind_again(user_id, sealed, copy))?;
        Ok(match binding {
            store::Binding::Old => MovedBinding::Old,
            store::Binding::Native => MovedBinding::Native,
            store::Binding::Differ => MovedBinding::Differ,
            store::Binding::Neither => MovedBinding::Neither,
        })
    }

    /// Whether a local profile's `master_key` (base64) is the one its records in this app were
    /// made under, or none is known there: with another, nothing may be joined.
    ///
    /// # Errors
    /// It isn't a key, or this isn't a second move.
    pub fn same_master(&self, user_id: &str, master_key: &str) -> Result<bool, StoreError> {
        let master = from_base64(master_key).map_err(|_| refused("not a key"))?;
        let master = Zeroizing::new(master);
        self.with(|m| m.same_master(user_id, &master))
    }

    /// Notes that this move took `content`: something of the old app's, `id` of its `kind`, that
    /// isn't a record or a meta value. A move after an undo knows it again.
    ///
    /// # Errors
    /// The store failed.
    pub fn took(&self, kind: &str, id: &str, content: &str) -> Result<(), StoreError> {
        self.with(|m| m.took(kind, id, content))
    }

    /// Whether the last move took this very `content` already ([`MoveIn::took`]).
    ///
    /// # Errors
    /// The store failed.
    pub fn had_before(&self, kind: &str, id: &str, content: &str) -> Result<bool, StoreError> {
        self.with(|m| m.had_before(kind, id, content))
    }

    /// Takes a text the old app has under the meta value `key` while it's being written.
    ///
    /// # Errors
    /// The store failed.
    pub fn draft(&self, key: &str, text: &str) -> Result<MovedDraft, StoreError> {
        let draft = self.with(|m| m.draft(key, text))?;
        Ok(match draft {
            store::Draft::Taken => MovedDraft::Taken,
            store::Draft::Had => MovedDraft::Had,
            store::Draft::Other => MovedDraft::Other,
        })
    }

    /// How many records of the old app's were left out on a second move, as they were deleted in
    /// this app and nobody has changed them since.
    ///
    /// # Errors
    /// The store is closed.
    pub fn left_out(&self) -> Result<u64, StoreError> {
        self.with(|m| Ok(m.left_out() as u64))
    }

    /// How many versions a second move kept apart, as they couldn't be joined.
    ///
    /// # Errors
    /// The store is closed.
    pub fn kept_apart(&self) -> Result<u64, StoreError> {
        self.with(|m| Ok(m.kept_apart() as u64))
    }

    /// Takes a local profile's master key (base64) over, with its recovery slot (JSON) if its
    /// recovery key is known.
    ///
    /// # Errors
    /// It isn't a key, or the store failed.
    #[expect(
        clippy::needless_pass_by_value,
        reason = "UniFFI takes an optional string by value"
    )]
    pub fn bind_local(
        &self,
        user_id: &str,
        master_key: &str,
        recovery: Option<String>,
    ) -> Result<(), StoreError> {
        let master = from_base64(master_key).map_err(|_| refused("not a key"))?;
        let master = Zeroizing::new(master);
        if master.len() != 32 {
            return Err(refused("not a key"));
        }
        self.with(|m| m.bind_local(user_id, &master, recovery.as_deref()))
    }

    /// A small value of the old app's `localStorage` (`table`) or meta, opened; one from before
    /// they were sealed as it is, `None` when it doesn't open.
    ///
    /// # Errors
    /// The store is closed.
    pub fn open_text(
        &self,
        table: &str,
        id: &str,
        stored: &str,
    ) -> Result<Option<String>, StoreError> {
        self.with(|m| Ok(m.open_text(table, id, stored).map(|t| t.to_string())))
    }

    /// A row of the old drafts, previews or calendars, opened: its JSON, bytes in it as
    /// `{"$u8": base64}`. `None` when it doesn't open.
    ///
    /// # Errors
    /// The store is closed.
    #[expect(
        clippy::needless_pass_by_value,
        reason = "UniFFI hands bytes over by value"
    )]
    pub fn open_json(
        &self,
        table: &str,
        id: &str,
        sealed: Vec<u8>,
    ) -> Result<Option<String>, StoreError> {
        self.with(|m| Ok(m.open_json(table, id, &sealed).map(|t| t.to_string())))
    }

    /// Checks the whole file, folds its journal in and closes it: how many records it holds.
    /// The shell then syncs the file and puts it in place.
    ///
    /// # Errors
    /// The file isn't whole; throw it away and start again.
    pub fn finish(&self) -> Result<u64, StoreError> {
        let into = self.0.lock().map_err(|_| StoreError::Poisoned)?.take();
        into.ok_or_else(|| refused("already finished"))?
            .finish()
            .map_err(|e| refused(&e.0))
    }
}

/// A new task the old app was given and hadn't added, as this app keeps one.
#[derive(Debug, Default, PartialEq, Eq, uniffi::Record)]
pub struct OldDraft {
    /// Its title, as typed.
    pub title: String,
    /// What the title says that isn't to be read as a date or a tag.
    pub ignored: Vec<String>,
    /// Its notes.
    pub body: String,
    /// Whether a line of its checklist is being written.
    pub checklist_mode: bool,
    /// Its checklist, in order.
    pub lines: Vec<OldDraftLine>,
    /// What was picked by hand (JSON); what the title says is read from it again.
    pub picks: String,
    /// The list picked for it.
    pub list: Option<String>,
}

/// A line of an [`OldDraft`]'s checklist.
#[derive(Debug, PartialEq, Eq, uniffi::Record)]
pub struct OldDraftLine {
    /// Its id.
    pub id: String,
    /// Its text.
    pub text: String,
    /// Whether it's ticked off.
    pub done: bool,
}

/// The old app's kept new task (its JSON) as this app keeps one. What doesn't read is left empty.
#[uniffi::export]
#[must_use]
pub fn old_draft(contents: &str) -> OldDraft {
    let c: Map<String, Value> = serde_json::from_str(contents).unwrap_or_default();
    let given = |key: &str| c.get(key).filter(|v| !v.is_null());
    let text = |key: &str| {
        let t = c.get(key).and_then(Value::as_str);
        t.unwrap_or_default().to_owned()
    };
    let flag = |key: &str| c.get(key).and_then(Value::as_bool).unwrap_or(false);

    let mut picks = Map::new();
    // Picked with the date button, not read from the title: then all of them count, the empty ones too.
    if flag("picked") {
        // Called `due` in an older version.
        let start = c.get("start").or_else(|| c.get("due"));
        picks.insert("start".into(), start.cloned().unwrap_or_default());
        picks.insert("someday".into(), flag("someday").into());
        picks.insert("evening".into(), flag("evening").into());
        let repeat = c.get("repeat").cloned().unwrap_or_default();
        picks.insert("repeat".into(), repeat);
        let reminders = c.get("reminders").filter(|v| v.is_array()).cloned();
        let none = || Value::Array(Vec::new());
        picks.insert("reminders".into(), reminders.unwrap_or_else(none));
    }
    for (key, from) in [
        ("deadline", "deadline"),
        ("deadlineReminders", "deadlineReminders"),
        ("duration", "duration"),
        ("tags", "tags"),
        ("assignee", "assignee"),
        ("priority", "pickedPriority"),
    ] {
        let empty = |v: &&Value| v.as_array().is_some_and(Vec::is_empty);
        if let Some(v) = given(from).filter(|v| !empty(v)) {
            picks.insert(key.into(), v.clone());
        }
    }

    let mut lines: Vec<(&str, &String, &Value)> = c
        .get("lines")
        .and_then(Value::as_object)
        .into_iter()
        .flatten()
        .filter(|(_, l)| l.is_object() && l.get("deletedAt").is_none_or(Value::is_null))
        .map(|(id, l)| {
            let order = l.get("order").and_then(Value::as_str);
            (order.unwrap_or_default(), id, l)
        })
        .collect();
    lines.sort_by_key(|(order, id, _)| (*order, *id));

    OldDraft {
        title: text("title"),
        ignored: c
            .get("ignored")
            .and_then(Value::as_array)
            .into_iter()
            .flatten()
            .filter_map(|v| v.as_str().map(str::to_owned))
            .collect(),
        body: text("body"),
        checklist_mode: flag("checklistMode"),
        lines: lines
            .into_iter()
            .map(|(_, id, l)| OldDraftLine {
                id: id.clone(),
                text: l
                    .get("text")
                    .and_then(Value::as_str)
                    .unwrap_or_default()
                    .to_owned(),
                done: l.get("done").is_some_and(|d| !d.is_null()),
            })
            .collect(),
        picks: Value::Object(picks).to_string(),
        list: Some(text("listId")).filter(|l| !l.is_empty()),
    }
}

#[cfg(test)]
mod tests {
    use super::{
        OldDraft, OldKeys, OldMaster, OldStorageKey, old_draft, old_local_master, old_storage_key,
    };
    use ensydo_kernel::encoding::to_base64;
    use ensydo_kernel::keys::{generate_recovery_key, seal_key, wrap_with_recovery_key};
    use ensydo_kernel::random::Random;
    use serde_json::Value;

    struct Xor(u64);
    impl Random for Xor {
        fn fill(&mut self, dest: &mut [u8]) {
            for b in dest {
                self.0 ^= self.0 << 13;
                self.0 ^= self.0 >> 7;
                self.0 ^= self.0 << 17;
                *b = self.0.to_le_bytes()[0];
            }
        }
    }

    /// The Keystore's gone: an account's own binding still opens the copy; without it, the user has to sign in.
    #[test]
    fn the_accounts_binding_opens_the_storage_keys_copy() {
        let mut rng = Xor(3);
        let (session, master, storage) = (rng.array::<32>(), rng.array::<32>(), rng.array::<32>());
        let json = |k: &[u8], v: &[u8], rng: &mut Xor, at: &str| {
            serde_json::to_string(&seal_key(rng, k, v, at).unwrap()).unwrap()
        };
        let sealed = json(&session, &master, &mut rng, "device:u1");
        let copy = json(&master, &storage, &mut rng, "local:ensydo-u1");
        let keys = |session_key_copy, master_key| OldKeys {
            user_id: "u1".into(),
            storage_key: None,
            wrapped: true,
            storage_key_copy: Some(copy.clone()),
            sealed_master_key: Some(sealed.clone()),
            session_key_copy,
            master_key,
        };
        let ours = OldStorageKey::Use {
            key: to_base64(&storage),
            confirmed: true,
        };
        assert_eq!(old_storage_key(keys(Some(to_base64(&session)), None)), ours);
        assert_eq!(
            old_storage_key(keys(None, None)),
            OldStorageKey::NeedsMaster
        );
        assert_eq!(old_storage_key(keys(None, Some(to_base64(&master)))), ours);
    }

    #[test]
    fn a_profiles_recovery_key_opens_its_master_key() {
        let mut rng = Xor(5);
        let master = rng.array::<32>();
        let typed = generate_recovery_key(&mut rng).unwrap();
        let slot = wrap_with_recovery_key(&mut rng, &master, &typed).unwrap();
        let slot = serde_json::to_value(&slot).unwrap();
        let kept =
            serde_json::json!({"masterKey": "ks1:gone", "recovery": slot, "recoveryKnown": true})
                .to_string();
        let ours = OldMaster::Opened {
            key: to_base64(&master),
        };
        assert_eq!(old_local_master(&kept, typed.clone()), ours);
        assert_eq!(old_local_master(&kept, typed.to_lowercase()), ours);
        let other = generate_recovery_key(&mut rng).unwrap();
        assert_eq!(old_local_master(&kept, other), OldMaster::Wrong);
        assert_eq!(old_local_master(&kept, String::new()), OldMaster::Wrong);
        assert_eq!(old_local_master("{}", typed.clone()), OldMaster::Nothing);
        assert_eq!(old_local_master("no", typed), OldMaster::Nothing);
    }

    #[test]
    fn a_given_up_task_comes_as_the_app_keeps_one() {
        let d = old_draft(
            r#"{"title":"Shed tomorrow","ignored":["tomorrow",1],"body":"b","checklistMode":true,"listId":"L",
            "picked":true,"due":{"date":"2027-01-04"},"pickedPriority":2,"tags":[],"duration":30,"assignee":null,
            "lines":{"b":{"text":"First","order":"a1","done":null},"a":{"text":"Second","order":"a2","done":"x"},
            "c":{"text":"Gone","order":"a0","deletedAt":"x"}}}"#,
        );
        assert_eq!((d.title.as_str(), d.body.as_str()), ("Shed tomorrow", "b"));
        assert_eq!(d.ignored, ["tomorrow"]);
        assert!(d.checklist_mode);
        assert_eq!(d.list.as_deref(), Some("L"));
        let lines: Vec<_> = d.lines.iter().map(|l| (l.id.as_str(), l.done)).collect();
        assert_eq!(lines, [("b", false), ("a", true)]);
        let picks: Value = serde_json::from_str(&d.picks).unwrap();
        assert_eq!(
            picks,
            serde_json::json!({"start": {"date": "2027-01-04"}, "someday": false, "evening": false,
                "repeat": null, "reminders": [], "duration": 30, "priority": 2})
        );
    }

    /// Dates the title says are read from it again.
    #[test]
    fn what_wasnt_picked_isnt_a_pick() {
        let d =
            old_draft(r#"{"title":"Call tomorrow","start":{"date":"2026-12-27"},"picked":false}"#);
        assert_eq!(d.picks, "{}");
    }

    #[test]
    fn what_doesnt_read_is_an_empty_draft() {
        for bad in ["", "[]", "not JSON"] {
            let empty = OldDraft {
                picks: "{}".into(),
                ..OldDraft::default()
            };
            assert_eq!(old_draft(bad), empty);
        }
    }
}
