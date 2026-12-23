//! `todoist.ts` `parseTodoist`: a Todoist account as its API answers (`/api/v1/sync`, plus the
//! completed tasks fetched apart as `completed`), mapped onto lists and tasks. The shell fetches
//! it straight from Todoist with the token the user pastes (the core does no IO); [`super`]
//! creates the result. Pure.

use std::collections::{BTreeMap, BTreeSet};
use std::sync::LazyLock;

use ensydo_kernel::quickadd::jsre::Re;
use ensydo_kernel::quickadd::{self, Due, Reading, parse_quick_add};
use ensydo_kernel::repo::iso_string;
use ensydo_kernel::tags::{MAX_TAG_LENGTH, MAX_TAGS};
use ensydo_kernel::zone::Zone as _;
use serde_json::{Value, json};

use super::pasted::js_trim;
use super::{ImportList, ImportTask};
use crate::screens::task::MAX_REMINDERS;
use crate::screens::zone::Tz;

/// A comment on a task of the list.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct TodoistComment {
    /// The task's key.
    pub task_key: String,
    /// Its text (Markdown).
    pub body: String,
    /// When it was posted (ISO).
    pub posted_at: String,
}

/// A Todoist project: a list here, inside its parent project's list.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct TodoistList {
    /// The project's id.
    pub key: String,
    /// Its parent project's, when it's nested.
    pub parent_key: Option<String>,
    /// Todoist's Inbox: its tasks go into the Inbox here.
    pub inbox: bool,
    /// Its name, sections and tasks.
    pub list: ImportList,
    /// Its description.
    pub description: String,
    /// Shown as a board.
    pub board: bool,
    /// Its tasks' comments, oldest first.
    pub comments: Vec<TodoistComment>,
}

/// A string field (Todoist's ids may come as numbers).
fn text(v: &Value, key: &str) -> Option<String> {
    match v.get(key)? {
        Value::String(s) => Some(s.clone()),
        Value::Number(n) => Some(n.to_string()),
        _ => None,
    }
}

fn flag(v: &Value, key: &str) -> bool {
    v.get(key).and_then(Value::as_bool).unwrap_or(false)
}

fn num(v: &Value, key: &str) -> f64 {
    v.get(key).and_then(Value::as_f64).unwrap_or(0.0)
}

fn items<'a>(data: &'a Value, key: &str) -> impl Iterator<Item = &'a Value> {
    data.get(key)
        .and_then(Value::as_array)
        .into_iter()
        .flatten()
}

/// ms since 1970 of an instant written in ISO, with its zone (`Z` or an offset); none for one
/// that isn't.
fn instant(s: &str) -> Option<f64> {
    let t: jiff::Timestamp = s.trim().parse().ok()?;
    #[expect(clippy::cast_precision_loss, reason = "ms since 1970 fit an f64")]
    Some(t.as_millisecond() as f64)
}

static DAY: LazyLock<Re> = LazyLock::new(|| Re::new(r"^(\d{4}-\d{2}-\d{2})$", ""));
static FIXED: LazyLock<Re> = LazyLock::new(|| Re::new(r"[zZ]$|[+-]\d{2}:\d{2}$", ""));
static FLOATING: LazyLock<Re> =
    LazyLock::new(|| Re::new(r"^(\d{4}-\d{2}-\d{2})T(\d{2}:\d{2})", ""));

/// `dueOf`: a Todoist date as a floating local date (and time), in `zone` when it's fixed.
#[must_use]
pub fn due_of(due: Option<&Value>, zone: &Tz) -> Option<Due> {
    let s = due?.get("date")?.as_str()?;
    let s = js_trim(s);
    if s.is_empty() {
        return None;
    }
    if let Some(m) = DAY.exec(s) {
        return Some(Due {
            date: m.get(s, 1)?.to_owned(),
            time: None,
        });
    }
    if FIXED.test(s) {
        let at = instant(s)?;
        return Some(Due {
            date: zone.local_date(at),
            time: Some(zone.local_time(at)),
        });
    }
    let m = FLOATING.exec(s)?;
    Some(Due {
        date: m.get(s, 1)?.to_owned(),
        time: Some(m.get(s, 2)?.to_owned()),
    })
}

