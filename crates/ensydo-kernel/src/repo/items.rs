//! Port of the TS core's `repo/items.ts`: tasks: creating, editing, checklists, moving and
//! trashing with their subtasks, duplicating. Tests: `sync/engine.test.ts` on the shim.

use std::collections::BTreeSet;

use indexmap::{IndexMap, IndexSet};
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};

use super::comments::comments_of;
use super::gone::{changes_here, find_item, id_here, item_here, went};
use super::habits;
use super::write::{
    fresh, key_id_for, list_there, pruned, update_entries, update_entries_with, update_fields,
    update_fields_many, update_fields_typed, update_many_once,
};
use super::{Result, fail, field_defaults, fields_of, iso_string, str_field, truthy, type_of};
use crate::calendar::hash_of;
use crate::ids::new_id;
use crate::js::{canonical_json, cmp_utf16};
use crate::merge::{Obj, merge_payloads, set_fields};
use crate::moved::{copy_files, not_there};
use crate::order::order_between;
use crate::repeat::split_repeat;
use crate::sync::engine::{EngineError, QueuedPurge, RecordRef, SyncEngine, meta};
use crate::sync::shell::{Shell, ShellRandom};
use crate::sync::storage::{LocalRecord, StorageAdapter};
use crate::sync::transport::{FileRef, FileTransport, Transport, TransportError};
use crate::tags::unique_tags;
use crate::task_tree::{TreeTask, shown_parent, subtasks_of};
use crate::view::inbox::inbox_of;
use ensydo_types::payload::PAYLOAD_SCHEMA;
use ensydo_types::protocol::SpaceRole;

/// `MAX_FORMER_IDS` (schema.ts): how many earlier IDs a task keeps.
pub const MAX_FORMER_IDS: usize = 50;

/// One update of [`update_items`]: a task's ID and its changes.
pub type Update = (String, Obj);

/// A value as JSON, `Null` for `None`.
fn opt(s: Option<&str>) -> Value {
    s.map_or(Value::Null, |s| Value::String(s.to_owned()))
}

/// `splitEnd`: a `repeat` given with its end (until, left, paused) is stored as the two fields,
/// unless `repeatEnd` is given too.
#[must_use]
pub fn split_end(values: &Obj) -> Obj {
    let Some(repeat) = values.get("repeat") else {
        return values.clone();
    };
    let rule = repeat.as_object().filter(|_| truthy(Some(repeat)));
    let (repeat, end) = split_repeat(rule);
    let mut out = values.clone();
    out.insert("repeat".into(), repeat.map_or(Value::Null, Value::Object));
    if !values.contains_key("repeatEnd") {
        out.insert("repeatEnd".into(), end.map_or(Value::Null, Value::Object));
    }
    out
}

/// The values given for an item as they're stored: its repeat's end apart ([`split_end`]), each
/// tag once ([`unique_tags`]).
#[must_use]
pub fn stored_values(values: &Obj) -> Obj {
    let mut out = split_end(values);
    if let Some(tags) = out.get("tags").and_then(Value::as_array)
        && let Some(tags) = unique_tags(tags)
    {
        out.insert("tags".into(), Value::Array(tags));
    }
    out
}

/// `authoredBy`: who made a new item, who assigns it and who completed it: the user `me`, unless
/// the values say.
#[must_use]
pub fn authored_by(me: &str, values: &Obj) -> Obj {
    let mut out = values.clone();
    if !values.contains_key("createdBy") {
        out.insert("createdBy".into(), json!(me));
    }
    if let Some(assignee) = values.get("assignee")
        && !values.contains_key("assignedBy")
    {
        let by = if truthy(Some(assignee)) {
            json!(me)
        } else {
            Value::Null
        };
        out.insert("assignedBy".into(), by);
    }
    if truthy(values.get("completedAt")) && !values.contains_key("completedBy") {
        out.insert("completedBy".into(), json!(me));
    }
    out
}

/// `createItem`: a new task in a list (`id` chosen ahead, else a new one), its checklist's lines
/// with it when `values` has them ([`new_checklist`]): one write.
///
/// A task that's there already under the chosen `id` stays as it is, whatever list it's in and
/// whatever was done to it since: an earlier try, or another window, added it. One moved to another
/// list since has a new ID: whoever tries again looks for it first
/// ([`added_as`](super::gone::added_as)).
///
/// # Errors
/// `No key for list …`; the engine's.
pub async fn create_item<St: StorageAdapter, T: Transport, Sh: Shell>(
    engine: &SyncEngine<St, T, Sh>,
    list_id: &str,
    values: &Obj,
    id: Option<String>,
) -> Result<String> {
    let id = match id {
        Some(id) if engine.storage.get(&id).await?.is_some() => return Ok(id),
        Some(id) => id,
        None => new_id(&mut ShellRandom(&engine.shell)),
    };
    let payload = item_payload(engine.personal_space(), values, &engine.now());
    let r = RecordRef {
        space_id: list_id.to_owned(),
        id: id.clone(),
        key_id: key_id_for(engine, list_id).await?,
    };
    // (Added by another window since it was looked for: that one stays.)
    engine
        .write(&r, |there| Ok(there.unwrap_or(&payload).clone()))
        .await?;
    Ok(id)
}

/// `itemPayload`: a new item's payload as `createItem` writes it, made by the user `me`, its
/// values stamped `t`.
#[must_use]
pub fn item_payload(me: &str, values: &Obj, t: &str) -> Obj {
    let mut p = Obj::new();
    p.insert("type".into(), json!("item"));
    p.insert("schema".into(), json!(PAYLOAD_SCHEMA));
    p.extend(fresh(&authored_by(me, &stored_values(values)), t, "item"));
    p
}

/// `updateItem`: changes a task. Put into another section, it takes along the subtasks that are
/// with it ([`with_subtasks_along`]), in the same write.
///
/// # Errors
/// `No item …`; the engine's.
pub async fn update_item<St: StorageAdapter, T: Transport, Sh: Shell>(
    engine: &SyncEngine<St, T, Sh>,
    id: &str,
    changes: Obj,
) -> Result<()> {
    if changes.contains_key("section") {
        update_items(engine, vec![(id.to_owned(), changes)], true).await
    } else {
        update_fields(engine, "item", id, stored_values(&changes)).await
    }
}

/// [`update_item`] for a description typed over `was`: what came into it since stays
/// ([`SyncEngine::typed_over`]).
///
/// # Errors
/// As [`update_item`].
pub async fn update_item_typed<St: StorageAdapter, T: Transport, Sh: Shell>(
    engine: &SyncEngine<St, T, Sh>,
    id: &str,
    changes: Obj,
    was: &str,
) -> Result<()> {
    update_fields_typed(engine, "item", id, "body", stored_values(&changes), was).await
}

/// `updateItems`: changes several items in one write: all of them land, or none (with
/// [`with_subtasks_along`] unless `along` is false).
///
/// # Errors
/// As [`update_item`].
pub async fn update_items<St: StorageAdapter, T: Transport, Sh: Shell>(
    engine: &SyncEngine<St, T, Sh>,
    updates: Vec<Update>,
    along: bool,
) -> Result<()> {
    let updates = if along {
        with_subtasks_along(engine, updates).await?
    } else {
        updates
    };
    let updates = updates
        .into_iter()
        .map(|(id, changes)| (id, stored_values(&changes)))
        .collect();
    update_fields_many(engine, "item", updates).await
}

/// `AlongTask`: what [`subtasks_along`] reads of a task (`section` `None` where it's one the
/// list doesn't have).
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct AlongTask {
    /// Its ID.
    pub id: String,
    /// Its section, if the list has it.
    pub section: Option<String>,
    /// When it was completed.
    pub completed_at: Option<String>,
}

/// `withSubtasksAlong`: a task put into another section takes along the subtasks that are with
/// it (those in the section it leaves, theirs with them, and so on, and the completed ones).
///
/// # Errors
/// Storage failures.
pub async fn with_subtasks_along<St: StorageAdapter, T: Transport, Sh: Shell>(
    engine: &SyncEngine<St, T, Sh>,
    updates: Vec<Update>,
) -> Result<Vec<Update>> {
    if !updates.iter().any(|(_, c)| c.contains_key("section")) {
        return Ok(updates);
    }
    let mut stored: IndexMap<String, StoredTask> = IndexMap::new();
    let mut kids_of: IndexMap<String, Vec<String>> = IndexMap::new();
    for (id, changes) in &updates {
        if !changes.contains_key("section") || stored.contains_key(id) {
            continue;
        }
        let tree = tree_of(engine, id).await?;
        for (tid, t) in tree.tasks {
            stored.insert(tid, t);
        }
        for (pid, of) in tree.kids {
            kids_of.insert(pid, of);
        }
    }
    // A section that's gone (deleted, or never here) is no section, as on screen.
    let mut live: IndexMap<String, bool> = IndexMap::new();
    for t in stored.values() {
        let Some(section) = str_field(&t.fields, "section").filter(|s| !s.is_empty()) else {
            continue;
        };
        if live.contains_key(section) {
            continue;
        }
        let p = engine.storage.get(section).await?.and_then(|r| r.payload);
        let is_live =
            p.is_some_and(|p| type_of(&p) == "section" && !truthy(fields_of(&p).get("deletedAt")));
        live.insert(section.to_owned(), is_live);
    }
    let along_task = |t: &StoredTask| -> AlongTask {
        let section = str_field(&t.fields, "section")
            .filter(|s| !s.is_empty() && live.get(*s).copied().unwrap_or(false));
        AlongTask {
            id: t.id.clone(),
            section: section.map(str::to_owned),
            completed_at: str_field(&t.fields, "completedAt").map(str::to_owned),
        }
    };
    let tasks: IndexMap<String, AlongTask> = stored
        .iter()
        .map(|(id, t)| (id.clone(), along_task(t)))
        .collect();
    let kids: IndexMap<String, Vec<AlongTask>> = kids_of
        .iter()
        .map(|(id, of)| {
            let of = of
                .iter()
                .filter_map(|k| stored.get(k))
                .map(along_task)
                .collect();
            (id.clone(), of)
        })
        .collect();
    Ok(subtasks_along(
        updates,
        &|id| tasks.get(id).cloned(),
        &|id| kids.get(id).cloned().unwrap_or_default(),
    ))
}

