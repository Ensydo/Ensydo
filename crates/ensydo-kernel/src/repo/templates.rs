//! Port of the TS core's `repo/templates.ts`: templates and copies of a list: its content, a
//! new list from it, duplicating. `today` (`localDate()` in the TS) is handed in: the kernel has
//! no zone of its own. Tests: `sync/engine.test.ts` on the shim.

use crate::sorted::CollectSorted as _;
use std::collections::{BTreeMap, BTreeSet};

use serde_json::{Value, json};

use super::calendars::create_personal;
use super::items::{copied_fields, create_item};
use super::lists::{create_list, create_section, update_list};
use super::marks::set_list_layout;
use super::shopping;
use super::write::update_fields;
use super::{Result, fail, fields_of, str_field, truthy, type_of};
use crate::dates::{days_from_civil, iso_date};
use crate::keys::record_ids;
use crate::merge::Obj;
use crate::sync::engine::SyncEngine;
use crate::sync::shell::Shell;
use crate::sync::storage::{LocalRecord, StorageAdapter};
use crate::sync::transport::Transport;
use crate::task_tree::{TreeTask, shown_parent};
use ensydo_types::payload::ViewType;

/// `createTemplate`: adds a list template, in the personal space. Returns its ID.
///
/// # Errors
/// The engine's.
pub async fn create_template<St: StorageAdapter, T: Transport, Sh: Shell>(
    engine: &SyncEngine<St, T, Sh>,
    values: &Obj,
) -> Result<String> {
    create_personal(
        engine,
        "template",
        json!({ "icon": null, "deletedAt": null }),
        values,
    )
    .await
}

/// `updateTemplate`: changes a template (renames it, or removes it with `deletedAt`).
///
/// # Errors
/// The engine's.
pub async fn update_template<St: StorageAdapter, T: Transport, Sh: Shell>(
    engine: &SyncEngine<St, T, Sh>,
    id: &str,
    changes: Obj,
) -> Result<()> {
    update_fields(engine, "template", id, changes).await
}

/// A `YYYY-MM-DD` date as days since 1970-01-01, `None` where JS's `Date.parse` gives NaN.
fn day_of(date: &str) -> Option<i64> {
    let mut parts = date.split('-');
    let (y, m, d) = (parts.next()?, parts.next()?, parts.next()?);
    if parts.next().is_some() || y.len() != 4 || m.len() != 2 || d.len() != 2 {
        return None;
    }
    let num = |s: &str| {
        s.bytes()
            .all(|b| b.is_ascii_digit())
            .then(|| s.parse::<i64>().ok())
            .flatten()
    };
    let (y, m, d) = (num(y)?, num(m)?, num(d)?);
    // `Date.parse` (V8) takes months 1–12 and days 1–31 in any month, rolling a day past the
    // month's end over into the next.
    ((1..=12).contains(&m) && (1..=31).contains(&d)).then(|| days_from_civil(y, m, d))
}

/// `daysBetween`: days from one date to another (YYYY-MM-DD), negative when `to` is earlier;
/// `None` (NaN) when either isn't a date.
fn days_between(from: &str, to: &str) -> Option<i64> {
    Some(day_of(to)? - day_of(from)?)
}

/// `dates.ts` `addDays`: a date (`YYYY-MM-DD`) some days on. A date the TS can't read, or one
/// outside JS's dates (±275,760 years), stays as it is here (the TS writes `NaN-NaN-NaN`;
/// templates only hold dates it wrote).
fn add_days(date: &str, days: i64) -> String {
    const NEAR: i64 = 1_000_000;
    let mut parts = date.split('-').map(str::parse::<i64>);
    match (parts.next(), parts.next(), parts.next()) {
        (Some(Ok(y)), Some(Ok(m)), Some(Ok(d)))
            if y.abs() < NEAR && m.abs() < NEAR && d.abs() < NEAR && days.abs() < NEAR * 400 =>
        {
            iso_date(days_from_civil(y, m, d + days))
        }
        _ => date.to_owned(),
    }
}

