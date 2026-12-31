//! `account.ts` on `ensydo-kernel`'s `account`. The TS `AccountApi` and the meta storage are the
//! kernel's [`AccountApi`] and [`Meta`] here: [`JsApi`] and [`JsMeta`] call them and await their
//! Promises, and what they throw reaches the caller as the same JS value (kept in the engine's
//! [`Thrown`], or in one of the call's own without an engine). The invitations `receiveShares`
//! returns are the API's own share objects, spread with what the user needs to answer them.

use std::cell::RefCell;
use std::rc::Rc;

use ensydo_kernel::account::{
    self, AccountApi, AccountError, IncomingShare, LoginWrapKeys, Meta, NewKeys, ReceiveOptions,
    ReceivedShares, ShareKind, SharesResponse, SharesSeen,
};
use ensydo_kernel::nesting::LinkRole;
use ensydo_kernel::repo::Result as KResult;
use ensydo_kernel::share_requests::ShareRequest;
use ensydo_kernel::sharing::{KeyStatus, SharingError};
use ensydo_kernel::sync::engine::EngineError;
use ensydo_types::keys::{KdfParams, KeyBlob, KeysResponse, RecoverySlot, UnlockSlot};
use ensydo_types::protocol::SpaceRole;
use wasm_bindgen::prelude::*;
use zeroize::Zeroizing;

use super::nesting::{role_in, role_name};
use super::sharing::user_in;
use super::sync::{Engine, SyncEngineJs, Thrown, engine_error, thrown_of};
use crate::convert::{
    bytes, call, error, error_with, from_js, get, items, json_out, object, opt_bytes, promise,
    resolve, to_js,
};
use crate::host::{self, HostRandom};

/// A JS object's method called and awaited; what it throws is kept in `thrown`.
async fn ask(thrown: &Thrown, obj: &JsValue, name: &str, args: &[&JsValue]) -> KResult<JsValue> {
    let answer = match call(obj, name, args) {
        Ok(p) => resolve(p).await,
        Err(e) => Err(e),
    };
    answer.map_err(|e| kept(thrown, e))
}

/// A JS value as the kernel's error, kept to be thrown again.
fn kept(thrown: &Thrown, e: JsValue) -> EngineError {
    EngineError::Other(thrown.keep(e))
}

/// `null` or `undefined`.
fn nullish(v: &JsValue) -> bool {
    v.is_null() || v.is_undefined()
}

/// The TS meta storage (`Pick<StorageAdapter, 'getMeta' | 'setMeta'>`), as the kernel's.
pub struct JsMeta {
    obj: JsValue,
    thrown: Rc<Thrown>,
}

impl Meta for JsMeta {
    async fn get_meta(&self, key: &str) -> KResult<Option<String>> {
        let v = ask(&self.thrown, &self.obj, "getMeta", &[&key.into()]).await?;
        Ok((!nullish(&v)).then(|| v.as_string().unwrap_or_default()))
    }

    async fn set_meta(&self, key: &str, value: &str) -> KResult<()> {
        ask(
            &self.thrown,
            &self.obj,
            "setMeta",
            &[&key.into(), &value.into()],
        )
        .await
        .map(drop)
    }
}

/// The TS `AccountApi` (and `ShareRequestApi`, `AgentsApi`), as the kernel's. Keeps the share
/// objects and the requests it last gave, for what `receiveShares` returns.
pub struct JsApi {
    obj: JsValue,
    thrown: Rc<Thrown>,
    shares: RefCell<Vec<JsValue>>,
    requests: RefCell<Vec<JsValue>>,
}

impl JsApi {
    /// The API object `obj`; what it throws is kept in `thrown`.
    pub(super) fn new(obj: JsValue, thrown: Rc<Thrown>) -> Self {
        Self {
            obj,
            thrown,
            shares: RefCell::default(),
            requests: RefCell::default(),
        }
    }

    pub(super) async fn ask(&self, name: &str, args: &[&JsValue]) -> KResult<JsValue> {
        ask(&self.thrown, &self.obj, name, args).await
    }

    /// What a call answered, as the string TS takes it for; anything else is a `TypeError`.
    fn text(&self, v: &JsValue) -> KResult<String> {
        v.as_string()
            .ok_or_else(|| self.failed(js_sys::TypeError::new("the API answered no string").into()))
    }

