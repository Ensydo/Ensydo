//! `view.ts`: the view of the local data every app shows, worked out from the decrypted records.
//! Tests: `packages/core/src/view.test.ts`, `file-types.test.ts` (on the shim).

use std::cmp::Ordering;
use std::sync::LazyLock;

use indexmap::IndexMap;
use serde_json::{Map, Value};

use crate::file_types::type_by_name;
use crate::habits::{HabitParts, resolve_habit};
use crate::js::{cmp_utf16, to_number, truthy};
use crate::links::{LinkIndex, LinkSource, LinkTask};
use crate::merge::max_t;
use crate::repeat::join_repeat;
use crate::schema::is_personal_only;
use crate::task_tree::{TreeTask, shown_parent};

/// `view.ts` `cmp` on two values the TS compares with `<` and `>`: strings by UTF-16 code units;
/// anything else (`undefined`) compares equal.
pub(crate) fn cmp_values(a: Option<&Value>, b: Option<&Value>) -> Ordering {
    match (a.and_then(Value::as_str), b.and_then(Value::as_str)) {
        (Some(a), Some(b)) => cmp_utf16(a, b),
        _ => Ordering::Equal,
    }
}

/// An entry's `fields` object.
fn fields(entry: &Value) -> Option<&Map<String, Value>> {
    entry.get("fields").and_then(Value::as_object)
}

/// `view.ts` `checklistItems`: a task's checklist lines that aren't deleted, open ones by order,
/// then checked ones by order, as `{ id, text, done, order }`.
#[must_use]
pub fn checklist_items(lines: Option<&Map<String, Value>>) -> Vec<Value> {
    let mut items: Vec<Map<String, Value>> = lines
        .into_iter()
        .flatten()
        .filter_map(|(id, entry)| {
            let l = fields(entry)?;
            if truthy(l.get("deletedAt")) {
                return None;
            }
            let mut item = Map::new();
            item.insert("id".into(), Value::String(id.clone()));
            item.insert(
                "text".into(),
                l.get("text")
                    .filter(|v| !v.is_null())
                    .cloned()
                    .unwrap_or_else(|| Value::String(String::new())),
            );
            item.insert("done".into(), l.get("done").cloned().unwrap_or(Value::Null));
            if let Some(order) = l.get("order") {
                item.insert("order".into(), order.clone());
            }
            Some(item)
        })
        .collect();
    items.sort_by(|a, b| {
        cmp_values(a.get("order"), b.get("order"))
            .then_with(|| cmp_values(a.get("id"), b.get("id")))
    });
    let (open, done): (Vec<_>, Vec<_>) = items.into_iter().partition(|i| !truthy(i.get("done")));
    open.into_iter().chain(done).map(Value::Object).collect()
}

/// `view.ts` `attachmentsOf`: a task's (or comment's) attachments that aren't removed, oldest
/// first, a file stored without a type typed by its name's ending.
#[must_use]
pub fn attachments_of(entries: Option<&Map<String, Value>>) -> Vec<Value> {
    let mut out: Vec<Map<String, Value>> = entries
        .into_iter()
        .flatten()
        .filter_map(|(id, entry)| {
            let a = fields(entry)?;
            if truthy(a.get("deletedAt")) {
                return None;
            }
            let mut x = Map::new();
            x.insert("id".into(), Value::String(id.clone()));
            let put = |key: &str, x: &mut Map<String, Value>| {
                if let Some(v) = a.get(key) {
                    x.insert(key.into(), v.clone());
                }
            };
            put("name", &mut x);
            let ty = if truthy(a.get("type")) {
                a.get("type").cloned().unwrap_or(Value::Null)
            } else {
                Value::String(
                    type_by_name(a.get("name").and_then(Value::as_str).unwrap_or("")).to_owned(),
                )
            };
            x.insert("type".into(), ty);
            put("size", &mut x);
            put("key", &mut x);
            put("addedAt", &mut x);
            put("text", &mut x);
            put("textV", &mut x);
            Some(x)
        })
        .collect();
    out.sort_by(|a, b| cmp_values(a.get("addedAt"), b.get("addedAt")));
    out.into_iter().map(Value::Object).collect()
}

type Obj = Map<String, Value>;

/// A record as the view reads it: `LocalRecord`'s `id`, `spaceId` and `payload` (`None` for none,
/// or one that isn't an object).
#[derive(Debug, Clone, PartialEq)]
pub struct Record {
    /// The record's ID.
    pub id: String,
    /// The space it's in.
    pub space_id: String,
    /// Its decrypted payload.
    pub payload: Option<Obj>,
}

