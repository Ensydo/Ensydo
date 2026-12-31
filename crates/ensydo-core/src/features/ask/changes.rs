//! Ask's changes to tasks (the web's `lib/ai/changes.ts` and `ask-changes.ts`, a9p7Ewvq): what
//! the model proposes, shown before → after with a checkbox per field, written only as ticked
//! ([`super::Event::Change`]), and put back for a day ([`super::Event::UndoChange`]).
//!
//! What holds ([decision](../../../../../docs/decisions/2026-12-03-ask-changes-are-previewed-and-undone-field-by-field.md)):
//!
//! - **At most [`MAX_CHANGES`] tasks** an answer; the rest is counted.
//! - **Nothing is deleted.** Routines never go to the model, so it can't name one.
//! - A **repeating** task's new start moves the series (said beside it); checking it off isn't
//!   offered, nor is it for a **note**. A **subtask** moves only with its task.
//! - **Shared lists**: who else sees the task stands beside it; a move between lists of different
//!   people isn't ticked to start with.
//! - **What was shown is what's written.** The tasks are read again right before: a field that
//!   changed since, or a list shared since, comes back unticked ([`super::Outcome::Stale`]) and
//!   nothing is written.
//! - **What can't be undone isn't changed**: the undo record is kept before the first write. It's
//!   a row of this device's meta, sealed as the others and gone with them at a log-out.

use std::collections::{BTreeMap, BTreeSet};

use ensydo_kernel::js::truthy;
use ensydo_kernel::repo::iso_string;
use ensydo_kernel::repo::items::{descendant_ids, item_changes, update_items};
use ensydo_kernel::sync::storage::StorageAdapter as _;
use ensydo_kernel::tags::{MAX_TAGS, tag_key};
use ensydo_kernel::tasks::Obj;
use ensydo_kernel::view::ViewData;
use ensydo_types::protocol::{SpaceInfo, SpaceRole};
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};

use super::question::{InList, others};
use super::steps::text;
use super::{Outcome, Rows, is_shared};
use crate::features::account::Sensitive;
use crate::features::batch::{MoveTo, People, Tree, as_was, move_back, move_to, stored};
use crate::features::sharing;
use crate::features::sync::Engine;
use crate::screens::Cx;
use crate::screens::list::is_notebook;
use crate::screens::quick_add::targets;
use crate::screens::row::list_name;

/// The meta key of the last change's undo record.
pub const UNDO: &str = "askUndo";
/// The most tasks one answer may change (`MAX_CHANGES`).
pub const MAX_CHANGES: usize = 50;
/// A change can be undone this long, in ms (`UNDO_MS`).
pub const UNDO_MS: i64 = 24 * 60 * 60 * 1000;
/// What a new start clears, put back with the one before.
const DAY: [&str; 3] = ["someday", "evening", "snoozedUntil"];

/// A date, maybe with a time.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct Due {
    /// `YYYY-MM-DD`.
    pub date: String,
    /// `HH:MM`.
    #[serde(default)]
    pub time: Option<String>,
}

/// What of a task Ask changes, in the order it's shown.
#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum Field {
    /// Its title.
    Title,
    /// Checked off or open.
    Done,
    /// Its start.
    Start,
    /// Its deadline.
    Deadline,
    /// Its priority.
    Priority,
    /// Its tags.
    Tags,
    /// The list it's in.
    List,
}

/// A field with what it holds.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(tag = "field", content = "value", rename_all = "camelCase")]
pub enum Held {
    /// Its title.
    Title(Sensitive),
    /// Whether it's checked off.
    Done(bool),
    /// Its start, if any.
    Start(Option<Due>),
    /// Its deadline, if any.
    Deadline(Option<Due>),
    /// Its priority, 0 (none) to 3 (high).
    Priority(u8),
    /// Its tags, sorted.
    Tags(Vec<Sensitive>),
    /// The list it's in.
    List(InList),
}

/// Why a field is special, or isn't offered.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum Why {
    /// A repeating task's new start: the series moves.
    Series,
    /// The task's subtasks go along ([`FieldChange::along`]).
    Along,
    /// A move between lists of different people.
    Sharing,
    /// It changed since it was shown, or since Ask changed it.
    Changed,
    /// Not offered: a repeating task isn't checked off from Ask.
    Repeats,
    /// Not offered: a note has no checkbox.
    Note,
    /// Not offered: a subtask moves with its task.
    Subtask,
    /// Not offered: the task is gone.
    Gone,
}

/// One field, before → after.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct FieldChange {
    /// As it is.
    pub before: Held,
    /// As it would be: the same field.
    pub after: Held,
    /// Ticked to start with.
    pub on: bool,
    /// What's special about it.
    #[serde(default)]
    pub why: Option<Why>,
    /// How many subtasks go along in a move.
    #[serde(default)]
    pub along: usize,
}

/// A field the model asked for that isn't offered.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Left {
    /// It.
    pub field: Field,
    /// Why.
    pub why: Why,
}

/// A task with what would change.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TaskChange {
    /// Its id.
    pub id: String,
    /// Its title as it is.
    pub title: Sensitive,
    /// The list it's in; none when it's gone.
    #[serde(default)]
    pub list: Option<InList>,
    /// The others who see it, as far as their names are known here.
    #[serde(default)]
    pub people: Vec<Sensitive>,
    /// Its fields. Handed back to be written, only the ticked ones.
    pub fields: Vec<FieldChange>,
    /// What isn't offered.
    #[serde(default)]
    pub left: Vec<Left>,
}

