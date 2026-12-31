//! The view as `ViewBuilder::build` worked it out before it kept indexes: every record parsed
//! again and every task's comments and reads found by a walk over all of them. Kept for the tests,
//! which check the indexed build gives the same view.

use std::cmp::Ordering;

use indexmap::IndexMap;
use serde_json::Value;

use super::{
    EMPTY, ListOut, Obj, Record, ViewData, ViewOptions, attachments_of, by_order, checklist_items,
    cmp_values, copy, inbox, key, lists_in_order, newest_first, or, or_null, str_of, trashed_tasks,
    val,
};
use crate::habits::{HabitParts, resolve_habit};
use crate::js::{cmp_utf16, to_number, truthy};
use crate::merge::max_t;
use crate::repeat::join_repeat;
use crate::repo::shopping::is_shopping;
use crate::shopping::shown_name;
use crate::task_tree::{TreeTask, shown_parent};

/// A task made from its record, for the tree rules.
struct Base {
    id: String,
    list_id: String,
    parent: Option<String>,
    deleted: bool,
    task: Obj,
}

impl TreeTask for Base {
    fn id(&self) -> &str {
        &self.id
    }
    fn list_id(&self) -> &str {
        &self.list_id
    }
    fn parent(&self) -> Option<&str> {
        self.parent.as_deref()
    }
    fn deleted(&self) -> bool {
        self.deleted
    }
}

/// A comment as shown, with the list it's in.
struct CommentOf {
    list_id: String,
    task_id: String,
    comment: Obj,
}

