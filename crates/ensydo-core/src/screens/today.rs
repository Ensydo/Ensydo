//! Today (`apps/web` `model.svelte.ts` `dueToday` and `smartGroups`, `arrange.ts` `arrangeToday`
//! with the default config: grouped by list, sorted by date).

use std::cmp::Ordering;
use std::collections::BTreeMap;

use ensydo_kernel::dates::compare_due;
use ensydo_kernel::evening::is_evening;
use ensydo_kernel::js::{cmp_num, cmp_utf16, truthy};
use ensydo_kernel::tasks::{
    Obj, When, done_today, in_today, newest_done, overdue_since, overdue_task, pinned_tasks,
    when_of,
};
use ensydo_kernel::view::ViewData;
use ensydo_kernel::zone::Zone as _;
use serde::{Deserialize, Serialize};
use serde_json::{Map, Value, json};

use super::Cx;
use super::browse::ListIcon;
use super::list::text;
use super::routines::{self, RoutineRow};
use super::row::{TaskRow, list_name, task_row_on};
use crate::features::batch::TodayDrop;

/// Today's tasks of one list.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ListGroup {
    /// The list's id.
    pub list_id: String,
    /// Its name.
    pub name: String,
    /// Its icon, for its heading (the web's TaskGroups: the list's icon in its colour).
    pub icon: ListIcon,
    /// Its colour as stored, `None` for none: the heading's tone (the web's `colorHeading`).
    pub color: Option<String>,
    /// It's the Inbox (its heading in the Inbox's colour when it has none of its own).
    pub inbox: bool,
    /// Its tasks.
    pub rows: Vec<TaskRow>,
    /// What a task let go on it gets (batch `dropToday`).
    pub drop: TodayDrop,
}

/// A group of Today without tasks, shown while a task is dragged so it can be dropped there
/// (`groupSlots` with This Evening, `withEmptyGroups`): a shown list's, or This Evening.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct EmptyGroup {
    /// The list's heading (without rows); `None`: This Evening.
    pub list: Option<ListGroup>,
    /// What a task let go on it gets (batch `dropToday`).
    pub drop: TodayDrop,
    /// It goes before the part at `before`, the parts being those Today shows (Pinned, Overdue,
    /// the lists', This Evening, each when it has tasks): after the last one when that's how
    /// many there are.
    pub before: u32,
}

/// What Today shows.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Today {
    /// The date, `YYYY-MM-DD`.
    pub today: String,
    /// When the day changes (ms): send a `tick` then.
    pub next_day_at: Option<i64>,
    /// Pinned tasks, by when they were pinned.
    pub pinned: Vec<TaskRow>,
    /// Overdue tasks, longest overdue first.
    pub overdue: Vec<TaskRow>,
    /// The day's tasks by list, in the lists' order.
    pub groups: Vec<ListGroup>,
    /// This evening's.
    pub evening: Vec<TaskRow>,
    /// Completed today, newest first.
    pub done: Vec<TaskRow>,
    /// The routines due today, those still to do first ([`routines::today_routines`]).
    pub routines: Vec<RoutineRow>,
    /// The external calendars' events of the day (those with `inToday`).
    #[serde(default)]
    pub events: super::calendars::TodayEvents,
    /// The groups a drag shows besides the others: every shown list without tasks today, and
    /// This Evening when it has none, each with where it goes.
    #[serde(default)]
    pub empty: Vec<EmptyGroup>,
}

/// `{ date: today, time: null }`.
fn today_due(today: &str) -> Obj {
    let mut o = Map::new();
    o.insert("date".into(), Value::String(today.to_owned()));
    o.insert("time".into(), Value::Null);
    o
}

/// A task's date field as an object, `None` when null or absent.
fn due<'a>(t: &'a Obj, key: &str) -> Option<&'a Obj> {
    t.get(key).and_then(Value::as_object)
}

/// The date `when` names on `t`.
fn pick<'a>(t: &'a Obj, when: When, today: &'a Obj) -> Option<&'a Obj> {
    match when {
        When::Start => due(t, "start"),
        When::Deadline => due(t, "deadline"),
        When::Today => Some(today),
    }
}