/// A change the model proposes, read from its answer (`Proposed`).
#[derive(Debug, Default, Clone)]
pub(super) struct Proposed {
    pub id: String,
    pub title: Option<String>,
    /// `Some(None)`: none any more.
    pub start: Option<Option<Due>>,
    pub deadline: Option<Option<Due>>,
    pub priority: Option<u8>,
    pub add_tags: Vec<String>,
    pub remove_tags: Vec<String>,
    /// Another list's id.
    pub list: Option<String>,
    pub done: bool,
}

/// A task as the store has it now.
#[derive(Debug, Clone)]
struct Now {
    id: String,
    list: String,
    fields: Obj,
    /// It's under a task of its list.
    nested: bool,
    /// How many are under it.
    subs: usize,
}

/// A list as the rules need it.
#[derive(Debug, Default, Clone)]
struct ListOf {
    name: String,
    /// The others in it, as far as they're known here.
    users: BTreeSet<String>,
    people: Vec<String>,
    shared: bool,
    notebook: bool,
    /// The person can only look.
    watched: bool,
}

/// The lists tasks can be in, by id.
#[derive(Debug, Default, Clone)]
pub(super) struct Lists(BTreeMap<String, ListOf>);

impl Lists {
    pub(super) fn of(view: &ViewData, cx: &Cx) -> Self {
        let lists = targets(view).into_iter().map(|l| {
            let mut users = cx.people.get(&l.id).cloned().unwrap_or_default();
            if let Some(me) = &cx.me {
                users.remove(me);
            }
            let list = ListOf {
                people: others(view, cx, &l.id),
                shared: !users.is_empty(),
                notebook: is_notebook(view, &[], &l.id),
                name: list_name(view, &l.id),
                users,
                watched: false,
            };
            (l.id, list)
        });
        Self(lists.collect())
    }

    /// Takes in what the store says of who's in them, as near to showing or writing as can be.
    pub(super) fn mark(&mut self, spaces: &[SpaceInfo]) {
        for (id, list) in &mut self.0 {
            list.shared |= is_shared(spaces, id);
            list.watched = spaces
                .iter()
                .any(|s| s.id == *id && s.role == SpaceRole::Viewer);
        }
    }

    fn named(&self, id: &str) -> InList {
        let list = self.0.get(id);
        InList {
            id: id.to_owned(),
            name: list.map(|l| l.name.as_str()).unwrap_or_default().into(),
            shared: list.is_some_and(|l| l.shared),
        }
    }

    fn people(&self, id: &str) -> Vec<Sensitive> {
        let people = self.0.get(id).map(|l| l.people.as_slice());
        let people = people.unwrap_or_default();
        people.iter().map(|p| p.as_str().into()).collect()
    }

    /// Whether the same people see both; not known counts as different.
    fn same_people(&self, a: &str, b: &str) -> bool {
        let (Some(a), Some(b)) = (self.0.get(a), self.0.get(b)) else {
            return false;
        };
        (!a.shared && !b.shared)
            || (a.shared && b.shared && !a.users.is_empty() && a.users == b.users)
    }

    /// Whether a task may be written in, or moved to, `id`.
    fn open(&self, id: &str) -> bool {
        self.0.get(id).is_some_and(|l| !l.watched)
    }
}

fn due_of(fields: &Obj, key: &str) -> Option<Due> {
    let due = fields.get(key)?;
    let time = due.get("time").and_then(Value::as_str);
    Some(Due {
        date: due.get("date")?.as_str()?.to_owned(),
        time: time.filter(|t| !t.is_empty()).map(str::to_owned),
    })
}

fn tags_of(fields: &Obj) -> Vec<String> {
    let tags = fields.get("tags").and_then(Value::as_array);
    tags.into_iter()
        .flatten()
        .filter_map(Value::as_str)
        .map(str::to_owned)
        .collect()
}

fn sorted(mut tags: Vec<String>) -> Held {
    tags.sort();
    Held::Tags(tags.into_iter().map(Sensitive::from).collect())
}

impl Held {
    /// Which field it is.
    #[must_use]
    pub const fn field(&self) -> Field {
        match self {
            Self::Title(_) => Field::Title,
            Self::Done(_) => Field::Done,
            Self::Start(_) => Field::Start,
            Self::Deadline(_) => Field::Deadline,
            Self::Priority(_) => Field::Priority,
            Self::Tags(_) => Field::Tags,
            Self::List(_) => Field::List,
        }
    }

    /// What `field` of `task` holds (`valueOf`).
    fn of(field: Field, task: &Now, lists: &Lists) -> Self {
        let f = &task.fields;
        match field {
            Field::Title => Self::Title(text(f, "title").into()),
            Field::Done => Self::Done(truthy(f.get("completedAt"))),
            Field::Start => Self::Start(due_of(f, "start")),
            Field::Deadline => Self::Deadline(due_of(f, "deadline")),
            Field::Priority => {
                let priority = f.get("priority").and_then(Value::as_f64).unwrap_or(0.0);
                Self::Priority(
                    (1..=3)
                        .rev()
                        .find(|p| priority >= f64::from(*p))
                        .unwrap_or(0),
                )
            }
            Field::Tags => sorted(tags_of(f)),
            Field::List => Self::List(lists.named(&task.list)),
        }
    }

    /// Whether both hold the same (`same`); a list is its id, whatever it's called.
    fn same(&self, other: &Self) -> bool {
        match (self, other) {
            (Self::List(a), Self::List(b)) => a.id == b.id,
            (a, b) => a == b,
        }
    }