/// `subtasksAlong`: [`with_subtasks_along`] on tasks at hand. `kids_of`: the subtasks a task
/// shows (task-tree.ts), not those in the trash.
pub fn subtasks_along(
    updates: Vec<Update>,
    task_of: &dyn Fn(&str) -> Option<AlongTask>,
    kids_of: &dyn Fn(&str) -> Vec<AlongTask>,
) -> Vec<Update> {
    let mut named: IndexSet<String> = updates.iter().map(|(id, _)| id.clone()).collect();
    let mut along: Vec<Update> = Vec::new();
    for (id, changes) in &updates {
        let Some(to) = changes.get("section") else {
            continue;
        };
        let to = to.as_str().map(str::to_owned);
        let Some(task) = task_of(id) else {
            continue;
        };
        if task.section == to {
            continue;
        }
        let mut change = Obj::new();
        change.insert("section".into(), opt(to.as_deref()));
        walk(
            id,
            task.section.as_deref(),
            &change,
            &mut named,
            &mut along,
            kids_of,
        );
    }
    if along.is_empty() {
        updates
    } else {
        let mut out = updates;
        out.extend(along);
        out
    }
}

/// `walk` of [`subtasks_along`]: the kids of `id` that go along from `section`, depth first.
fn walk(
    id: &str,
    section: Option<&str>,
    change: &Obj,
    named: &mut IndexSet<String>,
    along: &mut Vec<Update>,
    kids_of: &dyn Fn(&str) -> Vec<AlongTask>,
) {
    for k in kids_of(id) {
        if named.contains(&k.id) {
            continue;
        }
        if k.section.as_deref() != section
            && !k.completed_at.as_deref().is_some_and(|c| !c.is_empty())
        {
            continue;
        }
        named.insert(k.id.clone());
        along.push((k.id.clone(), change.clone()));
        walk(&k.id, k.section.as_deref(), change, named, along, kids_of);
    }
}

/// `updateChecklist`: changes lines of a task's checklist; a new line needs an `order`. `now`
/// in ms.
///
/// # Errors
/// `No item …`, `No checklist entry …`; the engine's.
pub async fn update_checklist<St: StorageAdapter, T: Transport, Sh: Shell>(
    engine: &SyncEngine<St, T, Sh>,
    id: &str,
    changes: &IndexMap<String, Obj>,
    now: f64,
) -> Result<()> {
    let create = |c: &Obj| c.contains_key("order").then(|| new_line(c));
    update_entries(engine, id, "checklist", changes, &create, now).await
}

/// [`update_checklist`] with the task's own fields `also` and its description set in the same write:
/// turning a checklist on or off moves its lines between the notes and the checklist, and half of
/// that loses or doubles them. `body` makes the description from the one that's stored as the write
/// finds it, so what came into it since stays; it's asked again when another write came first.
///
/// `from`: the task as `changes` were worked out. Returns whether they were written: not when its
/// checklist was changed, turned on or off since. A line that came in between would stay in a
/// checklist nobody sees, or be deleted with its new words (eSh4AABt).
///
/// # Errors
/// As [`update_checklist`].
pub(super) async fn update_checklist_from<St: StorageAdapter, T: Transport, Sh: Shell>(
    engine: &SyncEngine<St, T, Sh>,
    id: &str,
    from: &Obj,
    changes: &IndexMap<String, Obj>,
    also: &Obj,
    body: Option<&dyn Fn(&str) -> String>,
    now: f64,
) -> Result<bool> {
    let create = |c: &Obj| c.contains_key("order").then(|| new_line(c));
    let mut changed = false;
    let mut also = |fields: &Obj| {
        changed = ["checklist", "checklistMode"]
            .iter()
            .any(|f| fields.get(*f) != from.get(*f));
        if changed {
            return Err(fail("the checklist changed meanwhile".to_owned()));
        }
        let mut also = also.clone();
        if let Some(body) = body {
            let stored = fields.get("body").and_then(Value::as_str).unwrap_or("");
            also.insert("body".into(), Value::String(body(stored)));
        }
        Ok(also)
    };
    let wrote =
        update_entries_with(engine, id, "checklist", changes, &create, &mut also, now).await;
    if changed {
        return Ok(false);
    }
    wrote.map(|()| true)
}

/// A new checklist line's values: `given` over an empty, open one's.
fn new_line(given: &Obj) -> Obj {
    let mut line = Obj::new();
    line.insert("text".into(), json!(""));
    line.insert("done".into(), Value::Null);
    line.insert("deletedAt".into(), Value::Null);
    line.extend(given.iter().map(|(k, v)| (k.clone(), v.clone())));
    line
}

/// A new task's `checklist` value: `lines` by their IDs, stamped `t`, as [`update_checklist`]
/// writes new ones. For [`create_item`]'s values, so the task and its lines are one write.
#[must_use]
pub fn new_checklist(lines: &IndexMap<String, Obj>, t: &str) -> Value {
    let entries = lines
        .iter()
        .map(|(id, l)| {
            (
                id.clone(),
                Value::Object(fresh(&new_line(l), t, "checklist")),
            )
        })
        .collect();
    Value::Object(entries)
}

/// `deleteItem`: moves an item to the trash. `now` in ms.
///
/// # Errors
/// As [`update_item`].
pub async fn delete_item<St: StorageAdapter, T: Transport, Sh: Shell>(
    engine: &SyncEngine<St, T, Sh>,
    id: &str,
    now: f64,
) -> Result<()> {
    let mut changes = Obj::new();
    changes.insert("deletedAt".into(), Value::String(iso_string(now)?));
    update_item(engine, id, changes).await
}

/// `CopyIds`: the ID of a moved copy, given the old record's ID and what it goes under (its
/// parent's or item's copy, else the list). `None`: random ones (a move).
pub trait CopyIds {
    /// Whether the IDs are new ones, so that nobody has a record under them yet. A move with
    /// derived ones isn't noted as cut off ([`CutMove`]): the sync that made it makes it again, and
    /// a copy that is there doesn't say it has what was to be merged into it.
    const RANDOM: bool = false;

    /// The copy's ID.
    #[expect(
        async_fn_in_trait,
        reason = "the kernel names no executor; the shell's futures stay local"
    )]
    async fn copy_id(&mut self, old_id: &str, under_id: &str) -> Result<String>;
}

/// [`CopyIds`] that makes random IDs (`randomIds`).
pub struct RandomIds<'s, S: Shell>(pub &'s S);

impl<S: Shell> CopyIds for RandomIds<'_, S> {
    const RANDOM: bool = true;

    async fn copy_id(&mut self, _old_id: &str, _under_id: &str) -> Result<String> {
        Ok(new_id(&mut ShellRandom(self.0)))
    }
}

/// `moveItem`: moves an item to another list: a copy plus a purge. Its assignee stays only if
/// they're in that list too (`members`: its user IDs, when the caller knows them). Returns the
/// copy's ID.
///
/// # Errors
/// `No item …`, `No key for list …`; the engine's and the file transport's.
pub async fn move_item<St: StorageAdapter, T: Transport, Sh: Shell>(
    engine: &SyncEngine<St, T, Sh>,
    id: &str,
    list_id: &str,
    members: Option<&[String]>,
) -> Result<String> {
    let id = &id_here(engine, id).await?;
    let mut ids = RandomIds(&engine.shell);
    let copy = ids.copy_id(id, list_id).await?;
    let mut copies = Copies {
        noted: true,
        ..Copies::default()
    };
    let to = Target {
        list_id,
        under: None,
        members,
    };
    let copy = copy_item(engine, id, &to, copy, &mut ids, &mut NoMoved, &mut copies).await?;
    list_there(engine, list_id).await?;
    copies.write(engine).await?;
    if let Err(e) = list_there(engine, list_id).await {
        copies.undo(engine).await?;
        return Err(e);
    }
    copies.finish(engine).await?;
    Ok(copy)
}

/// `movedPayload`: a task's copy for a move: its values with the times they were written, only
/// what the move changes stamped now.
fn moved_payload<St: StorageAdapter, T: Transport, Sh: Shell>(
    engine: &SyncEngine<St, T, Sh>,
    from: &Obj,
    changes: &Obj,
) -> Result<Obj> {
    let defaults = field_defaults("item").unwrap_or_default();
    let mut base = Obj::new();
    if let Some(by) = fields_of(from).get("createdBy") {
        base.insert("createdBy".into(), by.clone());
    }
    for (k, v) in changes {
        base.insert(k.clone(), v.clone());
    }
    let set: Vec<(String, Option<Value>)> = authored_by(engine.personal_space(), &base)
        .into_iter()
        .map(|(k, v)| {
            // As a new record has them: values at their default left out.
            let at_default = defaults
                .get(&k)
                .is_some_and(|d| canonical_json(&v) == canonical_json(d));
            (k, (!at_default).then_some(v))
        })
        .collect();
    let next = engine.edit_clock();
    Ok(set_fields(from, &set, &mut |p| next(p))?)
}

/// A move's copies, worked out before any is written, so that all of them land in one write: a
/// move that fails or is cut short (the app closed) before it has changed nothing, and never
/// leaves part of a task in both lists (mpSMH99I).
#[derive(Default)]
pub(super) struct Copies {
    /// The records to write, with their payloads, by ID.
    records: IndexMap<String, (RecordRef, Obj)>,
    /// What the tasks' copies start from ([`SyncEngine::write_copies`]), by copy.
    synced: IndexMap<String, Obj>,
    /// Tasks already in the list, which only go under another one there.
    stay: Vec<(String, String)>,
    /// The records to purge once the copies are written, in the order of `records`.
    originals: Vec<String>,
    /// Those as they were copied.
    copied: Vec<LocalRecord>,
    /// Copies that were there before the write (another device made them, a derived ID): never
    /// undone.
    there: BTreeSet<String>,
    /// Whether the move is noted while it runs ([`CutMove`], [`CopyIds::RANDOM`]).
    noted: bool,
    /// The copy taken out of the trash, its original being in it ([`restore_item`]).
    restored: Option<String>,
}

impl Copies {
    /// A routine's: its copy and the old one first in `records`, `originals` and `copied`, then
    /// their habitPrefs and check-ins, in no matching order.
    pub(super) fn of_routine(
        records: IndexMap<String, (RecordRef, Obj)>,
        originals: Vec<String>,
        copied: Vec<LocalRecord>,
    ) -> Self {
        Self {
            records,
            originals,
            copied,
            noted: true,
            ..Self::default()
        }
    }

