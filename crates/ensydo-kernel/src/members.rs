//! Port of `packages/core/src/members.ts`, the owner record only ([`list_owner`],
//! [`set_list_owner`]), which `createList` writes. The member records and the checks on keys
//! aren't ported yet. Tests: `members.test.ts`, `sync/engine.test.ts` on the shim.

use serde_json::{Value, json};

use crate::keys::record_ids;
use crate::merge::{Obj, set_fields};
use crate::repo::{Result, fields_of, str_field, type_of};
use crate::sync::engine::{RecordRef, SyncEngine};
use crate::sync::shell::Shell;
use crate::sync::storage::StorageAdapter;
use crate::sync::transport::Transport;
use ensydo_types::payload::PAYLOAD_SCHEMA;

/// `ListOwner`: whom the user takes for a list's owner.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ListOwner {
    /// The owner.
    pub user: String,
    /// Who the owner is handing the list to.
    pub next: Option<String>,
    /// The owner the user's devices knew before (unset: none).
    pub prior: Option<String>,
}

/// `listOwner`: whom the user takes for a list's owner, or `None` if their devices never noted it.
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
    Ok(Some(ListOwner {
        user: text("user").unwrap_or_default(),
        next: text("next"),
        prior: text("prior").filter(|p| !p.is_empty()),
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
    let cur = list_owner(engine, list_id).await?;
    if let Some(cur) = &cur
        && cur.user == user
        && cur.next.as_deref() == next
        && prior.is_none_or(|p| cur.prior.as_deref() == p)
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
            let mut out = Obj::new();
            out.insert("type".into(), json!("owner"));
            out.insert("schema".into(), json!(PAYLOAD_SCHEMA));
            out.insert("t".into(), json!(clock("")));
            out.insert("fields".into(), Value::Object(fields));
            Ok(out)
        })
        .await
}