    /// It as an item's fields to write (`values`); none for a list, which is a move.
    fn write(&self, now: &str, to: &mut Obj) {
        let due = |d: &Option<Due>| json!(d);
        match self {
            Self::Title(title) => {
                to.insert("title".into(), title.expose().into());
            }
            Self::Done(done) => {
                let at = if *done { now.into() } else { Value::Null };
                to.insert("completedAt".into(), at);
                if !done {
                    to.insert("cancelled".into(), false.into());
                }
            }
            Self::Start(start) => {
                to.insert("start".into(), due(start));
                if start.is_some() {
                    to.insert("someday".into(), false.into());
                    to.insert("snoozedUntil".into(), Value::Null);
                }
            }
            Self::Deadline(deadline) => {
                to.insert("deadline".into(), due(deadline));
            }
            Self::Priority(priority) => {
                to.insert("priority".into(), (*priority).into());
            }
            Self::Tags(tags) => {
                let tags: Vec<&str> = tags.iter().map(Sensitive::expose).collect();
                to.insert("tags".into(), json!(tags));
            }
            Self::List(_) => {}
        }
    }
}

/// A date the model gave: its time when it named one, else the task's own (`withTime`).
fn with_time(to: Option<Due>, was: Option<Due>) -> Option<Due> {
    to.map(|to| Due {
        time: to.time.or_else(|| was.and_then(|w| w.time)),
        date: to.date,
    })
}

/// What `p` asks of `t`, in the order it's shown, what's so already left out (`asked`).
fn asked(t: &Now, p: Proposed, lists: &Lists) -> Vec<(Held, Held)> {
    let mut out = Vec::new();
    if let Some(title) = p.title {
        out.push(Held::Title(title.into()));
    }
    if p.done {
        out.push(Held::Done(true));
    }
    if let Some(start) = p.start {
        out.push(Held::Start(with_time(start, due_of(&t.fields, "start"))));
    }
    if let Some(deadline) = p.deadline {
        let was = due_of(&t.fields, "deadline");
        out.push(Held::Deadline(with_time(deadline, was)));
    }
    if let Some(priority) = p.priority {
        out.push(Held::Priority(priority));
    }
    if !p.add_tags.is_empty() || !p.remove_tags.is_empty() {
        let drop: BTreeSet<String> = p.remove_tags.iter().map(|x| tag_key(x)).collect();
        let mut tags = tags_of(&t.fields);
        tags.retain(|x| !drop.contains(&tag_key(x)));
        for tag in p.add_tags {
            let key = tag_key(&tag);
            if tags.len() < MAX_TAGS
                && !drop.contains(&key)
                && !tags.iter().any(|x| tag_key(x) == key)
            {
                tags.push(tag);
            }
        }
        out.push(sorted(tags));
    }
    if let Some(list) = p.list {
        out.push(Held::List(lists.named(&list)));
    }
    out.into_iter()
        .map(|after| (Held::of(after.field(), t, lists), after))
        .filter(|(before, after)| !before.same(after))
        .collect()
}

/// One entry a task, as the model may name one twice: later fields win.
fn merged(proposed: Vec<Proposed>) -> Vec<Proposed> {
    let mut out: Vec<Proposed> = Vec::new();
    for p in proposed {
        let Some(had) = out.iter_mut().find(|x| x.id == p.id) else {
            out.push(p);
            continue;
        };
        had.title = p.title.or(had.title.take());
        had.start = p.start.or(had.start.take());
        had.deadline = p.deadline.or(had.deadline.take());
        had.priority = p.priority.or(had.priority);
        if !p.add_tags.is_empty() {
            had.add_tags = p.add_tags;
        }
        if !p.remove_tags.is_empty() {
            had.remove_tags = p.remove_tags;
        }
        had.list = p.list.or(had.list.take());
        had.done |= p.done;
    }
    out
}

/// The proposals as they're shown, with how many tasks are past [`MAX_CHANGES`] (`preview`).
fn preview(proposed: Vec<(Proposed, Now)>, lists: &Lists) -> (Vec<TaskChange>, usize) {
    let (mut tasks, mut more) = (Vec::new(), 0);
    for (p, t) in proposed {
        if !lists.open(&t.list) {
            continue;
        }
        let repeats = truthy(t.fields.get("repeat")) && truthy(t.fields.get("start"));
        let (mut fields, mut left) = (Vec::new(), Vec::new());
        for (before, after) in asked(&t, p, lists) {
            let field = after.field();
            let not = match &after {
                Held::Done(_) if text(&t.fields, "kind") == "note" => Some(Why::Note),
                Held::Done(_) if repeats => Some(Why::Repeats),
                Held::List(to) if !lists.open(&to.id) => continue,
                Held::List(_) if t.nested => Some(Why::Subtask),
                _ => None,
            };
            if let Some(why) = not {
                left.push(Left { field, why });
                continue;
            }
            let mut change = FieldChange {
                on: true,
                why: None,
                along: 0,
                before,
                after,
            };
            match &change.after {
                Held::Start(Some(_)) if repeats => change.why = Some(Why::Series),
                Held::List(to) => {
                    change.along = t.subs;
                    if !lists.same_people(&t.list, &to.id) {
                        change.on = false;
                        change.why = Some(Why::Sharing);
                    } else if t.subs > 0 {
                        change.why = Some(Why::Along);
                    }
                }
                _ => {}
            }
            fields.push(change);
        }
        if fields.is_empty() && left.is_empty() {
            continue;
        }
        if tasks.len() == MAX_CHANGES {
            more += 1;
            continue;
        }
        tasks.push(shown(&t, lists, fields, left));
    }
    (tasks, more)
}

