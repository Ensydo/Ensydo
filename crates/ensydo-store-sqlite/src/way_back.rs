//! The way back into a store whose storage key the phone has lost (its Keystore key is gone): a
//! small text the shell keeps in the clear beside the sealed key. It says whose the store is, and
//! holds the storage key sealed with the master key, which a log-in or the recovery key brings
//! back. The web app's `localKeyMk` (`local-key.ts`), with the owner beside it.
//!
//! - [`SqliteStore::way_back`]: the text of an open store, when the one kept isn't right any more;
//! - [`WayBack::storage_key`]: the storage key, with the master key;
//! - [`come_back`]: the store put aside, made ready to take its old place.

use ensydo_core::features::sync::random::Stream;
use ensydo_kernel::account::{self, DEVICE_COPY};
use ensydo_kernel::encoding::to_base64;
use ensydo_kernel::keys::{SealedKey, open_key, seal_key, unwrap_recovery_slot};
use ensydo_kernel::local_crypto::LocalKey;
use ensydo_kernel::random::Random;
use ensydo_types::keys::RecoverySlot;
use serde::{Deserialize, Serialize};
use zeroize::Zeroizing;

use crate::{Nonces, Result, SqliteReader, SqliteStore, failed};

/// The meta key of the sealed master key (`ensydo_kernel::account`).
const SEALED_MK: &str = "sealedMasterKey";

/// The meta key of a local profile's recovery slot, once its key was shown
/// (`ensydo_core::features::account::backup`).
const LOCAL_RECOVERY: &str = "localRecovery";

/// Whose a store is.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Owner {
    /// The user's id: a local profile's own random one, or the account's.
    pub user_id: String,
    /// The account's server; empty for a local profile. Not part of what the key is sealed with,
    /// so the shell compares it before a store comes back.
    pub server: String,
    /// A profile on this device only.
    pub local: bool,
}

/// What is kept outside the store.
#[derive(Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct WayBack {
    /// Whose the store is: always said, so that nobody is told there is nothing.
    #[serde(flatten)]
    pub owner: Owner,
    /// The storage key sealed with the master key.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    key: Option<SealedKey>,
    /// A local profile's recovery slot, once its key was shown: before, nobody has the key to it.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    recovery: Option<RecoverySlot>,
}

impl std::fmt::Debug for WayBack {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_struct("WayBack")
            .field("local", &self.owner.local)
            .field("key", &self.key.is_some())
            .field("recovery", &self.recovery.is_some())
            .finish()
    }
}

/// What the storage key is sealed for, as the web app's `localKeyMk`.
fn context(user_id: &str) -> String {
    format!("local:ensydo-{user_id}")
}

impl WayBack {
    /// The kept text read; `None` when it isn't one.
    #[must_use]
    pub fn parse(text: &str) -> Option<Self> {
        serde_json::from_str(text).ok()
    }

    /// Whether a recovery key can open it.
    #[must_use]
    pub fn has_recovery(&self) -> bool {
        self.key.is_some() && self.recovery.is_some()
    }

    /// Whether a master key can open it at all.
    #[must_use]
    pub fn has_key(&self) -> bool {
        self.key.is_some()
    }

    /// The master key, with the recovery key someone typed; `None` when it isn't that one.
    #[must_use]
    pub fn master(&self, typed: &str) -> Option<Zeroizing<Vec<u8>>> {
        unwrap_recovery_slot(self.recovery.as_ref()?, typed).ok()
    }

    /// The storage key as stored (base64); `None` when this master key doesn't open it.
    #[must_use]
    pub fn storage_key(&self, master: &[u8]) -> Option<Zeroizing<String>> {
        let key = open_key(master, self.key.as_ref()?, &context(&self.owner.user_id))?;
        Some(Zeroizing::new(to_base64(&key)))
    }
}

