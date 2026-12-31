//! `apps/web/src/lib/export.ts` (`exportOneList`, `exportAll`, `toJson`, `toCsv`, `exportName`):
//! a list with every task (open, done and trashed) as the web's JSON export or its CSV, all the
//! data (every list and habit) as one JSON export, and the file's name. The lists and tasks are
//! the view's ([`crate::view::project`] of the list's space, as `wholeList` reads it, or of every
//! record for everything); the shell writes the file.
//!
//! Fixtures: `fixtures/export.fixture.json`, written by
//! `apps/web/src/lib/rust-export-fixtures.test.ts`, checked by `tests/export.rs`.

use std::cmp::Ordering;

use serde_json::{Map, Value};

use crate::js::{cmp_text, number_to_string, stringify_indented, to_number, truthy};
use crate::repo::{Result, iso_string};
use crate::view::{ListOut, ViewData, whole_task};

type Obj = Map<String, Value>;

/// `EXPORT_VERSION`: the JSON export's format.
pub const EXPORT_VERSION: u32 = 1;

/// `saveExport`'s byte order mark before a CSV, so Excel reads it as UTF-8.
pub const BOM: char = '\u{feff}';

/// `CSV_COLUMNS`: the CSV's header row.
pub const CSV_COLUMNS: [&str; 20] = [
    "ID",
    "Parent ID",
    "List",
    "Section",
    "Type",
    "Title",
    "Notes",
    "Status",
    "Completed at",
    "Start date",
    "Start time",
    "Deadline date",
    "Deadline time",
    "Repeat",
    "Reminders",
    "Priority",
    "Tags",
    "Checklist",
    "Comments",
    "Attachments",
];

/// `PRIORITIES`, by `priority`.
const PRIORITIES: [&str; 4] = ["none", "low", "medium", "high"];

/// JS `String(v)`: a string as it is, a number as JS prints it, an array joined with `,`, an
/// object `[object Object]`.
fn js_string(v: &Value) -> String {
    match v {
        Value::Null => "null".to_owned(),
        Value::Bool(b) => b.to_string(),
        Value::Number(n) => number_to_string(n.as_f64().unwrap_or(f64::NAN)),
        Value::String(s) => s.clone(),
        Value::Array(items) => join(items, ","),
        Value::Object(_) => "[object Object]".to_owned(),
    }
}

/// JS `items.join(sep)`: `null` as nothing, the rest through `String`.
fn join(items: &[Value], sep: &str) -> String {
    items
        .iter()
        .map(|v| match v {
            Value::Null => String::new(),
            v => js_string(v),
        })
        .collect::<Vec<_>>()
        .join(sep)
}

/// `v.join(sep)` of an array field; none for anything else.
fn join_field(v: Option<&Value>, sep: &str) -> String {
    match v {
        Some(Value::Array(items)) => join(items, sep),
        _ => String::new(),
    }
}

/// `v ?? ''` as a string.
fn or_empty(v: Option<&Value>) -> String {
    match v {
        None | Some(Value::Null) => String::new(),
        Some(v) => js_string(v),
    }
}

/// An array field's items; none for anything else.
fn items<'a>(o: &'a Obj, key: &str) -> &'a [Value] {
    match o.get(key) {
        Some(Value::Array(a)) => a,
        _ => &[],
    }
}

/// `{ to: from[key], … }` for each pair, a missing (`undefined`) one left out as
/// `JSON.stringify` leaves it out.
fn pick(from: &Obj, pairs: &[(&str, &str)]) -> Obj {
    let mut out = Obj::new();
    for (to, key) in pairs {
        if let Some(v) = from.get(*key) {
            out.insert((*to).to_owned(), v.clone());
        }
    }
    out
}

