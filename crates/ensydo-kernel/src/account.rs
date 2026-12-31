//! Port of the TS core's `account.ts`: the account flows the clients share. The key blob
//! (a password account's keys, set up on first use), the session-bound unlock (the master key
//! sealed on the device with the session's local key, and the device copy of that key), the
//! user's identity and the shares waiting on the server (`receiveShares`: new key versions,
//! profiles, lists joined without asking, invitations).
//!
//! The server calls and the device's meta are the shell's: [`AccountApi`] and [`Meta`], awaited
//! like the engine's storage. Tests: `account.test.ts`, `share-requests.test.ts`,
//! `shares-tag.test.ts` on the shim (`members.test.ts`, with `test-world.ts`, once nesting.ts is
//! ported), and `tests/account.rs` with `fixtures/account.fixture.json` (what TS sealed on the
//! device).

use core::future::{Future, poll_fn};
use core::pin::pin;
use core::task::Poll;

use ensydo_types::keys::{KdfParams, KeyBlob, KeysResponse, RecoverySlot, UnlockSlot};
use ensydo_types::protocol::{SpaceInfo, SpaceKind};
use zeroize::Zeroizing;

use crate::encoding::{from_base64, to_base64};
use crate::keys::{
    KeyError, SealedKey, generate_key, generate_recovery_key, key_blob, login_slot_kdf, old_slot,
    open_key, open_key_labelled, same_kdf, seal_key, unwrap_with_login_key, wrap_with_login_key,
    wrap_with_recovery_key,
};
use crate::members::{
    list_owner, named_in, named_with_key, note_list_owner, set_list_owner, vouch_for_self,
};
use crate::random::Random;
use crate::repo::{Result, type_of};
use crate::share_requests::{ShareRequest, expected_done, expected_invite};
use crate::sharing::{
    KeyStatus, ShareMessage, SharingError, UserInfo, check_key, open_space_key, peek_key,
    set_contact_profile, store_profile_key, store_space_key, trust_contact,
};
use crate::sync::engine::{EngineError, SyncEngine, parse_key_id};
use crate::sync::shell::Shell;
use crate::sync::storage::StorageAdapter;
use crate::sync::transport::Transport;

/// `Pick<StorageAdapter, 'getMeta' | 'setMeta'>`: where the device keeps its binding.
#[expect(
    async_fn_in_trait,
    reason = "the kernel names no executor; the shell's futures stay local"
)]
pub trait Meta {
    /// `getMeta`: `None` for a key never set.
    ///
    /// # Errors
    /// What the storage threw.
    async fn get_meta(&self, key: &str) -> Result<Option<String>>;
    /// `setMeta`
    ///
    /// # Errors
    /// What the storage threw.
    async fn set_meta(&self, key: &str, value: &str) -> Result<()>;
}

/// `IncomingShare` (protocol.ts): a share waiting on the server for the user.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct IncomingShare {
    /// The share's ID.
    pub id: String,
    /// The list (or profile) it's for.
    pub space_id: String,
    /// What it brings.
    pub kind: ShareKind,
    /// Who sent it, with the keys the server gives for them.
    pub from: UserInfo,
    /// The sealed share message.
    pub sealed: String,
    /// `role: 'viewer'`: an invitation to read only (6p0xZrPZ).
    pub viewer: bool,
}

/// `IncomingShare['kind']`.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum ShareKind {
    /// `'invite'`: an invitation to a list.
    Invite,
    /// `'key'`: a new key version of a list the user is in.
    Key,
    /// `'profile'`: someone's profile.
    Profile,
    /// Any other kind (a newer server's): handled as TS's branches meet it, as an invitation
    /// that never counts as `kind === 'invite'`.
    Other,
}

/// `SharesResponse` (GET /api/shares): the shares, and from a server without user discovery the
/// share requests waiting for the user (none from a client without `getSharesAndRequests`).
#[derive(Debug, Clone, PartialEq, Eq, Default)]
pub struct SharesResponse {
    /// The shares.
    pub shares: Vec<IncomingShare>,
    /// The share requests.
    pub requests: Vec<ShareRequest>,
}

/// `AccountApi`: the server calls the account flows need (each client implements them on its
/// API client). What a call throws fails the flow with it ([`EngineError`]).
#[expect(
    async_fn_in_trait,
    reason = "the kernel names no executor; the shell's futures stay local"
)]
pub trait AccountApi {
    /// `getKeys`: the key blob, `None` if the account has none yet.
    ///
    /// # Errors
    /// What the call threw.
    async fn get_keys(&self) -> Result<Option<KeysResponse>>;
    /// `putKeys`: `rev` 0 creates the blob, otherwise it must match the stored one. `None` if it
    /// changed meanwhile, else the new rev.
    ///
    /// # Errors
    /// What the call threw.
    async fn put_keys(&self, blob: &KeyBlob, rev: u64) -> Result<Option<u64>>;
    /// `getSessionKey`: the session's local key (base64), `None` if the session has none.
    ///
    /// # Errors
    /// What the call threw (offline, say).
    async fn get_session_key(&self) -> Result<Option<String>>;
    /// `putSessionKey`
    ///
    /// # Errors
    /// What the call threw.
    async fn put_session_key(&self, key: &str) -> Result<()>;
    /// `putIdentity({ publicKey, kemPublicKey })`
    ///
    /// # Errors
    /// What the call threw.
    async fn put_identity(&self, public_key: &str, kem_public_key: &str) -> Result<()>;
    /// `getSharesAndRequests`, or `getShares` (no requests) on a client without it.
    ///
    /// # Errors
    /// What the call threw.
    async fn get_shares(&self) -> Result<SharesResponse>;
    /// `acceptShare`: false when the share is gone (taken on another device, or withdrawn).
    ///
    /// # Errors
    /// What the call threw.
    async fn accept_share(&self, id: &str) -> Result<bool>;
    /// `declineShare`
    ///
    /// # Errors
    /// What the call threw.
    async fn decline_share(&self, id: &str) -> Result<()>;
    /// `console.warn`: what the flows tell developers (never content or keys).
    fn warn(&self, message: &str);
}

