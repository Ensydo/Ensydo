//! Port of the TS core's `sharing.ts`: contacts (trust on first use of a user's public keys,
//! the post-quantum one pinned next to the X25519 one), a list's keys sealed to a user and opened
//! from one ([`crate::pq`]'s share boxes), the key records they're kept in, placements and the
//! user's profile. Tests: `sharing.test.ts`, `sync/kem-pin.test.ts`, `members.test.ts` on the
//! shim, and `tests/sharing.rs` (valibot's messages for a share message that isn't one).

use crate::sorted::sort_shared;
use core::cmp::Ordering;

use serde_json::{Value, json};
use zeroize::Zeroizing;

use crate::encoding::to_base64;
use crate::js::{number_to_string, stringify};
use crate::keys::{KeyError, generate_key, record_ids};
use crate::merge::{Obj, old_profile_name, set_fields};
use crate::pq::{self, Recipient};
use crate::repo::{Result, fail, fields_of, str_field, type_of};
use crate::sync::engine::{EngineError, RecordRef, SyncEngine, parse_key_id, space_key_id};
use crate::sync::shell::{Shell, ShellRandom};
use crate::sync::storage::StorageAdapter;
use crate::sync::transport::Transport;
use ensydo_types::payload::PAYLOAD_SCHEMA;
use ensydo_types::protocol::{SpaceInfo, SpaceRole};

/// `MAX_SHARE_SEALED` (protocol.ts): the longest sealed share the server takes.
pub const MAX_SHARE_SEALED: usize = 32 * 1024;

/// `KEY_B64`: a 32-byte key in base64 (any other length would make every push under it throw).
const KEY_B64: usize = 44;

/// What sealing or opening a share fails with besides the engine's errors.
#[derive(Debug, Clone, PartialEq, thiserror::Error)]
pub enum SharingError {
    /// The engine's (`LockedError`, storage, a key derivation, a plain `Error`).
    #[error(transparent)]
    Engine(#[from] EngineError),
    /// `NoKemKeyError`: the recipient's app hasn't registered a post-quantum key yet.
    #[error("This user has no post-quantum key yet")]
    NoKemKey,
    /// `BadShareError`: the share opened, but its message can never be used.
    #[error("This share can't be used: {0}")]
    BadShare(String),
}

impl From<KeyError> for SharingError {
    fn from(err: KeyError) -> Self {
        Self::Engine(err.into())
    }
}

/// `UserInfo` (protocol.ts): a user as the server lists them.
#[derive(Debug, Clone, PartialEq, Eq, Default)]
pub struct UserInfo {
    /// Their ID.
    pub id: String,
    /// Their email, if the server gives it.
    pub email: Option<String>,
    /// Their X25519 public key (base64).
    pub public_key: String,
    /// Their X-Wing public key, once their app registered one (`None` for null or missing).
    pub kem_public_key: Option<String>,
}

/// `Contact`: what the user's devices remember of someone.
#[derive(Debug, Clone, PartialEq)]
pub struct Contact {
    /// Their ID.
    pub user_id: String,
    /// Their email, if known.
    pub email: Option<String>,
    /// The X25519 public key pinned for them.
    pub public_key: String,
    /// The post-quantum key pinned for them, once seen (oy3ABmLw).
    pub kem_public_key: Option<String>,
    /// Whether fingerprints were compared.
    pub verified: bool,
    /// The generation of identity keys `public_key` is of (`IDENTITY_EPOCH`).
    pub key_epoch: f64,
}

/// `checkKey`'s status of a user's keys against what the user's devices knew.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum KeyStatus {
    /// Never seen.
    New,
    /// As remembered (or taken now without a warning).
    Known,
    /// Another key than the one remembered: warn.
    Changed,
}

/// `checkKey`'s answer.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct KeyCheck {
    /// How the keys compare.
    pub status: KeyStatus,
    /// Whether the remembered key was verified.
    pub verified: bool,
}

/// `PublicKeySchema`: `/^[A-Za-z0-9+/]{43}=$/`.
#[must_use]
pub fn is_public_key(s: &str) -> bool {
    is_b64_key(s, 43, 1)
}

/// `KemPublicKeySchema`: `/^[A-Za-z0-9+/]{1622}==$/`.
#[must_use]
pub fn is_kem_public_key(s: &str) -> bool {
    is_b64_key(s, 1622, 2)
}

/// `chars` base64 characters (no `-`/`_`) followed by `pad` `=`.
fn is_b64_key(s: &str, chars: usize, pad: usize) -> bool {
    let b = s.as_bytes();
    b.len() == chars + pad
        && b.iter().enumerate().all(|(i, c)| {
            if i < chars {
                c.is_ascii_alphanumeric() || *c == b'+' || *c == b'/'
            } else {
                *c == b'='
            }
        })
}

/// The personal space's record `id`, under the master key.
fn personal_ref<St: StorageAdapter, T: Transport, Sh: Shell>(
    engine: &SyncEngine<St, T, Sh>,
    id: String,
) -> RecordRef {
    RecordRef {
        space_id: engine.personal_space().to_owned(),
        id,
        key_id: "master".into(),
    }
}

