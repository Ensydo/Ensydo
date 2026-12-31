//! What a user does to a task in one go, together with what its Undo needs: finishing it (done or
//! won't do) and moving it to another list. The apps' core and the web app call the same functions,
//! so that neither keeps rules of its own.
//!
//! An Undo takes back only what the action did: what was changed again since (on another device,
//! say) stays ([`not_changed_since`]).

use std::collections::BTreeMap;

use serde::{Deserialize, Serialize};
use serde_json::Value;

use super::complete::{complete_from, undo_complete};
use super::gone::id_here;
use super::items::{Moved, RandomIds, move_tree, update_items};
use super::{Result, fields_of, str_field, type_of};
use crate::merge::Obj;
use crate::sync::engine::SyncEngine;
use crate::sync::shell::Shell;
use crate::sync::storage::{LocalRecord, StorageAdapter};
use crate::sync::transport::Transport;
use crate::tags::tag_key;
use crate::zone::Zone;

/// The fields finishing a repeating task changes, as [`undo_complete`] puts them back.
const COMPLETE_BACK: [&str; 6] = [
    "start",
    "deadline",
    "repeat",
    "repeatEnd",
    "snoozedUntil",
    "checklist",
];

/// A task's `keys` as they are (missing: null), to be written back.
pub fn as_was<'k>(
    task: &Obj,
    keys: impl Iterator<Item = &'k (impl AsRef<str> + 'k + ?Sized)>,
) -> Obj {
    keys.map(|k| {
        let k = k.as_ref();
        (k.to_owned(), field(task, k).clone())
    })
    .collect()
}

/// A field, null when it's missing.
fn field<'f>(fields: &'f Obj, key: &str) -> &'f Value {
    fields.get(key).unwrap_or(&Value::Null)
}

/// Whether field `key` is the same in both (missing: null).
fn same(a: &Obj, b: &Obj, key: &str) -> bool {
    field(a, key) == field(b, key)
}

/// The strings of a list.
fn strings(list: &Value) -> Vec<String> {
    let list = list.as_array().into_iter().flatten();
    list.filter_map(|v| v.as_str().map(str::to_owned)).collect()
}

/// Of the fields `was` (before an action), those to put back: the ones that are `now` still as
/// the action `left` them. Tags changed since keep that change: only the action's own is taken
/// back.
#[must_use]
pub fn not_changed_since(was: Obj, left: &Obj, now: &Obj) -> Obj {
    let changed = |key: &str| !same(left, now, key);
    // Writing a rule without its end would clear that one: they go together.
    let rule = changed("repeat") || (left.contains_key("repeatEnd") && changed("repeatEnd"));
    let start = was.contains_key("start") && changed("start");
    was.into_iter()
        .filter_map(|(key, was)| match key.as_str() {
            "tags" if changed("tags") => {
                let before = strings(&was);
                let (left, mut tags) = (strings(field(left, "tags")), strings(field(now, "tags")));
                let has =
                    |tags: &[String], tag: &str| tags.iter().any(|t| tag_key(t) == tag_key(tag));
                tags.retain(|t| has(&before, t) || !has(&left, t));
                for tag in before {
                    if !has(&left, &tag) && !has(&tags, &tag) {
                        tags.push(tag);
                    }
                }
                Some((key, Value::from(tags)))
            }
            "repeat" | "repeatEnd" => (!rule).then_some((key, was)),
            // A date that stays keeps what it came with.
            "reminders" | "someday" | "evening" | "snoozedUntil" if start => None,
            _ => (!changed(&key)).then_some((key, was)),
        })
        .collect()
}

/// A task's fields as stored where it is now, in the trash too.
///
/// # Errors
/// Storage failures.
pub async fn fields_here<St: StorageAdapter, T: Transport, Sh: Shell>(
    engine: &SyncEngine<St, T, Sh>,
    id: &str,
) -> Result<Option<Obj>> {
    let id = id_here(engine, id).await?;
    let record = engine.storage.get(&id).await?;
    Ok(record
        .and_then(|r| r.payload)
        .map(|p| fields_of(&p).clone()))
}

/// A task finished by [`finish`], with what [`undo_finish`] needs.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct Finished {
    /// The task.
    pub id: String,
    /// What finishing a repeating one changed, as it was before; empty for one that didn't move on.
    pub was: Obj,
    /// The completed copy a repeating one left behind as it moved on to its next occurrence.
    pub copy: Option<String>,
    /// The fields of `was` as finishing it left them. `None`: they couldn't be read, and its Undo
    /// puts back all of them.
    pub left: Option<Obj>,
}

