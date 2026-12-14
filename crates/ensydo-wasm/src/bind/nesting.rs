//! `nesting.ts` on `ensydo-kernel`'s `nesting`, its sharing flows. A `Sharer` crosses as the JS
//! object it is: its `engine` is the WASM engine (`bind/sync.rs`), its `api` is called as JS, and
//! what that throws reaches the caller as the same value. Lists cross as the view's list objects;
//! `sublistsDeep` returns the same objects. Of the areas part, `createArea` and
//! `ensurePersonalArea` run here; the rest isn't ported yet (NotPorted).

use std::cell::RefCell;
use std::collections::BTreeSet;
use std::rc::{Rc, Weak};

use ensydo_kernel::nesting::{
    self as kernel, AreaValues, MembersResponse, NestedList, NestingState, Person, RemoveError,
    ShareKeyRequest, ShareKind, Sharer,
};
use ensydo_kernel::sharing::{SharingError, UserInfo};
use ensydo_kernel::sync::engine::EngineError;
use ensydo_types::protocol::SpaceRole;
use wasm_bindgen::prelude::*;

use super::repo::{on, run};
use super::sharing::{sharing_error, user_in};
use super::sync::{Engine, JsShell, JsStorage, JsTransport, SyncEngineJs, carry};
use super::view_links::engine_in;
use crate::convert::{call, error_with, get, items, object, plain, promise, resolve};

thread_local! {
    /// Each engine's [`NestingState`], as TS's `WeakMap`s keep it.
    static STATES: RefCell<Vec<(Weak<Engine>, Rc<NestingState>)>> = const { RefCell::new(Vec::new()) };
}

/// The engine's [`NestingState`] (made on first use; those of dropped engines go).
fn state_of(engine: &Rc<Engine>) -> Rc<NestingState> {
    STATES.with(|states| {
        let mut states = states.borrow_mut();
        states.retain(|(e, _)| e.strong_count() > 0);
        if let Some((_, s)) = states
            .iter()
            .find(|(e, _)| std::ptr::eq(e.as_ptr(), Rc::as_ptr(engine)))
        {
            return s.clone();
        }
        let s = Rc::new(NestingState::default());
        states.push((Rc::downgrade(engine), s.clone()));
        s
    })
}

/// A JS `Sharer`.
pub(crate) struct JsSharer {
    engine: Rc<Engine>,
    obj: JsValue,
    me: String,
    state: Rc<NestingState>,
    /// The messages of the API's throws that were the server saying no (`refused`).
    refusals: RefCell<BTreeSet<String>>,
}

impl JsSharer {
    pub(crate) fn new(obj: &JsValue) -> Result<Self, JsValue> {
        let engine = engine_in(&get(obj, "engine")?)?;
        Ok(Self {
            state: state_of(&engine),
            engine,
            me: get(obj, "me")?.as_string().unwrap_or_default(),
            obj: obj.clone(),
            refusals: RefCell::new(BTreeSet::new()),
        })
    }

    /// `this.api`
    fn api_obj(&self) -> Result<JsValue, EngineError> {
        get(&self.obj, "api").map_err(|e| carry(&self.engine, e))
    }

    /// Whether `this.api[name]` is a function.
    fn has(&self, name: &str) -> bool {
        self.api_obj()
            .ok()
            .and_then(|api| get(&api, name).ok())
            .is_some_and(|f| f.is_function())
    }

    /// Awaits `this.api[name](...args)`; a throw is carried as the kernel's error, and noted
    /// when it's the server saying no.
    async fn api(&self, name: &str, args: &[&JsValue]) -> Result<JsValue, EngineError> {
        let api = self.api_obj()?;
        let r = match call(&api, name, args) {
            Ok(r) => resolve(r).await,
            Err(e) => Err(e),
        };
        r.map_err(|thrown| {
            let status = if thrown.is_object() {
                get(&thrown, "status").ok().and_then(|s| s.as_f64())
            } else {
                None
            };
            let err = carry(&self.engine, thrown);
            if matches!(status.map(f64::to_bits), Some(b) if [400.0_f64, 403.0, 404.0].iter().any(|s| s.to_bits() == b))
                && let EngineError::Other(m) = &err
            {
                self.refusals.borrow_mut().insert(m.clone());
            }
            err
        })
    }

