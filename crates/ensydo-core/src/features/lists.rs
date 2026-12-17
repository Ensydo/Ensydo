//! Making and changing lists (YAFjltcK): the web's `workspace/list-actions.svelte.ts`
//! `ListActions.newList` (a plain list or a board, at the end, no template or area), `saveList`
//! for one that exists (its name, icon and colour), `ListDescription.svelte`'s field under the
//! list's title (`data.updateList(id, { description })`) and under a saved filter's
//! (`describeFilter`, through the kernel's `update_fields` as `updateFilter`), `#archive` (a list, not an area) and
//! `#trash`, through the kernel's `create_list`, `update_list` and `delete_list`; `duplicateList`
//! through the kernel's `duplicate_list` (the copy is `made`); and a section's
//! ⋯ (`renamingSection`, `moveSection`, `removeSection`) through `update_section` and
//! `delete_section` (wACw0oRv), and a new one beside another or at the end (`addSection`,
//! ZqLVYZTM) through `create_section`.
//!
//! Each runs as a task on the engine and ends in one [`SyncOp::Done`] for [`Call::Lists`] with the
//! records it wrote (the screens read those again) and, for [`Event::Create`], the new list's id
//! (the shell opens it), then a push soon when it wrote any.
//!
//! Undo, as the web's toasts after `#archive` and `#trash` do it: an Archive (or taking one out)
//! a Delete and a Duplicate end with an [`Undoable`], the toast the shell shows and the number its
//! Undo sends back ([`Event::Undo`]). The core keeps the field as it was (`archivedAt`;
//! `deletedAt` cleared for a Delete; the copy to trash for a Duplicate), the last [`KEPT`].

use std::cell::{Cell, RefCell};
use std::rc::Rc;

use ensydo_kernel::js::{cmp_text, truthy};
use ensydo_kernel::merge::Obj;
use ensydo_kernel::order::order_between;
use ensydo_kernel::repo::lists::{
    create_list, create_section, delete_list, delete_section, update_list, update_section,
};
use ensydo_kernel::repo::templates::duplicate_list;
use ensydo_kernel::repo::write::update_fields;
use ensydo_kernel::sync::storage::StorageAdapter as _;
use serde::{Deserialize, Serialize};
use serde_json::Value;

use crate::boundary::{Effect, SyncOp};
use crate::feature::Effects;
use crate::features::sync::{self, Call, Engine};

