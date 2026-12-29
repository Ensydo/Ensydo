//! `local-crypto.ts`: what a device keeps, sealed with its storage key
//! (`docs/crypto-details.md`, "The device's storage"). A record's content (payload, last synced
//! version, pending server version) is XChaCha20-Poly1305 under AAD
//! `"ensydo local record v1\0<id>\0<space id>"`; beside it in the clear what the sync engine and
//! the start's indexes need ([`SealedRow`]). Other values are sealed for their place (`table` and
//! key). Fixtures: `fixtures/local.fixture.json` (`packages/kernel/test/rust-local-fixtures.test.ts`),
//! checked by `tests/local_crypto.rs`.

use std::cell::RefCell;
use std::collections::BTreeMap;
use std::fmt;

use base64ct::{Base64, Base64Unpadded, Encoding as _};
use ensydo_types::protocol::ServerRecord;
use serde_json::{Map, Value};
use zeroize::Zeroizing;

use crate::js;
use crate::merge::{Obj, merge_base};
use crate::random::Random;
use crate::sodium::{self, Key};
use crate::sync::storage::{LocalRecord, Sent, comment_task_of, completed_at_of, parent_of};

/// `LOCAL_KEY_BYTES`
const KEY_BYTES: usize = 32;
/// `crypto_aead_xchacha20poly1305_ietf_NPUBBYTES`
pub const NONCE_BYTES: usize = 24;
/// `VALUE_PREFIX`: a sealed string value starts with it (base64 of nonce ‖ ciphertext after).
const VALUE_PREFIX: &str = "lk1:";
/// `U8`: bytes in the sealed JSON (a pending record's ciphertext), as `{ "$u8": base64 }`.
const U8: &str = "$u8";
/// `START_OPEN`: `SealedRow.h` of a row that isn't completed, after every day.
pub const START_OPEN: &str = "~";

/// What sealing or opening failed with.
#[derive(Debug, Clone, PartialEq, Eq, thiserror::Error)]
pub enum LocalError {
    /// `key`: the stored form isn't a local key.
    #[error("Not a local key")]
    NotAKey,
    /// `LocalDecryptionError`: the key or the value's place don't match.
    #[error("The local {0} could not be decrypted")]
    Decrypt(String),
    /// What was opened isn't what was sealed (never for a value this module sealed).
    #[error("The local {0} is malformed")]
    Malformed(String),
    /// Sealing or hashing failed (never with a key this module made: a 32-byte key and a 24-byte
    /// nonce are always in range). An error, so a row that would never open isn't written.
    #[error("The local {0} could not be sealed")]
    Seal(String),
}

/// What [`LocalKey::open_record_json`] wrote.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum OpenedJson {
    /// The record.
    Whole,
    /// The record with `synced` as `null`: it's the payload over again (a record without changes
    /// to push), which the reader can use for both.
    SyncedIsPayload,
    /// Nothing: the record takes [`LocalKey::open_record`].
    Not,
}

/// The payload of `"payload":{…},"synced":{…}` when the second is the first over again, to the
/// letter: a record that isn't merged by field (history), with nothing to push.
fn once(content: &str) -> Option<&str> {
    const SYNCED: &str = ",\"synced\":";
    let rest = content
        .strip_prefix("\"payload\":")
        .filter(|c| c.starts_with('{'))?;
    // (Two equal halves round the name: each is whole JSON, or the text wouldn't be.)
    let half = rest.len().checked_sub(SYNCED.len())? / 2;
    let (payload, after) = rest.split_at_checked(half)?;
    (after.strip_prefix(SYNCED)? == payload).then_some(payload)
}

/// Parent tags kept per key (`MAX_TAGS`), ~100 bytes each.
const MAX_TAGS: usize = 50_000;

/// `LocalKey`: the storage key and the key its index hashes are made with. Never printed.
/// Cloned for a second connection to the same store (a native store's reader): each copy keeps
/// its own tags and wipes its keys when dropped.
#[derive(Clone)]
pub struct LocalKey {
    key: Key,
    index: Key,
    /// The parent tags made with it (`LocalCrypto.tags`): a start makes one for every task it
    /// reads, twice (its comments, its done subtasks), and every write of a subtask or comment
    /// one (a0A0osC8). Bounded: an account's tasks, not every ID ever seen.
    tags: RefCell<BTreeMap<String, String>>,
}