/// The task's priority as a number.
fn priority(t: &Obj) -> f64 {
    t.get("priority").and_then(Value::as_f64).unwrap_or(0.0)
}

/// `b.priority - a.priority` as an ordering: higher first.
fn higher_first(a: &Obj, b: &Obj) -> Ordering {
    cmp_num(priority(b), priority(a))
}

/// `arrange.ts` `sortTasks` `manual` (the tie-break of every sort): by list in the sidebar's
/// order, then the task's order, then its id.
fn manual(view: &ViewData, a: &Obj, b: &Obj) -> Ordering {
    let index = |t: &Obj| {
        let id = t.get("listId").and_then(Value::as_str);
        view.lists
            .iter()
            .position(|l| Some(l.as_str()) == id)
            .unwrap_or(0)
    };
    let text = |t: &Obj, k: &str| {
        t.get(k)
            .and_then(Value::as_str)
            .unwrap_or_default()
            .to_owned()
    };
    index(a)
        .cmp(&index(b))
        .then_with(|| cmp_utf16(&text(a, "order"), &text(b, "order")))
        .then_with(|| cmp_utf16(&text(a, "id"), &text(b, "id")))
}

/// A task's keys for [`sort_by_date`]: worked out once per task, not per comparison.
pub(super) struct DateKeys<'b> {
    when: Option<&'b Obj>,
    priority: f64,
    list: usize,
    order: &'b str,
    id: &'b str,
}

/// [`sort_by_date`]'s comparison, its keys made by [`DateSort::keys`]: Upcoming sorts thousands,
/// and patches its model by it ([`super::upcoming_patch`]).
pub(super) struct DateSort<'v> {
    today: &'v str,
    day: Obj,
    lists: BTreeMap<&'v str, usize>,
}

impl<'v> DateSort<'v> {
    pub(super) fn new(view: &'v ViewData, today: &'v str) -> Self {
        Self {
            today,
            day: today_due(today),
            lists: view
                .lists
                .iter()
                .enumerate()
                .rev()
                .map(|(i, l)| (l.as_str(), i))
                .collect(),
        }
    }

    /// Task `t`'s keys.
    pub(super) fn keys<'b>(&'b self, t: &'b Obj) -> DateKeys<'b> {
        let text = |k: &str| -> &'b str { t.get(k).and_then(Value::as_str).unwrap_or_default() };
        DateKeys {
            when: pick(t, when_of(t, self.today), &self.day),
            priority: priority(t),
            list: t
                .get("listId")
                .and_then(Value::as_str)
                .and_then(|id| self.lists.get(id).copied())
                .unwrap_or(0),
            order: text("order"),
            id: text("id"),
        }
    }

    /// The order of two tasks by their keys.
    pub(super) fn cmp(a: &DateKeys<'_>, b: &DateKeys<'_>) -> Ordering {
        // Tasks without a date go last.
        match (a.when.is_some(), b.when.is_some()) {
            (true, false) => return Ordering::Less,
            (false, true) => return Ordering::Greater,
            _ => {}
        }
        compare_due(a.when, b.when)
            .then_with(|| cmp_num(b.priority, a.priority))
            .then_with(|| a.list.cmp(&b.list))
            .then_with(|| cmp_utf16(a.order, b.order))
            .then_with(|| cmp_utf16(a.id, b.id))
    }
}

/// `arrange.ts` `sortTasks` with sort `due`, ascending: by the date that matters (`whenOf`), the
/// same date putting higher priorities first, then the manual order. (Not `byDue`: it has no
/// start-date step.)
pub(super) fn sort_by_date<'a>(view: &ViewData, tasks: &mut [&'a Obj], today: &str) {
    let sort = DateSort::new(view, today);
    let mut keyed: Vec<(&'a Obj, DateKeys<'_>)> =
        tasks.iter().map(|&t| (t, sort.keys(t))).collect();
    keyed.sort_by(|a, b| DateSort::cmp(&a.1, &b.1));
    for (slot, (t, _)) in tasks.iter_mut().zip(keyed) {
        *slot = t;
    }
}