impl Record {
    /// The payload's `type`.
    fn kind(&self) -> Option<&str> {
        self.payload.as_ref()?.get("type")?.as_str()
    }
}

/// What `ViewOptions`' callbacks say for one view.
#[derive(Debug, Clone, Copy)]
pub struct ViewOptions<'a> {
    /// `inboxName()`: the Inbox's name in the app's language.
    pub inbox_name: &'a str,
    /// `me()`: the user's ID (by default [`ViewBuilder::personal_guess`]).
    pub me: Option<&'a str>,
    /// `watched()`: the lists this user only watches, with whose track an Each-of-us habit there
    /// shows.
    pub watched: &'a IndexMap<String, Option<String>>,
}

/// A list as shown: its object without the tasks (`fields`, with `parent` and `sections`), and
/// its tasks' IDs.
#[derive(Debug, Clone, PartialEq)]
pub struct ListOut {
    /// Everything but `open`, `done` and `trashed`, in the TS's key order.
    pub fields: Obj,
    /// Open tasks, by order.
    pub open: Vec<String>,
    /// Completed tasks, newest first.
    pub done: Vec<String>,
    /// Tasks in the trash, newest deletion first.
    pub trashed: Vec<String>,
}

/// `view.ts` `View`, with tasks by ID where the TS shares the task objects (the shell puts the
/// objects in), and without `links` and `reminderRecords` (the shell's: they hold its objects).
#[derive(Debug, Clone, Default, PartialEq)]
pub struct ViewData {
    /// `tasks`: every task as shown, by ID.
    pub tasks: IndexMap<String, Obj>,
    /// `subtasks`: subtasks not in the trash by their parent's ID, open ones first, each by order.
    pub subtasks: IndexMap<String, Vec<String>>,
    /// Every list, by ID (those of `lists`, `archivedLists` and `trashedLists`).
    pub all_lists: IndexMap<String, ListOut>,
    /// `inbox`'s ID.
    pub inbox: Option<String>,
    /// `lists`: Inbox first, then by order.
    pub lists: Vec<String>,
    /// `archivedLists`.
    pub archived_lists: Vec<String>,
    /// `trashedLists`.
    pub trashed_lists: Vec<String>,
    /// `trashedTasks`.
    pub trashed_tasks: Vec<String>,
    /// `habits`.
    pub habits: Vec<Obj>,
    /// `archivedHabits`.
    pub archived_habits: Vec<Obj>,
    /// `habitCategories`.
    pub habit_categories: Vec<Obj>,
    /// `calendars`.
    pub calendars: Vec<Obj>,
    /// `filters`.
    pub filters: Vec<Obj>,
    /// `templates`.
    pub templates: Vec<Obj>,
    /// `profiles`.
    pub profiles: IndexMap<String, Obj>,
    /// `profileSpaces`.
    pub profile_spaces: IndexMap<String, Value>,
    /// `follows`.
    pub follows: IndexMap<String, Value>,
    /// `notifyLevels`.
    pub notify_levels: IndexMap<String, Value>,
    /// `seen`.
    pub seen: IndexMap<String, Value>,
    /// `looked`.
    pub looked: IndexMap<String, Value>,
    /// `remindersSeen`.
    pub reminders_seen: IndexMap<String, Value>,
    /// `devices`.
    pub devices: IndexMap<String, Value>,
}

/// A shown task as the link index reads it.
fn link_task(id: &str, t: &Obj) -> LinkTask {
    LinkTask {
        id: id.to_owned(),
        list_id: str_of(t, "listId").to_owned(),
        former_ids: t
            .get("formerIds")
            .and_then(Value::as_array)
            .into_iter()
            .flatten()
            .filter_map(|v| v.as_str().map(str::to_owned))
            .collect(),
    }
}

impl LinkSource for ViewData {
    fn tasks(&self) -> Vec<LinkTask> {
        self.tasks.iter().map(|(id, t)| link_task(id, t)).collect()
    }

    fn lists(&self) -> Vec<String> {
        self.all_lists.keys().cloned().collect()
    }

    fn filters(&self) -> Vec<String> {
        self.filters
            .iter()
            .map(|f| str_of(f, "id").to_owned())
            .collect()
    }
}