    /// A kernel error as what TS throws.
    pub(crate) fn fail(&self, err: SharingError) -> JsValue {
        sharing_error(&self.engine, err)
    }

    /// A kernel error as the engine's (the thrown value is kept to give back).
    pub(crate) fn engine_error(&self, err: SharingError) -> EngineError {
        match err {
            SharingError::Engine(e) => e,
            other => carry(&self.engine, self.fail(other)),
        }
    }
}

/// A role as TS's string.
fn role_name(role: SpaceRole) -> &'static str {
    match role {
        SpaceRole::Owner => "owner",
        SpaceRole::Editor => "editor",
        SpaceRole::Viewer => "viewer",
    }
}

/// A role from TS's string (anything else: `None`).
fn role_in(value: &JsValue) -> Option<SpaceRole> {
    match value.as_string()?.as_str() {
        "owner" => Some(SpaceRole::Owner),
        "editor" => Some(SpaceRole::Editor),
        "viewer" => Some(SpaceRole::Viewer),
        _ => None,
    }
}

/// The strings of an array (what isn't one is left out).
fn strings(value: &JsValue) -> Result<Vec<String>, JsValue> {
    Ok(items(value)?
        .iter()
        .filter_map(JsValue::as_string)
        .collect())
}

/// A person of `MembersResponse`.
fn person_in(value: &JsValue) -> Result<Person, JsValue> {
    Ok(Person {
        user: user_in(value)?,
        role: role_in(&get(value, "role")?),
        direct: get(value, "direct")?.as_bool(),
        groups: strings(&get(value, "groups")?)?,
        invited_by: get(value, "invitedBy")?.as_string(),
    })
}

/// A `MembersResponse`.
fn members_in(value: &JsValue) -> Result<MembersResponse, JsValue> {
    let people = |name: &str| -> Result<Vec<Person>, JsValue> {
        items(&get(value, name)?)?.iter().map(person_in).collect()
    };
    Ok(MembersResponse {
        members: people("members")?,
        groups: strings(&get(value, "groups")?)?,
        invited: people("invited")?,
    })
}

impl Sharer for JsSharer {
    type St = JsStorage;
    type T = JsTransport;
    type Sh = JsShell;

    fn engine(&self) -> &Engine {
        &self.engine
    }

    fn me(&self) -> &str {
        &self.me
    }

    fn state(&self) -> &NestingState {
        &self.state
    }

    async fn members(&self, space_id: &str) -> Result<MembersResponse, EngineError> {
        let r = self.api("members", &[&space_id.into()]).await?;
        members_in(&r).map_err(|e| carry(&self.engine, e))
    }

    async fn share_key(&self, space_id: &str, req: &ShareKeyRequest) -> Result<(), EngineError> {
        let kind = match req.kind {
            ShareKind::Invite => "invite",
            ShareKind::Key => "key",
        };
        let mut entries = vec![
            ("to", JsValue::from(req.to.as_str())),
            ("kind", kind.into()),
            ("sealed", req.sealed.as_str().into()),
        ];
        if let Some(group) = &req.group {
            entries.push(("group", group.as_str().into()));
        }
        if let Some(role) = req.role {
            entries.push(("role", role_name(role).into()));
        }
        let req = object(&entries).map_err(|e| carry(&self.engine, e))?;
        self.api("shareKey", &[&space_id.into(), &req]).await?;
        Ok(())
    }

    async fn remove_member(&self, space_id: &str, user_id: &str) -> Result<(), EngineError> {
        self.api("removeMember", &[&space_id.into(), &user_id.into()])
            .await?;
        Ok(())
    }

