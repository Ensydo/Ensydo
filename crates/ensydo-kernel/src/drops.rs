//! What letting go of dragged tasks changes: the apps show it at once and write it
//! (`updateItems`), the web from its view, the core from the tasks as stored.

use std::collections::{BTreeMap, BTreeSet};

use serde_json::{Value, json};

use crate::dates::add_days;
use crate::js::truthy;
use crate::merge::Obj;
use crate::order::OrderError;
use crate::repo::{iso_string, parse_date};
use crate::sync::engine::EngineError;
use crate::tags::tag_key;
use crate::tasks::{reorder, when_obj};

/// A top-level task of the part of a list's page something is dropped in, as shown.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Row {
    /// Its ID.
    pub id: String,
    /// Its place in manual order.
    pub order: String,
    /// When it was pinned.
    pub pinned_at: Option<String>,
}

/// A part of a list's page that takes tasks.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Part {
    /// The pinned ones.
    Pinned,
    /// A section, or the tasks without one.
    Section(Option<String>),
}

/// Tasks let go in a part of their list's page.
#[derive(Debug, Clone)]
pub struct Dropped<'a> {
    /// The dragged ones, in the order they were shown in.
    pub tasks: &'a [(String, Obj)],
    /// The part's tasks in the order shown from before the drag (dragged ones of it included).
    pub rows: &'a [Row],
    /// The index they go to among the rows that aren't dragged.
    pub to: usize,
    /// The part.
    pub part: Part,
    /// The list is in manual order: they take their place in it (sorted, the sorting places them).
    pub manual: bool,
    /// A subtask dragged out of its parent: a task of its own.
    pub out: bool,
    /// The time (ms).
    pub now: f64,
}

/// The fields a drop changes, by task: those of the dragged ones, and the order of others when
/// two had the same and the part had to be numbered anew.
///
/// One in its part already keeps its section as stored (also one that isn't there any more); in
/// Pinned, or in order, one that's let go where it was changes nothing. A completed one is opened
/// again and stays pinned if it was.
///
/// # Errors
/// An order key or a time that can't be worked with.
pub fn drop_tasks(drop: &Dropped<'_>) -> Result<Vec<(String, Obj)>, EngineError> {
    let mut out: BTreeMap<String, Obj> = BTreeMap::new();
    let mut put = |id: &str, key: &str, value: Value| {
        out.entry(id.to_owned())
            .or_default()
            .insert(key.to_owned(), value);
    };
    if drop.out {
        for (id, _) in drop.tasks {
            put(id, "parent", Value::Null);
        }
    }
    let section = match &drop.part {
        Part::Pinned => {
            for (id, at) in pinned_places(drop)? {
                put(&id, "pinnedAt", at.into());
            }
            return Ok(out.into_iter().collect());
        }
        Part::Section(section) => section.as_deref(),
    };
    // A completed one takes its place even sorted: it has it in manual order.
    let done = |t: &Obj| truthy(t.get("completedAt"));
    if drop.manual || matches!(drop.tasks, [(_, t)] if done(t)) {
        for (id, order) in places(drop)? {
            put(&id, "order", order.into());
        }
    }
    for (id, task) in drop.tasks {
        let here = drop.rows.iter().any(|r| r.id == *id);
        if !here && task.get("section").and_then(Value::as_str) != section {
            put(id, "section", section.into());
        }
        // One that's opened again stays pinned: it wasn't dragged out of Pinned.
        let left = if done(task) {
            "completedAt"
        } else {
            "pinnedAt"
        };
        if truthy(task.get(left)) {
            put(id, left, Value::Null);
        }
    }
    Ok(out.into_iter().collect())
}