    /// The copies' IDs.
    fn made(&self) -> Vec<String> {
        self.records.keys().cloned().collect()
    }

    /// Writes them all; when that fails, none stay.
    pub(super) async fn write<St: StorageAdapter, T: Transport, Sh: Shell>(
        &mut self,
        engine: &SyncEngine<St, T, Sh>,
    ) -> Result<()> {
        let there = engine.storage.get_many(&self.made()).await?;
        self.there = there.into_iter().flatten().map(|r| r.id).collect();
        CutMove::note(engine, self).await?;
        let written = self.write_all(engine).await;
        if written.is_err() {
            // The copies may be stored already, and only what follows them failed.
            self.undo(engine).await?;
        }
        written
    }

    async fn write_all<St: StorageAdapter, T: Transport, Sh: Shell>(
        &self,
        engine: &SyncEngine<St, T, Sh>,
    ) -> Result<()> {
        let refs: Vec<RecordRef> = self.records.values().map(|(r, _)| r.clone()).collect();
        if !refs.is_empty() {
            engine
                .write_copies(
                    &refs,
                    |cur, r| {
                        let (_, payload) = self
                            .records
                            .get(&r.id)
                            .ok_or_else(|| fail(format!("No copy {}", r.id)))?;
                        // Another device may have made it already (a derived ID): one record,
                        // merged.
                        match cur.filter(|c| type_of(c) == type_of(payload)) {
                            Some(cur) => Ok(merge_payloads(cur, payload, None)?),
                            None => Ok(payload.clone()),
                        }
                    },
                    &self.synced,
                )
                .await?;
        }
        for (id, under) in &self.stay {
            let mut c = Obj::new();
            c.insert("parent".into(), json!(under));
            update_item(engine, id, c).await?;
        }
        Ok(())
    }

    /// Purges the originals: the move is through.
    pub(super) async fn finish<St: StorageAdapter, T: Transport, Sh: Shell>(
        &self,
        engine: &SyncEngine<St, T, Sh>,
    ) -> Result<()> {
        engine
            .purge(&self.originals, &self.copied, &self.made())
            .await?;
        // A comment or subtask that came since they were copied (another device's, with a sync;
        // another tab's; its files took a while): it goes along now. One stored after this finds
        // its task gone itself (`create_comment`, `SyncEngine::check_moves`). Subtasks in the trash
        // stay behind on purpose (`descendant_ids`), but not a restore's.
        // The move is through: nothing here may fail it.
        let left = engine.storage.children_of(&self.originals).await;
        let stays = |r: &LocalRecord| self.restored.is_none() && trashed_item(r);
        if !left.is_ok_and(|left| left.iter().all(stays)) {
            if let Err(e) = engine.look_at_moves(&self.originals).await {
                engine
                    .shell
                    .warn(&format!("a moved task isn't noted for a restart: {e}"));
            }
            engine.rejoin_moved().await;
        }
        CutMove::forget(engine, &self.made()).await?;
        Ok(())
    }

    /// Purges the copies this move made, but none whose original is gone (another device's move,
    /// synced meanwhile): that copy is all there is. None at all once another start of the app is
    /// purging the originals ([`finish_cut_moves`]): of the two, only one side may go. The move
    /// stays noted until they're gone: where the purge fails (the device is full), the next sync or
    /// start takes it back ([`CutMove::take_back`]), so the task isn't left in both lists
    /// (zrVb0iBW).
    pub(super) async fn undo<St: StorageAdapter, T: Transport, Sh: Shell>(
        &self,
        engine: &SyncEngine<St, T, Sh>,
    ) -> Result<()> {
        let made = self.made();
        let going: Vec<(String, String)> = engine
            .storage
            .get_many(&made)
            .await?
            .into_iter()
            .flatten()
            .filter(|r| !self.there.contains(&r.id))
            .map(|r| (r.id.clone(), content_of(&r)))
            .collect();
        if !CutMove::undoing(engine, &made, &going).await? {
            return Ok(());
        }
        // Read only now: another tab may have finished the move just before it was marked.
        let there = engine.storage.get_many(&self.originals).await?;
        // A routine's settings and check-ins (in another order) go or stay with it.
        let whole = is_routine(&self.copied).then(|| there.first().is_some_and(Option::is_some));
        let made: Vec<String> = made
            .into_iter()
            .zip(there.into_iter().chain(std::iter::repeat(None)))
            .filter_map(|(copy, was)| whole.unwrap_or(was.is_some()).then_some(copy))
            .filter(|copy| !self.there.contains(copy))
            .collect();
        if let Err(e) = engine.purge(&made, &[], &[]).await {
            engine.st().cut_moves.push(self.made());
            return Err(e);
        }
        // Where this fails, the next start finds the copies gone and forgets it.
        let _ = CutMove::forget(engine, &self.made()).await;
        Ok(())
    }
}

/// A hash of a record's content, to tell later whether it was changed, here or elsewhere (a change
/// pulled into a record that has none of its own leaves its `rev`).
fn content_of(r: &LocalRecord) -> String {
    let payload = r.payload.clone().map_or(Value::Null, Value::Object);
    hash_of(&canonical_json(&payload))
}

/// Whether these are what a routine's move copied ([`Copies::of_routine`]).
fn is_routine(copied: &[LocalRecord]) -> bool {
    copied
        .first()
        .and_then(|r| r.payload.as_ref())
        .is_some_and(|p| type_of(p) == "habit")
}

/// [`CopyIds::RANDOM`] of these.
const fn noted<I: CopyIds>(_: &I) -> bool {
    I::RANDOM
}

/// A move that has begun ([`meta::CUT_MOVES`]): noted before its copies are written and forgotten
/// once the originals are purged, so that one the app was closed in the middle of is finished at
/// the next start (mpSMH99I). It's only what to look at: what happens is decided by what's stored
/// then.
#[derive(Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct CutMove {
    /// The records as they were copied: what the purge needs to bring later changes along.
    copied: Vec<LocalRecord>,
    /// Their copies, in the same order.
    copies: Vec<String>,
    /// Tasks already in the list, and the copy each goes under.
    stay: Vec<(String, String)>,
    /// A start of the app is purging the originals: the move can't be taken back any more.
    finishing: bool,
    /// The move is being taken back: the copies that go, each with its content
    /// ([`content_of`]). The originals can't go any more, as the copies' purge may be out already.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    undoing: Option<Vec<(String, String)>>,
    /// The copy that was taken out of the trash with the move ([`restore_item`]).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    restored: Option<String>,
}

impl CutMove {
    /// Notes the move of `copies`.
    async fn note<St: StorageAdapter, T: Transport, Sh: Shell>(
        engine: &SyncEngine<St, T, Sh>,
        copies: &Copies,
    ) -> Result<()> {
        if !copies.noted || copies.originals.is_empty() {
            return Ok(());
        }
        let cut = Self {
            copied: copies
                .copied
                .iter()
                .map(|r| LocalRecord {
                    pending: None,
                    sent: Vec::new(),
                    ..r.clone()
                })
                .collect(),
            copies: copies.made(),
            stay: copies.stay.clone(),
            finishing: false,
            undoing: None,
            restored: copies.restored.clone(),
        };
        engine
            .update_queue::<Self>(meta::CUT_MOVES, |mut all| {
                all.push(cut.clone());
                all
            })
            .await
    }

    /// Forgets the move that made `copies`.
    async fn forget<St: StorageAdapter, T: Transport, Sh: Shell>(
        engine: &SyncEngine<St, T, Sh>,
        copies: &[String],
    ) -> Result<()> {
        engine
            .update_queue::<Self>(meta::CUT_MOVES, |mut all| {
                all.retain(|m| m.copies != copies);
                all
            })
            .await
    }

    /// Marks the move that made `copies` as being taken back by purging `going`. Whether it may be:
    /// not once a start of the app is finishing it.
    async fn undoing<St: StorageAdapter, T: Transport, Sh: Shell>(
        engine: &SyncEngine<St, T, Sh>,
        copies: &[String],
        going: &[(String, String)],
    ) -> Result<bool> {
        let mut may = true;
        engine
            .update_queue::<Self>(meta::CUT_MOVES, |mut all| {
                may = !all.iter().any(|m| m.finishing && m.copies == copies);
                for m in all.iter_mut().filter(|m| may && m.copies == copies) {
                    m.undoing = Some(going.to_vec());
                }
                all
            })
            .await?;
        Ok(may)
    }

    /// Marks the move as being finished. Whether it's still noted: another tab may have finished it
    /// or taken it back meanwhile, or be taking it back.
    async fn begin<St: StorageAdapter, T: Transport, Sh: Shell>(
        &self,
        engine: &SyncEngine<St, T, Sh>,
    ) -> Result<bool> {
        let mut there = false;
        engine
            .update_queue::<Self>(meta::CUT_MOVES, |mut all| {
                there = false;
                let this = |m: &&mut Self| m.copies == self.copies && m.undoing.is_none();
                for m in all.iter_mut().filter(this) {
                    m.finishing = true;
                    there = true;
                }
                all
            })
            .await?;
        Ok(there)
    }

