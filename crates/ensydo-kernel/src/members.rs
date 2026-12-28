//! Port of the TS core's `members.ts`: who a shared list's keys go to and come from, as the
//! user's own devices know it: the owner record ([`list_owner`], [`set_list_owner`]) and the
//! member records a list keeps under its own key ([`vouch`], [`confirm_keys`], [`vouched`], …).
//! Tests: `members.test.ts`, `sync/engine.test.ts` on the shim.

use serde_json::{Value, json};

use crate::keys::record_ids;
use crate::legacy_labels::{legacy_record_ids, old_keyed_record_ids};
use crate::merge::{Obj, set_fields};
use crate::repo::{Result, fields_of, str_field, type_of};
use crate::sharing::{KeyStatus, UserInfo, check_key, is_public_key};
use crate::sync::engine::parse_key_id;
use crate::sync::engine::{RecordRef, SyncEngine};
use crate::sync::shell::Shell;
use crate::sync::storage::StorageAdapter;
use crate::sync::transport::Transport;
use ensydo_types::payload::PAYLOAD_SCHEMA;
use ensydo_types::protocol::SpaceRole;

/// `ListOwner`: whom the user takes for a list's owner.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ListOwner {
    /// The owner.
    pub user: String,
    /// Who the owner is handing the list to.
    pub next: Option<String>,
    /// The owner the user's devices knew before (unset: none).
    pub prior: Option<String>,
    /// Who hands it to `next`, when that isn't `user` (the user was invited back during a
    /// handover, to a list their devices kept another owner for): the owner still, should the
    /// handover fail (unset: none).
    pub giver: Option<String>,
    /// The newest version of the list's key that came from its owner (0: none noted).
    pub seen: u64,
}

/// `listOwner`: whom the user takes for a list's owner, or `None` if their devices never noted it,
/// or only that they were invited to the list (`takeInvitation`).
///
/// # Errors
/// The engine's (a locked engine has no ID key).
pub async fn list_owner<St: StorageAdapter, T: Transport, Sh: Shell>(
    engine: &SyncEngine<St, T, Sh>,
    list_id: &str,
) -> Result<Option<ListOwner>> {
    let id = record_ids::owner(engine.id_key().await?.as_slice(), list_id)?;
    let Some(p) = engine.personal_record(&id).await?.and_then(|r| r.payload) else {
        return Ok(None);
    };
    let f = fields_of(&p);
    if type_of(&p) != "owner" || str_field(f, "list") != Some(list_id) {
        return Ok(None);
    }
    let text = |k: &str| str_field(f, k).map(str::to_owned);
    let Some(user) = text("user").filter(|u| !u.is_empty()) else {
        return Ok(None);
    };
    Ok(Some(ListOwner {
        user,
        next: text("next"),
        prior: text("prior").filter(|p| !p.is_empty()),
        giver: text("giver").filter(|g| !g.is_empty()),
        seen: f.get("seen").and_then(Value::as_u64).unwrap_or(0),
    }))
}

/// `setListOwner`: notes whom the user takes for a list's owner (and whom it's being handed
/// to). `prior`: `None` keeps the one noted (TS's `undefined`), `Some(None)` clears it.
///
/// # Errors
/// The engine's.
pub async fn set_list_owner<St: StorageAdapter, T: Transport, Sh: Shell>(
    engine: &SyncEngine<St, T, Sh>,
    list_id: &str,
    user: &str,
    next: Option<&str>,
    prior: Option<Option<&str>>,
) -> Result<()> {
    note_list_owner(engine, list_id, user, next, prior, None, 0).await
}

/// The newest version of a list's key this device holds (0: none).
///
/// # Errors
/// The engine's.
pub(crate) async fn held_key_version<St: StorageAdapter, T: Transport, Sh: Shell>(
    engine: &SyncEngine<St, T, Sh>,
    list_id: &str,
) -> Result<u64> {
    Ok(engine
        .current_key_id(list_id)
        .await?
        .and_then(|k| parse_key_id(&k))
        .map_or(0, |(_, v)| v))
}

