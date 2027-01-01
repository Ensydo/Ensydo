//! Port of the TS core's `repo/write.ts`: writing fields and entries with fresh HLC stamps,
//! defaults left out, tombstones for pruned entries. Tests: `sync/engine.test.ts` on the shim.

use std::collections::BTreeMap;

use ensydo_types::payload::empty_value;
use indexmap::IndexMap;
use serde_json::{Value, json};

use super::gone::{Lookup, changes_here, item_here, went};
use super::{DAY_MS, Result, fail, field_defaults, fields_of, parse_date, type_of};
use crate::js::{canonical_json, cmp_utf16};
use crate::merge::{Obj, set_entry, set_fields};
use crate::sync::engine::{EngineError, RecordRef, SyncEngine};
use crate::sync::shell::Shell;
use crate::sync::storage::{LocalRecord, StorageAdapter};
use crate::sync::transport::Transport;

/// `TRASH_DAYS`: items and lists stay in the trash this long before they're purged.
pub const TRASH_DAYS: f64 = 30.0;

/// `PRUNED`: `deletedAt` of an entry turned into a tombstone (TRASH_DAYS after it was deleted).
/// Far in the future, so clients from before tombstones keep it.
pub const PRUNED: &str = "9999-12-31T00:00:00.000Z";

/// `KEPT_AT_DEFAULT`: written even at their default (a list's `forRoutine`).
const KEPT_AT_DEFAULT: [&str; 1] = ["forRoutine"];

/// `isDefault`
fn is_default(defaults: Option<&Obj>, k: &str, v: &Value) -> bool {
    !KEPT_AT_DEFAULT.contains(&k)
        && defaults
            .and_then(|d| d.get(k))
            .is_some_and(|d| canonical_json(v) == canonical_json(d))
}

/// `fresh`: a new record's or entry's values, all stamped `t`; those at their default
/// (`FIELD_DEFAULTS[kind]`; null: the field's `empty_value`) are left out. `{ t, fields }`.
#[must_use]
pub fn fresh(values: &Obj, t: &str, kind: &str) -> Obj {
    let defaults = field_defaults(kind);
    let fields: Obj = values
        .iter()
        .map(|(k, v)| {
            let empty = v.is_null().then(|| empty_value(kind, k)).flatten();
            (k.clone(), empty.unwrap_or_else(|| v.clone()))
        })
        .filter(|(k, v)| !is_default(defaults.as_ref(), k, v))
        .collect();
    let mut out = Obj::new();
    out.insert("t".into(), Value::String(t.to_owned()));
    out.insert("fields".into(), Value::Object(fields));
    out
}

/// `keyIdFor`: the newest key of a list.
///
/// # Errors
/// `No key for list …`; storage failures.
pub async fn key_id_for<St: StorageAdapter, T: Transport, Sh: Shell>(
    engine: &SyncEngine<St, T, Sh>,
    list_id: &str,
) -> Result<String> {
    engine
        .current_key_id(list_id)
        .await?
        .ok_or_else(|| fail(format!("No key for list {list_id}")))
}

/// Fails when a list isn't on this device. Its key stays here after the pull dropped it (deleted
/// elsewhere, or the user is no longer in it), so [`key_id_for`] doesn't say. What a move put
/// there would be dropped too, and its original be deleted for good.
///
/// # Errors
/// `No list …`; storage failures.
pub async fn list_there<St: StorageAdapter, T: Transport, Sh: Shell>(
    engine: &SyncEngine<St, T, Sh>,
    list_id: &str,
) -> Result<()> {
    match engine.storage.get(list_id).await? {
        Some(_) => Ok(()),
        None => Err(fail(format!("No list {list_id}"))),
    }
}

/// `editedBy`: an edit's author fields: this user set the assignee, or completed it (null when
/// reopened), but only where that value really changes; the caller's own say wins.
fn edited_by(me: &str, fields: &Obj, changes: &Obj) -> Obj {
    let changed = |k: &str| {
        changes.contains_key(k)
            && super::strict_ne(
                Some(changes.get(k).unwrap_or(&Value::Null)),
                Some(fields.get(k).unwrap_or(&Value::Null)),
            )
    };
    let mut out = changes.clone();
    if changed("assignee") && !changes.contains_key("assignedBy") {
        out.insert("assignedBy".into(), Value::String(me.to_owned()));
    }
    if changed("completedAt") && !changes.contains_key("completedBy") {
        let by = if super::truthy(changes.get("completedAt")) {
            Value::String(me.to_owned())
        } else {
            Value::Null
        };
        out.insert("completedBy".into(), by);
    }
    // Reopened or ticked off without a word on it: no longer won't do.
    if changed("completedAt")
        && !changes.contains_key("cancelled")
        && super::truthy(fields.get("cancelled"))
    {
        out.insert("cancelled".into(), Value::Bool(false));
    }
    out
}

