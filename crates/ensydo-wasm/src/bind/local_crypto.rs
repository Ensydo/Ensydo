//! `local-crypto.ts`, on `ensydo-kernel`'s `local_crypto`. `localCrypto()` gives a
//! `LocalCrypto` whose keys are kernel `LocalKey`s, with TS's `key` and `index` bytes readable
//! (the web app seals `key` with the master key).
//! Values sealed as JSON (`sealJson`) go through `JSON.stringify` with TS's replacer and
//! `JSON.parse` with its reviver, so their bytes are the TS's.

use ensydo_kernel::encoding::{from_base64, to_base64};
use ensydo_kernel::local_crypto::{
    self as lc, LocalError, LocalKey as Kernel, NONCE_BYTES, OpenedJson, SealedRow,
};
use ensydo_kernel::merge::Obj;
use ensydo_kernel::sync::storage::LocalRecord;
use ensydo_types::protocol::ServerRecord;
use serde::Serialize;
use serde_json::Value;
use wasm_bindgen::prelude::*;

use super::sync::{sent_in, sent_out};
use crate::convert::{bytes, error, from_js, get, json_in, json_out, object, plain, settled, uint};
use crate::host::HostRandom;

/// `$u8`: bytes in a sealed JSON value (`{ $u8: base64 }`).
const U8: &str = "$u8";

fn local_error(e: LocalError) -> JsValue {
    match e {
        LocalError::Decrypt(_) => error("LocalDecryptionError", &e.to_string()),
        _ => plain(e),
    }
}

/// `LocalKey`: the storage key, as the kernel keeps it.
#[wasm_bindgen(js_name = "local_crypto__LocalKey")]
pub struct LocalKey(Kernel);

#[wasm_bindgen(js_class = "local_crypto__LocalKey")]
impl LocalKey {
    /// `key`: the storage key's bytes, which the web app seals with the master key.
    #[wasm_bindgen(getter)]
    #[must_use]
    pub fn key(&self) -> JsValue {
        bytes(self.0.key_bytes())
    }

    /// `index`: the index key's bytes.
    #[wasm_bindgen(getter)]
    #[must_use]
    pub fn index(&self) -> JsValue {
        bytes(self.0.index_bytes())
    }
}

/// `LocalCrypto`
#[wasm_bindgen(js_name = "local_crypto__LocalCrypto")]
#[derive(Default)]
pub struct LocalCrypto;

/// `localCrypto()`
#[wasm_bindgen(js_name = "local_crypto__localCrypto")]
pub fn local_crypto() -> js_sys::Promise {
    settled(Ok(LocalCrypto.into()))
}

/// `completionDay`
#[wasm_bindgen(js_name = "local_crypto__completionDay")]
#[must_use]
pub fn completion_day(at: &str) -> String {
    lc::completion_day(at).to_owned()
}

/// `startKey`
#[wasm_bindgen(js_name = "local_crypto__startKey")]
pub fn start_key(row: &JsValue) -> Result<Option<String>, JsValue> {
    let c = get(row, "c")?.as_string();
    Ok(lc::start_key(c.as_deref(), get(row, "l")?.is_truthy()))
}

/// `isSealedRow`
#[wasm_bindgen(js_name = "local_crypto__isSealedRow")]
pub fn is_sealed_row(row: &JsValue) -> Result<bool, JsValue> {
    Ok(get(row, "v")?.as_f64() == Some(1.0))
}

#[wasm_bindgen(js_class = "local_crypto__LocalCrypto")]
impl LocalCrypto {
    /// `new LocalCrypto()` (TS takes libsodium; the kernel needs nothing).
    #[wasm_bindgen(constructor)]
    #[must_use]
    pub fn new() -> Self {
        Self
    }

    /// `newKey`
    #[wasm_bindgen(js_name = "newKey")]
    #[must_use]
    pub fn new_key(&self) -> String {
        Kernel::new_stored(&mut HostRandom).to_string()
    }

    /// `key`
    pub fn key(&self, stored: &str) -> Result<LocalKey, JsValue> {
        Kernel::from_stored(stored).map(LocalKey).map_err(plain)
    }

