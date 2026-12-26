//! One-time tips on the faster ways (LwYcbCn5; VGdZPQAR), the native apps' (the web's
//! `lib/tips.svelte.ts` and `tip-snooze.ts`): a bubble at the button shows once the slow way was
//! used a few times, and never once the fast way was. Not in the first start of the app on this
//! device, at most one a day. Got it (or the fast way, or a Help card's Try it) makes a tip seen on
//! every device: the synced `tipsSeen`. Put away any other way it's snoozed, and comes again on a
//! later start, [`SNOOZES`] times. Whether tips show is the synced `tips`; Show all tips again
//! clears `tipsSeen`, turns them on and forgets this device's counts.
//!
//! What this device counted (the web's `ensydo:tip-*` keys in `localStorage`) is kept in the
//! store's meta ([`KEY`]). The phone's tips only: the ones about a keyboard, a mouse or the
//! sidebar aren't asked for here.
//!
//! Each event ends in one [`SyncOp::Done`] for [`Call::Tips`]: the tips due now, and whether a
//! bubble may show now. The shell shows the first due one whose button is in sight on a calm
//! screen, and says so ([`Event::Shown`]).
//!
//! Two more explain a checklist and subtasks where one is first started ([`EXPLAIN`],
//! [`Event::Explain`]): not for someone who used them before, and neither the first start nor the
//! daily gap holds them back.

use std::cell::RefCell;
use std::collections::{BTreeMap, BTreeSet};
use std::rc::Rc;

use ensydo_kernel::js::truthy;
use ensydo_kernel::repo::iso_string;
use ensydo_kernel::repo::settings::{
    settings_fields, settings_record_id, update_settings, update_settings_with,
};
use ensydo_kernel::sync::storage::StorageAdapter as _;
use ensydo_kernel::view::ViewData;
use serde::{Deserialize, Serialize};
use serde_json::{Map, Value};

use crate::boundary::{Effect, SyncOp};
use crate::feature::Effects;
use crate::features::sync::turns::Turns;
use crate::features::sync::{self, Call, Engine};
use crate::screens::Screens;

/// The meta key of this device's counts.
pub const KEY: &str = "tips";
/// The tips, each with how often the slow way is used before it shows (`TIPS[id].after`).
pub const TIPS: [(&str, u32); 5] = [
    // + tapped: it can be dragged into the list, to the spot.
    ("add-drag", 3),
    // A bar menu opened and an item tapped: press, slide up, let go.
    ("bar-slide", 3),
    // Long-pressed to select: swipes do it faster.
    ("swipe", 3),
    // A new task's date, priority, tags or list set by hand: marks in the title.
    ("quick-add", 3),
    // A long list with sections scrolled through a lot: the jump menu lists them.
    ("go-sections", 3),
];
/// The tips on what a checklist and a subtask are (`EXPLAIN`), shown at the first one's field.
pub const EXPLAIN: [&str; 2] = [EXPLAIN_CHECKLIST, EXPLAIN_SUBTASK];
const EXPLAIN_CHECKLIST: &str = "explain-checklist";
const EXPLAIN_SUBTASK: &str = "explain-subtask";
/// At most one bubble within this time, in ms (`GAP_MS`).
pub const GAP_MS: i64 = 20 * 60 * 60 * 1000;
/// A tip put away without Got it comes again this many more times (`tip-snooze.ts`).
pub const SNOOZES: u32 = 2;