/// What each kind of record says, gathered in the order they came (`ViewBuilder`'s maps).
#[derive(Default)]
struct Parts<'a> {
    templates: IndexMap<&'a str, Obj>,
    filters: IndexMap<&'a str, Obj>,
    calendars: IndexMap<&'a str, Obj>,
    /// Habit records not in the trash: the record, its payload and fields
    habits: IndexMap<&'a str, (&'a Record, &'a Obj, &'a Obj)>,
    /// habitPrefs payloads by habit ID
    habit_prefs: IndexMap<&'a str, &'a Obj>,
    /// habitLogs by habit ID: their space and fields
    habit_logs: IndexMap<&'a str, Vec<(&'a str, &'a Obj)>>,
    categories: IndexMap<&'a str, Obj>,
    profiles: IndexMap<&'a str, Obj>,
    /// Contacts: record ID, user ID, profile space
    contacts: Vec<(&'a str, &'a str, &'a Value)>,
    comments: Vec<CommentOf>,
    follows: Vec<(&'a str, &'a Value)>,
    notifies: Vec<(&'a str, &'a Value)>,
    list_layouts: Vec<(&'a str, &'a Value)>,
    seens: Vec<(&'a str, &'a Value)>,
    lookeds: Vec<(&'a str, &'a Value)>,
    reminder_seens: Vec<(&'a str, &'a Value)>,
    devices: Vec<(&'a str, &'a Value)>,
    /// Reads: record ID, item, when
    reads: Vec<(&'a str, &'a str, Option<&'a Value>)>,
    /// Placements: record ID, list, parent
    placements: Vec<(&'a str, &'a str, Option<&'a str>)>,
    base: IndexMap<String, Base>,
    /// Sections: their list and object
    sections: Vec<(&'a str, Obj)>,
    list_meta: IndexMap<&'a str, Obj>,
}

/// Records whose `fields[k]` is a string: that and `fields[v]`.
fn push_keyed<'a>(to: &mut Vec<(&'a str, &'a Value)>, f: &'a Obj, k: &str, v: &str) {
    if let Some(k) = key(f, k) {
        to.push((k, val(f, v)));
    }
}

impl<'a> Parts<'a> {
    /// `ViewBuilder#add`
    #[expect(
        clippy::too_many_lines,
        reason = "one arm per record type, as the TS's switch"
    )]
    fn add(&mut self, r: &'a Record) {
        let Some(p) = r.payload.as_ref() else {
            return;
        };
        let f = p.get("fields").and_then(Value::as_object).unwrap_or(&EMPTY);
        let id = r.id.as_str();
        let deleted = truthy(f.get("deletedAt"));
        let named = |extra: &[&str]| {
            let mut o = Obj::new();
            o.insert("id".into(), id.into());
            copy(&mut o, f, "name");
            for k in extra {
                copy(&mut o, f, k);
            }
            o
        };
        match r.kind() {
            Some("template") if !deleted => {
                let mut o = named(&[]);
                o.insert("icon".into(), or_null(f, "icon"));
                copy(&mut o, f, "order");
                copy(&mut o, f, "content");
                self.templates.insert(id, o);
            }
            Some("filter") if !deleted => {
                let mut o = named(&[]);
                o.insert("icon".into(), or_null(f, "icon"));
                copy(&mut o, f, "order");
                copy(&mut o, f, "rules");
                o.insert("description".into(), or(f, "description", "".into()));
                self.filters.insert(id, o);
            }
            Some("calendar") if !deleted => {
                let mut o = named(&["color", "source"]);
                o.insert("hidden".into(), or(f, "hidden", false.into()));
                copy(&mut o, f, "inToday");
                o.insert("notify".into(), or(f, "notify", "off".into()));
                o.insert("notifyAllDay".into(), or(f, "notifyAllDay", true.into()));
                o.insert("viaServer".into(), or(f, "viaServer", true.into()));
                copy(&mut o, f, "order");
                self.calendars.insert(id, o);
            }
            Some("habit") if !deleted => {
                self.habits.insert(id, (r, p, f));
            }
            Some("habitPrefs") => {
                if let Some(habit) = key(f, "habit") {
                    self.habit_prefs.insert(habit, p);
                }
            }
            Some("habitLog") => {
                if let Some(habit) = key(f, "habit") {
                    self.habit_logs
                        .entry(habit)
                        .or_default()
                        .push((r.space_id.as_str(), f));
                }
            }
            Some("habitCategory") if !deleted => {
                let o = named(&["order"]);
                self.categories.insert(id, o);
            }
            Some("profile") if r.id == r.space_id => {
                let mut o = Obj::new();
                for k in ["name", "initials", "color", "avatar"] {
                    o.insert(k.into(), or_null(f, k));
                }
                for k in ["nameFromOidc", "avatarFromOidc"] {
                    o.insert(k.into(), or(f, k, false.into()));
                }
                self.profiles.insert(r.space_id.as_str(), o);
            }
            Some("contact") if truthy(f.get("profile")) => {
                if let (Some(user), Some(profile)) = (key(f, "userId"), f.get("profile")) {
                    self.contacts.push((id, user, profile));
                }
            }
            Some("comment") if !deleted => {
                let Some(task) = key(f, "item") else {
                    return;
                };
                let mut c = Obj::new();
                c.insert("id".into(), id.into());
                c.insert("taskId".into(), task.into());
                copy(&mut c, f, "body");
                copy(&mut c, f, "author");
                copy(&mut c, f, "createdAt");
                c.insert("editedAt".into(), or_null(f, "editedAt"));
                c.insert(
                    "attachments".into(),
                    Value::Array(attachments_of(
                        f.get("attachments").and_then(Value::as_object),
                    )),
                );
                self.comments.push(CommentOf {
                    list_id: r.space_id.clone(),
                    task_id: task.to_owned(),
                    comment: c,
                });
            }
            Some("follow") => push_keyed(&mut self.follows, f, "item", "on"),
            Some("notify") => push_keyed(&mut self.notifies, f, "list", "level"),
            Some("listLayout") => push_keyed(&mut self.list_layouts, f, "list", "layout"),
            Some("seen") => push_keyed(&mut self.seens, f, "space", "seq"),
            Some("looked") => push_keyed(&mut self.lookeds, f, "space", "seq"),
            Some("reminderSeen") => push_keyed(&mut self.reminder_seens, f, "item", "at"),
            Some("device") => push_keyed(&mut self.devices, f, "device", "ua"),
            Some("read") => {
                if let Some(item) = key(f, "item") {
                    self.reads.push((id, item, f.get("at")));
                }
            }
            Some("placement") => {
                if let Some(list) = key(f, "list") {
                    self.placements.push((id, list, key(f, "parent")));
                }
            }
            Some("item") => {
                let Some(task) = task_of(r, p, f) else {
                    return;
                };
                self.base.insert(
                    r.id.clone(),
                    Base {
                        id: r.id.clone(),
                        list_id: r.space_id.clone(),
                        parent: key(f, "parent")
                            .filter(|p| !p.is_empty())
                            .map(str::to_owned),
                        deleted,
                        task,
                    },
                );
            }
            Some("section") if !deleted => {
                let mut o = Obj::new();
                o.insert("id".into(), id.into());
                o.insert("listId".into(), r.space_id.clone().into());
                copy(&mut o, f, "name");
                copy(&mut o, f, "order");
                copy(&mut o, f, "group");
                self.sections.push((r.space_id.as_str(), o));
            }
            Some("list") if r.id == r.space_id => {
                let mut o = named(&[]);
                o.insert("inbox".into(), or(f, "inbox", false.into()));
                copy(&mut o, f, "order");
                o.insert("deletedAt".into(), or_null(f, "deletedAt"));
                for k in ["color", "icon", "tint"] {
                    o.insert(k.into(), or_null(f, k));
                }
                o.insert("description".into(), or(f, "description", "".into()));
                o.insert("layout".into(), or(f, "layout", "list".into()));
                o.insert("archivedAt".into(), or_null(f, "archivedAt"));
                o.insert("sharedParent".into(), or_null(f, "parent"));
                o.insert("kind".into(), or(f, "kind", "list".into()));
                o.insert("view".into(), or_null(f, "view"));
                o.insert("forRoutine".into(), or(f, "forRoutine", false.into()));
                if is_shopping(f) {
                    o.insert("shopping".into(), true.into());
                    super::cart_for_none(&mut o);
                }
                self.list_meta.insert(id, o);
            }
            _ => {}
        }
    }
}