    /// `parentTag`
    #[wasm_bindgen(js_name = "parentTag")]
    pub fn parent_tag(&self, k: &LocalKey, parent: &str) -> Result<String, JsValue> {
        k.0.parent_tag(parent).map_err(plain)
    }

    /// `sealRecord`
    #[wasm_bindgen(js_name = "sealRecord")]
    pub fn seal_record(&self, k: &LocalKey, r: &JsValue) -> Result<JsValue, JsValue> {
        sealed(k, &record_in(r)?)
    }

    /// `openRecord`
    #[wasm_bindgen(js_name = "openRecord")]
    pub fn open_record(&self, k: &LocalKey, row: &JsValue) -> Result<JsValue, JsValue> {
        record_out(&k.0.open_record(&row_in(row)?).map_err(local_error)?)
    }

    /// `openRows`: [`Self::open_record`] of many, in one crossing to JS and one `JSON.parse`.
    /// A record without changes to push has one object as its `payload` and `synced`.
    #[wasm_bindgen(js_name = "openRows")]
    pub fn open_rows(&self, k: &LocalKey, rows: &js_sys::Array) -> Result<js_sys::Array, JsValue> {
        // The names once, not a string made in JS for each field of each row.
        let names = ["id", "spaceId", "keyId", "seq", "rev", "dirty", "n", "ct"].map(JsValue::from);
        let mut text = String::from("[");
        let mut others = Vec::new();
        let mut same = Vec::new();
        for (i, row) in rows.iter().enumerate() {
            if i > 0 {
                text.push(',');
            }
            match k
                .0
                .open_record_json(&shown_in(&row, &names)?, &mut text)
                .map_err(local_error)?
            {
                OpenedJson::Whole => {}
                OpenedJson::SyncedIsPayload => same.push(i),
                OpenedJson::Not => {
                    text.push_str("null");
                    others.push((i, self.open_record(k, &row)?));
                }
            }
        }
        text.push(']');
        // Its own error, not JSON.parse's: that one quotes the text, which is decrypted content.
        let opened: js_sys::Array = js_sys::JSON::parse(&text)
            .map_err(|_| local_error(LocalError::Malformed("record".into())))?
            .unchecked_into();
        // One object for both: nobody changes a record's content in place.
        let [payload, synced] = ["payload", "synced"].map(JsValue::from);
        for i in same {
            let record = opened.get(u32::try_from(i).map_err(plain)?);
            js_sys::Reflect::set(&record, &synced, &js_sys::Reflect::get(&record, &payload)?)?;
        }
        for (i, record) in others {
            opened.set(u32::try_from(i).map_err(plain)?, record);
        }
        Ok(opened)
    }

    /// `sealBytes`
    #[wasm_bindgen(js_name = "sealBytes")]
    pub fn seal_bytes(
        &self,
        k: &LocalKey,
        table: &str,
        id: &str,
        plain_bytes: &[u8],
    ) -> Result<js_sys::Uint8Array, JsValue> {
        let sealed =
            k.0.seal_bytes(&mut HostRandom, table, id, plain_bytes)
                .map_err(plain)?;
        Ok(js_sys::Uint8Array::from(sealed.as_slice()))
    }

    /// `openBytes`
    #[wasm_bindgen(js_name = "openBytes")]
    pub fn open_bytes(
        &self,
        k: &LocalKey,
        table: &str,
        id: &str,
        sealed: &[u8],
    ) -> Result<js_sys::Uint8Array, JsValue> {
        let opened = k.0.open_bytes(table, id, sealed).map_err(local_error)?;
        Ok(js_sys::Uint8Array::from(opened.as_slice()))
    }

    /// `sealString`
    #[wasm_bindgen(js_name = "sealString")]
    pub fn seal_string(
        &self,
        k: &LocalKey,
        table: &str,
        id: &str,
        value: &str,
    ) -> Result<String, JsValue> {
        k.0.seal_string(&mut HostRandom, table, id, value)
            .map_err(plain)
    }

    /// `isSealedString`
    #[wasm_bindgen(js_name = "isSealedString")]
    #[must_use]
    pub fn is_sealed_string(&self, stored: &str) -> bool {
        lc::is_sealed_string(stored)
    }