/// What the shell asks of this feature.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(
    tag = "event",
    rename_all = "camelCase",
    rename_all_fields = "camelCase"
)]
pub enum Event {
    /// The app started (once a start, when it's unlocked): counts it.
    Start {
        /// The time (ms).
        now: i64,
    },
    /// The settings record changed (the Tips switch, a tip seen on another device): answers
    /// again from it.
    Settings {
        /// The time (ms).
        now: i64,
    },
    /// The slow way of tip `id` was used once more.
    Slow {
        /// The time (ms).
        now: i64,
        /// The tip.
        id: String,
    },
    /// The fast way was used, Got it was pressed, or a Help card's Try it: seen on every device.
    Learned {
        /// The time (ms).
        now: i64,
        /// The tip.
        id: String,
    },
    /// The bubble of tip `id` shows now.
    Shown {
        /// The time (ms).
        now: i64,
        /// The tip.
        id: String,
    },
    /// The bubble was put away without Got it: snoozed.
    Hidden {
        /// The time (ms).
        now: i64,
        /// The tip.
        id: String,
    },
    /// A checklist or a subtask was started: may `id` (of [`EXPLAIN`]) show at its field? The
    /// answer's `explain` says so, and counts it as the last bubble shown. Used before, it's
    /// learned instead. Not to be sent while another bubble shows.
    Explain {
        /// The time (ms).
        now: i64,
        /// The tip.
        id: String,
        /// The task it was started on.
        task: String,
    },
    /// Settings › Help's Show all tips again.
    Reset {
        /// The time (ms).
        now: i64,
    },
}

/// What's kept in [`KEY`] (the web's `ensydo:tip-starts`, `-counts`, `-last`, `-snoozes`).
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Stored {
    /// This device's app starts.
    #[serde(default)]
    pub starts: u32,
    /// How often each tip's slow way was used.
    #[serde(default, skip_serializing_if = "BTreeMap::is_empty")]
    pub counts: BTreeMap<String, u32>,
    /// When the last bubble showed (ms).
    #[serde(default)]
    pub last: i64,
    /// How often each tip was put away without Got it.
    #[serde(default, skip_serializing_if = "BTreeMap::is_empty")]
    pub snoozes: BTreeMap<String, u32>,
}

impl Stored {
    /// Read from the meta value; anything unreadable is a device that counted nothing.
    #[must_use]
    pub fn parse(value: Option<&str>) -> Self {
        value
            .and_then(|v| serde_json::from_str(v).ok())
            .unwrap_or_default()
    }

    /// The tips whose slow way was used often enough, not `seen` nor shown in this start.
    #[must_use]
    pub fn due(&self, seen: &Map<String, Value>, shown: &BTreeSet<String>) -> Vec<String> {
        TIPS.iter()
            .filter(|(id, after)| {
                !seen.contains_key(*id)
                    && !shown.contains(*id)
                    && self.counts.get(*id).copied().unwrap_or(0) >= *after
            })
            .map(|(id, _)| (*id).to_owned())
            .collect()
    }

    /// Whether a bubble may show now: tips `on`, not the first start, none within [`GAP_MS`].
    #[must_use]
    pub fn allowed(&self, on: bool, now: i64) -> bool {
        on && self.starts >= 2 && now.saturating_sub(self.last) >= GAP_MS
    }

    /// The bubble put away once more: whether it now counts as seen (`snooze`).
    pub fn snooze(&mut self, id: &str) -> bool {
        let n = self.snoozes.get(id).copied().unwrap_or(0) + 1;
        if n > SNOOZES {
            self.snoozes.remove(id);
            true
        } else {
            self.snoozes.insert(id.to_owned(), n);
            false
        }
    }
}

/// What this start knows: the tips shown in it (shown once a start, `due` minus `show`), and
/// the turns, so two events don't lose each other's count.
#[derive(Debug, Clone, Default)]
pub struct Tips {
    shown: Rc<RefCell<BTreeSet<String>>>,
    turns: Rc<Turns>,
}

/// A tip the app knows of (others are ignored, never stored).
fn known(id: &str) -> bool {
    TIPS.iter().any(|(t, _)| *t == id)
}

/// One of [`EXPLAIN`].
fn explains(id: &str) -> bool {
    EXPLAIN.contains(&id)
}

/// Whether the user has what `id` explains already (`usedBefore`): any subtask, or a checklist on
/// another task than `task`.
fn used_before(v: &ViewData, id: &str, task: &str) -> bool {
    if id == EXPLAIN_SUBTASK {
        return v.subtasks.values().any(|kids| !kids.is_empty());
    }
    v.tasks
        .iter()
        .any(|(id, t)| id != task && truthy(t.get("checklistMode")))
}

