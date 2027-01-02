//! A task's checklist, one change at a time (DR-2: the kernel half of the core's `checklist`
//! Events, docs/decisions/2026-12-21-every-user-change-is-a-core-event.md). The core's Events and
//! the web's checklist editor both call [`change`] with the same [`Change`], and [`set_mode`], so
//! the order of a moved line, a new line's place, what Undo puts back and what the notes become
//! are worked out here once.
//!
//! The lines live in the task's `checklist` map, written entry by entry
//! ([`update_checklist`](super::items::update_checklist)).

use std::collections::BTreeMap;

use indexmap::IndexMap;
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};

use super::gone::find_item;
use super::items::update_checklist_from;
use super::write::is_pruned;
use super::{Result, fail, fields_of, iso_string, truthy};
use crate::diff3::checkbox;
use crate::ids::new_id;
use crate::late_lines::{Noted, alone, box_of, boxed, in_notes};
use crate::link_titles::with_link_titles;
use crate::merge::{Obj, merge_typed};
use crate::order::{order_between, orders_between};
use crate::sync::engine::SyncEngine;
use crate::sync::shell::{Shell, ShellRandom};
use crate::sync::storage::StorageAdapter;
use crate::sync::transport::Transport;
use crate::tasks::{is_note, reorder};
use crate::view::checklist_items;

