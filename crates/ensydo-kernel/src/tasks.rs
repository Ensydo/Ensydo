//! `tasks.ts`: what the clients show of the projected data (Today, Upcoming, search, tags, a
//! list's order), as functions of the view's task objects (JSON, read as JS reads them). Results
//! are indexes into what was handed in, so the shell hands back its own objects; keeping the
//! same array while nothing changed (`Picks`, `allTags`) is the shell's.

use crate::sorted::CollectSorted as _;
use std::cmp::Ordering;
use std::collections::{BTreeMap, BTreeSet};

use serde_json::{Map, Value};

use crate::dates::compare_due;
use crate::js::{cmp_num, cmp_text, cmp_utf16, to_number, truthy};
use crate::matching::{Folded, Word, count_hits, find, folded, has_all, hits, query_words};
use crate::matching::{starts_word, typo_worthy, units, with_typos};
use crate::order::{OrderError, order_between, orders_between};
use crate::tags::{Collate, tag_key};

/// A task, list or section as the view has it
pub type Obj = Map<String, Value>;

/// `o[key]` when it's a string.
fn text<'a>(o: &'a Obj, key: &str) -> Option<&'a str> {
    o.get(key).and_then(Value::as_str)
}

/// `o[key]` when it's truthy.
fn set<'a>(o: &'a Obj, key: &str) -> Option<&'a Value> {
    o.get(key).filter(|v| truthy(Some(v)))
}

/// A date field (`start`, `deadline`) when it's set.
fn due<'a>(t: &'a Obj, key: &str) -> Option<&'a Obj> {
    set(t, key).and_then(Value::as_object)
}

/// `due.date` of a set date field.
fn due_date<'a>(t: &'a Obj, key: &str) -> Option<&'a str> {
    due(t, key).and_then(|d| text(d, "date"))
}

/// JS `a < b` where `a` may be `undefined` (then false).
fn lt(a: Option<&str>, b: &str) -> bool {
    a.is_some_and(|a| cmp_utf16(a, b) == Ordering::Less)
}

/// JS `a <= b` where `a` may be `undefined` (then false).
fn le(a: Option<&str>, b: &str) -> bool {
    a.is_some_and(|a| cmp_utf16(a, b) != Ordering::Greater)
}

/// JS `a > b` where `a` may be `undefined` (then false).
fn gt(a: Option<&str>, b: &str) -> bool {
    a.is_some_and(|a| cmp_utf16(a, b) == Ordering::Greater)
}

/// `cmp`: strings by UTF-16 code units (a missing one as `undefined`, never less or greater).
fn cmp(a: Option<&str>, b: Option<&str>) -> Ordering {
    match (a, b) {
        (Some(a), Some(b)) => cmp_utf16(a, b),
        _ => Ordering::Equal,
    }
}

/// The strings of an array field (what isn't a string left out).
fn strings<'a>(o: &'a Obj, key: &str) -> impl Iterator<Item = &'a str> {
    o.get(key)
        .and_then(Value::as_array)
        .into_iter()
        .flatten()
        .filter_map(Value::as_str)
}

/// The objects of an array field.
fn objects<'a>(o: &'a Obj, key: &str) -> impl Iterator<Item = &'a Obj> {
    o.get(key)
        .and_then(Value::as_array)
        .into_iter()
        .flatten()
        .filter_map(Value::as_object)
}

/// `unreadComments`: the comments by others this user hasn't read yet (`me`: `None` for
/// `undefined`), as indexes into `task.comments`.
#[must_use]
pub fn unread_comments(task: &Obj, me: Option<&str>) -> Vec<usize> {
    let read_at = set(task, "readAt").and_then(Value::as_str);
    let read = set(task, "readAt");
    task.get("comments")
        .and_then(Value::as_array)
        .into_iter()
        .flatten()
        .enumerate()
        .filter(|(_, c)| {
            let author = c.get("author");
            // `c.author !== me`
            let same = match (author, me) {
                (None, None) => true,
                (Some(Value::String(a)), Some(m)) => a == m,
                _ => false,
            };
            let created = c.get("createdAt").and_then(Value::as_str);
            !same && (read.is_none() || read_at.is_some_and(|r| gt(created, r)))
        })
        .map(|(i, _)| i)
        .collect()
}

/// `sectionKey`: the section a task shows in (its own, or none when it's gone).
#[must_use]
pub fn section_key<'a>(t: &'a Obj, known: &BTreeSet<&str>) -> Option<&'a str> {
    set(t, "section")
        .and_then(Value::as_str)
        .filter(|s| known.contains(s))
}

/// `isApart`: a subtask in another section than its parent, while both are open.
#[must_use]
pub fn is_apart(t: &Obj, parent: Option<&Obj>, known: &BTreeSet<&str>) -> bool {
    let Some(parent) = parent else { return false };
    if truthy(t.get("completedAt")) || truthy(parent.get("completedAt")) {
        return false;
    }
    section_key(t, known) != section_key(parent, known)
}