/// What an account flow fails with besides the engine's and the API's errors.
#[derive(Debug, Clone, PartialEq, thiserror::Error)]
pub enum AccountError {
    /// The engine's, a key derivation's, or what the API or the storage threw.
    #[error(transparent)]
    Engine(#[from] EngineError),
    /// `NotPasswordAccountError`: the blob unlocks with a separate passphrase.
    #[error("This account unlocks with a separate passphrase")]
    NotPasswordAccount,
    /// `KeysConflictError`: the key blob was set up elsewhere while this device saved its own.
    #[error("The keys were set up elsewhere meanwhile")]
    KeysConflict,
    /// `ShareGoneError`: the invitation was withdrawn (or answered on another device) meanwhile.
    #[error("accept: 404")]
    ShareGone,
    /// `KeyConflictError`: this device holds another key for the list (see `takeInvitation`).
    #[error("This device holds another key for this list")]
    KeyConflict,
    /// The sender's key isn't the one this user knows for them, and not one they were shown with
    /// the warning (`acceptGroupInvitation`).
    #[error("Their key changed since last time")]
    KeyChanged,
    /// `sharing.ts`' errors (`NoKemKeyError`, `BadShareError`).
    #[error(transparent)]
    Sharing(SharingError),
}

impl From<KeyError> for AccountError {
    fn from(err: KeyError) -> Self {
        Self::Engine(err.into())
    }
}

impl From<SharingError> for AccountError {
    fn from(err: SharingError) -> Self {
        match err {
            SharingError::Engine(err) => Self::Engine(err),
            other => Self::Sharing(other),
        }
    }
}

/// [`AccountError`]'s result.
pub type AccountResult<T> = core::result::Result<T, AccountError>;

// Key blob

/// `NewKeys`: a new master key with its passphrase (or login password) slot and a recovery key.
pub struct NewKeys {
    /// The master key.
    pub master_key: Zeroizing<Vec<u8>>,
    /// Its passphrase or login slot.
    pub slot: UnlockSlot,
    /// The recovery key ("ABCD-EFGH-…").
    pub recovery_key: Zeroizing<String>,
}

/// `newAccountKeys(wrap)`: a new master key, its slot from `wrap`, and a recovery key.
///
/// # Errors
/// What `wrap` fails with, or the recovery key's encoding's.
pub async fn new_account_keys<E: From<KeyError>>(
    rng: &mut impl Random,
    wrap: impl AsyncFnOnce(&[u8]) -> core::result::Result<UnlockSlot, E>,
) -> core::result::Result<NewKeys, E> {
    let master_key = Zeroizing::new(generate_key(rng).to_vec());
    let slot = wrap(master_key.as_slice()).await?;
    let recovery_key = Zeroizing::new(generate_recovery_key(rng)?);
    Ok(NewKeys {
        master_key,
        slot,
        recovery_key,
    })
}

/// `saveNewKeys(api, keys)`: creates the key blob on the server (rev 0). `None` if the account
/// got keys elsewhere meanwhile.
///
/// # Errors
/// The API's, or a malformed recovery key's.
pub async fn save_new_keys(
    rng: &mut impl Random,
    api: &impl AccountApi,
    keys: &NewKeys,
) -> Result<Option<KeysResponse>> {
    let recovery = wrap_with_recovery_key(rng, &keys.master_key, &keys.recovery_key)?;
    save_key_blob(api, keys.slot.clone(), recovery).await
}

/// `saveKeyBlob(api, slot, recovery)`: creates the key blob on the server (rev 0) from slots
/// made already (a local profile's master key keeps its recovery slot). `None` if the account got
/// keys elsewhere meanwhile.
///
/// # Errors
/// The API's.
pub async fn save_key_blob(
    api: &impl AccountApi,
    slot: UnlockSlot,
    recovery: RecoverySlot,
) -> Result<Option<KeysResponse>> {
    let blob = key_blob(slot, recovery);
    let rev = api.put_keys(&blob, 0).await?;
    Ok(rev.map(|rev| KeysResponse { blob, rev }))
}

/// `replacePassphraseSlot(api, current, slot)`: `None` if the blob changed meanwhile.
///
/// # Errors
/// The API's.
pub async fn replace_passphrase_slot(
    api: &impl AccountApi,
    current: &KeysResponse,
    slot: UnlockSlot,
) -> Result<Option<KeysResponse>> {
    let blob = KeyBlob {
        passphrase: slot,
        ..current.blob.clone()
    };
    let rev = api.put_keys(&blob, current.rev).await?;
    Ok(rev.map(|rev| KeysResponse { blob, rev }))
}

/// `replaceRecoverySlot(api, current, slot)`: a new recovery key's slot. `None` if the blob
/// changed meanwhile.
///
/// # Errors
/// The API's.
pub async fn replace_recovery_slot(
    api: &impl AccountApi,
    current: &KeysResponse,
    slot: RecoverySlot,
) -> Result<Option<KeysResponse>> {
    let blob = KeyBlob {
        recovery: slot,
        ..current.blob.clone()
    };
    let rev = api.put_keys(&blob, current.rev).await?;
    Ok(rev.map(|rev| KeysResponse { blob, rev }))
}

/// What `openPasswordKeys` reads of `LoginKeys` (legacy-labels.ts): the wrap key, its
/// parameters, and the wrap key from todo's labels, if derived.
pub struct LoginWrapKeys<'a> {
    /// `wrapKey`
    pub wrap_key: &'a [u8],
    /// `kdf`
    pub kdf: &'a KdfParams,
    /// `old?.wrapKey`
    pub old_wrap_key: Option<&'a [u8]>,
}

/// `openPasswordKeys`' answer: the master key, and the new recovery key when the keys were set
/// up now.
pub struct OpenedKeys {
    /// The master key.
    pub master_key: Zeroizing<Vec<u8>>,
    /// The recovery key of keys set up now.
    pub recovery_key: Option<Zeroizing<String>>,
}

