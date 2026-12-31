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
        if fields_here(engine, &id).await?.is_none() {
            continue;
        }
        match d.copy {
            Some(copy) => moved_on.push((id, d.was, d.left, copy)),
            None => open.push((id, as_was(&Obj::new(), ["completedAt"].iter()))),
        }
    }
    if !open.is_empty() {
        let ids: Vec<String> = open.iter().map(|(id, _)| id.clone()).collect();
        update_items(engine, open, false).await?;
        wrote.extend(ids);
    }
    for (id, was, left, copy) in moved_on.into_iter().rev() {
        // As it is now: another one of these may be the same task by now (two copies joined), and
        // was just put back.
        let Some(now) = fields_here(engine, &id).await? else {
            continue;
        };
        let was = match &left {
            Some(left) => {
                // `undo_complete` clears what isn't given: what stays is given as it is now. The
                // checklist it merges by line itself.
                let checklist = field(&was, "checklist").clone();
                let mut all = as_was(&now, was.keys());
                all.extend(not_changed_since(was, left, &now));
                all.insert("checklist".to_owned(), checklist);
                all
            }
            None => was,
        };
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
    /// Each one by its ID now, with the `section` and `parent` it had, whether it was a `note`
    /// (true, else left out), and what the move changed besides: `kind` when it became a note,
    /// `assignee` and `assignedBy` when they were dropped.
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
/// note that was a task, an assignee who is a member here. With its section it's an Undo: a task
/// stays one in a notebook too, and what was a note is one again. The copies are written with all of it
/// in one go. A task that is in that list already is changed where it is. `moved` is told of each
/// task before the originals go.
///
/// Returns the task's new ID and what undoes the move; `None` for one that was in that list
/// already and is gone by now.
///
/// # Errors
/// As [`move_tree`]; what `moved` fails with. Nothing has gone to another list then.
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
        copied: BTreeMap::new(),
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

/// Where a task was, for [`Tree`]: its list, its parent, and what [`Tree::was`] has of it.
type Before = (String, Option<String>, Obj);

/// Fits each copy to the list it's moved to, and notes what the original had.
struct Fitted<'a, St, T, Sh, M> {
    engine: &'a SyncEngine<St, T, Sh>,
    to: &'a MoveTo<'a>,
    earlier: BTreeMap<&'a str, &'a Obj>,
    /// The originals as they were copied, by their IDs.
    copied: BTreeMap<String, Before>,
    tree: Option<Tree>,
    moved: &'a mut M,
}

/// A stored task's fields.
fn item_fields(r: &LocalRecord) -> Option<&Obj> {
    let p = r.payload.as_ref()?;
    (type_of(p) == "item").then(|| fields_of(p))
}

/// Who a task is assigned to.
fn assignee(fields: &Obj) -> Option<&str> {
    str_field(fields, "assignee").filter(|a| !a.is_empty())
}

impl<St, T, Sh, M> Fitted<'_, St, T, Sh, M> {
    /// What task `from` gets in the list besides what the move makes of it (`changes` to `old`),
    /// and where it was.
    fn fitted(&self, from: &str, record: &LocalRecord, old: &Obj, changes: &Obj) -> (Obj, Before) {
        let now = |key: &str| changes.get(key).unwrap_or_else(|| field(old, key));
        let left = self.earlier.get(from).copied().or_else(|| {
            // Another device moved it on since: an Undo still finds it (it has the sections). A
            // plain move doesn't: what was set there meanwhile stays.
            let former = strings(field(old, "formerIds"));
            former
                .iter()
                .rev()
                .find_map(|id| self.earlier.get(id.as_str()).copied())
                .filter(|was| was.contains_key("section"))
        });
        let mut was = as_was(old, ["section", "parent"].iter());
        let mut put = Obj::new();
        if !now("assignee").as_str().is_some_and(|a| !a.is_empty()) {
            if assignee(old).is_some() {
                was.extend(as_was(old, ["assignee", "assignedBy"].iter()));
            } else if let Some((left, who)) = left.and_then(|f| Some((f, assignee(f)?)))
                && let Some(members) = self.to.members
                && members.iter().any(|id| id == who)
            {
                put.extend(as_was(left, ["assignee", "assignedBy"].iter()));
            }
        }
        let note = |f: &Obj| str_field(f, "kind") == Some("note");
        // One an earlier move made a note.
        let was_task = left.is_some_and(|f| f.contains_key("kind") && !note(f));
        // An Undo puts it back as it was there, whatever the list is; one done since stays a task,
        // a subtask added since too.
        let done = !note(old) && str_field(old, "completedAt").is_some();
        let undoes = || self.earlier.values().any(|f| f.contains_key("section"));
        let undo = left.filter(|f| f.contains_key("section"));
        let becomes_note = match undo {
            Some(f) => f.get("note") == Some(&Value::Bool(true)) && !done,
            None => self.to.notebook && !(done && undoes()),
        };
        if note(old) {
            was.insert("note".to_owned(), Value::Bool(true));
        }
        if becomes_note && (was_task || !note(old)) {
            was.insert("kind".to_owned(), Value::from("task"));
        }
        if becomes_note && !note(old) {
            put.insert("kind".to_owned(), Value::from("note"));
        } else if !becomes_note && was_task && note(old) {
            put.insert("kind".to_owned(), Value::from("task"));
        }
        if let Some(section) = left.and_then(|f| f.get("section"))
            && section != now("section")
        {
            put.insert("section".to_owned(), section.clone());
        }
        let parent = str_field(old, "parent").map(str::to_owned);
        (put, (record.space_id.clone(), parent, was))
    }
}

impl<St: StorageAdapter, T: Transport, Sh: Shell, M: Moved> Moved for Fitted<'_, St, T, Sh, M> {
    fn fit(&mut self, from: &str, original: &LocalRecord, changes: &Obj) -> Obj {
        let Some(old) = item_fields(original) else {
            return Obj::new();
        };
        let (put, before) = self.fitted(from, original, old, changes);
        self.copied.insert(from.to_owned(), before);
        put
    }

    async fn moved(&mut self, from: &str, to: &str) -> Result<()> {
        let mut before = self.copied.remove(from);
        if before.is_none() {
            // It was in that list already: it has no copy.
            let record = self.engine.storage.get(from).await?;
            if let Some((record, old)) = record.as_ref().and_then(|r| Some((r, item_fields(r)?))) {
                let (put, there) = self.fitted(from, record, old, &Obj::new());
                before = Some(there);
                if !put.is_empty() {
                    // Its own section: it takes no subtasks along.
                    update_items(self.engine, vec![(to.to_owned(), put)], false).await?;
                }
            }
        }
        if let Some((list, parent, was)) = before {
            // The first one is the task itself.
            let tree = self.tree.get_or_insert_with(|| Tree {
                copy: to.to_owned(),
                list,
                parent,
                was: Vec::new(),
            });
            tree.was.push((to.to_owned(), was));
        }
        self.moved.moved(from, to).await
    }
}