/// What an event ends in.
struct Ran {
    due: Vec<String>,
    allowed: bool,
    explain: Option<String>,
    /// The settings record's id when it was written.
    wrote: Option<String>,
}

/// Handles an [`Event`] on the engine (its store and the settings record).
pub fn update(
    tips: &Tips,
    screens: &Screens,
    host: &mut sync::Host,
    event: Event,
    fx: &mut Effects<'_>,
) {
    let now = match &event {
        Event::Start { now }
        | Event::Settings { now }
        | Event::Reset { now }
        | Event::Slow { now, .. }
        | Event::Learned { now, .. }
        | Event::Shown { now, .. }
        | Event::Explain { now, .. }
        | Event::Hidden { now, .. } => *now,
    };
    let used = match &event {
        Event::Explain { id, task, .. } => used_before(screens.view(), id, task),
        _ => false,
    };
    let tips = tips.clone();
    host.run_task(now, fx, move |engine| async move {
        let ran = match engine {
            Some(engine) => {
                let turn = tips.turns.turn();
                turn.wait().await;
                run(&engine, &tips, &event, used, now).await
            }
            None => Err("the engine isn't open".to_owned()),
        };
        match ran {
            Ok(Ran {
                due,
                allowed,
                explain,
                wrote,
            }) => {
                let mut out = Vec::new();
                if let Some(id) = wrote {
                    out.push(Effect::Sync(SyncOp::Done {
                        call: Call::Batch {
                            ids: vec![id],
                            undo: None,
                            undid: None,
                        },
                        error: None,
                    }));
                    out.push(Effect::Sync(SyncOp::PushSoon));
                }
                out.push(Effect::Sync(SyncOp::Done {
                    call: Call::Tips {
                        due,
                        allowed,
                        explain,
                    },
                    error: None,
                }));
                out
            }
            Err(e) => vec![Effect::Sync(SyncOp::Done {
                call: Call::Tips {
                    due: Vec::new(),
                    allowed: false,
                    explain: None,
                },
                error: Some(e),
            })],
        }
    });
}