/// [`set_list_owner`], also noting `seen`: a version of the list's key that came from its owner
/// (`ListOwner::seen` never goes down). What an owner said with an older one no longer counts
/// (`takeOwner`), on every device of the user, also one that misses a key in between. `giver` is
/// the one noted from now on: `None` clears it.
///
/// # Errors
/// The engine's.
pub(crate) async fn note_list_owner<St: StorageAdapter, T: Transport, Sh: Shell>(
    engine: &SyncEngine<St, T, Sh>,
    list_id: &str,
    user: &str,
    next: Option<&str>,
    prior: Option<Option<&str>>,
    giver: Option<&str>,
    seen: u64,
) -> Result<()> {
    let cur = list_owner(engine, list_id).await?;
    let newer = seen > cur.as_ref().map_or(0, |c| c.seen);
    if let Some(cur) = &cur
        && cur.user == user
        && cur.next.as_deref() == next
        && prior.is_none_or(|p| cur.prior.as_deref() == p)
        && cur.giver.as_deref() == giver
        && !newer
    {
        return Ok(());
    }
    let id = record_ids::owner(engine.id_key().await?.as_slice(), list_id)?;
    let clock = engine.edit_clock();
    let opt = |s: Option<&str>| s.map_or(Value::Null, |s| Value::String(s.to_owned()));
    let mut values: Vec<(String, Option<Value>)> = vec![
        ("list".into(), Some(Value::String(list_id.to_owned()))),
        ("user".into(), Some(Value::String(user.to_owned()))),
        ("next".into(), Some(opt(next))),
    ];
    if let Some(p) = prior {
        values.push(("prior".into(), Some(opt(p))));
    }
    if cur.is_some_and(|c| c.giver.as_deref() != giver) {
        values.push(("giver".into(), Some(opt(giver))));
    }
    if newer {
        values.push(("seen".into(), Some(json!(seen))));
    }
    let r = RecordRef {
        space_id: engine.personal_space().to_owned(),
        id,
        key_id: "master".into(),
    };
    engine
        .write(&r, |c| {
            let mut clock = |p: &str| clock(p);
            if let Some(c) = c.filter(|c| type_of(c) == "owner") {
                return Ok(set_fields(c, &values, &mut clock)?);
            }
            let mut fields = Obj::new();
            fields.insert("list".into(), json!(list_id));
            fields.insert("user".into(), json!(user));
            if let Some(n) = next.filter(|n| !n.is_empty()) {
                fields.insert("next".into(), json!(n));
            }
            if let Some(Some(p)) = prior.filter(|p| p.is_some_and(|p| !p.is_empty())) {
                fields.insert("prior".into(), json!(p));
            }
            if let Some(g) = giver {
                fields.insert("giver".into(), json!(g));
            }
            if newer {
                fields.insert("seen".into(), json!(seen));
            }
            let mut out = Obj::new();
            out.insert("type".into(), json!("owner"));
            out.insert("schema".into(), json!(PAYLOAD_SCHEMA));
            out.insert("t".into(), json!(clock("")));
            out.insert("fields".into(), Value::Object(fields));
            Ok(out)
        })
        .await
}

/// A member record's fields (`MemberPayload['fields']`), as [`member_record`] reads them.
#[derive(Debug, Clone, PartialEq)]
struct Member {
    public_key: Option<String>,
    removed: bool,
    key_version: Option<u64>,
    key_epoch: f64,
    rewrite: Option<u64>,
    /// The server has a version of it this device can't read.
    pending: bool,
}

/// `memberRecord`: a list's member record about a user, if the list has one: under its keyed ID,
/// or still under an earlier one (todo's labels, or legacy) nobody who may write the list moved.
async fn member_record<St: StorageAdapter, T: Transport, Sh: Shell>(
    engine: &SyncEngine<St, T, Sh>,
    list_id: &str,
    user_id: &str,
) -> Result<Option<Member>> {
    let mut ids = Vec::new();
    if let Some(key) = engine.list_id_key(list_id, false).await? {
        ids.push(record_ids::member(key.as_slice(), user_id)?);
        ids.push(old_keyed_record_ids::member(key.as_slice(), user_id)?);
    }
    ids.push(legacy_record_ids::member(list_id, user_id)?);
    for r in engine.storage.get_many(&ids).await?.into_iter().flatten() {
        let Some(p) = r
            .payload
            .filter(|p| r.space_id == list_id && type_of(p) == "member")
        else {
            continue;
        };
        let f = fields_of(&p);
        if str_field(f, "user") != Some(user_id) {
            continue;
        }
        return Ok(Some(Member {
            public_key: str_field(f, "publicKey").map(str::to_owned),
            removed: f.get("removed").and_then(Value::as_bool).unwrap_or(false),
            key_version: f.get("keyVersion").and_then(Value::as_u64),
            key_epoch: f.get("keyEpoch").and_then(Value::as_f64).unwrap_or(1.0),
            rewrite: f.get("rewrite").and_then(Value::as_u64),
            pending: r.pending.is_some(),
        }));
    }
    Ok(None)
}

