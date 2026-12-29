//! Port of the TS core's `view-links.ts`: live read-only links to a list
//! (docs/architecture/sharing.md, "Links"; docs/crypto-details.md, "Links"). The owner's device
//! makes three random values: the link's ID, a token (in the link's path; the server keeps only
//! its hash) and a 32-byte secret (in the link's fragment, which never reaches the server). It
//! seals the list's key versions and the names of the list's people with the secret
//! (XChaCha20-Poly1305, AAD naming the list and the link) and hands the server that blob. The
//! secret stays in a viewLink record in the owner's personal space. Turning a link off (or its
//! expiry) deletes it on the server and gives the list a new key version.
//!
//! Tests: `view-links.test.ts` on the WASM shim.

use serde_json::{Map, Value, json};

use crate::encoding::{from_base64, from_base64_url, to_base64, to_base64_url, to_hex};
use crate::ids::new_id;
use crate::js::{canonical_json, stringify};
use crate::keys::record_ids;
use crate::legacy_labels::OLD_LABELS;
use crate::merge::{Obj, set_fields};
use crate::quickadd::text::trim;
use crate::random::Random;
use crate::repo::{fail, parse_date};
use crate::schema::is_personal_only;
use crate::sodium::{NONCE_BYTES, aead_decrypt, aead_encrypt, generichash16};
use crate::sync::engine::{EngineError, RecordRef, SyncEngine, parse_key_id};
use crate::sync::open::{OpenJob, OpenResult, open_records};
use crate::sync::shell::{Shell, ShellRandom};
use crate::sync::storage::{LocalRecord, StorageAdapter};
use crate::sync::transport::Transport;
use ensydo_types::payload::PAYLOAD_SCHEMA;
use ensydo_types::protocol::{SpaceKind, SpaceRole};

/// `VIEW_LINK_DOMAIN`: the AAD's domain, so a blob opens only as this link of this list.
pub const VIEW_LINK_DOMAIN: &str = "ensydo view link v1";

/// The secret's length: `crypto_aead_xchacha20poly1305_ietf_KEYBYTES`.
const SECRET_BYTES: usize = 32;

/// `ViewLinkError`: why a link can't be opened.
#[derive(Debug, Clone, Copy, PartialEq, Eq, thiserror::Error)]
pub enum ViewLinkError {
    /// No secret, or a cut one.
    #[error("View link incomplete")]
    Incomplete,
    /// Doesn't open.
    #[error("View link broken")]
    Broken,
}

impl ViewLinkError {
    /// The `reason` TS's error carries.
    #[must_use]
    pub fn reason(self) -> &'static str {
        match self {
            Self::Incomplete => "incomplete",
            Self::Broken => "broken",
        }
    }
}

/// What sealing fails with.
#[derive(Debug, Clone, PartialEq, Eq, thiserror::Error)]
pub enum SealError {
    /// The secret isn't one.
    #[error(transparent)]
    Link(#[from] ViewLinkError),
    /// The content isn't what `ContentSchema` takes (TS: valibot's `ValiError`).
    #[error("{0}")]
    Invalid(String),
}

/// `ViewLinkContent`: what the blob holds. `people` are the objects as handed in (TS stamps
/// what `contentOf` built; sealing keeps only `PersonSchema`'s keys).
#[derive(Clone, PartialEq)]
pub struct ViewLinkContent {
    /// The list's ID.
    pub list: String,
    /// The link's ID.
    pub link: String,
    /// The owner's user ID ("Shared by …").
    pub owner: String,
    /// The list's key versions, oldest first: (version, base64 key).
    pub keys: Vec<(u64, String)>,
    /// The list's people (`{ id, name?, initials?, color? }`): never an email.
    pub people: Vec<Obj>,
    /// `list` or `board` (the owner's pick); `None`: as the list's own layout.
    pub layout: Option<String>,
}

crate::keys::redacted_debug!(ViewLinkContent);

impl ViewLinkContent {
    /// The content as JSON, as TS builds it (people as they are).
    #[must_use]
    pub fn to_json(&self) -> Value {
        self.json_with(self.people.iter().cloned().map(Value::Object).collect())
    }

    fn json_with(&self, people: Vec<Value>) -> Value {
        let mut o = Map::new();
        o.insert("list".into(), json!(self.list));
        o.insert("link".into(), json!(self.link));
        o.insert("owner".into(), json!(self.owner));
        let keys = self
            .keys
            .iter()
            .map(|(version, key)| json!({ "version": version, "key": key }))
            .collect();
        o.insert("keys".into(), Value::Array(keys));
        o.insert("people".into(), Value::Array(people));
        if let Some(layout) = &self.layout {
            o.insert("layout".into(), json!(layout));
        }
        Value::Object(o)
    }