/// `isoOf`: an ISO timestamp from Todoist's ("2026-11-01T14:54:55.000000Z"), or `fallback`.
fn iso_of(s: Option<&str>, fallback: &str) -> String {
    s.and_then(instant)
        .and_then(|ms| iso_string(ms).ok())
        .unwrap_or_else(|| fallback.to_owned())
}

/// Minutes since the epoch of a local date and time, as if it were UTC (for differences).
fn minutes_of(d: &Due) -> f64 {
    Tz::utc().local_ms(&d.date, d.time.as_deref().unwrap_or("00:00")) / 60_000.0
}

static FROM_DONE: LazyLock<Re> = LazyLock::new(|| {
    Re::new(
        r"\b(?:every|jeden|jede|jedes|alle)!|\bafter\b|\bnach\b",
        "i",
    )
});
static OTHER: LazyLock<Re> =
    LazyLock::new(|| Re::new(r"\bevery other (day|week|month|year)\b", "i"));
static AFTER: LazyLock<Re> =
    LazyLock::new(|| Re::new(r"\bafter (\d+ (?:day|week|month|year)s?)\b", "i"));
static NACH: LazyLock<Re> =
    LazyLock::new(|| Re::new(r"\bnach (\d+ (?:tag|woche|monat|jahr)\w*)", "i"));

/// `s.replace(re, …)` (the first match), `with` making the new text of the match's group 1.
fn replace_group(re: &Re, s: &str, with: impl Fn(&str) -> String) -> String {
    match re.exec(s) {
        Some(m) => format!(
            "{}{}{}",
            s.get(..m.start()).unwrap_or(""),
            with(m.get(s, 1).unwrap_or("")),
            s.get(m.end()..).unwrap_or("")
        ),
        None => s.to_owned(),
    }
}

/// `repeatOf`: a repeat from Todoist's due string ("every monday", "every! 3 days", "jeden Tag"),
/// read like quick add reads one at `now` (ms) in `zone`. "every!" and "after" count from the
/// completion. None for what quick add doesn't know ("every 2nd tuesday").
#[must_use]
pub fn repeat_of(due: Option<&Value>, now: f64, zone: &quickadd::Zone) -> Option<Value> {
    let due = due?;
    if !flag(due, "is_recurring") {
        return None;
    }
    let s = due.get("string").and_then(Value::as_str)?;
    let s = js_trim(s);
    if s.is_empty() {
        return None;
    }
    let from_done = FROM_DONE.test(s);
    let s = s.replace('!', "");
    let s = replace_group(&OTHER, &s, |unit| format!("every 2 {unit}s"));
    let s = replace_group(&AFTER, &s, |n| format!("every {n}"));
    let s = replace_group(&NACH, &s, |n| format!("alle {n}"));
    let lang = if due.get("lang").and_then(Value::as_str) == Some("de") {
        "de"
    } else {
        "en"
    };
    // A placeholder title: quick add keeps a title that is only date words as it is.
    let read = |l: &str| {
        parse_quick_add(
            &format!("x {s}"),
            now,
            zone,
            &Reading::language(l),
            &[],
            &[],
        )
        .repeat
    };
    let repeat = read(lang).or_else(|| read("en"))?;
    let mut value = serde_json::to_value(repeat).ok()?;
    if from_done && let Some(o) = value.as_object_mut() {
        o.insert("from".into(), json!("done"));
    }
    Some(value)
}

/// Todoist's priority 4 is its p1 (urgent): our high.
fn priority(p: f64) -> u8 {
    match p {
        4.0 => 3,
        3.0 => 2,
        2.0 => 1,
        _ => 0,
    }
}

/// `child_order` ordering.
fn by_order(a: &&Value, b: &&Value) -> std::cmp::Ordering {
    num(a, "child_order").total_cmp(&num(b, "child_order"))
}

