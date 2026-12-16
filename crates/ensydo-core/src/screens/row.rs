//! A task as a row shows it (`apps/web` `TaskRow.svelte`): the facts, not the words. Dates come
//! as the date, the time and how many days from today, so the shell words them ("Tomorrow",
//! "3 days left") and colours them in the user's language and look.

use std::cell::RefCell;
use std::collections::BTreeMap;
use std::sync::Arc;

use ensydo_kernel::dates::days_from_civil;
use ensydo_kernel::js::truthy;
use ensydo_kernel::tasks::{Obj, missed_deadline, unread_comments};
use ensydo_kernel::view::ViewData;
use serde::{Deserialize, Serialize};
use serde_json::Value;

/// A date of a task (`start` or `deadline`: `{ date, time }`), with its distance from today.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DateFact {
    /// `YYYY-MM-DD`.
    pub date: String,
    /// `HH:MM`, `None` for all day.
    pub time: Option<String>,
    /// Days from today: negative in the past, 0 today, 1 tomorrow.
    pub days: i64,
}

/// Done out of total, of subtasks and checklist lines (`actions.svelte.ts` `subtaskInfo`).
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Progress {
    /// Done.
    pub done: u32,
    /// All.
    pub total: u32,
}

/// A task as a row shows it.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TaskRow {
    /// The task's id.
    pub id: String,
    /// Its list.
    pub list_id: String,
    /// Its list's name (the Inbox's in the app's language).
    pub list_name: String,
    /// `"task"` or `"note"`.
    pub kind: String,
    /// Its title.
    pub title: String,
    /// Completed (won't-do included).
    pub done: bool,
    /// Completed as won't do.
    pub cancelled: bool,
    /// Has notes.
    pub has_notes: bool,
    /// 0 to 3.
    pub priority: i64,
    /// Pinned.
    pub pinned: bool,
    /// Its start.
    pub start: Option<DateFact>,
    /// Its deadline.
    pub deadline: Option<DateFact>,
    /// Its deadline has passed (`missedDeadline`).
    pub missed: bool,
    /// Started on an earlier day or past its deadline (`overdueTask`).
    pub overdue: bool,
    /// Flagged for this evening.
    pub evening: bool,
    /// Put off to Someday.
    pub someday: bool,
    /// Repeats.
    pub repeats: bool,
    /// Has reminders (on its start or its deadline).
    pub reminds: bool,
    /// Subtasks and checklist lines done of all, when it has any.
    pub progress: Option<Progress>,
    /// Its tags.
    pub tags: Vec<String>,
    /// Who it's assigned to (a user id).
    pub assignee: Option<String>,
    /// Its section's id.
    pub section: Option<String>,
    /// Its parent's id, for a subtask.
    pub parent: Option<String>,
    /// Comments.
    pub comments: u32,
    /// Comments by others not read yet (`unreadComments`).
    pub unread: u32,
    /// Attachments.
    pub attachments: u32,
}

/// Days from `today` to `date` (both `YYYY-MM-DD`); `None` when either isn't a date.
#[must_use]
pub fn days_between(today: &str, date: &str) -> Option<i64> {
    Some(day_number(date)? - day_number(today)?)
}

fn day_number(date: &str) -> Option<i64> {
    let mut parts = date.splitn(3, '-').map(str::parse::<i64>);
    let (y, m, d) = (
        parts.next()?.ok()?,
        parts.next()?.ok()?,
        parts.next()?.ok()?,
    );
    ((1..=12).contains(&m) && (1..=31).contains(&d)).then(|| days_from_civil(y, m, d))
}

/// `t[key]` as a date fact, when it's a `{ date, time }` with a readable date.
fn date_fact(t: &Obj, key: &str, today: &str) -> Option<DateFact> {
    let due = t.get(key)?.as_object()?;
    let date = due.get("date")?.as_str()?;
    Some(DateFact {
        date: date.to_owned(),
        time: due
            .get("time")
            .and_then(Value::as_str)
            .filter(|s| !s.is_empty())
            .map(str::to_owned),
        days: days_between(today, date)?,
    })
}

fn text(t: &Obj, key: &str) -> Option<String> {
    t.get(key).and_then(Value::as_str).map(str::to_owned)
}

fn count(v: Option<&Value>) -> u32 {
    u32::try_from(v.and_then(Value::as_array).map_or(0, Vec::len)).unwrap_or(u32::MAX)
}

fn non_empty(v: Option<&Value>) -> bool {
    v.and_then(Value::as_array).is_some_and(|a| !a.is_empty())
}

/// A list's name as shown, `""` when it isn't known.
#[must_use]
pub fn list_name(view: &ViewData, list_id: &str) -> String {
    view.all_lists
        .get(list_id)
        .and_then(|l| l.fields.get("name"))
        .and_then(Value::as_str)
        .unwrap_or_default()
        .to_owned()
}

/// The progress of `t`: its subtasks (not in the trash) and checklist lines.
fn progress(view: &ViewData, t: &Obj, id: &str) -> Option<Progress> {
    let (mut done, mut total) = (0_u32, 0_u32);
    for sub in view.subtasks.get(id).into_iter().flatten() {
        if let Some(s) = view.tasks.get(sub) {
            total = total.saturating_add(1);
            done = done.saturating_add(u32::from(truthy(s.get("completedAt"))));
        }
    }
    for line in t
        .get("checklist")
        .and_then(Value::as_array)
        .into_iter()
        .flatten()
    {
        total = total.saturating_add(1);
        done = done.saturating_add(u32::from(truthy(line.get("done"))));
    }
    (total > 0).then_some(Progress { done, total })
}