/// The old `ViewBuilder::build`, on records in the order they came.
#[expect(clippy::too_many_lines, reason = "the TS's #build, part by part")]
pub(super) fn build(records: &[&Record], options: &ViewOptions<'_>) -> ViewData {
    let mut parts = Parts::default();
    for r in records {
        parts.add(r);
    }
    let mut out = ViewData::default();

    // Which tasks have a parent to show under; then the tasks themselves.
    let lookup = |id: &str| parts.base.get(id);
    let parent_of: IndexMap<&str, String> = parts
        .base
        .values()
        .filter_map(|b| Some((b.id.as_str(), shown_parent(b, &lookup)?)))
        .collect();
    for b in parts.base.values() {
        out.tasks.insert(
            b.id.clone(),
            shown_task(b, &parts, parent_of.get(b.id.as_str())),
        );
    }

    // Subtasks by the parent they show under.
    let mut kids: IndexMap<&str, Vec<&Obj>> = IndexMap::new();
    for (id, parent) in &parent_of {
        if let Some(t) = out.tasks.get(*id).filter(|t| !truthy(t.get("deletedAt"))) {
            kids.entry(parent.as_str()).or_default().push(t);
        }
    }
    for (parent, mut ts) in kids {
        ts.sort_by(|a, b| by_order(a, b));
        let (open, done): (Vec<&Obj>, Vec<&Obj>) =
            ts.into_iter().partition(|t| !truthy(t.get("completedAt")));
        let ids = open
            .into_iter()
            .chain(done)
            .map(|t| str_of(t, "id").to_owned());
        out.subtasks.insert(parent.to_owned(), ids.collect());
    }

    // Where each list shows: inside its shared parent, else where this user put it.
    let parents = list_parents(&parts);
    let marked: Vec<inbox::Marked> = records
        .iter()
        .filter(|r| r.id == r.space_id)
        .filter_map(|r| inbox::marked(&r.id, r.payload.as_ref()))
        .collect();
    let inboxes = inbox::counted(&marked, options.owners, |id| {
        parts.list_meta.get(id).map(|m| truthy(m.get("deletedAt")))
    });
    for (id, meta) in &parts.list_meta {
        let mut fields = meta.clone();
        let is_inbox = inboxes.contains(*id);
        fields.insert("inbox".into(), is_inbox.into());
        if is_inbox {
            fields.insert("name".into(), options.inbox_name.into());
        }
        fields.insert(
            "parent".into(),
            parents
                .get(*id)
                .cloned()
                .flatten()
                .map_or(Value::Null, Value::String),
        );
        let mut sections: Vec<&Obj> = parts
            .sections
            .iter()
            .filter(|(list, _)| list == id)
            .map(|(_, s)| s)
            .collect();
        sections.sort_by(|a, b| by_order(a, b));
        let named = |s: &Obj| {
            let mut s = s.clone();
            let group = s.get("group").and_then(Value::as_str);
            let name = group.map(|g| shown_name(g, str_of(&s, "name"), options.german).to_owned());
            if let Some(name) = name {
                s.insert("name".into(), name.into());
            }
            Value::Object(s)
        };
        fields.insert(
            "sections".into(),
            Value::Array(sections.into_iter().map(named).collect()),
        );
        let (mut open, mut done, mut trashed) = (Vec::new(), Vec::new(), Vec::new());
        for t in out.tasks.values().filter(|t| str_of(t, "listId") == *id) {
            if truthy(t.get("deletedAt")) {
                trashed.push(t);
            } else if truthy(t.get("completedAt")) {
                done.push(t);
            } else {
                open.push(t);
            }
        }
        open.sort_by(|a, b| by_order(a, b));
        done.sort_by(|a, b| newest_first("completedAt", a, b));
        trashed.sort_by(|a, b| newest_first("deletedAt", a, b));
        let ids = |ts: Vec<&Obj>| ts.into_iter().map(|t| str_of(t, "id").to_owned()).collect();
        out.all_lists.insert(
            (*id).to_owned(),
            ListOut {
                fields,
                open: ids(open),
                done: ids(done),
                trashed: ids(trashed),
            },
        );
    }
    lists_in_order(&mut out);
    out.trashed_tasks = trashed_tasks(&out);

    habits_of(&parts, options, &mut out);

    let sorted = |m: &IndexMap<&str, Obj>| {
        let mut v: Vec<Obj> = m.values().cloned().collect();
        v.sort_by(by_order);
        v
    };
    out.calendars = sorted(&parts.calendars);
    out.filters = sorted(&parts.filters);
    out.templates = sorted(&parts.templates);
    out.profiles = parts
        .profiles
        .iter()
        .map(|(k, v)| ((*k).to_owned(), v.clone()))
        .collect();
    let last = |pairs: &[(&str, &Value)]| {
        let mut m = IndexMap::new();
        for (k, v) in pairs {
            m.insert((*k).to_owned(), (*v).clone());
        }
        m
    };
    out.follows = last(&parts.follows);
    out.notify_levels = last(&parts.notifies);
    out.list_layouts = last(&parts.list_layouts);
    out.devices = last(&parts.devices);
    // Of several records for one space or task, the furthest.
    let furthest = |pairs: &[(&str, &Value)]| {
        let mut m: IndexMap<String, Value> = IndexMap::new();
        for (k, n) in pairs {
            let had = m.get(*k).map_or(-1.0, |v| to_number(Some(v)));
            if to_number(Some(n)) > had {
                m.insert((*k).to_owned(), (*n).clone());
            }
        }
        m
    };
    out.seen = furthest(&parts.seens);
    out.looked = furthest(&parts.lookeds);
    out.reminders_seen = furthest(&parts.reminder_seens);
    // Of several contacts for one user, the one with the largest record ID counts.
    let mut spaces: IndexMap<&str, (&str, &Value)> = IndexMap::new();
    for (id, user, profile) in &parts.contacts {
        if spaces
            .get(user)
            .is_none_or(|(had, _)| cmp_utf16(id, had) == Ordering::Greater)
        {
            spaces.insert(user, (id, profile));
        }
    }
    out.profile_spaces = spaces
        .into_iter()
        .map(|(user, (_, profile))| (user.to_owned(), profile.clone()))
        .collect();
    out
}