/// One change to a task's checklist. Lines are named by their ID in the task's `checklist`.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(tag = "op", rename_all = "camelCase")]
pub enum Change {
    /// A new line saying `text` (trimmed), right after the open line `after`, or after all the
    /// lines when none (or it's gone); `first`: above them all. `line`: its ID, when the shell
    /// picked one to show it at once and type into (the web's Enter on a line); none: a new one,
    /// and nothing when `text` is empty.
    Add {
        /// What it says.
        text: String,
        /// The open line it goes after.
        #[serde(default)]
        after: Option<String>,
        /// Before the first open line.
        #[serde(default, skip_serializing_if = "std::ops::Not::not")]
        first: bool,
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
    for _ in 0..TRIES {
        let Some(stored) = task_fields(engine, id).await? else {
            return Ok(None);
        };
        let Some(plan) = plan(engine, &stored, change, now)? else {
            return Ok(None);
        };
        let line = plan
            .noted
            .filter(|n| !n.text.is_empty() && n.was.as_ref() != Some(&n.text));
        let notes = line.map(|line| move |notes: &str| in_notes(notes, &line));
        let body = notes.as_ref().map(|f| f as &dyn Fn(&str) -> String);
        let also = Obj::new();
        if update_checklist_from(engine, id, &stored, &plan.changes, &also, body, now).await? {
            return Ok(Some(plan.line));
        }
    }
    Err(fail(BUSY.to_owned()))
}

/// Which lines get their links' titles ([`title_links`]).
#[derive(Debug, Clone)]
pub enum Titled {
    /// A new task's: all that still say one of these.
    Saying(Vec<String>),
    /// The one just written, if it still says `text`. Without an `id` (just added): the last open
    /// one that says so, where lines are added.
    One {
        /// The line.
        id: Option<String>,
        /// What it says.
        text: String,
    },
}

/// Puts pages' `titles` (by address) into task `id`'s lines that `which` names, as its title and
/// notes get them ([`with_link_titles`]): only links still written as their address
/// change. Returns whether anything was written: not in a task that's gone or in the trash, nor in a
/// line written on since.
///
/// # Errors
/// As [`change`].
pub async fn title_links<St: StorageAdapter, T: Transport, Sh: Shell>(
    engine: &SyncEngine<St, T, Sh>,
    id: &str,
    which: &Titled,
    titles: &BTreeMap<String, String>,
    now: f64,
) -> Result<bool> {
    for _ in 0..TRIES {
        let Some(stored) = task_fields(engine, id).await? else {
            return Ok(false);
        };
        if truthy(stored.get("deletedAt")) {
            return Ok(false);
        }
        let map = stored.get("checklist").and_then(Value::as_object);
        let lines = checklist_items(map);
        let lines = || lines.iter().filter_map(Value::as_object);
        let found: Vec<&Obj> = match which {
            Titled::Saying(texts) => lines()
                .filter(|l| texts.iter().any(|t| t == text_of(l)))
                .collect(),
            Titled::One { id: Some(id), text } => lines()
                .filter(|l| id_of(l) == Some(id) && text_of(l) == text)
                .collect(),
            Titled::One { id: None, text } => lines()
                .rfind(|l| !truthy(l.get("done")) && text_of(l) == text)
                .into_iter()
                .collect(),
        };
        let changes: IndexMap<String, Obj> = found
            .into_iter()
            .filter_map(|l| {
                let was = text_of(l);
                let next = with_link_titles(was, titles);
                let mut c = Obj::new();
                c.insert("text".into(), json!(next));
                (next != was).then_some((id_of(l)?.to_owned(), c))
            })
            .collect();
        if changes.is_empty() {
            return Ok(false);
        }
        if update_checklist_from(engine, id, &stored, &changes, &Obj::new(), None, now).await? {
            return Ok(true);
        }
    }
    Err(fail(BUSY.to_owned()))
}

/// How often a change is worked out again because the checklist changed before it was written.
const TRIES: usize = 20;
const BUSY: &str = "the checklist keeps changing";

/// What a [`Change`] does to the lines as they're stored.
struct Plan {
    changes: IndexMap<String, Obj>,
    /// What goes into the notes of a checklist that became text.
    noted: Option<Noted>,
    /// The line it's about.
    line: String,
}

/// Works out `change` on a task's fields; none when there's nothing to do.
fn plan<St: StorageAdapter, T: Transport, Sh: Shell>(
    engine: &SyncEngine<St, T, Sh>,
    stored: &Obj,
    change: &Change,
    now: f64,
) -> Result<Option<Plan>> {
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
        Change::Add {
            text,
            after,
            first,
            line,
        } => {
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
                None => match open.first().filter(|_| *first) {
                    Some(top) => order_between(None, order_of(top)),
                    None => {
                        let last = lines.iter().filter_map(|l| order_of(l)).max();
                        orders_between(last, None, 1).map(|mut v| v.pop().unwrap_or_default())
                    }
                },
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
                    alone: false,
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
                    was: (!live).then(|| box_of(stored, line)).flatten(),
                    alone: alone(stored, line),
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
            // Undone after the checklist became text: back in the notes, where the others are, unless
            // it's there already. As a line, nobody would see it.
            if as_text {
                let text = map
                    .and_then(|m| m.get(line))
                    .and_then(|e| e.get("fields"))
                    .and_then(Value::as_object);
                let words = text
                    .map(|l| text_of(l).trim().to_owned())
                    .unwrap_or_default();
                if words.is_empty() || box_of(stored, line).is_some() {
                    return Ok(None);
                }
                noted = Some(Noted {
                    was: None,
                    alone: false,
                    text: boxed(&words),
                    done: text.is_some_and(|l| truthy(l.get("done"))),
                });
                one(&mut changes, line, "deletedAt", json!(iso_string(now)?));
            } else {
                one(&mut changes, line, "deletedAt", Value::Null);
            }
            line.clone()
        }
    };
    Ok(Some(Plan {
        changes,
        noted,
        line: written,
    }))
}

/// A line taken out of the notes: its text and whether its box was ticked.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Line {
    /// The text, trimmed.
    pub text: String,
    /// The box was ticked (`[x]`).
    pub done: bool,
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

/// A task's notes becoming a checklist, or its checklist going back to the end of its notes.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Mode {
    /// Whether the task becomes a checklist.
    pub on: bool,
    /// The notes as the card's editor has them (what was typed and not written yet included);
    /// none: the stored ones.
    #[serde(default)]
    pub body: Option<String>,
    /// The notes that `body` was written over, so that lines another device wrote since stay;
    /// none: what's stored is what they were written over.
    #[serde(default)]
    pub was: Option<String>,
    /// The IDs the shell picked for the new lines, to show them at once; a line that isn't among
    /// them gets a new one, and one the checklist had before it became text its old one.
    #[serde(default)]
    pub lines: Vec<Picked>,
}

/// The ID a shell picked for a new line ([`Mode::lines`]).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct Picked {
    /// The ID.
    pub id: String,
    /// What the line says.
    pub text: String,
}