/// `parseTodoist`: projects (nested, archived and deleted left out) with their sections, tasks
/// and subtasks in Todoist's order, labels as tags, priorities, dates with times, repeats,
/// deadlines, reminders, completed tasks and comments. `now` (ms) reads repeats; `device` is the
/// zone when the account names none (or one this core doesn't know).
#[must_use]
#[expect(
    clippy::too_many_lines,
    reason = "parseTodoist as one function, as the web has it"
)]
pub fn parse_todoist(data: &Value, now: f64, device: &Tz) -> Vec<TodoistList> {
    let zone = data
        .pointer("/user/tz_info/timezone")
        .and_then(Value::as_str)
        .filter(|z| !z.is_empty())
        .and_then(Tz::get)
        .unwrap_or_else(|| device.clone());
    let reading_zone = quickadd::Zone::new(device.clone());
    let projects: Vec<&Value> = items(data, "projects")
        .filter(|p| !flag(p, "is_deleted") && !flag(p, "is_archived") && text(p, "id").is_some())
        .collect();
    let mut order: Vec<String> = Vec::new();
    let mut lists: BTreeMap<String, TodoistList> = BTreeMap::new();
    fn add(
        p: &Value,
        parent_key: Option<String>,
        projects: &[&Value],
        lists: &mut BTreeMap<String, TodoistList>,
        order: &mut Vec<String>,
    ) {
        let id = text(p, "id").unwrap_or_default();
        lists.insert(
            id.clone(),
            TodoistList {
                key: id.clone(),
                parent_key,
                inbox: flag(p, "inbox_project"),
                list: ImportList {
                    name: p
                        .get("name")
                        .and_then(Value::as_str)
                        .unwrap_or("")
                        .to_owned(),
                    sections: Vec::new(),
                    tasks: Vec::new(),
                },
                description: p
                    .get("description")
                    .and_then(Value::as_str)
                    .unwrap_or("")
                    .to_owned(),
                board: p.get("view_style").and_then(Value::as_str) == Some("board"),
                comments: Vec::new(),
            },
        );
        order.push(id.clone());
        // Its children after it, in Todoist's order.
        let mut children: Vec<&Value> = projects
            .iter()
            .copied()
            .filter(|x| text(x, "parent_id").as_deref() == Some(id.as_str()))
            .collect();
        children.sort_by(by_order);
        for c in children {
            if !lists.contains_key(&text(c, "id").unwrap_or_default()) {
                add(c, Some(id.clone()), projects, lists, order);
            }
        }
    }
    // Top-level projects and those whose parent is gone (archived, deleted), then a loop's.
    let ids: BTreeSet<String> = projects.iter().filter_map(|p| text(p, "id")).collect();
    let mut sorted = projects.clone();
    sorted.sort_by(by_order);
    for p in &sorted {
        if text(p, "parent_id").is_none() {
            add(p, None, &projects, &mut lists, &mut order);
        }
    }
    for p in &sorted {
        let id = text(p, "id").unwrap_or_default();
        if !lists.contains_key(&id) && !ids.contains(&text(p, "parent_id").unwrap_or_default()) {
            add(p, None, &projects, &mut lists, &mut order);
        }
    }
    for p in &sorted {
        if !lists.contains_key(&text(p, "id").unwrap_or_default()) {
            add(p, None, &projects, &mut lists, &mut order);
        }
    }

    let mut sections: Vec<&Value> = items(data, "sections")
        .filter(|s| {
            !flag(s, "is_deleted")
                && !flag(s, "is_archived")
                && text(s, "project_id").is_some_and(|p| lists.contains_key(&p))
        })
        .collect();
    sections.sort_by(|a, b| num(a, "section_order").total_cmp(&num(b, "section_order")));
    let mut section_name: BTreeMap<String, String> = BTreeMap::new();
    for s in &sections {
        let Some(list) = text(s, "project_id").and_then(|p| lists.get_mut(&p)) else {
            continue;
        };
        // Two sections with one name would become one here: number the second.
        let own = js_trim(s.get("name").and_then(Value::as_str).unwrap_or("")).to_owned();
        let mut name = if own.is_empty() {
            "—".to_owned()
        } else {
            own.clone()
        };
        let mut n = 2;
        while list
            .list
            .sections
            .iter()
            .any(|x| x.to_lowercase() == name.to_lowercase())
        {
            name = format!("{own} ({n})");
            n += 1;
        }
        list.list.sections.push(name.clone());
        section_name.insert(text(s, "id").unwrap_or_default(), name);
    }

    // Open tasks, then completed ones that aren't among them (a subtask can be both).
    let mut tasks: Vec<&Value> = Vec::new();
    let mut known: BTreeSet<String> = BTreeSet::new();
    for i in items(data, "items").chain(items(data, "completed")) {
        let Some(id) = text(i, "id") else { continue };
        if !flag(i, "is_deleted")
            && text(i, "project_id").is_some_and(|p| lists.contains_key(&p))
            && known.insert(id)
        {
            tasks.push(i);
        }
    }

    let mut reminders: BTreeMap<String, Vec<&Value>> = BTreeMap::new();
    for r in items(data, "reminders") {
        if !flag(r, "is_deleted")
            && r.get("type").and_then(Value::as_str) != Some("location")
            && let Some(item) = text(r, "item_id")
        {
            reminders.entry(item).or_default().push(r);
        }
    }

    // Order: tasks without a section first, then section by section; parents before subtasks.
    let section_order: BTreeMap<String, usize> = sections
        .iter()
        .enumerate()
        .map(|(i, s)| (text(s, "id").unwrap_or_default(), i + 1))
        .collect();
    let parent_of = |i: &Value| text(i, "parent_id").filter(|p| known.contains(p));
    let mut children: BTreeMap<Option<String>, Vec<&Value>> = BTreeMap::new();
    for i in &tasks {
        children.entry(parent_of(i)).or_default().push(i);
    }
    for list in children.values_mut() {
        list.sort_by(by_order);
    }
    let mut roots = children.get(&None).cloned().unwrap_or_default();
    let sec = |i: &Value| {
        text(i, "section_id")
            .and_then(|s| section_order.get(&s).copied())
            .unwrap_or(0)
    };
    roots.sort_by(|a, b| sec(a).cmp(&sec(b)).then_with(|| by_order(a, b)));
    let mut ordered: Vec<&Value> = Vec::new();
    let mut walk_stack: Vec<&Value> = roots.into_iter().rev().collect();
    while let Some(i) = walk_stack.pop() {
        ordered.push(i);
        if let Some(kids) = children.get(&text(i, "id")) {
            walk_stack.extend(kids.iter().rev());
        }
    }

    let done_at = iso_string(now).unwrap_or_default();
    for (index, i) in ordered.iter().enumerate() {
        let Some(list) = text(i, "project_id").and_then(|p| lists.get_mut(&p)) else {
            continue;
        };
        let id = text(i, "id").unwrap_or_default();
        let due = i.get("due").filter(|d| !d.is_null());
        let start = due_of(due, &zone);
        let mut own: Vec<i64> = Vec::new();
        for r in reminders.get(&id).map(Vec::as_slice).unwrap_or_default() {
            let kind = r.get("type").and_then(Value::as_str);
            let offset = r.get("minute_offset").and_then(Value::as_f64);
            let minutes = match (kind, offset, &start) {
                (Some("relative"), Some(m), _) => Some(-m),
                (Some("absolute"), _, Some(s)) => due_of(r.get("due"), &zone)
                    .filter(|at| at.time.is_some())
                    .map(|at| minutes_of(&at) - minutes_of(s)),
                _ => None,
            };
            if let Some(m) = minutes
                && (-60.0 * 24.0 * 366.0..=60.0 * 24.0).contains(&m)
            {
                #[expect(
                    clippy::cast_possible_truncation,
                    reason = "minutes in the range above"
                )]
                let m = m.round() as i64;
                if !own.contains(&m) {
                    own.push(m);
                }
            }
        }
        let repeat = if start.is_some() {
            repeat_of(due, now, &reading_zone)
        } else {
            None
        };
        let recurring = due.is_some_and(|d| flag(d, "is_recurring"));
        let due_string = due
            .and_then(|d| d.get("string"))
            .and_then(Value::as_str)
            .unwrap_or("");
        let description = js_trim(i.get("description").and_then(Value::as_str).unwrap_or(""));
        // Kept, so a repeat we can't do isn't lost without a word.
        let kept = if recurring && repeat.is_none() && !due_string.is_empty() {
            format!("Todoist: {due_string}")
        } else {
            String::new()
        };
        let body = [description, kept.as_str()]
            .into_iter()
            .filter(|s| !s.is_empty())
            .collect::<Vec<_>>()
            .join("\n\n");
        let completed_at = i.get("completed_at").and_then(Value::as_str);
        let done = flag(i, "checked") || completed_at.is_some_and(|s| !s.is_empty());
        let mut tags: Vec<String> = Vec::new();
        for l in items(i, "labels").filter_map(Value::as_str) {
            let t: String = js_trim(l).chars().take(MAX_TAG_LENGTH).collect();
            if !t.is_empty() && !tags.contains(&t) {
                tags.push(t);
            }
        }
        tags.truncate(MAX_TAGS);
        let title = js_trim(i.get("content").and_then(Value::as_str).unwrap_or(""));
        list.list.tasks.push(ImportTask {
            key: id,
            parent_key: parent_of(i),
            title: if title.is_empty() { "—" } else { title }.to_owned(),
            body,
            completed_at: done.then(|| iso_of(completed_at, &done_at)),
            reminders: if start.is_some() {
                own.into_iter().take(MAX_REMINDERS).collect()
            } else {
                Vec::new()
            },
            start,
            repeat,
            priority: priority(num(i, "priority")),
            tags,
            section: text(i, "section_id").and_then(|s| section_name.get(&s).cloned()),
            order: index,
            deadline: due_of(i.get("deadline").filter(|d| !d.is_null()), &zone),
            evening: false,
        });
    }

    // Comments, oldest first; a file comes as a link to Todoist's copy.
    let item_list: BTreeMap<String, String> = tasks
        .iter()
        .filter_map(|i| Some((text(i, "id")?, text(i, "project_id")?)))
        .collect();
    let mut notes: Vec<&Value> = items(data, "notes")
        .filter(|n| {
            !flag(n, "is_deleted") && text(n, "item_id").is_some_and(|i| item_list.contains_key(&i))
        })
        .collect();
    let posted = |n: &Value| {
        n.get("posted_at")
            .and_then(Value::as_str)
            .unwrap_or("")
            .to_owned()
    };
    notes.sort_by_key(|n| posted(n));
    for n in notes {
        let file = n
            .get("file_attachment")
            .filter(|f| {
                f.get("file_url")
                    .and_then(Value::as_str)
                    .is_some_and(|u| !u.is_empty())
            })
            .map(|f| {
                let url = f.get("file_url").and_then(Value::as_str).unwrap_or("");
                let name = f
                    .get("file_name")
                    .and_then(Value::as_str)
                    .filter(|s| !s.is_empty())
                    .unwrap_or(url);
                format!("[{name}]({url})")
            })
            .unwrap_or_default();
        let content = js_trim(n.get("content").and_then(Value::as_str).unwrap_or(""));
        let body = [content, file.as_str()]
            .into_iter()
            .filter(|s| !s.is_empty())
            .collect::<Vec<_>>()
            .join("\n\n");
        if body.is_empty() {
            continue;
        }
        let task = text(n, "item_id").unwrap_or_default();
        let Some(list) = item_list.get(&task).and_then(|p| lists.get_mut(p)) else {
            continue;
        };
        list.comments.push(TodoistComment {
            task_key: task,
            body: clip(&body, 20_000),
            posted_at: iso_of(Some(&posted(n)), &done_at),
        });
    }
    order
        .into_iter()
        .filter_map(|id| lists.remove(&id))
        .collect()
}