/// `ViewBuilder#shownTask`: the task as shown, with its comments, read state and checked parent.
fn shown_task(base: &Base, parts: &Parts<'_>, parent: Option<&String>) -> Obj {
    let mut comments: Vec<&Obj> = parts
        .comments
        .iter()
        .filter(|c| c.task_id == base.id && c.list_id == base.list_id)
        .map(|c| &c.comment)
        .collect();
    comments.sort_by(|a, b| {
        cmp_values(a.get("createdAt"), b.get("createdAt"))
            .then_with(|| cmp_values(a.get("id"), b.get("id")))
    });
    // Of several read records for one task, the one with the largest ID counts.
    let mut read: Option<(&str, Option<&Value>)> = None;
    for (id, item, at) in &parts.reads {
        if *item == base.id && cmp_utf16(id, read.map_or("", |r| r.0)) == Ordering::Greater {
            read = Some((id, *at));
        }
    }
    let mut t = base.task.clone();
    t.insert(
        "comments".into(),
        Value::Array(comments.into_iter().cloned().map(Value::Object).collect()),
    );
    match read {
        None => {}
        Some((_, Some(at))) => {
            t.insert("readAt".into(), at.clone());
        }
        // (`readAt: undefined` in the TS)
        Some((_, None)) => {
            t.insert("readAt".into(), Value::Null);
        }
    }
    t.insert(
        "parent".into(),
        parent.map_or(Value::Null, |p| Value::String(p.clone())),
    );
    t
}

