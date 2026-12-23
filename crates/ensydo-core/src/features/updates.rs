//! Updates › For you's look (the web's `ForYouView.svelte` `lookNow`, `updates-seen.ts`
//! `lookedMarks`): what For you showed as new is seen now, on every device. The looked marks
//! (For you's dots) and the seen marks (the notifications, `lib/seen.ts`) of the spaces of what
//! showed as new move to where this device has synced each (the engine's cursors), so cards and
//! notifications elsewhere go at the same moment. A mark that wouldn't move writes nothing.
//! Updates › a notification swiped away (the web's `markNotificationSeen`): the seen marks alone
//! move to its events, so it goes on the other devices too.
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
use crate::screens::notices::Told;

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
    /// A notification of others' news was swiped away (the web's `notificationclose`,
    /// `markNotificationSeen`): its events are seen, each space up to the furthest of them, on
    /// every device.
    Seen {
        /// The time (ms).
        now: i64,
        /// Where its events' records are (each notice's `told`).
        told: Vec<Told>,
    },
}

/// Handles an [`Event`]: starts the write on the engine.
pub fn update(host: &mut sync::Host, event: Event, fx: &mut Effects<'_>) {
    let (now, write) = match event {
        Event::Look { now, spaces } => (now, Write::Look(spaces)),
        Event::Seen { now, told } => (now, Write::Seen(furthest(told))),
    };
    if write.is_empty() {
        return;
    }
    host.run_task(now, fx, move |engine| async move {
        let done = match engine {
            Some(engine) => match write {
                Write::Look(spaces) => look(&engine, &spaces).await,
                Write::Seen(marks) => seen(&engine, &marks).await,
            },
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

/// Each space's furthest seq of `told` (`markNotificationSeen`'s marks).
fn furthest(told: Vec<Told>) -> Obj {
    let mut most = std::collections::BTreeMap::<String, u64>::new();
    for t in told.into_iter().filter(|t| t.seq > 0) {
        let seq = most.entry(t.space).or_default();
        *seq = (*seq).max(t.seq);
    }
    most.into_iter()
        .map(|(space, seq)| (space, serde_json::Value::from(seq)))
        .collect()
}

/// What an [`Event`] writes.
enum Write {
    Look(Vec<String>),
    Seen(Obj),
}

impl Write {
    fn is_empty(&self) -> bool {
        match self {
            Self::Look(spaces) => spaces.is_empty(),
            Self::Seen(marks) => marks.is_empty(),
        }
    }
}

/// `markSeen` alone: the seen marks' records that moved (to read again).
async fn seen(engine: &Rc<Engine>, marks: &Obj) -> Result<Vec<String>, String> {
    write(engine.as_ref(), marks, &[SpaceMark::Seen]).await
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
    write(engine, &marks, &[SpaceMark::Looked, SpaceMark::Seen]).await
}

/// Moves `kinds` of marks of the spaces to `marks`: the records that moved.
async fn write(engine: &Engine, marks: &Obj, kinds: &[SpaceMark]) -> Result<Vec<String>, String> {
    let err = |e: ensydo_kernel::sync::engine::EngineError| e.to_string();
    if marks.is_empty() {
        return Ok(Vec::new());
    }
    let key = engine.id_key().await.map_err(err)?;
    let epoch = engine.epoch().await.map_err(err)?;
    let mut ids = Vec::new();
    for space in marks.keys() {
        for kind in kinds {
            let id = match kind {
                SpaceMark::Looked => record_ids::looked(key.as_slice(), space, epoch.as_deref()),
                SpaceMark::Seen => record_ids::seen(key.as_slice(), space, epoch.as_deref()),
            };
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
    for kind in kinds {
        mark_spaces(engine, *kind, marks).await.map_err(err)?;
    }
    let after = revs(&ids).await?;
    // (Only the marks that moved: one already that far wrote nothing.)
    let ids = ids
        .into_iter()
        .zip(before.into_iter().zip(after))
        .filter_map(|(id, (b, a))| (b != a).then_some(id))
        .collect();
    Ok(ids)
}