/// `export.ts` `byOrder` over [`cmp_text`]: by `order`, then by `id`. A task without an order
/// (the apps always write one) goes after those with one, where JS's `<` would tie it with all.
fn by_order(a: &Obj, b: &Obj) -> Ordering {
    let s = |o: &Obj, k: &str| o.get(k).and_then(Value::as_str).map(str::to_owned);
    cmp_text(s(a, "order").as_deref(), s(b, "order").as_deref())
        .then_with(|| cmp_text(s(a, "id").as_deref(), s(b, "id").as_deref()))
}

/// `export.ts` `listTasks`: a list's tasks, all states, in its order, each whole (an export has
/// every field, the view only those that aren't their defaults).
#[must_use]
pub fn list_tasks(view: &ViewData, list: &ListOut) -> Vec<Obj> {
    let mut tasks: Vec<&Obj> = list
        .open
        .iter()
        .chain(&list.done)
        .chain(&list.trashed)
        .filter_map(|id| view.tasks.get(id))
        .collect();
    tasks.sort_by(|a, b| by_order(a, b));
    tasks.into_iter().map(whole_task).collect()
}

/// `attachment`: what an export says of a file (no key).
fn attachment(a: &Value) -> Value {
    let empty = Obj::new();
    let a = a.as_object().unwrap_or(&empty);
    Value::Object(pick(
        a,
        &[
            ("name", "name"),
            ("type", "type"),
            ("size", "size"),
            ("addedAt", "addedAt"),
        ],
    ))
}

/// `export.ts` `exportTask`: a task as the JSON export has it.
#[must_use]
pub fn export_task(t: &Obj) -> Value {
    let mut o = pick(
        t,
        &[
            ("id", "id"),
            ("kind", "kind"),
            ("title", "title"),
            ("notes", "body"),
            ("parent", "parent"),
            ("section", "section"),
        ],
    );
    o.insert("completed".into(), truthy(t.get("completedAt")).into());
    o.extend(pick(
        t,
        &[("wontDo", "cancelled"), ("completedAt", "completedAt")],
    ));
    o.insert("trashed".into(), truthy(t.get("deletedAt")).into());
    o.extend(pick(
        t,
        &[
            ("trashedAt", "deletedAt"),
            ("start", "start"),
            ("deadline", "deadline"),
            ("reminders", "reminders"),
            ("deadlineReminders", "deadlineReminders"),
            ("askEvery", "askEvery"),
            ("repeat", "repeat"),
            ("someday", "someday"),
            ("duration", "duration"),
            ("priority", "priority"),
            ("tags", "tags"),
            ("pinnedAt", "pinnedAt"),
            ("assignee", "assignee"),
        ],
    ));
    let empty = Obj::new();
    let checklist = items(t, "checklist")
        .iter()
        .map(|c| {
            let c = c.as_object().unwrap_or(&empty);
            Value::Object(pick(c, &[("id", "id"), ("text", "text"), ("done", "done")]))
        })
        .collect();
    o.insert("checklist".into(), Value::Array(checklist));
    let comments = items(t, "comments")
        .iter()
        .map(|c| {
            let c = c.as_object().unwrap_or(&empty);
            let mut x = pick(
                c,
                &[
                    ("id", "id"),
                    ("author", "author"),
                    ("body", "body"),
                    ("createdAt", "createdAt"),
                    ("editedAt", "editedAt"),
                ],
            );
            let files = items(c, "attachments").iter().map(attachment).collect();
            x.insert("attachments".into(), Value::Array(files));
            Value::Object(x)
        })
        .collect();
    o.insert("comments".into(), Value::Array(comments));
    let files = items(t, "attachments").iter().map(attachment).collect();
    o.insert("attachments".into(), Value::Array(files));
    Value::Object(o)
}

