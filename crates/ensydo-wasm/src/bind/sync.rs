//! `sync/engine.ts`: the sync engine, on `ensydo-kernel`'s `sync::engine`. The TS storage,
//! transport and callbacks of `SyncEngineOptions` are the kernel's shell here: [`JsStorage`],
//! [`JsTransport`] and [`JsShell`] call them and await their Promises.
//!
//! - Records cross as `LocalRecord`s of JSON payloads (`json_in`/`json_out`, so JS's numbers and
//!   dropped `undefined`s hold); a pending server version's ciphertext stays a `Uint8Array`.
//! - What a TS storage, transport or callback throws reaches the caller as the same JS value:
//!   it's kept in [`Thrown`] under the message the kernel carries, and thrown again when the
//!   kernel returns that message.

use std::cell::{Cell, RefCell};
use std::collections::BTreeMap;
use std::future::Future;
use std::pin::Pin;
use std::rc::Rc;
use std::task::{Poll, Waker};

use ensydo_kernel::merge::{MergeError, Obj};
use ensydo_kernel::sodium::Key;
use ensydo_kernel::sync::engine::{
    self as eng, EngineError, LookOnly, Options, RecordRef, SyncEngine,
};
use ensydo_kernel::sync::open::{OpenJob, OpenResult, results_from_json};
use ensydo_kernel::sync::shell::{Received, Shell, ShellError, SyncStatus};
use ensydo_kernel::sync::storage::{
    Abort, LocalRecord, Modify, Sent, Steps, StorageAdapter, StorageError,
};
use ensydo_kernel::sync::transport::{FileRef, FileTransport, Progress, Transport, TransportError};
use ensydo_types::protocol::{
    ForgetRequest, ForgetResponse, PullResponse, PushRequest, PushResponse, ServerRecord,
};
use serde::Serialize;
use serde_json::Value;
use wasm_bindgen::closure::Closure;
use wasm_bindgen::prelude::*;

use super::local_crypto::{LocalKey, sealed};
use crate::convert::{
    bytes, call, error_with, from_js, get, json_in, json_out, key_error, object, opt_bytes, plain,
    promise, resolve, settled, to_js, uint,
};

pub(crate) type Engine = SyncEngine<JsStorage, JsTransport, JsShell>;

/// What the TS storage, transport and callbacks threw, by the message the kernel carries for it,
/// so the caller gets the JS value itself back. The newest few only: one the kernel swallows
/// (a warning) is never asked for.
#[derive(Default)]
pub(crate) struct Thrown(RefCell<Vec<(String, JsValue)>>);

impl Thrown {
    const KEPT: usize = 32;

    /// Keeps `e` under `message`; returns the message.
    fn keep_as(&self, message: String, e: JsValue) -> String {
        let mut list = self.0.borrow_mut();
        if list.len() >= Self::KEPT {
            list.remove(0);
        }
        list.push((message.clone(), e));
        message
    }

    /// Keeps `e` under its message.
    pub(crate) fn keep(&self, e: JsValue) -> String {
        self.keep_as(message_of(&e), e)
    }

    /// The newest value kept under `message`, left kept.
    fn peek(&self, message: &str) -> Option<JsValue> {
        let list = self.0.borrow();
        list.iter()
            .rev()
            .find(|(m, _)| m == message)
            .map(|(_, e)| e.clone())
    }
}

/// `String(e)` for anything thrown, `e.message` for an error.
fn message_of(e: &JsValue) -> String {
    if e.is_object()
        && let Some(m) = get(e, "message").ok().and_then(|m| m.as_string())
    {
        return m;
    }
    js_string(e)
}

/// `String(value)`.
fn js_string(value: &JsValue) -> String {
    if let Some(s) = value.as_string() {
        return s;
    }
    get(&js_sys::global(), "String")
        .ok()
        .and_then(|f| f.dyn_into::<js_sys::Function>().ok())
        .and_then(|f| f.call1(&JsValue::UNDEFINED, value).ok())
        .and_then(|s| s.as_string())
        .unwrap_or_default()
}

/// An engine error as what TS throws: the core's class, or the JS value a storage, transport or
/// callback threw. That value stays kept (until newer ones push it out): a sync's error goes to
/// every call that joined its run too, a kernel flow's (`joinList`) and the app's alike, as TS's
/// `running` promise rejects them all with the same value.
pub(crate) fn engine_error(thrown: &Thrown, e: EngineError) -> JsValue {
    let message = e.to_string();
    match e {
        EngineError::Locked => error_with("LockedError", &JsValue::UNDEFINED, &message),
        EngineError::LookOnly => error_with("LookOnlyError", &JsValue::UNDEFINED, &message),
        EngineError::RecordTooLarge { bytes } => {
            error_with("RecordTooLargeError", &num_usize(bytes), &message)
        }
        EngineError::NewerData { schema } => {
            error_with("NewerDataError", &JsValue::from(schema), &message)
        }
        EngineError::Storage(s) => thrown.peek(&s.0).unwrap_or_else(|| plain(&s.0)),
        EngineError::Transport(_)
        | EngineError::Shell(_)
        | EngineError::Went(_)
        | EngineError::Other(_) => thrown.peek(&message).unwrap_or_else(|| plain(&message)),
        // TS reads `MERGE_STRATEGIES[type]` of an unknown type: a TypeError there.
        EngineError::Merge(MergeError::UnknownType(_)) => js_sys::TypeError::new(&message).into(),
        EngineError::Merge(_) => plain(&message),
        EngineError::Key(k) => key_error(k),
    }
}

/// An engine call's error as JS.
fn fail(e: &Engine, err: EngineError) -> JsValue {
    engine_error(&e.shell.thrown, err)
}

/// A count or seq as a JS number.
fn num(n: u64) -> JsValue {
    #[expect(
        clippy::cast_precision_loss,
        reason = "counts and seqs stay below 2^53"
    )]
    JsValue::from(n as f64)
}

fn num_usize(n: usize) -> JsValue {
    num(u64::try_from(n).unwrap_or(u64::MAX))
}

/// A Rust value with bytes as JS: objects, `Uint8Array`s for bytes, `null` for `None`.
fn to_js_bytes<T: Serialize + ?Sized>(value: &T) -> Result<JsValue, JsValue> {
    value
        .serialize(
            &serde_wasm_bindgen::Serializer::new()
                .serialize_maps_as_objects(true)
                .serialize_missing_as_null(true),
        )
        .map_err(plain)
}

/// A Rust value without bytes as JS, through JSON (as `JSON.parse` would build it).
fn to_json<T: Serialize + ?Sized>(value: &T) -> Result<JsValue, JsValue> {
    json_out(&serde_json::to_value(value).map_err(plain)?)
}

/// A JSON object, `None` for anything else (`null`, `undefined`).
fn opt_obj(value: &JsValue) -> Result<Option<Obj>, JsValue> {
    if !value.is_object() {
        return Ok(None);
    }
    Ok(match json_in(value)? {
        Value::Object(o) => Some(o),
        _ => None,
    })
}

/// `LocalRecord.sent`: what isn't a list of versions counts as none, as in a stored row.
pub(super) fn sent_in(v: &JsValue) -> Result<Vec<Sent>, JsValue> {
    if !js_sys::Array::is_array(v) {
        return Ok(Vec::new());
    }
    let mut all = Vec::new();
    for s in js_sys::Array::from(v).iter().filter(JsValue::is_object) {
        let (push, version) = (get(&s, "push")?.as_string(), opt_obj(&get(&s, "version")?)?);
        if let (Some(push), Some(version)) = (push, version) {
            all.push(Sent { push, version });
        }
    }
    Ok(all)
}

pub(super) fn sent_out(sent: &[Sent]) -> Result<JsValue, JsValue> {
    let one = |s: &Sent| {
        let version = obj_out(&s.version)?;
        object(&[("push", s.push.as_str().into()), ("version", version)])
    };
    let all: Vec<JsValue> = sent.iter().map(one).collect::<Result<_, JsValue>>()?;
    Ok(js_sys::Array::from_iter(all).into())
}

fn obj_out(o: &Obj) -> Result<JsValue, JsValue> {
    json_out(&Value::Object(o.clone()))
}

fn opt_obj_out(o: Option<&Obj>) -> Result<JsValue, JsValue> {
    o.map_or(Ok(JsValue::NULL), obj_out)
}

/// A 32-byte key.
fn key(b: &[u8]) -> Result<Key, JsValue> {
    <[u8; 32]>::try_from(b)
        .map(Key::from)
        .map_err(|_| plain("invalid key length"))
}

fn opt_key(value: &JsValue) -> Result<Option<Key>, JsValue> {
    opt_bytes(value).map(|b| key(&b)).transpose()
}

fn opt_key_out(k: Option<&[u8]>) -> JsValue {
    k.map_or(JsValue::UNDEFINED, bytes)
}

fn strings(value: &JsValue) -> Vec<String> {
    if !js_sys::Array::is_array(value) {
        return Vec::new();
    }
    js_sys::Array::from(value)
        .iter()
        .map(|s| s.as_string().unwrap_or_else(|| js_string(&s)))
        .collect()
}

fn string_array(list: &[String]) -> JsValue {
    list.iter()
        .map(|s| JsValue::from(s.as_str()))
        .collect::<js_sys::Array>()
        .into()
}

/// A `LocalRecord` from JS.
pub(super) fn record_in(v: &JsValue) -> Result<LocalRecord, JsValue> {
    let text = |name: &str| -> Result<String, JsValue> {
        Ok(get(v, name)?.as_string().unwrap_or_default())
    };
    let count = |name: &str| -> Result<u64, JsValue> { get(v, name)?.as_f64().map_or(Ok(0), uint) };
    let pending = get(v, "pending")?;
    Ok(LocalRecord {
        id: text("id")?,
        space_id: text("spaceId")?,
        key_id: text("keyId")?,
        payload: opt_obj(&get(v, "payload")?)?,
        seq: count("seq")?,
        dirty: get(v, "dirty")?.is_truthy(),
        rev: count("rev")?,
        synced: opt_obj(&get(v, "synced")?)?,
        pending: if pending.is_object() {
            Some(from_js::<ServerRecord>(pending)?)
        } else {
            None
        },
        sent: sent_in(&get(v, "sent")?)?,
    })
}