impl SqliteStore {
    /// The way back's text for this open store of `owner`'s, whose storage key is `key` (as
    /// stored); `None` when `kept` still says all of it. Asked at every unlock, as the storage
    /// key, the master key and the recovery key can each change.
    ///
    /// A store that's locked for now keeps what there is of the same owner's; without that, only
    /// the owner is said.
    ///
    /// # Errors
    /// The store can't be read.
    pub fn way_back(&self, key: &str, owner: &Owner, kept: Option<&str>) -> Result<Option<String>> {
        let kept = kept
            .and_then(WayBack::parse)
            .filter(|kept| kept.owner == *owner);
        let now = match self.master(&owner.user_id)? {
            None if kept.is_some() => return Ok(None),
            None => WayBack {
                owner: owner.clone(),
                key: None,
                recovery: None,
            },
            Some(master) => {
                let recovery = if owner.local {
                    self.set_meta_value(LOCAL_RECOVERY)?
                        .and_then(|slot| serde_json::from_str(&slot).ok())
                } else {
                    None
                };
                if let Some(kept) = &kept
                    && kept.recovery == recovery
                    && kept.storage_key(&master).is_some_and(|k| *k == key)
                {
                    return Ok(None);
                }
                let bytes = LocalKey::from_stored(key).map_err(failed)?;
                WayBack {
                    owner: owner.clone(),
                    key: Some(self.seal(&master, bytes.key_bytes(), &context(&owner.user_id))?),
                    recovery,
                }
            }
        };
        serde_json::to_string(&now).map(Some).map_err(failed)
    }

    /// The master key by this device's own copy, if the store is bound to `user_id`.
    fn master(&self, user_id: &str) -> Result<Option<Zeroizing<Vec<u8>>>> {
        let (sealed, copy) = (
            self.set_meta_value(SEALED_MK)?,
            self.set_meta_value(DEVICE_COPY)?.map(Zeroizing::new),
        );
        Ok(sealed
            .zip(copy)
            .and_then(|(sealed, copy)| account::open_binding(&sealed, &copy, user_id)))
    }

    /// A meta value that's set (`''` is how one is dropped).
    fn set_meta_value(&self, key: &str) -> Result<Option<String>> {
        Ok(SqliteReader::get_meta(self, key)?.filter(|v| !v.is_empty()))
    }

    /// `key` sealed with `with`, its nonce from a stream of its own.
    fn seal(&self, with: &[u8], key: &[u8], context: &str) -> Result<SealedKey> {
        let seed = {
            let mut nonces = self
                .nonces
                .try_borrow_mut()
                .map_err(|_| failed("The store's nonces are in use"))?;
            Zeroizing::new(nonces.array::<32>())
        };
        seal_key(&mut Nonces(Stream::new(&seed)), with, key, context).map_err(failed)
    }
}

/// Makes the store at `path`, put aside, ready to take its old place: `key` (its storage key)
/// opens it, `binding` (the sealed master key and its device copy of the log-in that brought it
/// back; `None` for a local profile, which keeps its own) opens `user_id`'s master key, and its
/// journal is folded in, so the one file is all there is to move. False, with nothing changed,
/// when one of them doesn't open, or when the store is bound to somebody else (what was kept
/// beside it spoke for another store).
///
/// # Errors
/// SQLite failed: tried again.
pub fn come_back(
    path: &str,
    key: LocalKey,
    seed: &Zeroizing<[u8; 32]>,
    user_id: &str,
    binding: Option<(&str, &str)>,
) -> Result<bool> {
    let store = SqliteStore::open(path, key, seed)?;
    if let Some((sealed, copy)) = binding {
        if account::open_binding(sealed, copy, user_id).is_none() || !store.opens()? {
            return Ok(false);
        }
        let bound = store.set_meta_value(SEALED_MK)?.is_some()
            && store.set_meta_value(DEVICE_COPY)?.is_some();
        if bound && store.master(user_id)?.is_none() {
            return Ok(false);
        }
        let tx = store.write()?;
        store.set_meta(SEALED_MK, sealed)?;
        store.set_meta(DEVICE_COPY, copy)?;
        tx.commit().map_err(failed)?;
    } else if !store.opens()? || store.master(user_id)?.is_none() {
        return Ok(false);
    }
    let busy: i64 = store
        .db
        .query_row("pragma wal_checkpoint(truncate)", [], |row| row.get(0))
        .map_err(failed)?;
    if busy != 0 {
        return Err(failed("The store's journal is still in use"));
    }
    Ok(true)
}

impl SqliteStore {
    /// Whether its values open with its key: one is enough, as a broken row says nothing about the
    /// key, and a store without any opens too.
    fn opens(&self) -> Result<bool> {
        let mut names = self.db.prepare("select key from meta").map_err(failed)?;
        let names = names
            .query_map([], |row| row.get::<_, String>(0))
            .map_err(failed)?
            .collect::<std::result::Result<Vec<_>, _>>()
            .map_err(failed)?;
        let mut sealed = 0;
        for name in names {
            match SqliteReader::get_meta(self, &name) {
                Ok(_) => return Ok(true),
                Err(_) => sealed += 1,
            }
        }
        Ok(sealed == 0)
    }
}