/// `contactRecordId(engine, userId)`
async fn contact_id<St: StorageAdapter, T: Transport, Sh: Shell>(
    engine: &SyncEngine<St, T, Sh>,
    user_id: &str,
) -> Result<String> {
    Ok(record_ids::contact(
        engine.id_key().await?.as_slice(),
        user_id,
    )?)
}

/// `keyRecordId(engine, spaceId, version)`
pub(crate) async fn key_id<St: StorageAdapter, T: Transport, Sh: Shell>(
    engine: &SyncEngine<St, T, Sh>,
    space_id: &str,
    version: u64,
) -> Result<String> {
    Ok(record_ids::key(
        engine.id_key().await?.as_slice(),
        space_id,
        version,
    )?)
}

/// A contact's fields from a payload, if it's a contact.
fn contact_of(p: &Obj) -> Option<Contact> {
    if type_of(p) != "contact" {
        return None;
    }
    let f = fields_of(p);
    let text = |k: &str| str_field(f, k).map(str::to_owned);
    Some(Contact {
        user_id: text("userId").unwrap_or_default(),
        email: text("email"),
        public_key: text("publicKey").unwrap_or_default(),
        kem_public_key: text("kemPublicKey"),
        verified: f.get("verified").and_then(Value::as_bool).unwrap_or(false),
        key_epoch: f.get("keyEpoch").and_then(Value::as_f64).unwrap_or(1.0),
    })
}

/// `getContact(engine, userId)`
///
/// # Errors
/// The engine's.
pub async fn get_contact<St: StorageAdapter, T: Transport, Sh: Shell>(
    engine: &SyncEngine<St, T, Sh>,
    user_id: &str,
) -> Result<Option<Contact>> {
    let id = contact_id(engine, user_id).await?;
    Ok(engine
        .personal_record(&id)
        .await?
        .and_then(|r| r.payload)
        .as_ref()
        .and_then(contact_of))
}

/// `listContacts(engine)`: the contacts with an email, sorted by it with `collate` (TS's
/// `localeCompare`, which the host gives: the kernel has no locale's collation).
///
/// # Errors
/// The engine's.
pub async fn list_contacts<St: StorageAdapter, T: Transport, Sh: Shell>(
    engine: &SyncEngine<St, T, Sh>,
    collate: impl Fn(&str, &str) -> Ordering,
) -> Result<Vec<Contact>> {
    // Waits, as personalRecord does, for records under legacy IDs to have moved (rekeyPersonal).
    engine.personal_record("").await?;
    let mut contacts: Vec<Contact> = engine
        .storage
        .by_space(engine.personal_space())
        .await?
        .iter()
        .filter_map(|r| r.payload.as_ref().and_then(contact_of))
        .filter(|c| c.email.as_deref().is_some_and(|e| !e.is_empty()))
        .collect();
    sort_shared(&mut contacts, |a, b| {
        collate(
            a.email.as_deref().unwrap_or_default(),
            b.email.as_deref().unwrap_or_default(),
        )
    });
    Ok(contacts)
}

/// `checkKey(engine, user)`: how a user's public keys compare with what this user knew. A key
/// remembered before the identity reset gives way to the server's once, unverified; the first
/// post-quantum key seen is taken without a warning (keeping `verified`), another one later is
/// `Changed`.
///
/// # Errors
/// The engine's.
pub async fn check_key<St: StorageAdapter, T: Transport, Sh: Shell>(
    engine: &SyncEngine<St, T, Sh>,
    user: &UserInfo,
) -> Result<KeyCheck> {
    let (check, take) = compare_key(engine, user).await?;
    match take {
        Take::Nothing => {}
        Take::Kem(id, kem) => {
            set_contact_fields(engine, &id, &[("kemPublicKey", Some(json!(kem)))]).await?;
        }
        // repin: takes the key after the identity reset, only the key, not verified.
        Take::Repin(id, key_epoch) => {
            let mut values = vec![("publicKey", Some(json!(user.public_key)))];
            if let Some(kem) = user
                .kem_public_key
                .as_deref()
                .filter(|k| is_kem_public_key(k))
            {
                values.push(("kemPublicKey", Some(json!(kem))));
            }
            values.push(("verified", Some(json!(false))));
            values.push(("keyEpoch", Some(json!(key_epoch))));
            set_contact_fields(engine, &id, &values).await?;
        }
    }
    Ok(check)
}

/// `peekKey(engine, user)`: what [`check_key`] would answer, without taking any key: for a list,
/// a request or a row on screen, where only an action the user takes may remember a key.
///
/// # Errors
/// The engine's.
pub async fn peek_key<St: StorageAdapter, T: Transport, Sh: Shell>(
    engine: &SyncEngine<St, T, Sh>,
    user: &UserInfo,
) -> Result<KeyCheck> {
    Ok(compare_key(engine, user).await?.0)
}

/// What [`check_key`] takes into the contact (by its record id) along with its answer.
enum Take {
    Nothing,
    /// The first post-quantum key.
    Kem(String, String),
    /// The key after the identity reset, of this epoch.
    Repin(String, u32),
}

