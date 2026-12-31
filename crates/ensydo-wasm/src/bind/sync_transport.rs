//! `sync/transport.ts`: `fetchTransport` on `ensydo-kernel`'s `sync::transport`, which builds the
//! requests, reads the answers and decides each upload's retries; here only what a browser does:
//! `fetch`, the `UploadLike` for progress, `setTimeout`, `Date.now()` and `navigator.onLine`
//! (all read from the global at call time, so a test's fake timers and stubs reach Rust).
//!
//! What `fetch` or the upload throws reaches the caller as the same JS value; a failed answer
//! becomes the core's `HttpError`.

use std::cell::Cell;
use std::rc::Rc;

use ensydo_kernel::sync::transport::{
    self as tr, Body, FileRef, HttpRequest, Method, TransportError, UploadStep, Uploads,
};
use ensydo_types::protocol::{
    ForgetRequest, ForgetResponse, PullResponse, PushRequest, PushResponse,
};
use serde::Serialize;
use wasm_bindgen::closure::Closure;
use wasm_bindgen::prelude::*;

use crate::convert::{bytes, call, error_args, from_js, get, object, plain, promise, resolve};

/// What one `fetchTransport` keeps: its base, `fetch`, the upload, and its uploads' pause.
struct Fetcher {
    base: String,
    fetch: js_sys::Function,
    upload: Option<js_sys::Function>,
    uploads: Cell<Uploads>,
}

/// A failure: the kernel's reading of it, and the JS value to throw.
struct Failed {
    err: TransportError,
    js: JsValue,
}

/// The core's `HttpError(status, code?)`.
fn http_error(status: u16, code: Option<&str>) -> Failed {
    let err = TransportError::Http {
        status,
        code: code.map(str::to_owned),
    };
    let code = code.map_or(JsValue::UNDEFINED, JsValue::from);
    let js = error_args(
        "HttpError",
        &[JsValue::from(status), code],
        &err.to_string(),
    );
    Failed { err, js }
}

/// What `fetch` or the upload threw, as `transient` reads it: `TypeError`, `TimeoutError` and
/// `AbortError` may pass by themselves; an `HttpError` by its status.
fn thrown(js: JsValue) -> Failed {
    let message = get(&js, "message")
        .ok()
        .and_then(|m| m.as_string())
        .unwrap_or_default();
    let name = get(&js, "name").ok().and_then(|n| n.as_string());
    let status = get(&js, "status").ok().and_then(|s| s.as_f64());
    let err = if js.is_instance_of::<js_sys::TypeError>()
        || (matches!(name.as_deref(), Some("TimeoutError" | "AbortError"))
            && js.is_instance_of::<js_sys::Error>())
    {
        TransportError::Network(message)
    } else if let (Some("HttpError"), Some(status)) = (name.as_deref(), status) {
        TransportError::Http {
            status: status_of(status),
            code: get(&js, "code").ok().and_then(|c| c.as_string()),
        }
    } else {
        TransportError::Other(message)
    };
    Failed { err, js }
}

fn status_of(n: f64) -> u16 {
    u16::try_from(crate::host::ms(n).unwrap_or(0)).unwrap_or(0)
}

/// `res.status`.
fn status(res: &JsValue) -> u16 {
    get(res, "status")
        .ok()
        .and_then(|s| s.as_f64())
        .map_or(0, status_of)
}

/// `res.ok`.
fn is_ok(res: &JsValue) -> bool {
    get(res, "ok").ok().is_some_and(|o| o.is_truthy())
}

/// Awaits `p`, a rejection as [`thrown`].
async fn wait(p: Result<JsValue, JsValue>) -> Result<JsValue, Failed> {
    match p {
        Ok(p) => resolve(p).await.map_err(thrown),
        Err(e) => Err(thrown(e)),
    }
}

/// `failure(res)`: an `HttpError` with the `error` of its JSON body if it has one.
async fn failure(res: &JsValue) -> Failed {
    let body = match call(res, "json", &[]) {
        Ok(p) => resolve(p).await.unwrap_or(JsValue::NULL),
        Err(_) => JsValue::NULL,
    };
    let code = if body.is_object() {
        get(&body, "error").ok().and_then(|e| e.as_string())
    } else {
        None
    };
    http_error(status(res), code.as_deref())
}

