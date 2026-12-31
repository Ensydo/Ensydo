//! Comments on a task from its card (`TaskComments.svelte`, `repo/comments.ts`, `repo/marks.ts`):
//! send one (a reply is just the next comment: comments have no thread), edit or delete the
//! user's own, put a deleted one back (the toast's Undo), mark the task's comments read, and
//! follow the task (or not) to be told of its comments and completion.
//!
//! Each runs as a task on the engine and ends in one [`SyncOp::Done`] for [`Call::Batch`] with
//! the records it wrote (the comment, or the task's read mark), so the screens read them again,
//! then [`SyncOp::PushSoon`] when it wrote. Nothing written is no error: an empty comment, an
//! edit that changes nothing, someone else's comment, a mark already that far. A comment that
//! can't be found is one ([`GONE`]): the shell says that nothing was changed.
//!
//! Files with a comment need the server first (uploads): not here yet. The unsent comment isn't a
//! record: the screens keep it on the device (`screens::comment_drafts`, the web's
//! `comment-drafts.ts`).

use std::rc::Rc;

use ensydo_kernel::js::truthy;
use ensydo_kernel::keys::record_ids;
use ensydo_kernel::merge::Obj;
use ensydo_kernel::repo::comments::{
    CommentValues, comment_here, create_comment, delete_comment, edit_comment,
};
use ensydo_kernel::repo::gone::id_here;
use ensydo_kernel::repo::iso_string;
use ensydo_kernel::repo::marks::{mark_read, set_follow};
use ensydo_kernel::sync::storage::StorageAdapter as _;
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};

use crate::boundary::{Effect, SyncOp};
use crate::feature::Effects;
use crate::features::sync::{self, Call, Engine};

/// The task a comment was on as shown, and when it was written. Moved to another list (by another
/// device, say), a task and its comments get new IDs: these find the comment there.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Written {
    /// The task.
    pub task_id: String,
    /// Its `createdAt` (ISO time), as the card gives it.
    pub created_at: String,
}

/// The error of an edit, a delete or its Undo whose comment isn't there, nor on its task where that
/// was moved to (or can't be told from others written at the same moment). Nothing was written.
pub const GONE: &str = "comment_gone";

/// What the shell asks of this feature.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(
    tag = "event",
    rename_all = "camelCase",
    rename_all_fields = "camelCase"
)]
pub enum Event {
    /// Send: a comment by the user on task `taskId` saying `body` (Markdown, as the web's field
    /// writes it; trimmed, nothing when empty), written at `now`.
    Add {
        /// The time (ms): its `createdAt`.
        now: i64,
        /// The task.
        task_id: String,
        /// What it says (Markdown).
        body: String,
    },
    /// Edit: comment `id` says `body` now (trimmed; nothing when empty or unchanged). Only the
    /// user's own.
    Edit {
        /// The time (ms): its `editedAt`.
        now: i64,
        /// The comment.
        id: String,
        /// What it says now (Markdown).
        body: String,
        /// What it said as the edit began: what came into it since stays, and the same text writes
        /// nothing. Missing, `body` replaces what's stored.
        #[serde(default, skip_serializing_if = "Option::is_none")]
        was: Option<String>,
        /// Where it was: finds it when its task has just been moved.
        #[serde(default, skip_serializing_if = "Option::is_none")]
        on: Option<Written>,
    },
    /// Delete comment `id` (the user's own). The shell shows the web's toast
    /// (`toast_comment_deleted`), whose Undo sends [`Event::Restore`].
    Delete {
        /// The time (ms): its `deletedAt`.
        now: i64,
        /// The comment.
        id: String,
        /// What it said as shown: tells it from others written at the same moment (an import's)
        /// when its task has just been moved.
        #[serde(default, skip_serializing_if = "Option::is_none")]
        was: Option<String>,
        /// Where it was: finds it when its task has just been moved.
        #[serde(default, skip_serializing_if = "Option::is_none")]
        on: Option<Written>,
    },
    /// The delete's Undo: comment `id` is back (`deleteComment(id, null)`).
    Restore {
        /// The time (ms).
        now: i64,
        /// The comment.
        id: String,
        /// What it said as shown: tells it from others written at the same moment (an import's)
        /// when its task has just been moved.
        #[serde(default, skip_serializing_if = "Option::is_none")]
        was: Option<String>,
        /// Where it was: finds it when its task has just been moved.
        #[serde(default, skip_serializing_if = "Option::is_none")]
        on: Option<Written>,
    },
    /// Follow task `task_id` (`on`) or stop following it, on purpose whatever the defaults
    /// say (`state.svelte.ts` `toggleFollow`, the kernel's `setFollow`): others' comments on it
    /// and its completion are told then, or not. The task card's `following` says which.
    Follow {
        /// The time (ms).
        now: i64,
        /// The task.
        task_id: String,
        /// Follow it.
        on: bool,
    },
    /// The task's comments were seen: read up to `at` or `now`, whichever is later (the web's
    /// `markRead(engine, taskId, newest > now ? newest : now)`, so a comment from a clock ahead
    /// of ours isn't unread again). The shell sends it when the card shows unread comments, with
    /// the card's `readUpTo` as `at`.
    MarkRead {
        /// The time (ms).
        now: i64,
        /// The task.
        task_id: String,
        /// The newest unread comment's `createdAt` (ISO time).
        #[serde(default)]
        at: Option<String>,
    },
}