/// What the shell asks of this feature.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(
    tag = "event",
    rename_all = "camelCase",
    rename_all_fields = "camelCase"
)]
pub enum Event {
    /// New list: a list after the user's others (not the Inbox), with this name, icon and
    /// colour; a board's layout in its record (`newList`'s `preset === 'board'`).
    Create {
        /// The time (ms).
        now: i64,
        /// Its name; empty for none (the app shows "Untitled").
        name: String,
        /// Its icon as stored (`lucide:house`, `emoji:🏡`); none for the default.
        #[serde(default)]
        icon: Option<String>,
        /// Its colour's name (`red`); none for none.
        #[serde(default)]
        color: Option<String>,
        /// It shows as a board.
        #[serde(default)]
        board: bool,
        /// Made for one routine (`ListFields.forRoutine`): a routine's Share made it, so it's
        /// never shown as a list (`createList(…, { forRoutine: true })`); no looks are written.
        #[serde(default, skip_serializing_if = "std::ops::Not::not")]
        for_routine: bool,
    },
    /// Edit list's Save (`saveList` for a list that exists): what's given of its name, icon and
    /// colour (the web's dialog saves all three); and the description field under the list's
    /// title (`ListDescription.svelte`), which saves its description alone.
    Edit {
        /// The time (ms).
        now: i64,
        /// The list.
        id: String,
        /// Its new name; none keeps it.
        #[serde(default)]
        name: Option<String>,
        /// Its icon as stored, `null` for the default; missing keeps it.
        #[serde(
            default,
            deserialize_with = "given",
            skip_serializing_if = "Option::is_none"
        )]
        icon: Option<Option<String>>,
        /// Its colour, `null` for none; missing keeps it.
        #[serde(
            default,
            deserialize_with = "given",
            skip_serializing_if = "Option::is_none"
        )]
        color: Option<Option<String>>,
        /// Its description as markdown, `null` for none; missing keeps it. The web's field saves
        /// what it holds, an emptied one as `""`.
        #[serde(
            default,
            deserialize_with = "given",
            skip_serializing_if = "Option::is_none"
        )]
        description: Option<Option<String>>,
    },
    /// A saved filter's description, from the field under its title (`ListActions.describeFilter`:
    /// `updateFilter(engine, id, { description })`), as markdown; the web's field saves an
    /// emptied one as `""`.
    DescribeFilter {
        /// The time (ms).
        now: i64,
        /// The saved filter.
        id: String,
        /// Its description.
        description: String,
    },
    /// Archive (`archived`) or take it out of the archive (`archiveList` on a list, not an area).
    Archive {
        /// The time (ms).
        now: i64,
        /// The list.
        id: String,
        /// To the archive, or out of it.
        archived: bool,
    },
    /// Delete: the list with its tasks to the trash (`deleteList`).
    Trash {
        /// The time (ms).
        now: i64,
        /// The list.
        id: String,
    },
    /// Duplicate (`duplicateList`): a copy of the list right below it among its area's lists (the
    /// Inbox's at the end), with its look, sections and open tasks; its `Done` names the copy as
    /// `made` (the shell opens it) and ends with an [`Undoable`] whose Undo trashes the copy.
    Duplicate {
        /// The time (ms).
        now: i64,
        /// The list.
        id: String,
        /// The copy's name, worded by the shell (`list_copy_name` over the list's name, the
        /// Inbox's or "Untitled").
        name: String,
    },
    /// Restore from the trash (`updateList(…, { deletedAt: null })`, the Delete's Undo and the
    /// trash's Restore).
    Restore {
        /// The time (ms).
        now: i64,
        /// The list.
        id: String,
    },
    /// Undo: puts back what the Archive or Delete numbered `undo` ([`Undoable::undo`]) changed.
    /// One undone already, or dropped (more than [`KEPT`] since), does nothing.
    Undo {
        /// The time (ms).
        now: i64,
        /// The action's number.
        undo: u64,
    },
    /// A section's Rename (`updateSection(…, { name })` from its heading's ⋯), trimmed; an
    /// empty one, or the name it has, changes nothing.
    RenameSection {
        /// The time (ms).
        now: i64,
        /// The section.
        id: String,
        /// Its new name.
        name: String,
    },
    /// A section's Move up (`up`) or down (`moveSection`): it goes between the next two
    /// sections that way among its list's; the first can't go up, the last down.
    MoveSection {
        /// The time (ms).
        now: i64,
        /// The section.
        id: String,
        /// Up (left on a board), else down.
        up: bool,
    },
    /// A new section, its name to type (`addSection`): beside section `beside`, before it
    /// (`dir` -1: a board column's ⋯ Add column left) or after it (right), else at the list's
    /// end; any list but the Inbox and an area (`canAddSection`), which write nothing. Its
    /// `Done` names it as `added`, which the shell opens for renaming.
    AddSection {
        /// The time (ms).
        now: i64,
        /// The list.
        list: String,
        /// Its name, the shell's default (the web's `add_section`).
        name: String,
        /// The section it goes beside; none (or one not among the list's live sections): at the
        /// end.
        #[serde(default)]
        beside: Option<String>,
        /// Before `beside` (left on a board), else after it.
        #[serde(default)]
        before: bool,
    },
    /// A section's Delete (`removeSection`): to the trash; its tasks stay in the list.
    DeleteSection {
        /// The time (ms).
        now: i64,
        /// The section.
        id: String,
    },
}

/// How many Undos are kept.
const KEPT: usize = 20;

/// What an Archive, Delete or Duplicate ends with ([`Call::Lists`]): the toast, and the number its Undo
/// sends back.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Undoable {
    /// Sent back as [`Event::Undo`].
    pub undo: u64,
    /// What the toast says.
    pub toast: Toast,
}