/// `vouch(engine, listId, user, removed)`: writes into a list that someone is in it with this
/// public key, or that they were taken out. Nothing when the list says so already, or when this
/// device has no key to write in it. Whether it wrote.
///
/// # Errors
/// The engine's.
pub async fn vouch<St: StorageAdapter, T: Transport, Sh: Shell>(
    engine: &SyncEngine<St, T, Sh>,
    list_id: &str,
    user_id: &str,
    public_key: &str,
    removed: bool,
) -> Result<bool> {
    let cur = member_record(engine, list_id, user_id).await?;
    match &cur {
        Some(c) if c.public_key.as_deref() == Some(public_key) && c.removed == removed => {
            return Ok(false);
        }
        None if removed => return Ok(false),
        _ => {}
    }
    // (Not said of someone the list doesn't name here: a record this device can't read yet may say
    // that they were taken out, and that stays.)
    let removed = cur.is_some().then_some(removed);
    write_member(engine, list_id, user_id, public_key, removed, &[], false).await
}

/// [`vouch`] for someone who was just invited: written whatever the list says here. It may say
/// that they're in it only because this device hasn't read yet that they were taken out, and this
/// invitation is the later word (9RlP1tPL).
///
/// # Errors
/// The engine's.
pub async fn vouch_invited<St: StorageAdapter, T: Transport, Sh: Shell>(
    engine: &SyncEngine<St, T, Sh>,
    list_id: &str,
    user: &UserInfo,
) -> Result<bool> {
    write_member(
        engine,
        list_id,
        &user.id,
        &user.public_key,
        Some(false),
        &[],
        true,
    )
    .await
}

/// `writeMember`: writes values of someone's member record in a list (a new one if there's none
/// under its ID), with the generation of identity keys its key is of. `anew`: `removed` is said
/// again, as of now, also where the record says the same (an unchanged field keeps its old time).
/// `versions`: `keyVersion` or `rewrite`, where they're said.
/// Whether it wrote: not without this list's key.
async fn write_member<St: StorageAdapter, T: Transport, Sh: Shell>(
    engine: &SyncEngine<St, T, Sh>,
    list_id: &str,
    user_id: &str,
    public_key: &str,
    removed: Option<bool>,
    versions: &[(&str, u64)],
    anew: bool,
) -> Result<bool> {
    // `keyId && …`: an empty one is none.
    let Some(key_id) = engine
        .current_key_id(list_id)
        .await?
        .filter(|k| !k.is_empty())
    else {
        return Ok(false);
    };
    let Some(id_key) = engine.list_id_key(list_id, true).await? else {
        return Ok(false);
    };
    let id = record_ids::member(id_key.as_slice(), user_id)?;
    let clock = engine.edit_clock();
    let key_epoch = engine.identity_epoch().await?;
    let mut values: Vec<(String, Option<Value>)> = vec![
        ("user".into(), Some(json!(user_id))),
        ("publicKey".into(), Some(json!(public_key))),
    ];
    if let Some(r) = removed {
        values.push(("removed".into(), Some(json!(r))));
    }
    for (field, version) in versions {
        values.push(((*field).into(), Some(json!(version))));
    }
    values.push(("keyEpoch".into(), Some(json!(key_epoch))));
    let r = RecordRef {
        space_id: list_id.to_owned(),
        id,
        key_id,
    };
    engine
        .write(&r, |c| {
            let mut clock = |p: &str| clock(p);
            if let Some(c) = c.filter(|c| type_of(c) == "member") {
                let mut c = c.clone();
                if anew && let Some(Value::Object(fields)) = c.get_mut("fields") {
                    fields.shift_remove("removed");
                }
                return Ok(set_fields(&c, &values, &mut clock)?);
            }
            // `{ ...rest, ...(removed ? { removed } : {}) }`: `removed` last.
            let mut fields = Obj::new();
            for (k, v) in &values {
                if let (false, Some(v)) = (k == "removed", v) {
                    fields.insert(k.clone(), v.clone());
                }
            }
            if let Some(removed) = removed {
                fields.insert("removed".into(), json!(removed));
            }
            let mut out = Obj::new();
            out.insert("type".into(), json!("member"));
            out.insert("schema".into(), json!(PAYLOAD_SCHEMA));
            out.insert("t".into(), json!(clock("")));
            out.insert("fields".into(), Value::Object(fields));
            Ok(out)
        })
        .await?;
    Ok(true)
}

