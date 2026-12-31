//! `ViewBuilder#build`'s patching (`view.ts`: `#taskChanged`, the dirty sets, `patchBuckets`): the
//! view kept from one change to the next, with only what a change touched worked out again, so a
//! change costs what it touched, not the size of the account. [`ViewBuilder::build`] stays the
//! view built at once, which the tests hold every patched view to.
//!
//! What a change touches: a task's record, its comments and reads touch the task, the tasks its
//! record is the parent of and its record's chain of parents (a loop through it); a task touches
//! the lists it leaves and joins (spliced in by binary search: every kind sorted here requires a
//! string `order`, so the sorts are total), the trash and the subtasks of the parents it shows
//! under. A list's record or a placement touches every list's parent and the lists' order (O(lists))
//! and every habit; a section its list. Habits are sorted again whenever one changes (O(habits));
//! the small kinds are worked out again when one of theirs changed, the keyed ones per key.

use std::collections::{BTreeMap, BTreeSet};
use std::sync::LazyLock;

use indexmap::IndexMap;
use serde_json::Value;

use super::index::{Keyed, Part, Sets, Tree, in_order, under};
use super::{
    ListOut, ListOwners, Obj, Record, ViewBuilder, ViewData, ViewOptions, buckets, by_order,
    calendar_of, filter_of, link_task, lists_in_order, newest_first, profile_of, str_of,
    subtask_ids, template_of, trashed_tasks,
};
use crate::js::truthy;
use crate::links::LinkTask;

/// Changed tasks in one list (or in the trash) up to which it's patched rather than sorted anew
/// (`view.ts` `PATCH_LIMIT`; small in the tests, so they sort anew too).
#[cfg(not(test))]
const PATCH_LIMIT: usize = 64;
#[cfg(test)]
const PATCH_LIMIT: usize = 2;

/// What changed since the view was last brought up to date.
#[derive(Debug, Clone, Default)]
pub(super) struct Dirty {
    /// Tasks to show anew
    tasks: BTreeSet<String>,
    /// Lists whose own fields or sections changed
    list_fields: BTreeSet<String>,
    /// A list's record or a placement changed: every list's parent and the lists' order
    lists: bool,
    /// Habits whose records changed (the habit, its prefs, a log)
    habits: BTreeSet<String>,
    /// What every habit depends on changed (the categories, who the user is)
    all_habits: bool,
    categories: bool,
    templates: bool,
    filters: bool,
    calendars: bool,
    /// Profiles by space
    profiles: BTreeSet<String>,
    /// Contacts by user
    contacts: BTreeSet<String>,
    /// The keyed kinds' keys
    keyed: BTreeSet<(Keyed, String)>,
}

/// The view as of the last [`ViewBuilder::update`], with what it was worked out from.
#[derive(Debug, Clone)]
pub(super) struct Live {
    view: ViewData,
    /// Tasks by the parent they show under (in the trash too)
    kids: Sets,
    /// The habits that show, by ID
    habits: BTreeMap<String, Obj>,
    inbox_name: String,
    german: bool,
    me: Option<String>,
    watched: IndexMap<String, Option<String>>,
    owners: ListOwners,
    /// The lists that count as the Inbox.
    inboxes: BTreeSet<String>,
}

/// A task that came, changed or went, with how the link index files it before and after.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct TaskChange {
    /// The task's ID.
    pub id: String,
    /// The task before (`None`: it came).
    pub before: Option<LinkTask>,
    /// The task after (`None`: it went).
    pub after: Option<LinkTask>,
    /// The whole task as the view had it (`None`: it came), so a shell that keeps something made
    /// of each task needn't keep a copy of the task with it (zQK6zDIE).
    pub was: Option<Obj>,
}