    /// `v.parse(ContentSchema, content)`: checked, and with only the schema's keys, in its order.
    ///
    /// # Errors
    /// [`SealError::Invalid`] naming what doesn't fit.
    pub fn parsed(&self) -> Result<Value, SealError> {
        let bad = |what: &str| SealError::Invalid(format!("Invalid view link content: {what}"));
        if self.keys.is_empty() || self.keys.len() > 1000 {
            return Err(bad("keys"));
        }
        for (version, key) in &self.keys {
            if *version < 1 || from_base64(key).is_err() {
                return Err(bad("keys"));
            }
        }
        if self.people.len() > 1000 {
            return Err(bad("people"));
        }
        if self
            .layout
            .as_deref()
            .is_some_and(|l| l != "list" && l != "board")
        {
            return Err(bad("layout"));
        }
        let people = self
            .people
            .iter()
            .map(|p| person(p).ok_or_else(|| bad("people")).map(Value::Object))
            .collect::<Result<Vec<_>, _>>()?;
        Ok(self.json_with(people))
    }

    /// `v.parse(ContentSchema, value)` of what a blob holds.
    fn from_json(value: &Value) -> Option<Self> {
        let o = value.as_object()?;
        let text = |name: &str| o.get(name).and_then(Value::as_str).map(str::to_owned);
        let keys = o
            .get("keys")?
            .as_array()?
            .iter()
            .map(|k| {
                let version = k.get("version")?.as_f64()?;
                let key = k.get("key")?.as_str()?;
                if version.fract() != 0.0 || !(1.0..=9_007_199_254_740_991.0).contains(&version) {
                    return None;
                }
                #[expect(
                    clippy::cast_possible_truncation,
                    clippy::cast_sign_loss,
                    reason = "an integer from 1 to 2^53 - 1"
                )]
                Some((version as u64, key.to_owned()))
            })
            .collect::<Option<Vec<_>>>()?;
        let people = o
            .get("people")?
            .as_array()?
            .iter()
            .map(|p| person(p.as_object()?))
            .collect::<Option<Vec<_>>>()?;
        let layout = match o.get("layout") {
            None => None,
            Some(Value::String(l)) => Some(l.clone()),
            Some(_) => return None,
        };
        let content = Self {
            list: text("list")?,
            link: text("link")?,
            owner: text("owner")?,
            keys,
            people,
            layout,
        };
        content.parsed().ok()?;
        Some(content)
    }
}

/// UTF-16 length, as valibot's `maxLength`.
fn len16(s: &str) -> usize {
    s.encode_utf16().count()
}

/// `PersonSchema`'s output: `id`, then `name`, `initials`, `color` where present.
fn person(p: &Obj) -> Option<Obj> {
    let mut out = Obj::new();
    let id = p.get("id")?.as_str()?;
    if len16(id) > 64 {
        return None;
    }
    out.insert("id".into(), json!(id));
    for (name, max) in [("name", 200), ("initials", 8), ("color", 40)] {
        match p.get(name) {
            None => {}
            Some(Value::String(s)) if len16(s) <= max => {
                out.insert(name.into(), json!(s));
            }
            Some(_) => return None,
        }
    }
    Some(out)
}

/// `viewLinkSecret`: the secret from a link's fragment (`#<secret>`, 43 base64url characters).
#[must_use]
pub fn view_link_secret(fragment: &str) -> Option<zeroize::Zeroizing<Vec<u8>>> {
    let text = trim(fragment.strip_prefix('#').unwrap_or(fragment));
    let ok = text.len() == 43
        && text
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || b == b'_' || b == b'-');
    if !ok {
        return None;
    }
    let key = zeroize::Zeroizing::new(from_base64_url(text).ok()?);
    (key.len() == SECRET_BYTES).then_some(key)
}

/// A new link: its ID, token and secret (`newViewLink`).
#[derive(Clone, PartialEq, Eq)]
pub struct NewViewLink {
    /// The link's ID.
    pub link: String,
    /// The token in its path (base64url).
    pub token: String,
    /// The secret in its fragment (base64url).
    pub secret: String,
}

crate::keys::redacted_debug!(NewViewLink);