/// `subtasksWith`: the subtasks drawn under `parent` (indexes); `None` when that's all of them
/// (the same array).
#[must_use]
pub fn subtasks_with(parent: &Obj, kids: &[&Obj], known: &BTreeSet<&str>) -> Option<Vec<usize>> {
    if !kids.iter().any(|k| is_apart(k, Some(parent), known)) {
        return None;
    }
    Some(
        kids.iter()
            .enumerate()
            .filter(|(_, k)| !is_apart(k, Some(parent), known))
            .map(|(i, _)| i)
            .collect(),
    )
}

/// `subtasksAway`: where a task's open subtasks in other sections are, `(section index or None,
/// count)`, in the list's order.
#[must_use]
pub fn subtasks_away(
    parent: &Obj,
    kids: &[&Obj],
    sections: &[&str],
) -> Vec<(Option<usize>, usize)> {
    let known: BTreeSet<&str> = sections.iter().copied().collect_set();
    let mut counts: BTreeMap<Option<&str>, usize> = BTreeMap::new();
    for k in kids {
        if is_apart(k, Some(parent), &known) {
            *counts.entry(section_key(k, &known)).or_default() += 1;
        }
    }
    if counts.is_empty() {
        return Vec::new();
    }
    std::iter::once((None, None))
        .chain(
            sections
                .iter()
                .enumerate()
                .map(|(i, s)| (Some(i), Some(*s))),
        )
        .filter_map(|(i, id)| counts.get(&id).filter(|&&n| n > 0).map(|&n| (i, n)))
        .collect()
}

/// The section IDs a list knows.
fn known<'a>(sections: &[&'a str]) -> BTreeSet<&'a str> {
    sections.iter().copied().collect()
}

/// `sectionGroups`: a list's open tasks grouped by section (`(section index or None, task
/// indexes)`), those without one first.
#[must_use]
pub fn section_groups(open: &[&Obj], sections: &[&str]) -> Vec<(Option<usize>, Vec<usize>)> {
    let known = known(sections);
    let mut by_id: BTreeMap<&str, &Obj> = BTreeMap::new();
    for t in open {
        if let Some(id) = text(t, "id") {
            by_id.insert(id, t);
        }
    }
    let top: Vec<usize> = (0..open.len())
        .filter(|&i| {
            open.get(i).is_some_and(|t| match set(t, "parent") {
                None => true,
                Some(p) => {
                    let parent = p.as_str().and_then(|p| by_id.get(p)).copied();
                    is_apart(t, parent, &known)
                }
            })
        })
        .collect();
    let of = |key: Option<&str>| {
        top.iter()
            .copied()
            .filter(|&i| open.get(i).is_some_and(|t| section_key(t, &known) == key))
            .collect()
    };
    std::iter::once((None, of(None)))
        .chain(
            sections
                .iter()
                .enumerate()
                .map(|(i, s)| (Some(i), of(Some(s)))),
        )
        .collect()
}

/// `orderAtEnd`: where a new task goes: after the last top-level task (done ones too) of the
/// section `section` (`None`: those without one). `tasks`: the list's open, then done.
///
/// # Errors
/// An order key on a task `fractional-indexing` can't work with.
pub fn order_at_end(
    sections: &[&str],
    tasks: &[&Obj],
    section: Option<&str>,
) -> Result<String, OrderError> {
    let known = known(sections);
    let want = section.filter(|s| !s.is_empty() && known.contains(s));
    let mut last: Option<&str> = None;
    for t in tasks {
        if !truthy(t.get("parent"))
            && section_key(t, &known) == want
            && last.is_none_or(|l| gt(text(t, "order"), l))
        {
            last = text(t, "order");
        }
    }
    order_between(last, None)
}

const DAY: f64 = 24.0 * 3600.0 * 1000.0;

/// `daysLeft`: whole days until something deleted at `deleted_ms` is purged. Never more than it
/// stays: `now` can be from just before the deletion (a page's last look at the clock), or the
/// device that deleted it runs ahead.
#[must_use]
pub fn days_left(deleted_ms: f64, trash_days: f64, now: f64) -> f64 {
    let ms = deleted_ms + trash_days * DAY - now;
    // `Math.max(0, NaN)` is NaN.
    let days = (ms / DAY).ceil();
    if days.is_nan() {
        f64::NAN
    } else {
        days.min(trash_days).max(0.0)
    }
}

/// `listProgress`: the share of a list's top-level tasks (not notes) that are done, 0..1.
#[must_use]
pub fn list_progress(open: &[&Obj], done: &[&Obj]) -> f64 {
    let is_task = |t: &&&Obj| text(t, "kind") == Some("task") && !truthy(t.get("parent"));
    #[expect(clippy::cast_precision_loss, reason = "counts of tasks")]
    let finished = done.iter().filter(is_task).count() as f64;
    #[expect(clippy::cast_precision_loss, reason = "counts of tasks")]
    let total = finished + open.iter().filter(is_task).count() as f64;
    if total == 0.0 { 0.0 } else { finished / total }
}