/// `ViewBuilder#build`'s upkeep of `view.links`: one index for every view, kept from `before`'s
/// to `after`'s as the TS keeps it. Told of each task that came, went, moved to another list or
/// has other former IDs (`changeTask`), and read again for lists or saved filters that came or
/// went (`setLists`, `setFilters`), so the link codes aren't built anew after every change.
/// Nothing to compare while the index hasn't read the tasks.
pub fn follow_links(index: &mut LinkIndex, before: &ViewData, after: &ViewData) {
    if !before.all_lists.keys().eq(after.all_lists.keys()) {
        index.set_lists();
    }
    if !before
        .filters
        .iter()
        .map(|f| str_of(f, "id"))
        .eq(after.filters.iter().map(|f| str_of(f, "id")))
    {
        index.set_filters();
    }
    if !index.tasks_read() {
        return;
    }
    let moved = |b: &Obj, a: &Obj| {
        b.get("listId") != a.get("listId") || b.get("formerIds") != a.get("formerIds")
    };
    for (id, a) in &after.tasks {
        match before.tasks.get(id) {
            None => index.change_task(None, Some(&link_task(id, a))),
            Some(b) if moved(b, a) => {
                index.change_task(Some(&link_task(id, b)), Some(&link_task(id, a)));
            }
            Some(_) => {}
        }
    }
    for (id, b) in &before.tasks {
        if !after.tasks.contains_key(id) {
            index.change_task(Some(&link_task(id, b)), None);
        }
    }
}

/// A string field, or `""`.
fn str_of<'a>(o: &'a Obj, key: &str) -> &'a str {
    o.get(key).and_then(Value::as_str).unwrap_or("")
}

/// `f[key] ?? default`.
fn or(f: &Obj, key: &str, default: Value) -> Value {
    match f.get(key) {
        None | Some(Value::Null) => default,
        Some(v) => v.clone(),
    }
}

/// `f[key] ?? null`.
fn or_null(f: &Obj, key: &str) -> Value {
    or(f, key, Value::Null)
}

/// Sets `key` to `f[key]` as the TS's `key: f.key` does (left out for `undefined`).
fn copy(out: &mut Obj, f: &Obj, key: &str) {
    if let Some(v) = f.get(key) {
        out.insert(key.into(), v.clone());
    }
}

/// `view.ts` `byOrder`: by `order`, then by `id`.
fn by_order(a: &Obj, b: &Obj) -> Ordering {
    cmp_values(a.get("order"), b.get("order")).then_with(|| cmp_values(a.get("id"), b.get("id")))
}

/// `key ?? ''`, for `newestFirst`.
fn or_empty(o: &Obj, key: &str) -> Value {
    or(o, key, Value::String(String::new()))
}

/// `view.ts` `newestFirst(key)`: newest first by `key`, then by order.
fn newest_first(key: &str, a: &Obj, b: &Obj) -> Ordering {
    cmp_values(Some(&or_empty(b, key)), Some(&or_empty(a, key))).then_with(|| by_order(a, b))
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
    let mut t = Obj::new();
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
    t.insert("tags".into(), or(f, "tags", Value::Array(Vec::new())));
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

/// The fields of a payload without any.
static EMPTY: LazyLock<Obj> = LazyLock::new(Obj::new);

/// Records whose `fields[k]` is a string: that and `fields[v]`.
fn push_keyed<'a>(to: &mut Vec<(&'a str, &'a Value)>, f: &'a Obj, k: &str, v: &str) {
    if let Some(k) = key(f, k) {
        to.push((k, val(f, v)));
    }
}

/// A string field of `f`, as a key.
fn key<'a>(f: &'a Obj, name: &str) -> Option<&'a str> {
    f.get(name).and_then(Value::as_str)
}

/// A field of `f` the TS reads as it is (`undefined` as `null`).
fn val<'a>(f: &'a Obj, name: &str) -> &'a Value {
    f.get(name).unwrap_or(&Value::Null)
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
                self.list_meta.insert(id, o);
            }
            _ => {}
        }
    }
}

/// `view.ts` `ViewBuilder`: keeps the records and works the view out of them. The TS patches what
/// a change touched; this works it all out again (the same view: `project` is what the TS checks
/// its patching against), and the shell keeps the objects of what didn't change.
#[derive(Debug, Clone, Default)]
pub struct ViewBuilder {
    /// The records, in the order their parts came (a changed record's part comes again, last)
    records: IndexMap<String, Record>,
    /// The user's ID as guessed from their personal-only records
    personal_guess: Option<String>,
}