/// A `LocalRecord`, or `None` for `undefined`/`null`.
fn opt_record_in(v: &JsValue) -> Result<Option<LocalRecord>, JsValue> {
    if v.is_object() {
        record_in(v).map(Some)
    } else {
        Ok(None)
    }
}

fn records_in(v: &JsValue) -> Result<Vec<LocalRecord>, JsValue> {
    if !js_sys::Array::is_array(v) {
        return Ok(Vec::new());
    }
    js_sys::Array::from(v)
        .iter()
        .map(|r| record_in(&r))
        .collect()
}

/// A `LocalRecord` as JS, its keys in TS's order.
fn record_out(r: &LocalRecord) -> Result<JsValue, JsValue> {
    let mut entries = vec![
        ("id", r.id.as_str().into()),
        ("spaceId", r.space_id.as_str().into()),
        ("keyId", r.key_id.as_str().into()),
        ("payload", opt_obj_out(r.payload.as_ref())?),
        ("seq", num(r.seq)),
        ("dirty", r.dirty.into()),
        ("rev", num(r.rev)),
        ("synced", opt_obj_out(r.synced.as_ref())?),
        (
            "pending",
            match &r.pending {
                Some(p) => to_js_bytes(p)?,
                None => JsValue::NULL,
            },
        ),
    ];
    // Left out where there's none, as in what's stored.
    if !r.sent.is_empty() {
        entries.push(("sent", sent_out(&r.sent)?));
    }
    object(&entries)
}

/// `SealableRecord`: a record to store that stays here until the storage seals it.
#[wasm_bindgen(js_name = "sync__SealableRecord")]
pub struct SealableRecord(LocalRecord);

#[wasm_bindgen(js_class = "sync__SealableRecord")]
impl SealableRecord {
    /// The record as stored (`LocalCrypto.sealRecord`). Once: it's gone after.
    pub fn seal(self, k: &LocalKey) -> Result<JsValue, JsValue> {
        sealed(k, &self.0)
    }
}

/// The TS `StorageAdapter` (`MemoryStorage`, Dexie's), as the kernel's.
pub struct JsStorage {
    obj: JsValue,
    thrown: Rc<Thrown>,
}

impl JsStorage {
    /// Calls `storage[name](...args)` and awaits it; what it throws is kept.
    async fn ask(&self, name: &str, args: &[&JsValue]) -> Result<JsValue, StorageError> {
        let answer = match call(&self.obj, name, args) {
            Ok(p) => resolve(p).await,
            Err(e) => Err(e),
        };
        answer.map_err(|e| StorageError(self.thrown.keep(e)))
    }

    /// A conversion's failure, kept as a JS error.
    fn failed(&self, e: JsValue) -> StorageError {
        StorageError(self.thrown.keep(e))
    }

    async fn records(
        &self,
        name: &str,
        args: &[&JsValue],
    ) -> Result<Vec<LocalRecord>, StorageError> {
        let list = self.ask(name, args).await?;
        records_in(&list).map_err(|e| self.failed(e))
    }

    /// `modify` or `modifyInSteps` with the kernel's `f` as the JS callback: `Abort` throws, so
    /// the storage aborts its transaction; the kernel keeps its own error for its caller.
    async fn modify_with(
        &self,
        name: &str,
        ids: &[String],
        f: Modify<'_>,
        steps: Option<&mut dyn PauseSteps>,
    ) -> Result<(), StorageError> {
        let abort: JsValue = js_sys::Error::new("transaction aborted").into();
        // `sealable`: a storage that seals what it gets asks for a `SealableRecord`.
        let mut each = |cur: JsValue, id: JsValue, sealable: JsValue| -> Result<JsValue, JsValue> {
            let cur = opt_record_in(&cur)?;
            let id = id.as_string().unwrap_or_default();
            match f(cur, &id) {
                Ok(Some(r)) if sealable.is_truthy() => Ok(SealableRecord(r).into()),
                Ok(Some(r)) => record_out(&r),
                Ok(None) => Ok(JsValue::UNDEFINED),
                Err(Abort) => Err(abort.clone()),
            }
        };
        let each =
            Closure::<dyn FnMut(JsValue, JsValue, JsValue) -> Result<JsValue, JsValue>>::borrow_mut(
                &mut each,
            );
        let ids = string_array(ids);
        let answer = match steps {
            None => match call(&self.obj, name, &[&ids, each.as_js_value()]) {
                Ok(p) => resolve(p).await.map_err(Stopped::Threw),
                Err(e) => Err(Stopped::Threw(e)),
            },
            Some(steps) => self.in_steps(name, &ids, each.as_js_value(), steps).await,
        };
        drop(each);
        match answer {
            Ok(_) => Ok(()),
            Err(Stopped::Threw(e)) if e == abort => Err(StorageError::aborted()),
            Err(Stopped::Threw(e)) => Err(self.failed(e)),
            Err(Stopped::Paused(e)) => Err(e),
        }
    }

    /// `modifyInSteps(ids, fn, pause)`: each `pause()` the storage calls runs the kernel's
    /// `Steps::pause` before its Promise resolves. A pause that fails rejects it (the storage
    /// stops there), and the storage's call ends with the pause's error.
    async fn in_steps(
        &self,
        name: &str,
        ids: &JsValue,
        each: &JsValue,
        steps: &mut dyn PauseSteps,
    ) -> Result<JsValue, Stopped> {
        let asked: RefCell<Option<(js_sys::Function, js_sys::Function)>> = RefCell::new(None);
        let waker: RefCell<Option<Waker>> = RefCell::new(None);
        let mut pause = || -> JsValue {
            let mut done = None;
            let p = js_sys::Promise::new(&mut |res, rej| done = Some((res, rej)));
            *asked.borrow_mut() = done;
            if let Some(w) = waker.borrow_mut().take() {
                w.wake();
            }
            p.into()
        };
        let pause = Closure::<dyn FnMut() -> JsValue>::borrow_mut(&mut pause);
        let p = call(&self.obj, name, &[ids, each, pause.as_js_value()]).map_err(Stopped::Threw)?;
        let mut paused: Option<StorageError> = None;
        let mut done = Box::pin(wasm_bindgen_futures::JsFuture::from(
            js_sys::Promise::resolve(&p),
        ));
        loop {
            let next = std::future::poll_fn(|cx| {
                if let Some(res) = asked.borrow_mut().take() {
                    return Poll::Ready(Err(res));
                }
                match done.as_mut().poll(cx) {
                    Poll::Ready(r) => Poll::Ready(Ok(r)),
                    Poll::Pending => {
                        *waker.borrow_mut() = Some(cx.waker().clone());
                        Poll::Pending
                    }
                }
            })
            .await;
            match next {
                Ok(r) => {
                    return match paused {
                        Some(e) => Err(Stopped::Paused(e)),
                        None => r.map_err(Stopped::Threw),
                    };
                }
                Err((res, rej)) => match steps.pause_dyn().await {
                    Ok(()) => drop(res.call0(&JsValue::UNDEFINED)),
                    // Rejected with what the hook threw, as TS's pause is. A storage that
                    // catches it and goes on still ends with the pause's error here (TS would
                    // go on writing): the engine fails the merge either way.
                    Err(e) => {
                        let thrown = self.thrown.peek(&e.0).unwrap_or_else(|| plain(&e.0));
                        let _ = rej.call1(&JsValue::UNDEFINED, &thrown);
                        paused = Some(e);
                    }
                },
            }
        }
    }
}

/// How a storage call ended early: the storage threw, or a step's pause failed (the engine's
/// `beforeMerge`, whose own error the kernel keeps).
enum Stopped {
    Threw(JsValue),
    Paused(StorageError),
}

/// [`Steps`] as a trait object (its `pause` is generic).
trait PauseSteps {
    fn pause_dyn(&mut self) -> Pin<Box<dyn Future<Output = Result<(), StorageError>> + '_>>;
}

impl<S: Steps> PauseSteps for S {
    fn pause_dyn(&mut self) -> Pin<Box<dyn Future<Output = Result<(), StorageError>> + '_>> {
        Box::pin(self.pause())
    }
}

impl StorageAdapter for JsStorage {
    async fn get(&self, id: &str) -> Result<Option<LocalRecord>, StorageError> {
        let r = self.ask("get", &[&id.into()]).await?;
        opt_record_in(&r).map_err(|e| self.failed(e))
    }

    async fn get_many(&self, ids: &[String]) -> Result<Vec<Option<LocalRecord>>, StorageError> {
        let list = self.ask("getMany", &[&string_array(ids)]).await?;
        if !js_sys::Array::is_array(&list) {
            return Ok(Vec::new());
        }
        js_sys::Array::from(&list)
            .iter()
            .map(|r| opt_record_in(&r).map_err(|e| self.failed(e)))
            .collect()
    }

    async fn all(&self) -> Result<Vec<LocalRecord>, StorageError> {
        self.records("all", &[]).await
    }

    async fn by_space(&self, space_id: &str) -> Result<Vec<LocalRecord>, StorageError> {
        self.records("bySpace", &[&space_id.into()]).await
    }

    async fn list_records(&self) -> Result<Vec<LocalRecord>, StorageError> {
        self.records("listRecords", &[]).await
    }

    async fn children_of(&self, parents: &[String]) -> Result<Vec<LocalRecord>, StorageError> {
        self.records("childrenOf", &[&string_array(parents)]).await
    }