/// `newViewLink`: a new link's ID, token and secret, drawn in that order.
pub fn new_view_link(rng: &mut impl Random) -> NewViewLink {
    let link = new_id(rng);
    let token: [u8; 32] = rng.array();
    let secret = zeroize::Zeroizing::new(rng.array::<SECRET_BYTES>());
    NewViewLink {
        link,
        token: to_base64_url(&token),
        secret: to_base64_url(secret.as_slice()),
    }
}

/// `viewLinkUrl`: the link as the owner copies it.
#[must_use]
pub fn view_link_url(origin: &str, token: &str, secret: &str) -> String {
    let origin = origin.strip_suffix('/').unwrap_or(origin);
    format!("{origin}/s/{token}#{secret}")
}

/// The AAD: `<domain>\0<list>\0<link>`.
fn aad(list: &str, link: &str, domain: &str) -> Vec<u8> {
    format!("{domain}\0{list}\0{link}").into_bytes()
}

/// `sealViewLink`: base64 of nonce ‖ ciphertext.
///
/// # Errors
/// [`ViewLinkError::Incomplete`] for a secret that isn't one; [`SealError::Invalid`] for
/// content the schema refuses.
pub fn seal_view_link(
    secret: &str,
    content: &ViewLinkContent,
    rng: &mut impl Random,
) -> Result<String, SealError> {
    let key = view_link_secret(secret).ok_or(ViewLinkError::Incomplete)?;
    // Drawn before the content is checked, as TS does.
    let nonce: [u8; NONCE_BYTES] = rng.array();
    let plain = zeroize::Zeroizing::new(stringify(&content.parsed()?));
    let ct = aead_encrypt(
        plain.as_bytes(),
        &aad(&content.list, &content.link, VIEW_LINK_DOMAIN),
        &nonce,
        &key,
    )
    .map_err(|_| ViewLinkError::Incomplete)?;
    let mut out = nonce.to_vec();
    out.extend(ct);
    Ok(to_base64(&out))
}

/// `openViewLink`: opens a blob as the server says it's for (`space`, `link`). It must name
/// that list and link both in its AAD and inside, so the server can't hand out another link's
/// blob. Blobs sealed under todo's label (an unreleased build's) open too.
///
/// # Errors
/// [`ViewLinkError::Broken`] for anything that doesn't open as that link.
pub fn open_view_link(
    secret: &[u8],
    sealed: &str,
    space: &str,
    link: &str,
) -> Result<ViewLinkContent, ViewLinkError> {
    let data = from_base64(sealed).map_err(|_| ViewLinkError::Broken)?;
    let (nonce, ct) = data
        .split_at_checked(NONCE_BYTES)
        .ok_or(ViewLinkError::Broken)?;
    let plain = aead_decrypt(ct, &aad(space, link, VIEW_LINK_DOMAIN), nonce, secret)
        .or_else(|_| aead_decrypt(ct, &aad(space, link, OLD_LABELS.view_link), nonce, secret))
        .map_err(|_| ViewLinkError::Broken)?;
    let value: Value = serde_json::from_slice(&plain).map_err(|_| ViewLinkError::Broken)?;
    let content = ViewLinkContent::from_json(&value).ok_or(ViewLinkError::Broken)?;
    if content.list != space || content.link != link {
        return Err(ViewLinkError::Broken);
    }
    Ok(content)
}

/// A record of a `ViewPage`.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ViewRecord {
    /// Its ID.
    pub id: String,
    /// Its key ID.
    pub key_id: String,
    /// Its seq.
    pub seq: u64,
    /// The ciphertext, base64.
    pub ciphertext: String,
}