impl fmt::Debug for LocalKey {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.write_str("LocalKey(..)")
    }
}

impl LocalKey {
    /// `newKey`: a new random storage key in its stored form (base64), for a database that has
    /// none yet.
    #[must_use]
    pub fn new_stored(rng: &mut impl Random) -> Zeroizing<String> {
        let key = Zeroizing::new(rng.array::<KEY_BYTES>());
        Zeroizing::new(Base64::encode_string(key.as_slice()))
    }

    /// `LocalKey.key`: the storage key's bytes. The web app seals them with the master key, so a
    /// new device and a restored backup get the same storage key (apps/web `local-key.ts`).
    #[must_use]
    pub fn key_bytes(&self) -> &[u8] {
        self.key.as_slice()
    }

    /// `LocalKey.index`: the index key's bytes.
    #[must_use]
    pub fn index_bytes(&self) -> &[u8] {
        self.index.as_slice()
    }

    /// `key`: the storage key from its stored form (base64), with its index key
    /// (`crypto_generichash(32, "ensydo local index key", key)`).
    ///
    /// # Errors
    /// [`LocalError::NotAKey`] when it isn't 32 bytes of base64.
    pub fn from_stored(stored: &str) -> Result<Self, LocalError> {
        let bytes = Zeroizing::new(Base64::decode_vec(stored).map_err(|_| LocalError::NotAKey)?);
        if bytes.len() != KEY_BYTES {
            return Err(LocalError::NotAKey);
        }
        let mut key = Zeroizing::new([0u8; KEY_BYTES]);
        key.copy_from_slice(&bytes);
        let index = sodium::generichash32(&[b"ensydo local index key"], Some(key.as_slice()))
            .map_err(|_| LocalError::NotAKey)?;
        Ok(Self {
            key,
            index,
            tags: RefCell::default(),
        })
    }

    /// `parentTag`: what an item's parent (or a comment's task) is indexed by, BLAKE2b-128 of
    /// `"ensydo local parent\0<id>"` keyed with the index key, base64 without padding. The same
    /// for the same parent, unreadable to others.
    ///
    /// # Errors
    /// [`LocalError::Seal`] if the hash fails (never with a 32-byte key).
    pub fn parent_tag(&self, parent: &str) -> Result<String, LocalError> {
        if let Some(tag) = self
            .tags
            .try_borrow()
            .ok()
            .and_then(|t| t.get(parent).cloned())
        {
            return Ok(tag);
        }
        let tag = sodium::generichash16(
            &[b"ensydo local parent\0", parent.as_bytes()],
            Some(self.index.as_slice()),
        )
        .map(|tag| Base64Unpadded::encode_string(&tag))
        .map_err(|_| LocalError::Seal("parent tag".into()))?;
        if let Ok(mut tags) = self.tags.try_borrow_mut() {
            if tags.len() >= MAX_TAGS {
                tags.clear();
            }
            tags.insert(parent.to_owned(), tag.clone());
        }
        Ok(tag)
    }

    /// What `content` under `id` was when it was last looked at, to tell a later change without
    /// keeping it: BLAKE2b-256 of `"ensydo local seen\0<id>\0<content>"` keyed with the index
    /// key, unreadable to others.
    ///
    /// # Errors
    /// [`LocalError::Seal`] if the hash fails (never with a 32-byte key).
    pub fn seen_digest(&self, id: &str, content: &str) -> Result<[u8; 32], LocalError> {
        sodium::generichash32(
            &[
                b"ensydo local seen\0",
                id.as_bytes(),
                b"\0",
                content.as_bytes(),
            ],
            Some(self.index.as_slice()),
        )
        .map(|digest| *digest)
        .map_err(|_| LocalError::Seal("digest".into()))
    }