/// [`check_key`]'s answer and what it would take, writing nothing.
async fn compare_key<St: StorageAdapter, T: Transport, Sh: Shell>(
    engine: &SyncEngine<St, T, Sh>,
    user: &UserInfo,
) -> Result<(KeyCheck, Take)> {
    let id = contact_id(engine, &user.id).await?;
    let changed = KeyCheck {
        status: KeyStatus::Changed,
        verified: false,
    };
    let Some(f) = engine
        .personal_record(&id)
        .await?
        .and_then(|r| r.payload)
        .as_ref()
        .and_then(contact_of)
    else {
        let new = KeyCheck {
            status: KeyStatus::New,
            verified: false,
        };
        return Ok((new, Take::Nothing));
    };
    let user_kem = user.kem_public_key.as_deref().filter(|k| !k.is_empty());
    if f.public_key == user.public_key {
        let known = KeyCheck {
            status: KeyStatus::Known,
            verified: f.verified,
        };
        let Some(kem) = user_kem else {
            return Ok((known, Take::Nothing));
        };
        if f.kem_public_key.as_deref() == Some(kem) {
            return Ok((known, Take::Nothing));
        }
        if f.kem_public_key.as_deref().is_some_and(|k| !k.is_empty()) || !is_kem_public_key(kem) {
            return Ok((changed, Take::Nothing));
        }
        return Ok((known, Take::Kem(id, kem.to_owned())));
    }
    if !is_public_key(&user.public_key) {
        return Ok((changed, Take::Nothing));
    }
    let epoch = engine.identity_epoch().await?;
    if f.key_epoch >= f64::from(epoch) {
        return Ok((changed, Take::Nothing));
    }
    let repinned = KeyCheck {
        status: KeyStatus::Known,
        verified: false,
    };
    Ok((repinned, Take::Repin(id, epoch)))
}

/// Sets fields of an existing contact record (`pinKem`, `repin`, `setContactProfile`).
async fn set_contact_fields<St: StorageAdapter, T: Transport, Sh: Shell>(
    engine: &SyncEngine<St, T, Sh>,
    id: &str,
    values: &[(&str, Option<Value>)],
) -> Result<()> {
    let values: Vec<(String, Option<Value>)> = values
        .iter()
        .map(|(k, v)| ((*k).to_owned(), v.clone()))
        .collect();
    let next = engine.edit_clock();
    engine
        .write(&personal_ref(engine, id.to_owned()), |cur| {
            let cur = cur
                .filter(|c| type_of(c) == "contact")
                .ok_or_else(|| fail("No contact"))?;
            Ok(set_fields(cur, &values, &mut |p: &str| next(p))?)
        })
        .await
}

/// `trustContact(engine, user, verified)`: remembers (or updates) a user's keys; `verified` once
/// fingerprints were compared.
///
/// # Errors
/// The engine's.
pub async fn trust_contact<St: StorageAdapter, T: Transport, Sh: Shell>(
    engine: &SyncEngine<St, T, Sh>,
    user: &UserInfo,
    verified: bool,
) -> Result<()> {
    let id = contact_id(engine, &user.id).await?;
    let next = engine.edit_clock();
    let key_epoch = engine.identity_epoch().await?;
    let kem = user
        .kem_public_key
        .as_deref()
        .filter(|k| is_kem_public_key(k));
    let email = user.email.as_deref().map_or(Value::Null, |e| json!(e));
    let mut values: Vec<(String, Option<Value>)> = vec![
        ("userId".into(), Some(json!(user.id))),
        ("email".into(), Some(email)),
        ("publicKey".into(), Some(json!(user.public_key))),
    ];
    if let Some(k) = kem {
        values.push(("kemPublicKey".into(), Some(json!(k))));
    }
    values.push(("verified".into(), Some(json!(verified))));
    values.push(("keyEpoch".into(), Some(json!(key_epoch))));
    engine
        .write(&personal_ref(engine, id), |cur| {
            let mut clock = |p: &str| next(p);
            if let Some(c) = cur.filter(|c| type_of(c) == "contact") {
                return Ok(set_fields(c, &values, &mut clock)?);
            }
            // A new one leaves out a null email and an unverified `verified`.
            let mut fields = Obj::new();
            for (k, v) in &values {
                match (k.as_str(), v) {
                    ("email", Some(Value::Null)) | ("verified", Some(Value::Bool(false))) => {}
                    (_, Some(v)) => {
                        fields.insert(k.clone(), v.clone());
                    }
                    (_, None) => {}
                }
            }
            Ok(payload("contact", &clock(""), fields))
        })
        .await
}

/// A new record's payload: `{ type, schema, t, fields }`.
fn payload(kind: &str, t: &str, fields: Obj) -> Obj {
    let mut out = Obj::new();
    out.insert("type".into(), json!(kind));
    out.insert("schema".into(), json!(PAYLOAD_SCHEMA));
    out.insert("t".into(), json!(t));
    out.insert("fields".into(), Value::Object(fields));
    out
}

/// `canSeal(user)`: whether keys can be sealed to a user: they have both public keys.
#[must_use]
pub fn can_seal(public_key: Option<&str>, kem_public_key: Option<&str>) -> bool {
    public_key.is_some_and(|k| !k.is_empty()) && kem_public_key.is_some_and(|k| !k.is_empty())
}

/// `Number.MAX_SAFE_INTEGER`: the largest key version a share message's JSON can name exactly.
const MAX_SAFE_INTEGER: f64 = 9_007_199_254_740_991.0;