/// `openViewRecords`: opens a page of the list's records with the link's keys, as local records.
/// Records under a key the link doesn't have, of another space, that don't open, or of a type
/// that only belongs in a personal space are left out. `now` (ms): what `parsePayload` checks
/// timestamps against.
#[must_use]
pub fn open_view_records(
    content: &ViewLinkContent,
    records: &[ViewRecord],
    now: i64,
) -> Vec<LocalRecord> {
    let key_of = |version: u64| {
        // `new Map(...)`: the last of a repeated version wins.
        content
            .keys
            .iter()
            .rev()
            .find(|(v, _)| *v == version)
            .and_then(|(_, k)| from_base64(k).ok())
    };
    let mut jobs: Vec<(&ViewRecord, OpenJob)> = Vec::new();
    for r in records {
        let Some((space, version)) = parse_key_id(&r.key_id) else {
            continue;
        };
        if space != content.list {
            continue;
        }
        let Some(key) = key_of(version) else { continue };
        jobs.push((
            r,
            OpenJob {
                space_id: content.list.clone(),
                id: r.id.clone(),
                key_id: r.key_id.clone(),
                key: zeroize::Zeroizing::new(key),
                // TS throws on a ciphertext that isn't base64; such a record is left out here.
                data: from_base64(&r.ciphertext).unwrap_or_default(),
            },
        ));
    }
    let only: Vec<OpenJob> = jobs.iter().map(|(_, j)| j.clone()).collect();
    let opened = open_records(&only, now);
    jobs.iter()
        .zip(opened)
        .filter_map(|((r, _), o)| {
            let OpenResult::Payload(payload) = o else {
                return None;
            };
            let kind = payload.get("type").and_then(Value::as_str).unwrap_or("");
            if is_personal_only(kind) {
                return None;
            }
            Some(LocalRecord {
                id: r.id.clone(),
                space_id: content.list.clone(),
                key_id: r.key_id.clone(),
                payload: Some(payload),
                seq: r.seq,
                dirty: false,
                rev: 0,
                synced: None,
                pending: None,
                sent: Vec::new(),
            })
        })
        .collect()
}

/// `ViewLinkCreate`: what the server keeps of a new link.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ViewLinkCreate {
    /// The link's ID.
    pub id: String,
    /// Its token.
    pub token: String,
    /// The blob.
    pub sealed: String,
    /// When it stops working (ISO), `None`: never.
    pub expires_at: Option<String>,
}

/// `ViewLinkUpdate`: what changes of a link on the server.
#[derive(Debug, Clone, PartialEq, Eq, Default)]
pub struct ViewLinkUpdate {
    /// A new blob.
    pub sealed: Option<String>,
    /// A new expiry: `Some(None)` for never; `None` leaves it.
    pub expires_at: Option<Option<String>>,
}

/// `LinkSharer`: what the owner's flows use. `links` is `ViewLinksApi`, `people` the names a
/// link shows, `rotate_list_key` nesting.ts's `rotateListKey`.
#[expect(
    async_fn_in_trait,
    reason = "the kernel names no executor; the shell's futures stay local"
)]
pub trait LinkSharer {
    /// The engine's storage.
    type St: StorageAdapter;
    /// The engine's transport.
    type T: Transport;
    /// The engine's shell.
    type Sh: Shell;
    /// `engine`
    fn engine(&self) -> &SyncEngine<Self::St, Self::T, Self::Sh>;
    /// `me`: this user's ID.
    fn me(&self) -> &str;
    /// `people(listId)`: the people a list's link names (owner and members).
    async fn people(&self, list_id: &str) -> Result<Vec<Obj>, EngineError>;
    /// `links.get`: whether the server has a link for the list.
    async fn link_exists(&self, space_id: &str) -> Result<bool, EngineError>;
    /// `links.create`
    async fn create_link(&self, space_id: &str, req: &ViewLinkCreate) -> Result<(), EngineError>;
    /// `links.update`: `false` when the server has no link for the list.
    async fn update_link(&self, space_id: &str, req: &ViewLinkUpdate) -> Result<bool, EngineError>;
    /// `links.remove`: one that's gone already is fine.
    async fn remove_link(&self, space_id: &str) -> Result<(), EngineError>;
    /// nesting.ts `rotateListKey`: a new key version of the list, sent to its members.
    async fn rotate_list_key(&self, list_id: &str) -> Result<(), EngineError>;
}

/// `viewLinkRecordId(engine, listId)`
async fn record_of<St: StorageAdapter, T: Transport, Sh: Shell>(
    engine: &SyncEngine<St, T, Sh>,
    list_id: &str,
) -> Result<String, EngineError> {
    record_ids::view_link(engine.id_key().await?.as_slice(), list_id)
        .map_err(|e| fail(e.to_string()))
}

/// `viewLinkOf`: the list's link as this user's devices keep it (the record's fields).
///
/// # Errors
/// The engine's.
pub async fn view_link_of<St: StorageAdapter, T: Transport, Sh: Shell>(
    engine: &SyncEngine<St, T, Sh>,
    list_id: &str,
) -> Result<Option<Obj>, EngineError> {
    let id = record_of(engine, list_id).await?;
    let r = engine.personal_record(&id).await?;
    Ok(r.and_then(|r| r.payload).and_then(|p| {
        if p.get("type").and_then(Value::as_str) == Some("viewLink") {
            p.get("fields").and_then(Value::as_object).cloned()
        } else {
            None
        }
    }))
}