    fn has_set_role(&self) -> bool {
        self.has("setRole")
    }

    async fn set_role(
        &self,
        space_id: &str,
        user_id: &str,
        role: SpaceRole,
    ) -> Result<(), EngineError> {
        let args = [space_id.into(), user_id.into(), role_name(role).into()];
        self.api("setRole", &[&args[0], &args[1], &args[2]]).await?;
        Ok(())
    }

    async fn make_owner(&self, space_id: &str, user_id: &str) -> Result<(), EngineError> {
        self.api("makeOwner", &[&space_id.into(), &user_id.into()])
            .await?;
        Ok(())
    }

    async fn rekeyed(&self, space_id: &str, seen: &str) -> Result<(), EngineError> {
        self.api("rekeyed", &[&space_id.into(), &seen.into()])
            .await?;
        Ok(())
    }

    fn has_link_group(&self) -> bool {
        self.has("linkGroup")
    }

    async fn link_group(&self, space_id: &str, group_id: &str) -> Result<(), EngineError> {
        self.api("linkGroup", &[&space_id.into(), &group_id.into()])
            .await?;
        Ok(())
    }

    fn refused(&self, err: &SharingError) -> bool {
        match err {
            SharingError::Engine(EngineError::Other(m)) => self.refusals.borrow().contains(m),
            _ => false,
        }
    }
}

/// A list ID, `None` for what JS takes as no list (`null`, `undefined`, `''`).
fn id_or_none(value: &JsValue) -> Option<String> {
    value.as_string().filter(|s| !s.is_empty())
}

/// A list object as the flows read it.
pub(crate) fn list_in(value: &JsValue) -> Result<NestedList, JsValue> {
    Ok(NestedList {
        id: get(value, "id")?.as_string().unwrap_or_default(),
        name: get(value, "name")?.as_string().unwrap_or_default(),
        parent: id_or_none(&get(value, "parent")?),
        shared_parent: id_or_none(&get(value, "sharedParent")?),
        for_routine: get(value, "forRoutine")?.is_truthy(),
    })
}

/// The lists given, as the kernel's and as the JS objects.
pub(crate) fn lists_in(value: &JsValue) -> Result<(Vec<NestedList>, Vec<JsValue>), JsValue> {
    let objs = items(value)?;
    let lists = objs.iter().map(list_in).collect::<Result<_, _>>()?;
    Ok((lists, objs))
}

/// A Promise of a flow on the `Sharer` `s`.
fn with_sharer<F, Fut>(s: &JsValue, f: F) -> js_sys::Promise
where
    F: FnOnce(Rc<JsSharer>) -> Fut + 'static,
    Fut: Future<Output = Result<JsValue, SharingError>> + 'static,
{
    let s = JsSharer::new(s).map(Rc::new);
    promise(async move {
        let s = s?;
        f(s.clone()).await.map_err(|e| s.fail(e))
    })
}

/// A count as a JS number.
fn count(n: usize) -> JsValue {
    #[expect(clippy::cast_precision_loss, reason = "counts stay below 2^53")]
    JsValue::from(n as f64)
}

/// `sublistsDeep(lists, id)`: the same list objects.
#[wasm_bindgen(js_name = "nesting__sublistsDeep")]
pub fn sublists_deep(lists: &JsValue, id: &str) -> Result<js_sys::Array, JsValue> {
    let (lists, objs) = lists_in(lists)?;
    let out = js_sys::Array::new();
    for sub in kernel::sublists_deep(&lists, id) {
        if let Some(at) = lists.iter().position(|l| std::ptr::eq(l, sub))
            && let Some(o) = objs.get(at)
        {
            out.push(o);
        }
    }
    Ok(out)
}

/// `UserInfo[]` from JS.
fn users_in(value: &JsValue) -> Result<Vec<UserInfo>, JsValue> {
    items(value)?.iter().map(user_in).collect()
}