    /// Whether purging the originals now loses nothing and is still what the user wants: every copy
    /// is here, both lists are and may be written to, the copies' isn't in the trash, no task or
    /// comment was put into the trash or taken out of it since on either side, but by the move
    /// itself (one of the two, seen twice, may have been deleted as the one too many), no original
    /// was given to someone else, which a move doesn't bring along, and nobody else checked in to a
    /// routine on its way out of a list ([`Self::others_checked_in`]). The old list may be in
    /// the trash: the copies are what stays, and with the originals left there, restoring it would
    /// bring them back too.
    async fn can_finish<St: StorageAdapter, T: Transport, Sh: Shell>(
        &self,
        engine: &SyncEngine<St, T, Sh>,
        originals: &[Option<LocalRecord>],
    ) -> Result<bool> {
        // Being taken back after all: an older version in another tab writes the notes without the
        // mark.
        let purges = engine.queue::<QueuedPurge>(meta::PURGES).await?;
        if purges.iter().any(|q| self.copies.contains(&q.purge.id)) {
            return Ok(false);
        }
        let copies = engine.storage.get_many(&self.copies).await?;
        if copies.iter().any(Option::is_none) {
            return Ok(false);
        }
        let mut spaces: BTreeSet<&str> = BTreeSet::new();
        let mut to: BTreeSet<&str> = BTreeSet::new();
        for ((was, now), copy) in self.copied.iter().zip(originals).zip(&copies) {
            let Some(copy) = copy else {
                return Ok(false);
            };
            let trashed = |r: &LocalRecord| {
                r.payload
                    .as_ref()
                    .map(|p| truthy(fields_of(p).get("deletedAt")))
            };
            let assignee = |r: &LocalRecord| {
                r.payload
                    .as_ref()
                    .and_then(|p| str_field(fields_of(p), "assignee").map(str::to_owned))
            };
            let restored = self.restored.as_ref() == Some(&copy.id);
            let copied_as = if restored { Some(false) } else { trashed(was) };
            // (The original of what was restored may have been restored elsewhere too: one of the
            // two is to stay, and it's the copy.)
            if trashed(copy) != copied_as
                || now.as_ref().is_some_and(|now| {
                    (trashed(now) != trashed(was) && !(restored && trashed(now) == Some(false)))
                        || assignee(now) != assignee(was)
                })
            {
                return Ok(false);
            }
            spaces.extend([was.space_id.as_str(), copy.space_id.as_str()]);
            to.insert(copy.space_id.as_str());
        }
        let viewed = engine.spaces().await?;
        for space in to {
            if in_trash(engine, space).await? {
                return Ok(false);
            }
        }
        // (Not the user's own space, where a routine may be: it isn't a list.)
        spaces.remove(engine.personal_space());
        for space in spaces {
            if list_there(engine, space).await.is_err()
                || viewed
                    .iter()
                    .any(|s| s.id == space && s.role == SpaceRole::Viewer)
            {
                return Ok(false);
            }
        }
        Ok(!self.others_checked_in(engine).await?)
    }

    /// Whether another member checked in to a routine since it was copied out of their list: their
    /// check-ins don't follow it there (`bring_days`), so they'd be gone with the old one. Something
    /// in the list that can't be read yet (its key comes later) may be one.
    async fn others_checked_in<St: StorageAdapter, T: Transport, Sh: Shell>(
        &self,
        engine: &SyncEngine<St, T, Sh>,
    ) -> Result<bool> {
        let (Some(was), Some(copy)) = (self.copied.first(), self.copies.first()) else {
            return Ok(false);
        };
        let me = engine.personal_space();
        let copy = engine.storage.get(copy).await?;
        if !is_routine(&self.copied) || copy.is_none_or(|c| c.space_id != me) {
            return Ok(false);
        }
        let unread = engine.storage.pending().await?;
        if unread.iter().any(|r| r.space_id == was.space_id) {
            return Ok(true);
        }
        let logs = habits::logs_of(engine, &was.space_id, &was.id).await?;
        Ok(logs.iter().any(|now| {
            let user = now
                .payload
                .as_ref()
                .and_then(|p| str_field(fields_of(p), "user"));
            let copied = |r: &LocalRecord| r.id == now.id && r.payload == now.payload;
            user != Some(me) && !self.copied.iter().any(copied)
        }))
    }

    /// Purges what's left of the copies (`going`) of a move whose undo failed, or leaves the task in
    /// both lists where that could lose something: a copy was changed since or something was added
    /// to it, or its original went or is on its way out (one of the two, seen twice, may have been
    /// deleted as the one too many). False when it has to wait for a pull, as in [`Self::finish`].
    async fn take_back<St: StorageAdapter, T: Transport, Sh: Shell>(
        &self,
        engine: &SyncEngine<St, T, Sh>,
        going: &[(String, String)],
        pulled: bool,
    ) -> Result<bool> {
        let ids: Vec<String> = going.iter().map(|(id, _)| id.clone()).collect();
        let here: Vec<LocalRecord> = engine
            .storage
            .get_many(&ids)
            .await?
            .into_iter()
            .flatten()
            .collect();
        if here.is_empty() {
            return Ok(true);
        }
        if !pulled && !engine.spaces().await?.is_empty() {
            return Ok(false);
        }
        if self.may_take_back(engine, going, &here).await? {
            engine.purge(&ids, &[], &[]).await?;
        } else {
            // They stay, so a purge of them that was queued before the rest failed doesn't go out.
            let stay = here.into_iter().map(|r| r.id).collect();
            engine.take_back_purges(&stay).await?;
        }
        Ok(true)
    }

    /// Whether purging what's left of the copies (`here`) loses nothing ([`Self::take_back`]).
    async fn may_take_back<St: StorageAdapter, T: Transport, Sh: Shell>(
        &self,
        engine: &SyncEngine<St, T, Sh>,
        going: &[(String, String)],
        here: &[LocalRecord],
    ) -> Result<bool> {
        let unchanged = |r: &LocalRecord| {
            let content = content_of(r);
            going.iter().any(|(id, was)| *id == r.id && *was == content)
        };
        if !here.iter().all(unchanged) {
            return Ok(false);
        }
        let ids: Vec<String> = going.iter().map(|(id, _)| id.clone()).collect();
        let added = engine.storage.children_of(&ids).await?;
        if added.iter().any(|r| !ids.contains(&r.id)) {
            return Ok(false);
        }
        // Nor a year of check-ins the copy didn't have, or somebody else's.
        for r in here.iter().filter(|_| is_routine(&self.copied)) {
            let logs = habits::logs_of(engine, &r.space_id, &r.id).await?;
            if logs.iter().any(|l| !ids.contains(&l.id)) {
                return Ok(false);
            }
        }
        let deleted = |r: &LocalRecord| {
            r.payload
                .as_ref()
                .map(|p| truthy(fields_of(p).get("deletedAt")))
        };
        for (was, copy) in self.copied.iter().zip(&self.copies) {
            if !ids.contains(copy) {
                continue;
            }
            let now = engine.storage.get(&was.id).await?;
            // Restored elsewhere: that's why the restore's copy goes again.
            let back = |now: &LocalRecord| {
                self.restored.as_ref() == Some(copy) && deleted(now) == Some(false)
            };
            if now.is_none_or(|now| deleted(&now) != deleted(was) && !back(&now))
                // (What was to be restored was in the trash before, too.)
                || (self.restored.is_none() && in_trash(engine, &was.space_id).await?)
                || (was.space_id != engine.personal_space()
                    && list_there(engine, &was.space_id).await.is_err())
            {
                return Ok(false);
            }
        }
        Ok(true)
    }

    /// Does what the move had left to do, or leaves the task in both lists where that could lose
    /// something ([`Self::can_finish`]). False when it has to wait for a pull (`pulled`: there was
    /// one): the server may have the copies (even when it isn't known here: its answer may have been
    /// lost), so another device may have deleted them as the ones too many, and the originals are
    /// all that's left.
    async fn finish<St: StorageAdapter, T: Transport, Sh: Shell>(
        &self,
        engine: &SyncEngine<St, T, Sh>,
        pulled: bool,
    ) -> Result<bool> {
        if let Some(going) = &self.undoing {
            return self.take_back(engine, going, pulled).await;
        }
        let ids: Vec<String> = self.copied.iter().map(|r| r.id.clone()).collect();
        let originals = engine.storage.get_many(&ids).await?;
        if !self.can_finish(engine, &originals).await? {
            return Ok(true);
        }
        if !pulled && !engine.spaces().await?.is_empty() {
            return Ok(false);
        }
        if !self.begin(engine).await? {
            return Ok(false);
        }
        if let (true, Some(old), Some(copy)) =
            (is_routine(&self.copied), ids.first(), self.copies.first())
            && !habits::bring_prefs(engine, old, copy).await?
        {
            return Ok(true);
        }
        // One changed here since, whatever its `rev` says: that starts over where its list was
        // dropped and pulled again.
        let copied: Vec<LocalRecord> = self
            .copied
            .iter()
            .zip(&originals)
            .map(|(was, now)| {
                let changed = now
                    .as_ref()
                    .is_some_and(|n| n.dirty && n.payload != was.payload);
                LocalRecord {
                    rev: if changed { u64::MAX } else { was.rev },
                    ..was.clone()
                }
            })
            .collect();
        let synced: IndexMap<String, Obj> = self
            .copied
            .iter()
            .zip(&self.copies)
            .filter(|(r, _)| r.payload.as_ref().is_some_and(|p| type_of(p) == "item"))
            .filter_map(|(r, copy)| Some((copy.clone(), r.synced.clone()?)))
            .collect();
        engine.start_all_from(&synced).await?;
        for (id, under) in &self.stay {
            let there = engine.storage.get(id).await?.and_then(|r| r.payload);
            // Not one put elsewhere since.
            if there
                .as_ref()
                .and_then(|p| str_field(fields_of(p), "parent"))
                .is_some_and(|p| ids.iter().any(|id| id == p))
            {
                let mut c = Obj::new();
                c.insert("parent".into(), json!(under));
                update_item(engine, id, c).await?;
            }
        }
        // Comments and subtasks another tab added to the originals since follow with a sync, noted
        // before the originals go.
        engine.look_at_moves(&ids).await?;
        let mut here: Vec<String> = originals.into_iter().flatten().map(|r| r.id).collect();
        if let (true, Some(old), Some(copy)) =
            (is_routine(&self.copied), ids.first(), self.copies.first())
        {
            engine.look_at_moves(std::slice::from_ref(copy)).await?;
            here.push(habits::prefs_id(engine, old).await?);
        }
        engine.purge(&here, &copied, &self.copies).await?;
        // Without a server there's no sync to do it (nor files to copy first, which would wait
        // for one).
        if engine.spaces().await?.is_empty() {
            engine.rejoin_moved().await;
        }
        Ok(true)
    }
}

/// Whether a record is a task that is itself in the trash.
fn trashed_item(r: &LocalRecord) -> bool {
    r.payload
        .as_ref()
        .is_some_and(|p| type_of(p) == "item" && truthy(fields_of(p).get("deletedAt")))
}

/// Whether a list is in the trash, or in one that is.
async fn in_trash<St: StorageAdapter, T: Transport, Sh: Shell>(
    engine: &SyncEngine<St, T, Sh>,
    list: &str,
) -> Result<bool> {
    let mut seen: BTreeSet<String> = BTreeSet::new();
    let mut next = Some(list.to_owned());
    while let Some(id) = next.filter(|id| seen.insert(id.clone())) {
        let payload = engine.storage.get(&id).await?.and_then(|r| r.payload);
        let Some(p) = payload else {
            break;
        };
        if truthy(fields_of(&p).get("deletedAt")) {
            return Ok(true);
        }
        next = str_field(fields_of(&p), "parent").map(str::to_owned);
    }
    Ok(false)
}

