//! `view.ts`: the view of the local data every app shows, worked out from the decrypted records.
//! Tests: `packages/kernel/test/view.test.ts`, `file-types.test.ts`.

use crate::sorted::{CollectSorted as _, sort_shared};
use std::cmp::Ordering;
use std::collections::{BTreeMap, BTreeSet};
use std::sync::LazyLock;

use indexmap::IndexMap;
use serde_json::{Map, Value};

pub use self::inbox::{ListOwners, inbox_id_of, inbox_unsure};
use crate::file_types::type_by_name;
use crate::habits::{HabitParts, resolve_habit};
use crate::js::{cmp_text, cmp_utf16, to_number, truthy};
use crate::links::{LinkSource, LinkTask};
use crate::merge::max_t;
use crate::repeat::join_repeat;
use crate::repo::gone::habit_moved_from;
use crate::repo::shopping::is_shopping;
use crate::schema::is_personal_only;
use crate::shopping::shown_name;
use crate::tags::unique_tags;
use crate::task_tree::shown_parent;

/// `view.ts` `cmp` ([`cmp_text`]): strings by UTF-16 code units, before anything that isn't one
/// (`undefined`), which all tie. Total, as a sort needs.
pub(crate) fn cmp_values(a: Option<&Value>, b: Option<&Value>) -> Ordering {
    cmp_text(a.and_then(Value::as_str), b.and_then(Value::as_str))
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
    sort_shared(&mut items, |a, b| {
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
    sort_shared(&mut out, |a, b| {
        cmp_values(a.get("addedAt"), b.get("addedAt"))
    });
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
    /// The app speaks German: a shopping list's groups are named in it
    /// ([`crate::shopping::shown_name`]).
    pub german: bool,
    /// Whose each list is: which of those marked as the Inbox is the user's.
    pub owners: &'a ListOwners,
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
    /// `tasks`: every task as shown, by ID, without the fields that are their defaults (`null`,
    /// `false`, `0`, `""` or `[]`): read a missing one as that, and hand a task on whole with
    /// [`whole_task`].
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
    /// `listLayouts`: the view type picked for a list, synced between one person's devices.
    pub list_layouts: IndexMap<String, Value>,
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

/// A task's fields in the order the TS has them, each with what it is when the view leaves it out
/// ([`ViewData::tasks`]); `None`: left out as the TS leaves it out (`undefined`).
static TASK_FIELDS: LazyLock<[(&str, Option<Value>); 33]> = LazyLock::new(|| {
    let null = || Some(Value::Null);
    let no = || Some(Value::Bool(false));
    let none = || Some(Value::Array(Vec::new()));
    [
        ("id", None),
        ("listId", None),
        ("kind", None),
        ("title", None),
        ("body", Some("".into())),
        ("completedAt", null()),
        ("cancelled", no()),
        ("deletedAt", null()),
        ("order", None),
        ("start", null()),
        ("reminders", none()),
        ("repeat", null()),
        ("deadline", null()),
        ("deadlineReminders", none()),
        ("someday", no()),
        ("duration", null()),
        ("evening", no()),
        ("priority", Some(0.into())),
        ("tags", none()),
        ("section", null()),
        ("parent", null()),
        ("touched", None),
        ("checklistMode", no()),
        ("checklist", none()),
        ("pinnedAt", null()),
        ("assignee", null()),
        ("createdBy", null()),
        ("assignedBy", null()),
        ("completedBy", null()),
        ("comments", none()),
        ("readAt", null()),
        ("attachments", none()),
        ("formerIds", none()),
    ]
});

/// A task's fields as the TS has them: those the view keeps, and the others' defaults.
fn whole_fields(t: &Obj) -> impl Iterator<Item = (&'static str, &Value)> {
    TASK_FIELDS
        .iter()
        .filter_map(|(k, default)| Some((*k, t.get(*k).or(default.as_ref())?)))
}

/// A task of the view ([`ViewData::tasks`]) with every field the TS's has.
#[must_use]
pub fn whole_task(t: &Obj) -> Obj {
    whole_fields(t)
        .map(|(k, v)| (k.to_owned(), v.clone()))
        .collect()
}

/// `JSON.stringify` of [`whole_task`], written without making it.
#[must_use]
pub fn whole_task_json(t: &Obj) -> String {
    crate::js::stringify_fields(whole_fields(t))
}

/// [`whole_task_json`] with an empty `body`: for a caller that has the text already.
#[must_use]
pub fn whole_task_json_without_body(t: &Obj) -> String {
    static NONE: Value = Value::String(String::new());
    crate::js::stringify_fields(
        whole_fields(t).map(|(k, v)| (k, if k == "body" { &NONE } else { v })),
    )
}

/// The fields a note hasn't, whatever its record says.
const NOT_IN_NOTES: [&str; 8] = [
    "completedAt",
    "start",
    "reminders",
    "deadline",
    "deadlineReminders",
    "someday",
    "evening",
    "assignee",
];

/// `view.ts` `taskOf`, with what the view adds (its comments, when it was read and the parent it
/// shows under): the task of an item record, without the fields that are their defaults (a
/// large account holds one of these per task: docs/decisions/2026-12-21-memory-ceiling.md), or
/// `None` for an item of a kind this version doesn't know.
fn task_of(
    r: &Record,
    parent: Option<&str>,
    comments: Vec<Value>,
    read_at: Option<&Value>,
) -> Option<Obj> {
    let payload = r.payload.as_ref()?;
    let f = fields_of(r);
    if !item_is_known(f) {
        return None;
    }
    let note = f.get("kind").and_then(Value::as_str) == Some("note");
    let mut comments = Some(comments);
    // (Collected before the map is made, so it's made once, at its size.)
    let mut out: Vec<(&str, Value)> = Vec::with_capacity(TASK_FIELDS.len());
    for (k, default) in TASK_FIELDS.iter() {
        let stored = || {
            f.get(*k)
                .filter(|v| !v.is_null() && Some(*v) != default.as_ref())
                .cloned()
        };
        let v = match *k {
            "id" => Some(r.id.clone().into()),
            "listId" => Some(r.space_id.clone().into()),
            "kind" => Some(if note { "note" } else { "task" }.into()),
            // (As they are, `null` too.)
            "title" | "order" => f.get(*k).cloned(),
            "cancelled" => {
                Some((!note && truthy(f.get("completedAt")) && truthy(f.get("cancelled"))).into())
            }
            "repeat" if note => None,
            "repeat" => join_repeat(
                f.get("repeat")
                    .filter(|v| truthy(Some(v)))
                    .and_then(Value::as_object),
                f.get("repeatEnd").and_then(Value::as_object),
            )
            .map(Value::Object),
            "parent" => parent.map(Value::from),
            "touched" => Some(max_t(payload).unwrap_or_default().into()),
            "checklist" => Some(Value::Array(checklist_items(
                f.get("checklist").and_then(Value::as_object),
            ))),
            "comments" => comments.take().map(Value::Array),
            "readAt" => read_at.cloned(),
            "attachments" => Some(Value::Array(attachments_of(
                f.get("attachments").and_then(Value::as_object),
            ))),
            "tags" => stored().map(|v| {
                let unique = v.as_array().and_then(|tags| unique_tags(tags));
                unique.map_or(v, Value::Array)
            }),
            k if note && NOT_IN_NOTES.contains(&k) => None,
            _ => stored(),
        };
        if let Some(v) = v
            && default.as_ref() != Some(&v)
        {
            out.push((*k, v));
        }
    }
    let mut t = Obj::with_capacity(out.len());
    t.extend(out.into_iter().map(|(k, v)| (k.to_owned(), v)));
    Some(t)
}

pub(crate) mod inbox;
mod index;
mod patch;
#[cfg(test)]
mod reference;
#[cfg(test)]
mod tests;

use index::{Bag, Index, Keyed, Part, Tree, in_order, part_of, under};
pub use patch::{TaskChange, ViewDelta};

/// `taskOf`'s check of an item's kind: a task or a note, not a kind this version doesn't know.
fn item_is_known(f: &Obj) -> bool {
    match f.get("kind") {
        None | Some(Value::Null) => true,
        Some(kind) => matches!(kind.as_str(), Some("task" | "note")),
    }
}

/// The fields of a payload without any.
static EMPTY: LazyLock<Obj> = LazyLock::new(Obj::new);

/// A string field of `f`, as a key.
fn key<'a>(f: &'a Obj, name: &str) -> Option<&'a str> {
    f.get(name).and_then(Value::as_str)
}

/// A field of `f` the TS reads as it is (`undefined` as `null`).
fn val<'a>(f: &'a Obj, name: &str) -> &'a Value {
    f.get(name).unwrap_or(&Value::Null)
}