/// `updateFields`: sets fields of a record of type `kind`, each with a fresh timestamp;
/// unchanged values are skipped.
///
/// # Errors
/// `No <kind> <id>`; the engine's.
pub async fn update_fields<St: StorageAdapter, T: Transport, Sh: Shell>(
    engine: &SyncEngine<St, T, Sh>,
    kind: &str,
    id: &str,
    changes: Obj,
) -> Result<()> {
    update_fields_many(engine, kind, vec![(id.to_owned(), changes)], None).await
}

/// Whether a record may be stored: asked with it as it was, and as it would be.
pub type Check<'a> = &'a dyn Fn(&Obj, &Obj) -> Result<()>;

/// `updateFieldsMany`: `updateFields` for several records in one write, so a closed tab never
/// keeps only part of it.
///
/// # Errors
/// As [`update_fields`].
pub async fn update_fields_many<St: StorageAdapter, T: Transport, Sh: Shell>(
    engine: &SyncEngine<St, T, Sh>,
    kind: &str,
    updates: Vec<(String, Obj)>,
    check: Option<Check<'_>>,
) -> Result<()> {
    // A Map: a later update of the same ID replaces the earlier one, where that one was.
    let mut changes_of: IndexMap<String, Obj> = IndexMap::new();
    for (id, changes) in updates {
        changes_of.insert(id, changes);
    }
    let ids: Vec<String> = changes_of.keys().cloned().collect();
    update_each(
        engine,
        kind,
        &ids,
        &mut |id, _| changes_of.get(id).cloned().unwrap_or_default(),
        check,
    )
    .await
}

/// [`update_fields_many`], failing with [`EngineError::Went`] when one of them went before the
/// write: for changes that depend on where the task is.
pub(super) async fn update_many_once<St: StorageAdapter, T: Transport, Sh: Shell>(
    engine: &SyncEngine<St, T, Sh>,
    kind: &str,
    updates: Vec<(String, Obj)>,
) -> Result<()> {
    let changes_of: IndexMap<String, Obj> = updates.into_iter().collect();
    let ids: Vec<String> = changes_of.keys().cloned().collect();
    update_each_once(
        engine,
        kind,
        &ids,
        &mut |id, _| changes_of.get(id).cloned().unwrap_or_default(),
        None,
    )
    .await
}

/// [`update_fields`] with the changes made from the record's fields as the write finds them, so a
/// change of part of a text can't lose what was written in between. `changes` can be asked again
/// when a write came first; the last answer holds.
///
/// # Errors
/// As [`update_fields`].
pub async fn update_fields_with<St: StorageAdapter, T: Transport, Sh: Shell>(
    engine: &SyncEngine<St, T, Sh>,
    kind: &str,
    id: &str,
    mut changes: impl FnMut(&Obj) -> Obj,
) -> Result<()> {
    update_each(
        engine,
        kind,
        &[id.to_owned()],
        &mut |_, fields| changes(fields),
        None,
    )
    .await
}

/// [`update_fields`] for a text (`field` of `changes`) typed over `was`: what came into it since
/// stays ([`SyncEngine::typed_over`]).
///
/// # Errors
/// As [`update_fields`].
pub async fn update_fields_typed<St: StorageAdapter, T: Transport, Sh: Shell>(
    engine: &SyncEngine<St, T, Sh>,
    kind: &str,
    id: &str,
    field: &str,
    changes: Obj,
    was: &str,
) -> Result<()> {
    let Some(text) = changes.get(field).and_then(Value::as_str) else {
        return update_fields(engine, kind, id, changes).await;
    };
    let save = engine.typing(id, field, was, text);
    update_fields_with(engine, kind, id, |fields| {
        let mut changes = changes.clone();
        let text = engine.typed_over(&save, id, fields.get(field));
        changes.insert(field.to_owned(), Value::String(text));
        changes
    })
    .await?;
    engine.typed_stored(&save);
    Ok(())
}