/// A version number a share message carries, read as `JSON.parse` reads it (an `f64`), as the
/// key version it names (`None`: above 2^53, which no device makes: TS takes it, the port
/// refuses it).
fn version_of(n: &Value) -> Option<u64> {
    let n = n.as_f64()?;
    if n.fract() != 0.0 || !(0.0..=MAX_SAFE_INTEGER + 1.0).contains(&n) {
        return None;
    }
    number_to_string(n).parse().ok()
}

/// Wipes the `key` strings of a share message's JSON (and of its `keys`), which serde_json can't
/// hold in `Zeroizing`.
fn wipe_keys(value: &mut Value) {
    use zeroize::Zeroize as _;
    match value {
        Value::Object(o) => {
            for (k, v) in o.iter_mut() {
                match v {
                    Value::String(s) if k == "key" => s.zeroize(),
                    Value::Object(_) | Value::Array(_) => wipe_keys(v),
                    _ => {}
                }
            }
        }
        Value::Array(a) => a.iter_mut().for_each(wipe_keys),
        _ => {}
    }
}

/// `profileKeySettled(engine, spaceId)`: whether the profile space's key may be given to others:
/// its record is on the server. Until then another of the user's devices may have made one too,
/// and that one wins: whoever got this one would keep it (a profile's key can't be swapped) and
/// never read the profile. Asked right before each [`seal_space_key`] of a profile; while it's
/// `false`, the sending waits for the next sync.
///
/// # Errors
/// The engine's.
pub async fn profile_key_settled<St: StorageAdapter, T: Transport, Sh: Shell>(
    engine: &SyncEngine<St, T, Sh>,
    space_id: &str,
) -> Result<bool> {
    match engine.current_key_id(space_id).await? {
        Some(key_id) => engine.key_on_server(&key_id).await,
        None => Ok(false),
    }
}

/// `sealSpaceKey(engine, spaceId, recipient, extra)`: a list's keys sealed to a user (an
/// invitation or a new key version): the newest one, and the older ones this device has as long
/// as they fit in [`MAX_SHARE_SEALED`] (the oldest left out first). `extra`: the message's
/// `name`, `parent`, `owner`, `next`, `holds` and `routine`, set after the keys as TS spreads them.
///
/// # Errors
/// "No key for list …", [`SharingError::NoKemKey`], the engine's.
pub async fn seal_space_key<St: StorageAdapter, T: Transport, Sh: Shell>(
    engine: &SyncEngine<St, T, Sh>,
    space_id: &str,
    recipient: &UserInfo,
    extra: &Obj,
) -> core::result::Result<String, SharingError> {
    let version = engine
        .current_key_id(space_id)
        .await?
        .and_then(|k| parse_key_id(&k))
        .map(|(_, v)| v)
        .filter(|v| *v > 0);
    let key = match version {
        Some(v) => engine.space_key(space_id, v).await?.map(|k| (v, k)),
        None => None,
    };
    let Some((version, key)) = key else {
        return Err(fail(format!("No key for list {space_id}")).into());
    };
    let mut keys: Vec<Value> = Vec::new();
    for old in 1..version {
        if let Some(k) = engine.space_key(space_id, old).await? {
            keys.push(json!({ "version": old, "key": to_base64(k.as_slice()) }));
        }
    }
    let Some(kem) = recipient
        .kem_public_key
        .as_deref()
        .filter(|k| !k.is_empty())
    else {
        return Err(SharingError::NoKemKey);
    };
    let identity = engine.identity()?;
    let mut rng = ShellRandom(&engine.shell);
    let key = Zeroizing::new(to_base64(key.as_slice()));
    let mut first = 0;
    loop {
        let mut message = Obj::new();
        message.insert("spaceId".into(), json!(space_id));
        message.insert("version".into(), json!(version));
        message.insert("key".into(), json!(*key));
        let older = keys.get(first..).unwrap_or_default();
        if !older.is_empty() {
            message.insert("keys".into(), Value::Array(older.to_vec()));
        }
        for (k, v) in extra {
            message.insert(k.clone(), v.clone());
        }
        let mut message = Value::Object(message);
        let text = Zeroizing::new(stringify(&message));
        wipe_keys(&mut message);
        let sealed = match pq::seal_for_user(
            &mut rng,
            text.as_bytes(),
            &recipient.public_key,
            Some(kem),
            identity.secret_key.as_slice(),
        ) {
            Ok(sealed) => sealed,
            Err(e) => {
                keys.iter_mut().for_each(wipe_keys);
                return Err(e.into());
            }
        };
        if sealed.len() <= MAX_SHARE_SEALED || older.is_empty() {
            keys.iter_mut().for_each(wipe_keys);
            return Ok(sealed);
        }
        first += 1;
    }
}

/// `ShareMessage`: what an invitation or a new key version carries, as valibot's
/// `ShareMessageSchema` gives it (`json`: its output, the schema's keys in its order).
#[derive(Debug, Clone, PartialEq)]
pub struct ShareMessage {
    /// The list.
    pub space_id: String,
    /// The newest version.
    pub version: u64,
    /// Its key (base64).
    pub key: String,
    /// The older versions, each with its key.
    pub keys: Vec<(u64, String)>,
    /// The message as JSON.
    pub json: Obj,
}