/// A request's `init`, as TS writes it (no `method` for a GET). `body`: an upload's bytes, the JS
/// array they came in, instead of the request's.
fn init(req: &HttpRequest, credentials: bool, body: Option<&JsValue>) -> Result<JsValue, JsValue> {
    let mut entries: Vec<(&str, JsValue)> = Vec::new();
    if credentials {
        entries.push(("credentials", "same-origin".into()));
    }
    if req.method != Method::Get {
        entries.push(("method", req.method.as_str().into()));
    }
    if !req.headers.is_empty() {
        let headers: Vec<(&str, JsValue)> = req
            .headers
            .iter()
            .map(|(k, v)| (*k, JsValue::from(v.as_str())))
            .collect();
        entries.push(("headers", object(&headers)?));
    }
    match (body, &req.body) {
        (Some(b), _) => entries.push(("body", b.clone())),
        (None, Body::None) => {}
        (None, Body::Bytes(b)) => entries.push(("body", bytes(b))),
        (None, Body::Text(t)) => entries.push(("body", t.as_str().into())),
    }
    object(&entries)
}

/// `globalThis.navigator?.onLine === false`.
fn offline() -> bool {
    get(&js_sys::global(), "navigator")
        .ok()
        .filter(JsValue::is_object)
        .and_then(|n| get(&n, "onLine").ok())
        .is_some_and(|o| o == JsValue::FALSE)
}

/// `new Promise((resolve) => setTimeout(resolve, ms))`, on the global `setTimeout`.
async fn sleep(ms: u64) {
    let global = js_sys::global();
    let p = js_sys::Promise::new(&mut |done, _| {
        #[expect(clippy::cast_precision_loss, reason = "a retry's wait, a few seconds")]
        let ms = JsValue::from(ms as f64);
        let _ = call(&global, "setTimeout", &[&done, &ms]);
    });
    let _ = resolve(p.into()).await;
}

impl Fetcher {
    fn url(&self, req: &HttpRequest) -> JsValue {
        format!("{}{}", self.base, req.path).into()
    }

    /// `fetchFn(url, init)`: the answer, whatever its status.
    async fn fetch(&self, req: &HttpRequest, body: Option<&JsValue>) -> Result<JsValue, Failed> {
        let init = init(req, true, body).map_err(thrown)?;
        wait(self.fetch.call2(&JsValue::UNDEFINED, &self.url(req), &init)).await
    }

    /// `send`: the answer if it's ok, else its failure.
    async fn send(&self, req: &HttpRequest) -> Result<JsValue, Failed> {
        self.send_body(req, None).await
    }

    /// [`Fetcher::send`] with an upload's bytes.
    async fn send_body(
        &self,
        req: &HttpRequest,
        body: Option<&JsValue>,
    ) -> Result<JsValue, Failed> {
        let res = self.fetch(req, body).await?;
        if is_ok(&res) {
            Ok(res)
        } else {
            Err(failure(&res).await)
        }
    }

    /// A sync request: its MessagePack answer as `T`, as JS.
    async fn sync<T>(
        &self,
        req: Result<HttpRequest, impl std::fmt::Display>,
    ) -> Result<JsValue, JsValue>
    where
        T: serde::de::DeserializeOwned + Serialize,
    {
        let req = req.map_err(plain)?;
        let res = self.send(&req).await.map_err(|f| f.js)?;
        let body = resolve(call(&res, "arrayBuffer", &[])?).await?;
        let body = js_sys::Uint8Array::new(&body).to_vec();
        let answer: T = tr::sync_answer(200, &body).map_err(plain)?;
        to_js_bytes(&answer)
    }