/// `openPasswordKeys(api, keys)`: opens a password account's master key with the login
/// password's keys, or sets the account's keys up on first use. A login slot sealed with todo's
/// labels is sealed again with Ensydo's (best effort: a failure is only warned of).
///
/// # Errors
/// [`AccountError::NotPasswordAccount`], `WrongPassphraseError` (the engine's
/// [`KeyError::WrongPassphrase`]), [`AccountError::KeysConflict`], the API's.
pub async fn open_password_keys(
    rng: &mut impl Random,
    api: &impl AccountApi,
    keys: &LoginWrapKeys<'_>,
) -> AccountResult<OpenedKeys> {
    if let Some(existing) = api.get_keys().await? {
        let UnlockSlot::Login(slot) = &existing.blob.passphrase else {
            return Err(AccountError::NotPasswordAccount);
        };
        if !same_kdf(&login_slot_kdf(slot), keys.kdf) {
            return Err(KeyError::WrongPassphrase.into());
        }
        let master_key = unwrap_with_login_key(&existing.blob, keys.wrap_key, keys.old_wrap_key)?;
        if old_slot(slot.labels) {
            // A failed re-wrap throws, as TS awaits it before the `.catch`; only the save is warned of.
            let slot = wrap_with_login_key(rng, &master_key, keys.wrap_key, keys.kdf)?;
            if let Err(err) = replace_passphrase_slot(api, &existing, UnlockSlot::Login(slot)).await
            {
                api.warn(&format!("sealing the login slot anew failed: {err}"));
            }
        }
        return Ok(OpenedKeys {
            master_key,
            recovery_key: None,
        });
    }
    let master_key = Zeroizing::new(generate_key(rng).to_vec());
    let slot = wrap_with_login_key(rng, &master_key, keys.wrap_key, keys.kdf)?;
    let recovery_key = Zeroizing::new(generate_recovery_key(rng)?);
    let fresh = NewKeys {
        master_key,
        slot: UnlockSlot::Login(slot),
        recovery_key,
    };
    if save_new_keys(rng, api, &fresh).await?.is_none() {
        return Err(AccountError::KeysConflict);
    }
    Ok(OpenedKeys {
        master_key: fresh.master_key,
        recovery_key: Some(fresh.recovery_key),
    })
}

// Session-bound unlock (docs/crypto.md): the master key is kept on the device sealed with a
// random local key, and the local key is kept on the server with the session. The device also
// keeps a copy of the local key (the device copy), so it starts unlocked without asking the
// server, offline too.

/// The meta key of the sealed master key (JSON of a [`SealedKey`]).
const SEALED_MK: &str = "sealedMasterKey";

/// `DEVICE_COPY`: the meta key of the device copy of the session's local key (base64).
pub const DEVICE_COPY: &str = "sessionKeyCopy";

/// The meta key of whose store this is (a user id), kept beside the binding by a store that was
/// filled from another app's: it holds without any key, so nobody else's sign-in takes it over.
pub const STORE_OWNER: &str = "storeOwner";

/// `deviceContext(userId)`
fn device_context(user_id: &str) -> String {
    format!("device:{user_id}")
}

/// A meta value that's set: TS's truthy string (`''` is how a binding is dropped).
fn set_value(v: Option<String>) -> Option<String> {
    v.filter(|v| !v.is_empty())
}

/// `bindDevice(storage, api, userId, masterKey)`: binds the unlocked master key to this device
/// and session (needs the network). The server first: if storing it locally fails, the next
/// start simply asks for the passphrase.
///
/// # Errors
/// The API's or the storage's.
pub async fn bind_device(
    rng: &mut impl Random,
    storage: &impl Meta,
    api: &impl AccountApi,
    user_id: &str,
    master_key: &[u8],
) -> Result<()> {
    let local = generate_key(rng);
    let sealed = seal_key(rng, local.as_slice(), master_key, &device_context(user_id))?;
    let key = Zeroizing::new(to_base64(local.as_slice()));
    api.put_session_key(&key).await?;
    // The old copy first: cut short, none is left beside a key it doesn't open.
    storage.set_meta(DEVICE_COPY, "").await?;
    storage
        .set_meta(SEALED_MK, &serde_json::to_string(&sealed)?)
        .await?;
    storage.set_meta(DEVICE_COPY, &key).await
}

/// Local mode without an account: keeps the master key on this device alone, as [`bind_device`]
/// does but with no server to hold the local key. [`unlock_on_device`] opens it.
///
/// # Errors
/// The storage's.
pub async fn bind_local(
    rng: &mut impl Random,
    storage: &impl Meta,
    user_id: &str,
    master_key: &[u8],
) -> Result<()> {
    let local = generate_key(rng);
    let sealed = seal_key(rng, local.as_slice(), master_key, &device_context(user_id))?;
    let key = Zeroizing::new(to_base64(local.as_slice()));
    // The copy first: a sealed key without it would look like a device bound to a session.
    storage.set_meta(DEVICE_COPY, &key).await?;
    storage
        .set_meta(SEALED_MK, &serde_json::to_string(&sealed)?)
        .await
}

/// `isBound(storage)`
///
/// # Errors
/// The storage's.
pub async fn is_bound(storage: &impl Meta) -> Result<bool> {
    Ok(set_value(storage.get_meta(SEALED_MK).await?).is_some())
}

/// Whether this device's store was ever bound: it is, or its binding was dropped since
/// ([`unbind_device`] leaves the keys there, empty).
///
/// # Errors
/// The storage's.
pub async fn was_bound(storage: &impl Meta) -> Result<bool> {
    Ok(storage.get_meta(SEALED_MK).await?.is_some())
}

/// `unlockFromSession(storage, api, userId, sessionKey?)`: the master key, if this device is
/// bound to the current session; `None` if it isn't (or no longer is), and then the binding is
/// dropped. `session_key`: the session's key if it was asked for already (else the API is asked).
///
/// # Errors
/// The API's (network failures propagate: the caller starts locked and retries) or the storage's.
pub async fn unlock_from_session(
    rng: &mut impl Random,
    storage: &impl Meta,
    api: &impl AccountApi,
    user_id: &str,
    session_key: Option<impl Future<Output = Result<Option<String>>>>,
) -> Result<Option<Zeroizing<Vec<u8>>>> {
    let Some(raw) = set_value(storage.get_meta(SEALED_MK).await?) else {
        return Ok(None);
    };
    let local = match session_key {
        Some(asked) => asked.await?,
        None => api.get_session_key().await?,
    };
    let local = set_value(local).map(Zeroizing::new);
    let mk = match &local {
        Some(local) => open_sealed(rng, storage, &raw, local, user_id).await,
        None => None,
    };
    match (&mk, local) {
        (Some(_), Some(local)) => {
            if storage.get_meta(DEVICE_COPY).await?.as_deref() != Some(local.as_str()) {
                storage.set_meta(DEVICE_COPY, &local).await?;
            }
        }
        _ => {
            storage.set_meta(SEALED_MK, "").await?;
            storage.set_meta(DEVICE_COPY, "").await?;
        }
    }
    Ok(mk)
}

/// `unlockOnDevice(storage, userId)`: the master key from what the device keeps, without the
/// server. `None` if it has no copy, or the copy doesn't open the sealed key. Both are read at
/// once (in the Android app each is a Keystore call, ZZTLDSVA).
///
/// # Errors
/// The storage's.
pub async fn unlock_on_device(
    rng: &mut impl Random,
    storage: &impl Meta,
    user_id: &str,
) -> Result<Option<Zeroizing<Vec<u8>>>> {
    let (raw, local) = both(storage.get_meta(SEALED_MK), storage.get_meta(DEVICE_COPY)).await;
    let (Some(raw), Some(local)) = (set_value(raw?), set_value(local?)) else {
        return Ok(None);
    };
    let local = Zeroizing::new(local);
    Ok(open_sealed(rng, storage, &raw, &local, user_id).await)
}

