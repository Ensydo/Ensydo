//! `view-links.ts` on `ensydo-kernel`'s `view_links`. A `LinkSharer` crosses as the JS object
//! it is: its `engine` is the WASM engine (`bind/sync.rs`), its `links` API and `people` are
//! called as JS, and what they throw reaches the caller as the same value. Randomness and the
//! clock come from the host (`host.ts`), as in TS.
//! A flow that rotates the list's key (turning a link off, one gone from the server) runs
//! nesting.ts's `rotateListKey` on the same object (`bind/nesting.rs`).

use std::cell::RefCell;
use std::rc::Rc;

use ensydo_kernel::merge::Obj;
use ensydo_kernel::sync::engine::EngineError;
use ensydo_kernel::view_links::{
    self as kernel, LinkSharer, ViewLinkContent, ViewLinkCreate, ViewLinkError, ViewLinkUpdate,
    ViewRecord,
};
use serde_json::Value;
use wasm_bindgen::prelude::*;

use super::nesting::JsSharer;
use super::sync::{
    Engine, JsShell, JsStorage, JsTransport, SyncEngineJs, carry, error_of, record_js,
};
use crate::convert::vali_error;
use crate::convert::{
    bytes, call, error, get, items, json_in, json_out, object, plain, promise, resolve, uint,
};
use crate::host::HostRandom;

thread_local! {
    /// The engine an engine object last handed over ([`engine_in`]).
    static HANDED: RefCell<Option<Rc<Engine>>> = const { RefCell::new(None) };
}

#[wasm_bindgen(js_class = "sync_engine__SyncEngine")]
impl SyncEngineJs {
    /// Hands the engine to a binding that got it inside another object (a `Sharer`'s
    /// `engine`): JS can't pass a WASM object's reference any other way. Not TS's.
    #[wasm_bindgen(js_name = "__kernelEngine")]
    pub fn hand_over(&self) {
        HANDED.with(|h| *h.borrow_mut() = Some(self.engine()));
    }
}

/// The kernel's engine behind a JS engine object (a `Sharer`'s `engine`).
pub(crate) fn engine_in(value: &JsValue) -> Result<Rc<Engine>, JsValue> {
    HANDED.with(|h| h.borrow_mut().take());
    call(value, "__kernelEngine", &[])
        .map_err(|_| plain("engine: not the WASM sync engine (crates/ensydo-wasm)"))?;
    HANDED
        .with(|h| h.borrow_mut().take())
        .ok_or_else(|| plain("engine: not the WASM sync engine (crates/ensydo-wasm)"))
}

/// A JS `LinkSharer`.
struct JsLinkSharer {
    engine: Rc<Engine>,
    obj: JsValue,
    me: String,
}

impl JsLinkSharer {
    fn new(obj: &JsValue) -> Result<Self, JsValue> {
        Ok(Self {
            engine: engine_in(&get(obj, "engine")?)?,
            me: get(obj, "me")?.as_string().unwrap_or_default(),
            obj: obj.clone(),
        })
    }

    /// Awaits `this.links[name](...args)`; a throw is carried as the kernel's error.
    async fn links(&self, name: &str, args: &[&JsValue]) -> Result<JsValue, EngineError> {
        let links = get(&self.obj, "links").map_err(|e| carry(&self.engine, e))?;
        let r = call(&links, name, args).map_err(|e| carry(&self.engine, e))?;
        resolve(r).await.map_err(|e| carry(&self.engine, e))
    }

    fn fail(&self, err: EngineError) -> JsValue {
        error_of(&self.engine, err)
    }
}

impl LinkSharer for JsLinkSharer {
    type St = JsStorage;
    type T = JsTransport;
    type Sh = JsShell;

    fn engine(&self) -> &Engine {
        &self.engine
    }

    fn me(&self) -> &str {
        &self.me
    }

