//! History's writes (the web's `TrashView.svelte` and `DraftsView.svelte`, mRBdsDZS): delete
//! trashed tasks and lists for good (`purgeItems`, `purgeList`), and a draft's Restore and Let go
//! (`restoreDraft`, `letGoDraft`).
//!
//! Each runs as a task on the engine and ends in one [`SyncOp::Done`] for [`Call::Batch`] with
//! the records it wrote or deleted, so the screens read them again, then [`SyncOp::PushSoon`]
//! when it wrote. The web's toast (the purge waits for it to go, its Undo keeps the task) is
//! the shell's: it sends the event once the toast went without an Undo.
//!
//! [`Event::CleanUp`] is the daily clean-up (the web's `purge` and `removed files` jobs after a
//! sync, `sync-loop.svelte.ts`; ZF7eDKR5), which nobody asked for, so it ends without a `Done`.

use std::rc::Rc;

use ensydo_kernel::repo::attachments::delete_removed_files;
use ensydo_kernel::repo::drafts::{is_draft, let_go_draft, restore_draft};
use ensydo_kernel::repo::iso_string;
use ensydo_kernel::repo::trash::{purge_expired, purge_items, purge_list, trashed_of};
use ensydo_kernel::sync::engine::LookOnly;
use ensydo_kernel::sync::storage::StorageAdapter as _;
use serde::{Deserialize, Serialize};

use crate::boundary::{Effect, SyncOp};
use crate::feature::Effects;
use crate::features::sync::{self, Call, Engine};

/// When the last clean-up began, ms (this device's meta; the web's `lastPurge`).
const META_CLEANED_UP: &str = "cleanedUp";
/// A clean-up a day at most (the web's `PURGE_INTERVAL_MS`).
const CLEAN_UP_EVERY_MS: i64 = 24 * 60 * 60 * 1000;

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
    /// The user closed the banner that said what became of their changes in a list they may only
    /// look at now ([`crate::screens::drafts::Looked`]): it isn't shown again
    /// (`forgetLookOnly`).
    LookOnlyTold {
        /// The time (ms).
        now: i64,
        /// What it told.
        told: LookOnly,
    },
    /// The daily clean-up: what's been in the trash longer than its 30 days is deleted for good
    /// (`purgeExpired`), then, with a server, the files of attachments removed over an hour ago
    /// (`deleteRemovedFiles`). Once a day at most, however often it's sent. The shell sends it
    /// after a sync that got through, never before one (what other devices did must be here
    /// first); for a local profile, which has no sync, when it opens. A local profile's files
    /// are the only copies: none is deleted. What went is told as [`SyncOp::Received`]; a
    /// failure is a [`SyncOp::Warn`], and the next day tries again.
    CleanUp {
        /// The time (ms).
        now: i64,
    },
}

/// Handles an [`Event`]: starts the write on the engine.
pub fn update(host: &mut sync::Host, event: Event, fx: &mut Effects<'_>) {
    if let Event::CleanUp { now } = event {
        // (Asked once the engine is open: the unlock on its way says whether it's a local one.)
        let bridge = host.bridge();
        host.run_task(now, fx, move |engine| async move {
            match engine {
                Some(engine) => clean_up(&engine, now, bridge.local.get()).await,
                None => Vec::new(),
            }
        });
        return;
    }
    let now = match &event {
        Event::PurgeItems { now, .. }
        | Event::PurgeList { now, .. }
        | Event::RestoreDraft { now, .. }
        | Event::LetGoDraft { now, .. }
        | Event::LookOnlyTold { now, .. }
        | Event::CleanUp { now } => *now,
    };
    // After a Restore asked for before it: that one's still in the trash until it's written.
    let purges = matches!(event, Event::PurgeItems { .. } | Event::PurgeList { .. });
    let write = move |engine: Option<Rc<Engine>>| async move {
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
    };
    if purges {
        host.run_edit(now, fx, write);
    } else {
        host.run_task(now, fx, write);
    }
}

/// The records a purge names (none for a draft's Restore or Let go).
fn named(event: &Event) -> &[String] {
    match event {
        Event::PurgeItems { ids, .. } => ids,
        Event::PurgeList { id, .. } => std::slice::from_ref(id),
        Event::RestoreDraft { .. }
        | Event::LetGoDraft { .. }
        | Event::LookOnlyTold { .. }
        | Event::CleanUp { .. } => &[],
    }
}

/// The engine task: the records it wrote or deleted.
async fn run(engine: &Rc<Engine>, event: &Event) -> Result<Vec<String>, String> {
    let engine = engine.as_ref();
    let err = |e: ensydo_kernel::sync::engine::EngineError| e.to_string();
    match event {
        Event::PurgeItems { ids, .. } => {
            let purged = trashed_of(engine, "item", ids).await.map_err(err)?;
            if !purged.is_empty() {
                purge_items(engine, &purged).await.map_err(err)?;
            }
            Ok(purged)
        }
        Event::PurgeList { id, .. } => {
            let there = trashed_of(engine, "list", std::slice::from_ref(id)).await;
            if there.map_err(err)?.is_empty() {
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
            // Tapped twice: the first one does it.
            if !is_draft(engine, id).await.map_err(err)? {
                return Ok(Vec::new());
            }
            let task = restore_draft(engine, id, inbox, &at).await.map_err(err)?;
            Ok(vec![task, id.clone()])
        }
        Event::LetGoDraft { id, .. } => {
            let_go_draft(engine, id).await.map_err(err)?;
            Ok(vec![id.clone()])
        }
        Event::LookOnlyTold { told, .. } => {
            let told = std::slice::from_ref(told);
            engine.forget_look_only(told).await.map_err(err)?;
            Ok(Vec::new())
        }
        // ([`update`] runs it: it ends without a `Done`.)
        Event::CleanUp { .. } => Ok(Vec::new()),
    }
}

/// [`Event::CleanUp`]'s task: what to tell the shell.
async fn clean_up(engine: &Rc<Engine>, now: i64, local: bool) -> Vec<Effect> {
    let engine = engine.as_ref();
    let warn = |what: &str, e: &dyn std::fmt::Display| {
        Effect::Sync(SyncOp::Warn {
            message: format!("{what}: {e}"),
        })
    };
    let last = match engine.storage.get_meta(META_CLEANED_UP).await {
        Ok(at) => at.and_then(|at| at.parse::<i64>().ok()).unwrap_or(0),
        Err(e) => return vec![warn("clean-up", &e)],
    };
    if now.saturating_sub(last) <= CLEAN_UP_EVERY_MS {
        return Vec::new();
    }
    // Before the work, as the web: one that fails waits a day too.
    if let Err(e) = engine
        .storage
        .set_meta(META_CLEANED_UP, &now.to_string())
        .await
    {
        return vec![warn("clean-up", &e)];
    }
    #[expect(
        clippy::cast_precision_loss,
        reason = "ms since 1970 fit an f64 exactly"
    )]
    let at = now as f64;
    let mut out = Vec::new();
    match purge_expired(engine, at).await {
        Ok(gone) if gone.purged.is_empty() => {}
        Ok(gone) => {
            let mut ids = gone.purged;
            ids.extend(gone.in_lists);
            out.push(Effect::Sync(SyncOp::Received { ids }));
            out.push(Effect::Sync(SyncOp::PushSoon));
        }
        Err(e) => out.push(warn("emptying the trash", &e)),
    }
    if !local && let Err(e) = delete_removed_files(engine, at).await {
        out.push(warn("deleting removed files", &e));
    }
    out
}