/// Turns task `id`'s notes into a checklist or its checklist into notes, at `now` (ms). It goes by
/// what's stored, not by what the card shows: a line that came in just before isn't on the screen
/// yet, and made from the screen it stayed in a checklist nobody sees, or lost its new words
/// (eSh4AABt). A task that is that already, or a note, which has no checklist, still gets what was
/// typed in its notes. Returns the ID of the task it wrote (where the task is now), or none when
/// there was nothing to do.
///
/// # Errors
/// An order key that can't be worked with; the engine's.
pub async fn set_mode<St: StorageAdapter, T: Transport, Sh: Shell>(
    engine: &SyncEngine<St, T, Sh>,
    id: &str,
    mode: &Mode,
    now: f64,
) -> Result<Option<String>> {
    // Said first, as for a save of the notes: also after one that failed, or when this does, what
    // was typed isn't lost.
    let typed = match (&mode.body, &mode.was) {
        (Some(body), Some(was)) => Some(engine.typing(id, "body", was, body)),
        _ => None,
    };
    for _ in 0..TRIES {
        let Some((id, stored, mut taken_out)) = find_item(engine, id).await?.and_then(|r| {
            let payload = r.payload?;
            Some((r.id, fields_of(&payload).clone(), taken_out(&payload, now)))
        }) else {
            return Ok(None);
        };
        let already = truthy(stored.get("checklistMode")) == mode.on;
        if already || (mode.on && is_note(&stored)) {
            let Some(typed) = &typed else {
                return Ok(None);
            };
            // Nothing to switch, but what was typed comes with this alone.
            let whole = |notes: &str| engine.typed_over(typed, &id, Some(&json!(notes)));
            let notes = stored.get("body").and_then(Value::as_str).unwrap_or("");
            // Its lines are there: this very change is stored, and what was typed with it.
            let is_line = |id: &str| stored.get("checklist").is_some_and(|c| c.get(id).is_some());
            let itself = already && mode.lines.iter().any(|l| is_line(&l.id));
            let on = already && mode.on;
            if itself || whole(notes) == notes || (on && came_back(&stored, &whole(notes))) {
                return Ok(None);
            }
            let (none, also) = (IndexMap::new(), Obj::new());
            if !update_checklist_from(engine, &id, &stored, &none, &also, Some(&whole), now).await?
            {
                continue;
            }
            engine.typed_stored(typed);
            return Ok(Some(id));
        }
        let stamp = iso_string(now)?;
        let lines = checklist_items(stored.get("checklist").and_then(Value::as_object));
        let lines: Vec<&Obj> = lines.iter().filter_map(Value::as_object).collect();
        // What came in since the card's text was written from is split or joined along with it.
        let whole = |notes: &str| match (&typed, &mode.body) {
            (Some(typed), _) => engine.typed_over(typed, &id, Some(&json!(notes))),
            (None, Some(body)) => body.clone(),
            _ => notes.to_owned(),
        };
        let body = whole(stored.get("body").and_then(Value::as_str).unwrap_or(""));
        let mut changes: IndexMap<String, Obj> = IndexMap::new();
        let made = if mode.on {
            let (rest, items) = split_checklist(&body);
            let last = lines.iter().filter_map(|l| order_of(l)).max();
            let orders = orders_between(last, None, items.len()).map_err(|e| fail(e.0))?;
            let mut picked = mode.lines.clone();
            for (item, order) in items.iter().zip(orders) {
                let same = |l: &TakenOut| l.text == item.text;
                let ticked = |l: &TakenOut| same(l) && l.done == item.done;
                let at = taken_out.iter().position(ticked);
                if let Some(at) = at.or_else(|| taken_out.iter().position(same)) {
                    let old = taken_out.remove(at);
                    let mut back = Obj::from_iter([
                        ("deletedAt".to_owned(), Value::Null),
                        ("order".to_owned(), json!(order)),
                    ]);
                    if old.done != item.done {
                        let done = if item.done { json!(stamp) } else { Value::Null };
                        back.insert("done".into(), done);
                    }
                    changes.insert(old.id, back);
                    continue;
                }
                let line = match picked.iter().position(|p| p.text == item.text) {
                    Some(at) => picked.remove(at).id,
                    None => new_id(&mut ShellRandom(&engine.shell)),
                };
                let done = if item.done { json!(stamp) } else { Value::Null };
                let values = [
                    ("text", json!(item.text)),
                    ("done", done),
                    ("order", json!(order)),
                ];
                changes.insert(
                    line,
                    values.into_iter().map(|(k, v)| (k.into(), v)).collect(),
                );
            }
            rest
        } else {
            let mut items = Vec::new();
            for l in &lines {
                items.push(Line {
                    text: text_of(l).to_owned(),
                    done: truthy(l.get("done")),
                });
                if let Some(line) = id_of(l) {
                    let gone = Obj::from_iter([("deletedAt".to_owned(), json!(stamp))]);
                    changes.insert(line.to_owned(), gone);
                }
            }
            join_checklist(&body, &items)
        };
        let also = Obj::from_iter([("checklistMode".to_owned(), json!(mode.on))]);
        // One write: cut between two, the lines would be in both places or in neither.
        // Made again from the notes as the write finds them: a line that came in meanwhile stays, and
        // one that came with the save before this one goes where this put it.
        let made = |notes: &str| merge_typed(&whole(notes), &body, &made).0;
        if !update_checklist_from(engine, &id, &stored, &changes, &also, Some(&made), now).await? {
            continue;
        }
        if let Some(typed) = &typed {
            engine.typed_stored(typed);
        }
        return Ok(Some(id));
    }
    Err(fail(BUSY.to_owned()))
}

