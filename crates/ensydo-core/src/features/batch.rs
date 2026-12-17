//! Bulk actions on the tasks selected (wACw0oRv): the bulk bar's Done, Delete, Date and Move, as
//! the web's `workspace/batch.svelte.ts` `BatchActions.actions` runs them (`ondone` through
//! `TaskActions.completeAll`, `ondelete`, `ondue` with a start, `onmove`), through the kernel's
//! `complete_item`, `trash_tree`, `update_items` and `move_tree`. The shell sends the ids of the selection's
//! screen ([`crate::screens::selection`]); the screens follow the writes as they follow any.
//!
//! Each runs as a task on the engine and ends in one [`SyncOp::Done`] for [`Call::Batch`] with the
//! records it wrote (the screens read those again), then a push soon when it wrote any. Undo is
//! the shell's for now, as for the single-task writes.

use std::cell::RefCell;
use std::collections::BTreeSet;
use std::rc::Rc;

use ensydo_kernel::evening::evening_cleared;
use ensydo_kernel::js::truthy;
use ensydo_kernel::merge::Obj;
use ensydo_kernel::repo::complete::complete_item;
use ensydo_kernel::repo::iso_string;
use ensydo_kernel::repo::items::{
    Moved, RandomIds, move_tree, trash_tree, update_items, with_subtasks_along,
};
use ensydo_kernel::repo::settings::{default_reminder, with_default_reminder};
use ensydo_kernel::sync::storage::StorageAdapter as _;
use serde::{Deserialize, Serialize};
use serde_json::Value;

use crate::boundary::{Effect, SyncOp};
use crate::feature::Effects;
use crate::features::sync::host::Bridge;
use crate::features::sync::{self, Call, Engine};
use crate::features::{sharing, when};
use crate::screens::Screens;
use crate::screens::zone::Tz;

/// What the shell asks of this feature: one action on the tasks `ids` (the selection's).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(
    tag = "event",
    rename_all = "camelCase",
    rename_all_fields = "camelCase"
)]
pub enum Event {
    /// Done: completes the open ones (a repeating one moves on to its next occurrence and
    /// leaves a completed copy, as a single tick does). Done and trashed ones stay as they are.
    Complete {
        /// The time (ms).
        now: i64,
        /// The tasks.
        ids: Vec<String>,
    },
    /// Delete: moves them to the trash, each with its subtasks.
    Trash {
        /// The time (ms).
        now: i64,
        /// The tasks.
        ids: Vec<String>,
    },
    /// Date: sets their start (`None` clears it). A date without a time keeps each task's own
    /// time; a snooze ends, an evening on another day ends, and a task that gets a time gets the
    /// automatic reminder (`ondue`'s `withDefaultReminder` and `eveningCleared`).
    Date {
        /// The time (ms).
        now: i64,
        /// The tasks.
        ids: Vec<String>,
        /// The new start, `{ "date": "2026-12-16", "time": null }`, or `None`.
        start: Option<Value>,
    },
    /// Move: puts them into section `section` of list `list_id` (`None`: no section), each with
    /// its subtasks; a subtask whose parent is picked too goes along with it. Within its list
    /// only the section changes (the subtasks with it follow, `withSubtasksAlong`); to another
    /// list it's copied with new ids (`moveTree`), the copy at the top, into a notebook a note.
    /// Those already there stay as they are.
    Move {
        /// The time (ms).
        now: i64,
        /// The tasks.
        ids: Vec<String>,
        /// The list they go to.
        list_id: String,
        /// The section there; none: no section.
        #[serde(default)]
        section: Option<String>,
        /// The shell shows that list as a notebook (`notebooks.ts` `isNotebook`, a look kept on
        /// the device): a task moved there becomes a note (`intoNotebook`).
        #[serde(default)]
        notebook: bool,
        /// The user ids of that list's members: an assignee who isn't one is dropped
        /// (`moveItem`'s `members`). None: the core takes that list's itself, as the web's
        /// `moveTree` does.
        #[serde(default)]
        members: Option<Vec<String>>,
    },
    /// Pin: pins them at `now`, or unpins them all when every one is pinned already (`onpin`).
    Pin {
        /// The time (ms).
        now: i64,
        /// The tasks.
        ids: Vec<String>,
    },
    /// Priority: sets their priority, 0 (none) to 3 (high) (`onpriority`).
    Priority {
        /// The time (ms).
        now: i64,
        /// The tasks.
        ids: Vec<String>,
        /// The priority.
        priority: u8,
    },
    /// Turn into: open tasks into notes, or notes into tasks (`onkind`); done ones and notes in a
    /// notebook (they stay notes, 1Gbh2nbZ) stay as they are.
    Kind {
        /// The time (ms).
        now: i64,
        /// The tasks.
        ids: Vec<String>,
        /// What they turn into.
        kind: ItemKind,
        /// The lists the shell shows as notebooks (`notebooks.ts`, a look kept on the device).
        #[serde(default)]
        notebooks: Vec<String>,
    },
    /// When: one tap in the When picker, made to each of them as the task card's picker makes it
    /// to one (`when::changes`: a day keeps each one's own time), in one write (`ondue`).
    When {
        /// The time (ms).
        now: i64,
        /// The tasks.
        ids: Vec<String>,
        /// What was tapped.
        #[serde(flatten)]
        edit: when::Edit,
    },
}