    /// `openString`
    #[wasm_bindgen(js_name = "openString")]
    pub fn open_string(
        &self,
        k: &LocalKey,
        table: &str,
        id: &str,
        stored: &str,
    ) -> Result<String, JsValue> {
        k.0.open_string(table, id, stored).map_err(local_error)
    }

    /// `sealJson`: `JSON.stringify` with TS's replacer (bytes as `{ $u8: base64 }`), sealed.
    #[wasm_bindgen(js_name = "sealJson")]
    pub fn seal_json(
        &self,
        k: &LocalKey,
        table: &str,
        id: &str,
        value: &JsValue,
    ) -> Result<js_sys::Uint8Array, JsValue> {
        let replacer =
            Closure::<dyn Fn(JsValue, JsValue) -> JsValue>::new(|_key: JsValue, value: JsValue| {
                match value.dyn_ref::<js_sys::Uint8Array>() {
                    Some(b) => object(&[(U8, to_base64(&b.to_vec()).into())]).unwrap_or(value),
                    None => value,
                }
            });
        let text = js_sys::JSON::stringify_with_replacer(value, replacer.as_ref())?
            .as_string()
            .ok_or_else(|| plain("not a JSON value"))?;
        self.seal_bytes(k, table, id, text.as_bytes())
    }

    /// `openJson`: opened, then `JSON.parse` with TS's reviver (`{ $u8: base64 }` as bytes).
    #[wasm_bindgen(js_name = "openJson")]
    pub fn open_json(
        &self,
        k: &LocalKey,
        table: &str,
        id: &str,
        sealed: &[u8],
    ) -> Result<JsValue, JsValue> {
        let opened = k.0.open_bytes(table, id, sealed).map_err(local_error)?;
        let text = std::str::from_utf8(&opened).map_err(plain)?;
        Ok(revive(js_sys::JSON::parse(text)?))
    }
}

/// `sealRecord` of a record that's here already: not to JS and back as JSON first, which took
/// longer than sealing it.
pub(super) fn sealed(k: &LocalKey, r: &LocalRecord) -> Result<JsValue, JsValue> {
    row_out(&k.0.seal_record(&mut HostRandom, r).map_err(plain)?)
}

/// `JSON.parse`'s reviver pass over a parsed value: children first, then the value itself.
fn revive(value: JsValue) -> JsValue {
    if js_sys::Array::is_array(&value) {
        let array: &js_sys::Array = value.unchecked_ref();
        for (i, item) in array.iter().enumerate() {
            if let Ok(i) = u32::try_from(i) {
                array.set(i, revive(item));
            }
        }
        return value;
    }
    if !value.is_object() {
        return value;
    }
    let keys = js_sys::Object::keys(value.unchecked_ref::<js_sys::Object>());
    for key in keys.iter() {
        if let Ok(child) = js_sys::Reflect::get(&value, &key) {
            let _ = js_sys::Reflect::set(&value, &key, &revive(child));
        }
    }
    revived(&value).unwrap_or(value)
}

/// TS's reviver: an object whose only key is `$u8`, a string, as its bytes.
fn revived(value: &JsValue) -> Option<JsValue> {
    if !value.is_object() || js_sys::Array::is_array(value) {
        return None;
    }
    let keys = js_sys::Object::keys(value.unchecked_ref::<js_sys::Object>());
    if keys.length() != 1 || keys.get(0).as_string().as_deref() != Some(U8) {
        return None;
    }
    let b64 = js_sys::Reflect::get(value, &U8.into()).ok()?.as_string()?;
    from_base64(&b64).ok().map(|b| bytes(&b))
}

