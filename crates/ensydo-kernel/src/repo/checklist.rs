//! A task's checklist, one change at a time (DR-2: the kernel half of the core's `checklist`
//! Events, docs/decisions/2026-12-21-every-user-change-is-a-core-event.md). The core's Events and
//! the web's checklist editor both call [`change`] with the same [`Change`], so the order of a
//! moved line, a new line's place and what Undo puts back are worked out here once.
//!
//! The lines live in the task's `checklist` map, written entry by entry ([`update_checklist`]).

use indexmap::IndexMap;
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};

use super::gone::find_item;
use super::items::{update_checklist, update_checklist_over};
use super::{Result, fail, fields_of, iso_string, truthy};
use crate::diff3::checkbox;
use crate::ids::new_id;
use crate::merge::Obj;
use crate::order::{order_between, orders_between};
use crate::sync::engine::SyncEngine;
use crate::sync::shell::{Shell, ShellRandom};
use crate::sync::storage::StorageAdapter;
use crate::sync::transport::Transport;
use crate::tasks::reorder;
use crate::view::checklist_items;

/// One change to a task's checklist. Lines are named by their ID in the task's `checklist`.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(tag = "op", rename_all = "camelCase")]
pub enum Change {
    /// A new line saying `text` (trimmed), right after the open line `after`, or after all the
    /// lines when none (or it's gone). `line`: its ID, when the shell picked one to show it at
    /// once and type into (the web's Enter on a line); none: a new one, and nothing when `text`
    /// is empty.
    Add {
        /// What it says.
        text: String,
        /// The open line it goes after.
        #[serde(default)]
        after: Option<String>,
        /// Its ID.
        #[serde(default)]
        line: Option<String>,
    },
    /// A line's box: ticked (`done`) or unticked.
    Tick {
        /// The line.
        line: String,
        /// Ticked.
        done: bool,
    },
    /// A line's text, as typed (one line: a line break becomes a space). Empty stays an empty
    /// line; deleting it is [`Change::Delete`].
    Edit {
        /// The line.
        line: String,
        /// The new text.
        text: String,
    },
    /// An open line dragged to place `to` among the open lines (counted without it). Done lines
    /// don't move: they stay under the open ones.
    Move {
        /// The line.
        line: String,
        /// Its new place, 0 the first.
        to: usize,
    },
    /// Deletes a line (`deletedAt`); [`Change::Restore`] is its Undo.
    Delete {
        /// The line.
        line: String,
    },
    /// Puts a deleted line back where it was: the Undo of [`Change::Delete`].
    Restore {
        /// The line.
        line: String,
    },
}

impl Change {
    /// The line it's about; none for an [`Change::Add`] without an ID.
    #[must_use]
    pub fn line(&self) -> Option<&str> {
        match self {
            Self::Add { line, .. } => line.as_deref(),
            Self::Tick { line, .. }
            | Self::Edit { line, .. }
            | Self::Move { line, .. }
            | Self::Delete { line }
            | Self::Restore { line } => Some(line),
        }
    }
}

/// The task's stored fields, unless it's gone or no task. Of a task moved meanwhile, those where
/// it is now, which is where the write goes too. One in the trash has them too: another device may
/// delete it while its card is open here, and what's typed then stays with it, as its title and
/// notes do.
async fn task_fields<St: StorageAdapter, T: Transport, Sh: Shell>(
    engine: &SyncEngine<St, T, Sh>,
    id: &str,
) -> Result<Option<Obj>> {
    Ok(find_item(engine, id)
        .await?
        .and_then(|r| r.payload)
        .map(|p| fields_of(&p).clone()))
}

fn text_of(line: &Obj) -> &str {
    line.get("text").and_then(Value::as_str).unwrap_or("")
}

fn order_of(line: &Obj) -> Option<&str> {
    line.get("order").and_then(Value::as_str)
}

/// A checklist's line that goes into the notes of a task whose checklist was turned into text.
struct Noted {
    /// What it said there; `None`: it isn't there yet.
    was: Option<String>,
    text: String,
    done: bool,
}

