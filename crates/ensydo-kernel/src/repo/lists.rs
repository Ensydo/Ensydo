//! Port of the TS core's `repo/lists.ts`: lists and their sections. Tests:
//! `sync/engine.test.ts` on the shim.

use indexmap::IndexSet;
use serde_json::{Value, json};

use super::write::{fresh, key_id_for, update_fields, update_fields_typed};
use super::{Result, fields_of, iso_string, str_field, strict_ne, truthy, type_of};
use crate::encoding::to_base64;
use crate::ids::new_id;
use crate::keys::{generate_key, list_id_key_for, record_ids};
use crate::members::set_list_owner;
use crate::merge::Obj;
use crate::sync::engine::{RecordRef, SyncEngine, space_key_id};
use crate::sync::shell::{Shell, ShellRandom};
use crate::sync::storage::{LocalRecord, StorageAdapter};
use crate::sync::transport::Transport;
use ensydo_types::payload::PAYLOAD_SCHEMA;
use ensydo_types::protocol::{SpaceKind, SpaceRole};

/// `createList`: a new space with its own key (a record in the personal space); the list
/// record's ID is the space ID (`id` when it's worked out, else a new one). It comes with its ID
/// key (`ListFields.idKey`). `values`: `name`, `order`, `inbox`, `forRoutine`.
///
/// # Errors
/// The engine's.
pub async fn create_list<St: StorageAdapter, T: Transport, Sh: Shell>(
    engine: &SyncEngine<St, T, Sh>,
    values: &Obj,
    id: Option<String>,
) -> Result<String> {
    let (r, payload) = new_list(engine, values, id).await?;
    engine.write(&r, |_| Ok(payload.clone())).await?;
    Ok(r.id)
}

/// The list record of [`create_list`], for the caller to write with what goes into the list, all
/// of it or nothing. Its space's key and owner are there already: without the list they show
/// nowhere. `values`: any of a list's fields.
///
/// # Errors
/// The engine's.
pub(crate) async fn new_list<St: StorageAdapter, T: Transport, Sh: Shell>(
    engine: &SyncEngine<St, T, Sh>,
    values: &Obj,
    id: Option<String>,
) -> Result<(RecordRef, Obj)> {
    let space_id = match id {
        Some(id) => id,
        None => new_id(&mut ShellRandom(&engine.shell)),
    };
    let key = to_base64(generate_key(&mut ShellRandom(&engine.shell)).as_slice());
    let t = engine.now();
    let key_record = record_ids::key(engine.id_key().await?.as_slice(), &space_id, 1)?;
    let r = RecordRef {
        space_id: engine.personal_space().to_owned(),
        id: key_record,
        key_id: "master".into(),
    };
    engine
        .write(&r, |_| {
            let mut p = Obj::new();
            p.insert("type".into(), json!("key"));
            p.insert("schema".into(), json!(PAYLOAD_SCHEMA));
            p.insert("spaceId".into(), json!(space_id));
            p.insert("version".into(), json!(1));
            p.insert("key".into(), json!(key));
            p.insert("t".into(), json!(t));
            Ok(p)
        })
        .await?;
    // Its owner is this user, by this device's word (members.ts): before the list itself,
    // so whoever finds it knows.
    let me = engine.personal_space().to_owned();
    set_list_owner(engine, &space_id, &me, None, None).await?;
    let id_key =
        to_base64(list_id_key_for(engine.id_key().await?.as_slice(), &space_id)?.as_slice());
    let mut with_key = values.clone();
    with_key.insert("idKey".into(), Value::String(id_key));
    // Before the list is there, so whoever reads it then finds it.
    if truthy(values.get("inbox")) {
        engine.inbox_made(&space_id).await?;
    }
    let payload = list_payload(&with_key, &t);
    let r = RecordRef {
        space_id: space_id.clone(),
        id: space_id.clone(),
        key_id: space_key_id(&space_id, 1),
    };
    Ok((r, payload))
}