/// The master key from a device's binding as another store keeps it (`sealed`: the JSON of its
/// `sealedMasterKey`, `copy`: its `sessionKeyCopy`), one sealed with todo's label included.
/// Nothing is written. `None` when the copy doesn't open it. For the move from the Capacitor app
/// (`ensydo-store-sqlite` `moved_in`), whose storage key is checked before there is a store.
#[must_use]
pub fn open_binding(sealed: &str, copy: &str, user_id: &str) -> Option<Zeroizing<Vec<u8>>> {
    let key = Zeroizing::new(from_base64(copy).ok()?);
    let sealed: SealedKey = serde_json::from_str(sealed).ok()?;
    open_key_labelled(&key, &sealed, &device_context(user_id)).map(|(key, _)| key)
}

/// `unbindDevice(storage)`: forgets this device's binding; the next unlock asks.
///
/// # Errors
/// The storage's.
pub async fn unbind_device(storage: &impl Meta) -> Result<()> {
    storage.set_meta(SEALED_MK, "").await?;
    storage.set_meta(DEVICE_COPY, "").await
}

/// `openSealed`: opens the sealed master key; one sealed with todo's label is sealed anew (kept
/// only once the new one opens). Whatever fails (a bad copy, a bad seal, the storage) is `None`,
/// or the key opened before the failure, as TS's `catch`.
async fn open_sealed(
    rng: &mut impl Random,
    storage: &impl Meta,
    raw: &str,
    local: &str,
    user_id: &str,
) -> Option<Zeroizing<Vec<u8>>> {
    let key = Zeroizing::new(from_base64(local).ok()?);
    let sealed: SealedKey = serde_json::from_str(raw).ok()?;
    let context = device_context(user_id);
    let (opened, old) = open_key_labelled(&key, &sealed, &context)?;
    if old && let Ok(again) = seal_key(rng, &key, &opened, &context) {
        let opens = open_key(&key, &again, &context).is_some();
        if opens && let Ok(json) = serde_json::to_string(&again) {
            // A failure leaves the old one, which still opens.
            let _ = storage.set_meta(SEALED_MK, &json).await;
        }
    }
    Some(opened)
}

/// Both futures to the end, polled together (`Promise.all`): the second starts before the first
/// is done.
async fn both<A: Future, B: Future>(a: A, b: B) -> (A::Output, B::Output) {
    let mut a = pin!(a);
    let mut b = pin!(b);
    let (mut ra, mut rb) = (None, None);
    poll_fn(move |cx| {
        if ra.is_none()
            && let Poll::Ready(v) = a.as_mut().poll(cx)
        {
            ra = Some(v);
        }
        if rb.is_none()
            && let Poll::Ready(v) = b.as_mut().poll(cx)
        {
            rb = Some(v);
        }
        match (ra.take(), rb.take()) {
            (Some(x), Some(y)) => Poll::Ready((x, y)),
            (x, y) => {
                (ra, rb) = (x, y);
                Poll::Pending
            }
        }
    })
    .await
}

// Identity and shares

/// `registerIdentity(api, engine)`: registers the user's public keys, X25519 and post-quantum
/// (derived from the master key, so always the same).
///
/// # Errors
/// The engine's (locked) or the API's.
pub async fn register_identity<St: StorageAdapter, T: Transport, Sh: Shell>(
    api: &impl AccountApi,
    engine: &SyncEngine<St, T, Sh>,
) -> Result<()> {
    let public_key = engine.identity()?.public_key;
    let kem_public_key = engine.kem_identity()?.public_key;
    api.put_identity(&public_key, &kem_public_key).await
}

/// `Invitation`: an invitation to a list, with what the user needs to answer it.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Invitation {
    /// Its position in the shares [`AccountApi::get_shares`] gave (`{ ...share }` in TS).
    pub index: usize,
    /// The share.
    pub share: IncomingShare,
    /// The list's name, if the message opened and named it.
    pub name: Option<String>,
    /// To a list made for one routine (`List.forRoutine`): `name` is the routine's.
    pub routine: bool,
    /// The sender's keys against what the user's devices knew.
    pub key_status: KeyStatus,
}

/// `heldKey`: the key record this device holds for a space's version, if any.
async fn held_key<St: StorageAdapter, T: Transport, Sh: Shell>(
    engine: &SyncEngine<St, T, Sh>,
    space_id: &str,
    version: u64,
) -> Result<Option<String>> {
    let id = engine.key_record_id(space_id, version).await?;
    Ok(engine
        .personal_record(&id)
        .await?
        .and_then(|r| r.payload)
        .filter(|p| type_of(p) == "key")
        .and_then(|p| p.get("key").and_then(|k| k.as_str()).map(str::to_owned)))
}

/// `heldVersions`: how many list key records this device holds for a space (profile keys aside).
async fn held_versions<St: StorageAdapter, T: Transport, Sh: Shell>(
    engine: &SyncEngine<St, T, Sh>,
    space_id: &str,
) -> Result<usize> {
    let records = engine.storage.by_space(engine.personal_space()).await?;
    Ok(records
        .iter()
        .filter_map(|r| r.payload.as_ref())
        .filter(|p| {
            type_of(p) == "key"
                && p.get("spaceId").and_then(|s| s.as_str()) == Some(space_id)
                && p.get("from").and_then(|s| s.as_str()) != Some("profile")
        })
        .count())
}

/// `inSpace`: whether this device is in a space, as of its last sync.
async fn in_space<St: StorageAdapter, T: Transport, Sh: Shell>(
    engine: &SyncEngine<St, T, Sh>,
    space_id: &str,
) -> Result<bool> {
    Ok(engine.spaces().await?.iter().any(|s| s.id == space_id))
}