/// A record's `fields`, or none.
fn fields_of(r: &Record) -> &Obj {
    r.payload
        .as_ref()
        .and_then(|p| p.get("fields"))
        .and_then(Value::as_object)
        .unwrap_or(&EMPTY)
}

/// `{ id, name, … }`: what the named kinds start with.
fn named(r: &Record, f: &Obj, extra: &[&str]) -> Obj {
    let mut o = Obj::new();
    o.insert("id".into(), r.id.clone().into());
    copy(&mut o, f, "name");
    for k in extra {
        copy(&mut o, f, k);
    }
    o
}

/// A template as shown.
fn template_of(r: &Record) -> Obj {
    let f = fields_of(r);
    let mut o = named(r, f, &[]);
    o.insert("icon".into(), or_null(f, "icon"));
    copy(&mut o, f, "order");
    copy(&mut o, f, "content");
    o
}

/// A saved filter as shown.
fn filter_of(r: &Record) -> Obj {
    let f = fields_of(r);
    let mut o = named(r, f, &[]);
    o.insert("icon".into(), or_null(f, "icon"));
    copy(&mut o, f, "order");
    copy(&mut o, f, "rules");
    o.insert("description".into(), or(f, "description", "".into()));
    o
}

/// A calendar as shown.
fn calendar_of(r: &Record) -> Obj {
    let f = fields_of(r);
    let mut o = named(r, f, &["color", "source"]);
    o.insert("hidden".into(), or(f, "hidden", false.into()));
    copy(&mut o, f, "inToday");
    o.insert("notify".into(), or(f, "notify", "off".into()));
    o.insert("notifyAllDay".into(), or(f, "notifyAllDay", true.into()));
    o.insert("viaServer".into(), or(f, "viaServer", true.into()));
    copy(&mut o, f, "order");
    o
}

