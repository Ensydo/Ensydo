//! Completing a task: read it, change it, write it with a compare-and-set on `rev` and `seq`, read again
//! on a conflict (at most [`MAX_READS`] reads), then ask the sync loop to push.
//!
//! The web's `repo/complete.ts` `completeItem` (read, `setFields`, `writeMany`, the sync trigger),
//! as a state machine.

use ensydo_kernel::sync::storage::LocalRecord;
use serde::{Deserialize, Serialize};

use crate::boundary::{Answer, Effect, PutRow, StorageOp, SyncOp, ViewError};
use crate::core::Model;
use crate::feature::{Effects, WrongAnswer};
use crate::features::{list, records};

/// How often a completion reads the task before it gives up on a task that keeps changing.
pub const MAX_READS: u32 = 3;

/// What the shell asks of this feature.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(
    tag = "event",
    rename_all = "camelCase",
    rename_all_fields = "camelCase"
)]
pub enum Event {
    /// The user completed a task. The clock is an input: the shell passes the time and the
    /// field's HLC stamp.
    Complete {
        /// The task's record id.
        id: String,
        /// The completion time, ISO 8601 (`new Date().toISOString()`).
        now: String,
        /// The HLC stamp for the field (`engine.editClock()`).
        stamp: String,
    },
}

/// A completion's inputs, kept across its round trips.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct Task {
    /// The task's record id.
    pub id: String,
    /// The completion time.
    pub now: String,
    /// The field's HLC stamp.
    pub stamp: String,
}

/// What a request of this feature waits for.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(tag = "for", rename_all = "camelCase", rename_all_fields = "camelCase")]
pub enum Waiting {
    /// The task as stored.
    Read {
        /// The completion.
        task: Task,
        /// Which read this is, from 1 to [`MAX_READS`].
        attempt: u32,
    },
    /// The compare-and-set of the completed task.
    Write {
        /// The completion.
        task: Task,
        /// Which read it was computed from.
        attempt: u32,
        /// What is being written.
        record: Box<LocalRecord>,
    },
}

/// Handles an [`Event`].
pub fn update(_model: &mut Model, event: Event, fx: &mut Effects<'_>) {
    let Event::Complete { id, now, stamp } = event;
    read(Task { id, now, stamp }, 1, fx);
}

fn read(task: Task, attempt: u32, fx: &mut Effects<'_>) {
    let ids = vec![task.id.clone()];
    fx.ask(
        Effect::Storage(StorageOp::GetMany { ids }),
        crate::Waiting::Complete(Waiting::Read { task, attempt }),
    );
}

fn fail(model: &mut Model, error: ViewError, fx: &mut Effects<'_>) {
    model.error = Some(error);
    fx.render();
}

/// Continues after storage answered a [`Waiting`].
///
/// # Errors
/// [`WrongAnswer`] when storage answered a read with something other than records, or a write
/// with something other than its conflicts.
pub fn resolve(
    model: &mut Model,
    waiting: Waiting,
    answer: Answer,
    fx: &mut Effects<'_>,
) -> Result<(), WrongAnswer> {
    match (waiting, answer) {
        (_, Answer::Failed { message }) => fail(model, ViewError::Shell { message }, fx),
        (Waiting::Read { task, attempt }, Answer::Many { records }) => {
            // One row for the one id asked; another record is the shell's mistake.
            let row = match <[_; 1]>::try_from(records) {
                Ok([row]) if row.as_ref().is_none_or(|r| r.id == task.id) => row,
                _ => {
                    fail(model, list::wrong_answer(), fx);
                    return Err(WrongAnswer);
                }
            };
            let Some(current) = row.filter(records::is_task) else {
                fail(model, ViewError::NotStored { id: task.id }, fx);
                return Ok(());
            };
            // A task completed already: nothing to do.
            let Some(record) = records::complete(&current, &task.now, &task.stamp) else {
                return Ok(());
            };
            let rows = vec![PutRow {
                base_rev: current.rev,
                base_seq: current.seq,
                base_pending_seq: current.pending.as_ref().map(|p| p.seq),
                record: record.clone(),
            }];
            let then = Waiting::Write {
                task,
                attempt,
                record: Box::new(record),
            };
            fx.ask(
                Effect::Storage(StorageOp::PutIfUnchanged { rows }),
                crate::Waiting::Complete(then),
            );
        }
        (
            Waiting::Write {
                task,
                attempt,
                record,
            },
            Answer::Put { conflicts },
        ) => {
            if conflicts.is_empty() {
                written(model, *record);
                fx.render();
                fx.tell(Effect::Sync(SyncOp::PushSoon));
            } else if attempt < MAX_READS {
                read(task, attempt.saturating_add(1), fx);
            } else {
                fail(model, ViewError::KeptChanging { id: task.id }, fx);
            }
        }
        _ => {
            fail(model, list::wrong_answer(), fx);
            return Err(WrongAnswer);
        }
    }
    Ok(())
}

/// Puts the written `record` into the open list, if it's that list's: in place of its older
/// version, or added while the list is still being read, so the read's answer doesn't undo it
/// ([`records::newest`]). The list stays its tasks, in order.
fn written(model: &mut Model, record: LocalRecord) {
    let Some(open) = model
        .open
        .as_mut()
        .filter(|o| o.space_id == record.space_id)
    else {
        return;
    };
    match open.records.iter_mut().find(|r| r.id == record.id) {
        Some(slot) => *slot = record,
        None => open.records.push(record),
    }
    open.records = records::tasks(std::mem::take(&mut open.records));
}