    async fn trashed_or_filed(&self) -> Result<Vec<LocalRecord>, StorageError> {
        let has = get(&self.obj, "trashedOrFiled").is_ok_and(|f| f.is_function());
        self.records(if has { "trashedOrFiled" } else { "all" }, &[])
            .await
    }

    async fn dirty(&self) -> Result<Vec<LocalRecord>, StorageError> {
        self.records("dirty", &[]).await
    }

    async fn pending(&self) -> Result<Vec<LocalRecord>, StorageError> {
        self.records("pending", &[]).await
    }

    async fn modify(&self, ids: &[String], f: Modify<'_>) -> Result<(), StorageError> {
        self.modify_with("modify", ids, f, None).await
    }

    async fn modify_in_steps(
        &self,
        ids: &[String],
        f: Modify<'_>,
        steps: &mut impl Steps,
    ) -> Option<Result<(), StorageError>> {
        let has = get(&self.obj, "modifyInSteps").is_ok_and(|f| f.is_function());
        if !has {
            return None;
        }
        Some(self.modify_with("modifyInSteps", ids, f, Some(steps)).await)
    }

    async fn remove(&self, ids: &[String]) -> Result<(), StorageError> {
        self.ask("remove", &[&string_array(ids)]).await.map(drop)
    }

    async fn remove_unchanged(&self, revs: &[(String, u64)]) -> Result<Vec<String>, StorageError> {
        let map = js_sys::Map::new();
        for (id, rev) in revs {
            map.set(&id.as_str().into(), &num(*rev));
        }
        Ok(strings(&self.ask("removeUnchanged", &[&map]).await?))
    }

    async fn get_meta(&self, key: &str) -> Result<Option<String>, StorageError> {
        let v = self.ask("getMeta", &[&key.into()]).await?;
        Ok(if v.is_undefined() || v.is_null() {
            None
        } else {
            Some(js_string(&v))
        })
    }

    async fn set_meta(&self, key: &str, value: &str) -> Result<(), StorageError> {
        self.ask("setMeta", &[&key.into(), &value.into()])
            .await
            .map(drop)
    }

    async fn update_meta(
        &self,
        key: &str,
        f: &mut dyn FnMut(Option<String>) -> Option<String>,
    ) -> Result<(), StorageError> {
        let mut each = |cur: JsValue| -> JsValue {
            let cur = (!cur.is_undefined() && !cur.is_null()).then(|| js_string(&cur));
            f(cur).map_or(JsValue::UNDEFINED, JsValue::from)
        };
        let each = Closure::<dyn FnMut(JsValue) -> JsValue>::borrow_mut(&mut each);
        let answer = self
            .ask("updateMeta", &[&key.into(), each.as_js_value()])
            .await;
        drop(each);
        answer.map(drop)
    }

    async fn clear(&self) -> Result<(), StorageError> {
        self.ask("clear", &[]).await.map(drop)
    }
}

/// A rejected transport call as the kernel's error, the JS value kept.
fn transport_error(thrown: &Thrown, e: JsValue) -> TransportError {
    let status = if e.is_object() {
        get(&e, "status").ok().and_then(|s| s.as_f64())
    } else {
        None
    };
    match status
        .and_then(|s| uint(s).ok())
        .and_then(|s| u16::try_from(s).ok())
    {
        // `HttpError`: its status and the server's code.
        Some(status) => {
            let code = get(&e, "code").ok().and_then(|c| c.as_string());
            let err = TransportError::Http { status, code };
            thrown.keep_as(err.to_string(), e);
            err
        }
        None => TransportError::Other(thrown.keep(e)),
    }
}

/// Calls `object[name](...args)` and awaits it, as a transport call.
async fn ask_transport(
    thrown: &Thrown,
    obj: &JsValue,
    name: &str,
    args: &[&JsValue],
) -> Result<JsValue, TransportError> {
    let answer = match call(obj, name, args) {
        Ok(p) => resolve(p).await,
        Err(e) => Err(e),
    };
    answer.map_err(|e| transport_error(thrown, e))
}

/// A transport answer as the kernel's type.
fn answer_in<T: serde::de::DeserializeOwned>(
    thrown: &Thrown,
    v: JsValue,
) -> Result<T, TransportError> {
    from_js(v).map_err(|e| TransportError::Other(thrown.keep(e)))
}

/// The TS `FileTransport` (`transport.files`).
pub struct JsFiles {
    obj: RefCell<JsValue>,
    thrown: Rc<Thrown>,
}

impl FileTransport for JsFiles {
    async fn put(
        &self,
        space: &str,
        id: &str,
        item: &str,
        data: &[u8],
        progress: Option<Progress>,
    ) -> Result<(), TransportError> {
        // `onProgress` as a JS function for the call's length; `undefined` without one.
        let heard = progress.map(|p| Closure::<dyn Fn(f64)>::new(move |f: f64| p(f)));
        let on = heard
            .as_ref()
            .map_or(JsValue::UNDEFINED, |c| c.as_ref().clone());
        let obj = self.obj.borrow().clone();
        let args = [&space.into(), &id.into(), &item.into(), &bytes(data), &on];
        let done = ask_transport(&self.thrown, &obj, "put", &args).await;
        drop(heard);
        done.map(drop)
    }

    async fn get(&self, space: &str, id: &str) -> Result<Vec<u8>, TransportError> {
        let obj = self.obj.borrow().clone();
        let v = ask_transport(&self.thrown, &obj, "get", &[&space.into(), &id.into()]).await?;
        v.dyn_into::<js_sys::Uint8Array>()
            .map(|b| b.to_vec())
            .map_err(|v| TransportError::Other(self.thrown.keep(v)))
    }

    async fn delete(&self, space: &str, id: &str) -> Result<(), TransportError> {
        let obj = self.obj.borrow().clone();
        ask_transport(&self.thrown, &obj, "delete", &[&space.into(), &id.into()])
            .await
            .map(drop)
    }

    async fn copy(
        &self,
        from: &FileRef,
        to_space: &str,
        to_item: &str,
        to_id: Option<&str>,
    ) -> Result<(), TransportError> {
        let from = object(&[
            ("space", from.space.as_str().into()),
            ("id", from.id.as_str().into()),
        ]);
        let mut to = vec![("space", to_space.into()), ("item", to_item.into())];
        if let Some(id) = to_id {
            to.push(("id", id.into()));
        }
        let (from, to) = match (from, object(&to)) {
            (Ok(from), Ok(to)) => (from, to),
            (Err(e), _) | (_, Err(e)) => return Err(TransportError::Other(self.thrown.keep(e))),
        };
        let obj = self.obj.borrow().clone();
        ask_transport(&self.thrown, &obj, "copy", &[&from, &to])
            .await
            .map(drop)
    }

    fn has_missing(&self) -> bool {
        get(&self.obj.borrow(), "missing").is_ok_and(|f| f.is_function())
    }

    async fn missing(&self, files: &[FileRef]) -> Option<Result<Vec<FileRef>, TransportError>> {
        if !self.has_missing() {
            return None;
        }
        let obj = self.obj.borrow().clone();
        let list = match to_js_bytes(files) {
            Ok(l) => l,
            Err(e) => return Some(Err(TransportError::Other(self.thrown.keep(e)))),
        };
        Some(
            match ask_transport(&self.thrown, &obj, "missing", &[&list]).await {
                Ok(v) => answer_in(&self.thrown, v),
                Err(e) => Err(e),
            },
        )
    }
}

/// The TS `Transport` (the fake server's, `HttpTransport`). Replaceable, as tests swap the
/// engine's `transport`: the shell holds it too ([`JsShell`]), as the kernel keeps its own.
pub struct JsTransport(Rc<TransportCell>);

/// What [`JsTransport`] calls.
pub struct TransportCell {
    obj: RefCell<JsValue>,
    files: JsFiles,
    has_files: Cell<bool>,
    thrown: Rc<Thrown>,
}

impl TransportCell {
    fn new(obj: JsValue, thrown: &Rc<Thrown>) -> Self {
        let t = Self {
            obj: RefCell::new(JsValue::UNDEFINED),
            files: JsFiles {
                obj: RefCell::new(JsValue::UNDEFINED),
                thrown: thrown.clone(),
            },
            has_files: Cell::new(false),
            thrown: thrown.clone(),
        };
        t.set(obj);
        t
    }

    /// Takes `obj` as the transport (and its `files`) from now on.
    fn set(&self, obj: JsValue) {
        let files = get(&obj, "files").unwrap_or(JsValue::UNDEFINED);
        self.has_files.set(files.is_object());
        *self.files.obj.borrow_mut() = files;
        *self.obj.borrow_mut() = obj;
    }

    fn obj(&self) -> JsValue {
        self.obj.borrow().clone()
    }
}

impl std::ops::Deref for JsTransport {
    type Target = TransportCell;
    fn deref(&self) -> &TransportCell {
        &self.0
    }
}

impl Transport for JsTransport {
    type Files = JsFiles;

    async fn pull(
        &self,
        cursors: &[(String, u64)],
        epoch: Option<&str>,
        pushed: &[String],
    ) -> Result<PullResponse, TransportError> {
        let map = js_sys::Object::new();
        for (space, seq) in cursors {
            let _ = js_sys::Reflect::set(&map, &space.as_str().into(), &num(*seq));
        }
        let epoch = epoch.map_or(JsValue::UNDEFINED, JsValue::from);
        let pushed = if pushed.is_empty() {
            JsValue::UNDEFINED
        } else {
            js_sys::Array::from_iter(pushed.iter().map(JsValue::from)).into()
        };
        let args = [&map, &epoch, &pushed];
        let v = ask_transport(&self.thrown, &self.obj(), "pull", &args).await?;
        answer_in(&self.thrown, v)
    }

    async fn push(&self, request: &PushRequest) -> Result<PushResponse, TransportError> {
        let request =
            to_js_bytes(request).map_err(|e| TransportError::Other(self.thrown.keep(e)))?;
        let v = ask_transport(&self.thrown, &self.obj(), "push", &[&request]).await?;
        answer_in(&self.thrown, v)
    }