/// `listPayload`: a new list's payload as `createList` writes it, its values stamped `t`.
/// `forRoutine` always, `false` too.
#[must_use]
pub fn list_payload(values: &Obj, t: &str) -> Obj {
    let mut values = values.clone();
    let routine = values
        .get("forRoutine")
        .filter(|v| !v.is_null())
        .cloned()
        .unwrap_or(Value::Bool(false));
    values.insert("forRoutine".into(), routine);
    stamped("list", &values, t)
}

/// `{ type, schema, ...fresh(values, t, FIELD_DEFAULTS[kind]) }`
fn stamped(kind: &str, values: &Obj, t: &str) -> Obj {
    let mut p = Obj::new();
    p.insert("type".into(), json!(kind));
    p.insert("schema".into(), json!(PAYLOAD_SCHEMA));
    p.extend(fresh(values, t, kind));
    p
}

/// `createSection`: adds a section to a list (`id` chosen ahead, else a new one).
///
/// # Errors
/// `No key for list …`; the engine's.
pub async fn create_section<St: StorageAdapter, T: Transport, Sh: Shell>(
    engine: &SyncEngine<St, T, Sh>,
    list_id: &str,
    values: &Obj,
    id: Option<String>,
) -> Result<String> {
    let id = match id {
        Some(id) => id,
        None => new_id(&mut ShellRandom(&engine.shell)),
    };
    let payload = section_payload(values, &engine.now());
    let r = RecordRef {
        space_id: list_id.to_owned(),
        id: id.clone(),
        key_id: key_id_for(engine, list_id).await?,
    };
    engine.write(&r, |_| Ok(payload.clone())).await?;
    Ok(id)
}

/// `sectionPayload`: a new section's payload as `createSection` writes it, stamped `t`.
#[must_use]
pub fn section_payload(values: &Obj, t: &str) -> Obj {
    stamped("section", values, t)
}

/// `updateSection`
///
/// # Errors
/// `No section …`; the engine's.
pub async fn update_section<St: StorageAdapter, T: Transport, Sh: Shell>(
    engine: &SyncEngine<St, T, Sh>,
    id: &str,
    changes: Obj,
) -> Result<()> {
    update_fields(engine, "section", id, changes).await
}

/// `{ deletedAt: new Date(now).toISOString() }`
fn deleted_at(now: f64) -> Result<Obj> {
    let mut o = Obj::new();
    o.insert("deletedAt".into(), Value::String(iso_string(now)?));
    Ok(o)
}

/// `deleteSection`: its tasks keep pointing at it; purged after TRASH_DAYS. `now` in ms.
///
/// # Errors
/// As [`update_section`].
pub async fn delete_section<St: StorageAdapter, T: Transport, Sh: Shell>(
    engine: &SyncEngine<St, T, Sh>,
    id: &str,
    now: f64,
) -> Result<()> {
    update_section(engine, id, deleted_at(now)?).await
}

/// `updateList`
///
/// # Errors
/// `No list …`; the engine's.
pub async fn update_list<St: StorageAdapter, T: Transport, Sh: Shell>(
    engine: &SyncEngine<St, T, Sh>,
    id: &str,
    changes: Obj,
) -> Result<()> {
    update_fields(engine, "list", id, changes).await
}

/// [`update_list`] for a description typed over `was`: what came into it since stays.
///
/// # Errors
/// As [`update_list`].
pub async fn update_list_typed<St: StorageAdapter, T: Transport, Sh: Shell>(
    engine: &SyncEngine<St, T, Sh>,
    id: &str,
    changes: Obj,
    was: &str,
) -> Result<()> {
    update_fields_typed(engine, "list", id, "description", changes, was).await
}

/// `deleteList`: moves a list with its items to the trash. `now` in ms.
///
/// # Errors
/// As [`update_list`].
pub async fn delete_list<St: StorageAdapter, T: Transport, Sh: Shell>(
    engine: &SyncEngine<St, T, Sh>,
    id: &str,
    now: f64,
) -> Result<()> {
    update_list(engine, id, deleted_at(now)?).await
}