/// `export.ts` `exportList`: a list (its view `fields`, [`ListOut::fields`]) with its tasks
/// ([`list_tasks`]) as the JSON export has it.
#[must_use]
pub fn export_list(list: &Obj, tasks: &[&Obj]) -> Value {
    let mut o = pick(
        list,
        &[
            ("id", "id"),
            ("name", "name"),
            ("kind", "kind"),
            ("inbox", "inbox"),
            ("color", "color"),
            ("icon", "icon"),
            ("notes", "description"),
            ("layout", "layout"),
            ("parent", "parent"),
            ("archivedAt", "archivedAt"),
            ("trashedAt", "deletedAt"),
        ],
    );
    let empty = Obj::new();
    let sections = items(list, "sections")
        .iter()
        .map(|s| {
            Value::Object(pick(
                s.as_object().unwrap_or(&empty),
                &[("id", "id"), ("name", "name")],
            ))
        })
        .collect();
    o.insert("sections".into(), Value::Array(sections));
    let tasks = tasks.iter().map(|t| export_task(t)).collect();
    o.insert("tasks".into(), Value::Array(tasks));
    Value::Object(o)
}

/// `export.ts` `exportOneList`: one list as an export object, made at `now` (ms).
///
/// # Errors
/// `Invalid time value` for a `now` JS's `Date` can't hold.
pub fn export_one_list(list: &Obj, tasks: &[&Obj], now: f64) -> Result<Value> {
    let mut o = Obj::new();
    o.insert("format".into(), "ensydo-export".into());
    o.insert("version".into(), EXPORT_VERSION.into());
    o.insert("exportedAt".into(), iso_string(now)?.into());
    o.insert("scope".into(), "list".into());
    o.insert("lists".into(), Value::Array(vec![export_list(list, tasks)]));
    Ok(Value::Object(o))
}

/// `export.ts` `exportHabit`: a habit (as the view shows it) as the JSON export has it, its
/// category by name (`categories`: the view's `habitCategories`).
#[must_use]
pub fn export_habit(h: &Obj, categories: &[Obj]) -> Value {
    let mut o = pick(h, &[("id", "id"), ("name", "name")]);
    if truthy(h.get("description")) {
        o.extend(pick(h, &[("description", "description")]));
    }
    o.extend(pick(
        h,
        &[
            ("icon", "icon"),
            ("color", "color"),
            ("goal", "goal"),
            ("reminders", "reminders"),
        ],
    ));
    let empty = Obj::new();
    let data = h.get("data").and_then(Value::as_object).unwrap_or(&empty);
    o.extend(pick(data, &[("startDate", "startDate")]));
    o.extend(pick(h, &[("archivedAt", "archivedAt")]));
    // `categories.find((c) => c.id === h.category)?.name ?? null`
    let category = h
        .get("category")
        .and_then(Value::as_str)
        .and_then(|id| {
            categories
                .iter()
                .find(|c| c.get("id").and_then(Value::as_str) == Some(id))
        })
        .and_then(|c| c.get("name"))
        .cloned()
        .unwrap_or(Value::Null);
    o.insert("category".into(), category);
    o.extend(pick(data, &[("checkins", "checkins")]));
    Value::Object(o)
}

/// `export.ts` `exportAll`: everything as one export object, made at `now` (ms): every list (also
/// archived and in the trash) with its tasks, but not the lists made for a routine
/// (`forRoutine`), and every habit (also archived).
///
/// # Errors
/// `Invalid time value` for a `now` JS's `Date` can't hold.
pub fn export_all(view: &ViewData, now: f64) -> Result<Value> {
    let lists = view
        .lists
        .iter()
        .chain(&view.archived_lists)
        .chain(&view.trashed_lists)
        .filter_map(|id| view.all_lists.get(id))
        .filter(|l| !truthy(l.fields.get("forRoutine")))
        .map(|l| {
            let tasks = list_tasks(view, l);
            let tasks: Vec<&Obj> = tasks.iter().collect();
            export_list(&l.fields, &tasks)
        })
        .collect();
    let habits = view
        .habits
        .iter()
        .chain(&view.archived_habits)
        .map(|h| export_habit(h, &view.habit_categories))
        .collect();
    let mut o = Obj::new();
    o.insert("format".into(), "ensydo-export".into());
    o.insert("version".into(), EXPORT_VERSION.into());
    o.insert("exportedAt".into(), iso_string(now)?.into());
    o.insert("scope".into(), "all".into());
    o.insert("lists".into(), Value::Array(lists));
    o.insert("habits".into(), Value::Array(habits));
    Ok(Value::Object(o))
}

