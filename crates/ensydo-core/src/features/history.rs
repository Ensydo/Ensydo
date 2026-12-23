//! History's writes (the web's `TrashView.svelte` and `DraftsView.svelte`, mRBdsDZS): delete
//! trashed tasks and lists for good (`purgeItems`, `purgeList`), and a draft's Restore and Let go
//! (`restoreDraft`, `letGoDraft`).
//!
//! Each runs as a task on the engine and ends in one [`SyncOp::Done`] for [`Call::Batch`] with
//! the records it wrote or deleted, so the screens read them again, then [`SyncOp::PushSoon`]
//! when it wrote. The web's toast (the purge waits for it to go, its Undo keeps the task) is
//! the shell's: it sends the event once the toast went without an Undo.

use std::rc::Rc;

use ensydo_kernel::repo::drafts::{let_go_draft, restore_draft};
use ensydo_kernel::repo::iso_string;
use ensydo_kernel::repo::trash::{purge_items, purge_list};
use ensydo_kernel::sync::storage::StorageAdapter as _;
use serde::{Deserialize, Serialize};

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
    /// The Trash's Delete forever of tasks `ids`, with their comments (`purgeItems`). Only tasks
    /// in the trash: others are left alone.
    PurgeItems {
        /// The time (ms).
        now: i64,
        /// The tasks.
        ids: Vec<String>,
    },
    /// The Trash's Delete forever of list `id`, its tasks and its keys (`purgeList`). Only a
    /// list in the trash (the server refuses it from all but its owner).
    PurgeList {
        /// The time (ms).
        now: i64,
        /// The list.
        id: String,
    },
    /// A draft's Restore (`restoreDraft`): a task again, in its list if the user can still
    /// write there, else in the Inbox `inbox`.
    RestoreDraft {
        /// The time (ms): what its comments without a time get.
        now: i64,
        /// The draft.
        id: String,
        /// The Inbox's id.
        inbox: String,
    },
    /// A draft's Let go (`letGoDraft`): gone from this device for good.
    LetGoDraft {
        /// The time (ms).
        now: i64,
        /// The draft.
        id: String,
    },
}

/// Handles an [`Event`]: starts the write on the engine.
pub fn update(host: &mut sync::Host, event: Event, fx: &mut Effects<'_>) {
    let now = match &event {
        Event::PurgeItems { now, .. }
        | Event::PurgeList { now, .. }
        | Event::RestoreDraft { now, .. }
        | Event::LetGoDraft { now, .. } => *now,
    };
    host.run_task(now, fx, move |engine| async move {
        let done = match engine {
            Some(engine) => run(&engine, &event).await,
            None => Err("the engine isn't open".to_owned()),
        };
        // A purge's end names what it was asked for too, so the shell knows its own reply (one
        // that failed shows in the Trash again; a purge of something no longer there ends too).
        let (mut wrote, error) = match done {
            Ok(wrote) => (wrote, None),
            Err(e) => (Vec::new(), Some(e)),
        };
        let pushes = !wrote.is_empty() && error.is_none();
        for id in named(&event) {
            if !wrote.contains(id) {
                wrote.push(id.clone());
            }
        }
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

/// The records a purge names (none for a draft's Restore or Let go).
fn named(event: &Event) -> &[String] {
    match event {
        Event::PurgeItems { ids, .. } => ids,
        Event::PurgeList { id, .. } => std::slice::from_ref(id),
        Event::RestoreDraft { .. } | Event::LetGoDraft { .. } => &[],
    }
}

/// Record `id` is in the trash (its `deletedAt` set), of type `kind`.
async fn trashed(engine: &Engine, id: &str, kind: &str) -> Result<bool, String> {
    let record = engine.storage.get(id).await.map_err(|e| e.to_string())?;
    Ok(record.and_then(|r| r.payload).is_some_and(|p| {
        p.get("type").and_then(|t| t.as_str()) == Some(kind)
            && p.get("fields")
                .and_then(|f| f.get("deletedAt"))
                .is_some_and(|d| !d.is_null())
    }))
}

/// The engine task: the records it wrote or deleted.
async fn run(engine: &Rc<Engine>, event: &Event) -> Result<Vec<String>, String> {
    let engine = engine.as_ref();
    let err = |e: ensydo_kernel::sync::engine::EngineError| e.to_string();
    match event {
        Event::PurgeItems { ids, .. } => {
            let mut purged = Vec::new();
            for id in ids {
                if trashed(engine, id, "item").await? {
                    purged.push(id.clone());
                }
            }
            if !purged.is_empty() {
                purge_items(engine, &purged).await.map_err(err)?;
            }
            Ok(purged)
        }
        Event::PurgeList { id, .. } => {
            if !trashed(engine, id, "list").await? {
                return Ok(Vec::new());
            }
            // What goes with it, for the screens to read again.
            let mut gone: Vec<String> = engine
                .storage
                .by_space(id)
                .await
                .map_err(|e| e.to_string())?
                .into_iter()
                .map(|r| r.id)
                .collect();
            if !gone.contains(id) {
                gone.push(id.clone());
            }
            purge_list(engine, id).await.map_err(err)?;
            Ok(gone)
        }
        Event::RestoreDraft { now, id, inbox } => {
            #[expect(
                clippy::cast_precision_loss,
                reason = "ms since 1970 fit an f64 exactly"
            )]
            let at = iso_string(*now as f64).map_err(err)?;
            let task = restore_draft(engine, id, inbox, &at).await.map_err(err)?;
            Ok(vec![task, id.clone()])
        }
        Event::LetGoDraft { id, .. } => {
            let_go_draft(engine, id).await.map_err(err)?;
            Ok(vec![id.clone()])
        }
    }
}