/// Which date [`when_of`] or [`overdue_since`] gives: the task's own field as it is, or today.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum When {
    /// `t.start`
    Start,
    /// `t.deadline`
    Deadline,
    /// `{ date: today, time: null }`: a start that's passed
    Today,
}

/// `{ date: today, time: null }`
fn today_due(today: &str) -> Obj {
    let mut o = Map::new();
    o.insert("date".into(), Value::String(today.to_owned()));
    o.insert("time".into(), Value::Null);
    o
}

/// The date `when` names.
fn when_due<'a>(t: &'a Obj, when: When, today: &'a Obj) -> Option<&'a Obj> {
    match when {
        When::Start => due(t, "start"),
        When::Deadline => due(t, "deadline"),
        When::Today => Some(today),
    }
}

/// `whenOf`: the date that matters for sorting by date: the deadline, or the start (one that's
/// passed counts as today), whichever comes first.
#[must_use]
pub fn when_of(t: &Obj, today: &str) -> When {
    let start = match due(t, "start") {
        Some(s) if lt(text(s, "date"), today) => Some(When::Today),
        Some(_) => Some(When::Start),
        None => None,
    };
    let Some(start) = start else {
        // `t.deadline` as it is
        return When::Deadline;
    };
    let Some(deadline) = due(t, "deadline") else {
        return start;
    };
    let today_obj = today_due(today);
    if compare_due(Some(deadline), when_due(t, start, &today_obj)) == Ordering::Less {
        When::Deadline
    } else {
        start
    }
}

/// [`when_of`] as the date itself.
#[must_use]
pub fn when_obj(t: &Obj, today: &str) -> Option<Obj> {
    let today_obj = today_due(today);
    when_due(t, when_of(t, today), &today_obj).cloned()
}

/// `missedDeadline`: a deadline that's passed.
#[must_use]
pub fn missed_deadline(t: &Obj, today: &str) -> bool {
    set(t, "deadline").is_some()
        && !truthy(t.get("completedAt"))
        && lt(due_date(t, "deadline"), today)
}

/// Whether its list may only be looked at (`ViewOptions::watched`): not this user's to do.
fn look_only(t: &Obj) -> bool {
    truthy(t.get("lookOnly"))
}

/// `overdueTask`: open and started on an earlier day, or past its deadline, in a list this user
/// may change.
#[must_use]
pub fn overdue_task(t: &Obj, today: &str) -> bool {
    !look_only(t)
        && !truthy(t.get("completedAt"))
        && ((set(t, "start").is_some() && lt(due_date(t, "start"), today))
            || missed_deadline(t, today))
}

/// `overdueSince`: the start or the deadline, whichever came first.
#[must_use]
pub fn overdue_since(t: &Obj) -> When {
    let nullish = |k: &str| t.get(k).is_none_or(Value::is_null);
    if set(t, "start").is_some() && set(t, "deadline").is_some() {
        return if compare_due(due(t, "start"), due(t, "deadline")) == Ordering::Greater {
            When::Deadline
        } else {
            When::Start
        };
    }
    // `t.start ?? t.deadline`
    if nullish("start") {
        When::Deadline
    } else {
        When::Start
    }
}

/// `b.priority - a.priority` as a sort's sign, total: a priority that isn't a number as 0.
fn by_priority(a: &Obj, b: &Obj) -> Ordering {
    cmp_num(priority_of(b), priority_of(a))
}

/// A task's priority as a sort reads it: a number, 0 for one that isn't.
fn priority_of(t: &Obj) -> f64 {
    let p = to_number(t.get("priority"));
    if p.is_nan() { 0.0 } else { p }
}

/// `byDue(today)`: by date ([`when_of`]), start, priority, order.
#[must_use]
pub fn by_due(a: &Obj, b: &Obj, today: &str) -> Ordering {
    compare_due(when_obj(a, today).as_ref(), when_obj(b, today).as_ref())
        .then_with(|| compare_due(due(a, "start"), due(b, "start")))
        .then_with(|| by_priority(a, b))
        .then_with(|| cmp_text(text(a, "order"), text(b, "order")))
}

/// `allTags` (before the shell keeps the same array): every tag on the tasks with the number of
/// open tasks carrying it, by name; the first spelling found. `parts`: each list's open and done.
#[must_use]
pub fn all_tags(parts: &[&[&Obj]], collate: Collate<'_>) -> Vec<(String, f64)> {
    merge_tags(parts.iter().map(|p| tag_tally(p)), collate)
}

/// `tallyOf(part)`: each tag on the tasks, by its first spelling among them, with the number of
/// open ones; in the order they're found.
#[must_use]
pub fn tag_tally(part: &[&Obj]) -> Vec<(String, f64)> {
    let mut tally: Vec<(String, f64)> = Vec::new();
    let mut by_key: BTreeMap<String, usize> = BTreeMap::new();
    for t in part {
        let open = !truthy(t.get("completedAt"));
        for tag in strings(t, "tags") {
            let i = *by_key.entry(tag_key(tag)).or_insert_with(|| {
                tally.push((tag.to_owned(), 0.0));
                tally.len() - 1
            });
            if open && let Some(e) = tally.get_mut(i) {
                e.1 += 1.0;
            }
        }
    }
    tally
}