/// `keysDisagree`: whether joining would write under a key the invitation doesn't confirm (a
/// profile share's key held for it, another key for a version it names, held versions none of
/// which it names, or a version 1 held with a gap up to the oldest it names).
async fn keys_disagree<St: StorageAdapter, T: Transport, Sh: Shell>(
    engine: &SyncEngine<St, T, Sh>,
    message: &ShareMessage,
) -> Result<bool> {
    let space_id = message.space_id.as_str();
    if engine.profile_sourced(space_id).await? {
        return Ok(true);
    }
    let named: Vec<(u64, &str)> = message
        .keys
        .iter()
        .map(|(v, k)| (*v, k.as_str()))
        .chain([(message.version, message.key.as_str())])
        .collect();
    let mut confirmed = false;
    for &(version, key) in &named {
        let held = held_key(engine, space_id, version)
            .await?
            .map(Zeroizing::new);
        match held {
            Some(held) if held.as_str() != key => return Ok(true),
            Some(_) => confirmed = true,
            None => {}
        }
    }
    // Keys kept from having been in the list: a real invitation names one of them.
    if !confirmed && held_versions(engine, space_id).await? > 0 {
        return Ok(true);
    }
    // A version 1 kept from before, with a gap up to the oldest the invitation names, would have
    // this device write under that old key.
    let oldest = named.iter().map(|(v, _)| *v).min().unwrap_or(1);
    if named.iter().any(|(v, _)| *v == 1) || held_key(engine, space_id, 1).await?.is_none() {
        return Ok(false);
    }
    for v in 2..oldest {
        if held_key(engine, space_id, v).await?.is_none() {
            return Ok(true);
        }
    }
    Ok(false)
}

/// A string member of a share message.
fn message_str<'m>(message: &'m ShareMessage, name: &str) -> Option<&'m str> {
    message.json.get(name).and_then(|v| v.as_str())
}

/// Whom the message names as `owner` or `next` (`{ id, publicKey }`), as [`UserInfo`] without an
/// email.
fn message_person(message: &ShareMessage, name: &str) -> Option<UserInfo> {
    let person = message.json.get(name)?.as_object()?;
    let text = |k: &str| person.get(k).and_then(|v| v.as_str()).map(str::to_owned);
    Some(UserInfo {
        id: text("id")?,
        email: None,
        public_key: text("publicKey")?,
        kem_public_key: None,
    })
}

/// `joinList(api, engine, share, verified)`: saves a shared list's keys, remembers the sender's
/// key and the list's owner, tells the server to add us, and notes us in the list itself.
///
/// # Errors
/// [`AccountError::ShareGone`], [`AccountError::KeyConflict`], `takeInvitation`'s, the API's.
pub async fn join_list<St: StorageAdapter, T: Transport, Sh: Shell>(
    api: &impl AccountApi,
    engine: &SyncEngine<St, T, Sh>,
    share: &IncomingShare,
    verified: bool,
) -> AccountResult<ShareMessage> {
    let message = take_invitation(engine, share, verified).await?;
    // The list's records must be here before the server counts us as a member.
    engine.sync().await?;
    if !api.accept_share(&share.id).await? {
        return Err(AccountError::ShareGone);
    }
    // A viewer can't write in the list (6p0xZrPZ): their inviter's record names them.
    if !share.viewer {
        vouch_for_self(engine, &message.space_id).await?;
    }
    Ok(message)
}

/// `takeInvitation(engine, share, verified)`: what joining a list takes on this device before
/// the server makes the user a member: the invitation's keys, the sender as a contact, the owner
/// it names.
///
/// # Errors
/// [`AccountError::KeyConflict`] (already in it, or another key held), `openSpaceKey`'s, the
/// engine's.
pub async fn take_invitation<St: StorageAdapter, T: Transport, Sh: Shell>(
    engine: &SyncEngine<St, T, Sh>,
    share: &IncomingShare,
    verified: bool,
) -> AccountResult<ShareMessage> {
    let message = open_space_key(
        engine,
        &share.space_id,
        &share.sealed,
        &share.from.public_key,
    )
    .await?;
    // Already in it: an invitation can only bring keys someone made up, or an owner from before.
    if in_space(engine, &message.space_id).await? || keys_disagree(engine, &message).await? {
        return Err(AccountError::KeyConflict);
    }
    store_space_key(
        engine,
        &message.space_id,
        message.version,
        &message.key,
        &message.keys,
    )
    .await?;
    // The key known already keeps its mark: security codes compared stay compared.
    let known = check_key(engine, &share.from).await?;
    let keep = known.status == KeyStatus::Known && known.verified;
    trust_contact(engine, &share.from, verified || keep).await?;
    if let Some(owner) = message_person(&message, "owner") {
        pin_key(engine, &owner).await?;
        // Whom the owner is handing the list to (noykaVGa): their keys count too, as for the
        // members the owner told.
        let next = message_person(&message, "next")
            .filter(|n| n.id != owner.id && n.id != engine.personal_space());
        if let Some(next) = &next {
            pin_key(engine, next).await?;
        }
        let next = next.as_ref().map(|n| n.id.as_str());
        // An owner kept from having been in the list stays (the invitation may be an old one
        // replayed); the one it names is only whom the list may be going to (takeOwner).
        match list_owner(engine, &message.space_id).await? {
            None => {
                // An editor's word for the version isn't the owner's.
                let seen = if share.from.id == owner.id {
                    message.version
                } else {
                    0
                };
                // This user themselves: from someone all the same, as below.
                if owner.id == engine.personal_space() {
                    note_list_owner(engine, &message.space_id, "", None, None, None, 0).await?;
                }
                note_list_owner(engine, &message.space_id, &owner.id, next, None, None, seen)
                    .await?;
            }
            // Someone else than the one who sends it as the owner: both of them count, the sender
            // too should the handover fail (`ListOwner::giver`). The one kept may be whom it's
            // going to.
            Some(kept) if kept.user != owner.id => {
                let (next, giver) = match next.filter(|n| *n != kept.user) {
                    Some(next) => (next, Some(owner.id.as_str())),
                    None => (owner.id.as_str(), None),
                };
                note_list_owner(
                    engine,
                    &message.space_id,
                    &kept.user,
                    Some(next),
                    None,
                    giver,
                    0,
                )
                .await?;
            }
            Some(kept) => {
                if next.is_some() && message.version >= kept.seen {
                    set_list_owner(engine, &message.space_id, &kept.user, next, None).await?;
                }
            }
        }
    } else if list_owner(engine, &message.space_id).await?.is_none() {
        // It names none: noted all the same that the list came from someone, so it doesn't pass for
        // one made here should this user become its owner (`ListOwners::with_personal`).
        note_list_owner(engine, &message.space_id, "", None, None, None, 0).await?;
    }
    Ok(message)
}

