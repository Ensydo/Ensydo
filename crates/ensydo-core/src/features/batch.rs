//! Bulk actions on the tasks selected (wACw0oRv): the bulk bar's Done, Delete and Date, as the
//! web's `workspace/batch.svelte.ts` `BatchActions.actions` runs them (`ondone` through
//! `TaskActions.completeAll`, `ondelete`, `ondue` with a start), through the kernel's
//! `complete_item`, `trash_tree` and `update_items`. The shell sends the ids of the selection's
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
use ensydo_kernel::repo::items::{trash_tree, update_items};
use ensydo_kernel::repo::settings::{default_reminder, with_default_reminder};
use ensydo_kernel::sync::storage::StorageAdapter as _;
use serde::{Deserialize, Serialize};
use serde_json::Value;

use crate::boundary::{Effect, SyncOp};
use crate::feature::Effects;
use crate::features::sync::{self, Call, Engine};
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
    host: &mut sync::Host,
    mut event: Event,
    fx: &mut Effects<'_>,
) {
    let now = match &event {
        Event::Complete { now, .. } | Event::Trash { now, .. } | Event::Date { now, .. } => *now,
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
    let tz = screens.cx_at(now).tz.clone();
    host.run_task(now, fx, move |engine| async move {
        let _held = held;
        let mut wrote = Vec::new();
        let done = match engine {
            Some(engine) => run(&engine, event, &tz, &mut wrote).await,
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
    let record = engine.storage.get(id).await.map_err(|e| e.to_string())?;
    Ok(record
        .and_then(|r| r.payload)
        .filter(|p| p.get("type").and_then(Value::as_str) == Some("item"))
        .and_then(|p| p.get("fields").and_then(Value::as_object).cloned())
        .filter(|f| !truthy(f.get("deletedAt"))))
}

/// The engine task; `wrote` gets the ids of the records written, also those written before a
/// failure (the screens read them again, and they're pushed).
async fn run(
    engine: &Rc<Engine>,
    event: Event,
    tz: &Tz,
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
    }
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