impl ViewBuilder {
    /// An empty builder.
    #[must_use]
    pub fn new() -> Self {
        Self::default()
    }

    /// `ViewOptions.me`'s default: the space of the first personal-only record that came.
    #[must_use]
    pub fn personal_guess(&self) -> Option<&str> {
        self.personal_guess.as_deref()
    }

    /// The record with this ID, if there is one.
    #[must_use]
    pub fn get(&self, id: &str) -> Option<&Record> {
        self.records.get(id)
    }

    /// The IDs of the records there are.
    pub fn ids(&self) -> impl Iterator<Item = &str> {
        self.records.keys().map(String::as_str)
    }

    /// A record is gone: whether it was there.
    pub fn remove(&mut self, id: &str) -> bool {
        self.records.shift_remove(id).is_some()
    }

    /// A record is new or changed.
    pub fn add(&mut self, r: Record) {
        if self.personal_guess.is_none() && r.kind().is_some_and(is_personal_only) {
            self.personal_guess = Some(r.space_id.clone());
        }
        self.records.shift_remove(&r.id);
        self.records.insert(r.id.clone(), r);
    }

    /// `ViewBuilder#build`: the view of the records there are.
    #[must_use]
    #[expect(clippy::too_many_lines, reason = "the TS's #build, part by part")]
    pub fn build(&self, options: &ViewOptions<'_>) -> ViewData {
        let mut parts = Parts::default();
        for r in self.records.values() {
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
        for (id, meta) in &parts.list_meta {
            let mut fields = meta.clone();
            if truthy(meta.get("inbox")) {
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
            fields.insert(
                "sections".into(),
                Value::Array(sections.into_iter().cloned().map(Value::Object).collect()),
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
        // (`readAt: undefined`)
        Some((_, None)) => {
            t.shift_remove("readAt");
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

/// `lists`, `archivedLists`, `trashedLists`, `inbox` and `trashedTasks` of `all_lists`.
fn lists_in_order(out: &mut ViewData) {
    let fields = |id: &String| out.all_lists.get(id).map(|l| &l.fields);
    let by = |a: &String, b: &String| match (fields(a), fields(b)) {
        (Some(a), Some(b)) => by_order(a, b),
        _ => Ordering::Equal,
    };
    let newest = |key: &'static str| {
        move |a: &String, b: &String| match (fields(a), fields(b)) {
            (Some(a), Some(b)) => newest_first(key, a, b),
            _ => Ordering::Equal,
        }
    };
    let is = |id: &String, key: &str| fields(id).is_some_and(|f| truthy(f.get(key)));
    let all: Vec<String> = out.all_lists.keys().cloned().collect();
    // If two devices created an Inbox before syncing, the first one by order is the Inbox.
    let mut not_trashed: Vec<String> = all
        .iter()
        .filter(|id| !is(id, "deletedAt"))
        .cloned()
        .collect();
    not_trashed.sort_by(&by);
    // The Inbox can't be archived.
    let active: Vec<String> = not_trashed
        .iter()
        .filter(|id| !is(id, "archivedAt") || is(id, "inbox"))
        .cloned()
        .collect();
    let inbox = active.iter().find(|id| is(id, "inbox")).cloned();
    let mut lists: Vec<String> = inbox.iter().cloned().collect();
    lists.extend(active.into_iter().filter(|id| Some(id) != inbox.as_ref()));
    let mut archived: Vec<String> = not_trashed
        .iter()
        .filter(|id| is(id, "archivedAt") && !is(id, "inbox"))
        .cloned()
        .collect();
    archived.sort_by(newest("archivedAt"));
    let mut trashed: Vec<String> = all.into_iter().filter(|id| is(id, "deletedAt")).collect();
    trashed.sort_by(newest("deletedAt"));
    let mut trashed_tasks: Vec<&Obj> = not_trashed
        .iter()
        .filter_map(|id| out.all_lists.get(id))
        .flat_map(|l| l.trashed.iter().filter_map(|t| out.tasks.get(t)))
        .collect();
    trashed_tasks.sort_by(|a, b| newest_first("deletedAt", a, b));
    let trashed_tasks = trashed_tasks
        .into_iter()
        .map(|t| str_of(t, "id").to_owned())
        .collect();
    out.inbox = inbox;
    out.lists = lists;
    out.archived_lists = archived;
    out.trashed_lists = trashed;
    out.trashed_tasks = trashed_tasks;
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

/// `view.ts` `project`: the view of these records, built at once.
#[must_use]
pub fn project(records: impl IntoIterator<Item = Record>, options: &ViewOptions<'_>) -> ViewData {
    let mut b = ViewBuilder::new();
    for r in records {
        b.add(r);
    }
    let me = options.me.map(str::to_owned);
    let guess = b.personal_guess().map(str::to_owned);
    b.build(&ViewOptions {
        me: me.as_deref().or(guess.as_deref()),
        ..*options
    })
}

/// `view.ts` `inboxIdOf`: the Inbox's ID as `project` finds it (the first by order), or `None`.
#[must_use]
pub fn inbox_id_of<'a>(records: impl IntoIterator<Item = &'a Record>) -> Option<String> {
    let mut best: Option<Obj> = None;
    for r in records {
        let Some(f) = r
            .payload
            .as_ref()
            .filter(|_| r.kind() == Some("list") && r.id == r.space_id)
            .and_then(|p| p.get("fields"))
            .and_then(Value::as_object)
        else {
            continue;
        };
        if !truthy(f.get("inbox")) || truthy(f.get("deletedAt")) {
            continue;
        }
        let mut l = Obj::new();
        l.insert("id".into(), r.id.clone().into());
        copy(&mut l, f, "order");
        if best
            .as_ref()
            .is_none_or(|b| by_order(&l, b) == Ordering::Less)
        {
            best = Some(l);
        }
    }
    best.map(|b| str_of(&b, "id").to_owned())
}

#[cfg(test)]
mod tests {
    use serde_json::json;

    use super::*;

    fn rec(id: &str, space: &str, payload: &Value) -> Record {
        Record {
            id: id.into(),
            space_id: space.into(),
            payload: payload.as_object().cloned(),
        }
    }

    fn list(id: &str, order: &str, inbox: bool) -> Record {
        let fields = json!({ "name": id, "inbox": inbox, "order": order, "deletedAt": null });
        rec(
            id,
            id,
            &json!({ "type": "list", "schema": 4, "t": "00000000100aa", "fields": fields }),
        )
    }

    fn task(id: &str, list: &str, order: &str, parent: Option<&str>) -> Record {
        let fields = json!({ "kind": "task", "title": id, "order": order, "parent": parent });
        rec(
            id,
            list,
            &json!({ "type": "item", "schema": 4, "t": "00000000100aa", "fields": fields }),
        )
    }

    #[test]
    fn lists_tasks_and_subtasks() {
        let watched = IndexMap::new();
        let options = ViewOptions {
            inbox_name: "Eingang",
            me: None,
            watched: &watched,
        };
        let view = project(
            [
                list("b", "a1", false),
                list("a", "a0", true),
                task("t2", "b", "a1", None),
                task("t1", "b", "a0", Some("t2")),
                task("t3", "b", "a2", Some("t3")),
            ],
            &options,
        );
        assert_eq!(view.inbox.as_deref(), Some("a"));
        assert_eq!(view.lists, ["a", "b"]);
        let a = view.all_lists.get("a").map(|l| l.fields.get("name"));
        assert_eq!(a, Some(Some(&json!("Eingang"))));
        let b = view.all_lists.get("b").map(|l| l.open.clone());
        assert_eq!(b, Some(vec!["t1".into(), "t2".into(), "t3".into()]));
        assert_eq!(view.subtasks.get("t2"), Some(&vec!["t1".to_owned()]));
        // Its own parent: none.
        let t3 = view.tasks.get("t3").and_then(|t| t.get("parent"));
        assert_eq!(t3, Some(&Value::Null));
        assert_eq!(
            inbox_id_of(&[list("b", "a1", false), list("a", "a0", true)]),
            Some("a".into())
        );
    }

    #[test]
    fn a_note_has_no_date() {
        let fields = json!({ "kind": "note", "title": "x", "order": "a0", "priority": 3,
            "start": { "date": "2026-10-11", "time": null } });
        let note = rec(
            "n",
            "l",
            &json!({ "type": "item", "t": "00000000100aa", "fields": fields }),
        );
        let watched = IndexMap::new();
        let options = ViewOptions {
            inbox_name: "Inbox",
            me: None,
            watched: &watched,
        };
        let view = project([note], &options);
        let n = view.tasks.get("n");
        assert_eq!(n.and_then(|t| t.get("start")), Some(&Value::Null));
        assert_eq!(n.and_then(|t| t.get("priority")), Some(&json!(3)));
    }
}