    /// `sealBytes`: bytes sealed for a place (`table` and the value's key), as nonce ‖ ciphertext.
    ///
    /// # Errors
    /// [`LocalError::Seal`] if encrypting fails (never with a 32-byte key).
    pub fn seal_bytes(
        &self,
        rng: &mut impl Random,
        table: &str,
        id: &str,
        plain: &[u8],
    ) -> Result<Vec<u8>, LocalError> {
        let nonce = rng.array::<NONCE_BYTES>();
        let mut out = nonce.to_vec();
        out.extend(seal(
            plain,
            &value_aad(table, id),
            &nonce,
            &self.key,
            table,
        )?);
        Ok(out)
    }

    /// `openBytes`
    ///
    /// # Errors
    /// [`LocalError::Decrypt`] (named after `table`) when the key or the place don't match.
    pub fn open_bytes(
        &self,
        table: &str,
        id: &str,
        sealed: &[u8],
    ) -> Result<Zeroizing<Vec<u8>>, LocalError> {
        let (nonce, ct) = sealed
            .split_at_checked(NONCE_BYTES)
            .ok_or_else(|| LocalError::Decrypt(table.to_owned()))?;
        sodium::aead_decrypt(ct, &value_aad(table, id), nonce, self.key.as_slice())
            .map_err(|_| LocalError::Decrypt(table.to_owned()))
    }

    /// `sealString`: a string value (a meta value) sealed for its place, as `lk1:` and base64.
    ///
    /// # Errors
    /// As [`LocalKey::seal_bytes`].
    pub fn seal_string(
        &self,
        rng: &mut impl Random,
        table: &str,
        id: &str,
        value: &str,
    ) -> Result<String, LocalError> {
        let sealed = self.seal_bytes(rng, table, id, value.as_bytes())?;
        Ok(format!("{VALUE_PREFIX}{}", Base64::encode_string(&sealed)))
    }

    /// `openString`
    ///
    /// # Errors
    /// [`LocalError::Decrypt`] when it doesn't open, [`LocalError::Malformed`] when it isn't
    /// base64 or UTF-8.
    pub fn open_string(&self, table: &str, id: &str, stored: &str) -> Result<String, LocalError> {
        let malformed = || LocalError::Malformed(table.to_owned());
        let body = stored.strip_prefix(VALUE_PREFIX).ok_or_else(malformed)?;
        let bytes = Base64::decode_vec(body).map_err(|_| malformed())?;
        let plain = self.open_bytes(table, id, &bytes)?;
        String::from_utf8(plain.to_vec()).map_err(|_| malformed())
    }

    /// `sealRecord`: a record as stored, its content sealed, the sync engine's columns in the
    /// clear.
    ///
    /// # Errors
    /// [`LocalError::Seal`] if encrypting or hashing fails (never with a 32-byte key).
    pub fn seal_record(
        &self,
        rng: &mut impl Random,
        r: &LocalRecord,
    ) -> Result<SealedRow, LocalError> {
        let n = rng.array::<NONCE_BYTES>();
        let json = content_json(r);
        let ct = seal(
            json.as_bytes(),
            &record_aad(&r.id, &r.space_id),
            &n,
            &self.key,
            "record",
        )?;
        let at = completed_at_of(r);
        let later = is_later(r);
        let pa = match parent_of(r).or_else(|| comment_task_of(r)) {
            Some(p) => Some(self.parent_tag(p)?),
            None => None,
        };
        Ok(SealedRow {
            id: r.id.clone(),
            space_id: r.space_id.clone(),
            key_id: r.key_id.clone(),
            seq: r.seq,
            rev: r.rev,
            dirty: r.dirty,
            d: r.dirty && r.payload.is_some(),
            p: r.pending.is_some(),
            c: at.map(|at| completion_day(at).to_owned()),
            pa,
            l: later,
            h: (!later).then(|| at.map_or(START_OPEN, completion_day).to_owned()),
            n,
            ct,
        })
    }

    /// A stored record's content as it was sealed: JSON of `{ payload, synced, pending, sent? }`.
    fn open_content(&self, row: &SealedRow) -> Result<Zeroizing<Vec<u8>>, LocalError> {
        sodium::aead_decrypt(
            &row.ct,
            &record_aad(&row.id, &row.space_id),
            &row.n,
            self.key.as_slice(),
        )
        .map_err(|_| LocalError::Decrypt("record".into()))
    }

