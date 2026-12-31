//! What the phone's Today widget shows ([`super::ScreenKey::Glance`]): today's and overdue
//! tasks, notes aside, as the Capacitor app's snapshot had them (`apps/web`
//! `native/snapshot.ts` `buildSnapshot`): by date and time, then priority, then the lists' order.
//!
//! The widget is drawn with the app closed, after a midnight too, from what the shell kept. So
//! the model has each of the coming days as it will look when nothing changes: the shell takes
//! the day it is and works nothing out.

use std::cmp::Ordering;

use ensydo_kernel::dates::{add_days, compare_due};
use ensydo_kernel::js::{cmp_num, cmp_utf16, truthy};
use ensydo_kernel::tasks::{Obj, When, is_note, overdue_since};
use ensydo_kernel::view::ViewData;
use ensydo_types::protocol::{SpaceInfo, SpaceRole};
use serde::{Deserialize, Serialize};
use serde_json::Value;

use super::Cx;
use super::arrange::plain_title;
use super::routine_move::role_in;
use super::row::{DateFact, fact_on};

/// How many days ahead are worked out besides today (`snapshot.ts` `UPCOMING_DAYS`).
pub const AHEAD_DAYS: u8 = 7;
/// The most tasks a day shows (`snapshot.ts` `MAX_TODAY`).
pub const MAX_TASKS: usize = 60;
/// The longest title kept, in characters: a row shows two lines.
const MAX_TITLE: usize = 200;

/// A task of the widget's.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct GlanceTask {
    /// Its id.
    pub id: String,
    /// Its title as plain text (empty: untitled).
    pub title: String,
    /// 0 none, 1 low, 2 medium, 3 high.
    pub priority: u8,
    /// Which occurrence its box ticks off: its start date, empty without one.
    pub occ: String,
    /// It's in a list the user may only look at: no box.
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    pub view_only: bool,
}

/// What a task's row says of its date on a day.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct GlanceDue {
    /// Its date seen from that day; `None` when it's that day without a time (nothing to say).
    pub due: Option<DateFact>,
    /// It's from an earlier day.
    pub late: bool,
}

/// A day of the widget's.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct GlanceDay {
    /// `YYYY-MM-DD`.
    pub date: String,
    /// Its rows: of the first of [`Glance::tasks`], as many as there are here, in that order.
    pub rows: Vec<GlanceDue>,
}

/// What the Today widget shows, today and on the days after.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Glance {
    /// The open tasks due by the last day, in the widget's order, at most [`MAX_TASKS`].
    pub tasks: Vec<GlanceTask>,
    /// Today, then the next [`AHEAD_DAYS`].
    pub days: Vec<GlanceDay>,
    /// The clock its times are shown on: the synced setting, `auto`, `24` or `12`.
    pub time_format: String,
}

/// The date a task is here for: its start or its deadline, whichever comes first.
pub(super) fn first(t: &Obj) -> Option<&Obj> {
    let key = match overdue_since(t) {
        When::Deadline => "deadline",
        When::Start | When::Today => "start",
    };
    t.get(key).and_then(Value::as_object)
}

fn text<'a>(o: &'a Obj, key: &str) -> &'a str {
    o.get(key).and_then(Value::as_str).unwrap_or_default()
}

fn priority(t: &Obj) -> f64 {
    t.get("priority").and_then(Value::as_f64).unwrap_or(0.0)
}

fn last_day(cx: &Cx) -> String {
    add_days(&cx.today, f64::from(AHEAD_DAYS))
}

/// Whether the model has task `t` by `last` (the limit aside).
fn shows(t: &Obj, last: &str) -> bool {
    !truthy(t.get("completedAt"))
        && !truthy(t.get("deletedAt"))
        && !is_note(t)
        // Someday's are for no day, a deadline or not.
        && !truthy(t.get("someday"))
        && first(t).is_some_and(|d| !text(d, "date").is_empty() && text(d, "date") <= last)
}

/// Whether task `t` (as it was or is now) has a part in it.
pub(super) fn concerns(cx: &Cx, t: &Obj) -> bool {
    shows(t, &last_day(cx))
}

/// The widget's order: by date and time, then the higher priority, then the tasks' own order.
fn cmp(a: &Obj, b: &Obj) -> Ordering {
    compare_due(first(a), first(b))
        .then_with(|| cmp_num(priority(b), priority(a)))
        .then_with(|| cmp_utf16(text(a, "order"), text(b, "order")))
        .then_with(|| cmp_utf16(text(a, "id"), text(b, "id")))
}

/// The clock times are shown on, from the `settings` record's fields: `auto`, `24` or `12`.
pub(super) fn time_format(settings: Option<&Obj>) -> String {
    settings
        .map(|f| text(f, "timeFormat"))
        .filter(|s| !s.is_empty())
        .unwrap_or("auto")
        .to_owned()
}

/// The shown lists' open tasks due by the last day, in the widget's order.
pub(super) fn due<'v>(view: &'v ViewData, cx: &Cx) -> Vec<&'v Obj> {
    let last = last_day(cx);
    let mut tasks: Vec<&Obj> = view
        .lists
        .iter()
        .filter_map(|id| view.all_lists.get(id))
        .flat_map(|l| &l.open)
        .filter_map(|id| view.tasks.get(id))
        .filter(|t| shows(t, &last))
        .collect();
    tasks.sort_by(|a, b| cmp(a, b));
    tasks
}

/// The model from the shown lists' open tasks, the `settings` record's fields and the user's roles
/// in the lists (`spaces`).
#[must_use]
pub fn build(view: &ViewData, settings: Option<&Obj>, cx: &Cx, spaces: &[SpaceInfo]) -> Glance {
    let mut tasks = due(view, cx);
    // By date first: each day's tasks are the first ones, so its first ones are among these.
    tasks.truncate(MAX_TASKS);
    let days = (0..=AHEAD_DAYS)
        .map(|n| {
            let date = add_days(&cx.today, f64::from(n));
            let rows = tasks
                .iter()
                .filter_map(|t| first(t))
                .take_while(|d| text(d, "date") <= date.as_str())
                .map(|d| due_on(d, &date))
                .collect();
            GlanceDay { date, rows }
        })
        .collect();
    Glance {
        tasks: tasks.into_iter().map(|t| glance_task(t, spaces)).collect(),
        days,
        time_format: time_format(settings),
    }
}

/// Task `t` as a widget's row has it.
pub(super) fn glance_task(t: &Obj, spaces: &[SpaceInfo]) -> GlanceTask {
    #[expect(
        clippy::cast_possible_truncation,
        clippy::cast_sign_loss,
        reason = "clamped to 0..=3"
    )]
    let priority = priority(t).clamp(0.0, 3.0) as u8;
    GlanceTask {
        id: text(t, "id").to_owned(),
        title: plain_title(text(t, "title"))
            .chars()
            .take(MAX_TITLE)
            .collect(),
        priority,
        occ: t
            .get("start")
            .and_then(Value::as_object)
            .map(|s| text(s, "date").to_owned())
            .unwrap_or_default(),
        view_only: role_in(spaces, text(t, "listId")) == SpaceRole::Viewer,
    }
}

fn due_on(due: &Obj, day: &str) -> GlanceDue {
    let date = text(due, "date");
    let time = Some(text(due, "time"))
        .filter(|s| !s.is_empty())
        .map(str::to_owned);
    let late = date < day;
    GlanceDue {
        due: (late || time.is_some())
            .then(|| fact_on(date, time, day))
            .flatten(),
        late,
    }
}