    async fn people(&self, list_id: &str) -> Result<Vec<Obj>, EngineError> {
        let e = &self.engine;
        let r = call(&self.obj, "people", &[&list_id.into()]).map_err(|x| carry(e, x))?;
        let r = resolve(r).await.map_err(|x| carry(e, x))?;
        items(&r)
            .map_err(|x| carry(e, x))?
            .iter()
            .map(|p| match json_in(p).map_err(|x| carry(e, x))? {
                Value::Object(o) => Ok(o),
                _ => Err(EngineError::Other("A person isn't an object".into())),
            })
            .collect()
    }

    async fn link_exists(&self, space_id: &str) -> Result<bool, EngineError> {
        let r = self.links("get", &[&space_id.into()]).await?;
        Ok(r.is_truthy())
    }

    async fn create_link(&self, space_id: &str, req: &ViewLinkCreate) -> Result<(), EngineError> {
        let expires = req
            .expires_at
            .as_deref()
            .map_or(JsValue::NULL, JsValue::from);
        let req = object(&[
            ("id", req.id.as_str().into()),
            ("token", req.token.as_str().into()),
            ("sealed", req.sealed.as_str().into()),
            ("expiresAt", expires),
        ])
        .map_err(|x| carry(&self.engine, x))?;
        self.links("create", &[&space_id.into(), &req]).await?;
        Ok(())
    }

    async fn update_link(&self, space_id: &str, req: &ViewLinkUpdate) -> Result<bool, EngineError> {
        let mut entries = Vec::new();
        if let Some(sealed) = &req.sealed {
            entries.push(("sealed", JsValue::from(sealed.as_str())));
        }
        if let Some(expires) = &req.expires_at {
            entries.push((
                "expiresAt",
                expires.as_deref().map_or(JsValue::NULL, JsValue::from),
            ));
        }
        let req = object(&entries).map_err(|x| carry(&self.engine, x))?;
        Ok(self
            .links("update", &[&space_id.into(), &req])
            .await?
            .is_truthy())
    }

    async fn remove_link(&self, space_id: &str) -> Result<(), EngineError> {
        self.links("remove", &[&space_id.into()]).await?;
        Ok(())
    }

    async fn rotate_list_key(&self, list_id: &str) -> Result<(), EngineError> {
        let s = JsSharer::new(&self.obj).map_err(|e| carry(&self.engine, e))?;
        ensydo_kernel::nesting::rotate_list_key(&s, list_id)
            .await
            .map_err(|e| s.engine_error(e))
    }
}

/// A `ViewLinkError` of the core's class.
fn link_error(e: ViewLinkError) -> JsValue {
    error("ViewLinkError", e.reason())
}

/// A string or `null`/`undefined` as `None`.
fn opt_text(value: &JsValue) -> Option<String> {
    value.as_string()
}

/// A `ViewLinkContent` from JS, as handed in. What isn't of the schema's types throws valibot's
/// `ValiError`, as `v.parse` does; the value checks come with sealing.
fn content_in(value: &JsValue) -> Result<ViewLinkContent, JsValue> {
    let bad = |what: &str| vali_error(&format!("Invalid view link content: {what}"));
    let text = |v: &JsValue, name: &str| -> Result<String, JsValue> {
        get(v, name)?.as_string().ok_or_else(|| bad(name))
    };
    let list = |name: &str| -> Result<Vec<JsValue>, JsValue> {
        let v = get(value, name)?;
        if !js_sys::Array::is_array(&v) {
            return Err(bad(name));
        }
        items(&v)
    };
    let keys = list("keys")?
        .iter()
        .map(|k| {
            let version = get(k, "version")?
                .as_f64()
                .filter(|n| n.fract() == 0.0 && *n >= 1.0)
                .ok_or_else(|| bad("keys"))?;
            Ok((uint(version)?, text(k, "key")?))
        })
        .collect::<Result<Vec<_>, JsValue>>()?;
    let people = list("people")?
        .iter()
        .map(|p| match json_in(p)? {
            Value::Object(o) => Ok(o),
            _ => Err(bad("people")),
        })
        .collect::<Result<Vec<_>, JsValue>>()?;
    let layout = get(value, "layout")?;
    let layout = if layout.is_undefined() {
        None
    } else {
        Some(layout.as_string().ok_or_else(|| bad("layout"))?)
    };
    Ok(ViewLinkContent {
        list: text(value, "list")?,
        link: text(value, "link")?,
        owner: text(value, "owner")?,
        keys,
        people,
        layout,
    })
}