    /// A conversion's failure, kept as the JS error it is.
    fn failed(&self, e: JsValue) -> EngineError {
        kept(&self.thrown, e)
    }

    /// A JS argument that isn't what TS takes, as the error TS would meet there.
    pub(super) fn keep(&self, e: JsValue) -> AccountError {
        AccountError::Engine(self.failed(e))
    }
}

/// An `IncomingShare` (an unknown `kind` is [`ShareKind::Other`]).
pub(super) fn share_in(v: &JsValue) -> Result<IncomingShare, JsValue> {
    let text = |name: &str| -> Result<String, JsValue> {
        Ok(get(v, name)?.as_string().unwrap_or_default())
    };
    Ok(IncomingShare {
        id: text("id")?,
        space_id: text("spaceId")?,
        kind: match text("kind")?.as_str() {
            "key" => ShareKind::Key,
            "profile" => ShareKind::Profile,
            "invite" => ShareKind::Invite,
            _ => ShareKind::Other,
        },
        from: user_in(&get(v, "from")?)?,
        sealed: text("sealed")?,
        viewer: get(v, "role")?.as_string().as_deref() == Some("viewer"),
    })
}

/// A `ShareRequest`.
pub(super) fn request_in(v: &JsValue) -> Result<ShareRequest, JsValue> {
    let text = |name: &str| -> Result<String, JsValue> {
        Ok(get(v, name)?.as_string().unwrap_or_default())
    };
    Ok(ShareRequest {
        id: text("id")?,
        space_id: text("spaceId")?,
        from: user_in(&get(v, "from")?)?,
        expires_at: text("expiresAt")?,
        accepted: get(v, "accepted")?.is_truthy(),
    })
}

impl AccountApi for JsApi {
    async fn get_keys(&self) -> KResult<Option<KeysResponse>> {
        let v = self.ask("getKeys", &[]).await?;
        if nullish(&v) {
            return Ok(None);
        }
        from_js(v).map(Some).map_err(|e| self.failed(e))
    }

    async fn put_keys(&self, blob: &KeyBlob, rev: u64) -> KResult<Option<u64>> {
        let blob = to_js(blob).map_err(|e| self.failed(e))?;
        let v = self.ask("putKeys", &[&blob, &num(rev)]).await?;
        if nullish(&v) {
            return Ok(None);
        }
        let rev = v.as_f64().unwrap_or(f64::NAN);
        crate::convert::uint(rev)
            .map(Some)
            .map_err(|e| self.failed(e))
    }

    async fn get_session_key(&self) -> KResult<Option<String>> {
        let v = self.ask("getSessionKey", &[]).await?;
        Ok(v.as_string())
    }

    async fn put_session_key(&self, key: &str) -> KResult<()> {
        self.ask("putSessionKey", &[&key.into()]).await.map(drop)
    }

    async fn put_identity(&self, public_key: &str, kem_public_key: &str) -> KResult<()> {
        let keys = object(&[
            ("publicKey", public_key.into()),
            ("kemPublicKey", kem_public_key.into()),
        ])
        .map_err(|e| self.failed(e))?;
        self.ask("putIdentity", &[&keys]).await.map(drop)
    }

    async fn get_shares(&self) -> KResult<SharesResponse> {
        let both = get(&self.obj, "getSharesAndRequests").is_ok_and(|f| f.is_function());
        let (shares, requests) = if both {
            let v = self.ask("getSharesAndRequests", &[]).await?;
            let shares = get(&v, "shares").map_err(|e| self.failed(e))?;
            let requests = get(&v, "requests").map_err(|e| self.failed(e))?;
            (shares, requests)
        } else {
            (self.ask("getShares", &[]).await?, JsValue::UNDEFINED)
        };
        let shares = items(&shares).map_err(|e| self.failed(e))?;
        let requests = items(&requests).map_err(|e| self.failed(e))?;
        let out = SharesResponse {
            shares: shares
                .iter()
                .map(share_in)
                .collect::<Result<_, _>>()
                .map_err(|e| self.failed(e))?,
            requests: requests
                .iter()
                .map(request_in)
                .collect::<Result<_, _>>()
                .map_err(|e| self.failed(e))?,
        };
        *self.shares.borrow_mut() = shares;
        *self.requests.borrow_mut() = requests;
        Ok(out)
    }