/// A habit category as shown.
fn category_of(r: &Record) -> Obj {
    named(r, fields_of(r), &["order"])
}

/// A profile as shown.
fn profile_of(r: &Record) -> Obj {
    let f = fields_of(r);
    let mut o = Obj::new();
    for k in ["name", "initials", "color", "avatar"] {
        o.insert(k.into(), or_null(f, k));
    }
    for k in ["nameFromOidc", "avatarFromOidc"] {
        o.insert(k.into(), or(f, k, false.into()));
    }
    o
}

/// A comment as shown.
fn comment_of(r: &Record, task: &str) -> Obj {
    let f = fields_of(r);
    let mut c = Obj::new();
    c.insert("id".into(), r.id.clone().into());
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
    c
}

/// A section as shown.
fn section_of(r: &Record, german: bool) -> Obj {
    let f = fields_of(r);
    let mut o = Obj::new();
    o.insert("id".into(), r.id.clone().into());
    o.insert("listId".into(), r.space_id.clone().into());
    copy(&mut o, f, "name");
    copy(&mut o, f, "order");
    if let Some(group) = f.get("group").and_then(Value::as_str) {
        if let Some(name) = f.get("name").and_then(Value::as_str) {
            o.insert("name".into(), shown_name(group, name, german).into());
        }
        o.insert("group".into(), group.into());
    }
    o
}

/// A list's own fields (`ListMeta`): what its record says, before its parent and sections.
fn list_meta_of(r: &Record) -> Obj {
    let f = fields_of(r);
    let mut o = named(r, f, &[]);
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
    // Only on those that are one, as `group` on a section.
    if is_shopping(f) {
        o.insert("shopping".into(), true.into());
        cart_for_none(&mut o);
    }
    o
}

/// A shopping list without an icon of its own shows a cart, in every app.
fn cart_for_none(list: &mut Obj) {
    if !truthy(list.get("icon")) {
        list.insert("icon".into(), "lucide:shopping-cart".into());
    }
}

/// A record as a builder whose records nobody reads back may keep it (the web's: its history,
/// reminders and the rest read the store's own records): a task without each field's own time (`t`
/// its newest, `touched`) and without the fields that are `null`, which are most of what it takes
/// and the view doesn't read (docs/decisions/2026-12-21-memory-ceiling.md). `title` and `order`
/// stay as they are: a task shows a `null` there as `null`. Any other record stays whole. The
/// screens of the native apps read their builder's records (Updates tells when a task was made by
/// its fields' times), so they add them as they are.
#[must_use]
pub fn compact(mut r: Record) -> Record {
    if r.kind() != Some("item") {
        return r;
    }
    let Some(p) = r.payload.as_mut() else {
        return r;
    };
    if !p.contains_key("ts") {
        return r; // As it was added: its one time is `t`.
    }
    // (Content this version can't read stays as it is.)
    let Ok(t) = max_t(p) else { return r };
    p.shift_remove("ts");
    p.insert("t".to_owned(), Value::String(t));
    if let Some(Value::Object(fields)) = p.get_mut("fields") {
        fields.retain(|k, v| !v.is_null() || k == "title" || k == "order");
    }
    r
}

/// A record the builder keeps: when its part came, the record, and its part.
#[derive(Debug, Clone)]
struct Entry {
    /// The order its part came in (a changed record's part comes again, last)
    stamp: u64,
    record: Record,
    part: Part,
}