/// Finishes the moves the app was closed in the middle of, once their copies were written: those
/// noted at this start, or after a pull those that waited for one (`waited`, by their copies).
/// Another tab may be in the middle of one: its own purge then finds nothing left to do, and it
/// can't take the move back any more. Returns those that wait for a pull, or failed: the next one
/// tries them again.
///
/// # Errors
/// The storage's.
pub(crate) async fn finish_cut_moves<St: StorageAdapter, T: Transport, Sh: Shell>(
    engine: &SyncEngine<St, T, Sh>,
    waited: Option<&[Vec<String>]>,
) -> Result<Vec<Vec<String>>> {
    let mut wait = Vec::new();
    for m in engine.queue::<CutMove>(meta::CUT_MOVES).await? {
        if waited.is_some_and(|w| !w.contains(&m.copies)) {
            continue;
        }
        // One that can't be finished now doesn't keep the others from it.
        let done = match m.finish(engine, waited.is_some()).await {
            Ok(true) => CutMove::forget(engine, &m.copies).await.map(|()| true),
            other => other,
        };
        if let Err(e) = &done {
            engine.shell.warn(&format!(
                "a move cut off before is still in both lists: {e}"
            ));
        }
        if !matches!(done, Ok(true)) {
            wait.push(m.copies);
        }
    }
    Ok(wait)
}

/// Has the noted moves start over with the records' seqs, as the server starts over
/// (`SyncEngine::restart`).
///
/// # Errors
/// The storage's.
pub(crate) async fn restart_cut_moves<St: StorageAdapter, T: Transport, Sh: Shell>(
    engine: &SyncEngine<St, T, Sh>,
) -> Result<()> {
    engine
        .update_queue::<CutMove>(meta::CUT_MOVES, |mut all| {
            for r in all.iter_mut().flat_map(|m| &mut m.copied) {
                r.seq = 0;
            }
            all
        })
        .await
}

/// Where a task is moved to.
struct Target<'a> {
    list_id: &'a str,
    /// The task it goes under there.
    under: Option<&'a str>,
    /// The list's user IDs, when the caller knows them.
    members: Option<&'a [String]>,
}

/// Entries of `values[field]` not deleted.
pub(super) fn live_entries(values: &Obj, field: &str) -> Obj {
    values
        .get(field)
        .and_then(Value::as_object)
        .into_iter()
        .flatten()
        .filter(|(_, e)| {
            !e.as_object()
                .is_some_and(|e| truthy(fields_of(e).get("deletedAt")))
        })
        .map(|(k, v)| (k.clone(), v.clone()))
        .collect()
}

/// `copyItem`: works out a task's copy and its comments', and copies their files on the server.
/// Nothing is written here yet ([`Copies::write`]). Returns the copy's ID.
async fn copy_item<St: StorageAdapter, T: Transport, Sh: Shell>(
    engine: &SyncEngine<St, T, Sh>,
    id: &str,
    to: &Target<'_>,
    copy: String,
    ids: &mut impl CopyIds,
    fit: &mut impl Moved,
    copies: &mut Copies,
) -> Result<String> {
    let list_id = to.list_id;
    let under = to.under.filter(|u| !u.is_empty());
    let record = engine.storage.get(id).await?;
    let Some((record, from)) = record.and_then(|r| {
        let p = r.payload.clone().filter(|p| type_of(p) == "item")?;
        Some((r, p))
    }) else {
        return Err(fail(format!("No item {id}")));
    };
    if record.space_id == list_id {
        if let Some(under) = under {
            copies.stay.push((id.to_owned(), under.to_owned()));
        }
        return Ok(id.to_owned());
    }
    let values = fields_of(&from).clone();
    let assigned = if truthy(values.get("assignee")) {
        let assignee = str_field(&values, "assignee").unwrap_or("");
        keeps_assignee(engine, list_id, assignee, to.members).await?
    } else {
        true
    };
    // Attachments are files in the old list's space: copied over on the server first. Removed
    // ones' files and names stay behind; a tombstone keeps them removed when another device's
    // edits reach the copy (`merge_into_moved`).
    let clock = engine.edit_clock();
    let mut next = |p: &str| clock(p);
    let with_removed = |values: &Obj, next: &mut dyn FnMut(&str) -> String| {
        let entries = values.get("attachments").and_then(Value::as_object);
        pruned("attachments", entries.unwrap_or(&Obj::new()), next)
    };
    let attachments = live_entries(&values, "attachments");
    let mut former: Vec<Value> = values
        .get("formerIds")
        .and_then(Value::as_array)
        .cloned()
        .unwrap_or_default();
    former.push(json!(id));
    let former: Vec<Value> = former.split_off(former.len().saturating_sub(MAX_FORMER_IDS));
    let mut changes = Obj::new();
    changes.insert(
        "attachments".into(),
        Value::Object(with_removed(&values, &mut next)),
    );
    // Sections belong to the old list, and so does a parent task.
    changes.insert("section".into(), Value::Null);
    changes.insert("parent".into(), under.map_or(Value::Null, |u| json!(u)));
    if !assigned {
        changes.insert("assignee".into(), Value::Null);
        changes.insert("assignedBy".into(), Value::Null);
    }
    // Links to it go on working.
    changes.insert("formerIds".into(), Value::Array(former));
    let mut payload = moved_payload(engine, &from, &changes)?;
    let put = stored_values(&fit.fit(id, &record, &changes));
    if !put.is_empty() {
        // As an edit right after the move: newer than what the move itself sets, so it counts as
        // set by the user where two copies are joined, and kept with its time at its default too,
        // so what others changed in the original doesn't bring the old value back.
        let put: Vec<_> = put.into_iter().map(|(k, v)| (k, Some(v))).collect();
        let next = engine.edit_clock();
        payload = set_fields(&payload, &put, &mut |p| next(p))?;
    }
    let key_id = key_id_for(engine, list_id).await?;
    // Its comments come along, as they were, with their files (under new comment IDs).
    let comment_records: Vec<LocalRecord> = comments_of(engine, &[id.to_owned()], None)
        .await?
        .into_iter()
        .filter(|c| c.payload.as_ref().is_some_and(|p| type_of(p) == "comment"))
        .collect();
    let mut moved = Vec::with_capacity(comment_records.len());
    for c in &comment_records {
        moved.push(ids.copy_id(&c.id, &copy).await?);
    }
    copy_files(engine, &record.space_id, list_id, &copy, attachments.keys()).await?;
    for (c, to) in comment_records.iter().zip(&moved) {
        let p = c.payload.clone().unwrap_or_default();
        let files = live_entries(fields_of(&p), "attachments");
        copy_files(engine, &record.space_id, list_id, to, files.keys()).await?;
    }
    let r = RecordRef {
        space_id: list_id.to_owned(),
        id: copy.clone(),
        key_id: key_id.clone(),
    };
    copies.records.insert(copy.clone(), (r, payload));
    if let Some(synced) = &record.synced {
        copies.synced.insert(copy.clone(), synced.clone());
    }
    copies.originals.push(id.to_owned());
    copies.copied.push(record);
    // As they were, with the times their values were written (like moveComment).
    for (c, to) in comment_records.into_iter().zip(moved) {
        let p = c.payload.clone().unwrap_or_default();
        let mut with = p.clone();
        let mut f = fields_of(&p).clone();
        if f.contains_key("attachments") {
            f.insert(
                "attachments".into(),
                Value::Object(with_removed(fields_of(&p), &mut next)),
            );
        }
        with.insert("fields".into(), Value::Object(f));
        let next = set_fields(&with, &[("item".to_owned(), Some(json!(copy)))], &mut next)?;
        let r = RecordRef {
            space_id: list_id.to_owned(),
            id: to.clone(),
            key_id: key_id.clone(),
        };
        copies.records.insert(to, (r, next));
        copies.originals.push(c.id.clone());
        copies.copied.push(c);
    }
    Ok(copy)
}

/// `keepsAssignee`: whether a task assigned to `user_id` stays assigned in list `list_id`.
async fn keeps_assignee<St: StorageAdapter, T: Transport, Sh: Shell>(
    engine: &SyncEngine<St, T, Sh>,
    list_id: &str,
    user_id: &str,
    members: Option<&[String]>,
) -> Result<bool> {
    // A list the server doesn't know yet (made here, not synced) isn't shared either.
    let count = engine
        .spaces()
        .await?
        .into_iter()
        .find(|s| s.id == list_id)
        .map_or(1, |s| s.members);
    if count < 2 {
        return Ok(false);
    }
    Ok(match members {
        Some(m) if !m.is_empty() => m.iter().any(|u| u == user_id),
        _ => true,
    })
}

/// `StoredTask`: a task from storage, with its fields.
#[derive(Debug, Clone)]
pub struct StoredTask {
    /// Its ID.
    pub id: String,
    /// Its list.
    pub list_id: String,
    /// Its record's parent.
    pub parent: Option<String>,
    /// In the trash.
    pub deleted: bool,
    /// Its fields.
    pub fields: Obj,
}

impl TreeTask for StoredTask {
    fn id(&self) -> &str {
        &self.id
    }
    fn list_id(&self) -> &str {
        &self.list_id
    }
    fn parent(&self) -> Option<&str> {
        self.parent.as_deref()
    }
    fn deleted(&self) -> bool {
        self.deleted
    }
}

/// `storedTask`: a task record's tree fields.
fn stored_task(r: &LocalRecord) -> Option<StoredTask> {
    let p = r.payload.as_ref().filter(|p| type_of(p) == "item")?;
    let f = fields_of(p);
    Some(StoredTask {
        id: r.id.clone(),
        list_id: r.space_id.clone(),
        parent: str_field(f, "parent").map(str::to_owned),
        deleted: truthy(f.get("deletedAt")),
        fields: f.clone(),
    })
}

/// What [`tree_of`] reads.
struct Tree {
    tasks: IndexMap<String, StoredTask>,
    /// Subtasks by parent, by ID.
    kids: IndexMap<String, Vec<String>>,
    task: Option<StoredTask>,
}