/// `pinKey`: remembers the key of a list's owner that someone who knows it named, if this user
/// knew none for them; a different one stays (warns).
async fn pin_key<St: StorageAdapter, T: Transport, Sh: Shell>(
    engine: &SyncEngine<St, T, Sh>,
    user: &UserInfo,
) -> core::result::Result<(), SharingError> {
    if user.id == engine.personal_space() {
        return Ok(());
    }
    // Only looked at: a contact from before the identity reset waits for the key the server has.
    if peek_key(engine, user).await?.status == KeyStatus::New {
        trust_contact(engine, user, false).await?;
    }
    Ok(())
}

/// `fromListOwner`: whether a new key version for a list comes from the one this user takes for
/// its owner (or the one the owner is handing it to, or who hands it over), from the key this
/// user knows for them.
async fn from_list_owner<St: StorageAdapter, T: Transport, Sh: Shell>(
    engine: &SyncEngine<St, T, Sh>,
    share: &IncomingShare,
) -> core::result::Result<bool, SharingError> {
    let Some(owner) = list_owner(engine, &share.space_id).await? else {
        return Ok(false);
    };
    let from = share.from.id.as_str();
    let known = async || -> core::result::Result<bool, SharingError> {
        Ok(check_key(engine, &share.from).await?.status == KeyStatus::Known)
    };
    if owner.prior.as_deref() == Some(from)
        && from != engine.personal_space()
        && named_in(engine, &share.space_id, from).await?
    {
        return known().await;
    }
    if owner.user == engine.personal_space() {
        return Ok(false);
    }
    if from != owner.user
        && Some(from) != owner.next.as_deref()
        && Some(from) != owner.giver.as_deref()
    {
        return Ok(false);
    }
    // Whom it was going to and who hands it over, only while the list itself still names them.
    if from != owner.user && !named_in(engine, &share.space_id, from).await? {
        return Ok(false);
    }
    known().await
}

/// `mayBeProfile`: whether a profile share's space may be someone's profile: not this user's
/// personal space, nor a space they know as anything else (A57iWmtk, tD53bfvE).
async fn may_be_profile<St: StorageAdapter, T: Transport, Sh: Shell>(
    engine: &SyncEngine<St, T, Sh>,
    spaces: &[SpaceInfo],
    shares: &[IncomingShare],
    space_id: &str,
) -> Result<bool> {
    if space_id == engine.personal_space() {
        return Ok(false);
    }
    // The server's word that a space is a profile isn't enough: what this user's own records say
    // of it counts too.
    if spaces
        .iter()
        .any(|s| s.id == space_id && s.kind != SpaceKind::Profile)
    {
        return Ok(false);
    }
    if shares
        .iter()
        .any(|x| x.kind != ShareKind::Profile && x.space_id == space_id)
    {
        return Ok(false);
    }
    if list_owner(engine, space_id).await?.is_some() {
        return Ok(false);
    }
    let stored = engine.storage.get(space_id).await?;
    if stored
        .and_then(|r| r.payload)
        .is_some_and(|p| type_of(&p) == "list")
    {
        return Ok(false);
    }
    // A profile's key never rotates: a second version is a list's.
    if held_key(engine, space_id, 2).await?.is_some() {
        return Ok(false);
    }
    // A list key held for it: a list's, unless it's a profile key stored the old way.
    Ok(held_key(engine, space_id, 1).await?.is_none() || engine.profile_sourced(space_id).await?)
}

/// `profileKeyFits`: a profile's key may be stored when it's version 1 and none is stored apart
/// for it, or the same one.
async fn profile_key_fits<St: StorageAdapter, T: Transport, Sh: Shell>(
    engine: &SyncEngine<St, T, Sh>,
    message: &ShareMessage,
) -> Result<bool> {
    if message.version != 1 {
        return Ok(false);
    }
    Ok(match engine.profile_key(&message.space_id).await? {
        None => true,
        Some(held) => *Zeroizing::new(to_base64(held.as_slice())) == message.key,
    })
}

/// `sharesListWith`: whether this user shares a list with someone, as their own devices know it
/// (a list they're in names them or has them for its owner, or they invite this user now).
async fn shares_list_with<St: StorageAdapter, T: Transport, Sh: Shell>(
    engine: &SyncEngine<St, T, Sh>,
    spaces: &[SpaceInfo],
    shares: &[IncomingShare],
    user_id: &str,
) -> Result<bool> {
    if shares
        .iter()
        .any(|x| x.kind == ShareKind::Invite && x.from.id == user_id)
    {
        return Ok(true);
    }
    for s in spaces.iter().filter(|s| s.kind == SpaceKind::List) {
        if named_in(engine, &s.id, user_id).await? {
            return Ok(true);
        }
        if list_owner(engine, &s.id)
            .await?
            .is_some_and(|o| o.user == user_id)
        {
            return Ok(true);
        }
    }
    Ok(false)
}

/// `namedInAny`: whether one of these lists this user is in names the share's sender with their
/// key now.
async fn named_in_any<St: StorageAdapter, T: Transport, Sh: Shell>(
    engine: &SyncEngine<St, T, Sh>,
    spaces: &[SpaceInfo],
    lists: &[Option<String>],
    share: &IncomingShare,
) -> Result<bool> {
    for id in lists.iter().flatten() {
        if spaces
            .iter()
            .any(|s| &s.id == id && s.kind == SpaceKind::List)
            && named_with_key(engine, id, &share.from.id, &share.from.public_key).await?
        {
            return Ok(true);
        }
    }
    Ok(false)
}

/// `takeOwner`: after a new key version from the owner, who owns the list now and whom it's
/// being handed to. What the message says counts only if it isn't older than the newest version
/// this device held before it (`held`: up to the first one it misses) and the newest that came
/// from the owner on any of the user's devices (`ListOwner::seen`).
async fn take_owner<St: StorageAdapter, T: Transport, Sh: Shell>(
    engine: &SyncEngine<St, T, Sh>,
    share: &IncomingShare,
    message: &ShareMessage,
    held: u64,
) -> core::result::Result<(), SharingError> {
    let Some(owner) = list_owner(engine, &share.space_id).await? else {
        return Ok(());
    };
    let from = share.from.id.as_str();
    let held = held.max(owner.seen);
    let (mut user, mut next, mut prior) = (owner.user, owner.next, owner.prior);
    let mut giver = owner.giver;
    if prior.as_deref() == Some(from) && from != user {
        if message.version < held {
            return Ok(());
        }
        (user, next, prior) = (from.to_owned(), None, None);
        giver = None;
    } else if next.as_deref() == Some(from) {
        user = from.to_owned();
        next = None;
        giver = None;
    } else if giver.as_deref() == Some(from) {
        // Still the owner; whether the handover goes on, their message says (below).
        user = from.to_owned();
        giver = None;
    }
    if message.version >= held {
        match message_person(message, "owner") {
            Some(o) if o.id != from => {
                next = Some(o.id.clone());
                pin_key(engine, &o).await?;
            }
            None if from == user => (next, giver) = (None, None),
            _ => {}
        }
    }
    let seen = if user == from { message.version } else { 0 };
    note_list_owner(
        engine,
        &share.space_id,
        &user,
        next.as_deref(),
        Some(prior.as_deref()),
        giver.as_deref(),
        seen,
    )
    .await?;
    Ok(())
}

