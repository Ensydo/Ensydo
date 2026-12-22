//! Conversions between JS values and the kernel's, shared by the bindings (`bind/`): plain
//! objects through serde, bytes as `Uint8Array`, Promises for the TS core's async functions, and
//! errors thrown as the core's own classes.

use std::cell::RefCell;
use std::cmp::Ordering;
use std::future::Future;

use ensydo_kernel::keys::KeyError;
use serde::Serialize;
use serde::de::DeserializeOwned;
use wasm_bindgen::prelude::*;

/// A JS object as the kernel reads it.
type Obj = serde_json::Map<String, serde_json::Value>;

thread_local! {
    /// The core's error classes by name (`installErrors`).
    static ERRORS: RefCell<Option<JsValue>> = const { RefCell::new(None) };
}

/// Hands the kernel the core's error classes (`{ WrongPassphraseError, DecryptionError, … }`):
/// a port throws the class the TS throws, so a test's `toThrow(X)` holds for it too.
#[wasm_bindgen(js_name = "installErrors")]
pub fn install_errors(classes: JsValue) {
    ERRORS.with(|e| *e.borrow_mut() = Some(classes));
}

/// An error of the core's class `name` with `message` (a plain `Error` for an unknown name).
pub fn error(name: &str, message: &str) -> JsValue {
    let class = ERRORS.with(|e| {
        let classes = e.borrow();
        js_sys::Reflect::get(classes.as_ref()?, &name.into())
            .ok()?
            .dyn_into::<js_sys::Function>()
            .ok()
    });
    let args = js_sys::Array::of1(&message.into());
    class
        .and_then(|class| js_sys::Reflect::construct(&class, &args).ok())
        .unwrap_or_else(|| js_sys::Error::new(message).into())
}

/// A `keys.ts` error as its TS class.
#[expect(
    clippy::needless_pass_by_value,
    reason = "used as `map_err(key_error)`"
)]
pub fn key_error(e: KeyError) -> JsValue {
    error(e.ts_name(), &e.to_string())
}

/// A plain `Error`.
pub fn plain(message: impl std::fmt::Display) -> JsValue {
    js_sys::Error::new(&message.to_string()).into()
}

/// A Rust value as JS, the way `JSON.parse` would build it: objects (not `Map`s), numbers.
pub fn to_js<T: Serialize + ?Sized>(value: &T) -> Result<JsValue, JsValue> {
    value
        .serialize(&serde_wasm_bindgen::Serializer::json_compatible())
        .map_err(plain)
}

/// A JS value as a Rust one.
pub fn from_js<T: DeserializeOwned>(value: JsValue) -> Result<T, JsValue> {
    serde_wasm_bindgen::from_value(value).map_err(plain)
}

/// Bytes as a `Uint8Array`.
pub fn bytes(b: &[u8]) -> JsValue {
    js_sys::Uint8Array::from(b).into()
}

/// A `Uint8Array` (or anything array-like of bytes) as bytes, `None` for `null`/`undefined`.
pub fn opt_bytes(value: &JsValue) -> Option<Vec<u8>> {
    if value.is_null() || value.is_undefined() {
        None
    } else {
        Some(js_sys::Uint8Array::new(value).to_vec())
    }
}

/// A settled Promise: what an `async` TS function returns, rejected with the error it throws.
pub fn settled(result: Result<JsValue, JsValue>) -> js_sys::Promise {
    match result {
        Ok(v) => js_sys::Promise::resolve(&v),
        Err(e) => js_sys::Promise::reject(&e),
    }
}

/// A Promise of a Rust future (one that awaits JS: an `idKey()` or `listIdKey()` callback).
pub fn promise<F>(future: F) -> js_sys::Promise
where
    F: Future<Output = Result<JsValue, JsValue>> + 'static,
{
    wasm_bindgen_futures::future_to_promise(future)
}

/// Awaits a JS value if it's a Promise (or any thenable), else takes it as it is.
pub async fn resolve(value: JsValue) -> Result<JsValue, JsValue> {
    let promise = js_sys::Promise::resolve(&value);
    wasm_bindgen_futures::JsFuture::from(promise).await
}

/// Reads `object[name]`.
pub fn get(object: &JsValue, name: &str) -> Result<JsValue, JsValue> {
    js_sys::Reflect::get(object, &name.into())
}

/// Calls `object[name](...args)`.
pub fn call(object: &JsValue, name: &str, args: &[&JsValue]) -> Result<JsValue, JsValue> {
    let f: js_sys::Function = get(object, name)?
        .dyn_into()
        .map_err(|_| plain(format!("{name} is not a function")))?;
    let list = js_sys::Array::new();
    for a in args {
        list.push(a);
    }
    f.apply(object, &list)
}

/// A plain object with these keys, in this order.
pub fn object(entries: &[(&str, JsValue)]) -> Result<JsValue, JsValue> {
    let o = js_sys::Object::new();
    for (k, v) in entries {
        js_sys::Reflect::set(&o, &(*k).into(), v)?;
    }
    Ok(o.into())
}

/// A JS number that must be a non-negative integer (a version, a count).
pub fn uint(value: f64) -> Result<u64, JsValue> {
    crate::host::ms_u64(value).map_err(JsValue::from)
}