    async fn forget(
        &self,
        request: &ForgetRequest,
    ) -> Option<Result<ForgetResponse, TransportError>> {
        let obj = self.obj();
        if !get(&obj, "forget").is_ok_and(|f| f.is_function()) {
            return None;
        }
        let request = match to_js_bytes(request) {
            Ok(r) => r,
            Err(e) => return Some(Err(TransportError::Other(self.thrown.keep(e)))),
        };
        Some(
            match ask_transport(&self.thrown, &obj, "forget", &[&request]).await {
                Ok(v) => answer_in(&self.thrown, v),
                Err(e) => Err(e),
            },
        )
    }

    fn files(&self) -> Option<&JsFiles> {
        self.has_files.get().then_some(&self.files)
    }
}

/// `SyncEngineOptions`' callbacks and the host: the clock, randomness, `openRecords`,
/// `beforeMerge` and the page's turn.
pub struct JsShell {
    clock: Option<js_sys::Function>,
    on_status: Option<js_sys::Function>,
    on_received: RefCell<JsValue>,
    on_paused: Option<js_sys::Function>,
    on_full: Option<js_sys::Function>,
    on_refused: Option<js_sys::Function>,
    on_look_only: Option<js_sys::Function>,
    open_records: Option<js_sys::Function>,
    before_merge: Option<js_sys::Function>,
    /// The engine said `'error'`: told with the JS error once the sync's caller has it.
    status_error: Cell<bool>,
    /// The engine's JS object, for the callbacks that get it as `this`.
    engine: RefCell<Option<js_sys::WeakRef>>,
    /// The master key as given (`create`, `unlock`), for code that reads the engine's.
    master_key: RefCell<JsValue>,
    /// The transport, as the engine has it.
    transport: Rc<TransportCell>,
    /// `pulled`, the object the app reads and zeroes.
    pulled: RefCell<Option<JsValue>>,
    thrown: Rc<Thrown>,
}

fn function(opts: &JsValue, name: &str) -> Option<js_sys::Function> {
    get(opts, name).ok()?.dyn_into().ok()
}

impl JsShell {
    fn new(opts: &JsValue, transport: &Rc<TransportCell>, thrown: &Rc<Thrown>) -> Self {
        Self {
            clock: function(opts, "clock"),
            on_status: function(opts, "onStatus"),
            on_received: RefCell::new(get(opts, "onReceived").unwrap_or(JsValue::UNDEFINED)),
            on_paused: function(opts, "onPaused"),
            on_full: function(opts, "onFull"),
            on_refused: function(opts, "onRefused"),
            on_look_only: function(opts, "onLookOnly"),
            open_records: function(opts, "openRecords"),
            before_merge: function(opts, "beforeMerge"),
            status_error: Cell::new(false),
            engine: RefCell::new(None),
            master_key: RefCell::new(get(opts, "masterKey").unwrap_or(JsValue::UNDEFINED)),
            transport: transport.clone(),
            pulled: RefCell::new(None),
            thrown: thrown.clone(),
        }
    }

    /// `onStatus(status, error?)`; what it throws is only warned about.
    fn status(&self, status: &str, error: Option<&JsValue>) {
        let Some(f) = &self.on_status else {
            return;
        };
        let called = match error {
            Some(e) => f.call2(&JsValue::UNDEFINED, &status.into(), e),
            None => f.call1(&JsValue::UNDEFINED, &status.into()),
        };
        if let Err(e) = called {
            console_warn(&"onStatus failed".into(), Some(&e));
        }
    }

    /// A callback with one argument; what it throws is only warned about.
    fn tell(f: Option<&js_sys::Function>, what: &str, arg: &JsValue) {
        if let Some(f) = f
            && let Err(e) = f.call1(&JsValue::UNDEFINED, arg)
        {
            console_warn(&format!("{what} failed").into(), Some(&e));
        }
    }

    fn engine_js(&self) -> JsValue {
        self.engine
            .borrow()
            .as_ref()
            .and_then(js_sys::WeakRef::deref)
            .map_or(JsValue::UNDEFINED, JsValue::from)
    }
}

/// `console.warn(message, detail?)`.
fn console_warn(message: &JsValue, detail: Option<&JsValue>) {
    let Ok(console) = get(&js_sys::global(), "console") else {
        return;
    };
    let _ = match detail {
        Some(d) => call(&console, "warn", &[message, d]),
        None => call(&console, "warn", &[message]),
    };
}

/// The page's turn (`pauseForPage`): `scheduler.yield()` where there is one, else a
/// `setTimeout` of 0.
fn page_turn() -> JsValue {
    let global = js_sys::global();
    if let Ok(scheduler) = get(&global, "scheduler")
        && scheduler.is_object()
        && get(&scheduler, "yield").is_ok_and(|y| y.is_function())
        && let Ok(p) = call(&scheduler, "yield", &[])
    {
        return p;
    }
    js_sys::Promise::new(&mut |done, _| {
        let _ = call(&global, "setTimeout", &[&done, &JsValue::from(0)]);
    })
    .into()
}

/// An `OpenJob` as TS's: `{ address, key, data }`.
fn job_out(job: &OpenJob) -> Result<JsValue, JsValue> {
    object(&[
        (
            "address",
            object(&[
                ("spaceId", job.space_id.as_str().into()),
                ("id", job.id.as_str().into()),
                ("keyId", job.key_id.as_str().into()),
            ])?,
        ),
        ("key", bytes(&job.key)),
        ("data", bytes(&job.data)),
    ])
}

/// An `OpenResult` from TS: `{ payload }`, `{ error: 'schema' }` or `{ error: 'decrypt', reason }`.
fn open_result_in(v: &JsValue) -> Result<OpenResult, JsValue> {
    if let Some(p) = opt_obj(&get(v, "payload")?)? {
        return Ok(OpenResult::Payload(p));
    }
    Ok(match get(v, "error")?.as_string().as_deref() {
        Some("decrypt") => OpenResult::Decrypt(get(v, "reason")?.as_string().unwrap_or_default()),
        _ => OpenResult::Schema,
    })
}

impl Shell for JsShell {
    fn wall(&self) -> i64 {
        let t = match &self.clock {
            Some(clock) => clock
                .call0(&JsValue::UNDEFINED)
                .ok()
                .and_then(|t| t.as_f64())
                .unwrap_or_else(crate::host::now),
            None => crate::host::now(),
        };
        crate::host::ms(t)
            .or_else(|_| crate::host::ms(t.floor()))
            .unwrap_or(0)
    }

    fn fill_random(&self, dest: &mut [u8]) {
        ensydo_kernel::random::Random::fill(&mut crate::host::HostRandom, dest);
    }

    fn on_status(&self, status: SyncStatus, _error: Option<&str>) {
        match status {
            SyncStatus::Syncing => self.status("syncing", None),
            SyncStatus::Idle => self.status("idle", None),
            // Told by `sync` once it has the error as JS (what TS passes).
            SyncStatus::Error => self.status_error.set(true),
        }
    }

    fn on_received(&self, records: &[Received]) {
        let f = self.on_received.borrow().clone();
        let Ok(f) = f.dyn_into::<js_sys::Function>() else {
            return;
        };
        if records.is_empty() {
            return;
        }
        let list = records
            .iter()
            .map(|r| {
                let mut entries = vec![
                    ("spaceId", r.space_id.as_str().into()),
                    ("id", r.id.as_str().into()),
                    ("before", opt_obj_out(r.before.as_ref())?),
                    ("after", obj_out(&r.after)?),
                ];
                if let Some(seq) = r.seq {
                    entries.push(("seq", num(seq)));
                }
                object(&entries)
            })
            .collect::<Result<js_sys::Array, JsValue>>();
        let called = list.and_then(|list| f.call1(&self.engine_js(), &list));
        if let Err(e) = called {
            console_warn(&"onReceived failed".into(), Some(&e));
        }
    }

    fn on_paused(&self, space_ids: &[String]) {
        Self::tell(
            self.on_paused.as_ref(),
            "onPaused",
            &string_array(space_ids),
        );
    }

    fn on_full(&self, space_ids: &[String]) {
        Self::tell(self.on_full.as_ref(), "onFull", &string_array(space_ids));
    }

    fn on_refused(&self, count: usize) {
        Self::tell(self.on_refused.as_ref(), "onRefused", &count.into());
    }

    fn on_look_only(&self, lists: &[LookOnly]) {
        match to_json(lists) {
            Ok(lists) => Self::tell(self.on_look_only.as_ref(), "onLookOnly", &lists),
            Err(e) => console_warn(&"onLookOnly failed".into(), Some(&e)),
        }
    }

    fn warn(&self, message: &str) {
        console_warn(&message.into(), None);
    }

    async fn open_records(&self, jobs: Vec<OpenJob>) -> Result<Vec<OpenResult>, ShellError> {
        let Some(f) = &self.open_records else {
            return Ok(ensydo_kernel::sync::open::open_records(&jobs, self.wall()));
        };
        let opened = async {
            let list = jobs
                .iter()
                .map(job_out)
                .collect::<Result<js_sys::Array, _>>()?;
            let results = resolve(f.call1(&JsValue::UNDEFINED, &list)?).await?;
            if let Some(packed) = results.dyn_ref::<js_sys::Uint8Array>() {
                // (Not what's wrong with them: they hold decrypted content.)
                return results_from_json(&packed.to_vec())
                    .ok_or_else(|| plain("openRecords gave bytes that aren't its results"));
            }
            js_sys::Array::from(&results)
                .iter()
                .map(|r| open_result_in(&r))
                .collect::<Result<Vec<_>, JsValue>>()
        };
        // What it threw fails the sync, and reaches its caller as itself.
        opened.await.map_err(|e| ShellError(self.thrown.keep(e)))
    }