/// `shifted`: a task's dates moved by some days (start, deadline, the repeat's end), without the
/// start date's old name (`due`).
fn shifted(f: &Obj, days: Option<i64>) -> Obj {
    let mut out = f.clone();
    out.shift_remove("due");
    let Some(days) = days.filter(|d| *d != 0) else {
        return out;
    };
    let mv = |d: &Value| -> Value {
        let mut d = d.clone();
        if let Some(o) = d.as_object_mut()
            && let Some(date) = o.get("date").and_then(Value::as_str)
        {
            let moved = add_days(date, days);
            o.insert("date".into(), Value::String(moved));
        }
        d
    };
    for name in ["start", "deadline"] {
        if let Some(d) = f.get(name).filter(|d| truthy(Some(d))) {
            out.insert(name.into(), mv(d));
        }
    }
    if let Some(end) = f.get("repeatEnd").and_then(Value::as_object)
        && let Some(until) = end.get("until").filter(|u| truthy(Some(u)))
    {
        let mut end = end.clone();
        let until = until
            .as_str()
            .map_or_else(|| until.clone(), |u| json!(add_days(u, days)));
        end.insert("until".into(), until);
        out.insert("repeatEnd".into(), Value::Object(end));
    }
    out
}

/// A task as the tree rule reads it.
struct Node<'a> {
    id: &'a str,
    list_id: &'a str,
    parent: Option<&'a str>,
    deleted: bool,
}

impl TreeTask for Node<'_> {
    fn id(&self) -> &str {
        self.id
    }
    fn list_id(&self) -> &str {
        self.list_id
    }
    fn parent(&self) -> Option<&str> {
        self.parent
    }
    fn deleted(&self) -> bool {
        self.deleted
    }
}

/// A live record's payload of type `kind`.
fn live_of<'a>(r: &'a LocalRecord, kind: &str) -> Option<&'a Obj> {
    r.payload
        .as_ref()
        .filter(|p| type_of(p) == kind && !truthy(fields_of(p).get("deletedAt")))
}

/// `listContent` on a list's records.
fn content_of(records: &[LocalRecord], list_id: &str, today: &str) -> Result<Obj> {
    let Some(list) = records
        .iter()
        .find(|r| r.id == list_id)
        .and_then(|r| r.payload.as_ref())
        .filter(|p| type_of(p) == "list")
    else {
        return Err(fail(format!("No list {list_id}")));
    };
    let sections: Vec<Value> = records
        .iter()
        .filter_map(|r| {
            let f = fields_of(live_of(r, "section")?);
            Some(section_content(&r.id, f))
        })
        .collect();
    let known: BTreeSet<&str> = sections
        .iter()
        .filter_map(|s| s.get("id").and_then(Value::as_str))
        .collect_set();
    let open: Vec<(&str, &Obj)> = records
        .iter()
        .filter_map(|r| {
            let f = fields_of(live_of(r, "item")?);
            (!truthy(f.get("completedAt"))).then_some((r.id.as_str(), f))
        })
        .collect();
    let kept: BTreeSet<&str> = open.iter().map(|(id, _)| *id).collect_set();
    // Parents as the list shows them (task-tree.ts): a loop of parents is cut where it shows cut.
    let tree: BTreeMap<&str, Node<'_>> = records
        .iter()
        .filter_map(|r| {
            let p = r.payload.as_ref().filter(|p| type_of(p) == "item")?;
            let f = fields_of(p);
            Some((
                r.id.as_str(),
                Node {
                    id: &r.id,
                    list_id,
                    parent: str_field(f, "parent"),
                    deleted: truthy(f.get("deletedAt")),
                },
            ))
        })
        .collect_map();
    let lookup = |id: &str| tree.get(id);
    let tasks: Vec<Value> = open
        .iter()
        .map(|(id, fields)| {
            let mut f = copied_fields(fields);
            let parent = tree
                .get(id)
                .and_then(|t| shown_parent(t, &lookup))
                .filter(|p| kept.contains(p.as_str()));
            let section = str_field(&f, "section")
                .filter(|s| !s.is_empty() && known.contains(s))
                .map(str::to_owned);
            f.insert("parent".into(), parent.map_or(Value::Null, Value::String));
            f.insert("section".into(), section.map_or(Value::Null, Value::String));
            // Assignees are people of this list; a new one may have others.
            f.insert("assignee".into(), Value::Null);
            json!({ "id": id, "fields": f })
        })
        .collect();
    let l = fields_of(list);
    let mut out = Obj::new();
    out.insert("base".into(), json!(today));
    for name in ["color", "tint", "layout", "view", "description"] {
        if let Some(v) = l.get(name).filter(|v| truthy(Some(v))) {
            out.insert(name.into(), v.clone());
        }
    }
    let shopping = shopping::copied(l);
    if !shopping.is_empty() {
        out.insert("shopping".into(), Value::Object(shopping));
    }
    out.insert("sections".into(), Value::Array(sections));
    out.insert("tasks".into(), Value::Array(tasks));
    Ok(out)
}