/// What a toast says; the shell has the words (the web's messages named on each).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(
    tag = "kind",
    rename_all = "camelCase",
    rename_all_fields = "camelCase"
)]
pub enum Toast {
    /// `toast_list_archived`, taken out: `toast_list_unarchived`.
    ListArchived {
        /// The list's name; empty: the shell's "Untitled".
        name: String,
        /// To the archive, or out of it.
        archived: bool,
    },
    /// `toast_list_trashed`.
    ListTrashed {
        /// The list's name; empty: the shell's "Untitled".
        name: String,
    },
    /// `toast_section_deleted`.
    SectionDeleted,
    /// `toast_list_duplicated` {count}, with what stayed in the original
    /// (`list_duplicated_left`): its done tasks, comments, files, assignees.
    ListDuplicated {
        /// The original: its Undo shows it again (`nav.show(l.id)`).
        of: String,
        /// Open tasks copied.
        count: u64,
        /// What the original has that stayed there, in the web's order.
        left: Vec<Left>,
    },
}

/// What a Duplicate leaves in the original (`duplicateList`'s `left`).
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum Left {
    /// Done tasks (`list_left_done`).
    Done,
    /// Comments (`list_left_comments`).
    Comments,
    /// Files (`list_left_files`).
    Files,
    /// Assignees (`list_left_assignees`).
    Assignees,
}

/// What an Undo writes back to.
#[derive(Debug, Clone)]
enum Target {
    /// A list (`updateList`).
    List(String),
    /// A section (`updateSection`).
    Section(String),
    /// A list a Duplicate made: its Undo trashes it (`deleteList`).
    Copy(String),
}

/// The Undos: each list with the field to write back, the newest last.
#[derive(Debug, Default)]
pub struct Lists {
    undos: Rc<RefCell<Vec<(u64, Target, Obj)>>>,
    /// The last Undo's number.
    last: Rc<Cell<u64>>,
}

impl Event {
    fn now(&self) -> i64 {
        match self {
            Self::Create { now, .. }
            | Self::Edit { now, .. }
            | Self::DescribeFilter { now, .. }
            | Self::Archive { now, .. }
            | Self::Trash { now, .. }
            | Self::Duplicate { now, .. }
            | Self::Restore { now, .. }
            | Self::RenameSection { now, .. }
            | Self::MoveSection { now, .. }
            | Self::AddSection { now, .. }
            | Self::DeleteSection { now, .. }
            | Self::Undo { now, .. } => *now,
        }
    }
}

/// Handles an [`Event`]: starts it on the engine.
pub fn update(
    lists: &Lists,
    screens: &crate::screens::Screens,
    host: &mut sync::Host,
    event: Event,
    fx: &mut Effects<'_>,
) {
    let now = event.now();
    // A copy's place and the day its dates are seen from (`list_content`), as the screens see
    // them.
    let copy = match &event {
        Event::Duplicate { id, .. } => {
            Some(copy_order(screens.view(), id).map(|o| (o, screens.cx_at(now).today.clone())))
        }
        _ => None,
    };
    let undid = match &event {
        Event::Undo { undo, .. } => Some(*undo),
        _ => None,
    };
    // An Undo takes its entry off the stack: it runs once.
    let back = match &event {
        Event::Undo { undo, .. } => {
            let mut undos = lists.undos.borrow_mut();
            let at = undos.iter().position(|(n, ..)| n == undo);
            Some(at.map(|i| undos.remove(i)))
        }
        _ => None,
    };
    let (undos, last) = (Rc::clone(&lists.undos), Rc::clone(&lists.last));
    host.run_task(now, fx, move |engine| async move {
        let mut made = None;
        let mut added = None;
        let mut wrote = Vec::new();
        // An Undo that fails goes back on the stack under its number: a second tap tries again.
        let again = |entry: (u64, Target, Obj)| {
            let mut undos = undos.borrow_mut();
            let at = undos.partition_point(|(n, ..)| *n < entry.0);
            undos.insert(at, entry);
        };
        let done = match (engine, back) {
            (None, Some(Some(entry))) => {
                again(entry);
                Err("the engine isn't open".to_owned())
            }
            (None, _) => Err("the engine isn't open".to_owned()),
            (Some(_), Some(None)) => Ok(None),
            (Some(engine), Some(Some((n, to, was)))) => {
                let undone = match &to {
                    Target::List(id) => update_list(&engine, id, was.clone()).await,
                    Target::Section(id) => update_section(&engine, id, was.clone()).await,
                    #[expect(clippy::cast_precision_loss, reason = "ms of a date, far below 2^53")]
                    Target::Copy(id) => delete_list(&engine, id, now as f64).await,
                }
                .map_err(|e| e.to_string());
                match (undone.is_ok(), to) {
                    (true, Target::List(id) | Target::Section(id) | Target::Copy(id)) => {
                        wrote.push(id);
                    }
                    (false, to) => again((n, to, was)),
                }
                undone.map(|()| None)
            }
            (Some(engine), None) => {
                let made = Made {
                    list: &mut made,
                    section: &mut added,
                };
                run(&engine, event, copy, made, &mut wrote).await
            }
        };
        let (undo, error) = match done {
            Ok(Some((id, was, toast))) => {
                let n = last.get() + 1;
                last.set(n);
                let mut undos = undos.borrow_mut();
                undos.push((n, id, was));
                let over = undos.len().saturating_sub(KEPT);
                undos.drain(..over);
                (Some(Undoable { undo: n, toast }), None)
            }
            Ok(None) => (None, None),
            Err(e) => (None, Some(e)),
        };
        let pushes = !wrote.is_empty();
        let mut out = vec![Effect::Sync(SyncOp::Done {
            call: Call::Lists {
                made,
                added,
                ids: wrote,
                undo,
                undid,
            },
            error,
        })];
        if pushes {
            out.push(Effect::Sync(SyncOp::PushSoon));
        }
        out
    });
}