/// `SharesSeen`: the shares as last fetched (`receiveChangedShares`): the pull's tag and spaces
/// then, and when (ms).
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct SharesSeen {
    /// The tag and the spaces' IDs.
    pub key: String,
    /// When, in ms.
    pub at: i64,
}

impl SharesSeen {
    /// These shares, by that tag and those spaces.
    fn key_of(tag: &str, spaces: &[String]) -> String {
        format!("{tag}|{}", spaces.join(","))
    }

    /// Whether nothing waited, as the pull's empty tag says: no share, no request, and nothing of a
    /// group either.
    #[must_use]
    pub fn nothing(&self) -> bool {
        self.key.starts_with('|')
    }
}

/// `SHARES_RECHECK_MS`: shares are fetched again after this long even with the tag unchanged.
pub const SHARES_RECHECK_MS: i64 = 60 * 60 * 1000;

/// `receiveShares`' options.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Default)]
pub struct ReceiveOptions<'a> {
    /// `profiles`: store the profiles of people the user shares a list with.
    pub profiles: bool,
    /// `joinFrom`: an agent's owner, whose invitations are joined without asking.
    pub join_from: Option<&'a str>,
    /// `currentTime()`: the host's clock in ms, which `expectedInvite` judges a note's age by
    /// (not the engine's `clock`).
    pub now: i64,
}

/// `ReceivedShares`: what `receiveShares` did and left for the user.
#[derive(Debug, Clone, PartialEq, Eq, Default)]
pub struct ReceivedShares {
    /// Keys were stored (the next sync brings the lists' new versions).
    pub got_keys: bool,
    /// Lists joined without asking.
    pub joined: u32,
    /// Invitations waiting for the user's answer.
    pub invitations: Vec<Invitation>,
    /// Share requests (servers without user discovery).
    pub requests: Vec<ShareRequest>,
}

/// `receiveChangedShares(api, engine, options, seen, now)`: `receiveShares` only when the last
/// pull says the shares changed since `seen`, or the user's spaces did, or the recheck is due;
/// never when there are none. The first is `None` when skipped; the second goes with the next
/// call.
///
/// # Errors
/// `receiveShares`'.
pub async fn receive_changed_shares<St: StorageAdapter, T: Transport, Sh: Shell>(
    api: &impl AccountApi,
    engine: &SyncEngine<St, T, Sh>,
    options: ReceiveOptions<'_>,
    seen: Option<SharesSeen>,
    now: i64,
) -> AccountResult<(Option<ReceivedShares>, Option<SharesSeen>)> {
    let tag = engine.shares_tag().await?;
    let key = match &tag {
        None => None,
        Some(tag) => {
            let mut ids: Vec<String> = engine.spaces().await?.into_iter().map(|s| s.id).collect();
            crate::sorted::sort_shared(&mut ids, |a, b| crate::js::cmp_utf16(a, b));
            Some(SharesSeen::key_of(tag, &ids))
        }
    };
    if let (Some(key), Some(seen)) = (&key, &seen)
        && seen.key == *key
        && now.saturating_sub(seen.at) < SHARES_RECHECK_MS
    {
        return Ok((None, Some(seen.clone())));
    }
    let received = if tag.as_deref() == Some("") {
        ReceivedShares::default()
    } else {
        receive_shares(api, engine, options).await?
    };
    let settled = !received.got_keys && received.joined == 0;
    let seen = key
        .filter(|_| settled)
        .map(|key| SharesSeen { key, at: now });
    Ok((Some(received), seen))
}

/// Whether a failed key or profile share can never be used: `WrongSenderError` or
/// `BadShareError` (it's declined, else it would stop the rest on every sync).
fn unusable(err: &AccountError) -> bool {
    matches!(
        err,
        AccountError::Engine(EngineError::Key(KeyError::WrongSender))
            | AccountError::Sharing(SharingError::BadShare(_))
    )
}

/// What [`take_key_share`] made of a list's new key version.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) enum KeyShare {
    /// Not from the one this user takes for the list's owner: it stays on the server (it might be
    /// the owner's after a handover this user's devices weren't told of).
    Left,
    /// Its key is stored, and what it says of the owner noted. To accept on the server.
    Taken,
    /// It can never be used. To decline.
    Unusable,
}

/// A new key version of a list this user is in (a `kind: 'key'` share), stored if it comes from
/// the list's owner. The only way in for one: [`receive_shares`] and the key changes of
/// `nesting.rs` both take it here.
pub(crate) async fn take_key_share<St: StorageAdapter, T: Transport, Sh: Shell>(
    engine: &SyncEngine<St, T, Sh>,
    share: &IncomingShare,
) -> core::result::Result<KeyShare, SharingError> {
    // Only with the key this user knows for them.
    if !from_list_owner(engine, share).await? {
        return Ok(KeyShare::Left);
    }
    let taken = async {
        let message = open_space_key(
            engine,
            &share.space_id,
            &share.sealed,
            &share.from.public_key,
        )
        .await?;
        let held = engine
            .current_key_id(&share.space_id)
            .await?
            .and_then(|id| parse_key_id(&id))
            .map_or(0, |(_, v)| v);
        store_space_key(
            engine,
            &message.space_id,
            message.version,
            &message.key,
            &message.keys,
        )
        .await?;
        take_owner(engine, share, &message, held).await
    };
    match taken.await {
        Ok(()) => Ok(KeyShare::Taken),
        Err(
            SharingError::BadShare(_)
            | SharingError::Engine(EngineError::Key(KeyError::WrongSender)),
        ) => Ok(KeyShare::Unusable),
        Err(err) => Err(err),
    }
}