/// `subtasksOf` by ID.
fn kids_by_id(tasks: &IndexMap<String, StoredTask>) -> IndexMap<String, Vec<String>> {
    subtasks_of(tasks)
        .into_iter()
        .map(|(p, of)| (p, of.into_iter().map(|t| t.id.clone()).collect()))
        .collect()
}

/// `treeOf`: a task's part of its list as the tree the view shows: the task, the tasks above
/// it and everything below it, their subtasks by parent (not those in the trash). Read a level
/// at a time (`childrenOf`).
async fn tree_of<St: StorageAdapter, T: Transport, Sh: Shell>(
    engine: &SyncEngine<St, T, Sh>,
    id: &str,
) -> Result<Tree> {
    let mut tasks: IndexMap<String, StoredTask> = IndexMap::new();
    let record = engine.storage.get(id).await?;
    let Some(task) = record.as_ref().and_then(stored_task) else {
        return Ok(Tree {
            tasks,
            kids: IndexMap::new(),
            task: None,
        });
    };
    tasks.insert(id.to_owned(), task.clone());
    // Up: its parents, as far as they go (or loop back).
    let mut up = task.parent.clone().filter(|p| !p.is_empty());
    while let Some(at) = up.filter(|u| !tasks.contains_key(u)) {
        let Some(t) = engine
            .storage
            .get(&at)
            .await?
            .as_ref()
            .and_then(stored_task)
        else {
            break;
        };
        up = t.parent.clone().filter(|p| !p.is_empty());
        tasks.insert(t.id.clone(), t);
    }
    // Down: what names a task found so far as its parent, until nothing new turns up.
    let mut walked: IndexSet<String> = IndexSet::new();
    walked.insert(id.to_owned());
    let mut level = vec![id.to_owned()];
    while !level.is_empty() {
        let mut next = Vec::new();
        for r in engine.storage.children_of(&level).await? {
            let Some(t) = stored_task(&r) else { continue };
            if walked.contains(&t.id) {
                continue;
            }
            walked.insert(t.id.clone());
            next.push(t.id.clone());
            tasks.insert(t.id.clone(), t);
        }
        level = next;
    }
    let kids = kids_by_id(&tasks);
    Ok(Tree {
        tasks,
        kids,
        task: Some(task),
    })
}

/// `below`: a task's subtasks, theirs, and so on, depth first.
fn below(kids: &IndexMap<String, Vec<String>>, id: &str, out: &mut Vec<String>) {
    for k in kids.get(id).into_iter().flatten() {
        out.push(k.clone());
        below(kids, k, out);
    }
}

/// `descendantIds`: a task's subtasks, theirs, and so on (not those in the trash).
///
/// # Errors
/// Storage failures.
pub async fn descendant_ids<St: StorageAdapter, T: Transport, Sh: Shell>(
    engine: &SyncEngine<St, T, Sh>,
    id: &str,
) -> Result<Vec<String>> {
    let mut out = Vec::new();
    below(&tree_of(engine, id).await?.kids, id, &mut out);
    Ok(out)
}

/// `trashTree`: moves a task to the trash with its subtasks, in one write. Returns their IDs,
/// the task's first. `now` in ms.
///
/// # Errors
/// As [`update_items`].
pub async fn trash_tree<St: StorageAdapter, T: Transport, Sh: Shell>(
    engine: &SyncEngine<St, T, Sh>,
    id: &str,
    now: f64,
) -> Result<Vec<String>> {
    // Where it is now, before its subtasks are looked for: they moved with it.
    let id = id_here(engine, id).await?;
    let mut ids = vec![id.clone()];
    ids.extend(descendant_ids(engine, &id).await?);
    let deleted_at = iso_string(now)?;
    let updates = ids
        .iter()
        .map(|i| {
            let mut c = Obj::new();
            c.insert("deletedAt".into(), json!(deleted_at));
            (i.clone(), c)
        })
        .collect();
    update_items(engine, updates, true).await?;
    Ok(ids)
}

/// `moved` of [`move_tree`]: told each task's ID before and after.
pub trait Moved {
    /// What the copy of task `from` gets besides, in the same write as all the copies but as an
    /// edit after the move: `original` is copied, with `changes` made to it. Asked again when the move starts over, as the task
    /// went to another list meanwhile. Not asked for a task that is in the list already.
    fn fit(&mut self, _from: &str, _original: &LocalRecord, _changes: &Obj) -> Obj {
        Obj::new()
    }

    /// A task moved from `from` to `to`.
    #[expect(
        async_fn_in_trait,
        reason = "the kernel names no executor; the shell's futures stay local"
    )]
    async fn moved(&mut self, from: &str, to: &str) -> Result<()>;
}

/// No [`Moved`] callback.
pub struct NoMoved;

impl Moved for NoMoved {
    async fn moved(&mut self, _from: &str, _to: &str) -> Result<()> {
        Ok(())
    }
}

/// How often a user's move looks again for a task that goes while it's copied.
const MOVE_TRIES: u32 = 3;

/// Where a task a user moves to `list_id` is now, and the parent it goes under there: another
/// device may have moved either (an Undo puts a parent back first).
async fn moved_to<St: StorageAdapter, T: Transport, Sh: Shell>(
    engine: &SyncEngine<St, T, Sh>,
    id: &str,
    list_id: &str,
    parent: Option<&str>,
) -> Result<(String, Option<String>)> {
    let here = id_here(engine, id).await?;
    let mut parent = parent.map(str::to_owned);
    if let Some(under) = parent.as_ref().filter(|p| !p.is_empty())
        && let Some(there) = find_item(engine, under).await?
    {
        if there.id == here {
            // Two moves that were joined may have made both one task: never under itself.
            parent = None;
        } else if there.space_id == list_id {
            parent = Some(there.id);
        }
    }
    Ok((here, parent))
}

/// What a move is for.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum MoveFor {
    /// A move: the subtasks in the trash stay in the old list's.
    Move,
    /// [`restore_item`]: the task is out of the trash there, and all its subtasks come along, each
    /// in the trash or not as it was, as the old list is on its way out.
    Restore,
}

/// The copies of a task and its subtasks for a move to `list_id`, nothing written yet, and each
/// one's ID before and after, the task's own first. `Ok(Err(…))`: what failed as one of them went
/// meanwhile.
#[expect(clippy::too_many_arguments, reason = "`move_with`'s")]
async fn copy_tree<St: StorageAdapter, T: Transport, Sh: Shell>(
    engine: &SyncEngine<St, T, Sh>,
    id: &str,
    list_id: &str,
    parent: Option<String>,
    members: Option<&[String]>,
    ids: &mut impl CopyIds,
    moved: &mut impl Moved,
    what: MoveFor,
) -> Result<Result<(Copies, Vec<(String, String)>)>> {
    let mut tree = tree_of(engine, id).await?;
    if what == MoveFor::Restore {
        for t in tree.tasks.values_mut() {
            t.deleted = false;
        }
        tree.kids = kids_by_id(&tree.tasks);
    }
    let kids = tree.kids;
    let mut copies = Copies {
        noted: noted(ids),
        ..Copies::default()
    };
    let mut pairs: Vec<(String, String)> = Vec::new();
    // `move`, depth first as TS recurses: a task, then each of its subtasks with theirs.
    let mut stack: Vec<(String, Option<String>)> = vec![(id.to_owned(), parent)];
    while let Some((from, under)) = stack.pop() {
        let copy = ids
            .copy_id(&from, under.as_deref().unwrap_or(list_id))
            .await?;
        let to = Target {
            list_id,
            under: under.as_deref(),
            members,
        };
        let copy = match copy_item(engine, &from, &to, copy, ids, moved, &mut copies).await {
            Err(e) if engine.storage.get(&from).await?.is_none() => return Ok(Err(e)),
            copy => copy?,
        };
        for k in kids.get(&from).into_iter().flatten().rev() {
            stack.push((k.clone(), Some(copy.clone())));
        }
        pairs.push((from, copy));
    }
    if what == MoveFor::Restore
        && let Some((_, copy)) = pairs.first()
        && let Some((_, payload)) = copies.records.get_mut(copy)
    {
        // Kept as empty with its time, not left out: what others changed in the original then
        // doesn't bring the old one back (`merge_into_moved`).
        let next = engine.edit_clock();
        let out = [("deletedAt".to_owned(), Some(Value::Null))];
        *payload = set_fields(payload, &out, &mut |p| next(p))?;
        copies.restored = Some(copy.clone());
    }
    Ok(Ok((copies, pairs)))
}

/// `moveTree`: moves a task with its subtasks to another list (under `parent` there, or at
/// the top). The copies are written in one go once all are worked out and their files copied, then
/// `moved` is told of each and the old records are purged; if the write or `moved` fails, the
/// copies are purged instead. Returns the task's new ID.
///
/// A task another device has just moved is moved on from where it is now, and `moved` is told of it
/// there; `parent` is found the same way. Not with derived IDs ([`CopyIds::RANDOM`]): that's a sync
/// making a move another device may have made already.
///
/// # Errors
/// As [`move_item`]; what `moved` or `ids` fail with.
pub async fn move_tree<St: StorageAdapter, T: Transport, Sh: Shell>(
    engine: &SyncEngine<St, T, Sh>,
    id: &str,
    list_id: &str,
    parent: Option<&str>,
    moved: &mut impl Moved,
    members: Option<&[String]>,
    ids: &mut impl CopyIds,
) -> Result<String> {
    let what = MoveFor::Move;
    move_with(engine, id, list_id, parent, moved, members, ids, what)
        .await?
        .ok_or_else(|| fail(format!("No item {id}")))
}