/// `shareSublists(s, lists, parent, people, role?)`
#[wasm_bindgen(js_name = "nesting__shareSublists")]
pub fn share_sublists(
    s: &JsValue,
    lists: &JsValue,
    parent: &JsValue,
    people: &JsValue,
    role: &JsValue,
) -> js_sys::Promise {
    let args =
        (|| Ok::<_, JsValue>((lists_in(lists)?.0, list_in(parent)?.id, users_in(people)?)))();
    let role = role_in(role);
    with_sharer(s, move |s| async move {
        let (lists, parent, people) =
            args.map_err(|e| SharingError::Engine(carry(&s.engine, e)))?;
        kernel::share_sublists(&*s, &lists, &parent, &people, role).await?;
        Ok(JsValue::UNDEFINED)
    })
}

/// `inviteToList(s, lists, list, user, role?)`
#[wasm_bindgen(js_name = "nesting__inviteToList")]
pub fn invite_to_list(
    s: &JsValue,
    lists: &JsValue,
    list: &JsValue,
    user: &JsValue,
    role: &JsValue,
) -> js_sys::Promise {
    let args = (|| Ok::<_, JsValue>((lists_in(lists)?.0, list_in(list)?, user_in(user)?)))();
    let role = role_in(role);
    with_sharer(s, move |s| async move {
        let (lists, list, user) = args.map_err(|e| SharingError::Engine(carry(&s.engine, e)))?;
        kernel::invite_to_list(&*s, &lists, &list, &user, role).await?;
        Ok(JsValue::UNDEFINED)
    })
}

/// `setRole(s, lists, list, userId, role)`
#[wasm_bindgen(js_name = "nesting__setRole")]
pub fn set_role(
    s: &JsValue,
    lists: &JsValue,
    list: &JsValue,
    user_id: String,
    role: &JsValue,
) -> js_sys::Promise {
    let args = (|| Ok::<_, JsValue>((lists_in(lists)?.0, list_in(list)?.id)))();
    let role = role_in(role);
    with_sharer(s, move |s| async move {
        let (lists, list) = args.map_err(|e| SharingError::Engine(carry(&s.engine, e)))?;
        let role = role.ok_or_else(|| {
            SharingError::Engine(carry(&s.engine, plain("setRole: no such role")))
        })?;
        kernel::set_role(&*s, &lists, &list, &user_id, role).await?;
        Ok(JsValue::UNDEFINED)
    })
}

/// `nestList(s, lists, list, parent)`
#[wasm_bindgen(js_name = "nesting__nestList")]
pub fn nest_list(
    s: &JsValue,
    lists: &JsValue,
    list: &JsValue,
    parent: &JsValue,
) -> js_sys::Promise {
    let args = (|| Ok::<_, JsValue>((lists_in(lists)?.0, list_in(list)?)))();
    let parent = id_or_none(parent);
    with_sharer(s, move |s| async move {
        let (lists, list) = args.map_err(|e| SharingError::Engine(carry(&s.engine, e)))?;
        kernel::nest_list(&*s, &lists, &list, parent.as_deref()).await?;
        Ok(JsValue::UNDEFINED)
    })
}

/// `removeFromList(s, lists, list, userId)`: a Promise of whether they were a member.
/// `StillInListsError` is the core's class, with the first failure as its `cause`.
#[wasm_bindgen(js_name = "nesting__removeFromList")]
pub fn remove_from_list(
    s: &JsValue,
    lists: &JsValue,
    list: &JsValue,
    user_id: String,
) -> js_sys::Promise {
    let args = (|| Ok::<_, JsValue>((lists_in(lists)?.0, list_in(list)?.id)))();
    let s = JsSharer::new(s).map(Rc::new);
    promise(async move {
        let s = s?;
        let (lists, list) = args?;
        match kernel::remove_from_list(&*s, &lists, &list, &user_id).await {
            Ok(was) => Ok(was.into()),
            Err(err) => Err(remove_error(&s, err)?),
        }
    })
}