fn shown(t: &Now, lists: &Lists, fields: Vec<FieldChange>, left: Vec<Left>) -> TaskChange {
    TaskChange {
        id: t.id.clone(),
        title: text(&t.fields, "title").into(),
        list: Some(lists.named(&t.list)),
        people: lists.people(&t.list),
        fields,
        left,
    }
}

fn gone(id: &str, title: &Sensitive, field: Option<Field>) -> TaskChange {
    TaskChange {
        id: id.to_owned(),
        title: title.clone(),
        list: None,
        people: Vec::new(),
        fields: Vec::new(),
        left: vec![Left {
            field: field.unwrap_or(Field::Title),
            why: Why::Gone,
        }],
    }
}

/// `tasks` as they'd be shown now, in their order, and whether something of it isn't as it was
/// shown: another value, a task gone, moved or in a list shared by now. What's no longer as shown
/// isn't ticked; a field that is as asked for already is left out.
fn again(tasks: Vec<TaskChange>, nows: &[Option<Now>], lists: &Lists) -> (Vec<TaskChange>, bool) {
    let mut stale = false;
    let tasks = tasks
        .into_iter()
        .zip(nows)
        .map(|(t, now)| {
            let field = t.fields.first().map(|f| f.after.field());
            let Some(now) = now.as_ref().filter(|n| lists.open(&n.list)) else {
                stale = true;
                return gone(&t.id, &t.title, field);
            };
            let list = lists.named(&now.list);
            let elsewhere = t
                .list
                .is_none_or(|was| was.id != list.id || (list.shared && !was.shared));
            stale |= elsewhere;
            let fields = t.fields.into_iter().filter_map(|mut f| {
                let value = Held::of(f.after.field(), now, lists);
                if value.same(&f.after) {
                    return None;
                }
                if !value.same(&f.before) {
                    f.why = Some(Why::Changed);
                    f.on = false;
                    stale = true;
                }
                f.before = value;
                if let Held::List(to) = &mut f.after {
                    let is = lists.named(&to.id);
                    if is.shared && !to.shared {
                        f.why = Some(Why::Sharing);
                        f.on = false;
                        stale = true;
                    }
                    if !is.name.expose().is_empty() {
                        *to = is;
                    }
                }
                f.on &= !elsewhere;
                Some(f)
            });
            let fields = fields.collect();
            shown(now, lists, fields, Vec::new())
        })
        .collect();
    (tasks, stale)
}

/// What "Undo last Ask change" keeps (`Applied`).
#[derive(Default, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct Applied {
    /// When (ms).
    at: i64,
    tasks: Vec<AppliedTask>,
}

/// A task Ask changed.
#[derive(Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct AppliedTask {
    /// Its id after it (a move gives it another).
    id: String,
    title: Sensitive,
    /// Each field before and after.
    fields: Vec<(Held, Held)>,
    /// What a new start cleared.
    #[serde(default)]
    day: Obj,
    /// Moved: where it was.
    #[serde(default)]
    tree: Option<Tree>,
}

/// What undoing `applied` would do (`undoPreview`): before is now, after as it was. A field that
/// changed since isn't ticked, nor is a move back into a list that was shared since (its people
/// would see the task); one that is as it was already is left out.
fn undo_preview(applied: Applied, nows: &[Option<Now>], lists: &Lists) -> Vec<TaskChange> {
    let tasks = applied.tasks.into_iter().zip(nows).map(|(a, now)| {
        let Some(now) = now.as_ref().filter(|n| lists.open(&n.list)) else {
            return gone(&a.id, &a.title, a.fields.first().map(|(_, f)| f.field()));
        };
        let fields = a.fields.into_iter().filter_map(|(was, after)| {
            let before = Held::of(after.field(), now, lists);
            let mut sharing = false;
            let after_undo = match was {
                Held::List(l) => {
                    let is = lists.named(&l.id);
                    sharing = is.shared && !l.shared;
                    Held::List(if is.name.expose().is_empty() { l } else { is })
                }
                was => was,
            };
            if before.same(&after_undo) {
                return None;
            }
            let why = if sharing {
                Some(Why::Sharing)
            } else {
                (!before.same(&after)).then_some(Why::Changed)
            };
            Some(FieldChange {
                on: why.is_none(),
                why,
                along: 0,
                before,
                after: after_undo,
            })
        });
        let fields = fields.collect();
        shown(now, lists, fields, Vec::new())
    });
    tasks
        .filter(|t| !t.fields.is_empty() || !t.left.is_empty())
        .collect()
}

/// Whether `task` is the one that had `id`, now or before a move.
fn is(task: &Now, id: &str) -> bool {
    let former = task.fields.get("formerIds").and_then(Value::as_array);
    task.id == id || former.is_some_and(|f| f.iter().any(|v| v.as_str() == Some(id)))
}

/// The tasks `ids` as stored, none for one that's gone; one moved since (another device) is found
/// by the id it had.
async fn load(engine: &Engine, ids: &[&str]) -> Result<Vec<Option<Now>>, String> {
    let mut out = Vec::new();
    for id in ids {
        let found = stored(engine, id).await?;
        out.push(found.map(|(list, fields)| Now {
            id: (*id).to_owned(),
            list,
            fields,
            nested: false,
            subs: 0,
        }));
    }
    // Only then every record is read, once.
    if out.iter().any(Option::is_none) {
        let all = engine.storage.all().await.map_err(|e| e.to_string())?;
        for r in all {
            let former = r
                .payload
                .as_ref()
                .and_then(|p| p.get("fields")?.get("formerIds"));
            let Some(former) = former.and_then(Value::as_array) else {
                continue;
            };
            for (id, found) in ids.iter().zip(&mut out) {
                if found.is_none()
                    && former.iter().any(|f| f.as_str() == Some(id))
                    && let Some((list, fields)) = stored(engine, &r.id).await?
                {
                    *found = Some(Now {
                        id: r.id.clone(),
                        list,
                        fields,
                        nested: false,
                        subs: 0,
                    });
                }
            }
        }
    }
    Ok(out)
}