/// The order keys that put the dragged ones one after the other at their place, one at a time as
/// [`reorder`] does: theirs, and those of others it had to number anew.
fn places(drop: &Dropped<'_>) -> Result<BTreeMap<String, String>, EngineError> {
    let dragged: BTreeSet<&str> = drop.tasks.iter().map(|(id, _)| id.as_str()).collect();
    // Several: out of the row first, so each is placed between the ones beside it then.
    let several = drop.tasks.len() > 1;
    let mut row: Vec<(String, String)> = drop
        .rows
        .iter()
        .filter(|r| !several || !dragged.contains(r.id.as_str()))
        .map(|r| (r.id.clone(), r.order.clone()))
        .collect();
    let mut out = BTreeMap::new();
    for (to, (id, _)) in (drop.to..).zip(drop.tasks) {
        let pairs: Vec<(&str, &str)> = row.iter().map(|(t, o)| (t.as_str(), o.as_str())).collect();
        #[expect(clippy::cast_precision_loss, reason = "an index")]
        let changed =
            reorder(&pairs, id, to as f64).map_err(|OrderError(e)| EngineError::Other(e))?;
        for (t, order) in changed {
            match row.iter_mut().find(|(r, _)| *r == t) {
                Some((_, o)) => o.clone_from(&order),
                None => row.insert(row.len().min(to), (t.clone(), order.clone())),
            }
            out.insert(t, order);
        }
    }
    Ok(out)
}

/// When each of the dragged ones was pinned, so they sort one after the other at their place: the
/// pinned ones are in the order they were pinned.
fn pinned_places(drop: &Dropped<'_>) -> Result<Vec<(String, String)>, EngineError> {
    if let [(id, _)] = drop.tasks
        && drop.rows.iter().position(|r| r.id == *id) == Some(drop.to)
    {
        return Ok(Vec::new());
    }
    let mut rest = drop
        .rows
        .iter()
        .filter(|r| !drop.tasks.iter().any(|(id, _)| *id == r.id));
    let time = |r: Option<&Row>| {
        r.and_then(|r| r.pinned_at.as_deref())
            .map(parse_date)
            .filter(|ms| ms.is_finite())
    };
    let before = match drop.to.checked_sub(1) {
        Some(i) => time(rest.nth(i)),
        None => None,
    };
    let after = time(rest.next());
    let first = pinned_between(before, after, drop.now);
    #[expect(clippy::cast_precision_loss, reason = "a count")]
    let len = drop.tasks.len() as f64;
    let step = after.map_or(1.0, |a| ((a - first) / len).max(1.0));
    let mut at = first;
    let mut out = Vec::new();
    for (id, _) in drop.tasks {
        out.push((id.clone(), iso_string(at.round())?));
        at += step;
    }
    Ok(out)
}

/// When a task dropped between two pinned ones (when those were, none: none on that side) was
/// pinned, so it sorts there. Last or alone: now, unless that's before the one above it.
fn pinned_between(before: Option<f64>, after: Option<f64>, now: f64) -> f64 {
    match (before, after) {
        (None, None) => now,
        (Some(b), None) => now.max(b + 1.0),
        (None, Some(a)) => a - 1000.0,
        (Some(b), Some(a)) => b + (a - b) / 2.0,
    }
}

/// What puts `task` on `date` (none: no date), keeping its time. One with only a deadline: that's
/// its date; a deadline before the new start moves along.
#[must_use]
pub fn day_changes(task: &Obj, date: Option<&str>) -> Obj {
    let due = |k: &str| task.get(k).and_then(Value::as_object);
    let on = |d: &Obj, date: &str| {
        let mut d = d.clone();
        d.insert("date".into(), date.into());
        Value::Object(d)
    };
    let date_of = |d: &Obj| d.get("date").and_then(Value::as_str).map(str::to_owned);
    let mut c = Obj::new();
    let (start, deadline) = (due("start"), due("deadline"));
    let Some(date) = date else {
        if start.is_some() || deadline.is_some() {
            for k in ["start", "deadline", "snoozedUntil"] {
                c.insert(k.into(), Value::Null);
            }
        }
        return c;
    };
    if let (None, Some(d)) = (start, deadline) {
        if date_of(d).as_deref() != Some(date) {
            c.insert("deadline".into(), on(d, date));
        }
        return c;
    }
    if start.and_then(date_of).as_deref() != Some(date) {
        let start = match start {
            Some(s) => on(s, date),
            None => json!({ "time": null, "date": date }),
        };
        c.insert("start".into(), start);
        c.insert("snoozedUntil".into(), Value::Null);
    }
    if let Some(d) = deadline
        && date_of(d).is_some_and(|x| x.as_str() < date)
    {
        c.insert("deadline".into(), on(d, date));
    }
    c
}