/// The parts' tallies ([`tag_tally`]) as one, by name.
#[must_use]
pub fn merge_tags(
    tallies: impl IntoIterator<Item = Vec<(String, f64)>>,
    collate: Collate<'_>,
) -> Vec<(String, f64)> {
    let mut tags: Vec<(String, f64)> = Vec::new();
    let mut by_key: BTreeMap<String, usize> = BTreeMap::new();
    for (tag, open) in tallies.into_iter().flatten() {
        let key = tag_key(&tag);
        match by_key.get(&key).and_then(|&i| tags.get_mut(i)) {
            Some(had) => had.1 += open,
            None => {
                by_key.insert(key, tags.len());
                tags.push((tag, open));
            }
        }
    }
    tags.sort_by(|a, b| collate(&a.0, &b.0));
    tags
}

/// `taggedWithin`: the task has the tag or one inside it.
#[must_use]
pub fn tagged_within(t: &Obj, tag: &str) -> bool {
    let key = tag_key(tag);
    strings(t, "tags").any(|x| {
        let k = tag_key(x);
        k == key || k.strip_prefix(&key).is_some_and(|r| r.starts_with('/'))
    })
}

/// `withTag`: adds a tag unless the task has it already (in any spelling); `None`: the same.
#[must_use]
pub fn with_tag(tags: &[String], tag: &str) -> Option<Vec<String>> {
    let key = tag_key(tag);
    if tags.iter().any(|t| tag_key(t) == key) {
        return None;
    }
    let mut out = tags.to_vec();
    out.push(tag.to_owned());
    Some(out)
}

/// `inToday`: started, or the deadline is today or past, in a list this user may change.
#[must_use]
pub fn in_today(t: &Obj, today: &str) -> bool {
    !look_only(t)
        && ((set(t, "start").is_some() && le(due_date(t, "start"), today))
            || (set(t, "deadline").is_some() && le(due_date(t, "deadline"), today)))
}

/// `inUpcoming`: not in Today yet, and starts or has a deadline later, in a list this user may
/// change.
#[must_use]
pub fn in_upcoming(t: &Obj, today: &str) -> bool {
    !look_only(t)
        && !in_today(t, today)
        && ((set(t, "start").is_some() && gt(due_date(t, "start"), today))
            || (set(t, "deadline").is_some() && gt(due_date(t, "deadline"), today)))
}

/// What `anytimeTasks` keeps: not put off, started or without a start.
#[must_use]
pub fn in_anytime(t: &Obj, today: &str) -> bool {
    !truthy(t.get("someday")) && (set(t, "start").is_none() || le(due_date(t, "start"), today))
}

/// What `noteTasks` keeps.
#[must_use]
pub fn is_note(t: &Obj) -> bool {
    text(t, "kind") == Some("note")
}

/// `noteTasks`' order: the most recently changed first, ties by ID. (The TS's comparator has
/// no 0: two tasks with the same ID are equal here, as a Rust sort needs a total order; a task
/// without `touched` goes last.)
#[must_use]
pub fn by_touched(a: &Obj, b: &Obj) -> Ordering {
    cmp_text(text(b, "touched"), text(a, "touched"))
        .then_with(|| cmp_text(text(a, "id"), text(b, "id")))
}

/// `inSomeday`: put off, without a start date that's come.
#[must_use]
pub fn in_someday(t: &Obj, today: &str) -> bool {
    truthy(t.get("someday")) && !(set(t, "start").is_some() && le(due_date(t, "start"), today))
}

/// What `assignedTasks` keeps (before whether they're a member).
#[must_use]
pub fn assigned_to(t: &Obj, user: &str) -> bool {
    text(t, "assignee") == Some(user)
}

/// What `todayDone` keeps: Today's, completed today. `day_of`: `localDate(new Date(iso))`.
#[must_use]
pub fn done_today(t: &Obj, today: &str, day_of: &dyn Fn(&str) -> String) -> bool {
    in_today(t, today)
        && set(t, "completedAt").is_some()
        && text(t, "completedAt").is_some_and(|c| day_of(c) == today)
}

/// `completedAt ?? ''`
fn completed(t: &Obj) -> &str {
    text(t, "completedAt").unwrap_or_default()
}

/// `newestDone`: completed tasks, newest first.
#[must_use]
pub fn newest_done(a: &Obj, b: &Obj) -> Ordering {
    cmp_utf16(completed(b), completed(a))
}

/// `completedGroups`: completed tasks (or the won't-do ones) newest first, grouped by the day
/// they were completed: `(day, indexes)`. `done`: every list's, in order.
#[must_use]
pub fn completed_groups(
    done: &[&Obj],
    cancelled: bool,
    day_of: &dyn Fn(&str) -> String,
) -> Vec<(String, Vec<usize>)> {
    let mut picked: Vec<usize> = (0..done.len())
        .filter(|&i| {
            done.get(i)
                .is_some_and(|t| truthy(t.get("cancelled")) == cancelled)
        })
        .collect();
    picked.sort_by(|&a, &b| match (done.get(a), done.get(b)) {
        (Some(a), Some(b)) => newest_done(a, b),
        _ => Ordering::Equal,
    });
    let mut groups: Vec<(String, Vec<usize>)> = Vec::new();
    for i in picked {
        let day = day_of(
            done.get(i)
                .and_then(|t| text(t, "completedAt"))
                .unwrap_or("null"),
        );
        match groups.iter_mut().find(|g| g.0 == day) {
            Some(g) => g.1.push(i),
            None => groups.push((day, vec![i])),
        }
    }
    groups
}