/// A line's text as its box in the notes has it: no line breaks, which would end the box.
fn boxed(text: &str) -> String {
    let text = text.replace(['\r', '\n', '\u{2028}', '\u{2029}'], " ");
    text.trim().to_owned()
}

/// The notes with `line`: in its box, of several saying the same rather one ticked as it is, else
/// after everything. A line that wasn't there never takes another's box: the same words can be
/// somebody else's line.
fn in_notes(notes: &str, line: &Noted) -> String {
    let mut lines: Vec<String> = notes.split('\n').map(str::to_owned).collect();
    let was = line.was.as_deref().filter(|was| !was.is_empty());
    let says = |l: &str, done: Option<bool>| {
        checkbox(l).is_some_and(|(d, t)| was == Some(t.trim()) && done.is_none_or(|done| done == d))
    };
    let at = lines.iter().position(|l| says(l, Some(line.done)));
    let at = at.or_else(|| lines.iter().position(|l| says(l, None)));
    if let Some(old) = at.and_then(|at| lines.get_mut(at)) {
        let kept = old.len() - checkbox(old).map_or(0, |(_, t)| t.len());
        old.truncate(kept);
        old.push_str(&line.text);
        return lines.join("\n");
    }
    let notes = notes.trim_end();
    let apart = match notes.rsplit('\n').next() {
        None | Some("") => "",
        Some(last) if checkbox(last).is_some() => "\n",
        Some(_) => "\n\n",
    };
    let tick = if line.done { 'x' } else { ' ' };
    format!("{notes}{apart}- [{tick}] {}", line.text)
}

fn id_of(line: &Obj) -> Option<&str> {
    line.get("id").and_then(Value::as_str)
}

