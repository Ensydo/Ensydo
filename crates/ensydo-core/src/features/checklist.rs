//! The checklist on a task's card: turning its notes into a checklist and back
//! (`checklist.svelte.ts` `toggleChecklist`, `apps/web/src/lib/checklist.ts`), and adding,
//! ticking, editing, moving and deleting a line, with Undo.
//!
//! The lines live in the task's `checklist` map, written entry by entry
//! ([`update_checklist_over`]); the mode is the task's `checklistMode`. A change to one line is the
//! kernel's [`checklist::change`], which the web's checklist editor calls with the same input
//! (DR-2, docs/decisions/2026-12-21-every-user-change-is-a-core-event.md).

use std::rc::Rc;

use ensydo_kernel::ids::new_id;
use ensydo_kernel::js::truthy;
use ensydo_kernel::merge::{Obj, merge_typed};
use ensydo_kernel::order::orders_between;
use ensydo_kernel::repo::checklist::{self, Change};
use ensydo_kernel::repo::gone::id_here;
use ensydo_kernel::repo::iso_string;
use ensydo_kernel::repo::items::update_checklist_over;
use ensydo_kernel::sync::engine::Save;
use ensydo_kernel::sync::shell::ShellRandom;
use ensydo_kernel::sync::storage::StorageAdapter as _;
use ensydo_kernel::view::checklist_items;
use indexmap::IndexMap;
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};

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
            Self::Add { text, after, .. } => Change::Add {
                text,
                after,
                line: None,
            },
            Self::Tick { line, done, .. } => Change::Tick { line, done },
            Self::Edit { line, text, .. } => Change::Edit { line, text },
            Self::Move { line, to, .. } => Change::Move { line, to },
            Self::Delete { line, .. } => Change::Delete { line },
            Self::Restore { line, .. } => Change::Restore { line },
        })
    }
}

/// A line taken out of the notes: its text and whether its box was ticked.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Line {
    /// The text, trimmed.
    pub text: String,
    /// The box was ticked (`[x]`).
    pub done: bool,
}

/// One Markdown checkbox line (`/^\s*[-*+]\s+\[([ xX])\][ \t]?(.*)$/`): (ticked, text).
fn checkbox(line: &str) -> Option<(bool, &str)> {
    // JS's `.` stops at these and `$` has no `m` flag: such a line is no box on the web.
    if line.contains(['\r', '\u{2028}', '\u{2029}']) {
        return None;
    }
    let rest = line.trim_start();
    let rest = rest.strip_prefix(['-', '*', '+'])?;
    let after = rest.trim_start();
    if after.len() == rest.len() {
        return None;
    }
    let mut chars = after.strip_prefix('[')?.chars();
    let done = match chars.next()? {
        ' ' => false,
        'x' | 'X' => true,
        _ => return None,
    };
    let rest = chars.as_str().strip_prefix(']')?;
    let rest = rest.strip_prefix([' ', '\t']).unwrap_or(rest);
    Some((done, rest))
}

/// `splitChecklist`: the notes' checkbox lines become checklist lines (empty boxes are
/// dropped); the rest, trimmed, stays the notes.
#[must_use]
pub fn split_checklist(body: &str) -> (String, Vec<Line>) {
    let mut items = Vec::new();
    let mut rest = Vec::new();
    for line in body.split('\n') {
        match checkbox(line) {
            None => rest.push(line),
            Some((done, text)) if !text.trim().is_empty() => items.push(Line {
                text: text.trim().to_owned(),
                done,
            }),
            Some(_) => {}
        }
    }
    (rest.join("\n").trim().to_owned(), items)
}

/// `joinChecklist`: the lines (as the view lists them) go to the end of the notes as Markdown
/// checkbox lines, after a blank line; empty lines are left out.
#[must_use]
pub fn join_checklist(body: &str, items: &[Line]) -> String {
    let lines = items
        .iter()
        .filter(|i| !i.text.trim().is_empty())
        .map(|i| format!("- [{}] {}", if i.done { 'x' } else { ' ' }, i.text))
        .collect::<Vec<_>>()
        .join("\n");
    [body.trim_end(), lines.as_str()]
        .into_iter()
        .filter(|s| !s.is_empty())
        .collect::<Vec<_>>()
        .join("\n\n")
}

/// A note has no checklist (its card shows no toggle).
fn is_note(stored: &Obj) -> bool {
    stored.get("kind").and_then(Value::as_str) == Some("note")
}