    async fn accept_share(&self, id: &str) -> KResult<bool> {
        Ok(self.ask("acceptShare", &[&id.into()]).await?.is_truthy())
    }

    async fn decline_share(&self, id: &str) -> KResult<()> {
        self.ask("declineShare", &[&id.into()]).await.map(drop)
    }

    fn warn(&self, message: &str) {
        web_sys_warn(message);
    }
}

impl ensydo_kernel::share_requests::ShareRequestApi for JsApi {
    async fn answer_share_request(
        &self,
        id: &str,
        answer: ensydo_kernel::share_requests::Answer,
    ) -> KResult<bool> {
        let v = self
            .ask("answerShareRequest", &[&id.into(), &answer.as_str().into()])
            .await?;
        Ok(v.is_truthy())
    }
}

/// `{ id, auth, sealed, name }`, as the TS key APIs take a new key.
fn key_request(api: &JsApi, key: &ensydo_kernel::api_keys::KeyRequest<'_>) -> KResult<JsValue> {
    (|| {
        object(&[
            ("id", key.id.into()),
            ("auth", key.auth.into()),
            ("sealed", to_js(key.sealed)?),
            ("name", to_js(key.name)?),
        ])
    })()
    .map_err(|e| api.failed(e))
}

impl ensydo_kernel::api_keys::ApiKeysApi for JsApi {
    async fn create(&self, key: ensydo_kernel::api_keys::KeyRequest<'_>) -> KResult<()> {
        let key = key_request(self, &key)?;
        self.ask("create", &[&key]).await.map(drop)
    }
}

impl ensydo_kernel::agents::AgentKeysApi for JsApi {
    async fn create(
        &self,
        agent_id: &str,
        key: ensydo_kernel::api_keys::KeyRequest<'_>,
    ) -> KResult<()> {
        let key = key_request(self, &key)?;
        self.ask("create", &[&agent_id.into(), &key])
            .await
            .map(drop)
    }
}

impl ensydo_kernel::agents::AgentsApi for JsApi {
    async fn create(&self, public_key: &str, kem_public_key: &str) -> KResult<String> {
        let keys = object(&[
            ("publicKey", public_key.into()),
            ("kemPublicKey", kem_public_key.into()),
        ])
        .map_err(|e| self.failed(e))?;
        let v = self.ask("create", &[&keys]).await?;
        self.text(&v)
    }

    async fn pair(
        &self,
        agent_id: &str,
        auth: &str,
        sealed: &ensydo_kernel::keys::SealedKey,
    ) -> KResult<String> {
        let sealed = to_js(sealed).map_err(|e| self.failed(e))?;
        let v = self
            .ask("pair", &[&agent_id.into(), &auth.into(), &sealed])
            .await?;
        self.text(&v)
    }

    async fn remove(&self, agent_id: &str) -> KResult<()> {
        self.ask("remove", &[&agent_id.into()]).await.map(drop)
    }
}

impl ensydo_kernel::groups::GroupsApi for JsApi {
    type Pending = JsValue;

    async fn create(&self, id: &str, sealed: &str) -> KResult<()> {
        self.ask("create", &[&id.into(), &sealed.into()])
            .await
            .map(drop)
    }

    async fn rename(&self, group_id: &str, names: &[(String, String)]) -> KResult<()> {
        let list = js_sys::Array::new();
        for (user, sealed) in names {
            let o = object(&[("user", user.into()), ("sealed", sealed.into())])
                .map_err(|e| self.failed(e))?;
            list.push(&o);
        }
        self.ask("rename", &[&group_id.into(), &list])
            .await
            .map(drop)
    }

    async fn accept_invite(&self, invite_id: &str) -> KResult<bool> {
        Ok(self
            .ask("acceptInvite", &[&invite_id.into()])
            .await?
            .is_truthy())
    }