/// `confirmKeys(engine, listId)`: says in a list which version of its key this user holds (their
/// member record's `keyVersion`): the newest this device has, where the record says less (or
/// nothing, or names another key of theirs). Nothing once they were taken out. Whether it wrote.
///
/// # Errors
/// The engine's.
pub async fn confirm_keys<St: StorageAdapter, T: Transport, Sh: Shell>(
    engine: &SyncEngine<St, T, Sh>,
    list_id: &str,
) -> Result<bool> {
    let version = engine
        .current_key_id(list_id)
        .await?
        .and_then(|k| parse_key_id(&k))
        .map_or(0, |(_, v)| v);
    if version == 0 {
        return Ok(false);
    }
    let me = engine.personal_space().to_owned();
    let cur = member_record(engine, list_id, &me).await?;
    let public_key = engine.identity()?.public_key;
    if cur.as_ref().is_some_and(|c| c.removed) {
        return Ok(false);
    }
    let held = cur.as_ref().and_then(|c| c.key_version).unwrap_or(0);
    let same_key = cur.as_ref().and_then(|c| c.public_key.as_deref()) == Some(public_key.as_str());
    if held >= version && same_key {
        return Ok(false);
    }
    let key_version = version.max(held);
    write_member(
        engine,
        list_id,
        &me,
        &public_key,
        None,
        &[("keyVersion", key_version)],
        false,
    )
    .await
}

/// Whether this user still has to ask the others in a list ([`ask_rewrite`]) to write again what
/// they can't read under `unopened`, a version older than the newest. Not while their own member
/// record is one of those: nothing is written over what this device can't read.
///
/// # Errors
/// The engine's.
pub async fn unasked<St: StorageAdapter, T: Transport, Sh: Shell>(
    engine: &SyncEngine<St, T, Sh>,
    list_id: &str,
    unopened: u64,
) -> Result<bool> {
    let me = engine.personal_space();
    let cur = member_record(engine, list_id, me).await?;
    Ok(!cur.is_some_and(|c| c.removed || c.pending || c.rewrite.unwrap_or(0) > unopened))
}

/// Asks the others in a list to write what's under key versions older than its newest again
/// (their member record's `rewrite`): this user can't read some of it (3ogqgHkQ). The caller
/// checked [`unasked`]. Whether it wrote.
///
/// # Errors
/// The engine's.
pub async fn ask_rewrite<St: StorageAdapter, T: Transport, Sh: Shell>(
    engine: &SyncEngine<St, T, Sh>,
    list_id: &str,
) -> Result<bool> {
    let newest = held_key_version(engine, list_id).await?;
    let me = engine.personal_space().to_owned();
    let public_key = engine.identity()?.public_key;
    write_member(
        engine,
        list_id,
        &me,
        &public_key,
        None,
        &[("rewrite", newest)],
        false,
    )
    .await
}

/// What someone in a list says about its keys in their member record.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct KeysSaid {
    /// Who.
    pub user: String,
    /// The newest version they hold; 0 if they don't say.
    pub holds: u64,
    /// They ask for what's under older versions than this to be written again ([`ask_rewrite`]).
    pub rewrite: Option<u64>,
}

/// What the others in a list say about its keys, as the list says: not whom the server lists.
/// Without those taken out.
///
/// # Errors
/// The engine's.
pub async fn keys_said<St: StorageAdapter, T: Transport, Sh: Shell>(
    engine: &SyncEngine<St, T, Sh>,
    list_id: &str,
) -> Result<Vec<KeysSaid>> {
    let me = engine.personal_space();
    Ok(engine
        .storage
        .by_space(list_id)
        .await?
        .iter()
        .filter_map(|r| r.payload.as_ref())
        .filter(|p| type_of(p) == "member")
        .map(fields_of)
        .filter(|f| !f.get("removed").and_then(Value::as_bool).unwrap_or(false))
        .filter_map(|f| {
            Some(KeysSaid {
                user: str_field(f, "user").filter(|u| *u != me)?.to_owned(),
                holds: f.get("keyVersion").and_then(Value::as_u64).unwrap_or(0),
                rewrite: f.get("rewrite").and_then(Value::as_u64),
            })
        })
        .collect())
}

/// `heldVersion(engine, listId, userId)`: the newest version of a list's key someone holds, as
/// the list says; 0 if it doesn't say.
///
/// # Errors
/// The engine's.
pub async fn held_version<St: StorageAdapter, T: Transport, Sh: Shell>(
    engine: &SyncEngine<St, T, Sh>,
    list_id: &str,
    user_id: &str,
) -> Result<u64> {
    Ok(member_record(engine, list_id, user_id)
        .await?
        .filter(|m| !m.removed)
        .and_then(|m| m.key_version)
        .unwrap_or(0))
}