/// What [`ViewBuilder::update`] changed in the view: the entries of its maps by key, its arrays by
/// a flag. What isn't named is as it was.
#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct ViewDelta {
    /// Everything is new (the first view).
    pub full: bool,
    /// The tasks that came, changed or went, each once.
    pub tasks: Vec<TaskChange>,
    /// The parents whose `subtasks` changed (or went).
    pub subtasks: BTreeSet<String>,
    /// The lists in `all_lists` that came, changed (fields or tasks) or went.
    pub lists: BTreeSet<String>,
    /// `inbox`, `lists`, `archived_lists` or `trashed_lists`.
    pub list_order: bool,
    /// `trashed_tasks`.
    pub trashed_tasks: bool,
    /// `habits`, `archived_habits` or `habit_categories`.
    pub habits: bool,
    /// `calendars`.
    pub calendars: bool,
    /// `filters`.
    pub filters: bool,
    /// `templates`.
    pub templates: bool,
    /// `profiles`.
    pub profiles: bool,
    /// `profile_spaces`.
    pub profile_spaces: bool,
    /// `follows`.
    pub follows: bool,
    /// `notify_levels`.
    pub notify_levels: bool,
    /// `list_layouts`.
    pub list_layouts: bool,
    /// `seen`.
    pub seen: bool,
    /// `looked`.
    pub looked: bool,
    /// `reminders_seen`.
    pub reminders_seen: bool,
    /// `devices`.
    pub devices: bool,
}

impl ViewDelta {
    /// Whether nothing changed.
    #[must_use]
    pub fn is_empty(&self) -> bool {
        *self == Self::default()
    }

    /// Whether what changed is tasks alone, with the lists, subtasks and trash they're in.
    #[must_use]
    pub fn is_tasks_alone(&self) -> bool {
        // (Every field by name: a new one is to be thought of here.)
        let Self {
            full,
            tasks: _,
            subtasks: _,
            lists: _,
            list_order,
            trashed_tasks: _,
            habits,
            calendars,
            filters,
            templates,
            profiles,
            profile_spaces,
            follows,
            notify_levels,
            list_layouts,
            seen,
            looked,
            reminders_seen,
            devices,
        } = self;
        ![
            full,
            list_order,
            habits,
            calendars,
            filters,
            templates,
            profiles,
            profile_spaces,
            follows,
            notify_levels,
            list_layouts,
            seen,
            looked,
            reminders_seen,
            devices,
        ]
        .into_iter()
        .any(|changed| *changed)
    }
}

/// The view before the first update.
static NO_VIEW: LazyLock<ViewData> = LazyLock::new(ViewData::default);

/// A list's bucket a task goes in.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum Bucket {
    Open,
    Done,
    Trashed,
}

/// The bucket of a task.
fn bucket_of(t: &Obj) -> Bucket {
    if truthy(t.get("deletedAt")) {
        Bucket::Trashed
    } else if truthy(t.get("completedAt")) {
        Bucket::Done
    } else {
        Bucket::Open
    }
}

/// How a bucket is sorted (`buckets`).
fn sort_of(b: Bucket) -> fn(&Obj, &Obj) -> std::cmp::Ordering {
    match b {
        Bucket::Open => by_order,
        Bucket::Done => |a, b| newest_first("completedAt", a, b),
        Bucket::Trashed => |a, b| newest_first("deletedAt", a, b),
    }
}

/// A list's bucket.
fn bucket(l: &mut ListOut, b: Bucket) -> &mut Vec<String> {
    match b {
        Bucket::Open => &mut l.open,
        Bucket::Done => &mut l.done,
        Bucket::Trashed => &mut l.trashed,
    }
}

/// Where task `t` is or goes in `ids`, sorted by `cmp` (the tasks by ID in `tasks`).
fn position(
    ids: &[String],
    t: &Obj,
    tasks: &IndexMap<String, Obj>,
    cmp: fn(&Obj, &Obj) -> std::cmp::Ordering,
) -> usize {
    ids.partition_point(|x| tasks.get(x).is_none_or(|o| cmp(o, t).is_lt()))
}