/// `touched` of a task (`undefined` never less or greater).
fn touched(t: &Obj) -> Option<&str> {
    text(t, "touched")
}

/// `pickRecent`: puts `tasks` into `top` (the most recently changed first, at most `limit`),
/// after those of the same time.
fn pick_recent<'a, T: Copy>(top: &mut Vec<T>, tasks: &[T], limit: f64, of: &dyn Fn(T) -> &'a Obj) {
    for &t in tasks {
        #[expect(clippy::cast_precision_loss, reason = "a count of tasks")]
        let full = top.len() as f64 >= limit;
        if full
            && top
                .last()
                .is_some_and(|&l| cmp(touched(of(t)), touched(of(l))) != Ordering::Greater)
        {
            continue;
        }
        let mut i = top.len();
        while i > 0
            && top
                .get(i - 1)
                .is_some_and(|&p| cmp(touched(of(t)), touched(of(p))) == Ordering::Greater)
        {
            i -= 1;
        }
        top.insert(i, t);
        #[expect(clippy::cast_precision_loss, reason = "a count of tasks")]
        if top.len() as f64 > limit {
            top.pop();
        }
    }
}

/// `recentTasks`: tasks of every list part (each list's open, then done), most recently changed
/// first, at most `limit`: `(part, index)`.
#[must_use]
pub fn recent_tasks(parts: &[&[&Obj]], limit: f64) -> Vec<(usize, usize)> {
    let mut top: Vec<(usize, usize)> = Vec::new();
    if limit <= 0.0 || limit.is_nan() {
        return top;
    }
    let of = |(p, i): (usize, usize)| -> &Obj {
        parts
            .get(p)
            .and_then(|part| part.get(i))
            .copied()
            .unwrap_or_else(|| empty())
    };
    for (p, part) in parts.iter().enumerate() {
        let all: Vec<(usize, usize)> = (0..part.len()).map(|i| (p, i)).collect();
        // `recentOf(part, limit)`: the part's own first `limit`.
        #[expect(clippy::cast_precision_loss, reason = "a count of tasks")]
        let own = if part.len() as f64 <= limit {
            all
        } else {
            let mut own = Vec::new();
            pick_recent(&mut own, &all, limit, &of);
            own
        };
        pick_recent(&mut top, &own, limit, &of);
    }
    top
}

fn empty() -> &'static Obj {
    static EMPTY: std::sync::LazyLock<Obj> = std::sync::LazyLock::new(Map::new);
    &EMPTY
}

/// `searchLists`: the names that have every word of the query (indexes).
#[must_use]
pub fn search_lists(names: &[&str], query: &str) -> Vec<usize> {
    let words = query_words(query);
    if words.is_empty() {
        return Vec::new();
    }
    (0..names.len())
        .filter(|&i| names.get(i).is_some_and(|n| has_all(n, &words)))
        .collect()
}

/// `searchTags`: the tags whose name has what's typed (with or without its #); `None`: all of
/// them (the same array).
#[must_use]
pub fn search_tags(tags: &[&str], query: &str) -> Option<Vec<usize>> {
    let words = query_words(&query.replace('#', " "));
    if words.is_empty() {
        return None;
    }
    Some(
        (0..tags.len())
            .filter(|&i| tags.get(i).is_some_and(|t| has_all(t, &words)))
            .collect(),
    )
}

/// JS `String(v)` of what `join` puts in (`null`/`undefined`: empty).
fn joinable(v: Option<&Value>) -> String {
    match v {
        None | Some(Value::Null) => String::new(),
        Some(Value::String(s)) => s.clone(),
        Some(other) => crate::js::stringify(other),
    }
}

/// `searchFields`: what search looks in, best first: title, tags, description (with checklist
/// and files), comments.
#[must_use]
pub fn search_fields(t: &Obj) -> [String; 4] {
    let tags = t
        .get("tags")
        .and_then(Value::as_array)
        .into_iter()
        .flatten()
        .map(|x| format!("#{}", joinable(Some(x))))
        .collect::<Vec<_>>()
        .join(" ");
    let mut body = vec![joinable(t.get("body"))];
    body.extend(objects(t, "checklist").map(|i| joinable(i.get("text"))));
    for x in std::iter::once(t).chain(objects(t, "comments")) {
        for a in objects(x, "attachments") {
            body.push(joinable(a.get("name")));
            if truthy(a.get("text")) {
                body.push(joinable(a.get("text")));
            }
        }
    }
    let comments = objects(t, "comments")
        .map(|c| joinable(c.get("body")))
        .collect::<Vec<_>>()
        .join("\n");
    [joinable(t.get("title")), tags, body.join("\n"), comments]
}