/// `arrange.ts` `arrangeToday`'s Overdue group for sort `due`, ascending: by priority, then
/// (stable) longest overdue first.
fn sort_overdue(view: &ViewData, tasks: &mut [&Obj]) {
    tasks.sort_by(|a, b| higher_first(a, b).then_with(|| manual(view, a, b)));
    let day = Obj::new();
    tasks.sort_by(|a, b| {
        compare_due(
            pick(a, overdue_since(a), &day),
            pick(b, overdue_since(b), &day),
        )
    });
}

/// `localDate(new Date(iso))` in the user's zone.
fn day_of(cx: &Cx, iso: &str) -> String {
    #[expect(
        clippy::cast_precision_loss,
        reason = "ms since 1970 are far below 2^53"
    )]
    let ms = iso
        .parse::<jiff::Timestamp>()
        .map_or(f64::NAN, |t| t.as_millisecond() as f64);
    cx.tz.local_date(ms)
}

/// The part of Today an open task in it shows in.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) enum Part {
    /// Pinned (before the others).
    Pinned,
    /// Overdue.
    Overdue,
    /// This Evening.
    Evening,
    /// Its list's group.
    Day,
}

/// Which part of Today task `t` shows in on `today`: Pinned, then Overdue, then This Evening,
/// else its list's group (`arrangeToday`).
pub(crate) fn part_of(t: &Obj, today: &str) -> Part {
    if truthy(t.get("pinnedAt")) {
        Part::Pinned
    } else if overdue_task(t, today) {
        Part::Overdue
    } else if is_evening(
        &json!({ "evening": t.get("evening"), "start": t.get("start") }),
        today,
    ) {
        Part::Evening
    } else {
        Part::Day
    }
}

/// Today's model: `tasks.ts` `todayTasks` and `todayDone` (collected from every shown list as
/// `picks.ts` does), arranged as `arrange.ts` `arrangeToday` does with the default config, and
/// the routines due today. `people`: a list's people for turns ([`routines::list_people`]).
#[must_use]
pub fn build(view: &ViewData, cx: &Cx, people: &dyn Fn(&str) -> Option<Vec<String>>) -> Today {
    let mut picks = TodayPicks::default();
    for id in &view.lists {
        let (open, done) = picks_of(view, cx, id);
        picks.open.extend(open);
        picks.done.extend(done);
    }
    build_from(view, cx, people, &picks)
}

/// Some tasks Today shows: open ones in Today and ones done today, by id, in their lists' order.
#[derive(Debug, Default, Clone, PartialEq, Eq)]
pub(super) struct TodayPicks {
    pub open: Vec<String>,
    pub done: Vec<String>,
}

/// List `id`'s tasks Today shows (`todayTasks`, `todayDone`): its open tasks in Today and its
/// tasks done today, by id. They change only with the list's tasks or the day (and the zone).
pub(super) fn picks_of(view: &ViewData, cx: &Cx, id: &str) -> (Vec<String>, Vec<String>) {
    let today = cx.today.as_str();
    let Some(l) = view.all_lists.get(id) else {
        return (Vec::new(), Vec::new());
    };
    let pick = |ids: &[String], keep: &dyn Fn(&Obj) -> bool| -> Vec<String> {
        ids.iter()
            .filter(|id| view.tasks.get(*id).is_some_and(keep))
            .cloned()
            .collect()
    };
    (
        pick(&l.open, &|t| in_today(t, today)),
        pick(&l.done, &|t| done_today(t, today, &|iso| day_of(cx, iso))),
    )
}

/// Whether [`picks_of`] can pick task `t` (as it was or is now): a change to tasks it can't,
/// before and after, leaves a list's picks as they were (the others keep their order).
pub(super) fn concerns(cx: &Cx, t: &Obj) -> bool {
    // (`open` picks by `in_today`, `done` by `done_today`: a list's buckets.)
    let open = !truthy(t.get("completedAt")) && !truthy(t.get("deletedAt"));
    (open && in_today(t, &cx.today)) || (!open && done_today(t, &cx.today, &|iso| day_of(cx, iso)))
}