/// Finishes a task at `now` (ms): done, or `cancelled` as won't do
/// ([`complete_item`](super::complete::complete_item)). Whether it's finished already is the
/// caller's to look at.
///
/// # Errors
/// As [`complete_item`](super::complete::complete_item).
pub async fn finish<St: StorageAdapter, T: Transport, Sh: Shell>(
    engine: &SyncEngine<St, T, Sh>,
    id: &str,
    now: f64,
    cancelled: bool,
    zone: &impl Zone,
) -> Result<Finished> {
    let (before, copy) = complete_from(engine, id, now, cancelled, zone).await?;
    let mut done = Finished {
        id: id.to_owned(),
        was: Obj::new(),
        copy,
        left: None,
    };
    if done.copy.is_some() {
        // Those it hasn't got too, so that one set since is known.
        done.was = as_was(&before, COMPLETE_BACK.iter());
        // It's finished: that this can't be read is no failure.
        let left = fields_here(engine, id).await.ok().flatten();
        done.left = left.map(|f| as_was(&f, COMPLETE_BACK.iter()));
    }
    Ok(done)
}

/// Undoes [`finish`]: the ones that didn't move on are open again, in one write; then each that
/// did is put back, the last first, without its completed copy. One deleted for good since is left
/// out. `wrote` gets the IDs of what was written, also when a later one fails.
///
/// # Errors
/// The engine's; nothing is written when a task can't be read.
pub async fn undo_finish<St: StorageAdapter, T: Transport, Sh: Shell>(
    engine: &SyncEngine<St, T, Sh>,
    done: Vec<Finished>,
    wrote: &mut Vec<String>,
) -> Result<()> {
    let (mut open, mut moved_on) = (Vec::new(), Vec::new());
    for d in done {
        let id = id_here(engine, &d.id).await?;
        let Some(now) = fields_here(engine, &id).await? else {
            continue;
        };
        let Some(copy) = d.copy else {
            open.push((id, as_was(&Obj::new(), ["completedAt"].iter())));
            continue;
        };
        let was = match &d.left {
            Some(left) => {
                // `undo_complete` clears what isn't given: what stays is given as it is now. The
                // checklist it merges by line itself.
                let checklist = field(&d.was, "checklist").clone();
                let mut all = as_was(&now, d.was.keys());
                all.extend(not_changed_since(d.was, left, &now));
                all.insert("checklist".to_owned(), checklist);
                all
            }
            None => d.was,
        };
        moved_on.push((id, was, copy));
    }
    if !open.is_empty() {
        let ids: Vec<String> = open.iter().map(|(id, _)| id.clone()).collect();
        update_items(engine, open, false).await?;
        wrote.extend(ids);
    }
    for (id, was, copy) in moved_on.into_iter().rev() {
        undo_complete(engine, &id, &was, &copy).await?;
        wrote.extend([id, copy]);
    }
    Ok(())
}

/// A task moved to another list with its subtasks by [`move_to_list`]: where it was, and what each
/// had there. Moving `copy` back into `list` under `parent` with `was` as `earlier` undoes it.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct Tree {
    /// The task's ID in the list it was moved to.
    pub copy: String,
    /// The list it was in.
    pub list: String,
    /// Its parent there.
    pub parent: Option<String>,
    /// Each one by its ID now, with the `section` and `parent` it had, and what the move changed
    /// besides: `kind` when it became a note, `assignee` and `assignedBy` when they were dropped.
    pub was: Vec<(String, Obj)>,
}

/// Where [`move_to_list`] moves a task.
#[derive(Debug, Clone, Copy)]
pub struct MoveTo<'a> {
    /// The list.
    pub list: &'a str,
    /// The task it goes under there.
    pub parent: Option<&'a str>,
    /// The list's members, whom a task may stay assigned to. `None`: not known.
    pub members: Option<&'a [String]>,
    /// It's a notebook: a task becomes a note there (1Gbh2nbZ).
    pub notebook: bool,
}