/// A field that's there, `null` too: `Some(None)` for `null`, apart from a missing one (`None`).
fn given<'de, D: serde::Deserializer<'de>>(d: D) -> Result<Option<Option<String>>, D::Error> {
    Option::<String>::deserialize(d).map(Some)
}

/// `value` as a JSON string, `null` for none.
fn or_null(value: Option<String>) -> Value {
    value.map_or(Value::Null, Value::String)
}

/// What a task made: a new list's id, a new section's.
struct Made<'a> {
    list: &'a mut Option<String>,
    section: &'a mut Option<String>,
}

/// The engine task; `made` gets a new list's or section's id, `wrote` the ids of the records
/// written. An Archive or a Delete ends with its list, the field to write back and its toast.
async fn run(
    engine: &Engine,
    event: Event,
    copy: Option<Result<(String, String), String>>,
    made: Made<'_>,
    wrote: &mut Vec<String>,
) -> Result<Option<(Target, Obj, Toast)>, String> {
    let err = |e: ensydo_kernel::sync::engine::EngineError| e.to_string();
    let mut back = None;
    match event {
        Event::Create {
            name,
            icon,
            color,
            board,
            for_routine,
            ..
        } => {
            let order = order_between(last_order(engine).await?.as_deref(), None)
                .map_err(|e| e.to_string())?;
            let mut values = Obj::new();
            values.insert("name".into(), Value::String(name));
            values.insert("order".into(), Value::String(order));
            if for_routine {
                values.insert("forRoutine".into(), Value::Bool(true));
            }
            let id = create_list(engine, &values, None).await.map_err(err)?;
            *made.list = Some(id.clone());
            wrote.push(id.clone());
            if for_routine {
                return Ok(None);
            }
            // Its looks, as `newList` writes them after the list (`updateList(…, record)`).
            let mut looks = Obj::new();
            looks.insert("color".into(), or_null(color));
            looks.insert("icon".into(), or_null(icon));
            if board {
                looks.insert("layout".into(), Value::String("board".into()));
            }
            update_list(engine, &id, looks).await.map_err(err)?;
        }
        Event::Edit {
            id,
            name,
            icon,
            color,
            description,
            ..
        } => {
            let mut changes = Obj::new();
            if let Some(name) = name {
                changes.insert("name".into(), Value::String(name));
            }
            if let Some(color) = color {
                changes.insert("color".into(), or_null(color));
            }
            if let Some(icon) = icon {
                changes.insert("icon".into(), or_null(icon));
            }
            if let Some(description) = description {
                changes.insert("description".into(), or_null(description));
            }
            update_list(engine, &id, changes).await.map_err(err)?;
            wrote.push(id);
        }
        Event::DescribeFilter {
            id, description, ..
        } => {
            update_fields(
                engine,
                "filter",
                &id,
                one("description", Value::String(description)),
            )
            .await
            .map_err(err)?;
            wrote.push(id);
        }
        Event::Archive { now, id, archived } => {
            let before = list_fields(engine, &id).await?;
            let mut changes = Obj::new();
            let at = if archived {
                Value::String(iso(now)?)
            } else {
                Value::Null
            };
            changes.insert("archivedAt".into(), at);
            update_list(engine, &id, changes).await.map_err(err)?;
            wrote.push(id.clone());
            if let Some(f) = before {
                let was = one(
                    "archivedAt",
                    f.get("archivedAt").cloned().unwrap_or(Value::Null),
                );
                let name = name_of(&f);
                back = Some((
                    Target::List(id),
                    was,
                    Toast::ListArchived { name, archived },
                ));
            }
        }
        Event::Trash { now, id } => {
            let before = list_fields(engine, &id).await?;
            #[expect(clippy::cast_precision_loss, reason = "ms of a date, far below 2^53")]
            delete_list(engine, &id, now as f64).await.map_err(err)?;
            wrote.push(id.clone());
            if let Some(f) = before {
                let name = name_of(&f);
                back = Some((
                    Target::List(id),
                    one("deletedAt", Value::Null),
                    Toast::ListTrashed { name },
                ));
            }
        }
        Event::Duplicate { id, name, .. } => {
            let (order, today) = copy.unwrap_or_else(|| Err("no place for the copy".into()))?;
            let mut values = Obj::new();
            values.insert("name".into(), Value::String(name));
            values.insert("order".into(), Value::String(order));
            let (copy, summary) = duplicate_list(engine, &id, &values, &today)
                .await
                .map_err(err)?;
            *made.list = Some(copy.clone());
            wrote.push(copy.clone());
            let n = |k: &str| summary.get(k).and_then(Value::as_u64).unwrap_or(0);
            let left = [
                ("done", Left::Done),
                ("comments", Left::Comments),
                ("files", Left::Files),
                ("assigned", Left::Assignees),
            ]
            .into_iter()
            .filter(|(k, _)| n(k) > 0)
            .map(|(_, l)| l)
            .collect();
            back = Some((
                Target::Copy(copy),
                Obj::new(),
                Toast::ListDuplicated {
                    of: id,
                    count: n("copied"),
                    left,
                },
            ));
        }
        Event::Restore { id, .. } => {
            let mut changes = Obj::new();
            changes.insert("deletedAt".into(), Value::Null);
            update_list(engine, &id, changes).await.map_err(err)?;
            wrote.push(id);
        }
        Event::RenameSection { id, name, .. } => {
            // (an emptied name keeps the old one, as the heading's field does)
            let name = name.trim();
            if name.is_empty() || section_name(engine, &id).await?.as_deref() == Some(name) {
                return Ok(None);
            }
            let mut changes = Obj::new();
            changes.insert("name".into(), Value::String(name.to_owned()));
            update_section(engine, &id, changes).await.map_err(err)?;
            wrote.push(id);
        }
        Event::MoveSection { id, up, .. } => {
            let Some(order) = moved_order(engine, &id, up).await? else {
                return Ok(None);
            };
            let mut changes = Obj::new();
            changes.insert("order".into(), Value::String(order));
            update_section(engine, &id, changes).await.map_err(err)?;
            wrote.push(id);
        }
        Event::AddSection {
            list,
            name,
            beside,
            before,
            ..
        } => {
            // (`canAddSection`: not the Inbox, not an area)
            let fields = list_fields(engine, &list)
                .await?
                .ok_or_else(|| format!("No list {list}"))?;
            if truthy(fields.get("inbox"))
                || fields.get("kind").and_then(Value::as_str) == Some("area")
            {
                return Ok(None);
            }
            let order = added_order(engine, &list, beside.as_deref(), before).await?;
            let mut values = Obj::new();
            values.insert("name".into(), Value::String(name));
            values.insert("order".into(), Value::String(order));
            let id = create_section(engine, &list, &values, None)
                .await
                .map_err(err)?;
            *made.section = Some(id.clone());
            wrote.push(id);
        }
        Event::DeleteSection { now, id } => {
            #[expect(clippy::cast_precision_loss, reason = "ms of a date, far below 2^53")]
            delete_section(engine, &id, now as f64).await.map_err(err)?;
            wrote.push(id.clone());
            back = Some((
                Target::Section(id),
                one("deletedAt", Value::Null),
                Toast::SectionDeleted,
            ));
        }
        // Handled by `update`.
        Event::Undo { .. } => {}
    }
    Ok(back)
}