/// Reads how many are under `t`, and whether it's under one of its list itself.
async fn read_tree(engine: &Engine, t: &mut Now) -> Result<(), String> {
    let under = descendant_ids(engine, &t.id).await;
    t.subs = under.map_err(|e| e.to_string())?.len();
    let parent = text(&t.fields, "parent");
    t.nested = !parent.is_empty()
        && stored(engine, parent)
            .await?
            .is_some_and(|(list, _)| list == t.list);
    Ok(())
}

/// The model's proposals as they're shown, from the store as it is now, and how many tasks more
/// it named.
pub(super) async fn proposed(
    engine: &Engine,
    proposed: Vec<Proposed>,
    lists: &Lists,
) -> Result<(Vec<TaskChange>, usize), String> {
    let proposed = merged(proposed);
    let ids: Vec<&str> = proposed.iter().map(|p| p.id.as_str()).collect();
    let nows = load(engine, &ids).await?;
    let mut found = Vec::new();
    for (p, now) in proposed.into_iter().zip(nows) {
        let Some(mut now) = now else { continue };
        if p.list.is_some() {
            read_tree(engine, &mut now).await?;
        }
        found.push((p, now));
    }
    Ok(preview(found, lists))
}

/// `tasks` with only what's ticked.
pub(super) fn ticked(mut tasks: Vec<TaskChange>) -> Vec<TaskChange> {
    for t in &mut tasks {
        t.fields.retain(|f| f.on);
    }
    tasks.retain(|t| !t.fields.is_empty());
    tasks
}

fn ids_of(tasks: &[TaskChange]) -> Vec<&str> {
    tasks.iter().map(|t| t.id.as_str()).collect()
}

/// The undo record, when it still can be used; one that's too old is emptied.
async fn kept(rows: &Rows<'_>, now: i64) -> Result<Applied, String> {
    let applied: Applied = rows.get(UNDO).await?;
    if applied.at != 0 && now.saturating_sub(applied.at) >= UNDO_MS {
        rows.write(UNDO, "").await?;
        return Ok(Applied::default());
    }
    Ok(applied)
}

/// Empties an undo record that's too old.
pub(super) async fn prune(rows: &Rows<'_>, now: i64) -> Result<(), String> {
    kept(rows, now).await.map(|_| ())
}

/// The members of the shared lists `tasks` move to, asked for before anything is read or written:
/// none moves without them. (One shared since it was shown isn't moved to: [`again`].)
pub(super) async fn members(
    engine: &Engine,
    people: &People<'_>,
    tasks: &[TaskChange],
) -> Result<BTreeMap<String, Vec<String>>, String> {
    let mut out = BTreeMap::new();
    for f in tasks.iter().flat_map(|t| &t.fields) {
        if let Held::List(to) = &f.after
            && !out.contains_key(&to.id)
        {
            let members = if to.shared {
                sharing::move_members(people.0, engine, people.1, &to.id).await?
            } else {
                Vec::new()
            };
            out.insert(to.id.clone(), members);
        }
    }
    Ok(out)
}

/// `now` as the fields hold a time.
fn iso(now: i64) -> Result<String, String> {
    #[expect(clippy::cast_precision_loss, reason = "ms of a date, far below 2^53")]
    iso_string(now as f64).map_err(|e| e.to_string())
}

/// Writes the ticked fields of `tasks` and keeps how to undo it: the fields in one write, then
/// the moves (`applyChanges`). `wrote` gets the records written, also before a failure.
pub(super) async fn change(
    rows: &Rows<'_>,
    now: i64,
    tasks: Vec<TaskChange>,
    lists: &Lists,
    members: &BTreeMap<String, Vec<String>>,
    wrote: &mut Vec<String>,
) -> Result<Outcome, String> {
    let engine = rows.0;
    let nows = load(engine, &ids_of(&tasks)).await?;
    let (tasks, stale) = again(tasks, &nows, lists);
    if stale {
        return Ok(Outcome::Stale { tasks });
    }
    let at = iso(now)?;
    let (mut updates, mut applied) = (Vec::new(), Applied::default());
    applied.at = now;
    let mut from = Vec::new();
    for (t, now) in tasks.into_iter().zip(nows.into_iter().flatten()) {
        if t.fields.is_empty() {
            continue;
        }
        let mut changes = Obj::new();
        for f in &t.fields {
            f.after.write(&at, &mut changes);
        }
        if !changes.is_empty() {
            updates.push((t.id.clone(), item_changes(&now.fields, &changes)));
        }
        let starts = changes.contains_key("start");
        applied.tasks.push(AppliedTask {
            id: t.id,
            title: t.title,
            fields: t.fields.into_iter().map(|f| (f.before, f.after)).collect(),
            day: if starts {
                as_was(&now.fields, DAY.iter())
            } else {
                Obj::new()
            },
            tree: None,
        });
        from.push(now);
    }
    if applied.tasks.is_empty() {
        return Ok(Outcome::Changed {
            ids: Vec::new(),
            left: 0,
        });
    }
    // Kept first: were the app gone right after the write, it could still be undone.
    let before = rows.read(UNDO).await?.unwrap_or_default();
    rows.set(UNDO, &applied).await?;
    let ids: Vec<String> = updates.iter().map(|(id, _)| id.clone()).collect();
    if !updates.is_empty()
        && let Err(e) = update_items(engine, updates, false).await
    {
        rows.write(UNDO, &before).await?;
        return Err(e.to_string());
    }
    wrote.extend(ids);
    let (mut left, mut failed) = (0, None);
    for (task, was) in applied.tasks.iter_mut().zip(from) {
        let to = task.fields.iter().find_map(|(_, after)| match after {
            Held::List(to) => Some(to.id.clone()),
            _ => None,
        });
        let Some(to) = to else { continue };
        let mut trees = Vec::new();
        if failed.is_none() {
            let to = MoveTo {
                list: &to,
                parent: None,
                members: members.get(&to).map(Vec::as_slice),
                notebook: lists.0.get(&to).is_some_and(|l| l.notebook),
            };
            let task = (task.id.as_str(), was.list, &was.fields);
            let moved = move_to(engine, task, &to, Obj::new(), &mut trees, wrote).await;
            failed = moved.err();
        }
        match trees.pop() {
            Some(tree) => {
                task.id.clone_from(&tree.copy);
                task.tree = Some(tree);
            }
            None => {
                task.fields.retain(|(_, f)| f.field() != Field::List);
                left += 1;
            }
        }
    }
    applied.tasks.retain(|t| !t.fields.is_empty());
    if applied.tasks.is_empty() {
        rows.write(UNDO, &before).await?;
        return Err(failed.unwrap_or_default());
    }
    // (Not kept: the one from before the moves still finds each task by the id it had.)
    let _ = rows.set(UNDO, &applied).await;
    Ok(Outcome::Changed {
        ids: std::mem::take(wrote),
        left,
    })
}