/// `SearchText`: a task's search fields folded, joined, with where the first three end.
#[derive(Debug)]
pub struct SearchText {
    folded: Folded,
    ends: [usize; 3],
    umlaut_ends: Option<[usize; 3]>,
}

/// `joined`: the parts joined by newlines, and where the first three end (after their newline).
fn joined(parts: &[&[u16]]) -> (Vec<u16>, [usize; 3]) {
    let mut ends = [0; 3];
    let mut at = 0;
    for (e, p) in ends.iter_mut().zip(parts) {
        at += p.len() + 1;
        *e = at;
    }
    (parts.join(&u16::from(b'\n')), ends)
}

/// `searchText`: what search reads of a task, folded (the shell keeps it per task object, as the
/// TS's `WeakMap` does).
#[must_use]
pub fn search_text(t: &Obj) -> SearchText {
    let fields: Vec<Folded> = search_fields(t).iter().map(|f| folded(f)).collect();
    let plain: Vec<&[u16]> = fields.iter().map(|f| f.plain.as_slice()).collect();
    let (plain, ends) = joined(&plain);
    let umlauts = fields.iter().any(|f| f.umlauts.is_some()).then(|| {
        let parts: Vec<&[u16]> = fields
            .iter()
            .map(|f| f.umlauts.as_deref().unwrap_or(&f.plain))
            .collect();
        joined(&parts)
    });
    SearchText {
        folded: Folded {
            plain,
            umlauts: umlauts.as_ref().map(|u| u.0.clone()),
        },
        ends,
        umlaut_ends: umlauts.map(|u| u.1),
    }
}

/// `countMatches`: about how many places outside its title the words are in a task, at most `cap`.
#[must_use]
pub fn count_matches(t: &Obj, words: &[Word], cap: f64) -> f64 {
    count_text_matches(&search_text(t), words, cap)
}

/// [`count_matches`] of a task's [`SearchText`].
#[must_use]
pub fn count_text_matches(s: &SearchText, words: &[Word], cap: f64) -> f64 {
    #[expect(clippy::cast_precision_loss, reason = "a place in a text")]
    count_hits(
        &s.folded,
        words,
        cap,
        s.ends[0] as f64,
        s.umlaut_ends.map_or(0.0, |e| e[0] as f64),
    )
}

/// `points`: a hit's worth: a word start 4, then 3 in the title down to 0 in a comment.
fn points(text: &[u16], ends: &[usize; 3], at: usize) -> u32 {
    let field = ends.iter().position(|&e| at < e).unwrap_or(3);
    let field = u32::try_from(field).unwrap_or(3);
    (if starts_word(text, at) { 4 } else { 0 }) + 3 - field
}

fn score(s: &SearchText, words: &[Word]) -> u32 {
    let mut total = 0;
    for w in words {
        let mut best = 0;
        let plain = &s.folded.plain;
        let word = units(&w.plain);
        let mut n = 0;
        let mut at = find(plain, &word, w.start, 0);
        while let Some(i) = at.filter(|_| n < 4 && best < 7) {
            best = best.max(points(plain, &s.ends, i));
            at = find(plain, &word, w.start, i + 1);
            n += 1;
        }
        if best < 7 && (s.folded.umlauts.is_some() || w.umlauts != w.plain || w.typo) {
            for h in hits(&s.folded, w, 16.0) {
                let p = match (&s.folded.umlauts, &s.umlaut_ends, h.in_umlauts) {
                    (Some(u), Some(e), true) => points(u, e, h.at),
                    _ => points(plain, &s.ends, h.at),
                };
                best = best.max(p);
                if best == 7 {
                    break;
                }
            }
        }
        total += best;
    }
    total
}

/// `searchTasks`: the tasks that have every word of the query (one typo per long word when none
/// does without), open first, best first, then the recently changed, then as given: indexes, and
/// the words as used.
#[must_use]
pub fn search_tasks(tasks: &[&Obj], query: &str) -> (Vec<usize>, Vec<Word>) {
    let texts: Vec<SearchText> = tasks.iter().map(|t| search_text(t)).collect();
    let refs: Vec<&SearchText> = texts.iter().collect();
    search_tasks_in(tasks, &refs, query)
}

/// [`search_tasks`] with each task's [`search_text`] given (`texts[i]` is `tasks[i]`'s), as a
/// shell that keeps them per task passes them.
#[must_use]
pub fn search_tasks_in(
    tasks: &[&Obj],
    refs: &[&SearchText],
    query: &str,
) -> (Vec<usize>, Vec<Word>) {
    let (found, words) = match_texts(refs, query);
    let field = |i: usize, k: &str| tasks.get(i).and_then(|t| t.get(k)).cloned();
    let ranked = rank(
        &found,
        refs,
        &words,
        &|i| truthy(field(i, "completedAt").as_ref()),
        &|i| {
            recent_of(
                field(i, "completedAt").as_ref(),
                field(i, "touched").as_ref(),
            )
        },
    );
    (ranked, words)
}