/// A JS number that must be an integer (a year, a time in ms).
pub fn int(value: f64) -> Result<i64, JsValue> {
    crate::host::ms(value).map_err(JsValue::from)
}

/// A JS value as JSON, the way `JSON.stringify` sees it (`undefined` keys dropped, `toJSON`).
pub fn json_in(value: &JsValue) -> Result<serde_json::Value, JsValue> {
    let text = js_sys::JSON::stringify(value)?
        .as_string()
        .ok_or_else(|| plain("not a JSON value"))?;
    serde_json::from_str(&text).map_err(plain)
}

/// `obj` of only these keys, at every depth (`JSON.stringify` with `keys`, an array of them): for
/// a reading that needs a few of a task's fields, many times over (a pass over every task), where
/// the whole task's JSON was most of the time (mTrFyq8z). `keys` must name every key the reading
/// reads, nested ones too.
pub fn obj_keys(value: &JsValue, keys: &JsValue) -> Result<Obj, JsValue> {
    if value.is_undefined() || value.is_null() {
        return Ok(Obj::new());
    }
    let text = js_sys::JSON::stringify_with_replacer(value, keys)?
        .as_string()
        .ok_or_else(|| plain("not a JSON value"))?;
    Ok(match serde_json::from_str(&text).map_err(plain)? {
        serde_json::Value::Object(m) => m,
        _ => Obj::new(),
    })
}

/// A JSON value as JS, through `JSON.parse` of what the kernel writes (JS's numbers, key order).
pub fn json_out(value: &serde_json::Value) -> Result<JsValue, JsValue> {
    js_sys::JSON::parse(&ensydo_kernel::js::stringify(value))
}

/// [`json_out`] of an object's fields, without a copy of them.
pub fn fields_out(fields: &Obj) -> Result<JsValue, JsValue> {
    js_sys::JSON::parse(&ensydo_kernel::js::stringify_fields(fields))
}

/// An error of the core's class `name`, constructed with `args` as TS constructs it (a plain
/// `Error` with `fallback` for an unknown name): `HttpError(status, code)`.
pub fn error_args(name: &str, args: &[JsValue], fallback: &str) -> JsValue {
    let class = ERRORS.with(|e| {
        let classes = e.borrow();
        js_sys::Reflect::get(classes.as_ref()?, &name.into())
            .ok()?
            .dyn_into::<js_sys::Function>()
            .ok()
    });
    let list: js_sys::Array = args.iter().collect();
    class
        .and_then(|class| js_sys::Reflect::construct(&class, &list).ok())
        .unwrap_or_else(|| js_sys::Error::new(fallback).into())
}

/// An error of the core's class `name`, constructed with `arg` as TS constructs it (a plain
/// `Error` with `fallback` for an unknown name).
pub fn error_with(name: &str, arg: &JsValue, fallback: &str) -> JsValue {
    let class = ERRORS.with(|e| {
        let classes = e.borrow();
        js_sys::Reflect::get(classes.as_ref()?, &name.into())
            .ok()?
            .dyn_into::<js_sys::Function>()
            .ok()
    });
    class
        .and_then(|class| js_sys::Reflect::construct(&class, &js_sys::Array::of1(arg)).ok())
        .unwrap_or_else(|| js_sys::Error::new(fallback).into())
}

/// valibot's `ValiError`, with one issue saying what didn't parse.
pub fn vali_error(message: &str) -> JsValue {
    let issue = object(&[
        ("kind", "schema".into()),
        ("type", "payload".into()),
        ("message", message.into()),
    ])
    .unwrap_or_else(|_| message.into());
    error_with("ValiError", &js_sys::Array::of1(&issue), message)
}

/// The items of a JS array (or anything iterable); `undefined` is none.
pub fn items(value: &JsValue) -> Result<Vec<JsValue>, JsValue> {
    if value.is_undefined() || value.is_null() {
        return Ok(Vec::new());
    }
    match js_sys::try_iter(value)? {
        Some(it) => it.collect(),
        None => Err(js_sys::TypeError::new("not iterable").into()),
    }
}

/// JS `String(v)`.
///
/// # Errors
/// What a `toString` throws.
pub fn string_of(v: &JsValue) -> Result<String, JsValue> {
    if let Some(s) = v.as_string() {
        return Ok(s);
    }
    let string: js_sys::Function = get(&js_sys::global(), "String")?.dyn_into()?;
    Ok(string
        .call1(&JsValue::NULL, v)?
        .as_string()
        .unwrap_or_default())
}

/// A JS object as the kernel reads it (anything else as an empty object).
pub fn obj(value: &JsValue) -> Result<Obj, JsValue> {
    if value.is_undefined() || value.is_null() {
        return Ok(Obj::new());
    }
    Ok(match json_in(value)? {
        serde_json::Value::Object(m) => m,
        _ => Obj::new(),
    })
}

/// The host's `a.localeCompare(b)`.
#[must_use]
pub fn collate(a: &str, b: &str) -> Ordering {
    js_sys::JsString::from(a)
        .locale_compare(b, &js_sys::Array::new(), &js_sys::Object::new())
        .cmp(&0)
}