/// Changes of one field.
fn one(key: &str, value: Value) -> Obj {
    let mut c = Obj::new();
    c.insert(key.into(), value);
    c
}

/// A list's name as the toast says it.
fn name_of(fields: &Obj) -> String {
    fields
        .get("name")
        .and_then(Value::as_str)
        .unwrap_or_default()
        .to_owned()
}

/// A list's fields as stored, none for one that isn't there (or isn't a list).
async fn list_fields(engine: &Engine, id: &str) -> Result<Option<Obj>, String> {
    let record = engine.storage.get(id).await.map_err(|e| e.to_string())?;
    Ok(record.and_then(|r| {
        r.payload
            .filter(|p| p.get("type").and_then(Value::as_str) == Some("list"))
            .and_then(|p| p.get("fields").and_then(Value::as_object).cloned())
    }))
}

/// Section `id`'s stored name; `None` when it has none or isn't there (the write says why).
async fn section_name(engine: &Engine, id: &str) -> Result<Option<String>, String> {
    let r = engine.storage.get(id).await.map_err(|e| e.to_string())?;
    Ok(r.and_then(|r| {
        let f = r.payload.as_ref()?.get("fields")?.as_object()?;
        f.get("name")?.as_str().map(str::to_owned)
    }))
}

/// Section `id`'s order one place `up` or down among its list's live sections (`moveSection`:
/// between the two past its neighbour that way); `None` when it's first (up) or last (down).
///
/// # Errors
/// `No section …` when there's none; storage's.
async fn moved_order(engine: &Engine, id: &str, up: bool) -> Result<Option<String>, String> {
    let storage = |e: ensydo_kernel::sync::storage::StorageError| e.to_string();
    let fields = |r: &ensydo_kernel::sync::storage::LocalRecord| {
        let p = r.payload.as_ref()?;
        (p.get("type")?.as_str()? == "section").then_some(())?;
        p.get("fields")?.as_object().cloned()
    };
    let list = engine
        .storage
        .get(id)
        .await
        .map_err(storage)?
        .filter(|r| fields(r).is_some())
        .map(|r| r.space_id)
        .ok_or_else(|| format!("No section {id}"))?;
    let all = live_sections(engine, &list).await?;
    let Some(i) = all.iter().position(|(_, s)| s == id) else {
        return Ok(None);
    };
    // (`before?.order ?? null`)
    let at = |j: Option<usize>| j.and_then(|j| all.get(j)).and_then(|(o, _)| o.as_deref());
    let (before, after) = if up {
        if i == 0 {
            return Ok(None);
        }
        (at(i.checked_sub(2)), at(Some(i - 1)))
    } else {
        if i + 1 == all.len() {
            return Ok(None);
        }
        (at(Some(i + 1)), at(Some(i + 2)))
    };
    order_between(before, after)
        .map(Some)
        .map_err(|e| e.to_string())
}