/// Handles an [`Event`]: starts the write on the engine.
pub fn update(host: &mut sync::Host, event: Event, fx: &mut Effects<'_>) {
    let now = event.at().0;
    host.run_edit(now, fx, move |engine| async move {
        let mut id = event.at().1.to_owned();
        let done = match engine {
            Some(engine) => {
                // Said first, as for a save of the notes: also after one that failed, or when this
                // does, what was typed isn't lost.
                let typed = match &event {
                    Event::Mode {
                        body: Some(body),
                        was: Some(was),
                        ..
                    } => Some(engine.typing(&id, "body", was, body)),
                    _ => None,
                };
                match id_here(&engine, &id).await {
                    Ok(here) => {
                        id = here;
                        run(&engine, &id, &event, typed.as_ref()).await
                    }
                    Err(e) => Err(e.to_string()),
                }
            }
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

/// The engine task: true when it wrote the task. `typed`: the notes as the card has them, when it
/// said what they were written over.
async fn run(
    engine: &Rc<Engine>,
    id: &str,
    event: &Event,
    typed: Option<&Save>,
) -> Result<bool, String> {
    let engine = engine.as_ref();
    let err = |e: ensydo_kernel::sync::engine::EngineError| e.to_string();
    let (now, _) = event.at();
    #[expect(
        clippy::cast_precision_loss,
        reason = "ms since 1970 fit an f64 exactly"
    )]
    if let Some(change) = event.change() {
        return checklist::change(engine, id, &change, now as f64)
            .await
            .map(|line| line.is_some())
            .map_err(err);
    }
    let record = engine.storage.get(id).await.map_err(|e| e.to_string())?;
    let Some(stored) = record
        .and_then(|r| r.payload)
        .filter(|p| p.get("type").and_then(Value::as_str) == Some("item"))
        .and_then(|p| p.get("fields").and_then(Value::as_object).cloned())
        .filter(|f| !truthy(f.get("deletedAt")))
    else {
        return Ok(false);
    };
    #[expect(
        clippy::cast_precision_loss,
        reason = "ms since 1970 fit an f64 exactly"
    )]
    let at = now as f64;
    let stamp = iso_string(at).map_err(err)?;
    let lines = checklist_items(stored.get("checklist").and_then(Value::as_object));
    let notes = stored.get("body").and_then(Value::as_str).unwrap_or("");
    // What came in since the card's text was written from is split or joined along with it.
    let whole = |notes: &str| match (typed, event) {
        (Some(typed), _) => engine.typed_over(typed, id, Some(&json!(notes))),
        (None, Event::Mode { body: Some(b), .. }) => b.clone(),
        _ => notes.to_owned(),
    };
    let body = whole(notes);
    let body = body.as_str();
    let mode = truthy(stored.get("checklistMode"));
    let last = lines
        .iter()
        .filter_map(|l| l.get("order").and_then(Value::as_str))
        .max()
        .map(str::to_owned);
    let mut changes: IndexMap<String, Obj> = IndexMap::new();
    let mut fields = Obj::new();
    let made = match event {
        Event::Mode { on: true, .. } => {
            if mode || is_note(&stored) {
                return Ok(false);
            }
            let (rest, items) = split_checklist(body);
            let orders =
                orders_between(last.as_deref(), None, items.len()).map_err(|e| e.to_string())?;
            for (item, order) in items.iter().zip(orders) {
                let mut c = Obj::new();
                c.insert("text".into(), json!(item.text));
                c.insert(
                    "done".into(),
                    if item.done { json!(stamp) } else { Value::Null },
                );
                c.insert("order".into(), json!(order));
                changes.insert(new_id(&mut ShellRandom(&engine.shell)), c);
            }
            fields.insert("checklistMode".into(), json!(true));
            rest
        }
        Event::Mode { on: false, .. } => {
            if !mode {
                return Ok(false);
            }
            let items: Vec<Line> = lines
                .iter()
                .map(|l| Line {
                    text: l
                        .get("text")
                        .and_then(Value::as_str)
                        .unwrap_or("")
                        .to_owned(),
                    done: truthy(l.get("done")),
                })
                .collect();
            for l in &lines {
                if let Some(lid) = l.get("id").and_then(Value::as_str) {
                    let mut c = Obj::new();
                    c.insert("deletedAt".into(), json!(stamp));
                    changes.insert(lid.to_owned(), c);
                }
            }
            fields.insert("checklistMode".into(), json!(false));
            join_checklist(body, &items)
        }
        // One line's change: the kernel's, above.
        _ => return Ok(false),
    };
    // One write: cut between two, the lines would be in both places or in neither.
    // Made again from the notes as the write finds them: a line that came in meanwhile stays, and
    // one that came with the save before this one goes where this put it.
    let made = |notes: &str| merge_typed(&whole(notes), body, &made).0;
    update_checklist_over(engine, id, &changes, &fields, &made, at)
        .await
        .map_err(err)?;
    if let Some(typed) = typed {
        engine.typed_stored(typed);
    }
    Ok(true)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn line(text: &str, done: bool) -> Line {
        Line {
            text: text.to_owned(),
            done,
        }
    }

    #[test]
    fn takes_checkbox_lines_out_of_the_notes_and_puts_them_back() {
        let (body, items) =
            split_checklist("Shop on the way home\n- [ ] milk\n* [x] eggs\n\nnot a box");
        assert_eq!(body, "Shop on the way home\n\nnot a box");
        assert_eq!(items, vec![line("milk", false), line("eggs", true)]);
        let back = join_checklist(&body, &items);
        assert_eq!(
            back,
            "Shop on the way home\n\nnot a box\n\n- [ ] milk\n- [x] eggs"
        );
        assert_eq!(join_checklist("", &[line("milk", false)]), "- [ ] milk");
    }

    #[test]
    fn leaves_empty_lines_out_both_ways() {
        assert_eq!(
            join_checklist("", &[line("milk", false), line(" ", false)]),
            "- [ ] milk"
        );
        assert_eq!(
            split_checklist("- [ ] milk\n- [ ] \n- [ ]"),
            (String::new(), vec![line("milk", false)])
        );
    }

    #[test]
    fn needs_a_space_after_the_bullet_and_a_known_box() {
        assert_eq!(split_checklist("-[ ] a").1, vec![]);
        assert_eq!(split_checklist("- [y] a").1, vec![]);
        assert_eq!(split_checklist("  + [X]\tb").1, vec![line("b", true)]);
        assert_eq!(split_checklist("- [ ] a\r").1, vec![]);
    }
}
