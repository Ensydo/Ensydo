//! The move from the Capacitor app for the native shell (`ensydo_store_sqlite::moved_in`): the
//! shell reads the old `WebView`'s storage and hands its pages over as they came; which key opens
//! them, opening, sealing and comparing happen here.

use std::sync::Mutex;

use ensydo_kernel::account::open_binding;
use ensydo_kernel::encoding::from_base64;
use ensydo_kernel::local_crypto::LocalKey;
use ensydo_store_sqlite::moved_in as store;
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
    /// This one; the new store keeps it.
    Use {
        /// As stored (base64), for [`MoveIn::open`] and the device's keys.
        key: String,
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
        store::KeyChoice::Use(key) => OldStorageKey::Use {
            key: key.to_string(),
        },
        store::KeyChoice::NeedsMaster => OldStorageKey::NeedsMaster,
        store::KeyChoice::Mismatch => OldStorageKey::Mismatch,
        store::KeyChoice::Lost => OldStorageKey::Lost,
        store::KeyChoice::New => OldStorageKey::New,
    }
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

fn refused(reason: &str) -> StoreError {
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
        let seed = Zeroizing::new(seed);
        let seed = Zeroizing::new(
            <[u8; 32]>::try_from(seed.as_slice())
                .map_err(|_| refused("the seed isn't 32 bytes"))?,
        );
        let into = store::MoveIn::open(path, key, &seed, user_id).map_err(|e| refused(&e.0))?;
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

#[cfg(test)]
mod tests {
    use super::{OldKeys, OldStorageKey, old_storage_key};
    use ensydo_kernel::encoding::to_base64;
    use ensydo_kernel::keys::seal_key;
    use ensydo_kernel::random::Random;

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
        };
        assert_eq!(old_storage_key(keys(Some(to_base64(&session)), None)), ours);
        assert_eq!(
            old_storage_key(keys(None, None)),
            OldStorageKey::NeedsMaster
        );
        assert_eq!(old_storage_key(keys(None, Some(to_base64(&master)))), ours);
    }
}