/// Sets what `changes` makes of each record's current fields, all in one write.
async fn update_each<St: StorageAdapter, T: Transport, Sh: Shell>(
    engine: &SyncEngine<St, T, Sh>,
    kind: &str,
    ids: &[String],
    changes: &mut dyn FnMut(&str, &Obj) -> Obj,
    check: Option<Check<'_>>,
) -> Result<()> {
    let mut looks = 0;
    loop {
        let done = update_each_once(engine, kind, ids, changes, check).await;
        if !went(&done, &mut looks) {
            return done;
        }
    }
}

/// [`update_each`], failing with [`EngineError::Went`] when one of them went before the write.
async fn update_each_once<St: StorageAdapter, T: Transport, Sh: Shell>(
    engine: &SyncEngine<St, T, Sh>,
    kind: &str,
    ids: &[String],
    changes: &mut dyn FnMut(&str, &Obj) -> Obj,
    check: Option<Check<'_>>,
) -> Result<()> {
    let mut refs = Vec::with_capacity(ids.len());
    // Tasks moved meanwhile, by the ID each has now: those its changes were asked for.
    let mut moved: BTreeMap<String, Vec<&str>> = BTreeMap::new();
    let mut lookup = Lookup::default();
    for id in ids {
        let record = if kind == "item" {
            lookup.item(engine, id).await?
        } else {
            engine
                .storage
                .get(id)
                .await?
                .filter(|r| r.payload.as_ref().is_some_and(|p| type_of(p) == kind))
                .ok_or_else(|| fail(format!("No {kind} {id}")))?
        };
        if record.id != *id {
            let of = moved.entry(record.id.clone()).or_default();
            of.push(id);
            // One write of it, whichever IDs it's changed under.
            if of.len() > 1 || ids.contains(&record.id) {
                continue;
            }
        }
        // Writes use the space's newest key, so a rotated key takes over on the next edit.
        let key_id = engine
            .current_key_id(&record.space_id)
            .await?
            .unwrap_or(record.key_id);
        refs.push(RecordRef {
            space_id: record.space_id,
            id: record.id,
            key_id,
        });
    }
    let next = engine.edit_clock();
    let me = engine.personal_space().to_owned();
    engine
        .write_many(
            &refs,
            |cur, r| {
                let cur = cur
                    .filter(|c| type_of(c) == kind)
                    .ok_or_else(|| EngineError::Went(format!("No {kind} {}", r.id)))?;
                let mut asked = Obj::new();
                for id in moved.get(&r.id).into_iter().flatten() {
                    asked.extend(changes_here(id, &r.id, &changes(id, fields_of(cur))));
                }
                // Changed under the ID it has now as well: that holds.
                if ids.contains(&r.id) {
                    asked.extend(changes(&r.id, fields_of(cur)));
                }
                let changed = changed_by(&me, cur, &asked, &mut |p| next(p))?;
                if let Some(check) = check {
                    check(cur, &changed)?;
                }
                Ok(changed)
            },
            true,
        )
        .await
}

/// `withChanges` / `changedBy`: a record with `asked` set, by the user `me` (a personal space
/// ID): for an item also what its change sets (`editedBy`). Values still missing that `asked`
/// sets to their default (null: the field's `empty_value`) aren't written: missing reads as the
/// default already.
///
/// # Errors
/// What `setFields` fails with.
pub fn changed_by(
    me: &str,
    cur: &Obj,
    asked: &Obj,
    next: &mut dyn FnMut(&str) -> String,
) -> Result<Obj> {
    let fields = fields_of(cur);
    let kind = type_of(cur);
    let defaults = field_defaults(kind);
    let wanted = if kind == "item" {
        edited_by(me, fields, asked)
    } else {
        asked.clone()
    };
    // TS's `k in FIELD_DEFAULTS[type]` throws for a type without defaults (a key record).
    if defaults.is_none()
        && wanted
            .keys()
            .any(|k| !fields.contains_key(k) && !KEPT_AT_DEFAULT.contains(&k.as_str()))
    {
        return Err(fail(format!("No field defaults for a {kind} record")));
    }
    let changes: Vec<(String, Option<Value>)> = wanted
        .into_iter()
        .map(|(k, v)| {
            let empty = v.is_null().then(|| empty_value(kind, &k)).flatten();
            (k, empty.unwrap_or(v))
        })
        .filter(|(k, v)| fields.contains_key(k) || !is_default(defaults.as_ref(), k, v))
        .map(|(k, v)| (k, Some(v)))
        .collect();
    Ok(set_fields(cur, &changes, next)?)
}