/// `view.ts` `ViewBuilder`: keeps the records, filed by what each is in the view, and the view of
/// them. [`ViewBuilder::add`] and [`ViewBuilder::remove`] note what a record touches;
/// [`ViewBuilder::update`] (or [`ViewBuilder::apply`]) patches only that into the view it keeps
/// ([`ViewBuilder::view`]) and says what changed ([`ViewDelta`]), so a change costs what it
/// touched, not the size of the account. [`ViewBuilder::build`] works the view out at once (what
/// `project` does, and what the tests hold every patched view to).
#[derive(Debug, Clone, Default)]
pub struct ViewBuilder {
    /// The records by ID
    entries: BTreeMap<String, Entry>,
    /// The records in the order their parts came
    order: Bag,
    /// The next record's stamp
    next: u64,
    /// The user's ID as guessed from their personal-only records
    personal_guess: Option<String>,
    /// The records filed by their parts
    index: Index,
    /// What changed since the view was last brought up to date ([`ViewBuilder::update`])
    dirty: patch::Dirty,
    /// The view as of the last `update`, with what it was worked out from
    live: Option<Box<patch::Live>>,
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
        self.entries.get(id).map(|e| &e.record)
    }

    /// The ID of the routine that was `id` when an event with it was sent, as
    /// [`habit_here`](crate::repo::gone::habit_here) finds it in storage: `id` while there's a
    /// record of it, else the one the user `me` moved it to, as their own habitPrefs say.
    #[must_use]
    pub fn habit_here<'a>(&'a self, id: &'a str, me: &str) -> &'a str {
        if self.get(id).is_some() {
            return id;
        }
        self.index
            .habit_prefs
            .values()
            .flat_map(|bag| bag.values())
            .filter_map(|p| self.get(p))
            .filter(|p| p.space_id == me)
            .filter_map(|p| habit_moved_from(p.payload.as_ref()?, id))
            .filter(|to| self.is(to, &Part::Habit))
            .filter_map(|to| self.get(to))
            .min_by(|a, b| {
                (a.space_id != me)
                    .cmp(&(b.space_id != me))
                    .then_with(|| cmp_utf16(&a.id, &b.id))
            })
            .map_or(id, |r| r.id.as_str())
    }

    /// The IDs of the records there are, in the order their parts came.
    pub fn ids(&self) -> impl Iterator<Item = &str> {
        self.order.values().map(String::as_str)
    }

    /// A record is gone: whether it was there.
    pub fn remove(&mut self, id: &str) -> bool {
        let Some(e) = self.entries.get(id) else {
            return false;
        };
        if self.live.is_some() {
            let (record, part) = (e.record.clone(), e.part.clone());
            self.mark(&record, &part);
        }
        let Some(e) = self.entries.remove(id) else {
            return false;
        };
        self.order.remove(&e.stamp);
        self.index.unfile(&e.record, e.stamp, &e.part);
        true
    }

    /// A record is new or changed: whether the view can show it. Not when it's as the builder has
    /// it (a pushed record comes back with only another `seq`), nor history (every change writes
    /// some, and the view has no part of it).
    pub fn add(&mut self, r: Record) -> bool {
        let known = self.get(&r.id);
        if known == Some(&r) {
            return false;
        }
        let history = |r: &Record| r.kind() == Some("log");
        let shows = !(history(&r) && known.is_none_or(history));
        if self.personal_guess.is_none() && r.kind().is_some_and(is_personal_only) {
            self.personal_guess = Some(r.space_id.clone());
        }
        self.remove(&r.id);
        let stamp = self.next;
        self.next += 1;
        let part = part_of(&r);
        self.index.file(&r, stamp, &part);
        self.order.insert(stamp, r.id.clone());
        if self.live.is_some() {
            self.mark(&r, &part);
        }
        self.entries.insert(
            r.id.clone(),
            Entry {
                stamp,
                record: r,
                part,
            },
        );
        shows
    }

    /// The records with these IDs.
    fn records<'a>(
        &'a self,
        ids: impl Iterator<Item = &'a String> + 'a,
    ) -> impl Iterator<Item = &'a Record> + 'a {
        ids.filter_map(|id| self.get(id))
    }

    /// The task with this ID, as the tree rules read it.
    fn tree(&self, id: &str) -> Option<&Tree> {
        match &self.entries.get(id)?.part {
            Part::Item(t) => Some(t),
            _ => None,
        }
    }

    /// Whether the record with this ID files as `part`.
    fn is(&self, id: &str, part: &Part) -> bool {
        self.entries.get(id).is_some_and(|e| e.part == *part)
    }

    /// The list's own fields, if it's a list.
    fn list_meta(&self, id: &str) -> Option<Obj> {
        self.is(id, &Part::List)
            .then(|| self.get(id).map(list_meta_of))
            .flatten()
    }

    /// The parent this task shows under ([`shown_parent`]).
    fn shown_parent(&self, t: &Tree) -> Option<String> {
        shown_parent(t, &|id| self.tree(id))
    }

    /// `ViewBuilder#shownTask`: the task as shown, with its comments, read state and checked
    /// parent.
    fn shown_task(&self, t: &Tree, parent: Option<&String>) -> Option<Obj> {
        let r = self.get(&t.id)?;
        let mut comments: Vec<Obj> = self
            .records(under(&self.index.comments_of, &t.id))
            .filter(|c| c.space_id == t.list_id)
            .map(|c| comment_of(c, &t.id))
            .collect();
        sort_shared(&mut comments, |a, b| {
            cmp_values(a.get("createdAt"), b.get("createdAt"))
                .then_with(|| cmp_values(a.get("id"), b.get("id")))
        });
        // Of several read records for one task, the one with the largest ID counts.
        let mut read: Option<(&str, Option<&Value>)> = None;
        for r in self.records(under(&self.index.reads_of, &t.id)) {
            if cmp_utf16(&r.id, read.map_or("", |r| r.0)) == Ordering::Greater {
                read = Some((&r.id, fields_of(r).get("at")));
            }
        }
        task_of(
            r,
            parent.map(String::as_str),
            comments.into_iter().map(Value::Object).collect(),
            read.and_then(|(_, at)| at),
        )
    }

    /// The lists that show as the Inbox ([`inbox::counted`]).
    fn inboxes(&self, owners: &ListOwners) -> BTreeSet<String> {
        let marked: Vec<inbox::Marked> = self
            .records(in_order(Some(&self.index.lists)))
            .filter_map(|r| inbox::marked(&r.id, r.payload.as_ref()))
            .collect();
        inbox::counted(&marked, owners, |id| {
            self.is(id, &Part::List)
                .then(|| inbox::trashed(self.get(id).and_then(|r| r.payload.as_ref())))
                .flatten()
        })
    }

    /// A list as shown, but its tasks: its own fields, the Inbox's name (`inbox`: it counts as
    /// it), its parent and sections.
    fn list_fields(
        &self,
        id: &str,
        mut fields: Obj,
        parent: Option<String>,
        inbox: Option<&str>,
        german: bool,
    ) -> Obj {
        fields.insert("inbox".into(), inbox.is_some().into());
        if let Some(name) = inbox {
            fields.insert("name".into(), name.into());
        }
        fields.insert("parent".into(), parent.map_or(Value::Null, Value::String));
        fields.insert("sections".into(), self.sections(id, german));
        fields
    }

    /// A list's sections, by order.
    fn sections(&self, list: &str, german: bool) -> Value {
        let mut sections: Vec<Obj> = self
            .records(under(&self.index.sections_of, list))
            .map(|r| section_of(r, german))
            .collect();
        sort_shared(&mut sections, by_order);
        Value::Array(sections.into_iter().map(Value::Object).collect())
    }

    /// `ViewBuilder#build`: the view of the records there are.
    #[must_use]
    pub fn build(&self, options: &ViewOptions<'_>) -> ViewData {
        let mut out = ViewData::default();

        // Which tasks have a parent to show under; then the tasks themselves.
        let trees: Vec<&Tree> = in_order(Some(&self.index.tasks))
            .filter_map(|id| self.tree(id))
            .collect();
        let parent_of: IndexMap<&str, String> = trees
            .iter()
            .filter_map(|t| Some((t.id.as_str(), self.shown_parent(t)?)))
            .collect();
        for t in &trees {
            if let Some(task) = self.shown_task(t, parent_of.get(t.id.as_str())) {
                out.tasks.insert(t.id.clone(), task);
            }
        }

        // Subtasks by the parent they show under.
        let mut kids: IndexMap<&str, Vec<&Obj>> = IndexMap::new();
        for (id, parent) in &parent_of {
            if let Some(t) = out.tasks.get(*id).filter(|t| !truthy(t.get("deletedAt"))) {
                kids.entry(parent.as_str()).or_default().push(t);
            }
        }
        for (parent, ts) in kids {
            out.subtasks.insert(parent.to_owned(), subtask_ids(ts));
        }

        // Where each list shows: inside its shared parent, else where this user put it.
        let metas: IndexMap<&str, Obj> = in_order(Some(&self.index.lists))
            .filter_map(|id| Some((id.as_str(), self.list_meta(id)?)))
            .collect();
        let parents = self.list_parents(&metas);
        let inboxes = self.inboxes(options.owners);
        for (id, meta) in &metas {
            let parent = parents.get(*id).cloned().flatten();
            let inbox = inboxes.contains(*id).then_some(options.inbox_name);
            let fields = self.list_fields(id, meta.clone(), parent, inbox, options.german);
            let tasks = under(&self.index.tasks_of, id).filter_map(|t| out.tasks.get(t));
            let (open, done, trashed) = buckets(tasks);
            out.all_lists.insert(
                (*id).to_owned(),
                ListOut {
                    fields,
                    open,
                    done,
                    trashed,
                },
            );
        }
        lists_in_order(&mut out);
        out.trashed_tasks = trashed_tasks(&out);

        let shows = |list: &str| metas.get(list).is_some_and(|l| !truthy(l.get("deletedAt")));
        let cache = self.habit_cache(&shows, options);
        (out.habits, out.archived_habits) = self.arrange_habits(&cache);
        out.habit_categories = self.categories();

        let sorted = |bag: &Bag, of: fn(&Record) -> Obj| {
            let mut v: Vec<Obj> = self.records(in_order(Some(bag))).map(of).collect();
            sort_shared(&mut v, by_order);
            v
        };
        out.calendars = sorted(&self.index.calendars, calendar_of);
        out.filters = sorted(&self.index.filters, filter_of);
        out.templates = sorted(&self.index.templates, template_of);
        out.profiles = self
            .records(in_order(Some(&self.index.profiles)))
            .map(|r| (r.space_id.clone(), profile_of(r)))
            .collect();
        out.follows = self.keyed(Keyed::Follow);
        out.notify_levels = self.keyed(Keyed::Notify);
        out.list_layouts = self.keyed(Keyed::ListLayout);
        out.devices = self.keyed(Keyed::Device);
        out.seen = self.keyed(Keyed::Seen);
        out.looked = self.keyed(Keyed::Looked);
        out.reminders_seen = self.keyed(Keyed::ReminderSeen);
        let mut spaces: Vec<(u64, &String, Value)> = self
            .index
            .contacts_of
            .keys()
            .filter_map(|user| {
                let (first, profile) = self.profile_space(user)?;
                Some((first, user, profile))
            })
            .collect();
        sort_shared(&mut spaces, |a, b| a.0.cmp(&b.0));
        out.profile_spaces = spaces
            .into_iter()
            .map(|(_, user, profile)| (user.clone(), profile))
            .collect();
        out
    }

    /// One of the keyed kinds, by key in the order the keys came.
    fn keyed(&self, kind: Keyed) -> IndexMap<String, Value> {
        let mut keys: Vec<(u64, &String, Value)> = self
            .index
            .keyed
            .get(&kind)
            .into_iter()
            .flatten()
            .filter_map(|(k, bag)| {
                let (first, n) = self.keyed_value(kind, Some(bag))?;
                Some((first, k, n))
            })
            .collect();
        sort_shared(&mut keys, |a, b| a.0.cmp(&b.0));
        keys.into_iter().map(|(_, k, n)| (k.clone(), n)).collect()
    }

    /// The value of one key of a keyed kind, with the stamp its key came in at: the last
    /// record's, or for `seen`, `looked` and `remindersSeen` the largest number (of equal ones
    /// the first; none above -1: left out).
    fn keyed_value(&self, kind: Keyed, bag: Option<&Bag>) -> Option<(u64, Value)> {
        let furthest = matches!(kind, Keyed::Seen | Keyed::Looked | Keyed::ReminderSeen);
        let (_, v) = kind.fields();
        let mut best: Option<(u64, &Value)> = None;
        for (stamp, id) in bag.into_iter().flatten() {
            let Some(r) = self.get(id) else { continue };
            let n = val(fields_of(r), v);
            best = match best {
                None if !furthest || to_number(Some(n)) > -1.0 => Some((*stamp, n)),
                Some((first, had)) if !furthest || to_number(Some(n)) > to_number(Some(had)) => {
                    Some((first, n))
                }
                other => other,
            };
        }
        best.map(|(first, n)| (first, n.clone()))
    }

    /// The profile space of a user's contacts, with the stamp the first came in at: of several,
    /// the one with the largest record ID counts.
    fn profile_space(&self, user: &str) -> Option<(u64, Value)> {
        let mut first: Option<u64> = None;
        let mut best: Option<&Entry> = None;
        for id in under(&self.index.contacts_of, user) {
            let Some(e) = self.entries.get(id) else {
                continue;
            };
            first = Some(first.map_or(e.stamp, |f| f.min(e.stamp)));
            if best.is_none_or(|b| cmp_utf16(&e.record.id, &b.record.id) == Ordering::Greater) {
                best = Some(e);
            }
        }
        let profile = fields_of(&best?.record).get("profile")?.clone();
        Some((first?, profile))
    }

    /// Each list's parent as shown: the shared parent if that's a list there (not in the trash),
    /// else the one this user put it in (of several placements, the largest record ID's), else
    /// none; a loop leaves the list with the smallest ID in it at the top.
    fn list_parents(&self, metas: &IndexMap<&str, Obj>) -> IndexMap<String, Option<String>> {
        let usable = |id: &str, own: &str| {
            !id.is_empty()
                && id != own
                && metas.get(id).is_some_and(|l| !truthy(l.get("deletedAt")))
        };
        let mut parents: IndexMap<String, Option<String>> = IndexMap::new();
        for (id, l) in metas {
            let mut placed: Option<&Record> = None;
            for p in self.records(under(&self.index.placements_of, id)) {
                if placed.is_none_or(|had| cmp_utf16(&p.id, &had.id) == Ordering::Greater) {
                    placed = Some(p);
                }
            }
            let placement = placed.and_then(|p| key(fields_of(p), "parent"));
            let parent = l
                .get("sharedParent")
                .and_then(Value::as_str)
                .filter(|p| usable(p, id))
                .or_else(|| placement.filter(|p| usable(p, id)));
            parents.insert((*id).to_owned(), parent.map(str::to_owned));
        }
        let mut ids: Vec<String> = parents.keys().cloned().collect();
        sort_shared(&mut ids, |a, b| cmp_utf16(a, b));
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

    /// The habits that show, by ID.
    fn habit_cache(
        &self,
        shows: &dyn Fn(&str) -> bool,
        options: &ViewOptions<'_>,
    ) -> BTreeMap<String, Obj> {
        self.records(in_order(Some(&self.index.habits)))
            .filter_map(|r| Some((r.id.clone(), self.habit(r, shows, options)?)))
            .collect_map()
    }

    /// The habit with this ID as shown, if it shows.
    fn habit_of(
        &self,
        id: &str,
        shows: &dyn Fn(&str) -> bool,
        options: &ViewOptions<'_>,
    ) -> Option<Obj> {
        if !self.is(id, &Part::Habit) {
            return None;
        }
        self.habit(self.get(id)?, shows, options)
    }

    /// `habits` and `archivedHabits` of the habits that show, sorted from the order their records
    /// came in (`resolveHabit`'s order may be missing, so the sort's input order counts).
    fn arrange_habits(&self, cache: &BTreeMap<String, Obj>) -> (Vec<Obj>, Vec<Obj>) {
        let mut habits: Vec<Obj> = in_order(Some(&self.index.habits))
            .filter_map(|id| cache.get(id).cloned())
            .collect();
        sort_shared(&mut habits, by_order);
        let (mut archived, active): (Vec<Obj>, Vec<Obj>) = habits
            .into_iter()
            .partition(|h| truthy(h.get("archivedAt")));
        sort_shared(&mut archived, |a, b| newest_first("archivedAt", a, b));
        (active, archived)
    }

    /// `habitCategories`.
    fn categories(&self) -> Vec<Obj> {
        let mut categories: Vec<Obj> = self
            .records(in_order(Some(&self.index.categories)))
            .map(category_of)
            .collect();
        sort_shared(&mut categories, by_order);
        categories
    }

    /// A habit as shown, or `None` while its list is in the trash (or not synced yet).
    fn habit(
        &self,
        r: &Record,
        shows: &dyn Fn(&str) -> bool,
        options: &ViewOptions<'_>,
    ) -> Option<Obj> {
        let id = r.id.as_str();
        let p = r.payload.as_ref()?;
        let f = fields_of(r);
        let me = options.me;
        let list_id = match me {
            Some(me) if r.space_id != me => Some(r.space_id.as_str()),
            _ => None,
        };
        // A list in the trash (or not synced yet) takes its habits along.
        if let Some(list) = list_id
            && !shows(list)
        {
            return None;
        }
        let watched = list_id.and_then(|l| options.watched.get(l));
        let prefs = self
            .index
            .habit_prefs
            .get(id)
            .and_then(|bag| bag.values().next_back())
            .and_then(|id| self.get(id)?.payload.as_ref());
        let logs = self
            .records(in_order(self.index.habit_logs.get(id)))
            // Only logs in the habit's own space: anyone can name a habit in theirs.
            .filter(|l| l.space_id == r.space_id)
            .map(fields_of)
            .collect();
        let resolved = resolve_habit(
            &HabitParts {
                id,
                space_id: &r.space_id,
                list_id,
                fields: f,
                stamps: Some(p),
                prefs,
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
        h.insert("id".into(), id.into());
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
            .filter(|c| !c.is_empty() && self.is(c, &Part::Category));
        h.insert("category".into(), category.map_or(Value::Null, Value::from));
        h.insert("archivedAt".into(), got("archivedAt"));
        h.insert("createdBy".into(), or_null(f, "createdBy"));
        h.insert("data".into(), got("data"));
        Some(h)
    }
}

/// A parent's subtasks' IDs: open ones first, each by order.
fn subtask_ids(mut ts: Vec<&Obj>) -> Vec<String> {
    ts.sort_by(|a, b| by_order(a, b));
    let (open, done): (Vec<&Obj>, Vec<&Obj>) =
        ts.into_iter().partition(|t| !truthy(t.get("completedAt")));
    open.into_iter()
        .chain(done)
        .map(|t| str_of(t, "id").to_owned())
        .collect()
}

/// A list's tasks as its buckets: open ones by order, completed ones newest first, those in the
/// trash by newest deletion.
fn buckets<'a>(tasks: impl Iterator<Item = &'a Obj>) -> (Vec<String>, Vec<String>, Vec<String>) {
    let (mut open, mut done, mut trashed) = (Vec::new(), Vec::new(), Vec::new());
    for t in tasks {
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
    (ids(open), ids(done), ids(trashed))
}

/// `lists`, `archivedLists`, `trashedLists` and `inbox` of `all_lists`.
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
    sort_shared(&mut not_trashed, by);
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
    sort_shared(&mut archived, newest("archivedAt"));
    let mut trashed: Vec<String> = all.into_iter().filter(|id| is(id, "deletedAt")).collect();
    sort_shared(&mut trashed, newest("deletedAt"));
    out.inbox = inbox;
    out.lists = lists;
    out.archived_lists = archived;
    out.trashed_lists = trashed;
}

/// `trashedTasks` of `all_lists`: the trash of every list not in the trash, newest deletion first.
fn trashed_tasks(out: &ViewData) -> Vec<String> {
    let mut tasks: Vec<&Obj> = out
        .all_lists
        .values()
        .filter(|l| !truthy(l.fields.get("deletedAt")))
        .flat_map(|l| l.trashed.iter().filter_map(|t| out.tasks.get(t)))
        .collect();
    tasks.sort_by(|a, b| newest_first("deletedAt", a, b));
    tasks
        .into_iter()
        .map(|t| str_of(t, "id").to_owned())
        .collect()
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

#[cfg(test)]
mod unit {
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
            owners: &ListOwners::default(),
            german: false,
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
        let t3 = view.tasks.get("t3").map(whole_task);
        assert_eq!(t3.and_then(|t| t.get("parent").cloned()), Some(Value::Null));
        assert_eq!(
            inbox_id_of(
                &[list("b", "a1", false), list("a", "a0", true)],
                &ListOwners::default()
            ),
            Some("a".into())
        );
    }

    /// A tag twice broke what the app keys by tag (KY8VfA9K).
    #[test]
    fn a_task_has_each_tag_once() {
        let fields = json!({ "kind": "task", "title": "x", "order": "a0",
            "tags": ["home", "work", "home", "Work"] });
        let task = rec(
            "t",
            "l",
            &json!({ "type": "item", "t": "00000000100aa", "fields": fields }),
        );
        let watched = IndexMap::new();
        let options = ViewOptions {
            inbox_name: "Inbox",
            me: None,
            watched: &watched,
            owners: &ListOwners::default(),
            german: false,
        };
        let view = project([task], &options);
        let tags = view.tasks.get("t").and_then(|t| t.get("tags"));
        assert_eq!(tags, Some(&json!(["home", "work"])));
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
            owners: &ListOwners::default(),
            german: false,
        };
        let view = project([note], &options);
        let n = view.tasks.get("n");
        let mut kept: Vec<&str> = n.into_iter().flatten().map(|(k, _)| k.as_str()).collect();
        kept.sort_unstable();
        // Only what isn't its default is kept.
        assert_eq!(
            kept,
            [
                "id", "kind", "listId", "order", "priority", "title", "touched"
            ]
        );
        let n = n.map(whole_task).unwrap_or_default();
        assert_eq!(n.len(), 33);
        assert_eq!(n.get("start"), Some(&Value::Null));
        assert_eq!(n.get("tags"), Some(&json!([])));
        assert_eq!(n.get("priority"), Some(&json!(3)));
    }
}