/// `writeLink`: sets the link record's fields, making it when there's none.
async fn write_link<St: StorageAdapter, T: Transport, Sh: Shell>(
    engine: &SyncEngine<St, T, Sh>,
    list_id: &str,
    values: &[(&str, Value)],
) -> Result<(), EngineError> {
    let id = record_of(engine, list_id).await?;
    let clock = engine.edit_clock();
    let mut next = |prev: &str| clock(prev);
    let r = RecordRef {
        space_id: engine.personal_space().to_owned(),
        id,
        key_id: "master".into(),
    };
    let changes: Vec<(String, Option<Value>)> = values
        .iter()
        .map(|(k, v)| ((*k).to_owned(), Some(v.clone())))
        .collect();
    engine
        .write(&r, |cur| {
            if let Some(cur) =
                cur.filter(|c| c.get("type").and_then(Value::as_str) == Some("viewLink"))
            {
                return Ok(set_fields(cur, &changes, &mut next)?);
            }
            let mut fields = Obj::new();
            for (k, v) in [
                ("list", list_id),
                ("link", ""),
                ("token", ""),
                ("secret", ""),
            ] {
                fields.insert(k.into(), json!(v));
            }
            for (k, v) in values {
                fields.insert((*k).to_owned(), v.clone());
            }
            let mut p = Obj::new();
            p.insert("type".into(), json!("viewLink"));
            p.insert("schema".into(), json!(PAYLOAD_SCHEMA));
            p.insert("t".into(), json!(next("")));
            p.insert("fields".into(), Value::Object(fields));
            Ok(p)
        })
        .await
}

/// `ownsList`: whether this user owns the list.
async fn owns_list<S: LinkSharer>(s: &S, list_id: &str) -> Result<bool, EngineError> {
    let spaces = s.engine().spaces().await?;
    Ok(spaces
        .iter()
        .find(|x| x.id == list_id)
        .is_some_and(|x| x.kind == SpaceKind::List && x.role == SpaceRole::Owner))
}

/// `contentOf`: what a list's link seals: every key version this device has, and the list's
/// people (values left `undefined` or `''` dropped).
async fn content_of<S: LinkSharer>(
    s: &S,
    list_id: &str,
    link: &str,
    layout: Option<String>,
) -> Result<ViewLinkContent, EngineError> {
    let engine = s.engine();
    let newest = engine
        .current_key_id(list_id)
        .await?
        .and_then(|k| parse_key_id(&k))
        .map_or(0, |(_, v)| v);
    let mut keys = Vec::new();
    for version in 1..=newest {
        if let Some(k) = engine.space_key(list_id, version).await? {
            keys.push((version, to_base64(k.as_slice())));
        }
    }
    if keys.is_empty() {
        return Err(fail(format!("No key for list {list_id}")));
    }
    let people = s
        .people(list_id)
        .await?
        .into_iter()
        .map(|p| {
            p.into_iter()
                .filter(|(_, v)| v.as_str() != Some(""))
                .collect()
        })
        .collect();
    Ok(ViewLinkContent {
        list: list_id.to_owned(),
        link: link.to_owned(),
        owner: s.me().to_owned(),
        keys,
        people,
        layout,
    })
}

/// Meta: what each list's blob was last sealed with on this device (`<link>:<hash>`).
const SEALED: &str = "viewLinkSealed";

/// `stamp`: `<link>:<hash of the content>`.
fn stamp(content: &ViewLinkContent) -> Result<String, EngineError> {
    let hash = generichash16(&[canonical_json(&content.to_json()).as_bytes()], None)
        .map_err(|e| fail(e.to_string()))?;
    Ok(format!("{}:{}", content.link, to_hex(&hash)))
}

/// The meta value as an object (`JSON.parse(saved || '{}')`).
fn sealed_map(saved: Option<&str>) -> Result<Map<String, Value>, EngineError> {
    match saved.filter(|s| !s.is_empty()) {
        None => Ok(Map::new()),
        Some(s) => match serde_json::from_str(s) {
            Ok(Value::Object(o)) => Ok(o),
            Ok(_) => Ok(Map::new()),
            Err(e) => Err(fail(e.to_string())),
        },
    }
}