    async fn invite(
        &self,
        group_id: &str,
        to: &str,
        sealed: &str,
        shares: &[(String, String)],
    ) -> KResult<()> {
        let list = js_sys::Array::new();
        for (space_id, sealed) in shares {
            let o = object(&[("spaceId", space_id.into()), ("sealed", sealed.into())])
                .map_err(|e| self.failed(e))?;
            list.push(&o);
        }
        let req = object(&[
            ("to", to.into()),
            ("sealed", sealed.into()),
            ("shares", list.into()),
        ])
        .map_err(|e| self.failed(e))?;
        self.ask("invite", &[&group_id.into(), &req])
            .await
            .map(drop)
    }

    async fn remove(&self, group_id: &str, user_id: &str) -> KResult<()> {
        self.ask("remove", &[&group_id.into(), &user_id.into()])
            .await
            .map(drop)
    }

    async fn link(&self, space_id: &str, group_id: &str, role: LinkRole) -> KResult<LinkRole> {
        let role = role.map_or(JsValue::UNDEFINED, |r| role_name(r).into());
        let args = [space_id.into(), group_id.into(), role];
        let got = self.ask("link", &[&args[0], &args[1], &args[2]]).await?;
        Ok(role_in(&got))
    }

    async fn unlink(&self, space_id: &str, group_id: &str) -> KResult<()> {
        self.ask("unlink", &[&space_id.into(), &group_id.into()])
            .await
            .map(drop)
    }

    async fn set_role(&self, space_id: &str, group_id: &str, role: SpaceRole) -> KResult<()> {
        let args = [space_id.into(), group_id.into(), role_name(role).into()];
        self.ask("setRole", &[&args[0], &args[1], &args[2]])
            .await
            .map(drop)
    }

    async fn invite_pending(
        &self,
        group_id: &str,
        email: &str,
        locale: Option<&str>,
    ) -> KResult<JsValue> {
        let locale = locale.map_or(JsValue::UNDEFINED, JsValue::from);
        self.ask("invitePending", &[&group_id.into(), &email.into(), &locale])
            .await
    }

    async fn withdraw_pending(&self, group_id: &str, pending_id: &str) -> KResult<()> {
        self.ask("withdrawPending", &[&group_id.into(), &pending_id.into()])
            .await
            .map(drop)
    }
}

/// `console.warn(message)`.
fn web_sys_warn(message: &str) {
    if let Ok(console) = get(&js_sys::global(), "console") {
        let _ = call(&console, "warn", &[&message.into()]);
    }
}

/// A count or rev as a JS number (`JsValue::from(u64)` is a BigInt).
fn num(n: u64) -> JsValue {
    #[expect(
        clippy::cast_precision_loss,
        reason = "revs and counts stay below 2^53"
    )]
    JsValue::from(n as f64)
}

/// An account error as what TS throws.
pub(super) fn account_error(thrown: &Thrown, err: AccountError) -> JsValue {
    let message = err.to_string();
    match err {
        AccountError::Engine(e) | AccountError::Sharing(SharingError::Engine(e)) => {
            engine_error(thrown, e)
        }
        AccountError::NotPasswordAccount => error("NotPasswordAccountError", &message),
        AccountError::KeysConflict => error("KeysConflictError", &message),
        AccountError::ShareGone => error("ShareGoneError", &message),
        AccountError::KeyConflict => error("KeyConflictError", &message),
        AccountError::KeyChanged => error("Error", &message),
        AccountError::Sharing(SharingError::NoKemKey) => {
            error_with("NoKemKeyError", &JsValue::UNDEFINED, &message)
        }
        AccountError::Sharing(SharingError::BadShare(why)) => {
            error_with("BadShareError", &why.into(), &message)
        }
    }
}

/// An engine call with the JS API object beside it, as a Promise.
pub(super) fn with_engine<F, Fut>(engine: &SyncEngineJs, api: JsValue, f: F) -> js_sys::Promise
where
    F: FnOnce(Rc<Engine>, Rc<JsApi>) -> Fut,
    Fut: Future<Output = Result<JsValue, AccountError>> + 'static,
{
    on_engine(engine.engine(), api, f)
}