impl Drop for ShareMessage {
    fn drop(&mut self) {
        use zeroize::Zeroize as _;
        self.key.zeroize();
        for (_, k) in &mut self.keys {
            k.zeroize();
        }
        let wipe = |o: &mut Obj| {
            if let Some(Value::String(k)) = o.get_mut("key") {
                k.zeroize();
            }
        };
        wipe(&mut self.json);
        if let Some(Value::Array(keys)) = self.json.get_mut("keys") {
            keys.iter_mut()
                .filter_map(Value::as_object_mut)
                .for_each(wipe);
        }
    }
}

/// `openSpaceKey(engine, share)`: opens a list key someone sent.
///
/// # Errors
/// `WrongSenderError` (the engine's [`KeyError::WrongSender`]) if it isn't from their key,
/// [`SharingError::BadShare`] if it's no share message or for another list.
pub async fn open_space_key<St: StorageAdapter, T: Transport, Sh: Shell>(
    engine: &SyncEngine<St, T, Sh>,
    space_id: &str,
    sealed: &str,
    from_public_key: &str,
) -> core::result::Result<ShareMessage, SharingError> {
    let identity = engine.identity()?;
    let kem = engine.kem_identity()?;
    let recipient = Recipient {
        public_key: &identity.public_key,
        secret_key: identity.secret_key.as_slice(),
        kem_public_key: &kem.public_key,
        kem_secret_key: kem.secret_key.as_slice(),
    };
    let opened = pq::open_from_user(sealed, from_public_key, &recipient)?;
    // `JSON.parse(new TextDecoder().decode(…))`: what isn't JSON is no message from their key.
    let text = Zeroizing::new(String::from_utf8_lossy(&opened).into_owned());
    let text = text.strip_prefix('\u{feff}').unwrap_or(&text);
    // It opened, so it is from their key: JSON serde_json doesn't read (a number beyond f64, a
    // lone surrogate, nesting past 128, all of which JSON.parse takes) is a share this port can't
    // use, not a wrong sender (crates/docs/porting.md).
    let mut value: Value = serde_json::from_str(text)
        .map_err(|e| SharingError::BadShare(format!("it isn't JSON the kernel reads ({e})")))?;
    let message = check_share_message(&value, space_id);
    wipe_keys(&mut value);
    message
}

/// `openSpaceKey`'s checks of an opened message: valibot's `ShareMessageSchema` (the first
/// issue's message), then that it's for `space_id` and brings only older versions, each once.
///
/// # Errors
/// [`SharingError::BadShare`].
pub fn check_share_message(
    value: &Value,
    space_id: &str,
) -> core::result::Result<ShareMessage, SharingError> {
    let message = share_message(value).map_err(SharingError::BadShare)?;
    if message.space_id != space_id {
        return Err(SharingError::BadShare("the key is for another list".into()));
    }
    // sealSpaceKey sends only versions older than the newest, each once: a sender planting one
    // newer (or a second key for one) would have the recipient write under a key only they hold.
    let mut seen = std::collections::BTreeSet::new();
    if message
        .keys
        .iter()
        .any(|(v, _)| *v >= message.version || !seen.insert(*v))
    {
        return Err(SharingError::BadShare(
            "it names a key version twice, or one not older than its own".into(),
        ));
    }
    Ok(message)
}

/// valibot's `_stringify` of what it received.
fn received(v: Option<&Value>) -> String {
    match v {
        None => "undefined".into(),
        Some(Value::Null) => "null".into(),
        Some(Value::Bool(b)) => b.to_string(),
        Some(Value::Number(n)) => number_to_string(n.as_f64().unwrap_or(f64::NAN)),
        Some(Value::String(s)) => format!("\"{s}\""),
        Some(Value::Array(_)) => "Array".into(),
        Some(Value::Object(_)) => "Object".into(),
    }
}

/// valibot's issue message.
fn issue(label: &str, expected: Option<&str>, received: &str) -> String {
    match expected {
        Some(e) => format!("Invalid {label}: Expected {e} but received {received}"),
        None => format!("Invalid {label}: Received {received}"),
    }
}

/// What valibot checks a value with, in `ShareMessageSchema`; `Err` is the first issue's message.
type Check<T> = core::result::Result<T, String>;

/// `v.object`'s own check: anything `typeof 'object'` but null (an array too, with no keys).
fn object_of(v: &Value) -> Check<Option<&Obj>> {
    match v {
        Value::Object(o) => Ok(Some(o)),
        Value::Array(_) => Ok(None),
        _ => Err(issue("type", Some("Object"), &received(Some(v)))),
    }
}

/// A required key of an object (`Invalid key` when it's missing).
fn required<'a>(o: Option<&'a Obj>, key: &str) -> Check<&'a Value> {
    o.and_then(|o| o.get(key))
        .ok_or_else(|| issue("key", Some(&format!("\"{key}\"")), "undefined"))
}

/// `v.string()`
fn string(v: &Value) -> Check<&str> {
    v.as_str()
        .ok_or_else(|| issue("type", Some("string"), &received(Some(v))))
}

/// `v.pipe(v.string(), v.maxLength(max))` (UTF-16 length, as JS counts).
fn string_max(v: &Value, max: usize) -> Check<&str> {
    let s = string(v)?;
    let len = s.encode_utf16().count();
    if len > max {
        return Err(issue("length", Some(&format!("<={max}")), &len.to_string()));
    }
    Ok(s)
}