/// `markRoutineLists`: marks the lists Share made for a routine before the mark existed
/// (`forRoutine`): `true` on those, `false` on the user's other shared lists (owned, more than
/// one member), each guessed once. True when it marked one as a routine's.
///
/// # Errors
/// The engine's.
pub async fn mark_routine_lists<St: StorageAdapter, T: Transport, Sh: Shell>(
    engine: &SyncEngine<St, T, Sh>,
) -> Result<bool> {
    let lists = engine.storage.list_records().await?;
    // Lists other lists sit in.
    let mut parents: IndexSet<String> = IndexSet::new();
    let mut unguessed: Vec<LocalRecord> = Vec::new();
    for r in lists {
        let Some(p) = r.payload.as_ref().filter(|p| type_of(p) == "list") else {
            continue;
        };
        let f = fields_of(p);
        if let Some(parent) = str_field(f, "parent").filter(|s| !s.is_empty())
            && !truthy(f.get("deletedAt"))
        {
            parents.insert(parent.to_owned());
        }
        if !f.contains_key("forRoutine") && !truthy(f.get("inbox")) && !truthy(f.get("deletedAt")) {
            unguessed.push(r);
        }
    }
    if unguessed.is_empty() {
        return Ok(false);
    }
    let owned: IndexSet<String> = engine
        .spaces()
        .await?
        .into_iter()
        .filter(|s| s.kind == SpaceKind::List && s.role == SpaceRole::Owner && s.members > 1)
        .map(|s| s.id)
        .collect();
    let mut marked = false;
    for r in unguessed {
        let Some(p) = r.payload.as_ref().filter(|p| type_of(p) == "list") else {
            continue;
        };
        if !owned.contains(&r.id) {
            continue;
        }
        let f = fields_of(p);
        let routine = !parents.contains(&r.id)
            && str_field(f, "kind").unwrap_or("list") == "list"
            && str_field(f, "description")
                .unwrap_or("")
                .trim_matches(js_space)
                .is_empty()
            && !strict_ne(
                only_routine_in(engine, &r.id).await?.as_ref(),
                f.get("name"),
            );
        let mut changes = Obj::new();
        changes.insert("forRoutine".into(), Value::Bool(routine));
        update_list(engine, &r.id, changes).await?;
        marked |= routine;
    }
    Ok(marked)
}

/// `onlyRoutineIn`: the name of the one routine in a list holding nothing else (no tasks, not
/// even deleted ones, no sections), else `null`. The name is `None` where TS reads `undefined`
/// (a routine without one).
async fn only_routine_in<St: StorageAdapter, T: Transport, Sh: Shell>(
    engine: &SyncEngine<St, T, Sh>,
    list_id: &str,
) -> Result<Option<Value>> {
    let mut names: Vec<Option<Value>> = Vec::new();
    for r in engine.storage.by_space(list_id).await? {
        let Some(p) = r.payload.as_ref() else {
            continue;
        };
        let f = fields_of(p);
        match type_of(p) {
            "item" => return Ok(None),
            "section" if !truthy(f.get("deletedAt")) => return Ok(None),
            "habit" if !truthy(f.get("deletedAt")) => {
                names.push(f.get("name").cloned());
            }
            _ => {}
        }
    }
    Ok(match names.as_slice() {
        [one] => one.clone(),
        _ => Some(Value::Null),
    })
}

/// What JS's `String.prototype.trim` strips: Unicode white space and line ends, and U+FEFF, but
/// not U+0085 (which Rust's `char::is_whitespace` counts).
fn js_space(c: char) -> bool {
    (c.is_whitespace() && c != '\u{85}') || c == '\u{feff}'
}

#[cfg(test)]
mod tests {
    use super::js_space;

    #[test]
    fn trims_as_js_does() {
        assert!(
            "\u{feff} \t\n\u{a0}\u{2028}"
                .trim_matches(js_space)
                .is_empty()
        );
        assert_eq!("\u{85}".trim_matches(js_space), "\u{85}");
    }
}