/// [`with_engine`] on the engine itself.
pub(super) fn on_engine<F, Fut>(e: Rc<Engine>, api: JsValue, f: F) -> js_sys::Promise
where
    F: FnOnce(Rc<Engine>, Rc<JsApi>) -> Fut,
    Fut: Future<Output = Result<JsValue, AccountError>> + 'static,
{
    let thrown = thrown_of(&e);
    let api = Rc::new(JsApi::new(api, thrown.clone()));
    let fut = f(e.clone(), api);
    super::sync::with_history(e, async move {
        fut.await.map_err(|err| account_error(&thrown, err))
    })
}

/// A call without an engine, as a Promise; `thrown` keeps what its JS objects threw.
fn alone<F, Fut>(f: F) -> js_sys::Promise
where
    F: FnOnce(Rc<Thrown>) -> Fut,
    Fut: Future<Output = Result<JsValue, AccountError>> + 'static,
{
    let thrown = Rc::new(Thrown::default());
    let fut = f(thrown.clone());
    promise(async move { fut.await.map_err(|err| account_error(&thrown, err)) })
}

/// A JS argument that isn't what TS takes, as the error TS would meet.
fn arg<T>(r: Result<T, JsValue>, thrown: &Thrown) -> Result<T, AccountError> {
    r.map_err(|e| AccountError::Engine(kept(thrown, e)))
}

/// [`alone`] with a JS API object.
pub(super) fn alone_with<F, Fut>(api: JsValue, f: F) -> js_sys::Promise
where
    F: FnOnce(Rc<JsApi>) -> Fut,
    Fut: Future<Output = Result<JsValue, AccountError>> + 'static,
{
    alone(|thrown| f(Rc::new(JsApi::new(api, thrown))))
}

/// `{ blob, rev }` or `null`.
fn keys_out(k: Option<KeysResponse>) -> Result<JsValue, JsValue> {
    k.map_or(Ok(JsValue::NULL), |k| to_js(&k))
}

/// The master key as a `Uint8Array`, `undefined` for none.
fn key_out(k: Option<Zeroizing<Vec<u8>>>) -> JsValue {
    k.map_or(JsValue::UNDEFINED, |k| bytes(&k))
}

/// `newAccountKeys(wrap)`: `{ masterKey, slot, recoveryKey }`.
#[wasm_bindgen(js_name = "account__newAccountKeys")]
pub fn new_account_keys(wrap: JsValue) -> js_sys::Promise {
    alone(|thrown| async move {
        let wrap_fn = async |mk: &[u8]| -> Result<UnlockSlot, AccountError> {
            let f: js_sys::Function = arg(wrap.clone().dyn_into(), &thrown)?;
            let slot = f
                .call1(&JsValue::UNDEFINED, &bytes(mk))
                .map_err(|e| kept(&thrown, e))?;
            let slot = resolve(slot).await.map_err(|e| kept(&thrown, e))?;
            arg(from_js(slot), &thrown)
        };
        let keys = account::new_account_keys(&mut HostRandom, wrap_fn).await?;
        arg(new_keys_out(&keys), &thrown)
    })
}

/// A `NewKeys` as TS's.
fn new_keys_out(keys: &NewKeys) -> Result<JsValue, JsValue> {
    object(&[
        ("masterKey", bytes(&keys.master_key)),
        ("slot", to_js(&keys.slot)?),
        ("recoveryKey", keys.recovery_key.as_str().into()),
    ])
}

/// A `NewKeys` from TS's.
fn new_keys_in(v: &JsValue) -> Result<NewKeys, JsValue> {
    Ok(NewKeys {
        master_key: Zeroizing::new(opt_bytes(&get(v, "masterKey")?).unwrap_or_default()),
        slot: from_js(get(v, "slot")?)?,
        recovery_key: Zeroizing::new(get(v, "recoveryKey")?.as_string().unwrap_or_default()),
    })
}

/// `saveNewKeys(api, keys)`
#[wasm_bindgen(js_name = "account__saveNewKeys")]
pub fn save_new_keys(api: JsValue, keys: JsValue) -> js_sys::Promise {
    alone(|thrown| async move {
        let keys = arg(new_keys_in(&keys), &thrown)?;
        let api = JsApi::new(api, thrown.clone());
        let saved = account::save_new_keys(&mut HostRandom, &api, &keys).await?;
        arg(keys_out(saved), &thrown)
    })
}