/// A new section's order in `list` (`addSection`): between `beside` and its neighbour that way
/// (`before`: the one before it), or after the last when there's no `beside` among its live
/// sections.
///
/// # Errors
/// Storage's.
async fn added_order(
    engine: &Engine,
    list: &str,
    beside: Option<&str>,
    before: bool,
) -> Result<String, String> {
    let all = live_sections(engine, list).await?;
    let at = |j: Option<usize>| j.and_then(|j| all.get(j)).and_then(|(o, _)| o.as_deref());
    let i = beside.and_then(|b| all.iter().position(|(_, s)| s == b));
    // (`[all.at(-1), undefined]`, `[all[i - 1], all[i]]` or `[all[i], all[i + 1]]`)
    let (a, b) = match i {
        None => (at(all.len().checked_sub(1)), None),
        Some(i) if before => (at(i.checked_sub(1)), at(Some(i))),
        Some(i) => (at(Some(i)), at(Some(i + 1))),
    };
    order_between(a, b).map_err(|e| e.to_string())
}

/// `list`'s live sections as the view sorts them (`by_order`: by order, a missing one last, then
/// id): their orders and ids.
///
/// # Errors
/// Storage's.
async fn live_sections(
    engine: &Engine,
    list: &str,
) -> Result<Vec<(Option<String>, String)>, String> {
    let records = engine
        .storage
        .by_space(list)
        .await
        .map_err(|e| e.to_string())?;
    let mut all: Vec<(Option<String>, String)> = records
        .iter()
        .filter_map(|r| {
            let p = r.payload.as_ref()?;
            (p.get("type")?.as_str()? == "section").then_some(())?;
            let f = p.get("fields")?.as_object()?;
            (!truthy(f.get("deletedAt"))).then_some(())?;
            let order = f.get("order").and_then(Value::as_str).map(str::to_owned);
            Some((order, r.id.clone()))
        })
        .collect();
    all.sort_by(|a, b| cmp_text(a.0.as_deref(), b.0.as_deref()).then_with(|| a.1.cmp(&b.1)));
    Ok(all)
}