/// Each list's parent as shown: the shared parent if that's a list there (not in the trash), else
/// the one this user put it in (of several placements, the largest record ID's), else none; a
/// loop leaves the list with the smallest ID in it at the top.
fn list_parents(parts: &Parts<'_>) -> IndexMap<String, Option<String>> {
    let mut placed: IndexMap<&str, (&str, Option<&str>)> = IndexMap::new();
    for (id, list, parent) in &parts.placements {
        if placed
            .get(list)
            .is_none_or(|(had, _)| cmp_utf16(id, had) == Ordering::Greater)
        {
            placed.insert(list, (id, *parent));
        }
    }
    let usable = |id: &str, own: &str| {
        !id.is_empty()
            && id != own
            && parts
                .list_meta
                .get(id)
                .is_some_and(|l| !truthy(l.get("deletedAt")))
    };
    let mut parents: IndexMap<String, Option<String>> = IndexMap::new();
    for (id, l) in &parts.list_meta {
        let placement = placed.get(id).and_then(|(_, p)| *p);
        let parent = l
            .get("sharedParent")
            .and_then(Value::as_str)
            .filter(|p| usable(p, id))
            .or_else(|| placement.filter(|p| usable(p, id)));
        parents.insert((*id).to_owned(), parent.map(str::to_owned));
    }
    let mut ids: Vec<String> = parents.keys().cloned().collect();
    ids.sort_by(|a, b| cmp_utf16(a, b));
    for id in ids {
        let mut seen = vec![id.clone()];
        let mut p = parents.get(&id).cloned().flatten();
        while let Some(at) = p {
            if at == id {
                if let Some(top) = seen.iter().min_by(|a, b| cmp_utf16(a, b)) {
                    parents.insert(top.clone(), None);
                }
                break;
            }
            if seen.contains(&at) {
                break;
            }
            p = parents.get(&at).cloned().flatten();
            seen.push(at);
        }
    }
    parents
}