    async fn before_merge(&self, held_ms: i64) -> Result<(), ShellError> {
        let Some(f) = &self.before_merge else {
            return Ok(());
        };
        #[expect(clippy::cast_precision_loss, reason = "ms of waiting, far below 2^53")]
        let held = JsValue::from(held_ms as f64);
        let done = match f.call1(&JsValue::UNDEFINED, &held) {
            Ok(p) => resolve(p).await,
            Err(e) => Err(e),
        };
        done.map(drop).map_err(|e| ShellError(self.thrown.keep(e)))
    }

    async fn pause_for_page(&self) {
        let _ = resolve(page_turn()).await;
    }
}

/// `SyncEngine`: keeps local records in sync with the server.
#[wasm_bindgen(js_name = "sync_engine__SyncEngine")]
pub struct SyncEngineJs {
    inner: Rc<Engine>,
}

/// A Promise of an engine call: its value as JS, its error as TS's.
fn run<F, Fut>(engine: &Rc<Engine>, f: F) -> js_sys::Promise
where
    F: FnOnce(Rc<Engine>) -> Fut,
    Fut: Future<Output = Result<JsValue, JsValue>> + 'static,
{
    with_history(engine.clone(), f(engine.clone()))
}

/// Starts storing the activity history of the edits so far, behind the call that made them and
/// without holding up its answer. Every call that may edit ends with it: until then the history is
/// in memory alone, and gone with the page; waiting for the next sync lost all of what was done
/// offline (HAGBfzv4).
pub(crate) fn store_history(e: &Rc<Engine>) {
    if e.history_waits() {
        let e = e.clone();
        wasm_bindgen_futures::spawn_local(async move {
            let _ = e.history_written().await;
        });
    }
}

/// A Promise of a call that may have edited something ([`store_history`]).
pub(crate) fn with_history<Fut>(e: Rc<Engine>, call: Fut) -> js_sys::Promise
where
    Fut: Future<Output = Result<JsValue, JsValue>> + 'static,
{
    promise(async move {
        let out = call.await;
        store_history(&e);
        out
    })
}

/// `{ create }` and `{ history }` options: `opts[name]`, or `undefined` without `opts`.
fn option(opts: &JsValue, name: &str) -> JsValue {
    if opts.is_object() {
        get(opts, name).unwrap_or(JsValue::UNDEFINED)
    } else {
        JsValue::UNDEFINED
    }
}

/// A `RecordRef` from JS.
fn ref_in(v: &JsValue) -> Result<RecordRef, JsValue> {
    let text = |name: &str| -> Result<String, JsValue> {
        Ok(get(v, name)?.as_string().unwrap_or_default())
    };
    Ok(RecordRef {
        space_id: text("spaceId")?,
        id: text("id")?,
        key_id: text("keyId")?,
    })
}

#[wasm_bindgen(js_class = "sync_engine__SyncEngine")]
impl SyncEngineJs {
    /// `SyncEngine.create(opts)`: a Promise of the engine.
    pub fn create(opts: JsValue) -> js_sys::Promise {
        promise(async move {
            let thrown = Rc::new(Thrown::default());
            let storage = JsStorage {
                obj: get(&opts, "storage")?,
                thrown: thrown.clone(),
            };
            let transport = Rc::new(TransportCell::new(get(&opts, "transport")?, &thrown));
            let shell = JsShell::new(&opts, &transport, &thrown);
            let transport = JsTransport(transport);
            let hold = get(&opts, "historyHoldMs")?;
            let options = Options {
                user_id: get(&opts, "userId")?.as_string().unwrap_or_default(),
                master_key: opt_key(&get(&opts, "masterKey")?)?,
                history_hold_ms: hold.as_f64().map(crate::host::ms).transpose()?,
                via: get(&opts, "via")?.as_string(),
            };
            let engine = Engine::create(storage, transport, shell, options)
                .await
                .map_err(|e| engine_error(&thrown, e))?;
            let inner = Rc::new(engine);
            let js = JsValue::from(Self {
                inner: inner.clone(),
            });
            *inner.shell.engine.borrow_mut() =
                Some(js_sys::WeakRef::new(js.unchecked_ref::<js_sys::Object>()));
            // (Opening finishes moves and deletions a closed app cut off.)
            store_history(&inner);
            Ok(js)
        })
    }

    /// `storage`
    #[wasm_bindgen(getter)]
    pub fn storage(&self) -> JsValue {
        self.inner.storage.obj.clone()
    }

    /// `transport` (TS's private field, which tests read and swap)
    #[wasm_bindgen(getter)]
    pub fn transport(&self) -> JsValue {
        self.inner.shell.transport.obj()
    }

    /// Swaps the transport (tests: the server goes offline).
    #[wasm_bindgen(setter)]
    pub fn set_transport(&self, transport: JsValue) {
        self.inner.shell.transport.set(transport);
    }

    /// `masterKey` (TS's private field, which tests read): as given to `create` or `unlock`.
    #[wasm_bindgen(getter, js_name = "masterKey")]
    pub fn master_key(&self) -> JsValue {
        self.inner.shell.master_key.borrow().clone()
    }

    /// `onReceived`
    #[wasm_bindgen(getter, js_name = "onReceived")]
    pub fn on_received(&self) -> JsValue {
        self.inner.shell.on_received.borrow().clone()
    }

    /// Sets `onReceived`.
    #[wasm_bindgen(setter, js_name = "onReceived")]
    pub fn set_on_received(&self, f: JsValue) {
        *self.inner.shell.on_received.borrow_mut() = f;
    }

    /// `pulled`: one object, which the app reads and zeroes, as TS's field; what the kernel
    /// counted since the last read is added to it.
    #[wasm_bindgen(getter)]
    pub fn pulled(&self) -> Result<JsValue, JsValue> {
        let taken = self.inner.take_pulled();
        let mut slot = self.inner.shell.pulled.borrow_mut();
        let o = match &*slot {
            Some(o) => o.clone(),
            None => {
                let o = object(&[
                    ("pages", 0.into()),
                    ("empty", 0.into()),
                    ("records", 0.into()),
                    ("applyMs", 0.into()),
                    ("applyMaxMs", 0.into()),
                ])?;
                *slot = Some(o.clone());
                o
            }
        };
        let had = |name: &str| get(&o, name).ok().and_then(|v| v.as_f64()).unwrap_or(0.0);
        #[expect(clippy::cast_precision_loss, reason = "counts far below 2^53")]
        let add = [
            ("pages", had("pages") + taken.pages as f64),
            ("empty", had("empty") + taken.empty as f64),
            ("records", had("records") + taken.records as f64),
            ("applyMs", had("applyMs") + taken.apply_ms),
            ("applyMaxMs", had("applyMaxMs").max(taken.apply_max_ms)),
        ];
        for (name, value) in add {
            js_sys::Reflect::set(&o, &name.into(), &value.into())?;
        }
        Ok(o)
    }

    /// `via`
    #[wasm_bindgen(getter)]
    pub fn via(&self) -> JsValue {
        self.inner
            .via
            .as_deref()
            .map_or(JsValue::UNDEFINED, JsValue::from)
    }

    /// `hlc`: `{ device, now(), latest() }`.
    #[wasm_bindgen(getter)]
    pub fn hlc(&self) -> Result<JsValue, JsValue> {
        let (a, b) = (self.inner.clone(), self.inner.clone());
        let now = Closure::<dyn Fn() -> String>::new(move || a.now()).into_js_value();
        let latest = Closure::<dyn Fn() -> JsValue>::new(move || {
            b.hlc_latest().map_or(JsValue::UNDEFINED, JsValue::from)
        })
        .into_js_value();
        object(&[
            ("device", self.inner.device().into()),
            ("now", now),
            ("latest", latest),
        ])
    }

    /// `personalSpace`
    #[wasm_bindgen(getter, js_name = "personalSpace")]
    pub fn personal_space(&self) -> String {
        self.inner.personal_space().to_owned()
    }

    /// `files`: throws where the transport has none.
    #[wasm_bindgen(getter)]
    pub fn files(&self) -> Result<JsValue, JsValue> {
        self.inner
            .files()
            .map(|f| f.obj.borrow().clone())
            .map_err(|e| fail(&self.inner, e))
    }

    /// `locked`
    #[wasm_bindgen(getter)]
    pub fn locked(&self) -> bool {
        self.inner.locked()
    }

    /// `unlock(masterKey)`
    pub fn unlock(&self, master_key: &JsValue) -> Result<(), JsValue> {
        let k = key(&opt_bytes(master_key).unwrap_or_default())?;
        *self.inner.shell.master_key.borrow_mut() = master_key.clone();
        self.inner.unlock(k);
        Ok(())
    }

    /// `idKey()`
    #[wasm_bindgen(js_name = "idKey")]
    pub fn id_key(&self) -> js_sys::Promise {
        run(&self.inner, |e| async move {
            let k = e.id_key().await.map_err(|x| fail(&e, x))?;
            Ok(bytes(k.as_slice()))
        })
    }

    /// `oldIdKey()`: `null` while locked.
    #[wasm_bindgen(js_name = "oldIdKey")]
    pub fn old_id_key(&self) -> js_sys::Promise {
        run(&self.inner, |e| async move {
            let k = e.old_id_key().map_err(|x| fail(&e, x))?;
            Ok(k.map_or(JsValue::NULL, |k| bytes(k.as_slice())))
        })
    }

    /// `listIdKey(listId, { create })`: `null` for none.
    #[wasm_bindgen(js_name = "listIdKey")]
    pub fn list_id_key(&self, list_id: String, opts: &JsValue) -> js_sys::Promise {
        let create = option(opts, "create").is_truthy();
        run(&self.inner, |e| async move {
            let k = e
                .list_id_key(&list_id, create)
                .await
                .map_err(|x| fail(&e, x))?;
            Ok(k.map_or(JsValue::NULL, |k| bytes(&k)))
        })
    }