/// Takes task `t` out of sorted `ids`: where it was.
fn take_out(
    ids: &mut Vec<String>,
    id: &str,
    t: &Obj,
    tasks: &IndexMap<String, Obj>,
    cmp: fn(&Obj, &Obj) -> std::cmp::Ordering,
) -> Option<usize> {
    let at = position(ids, t, tasks, cmp);
    let at = if ids.get(at).is_some_and(|x| x == id) {
        at
    } else {
        ids.iter().position(|x| x == id)?
    };
    ids.remove(at);
    Some(at)
}

/// Puts task `t` into sorted `ids`: where.
fn put_in(
    ids: &mut Vec<String>,
    id: &str,
    t: &Obj,
    tasks: &IndexMap<String, Obj>,
    cmp: fn(&Obj, &Obj) -> std::cmp::Ordering,
) -> usize {
    let at = position(ids, t, tasks, cmp);
    ids.insert(at, id.to_owned());
    at
}

/// The parent a shown task shows under.
fn parent_of(t: &Obj) -> Option<&str> {
    t.get("parent").and_then(Value::as_str)
}

/// Whether a shown task is in `trashed_tasks`: in the trash, in a list that isn't.
fn in_trash(t: &Obj, lists: &IndexMap<String, ListOut>) -> bool {
    truthy(t.get("deletedAt"))
        && lists
            .get(str_of(t, "listId"))
            .is_some_and(|l| !truthy(l.fields.get("deletedAt")))
}

/// Files `id` under `key`.
fn put(sets: &mut Sets, key: &str, id: &str) {
    sets.entry(key.to_owned())
        .or_default()
        .insert(id.to_owned());
}

/// Takes `id` from under `key`.
fn take(sets: &mut Sets, key: &str, id: &str) {
    if let Some(set) = sets.get_mut(key) {
        set.remove(id);
        if set.is_empty() {
            sets.remove(key);
        }
    }
}

/// Sets or removes `key` in `map`: whether that changed it.
fn patch<T: PartialEq>(map: &mut IndexMap<String, T>, key: &str, value: Option<T>) -> bool {
    match value {
        Some(v) if map.get(key) == Some(&v) => false,
        Some(v) => {
            map.insert(key.to_owned(), v);
            true
        }
        None => map.shift_remove(key).is_some(),
    }
}

/// Replaces `*old` with `new`: whether that changed it.
fn replace<T: PartialEq>(old: &mut T, new: T) -> bool {
    if *old == new {
        return false;
    }
    *old = new;
    true
}

impl ViewBuilder {
    /// The view as of the last [`ViewBuilder::update`] (empty before any).
    #[must_use]
    pub fn view(&self) -> &ViewData {
        self.live.as_ref().map_or(&NO_VIEW, |l| &l.view)
    }

    /// `ViewBuilder#update`: these records came or changed and those went; the view after them
    /// ([`ViewBuilder::view`]) and what changed in it.
    pub fn apply(
        &mut self,
        changed: impl IntoIterator<Item = Record>,
        removed: impl IntoIterator<Item = String>,
        options: &ViewOptions<'_>,
    ) -> ViewDelta {
        for id in removed {
            self.remove(&id);
        }
        for r in changed {
            self.add(r);
        }
        self.update(options)
    }