/// [`move_tree`], or a restore's move. `None`, with nothing moved: the restore's task isn't in the
/// trash of a deleted list any more, as a sync brought.
#[expect(clippy::too_many_arguments, reason = "`move_tree`'s and one more")]
async fn move_with<St: StorageAdapter, T: Transport, Sh: Shell>(
    engine: &SyncEngine<St, T, Sh>,
    id: &str,
    list_id: &str,
    parent: Option<&str>,
    moved: &mut impl Moved,
    members: Option<&[String]>,
    ids: &mut impl CopyIds,
    what: MoveFor,
) -> Result<Option<String>> {
    let mut tries = if noted(ids) { MOVE_TRIES } else { 1 };
    let (mut copies, pairs) = loop {
        let (id, under) = if noted(ids) {
            moved_to(engine, id, list_id, parent).await?
        } else {
            (id.to_owned(), parent.map(str::to_owned))
        };
        tries -= 1;
        match copy_tree(engine, &id, list_id, under, members, ids, moved, what).await? {
            Ok(copied) => break copied,
            // Another device's move of it came with a sync since it was found: on to where it is.
            Err(_) if tries > 0 => {}
            Err(e) => return Err(e),
        }
    };
    // Copying files may have taken a while: a sync may have dropped the list meanwhile.
    key_id_for(engine, list_id).await?;
    list_there(engine, list_id).await?;
    let original = pairs.first().map(|(from, _)| from.as_str());
    let restores = original.filter(|_| what == MoveFor::Restore);
    if let Some(id) = restores
        && !in_a_deleted_list(engine, id).await?
    {
        return Ok(None);
    }
    copies.write(engine).await?;
    if let Err(e) = list_there(engine, list_id).await {
        copies.undo(engine).await?;
        return Err(e);
    }
    // One gone by now (deleted for good, or moved) leaves its copy, as any move's.
    if let Some(id) = restores
        && engine.storage.get(id).await?.is_some()
        && !in_a_deleted_list(engine, id).await?
    {
        copies.undo(engine).await?;
        return Ok(None);
    }
    for (from, to) in &pairs {
        if let Err(e) = moved.moved(from, to).await {
            copies.undo(engine).await?;
            return Err(e);
        }
    }
    copies.finish(engine).await?;
    Ok(pairs.into_iter().next().map(|(_, copy)| copy))
}

/// Whether a task is in the trash itself, and its list too.
async fn in_a_deleted_list<St: StorageAdapter, T: Transport, Sh: Shell>(
    engine: &SyncEngine<St, T, Sh>,
    id: &str,
) -> Result<bool> {
    let Some(task) = engine.storage.get(id).await?.filter(trashed_item) else {
        return Ok(false);
    };
    let list = engine.storage.get(&task.space_id).await?;
    Ok(list
        .and_then(|l| l.payload)
        .is_some_and(|p| truthy(fields_of(&p).get("deletedAt"))))
}

/// What [`restore_item`] did.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Restored {
    /// The task's ID now.
    pub id: String,
    /// The user's Inbox, when it was moved there.
    pub inbox: Option<String>,
}

/// Takes a task out of the trash. One whose list is itself in the trash goes to the user's Inbox
/// ([`move_tree`]), as it would stay hidden with its list; the list stays where it is (Y4PC6e3H).
/// All its subtasks go along then, also those in the trash, which stay in it: left behind, they'd
/// go for good with the list. `moved` is told of each task moved. `None`: it isn't in the trash.
///
/// Its copy is out of the trash as it's written, so a restore cut off is there or not begun, and is
/// finished as any other move cut off ([`CutMove`]). Only a task that is itself in the trash goes:
/// one that's only hidden with its list comes back with that. A list or task that a sync brings
/// back while the files are copied is looked at again.
///
/// # Errors
/// Nothing is changed when its list is in the trash and the user only looks at it, or no Inbox is
/// known yet; as [`move_tree`] (its files offline, say) and [`update_item`].
pub async fn restore_item<St: StorageAdapter, T: Transport, Sh: Shell>(
    engine: &SyncEngine<St, T, Sh>,
    id: &str,
    moved: &mut impl Moved,
) -> Result<Option<Restored>> {
    for _ in 0..MOVE_TRIES {
        let here = id_here(engine, id).await?;
        let Some(record) = engine.storage.get(&here).await?.filter(trashed_item) else {
            return Ok(None);
        };
        if !in_a_deleted_list(engine, &here).await? {
            let mut out = Obj::new();
            out.insert("deletedAt".into(), Value::Null);
            update_item(engine, &here, out).await?;
            let inbox = None;
            return Ok(Some(Restored { id: here, inbox }));
        }
        let inbox = inbox_to_restore_to(engine, &record.space_id).await?;
        let mut ids = RandomIds(&engine.shell);
        let what = MoveFor::Restore;
        let copy = move_with(engine, &here, &inbox, None, moved, None, &mut ids, what).await?;
        if let Some(id) = copy {
            let inbox = Some(inbox);
            return Ok(Some(Restored { id, inbox }));
        }
    }
    Err(fail(format!("Item {id} keeps changing")))
}

/// The Inbox a task of the trashed list `from` is restored to.
async fn inbox_to_restore_to<St: StorageAdapter, T: Transport, Sh: Shell>(
    engine: &SyncEngine<St, T, Sh>,
    from: &str,
) -> Result<String> {
    // Moving it takes it out of its list, which the server refuses from a viewer: their copy would
    // be a second one.
    let spaces = engine.spaces().await?;
    if spaces
        .iter()
        .any(|s| s.id == from && s.role == SpaceRole::Viewer)
    {
        return Err(fail(format!("List {from} is view-only")));
    }
    // (The owners after the records, as `inbox_id_of` wants them.)
    let lists = engine.storage.list_records().await?;
    let owners = engine.list_owners().await?;
    match inbox_of(&lists, &owners) {
        Some(inbox) if inbox != from && !in_trash(engine, &inbox).await? => Ok(inbox),
        _ => Err(fail("No Inbox to restore to".to_owned())),
    }
}

/// `evening.ts` `eveningCleared`: moving a task to another day (or taking its date away) ends
/// "This Evening". `task`: its `evening` and `start`.
fn evening_cleared(evening: bool, start: Option<&Value>, changes: &Obj) -> Option<Value> {
    if !evening || changes.contains_key("evening") || !changes.contains_key("start") {
        return None;
    }
    let date = |v: Option<&Value>| {
        v.and_then(Value::as_object)
            .and_then(|s| s.get("date"))
            .cloned()
    };
    (date(changes.get("start")) != date(start)).then_some(Value::Bool(false))
}

/// `itemChanges`: what a change to a task also changes: put into a section, a completed task is
/// open again; moved to another day, it's no longer "This Evening". `task`: its `completedAt`,
/// `evening` and `start`.
#[must_use]
pub fn item_changes(task: &Obj, changes: &Obj) -> Obj {
    let mut out = changes.clone();
    if changes.contains_key("section")
        && truthy(task.get("completedAt"))
        && !changes.contains_key("completedAt")
    {
        out.insert("completedAt".into(), Value::Null);
    }
    if let Some(v) = evening_cleared(truthy(task.get("evening")), task.get("start"), &out) {
        out.insert("evening".into(), v);
    }
    out
}

/// `changeItem`: changes a task, with what that also changes ([`item_changes`]).
///
/// # Errors
/// `No item …`; as [`update_item`].
pub async fn change_item<St: StorageAdapter, T: Transport, Sh: Shell>(
    engine: &SyncEngine<St, T, Sh>,
    id: &str,
    changes: &Obj,
) -> Result<()> {
    let mut looks = 0;
    loop {
        let done = change_item_once(engine, id, changes).await;
        if !went(&done, &mut looks) {
            return done;
        }
    }
}

/// [`change_item`], failing with [`EngineError::Went`] when the task went before the write: what
/// its change also sets is worked out again for where it is then (a section it no longer gets
/// opens no done task).
async fn change_item_once<St: StorageAdapter, T: Transport, Sh: Shell>(
    engine: &SyncEngine<St, T, Sh>,
    id: &str,
    changes: &Obj,
) -> Result<()> {
    let record = item_here(engine, id).await?;
    let changes = changes_here(id, &record.id, changes);
    let p = record.payload.unwrap_or_default();
    let f = fields_of(&p);
    let mut task = Obj::new();
    task.insert(
        "completedAt".into(),
        f.get("completedAt").cloned().unwrap_or(Value::Null),
    );
    task.insert(
        "evening".into(),
        f.get("evening").cloned().unwrap_or(Value::Bool(false)),
    );
    task.insert(
        "start".into(),
        f.get("start").cloned().unwrap_or(Value::Null),
    );
    let updates = vec![(record.id, item_changes(&task, &changes))];
    let updates = with_subtasks_along(engine, updates)
        .await?
        .into_iter()
        .map(|(id, changes)| (id, stored_values(&changes)))
        .collect();
    update_many_once(engine, "item", updates).await
}

/// `copiedFields`: what a copy of a task takes along: what it says and when, not its life so
/// far. Removed checklist lines stay behind.
#[must_use]
pub fn copied_fields(f: &Obj) -> Obj {
    const LEFT: [&str; 13] = [
        "completedAt",
        "completedBy",
        "cancelled",
        "createdBy",
        "assignedBy",
        "deletedAt",
        "attachments",
        "formerIds",
        "broughtAt",
        "snoozedUntil",
        "pinnedAt",
        "occurrence",
        "due",
    ];
    let mut out: Obj = f
        .iter()
        .filter(|(k, _)| !LEFT.contains(&k.as_str()))
        .map(|(k, v)| (k.clone(), v.clone()))
        .collect();
    if f.get("checklist").is_some_and(|c| truthy(Some(c))) {
        out.insert(
            "checklist".into(),
            Value::Object(live_entries(f, "checklist")),
        );
    }
    out
}

/// `copyFileAnew`: copies file `file_id` of list `space` under a new ID for item `item` there;
/// a server from before new IDs (404) gets it under the same ID.
async fn copy_file_anew<St: StorageAdapter, T: Transport, Sh: Shell>(
    engine: &SyncEngine<St, T, Sh>,
    space: &str,
    file_id: &str,
    item: &str,
) -> Result<String> {
    let id = new_id(&mut ShellRandom(&engine.shell));
    let from = FileRef {
        space: space.to_owned(),
        id: file_id.to_owned(),
    };
    match engine.files()?.copy(&from, space, item, Some(&id)).await {
        Ok(()) => Ok(id),
        Err(TransportError::Http { status: 404, .. }) => {
            engine.files()?.copy(&from, space, item, None).await?;
            Ok(file_id.to_owned())
        }
        Err(e) => Err(e.into()),
    }
}

/// What [`duplicate_item`] made.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Duplicated {
    /// The task's copy.
    pub id: String,
    /// Every task made: the copy, then its subtasks' copies. What its Undo takes back.
    pub ids: Vec<String>,
    /// Whether files couldn't be copied.
    pub files_left: bool,
}