    /// `spaceIdKey(spaceId, { create })`: `null` for none.
    #[wasm_bindgen(js_name = "spaceIdKey")]
    pub fn space_id_key(&self, space_id: String, opts: &JsValue) -> js_sys::Promise {
        let create = option(opts, "create").is_truthy();
        run(&self.inner, |e| async move {
            let k = e
                .space_id_key(&space_id, create)
                .await
                .map_err(|x| fail(&e, x))?;
            Ok(k.map_or(JsValue::NULL, |k| bytes(&k)))
        })
    }

    /// `identity()`: throws `LockedError` at once while locked, as TS does.
    pub fn identity(&self) -> Result<js_sys::Promise, JsValue> {
        let id = self.inner.identity().map_err(|x| fail(&self.inner, x))?;
        let value = object(&[
            ("publicKey", id.public_key.as_str().into()),
            ("secretKey", bytes(id.secret_key.as_slice())),
        ])?;
        Ok(js_sys::Promise::resolve(&value))
    }

    /// `kemIdentity()`: `{ kemPublicKey, kemSecretKey }`; throws `LockedError` at once while
    /// locked, as TS does.
    #[wasm_bindgen(js_name = "kemIdentity")]
    pub fn kem_identity(&self) -> Result<js_sys::Promise, JsValue> {
        let id = self
            .inner
            .kem_identity()
            .map_err(|x| fail(&self.inner, x))?;
        let value = object(&[
            ("kemPublicKey", id.public_key.as_str().into()),
            ("kemSecretKey", bytes(id.secret_key.as_slice())),
        ])?;
        Ok(js_sys::Promise::resolve(&value))
    }

    /// `shareIdentity()`: both key pairs, as `openFromUser` takes them. A rejected promise while
    /// locked (TS's is async).
    #[wasm_bindgen(js_name = "shareIdentity")]
    pub fn share_identity(&self) -> js_sys::Promise {
        let both = (|| {
            let id = self.inner.identity().map_err(|x| fail(&self.inner, x))?;
            let kem = self
                .inner
                .kem_identity()
                .map_err(|x| fail(&self.inner, x))?;
            object(&[
                ("publicKey", id.public_key.as_str().into()),
                ("secretKey", bytes(id.secret_key.as_slice())),
                ("kemPublicKey", kem.public_key.as_str().into()),
                ("kemSecretKey", bytes(kem.secret_key.as_slice())),
            ])
        })();
        settled(both)
    }

    /// `reminderKey()`: throws `LockedError` at once while locked.
    #[wasm_bindgen(js_name = "reminderKey")]
    pub fn reminder_key(&self) -> Result<js_sys::Promise, JsValue> {
        let k = self
            .inner
            .reminder_key()
            .map_err(|x| fail(&self.inner, x))?;
        Ok(js_sys::Promise::resolve(&bytes(k.as_slice())))
    }

    /// `oldReminderKey()`: throws `LockedError` at once while locked.
    #[wasm_bindgen(js_name = "oldReminderKey")]
    pub fn old_reminder_key(&self) -> Result<js_sys::Promise, JsValue> {
        let k = self
            .inner
            .old_reminder_key()
            .map_err(|x| fail(&self.inner, x))?;
        Ok(js_sys::Promise::resolve(&bytes(k.as_slice())))
    }

    /// `newApiKey(name)`: throws `LockedError` at once while locked.
    #[wasm_bindgen(js_name = "newApiKey")]
    pub fn new_api_key(&self, name: &str) -> Result<js_sys::Promise, JsValue> {
        let key = self
            .inner
            .new_api_key(name)
            .map_err(|x| fail(&self.inner, x))?;
        let value = object(&[
            ("apiKey", key.api_key.as_str().into()),
            ("id", key.id.as_str().into()),
            ("auth", key.auth.as_str().into()),
            ("sealed", to_js(&key.sealed)?),
            ("name", to_js(&key.name)?),
        ])?;
        Ok(js_sys::Promise::resolve(&value))
    }

    /// `apiKeyName(keyId, sealed)`: `null` when it doesn't open here.
    #[wasm_bindgen(js_name = "apiKeyName")]
    pub fn api_key_name(&self, key_id: &str, sealed: JsValue) -> Result<js_sys::Promise, JsValue> {
        let sealed = from_js(sealed)?;
        let name = self
            .inner
            .api_key_name(key_id, &sealed)
            .map_err(|x| fail(&self.inner, x))?;
        Ok(js_sys::Promise::resolve(
            &name.map_or(JsValue::NULL, JsValue::from),
        ))
    }

    /// `spaces()`
    pub fn spaces(&self) -> js_sys::Promise {
        run(&self.inner, |e| async move {
            to_json(&e.spaces().await.map_err(|x| fail(&e, x))?)
        })
    }

    /// `sharesTag()`: `undefined` for none.
    #[wasm_bindgen(js_name = "sharesTag")]
    pub fn shares_tag(&self) -> js_sys::Promise {
        run(&self.inner, |e| async move {
            let tag = e.shares_tag().await.map_err(|x| fail(&e, x))?;
            Ok(tag.map_or(JsValue::UNDEFINED, JsValue::from))
        })
    }

    /// `identityEpoch()`
    #[wasm_bindgen(js_name = "identityEpoch")]
    pub fn identity_epoch(&self) -> js_sys::Promise {
        run(&self.inner, |e| async move {
            let n = e.identity_epoch().await.map_err(|x| fail(&e, x))?;
            Ok(JsValue::from(n))
        })
    }

    /// For tests (no TS twin): gives the engine another identity key pair,
    /// `{ publicKey, secretKey }`, or its own again for `null` (packages/test-support
    /// `test-world.ts` `user({ old: true })`).
    #[wasm_bindgen(js_name = "giveIdentity")]
    pub fn give_identity(&self, keys: &JsValue) -> Result<(), JsValue> {
        if keys.is_null() || keys.is_undefined() {
            self.inner.give_identity(None);
            return Ok(());
        }
        let public_key = get(keys, "publicKey")?
            .as_string()
            .ok_or_else(|| js_sys::TypeError::new("publicKey isn't a string"))?;
        let secret = opt_bytes(&get(keys, "secretKey")?)
            .and_then(|b| <[u8; 32]>::try_from(b.as_slice()).ok())
            .ok_or_else(|| js_sys::TypeError::new("secretKey isn't 32 bytes"))?;
        self.inner
            .give_identity(Some(ensydo_kernel::keys::Identity {
                public_key,
                secret_key: zeroize::Zeroizing::new(secret),
            }));
        Ok(())
    }

    /// For tests: gives the engine an identity epoch in place of the stored one, or the stored
    /// one again for `null` (packages/test-support `test-world.ts` `user({ old: true })`).
    #[wasm_bindgen(js_name = "giveIdentityEpoch")]
    pub fn give_identity_epoch(&self, epoch: &JsValue) -> Result<(), JsValue> {
        let epoch = match epoch.as_f64() {
            None if epoch.is_null() || epoch.is_undefined() => None,
            None => return Err(js_sys::TypeError::new("the epoch isn't a number").into()),
            Some(n) => Some(
                u32::try_from(uint(n)?)
                    .map_err(|_| js_sys::RangeError::new("epoch out of range"))?,
            ),
        };
        self.inner.give_identity_epoch(epoch);
        Ok(())
    }

    /// `spaceKey(spaceId, version)`: `undefined` for none.
    #[wasm_bindgen(js_name = "spaceKey")]
    pub fn space_key(&self, space_id: String, version: f64) -> js_sys::Promise {
        run(&self.inner, |e| async move {
            let k = e
                .space_key(&space_id, uint(version)?)
                .await
                .map_err(|x| fail(&e, x))?;
            Ok(opt_key_out(k.as_ref().map(|k| k.as_slice())))
        })
    }

    /// `keyFor(keyId)` (TS's private method, which tests call): `undefined` for none.
    #[wasm_bindgen(js_name = "keyFor")]
    pub fn key_for(&self, key_id: String) -> js_sys::Promise {
        run(&self.inner, |e| async move {
            let k = e.key_for(&key_id).await.map_err(|x| fail(&e, x))?;
            Ok(opt_key_out(k.as_ref().map(|k| k.as_slice())))
        })
    }

    /// `personalRecord(id)`: `undefined` for none.
    #[wasm_bindgen(js_name = "personalRecord")]
    pub fn personal_record(&self, id: String) -> js_sys::Promise {
        run(&self.inner, |e| async move {
            let r = e.personal_record(&id).await.map_err(|x| fail(&e, x))?;
            r.as_ref().map_or(Ok(JsValue::UNDEFINED), record_out)
        })
    }

    /// `currentKeyId(spaceId)`: `undefined` for none.
    #[wasm_bindgen(js_name = "currentKeyId")]
    pub fn current_key_id(&self, space_id: String) -> js_sys::Promise {
        run(&self.inner, |e| async move {
            let k = e.current_key_id(&space_id).await.map_err(|x| fail(&e, x))?;
            Ok(k.map_or(JsValue::UNDEFINED, JsValue::from))
        })
    }

    /// `now()`
    pub fn now(&self) -> String {
        self.inner.now()
    }

    /// `after(previous)`
    pub fn after(&self, previous: &str) -> Result<String, JsValue> {
        self.inner.after(previous).map_err(|x| fail(&self.inner, x))
    }

    /// `editClock()`: `(previous) => previous < t ? t : after(previous)`, `t` now's timestamp.
    #[wasm_bindgen(js_name = "editClock")]
    pub fn edit_clock(&self) -> JsValue {
        let e = self.inner.clone();
        let t = e.now();
        Closure::<dyn Fn(JsValue) -> Result<String, JsValue>>::new(move |previous: JsValue| {
            let previous = js_string(&previous);
            if ensydo_kernel::js::cmp_utf16(&previous, &t).is_lt() {
                Ok(t.clone())
            } else {
                e.after(&previous).map_err(|x| fail(&e, x))
            }
        })
        .into_js_value()
    }