/// `t.completedAt ?? t.touched ?? ''`, as a string.
#[must_use]
pub fn recent_of(completed_at: Option<&Value>, touched: Option<&Value>) -> String {
    [completed_at, touched]
        .into_iter()
        .flatten()
        .find(|v| !v.is_null())
        .map(|v| joinable(Some(v)))
        .unwrap_or_default()
}

/// The first part of `searchTasks`: which texts have every word of the query (with a typo per
/// long word when none does without), in the order given, and the words as used.
#[must_use]
pub fn match_texts(texts: &[&SearchText], query: &str) -> (Vec<usize>, Vec<Word>) {
    let mut words = query_words(query);
    if words.is_empty() {
        return (Vec::new(), words);
    }
    let matching = |ws: &[Word]| -> Vec<usize> {
        (0..texts.len())
            .filter(|&i| {
                texts
                    .get(i)
                    .is_some_and(|s| ws.iter().all(|w| crate::matching::has(&s.folded, w)))
            })
            .collect()
    };
    let mut found = matching(&words);
    if found.is_empty() && typo_worthy(&words) {
        words = with_typos(&words);
        found = matching(&words);
    }
    (found, words)
}

/// Whether [`match_texts`] could find `text` for `query`, whatever the other texts are: it has
/// every word, or every word with a typo when the words are worth one. A text it can't find
/// before or after a change leaves the found ones (and whether typos were tried) as they were.
#[must_use]
pub fn may_match(text: &SearchText, query: &str) -> bool {
    let words = query_words(query);
    if words.is_empty() {
        return false;
    }
    let has = |ws: &[Word]| ws.iter().all(|w| crate::matching::has(&text.folded, w));
    has(&words) || (typo_worthy(&words) && has(&with_typos(&words)))
}

/// The rest of `searchTasks`: the found tasks (indexes into `texts`) done after open, best first
/// (`score`), then the recently changed (`recent`), then as found.
#[must_use]
pub fn rank(
    found: &[usize],
    texts: &[&SearchText],
    words: &[Word],
    done: &dyn Fn(usize) -> bool,
    recent: &dyn Fn(usize) -> String,
) -> Vec<usize> {
    let mut keyed: Vec<(usize, i64, String)> = found
        .iter()
        .filter_map(|&i| {
            let s = texts.get(i)?;
            let key = (if done(i) { 1000 } else { 0 }) - i64::from(score(s, words));
            Some((i, key, recent(i)))
        })
        .collect();
    keyed.sort_by(|a, b| {
        a.1.cmp(&b.1)
            .then_with(|| cmp_utf16(&b.2, &a.2))
            .then_with(|| a.0.cmp(&b.0))
    });
    keyed.into_iter().map(|k| k.0).collect()
}

/// `reorder`: new order keys `(id, order)` after moving task `id` to position `to` among `tasks`
/// (`(id, order)`, in display order).
///
/// # Errors
/// An order key `fractional-indexing` can't work with.
pub fn reorder(
    tasks: &[(&str, &str)],
    id: &str,
    to: f64,
) -> Result<Vec<(String, String)>, OrderError> {
    let from = tasks.iter().position(|t| t.0 == id);
    #[expect(
        clippy::cast_precision_loss,
        clippy::float_cmp,
        reason = "JS's `from === to`"
    )]
    if from.map_or(-1.0, |f| f as f64) == to {
        return Ok(Vec::new());
    }
    let rest: Vec<&(&str, &str)> = tasks.iter().filter(|t| t.0 != id).collect();
    // `rest[i]?.order ?? null`: only a whole index in range
    let order_at = |i: f64| -> Option<&str> {
        if i.fract() != 0.0 || i < 0.0 {
            return None;
        }
        #[expect(
            clippy::cast_possible_truncation,
            clippy::cast_sign_loss,
            reason = "checked"
        )]
        let i = i as usize;
        rest.get(i).map(|t| t.1)
    };
    let before = order_at(to - 1.0);
    let after = order_at(to);
    match (before, after) {
        (Some(b), Some(a)) if cmp_utf16(b, a) != Ordering::Less => {}
        _ => return Ok(vec![(id.to_owned(), order_between(before, after)?)]),
    }
    let mut ids: Vec<&str> = rest.iter().map(|t| t.0).collect();
    // `ids.splice(to, 0, id)`
    #[expect(clippy::cast_precision_loss, reason = "a count")]
    let len = ids.len() as f64;
    let at = if to < 0.0 {
        (len + to.trunc()).max(0.0)
    } else {
        to.trunc().min(len)
    };
    #[expect(
        clippy::cast_possible_truncation,
        clippy::cast_sign_loss,
        reason = "in 0..=len"
    )]
    ids.insert(at as usize, id);
    let keys = orders_between(None, None, ids.len())?;
    Ok(ids
        .into_iter()
        .zip(keys)
        .map(|(id, k)| (id.to_owned(), k))
        .collect())
}

