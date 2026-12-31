//! Archive's Your week (bgP4IqRS): what the user got done in the last seven days, day by day, and
//! what has waited too long, to move or let go right there. It only looks back: no points, no
//! goals, no comparison with another week.
//!
//! The web works the same out in `apps/web/src/lib/week.ts`; `fixtures/week.fixture.json` holds
//! both to it.

use ensydo_kernel::dates::add_days;
use ensydo_kernel::js::{cmp_num, cmp_utf16, truthy};
use ensydo_kernel::tasks::{Obj, When, is_note, overdue_since};
use ensydo_kernel::view::ViewData;
use serde::{Deserialize, Serialize};
use serde_json::Value;

use super::Cx;
use super::row::{Row, Rows, days_between};
use super::today::day_of;

/// How many days it looks back on, today with them: any seven, so it's never an empty new week.
pub const DAYS: u8 = 7;
/// How many days past its date a task has waited too long.
const WAITS: i64 = 7;
/// How many of those show until the user asks for them all.
pub const FEW: usize = 5;
/// The most that show then.
const MOST: usize = 200;

/// A day of the week looked back on.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct WeekDay {
    /// `YYYY-MM-DD`.
    pub date: String,
    /// How many tasks the user got done that day.
    pub done: u32,
}

/// What a wait is counted in.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum Unit {
    /// Days, below two weeks.
    Days,
    /// Whole weeks, below two months.
    Weeks,
    /// Whole months (of 30 days).
    Months,
}

/// A task that has waited too long.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Waiting {
    /// The task.
    pub row: Row,
    /// How long, in `unit`: "3 weeks".
    pub count: i64,
    /// What `count` counts.
    pub unit: Unit,
}

/// The page.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Week {
    /// The seven days, oldest first, today last.
    pub days: Vec<WeekDay>,
    /// How many tasks the user got done in them.
    pub done: u32,
    /// What has waited too long, the longest first.
    pub waiting: Vec<Waiting>,
    /// How many have, with those not in `waiting`.
    pub waiting_count: u32,
}

fn text<'a>(o: &'a Obj, key: &str) -> &'a str {
    o.get(key).and_then(Value::as_str).unwrap_or_default()
}

/// The user did it: done (not given up), by them or by nobody known (tasks from before that was
/// written down).
fn mine_done(cx: &Cx, t: &Obj) -> bool {
    let by = text(t, "completedBy");
    truthy(t.get("completedAt"))
        && !truthy(t.get("cancelled"))
        && (by.is_empty() || cx.me.as_deref().is_none_or(|me| me == by))
}

/// The date open task `t` has waited since: its start or its deadline, whichever came first.
fn since(t: &Obj) -> Option<&str> {
    let key = match overdue_since(t) {
        When::Deadline => "deadline",
        When::Start | When::Today => "start",
    };
    t.get(key)
        .and_then(|d| d.get("date"))
        .and_then(Value::as_str)
}

/// How many days `t` has waited too long, `None` when it hasn't: an open task of the user's (not
/// someone else's, not a note, not put off to Someday) whose date is a week or more ago.
fn waited(cx: &Cx, t: &Obj) -> Option<i64> {
    if truthy(t.get("completedAt"))
        || truthy(t.get("deletedAt"))
        || truthy(t.get("someday"))
        || is_note(t)
        || cx
            .assignee_of(t)
            .is_some_and(|who| cx.me.as_deref() != Some(who))
    {
        return None;
    }
    let days = -days_between(&cx.today, since(t)?)?;
    (days >= WAITS).then_some(days)
}

/// `days` in the words a person would use.
const fn length(days: i64) -> (i64, Unit) {
    match days {
        ..14 => (days, Unit::Days),
        14..60 => (days / 7, Unit::Weeks),
        _ => (days / 30, Unit::Months),
    }
}

/// The page: what waits in a list for which `watched` says the user may only look isn't theirs to
/// move. `all`: every waiting task, not the first few.
#[must_use]
pub fn build(view: &ViewData, cx: &Cx, watched: &dyn Fn(&str) -> bool, all: bool) -> Week {
    let rows = Rows::fresh(view, &cx.today, cx.me.as_deref());
    build_from(&rows, view, cx, watched, all)
}

/// [`build`], its rows from `rows`.
#[must_use]
pub(super) fn build_from(
    rows: &Rows<'_>,
    view: &ViewData,
    cx: &Cx,
    watched: &dyn Fn(&str) -> bool,
    all: bool,
) -> Week {
    let mut days: Vec<WeekDay> = (0..DAYS)
        .rev()
        .map(|ago| WeekDay {
            date: add_days(&cx.today, -f64::from(ago)),
            done: 0,
        })
        .collect();
    let mut waiting: Vec<(i64, &Obj)> = Vec::new();
    for (id, list) in view
        .lists
        .iter()
        .filter_map(|id| Some((id, view.all_lists.get(id)?)))
    {
        for t in list.done.iter().filter_map(|t| view.tasks.get(t)) {
            if !mine_done(cx, t) {
                continue;
            }
            let day = day_of(cx, text(t, "completedAt"));
            if let Some(d) = days.iter_mut().find(|d| d.date == day) {
                d.done += 1;
            }
        }
        if watched(id) {
            continue;
        }
        let open = list.open.iter().filter_map(|t| view.tasks.get(t));
        waiting.extend(open.filter_map(|t| Some((waited(cx, t)?, t))));
    }
    // (Stable: the lists' order among those left.)
    let priority = |t: &Obj| t.get("priority").and_then(Value::as_f64).unwrap_or(0.0);
    waiting.sort_by(|(a, x), (b, y)| {
        b.cmp(a)
            .then_with(|| cmp_num(priority(y), priority(x)))
            .then_with(|| cmp_utf16(text(x, "id"), text(y, "id")))
    });
    Week {
        done: days.iter().map(|d| d.done).sum(),
        days,
        waiting_count: u32::try_from(waiting.len()).unwrap_or(u32::MAX),
        waiting: waiting
            .iter()
            .take(if all { MOST } else { FEW })
            .map(|&(days, t)| {
                let (count, unit) = length(days);
                Waiting {
                    row: rows.row(t),
                    count,
                    unit,
                }
            })
            .collect(),
    }
}

/// Whether task `t` (as it was or is now) can change the page.
pub(super) fn concerns(cx: &Cx, t: &Obj) -> bool {
    mine_done(cx, t) || waited(cx, t).is_some()
}
