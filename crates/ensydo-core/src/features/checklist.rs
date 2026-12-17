//! The checklist on a task's card: turning its notes into a checklist and back, and ticking a
//! line (`checklist.svelte.ts` `toggleChecklist`, `apps/web/src/lib/checklist.ts`).
//!
//! The lines live in the task's `checklist` map, written entry by entry
//! ([`update_checklist`]); the mode is the task's `checklistMode`.

use std::rc::Rc;

use ensydo_kernel::ids::new_id;
use ensydo_kernel::js::truthy;
use ensydo_kernel::merge::Obj;
use ensydo_kernel::order::orders_between;
use ensydo_kernel::repo::iso_string;
use ensydo_kernel::repo::items::{update_checklist, update_item};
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
    },
    /// Add an item: a line saying `text` (trimmed; nothing when empty) after task `id`'s others.
    Add {
        /// The time (ms).
        now: i64,
        /// The task.
        id: String,
        /// What it says.
        text: String,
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
    let now = match &event {
        Event::Mode { now, .. } | Event::Add { now, .. } | Event::Tick { now, .. } => *now,
    };
    host.run_task(now, fx, move |engine| async move {
        let (id, done) = match &event {
            Event::Mode { id, .. } | Event::Add { id, .. } | Event::Tick { id, .. } => (
                id.clone(),
                match engine {
                    Some(engine) => run(&engine, &event).await,
                    None => Err("the engine isn't open".to_owned()),
                },
            ),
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

/// The engine task: true when it wrote the task.
async fn run(engine: &Rc<Engine>, event: &Event) -> Result<bool, String> {
    let engine = engine.as_ref();
    let err = |e: ensydo_kernel::sync::engine::EngineError| e.to_string();
    let (Event::Mode { now, id, .. } | Event::Add { now, id, .. } | Event::Tick { now, id, .. }) =
        event;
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
    let at = *now as f64;
    let stamp = iso_string(at).map_err(err)?;
    let lines = checklist_items(stored.get("checklist").and_then(Value::as_object));
    let body = match event {
        Event::Mode { body: Some(b), .. } => b.as_str(),
        _ => stored.get("body").and_then(Value::as_str).unwrap_or(""),
    };
    let mode = truthy(stored.get("checklistMode"));
    let last = lines
        .iter()
        .filter_map(|l| l.get("order").and_then(Value::as_str))
        .max()
        .map(str::to_owned);
    let mut changes: IndexMap<String, Obj> = IndexMap::new();
    let mut fields = Obj::new();
    match event {
        Event::Tick { line, done, .. } => {
            if !lines
                .iter()
                .any(|l| l.get("id").and_then(Value::as_str) == Some(line))
            {
                return Ok(false);
            }
            let mut c = Obj::new();
            c.insert(
                "done".into(),
                if *done { json!(stamp) } else { Value::Null },
            );
            changes.insert(line.clone(), c);
        }
        Event::Add { text, .. } => {
            let text = text.trim();
            if text.is_empty() || !mode || is_note(&stored) {
                return Ok(false);
            }
            let order = orders_between(last.as_deref(), None, 1)
                .map_err(|e| e.to_string())?
                .pop()
                .ok_or("no order")?;
            let mut c = Obj::new();
            c.insert("text".into(), json!(text));
            c.insert("done".into(), Value::Null);
            c.insert("order".into(), json!(order));
            changes.insert(new_id(&mut ShellRandom(&engine.shell)), c);
        }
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
            fields.insert("body".into(), json!(rest));
            fields.insert("checklistMode".into(), json!(true));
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
            fields.insert("body".into(), json!(join_checklist(body, &items)));
            fields.insert("checklistMode".into(), json!(false));
        }
    }
    if !changes.is_empty() {
        update_checklist(engine, id, &changes, at)
            .await
            .map_err(err)?;
    }
    if !fields.is_empty() {
        update_item(engine, id, fields).await.map_err(err)?;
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