/// `viewLinkSecret(fragment)`: a Promise of the secret's bytes, or `null`.
#[wasm_bindgen(js_name = "view_links__viewLinkSecret")]
pub fn view_link_secret(fragment: &str) -> js_sys::Promise {
    let out = kernel::view_link_secret(fragment).map_or(JsValue::NULL, |k| bytes(&k));
    js_sys::Promise::resolve(&out)
}

/// `newViewLink()`: a Promise of `{ link, token, secret }`.
#[wasm_bindgen(js_name = "view_links__newViewLink")]
pub fn new_view_link() -> Result<js_sys::Promise, JsValue> {
    let l = kernel::new_view_link(&mut HostRandom);
    let out = object(&[
        ("link", l.link.into()),
        ("token", l.token.into()),
        ("secret", l.secret.into()),
    ])?;
    Ok(js_sys::Promise::resolve(&out))
}

/// `viewLinkUrl(origin, token, secret)`
#[wasm_bindgen(js_name = "view_links__viewLinkUrl")]
#[must_use]
pub fn view_link_url(origin: &str, token: &str, secret: &str) -> String {
    kernel::view_link_url(origin, token, secret)
}

/// `sealViewLink(secret, content)`: a Promise of the blob.
#[wasm_bindgen(js_name = "view_links__sealViewLink")]
pub fn seal_view_link(secret: &str, content: &JsValue) -> js_sys::Promise {
    let sealed = content_in(content).and_then(|c| {
        kernel::seal_view_link(secret, &c, &mut HostRandom)
            .map(JsValue::from)
            .map_err(|e| match e {
                kernel::SealError::Link(e) => link_error(e),
                kernel::SealError::Invalid(m) => vali_error(&m),
            })
    });
    crate::convert::settled(sealed)
}

/// `openViewLink(secret, sealed, { space, link })`: a Promise of the content.
#[wasm_bindgen(js_name = "view_links__openViewLink")]
pub fn open_view_link(secret: &JsValue, sealed: &JsValue, at: &JsValue) -> js_sys::Promise {
    let opened = (|| {
        let secret = crate::convert::opt_bytes(secret).unwrap_or_default();
        let sealed = sealed.as_string().unwrap_or_default();
        let space = get(at, "space")?.as_string().unwrap_or_default();
        let link = get(at, "link")?.as_string().unwrap_or_default();
        let content =
            kernel::open_view_link(&secret, &sealed, &space, &link).map_err(link_error)?;
        json_out(&content.to_json())
    })();
    crate::convert::settled(opened)
}

/// `openViewRecords(content, records)`: a Promise of local records.
#[wasm_bindgen(js_name = "view_links__openViewRecords")]
pub fn open_view_records(content: &JsValue, records: &JsValue) -> js_sys::Promise {
    let out = (|| {
        let content = content_in(content)?;
        let records = items(records)?
            .iter()
            .map(|r| {
                let text = |name: &str| -> Result<String, JsValue> {
                    Ok(get(r, name)?.as_string().unwrap_or_default())
                };
                Ok(ViewRecord {
                    id: text("id")?,
                    key_id: text("key_id")?,
                    seq: uint(get(r, "seq")?.as_f64().unwrap_or(0.0))?,
                    ciphertext: text("ciphertext")?,
                })
            })
            .collect::<Result<Vec<_>, JsValue>>()?;
        let now = crate::host::ms(crate::host::now())?;
        let list = js_sys::Array::new();
        for r in kernel::open_view_records(&content, &records, now) {
            list.push(&record_js(&r)?);
        }
        Ok(list.into())
    })();
    crate::convert::settled(out)
}