/// `vouchForSelf(engine, listId)`: notes in a list that this user is in it with their key.
/// Whether it wrote.
///
/// # Errors
/// The engine's.
pub async fn vouch_for_self<St: StorageAdapter, T: Transport, Sh: Shell>(
    engine: &SyncEngine<St, T, Sh>,
    list_id: &str,
) -> Result<bool> {
    let public_key = engine.identity()?.public_key;
    let me = engine.personal_space().to_owned();
    vouch(engine, list_id, &me, &public_key, false).await
}

/// `vouched(engine, listId, user)`: whether the list itself says this user is in it with the
/// public key the server gives for them now (and the user's devices haven't seen another key of
/// theirs). A key noted before the identity reset gives way to the server's once, the list told
/// where this device may write in it.
///
/// # Errors
/// The engine's.
pub async fn vouched<St: StorageAdapter, T: Transport, Sh: Shell>(
    engine: &SyncEngine<St, T, Sh>,
    list_id: &str,
    user: &UserInfo,
) -> Result<bool> {
    let Some(f) = member_record(engine, list_id, &user.id)
        .await?
        .filter(|m| !m.removed)
    else {
        return Ok(false);
    };
    if f.public_key.as_deref() != Some(user.public_key.as_str()) {
        if !is_public_key(&user.public_key)
            || f.key_epoch >= f64::from(engine.identity_epoch().await?)
        {
            return Ok(false);
        }
        let role = engine
            .spaces()
            .await?
            .into_iter()
            .find(|s| s.id == list_id)
            .map(|s| s.role);
        if matches!(role, Some(SpaceRole::Owner | SpaceRole::Editor)) {
            vouch(engine, list_id, &user.id, &user.public_key, false).await?;
        }
    }
    Ok(check_key(engine, user).await?.status != KeyStatus::Changed)
}

/// `namedIn(engine, listId, userId)`: whether the list names a user as in it or invited.
///
/// # Errors
/// The engine's.
pub async fn named_in<St: StorageAdapter, T: Transport, Sh: Shell>(
    engine: &SyncEngine<St, T, Sh>,
    list_id: &str,
    user_id: &str,
) -> Result<bool> {
    Ok(member_record(engine, list_id, user_id)
        .await?
        .is_some_and(|m| !m.removed))
}

/// `namedWithKey(engine, listId, user)`: whether the list names a user as in it or invited with
/// the public key given for them now.
///
/// # Errors
/// The engine's.
pub async fn named_with_key<St: StorageAdapter, T: Transport, Sh: Shell>(
    engine: &SyncEngine<St, T, Sh>,
    list_id: &str,
    user_id: &str,
    public_key: &str,
) -> Result<bool> {
    Ok(member_record(engine, list_id, user_id)
        .await?
        .is_some_and(|m| !m.removed && m.public_key.as_deref() == Some(public_key)))
}

/// Whether the list says that someone with this public key was taken out or left.
///
/// # Errors
/// The engine's.
pub(crate) async fn gone_with_key<St: StorageAdapter, T: Transport, Sh: Shell>(
    engine: &SyncEngine<St, T, Sh>,
    list_id: &str,
    user: &UserInfo,
) -> Result<bool> {
    Ok(member_record(engine, list_id, &user.id)
        .await?
        .is_some_and(|m| m.removed && m.public_key.as_deref() == Some(user.public_key.as_str())))
}

/// `notedIn(engine, listId, userId)`: whether the list has a member record about a user.
///
/// # Errors
/// The engine's.
pub async fn noted_in<St: StorageAdapter, T: Transport, Sh: Shell>(
    engine: &SyncEngine<St, T, Sh>,
    list_id: &str,
    user_id: &str,
) -> Result<bool> {
    Ok(member_record(engine, list_id, user_id).await?.is_some())
}

/// `everShared(engine, listId)`: whether anyone but this user was ever noted in the list.
///
/// # Errors
/// The engine's.
pub async fn ever_shared<St: StorageAdapter, T: Transport, Sh: Shell>(
    engine: &SyncEngine<St, T, Sh>,
    list_id: &str,
) -> Result<bool> {
    let me = engine.personal_space();
    Ok(engine.storage.by_space(list_id).await?.iter().any(|r| {
        r.payload
            .as_ref()
            .is_some_and(|p| type_of(p) == "member" && str_field(fields_of(p), "user") != Some(me))
    }))
}