/// A [`RemoveError`] as what TS throws: `StillInListsError` is the core's class, with the first
/// failure as its `cause`.
pub(crate) fn remove_error(s: &JsSharer, err: RemoveError) -> Result<JsValue, JsValue> {
    match err {
        RemoveError::Sharing(e) => Ok(s.fail(e)),
        RemoveError::StillInLists { lists, cause } => {
            let ids = js_sys::Array::new();
            for id in &lists {
                ids.push(&id.as_str().into());
            }
            let message = RemoveError::StillInLists {
                lists: lists.clone(),
                cause: cause.clone(),
            }
            .to_string();
            let err = error_with("StillInListsError", &ids, &message);
            js_sys::Reflect::set(&err, &"cause".into(), &s.fail(cause))?;
            Ok(err)
        }
    }
}

/// `rotateListKey(s, listId)`
#[wasm_bindgen(js_name = "nesting__rotateListKey")]
pub fn rotate_list_key(s: &JsValue, list_id: String) -> js_sys::Promise {
    with_sharer(s, move |s| async move {
        kernel::rotate_list_key(&*s, &list_id).await?;
        Ok(JsValue::UNDEFINED)
    })
}

/// `makeOwner(s, lists, list, userId)`: a Promise of how many lists inside it went along.
#[wasm_bindgen(js_name = "nesting__makeOwner")]
pub fn make_owner(
    s: &JsValue,
    lists: &JsValue,
    list: &JsValue,
    user_id: String,
) -> js_sys::Promise {
    let args = (|| Ok::<_, JsValue>((lists_in(lists)?.0, list_in(list)?.id)))();
    with_sharer(s, move |s| async move {
        let (lists, list) = args.map_err(|e| SharingError::Engine(carry(&s.engine, e)))?;
        let n = kernel::make_owner(&*s, &lists, &list, &user_id).await?;
        Ok(JsValue::from(n))
    })
}

/// `rekeyLists(s)`: a Promise of how many lists got a new key.
#[wasm_bindgen(js_name = "nesting__rekeyLists")]
pub fn rekey_lists(s: &JsValue) -> js_sys::Promise {
    with_sharer(s, |s| async move {
        Ok(JsValue::from(kernel::rekey_lists(&*s).await?))
    })
}

/// `confirmKeyVersions(s)`: a Promise of how many lists it wrote in.
#[wasm_bindgen(js_name = "nesting__confirmKeyVersions")]
pub fn confirm_key_versions(s: &JsValue) -> js_sys::Promise {
    with_sharer(s, |s| async move {
        Ok(JsValue::from(kernel::confirm_key_versions(&*s).await?))
    })
}

/// `reencryptLists(s)`: a Promise of how many records it marked.
#[wasm_bindgen(js_name = "nesting__reencryptLists")]
pub fn reencrypt_lists(s: &JsValue) -> js_sys::Promise {
    with_sharer(s, |s| async move {
        Ok(count(kernel::reencrypt_lists(&*s).await?))
    })
}

/// `takeNewKeys(s)`: a Promise of how many lists it asked the server about.
#[wasm_bindgen(js_name = "nesting__takeNewKeys")]
pub fn take_new_keys(s: &JsValue) -> js_sys::Promise {
    with_sharer(s, |s| async move {
        Ok(JsValue::from(kernel::take_new_keys(&*s).await?))
    })
}

/// `ensureOwners(s)`: a Promise of how many were noted.
#[wasm_bindgen(js_name = "nesting__ensureOwners")]
pub fn ensure_owners(s: &JsValue) -> js_sys::Promise {
    with_sharer(s, |s| async move {
        Ok(JsValue::from(kernel::ensure_owners(&*s).await?))
    })
}