/// `v.pipe(v.number(), v.integer(), v.minValue(1))`
fn check_version(v: &Value) -> Check<u64> {
    let n = v
        .as_f64()
        .ok_or_else(|| issue("type", Some("number"), &received(Some(v))))?;
    if n.fract() != 0.0 {
        return Err(issue("integer", None, &received(Some(v))));
    }
    if n < 1.0 {
        return Err(issue("value", Some(">=1"), &received(Some(v))));
    }
    // Beyond 2^53 no key version goes: valibot takes it, the port refuses it (crates/docs/porting.md).
    version_of(v).ok_or_else(|| {
        issue(
            "value",
            Some(&format!("<={}", number_to_string(MAX_SAFE_INTEGER))),
            &received(Some(v)),
        )
    })
}

/// valibot's `BASE64_REGEX`, `/^(?:[\da-z+/]{4})*(?:[\da-z+/]{2}==|[\da-z+/]{3}=)?$/iu`:
/// groups of 4, the last one maybe padded. Case-insensitive with `u`, `[a-z]` also matches `ſ`
/// (U+017F) and the Kelvin sign (U+212A), which case-fold to `s` and `k`.
fn is_base64(s: &str) -> bool {
    let chars: Vec<char> = s.chars().collect();
    let pad = chars.iter().rev().take_while(|c| **c == '=').count();
    let alphabet =
        |c: &char| c.is_ascii_alphanumeric() || matches!(c, '+' | '/' | '\u{17f}' | '\u{212a}');
    chars.len().is_multiple_of(4) && pad <= 2 && chars.iter().take(chars.len() - pad).all(alphabet)
}

/// `v.pipe(v.string(), v.base64(), v.length(KEY_B64))`
fn check_key64(v: &Value) -> Check<String> {
    let s = string(v)?;
    if !is_base64(s) {
        return Err(issue("Base64", None, &received(Some(v))));
    }
    let len = s.encode_utf16().count();
    if len != KEY_B64 {
        return Err(issue("length", Some("44"), &len.to_string()));
    }
    Ok(s.to_owned())
}

/// `v.pipe(v.array(item), v.maxLength(max))`
fn array<T>(v: &Value, max: usize, item: impl Fn(&Value) -> Check<T>) -> Check<Vec<T>> {
    let a = v
        .as_array()
        .ok_or_else(|| issue("type", Some("Array"), &received(Some(v))))?;
    let items = a.iter().map(item).collect::<Check<Vec<T>>>()?;
    if a.len() > max {
        return Err(issue(
            "length",
            Some(&format!("<={max}")),
            &a.len().to_string(),
        ));
    }
    Ok(items)
}

/// `ShareMessageSchema`'s parse: the typed message and valibot's output (the schema's keys, in
/// its order; unknown ones left out).
fn share_message(value: &Value) -> Check<ShareMessage> {
    let o = object_of(value)?;
    let mut json = Obj::new();
    let space_id = string(required(o, "spaceId")?)?.to_owned();
    json.insert("spaceId".into(), json!(space_id));
    let v = required(o, "version")?;
    let version = check_version(v)?;
    // As JSON.parse read it: above 2^53, rounded.
    json.insert("version".into(), json!(version));
    let key = check_key64(required(o, "key")?)?;
    json.insert("key".into(), json!(key));
    let optional = |k: &str| o.and_then(|o| o.get(k));
    let mut keys = Vec::new();
    if let Some(v) = optional("keys") {
        let parsed = array(v, 1000, |e| {
            let eo = object_of(e)?;
            let n = required(eo, "version")?;
            let version = check_version(n)?;
            let key = check_key64(required(eo, "key")?)?;
            Ok((version, key))
        })?;
        let mut out = Vec::new();
        for (version, key) in parsed {
            out.push(json!({ "version": version, "key": key }));
            keys.push((version, key));
        }
        json.insert("keys".into(), Value::Array(out));
    }
    if let Some(v) = optional("name") {
        json.insert("name".into(), json!(string_max(v, 500)?));
    }
    if let Some(v) = optional("routine") {
        let b = v
            .as_bool()
            .ok_or_else(|| issue("type", Some("boolean"), &received(Some(v))))?;
        json.insert("routine".into(), json!(b));
    }
    if let Some(v) = optional("parent") {
        json.insert("parent".into(), json!(string(v)?));
    }
    if let Some(v) = optional("holds") {
        let holds = array(v, 100, |h| string(h).map(str::to_owned))?;
        json.insert("holds".into(), json!(holds));
    }
    for who in ["owner", "next"] {
        if let Some(v) = optional(who) {
            let oo = object_of(v)?;
            let id = string(required(oo, "id")?)?;
            let public_key = string_max(required(oo, "publicKey")?, 64)?;
            json.insert(who.into(), json!({ "id": id, "publicKey": public_key }));
        }
    }
    Ok(ShareMessage {
        space_id,
        version,
        key,
        keys,
        json,
    })
}