/// A `LocalRecord` from JS (as `bind/sync.rs` reads one).
fn record_in(v: &JsValue) -> Result<LocalRecord, JsValue> {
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

/// A `SealedRow` as JS, its keys in `sealRecord`'s order, the absent ones left out.
fn row_out(r: &SealedRow) -> Result<JsValue, JsValue> {
    let one = || JsValue::from(1);
    let mut entries: Vec<(&str, JsValue)> = vec![
        ("id", r.id.as_str().into()),
        ("spaceId", r.space_id.as_str().into()),
        ("keyId", r.key_id.as_str().into()),
        ("seq", num(r.seq)),
        ("rev", num(r.rev)),
        ("dirty", r.dirty.into()),
    ];
    if r.d {
        entries.push(("d", one()));
    }
    if r.p {
        entries.push(("p", one()));
    }
    if let Some(c) = &r.c {
        entries.push(("c", c.as_str().into()));
    }
    if let Some(pa) = &r.pa {
        entries.push(("pa", pa.as_str().into()));
    }
    if r.l {
        entries.push(("l", one()));
    }
    if let Some(h) = &r.h {
        entries.push(("h", h.as_str().into()));
    }
    entries.push(("v", one()));
    entries.push(("n", bytes(&r.n)));
    entries.push(("ct", bytes(&r.ct)));
    object(&entries)
}

/// A `SealedRow` from JS.
fn row_in(v: &JsValue) -> Result<SealedRow, JsValue> {
    let text = |name: &str| -> Result<Option<String>, JsValue> { Ok(get(v, name)?.as_string()) };
    let flag = |name: &str| -> Result<bool, JsValue> { Ok(get(v, name)?.as_f64() == Some(1.0)) };
    let count = |name: &str| -> Result<u64, JsValue> { get(v, name)?.as_f64().map_or(Ok(0), uint) };
    let byte_array = |name: &str| -> Result<Vec<u8>, JsValue> {
        Ok(get(v, name)?
            .dyn_into::<js_sys::Uint8Array>()
            .map_err(|_| plain(format!("the row's {name} isn't bytes")))?
            .to_vec())
    };
    let n = nonce(byte_array("n")?)?;
    Ok(SealedRow {
        id: text("id")?.unwrap_or_default(),
        space_id: text("spaceId")?.unwrap_or_default(),
        key_id: text("keyId")?.unwrap_or_default(),
        seq: count("seq")?,
        rev: count("rev")?,
        dirty: get(v, "dirty")?.is_truthy(),
        d: flag("d")?,
        p: flag("p")?,
        c: text("c")?,
        pa: text("pa")?,
        l: flag("l")?,
        h: text("h")?,
        n,
        ct: byte_array("ct")?,
    })
}

/// Of a `SealedRow` from JS what opening it needs, not its index columns. `names`: of the fields.
fn shown_in(v: &JsValue, names: &[JsValue; 8]) -> Result<SealedRow, JsValue> {
    let [id, space_id, key_id, seq, rev, dirty, n, ct] = names;
    let field = |name: &JsValue| js_sys::Reflect::get(v, name);
    let text =
        |name| -> Result<String, JsValue> { Ok(field(name)?.as_string().unwrap_or_default()) };
    let count = |name| -> Result<u64, JsValue> { field(name)?.as_f64().map_or(Ok(0), uint) };
    let bytes_of = |name| -> Result<Vec<u8>, JsValue> {
        Ok(field(name)?
            .dyn_into::<js_sys::Uint8Array>()
            .map_err(|_| plain("the row's nonce or content isn't bytes"))?
            .to_vec())
    };
    Ok(SealedRow {
        id: text(id)?,
        space_id: text(space_id)?,
        key_id: text(key_id)?,
        seq: count(seq)?,
        rev: count(rev)?,
        dirty: field(dirty)?.is_truthy(),
        n: nonce(bytes_of(n)?)?,
        ct: bytes_of(ct)?,
        ..SealedRow::default()
    })
}

/// A nonce of another length can't open: TS's libsodium refuses it, as `LocalDecryptionError`.
fn nonce(n: Vec<u8>) -> Result<[u8; NONCE_BYTES], JsValue> {
    n.try_into()
        .map_err(|_| local_error(LocalError::Decrypt("record".into())))
}

/// A count or seq as a JS number.
fn num(n: u64) -> JsValue {
    #[expect(
        clippy::cast_precision_loss,
        reason = "counts and seqs stay below 2^53"
    )]
    JsValue::from(n as f64)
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

fn opt_obj_out(o: Option<&Obj>) -> Result<JsValue, JsValue> {
    o.map_or(Ok(JsValue::NULL), |o| json_out(&Value::Object(o.clone())))
}