/// `habits`, `archivedHabits` and `habitCategories`.
fn habits_of(parts: &Parts<'_>, options: &ViewOptions<'_>, out: &mut ViewData) {
    let me = options.me;
    let mut habits: Vec<Obj> = Vec::new();
    for (id, (r, p, f)) in &parts.habits {
        let list_id = match me {
            Some(me) if r.space_id != me => Some(r.space_id.as_str()),
            _ => None,
        };
        // A list in the trash (or not synced yet) takes its habits along.
        if let Some(list) = list_id
            && parts
                .list_meta
                .get(list)
                .is_none_or(|l| truthy(l.get("deletedAt")))
        {
            continue;
        }
        let watched = list_id.and_then(|l| options.watched.get(l));
        let logs = parts
            .habit_logs
            .get(id)
            .into_iter()
            .flatten()
            // Only logs in the habit's own space: anyone can name a habit in theirs.
            .filter(|(space, _)| *space == r.space_id)
            .map(|(_, f)| *f)
            .collect();
        let resolved = resolve_habit(
            &HabitParts {
                id,
                space_id: &r.space_id,
                list_id,
                fields: f,
                stamps: Some(p),
                prefs: parts.habit_prefs.get(id).copied(),
                logs,
            },
            // Watched: an Each-of-us habit shows its owner's track (the watcher has none).
            match watched {
                Some(owner) => owner.as_deref(),
                None => me,
            },
        );
        let got = |k: &str| resolved.get(k).cloned().unwrap_or(Value::Null);
        let mut h = Obj::new();
        h.insert("id".into(), (*id).into());
        h.insert("listId".into(), list_id.map_or(Value::Null, Value::from));
        for k in ["routine", "mode", "joined"] {
            h.insert(k.into(), got(k));
        }
        h.insert(
            "takesPart".into(),
            if truthy(resolved.get("takesPart")) {
                watched.is_none().into()
            } else {
                got("takesPart")
            },
        );
        if watched.is_some() {
            h.insert("watching".into(), true.into());
        }
        h.insert("byPerson".into(), got("byPerson"));
        copy(&mut h, f, "name");
        h.insert("description".into(), or(f, "description", "".into()));
        h.insert("icon".into(), or_null(f, "icon"));
        h.insert("color".into(), or_null(f, "color"));
        copy(&mut h, f, "goal");
        h.insert("reminders".into(), got("reminders"));
        h.insert("order".into(), got("order"));
        // A habit in a deleted (or not yet synced) category shows without one.
        let category = resolved
            .get("category")
            .and_then(Value::as_str)
            .filter(|c| !c.is_empty() && parts.categories.contains_key(c));
        h.insert("category".into(), category.map_or(Value::Null, Value::from));
        h.insert("archivedAt".into(), got("archivedAt"));
        h.insert("createdBy".into(), or_null(f, "createdBy"));
        h.insert("data".into(), got("data"));
        habits.push(h);
    }
    habits.sort_by(by_order);
    let (archived, active): (Vec<Obj>, Vec<Obj>) = habits
        .into_iter()
        .partition(|h| truthy(h.get("archivedAt")));
    let mut archived = archived;
    archived.sort_by(|a, b| newest_first("archivedAt", a, b));
    let mut categories: Vec<Obj> = parts.categories.values().cloned().collect();
    categories.sort_by(by_order);
    out.habits = active;
    out.archived_habits = archived;
    out.habit_categories = categories;
}