/// A task or a note.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum ItemKind {
    /// A task, with a checkbox.
    Task,
    /// A note.
    Note,
}

impl ItemKind {
    /// Its name in an item's `kind`.
    fn name(self) -> &'static str {
        match self {
            Self::Task => "task",
            Self::Note => "note",
        }
    }
}

/// The tasks a Done is completing now: another Done skips them (a double tap would move a
/// repeating one on twice), as the web's `toggle` skips one it's `checking`.
#[derive(Debug, Default)]
pub struct Batches {
    completing: Rc<RefCell<BTreeSet<String>>>,
}

/// Takes `ids` off [`Batches::completing`] when the Done is over, however it ends.
struct Completed(Rc<RefCell<BTreeSet<String>>>, Vec<String>);

impl Drop for Completed {
    fn drop(&mut self) {
        let mut set = self.0.borrow_mut();
        for id in &self.1 {
            set.remove(id);
        }
    }
}

/// Handles an [`Event`]: starts the action on the engine.
pub fn update(
    batches: &Batches,
    screens: &Screens,
    sharing: &sharing::State,
    host: &mut sync::Host,
    mut event: Event,
    fx: &mut Effects<'_>,
) {
    let now = match &event {
        Event::Complete { now, .. }
        | Event::Trash { now, .. }
        | Event::Date { now, .. }
        | Event::Move { now, .. }
        | Event::Pin { now, .. }
        | Event::Priority { now, .. }
        | Event::Kind { now, .. }
        | Event::When { now, .. } => *now,
    };
    // A Done takes only the tasks no other Done is completing, and holds them till it's over.
    let held = match &mut event {
        Event::Complete { ids, .. } => {
            let mut set = batches.completing.borrow_mut();
            ids.retain(|id| set.insert(id.clone()));
            Some(Completed(Rc::clone(&batches.completing), ids.clone()))
        }
        _ => None,
    };
    let (tz, today) = {
        let cx = screens.cx_at(now);
        (cx.tz.clone(), cx.today.clone())
    };
    let (kept, bridge) = (sharing.kept_members(), host.bridge());
    host.run_task(now, fx, move |engine| async move {
        let _held = held;
        let mut wrote = Vec::new();
        let done = match engine {
            Some(engine) => {
                let people = People(&kept, &bridge);
                run(&engine, event, (&tz, &today), &people, &mut wrote).await
            }
            None => Err("the engine isn't open".to_owned()),
        };
        let error = done.err();
        let pushes = !wrote.is_empty();
        let mut out = vec![Effect::Sync(SyncOp::Done {
            call: Call::Batch { ids: wrote },
            error,
        })];
        if pushes {
            out.push(Effect::Sync(SyncOp::PushSoon));
        }
        out
    });
}

/// A task's fields as stored, when it is one and not in the trash.
async fn fields(engine: &Engine, id: &str) -> Result<Option<Obj>, String> {
    Ok(stored(engine, id).await?.map(|(_, f)| f))
}

