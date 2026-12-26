//! The way back into a store whose storage key the phone has lost
//! (`ensydo_store_sqlite::way_back`), for the native shell: it keeps the text in a file of its
//! own and moves the files; keys are sealed, opened and compared here.

use ensydo_kernel::account::open_binding;
use ensydo_kernel::local_crypto::LocalKey;
use ensydo_store_sqlite::way_back as store;
use zeroize::Zeroizing;

use crate::moved_in::{refused, seed_of};
use crate::{SqliteStore, StoreError};

#[uniffi::export]
impl SqliteStore {
    /// What the shell keeps outside this store (unsealed: it holds no key in the clear), so that a
    /// log-in or the recovery key opens it again once `key` (its storage key, as stored) is lost:
    /// the new text, or `None` when `kept` is still right.
    ///
    /// # Errors
    /// The store can't be read.
    #[expect(
        clippy::needless_pass_by_value,
        reason = "UniFFI takes an optional string by value"
    )]
    pub fn way_back(
        &self,
        key: &str,
        user_id: &str,
        server: &str,
        local: bool,
        kept: Option<String>,
    ) -> Result<Option<String>, StoreError> {
        let owner = store::Owner {
            user_id: user_id.to_owned(),
            server: server.to_owned(),
            local,
        };
        self.store
            .lock()
            .map_err(|_| StoreError::Poisoned)?
            .way_back(key, &owner, kept.as_deref())
            .map_err(|e| refused(&e.0))
    }
}

/// Whose store a kept way back leads to, and with what.
#[derive(Debug, Clone, PartialEq, Eq, uniffi::Record)]
pub struct WayBackOwner {
    /// The user's id.
    pub user_id: String,
    /// The account's server; empty for a local profile.
    pub server: String,
    /// A profile on this device only.
    pub local: bool,
    /// What it takes can be had: a log-in for an account; for a local profile its recovery key,
    /// which only one that was shown has.
    pub opens: bool,
}

/// Who a kept way back is about; `None` when the text isn't one.
#[uniffi::export]
#[must_use]
pub fn way_back_owner(text: &str) -> Option<WayBackOwner> {
    let kept = store::WayBack::parse(text)?;
    Some(WayBackOwner {
        opens: if kept.owner.local {
            kept.has_recovery()
        } else {
            kept.has_key()
        },
        user_id: kept.owner.user_id,
        server: kept.owner.server,
        local: kept.owner.local,
    })
}

/// How a store put aside took the key it was given. Its `Debug` names the case, never the key.
#[derive(Clone, PartialEq, Eq, uniffi::Enum)]
pub enum CameBack {
    /// It opens, and is whole in its one file: it can take its old place, with this key.
    Ready {
        /// Its storage key, as stored.
        key: String,
    },
    /// Not its recovery key: it may be typed again.
    Wrong,
    /// This account's master key, or what the file holds, doesn't open it.
    Closed,
}

impl std::fmt::Debug for CameBack {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.write_str(match self {
            Self::Ready { .. } => "Ready",
            Self::Wrong => "Wrong",
            Self::Closed => "Closed",
        })
    }
}

/// Opens a local profile's store put aside at `path` with its recovery key.
///
/// # Errors
/// The store failed: tried again.
#[uniffi::export]
pub fn come_back_with_recovery_key(
    path: &str,
    text: &str,
    typed: String,
    seed: Vec<u8>,
) -> Result<CameBack, StoreError> {
    let typed = Zeroizing::new(typed);
    let Some(kept) =
        store::WayBack::parse(text).filter(|kept| kept.owner.local && kept.has_recovery())
    else {
        return Ok(CameBack::Closed);
    };
    match kept.master(&typed) {
        Some(master) => come_back(path, &kept, &master, None, seed),
        None => Ok(CameBack::Wrong),
    }
}

/// Opens an account's store put aside at `path` after its log-in: `sealed_master_key` and
/// `session_key_copy` are the fresh store's (`FreshStore::Bound`), and the old store gets them.
/// The shell compares the server first: nothing here can.
///
/// # Errors
/// The store failed: tried again.
#[uniffi::export]
pub fn come_back_with_login(
    path: &str,
    text: &str,
    sealed_master_key: &str,
    session_key_copy: &str,
    seed: Vec<u8>,
) -> Result<CameBack, StoreError> {
    let Some(kept) = store::WayBack::parse(text).filter(|kept| !kept.owner.local) else {
        return Ok(CameBack::Closed);
    };
    match open_binding(sealed_master_key, session_key_copy, &kept.owner.user_id) {
        Some(master) => come_back(
            path,
            &kept,
            &master,
            Some((sealed_master_key, session_key_copy)),
            seed,
        ),
        None => Ok(CameBack::Closed),
    }
}

fn come_back(
    path: &str,
    kept: &store::WayBack,
    master: &[u8],
    binding: Option<(&str, &str)>,
    seed: Vec<u8>,
) -> Result<CameBack, StoreError> {
    let Some(key) = kept.storage_key(master) else {
        return Ok(CameBack::Closed);
    };
    let opened = LocalKey::from_stored(&key).map_err(|e| refused(&e.to_string()))?;
    let ready = store::come_back(path, opened, &seed_of(seed)?, &kept.owner.user_id, binding)
        .map_err(|e| refused(&e.0))?;
    Ok(if ready {
        CameBack::Ready {
            key: key.to_string(),
        }
    } else {
        CameBack::Closed
    })
}