/// `leaveList(s, lists, list)`
#[wasm_bindgen(js_name = "nesting__leaveList")]
pub fn leave_list(s: &JsValue, lists: &JsValue, list: &JsValue) -> js_sys::Promise {
    let args = (|| Ok::<_, JsValue>((lists_in(lists)?.0, list_in(list)?.id)))();
    with_sharer(s, move |s| async move {
        let (lists, list) = args.map_err(|e| SharingError::Engine(carry(&s.engine, e)))?;
        kernel::leave_list(&*s, &lists, &list).await?;
        Ok(JsValue::UNDEFINED)
    })
}

/// A Promise of a call on the engine.
fn on_engine<F, Fut>(engine: &SyncEngineJs, f: F) -> js_sys::Promise
where
    F: FnOnce(Rc<Engine>) -> Fut,
    Fut: Future<Output = Result<JsValue, EngineError>> + 'static,
{
    let e = engine.engine();
    let fut = f(e.clone());
    promise(async move { fut.await.map_err(|err| super::sync::error_of(&e, err)) })
}

/// `noteInvited(engine, listId, email, now = currentTime())`
#[wasm_bindgen(js_name = "nesting__noteInvited")]
pub fn note_invited(
    engine: &SyncEngineJs,
    list_id: String,
    email: String,
    now: &JsValue,
) -> js_sys::Promise {
    let now = super::repo::time_ms(now);
    on_engine(engine, move |e| async move {
        kernel::note_invited(&e, &list_id, &email, now).await?;
        Ok(JsValue::UNDEFINED)
    })
}

/// `invitedDone(engine, listId, email)`
#[wasm_bindgen(js_name = "nesting__invitedDone")]
pub fn invited_done(engine: &SyncEngineJs, list_id: String, email: String) -> js_sys::Promise {
    on_engine(engine, move |e| async move {
        kernel::invited_done(&e, &list_id, &email).await?;
        Ok(JsValue::UNDEFINED)
    })
}

/// `invitedHere(engine, listId, address, now)`
#[wasm_bindgen(js_name = "nesting__invitedHere")]
pub fn invited_here(
    engine: &SyncEngineJs,
    list_id: String,
    address: String,
    now: f64,
) -> js_sys::Promise {
    on_engine(engine, move |e| async move {
        Ok(kernel::invited_here(&e, &list_id, &address, now)
            .await?
            .into())
    })
}

/// An optional string property.
fn opt_text(o: &JsValue, name: &str) -> Result<Option<String>, JsValue> {
    Ok(get(o, name)?.as_string())
}

/// `createArea(engine, values, id?)`
#[wasm_bindgen(js_name = "nesting__createArea")]
pub fn create_area(
    engine: &SyncEngineJs,
    values: &JsValue,
    id: Option<String>,
) -> Result<js_sys::Promise, JsValue> {
    let values = AreaValues {
        name: opt_text(values, "name")?.unwrap_or_default(),
        order: opt_text(values, "order")?.unwrap_or_default(),
        icon: opt_text(values, "icon")?,
        color: opt_text(values, "color")?,
    };
    Ok(run(engine, |e| async move {
        let id = kernel::create_area(&e, &values, id).await.map_err(on(&e))?;
        Ok(id.into())
    }))
}

/// `ensurePersonalArea(engine, name, view?)`: the view, when given, is worked out again here.
#[wasm_bindgen(js_name = "nesting__ensurePersonalArea")]
pub fn ensure_personal_area(engine: &SyncEngineJs, name: String) -> js_sys::Promise {
    run(engine, |e| async move {
        let made = kernel::ensure_personal_area(&e, &name)
            .await
            .map_err(on(&e))?;
        Ok(match made {
            Some((id, order)) => {
                object(&[("id", id.into()), ("order", order.into())]).unwrap_or(JsValue::NULL)
            }
            None => JsValue::NULL,
        })
    })
}