/// The group of a grouped view a task is dropped into.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Group {
    /// This Evening.
    Evening,
    /// A day; none: the tasks without a date.
    Day(Option<String>),
    /// After the next seven days.
    Later,
    /// A priority, 0 to 3.
    Priority(u64),
    /// A tag as spelled in the heading; none: the tasks without one.
    Tag(Option<String>),
    /// One that says nothing about the task (its list's: that's a move).
    Other,
}

/// The fields dropping `task` into group `into` changes, and the day it's put on (`Some(None)`: no
/// date). `from_evening`, `from_overdue`: it was dragged out of This Evening or Overdue.
///
/// A note takes no date and no evening.
#[must_use]
pub fn group_changes(
    task: &Obj,
    into: &Group,
    (from_evening, from_overdue): (bool, bool),
    today: &str,
) -> (Obj, Option<Option<String>>) {
    let note = task.get("kind").and_then(Value::as_str) == Some("note");
    let mut c = Obj::new();
    let mut day = None;
    if *into == Group::Evening {
        if !note {
            c.insert("evening".into(), true.into());
            let start = task.get("start").and_then(|s| s.get("date"));
            if start.and_then(Value::as_str) != Some(today) {
                day = Some(Some(today.to_owned()));
            }
        }
    } else {
        if from_evening {
            c.insert("evening".into(), false.into());
        }
        day = match into {
            Group::Day(date) => Some(date.clone()),
            Group::Later => {
                let on = when_obj(task, today);
                let on = on.as_ref().and_then(|d| d.get("date")?.as_str());
                let there = on.is_some_and(|d| d > add_days(today, 6.0).as_str());
                (!there).then(|| Some(add_days(today, 7.0)))
            }
            // Out of Overdue it's today's now, or it would go straight back.
            _ => from_overdue.then(|| Some(today.to_owned())),
        }
        .filter(|_| !note);
    }
    if let Some(date) = &day {
        c.extend(day_changes(task, date.as_deref()));
    }
    match into {
        Group::Priority(p) => {
            c.insert("priority".into(), (*p).into());
        }
        // The tag it's grouped by (its first) is swapped for this one, or taken off.
        Group::Tag(want) => {
            let tags: Vec<&str> = task
                .get("tags")
                .and_then(Value::as_array)
                .into_iter()
                .flatten()
                .filter_map(Value::as_str)
                .collect();
            let rest = tags.iter().skip(1).copied();
            match want {
                Some(want) => {
                    let key = tag_key(want);
                    let own = tags.iter().find(|t| tag_key(t) == key);
                    let mut next = vec![own.copied().unwrap_or(want)];
                    next.extend(rest.filter(|t| tag_key(t) != key));
                    c.insert("tags".into(), next.into());
                }
                None if tags.is_empty() => {}
                None => {
                    c.insert("tags".into(), rest.collect::<Vec<_>>().into());
                }
            }
        }
        Group::Evening | Group::Day(_) | Group::Later | Group::Other => {}
    }
    (c, day)
}

/// What a sorted view is sorted by, when a task put at a new place there takes its neighbour's.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Adopt {
    /// The date.
    Due,
    /// The priority.
    Priority,
}

/// The value of its new `neighbour` that `task` takes, moved within its group of a view sorted by
/// `by`: a date (never one that's passed: today then; `Some(None)`: no date) or a priority. None
/// when it has it, or is a note.
#[must_use]
pub fn adopt_changes(
    task: &Obj,
    neighbour: &Obj,
    by: Adopt,
    today: &str,
) -> Option<(Obj, Option<Option<String>>)> {
    if task.get("kind").and_then(Value::as_str) == Some("note") {
        return None;
    }
    match by {
        Adopt::Due => {
            let date_of = |t: &Obj| {
                let d = when_obj(t, today)?;
                d.get("date").and_then(Value::as_str).map(str::to_owned)
            };
            let date = date_of(neighbour).map(|d| d.max(today.to_owned()));
            (date != date_of(task))
                .then(|| (day_changes(task, date.as_deref()), Some(date.clone())))
        }
        Adopt::Priority => {
            let of = |t: &Obj| t.get("priority").and_then(Value::as_u64).unwrap_or(0);
            let priority = of(neighbour);
            (priority != of(task)).then(|| {
                let mut c = Obj::new();
                c.insert("priority".into(), priority.into());
                (c, None)
            })
        }
    }
}