/// A task's list and fields as stored, when it is one and not in the trash.
async fn stored(engine: &Engine, id: &str) -> Result<Option<(String, Obj)>, String> {
    let record = engine.storage.get(id).await.map_err(|e| e.to_string())?;
    Ok(record.and_then(|r| {
        let fields = r
            .payload
            .filter(|p| p.get("type").and_then(Value::as_str) == Some("item"))
            .and_then(|p| p.get("fields").and_then(Value::as_object).cloned())
            .filter(|f| !truthy(f.get("deletedAt")))?;
        Some((r.space_id, fields))
    }))
}

/// A string field (`None` when missing or null).
fn text<'f>(fields: &'f Obj, key: &str) -> Option<&'f str> {
    fields.get(key).and_then(Value::as_str)
}

/// Collects the ids [`move_tree`] moves, the copy's after the original's.
struct Pairs(Vec<String>);

impl Moved for Pairs {
    async fn moved(&mut self, from: &str, to: &str) -> ensydo_kernel::repo::Result<()> {
        self.0.push(from.to_owned());
        self.0.push(to.to_owned());
        Ok(())
    }
}

/// What a Move needs to take its target list's members itself ([`sharing::move_members`]).
struct People<'a>(
    &'a RefCell<std::collections::BTreeMap<String, sharing::Outcome>>,
    &'a Rc<Bridge>,
);