/// `export.ts` `toJson`: `JSON.stringify(data, null, 2)` and a line end.
#[must_use]
pub fn to_json(data: &Value) -> String {
    let mut s = stringify_indented(data, "  ");
    s.push('\n');
    s
}

/// `export.ts` `csvField`: quoted when it holds a comma, quote or line break; quotes doubled.
#[must_use]
pub fn csv_field(s: &str) -> String {
    if s.contains(['"', ',', '\r', '\n']) {
        format!("\"{}\"", s.replace('"', "\"\""))
    } else {
        s.to_owned()
    }
}

/// `export.ts` `repeatText`: a repeat rule in words, "every 2 weeks on 1,3" (0 = Sunday).
#[must_use]
pub fn repeat_text(r: Option<&Value>) -> String {
    let Some(r) = r.filter(|r| truthy(Some(r))) else {
        return String::new();
    };
    let get = |k: &str| r.get(k);
    let unit = match get("freq").and_then(Value::as_str) {
        Some("daily") => "day",
        Some("weekly") => "week",
        Some("monthly") => "month",
        Some("yearly") => "year",
        _ => "undefined",
    };
    let interval = get("interval");
    let mut s = if to_number(interval) > 1.0 {
        format!(
            "every {} {unit}s",
            interval.map_or_else(|| "undefined".to_owned(), js_string)
        )
    } else {
        format!("every {unit}")
    };
    if let Some(Value::Array(days)) =
        get("days").filter(|d| d.as_array().is_some_and(|d| !d.is_empty()))
    {
        s.push_str(" on ");
        s.push_str(&join(days, ","));
    }
    if get("freq").and_then(Value::as_str) == Some("monthly") && truthy(get("last")) {
        s.push_str(" on the last day");
    }
    if get("from").and_then(Value::as_str) == Some("done") {
        s.push_str(" after completion");
    }
    s
}

/// `PRIORITIES[t.priority] ?? 'none'`.
fn priority(v: Option<&Value>) -> &'static str {
    let at = match v {
        Some(Value::Number(n)) => n.as_f64().and_then(|n| {
            [0.0_f64, 1.0, 2.0, 3.0]
                .iter()
                .position(|p| p.partial_cmp(&n) == Some(Ordering::Equal))
        }),
        Some(Value::String(s)) => ["0", "1", "2", "3"].iter().position(|p| p == s),
        _ => None,
    };
    at.and_then(|i| PRIORITIES.get(i))
        .copied()
        .unwrap_or("none")
}