/// `saveKeyBlob(api, slot, recovery)`
#[wasm_bindgen(js_name = "account__saveKeyBlob")]
pub fn save_key_blob(api: JsValue, slot: JsValue, recovery: JsValue) -> js_sys::Promise {
    alone(|thrown| async move {
        let slot: UnlockSlot = arg(from_js(slot), &thrown)?;
        let recovery: RecoverySlot = arg(from_js(recovery), &thrown)?;
        let api = JsApi::new(api, thrown.clone());
        let saved = account::save_key_blob(&api, slot, recovery).await?;
        arg(keys_out(saved), &thrown)
    })
}

/// `replacePassphraseSlot(api, current, slot)`
#[wasm_bindgen(js_name = "account__replacePassphraseSlot")]
pub fn replace_passphrase_slot(api: JsValue, current: JsValue, slot: JsValue) -> js_sys::Promise {
    alone(|thrown| async move {
        let current: KeysResponse = arg(from_js(current), &thrown)?;
        let slot: UnlockSlot = arg(from_js(slot), &thrown)?;
        let api = JsApi::new(api, thrown.clone());
        let saved = account::replace_passphrase_slot(&api, &current, slot).await?;
        arg(keys_out(saved), &thrown)
    })
}

/// `replaceRecoverySlot(api, current, slot)`
#[wasm_bindgen(js_name = "account__replaceRecoverySlot")]
pub fn replace_recovery_slot(api: JsValue, current: JsValue, slot: JsValue) -> js_sys::Promise {
    alone(|thrown| async move {
        let current: KeysResponse = arg(from_js(current), &thrown)?;
        let slot: RecoverySlot = arg(from_js(slot), &thrown)?;
        let api = JsApi::new(api, thrown.clone());
        let saved = account::replace_recovery_slot(&api, &current, slot).await?;
        arg(keys_out(saved), &thrown)
    })
}

/// `openPasswordKeys(api, keys)`: `{ masterKey, recoveryKey }` (`null` for keys opened).
#[wasm_bindgen(js_name = "account__openPasswordKeys")]
pub fn open_password_keys(api: JsValue, keys: JsValue) -> js_sys::Promise {
    alone(|thrown| async move {
        let wrap_key = Zeroizing::new(
            arg(get(&keys, "wrapKey"), &thrown).map(|k| opt_bytes(&k).unwrap_or_default())?,
        );
        let kdf: KdfParams = arg(get(&keys, "kdf").and_then(from_js), &thrown)?;
        let old = arg(get(&keys, "old"), &thrown)?;
        let old_wrap_key = if nullish(&old) {
            None
        } else {
            opt_bytes(&arg(get(&old, "wrapKey"), &thrown)?).map(Zeroizing::new)
        };
        let api = JsApi::new(api, thrown.clone());
        let login = LoginWrapKeys {
            wrap_key: &wrap_key,
            kdf: &kdf,
            old_wrap_key: old_wrap_key.as_ref().map(|k| k.as_slice()),
        };
        let opened = account::open_password_keys(&mut HostRandom, &api, &login).await?;
        let recovery = opened
            .recovery_key
            .as_ref()
            .map_or(JsValue::NULL, |k| k.as_str().into());
        arg(
            object(&[
                ("masterKey", bytes(&opened.master_key)),
                ("recoveryKey", recovery),
            ]),
            &thrown,
        )
    })
}

/// `bindDevice(storage, api, userId, masterKey)`
#[wasm_bindgen(js_name = "account__bindDevice")]
pub fn bind_device(
    storage: JsValue,
    api: JsValue,
    user_id: String,
    master_key: Vec<u8>,
) -> js_sys::Promise {
    alone(|thrown| async move {
        let master_key = Zeroizing::new(master_key);
        let storage = JsMeta {
            obj: storage,
            thrown: thrown.clone(),
        };
        let api = JsApi::new(api, thrown);
        account::bind_device(&mut HostRandom, &storage, &api, &user_id, &master_key).await?;
        Ok(JsValue::UNDEFINED)
    })
}

/// `isBound(storage)`
#[wasm_bindgen(js_name = "account__isBound")]
pub fn is_bound(storage: JsValue) -> js_sys::Promise {
    alone(|thrown| async move {
        let storage = JsMeta {
            obj: storage,
            thrown,
        };
        Ok(account::is_bound(&storage).await?.into())
    })
}