/// `s.slice(0, units)`: the text's first `units` UTF-16 units (a cut in a pair loses that half).
fn clip(s: &str, units: usize) -> String {
    String::from_utf16_lossy(&s.encode_utf16().take(units).collect::<Vec<_>>())
}

#[cfg(test)]
mod tests {
    //! The web's `todoist.test.ts`, with the same account.

    use super::*;

    /// 2026-11-02 12:00 UTC.
    const NOW: f64 = 1_793_620_800_000.0;

    fn sync() -> Value {
        serde_json::from_str(include_str!("todoist.fixture.json")).unwrap_or_default()
    }

    fn parse() -> Vec<TodoistList> {
        parse_todoist(&sync(), NOW, &Tz::utc())
    }

    fn by_name<'a>(lists: &'a [TodoistList], n: &str) -> &'a TodoistList {
        lists
            .iter()
            .find(|l| l.list.name == n)
            .unwrap_or_else(|| panic!("{n}"))
    }

    fn task<'a>(lists: &'a [TodoistList], key: &str) -> Option<&'a ImportTask> {
        lists
            .iter()
            .flat_map(|l| &l.list.tasks)
            .find(|t| t.key == key)
    }

    fn due(date: &str, time: Option<&str>) -> Option<Due> {
        Some(Due {
            date: date.into(),
            time: time.map(Into::into),
        })
    }

    #[test]
    fn reads_all_day_floating_and_fixed_dates() {
        let utc = Tz::utc();
        let berlin = Tz::named("Europe/Berlin");
        let of = |d: Value, z: &Tz| due_of(Some(&d), z);
        assert_eq!(
            of(json!({ "date": "2026-11-05" }), &utc),
            due("2026-11-05", None)
        );
        assert_eq!(
            of(json!({ "date": "2026-11-05T15:30:00" }), &utc),
            due("2026-11-05", Some("15:30"))
        );
        assert_eq!(
            of(json!({ "date": "2026-11-05T15:30:00.000000" }), &utc),
            due("2026-11-05", Some("15:30"))
        );
        assert_eq!(
            of(json!({ "date": "2026-11-05T23:30:00.000000Z" }), &berlin),
            due("2026-11-06", Some("00:30"))
        );
        assert_eq!(of(json!({ "date": "soon" }), &utc), None);
        assert_eq!(due_of(None, &utc), None);
    }

    fn repeat(s: &str, lang: &str) -> Option<Value> {
        let d = json!({ "date": "2026-11-02", "string": s, "lang": lang, "is_recurring": true });
        repeat_of(Some(&d), NOW, &quickadd::Zone::new(Tz::utc()))
    }

    #[test]
    fn reads_the_repeats_quick_add_knows_in_english_and_german() {
        assert_eq!(
            repeat("every day", "en"),
            Some(json!({ "freq": "daily", "interval": 1 }))
        );
        assert_eq!(
            repeat("every monday, wednesday at 9am", "en"),
            Some(json!({ "freq": "weekly", "interval": 1, "days": [1, 3] }))
        );
        assert_eq!(
            repeat("every other week", "en"),
            Some(json!({ "freq": "weekly", "interval": 2 }))
        );
        assert_eq!(
            repeat("every 3 months", "en"),
            Some(json!({ "freq": "monthly", "interval": 3 }))
        );
        assert_eq!(
            repeat("every weekday", "en").map(|r| r["days"].clone()),
            Some(json!([1, 2, 3, 4, 5]))
        );
        assert_eq!(
            repeat("jeden Tag", "de"),
            Some(json!({ "freq": "daily", "interval": 1 }))
        );
        assert_eq!(
            repeat("alle 2 Wochen", "de"),
            Some(json!({ "freq": "weekly", "interval": 2 }))
        );
    }

    #[test]
    fn counts_every_bang_and_after_from_the_completion() {
        assert_eq!(
            repeat("every! 3 days", "en"),
            Some(json!({ "freq": "daily", "interval": 3, "from": "done" }))
        );
        assert_eq!(
            repeat("after 2 weeks", "en"),
            Some(json!({ "freq": "weekly", "interval": 2, "from": "done" }))
        );
    }

    #[test]
    fn no_repeat_for_one_off_dates_and_what_it_cant_read() {
        let once = json!({ "date": "2026-11-02", "string": "every day", "is_recurring": false });
        assert_eq!(
            repeat_of(Some(&once), NOW, &quickadd::Zone::new(Tz::utc())),
            None
        );
        assert_eq!(repeat("every 2nd tuesday", "en"), None);
    }

    #[test]
    fn makes_a_list_per_project_nested_without_archived_or_deleted_ones() {
        let lists = parse();
        let shape: Vec<(String, Option<String>)> = lists
            .iter()
            .map(|l| {
                let parent = l.parent_key.as_ref().map(|k| {
                    lists
                        .iter()
                        .find(|x| &x.key == k)
                        .map(|x| x.list.name.clone())
                        .unwrap_or_default()
                });
                (l.list.name.clone(), parent)
            })
            .collect();
        assert_eq!(
            shape,
            [
                ("Inbox".into(), None),
                ("Work".into(), None),
                ("Meetings".into(), Some("Work".into())),
                ("Groceries".into(), None),
                ("Orphan".into(), None),
            ]
        );
        assert!(by_name(&lists, "Inbox").inbox);
        let work = by_name(&lists, "Work");
        assert!(work.board);
        assert_eq!(work.description, "Day job");
        assert_eq!(work.list.sections, ["To do", "Doing"]);
    }

    #[test]
    fn keeps_todoist_order() {
        let lists = parse();
        let keys = |n: &str| -> Vec<String> {
            by_name(&lists, n)
                .list
                .tasks
                .iter()
                .map(|t| t.key.clone())
                .collect()
        };
        assert_eq!(keys("Work"), ["i-plan", "i-report", "i-draft"]);
        assert_eq!(keys("Inbox"), ["i-odd", "i-call"]);
        let draft = task(&lists, "i-draft").unwrap_or_else(|| panic!());
        assert_eq!(draft.parent_key.as_deref(), Some("i-report"));
        assert_eq!(draft.section.as_deref(), Some("Doing"));
        assert_eq!(by_name(&lists, "Orphan").list.tasks[0].title, "Still here");
    }

    #[test]
    fn maps_titles_labels_priorities_dates_deadlines_and_reminders() {
        let lists = parse();
        let milk = task(&lists, "i-milk").unwrap_or_else(|| panic!());
        assert_eq!(milk.title, "Buy [milk](https://example.org)");
        assert_eq!(milk.body, "Oat, 2 l");
        assert_eq!(milk.priority, 3);
        assert_eq!(milk.tags, ["Food", "Shopping"]);
        assert_eq!(milk.start, due("2026-11-05", None));
        assert_eq!(milk.deadline, due("2026-11-07", None));
        assert_eq!(milk.completed_at, None);
        // 07:00 UTC is 08:00 in Berlin, eight hours after the day starts.
        assert_eq!(milk.reminders, [8 * 60]);
        let report = task(&lists, "i-report").unwrap_or_else(|| panic!());
        assert_eq!(report.priority, 1);
        assert_eq!(report.start, due("2026-11-06", Some("16:00")));
        assert_eq!(
            report.repeat,
            Some(json!({ "freq": "weekly", "interval": 1, "days": [5] }))
        );
        assert_eq!(report.reminders, [-30, -8 * 60]);
        let plan = task(&lists, "i-plan").unwrap_or_else(|| panic!());
        assert_eq!(plan.priority, 2);
        // In the user's zone (Berlin), not the task's.
        assert_eq!(plan.start, due("2026-11-10", Some("14:00")));
        assert_eq!(
            task(&lists, "i-call").and_then(|t| t.repeat.clone()),
            Some(json!({ "freq": "weekly", "interval": 2, "from": "done" }))
        );
    }

    #[test]
    fn keeps_a_repeat_it_cant_do_in_the_description() {
        let lists = parse();
        let odd = task(&lists, "i-odd").unwrap_or_else(|| panic!());
        assert_eq!(odd.repeat, None);
        assert_eq!(odd.body, "Todoist: every 1st workday");
    }

    #[test]
    fn takes_completed_tasks_once_and_leaves_out_deleted_ones_and_unknown_projects() {
        let lists = parse();
        assert_eq!(
            task(&lists, "i-old").and_then(|t| t.completed_at.clone()),
            Some("2026-10-20T10:30:00.000Z".into())
        );
        let titles: Vec<_> = by_name(&lists, "Groceries")
            .list
            .tasks
            .iter()
            .map(|t| t.title.clone())
            .collect();
        assert_eq!(titles, ["Bread", "Buy [milk](https://example.org)"]);
        assert!(task(&lists, "i-deleted").is_none());
        assert!(task(&lists, "i-water").is_none());
    }

    #[test]
    fn takes_comments_oldest_first_a_file_as_a_link() {
        let lists = parse();
        assert_eq!(
            by_name(&lists, "Work").comments,
            [
                TodoistComment {
                    task_key: "i-report".into(),
                    body: "Use the new template".into(),
                    posted_at: "2026-10-24T09:00:00.000Z".into(),
                },
                TodoistComment {
                    task_key: "i-report".into(),
                    body: "Sent to Anna\n\n[report.pdf](https://files.todoist.com/abc/report.pdf)"
                        .into(),
                    posted_at: "2026-10-31T09:00:00.000Z".into(),
                },
            ]
        );
    }

    #[test]
    fn numbers_sections_with_the_same_name() {
        let data = json!({
            "projects": [{ "id": "p", "name": "P", "parent_id": null, "child_order": 0 }],
            "sections": [
                { "id": "a", "name": "Later", "project_id": "p", "section_order": 1 },
                { "id": "b", "name": "later", "project_id": "p", "section_order": 2 },
            ],
        });
        let lists = parse_todoist(&data, NOW, &Tz::utc());
        assert_eq!(lists[0].list.sections, ["Later", "later (2)"]);
    }
}