/// The row of task `t` (a task object of `view.tasks`) on `today`; `me` reads its unread comments.
#[must_use]
pub fn task_row(view: &ViewData, t: &Obj, today: &str, me: Option<&str>) -> TaskRow {
    let id = text(t, "id").unwrap_or_default();
    let list_id = text(t, "listId").unwrap_or_default();
    let done = truthy(t.get("completedAt"));
    let start = date_fact(t, "start", today);
    let overdue =
        !done && (start.as_ref().is_some_and(|s| s.days < 0) || missed_deadline(t, today));
    TaskRow {
        list_name: list_name(view, &list_id),
        kind: text(t, "kind").unwrap_or_else(|| "task".into()),
        title: text(t, "title").unwrap_or_default(),
        done,
        cancelled: truthy(t.get("cancelled")),
        has_notes: t
            .get("body")
            .and_then(Value::as_str)
            .is_some_and(|b| !b.trim().is_empty()),
        priority: t.get("priority").and_then(Value::as_i64).unwrap_or(0),
        pinned: truthy(t.get("pinnedAt")),
        start,
        deadline: date_fact(t, "deadline", today),
        missed: missed_deadline(t, today),
        overdue,
        evening: truthy(t.get("evening")),
        someday: truthy(t.get("someday")),
        repeats: truthy(t.get("repeat")),
        reminds: non_empty(t.get("reminders")) || non_empty(t.get("deadlineReminders")),
        progress: progress(view, t, &id),
        tags: t
            .get("tags")
            .and_then(Value::as_array)
            .into_iter()
            .flatten()
            .filter_map(|v| v.as_str().map(str::to_owned))
            .collect(),
        assignee: text(t, "assignee"),
        section: text(t, "section"),
        parent: text(t, "parent"),
        comments: count(t.get("comments")),
        unread: u32::try_from(unread_comments(t, me).len()).unwrap_or(u32::MAX),
        attachments: count(t.get("attachments")),
        id,
        list_id,
    }
}

/// A task's row as the long screens share it (a list, a view, a board): one value for the same
/// task across screens and computes, so a change to one task doesn't make every row again.
pub type Row = Arc<TaskRow>;

/// Each task's row, kept between computes until its task changes (iwSTm6K1): the screens forget
/// the tasks a change touched (their parents among them: a row counts its subtasks), and every
/// row when it touched more or the day or the user is another.
#[derive(Debug, Default)]
pub(super) struct RowCache {
    /// The day and the user the rows are of.
    at: Option<(String, Option<String>)>,
    rows: BTreeMap<String, Row>,
}

impl RowCache {
    /// Forgets the rows of `ids`.
    pub(super) fn forget<'a>(&mut self, ids: impl IntoIterator<Item = &'a str>) {
        for id in ids {
            self.rows.remove(id);
        }
    }

    /// Forgets every row.
    pub(super) fn clear(&mut self) {
        self.rows.clear();
    }
}

/// Where a screen gets its tasks' rows: made each time, or kept in a [`RowCache`].
pub(super) struct Rows<'a> {
    view: &'a ViewData,
    today: &'a str,
    me: Option<&'a str>,
    cache: Option<&'a RefCell<RowCache>>,
}

impl<'a> Rows<'a> {
    /// Rows made each time.
    pub(super) const fn fresh(view: &'a ViewData, today: &'a str, me: Option<&'a str>) -> Self {
        Self {
            view,
            today,
            me,
            cache: None,
        }
    }

    /// Rows kept in `cache`.
    pub(super) const fn kept(
        view: &'a ViewData,
        today: &'a str,
        me: Option<&'a str>,
        cache: &'a RefCell<RowCache>,
    ) -> Self {
        Self {
            view,
            today,
            me,
            cache: Some(cache),
        }
    }

    /// Task `t`'s row.
    pub(super) fn row(&self, t: &Obj) -> Row {
        let make = || Arc::new(task_row(self.view, t, self.today, self.me));
        let (Some(cache), Some(id)) = (self.cache, t.get("id").and_then(Value::as_str)) else {
            return make();
        };
        let Ok(mut cache) = cache.try_borrow_mut() else {
            return make();
        };
        let at = (self.today, self.me);
        if cache
            .at
            .as_ref()
            .is_none_or(|(day, me)| (day.as_str(), me.as_deref()) != at)
        {
            cache.rows.clear();
            cache.at = Some((self.today.to_owned(), self.me.map(str::to_owned)));
        }
        if let Some(row) = cache.rows.get(id) {
            return Arc::clone(row);
        }
        let row = make();
        cache.rows.insert(id.to_owned(), Arc::clone(&row));
        row
    }
}

#[cfg(test)]
mod tests {
    use super::days_between;

    #[test]
    fn days_count_across_months_and_years() {
        assert_eq!(days_between("2026-12-31", "2027-01-01"), Some(1));
        assert_eq!(days_between("2026-03-01", "2026-02-28"), Some(-1));
        assert_eq!(days_between("2026-03-01", "later"), None);
    }
}