    /// `write(ref, fn)`: `fn(current, ref)` returns the new payload, synchronously.
    pub fn write(&self, r: &JsValue, f: js_sys::Function) -> js_sys::Promise {
        let refs = js_sys::Array::of1(r);
        // TS's `(cur) => fn(cur)`: `fn` gets the current payload only, not the ref. A closure, not
        // `new Function`: the app's CSP has no 'unsafe-eval'.
        let only_current =
            Closure::<dyn Fn(JsValue) -> Result<JsValue, JsValue>>::new(move |cur: JsValue| {
                f.call1(&JsValue::UNDEFINED, &cur)
            })
            .into_js_value()
            .unchecked_into::<js_sys::Function>();
        self.write_many(refs.into(), only_current, &JsValue::UNDEFINED)
    }

    /// `writeMany(refs, fn, { history })`: one storage transaction; what `fn` throws aborts it
    /// and is what the Promise rejects with.
    #[wasm_bindgen(js_name = "writeMany")]
    pub fn write_many(
        &self,
        refs: JsValue,
        f: js_sys::Function,
        opts: &JsValue,
    ) -> js_sys::Promise {
        let history = option(opts, "history");
        let history = history.is_undefined() || history.is_truthy();
        run(&self.inner, |e| async move {
            let list = if js_sys::Array::is_array(&refs) {
                js_sys::Array::from(&refs).to_vec()
            } else {
                Vec::new()
            };
            let mut originals: BTreeMap<String, JsValue> = BTreeMap::new();
            let mut parsed = Vec::with_capacity(list.len());
            for r in list {
                let rr = ref_in(&r)?;
                originals.insert(rr.id.clone(), r);
                parsed.push(rr);
            }
            let failed: RefCell<Option<JsValue>> = RefCell::new(None);
            let each = |cur: Option<&Obj>, r: &RecordRef| -> eng::Result<Obj> {
                let out = (|| -> Result<Obj, JsValue> {
                    let cur = cur.map_or(Ok(JsValue::UNDEFINED), obj_out)?;
                    let r = originals.get(&r.id).cloned().unwrap_or(JsValue::UNDEFINED);
                    let next = f.call2(&JsValue::UNDEFINED, &cur, &r)?;
                    match json_in(&next)? {
                        Value::Object(o) => Ok(o),
                        _ => Err(js_sys::TypeError::new("not a payload").into()),
                    }
                })();
                out.map_err(|err| {
                    let message = message_of(&err);
                    failed.borrow_mut().get_or_insert(err);
                    EngineError::Other(message)
                })
            };
            let done = e.write_many(&parsed, each, history).await;
            match done {
                Ok(()) => Ok(JsValue::UNDEFINED),
                Err(err) => Err(failed.into_inner().unwrap_or_else(|| fail(&e, err))),
            }
        })
    }

    /// `flushHistory()`
    #[wasm_bindgen(js_name = "flushHistory")]
    pub fn flush_history(&self) -> js_sys::Promise {
        run(&self.inner, |e| async move {
            Ok(e.flush_history().await.map_err(|x| fail(&e, x))?.into())
        })
    }

    /// `historyWritten()`
    #[wasm_bindgen(js_name = "historyWritten")]
    pub fn history_written(&self) -> js_sys::Promise {
        run(&self.inner, |e| async move {
            e.history_written().await.map_err(|x| fail(&e, x))?;
            Ok(JsValue::UNDEFINED)
        })
    }

    /// `purge(ids, { copied, copies })`
    pub fn purge(&self, ids: JsValue, opts: &JsValue) -> js_sys::Promise {
        let copied = option(opts, "copied");
        let copies = option(opts, "copies");
        run(&self.inner, |e| async move {
            let copied = records_in(&copied)?;
            e.purge(&strings(&ids), &copied, &strings(&copies))
                .await
                .map_err(|x| fail(&e, x))?;
            Ok(JsValue::UNDEFINED)
        })
    }

    /// `deleteSpace(spaceId)`
    #[wasm_bindgen(js_name = "deleteSpace")]
    pub fn delete_space(&self, space_id: String) -> js_sys::Promise {
        run(&self.inner, |e| async move {
            e.delete_space(&space_id).await.map_err(|x| fail(&e, x))?;
            Ok(JsValue::UNDEFINED)
        })
    }

    /// `rescued()`
    pub fn rescued(&self) -> js_sys::Promise {
        run(&self.inner, |e| async move {
            to_json(&e.rescued().await.map_err(|x| fail(&e, x))?)
        })
    }

    /// `forgetRescued(ids)`
    #[wasm_bindgen(js_name = "forgetRescued")]
    pub fn forget_rescued(&self, ids: JsValue) -> js_sys::Promise {
        run(&self.inner, |e| async move {
            e.forget_rescued(&strings(&ids))
                .await
                .map_err(|x| fail(&e, x))?;
            Ok(JsValue::UNDEFINED)
        })
    }

    /// `lookOnly()`
    #[wasm_bindgen(js_name = "lookOnly")]
    pub fn look_only(&self) -> js_sys::Promise {
        run(&self.inner, |e| async move {
            to_json(&e.look_only().await.map_err(|x| fail(&e, x))?)
        })
    }

    /// `forgetLookOnly(told)`
    #[wasm_bindgen(js_name = "forgetLookOnly")]
    pub fn forget_look_only(&self, told: JsValue) -> js_sys::Promise {
        run(&self.inner, |e| async move {
            let told: Vec<LookOnly> = serde_json::from_value(json_in(&told)?).map_err(plain)?;
            e.forget_look_only(&told).await.map_err(|x| fail(&e, x))?;
            Ok(JsValue::UNDEFINED)
        })
    }

    /// `backupRecords()`: `{ records, skipped }`.
    #[wasm_bindgen(js_name = "backupRecords")]
    pub fn backup_records(&self) -> js_sys::Promise {
        run(&self.inner, |e| async move {
            let b = e.backup_records().await.map_err(|x| fail(&e, x))?;
            object(&[
                // `ciphertext` as a `Uint8Array` (the kernel's type serializes it as numbers).
                (
                    "records",
                    b.records
                        .iter()
                        .map(|r| {
                            object(&[
                                ("space_id", r.space_id.as_str().into()),
                                ("id", r.id.as_str().into()),
                                ("key_id", r.key_id.as_str().into()),
                                ("ciphertext", bytes(&r.ciphertext)),
                            ])
                        })
                        .collect::<Result<js_sys::Array, _>>()?
                        .into(),
                ),
                ("skipped", num_usize(b.skipped)),
            ])
        })
    }

    /// `restoredAs(id, spaceId)`: the ID a backup's record has here, `null` without one.
    #[wasm_bindgen(js_name = "restoredAs")]
    pub fn restored_as(&self, id: String, space_id: String) -> js_sys::Promise {
        run(&self.inner, |e| async move {
            let to = e.restored_as(&id, &space_id).await;
            Ok(to
                .map_err(|x| fail(&e, x))?
                .map_or(JsValue::NULL, JsValue::from))
        })
    }

    /// `restoreBackup(records, backup, opts?)`: `{ restored, unchanged, skipped, spaces, items }`.
    #[wasm_bindgen(js_name = "restoreBackup")]
    pub fn restore_backup(
        &self,
        records: &JsValue,
        backup: &JsValue,
        opts: &JsValue,
    ) -> js_sys::Promise {
        // Bad input rejects, as TS's async method does.
        let input = || -> Result<_, JsValue> {
            let records = js_sys::Array::from(records)
                .iter()
                .map(|r| {
                    let text = |name: &str| -> Result<String, JsValue> {
                        get(&r, name)?
                            .as_string()
                            .ok_or_else(|| plain(format!("a backup record's {name} is no string")))
                    };
                    Ok(eng::BackupRecord {
                        space_id: text("space_id")?,
                        id: text("id")?,
                        key_id: text("key_id")?,
                        ciphertext: opt_bytes(&get(&r, "ciphertext")?).unwrap_or_default(),
                    })
                })
                .collect::<Result<Vec<_>, JsValue>>()?;
            let user_id = get(backup, "userId")?.as_string().unwrap_or_default();
            let mut spaces = indexmap::IndexMap::new();
            for s in js_sys::Array::from(&get(backup, "spaces")?).iter() {
                let id = get(&s, "id")?.as_string().unwrap_or_default();
                let space: eng::BackupSpace = serde_json::from_value(json_in(&s)?)
                    .map_err(|e| plain(format!("a backup space: {e}")))?;
                spaces.insert(id, space);
            }
            let backup = eng::BackupInfo { user_id, spaces };
            let opts = if opts.is_object() {
                eng::RestoreOptions {
                    master_key: opt_bytes(&get(opts, "masterKey")?)
                        .map(|b| key(&b))
                        .transpose()?,
                    join: get(opts, "join")?.is_truthy(),
                    keep: false,
                }
            } else {
                eng::RestoreOptions::default()
            };
            Ok((records, backup, opts))
        };
        let (records, backup, opts) = match input() {
            Ok(x) => x,
            Err(e) => return settled(Err(e)),
        };
        run(&self.inner, |e| async move {
            let r = e
                .restore_backup(&records, &backup, &opts)
                .await
                .map_err(|x| fail(&e, x))?;
            object(&[
                ("restored", num_usize(r.restored)),
                ("unchanged", num_usize(r.unchanged)),
                ("skipped", num_usize(r.skipped)),
                ("spaces", to_js(&r.spaces)?),
                ("items", to_js(&r.items)?),
            ])
        })
    }

