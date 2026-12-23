//! Updates › For you's look (the web's `ForYouView.svelte` `lookNow`, `updates-seen.ts`
//! `lookedMarks`): what For you showed as new is seen now, on every device. The looked marks
//! (For you's dots) and the seen marks (the notifications, `lib/seen.ts`) of the spaces of what
//! showed as new move to where this device has synced each (the engine's cursors), so cards and
//! notifications elsewhere go at the same moment. A mark that wouldn't move writes nothing.
//!
//! Runs as a task on the engine and ends in one [`SyncOp::Done`] for [`Call::Batch`] with the
//! marks' records, so the screens read them again, then [`SyncOp::PushSoon`].

use std::rc::Rc;

use ensydo_kernel::keys::record_ids;
use ensydo_kernel::merge::Obj;
use ensydo_kernel::repo::marks::{SpaceMark, mark_spaces};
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
    /// For you was looked at: what it showed as new in `spaces` (its model's `look`) is seen.
    /// The shell sends it once For you has been in view a few seconds, or when it's left.
    Look {
        /// The time (ms).
        now: i64,
        /// The spaces (For you's `look`).
        spaces: Vec<String>,
    },
}

/// Handles an [`Event`]: starts the write on the engine.
pub fn update(host: &mut sync::Host, event: Event, fx: &mut Effects<'_>) {
    let Event::Look { now, spaces } = event;
    if spaces.is_empty() {
        return;
    }
    host.run_task(now, fx, move |engine| async move {
        let done = match engine {
            Some(engine) => look(&engine, &spaces).await,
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

/// `lookedMarks` then `markLooked` and `markSeen`: the marks' records (to read again).
async fn look(engine: &Rc<Engine>, spaces: &[String]) -> Result<Vec<String>, String> {
    let engine = engine.as_ref();
    let err = |e: ensydo_kernel::sync::engine::EngineError| e.to_string();
    let at = engine.cursors().await.map_err(err)?;
    let mut marks = Obj::new();
    for space in spaces {
        // (Only where this device has synced: a mark covers what it read.)
        if let Some(seq) = at
            .get(space)
            .filter(|v| v.as_f64().is_some_and(|n| n > 0.0))
        {
            marks.insert(space.clone(), seq.clone());
        }
    }
    if marks.is_empty() {
        return Ok(Vec::new());
    }
    let key = engine.id_key().await.map_err(err)?;
    let epoch = engine.epoch().await.map_err(err)?;
    let mut ids = Vec::new();
    for space in marks.keys() {
        for id in [
            record_ids::looked(key.as_slice(), space, epoch.as_deref()),
            record_ids::seen(key.as_slice(), space, epoch.as_deref()),
        ] {
            ids.push(id.map_err(|e| e.to_string())?);
        }
    }
    let revs = async |ids: &[String]| -> Result<Vec<Option<u64>>, String> {
        let mut out = Vec::with_capacity(ids.len());
        for id in ids {
            out.push(
                engine
                    .storage
                    .get(id)
                    .await
                    .map_err(|e| e.to_string())?
                    .map(|r| r.rev),
            );
        }
        Ok(out)
    };
    let before = revs(&ids).await?;
    mark_spaces(engine, SpaceMark::Looked, &marks)
        .await
        .map_err(err)?;
    mark_spaces(engine, SpaceMark::Seen, &marks)
        .await
        .map_err(err)?;
    let after = revs(&ids).await?;
    // (Only the marks that moved: one already that far wrote nothing.)
    let ids = ids
        .into_iter()
        .zip(before.into_iter().zip(after))
        .filter_map(|(id, (b, a))| (b != a).then_some(id))
        .collect();
    Ok(ids)
}