async fn note_sealed<St: StorageAdapter, T: Transport, Sh: Shell>(
    engine: &SyncEngine<St, T, Sh>,
    list_id: &str,
    mark: &str,
) -> Result<(), EngineError> {
    let mut failed = None;
    engine
        .storage
        .update_meta(SEALED, &mut |saved| match sealed_map(saved.as_deref()) {
            Ok(mut o) => {
                o.insert(list_id.to_owned(), json!(mark));
                Some(stringify(&Value::Object(o)))
            }
            Err(e) => {
                failed = Some(e);
                None
            }
        })
        .await?;
    failed.map_or(Ok(()), Err)
}

async fn sealed_mark<St: StorageAdapter, T: Transport, Sh: Shell>(
    engine: &SyncEngine<St, T, Sh>,
    list_id: &str,
) -> Result<Option<String>, EngineError> {
    let saved = engine.storage.get_meta(SEALED).await?;
    Ok(sealed_map(saved.as_deref())?
        .get(list_id)
        .and_then(Value::as_str)
        .map(str::to_owned))
}

/// Seals with the engine's shell for randomness.
fn seal<S: LinkSharer>(
    s: &S,
    secret: &str,
    content: &ViewLinkContent,
) -> Result<String, EngineError> {
    seal_view_link(secret, content, &mut ShellRandom(&s.engine().shell))
        .map_err(|e| fail(e.to_string()))
}

/// A string field of a link record.
fn text<'a>(link: &'a Obj, name: &str) -> &'a str {
    link.get(name).and_then(Value::as_str).unwrap_or("")
}

/// `link.off` (truthy).
fn flag(link: &Obj, name: &str) -> bool {
    crate::repo::truthy(link.get(name))
}

/// Whether a link's time is up.
fn expired(link: &Obj, now: f64) -> bool {
    let expires = text(link, "expiresAt");
    !expires.is_empty() && parse_date(expires) <= now
}

/// `createViewLink`: makes a list's link (the owner, online) and returns its token and secret
/// for [`view_link_url`]. `expires_at`: ISO, or `None` for never.
///
/// # Errors
/// `Only the owner makes a link to the list`; the API's, the engine's.
pub async fn create_view_link<S: LinkSharer>(
    s: &S,
    list_id: &str,
    expires_at: Option<String>,
    layout: Option<String>,
) -> Result<(String, String), EngineError> {
    if !owns_list(s, list_id).await? {
        return Err(fail("Only the owner makes a link to the list"));
    }
    // The one before is gone but got no new key version yet: first that, as `maintain_one` does.
    if let Some(before) = view_link_of(s.engine(), list_id).await?
        && !flag(&before, "rekeyed")
    {
        #[expect(clippy::cast_precision_loss, reason = "a time in ms")]
        let now = s.engine().shell.wall() as f64;
        if !flag(&before, "off") && expired(&before, now) {
            turn_off_view_link(s, list_id).await?;
        } else if flag(&before, "off") || !s.link_exists(list_id).await? {
            gone_from_server(s, list_id).await?;
        }
    }
    let NewViewLink {
        link,
        token,
        secret,
    } = new_view_link(&mut ShellRandom(&s.engine().shell));
    let content = content_of(s, list_id, &link, layout.clone()).await?;
    let req = ViewLinkCreate {
        id: link.clone(),
        token: token.clone(),
        sealed: seal(s, &secret, &content)?,
        expires_at: expires_at.clone(),
    };
    s.create_link(list_id, &req).await?;
    let mut values = vec![
        ("list", json!(list_id)),
        ("link", json!(link)),
        ("token", json!(token)),
        ("secret", json!(secret)),
        ("expiresAt", expires_at.map_or(Value::Null, Value::String)),
        ("off", json!(false)),
        ("rekeyed", json!(false)),
    ];
    if let Some(layout) = layout {
        values.push(("layout", json!(layout)));
    }
    write_link(s.engine(), list_id, &values).await?;
    note_sealed(s.engine(), list_id, &stamp(&content)?).await?;
    Ok((token, secret))
}

/// The live link record, or `The list has no link`.
async fn live_link<S: LinkSharer>(s: &S, list_id: &str) -> Result<Obj, EngineError> {
    match view_link_of(s.engine(), list_id).await? {
        Some(link) if !flag(&link, "off") => Ok(link),
        _ => Err(fail("The list has no link")),
    }
}