/// The fields an entry kind's `TOMBSTONES` keeps: what's left of a checklist line or an
/// attachment deleted more than TRASH_DAYS ago (its content cleared).
fn tombstone(field: &str, f: &Obj) -> Option<Value> {
    let kept = |k: &str| f.get(k).cloned();
    let mut out = match field {
        "checklist" => json!({ "text": "", "done": null }),
        "attachments" => json!({ "name": "", "type": "", "size": 0, "key": "" }),
        _ => return None,
    };
    let Value::Object(o) = &mut out else {
        return None;
    };
    // `order` / `addedAt` stay where TS's object literal has them (an undefined one is dropped
    // by JSON).
    match field {
        "checklist" => {
            if let Some(order) = kept("order") {
                o.insert("order".into(), order);
            }
        }
        _ => {
            if let Some(at) = kept("addedAt") {
                o.insert("addedAt".into(), at);
            }
        }
    }
    o.insert("deletedAt".into(), Value::String(PRUNED.to_owned()));
    Some(out)
}

/// Whether an entry deleted at `deleted_at` was so before `cutoff`.
fn is_due(deleted_at: &str, cutoff: f64) -> bool {
    // `Date.parse(deletedAt) < cutoff`: NaN isn't.
    parse_date(deleted_at) < cutoff
}

/// Whether an entry deleted at `deleted_at` loses its content with the next write at `now` (ms).
pub(super) fn is_pruned(deleted_at: &str, now: f64) -> bool {
    deleted_at == PRUNED || is_due(deleted_at, now - TRASH_DAYS * DAY_MS)
}

/// `prune`: the entry's tombstone if it's due for one (deleted more than TRASH_DAYS ago, or a
/// tombstone that a stale copy put content back into), else the entry.
fn prune(field: &str, entry: &Value, cutoff: f64, next: &mut dyn FnMut(&str) -> String) -> Value {
    let Value::Object(e) = entry else {
        return entry.clone();
    };
    let f = fields_of(e);
    let deleted_at = f.get("deletedAt").and_then(Value::as_str).unwrap_or("");
    if field == "checkins" || field == "joined" || deleted_at.is_empty() {
        return entry.clone();
    }
    if deleted_at != PRUNED && !is_due(deleted_at, cutoff) {
        return entry.clone();
    }
    let Some(fields) = tombstone(field, f) else {
        return entry.clone();
    };
    if canonical_json(&fields) == canonical_json(&Value::Object(f.clone())) {
        return entry.clone();
    }
    let t = e.get("t").and_then(Value::as_str).unwrap_or("");
    let newest = e
        .get("ts")
        .and_then(Value::as_object)
        .into_iter()
        .flatten()
        .filter_map(|(_, v)| v.as_str())
        .fold(t, |a, b| if cmp_utf16(b, a).is_gt() { b } else { a });
    json!({ "t": next(newest), "fields": fields })
}

/// `entries` with the deleted ones as tombstones, however long ago they were deleted: for a copy
/// that takes none of their content along, but in which they stay deleted when another device's
/// version is merged into it.
pub(super) fn pruned(field: &str, entries: &Obj, next: &mut dyn FnMut(&str) -> String) -> Obj {
    entries
        .iter()
        .map(|(id, e)| (id.clone(), prune(field, e, f64::INFINITY, next)))
        .collect()
}

/// `create` of [`update_entries`]: a new entry's values from its change, `None`: it can't be.
pub type CreateEntry<'f> = &'f dyn Fn(&Obj) -> Option<Obj>;

/// `updateEntries`: changes entries of `checklist`, `attachments` (an item's or a comment's),
/// `checkins` or `joined` (a habit's), each property with a fresh timestamp (unchanged values are
/// skipped). A missing entry is made from `create`. Entries deleted more than TRASH_DAYS before
/// `now` (ms) become tombstones (`prune`).
///
/// # Errors
/// `No <type> <id>`, `No <field> entry <entry id>`; the engine's.
pub async fn update_entries<St: StorageAdapter, T: Transport, Sh: Shell>(
    engine: &SyncEngine<St, T, Sh>,
    id: &str,
    field: &str,
    changes: &IndexMap<String, Obj>,
    create: CreateEntry<'_>,
    now: f64,
) -> Result<()> {
    let mut also = |_: &Obj| Ok(Obj::new());
    update_entries_with(engine, id, field, changes, create, &mut also, now).await
}