    /// Brings the view ([`ViewBuilder::view`]) up to date with the records added and removed
    /// since the last update and with these options: what changed in it. The first works it all
    /// out ([`ViewDelta::full`]).
    pub fn update(&mut self, options: &ViewOptions<'_>) -> ViewDelta {
        let Some(mut live) = self.live.take() else {
            let view = self.build(options);
            let mut kids = Sets::new();
            for (id, t) in &view.tasks {
                if let Some(p) = parent_of(t) {
                    put(&mut kids, p, id);
                }
            }
            let shows = |list: &str| {
                view.all_lists
                    .get(list)
                    .is_some_and(|l| !truthy(l.fields.get("deletedAt")))
            };
            let habits = self.habit_cache(&shows, options);
            self.live = Some(Box::new(Live {
                view,
                kids,
                habits,
                inbox_name: options.inbox_name.to_owned(),
                german: options.german,
                me: options.me.map(str::to_owned),
                watched: options.watched.clone(),
                owners: options.owners.clone(),
                inboxes: self.inboxes(options.owners),
            }));
            self.dirty = Dirty::default();
            return ViewDelta {
                full: true,
                ..ViewDelta::default()
            };
        };
        let mut dirty = std::mem::take(&mut self.dirty);
        if live.me.as_deref() != options.me || live.watched != *options.watched {
            dirty.all_habits = true;
            live.me = options.me.map(str::to_owned);
            live.watched = options.watched.clone();
        }
        if live.inbox_name != options.inbox_name {
            for (id, l) in &live.view.all_lists {
                if truthy(l.fields.get("inbox")) {
                    dirty.list_fields.insert(id.clone());
                }
            }
            options.inbox_name.clone_into(&mut live.inbox_name);
        }
        if live.german != options.german {
            let shops = live.view.all_lists.iter();
            let grouped = |l: &ListOut| {
                let sections = l.fields.get("sections").and_then(Value::as_array);
                sections.is_some_and(|s| s.iter().any(|s| s.get("group").is_some()))
            };
            (dirty.list_fields).extend(shops.filter(|(_, l)| grouped(l)).map(|(id, _)| id.clone()));
            live.german = options.german;
        }
        if dirty.lists || live.owners != *options.owners {
            if live.owners != *options.owners {
                live.owners.clone_from(options.owners);
            }
            let inboxes = self.inboxes(options.owners);
            if inboxes != live.inboxes {
                dirty.lists = true;
                (dirty.list_fields).extend(inboxes.symmetric_difference(&live.inboxes).cloned());
                live.inboxes = inboxes;
            }
        }
        let mut delta = ViewDelta::default();
        let trash_full = self.patch_tasks(&mut live, &dirty, &mut delta);
        self.patch_lists(&mut live, &dirty, trash_full, &mut delta);
        self.patch_habits(&mut live, &dirty, options, &mut delta);
        self.patch_small(&mut live, &dirty, &mut delta);
        self.live = Some(live);
        delta
    }

    /// Notes what a record's part touches in the view (as it comes, or before it goes).
    pub(super) fn mark(&mut self, r: &Record, part: &Part) {
        let d = &mut self.dirty;
        match part {
            Part::Item(t) => {
                let t = t.clone();
                self.task_changed(&t);
            }
            Part::Comment(task) | Part::Read(task) => {
                d.tasks.insert(task.clone());
            }
            Part::Section => {
                d.list_fields.insert(r.space_id.clone());
            }
            Part::Placement(_) => d.lists = true,
            Part::List => {
                d.lists = true;
                d.list_fields.insert(r.id.clone());
            }
            Part::Habit => {
                d.habits.insert(r.id.clone());
            }
            Part::HabitPrefs(h) | Part::HabitLog(h) => {
                d.habits.insert(h.clone());
            }
            Part::Category => {
                d.categories = true;
                d.all_habits = true;
            }
            Part::Template => d.templates = true,
            Part::Filter => d.filters = true,
            Part::Calendar => d.calendars = true,
            Part::Profile => {
                d.profiles.insert(r.space_id.clone());
            }
            Part::Contact(user) => {
                d.contacts.insert(user.clone());
            }
            Part::Keyed(k, key) => {
                d.keyed.insert((*k, key.clone()));
            }
            Part::Other => {}
        }
    }

    /// `#taskChanged`: the task, the tasks its record is the parent of, and its chain of parents
    /// (a loop through it changes what each in the loop shows under).
    fn task_changed(&mut self, t: &Tree) {
        let mut ids: Vec<String> = vec![t.id.clone()];
        ids.extend(under(&self.index.children_of, &t.id).cloned());
        let mut seen = BTreeSet::from([t.id.clone()]);
        let mut p = t.parent.clone();
        while let Some(at) = p {
            if !seen.insert(at.clone()) {
                break;
            }
            p = self.tree(&at).and_then(|x| x.parent.clone());
            ids.push(at);
        }
        self.dirty.tasks.extend(ids);
    }