/// A line that went into the notes as the checklist became text.
struct TakenOut {
    id: String,
    text: String,
    done: bool,
}

/// The lines the task's checklist had when it was turned into text, in their order: turned on
/// again, a box that still says the same is that line, not a new one. So words another device
/// changed in it meanwhile, offline, are in a line that's there (kzi5E7I1). One deleted by hand
/// before isn't among them: its deletion is older than the switch, whose one write stamps both
/// alike. Nor one that's out for so long by `now` (ms) that a write clears its words, here or on
/// another device that hasn't heard of the switch yet.
fn taken_out(payload: &Obj, now: f64) -> Vec<TakenOut> {
    let fields = fields_of(payload);
    let entries = fields.get("checklist").and_then(Value::as_object);
    let off = stamp(payload, "checklistMode");
    let mut lines: Vec<(&str, TakenOut)> = entries
        .into_iter()
        .flatten()
        .filter_map(|(id, entry)| {
            let entry = entry.as_object()?;
            let line = entry.get("fields")?.as_object()?;
            let text = boxed(text_of(line));
            let deleted_at = line.get("deletedAt").and_then(Value::as_str).unwrap_or("");
            let out = !deleted_at.is_empty()
                && stamp(entry, "deletedAt") >= off
                && !is_pruned(deleted_at, now);
            let done = truthy(line.get("done"));
            let id = id.clone();
            (out && !text.is_empty())
                .then(|| (order_of(line).unwrap_or(""), TakenOut { id, text, done }))
        })
        .collect();
    lines.sort_by(|(a, x), (b, y)| a.cmp(b).then_with(|| x.id.cmp(&y.id)));
    lines.into_iter().map(|(_, line)| line).collect()
}

/// Whether a task's `notes`, as typed, were made a checklist already, of old lines alone, which
/// have none of the IDs picked: all the notes but the boxes are there, and each box is a line that
/// was brought back. One that never was deleted can be another's with the same words.
fn came_back(stored: &Obj, notes: &str) -> bool {
    let (rest, boxes) = split_checklist(notes);
    let there = stored.get("body").and_then(Value::as_str).unwrap_or("");
    let entries = stored.get("checklist").and_then(Value::as_object);
    let mut back: Vec<Line> = entries
        .into_iter()
        .flatten()
        .filter_map(|(_, entry)| entry.get("fields")?.as_object())
        .filter(|l| l.get("deletedAt").is_some_and(Value::is_null))
        .map(|l| Line {
            text: boxed(text_of(l)),
            done: truthy(l.get("done")),
        })
        .collect();
    let mut is_back = |line: &Line| {
        let at = back.iter().position(|l| l == line);
        at.map(|at| back.remove(at)).is_some()
    };
    !boxes.is_empty() && rest == there.trim() && boxes.iter().all(&mut is_back)
}

/// When `field` of a record's or an entry's values was written.
fn stamp<'v>(of: &'v Obj, field: &str) -> &'v str {
    let own = of.get("ts").and_then(|ts| ts.get(field));
    let at = own.or_else(|| of.get("t")).and_then(Value::as_str);
    at.unwrap_or("")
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