    /// [`Self::open_record`] as JSON, written after what's in `out`: the sealed content as it is,
    /// not read and written again, for a start that opens thousands (zQK6zDIE), and its content
    /// once when nothing in it waits to be pushed. [`OpenedJson::Not`], and `out` as it was, for a
    /// record with a pending server version (its bytes aren't JSON) or content in another shape
    /// than [`Self::seal_record`]'s: those take `open_record`.
    ///
    /// # Errors
    /// [`LocalError::Decrypt`] (`record`) when the key or its place don't match,
    /// [`LocalError::Malformed`] when the content isn't text.
    pub fn open_record_json(
        &self,
        row: &SealedRow,
        out: &mut String,
    ) -> Result<OpenedJson, LocalError> {
        let plain = self.open_content(row)?;
        let text =
            std::str::from_utf8(&plain).map_err(|_| LocalError::Malformed("record".into()))?;
        let Some(content) = text
            .strip_prefix('{')
            .filter(|c| c.starts_with("\"payload\":{") || c.starts_with("\"payload\":null,"))
            .and_then(|c| c.strip_suffix(",\"pending\":null}"))
            .filter(|c| !c.ends_with(",\"synced\":true"))
        else {
            return Ok(OpenedJson::Not);
        };
        let once = once(content);
        out.push_str("{\"id\":");
        out.push_str(&js::stringify(&Value::from(row.id.as_str())));
        out.push_str(",\"spaceId\":");
        out.push_str(&js::stringify(&Value::from(row.space_id.as_str())));
        out.push_str(",\"keyId\":");
        out.push_str(&js::stringify(&Value::from(row.key_id.as_str())));
        if let Some(payload) = once {
            out.push_str(",\"payload\":");
            out.push_str(payload);
            out.push_str(",\"synced\":null");
        } else {
            out.push(',');
            out.push_str(content);
        }
        out.push_str(",\"seq\":");
        out.push_str(&row.seq.to_string());
        out.push_str(",\"dirty\":");
        out.push_str(if row.dirty { "true" } else { "false" });
        out.push_str(",\"rev\":");
        out.push_str(&row.rev.to_string());
        out.push_str(",\"pending\":null}");
        Ok(if once.is_some() {
            OpenedJson::SyncedIsPayload
        } else {
            OpenedJson::Whole
        })
    }

    /// `openRecord`: a stored record, opened.
    ///
    /// # Errors
    /// [`LocalError::Decrypt`] (`record`) when the key or its place don't match,
    /// [`LocalError::Malformed`] when the content isn't a sealed record's.
    pub fn open_record(&self, row: &SealedRow) -> Result<LocalRecord, LocalError> {
        let malformed = || LocalError::Malformed("record".into());
        let plain = self.open_content(row)?;
        let Value::Object(mut body) =
            serde_json::from_slice::<Value>(&plain).map_err(|_| malformed())?
        else {
            return Err(malformed());
        };
        let payload = object_or_none(body.remove("payload")).ok_or_else(malformed)?;
        let synced = match body.remove("synced") {
            // What the payload says it is. Rows are written with it in full until every app that
            // may read them knows this form (an old tab beside a new one).
            Some(Value::Bool(true)) => match &payload {
                Some(p) => Some(merge_base(p).map_err(|_| malformed())?),
                None => None,
            },
            synced => object_or_none(synced).ok_or_else(malformed)?,
        };
        let pending = match body.remove("pending") {
            None | Some(Value::Null) => None,
            Some(Value::Object(p)) => Some(pending_of(&p).ok_or_else(malformed)?),
            Some(_) => return Err(malformed()),
        };
        // Only makes a merge better: one that doesn't read costs nothing but that.
        let sent = match body.remove("sent") {
            Some(Value::Array(sent)) => sent
                .into_iter()
                .map(sent_of)
                .collect::<Option<Vec<Sent>>>()
                .unwrap_or_default(),
            _ => Vec::new(),
        };
        Ok(LocalRecord {
            id: row.id.clone(),
            space_id: row.space_id.clone(),
            key_id: row.key_id.clone(),
            payload,
            seq: row.seq,
            dirty: row.dirty,
            rev: row.rev,
            synced,
            pending,
            sent,
        })
    }
}

