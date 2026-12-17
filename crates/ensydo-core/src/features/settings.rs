//! The user's synced settings from the native apps' Settings screen (`settings.svelte.ts`
//! `setSynced`, which calls `packages/core/src/repo/settings.ts` `updateSettings`).
//!
//! The fields are merged into the settings record ([`update_settings`]), which is made on the
//! first change; nothing is checked beyond the change being an object, as on the web.

use serde::{Deserialize, Serialize};
use serde_json::{Map, Value};

use ensydo_kernel::repo::settings::{settings_record_id, update_settings};
use ensydo_kernel::sync::engine::EngineError;

use crate::boundary::{Effect, SyncOp};
use crate::feature::Effects;
use crate::features::sync::{self, Call};

/// What the shell asks of this feature.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(tag = "event", rename_all = "camelCase")]
pub enum Event {
    /// Sets the given fields of the settings record (`null` is a value, e.g. the neutral
    /// accent), keeping the others.
    Update {
        /// The time (ms).
        now: i64,
        /// The fields and their new values.
        changes: Map<String, Value>,
    },
}

/// Handles an [`Event`]: starts the write on the engine. Its `Done` is [`Call::Batch`] with the
/// settings record's id, so the screens (Settings among them) read it again.
pub fn update(host: &mut sync::Host, event: Event, fx: &mut Effects<'_>) {
    let Event::Update { now, changes } = event;
    host.run_task(now, fx, move |engine| async move {
        let done = match engine {
            Some(engine) => {
                let engine = engine.as_ref();
                async {
                    let id = settings_record_id(engine).await?;
                    update_settings(engine, &changes).await?;
                    Ok::<_, EngineError>(id)
                }
                .await
                .map_err(|e| e.to_string())
            }
            None => Err("the engine isn't open".to_owned()),
        };
        let (ids, error) = match done {
            Ok(id) => (vec![id], None),
            Err(e) => (Vec::new(), Some(e)),
        };
        let pushes = !ids.is_empty();
        let mut out = vec![Effect::Sync(SyncOp::Done {
            call: Call::Batch {
                ids,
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