/// `new Date(now).toISOString()`.
fn iso(now: i64) -> Result<String, String> {
    #[expect(clippy::cast_precision_loss, reason = "ms of a date, far below 2^53")]
    ensydo_kernel::repo::iso_string(now as f64).map_err(|e| e.to_string())
}

/// A copy of list `id`'s order (`duplicateList`): between it and the next of the view's lists
/// with its parent (none: at their end); the Inbox's copy goes after the last of them.
///
/// # Errors
/// `No list …` when the view has none.
fn copy_order(view: &ensydo_kernel::view::ViewData, id: &str) -> Result<String, String> {
    let fields = |id: &str| view.all_lists.get(id).map(|l| &l.fields);
    let Some(own) = fields(id) else {
        return Err(format!("No list {id}"));
    };
    let parent = |f: &Obj| f.get("parent").and_then(Value::as_str).map(str::to_owned);
    let order = |f: &Obj| f.get("order").and_then(Value::as_str).map(str::to_owned);
    let siblings: Vec<String> = view
        .lists
        .iter()
        .filter_map(|id| fields(id))
        .filter(|f| !truthy(f.get("inbox")) && parent(f) == parent(own))
        .filter_map(order)
        .collect();
    let (before, after) = if truthy(own.get("inbox")) {
        (siblings.last().cloned(), None)
    } else {
        let at = order(own);
        // (`x.order > l.order`: none past a list without an order)
        let next = at
            .as_ref()
            .and_then(|a| siblings.iter().find(|o| o.as_str() > a.as_str()).cloned());
        (at, next)
    };
    order_between(before.as_deref(), after.as_deref()).map_err(|e| e.to_string())
}

/// The order of the last of the user's lists that aren't the Inbox (`view.lists.filter((l) =>
/// !l.inbox).at(-1)?.order`): the view's lists are the live ones, archived ones apart.
pub(crate) async fn last_order(engine: &Engine) -> Result<Option<String>, String> {
    let records = engine
        .storage
        .list_records()
        .await
        .map_err(|e| e.to_string())?;
    Ok(records
        .iter()
        .filter_map(|r| {
            let p = r.payload.as_ref()?;
            if p.get("type")?.as_str()? != "list" {
                return None;
            }
            let f = p.get("fields")?.as_object()?;
            let live = !truthy(f.get("inbox"))
                && !truthy(f.get("deletedAt"))
                && !truthy(f.get("archivedAt"));
            live.then(|| f.get("order")?.as_str().map(str::to_owned))?
        })
        .max())
}