/// The pending record's byte field.
const U8_FIELD: &str = "ciphertext";

/// `SealedRow`: what a stored record shows without its key.
#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct SealedRow {
    /// The record's id.
    pub id: String,
    /// Its space.
    pub space_id: String,
    /// The key it's encrypted with on the server.
    pub key_id: String,
    /// The last server version merged in.
    pub seq: u64,
    /// The local change counter.
    pub rev: u64,
    /// Has local changes.
    pub dirty: bool,
    /// `d`: dirty with a payload (what a push reads).
    pub d: bool,
    /// `p`: has a pending server version.
    pub p: bool,
    /// `c`: a completed item's completion day (UTC, `YYYY-MM-DD`).
    pub c: Option<String>,
    /// `pa`: [`LocalKey::parent_tag`] of an item's parent or a comment's task.
    pub pa: Option<String>,
    /// `l`: read after the first screen (a history chunk or a comment).
    pub l: bool,
    /// `h`: what the start reads by ([`start_key`]).
    pub h: Option<String>,
    /// The nonce.
    pub n: [u8; NONCE_BYTES],
    /// XChaCha20-Poly1305 of `{ payload, synced, pending, sent? }` as JSON.
    pub ct: Vec<u8>,
}

/// `completionDay`: the day a completed item's completion time falls on (its first 10
/// characters), as the cold index keeps it.
#[must_use]
pub fn completion_day(at: &str) -> &str {
    at.char_indices()
        .nth(10)
        .map_or(at, |(i, _)| at.get(..i).unwrap_or(at))
}

/// `startKey`: a row's `h` from its completion day `c` and whether it's read later (`l`).
#[must_use]
pub fn start_key(c: Option<&str>, l: bool) -> Option<String> {
    (!l).then(|| c.unwrap_or(START_OPEN).to_owned())
}

/// `isSealedString`: whether a stored string was sealed; values from before are plain.
#[must_use]
pub fn is_sealed_string(stored: &str) -> bool {
    stored.starts_with(VALUE_PREFIX)
}

/// `isLater` of `sync/storage.ts`: a history chunk or a comment, read after the first screen.
/// Fixtures: `fixtures/storage.fixture.json`.
#[must_use]
pub fn is_later(r: &LocalRecord) -> bool {
    let kind = r
        .payload
        .as_ref()
        .and_then(|p| p.get("type"))
        .and_then(Value::as_str);
    matches!(kind, Some("log" | "comment"))
}

fn record_aad(id: &str, space_id: &str) -> Vec<u8> {
    format!("ensydo local record v1\0{id}\0{space_id}").into_bytes()
}

fn value_aad(table: &str, id: &str) -> Vec<u8> {
    format!("ensydo local value v1\0{table}\0{id}").into_bytes()
}

/// XChaCha20-Poly1305 (with a 32-byte key and a 24-byte nonce it doesn't fail).
fn seal(
    plain: &[u8],
    aad: &[u8],
    nonce: &[u8; NONCE_BYTES],
    key: &Key,
    what: &str,
) -> Result<Vec<u8>, LocalError> {
    sodium::aead_encrypt(plain, aad, nonce, key.as_slice())
        .map_err(|_| LocalError::Seal(what.to_owned()))
}

/// Whether two payloads are the same text, their keys in the same order too.
fn same(a: Option<&Obj>, b: Option<&Obj>) -> bool {
    fn value(a: &Value, b: &Value) -> bool {
        match (a, b) {
            (Value::Object(a), Value::Object(b)) => fields(a, b),
            (Value::Array(a), Value::Array(b)) => {
                a.len() == b.len() && a.iter().zip(b).all(|(a, b)| value(a, b))
            }
            _ => a == b,
        }
    }
    fn fields(a: &Obj, b: &Obj) -> bool {
        a.len() == b.len()
            && a.iter()
                .zip(b)
                .all(|((k, a), (l, b))| k == l && value(a, b))
    }
    match (a, b) {
        (Some(a), Some(b)) => fields(a, b),
        (a, b) => a.is_none() && b.is_none(),
    }
}