/// `export.ts` `toCsv`: one list as CSV, a row per task (subtasks too), CRLF line ends, a header
/// row. Without the byte order mark, which `saveExport` puts before it ([`BOM`]).
#[must_use]
pub fn to_csv(list: &Obj, tasks: &[&Obj]) -> String {
    let empty = Obj::new();
    // `new Map(sections)`: the last of an ID counts.
    let sections: Vec<(&str, Option<&Value>)> = items(list, "sections")
        .iter()
        .filter_map(|s| {
            let s = s.as_object()?;
            Some((s.get("id")?.as_str()?, s.get("name")))
        })
        .collect();
    let section_name = |id: &str| {
        sections
            .iter()
            .rev()
            .find(|(s, _)| *s == id)
            .and_then(|(_, n)| *n)
    };
    let list_name = or_empty(list.get("name"));
    let mut lines = vec![CSV_COLUMNS.join(",")];
    for t in tasks {
        let status = if truthy(t.get("deletedAt")) {
            "trashed"
        } else if truthy(t.get("cancelled")) {
            "wontdo"
        } else if truthy(t.get("completedAt")) {
            "completed"
        } else {
            "open"
        };
        let section = match t.get("section") {
            Some(Value::String(s)) if !s.is_empty() => section_name(s)
                .filter(|n| truthy(Some(n)))
                .map(js_string)
                .unwrap_or_default(),
            _ => String::new(),
        };
        let due = |key: &str, part: &str| or_empty(t.get(key).and_then(|d| d.get(part)));
        let checklist = items(t, "checklist")
            .iter()
            .map(|c| {
                let c = c.as_object().unwrap_or(&empty);
                let mark = if truthy(c.get("done")) { "[x]" } else { "[ ]" };
                let text = c
                    .get("text")
                    .map_or_else(|| "undefined".to_owned(), js_string);
                format!("{mark} {text}")
            })
            .collect::<Vec<_>>()
            .join("\n");
        let files: Vec<Value> = items(t, "attachments")
            .iter()
            .map(|a| a.get("name").cloned().unwrap_or(Value::Null))
            .collect();
        let row = [
            or_empty(t.get("id")),
            or_empty(t.get("parent")),
            list_name.clone(),
            section,
            or_empty(t.get("kind")),
            or_empty(t.get("title")),
            or_empty(t.get("body")),
            status.to_owned(),
            or_empty(t.get("completedAt")),
            due("start", "date"),
            due("start", "time"),
            due("deadline", "date"),
            due("deadline", "time"),
            repeat_text(t.get("repeat")),
            join_field(t.get("reminders"), " "),
            priority(t.get("priority")).to_owned(),
            join_field(t.get("tags"), ", "),
            checklist,
            items(t, "comments").len().to_string(),
            join(&files, ", "),
        ];
        lines.push(
            row.iter()
                .map(|f| csv_field(f))
                .collect::<Vec<_>>()
                .join(","),
        );
    }
    let mut out = lines.join("\r\n");
    out.push_str("\r\n");
    out
}

/// JS's `\s` (and what `trim` takes off): white space and line terminators.
fn js_space(c: char) -> bool {
    matches!(
        c,
        '\t' | '\n' | '\u{b}' | '\u{c}' | '\r' | ' ' | '\u{a0}' | '\u{1680}' | '\u{2000}'
            ..='\u{200a}'
                | '\u{2028}'
                | '\u{2029}'
                | '\u{202f}'
                | '\u{205f}'
                | '\u{3000}'
                | '\u{feff}'
    )
}

/// `export.ts` `fileSafe`: a file name from a title, without the characters file systems
/// dislike, runs of white space as one space, trimmed, at most 80 UTF-16 units ("list" when
/// nothing is left). Where the 80th unit would split a character the web keeps half of it; this
/// drops it, as a Rust string can't hold half.
#[must_use]
pub fn file_safe(name: &str) -> String {
    let mut s = String::new();
    for c in name.chars() {
        let c = if matches!(c, '\\' | '/' | ':' | '*' | '?' | '"' | '<' | '>' | '|')
            || u32::from(c) < 0x20
        {
            ' '
        } else {
            c
        };
        if js_space(c) {
            if !s.ends_with(' ') {
                s.push(' ');
            }
        } else {
            s.push(c);
        }
    }
    let mut out = String::new();
    let mut units = 0;
    for c in s.trim_matches(js_space).chars() {
        units += c.len_utf16();
        if units > 80 {
            break;
        }
        out.push(c);
    }
    if out.is_empty() {
        "list".to_owned()
    } else {
        out
    }
}

/// `export.ts` `exportName`: the file's name without its extension, the list's name
/// ([`file_safe`]) and the UTC date of `now` (ms), as `toISOString` gives it.
///
/// # Errors
/// `Invalid time value` for a `now` JS's `Date` can't hold.
pub fn export_name(name: &str, now: f64) -> Result<String> {
    let iso = iso_string(now)?;
    let day: String = iso.chars().take(10).collect();
    Ok(format!("{}-{day}", file_safe(name)))
}