/// A section as a template has it.
fn section_content(id: &str, f: &Obj) -> Value {
    let mut s = json!({ "id": id, "name": f.get("name"), "order": f.get("order") });
    if let (Some(group), Some(s)) = (str_field(f, "group"), s.as_object_mut()) {
        s.insert("group".into(), json!(group));
        if truthy(f.get(shopping::KEPT)) {
            s.insert(shopping::KEPT.into(), json!(true));
        }
    }
    s
}

/// `listContent`: a list as a template: its look, sections and open tasks and notes (completed
/// and trashed ones stay behind; a subtask of one that stays behind goes to the top). Dates are
/// kept as they are, with `today` as the day they're relative to.
///
/// # Errors
/// `No list …`; the engine's.
pub async fn list_content<St: StorageAdapter, T: Transport, Sh: Shell>(
    engine: &SyncEngine<St, T, Sh>,
    list_id: &str,
    today: &str,
) -> Result<Obj> {
    let records = engine.storage.by_space(list_id).await?;
    content_of(&records, list_id, today)
}

/// `createListFrom`: makes a new list from a template's content (or a list's, to duplicate it):
/// its sections, then its tasks, parents before their subtasks, with the dates moved by as many
/// days as lie between the content's `base` and `today`. `values`: `name`, `order`, `icon`.
/// Returns the new list's ID.
///
/// # Errors
/// The engine's.
pub async fn create_list_from<St: StorageAdapter, T: Transport, Sh: Shell>(
    engine: &SyncEngine<St, T, Sh>,
    values: &Obj,
    content: &Obj,
    today: &str,
) -> Result<String> {
    let mut first = Obj::new();
    for name in ["name", "order"] {
        first.insert(
            name.into(),
            values.get(name).cloned().unwrap_or(Value::Null),
        );
    }
    let list_id = create_list(engine, &first, None).await?;
    let or = |v: Option<&Value>, d: Value| v.filter(|v| !v.is_null()).cloned().unwrap_or(d);
    let mut look = Obj::new();
    look.insert("icon".into(), or(values.get("icon"), Value::Null));
    look.insert("color".into(), or(content.get("color"), Value::Null));
    look.insert("tint".into(), or(content.get("tint"), Value::Null));
    look.insert("layout".into(), or(content.get("layout"), json!("list")));
    look.insert("view".into(), or(content.get("view"), Value::Null));
    look.insert(
        "description".into(),
        or(content.get("description"), json!("")),
    );
    update_list(engine, &list_id, look).await?;
    let empty = Vec::new();
    let list = |name: &str| match content.get(name) {
        Some(Value::Array(a)) => a,
        _ => &empty,
    };
    let mut section_ids: BTreeMap<String, String> = BTreeMap::new();
    for s in list("sections") {
        let mut v = Obj::new();
        v.insert("name".into(), s.get("name").cloned().unwrap_or(Value::Null));
        v.insert(
            "order".into(),
            s.get("order").cloned().unwrap_or(Value::Null),
        );
        if let Some(group) = s.get("group") {
            v.insert("group".into(), group.clone());
            if let Some(kept) = s.get(shopping::KEPT) {
                v.insert(shopping::KEPT.into(), kept.clone());
            }
        }
        let id = create_section(engine, &list_id, &v, None).await?;
        if let Some(old) = s.get("id").and_then(Value::as_str) {
            section_ids.insert(old.to_owned(), id);
        }
    }
    let base = content.get("base").and_then(Value::as_str).unwrap_or("");
    let days = days_between(base, today);
    let mut task_ids: BTreeMap<String, String> = BTreeMap::new();
    let tasks: Vec<(&str, Obj)> = list("tasks")
        .iter()
        .map(|t| {
            let id = t.get("id").and_then(Value::as_str).unwrap_or("");
            let f = t.get("fields").and_then(Value::as_object).cloned();
            (id, f.unwrap_or_default())
        })
        .collect();
    let ids: BTreeSet<&str> = tasks.iter().map(|(id, _)| *id).collect_set();
    // Parents first: a task waits until its parent (if it's in the content) has been made.
    let mut pending = tasks.clone();
    while !pending.is_empty() {
        let mut later: Vec<(&str, Obj)> = Vec::new();
        let count = pending.len();
        for (id, fields) in pending {
            let parent = str_field(&fields, "parent").filter(|p| !p.is_empty() && ids.contains(p));
            let made = match parent {
                Some(p) => match task_ids.get(p) {
                    Some(made) => Some(made.clone()),
                    None => {
                        later.push((id, fields));
                        continue;
                    }
                },
                None => None,
            };
            let mut f = shifted(&fields, days);
            let section = str_field(&f, "section")
                .filter(|s| !s.is_empty())
                .and_then(|s| section_ids.get(s))
                .cloned();
            f.insert("section".into(), section.map_or(Value::Null, Value::String));
            f.insert("parent".into(), made.map_or(Value::Null, Value::String));
            let new = create_item(engine, &list_id, &f, None).await?;
            task_ids.insert(id.to_owned(), new);
        }
        // A loop of parents: the rest go to the top.
        if later.len() == count {
            for (_, f) in &mut later {
                f.insert("parent".into(), Value::Null);
            }
        }
        pending = later;
    }
    // Last, so that everything stays where it was.
    if let Some(shopping) = content.get("shopping").and_then(Value::as_object) {
        update_list(engine, &list_id, shopping::pasted(shopping, &section_ids)).await?;
    }
    Ok(list_id)
}