/// Handles an [`Event`]: starts the write on the engine.
pub fn update(host: &mut sync::Host, event: Event, fx: &mut Effects<'_>) {
    let now = match &event {
        Event::Add { now, .. }
        | Event::Edit { now, .. }
        | Event::Delete { now, .. }
        | Event::Restore { now, .. }
        | Event::MarkRead { now, .. }
        | Event::Follow { now, .. } => *now,
    };
    host.run_task(now, fx, move |engine| async move {
        let done = match engine {
            Some(engine) => run(&engine, &event).await,
            None => Err("the engine isn't open".to_owned()),
        };
        let (wrote, error) = match done {
            Ok(wrote) => (wrote, None),
            Err(e) => (Vec::new(), Some(e)),
        };
        let pushes = !wrote.is_empty();
        let mut out = vec![Effect::Sync(SyncOp::Done {
            call: Call::Batch {
                ids: wrote,
                undo: None,
                undid: None,
            },
            error,
        })];
        if pushes {
            out.push(Effect::Sync(SyncOp::PushSoon));
        }
        out
    });
}

/// Record `id`'s fields when it's a record of `kind` (deleted ones too).
async fn fields(engine: &Engine, id: &str, kind: &str) -> Result<Option<Obj>, String> {
    let record = engine.storage.get(id).await.map_err(|e| e.to_string())?;
    Ok(record
        .and_then(|r| r.payload)
        .filter(|p| p.get("type").and_then(Value::as_str) == Some(kind))
        .and_then(|p| p.get("fields").and_then(Value::as_object).cloned()))
}

/// Comment `id`, where it is now, when it's the user's own (only its author edits it, `schema.ts`):
/// its ID and fields. `was`: what it said, to tell it from others written at the same moment.
///
/// # Errors
/// [`GONE`] when it isn't there; the storage's.
async fn own(
    engine: &Engine,
    id: &str,
    on: Option<&Written>,
    was: Option<&str>,
) -> Result<Option<(String, Obj)>, String> {
    let me = engine.personal_space();
    let id = match on {
        Some(on) => comment_here(engine, id, &on.task_id, me, &on.created_at, was)
            .await
            .map_err(|e| e.to_string())?,
        None => Some(id.to_owned()),
    };
    let there = match id {
        Some(id) => fields(engine, &id, "comment").await?.map(|c| (id, c)),
        None => None,
    };
    let (id, c) = there.ok_or_else(|| GONE.to_owned())?;
    let mine = c.get("author").and_then(Value::as_str) == Some(me);
    Ok(mine.then_some((id, c)))
}