/// A key record's payload.
fn key_payload(space_id: &str, version: u64, key: &str, t: &str, profile: bool) -> Obj {
    let mut out = Obj::new();
    out.insert("type".into(), json!("key"));
    out.insert("schema".into(), json!(PAYLOAD_SCHEMA));
    out.insert("spaceId".into(), json!(space_id));
    out.insert("version".into(), json!(version));
    out.insert("key".into(), json!(key));
    out.insert("t".into(), json!(t));
    if profile {
        out.insert("from".into(), json!("profile"));
    }
    out
}

/// Whether a personal record is a key record.
async fn has_key<St: StorageAdapter, T: Transport, Sh: Shell>(
    engine: &SyncEngine<St, T, Sh>,
    id: &str,
) -> Result<bool> {
    Ok(engine
        .personal_record(id)
        .await?
        .and_then(|r| r.payload)
        .is_some_and(|p| type_of(&p) == "key"))
}

/// `storeSpaceKey(engine, message)`: saves the list keys received (the older ones, then the
/// newest) into the user's key records; the first one per version stays.
///
/// # Errors
/// The engine's.
pub async fn store_space_key<St: StorageAdapter, T: Transport, Sh: Shell>(
    engine: &SyncEngine<St, T, Sh>,
    space_id: &str,
    version: u64,
    key: &str,
    keys: &[(u64, String)],
) -> Result<()> {
    let all = keys
        .iter()
        .map(|(v, k)| (*v, k.as_str()))
        .chain([(version, key)]);
    for (version, key) in all {
        let id = key_id(engine, space_id, version).await?;
        if has_key(engine, &id).await? {
            continue;
        }
        let t = engine.now();
        engine
            .write(&personal_ref(engine, id), |_| {
                Ok(key_payload(space_id, version, key, &t, false))
            })
            .await?;
    }
    Ok(())
}

/// `storeProfileKey(engine, message)`: saves the key a profile share brought apart from the list
/// keys (`profileKeyRecordId`; the first one stays).
///
/// # Errors
/// The engine's.
pub async fn store_profile_key<St: StorageAdapter, T: Transport, Sh: Shell>(
    engine: &SyncEngine<St, T, Sh>,
    space_id: &str,
    key: &str,
) -> Result<()> {
    let id = record_ids::profile_key(engine.id_key().await?.as_slice(), space_id)?;
    if has_key(engine, &id).await? {
        return Ok(());
    }
    let t = engine.now();
    engine
        .write(&personal_ref(engine, id), |_| {
            Ok(key_payload(space_id, 1, key, &t, true))
        })
        .await
}

/// `rotateSpaceKey(engine, spaceId)`: a new key version for a list, once the server holds this
/// device's key for it (another device's key for the version: rotates again, up to 5 times).
/// `from`: the key the list waits for ([`SpaceInfo::old_key`](ensydo_types::protocol::SpaceInfo)),
/// only as the version after this one, and only while the server says that everyone's apps are
/// ready. The record says that this user's app made it ([`KeyPayload::made`](ensydo_types::payload::KeyPayload)).
///
/// # Errors
/// "List … belongs to someone else now", "List … doesn't get a new key now", "The new key for list
/// … didn't reach the server",
/// "Couldn't rotate the key of list …", the engine's.
pub async fn rotate_space_key<St: StorageAdapter, T: Transport, Sh: Shell>(
    engine: &SyncEngine<St, T, Sh>,
    space_id: &str,
    from: Option<u64>,
) -> Result<u64> {
    for _ in 0..5 {
        engine.sync().await?;
        // Handed over meanwhile, by another device of this user: the server would refuse to send
        // the key, and what this user's devices write under it nobody else could read.
        let spaces = engine.spaces().await?;
        if spaces
            .iter()
            .any(|s| s.id == space_id && s.role != SpaceRole::Owner)
        {
            return Err(fail(format!(
                "List {space_id} belongs to someone else now: no new key made"
            )));
        }
        let current = engine
            .current_key_id(space_id)
            .await?
            .and_then(|k| parse_key_id(&k))
            .map_or(0, |(_, v)| v);
        let ready = |s: &SpaceInfo| s.id == space_id && s.old_key_ready.is_some();
        if from.is_some_and(|v| v != current || !spaces.iter().any(ready)) {
            return Err(fail(format!("List {space_id} doesn't get a new key now")));
        }
        let version = current.saturating_add(1);
        let key = Zeroizing::new(to_base64(
            generate_key(&mut ShellRandom(&engine.shell)).as_slice(),
        ));
        let id = key_id(engine, space_id, version).await?;
        let t = engine.now();
        if !has_key(engine, &id).await? {
            engine
                .write(&personal_ref(engine, id.clone()), |_| {
                    let mut p = key_payload(space_id, version, &key, &t, false);
                    p.insert("made".into(), json!(true));
                    Ok(p)
                })
                .await?;
        }
        engine.sync().await?;
        let Some(r) = engine.personal_record(&id).await? else {
            continue;
        };
        let mine = r.payload.as_ref().is_some_and(|p| {
            type_of(p) == "key" && p.get("key").and_then(Value::as_str) == Some(key.as_str())
        });
        if !mine {
            continue;
        }
        if r.seq > 0 && !r.dirty {
            // A higher one was there already: only the newest counts, so another round.
            if engine.current_key_id(space_id).await? != Some(space_key_id(space_id, version)) {
                continue;
            }
            return Ok(version);
        }
        return Err(fail(format!(
            "The new key for list {space_id} didn't reach the server"
        )));
    }
    Err(fail(format!(
        "Couldn't rotate the key of list {space_id}: other devices keep rotating it"
    )))
}