/// Moves a task with its subtasks to another list ([`move_tree`]): into a notebook they become
/// notes, and an assignee who isn't in that list is dropped. `earlier`: what earlier moves changed,
/// by the tasks' IDs now ([`Tree::was`]), which this one takes back where it can: the section, a
/// note that was a task, an assignee who is a member here. All of it is done before the originals
/// go, or none; `moved` is told of each task after that.
///
/// Returns the task's new ID and what undoes the move; `None` when the original was gone by then.
///
/// # Errors
/// As [`move_tree`]; what `moved` fails with.
pub async fn move_to_list<St: StorageAdapter, T: Transport, Sh: Shell>(
    engine: &SyncEngine<St, T, Sh>,
    id: &str,
    to: &MoveTo<'_>,
    earlier: &[(String, Obj)],
    moved: &mut impl Moved,
) -> Result<(String, Option<Tree>)> {
    let mut fitted = Fitted {
        engine,
        to,
        earlier: earlier.iter().map(|(id, was)| (id.as_str(), was)).collect(),
        tree: None,
        moved,
    };
    let mut ids = RandomIds(&engine.shell);
    let copy = move_tree(
        engine,
        id,
        to.list,
        to.parent,
        &mut fitted,
        to.members,
        &mut ids,
    )
    .await?;
    // (Without the task's own, its subtasks' alone is no way back.)
    let tree = fitted.tree.filter(|t| t.copy == copy);
    Ok((copy, tree))
}

/// Fits each copy to the list it's moved to, and notes what the original had.
struct Fitted<'a, St, T, Sh, M> {
    engine: &'a SyncEngine<St, T, Sh>,
    to: &'a MoveTo<'a>,
    earlier: BTreeMap<&'a str, &'a Obj>,
    tree: Option<Tree>,
    moved: &'a mut M,
}

/// A stored task's fields.
fn item_fields(r: Option<&LocalRecord>) -> Option<&Obj> {
    let p = r?.payload.as_ref()?;
    (type_of(p) == "item").then(|| fields_of(p))
}

/// Who a task is assigned to.
fn assignee(fields: &Obj) -> Option<&str> {
    str_field(fields, "assignee").filter(|a| !a.is_empty())
}

impl<St: StorageAdapter, T: Transport, Sh: Shell, M: Moved> Moved for Fitted<'_, St, T, Sh, M> {
    async fn moved(&mut self, from: &str, to: &str) -> Result<()> {
        let original = self.engine.storage.get(from).await?;
        let copy = self.engine.storage.get(to).await?;
        let old = item_fields(original.as_ref());
        let left = self.earlier.get(from).copied();
        let mut was = Obj::new();
        if let Some(old) = old {
            was.extend(as_was(old, ["section", "parent"].iter()));
        }
        if let Some(now) = item_fields(copy.as_ref()) {
            let mut put = Obj::new();
            if assignee(now).is_none() {
                if let Some(old) = old.filter(|f| assignee(f).is_some()) {
                    was.extend(as_was(old, ["assignee", "assignedBy"].iter()));
                } else if let Some((left, who)) = left.and_then(|f| Some((f, assignee(f)?)))
                    && self
                        .to
                        .members
                        .is_some_and(|m| m.iter().any(|id| id == who))
                {
                    put.extend(as_was(left, ["assignee", "assignedBy"].iter()));
                }
            }
            let note = |f: &Obj| str_field(f, "kind") == Some("note");
            // One an earlier move made a note.
            let was_task = left.is_some_and(|f| f.contains_key("kind") && !note(f));
            if self.to.notebook && (was_task || !note(now)) {
                was.insert("kind".to_owned(), Value::from("task"));
                if !note(now) {
                    put.insert("kind".to_owned(), Value::from("note"));
                }
            } else if was_task && note(now) {
                put.insert("kind".to_owned(), Value::from("task"));
            }
            if let Some(left) = left.filter(|f| f.contains_key("section"))
                && !same(left, now, "section")
            {
                put.extend(as_was(left, ["section"].iter()));
            }
            if !put.is_empty() {
                // Each its own section: none takes its subtasks along.
                update_items(self.engine, vec![(to.to_owned(), put)], false).await?;
            }
        }
        if let (Some(original), Some(old)) = (&original, old) {
            // The first one is the task itself.
            let tree = self.tree.get_or_insert_with(|| Tree {
                copy: to.to_owned(),
                list: original.space_id.clone(),
                parent: str_field(old, "parent").map(str::to_owned),
                was: Vec::new(),
            });
            tree.was.push((to.to_owned(), was));
        }
        self.moved.moved(from, to).await
    }
}