/// The flow; `used`: what an [`Event::Explain`] is about was used before.
async fn run(
    engine: &Rc<Engine>,
    tips: &Tips,
    event: &Event,
    used: bool,
    now: i64,
) -> Result<Ran, String> {
    let e = |e: ensydo_kernel::sync::engine::EngineError| e.to_string();
    let storage = &engine.storage;
    let mut s = Stored::parse(
        storage
            .get_meta(KEY)
            .await
            .map_err(|e| e.to_string())?
            .as_deref(),
    );
    let before = s.clone();
    let fields = settings_fields(engine.as_ref()).await.map_err(e)?;
    let mut seen = fields
        .as_ref()
        .and_then(|f| f.get("tipsSeen"))
        .and_then(Value::as_object)
        .cloned()
        .unwrap_or_default();
    let mut on = fields
        .as_ref()
        .and_then(|f| f.get("tips"))
        .and_then(Value::as_bool)
        .unwrap_or(true);
    // What the event writes: an id learned (merged into tipsSeen as the write finds it), or the
    // reset.
    let mut learned: Option<&str> = None;
    let mut reset = false;
    let mut explain = None;
    match event {
        Event::Start { .. } => s.starts = s.starts.saturating_add(1),
        Event::Slow { id, .. } if known(id) && !seen.contains_key(id) => {
            let n = s.counts.entry(id.clone()).or_default();
            *n = n.saturating_add(1);
        }
        Event::Learned { id, .. } if !seen.contains_key(id) => learned = Some(id),
        Event::Shown { id, .. } => {
            s.last = now;
            tips.shown.borrow_mut().insert(id.clone());
        }
        Event::Explain { id, .. }
            if explains(id)
                && on
                && !seen.contains_key(id)
                && !tips.shown.borrow().contains(id) =>
        {
            if used {
                learned = Some(id);
            } else {
                s.last = now;
                explain = Some(id.clone());
            }
        }
        Event::Hidden { id, .. } if known(id) || explains(id) => {
            // Put away: not again in this start.
            if explains(id) {
                tips.shown.borrow_mut().insert(id.clone());
            }
            if s.snooze(id) && !seen.contains_key(id) {
                learned = Some(id);
            }
        }
        Event::Reset { .. } => {
            s = Stored {
                starts: s.starts,
                ..Stored::default()
            };
            tips.shown.borrow_mut().clear();
            seen.clear();
            on = true;
            reset = true;
        }
        Event::Settings { .. }
        | Event::Slow { .. }
        | Event::Learned { .. }
        | Event::Explain { .. }
        | Event::Hidden { .. } => {}
    }
    if s != before {
        let value = serde_json::to_string(&s).map_err(|e| e.to_string())?;
        storage
            .set_meta(KEY, &value)
            .await
            .map_err(|e| e.to_string())?;
    }
    let wrote = if reset {
        let mut changes = Map::new();
        changes.insert("tipsSeen".to_owned(), Value::Object(Map::new()));
        changes.insert("tips".to_owned(), Value::Bool(true));
        update_settings(engine.as_ref(), &changes)
            .await
            .map_err(e)?;
        Some(settings_record_id(engine.as_ref()).await.map_err(e)?)
    } else if let Some(id) = learned {
        #[expect(clippy::cast_precision_loss, reason = "ms since 1970")]
        let at = Value::String(iso_string(now as f64).map_err(|e| e.to_string())?);
        let mut written = seen.clone();
        update_settings_with(engine.as_ref(), |fields| {
            // The map as the write finds it, so a key a sync pull added since the read stays.
            let mut now_seen = fields
                .get("tipsSeen")
                .and_then(Value::as_object)
                .cloned()
                .unwrap_or_default();
            now_seen.entry(id.to_owned()).or_insert_with(|| at.clone());
            written.clone_from(&now_seen);
            Map::from_iter([("tipsSeen".to_owned(), Value::Object(now_seen))])
        })
        .await
        .map_err(e)?;
        seen = written;
        Some(settings_record_id(engine.as_ref()).await.map_err(e)?)
    } else {
        None
    };
    let due = s.due(&seen, &tips.shown.borrow());
    Ok(Ran {
        due,
        allowed: s.allowed(on, now),
        explain,
        wrote,
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn due_after_enough_slow_uses_unless_seen_or_shown() {
        let s = Stored {
            counts: BTreeMap::from([("swipe".into(), 3), ("add-drag".into(), 2)]),
            ..Stored::default()
        };
        let none = BTreeSet::new();
        assert_eq!(s.due(&Map::new(), &none), vec!["swipe".to_owned()]);
        let seen = json!({"swipe": "2026-12-01T00:00:00.000Z"});
        assert!(s.due(seen.as_object().unwrap(), &none).is_empty());
        assert!(
            s.due(&Map::new(), &BTreeSet::from(["swipe".into()]))
                .is_empty()
        );
    }

    #[test]
    fn allowed_from_the_second_start_once_a_day_and_only_when_on() {
        let mut s = Stored {
            starts: 1,
            ..Stored::default()
        };
        assert!(!s.allowed(true, GAP_MS));
        s.starts = 2;
        assert!(s.allowed(true, GAP_MS));
        assert!(!s.allowed(false, GAP_MS));
        s.last = 1_000;
        assert!(!s.allowed(true, GAP_MS));
        assert!(s.allowed(true, GAP_MS + 1_000));
    }

    #[test]
    fn a_snoozed_tip_counts_as_seen_after_the_last_snooze() {
        let mut s = Stored::default();
        assert!(!s.snooze("swipe"));
        assert!(!s.snooze("swipe"));
        assert!(s.snooze("swipe"));
        assert!(s.snoozes.is_empty());
    }
}