    /// One try of an upload: through `upload` with progress, else `send`.
    async fn put_once(
        &self,
        req: &HttpRequest,
        data: &JsValue,
        progress: &JsValue,
    ) -> Result<(), Failed> {
        let Some(upload) = self.upload.as_ref().filter(|_| progress.is_function()) else {
            return self.send_body(req, Some(data)).await.map(drop);
        };
        let init = init(req, false, Some(data)).map_err(thrown)?;
        let args = js_sys::Array::of3(&self.url(req), &init, progress);
        let res = wait(upload.apply(&JsValue::UNDEFINED, &args)).await?;
        if is_ok(&res) {
            Ok(())
        } else {
            Err(http_error(status(&res), None))
        }
    }

    /// `files.put`: tries again as the kernel's `Upload` says. `data` stays in JS: a try sends the
    /// very array the caller gave, without a copy through this memory.
    async fn put(
        &self,
        req: HttpRequest,
        data: JsValue,
        progress: JsValue,
    ) -> Result<JsValue, JsValue> {
        let tell = |p: f64| {
            if let Ok(f) = progress.clone().dyn_into::<js_sys::Function>() {
                let _ = f.call1(&JsValue::UNDEFINED, &JsValue::from(p));
            }
        };
        let mut tries = tr::Upload::default();
        loop {
            let (outcome, js) = match self.put_once(&req, &data, &progress).await {
                Ok(()) => (Ok(()), JsValue::UNDEFINED),
                Err(f) => (Err(f.err), f.js),
            };
            let mut uploads = self.uploads.get();
            #[expect(clippy::cast_possible_truncation, reason = "Date.now() is an integer")]
            let now = js_sys::Date::now() as i64;
            let step = tries.after(&mut uploads, outcome, now, offline());
            self.uploads.set(uploads);
            match step {
                UploadStep::Stored => {
                    tell(1.0);
                    return Ok(JsValue::UNDEFINED);
                }
                UploadStep::Fail(_) => return Err(js),
                UploadStep::Wait(ms) => {
                    tell(0.0);
                    sleep(ms).await;
                }
            }
        }
    }

    async fn missing(&self, files_js: JsValue) -> Result<JsValue, JsValue> {
        let files: Vec<FileRef> = from_js(files_js.clone())?;
        let req = tr::missing_request(&files).map_err(plain)?;
        let res = self.fetch(&req, None).await.map_err(|f| f.js)?;
        let status = status(&res);
        // An older server can't tell: all of them, then (the same array).
        if status == 404 {
            return Ok(files_js);
        }
        if !is_ok(&res) {
            return Err(http_error(status, None).js);
        }
        let body = resolve(call(&res, "json", &[])?).await?;
        get(&body, "missing")
    }
}

/// A Rust value with bytes as JS: objects, `Uint8Array`s for bytes.
fn to_js_bytes<T: Serialize + ?Sized>(value: &T) -> Result<JsValue, JsValue> {
    value
        .serialize(&serde_wasm_bindgen::Serializer::new().serialize_maps_as_objects(true))
        .map_err(plain)
}

/// `cursors` (`Record<string, number>`) as pairs.
fn cursors_in(v: &JsValue) -> Result<Vec<(String, u64)>, JsValue> {
    if !v.is_object() {
        return Ok(Vec::new());
    }
    js_sys::Object::entries(v.unchecked_ref())
        .iter()
        .map(|e| {
            let pair = js_sys::Array::from(&e);
            let seq = pair.get(1).as_f64().unwrap_or(0.0);
            Ok((
                pair.get(0).as_string().unwrap_or_default(),
                crate::convert::uint(seq)?,
            ))
        })
        .collect()
}

/// A text argument, `""` for anything else.
fn text(v: &JsValue) -> String {
    v.as_string().unwrap_or_default()
}

/// A JS method of the transport: `f(args)` as a Promise, `args` its first five arguments (the
/// most any method takes; a missing one is `undefined`). A closure, not `new Function`: the app's
/// CSP has no 'unsafe-eval'.
fn method<F, Fut>(fetcher: &Rc<Fetcher>, f: F) -> JsValue
where
    F: Fn(Rc<Fetcher>, js_sys::Array) -> Fut + 'static,
    Fut: Future<Output = Result<JsValue, JsValue>> + 'static,
{
    let fetcher = Rc::clone(fetcher);
    Closure::<dyn Fn(JsValue, JsValue, JsValue, JsValue, JsValue) -> js_sys::Promise>::new(
        move |a: JsValue, b: JsValue, c: JsValue, d: JsValue, e: JsValue| {
            let args = js_sys::Array::new();
            for v in [a, b, c, d, e] {
                args.push(&v);
            }
            promise(f(Rc::clone(&fetcher), args))
        },
    )
    .into_js_value()
}