/// `duplicateList`: a new list with the look, sections and open tasks of `list_id`, right after
/// it. `values`: `name`, `order`. Returns the copy's ID and what was copied and left behind
/// (`DuplicateSummary`: copied, done, comments, files, assigned).
///
/// # Errors
/// `No list …`; the engine's.
pub async fn duplicate_list<St: StorageAdapter, T: Transport, Sh: Shell>(
    engine: &SyncEngine<St, T, Sh>,
    list_id: &str,
    values: &Obj,
    today: &str,
) -> Result<(String, Value)> {
    let record = engine.storage.get(list_id).await?;
    let Some(icon) = record
        .as_ref()
        .and_then(|r| r.payload.as_ref())
        .filter(|p| type_of(p) == "list")
        .map(|p| fields_of(p).get("icon").cloned().unwrap_or(Value::Null))
    else {
        return Err(fail(format!("No list {list_id}")));
    };
    let content = list_content(engine, list_id, today).await?;
    let records = engine.storage.by_space(list_id).await?;
    let items: Vec<&Obj> = records
        .iter()
        .filter_map(|r| live_of(r, "item").map(fields_of))
        .collect();
    let live: BTreeSet<&str> = records
        .iter()
        .filter(|r| live_of(r, "item").is_some())
        .map(|r| r.id.as_str())
        .collect_set();
    let copied = content
        .get("tasks")
        .and_then(Value::as_array)
        .map_or(0, Vec::len);
    let done = items
        .iter()
        .filter(|f| truthy(f.get("completedAt")))
        .count();
    let comments = records
        .iter()
        .filter_map(|r| live_of(r, "comment"))
        .filter(|p| str_field(fields_of(p), "item").is_some_and(|i| live.contains(i)))
        .count();
    let files: usize = items
        .iter()
        .map(|f| match f.get("attachments") {
            Some(Value::Object(a)) => a
                .values()
                .filter(|a| !truthy(a.get("fields").and_then(|f| f.get("deletedAt"))))
                .count(),
            _ => 0,
        })
        .sum();
    let assigned = items.iter().filter(|f| truthy(f.get("assignee"))).count();
    let summary = json!({
        "copied": copied, "done": done, "comments": comments, "files": files, "assigned": assigned,
    });
    let mut with_icon = values.clone();
    with_icon.insert("icon".into(), icon);
    let id = create_list_from(engine, &with_icon, &content, today).await?;
    // (6zRmgfRH) The view type the user picked for the original goes to the copy: it shows so on
    // all their devices, not only on the one that made it.
    let picked = engine
        .personal_record(&record_ids::list_layout(
            engine.id_key().await?.as_slice(),
            list_id,
        )?)
        .await?
        .and_then(|r| r.payload)
        .and_then(|p| fields_of(&p).get("layout").cloned())
        .and_then(|l| serde_json::from_value::<ViewType>(l).ok());
    if let Some(layout) = picked {
        set_list_layout(engine, &id, layout).await?;
    }
    Ok((id, summary))
}

