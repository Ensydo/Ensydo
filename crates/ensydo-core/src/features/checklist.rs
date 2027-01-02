//! The checklist on a task's card: turning its notes into a checklist and back
//! (`checklist.svelte.ts` `toggleChecklist`, `apps/web/src/lib/checklist.ts`), and adding,
//! ticking, editing, moving and deleting a line, with Undo.
//!
//! The work is the kernel's [`checklist::set_mode`] and [`checklist::change`], which the web's
//! checklist editor calls with the same input (DR-2,
//! docs/decisions/2026-12-21-every-user-change-is-a-core-event.md).

use ensydo_kernel::repo::checklist::{self, Change, Mode};
use ensydo_kernel::repo::gone::id_here;
use ensydo_kernel::sync::engine::EngineError;
use serde::{Deserialize, Serialize};

use crate::boundary::{Effect, SyncOp};
use crate::feature::Effects;
use crate::features::sync::{self, Call, Engine};

/// What the shell asks of this feature.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(tag = "event", rename_all = "camelCase")]
pub enum Event {
    /// The band's checklist toggle: task `id`'s notes become a checklist (`on`), or its
    /// checklist goes back to the end of its notes.
    Mode {
        /// The time (ms).
        now: i64,
        /// The task.
        id: String,
        /// Whether the task becomes a checklist.
        on: bool,
        /// The notes as the card's editor has them (what was typed and not written yet included);
        /// none: the stored ones.
        #[serde(default)]
        body: Option<String>,
        /// The notes that `body` was written over, so that lines another device wrote since stay;
        /// none: what's stored is what they were written over.
        #[serde(default)]
        was: Option<String>,
    },
    /// Add an item: a line saying `text` (trimmed; nothing when empty) after the open line
    /// `after`, or after task `id`'s others.
    Add {
        /// The time (ms).
        now: i64,
        /// The task.
        id: String,
        /// What it says.
        text: String,
        /// The open line it goes after; none: at the end.
        #[serde(default)]
        after: Option<String>,
        /// Above the others (5o1XdPt2).
        #[serde(default)]
        first: bool,
        /// Its ID, when the shell showed it before it was written (Enter in a line, 5o1XdPt2); none:
        /// a new one.
        #[serde(default)]
        line: Option<String>,
    },
    /// A line's box: line `line` of task `id` ticked (`done`) or unticked.
    Tick {
        /// The time (ms).
        now: i64,
        /// The task.
        id: String,
        /// The line's ID in the task's `checklist`.
        line: String,
        /// Ticked.
        done: bool,
    },
    /// A tap on a line and typing: line `line` of task `id` says `text` (a line break becomes a
    /// space).
    Edit {
        /// The time (ms).
        now: i64,
        /// The task.
        id: String,
        /// The line.
        line: String,
        /// The new text.
        text: String,
    },
    /// A drag: open line `line` of task `id` goes to place `to` among the open lines (counted
    /// without it). The core works out its order (and the others', when they're too close).
    Move {
        /// The time (ms).
        now: i64,
        /// The task.
        id: String,
        /// The line.
        line: String,
        /// Its new place, 0 the first.
        to: usize,
    },
    /// Delete line `line` of task `id`; the shell's toast offers [`Event::Restore`] as its Undo
    /// (`toast_checklist_deleted`).
    Delete {
        /// The time (ms).
        now: i64,
        /// The task.
        id: String,
        /// The line.
        line: String,
    },
    /// Undo of [`Event::Delete`]: line `line` of task `id` comes back where it was.
    Restore {
        /// The time (ms).
        now: i64,
        /// The task.
        id: String,
        /// The line.
        line: String,
    },
}

impl Event {
    /// The time and the task.
    fn at(&self) -> (i64, &str) {
        match self {
            Self::Mode { now, id, .. }
            | Self::Add { now, id, .. }
            | Self::Tick { now, id, .. }
            | Self::Edit { now, id, .. }
            | Self::Move { now, id, .. }
            | Self::Delete { now, id, .. }
            | Self::Restore { now, id, .. } => (*now, id),
        }
    }

    /// The kernel's change of one line, for every Event but [`Event::Mode`].
    fn change(&self) -> Option<Change> {
        Some(match self.clone() {
            Self::Mode { .. } => return None,
            Self::Add {
                text,
                after,
                first,
                line,
                ..
            } => Change::Add {
                text,
                after,
                first,
                line,
            },
            Self::Tick { line, done, .. } => Change::Tick { line, done },
            Self::Edit { line, text, .. } => Change::Edit { line, text },
            Self::Move { line, to, .. } => Change::Move { line, to },
            Self::Delete { line, .. } => Change::Delete { line },
            Self::Restore { line, .. } => Change::Restore { line },
        })
    }
}

/// Handles an [`Event`]: starts the write on the engine.
pub fn update(host: &mut sync::Host, event: Event, fx: &mut Effects<'_>) {
    let now = event.at().0;
    host.run_edit(now, fx, move |engine| async move {
        let mut id = event.at().1.to_owned();
        let done = match engine {
            Some(engine) => match run(&engine, &id, &event).await {
                Ok(here) => {
                    let wrote = here.is_some();
                    id = here.unwrap_or(id);
                    Ok(wrote)
                }
                Err(e) => Err(e.to_string()),
            },
            None => Err("the engine isn't open".to_owned()),
        };
        let (wrote, error) = match done {
            Ok(true) => (vec![id], None),
            Ok(false) => (Vec::new(), None),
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

/// The engine task: the task it wrote, by the ID it has now, if any.
async fn run(engine: &Engine, id: &str, event: &Event) -> Result<Option<String>, EngineError> {
    let (now, _) = event.at();
    #[expect(
        clippy::cast_precision_loss,
        reason = "ms since 1970 fit an f64 exactly"
    )]
    let now = now as f64;
    let Some(change) = event.change() else {
        let Event::Mode { on, body, was, .. } = event else {
            return Ok(None);
        };
        let mode = Mode {
            on: *on,
            body: body.clone(),
            was: was.clone(),
            lines: Vec::new(),
        };
        return checklist::set_mode(engine, id, &mode, now).await;
    };
    let here = id_here(engine, id).await?;
    let wrote = checklist::change(engine, &here, &change, now).await?;
    Ok(wrote.map(|_| here))
}