/// Applies `change` to task `id`'s checklist at `now` (ms). Returns the line it wrote, or none
/// when there was nothing to do: the task is gone, the line isn't there (or no longer, or not
/// deleted for a Restore), an Add of nothing or to a task without a checklist, a Move to where
/// the line is already, an Edit to the same text.
///
/// # Errors
/// An order key that can't be worked with; the engine's.
pub async fn change<St: StorageAdapter, T: Transport, Sh: Shell>(
    engine: &SyncEngine<St, T, Sh>,
    id: &str,
    change: &Change,
    now: f64,
) -> Result<Option<String>> {
    let Some(stored) = task_fields(engine, id).await? else {
        return Ok(None);
    };
    let map = stored.get("checklist").and_then(Value::as_object);
    // As the card shows them: open lines first, each by order; deleted ones left out.
    let lines: Vec<Obj> = checklist_items(map)
        .into_iter()
        .filter_map(|v| match v {
            Value::Object(o) => Some(o),
            _ => None,
        })
        .collect();
    let find = |line: &str| lines.iter().find(|l| id_of(l) == Some(line));
    let order_err = |e: crate::order::OrderError| fail(e.0);
    // Turned into text meanwhile, by another device or just now: what was typed in a line goes to
    // the notes, where the others went. The line is kept as they are, deleted, so typing on in it
    // and doing the same again after a reload find it (wfgdxuBA).
    let as_text = !truthy(stored.get("checklistMode"));
    let mut noted: Option<Noted> = None;
    let mut changes: IndexMap<String, Obj> = IndexMap::new();
    let one = |changes: &mut IndexMap<String, Obj>, line: &str, k: &str, v: Value| {
        let mut c = Obj::new();
        c.insert(k.into(), v);
        changes.insert(line.to_owned(), c);
    };
    let written = match change {
        Change::Add { text, after, line } => {
            let text = text.trim();
            if text.is_empty() && line.is_none() {
                return Ok(None);
            }
            let open: Vec<&Obj> = lines.iter().filter(|l| !truthy(l.get("done"))).collect();
            let at = after
                .as_deref()
                .and_then(|a| open.iter().position(|l| id_of(l) == Some(a)));
            let order = match at.and_then(|i| Some((i, *open.get(i)?))) {
                Some((i, prev)) => {
                    let before = order_of(prev);
                    let next = open.get(i + 1).and_then(|l| order_of(l));
                    order_between(before, next.filter(|n| Some(*n) > before))
                }
                None => {
                    let last = lines.iter().filter_map(|l| order_of(l)).max();
                    orders_between(last, None, 1).map(|mut v| v.pop().unwrap_or_default())
                }
            }
            .map_err(order_err)?;
            let line = match line {
                Some(l) if map.is_none_or(|m| !m.contains_key(l)) => l.clone(),
                Some(_) => return Ok(None),
                None => new_id(&mut ShellRandom(&engine.shell)),
            };
            let mut c = Obj::new();
            c.insert("text".into(), json!(text));
            c.insert("done".into(), Value::Null);
            c.insert("order".into(), json!(order));
            if as_text {
                c.insert("deletedAt".into(), json!(iso_string(now)?));
                noted = Some(Noted {
                    was: None,
                    text: boxed(text),
                    done: false,
                });
            }
            changes.insert(line.clone(), c);
            line
        }
        Change::Tick { line, done } => {
            let Some(l) = find(line) else { return Ok(None) };
            if truthy(l.get("done")) == *done {
                return Ok(None);
            }
            let v = if *done {
                json!(iso_string(now)?)
            } else {
                Value::Null
            };
            one(&mut changes, line, "done", v);
            line.clone()
        }
        Change::Edit { line, text } => {
            let gone = || map?.get(line)?.get("fields")?.as_object();
            let Some(l) = find(line).or_else(|| gone().filter(|_| as_text)) else {
                return Ok(None);
            };
            let text = text.replace(['\r', '\n'], " ");
            if text_of(l) == text {
                return Ok(None);
            }
            // Emptied, its box stays as it is: what's typed next goes in its place.
            if as_text && text.trim().is_empty() {
                return Ok(None);
            }
            one(&mut changes, line, "text", json!(text));
            if as_text {
                let live = !truthy(l.get("deletedAt"));
                noted = Some(Noted {
                    was: (!live).then(|| boxed(text_of(l))),
                    text: boxed(&text),
                    done: truthy(l.get("done")),
                });
                // One the device that made it text hadn't heard of: in the notes now, as the others.
                if let Some(c) = changes.get_mut(line).filter(|_| live) {
                    c.insert("deletedAt".into(), json!(iso_string(now)?));
                }
            }
            line.clone()
        }
        Change::Move { line, to } => {
            let open: Vec<(&str, &str)> = lines
                .iter()
                .filter(|l| !truthy(l.get("done")))
                .filter_map(|l| Some((id_of(l)?, order_of(l).unwrap_or(""))))
                .collect();
            if !open.iter().any(|l| l.0 == line) {
                return Ok(None);
            }
            #[expect(clippy::cast_precision_loss, reason = "a checklist's length")]
            let updates =
                reorder(&open, line, (*to).min(open.len() - 1) as f64).map_err(order_err)?;
            if updates.is_empty() {
                return Ok(None);
            }
            for (l, order) in updates {
                one(&mut changes, &l, "order", json!(order));
            }
            line.clone()
        }
        Change::Delete { line } => {
            if find(line).is_none() {
                return Ok(None);
            }
            one(&mut changes, line, "deletedAt", json!(iso_string(now)?));
            line.clone()
        }
        Change::Restore { line } => {
            let deleted = map
                .and_then(|m| m.get(line))
                .and_then(|e| e.get("fields"))
                .is_some_and(|f| truthy(f.get("deletedAt")));
            if !deleted {
                return Ok(None);
            }
            one(&mut changes, line, "deletedAt", Value::Null);
            line.clone()
        }
    };
    match noted.filter(|n| !n.text.is_empty() && n.was.as_ref() != Some(&n.text)) {
        Some(line) => {
            let body = |notes: &str| in_notes(notes, &line);
            update_checklist_over(engine, id, &changes, &Obj::new(), &body, now).await?;
        }
        None => update_checklist(engine, id, &changes, now).await?,
    }
    Ok(Some(written))
}