/// [`build`] of the tasks [`picks_of`] picked from every shown list, in the lists' order.
pub(super) fn build_from(
    view: &ViewData,
    cx: &Cx,
    people: &dyn Fn(&str) -> Option<Vec<String>>,
    picks: &TodayPicks,
) -> Today {
    let today = cx.today.as_str();
    let tasks_of =
        |ids: &[String]| -> Vec<&Obj> { ids.iter().filter_map(|id| view.tasks.get(id)).collect() };
    let open = tasks_of(&picks.open);
    let mut finished = tasks_of(&picks.done);
    // `todayDone`: newest first.
    finished.sort_by(|a, b| newest_done(a, b));

    let pinned_all: Vec<&Obj> = open
        .iter()
        .copied()
        .filter(|t| truthy(t.get("pinnedAt")))
        .collect();
    let mut late: Vec<&Obj> = Vec::new();
    let mut day: Vec<&Obj> = Vec::new();
    let mut evening: Vec<&Obj> = Vec::new();
    for t in open.iter().copied() {
        match part_of(t, today) {
            Part::Pinned => {}
            Part::Overdue => late.push(t),
            Part::Evening => evening.push(t),
            Part::Day => day.push(t),
        }
    }

    let pinned: Vec<&Obj> = pinned_tasks(&pinned_all)
        .into_iter()
        .filter_map(|i| pinned_all.get(i).copied())
        .collect();
    sort_overdue(view, &mut late);
    sort_by_date(view, &mut day, today);
    sort_by_date(view, &mut evening, today);

    let rows = |ts: &[&Obj]| -> Vec<TaskRow> {
        ts.iter()
            .map(|t| task_row_on(view, t, today, cx.me.as_deref(), Some(today)))
            .collect()
    };
    // Grouped by list, in the lists' order (the sorted order already puts lists in it). The
    // lists without tasks today are the empty groups a drag shows, before the next list's.
    let base = usize::from(!pinned.is_empty()) + usize::from(!late.is_empty());
    let mut groups: Vec<ListGroup> = Vec::new();
    let mut empty = Vec::new();
    for id in &view.lists {
        let of_list: Vec<&Obj> = day
            .iter()
            .copied()
            .filter(|t| t.get("listId").and_then(Value::as_str) == Some(id.as_str()))
            .collect();
        let fields = view.all_lists.get(id.as_str()).map(|l| &l.fields);
        let stored = |key| fields.and_then(|f| text(f, key)).filter(|v| !v.is_empty());
        let inbox = fields.is_some_and(|f| truthy(f.get("inbox")));
        let group = ListGroup {
            list_id: id.clone(),
            name: list_name(view, id),
            icon: ListIcon::of(stored("icon").as_deref(), inbox),
            color: stored("color"),
            inbox,
            rows: rows(&of_list),
            drop: TodayDrop::List(id.clone()),
        };
        if group.rows.is_empty() {
            empty.push(EmptyGroup {
                drop: group.drop.clone(),
                list: Some(group),
                before: before(base + groups.len()),
            });
        } else {
            groups.push(group);
        }
    }
    if evening.is_empty() {
        empty.push(EmptyGroup {
            list: None,
            drop: TodayDrop::Evening,
            before: before(base + groups.len()),
        });
    }
    Today {
        today: cx.today.clone(),
        next_day_at: cx.tz.next_midnight(cx.now),
        pinned: rows(&pinned),
        overdue: rows(&late),
        groups,
        evening: rows(&evening),
        done: rows(&finished),
        routines: routines::today_routines(view, cx, people),
        // The screens add them: they're kept beside the view.
        events: super::calendars::TodayEvents::default(),
        empty,
    }
}

/// A part's index as [`EmptyGroup::before`] has it.
fn before(at: usize) -> u32 {
    u32::try_from(at).unwrap_or(u32::MAX)
}