/// `unlockFromSession(storage, api, userId, sessionKey?)`: the master key or `undefined`.
#[wasm_bindgen(js_name = "account__unlockFromSession")]
pub fn unlock_from_session(
    storage: JsValue,
    api: JsValue,
    user_id: String,
    session_key: JsValue,
) -> js_sys::Promise {
    alone(|thrown| async move {
        let storage = JsMeta {
            obj: storage,
            thrown: thrown.clone(),
        };
        let api = JsApi::new(api, thrown.clone());
        let asked = (!nullish(&session_key)).then(|| {
            let thrown = thrown.clone();
            async move {
                let v = resolve(session_key).await.map_err(|e| kept(&thrown, e))?;
                Ok(v.as_string())
            }
        });
        let mk =
            account::unlock_from_session(&mut HostRandom, &storage, &api, &user_id, asked).await?;
        Ok(key_out(mk))
    })
}

/// `unlockOnDevice(storage, userId)`: the master key or `undefined`.
#[wasm_bindgen(js_name = "account__unlockOnDevice")]
pub fn unlock_on_device(storage: JsValue, user_id: String) -> js_sys::Promise {
    alone(|thrown| async move {
        let storage = JsMeta {
            obj: storage,
            thrown,
        };
        let mk = account::unlock_on_device(&mut HostRandom, &storage, &user_id).await?;
        Ok(key_out(mk))
    })
}

/// `unbindDevice(storage)`
#[wasm_bindgen(js_name = "account__unbindDevice")]
pub fn unbind_device(storage: JsValue) -> js_sys::Promise {
    alone(|thrown| async move {
        let storage = JsMeta {
            obj: storage,
            thrown,
        };
        account::unbind_device(&storage).await?;
        Ok(JsValue::UNDEFINED)
    })
}

/// `registerIdentity(api, engine)`
#[wasm_bindgen(js_name = "account__registerIdentity")]
pub fn register_identity(api: JsValue, engine: &SyncEngineJs) -> js_sys::Promise {
    with_engine(engine, api, |e, api| async move {
        account::register_identity(api.as_ref(), &e).await?;
        Ok(JsValue::UNDEFINED)
    })
}

/// `joinList(api, engine, share, verified)`: the share message.
#[wasm_bindgen(js_name = "account__joinList")]
pub fn join_list(
    api: JsValue,
    engine: &SyncEngineJs,
    share: &JsValue,
    verified: bool,
) -> js_sys::Promise {
    let share = share_in(share);
    with_engine(engine, api, |e, api| async move {
        let share = arg(share, &api.thrown)?;
        let message = account::join_list(api.as_ref(), &e, &share, verified).await?;
        arg(
            json_out(&serde_json::Value::Object(message.json.clone())),
            &api.thrown,
        )
    })
}

/// `takeInvitation(engine, share, verified)`: the share message.
#[wasm_bindgen(js_name = "account__takeInvitation")]
pub fn take_invitation(engine: &SyncEngineJs, share: &JsValue, verified: bool) -> js_sys::Promise {
    let share = share_in(share);
    with_engine(engine, JsValue::UNDEFINED, |e, api| async move {
        let share = arg(share, &api.thrown)?;
        let message = account::take_invitation(&e, &share, verified).await?;
        arg(
            json_out(&serde_json::Value::Object(message.json.clone())),
            &api.thrown,
        )
    })
}

/// `receiveShares`' options: `{ profiles, joinFrom? }`.
fn options_in(v: &JsValue) -> Result<(bool, Option<String>), JsValue> {
    Ok((
        get(v, "profiles")?.is_truthy(),
        get(v, "joinFrom")?.as_string(),
    ))
}