/// `fetchTransport(base, fetchFn, upload?)`: the sync endpoints and file storage over `fetch`.
#[wasm_bindgen(js_name = "sync_transport__fetchTransport")]
pub fn fetch_transport(base: &str, fetch: JsValue, upload: JsValue) -> Result<JsValue, JsValue> {
    let fetcher = Rc::new(Fetcher {
        base: base.to_owned(),
        fetch: fetch
            .dyn_into()
            .map_err(|_| plain("fetchFn is not a function"))?,
        upload: upload.dyn_into().ok(),
        uploads: Cell::new(Uploads::default()),
    });
    let pull = method(&fetcher, |t, a| async move {
        let cursors = cursors_in(&a.get(0))?;
        let epoch = a.get(1).as_string();
        let pushed = a.get(2);
        let pushed: Vec<String> = if js_sys::Array::is_array(&pushed) {
            let ids = js_sys::Array::from(&pushed);
            ids.iter().filter_map(|p| p.as_string()).collect()
        } else {
            Vec::new()
        };
        t.sync::<PullResponse>(tr::pull_request(&cursors, epoch.as_deref(), &pushed))
            .await
    });
    let push = method(&fetcher, |t, a| async move {
        let request: PushRequest = from_js(a.get(0))?;
        t.sync::<PushResponse>(tr::push_request(&request)).await
    });
    let forget = method(&fetcher, |t, a| async move {
        let request: ForgetRequest = from_js(a.get(0))?;
        t.sync::<ForgetResponse>(tr::forget_request(&request)).await
    });
    let put = method(&fetcher, |t, a| async move {
        let data = match a.get(3) {
            d if d.is_undefined() || d.is_null() => bytes(&[]),
            d => d,
        };
        let (space, id, item) = (text(&a.get(0)), text(&a.get(1)), text(&a.get(2)));
        let req = tr::put_request(&space, &id, &item, Vec::new());
        t.put(req, data, a.get(4)).await
    });
    let get_file = method(&fetcher, |t, a| async move {
        let res = t
            .send(&tr::get_request(&text(&a.get(0)), &text(&a.get(1))))
            .await
            .map_err(|f| f.js)?;
        let body = resolve(call(&res, "arrayBuffer", &[])?).await?;
        Ok(js_sys::Uint8Array::new(&body).into())
    });
    let delete = method(&fetcher, |t, a| async move {
        t.send(&tr::delete_request(&text(&a.get(0)), &text(&a.get(1))))
            .await
            .map_err(|f| f.js)?;
        Ok(JsValue::UNDEFINED)
    });
    let copy = method(&fetcher, |t, a| async move {
        let (from, to) = (a.get(0), a.get(1));
        let from = FileRef {
            space: text(&get(&from, "space")?),
            id: text(&get(&from, "id")?),
        };
        let to_id = get(&to, "id")?.as_string();
        let req = tr::copy_request(
            &from,
            &text(&get(&to, "space")?),
            &text(&get(&to, "item")?),
            to_id.as_deref(),
        )
        .map_err(plain)?;
        t.send(&req).await.map_err(|f| f.js)?;
        Ok(JsValue::UNDEFINED)
    });
    let missing = method(&fetcher, |t, a| async move { t.missing(a.get(0)).await });
    let files = object(&[
        ("put", put),
        ("get", get_file),
        ("delete", delete),
        ("copy", copy),
        ("missing", missing),
    ])?;
    object(&[
        ("pull", pull),
        ("push", push),
        ("forget", forget),
        ("files", files),
    ])
}

/// `transient(err)`: a failure that may pass by itself.
#[wasm_bindgen(js_name = "sync_transport__transient")]
pub fn transient_js(err: JsValue) -> bool {
    tr::transient(&thrown(err).err)
}