/// `setPlacement(engine, listId, parent)`: keeps a list inside another one (or at the top) in
/// this user's own sidebar only.
///
/// # Errors
/// The engine's.
pub async fn set_placement<St: StorageAdapter, T: Transport, Sh: Shell>(
    engine: &SyncEngine<St, T, Sh>,
    list_id: &str,
    parent: Option<&str>,
) -> Result<()> {
    let id = record_ids::placement(engine.id_key().await?.as_slice(), list_id)?;
    let next = engine.edit_clock();
    let values = vec![
        ("list".to_owned(), Some(json!(list_id))),
        (
            "parent".to_owned(),
            Some(parent.map_or(Value::Null, |p| json!(p))),
        ),
    ];
    engine
        .write(&personal_ref(engine, id), |cur| {
            let mut clock = |p: &str| next(p);
            if let Some(c) = cur.filter(|c| type_of(c) == "placement") {
                return Ok(set_fields(c, &values, &mut clock)?);
            }
            let mut fields = Obj::new();
            fields.insert("list".into(), json!(list_id));
            if let Some(p) = parent {
                fields.insert("parent".into(), json!(p));
            }
            Ok(payload("placement", &clock(""), fields))
        })
        .await
}

/// `ensureProfile(engine, spaceId)`: makes sure the user's profile space has a key and a profile
/// record, so it can be shared. Safe to run on every start.
///
/// # Errors
/// The engine's.
pub async fn ensure_profile<St: StorageAdapter, T: Transport, Sh: Shell>(
    engine: &SyncEngine<St, T, Sh>,
    space_id: &str,
) -> Result<()> {
    if engine.current_key_id(space_id).await?.is_none() {
        let key = Zeroizing::new(to_base64(
            generate_key(&mut ShellRandom(&engine.shell)).as_slice(),
        ));
        store_space_key(engine, space_id, 1, &key, &[]).await?;
    }
    let has_profile = engine
        .storage
        .get(space_id)
        .await?
        .and_then(|r| r.payload)
        .is_some_and(|p| type_of(&p) == "profile");
    if has_profile {
        return Ok(());
    }
    let t = engine.now();
    let key_id = engine.current_key_id(space_id).await?.unwrap_or_default();
    let r = RecordRef {
        space_id: space_id.to_owned(),
        id: space_id.to_owned(),
        key_id,
    };
    engine
        .write(&r, |cur| match cur {
            Some(c) if type_of(c) == "profile" => Ok(c.clone()),
            _ => Ok(payload("profile", &t, Obj::new())),
        })
        .await
}

/// `updateProfile(engine, spaceId, changes)`: changes the user's profile (unchanged values are
/// skipped). `changes`: the fields in the order given.
///
/// # Errors
/// "No profile", the engine's.
pub async fn update_profile<St: StorageAdapter, T: Transport, Sh: Shell>(
    engine: &SyncEngine<St, T, Sh>,
    space_id: &str,
    changes: &[(String, Option<Value>)],
) -> Result<()> {
    ensure_profile(engine, space_id).await?;
    let key_id = engine.current_key_id(space_id).await?.unwrap_or_default();
    let next = engine.edit_clock();
    let r = RecordRef {
        space_id: space_id.to_owned(),
        id: space_id.to_owned(),
        key_id,
    };
    engine
        .write(&r, |cur| {
            let cur = cur
                .filter(|c| type_of(c) == "profile")
                .ok_or_else(|| fail("No profile"))?;
            Ok(set_fields(cur, changes, &mut |p: &str| next(p))?)
        })
        .await
}

/// `setContactProfile(engine, userId, spaceId)`: remembers which space holds a contact's
/// profile; the space named the old way before keeps its key apart first.
///
/// # Errors
/// "No contact", the engine's.
pub async fn set_contact_profile<St: StorageAdapter, T: Transport, Sh: Shell>(
    engine: &SyncEngine<St, T, Sh>,
    user_id: &str,
    space_id: &str,
) -> Result<()> {
    let id = contact_id(engine, user_id).await?;
    let Some(cur) = engine
        .personal_record(&id)
        .await?
        .and_then(|r| r.payload)
        .filter(|p| type_of(p) == "contact")
    else {
        return Ok(());
    };
    if str_field(fields_of(&cur), "profile") == Some(space_id) {
        return Ok(());
    }
    if let Some(was) = old_profile_name(&cur).filter(|w| !w.is_empty()) {
        let first = engine
            .personal_record(&key_id(engine, &was, 1).await?)
            .await?
            .and_then(|r| r.payload)
            .filter(|p| type_of(p) == "key");
        if let Some(k) = first
            .as_ref()
            .and_then(|p| p.get("key"))
            .and_then(Value::as_str)
        {
            store_profile_key(engine, &was, k).await?;
        }
    }
    set_contact_fields(
        engine,
        &id,
        &[
            ("profile", Some(json!(space_id))),
            ("profileApart", Some(json!(space_id))),
        ],
    )
    .await
}