/// `pinnedTasks`: the pinned tasks in the order they were pinned (indexes).
#[must_use]
pub fn pinned_tasks(tasks: &[&Obj]) -> Vec<usize> {
    let mut out: Vec<usize> = (0..tasks.len())
        .filter(|&i| tasks.get(i).is_some_and(|t| truthy(t.get("pinnedAt"))))
        .collect();
    out.sort_by(|&a, &b| match (tasks.get(a), tasks.get(b)) {
        (Some(a), Some(b)) => cmp_text(text(a, "pinnedAt"), text(b, "pinnedAt"))
            .then_with(|| cmp_text(text(a, "id"), text(b, "id"))),
        _ => Ordering::Equal,
    });
    out
}

/// `ListRow`: a row of a list as the app shows it.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ListRow {
    /// The section's ID; `None` for the pinned tasks and those without one
    pub section: Option<String>,
    /// Pinned
    pub pinned: bool,
    /// 0 for a top-level task
    pub depth: u32,
    /// The task (index)
    pub task: usize,
    /// Shown in its own section away from its parent: the parent's ID
    pub apart: Option<String>,
}

/// `listRows`: a list's tasks in the app's default layout: pinned first, then those without a
/// section, then each section's; subtasks after their parent.
#[must_use]
pub fn list_rows(sections: &[&str], tasks: &[&Obj]) -> Vec<ListRow> {
    let known = known(sections);
    let mut by_id: BTreeMap<&str, usize> = BTreeMap::new();
    for (i, t) in tasks.iter().enumerate() {
        if let Some(id) = text(t, "id") {
            by_id.insert(id, i);
        }
    }
    let task = |i: usize| tasks.get(i).copied().unwrap_or_else(|| empty());
    let parent_of = |i: usize| -> Option<&str> {
        set(task(i), "parent")
            .and_then(Value::as_str)
            .filter(|p| by_id.contains_key(p))
    };
    let apart = |i: usize| {
        parent_of(i).is_some_and(|p| is_apart(task(i), by_id.get(p).map(|&j| task(j)), &known))
    };
    let by_order = |a: &usize, b: &usize| {
        let (ta, tb) = (task(*a), task(*b));
        let done = |t: &Obj| i32::from(truthy(t.get("completedAt")));
        done(ta)
            .cmp(&done(tb))
            .then_with(|| cmp_text(text(ta, "order"), text(tb, "order")))
            .then_with(|| cmp_text(text(ta, "id"), text(tb, "id")))
    };
    let top: Vec<usize> = (0..tasks.len())
        .filter(|&i| parent_of(i).is_none() || apart(i))
        .collect();
    let mut out = Vec::new();
    // Each task's subtasks shown under it, in the tasks' order (one walk, not one per row).
    let mut kids_of: BTreeMap<&str, Vec<usize>> = BTreeMap::new();
    for x in 0..tasks.len() {
        if let Some(p) = parent_of(x)
            && !apart(x)
        {
            kids_of.entry(p).or_default().push(x);
        }
    }
    struct Ctx<'a> {
        tasks: &'a [&'a Obj],
        kids_of: &'a BTreeMap<&'a str, Vec<usize>>,
        apart: &'a dyn Fn(usize) -> bool,
        by_order: &'a dyn Fn(&usize, &usize) -> Ordering,
    }
    fn emit(
        cx: &Ctx<'_>,
        out: &mut Vec<ListRow>,
        i: usize,
        section: Option<&str>,
        pinned: bool,
        depth: u32,
    ) {
        let t = cx.tasks.get(i).copied();
        out.push(ListRow {
            section: section.map(str::to_owned),
            pinned,
            depth,
            task: i,
            apart: (depth == 0 && (cx.apart)(i)).then(|| {
                t.and_then(|t| text(t, "parent"))
                    .unwrap_or_default()
                    .to_owned()
            }),
        });
        let mut kids: Vec<usize> = t
            .and_then(|t| text(t, "id"))
            .and_then(|id| cx.kids_of.get(id))
            .cloned()
            .unwrap_or_default();
        kids.sort_by(cx.by_order);
        for k in kids {
            emit(cx, out, k, section, pinned, depth + 1);
        }
    }
    let cx = Ctx {
        tasks,
        kids_of: &kids_of,
        apart: &apart,
        by_order: &by_order,
    };
    let top_tasks: Vec<&Obj> = top.iter().map(|&i| task(i)).collect();
    for p in pinned_tasks(&top_tasks) {
        if let Some(&i) = top.get(p) {
            emit(&cx, &mut out, i, None, true, 0);
        }
    }
    let unpinned: Vec<usize> = top
        .iter()
        .copied()
        .filter(|&i| !truthy(task(i).get("pinnedAt")))
        .collect();
    for section in std::iter::once(None).chain(sections.iter().map(|s| Some(*s))) {
        let mut these: Vec<usize> = unpinned
            .iter()
            .copied()
            .filter(|&i| section_key(task(i), &known) == section)
            .collect();
        these.sort_by(&by_order);
        for i in these {
            emit(&cx, &mut out, i, section, false, 0);
        }
    }
    out
}