    /// `movedIds(from)`: the ids a restore of `from`'s backup gave here, or null.
    #[wasm_bindgen(js_name = "movedIds")]
    pub fn moved_ids(&self, from: String) -> js_sys::Promise {
        run(&self.inner, |e| async move {
            match e.moved_ids(&from).await.map_err(|x| fail(&e, x))? {
                Some(ids) => to_js(&ids),
                None => Ok(JsValue::NULL),
            }
        })
    }

    /// `rememberMoved(from, ids)`: `movedIds` of an earlier store of this account.
    #[wasm_bindgen(js_name = "rememberMoved")]
    pub fn remember_moved(&self, from: String, ids: &JsValue) -> js_sys::Promise {
        let ids = match json_in(ids)
            .and_then(|v| serde_json::from_value(v).map_err(|e| plain(format!("moved ids: {e}"))))
        {
            Ok(ids) => ids,
            Err(e) => return settled(Err(e)),
        };
        run(&self.inner, |e| async move {
            e.remember_moved(&from, ids)
                .await
                .map_err(|x| fail(&e, x))?;
            Ok(JsValue::UNDEFINED)
        })
    }

    /// `pulledAll()`
    #[wasm_bindgen(js_name = "pulledAll")]
    pub fn pulled_all(&self) -> js_sys::Promise {
        run(&self.inner, |e| async move {
            Ok(e.pulled_all().await.map_err(|x| fail(&e, x))?.into())
        })
    }

    /// `cursors()`
    pub fn cursors(&self) -> js_sys::Promise {
        run(&self.inner, |e| async move {
            let c = e.cursors().await.map_err(|x| fail(&e, x))?;
            json_out(&Value::Object(c))
        })
    }

    /// `sync()`: rejects with what failed it, which `onStatus('error', …)` got too, and so do the
    /// calls that came in during it (the same value: [`engine_error`]).
    pub fn sync(&self) -> js_sys::Promise {
        run(&self.inner, |e| async move {
            match e.sync().await {
                Ok(()) => Ok(JsValue::UNDEFINED),
                Err(err) => {
                    let js = fail(&e, err);
                    if e.shell.status_error.replace(false) {
                        e.shell.status("error", Some(&js));
                    }
                    Err(js)
                }
            }
        })
    }

    /// `hasChangesToPush()`
    #[wasm_bindgen(js_name = "hasChangesToPush")]
    pub fn has_changes_to_push(&self) -> js_sys::Promise {
        run(&self.inner, |e| async move {
            Ok(e.has_changes_to_push()
                .await
                .map_err(|x| fail(&e, x))?
                .into())
        })
    }

    /// `epoch()`: `undefined` for none.
    pub fn epoch(&self) -> js_sys::Promise {
        run(&self.inner, |e| async move {
            let epoch = e.epoch().await.map_err(|x| fail(&e, x))?;
            Ok(epoch.map_or(JsValue::UNDEFINED, JsValue::from))
        })
    }

    /// `filesAfterRestart()`
    #[wasm_bindgen(js_name = "filesAfterRestart")]
    pub fn files_after_restart(&self) -> js_sys::Promise {
        run(&self.inner, |e| async move {
            Ok(e.files_after_restart()
                .await
                .map_err(|x| fail(&e, x))?
                .into())
        })
    }

    /// `filesRestored()`
    #[wasm_bindgen(js_name = "filesRestored")]
    pub fn files_restored(&self) -> js_sys::Promise {
        run(&self.inner, |e| async move {
            e.files_restored().await.map_err(|x| fail(&e, x))?;
            Ok(JsValue::UNDEFINED)
        })
    }

    /// `filesToCheck()`
    #[wasm_bindgen(js_name = "filesToCheck")]
    pub fn files_to_check(&self) -> js_sys::Promise {
        run(&self.inner, |e| async move {
            to_json(&e.files_to_check().await.map_err(|x| fail(&e, x))?)
        })
    }

    /// `staleKeyCount(spaceId)`
    #[wasm_bindgen(js_name = "staleKeyCount")]
    pub fn stale_key_count(&self, space_id: String) -> js_sys::Promise {
        run(&self.inner, |e| async move {
            let n = e
                .stale_key_count(&space_id)
                .await
                .map_err(|x| fail(&e, x))?;
            Ok(num_usize(n))
        })
    }

    /// `reencrypt(spaceId, max = REENCRYPT_STEP)`
    pub fn reencrypt(&self, space_id: String, max: &JsValue) -> js_sys::Promise {
        let max = max.as_f64();
        run(&self.inner, |e| async move {
            let max = match max {
                Some(m) => usize::try_from(uint(m)?).unwrap_or(usize::MAX),
                None => eng::REENCRYPT_STEP,
            };
            let n = e.reencrypt(&space_id, max).await.map_err(|x| fail(&e, x))?;
            Ok(num_usize(n))
        })
    }

    /// `profileKey(spaceId)`: `undefined` for none.
    #[wasm_bindgen(js_name = "profileKey")]
    pub fn profile_key(&self, space_id: String) -> js_sys::Promise {
        run(&self.inner, |e| async move {
            let k = e.profile_key(&space_id).await.map_err(|x| fail(&e, x))?;
            Ok(opt_key_out(k.as_ref().map(|k| k.as_slice())))
        })
    }

    /// `profileSourced(spaceId)`
    #[wasm_bindgen(js_name = "profileSourced")]
    pub fn profile_sourced(&self, space_id: String) -> js_sys::Promise {
        run(&self.inner, |e| async move {
            Ok(e.profile_sourced(&space_id)
                .await
                .map_err(|x| fail(&e, x))?
                .into())
        })
    }
}

/// A storage on its own, for the module functions that take one.
fn storage_of(storage: JsValue) -> (JsStorage, Rc<Thrown>) {
    let thrown = Rc::new(Thrown::default());
    (
        JsStorage {
            obj: storage,
            thrown: thrown.clone(),
        },
        thrown,
    )
}

/// `storedSpaces(storage)`
#[wasm_bindgen(js_name = "sync_engine__storedSpaces")]
pub fn stored_spaces(storage: JsValue) -> js_sys::Promise {
    promise(async move {
        let (s, thrown) = storage_of(storage);
        let spaces = eng::stored_spaces(&s)
            .await
            .map_err(|e| engine_error(&thrown, e))?;
        to_json(&spaces)
    })
}

/// `storedIdKey(storage)`: `null` for none.
#[wasm_bindgen(js_name = "sync_engine__storedIdKey")]
pub fn stored_id_key(storage: JsValue) -> js_sys::Promise {
    promise(async move {
        let (s, thrown) = storage_of(storage);
        let k = eng::stored_id_key(&s)
            .await
            .map_err(|e| engine_error(&thrown, e))?;
        Ok(k.map_or(JsValue::NULL, |k| bytes(&k)))
    })
}

/// `unsyncedChanges(storage)`
#[wasm_bindgen(js_name = "sync_engine__unsyncedChanges")]
pub fn unsynced_changes(storage: JsValue) -> js_sys::Promise {
    promise(async move {
        let (s, thrown) = storage_of(storage);
        let n = eng::unsynced_changes(&s)
            .await
            .map_err(|e| engine_error(&thrown, e))?;
        Ok(num_usize(n))
    })
}

/// `spaceKeyId(spaceId, version)`: `"<space id>:<version>"`.
#[wasm_bindgen(js_name = "sync_engine__spaceKeyId")]
pub fn space_key_id(space_id: &str, version: &JsValue) -> String {
    match version.as_f64().and_then(|v| uint(v).ok()) {
        Some(v) => eng::space_key_id(space_id, v),
        // A version that isn't a count: as JS's template string writes it.
        None => format!("{space_id}:{}", js_string(version)),
    }
}

/// `parseKeyId(keyId)`: `{ spaceId, version }`, `undefined` for a key ID that isn't one.
#[wasm_bindgen(js_name = "sync_engine__parseKeyId")]
pub fn parse_key_id(key_id: &str) -> Result<JsValue, JsValue> {
    match eng::parse_key_id(key_id) {
        Some((space_id, version)) => {
            object(&[("spaceId", space_id.into()), ("version", num(version))])
        }
        None => Ok(JsValue::UNDEFINED),
    }
}

/// What the repo binding (`bind/repo.rs`) needs of the engine's: the kernel's engine behind a
/// JS one, its errors as TS's, and a JS callback's throw carried through the kernel.
impl SyncEngineJs {
    /// The kernel's engine.
    pub(crate) fn engine(&self) -> Rc<Engine> {
        self.inner.clone()
    }
}

/// An engine call's error as JS ([`fail`]).
pub(crate) fn error_of(e: &Engine, err: EngineError) -> JsValue {
    fail(e, err)
}

/// Where the engine keeps what its JS callbacks threw: a JS object the engine's caller hands
/// beside it (an API client) keeps there too, so [`error_of`] gives the JS value back.
pub(crate) fn thrown_of(e: &Engine) -> Rc<Thrown> {
    e.shell.thrown.clone()
}

/// What a JS callback threw, as the kernel's error: [`error_of`] gives the JS value back.
pub(crate) fn carry(e: &Engine, thrown: JsValue) -> EngineError {
    EngineError::Other(e.shell.thrown.keep(thrown))
}

/// `LocalRecord[]` from JS, `None` for `undefined` or `null` ([`record_in`]).
pub(crate) fn records_from_js(v: &JsValue) -> Result<Option<Vec<LocalRecord>>, JsValue> {
    if v.is_undefined() || v.is_null() {
        return Ok(None);
    }
    js_sys::Array::from(v)
        .iter()
        .map(|r| record_in(&r))
        .collect::<Result<_, _>>()
        .map(Some)
}

/// A `LocalRecord` from JS ([`record_in`]).
pub(crate) fn record_from_js(v: &JsValue) -> Result<LocalRecord, JsValue> {
    record_in(v)
}

/// A `LocalRecord` as JS ([`record_out`]).
pub(crate) fn record_js(r: &LocalRecord) -> Result<JsValue, JsValue> {
    record_out(r)
}