/// `duplicateItem`: duplicates a task with its subtasks, right below it (in its section, under
/// its parent). The copies are open, without comments; files come along when they can be
/// copied. `next_top`: the order of the next top-level task as the caller sees it (`Some(None)`:
/// none), which saves reading the list. The copies are one write: all of them, or none.
///
/// # Errors
/// `No item …`; the engine's; an order key that isn't one.
pub async fn duplicate_item<St: StorageAdapter, T: Transport, Sh: Shell>(
    engine: &SyncEngine<St, T, Sh>,
    id: &str,
    next_top: Option<Option<String>>,
) -> Result<Duplicated> {
    // Moved meanwhile: where it is now, whose next task the caller can't know.
    let here = id_here(engine, id).await?;
    let next_top = next_top.filter(|_| here == id);
    let id = here.as_str();
    let Tree { tasks, kids, task } = tree_of(engine, id).await?;
    let record = engine.storage.get(id).await?;
    let (Some(record), Some(task)) = (
        record.filter(|r| r.payload.as_ref().is_some_and(|p| type_of(p) == "item")),
        task,
    ) else {
        return Err(fail(format!("No item {id}")));
    };
    let f = record
        .payload
        .as_ref()
        .map(fields_of)
        .cloned()
        .unwrap_or_default();
    let order = str_field(&f, "order").unwrap_or("").to_owned();
    // Where it shows: the copy goes there, before the next task after it.
    let parent = shown_parent(&task, &|i: &str| tasks.get(i));
    let next = match (&parent, &next_top) {
        (None, Some(n)) if n.as_deref().is_none_or(|n| cmp_utf16(n, &order).is_gt()) => n.clone(),
        _ => {
            let mut around: IndexMap<String, StoredTask> = IndexMap::new();
            if let Some(p) = &parent {
                // Its parent's subtasks: what's above them is here already.
                around.clone_from(&tasks);
                for r in engine.storage.children_of(std::slice::from_ref(p)).await? {
                    if let Some(t) = stored_task(&r) {
                        around.insert(t.id.clone(), t);
                    }
                }
            } else {
                for r in engine.storage.by_space(&record.space_id).await? {
                    if let Some(t) = stored_task(&r) {
                        around.insert(t.id.clone(), t);
                    }
                }
            }
            let mut siblings: Vec<String> = around
                .values()
                .filter(|t| {
                    !t.deleted
                        && shown_parent(*t, &|i: &str| around.get(i)) == parent
                        && cmp_utf16(str_field(&t.fields, "order").unwrap_or(""), &order).is_gt()
                })
                .map(|t| str_field(&t.fields, "order").unwrap_or("").to_owned())
                .collect();
            siblings.sort_by(|a, b| cmp_utf16(a, b));
            siblings.into_iter().next()
        }
    };
    let mut files_left = false;
    let mut extra = Obj::new();
    let between = order_between(Some(&order), next.as_deref()).map_err(|e| fail(e.to_string()))?;
    extra.insert("order".into(), json!(between));
    extra.insert("parent".into(), opt(parent.as_deref()));
    let mut made: IndexMap<String, Obj> = IndexMap::new();
    let copy = copy_one(engine, &record.space_id, &f, &extra, &mut files_left).await?;
    let id_of_copy = copy.0.clone();
    made.insert(copy.0, copy.1);
    // Its subtasks, theirs and so on, depth first.
    let mut stack: Vec<(String, String)> = kids
        .get(id)
        .into_iter()
        .flatten()
        .rev()
        .map(|k| (k.clone(), id_of_copy.clone()))
        .collect();
    while let Some((kid, to)) = stack.pop() {
        let Some(p) = engine
            .storage
            .get(&kid)
            .await?
            .and_then(|r| r.payload)
            .filter(|p| type_of(p) == "item")
        else {
            continue;
        };
        let mut extra = Obj::new();
        extra.insert("parent".into(), json!(to));
        let (k, values) = copy_one(
            engine,
            &record.space_id,
            fields_of(&p),
            &extra,
            &mut files_left,
        )
        .await?;
        for g in kids.get(&kid).into_iter().flatten().rev() {
            stack.push((g.clone(), k.clone()));
        }
        made.insert(k, values);
    }
    let key_id = key_id_for(engine, &record.space_id).await?;
    let refs: Vec<RecordRef> = made
        .keys()
        .map(|id| RecordRef {
            space_id: record.space_id.clone(),
            id: id.clone(),
            key_id: key_id.clone(),
        })
        .collect();
    let (me, t) = (engine.personal_space(), engine.now());
    let write = |_: Option<&Obj>, r: &RecordRef| {
        let values = made.get(&r.id).ok_or_else(|| fail("no copy".to_owned()))?;
        Ok(item_payload(me, values, &t))
    };
    engine.write_many(&refs, write, true).await?;
    Ok(Duplicated {
        id: id_of_copy,
        ids: made.into_keys().collect(),
        files_left,
    })
}

/// `copyOne` of [`duplicate_item`]: a task's copy (its ID and values) with `extra`, its files
/// copied anew.
async fn copy_one<St: StorageAdapter, T: Transport, Sh: Shell>(
    engine: &SyncEngine<St, T, Sh>,
    space_id: &str,
    values: &Obj,
    extra: &Obj,
    files_left: &mut bool,
) -> Result<(String, Obj)> {
    let live = live_entries(values, "attachments");
    let copy = new_id(&mut ShellRandom(&engine.shell));
    // Each file copied under a new ID for the copy. One the server doesn't have is left out; any
    // other failure leaves the rest behind too, the ones copied so far stay in the copy.
    let mut attachments = Obj::new();
    for (file_id, a) in &live {
        match copy_file_anew(engine, space_id, file_id, &copy).await {
            Ok(new) => {
                attachments.insert(new, a.clone());
            }
            Err(e) => {
                *files_left = true;
                if !matches!(&e, EngineError::Transport(e) if not_there(e)) {
                    break;
                }
            }
        }
    }
    let mut out = copied_fields(values);
    for (k, v) in extra {
        out.insert(k.clone(), v.clone());
    }
    if !attachments.is_empty() {
        out.insert("attachments".into(), Value::Object(attachments));
    }
    Ok((copy, out))
}

#[cfg(test)]
mod tests {
    use serde_json::{Value, json};

    use super::{
        AlongTask, authored_by, copied_fields, item_changes, split_end, stored_values,
        subtasks_along,
    };
    use crate::merge::Obj;

    fn obj(v: Value) -> Obj {
        match v {
            Value::Object(o) => o,
            _ => Obj::new(),
        }
    }

    #[test]
    fn a_tag_given_twice_is_stored_once() {
        let given = obj(json!({ "tags": ["home", "a/b", "HOME"], "title": "x" }));
        assert_eq!(
            Value::Object(stored_values(&given)),
            json!({ "tags": ["home", "a/b"], "title": "x" })
        );
    }

    #[test]
    fn split_end_stores_the_end_apart() {
        let out = split_end(&obj(
            json!({ "repeat": { "every": 1, "unit": "day", "until": "2024-01-01" } }),
        ));
        assert_eq!(
            Value::Object(out),
            json!({ "repeat": { "every": 1, "unit": "day" }, "repeatEnd": { "until": "2024-01-01" } })
        );
        let out = split_end(&obj(json!({ "repeat": null, "repeatEnd": { "left": 1 } })));
        assert_eq!(
            Value::Object(out),
            json!({ "repeat": null, "repeatEnd": { "left": 1 } })
        );
        assert_eq!(
            split_end(&obj(json!({ "title": "x" }))),
            obj(json!({ "title": "x" }))
        );
    }

    #[test]
    fn authored_by_fills_what_the_values_leave_out() {
        let out = authored_by("me", &obj(json!({ "assignee": null, "completedAt": "x" })));
        assert_eq!(
            Value::Object(out),
            json!({ "assignee": null, "completedAt": "x", "createdBy": "me", "assignedBy": null, "completedBy": "me" })
        );
    }

    #[test]
    fn subtasks_go_along_from_the_section_they_share() {
        let t = |id: &str, section: Option<&str>, done: bool| AlongTask {
            id: id.into(),
            section: section.map(str::to_owned),
            completed_at: done.then(|| "x".to_owned()),
        };
        let updates = vec![("a".to_owned(), obj(json!({ "section": "s2" })))];
        let out = subtasks_along(
            updates,
            &|id| (id == "a").then(|| t("a", Some("s1"), false)),
            &|id| match id {
                "a" => vec![
                    t("b", Some("s1"), false),
                    t("c", None, false),
                    t("d", None, true),
                ],
                "b" => vec![t("e", Some("s1"), false)],
                _ => vec![],
            },
        );
        let ids: Vec<&str> = out.iter().map(|(id, _)| id.as_str()).collect();
        assert_eq!(ids, ["a", "b", "e", "d"]);
    }

    #[test]
    fn item_changes_reopens_and_ends_the_evening() {
        let task =
            obj(json!({ "completedAt": "x", "evening": true, "start": { "date": "2024-01-01" } }));
        let out = item_changes(
            &task,
            &obj(json!({ "section": "s", "start": { "date": "2024-01-02" } })),
        );
        assert_eq!(
            Value::Object(out),
            json!({ "section": "s", "start": { "date": "2024-01-02" }, "completedAt": null, "evening": false })
        );
    }

    #[test]
    fn editing_a_task_neither_reopens_it_nor_ends_the_evening() {
        let task =
            obj(json!({ "completedAt": "x", "evening": true, "start": { "date": "2024-01-01" } }));
        for changes in [
            // Another name for a completed task
            json!({ "title": "y" }),
            // "Tomorrow evening", picked in one go
            json!({ "start": { "date": "2024-01-02" }, "evening": true }),
        ] {
            let changes = obj(changes);
            assert_eq!(item_changes(&task, &changes), changes);
        }
    }

    #[test]
    fn a_copy_leaves_its_life_behind() {
        let f = obj(json!({
            "title": "t", "completedAt": "x", "formerIds": ["a"],
            "checklist": { "l1": { "t": "a", "fields": { "deletedAt": "x" } }, "l2": { "t": "a", "fields": {} } }
        }));
        assert_eq!(
            Value::Object(copied_fields(&f)),
            json!({ "title": "t", "checklist": { "l2": { "t": "a", "fields": {} } } })
        );
    }
}