/// A record's content as sealed: `{ payload, synced, pending, sent? }` as `JSON.stringify` writes it,
/// straight from the record (a page of a first sync seals 2,000).
fn content_json(r: &LocalRecord) -> Zeroizing<String> {
    let mut out = Zeroizing::new(String::from("{\"payload\":"));
    let start = out.len();
    if let Some(p) = &r.payload {
        js::write_fields(p, &mut out);
    } else {
        out.push_str("null");
    }
    let end = out.len();
    out.push_str(",\"synced\":");
    if same(r.synced.as_ref(), r.payload.as_ref()) {
        // Nothing waits to be pushed: the same text.
        out.extend_from_within(start..end);
    } else if let Some(s) = &r.synced {
        js::write_fields(s, &mut out);
    } else {
        out.push_str("null");
    }
    out.push_str(",\"pending\":");
    out.push_str(&js::stringify(
        &r.pending.as_ref().map_or(Value::Null, pending_json),
    ));
    // Last, and only when there is one: `open_record_json` reads only rows that end with `pending`.
    if !r.sent.is_empty() {
        out.push_str(",\"sent\":[");
        for (i, s) in r.sent.iter().enumerate() {
            if i > 0 {
                out.push(',');
            }
            out.push_str("{\"push\":");
            out.push_str(&js::stringify(&Value::from(s.push.as_str())));
            out.push_str(",\"version\":");
            js::write_fields(&s.version, &mut out);
            out.push('}');
        }
        out.push(']');
    }
    out.push('}');
    out
}

fn sent_of(v: Value) -> Option<Sent> {
    let mut sent = object_or_none(Some(v))??;
    let push = sent.get("push")?.as_str()?.to_owned();
    let version = object_or_none(sent.remove("version"))??;
    Some(Sent { push, version })
}

/// `Some(None)` for null, `Some(Some(o))` for an object, `None` for anything else.
fn object_or_none(v: Option<Value>) -> Option<Option<Obj>> {
    match v {
        None | Some(Value::Null) => Some(None),
        Some(Value::Object(o)) => Some(Some(o)),
        Some(_) => None,
    }
}

/// A pending copy as `pending_json` wrote it, read field by field (not through `ServerRecord`'s
/// serde, whose bytes read a `parts` marker when a caller is inside `from_parts`).
fn pending_of(p: &Map<String, Value>) -> Option<ServerRecord> {
    let text = |k: &str| p.get(k).and_then(Value::as_str).map(str::to_owned);
    Some(ServerRecord {
        space_id: text("space_id")?,
        id: text("id")?,
        key_id: text("key_id")?,
        seq: p.get("seq").and_then(Value::as_u64)?,
        ciphertext: p
            .get(U8_FIELD)
            .and_then(|c| c.get(U8))
            .and_then(Value::as_str)
            .and_then(|b| Base64::decode_vec(b).ok())?,
        trashed: match p.get("trashed") {
            None | Some(Value::Null) => None,
            Some(t) => Some(t.as_bool()?),
        },
    })
}

/// `{ ...r.pending, ciphertext: { $u8: base64 } }`: the ciphertext keeps its place.
fn pending_json(p: &ServerRecord) -> Value {
    let mut o = Map::new();
    o.insert("space_id".into(), Value::String(p.space_id.clone()));
    o.insert("id".into(), Value::String(p.id.clone()));
    o.insert("key_id".into(), Value::String(p.key_id.clone()));
    o.insert("seq".into(), Value::from(p.seq));
    let mut bytes = Map::new();
    bytes.insert(
        U8.into(),
        Value::String(Base64::encode_string(&p.ciphertext)),
    );
    o.insert(U8_FIELD.into(), Value::Object(bytes));
    if let Some(t) = p.trashed {
        o.insert("trashed".into(), Value::Bool(t));
    }
    Value::Object(o)
}