/// `viewLinkOf(engine, listId)`: a Promise of the link record's fields, or `null`.
#[wasm_bindgen(js_name = "view_links__viewLinkOf")]
pub fn view_link_of(engine: &SyncEngineJs, list_id: String) -> js_sys::Promise {
    let e = engine.engine();
    promise(async move {
        match kernel::view_link_of(&e, &list_id).await {
            Ok(Some(f)) => json_out(&Value::Object(f)),
            Ok(None) => Ok(JsValue::NULL),
            Err(err) => Err(error_of(&e, err)),
        }
    })
}

/// A Promise of a flow on a JS `LinkSharer`.
fn with_sharer<F, Fut>(s: &JsValue, f: F) -> js_sys::Promise
where
    F: FnOnce(Rc<JsLinkSharer>) -> Fut + 'static,
    Fut: Future<Output = Result<JsValue, EngineError>> + 'static,
{
    let s = JsLinkSharer::new(s).map(Rc::new);
    promise(async move {
        let s = s?;
        let out = f(s.clone()).await;
        super::sync::store_history(&s.engine);
        out.map_err(|e| s.fail(e))
    })
}

/// `createViewLink(s, listId, expiresAt, layout?)`: a Promise of `{ token, secret }`.
#[wasm_bindgen(js_name = "view_links__createViewLink")]
pub fn create_view_link(
    s: &JsValue,
    list_id: String,
    expires_at: &JsValue,
    layout: &JsValue,
) -> js_sys::Promise {
    let expires_at = opt_text(expires_at);
    let layout = opt_text(layout).filter(|l| !l.is_empty());
    with_sharer(s, move |s| async move {
        let (token, secret) = kernel::create_view_link(&*s, &list_id, expires_at, layout).await?;
        object(&[("token", token.into()), ("secret", secret.into())])
            .map_err(|x| carry(&s.engine, x))
    })
}

/// `setViewLinkExpiry(s, listId, expiresAt)`
#[wasm_bindgen(js_name = "view_links__setViewLinkExpiry")]
pub fn set_view_link_expiry(s: &JsValue, list_id: String, expires_at: &JsValue) -> js_sys::Promise {
    let expires_at = opt_text(expires_at);
    with_sharer(s, move |s| async move {
        kernel::set_view_link_expiry(&*s, &list_id, expires_at).await?;
        Ok(JsValue::UNDEFINED)
    })
}

/// `setViewLinkLayout(s, listId, layout)`
#[wasm_bindgen(js_name = "view_links__setViewLinkLayout")]
pub fn set_view_link_layout(s: &JsValue, list_id: String, layout: String) -> js_sys::Promise {
    with_sharer(s, move |s| async move {
        kernel::set_view_link_layout(&*s, &list_id, &layout).await?;
        Ok(JsValue::UNDEFINED)
    })
}

/// `turnOffViewLink(s, listId)`
#[wasm_bindgen(js_name = "view_links__turnOffViewLink")]
pub fn turn_off_view_link(s: &JsValue, list_id: String) -> js_sys::Promise {
    with_sharer(s, move |s| async move {
        kernel::turn_off_view_link(&*s, &list_id).await?;
        Ok(JsValue::UNDEFINED)
    })
}

/// `viewLinkHandedOver(engine, listId)`
#[wasm_bindgen(js_name = "view_links__viewLinkHandedOver")]
pub fn view_link_handed_over(engine: &SyncEngineJs, list_id: String) -> js_sys::Promise {
    let e = engine.engine();
    promise(async move {
        kernel::view_link_handed_over(&e, &list_id)
            .await
            .map_err(|err| error_of(&e, err))?;
        Ok(JsValue::UNDEFINED)
    })
}

/// `maintainViewLinks(s, now = currentTime())`: a Promise of how many links changed.
#[wasm_bindgen(js_name = "view_links__maintainViewLinks")]
pub fn maintain_view_links(s: &JsValue, now: &JsValue) -> js_sys::Promise {
    let now = super::repo::time_ms(now);
    with_sharer(s, move |s| async move {
        let n = kernel::maintain_view_links(&*s, now).await?;
        Ok(JsValue::from(n))
    })
}