/// The last change as its undo would put it back; no tasks when there's nothing to undo.
pub(super) async fn last(rows: &Rows<'_>, now: i64, lists: &Lists) -> Result<Outcome, String> {
    let applied = kept(rows, now).await?;
    let ids: Vec<&str> = applied.tasks.iter().map(|t| t.id.as_str()).collect();
    let nows = load(rows.0, &ids).await?;
    Ok(Outcome::Last {
        at: applied.at,
        tasks: undo_preview(applied, &nows, lists),
    })
}

/// Puts the ticked fields of the change made at `at` back and forgets it (`undoChanges`): it's
/// undone once, unless some of it couldn't be.
pub(super) async fn undo(
    rows: &Rows<'_>,
    now: i64,
    at: i64,
    tasks: Vec<TaskChange>,
    lists: &Lists,
    people: &People<'_>,
    wrote: &mut Vec<String>,
) -> Result<Outcome, String> {
    let engine = rows.0;
    let applied = kept(rows, now).await?;
    if applied.at != at || applied.tasks.is_empty() {
        return Ok(Outcome::Gone);
    }
    let nows = load(engine, &ids_of(&tasks)).await?;
    let (tasks, stale) = again(tasks, &nows, lists);
    if stale {
        return Ok(Outcome::Stale { tasks });
    }
    let iso = iso(now)?;
    let (mut updates, mut trees, mut left) = (Vec::new(), Vec::new(), 0);
    for (t, now) in tasks.into_iter().zip(nows.into_iter().flatten()) {
        let Some(had) = applied.tasks.iter().find(|a| is(&now, &a.id)) else {
            continue;
        };
        let mut changes = Obj::new();
        for f in &t.fields {
            f.after.write(&iso, &mut changes);
        }
        if !changes.is_empty() {
            let starts = changes.contains_key("start");
            let mut changes = item_changes(&now.fields, &changes);
            // (After it, as it clears This Evening for a start that isn't today.)
            if starts {
                changes.extend(had.day.clone());
            }
            updates.push((t.id.clone(), changes));
        }
        for f in t.fields {
            let Held::List(to) = f.after else { continue };
            match had.tree.clone().filter(|tree| tree.list == to.id) {
                Some(mut tree) => {
                    tree.copy.clone_from(&t.id);
                    trees.push(tree);
                }
                None => left += 1,
            }
        }
    }
    let ids: Vec<String> = updates.iter().map(|(id, _)| id.clone()).collect();
    if !updates.is_empty() {
        let written = update_items(engine, updates, false).await;
        written.map_err(|e| e.to_string())?;
    }
    wrote.extend(ids);
    for tree in trees {
        // (A list the person isn't in any more: the task stays where it is.)
        if !lists.open(&tree.list) || move_back(engine, vec![tree], people, wrote).await.is_err() {
            left += 1;
        }
    }
    if left == 0 {
        rows.write(UNDO, "").await?;
    }
    Ok(Outcome::Undone {
        ids: std::mem::take(wrote),
        left,
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    fn now(id: &str, list: &str, fields: &Value) -> Now {
        let mut fields = fields.as_object().cloned().unwrap();
        fields.entry("title").or_insert_with(|| id.into());
        Now {
            id: id.into(),
            list: list.into(),
            fields,
            nested: false,
            subs: 0,
        }
    }

    /// home and errands are the person's own, family is Ana's too, work Bo's; they can only look
    /// at watched.
    fn lists() -> Lists {
        let list = |name: &str, person: Option<&str>| ListOf {
            name: name.into(),
            users: person.map(str::to_owned).into_iter().collect(),
            people: person.map(str::to_owned).into_iter().collect(),
            shared: person.is_some(),
            notebook: false,
            watched: name == "watched",
        };
        let all = [
            ("home", None),
            ("errands", None),
            ("family", Some("Ana")),
            ("work", Some("Bo")),
            ("office", Some("Bo")),
            ("watched", None),
        ];
        Lists(
            all.into_iter()
                .map(|(id, person)| (id.to_owned(), list(id, person)))
                .collect(),
        )
    }

    fn day(date: &str, time: Option<&str>) -> Option<Due> {
        Some(Due {
            date: date.into(),
            time: time.map(str::to_owned),
        })
    }

    fn tags(tags: &[&str]) -> Held {
        Held::Tags(tags.iter().map(|t| (*t).into()).collect())
    }

    fn names(tags: &[&str]) -> Vec<String> {
        tags.iter().map(|t| (*t).to_owned()).collect()
    }

    fn p(id: &str) -> Proposed {
        Proposed {
            id: id.into(),
            ..Proposed::default()
        }
    }

    fn to(id: &str, list: &str) -> Proposed {
        Proposed {
            list: Some(list.into()),
            ..p(id)
        }
    }

    fn tick(before: Held, after: Held) -> FieldChange {
        FieldChange {
            before,
            after,
            on: true,
            why: None,
            along: 0,
        }
    }

    #[test]
    fn each_field_asked_is_shown_before_and_after_and_later_ones_win() {
        let milk = now(
            "milk",
            "home",
            &json!({"start": {"date": "2026-12-03", "time": "09:00"}, "tags": ["shop"],
                "priority": 1}),
        );
        let asked = merged(vec![
            Proposed {
                title: Some("Buy milk".into()),
                // Only a date: the task keeps its time.
                start: Some(day("2026-12-05", None)),
                priority: Some(1),
                add_tags: names(&["shop", "urgent"]),
                remove_tags: names(&["SHOP"]),
                ..p("milk")
            },
            p("ghost"),
            Proposed {
                title: Some("Buy oat milk".into()),
                deadline: Some(day("2026-12-06", None)),
                ..p("milk")
            },
        ]);
        assert_eq!(asked.len(), 2);
        let asked = asked.into_iter().next().unwrap();
        let (tasks, more) = preview(vec![(asked, milk)], &lists());
        assert_eq!((tasks.len(), more), (1, 0));
        assert_eq!(
            tasks[0].fields,
            [
                tick(
                    Held::Title("milk".into()),
                    Held::Title("Buy oat milk".into())
                ),
                tick(
                    Held::Start(day("2026-12-03", Some("09:00"))),
                    Held::Start(day("2026-12-05", Some("09:00")))
                ),
                tick(
                    Held::Deadline(None),
                    Held::Deadline(day("2026-12-06", None))
                ),
                tick(tags(&["shop"]), tags(&["urgent"])),
            ]
        );
    }

    #[test]
    fn a_tag_is_added_once_in_any_case_and_never_past_the_most() {
        let add = |has: &[&str], add: &[&str]| {
            let t = now("t", "home", &json!({"tags": has}));
            let p = Proposed {
                add_tags: names(add),
                ..p("t")
            };
            preview(vec![(p, t)], &lists()).0
        };
        let tasks = add(&["shop"], &["Shop", "Home", "home"]);
        assert_eq!(tasks[0].fields[0].after, tags(&["Home", "shop"]));
        let full: Vec<String> = (10..10 + MAX_TAGS).map(|n| format!("t{n}")).collect();
        let full: Vec<&str> = full.iter().map(String::as_str).collect();
        assert!(add(&full, &["more"]).is_empty());
    }

    #[test]
    fn fifty_tasks_are_shown_and_the_rest_counted() {
        let all = (0..MAX_CHANGES + 7).map(|n| {
            let id = format!("t{n}");
            let p = Proposed {
                priority: Some(3),
                ..p(&id)
            };
            (p, now(&id, "home", &json!({})))
        });
        let (tasks, more) = preview(all.collect(), &lists());
        assert_eq!((tasks.len(), more), (MAX_CHANGES, 7));
    }

    #[test]
    fn what_is_not_offered_says_why() {
        let gym = now(
            "gym",
            "home",
            &json!({"start": {"date": "2026-12-03", "time": null},
                "repeat": {"freq": "weekly", "interval": 1}}),
        );
        let idea = now("idea", "home", &json!({"kind": "note"}));
        let sub = Now {
            nested: true,
            ..now("sub", "home", &json!({}))
        };
        let done = |id: &str| Proposed {
            done: true,
            ..p(id)
        };
        let gym_too = Proposed {
            start: Some(day("2026-12-04", None)),
            ..done("gym")
        };
        let all = vec![
            (gym_too, gym),
            (done("idea"), idea),
            (to("sub", "errands"), sub),
        ];
        let (tasks, _) = preview(all, &lists());
        assert_eq!(tasks[0].fields.len(), 1);
        assert_eq!(tasks[0].fields[0].why, Some(Why::Series));
        let left: Vec<(Field, Why)> = tasks
            .iter()
            .map(|t| (t.left[0].field, t.left[0].why))
            .collect();
        assert_eq!(
            left,
            [
                (Field::Done, Why::Repeats),
                (Field::Done, Why::Note),
                (Field::List, Why::Subtask)
            ]
        );
    }

    #[test]
    fn a_move_says_what_goes_along_and_other_people_untick_it() {
        let one = |t: Now, list: &str| {
            let mut tasks = preview(vec![(to("t", list), t)], &lists()).0;
            tasks.pop().map(|mut t| {
                let f = t.fields.remove(0);
                (f.on, f.why, f.along)
            })
        };
        let at = |list: &str| now("t", list, &json!({}));
        let with_two = Now {
            subs: 2,
            ..at("home")
        };
        assert_eq!(one(at("home"), "errands"), Some((true, None, 0)));
        assert_eq!(one(with_two, "errands"), Some((true, Some(Why::Along), 2)));
        for (from, into) in [("home", "family"), ("family", "work"), ("family", "home")] {
            assert_eq!(one(at(from), into), Some((false, Some(Why::Sharing), 0)));
        }
        assert_eq!(
            one(at("work"), "office"),
            Some((true, None, 0)),
            "Bo has both"
        );
        // Lists there aren't or where the person can only look, on either side.
        for (from, into) in [
            ("home", "nowhere"),
            ("home", "watched"),
            ("watched", "home"),
        ] {
            assert_eq!(one(at(from), into), None, "{from} {into}");
        }
        let (tasks, _) = preview(
            vec![(
                Proposed {
                    priority: Some(2),
                    ..p("t")
                },
                at("family"),
            )],
            &lists(),
        );
        assert_eq!(tasks[0].people, ["Ana".into()]);
        assert!(tasks[0].fields[0].on, "a change in a shared list is ticked");
    }

    #[test]
    fn who_is_in_a_shared_list_not_being_known_is_other_people() {
        let mut lists = lists();
        for id in ["family", "work"] {
            lists.0.get_mut(id).unwrap().users.clear();
        }
        assert!(!lists.same_people("family", "work"));
        assert!(!lists.same_people("home", "nowhere"));
    }

    #[test]
    fn what_changed_since_it_was_shown_is_stale_and_unticked() {
        let milk = |priority: u8| now("milk", "home", &json!({"priority": priority}));
        let asked = Proposed {
            priority: Some(3),
            title: Some("Oat".into()),
            ..p("milk")
        };
        let (shown, _) = preview(vec![(asked, milk(1))], &lists());
        let (same, stale) = again(shown.clone(), &[Some(milk(1))], &lists());
        assert!(!stale);
        assert_eq!(same, shown);

        let (tasks, stale) = again(shown.clone(), &[Some(milk(2))], &lists());
        assert!(stale);
        let fields = &tasks[0].fields;
        assert!(fields[0].on, "the title is as it was");
        assert_eq!((fields[1].on, fields[1].why), (false, Some(Why::Changed)));
        assert_eq!(fields[1].before, Held::Priority(2));
        // Shown again as it is now, a tick overwrites it.
        let (_, stale) = again(tasks, &[Some(milk(2))], &lists());
        assert!(!stale);

        // As asked for already: nothing left to do, and nothing to ask about.
        let (tasks, stale) = again(shown.clone(), &[Some(milk(3))], &lists());
        assert!(!stale);
        assert_eq!(tasks[0].fields.len(), 1);

        let (tasks, stale) = again(shown, &[None], &lists());
        assert!(stale);
        assert_eq!(tasks[0].left[0].why, Why::Gone);
    }

    #[test]
    fn a_list_shared_since_is_stale() {
        let milk = || now("milk", "home", &json!({}));
        let (shown, _) = preview(vec![(to("milk", "errands"), milk())], &lists());
        for id in ["home", "errands"] {
            let mut lists = lists();
            lists.0.get_mut(id).unwrap().shared = true;
            let (tasks, stale) = again(shown.clone(), &[Some(milk())], &lists);
            assert!(stale, "{id}");
            assert!(!tasks[0].fields[0].on, "{id}");
            // Told, it can be ticked.
            assert!(!again(tasks, &[Some(milk())], &lists).1, "{id}");
        }
    }

    #[test]
    fn an_undo_puts_back_what_ask_changed_and_unticks_what_changed_since() {
        let had = |id: &str, fields: Vec<(Held, Held)>| AppliedTask {
            id: id.into(),
            title: id.into(),
            fields,
            day: Obj::new(),
            tree: None,
        };
        let applied = Applied {
            at: 1,
            tasks: vec![
                had(
                    "milk",
                    vec![
                        (Held::Priority(0), Held::Priority(3)),
                        (Held::Title("milk".into()), Held::Title("Oat milk".into())),
                        (Held::Done(false), Held::Done(true)),
                    ],
                ),
                had("gone", vec![(Held::Priority(0), Held::Priority(2))]),
                had("same", vec![(tags(&[]), tags(&["move"]))]),
            ],
        };
        let milk = now("milk", "home", &json!({"priority": 2, "title": "Oat milk"}));
        let same = now("same", "home", &json!({}));
        let tasks = undo_preview(applied, &[Some(milk), None, Some(same)], &lists());
        assert_eq!(tasks.len(), 2, "one that's as it was has nothing to undo");
        assert_eq!(
            tasks[0].fields,
            [
                FieldChange {
                    on: false,
                    why: Some(Why::Changed),
                    ..tick(Held::Priority(2), Held::Priority(0))
                },
                tick(Held::Title("Oat milk".into()), Held::Title("milk".into())),
            ]
        );
        let gone = Left {
            field: Field::Priority,
            why: Why::Gone,
        };
        assert_eq!(tasks[1].left, [gone]);
    }

    #[test]
    fn fields_are_the_shells_json() {
        let json = |held: &Held| serde_json::to_value(held).unwrap();
        assert_eq!(
            json(&Held::Done(true)),
            json!({"field": "done", "value": true})
        );
        assert_eq!(
            json(&Held::Start(day("2026-12-05", None))),
            json!({"field": "start", "value": {"date": "2026-12-05", "time": null}})
        );
        assert_eq!(
            json(&tags(&["a"])),
            json!({"field": "tags", "value": ["a"]})
        );
    }
}