/// `setViewLinkExpiry`: changes when a list's link stops working (the owner, online).
///
/// # Errors
/// `The list has no link` (also when the server has none: it's noted off then).
pub async fn set_view_link_expiry<S: LinkSharer>(
    s: &S,
    list_id: &str,
    expires_at: Option<String>,
) -> Result<(), EngineError> {
    live_link(s, list_id).await?;
    let req = ViewLinkUpdate {
        sealed: None,
        expires_at: Some(expires_at.clone()),
    };
    if !s.update_link(list_id, &req).await? {
        write_link(s.engine(), list_id, &[("off", json!(true))]).await?;
        return Err(fail("The list has no link"));
    }
    let value = expires_at.map_or(Value::Null, Value::String);
    write_link(s.engine(), list_id, &[("expiresAt", value)]).await
}

/// `setViewLinkLayout`: changes how a list's link shows it (the owner, online); the blob is
/// sealed again with it.
///
/// # Errors
/// As [`set_view_link_expiry`].
pub async fn set_view_link_layout<S: LinkSharer>(
    s: &S,
    list_id: &str,
    layout: &str,
) -> Result<(), EngineError> {
    let cur = live_link(s, list_id).await?;
    write_link(s.engine(), list_id, &[("layout", json!(layout))]).await?;
    let content = content_of(s, list_id, text(&cur, "link"), Some(layout.to_owned())).await?;
    let req = ViewLinkUpdate {
        sealed: Some(seal(s, text(&cur, "secret"), &content)?),
        expires_at: None,
    };
    if !s.update_link(list_id, &req).await? {
        write_link(s.engine(), list_id, &[("off", json!(true))]).await?;
        return Err(fail("The list has no link"));
    }
    note_sealed(s.engine(), list_id, &stamp(&content)?).await
}