    /// The dirty tasks shown anew, spliced into their lists, the trash and their parents'
    /// subtasks: whether the trash is to be worked out again whole.
    #[expect(
        clippy::too_many_lines,
        reason = "a task out of each place, then into it"
    )]
    fn patch_tasks(&self, live: &mut Live, dirty: &Dirty, delta: &mut ViewDelta) -> bool {
        let changes: Vec<(&String, Option<Obj>)> = dirty
            .tasks
            .iter()
            .filter_map(|id| {
                let new = self
                    .tree(id)
                    .and_then(|t| self.shown_task(t, self.shown_parent(t).as_ref()));
                (live.view.tasks.get(id) != new.as_ref()).then_some((id, new))
            })
            .collect();
        // Many changes in one list: sorted anew rather than spliced, one by one.
        let mut per_list: BTreeMap<String, usize> = BTreeMap::new();
        let mut in_trash_count = 0;
        for (id, new) in &changes {
            for t in [live.view.tasks.get(*id), new.as_ref()]
                .into_iter()
                .flatten()
            {
                *per_list.entry(str_of(t, "listId").to_owned()).or_default() += 1;
                if in_trash(t, &live.view.all_lists) {
                    in_trash_count += 1;
                }
            }
        }
        let sort_anew: BTreeSet<String> = per_list
            .into_iter()
            .filter(|(_, n)| *n > PATCH_LIMIT)
            .map(|(l, _)| l)
            .collect();
        let trash_full = in_trash_count > PATCH_LIMIT;

        let Live { view, kids, .. } = live;
        let ViewData {
            tasks,
            all_lists,
            subtasks,
            trashed_tasks,
            ..
        } = view;
        let mut parents: BTreeSet<String> = BTreeSet::new();
        for (id, new) in changes {
            let old = tasks.get(id).cloned();
            let mut was: Option<(String, Bucket, usize)> = None;
            if let Some(o) = &old {
                let list = str_of(o, "listId");
                if !sort_anew.contains(list)
                    && let Some(l) = all_lists.get_mut(list)
                {
                    let b = bucket_of(o);
                    if let Some(at) = take_out(bucket(l, b), id, o, tasks, sort_of(b)) {
                        was = Some((list.to_owned(), b, at));
                    }
                }
                if !trash_full && in_trash(o, all_lists) {
                    take_out(trashed_tasks, id, o, tasks, sort_of(Bucket::Trashed));
                    delta.trashed_tasks = true;
                }
                if let Some(p) = parent_of(o) {
                    take(kids, p, id);
                    parents.insert(p.to_owned());
                }
            }
            match &new {
                Some(n) => {
                    tasks.insert(id.clone(), n.clone());
                }
                None => {
                    tasks.shift_remove(id);
                }
            }
            let mut is: Option<(String, Bucket, usize)> = None;
            if let Some(n) = &new {
                let list = str_of(n, "listId");
                if !sort_anew.contains(list)
                    && let Some(l) = all_lists.get_mut(list)
                {
                    let b = bucket_of(n);
                    let at = put_in(bucket(l, b), id, n, tasks, sort_of(b));
                    is = Some((list.to_owned(), b, at));
                }
                if !trash_full && in_trash(n, all_lists) {
                    put_in(trashed_tasks, id, n, tasks, sort_of(Bucket::Trashed));
                    delta.trashed_tasks = true;
                }
                if let Some(p) = parent_of(n) {
                    put(kids, p, id);
                    parents.insert(p.to_owned());
                }
            }
            // Taken out and put back where it was: the list's tasks are as they were.
            if was != is {
                for (list, _, _) in [was, is].into_iter().flatten() {
                    delta.lists.insert(list);
                }
            }
            delta.tasks.push(TaskChange {
                id: id.clone(),
                before: old.as_ref().map(|o| link_task(id, o)),
                after: new.as_ref().map(|n| link_task(id, n)),
                was: old,
            });
        }
        for list in sort_anew {
            let Some(l) = all_lists.get_mut(&list) else {
                continue;
            };
            let (open, done, trashed) =
                buckets(under(&self.index.tasks_of, &list).filter_map(|t| tasks.get(t)));
            let mut changed = replace(&mut l.open, open);
            changed |= replace(&mut l.done, done);
            changed |= replace(&mut l.trashed, trashed);
            if changed {
                delta.lists.insert(list);
            }
        }
        for p in parents {
            let shown: Vec<&Obj> = under(kids, &p)
                .filter_map(|t| tasks.get(t))
                .filter(|t| !truthy(t.get("deletedAt")))
                .collect();
            let ids = (!shown.is_empty()).then(|| subtask_ids(shown));
            if patch(subtasks, &p, ids) {
                delta.subtasks.insert(p);
            }
        }
        trash_full
    }

    /// The lists' fields, parents and order, and the trash when which lists are in it changed.
    fn patch_lists(&self, live: &mut Live, dirty: &Dirty, trash_full: bool, delta: &mut ViewDelta) {
        let view = &mut live.view;
        let mut trash_lists = false;
        let metas: IndexMap<&str, Obj> = if dirty.lists {
            in_order(Some(&self.index.lists))
                .filter_map(|id| Some((id.as_str(), self.list_meta(id)?)))
                .collect()
        } else {
            IndexMap::new()
        };
        let parents = dirty.lists.then(|| self.list_parents(&metas));
        if dirty.lists {
            let gone: Vec<String> = view
                .all_lists
                .keys()
                .filter(|id| !metas.contains_key(id.as_str()))
                .cloned()
                .collect();
            for id in gone {
                view.all_lists.shift_remove(&id);
                delta.lists.insert(id);
                trash_lists = true;
            }
        }
        let candidates: Vec<&str> = if dirty.lists {
            metas.keys().copied().collect()
        } else {
            dirty.list_fields.iter().map(String::as_str).collect()
        };
        for id in candidates {
            let parent = match &parents {
                Some(p) => p.get(id).cloned().flatten(),
                None => view
                    .all_lists
                    .get(id)
                    .and_then(|l| l.fields.get("parent"))
                    .and_then(Value::as_str)
                    .map(str::to_owned),
            };
            let had = view.all_lists.get(id);
            // Only its parent could have changed, and it didn't.
            if had.is_some()
                && !dirty.list_fields.contains(id)
                && had
                    .and_then(|l| l.fields.get("parent"))
                    .and_then(Value::as_str)
                    == parent.as_deref()
            {
                continue;
            }
            let Some(meta) = metas.get(id).cloned().or_else(|| self.list_meta(id)) else {
                continue;
            };
            let inbox = (live.inboxes.contains(id)).then_some(live.inbox_name.as_str());
            let fields = self.list_fields(id, meta, parent, inbox, live.german);
            let trashed = |f: &Obj| truthy(f.get("deletedAt"));
            match view.all_lists.get_mut(id) {
                Some(l) => {
                    if l.fields != fields {
                        trash_lists |= trashed(&l.fields) != trashed(&fields);
                        l.fields = fields;
                        delta.lists.insert(id.to_owned());
                    }
                }
                None => {
                    let (open, done, trashed) =
                        buckets(under(&self.index.tasks_of, id).filter_map(|t| view.tasks.get(t)));
                    view.all_lists.insert(
                        id.to_owned(),
                        ListOut {
                            fields,
                            open,
                            done,
                            trashed,
                        },
                    );
                    delta.lists.insert(id.to_owned());
                    trash_lists = true;
                }
            }
        }
        if dirty.lists {
            let before = (
                view.inbox.take(),
                std::mem::take(&mut view.lists),
                std::mem::take(&mut view.archived_lists),
                std::mem::take(&mut view.trashed_lists),
            );
            lists_in_order(view);
            delta.list_order = before
                != (
                    view.inbox.clone(),
                    view.lists.clone(),
                    view.archived_lists.clone(),
                    view.trashed_lists.clone(),
                );
        }
        if trash_lists || trash_full {
            let trash = trashed_tasks(view);
            delta.trashed_tasks |= replace(&mut view.trashed_tasks, trash);
        }
    }

    /// The habits whose records changed (all of them when what they depend on did), sorted again.
    fn patch_habits(
        &self,
        live: &mut Live,
        dirty: &Dirty,
        options: &ViewOptions<'_>,
        delta: &mut ViewDelta,
    ) {
        // A list in the trash (or gone) takes its habits along.
        let all = dirty.all_habits || dirty.lists;
        if !all && dirty.habits.is_empty() {
            return;
        }
        let lists = &live.view.all_lists;
        let shows = |list: &str| {
            lists
                .get(list)
                .is_some_and(|l| !truthy(l.fields.get("deletedAt")))
        };
        let ids: BTreeSet<String> = if all {
            live.habits
                .keys()
                .chain(in_order(Some(&self.index.habits)))
                .cloned()
                .collect()
        } else {
            dirty.habits.clone()
        };
        for id in ids {
            match self.habit_of(&id, &shows, options) {
                Some(h) => {
                    live.habits.insert(id, h);
                }
                None => {
                    live.habits.remove(&id);
                }
            }
        }
        // (Sorted again even when none changed: a record that came again comes later in the
        // sort's input, and a habit's order may be missing.)
        let (active, archived) = self.arrange_habits(&live.habits);
        let view = &mut live.view;
        let mut changed = replace(&mut view.habits, active);
        changed |= replace(&mut view.archived_habits, archived);
        if dirty.categories {
            changed |= replace(&mut view.habit_categories, self.categories());
        }
        delta.habits = changed;
    }

    /// The small kinds whose records changed.
    fn patch_small(&self, live: &mut Live, dirty: &Dirty, delta: &mut ViewDelta) {
        let view = &mut live.view;
        let sorted = |bag, of: fn(&Record) -> Obj| {
            let mut v: Vec<Obj> = self.records(in_order(Some(bag))).map(of).collect();
            crate::sorted::sort_shared(&mut v, by_order);
            v
        };
        if dirty.calendars {
            delta.calendars = replace(
                &mut view.calendars,
                sorted(&self.index.calendars, calendar_of),
            );
        }
        if dirty.filters {
            delta.filters = replace(&mut view.filters, sorted(&self.index.filters, filter_of));
        }
        if dirty.templates {
            delta.templates = replace(
                &mut view.templates,
                sorted(&self.index.templates, template_of),
            );
        }
        for space in &dirty.profiles {
            let profile = self
                .is(space, &Part::Profile)
                .then(|| self.get(space).map(profile_of))
                .flatten();
            delta.profiles |= patch(&mut view.profiles, space, profile);
        }
        for user in &dirty.contacts {
            let space = self.profile_space(user).map(|(_, p)| p);
            delta.profile_spaces |= patch(&mut view.profile_spaces, user, space);
        }
        for (kind, key) in &dirty.keyed {
            let bag = self.index.keyed.get(kind).and_then(|m| m.get(key));
            let value = self.keyed_value(*kind, bag).map(|(_, v)| v);
            let (map, flag) = match kind {
                Keyed::Follow => (&mut view.follows, &mut delta.follows),
                Keyed::Notify => (&mut view.notify_levels, &mut delta.notify_levels),
                Keyed::ListLayout => (&mut view.list_layouts, &mut delta.list_layouts),
                Keyed::Seen => (&mut view.seen, &mut delta.seen),
                Keyed::Looked => (&mut view.looked, &mut delta.looked),
                Keyed::ReminderSeen => (&mut view.reminders_seen, &mut delta.reminders_seen),
                Keyed::Device => (&mut view.devices, &mut delta.devices),
            };
            *flag |= patch(map, key, value);
        }
    }
}
