//! The user's synced settings from the native apps' Settings screen (`settings.svelte.ts`
//! `setSynced`, which calls the TS core's `repo/settings.ts` `updateSettings`).
//!
//! The fields are merged into the settings record ([`update_settings`]), which is made on the
//! first change; nothing is checked beyond the change being an object, as on the web.

use serde::{Deserialize, Serialize};
use serde_json::{Map, Value};

use ensydo_kernel::repo::iso_string;
use ensydo_kernel::repo::settings::{settings_fields, settings_record_id, update_settings};
use ensydo_kernel::sync::engine::EngineError;

use crate::boundary::{Effect, SyncOp};
use crate::feature::Effects;
use crate::features::sync::{self, Call};
use crate::screens::settings::{prefs, toggle_detail_action};
use crate::screens::start;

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
    /// Get started: steps done now (the screen's `fresh`, or one done without a fact: an import
    /// ran, "Just this device"), each kept as done from now on (`getStarted.record`, `mark`).
    StartDone {
        /// The time (ms).
        now: i64,
        /// The steps.
        ids: Vec<String>,
    },
    /// Get started: Skip on step `id` (it stays in the list, ticked off).
    StartSkip {
        /// The time (ms).
        now: i64,
        /// The step.
        id: String,
    },
    /// Get started hidden (its Hide; the account menu brings it back) or shown again.
    StartHide {
        /// The time (ms).
        now: i64,
        /// Hidden, or shown again.
        hidden: bool,
    },
    /// Settings › Appearance's switch for one of a task's detail actions
    /// (`AppearancePage.svelte`, `toggleDetailAction`): `id` shows as a button in the details'
    /// bottom row (`on`) or only in ⋯, the others as the record has them.
    DetailAction {
        /// The time (ms).
        now: i64,
        /// The action (`screens::settings::DETAIL_ACTIONS`).
        id: String,
        /// Shown in the row.
        on: bool,
    },
}

/// What a Get started event changes in `started`, given the record's fields now (`None`:
/// nothing to write).
fn start_change(event: &Event, fields: Option<&Map<String, Value>>, at: &str) -> Option<Value> {
    match event {
        Event::Update { .. } | Event::DetailAction { .. } => None,
        Event::StartDone { ids, .. } => start::with_done(fields, ids, at),
        Event::StartSkip { id, .. } => Some(start::with_skipped(fields, id, at)),
        Event::StartHide { hidden, .. } => Some(start::with_hidden(fields, *hidden, at)),
    }
}

/// Handles an [`Event`]: starts the write on the engine. Its `Done` is [`Call::Batch`] with the
/// settings record's id, so the screens (Settings among them) read it again.
pub fn update(host: &mut sync::Host, event: Event, fx: &mut Effects<'_>) {
    let now = match &event {
        Event::Update { now, .. }
        | Event::StartDone { now, .. }
        | Event::StartSkip { now, .. }
        | Event::StartHide { now, .. }
        | Event::DetailAction { now, .. } => *now,
    };
    host.run_task(now, fx, move |engine| async move {
        let done = match engine {
            Some(engine) => {
                let engine = engine.as_ref();
                async {
                    let id = settings_record_id(engine).await?;
                    let changes = match event {
                        Event::Update { changes, .. } => Some(changes),
                        // Read where it stands now, on the engine's turn, as the web's
                        // toggleDetailAction does with the setting's current value.
                        Event::DetailAction { id, on, .. } => {
                            let fields = settings_fields(engine).await?;
                            let chosen = prefs(fields.as_ref()).0.detail_actions;
                            let next = toggle_detail_action(&chosen, &id, on);
                            Some(Map::from_iter([(
                                "detailActions".to_owned(),
                                Value::from(next),
                            )]))
                        }
                        // Read where it stands now, on the engine's turn, so two taps don't
                        // drop each other's step.
                        e => {
                            let fields = settings_fields(engine).await?;
                            #[expect(clippy::cast_precision_loss, reason = "ms since 1970")]
                            let at = iso_string(now as f64)?;
                            start_change(&e, fields.as_ref(), &at)
                                .map(|v| Map::from_iter([("started".to_owned(), v)]))
                        }
                    };
                    if let Some(changes) = changes {
                        update_settings(engine, &changes).await?;
                    }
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