/// The engine task; `wrote` gets the ids of the records written, also those written before a
/// failure (the screens read them again, and they're pushed).
async fn run(
    engine: &Rc<Engine>,
    event: Event,
    (tz, today): (&Tz, &str),
    people: &People<'_>,
    wrote: &mut Vec<String>,
) -> Result<(), String> {
    let engine = engine.as_ref();
    match event {
        Event::Complete { now, ids } => {
            #[expect(clippy::cast_precision_loss, reason = "ms of a date, far below 2^53")]
            let now = now as f64;
            for id in ids {
                let open = fields(engine, &id)
                    .await?
                    .is_some_and(|f| !truthy(f.get("completedAt")));
                if open {
                    let copy = complete_item(engine, &id, now, false, tz)
                        .await
                        .map_err(|e| e.to_string())?;
                    wrote.push(id);
                    wrote.extend(copy);
                }
            }
        }
        Event::Trash { now, ids } => {
            #[expect(clippy::cast_precision_loss, reason = "ms of a date, far below 2^53")]
            let now = now as f64;
            for id in ids {
                // A subtask whose parent was picked went along with it already.
                if fields(engine, &id).await?.is_some() {
                    let gone = trash_tree(engine, &id, now)
                        .await
                        .map_err(|e| e.to_string())?;
                    wrote.extend(gone);
                }
            }
        }
        Event::Date { ids, start, .. } => {
            let reminder = default_reminder(engine).await.map_err(|e| e.to_string())?;
            let mut updates = Vec::new();
            for id in ids {
                let Some(task) = fields(engine, &id).await? else {
                    continue;
                };
                updates.push((id, date_changes(&task, start.as_ref(), &reminder)));
            }
            if !updates.is_empty() {
                let ids: Vec<String> = updates.iter().map(|(id, _)| id.clone()).collect();
                update_items(engine, updates, true)
                    .await
                    .map_err(|e| e.to_string())?;
                wrote.extend(ids);
            }
        }
        Event::Move {
            ids,
            list_id,
            section,
            notebook,
            members,
            ..
        } => {
            // Those already there stay as they are.
            let mut tasks = Vec::new();
            for id in ids {
                if let Some((list, f)) = stored(engine, &id).await?
                    && (list != list_id || text(&f, "section") != section.as_deref())
                {
                    tasks.push((id, list, f));
                }
            }
            // To another list: without the shell's, that list's members, as the web's `moveTree`
            // takes them (`app.membersOf`); fetched first when they aren't known, and none moves
            // without them. Within its list none are needed.
            let members = match members {
                None if tasks.iter().any(|(_, list, _)| *list != list_id) => {
                    Some(sharing::move_members(people.0, engine, people.1, &list_id).await?)
                }
                given => given,
            };
            // Subtasks go along with their parent.
            let picked: BTreeSet<String> = tasks.iter().map(|(id, ..)| id.clone()).collect();
            let section = section.map_or(Value::Null, Value::String);
            for (id, list, f) in tasks {
                if text(&f, "parent").is_some_and(|p| picked.contains(p)) {
                    continue;
                }
                // One whose grandparent (or one further up) was picked went along with it
                // already: moved to another list, it's gone.
                if stored(engine, &id).await?.is_none() {
                    continue;
                }
                let mut put = Obj::new();
                put.insert("section".into(), section.clone());
                // Within its list, only the section changes (the subtasks with it follow).
                if list == list_id {
                    let updates = with_subtasks_along(engine, vec![(id, put)])
                        .await
                        .map_err(|e| e.to_string())?;
                    let ids: Vec<String> = updates.iter().map(|(id, _)| id.clone()).collect();
                    update_items(engine, updates, false)
                        .await
                        .map_err(|e| e.to_string())?;
                    wrote.extend(ids);
                    continue;
                }
                let mut moved = Pairs(Vec::new());
                let copy = move_tree(
                    engine,
                    &id,
                    &list_id,
                    None,
                    &mut moved,
                    members.as_deref(),
                    &mut RandomIds(&engine.shell),
                )
                .await
                .map_err(|e| e.to_string())?;
                wrote.extend(moved.0.iter().cloned());
                // (1Gbh2nbZ) Into a notebook a task becomes a note.
                if notebook {
                    let mut notes = Vec::new();
                    for to in moved.0.iter().skip(1).step_by(2) {
                        let task = fields(engine, to).await?;
                        if task.is_some_and(|f| text(&f, "kind") != Some("note")) {
                            let mut c = Obj::new();
                            c.insert("kind".into(), Value::from("note"));
                            notes.push((to.clone(), c));
                        }
                    }
                    if !notes.is_empty() {
                        update_items(engine, notes, false)
                            .await
                            .map_err(|e| e.to_string())?;
                    }
                }
                update_items(engine, vec![(copy, put)], true)
                    .await
                    .map_err(|e| e.to_string())?;
            }
        }
        Event::Pin { now, ids } => {
            let mut tasks = Vec::new();
            for id in ids {
                if let Some(f) = fields(engine, &id).await? {
                    tasks.push((id, truthy(f.get("pinnedAt"))));
                }
            }
            // All pinned: Pin unpins them; else every one is pinned now (the pinned ones too, as
            // the web's `onpin` does: they keep their order among themselves by this time).
            let unpin = tasks.iter().all(|(_, pinned)| *pinned);
            #[expect(clippy::cast_precision_loss, reason = "ms of a date, far below 2^53")]
            let at = if unpin {
                Value::Null
            } else {
                Value::String(iso_string(now as f64).map_err(|e| e.to_string())?)
            };
            let changes = tasks
                .into_iter()
                .map(|(id, _)| (id, one("pinnedAt", at.clone())));
            write(engine, changes.collect(), wrote).await?;
        }
        Event::Priority { ids, priority, .. } => {
            let mut changes = Vec::new();
            for id in ids {
                if fields(engine, &id).await?.is_some() {
                    changes.push((id, one("priority", Value::from(priority.min(3)))));
                }
            }
            write(engine, changes, wrote).await?;
        }
        Event::Kind {
            ids,
            kind,
            notebooks,
            ..
        } => {
            // `convertible`: open ones of the other kind; a note in a notebook stays one.
            let mut changes = Vec::new();
            for id in ids {
                if let Some((list, f)) = stored(engine, &id).await?
                    // (A kind this version doesn't know stays as it is.)
                    && matches!(text(&f, "kind").unwrap_or("task"), k @ ("task" | "note") if k != kind.name())
                    && !truthy(f.get("completedAt"))
                    && !(kind == ItemKind::Task && notebooks.contains(&list))
                {
                    changes.push((id, one("kind", Value::from(kind.name()))));
                }
            }
            write(engine, changes, wrote).await?;
        }
        Event::When { ids, edit, .. } => {
            let reminder = default_reminder(engine).await.map_err(|e| e.to_string())?;
            let mut updates = Vec::new();
            for id in ids {
                let Some(stored) = fields(engine, &id).await? else {
                    continue;
                };
                let task = when::as_viewed(&stored);
                if let Some(changes) = when::changes(&task, &edit, today) {
                    updates.push((id, when::written(&task, changes, &reminder)));
                }
            }
            write(engine, updates, wrote).await?;
        }
    }
    Ok(())
}