/// `receiveShares(api, engine, { profiles, joinFrom })`: after a sync, stores new key versions
/// from the owner of a list the user is in, and profiles of people they share a list with (when
/// the sender's key is the one known, or first seen now); joins lists inside a shared list the
/// user is in when that list names the sender with their key (and the invitations of `joinFrom`,
/// and those the user said yes to by a share request); returns the other invitations.
///
/// # Errors
/// The engine's and the API's (an unusable key or profile share is declined instead).
pub async fn receive_shares<St: StorageAdapter, T: Transport, Sh: Shell>(
    api: &impl AccountApi,
    engine: &SyncEngine<St, T, Sh>,
    options: ReceiveOptions<'_>,
) -> AccountResult<ReceivedShares> {
    let spaces = engine.spaces().await?;
    let SharesResponse { shares, requests } = api.get_shares().await?;
    let mut out = ReceivedShares {
        requests,
        ..ReceivedShares::default()
    };
    let mut keys = Vec::new();
    for (index, share) in shares.iter().enumerate() {
        let status = check_key(engine, &share.from).await?.status;
        if matches!(share.kind, ShareKind::Key | ShareKind::Profile) {
            let profile = share.kind == ShareKind::Profile;
            let wanted = if profile {
                options.profiles
            } else {
                spaces.iter().any(|s| s.id == share.space_id)
            };
            if !wanted || status == KeyStatus::Changed {
                continue;
            }
            if !profile {
                match take_key_share(engine, share).await? {
                    KeyShare::Left => {}
                    KeyShare::Unusable => api.decline_share(&share.id).await?,
                    KeyShare::Taken => {
                        keys.push(&share.id);
                        out.got_keys = true;
                    }
                }
                continue;
            }
            if !(may_be_profile(engine, &spaces, &shares, &share.space_id).await?
                && shares_list_with(engine, &spaces, &shares, &share.from.id).await?)
            {
                continue;
            }
            let taken = async || -> AccountResult<bool> {
                let message = open_space_key(
                    engine,
                    &share.space_id,
                    &share.sealed,
                    &share.from.public_key,
                )
                .await?;
                // Left on the server, like a profile from someone this user shares no list with.
                if !profile_key_fits(engine, &message).await? {
                    return Ok(false);
                }
                store_profile_key(engine, &message.space_id, &message.key).await?;
                if status == KeyStatus::New {
                    trust_contact(engine, &share.from, false).await?;
                }
                set_contact_profile(engine, &share.from.id, &share.space_id).await?;
                // Gone: another device of this user took it first, with the same key stored there.
                api.accept_share(&share.id).await?;
                Ok(true)
            };
            match taken().await {
                Ok(true) => out.got_keys = true,
                Ok(false) => {}
                Err(err) if unusable(&err) => api.decline_share(&share.id).await?,
                Err(err) => return Err(err),
            }
            continue;
        }
        let opened = open_space_key(
            engine,
            &share.space_id,
            &share.sealed,
            &share.from.public_key,
        )
        .await
        .ok();
        // Shown with a warning when it didn't open; accepting it will fail.
        let name = opened
            .as_ref()
            .and_then(|m| message_str(m, "name"))
            .map(str::to_owned);
        let routine = opened
            .as_ref()
            .and_then(|m| m.json.get("routine"))
            .and_then(serde_json::Value::as_bool)
            .unwrap_or(false);
        let parent = opened
            .as_ref()
            .and_then(|m| message_str(m, "parent"))
            .map(str::to_owned);
        let holds: Vec<Option<String>> = opened
            .as_ref()
            .and_then(|m| m.json.get("holds"))
            .and_then(serde_json::Value::as_array)
            .map(|h| {
                h.iter()
                    .map(|v| v.as_str().map(str::to_owned))
                    .collect::<Vec<_>>()
            })
            .unwrap_or_default();
        drop(opened);
        // Inside a list that's itself waiting for an answer: it comes along once that's accepted.
        if let Some(parent) = &parent
            && shares
                .iter()
                .any(|x| x.kind == ShareKind::Invite && &x.space_id == parent)
        {
            continue;
        }
        // For a list this user is in: made up or replayed, never offered (joinList refuses it).
        if spaces.iter().any(|s| s.id == share.space_id) {
            continue;
        }
        let from_owner = options.join_from == Some(share.from.id.as_str());
        // The user accepted this person's request for this list, from this key.
        let expected = expected_invite(engine, share, options.now).await?;
        let mut lists = holds;
        lists.push(parent);
        if status == KeyStatus::Known
            && (from_owner || expected || named_in_any(engine, &spaces, &lists, share).await?)
        {
            let joined = async || -> AccountResult<()> {
                join_list(api, engine, share, false).await?;
                if expected {
                    expected_done(engine, &share.space_id, &share.from.id).await?;
                }
                Ok(())
            };
            // Asked like any other invitation when it fails.
            if joined().await.is_ok() {
                out.got_keys = true;
                out.joined += 1;
                continue;
            }
        }
        out.invitations.push(Invitation {
            index,
            share: share.clone(),
            name,
            routine,
            key_status: status,
        });
    }
    if !keys.is_empty() {
        // The keys first onto the server: gone from there with this device, or not seen by this
        // user's other devices, they'd be lost (2UISYvKQ).
        engine.sync().await?;
        for id in keys {
            // Gone: another device of this user took it first, with the same key stored there.
            api.accept_share(id).await?;
        }
    }
    Ok(out)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn nothing_waited_only_with_an_empty_tag() {
        let seen = |tag: &str, spaces: &[&str]| SharesSeen {
            key: SharesSeen::key_of(
                tag,
                &spaces.iter().map(|s| (*s).to_owned()).collect::<Vec<_>>(),
            ),
            at: 0,
        };
        assert!(seen("", &["a", "b"]).nothing());
        assert!(seen("", &[]).nothing());
        assert!(!seen("0f3a", &["a", "b"]).nothing());
        assert!(!seen("0f3a", &[]).nothing());
    }

    #[test]
    fn device_context_names_the_user() {
        assert_eq!(device_context("u1"), "device:u1");
    }

    #[test]
    fn set_values_are_the_truthy_ones() {
        assert_eq!(set_value(Some(String::new())), None);
        assert_eq!(set_value(None), None);
        assert_eq!(set_value(Some("x".into())), Some("x".into()));
    }

    #[test]
    fn both_runs_two_futures() {
        let out = block_on(both(async { 1 }, async { "two" }));
        assert_eq!(out, (1, "two"));
    }

    /// A tiny executor for futures that never wait.
    fn block_on<F: Future>(f: F) -> F::Output {
        let mut f = pin!(f);
        let mut cx = core::task::Context::from_waker(core::task::Waker::noop());
        loop {
            if let Poll::Ready(v) = f.as_mut().poll(&mut cx) {
                return v;
            }
        }
    }
}