/// The engine task: the records it wrote.
async fn run(engine: &Rc<Engine>, event: &Event) -> Result<Vec<String>, String> {
    let engine = engine.as_ref();
    let err = |e: ensydo_kernel::sync::engine::EngineError| e.to_string();
    #[expect(
        clippy::cast_precision_loss,
        reason = "ms since 1970 fit an f64 exactly"
    )]
    let stamp = |now: i64| iso_string(now as f64).map_err(err);
    match event {
        Event::Add { now, task_id, body } => {
            let body = body.trim();
            let task_id = &id_here(engine, task_id).await.map_err(err)?;
            let alive = fields(engine, task_id, "item")
                .await?
                .is_some_and(|f| !truthy(f.get("deletedAt")));
            if body.is_empty() || !alive {
                return Ok(Vec::new());
            }
            let at = stamp(*now)?;
            let values = CommentValues {
                body: Some(json!(body)),
                author: Some(json!(engine.personal_space())),
                created_at: Some(at.clone()),
                ..CommentValues::default()
            };
            let id = create_comment(engine, task_id, values, &at)
                .await
                .map_err(err)?;
            Ok(vec![id])
        }
        Event::Edit {
            now,
            id,
            body,
            was,
            on,
        } => {
            let body = body.trim();
            if was.as_deref().is_some_and(|w| w.trim() == body) {
                return Ok(Vec::new());
            }
            let Some((id, old)) = own(engine, id, on.as_ref(), was.as_deref()).await? else {
                return Ok(Vec::new());
            };
            if body.is_empty() || old.get("body").and_then(Value::as_str) == Some(body) {
                return Ok(Vec::new());
            }
            edit_comment(
                engine,
                &id,
                json!(body),
                json!(stamp(*now)?),
                was.as_deref(),
            )
            .await
            .map_err(err)?;
            Ok(vec![id])
        }
        Event::Delete { now, id, was, on } | Event::Restore { now, id, was, on } => {
            let Some((id, old)) = own(engine, id, on.as_ref(), was.as_deref()).await? else {
                return Ok(Vec::new());
            };
            let deleting = matches!(event, Event::Delete { .. });
            if truthy(old.get("deletedAt")) == deleting {
                return Ok(Vec::new());
            }
            let at = if deleting {
                json!(stamp(*now)?)
            } else {
                Value::Null
            };
            delete_comment(engine, &id, at).await.map_err(err)?;
            Ok(vec![id])
        }
        Event::Follow { task_id, on, .. } => {
            set_follow(engine, task_id, &json!(on)).await.map_err(err)?;
            let key = engine.id_key().await.map_err(err)?;
            let id = record_ids::follow(key.as_slice(), task_id).map_err(|e| e.to_string())?;
            Ok(vec![id])
        }
        Event::MarkRead { now, task_id, at } => {
            let now = stamp(*now)?;
            // ISO times in UTC compare as strings.
            let at = match at {
                Some(at) if at.as_str() > now.as_str() => at.clone(),
                _ => now,
            };
            let key = engine.id_key().await.map_err(err)?;
            let id = record_ids::read(key.as_slice(), task_id).map_err(|e| e.to_string())?;
            // Already read that far: the kernel writes nothing, so nothing to read again or push.
            let known = engine.personal_record(&id).await.map_err(err)?;
            let read_to = known
                .as_ref()
                .and_then(|r| r.payload.as_ref())
                .filter(|p| p.get("type").and_then(Value::as_str) == Some("read"))
                .and_then(|p| p.get("fields")?.get("at")?.as_str().map(str::to_owned));
            if read_to.is_some_and(|r| r.as_str() >= at.as_str()) {
                return Ok(Vec::new());
            }
            mark_read(engine, task_id, &at).await.map_err(err)?;
            Ok(vec![id])
        }
    }
}