/// [`update_entries`] with the record's own fields set in the same write (as [`update_fields`] sets
/// them), to what `also` makes of them as they are then (asked again if the record changed before it
/// was put): a cut never leaves one without the other. Nothing is written when `also` fails.
///
/// # Errors
/// As [`update_entries`]; `also`'s.
pub async fn update_entries_with<St: StorageAdapter, T: Transport, Sh: Shell>(
    engine: &SyncEngine<St, T, Sh>,
    id: &str,
    field: &str,
    changes: &IndexMap<String, Obj>,
    create: CreateEntry<'_>,
    also: &mut dyn FnMut(&Obj) -> Result<Obj>,
    now: f64,
) -> Result<()> {
    let mut looks = 0;
    loop {
        let record = with_entries(engine, id, field).await?;
        let done = update_entries_once(engine, id, record, field, changes, create, also, now).await;
        if !went(&done, &mut looks) {
            return done;
        }
    }
}

/// The types of record that have the entries `field`.
fn types_with(field: &str) -> &'static [&'static str] {
    match field {
        "checkins" | "joined" => &["habit"],
        "attachments" => &["item", "comment"],
        _ => &["item"],
    }
}

/// The record `id` with the entries `field`, a task where it is now.
async fn with_entries<St: StorageAdapter, T: Transport, Sh: Shell>(
    engine: &SyncEngine<St, T, Sh>,
    id: &str,
    field: &str,
) -> Result<LocalRecord> {
    let types = types_with(field);
    let kind = types.first().copied().unwrap_or("item");
    let fits = |p: &Obj| types.contains(&type_of(p));
    let record = engine.storage.get(id).await?;
    match record.filter(|r| r.payload.as_ref().is_some_and(fits)) {
        Some(record) => Ok(record),
        None if kind == "item" => item_here(engine, id).await,
        None => Err(fail(format!("No {kind} {id}"))),
    }
}

/// [`update_entries_with`] in `record`, where `id` was found, failing with [`EngineError::Went`]
/// when it went before the write.
#[expect(
    clippy::too_many_arguments,
    reason = "update_entries_with's own values, and the record it found"
)]
pub(super) async fn update_entries_once<St: StorageAdapter, T: Transport, Sh: Shell>(
    engine: &SyncEngine<St, T, Sh>,
    id: &str,
    record: LocalRecord,
    field: &str,
    changes: &IndexMap<String, Obj>,
    create: CreateEntry<'_>,
    also: &mut dyn FnMut(&Obj) -> Result<Obj>,
    now: f64,
) -> Result<()> {
    let types = types_with(field);
    let kind = types.first().copied().unwrap_or("item");
    let fits = |p: &Obj| types.contains(&type_of(p));
    let key_id = engine
        .current_key_id(&record.space_id)
        .await?
        .unwrap_or(record.key_id);
    let cutoff = now - TRASH_DAYS * DAY_MS;
    let next = engine.edit_clock();
    let me = engine.personal_space();
    let r = RecordRef {
        space_id: record.space_id,
        id: record.id,
        key_id,
    };
    engine
        .write(&r, |cur| {
            let cur = cur
                .filter(|c| fits(c))
                .ok_or_else(|| EngineError::Went(format!("No {kind} {id}")))?;
            let also = changes_here(id, &r.id, &also(fields_of(cur))?);
            let mut next = |p: &str| next(p);
            let mut entries = Obj::new();
            if let Some(Value::Object(prev)) = fields_of(cur).get(field) {
                for (entry_id, entry) in prev {
                    entries.insert(entry_id.clone(), prune(field, entry, cutoff, &mut next));
                }
            }
            for (entry_id, change) in changes {
                if let Some(Value::Object(old)) = entries.get(entry_id) {
                    let changes: Vec<(String, Option<Value>)> = change
                        .iter()
                        .map(|(k, v)| (k.clone(), Some(v.clone())))
                        .collect();
                    let set = set_entry(old, &changes, &mut next)?;
                    entries.insert(entry_id.clone(), Value::Object(set));
                    continue;
                }
                let values =
                    create(change).ok_or_else(|| fail(format!("No {field} entry {entry_id}")))?;
                // A habit's part is written even at its default: leaving is news.
                let entry = if field == "joined" {
                    json!({ "t": next(""), "fields": values })
                } else {
                    Value::Object(fresh(&values, &next(""), field))
                };
                entries.insert(entry_id.clone(), entry);
            }
            // (No entries before or now: nothing to say about them.)
            let set = if entries.is_empty() {
                cur.clone()
            } else {
                let entries = Some(Value::Object(entries));
                set_fields(cur, &[(field.to_owned(), entries)], &mut next)?
            };
            if also.is_empty() {
                return Ok(set);
            }
            changed_by(me, &set, &also, &mut next)
        })
        .await
}