/// `view.ts` `taskOf`: the task of an item record by itself (comments, read state and a checked
/// parent come later), or `None` for an item of a kind this version doesn't know.
fn task_of(r: &Record, payload: &Obj, f: &Obj) -> Option<Obj> {
    let note = match f.get("kind") {
        None | Some(Value::Null) => false,
        Some(kind) => match kind.as_str() {
            Some("task") => false,
            Some("note") => true,
            _ => return None,
        },
    };
    let unless_note = |key: &str, default: Value| {
        if note {
            default.clone()
        } else {
            or(f, key, default)
        }
    };
    // Sized once for the 33 fields a task gets here and in `shown_task`, and a few to spare: it
    // isn't grown (and rehashed) four times on the way, nor left with room for 64 (a large
    // account holds one per task: docs/decisions/2026-12-21-memory-ceiling.md).
    let mut t = Obj::with_capacity(36);
    t.insert("id".into(), r.id.clone().into());
    t.insert("listId".into(), r.space_id.clone().into());
    t.insert("kind".into(), if note { "note" } else { "task" }.into());
    copy(&mut t, f, "title");
    t.insert("body".into(), or(f, "body", "".into()));
    t.insert(
        "completedAt".into(),
        unless_note("completedAt", Value::Null),
    );
    t.insert(
        "cancelled".into(),
        (!note && truthy(f.get("completedAt")) && truthy(f.get("cancelled"))).into(),
    );
    t.insert("deletedAt".into(), or_null(f, "deletedAt"));
    copy(&mut t, f, "order");
    t.insert("start".into(), unless_note("start", Value::Null));
    t.insert(
        "reminders".into(),
        unless_note("reminders", Value::Array(Vec::new())),
    );
    let repeat = if note {
        None
    } else {
        join_repeat(
            f.get("repeat")
                .filter(|v| truthy(Some(v)))
                .and_then(Value::as_object),
            f.get("repeatEnd").and_then(Value::as_object),
        )
    };
    t.insert("repeat".into(), repeat.map_or(Value::Null, Value::Object));
    t.insert("deadline".into(), unless_note("deadline", Value::Null));
    t.insert(
        "deadlineReminders".into(),
        unless_note("deadlineReminders", Value::Array(Vec::new())),
    );
    t.insert("someday".into(), unless_note("someday", false.into()));
    t.insert("duration".into(), or_null(f, "duration"));
    t.insert("evening".into(), unless_note("evening", false.into()));
    t.insert("priority".into(), or(f, "priority", 0.into()));
    t.insert("tags".into(), {
        let tags = or(f, "tags", Value::Array(Vec::new()));
        let unique = tags.as_array().and_then(|t| crate::tags::unique_tags(t));
        unique.map_or(tags, Value::Array)
    });
    t.insert("section".into(), or_null(f, "section"));
    t.insert("parent".into(), or_null(f, "parent"));
    t.insert("touched".into(), max_t(payload).unwrap_or_default().into());
    t.insert("checklistMode".into(), or(f, "checklistMode", false.into()));
    t.insert(
        "checklist".into(),
        Value::Array(checklist_items(
            f.get("checklist").and_then(Value::as_object),
        )),
    );
    t.insert("pinnedAt".into(), or_null(f, "pinnedAt"));
    t.insert("assignee".into(), unless_note("assignee", Value::Null));
    t.insert("createdBy".into(), or_null(f, "createdBy"));
    t.insert("assignedBy".into(), or_null(f, "assignedBy"));
    t.insert("completedBy".into(), or_null(f, "completedBy"));
    t.insert("comments".into(), Value::Array(Vec::new()));
    t.insert("readAt".into(), Value::Null);
    t.insert(
        "attachments".into(),
        Value::Array(attachments_of(
            f.get("attachments").and_then(Value::as_object),
        )),
    );
    t.insert(
        "formerIds".into(),
        or(f, "formerIds", Value::Array(Vec::new())),
    );
    Some(t)
}