/// What turning a link off writes before the rotation.
fn off_values() -> [(&'static str, Value); 4] {
    [
        ("off", json!(true)),
        ("rekeyed", json!(false)),
        ("token", json!("")),
        ("secret", json!("")),
    ]
}

/// `turnOffViewLink`: deletes a list's link on the server, then gives the list a new key
/// version, so the old link's keys read nothing written from now on.
///
/// # Errors
/// The API's, the engine's, the rotation's.
pub async fn turn_off_view_link<S: LinkSharer>(s: &S, list_id: &str) -> Result<(), EngineError> {
    s.remove_link(list_id).await?;
    write_link(s.engine(), list_id, &off_values()).await?;
    s.rotate_list_key(list_id).await?;
    write_link(s.engine(), list_id, &[("rekeyed", json!(true))]).await
}

/// `viewLinkHandedOver`: after this user handed the list over (nesting.ts `makeOwner`, which
/// made a new key version before), the link is noted off, its token and secret dropped.
///
/// # Errors
/// The engine's.
pub async fn view_link_handed_over<St: StorageAdapter, T: Transport, Sh: Shell>(
    engine: &SyncEngine<St, T, Sh>,
    list_id: &str,
) -> Result<(), EngineError> {
    let Some(link) = view_link_of(engine, list_id).await? else {
        return Ok(());
    };
    if flag(&link, "off") && flag(&link, "rekeyed") {
        return Ok(());
    }
    let values = [
        ("off", json!(true)),
        ("rekeyed", json!(true)),
        ("token", json!("")),
        ("secret", json!("")),
    ];
    write_link(engine, list_id, &values).await
}

/// `goneFromServer`: a link the server no longer has, turned off here too, with a new key.
async fn gone_from_server<S: LinkSharer>(s: &S, list_id: &str) -> Result<(), EngineError> {
    write_link(s.engine(), list_id, &off_values()).await?;
    s.rotate_list_key(list_id).await?;
    write_link(s.engine(), list_id, &[("rekeyed", json!(true))]).await
}

/// One list's step of [`maintain_view_links`]: `Ok(true)` when it changed the link.
async fn maintain_one<S: LinkSharer>(
    s: &S,
    space: &ensydo_types::protocol::SpaceInfo,
    now: f64,
) -> Result<bool, EngineError> {
    let Some(link) = view_link_of(s.engine(), &space.id).await? else {
        return Ok(false);
    };
    let off = flag(&link, "off");
    if off && flag(&link, "rekeyed") {
        return Ok(false);
    }
    if off {
        s.rotate_list_key(&space.id).await?;
        write_link(s.engine(), &space.id, &[("rekeyed", json!(true))]).await?;
    } else if expired(&link, now) {
        turn_off_view_link(s, &space.id).await?;
    } else if space.link.is_none() && !s.link_exists(&space.id).await? {
        // Turned off on another device, expired by the server's clock, a turn-off here that
        // stopped right after the server deleted it, or lost by the server: a new key all the same.
        gone_from_server(s, &space.id).await?;
    } else {
        let layout = link
            .get("layout")
            .and_then(Value::as_str)
            .map(str::to_owned);
        let content = content_of(s, &space.id, text(&link, "link"), layout).await?;
        let mark = stamp(&content)?;
        if sealed_mark(s.engine(), &space.id).await?.as_deref() == Some(mark.as_str()) {
            return Ok(false);
        }
        let req = ViewLinkUpdate {
            sealed: Some(seal(s, text(&link, "secret"), &content)?),
            expires_at: None,
        };
        if s.update_link(&space.id, &req).await? {
            note_sealed(s.engine(), &space.id, &mark).await?;
        } else {
            gone_from_server(s, &space.id).await?;
        }
    }
    Ok(true)
}

/// `maintainViewLinks`: after each sync, on the owner's devices: turns off links that expired,
/// notes links turned off elsewhere, finishes a rotation a turn-off didn't, and seals a link's
/// blob again when what it holds changed. Returns how many links it changed. `now`: ms. A list
/// whose step fails (offline, keys changing elsewhere) is left for next time.
///
/// # Errors
/// The engine's, reading the spaces.
pub async fn maintain_view_links<S: LinkSharer>(s: &S, now: f64) -> Result<u32, EngineError> {
    let mut done = 0;
    for space in s.engine().spaces().await? {
        if space.kind != SpaceKind::List || space.role != SpaceRole::Owner {
            continue;
        }
        if let Ok(true) = maintain_one(s, &space, now).await {
            done += 1;
        }
    }
    Ok(done)
}

#[cfg(test)]
mod tests {
    use super::*;

    struct Counter(u8);
    impl Random for Counter {
        fn fill(&mut self, dest: &mut [u8]) {
            for b in dest {
                self.0 = self.0.wrapping_add(1);
                *b = self.0;
            }
        }
    }

    fn content(list: &str, link: &str) -> ViewLinkContent {
        let mut ann = Obj::new();
        ann.insert("id".into(), json!("u1"));
        ann.insert("name".into(), json!("Ann"));
        ann.insert("email".into(), json!("never@example.org"));
        ViewLinkContent {
            list: list.into(),
            link: link.into(),
            owner: "u1".into(),
            keys: vec![(1, "AAAA".into())],
            people: vec![ann],
            layout: None,
        }
    }

    #[test]
    fn seals_and_opens_only_as_its_link() {
        let mut rng = Counter(0);
        let NewViewLink { secret, token, .. } = new_view_link(&mut rng);
        assert_eq!(token.len(), 43);
        let sealed = seal_view_link(&secret, &content("l", "k"), &mut rng).unwrap();
        let key = view_link_secret(&format!("#{secret}")).unwrap();
        let opened = open_view_link(&key, &sealed, "l", "k").unwrap();
        // Only the schema's keys come through: never the email.
        assert_eq!(
            Value::Object(opened.people[0].clone()),
            json!({ "id": "u1", "name": "Ann" })
        );
        assert_eq!(
            open_view_link(&key, &sealed, "l2", "k"),
            Err(ViewLinkError::Broken)
        );
        assert_eq!(
            seal_view_link("short", &content("l", "k"), &mut rng),
            Err(SealError::Link(ViewLinkError::Incomplete))
        );
    }

    #[test]
    fn refuses_content_the_schema_does_not_take() {
        let mut rng = Counter(0);
        let secret = new_view_link(&mut rng).secret;
        let mut c = content("l", "k");
        c.keys.clear();
        assert!(matches!(
            seal_view_link(&secret, &c, &mut rng),
            Err(SealError::Invalid(_))
        ));
        let mut c = content("l", "k");
        c.layout = Some("grid".into());
        assert!(seal_view_link(&secret, &c, &mut rng).is_err());
    }

    #[test]
    fn reads_the_secret_only_from_a_whole_fragment() {
        assert!(view_link_secret("").is_none());
        assert!(view_link_secret("#abc").is_none());
        let secret = new_view_link(&mut Counter(0)).secret;
        assert_eq!(view_link_secret(&secret).unwrap().len(), 32);
        assert_eq!(
            view_link_url("https://x.test/", "t", "s"),
            "https://x.test/s/t#s"
        );
    }
}