/// Changes of one field.
fn one(key: &str, value: Value) -> Obj {
    let mut c = Obj::new();
    c.insert(key.into(), value);
    c
}

/// Writes `updates` in one go (when there are any) and notes their ids in `wrote`.
async fn write(
    engine: &Engine,
    updates: Vec<(String, Obj)>,
    wrote: &mut Vec<String>,
) -> Result<(), String> {
    if updates.is_empty() {
        return Ok(());
    }
    let ids: Vec<String> = updates.iter().map(|(id, _)| id.clone()).collect();
    update_items(engine, updates, true)
        .await
        .map_err(|e| e.to_string())?;
    wrote.extend(ids);
    Ok(())
}

/// `ondue`'s changes for one task given a start (`None`: cleared).
fn date_changes(task: &Obj, start: Option<&Value>, reminder: &Value) -> Obj {
    let start = start.filter(|s| !s.is_null()).map(|s| {
        let mut s = s.clone();
        let time = s
            .get("time")
            .filter(|t| !t.is_null())
            .cloned()
            .unwrap_or_else(|| {
                task.get("start")
                    .and_then(|t| t.get("time"))
                    .cloned()
                    .unwrap_or(Value::Null)
            });
        if let Some(o) = s.as_object_mut() {
            o.insert("time".into(), time);
        }
        s
    });
    let mut changes = Obj::new();
    changes.insert("start".into(), start.unwrap_or(Value::Null));
    changes.insert("snoozedUntil".into(), Value::Null);
    if let Value::Object(cleared) = evening_cleared(
        &Value::Object(task.clone()),
        &Value::Object(changes.clone()),
    ) {
        changes.extend(cleared);
    }
    with_default_reminder(Some(task), &changes, Some(reminder))
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    fn obj(v: &Value) -> Obj {
        v.as_object().cloned().unwrap_or_default()
    }

    #[test]
    fn a_date_keeps_the_tasks_time_and_ends_a_snooze() {
        let task = obj(&json!({ "start": { "date": "2026-12-10", "time": "09:30" },
                               "snoozedUntil": "2026-12-11T08:00:00.000Z", "reminders": [0] }));
        let c = date_changes(
            &task,
            Some(&json!({ "date": "2026-12-20", "time": null })),
            &json!(15),
        );
        assert_eq!(
            c.get("start"),
            Some(&json!({ "date": "2026-12-20", "time": "09:30" }))
        );
        assert_eq!(c.get("snoozedUntil"), Some(&Value::Null));
        // It has reminders: the automatic one isn't added.
        assert_eq!(c.get("reminders"), None);
    }

    #[test]
    fn a_time_picked_wins_and_gets_the_automatic_reminder() {
        let task =
            obj(&json!({ "start": { "date": "2026-12-10", "time": null }, "reminders": [] }));
        let c = date_changes(
            &task,
            Some(&json!({ "date": "2026-12-20", "time": "18:00" })),
            &json!(15),
        );
        assert_eq!(
            c.get("start"),
            Some(&json!({ "date": "2026-12-20", "time": "18:00" }))
        );
        assert_eq!(c.get("reminders"), Some(&json!([15])));
    }

    #[test]
    fn another_day_ends_the_evening_and_none_clears_the_start() {
        let task =
            obj(&json!({ "start": { "date": "2026-12-16", "time": null }, "evening": true }));
        let c = date_changes(
            &task,
            Some(&json!({ "date": "2026-12-17", "time": null })),
            &Value::Null,
        );
        assert_eq!(c.get("evening"), Some(&json!(false)));
        let c = date_changes(&task, None, &Value::Null);
        assert_eq!(c.get("start"), Some(&Value::Null));
        assert_eq!(c.get("evening"), Some(&json!(false)));
    }

    #[test]
    fn the_events_as_json() {
        let e: Event = serde_json::from_value(json!({
            "event": "date", "now": 1, "ids": ["a"], "start": { "date": "2026-12-20", "time": null }
        }))
        .unwrap_or(Event::Trash {
            now: 0,
            ids: vec![],
        });
        assert_eq!(
            e,
            Event::Date {
                now: 1,
                ids: vec!["a".into()],
                start: Some(json!({ "date": "2026-12-20", "time": null })),
            }
        );
    }
}