/// `ReceivedShares` as TS's: the invitations are the API's share objects, spread.
fn received_out(api: &JsApi, r: &ReceivedShares) -> Result<JsValue, JsValue> {
    let shares = api.shares.borrow();
    let invitations = js_sys::Array::new();
    for inv in &r.invitations {
        let o = js_sys::Object::new();
        if let Some(share) = shares.get(inv.index) {
            js_sys::Object::assign(&o, share.unchecked_ref());
        }
        js_sys::Reflect::set(
            &o,
            &"name".into(),
            &inv.name.as_deref().map_or(JsValue::NULL, JsValue::from),
        )?;
        js_sys::Reflect::set(&o, &"routine".into(), &inv.routine.into())?;
        let status = match inv.key_status {
            KeyStatus::New => "new",
            KeyStatus::Known => "known",
            KeyStatus::Changed => "changed",
        };
        js_sys::Reflect::set(&o, &"keyStatus".into(), &status.into())?;
        invitations.push(&o);
    }
    let requests: js_sys::Array = api.requests.borrow().iter().collect();
    object(&[
        ("gotKeys", r.got_keys.into()),
        ("joined", r.joined.into()),
        ("invitations", invitations.into()),
        ("requests", requests.into()),
    ])
}

/// `receiveShares(api, engine, { profiles, joinFrom })`
#[wasm_bindgen(js_name = "account__receiveShares")]
pub fn receive_shares(api: JsValue, engine: &SyncEngineJs, options: &JsValue) -> js_sys::Promise {
    let options = options_in(options);
    let clock = now_in(&JsValue::UNDEFINED);
    with_engine(engine, api, |e, api| async move {
        let (profiles, join_from) = arg(options, &api.thrown)?;
        let options = ReceiveOptions {
            profiles,
            join_from: join_from.as_deref(),
            now: arg(clock, &api.thrown)?,
        };
        let r = account::receive_shares(api.as_ref(), &e, options).await?;
        arg(received_out(&api, &r), &api.thrown)
    })
}

/// `receiveChangedShares(api, engine, options, seen, now?)`: `{ received, seen }`.
#[wasm_bindgen(js_name = "account__receiveChangedShares")]
pub fn receive_changed_shares(
    api: JsValue,
    engine: &SyncEngineJs,
    options: &JsValue,
    seen: &JsValue,
    now: &JsValue,
) -> js_sys::Promise {
    let options = options_in(options);
    let given = seen.clone();
    let seen = seen_in(seen);
    let now = now_in(now);
    let clock = now_in(&JsValue::UNDEFINED);
    with_engine(engine, api, |e, api| async move {
        let (profiles, join_from) = arg(options, &api.thrown)?;
        let seen = arg(seen, &api.thrown)?;
        let now = arg(now, &api.thrown)?;
        let options = ReceiveOptions {
            profiles,
            join_from: join_from.as_deref(),
            now: arg(clock, &api.thrown)?,
        };
        let (received, seen) =
            account::receive_changed_shares(api.as_ref(), &e, options, seen, now).await?;
        let received = match &received {
            Some(r) => arg(received_out(&api, r), &api.thrown)?,
            // Skipped: TS hands back the caller's own `seen`.
            None => {
                return arg(
                    object(&[("received", JsValue::NULL), ("seen", given)]),
                    &api.thrown,
                );
            }
        };
        let seen = match seen {
            Some(s) => arg(
                object(&[("key", s.key.into()), ("at", ms_out(s.at))]),
                &api.thrown,
            )?,
            None => JsValue::UNDEFINED,
        };
        arg(
            object(&[("received", received), ("seen", seen)]),
            &api.thrown,
        )
    })
}

/// A time in ms as a JS number.
fn ms_out(ms: i64) -> JsValue {
    #[expect(clippy::cast_precision_loss, reason = "times in ms stay below 2^53")]
    JsValue::from(ms as f64)
}

/// `seen`: `{ key, at }` or `undefined`.
fn seen_in(v: &JsValue) -> Result<Option<SharesSeen>, JsValue> {
    if nullish(v) {
        return Ok(None);
    }
    Ok(Some(SharesSeen {
        key: get(v, "key")?.as_string().unwrap_or_default(),
        at: host::ms(get(v, "at")?.as_f64().unwrap_or(f64::NAN))?,
    }))
}

/// `now`: the host's clock when `undefined`.
pub(super) fn now_in(v: &JsValue) -> Result<i64, JsValue> {
    let ms = if v.is_undefined() {
        host::now()
    } else {
        v.as_f64().unwrap_or(f64::NAN)
    };
    Ok(host::ms(ms)?)
}