#[cfg(test)]
mod tests {
    use serde_json::{Value, json};

    use super::{add_days, content_of, days_between, shifted};
    use crate::merge::Obj;
    use crate::sync::storage::LocalRecord;

    fn obj(v: Value) -> Obj {
        match v {
            Value::Object(o) => o,
            _ => panic!("not an object"),
        }
    }

    fn record(id: &str, payload: Value) -> LocalRecord {
        LocalRecord {
            id: id.into(),
            space_id: "l".into(),
            key_id: "l:1".into(),
            payload: Some(obj(payload)),
            seq: 1,
            dirty: false,
            rev: 1,
            synced: None,
            pending: None,
            sent: Vec::new(),
        }
    }

    #[test]
    fn days_move_across_months_and_years() {
        assert_eq!(add_days("2026-12-30", 3), "2027-01-02");
        assert_eq!(add_days("2028-03-01", -1), "2028-02-29");
        assert_eq!(days_between("2026-01-01", "2026-03-01"), Some(59));
        assert_eq!(days_between("2026-03-01", "2026-01-01"), Some(-59));
        // V8 rolls Feb 30 over into March; Feb 32 is no date.
        assert_eq!(days_between("2026-02-30", "2026-03-03"), Some(1));
        assert_eq!(days_between("2026-02-32", "2026-03-01"), None);
        assert_eq!(
            add_days("100000000000000000-01-01", 1),
            "100000000000000000-01-01"
        );
        assert_eq!(days_between("", "2026-03-01"), None);
    }

    #[test]
    fn shifts_dates_and_drops_the_old_name() {
        let f = obj(json!({
            "title": "a", "due": { "date": "2026-01-01" }, "start": { "date": "2026-01-01", "time": "09:00" },
            "deadline": null, "repeatEnd": { "until": "2026-01-31" },
        }));
        let out = shifted(&f, Some(2));
        assert_eq!(
            Value::Object(out),
            json!({
                "title": "a", "start": { "date": "2026-01-03", "time": "09:00" },
                "deadline": null, "repeatEnd": { "until": "2026-02-02" },
            })
        );
        assert!(shifted(&f, None).get("due").is_none());
        assert_eq!(shifted(&f, Some(0))["start"]["date"], json!("2026-01-01"));
    }

    #[test]
    fn content_keeps_open_tasks_and_cuts_parents_that_stay_behind() {
        let records = [
            record(
                "l",
                json!({ "type": "list", "t": "1", "fields": { "name": "L", "color": "red", "tint": null } }),
            ),
            record(
                "s",
                json!({ "type": "section", "t": "1", "fields": { "name": "S", "order": "a0" } }),
            ),
            record(
                "gone",
                json!({ "type": "section", "t": "1", "fields": { "name": "G", "order": "a1", "deletedAt": "x" } }),
            ),
            record(
                "a",
                json!({ "type": "item", "t": "1", "fields": { "title": "A", "section": "gone", "assignee": "u", "completedBy": "u" } }),
            ),
            record(
                "b",
                json!({ "type": "item", "t": "1", "fields": { "title": "B", "parent": "a", "section": "s" } }),
            ),
            record(
                "c",
                json!({ "type": "item", "t": "1", "fields": { "title": "C", "parent": "d" } }),
            ),
            record(
                "d",
                json!({ "type": "item", "t": "1", "fields": { "title": "D", "completedAt": "x" } }),
            ),
        ];
        let out = content_of(&records, "l", "2026-12-14").unwrap();
        assert_eq!(
            Value::Object(out),
            json!({
                "base": "2026-12-14", "color": "red",
                "sections": [{ "id": "s", "name": "S", "order": "a0" }],
                "tasks": [
                    { "id": "a", "fields": { "title": "A", "section": null, "assignee": null, "parent": null } },
                    { "id": "b", "fields": { "title": "B", "parent": "a", "section": "s", "assignee": null } },
                    { "id": "c", "fields": { "title": "C", "parent": null, "section": null, "assignee": null } },
                ],
            })
        );
        assert!(content_of(&records, "s", "2026-12-14").is_err());
    }
}