#[cfg(test)]
mod tests {
    use serde_json::{Value, json};

    use super::{PRUNED, changed_by, fresh, prune};
    use crate::merge::Obj;

    fn obj(v: Value) -> Obj {
        match v {
            Value::Object(o) => o,
            _ => Obj::new(),
        }
    }

    #[test]
    fn fresh_leaves_defaults_out_but_keeps_for_routine() {
        let values =
            obj(json!({ "name": "A", "inbox": false, "forRoutine": false, "color": null }));
        assert_eq!(
            Value::Object(fresh(&values, "t1", "list")),
            json!({ "t": "t1", "fields": { "name": "A", "forRoutine": false } })
        );
    }

    #[test]
    fn an_item_change_names_its_author() {
        let cur = obj(json!({
            "type": "item", "schema": 1, "t": "a",
            "fields": { "title": "T", "order": "a0", "cancelled": true }
        }));
        let out = changed_by(
            "me",
            &cur,
            &obj(json!({ "completedAt": "2024-01-01T00:00:00.000Z", "assignee": "u" })),
            &mut |_| "b".to_owned(),
        )
        .unwrap();
        let f = out.get("fields").unwrap();
        assert_eq!(f["completedBy"], json!("me"));
        assert_eq!(f["assignedBy"], json!("me"));
        assert_eq!(f["cancelled"], json!(false));
    }

    #[test]
    fn renaming_a_done_task_keeps_who_did_it_and_that_it_wont_be_done() {
        let cur = obj(json!({
            "type": "item", "schema": 1, "t": "a",
            "fields": {
                "title": "T", "completedAt": "2026-12-01T10:00:00.000Z",
                "completedBy": "ann", "cancelled": true
            }
        }));
        let renamed = obj(json!({ "title": "New" }));
        let out = changed_by("me", &cur, &renamed, &mut |_| "b".to_owned()).unwrap();
        let mut fields = cur["fields"].clone();
        fields["title"] = json!("New");
        assert_eq!(out["fields"], fields);
    }

    #[test]
    fn who_did_it_is_whom_the_change_names() {
        let cur = obj(json!({
            "type": "item", "schema": 1, "t": "a", "fields": { "title": "T" }
        }));
        let done = obj(json!({
            "completedAt": "2026-12-01T10:00:00.000Z", "completedBy": "ann"
        }));
        let out = changed_by("me", &cur, &done, &mut |_| "b".to_owned()).unwrap();
        assert_eq!(out["fields"]["completedBy"], "ann");
    }

    #[test]
    fn a_default_not_stored_yet_isnt_written() {
        let cur = obj(json!({ "type": "item", "schema": 1, "t": "a", "fields": { "title": "T" } }));
        let out = changed_by("me", &cur, &obj(json!({ "body": "" })), &mut |_| {
            "b".to_owned()
        })
        .unwrap();
        assert_eq!(out, cur);
    }

    #[test]
    fn an_old_deleted_line_becomes_a_tombstone() {
        let line = json!({
            "t": "a", "ts": { "text": "c" },
            "fields": { "text": "x", "order": "a0", "deletedAt": "2000-01-01T00:00:00.000Z" }
        });
        let out = prune("checklist", &line, 1e12, &mut |p| format!("{p}+"));
        assert_eq!(
            out,
            json!({ "t": "c+", "fields": { "text": "", "done": null, "order": "a0", "deletedAt": PRUNED } })
        );
        // Recent: kept as it is.
        assert_eq!(prune("checklist", &line, 0.0, &mut |p| p.to_owned()), line);
    }

    #[test]
    fn a_type_without_defaults_throws_as_ts_does() {
        let key = obj(json!({ "type": "key", "fields": {} }));
        let asked = obj(json!({ "x": 1 }));
        assert!(changed_by("me", &key, &asked, &mut |_| "t".to_owned()).is_err());
    }
}
