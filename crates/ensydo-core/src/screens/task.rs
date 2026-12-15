//! A task's card (`apps/web` `TaskDetail*.svelte`).

use ensydo_kernel::js::truthy;
use ensydo_kernel::reminders::reminder_at;
use ensydo_kernel::repeat::{Rule, anchored, next_due, next_occurrence};
use ensydo_kernel::tasks::Obj;
use ensydo_kernel::view::ViewData;
use serde::{Deserialize, Serialize};
use serde_json::{Number, Value};

use super::Cx;
use super::row::{TaskRow, task_row};

/// A line of a task's checklist.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CheckItem {
    /// Its id.
    pub id: String,
    /// What it says.
    pub text: String,
    /// Ticked.
    pub done: bool,
}

/// A comment on a task.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Comment {
    /// Its id.
    pub id: String,
    /// The author's user id.
    pub author: Option<String>,
    /// What it says.
    pub body: String,
    /// When it was written (ISO time).
    pub created_at: Option<String>,
    /// When it was last edited (ISO time).
    pub edited_at: Option<String>,
    /// How many files it has.
    pub attachments: u32,
}

/// A file attached to a task.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Attachment {
    /// Its id.
    pub id: String,
    /// The file's name.
    pub name: String,
    /// Its media type (typed by its name's ending when stored without).
    #[serde(rename = "type")]
    pub media_type: String,
    /// Its size in bytes.
    pub size: Option<u64>,
}

/// A reminder before a date: the stored offset and when it fires.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Reminder {
    /// The stored value: minutes relative to the date's time (midnight of its day without one).
    pub minutes: Number,
    /// When it fires (ms); `None` without that date or when it can't be worked out.
    pub at: Option<i64>,
}

/// A task's card.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TaskCard {
    /// The row's facts.
    pub row: TaskRow,
    /// Its notes.
    pub body: String,
    /// Its checklist, in the view's order (open lines first).
    pub checklist: Vec<CheckItem>,
    /// The checklist shows as the task's body (`checklistMode`).
    pub checklist_mode: bool,
    /// Its subtasks, open ones first.
    pub subtasks: Vec<TaskRow>,
    /// Its comments, oldest first.
    pub comments: Vec<Comment>,
    /// Its attachments, oldest first.
    pub attachments: Vec<Attachment>,
    /// Its repeat rule, as stored (`freq`, `interval`, `days`, `from`, `until`, `left`, ...).
    pub repeat: Option<Value>,
    /// The next dates the rule falls on (`nextDates`); none for a paused or counted-from-done one.
    pub next: Vec<String>,
    /// Reminders before its start, earliest first.
    pub reminders: Vec<Reminder>,
    /// Reminders before its deadline, earliest first.
    pub deadline_reminders: Vec<Reminder>,
    /// How long it takes, in minutes.
    pub duration: Option<u64>,
    /// Who created it.
    pub created_by: Option<String>,
    /// Who assigned it.
    pub assigned_by: Option<String>,
    /// Who completed it.
    pub completed_by: Option<String>,
    /// When it was completed (ISO time).
    pub completed_at: Option<String>,
    /// Its parent's id, for a subtask.
    pub parent: Option<String>,
    /// Its parent's title.
    pub parent_title: Option<String>,
}

fn text(o: &Obj, key: &str) -> Option<String> {
    o.get(key).and_then(Value::as_str).map(str::to_owned)
}

fn objects<'a>(t: &'a Obj, key: &str) -> impl Iterator<Item = &'a Obj> {
    t.get(key)
        .and_then(Value::as_array)
        .into_iter()
        .flatten()
        .filter_map(Value::as_object)
}

/// A non-negative whole number of a JSON number.
fn whole(v: Option<&Value>) -> Option<u64> {
    let v = v?;
    v.as_u64().or_else(|| {
        let f = v.as_f64().filter(|f| f.is_finite() && *f >= 0.0)?;
        #[expect(
            clippy::cast_possible_truncation,
            clippy::cast_sign_loss,
            reason = "checked non-negative"
        )]
        Some(f as u64)
    })
}

/// `repeat-summary.ts` `nextDates`: the next `count` dates the rule falls on after the current
/// one (`start`, or today without one), as completing it would move it. Fewer when it ends first.
fn next_dates(rule: &Rule, start: &str, today: &str, count: i64) -> Vec<String> {
    let int = |key: &str| rule.get(key).and_then(Value::as_i64);
    let max = int("left").map_or(count, |left| count.min(left.saturating_sub(1)));
    let mut out = Vec::new();
    let Ok(stepped) = anchored(start, rule) else {
        return out;
    };
    let Ok(mut date) = next_due(start, rule, today) else {
        return out;
    };
    let until = rule.get("until").and_then(Value::as_str);
    while i64::try_from(out.len()).unwrap_or(i64::MAX) < max {
        if until.is_some_and(|u| date.as_str() > u) {
            break;
        }
        out.push(date.clone());
        match next_occurrence(&date, &stepped) {
            Ok(d) => date = d,
            Err(_) => break,
        }
    }
    out
}

/// `ReminderPanel.svelte`'s list: the stored offsets before `due`, earliest first, each with the
/// moment it fires (`reminders.ts` `reminderAt`).
fn reminders(t: &Obj, key: &str, due: Option<&Value>, cx: &Cx) -> Vec<Reminder> {
    let due = due.filter(|d| d.is_object());
    let mut set: Vec<(f64, Number)> = t
        .get(key)
        .and_then(Value::as_array)
        .into_iter()
        .flatten()
        .filter_map(|v| match v {
            Value::Number(n) => Some((n.as_f64()?, n.clone())),
            _ => None,
        })
        .collect();
    set.sort_by(|a, b| a.0.total_cmp(&b.0));
    set.into_iter()
        .map(|(minutes, n)| {
            let at = due
                .map(|d| reminder_at(d, minutes, &cx.tz))
                .filter(|ms| ms.is_finite());
            #[expect(clippy::cast_possible_truncation, reason = "a finite time in ms")]
            let at = at.map(|ms| ms as i64);
            Reminder { minutes: n, at }
        })
        .collect()
}

/// The card of task `id`, `None` when there's no such task.
///
/// Without a start the repeat's next dates count from today (`nextLine`'s default).
#[must_use]
pub fn build(view: &ViewData, cx: &Cx, id: &str) -> Option<TaskCard> {
    let t = view.tasks.get(id)?;
    let row = |t: &Obj| task_row(view, t, &cx.today, cx.me.as_deref());
    let repeat = t.get("repeat").filter(|v| truthy(Some(v))).cloned();
    let start_date = t
        .get("start")
        .and_then(Value::as_object)
        .and_then(|s| s.get("date"))
        .and_then(Value::as_str)
        .map(str::to_owned);
    let next = match repeat.as_ref().and_then(Value::as_object) {
        Some(rule)
            if !truthy(rule.get("paused"))
                && rule.get("from").and_then(Value::as_str) != Some("done") =>
        {
            next_dates(
                rule,
                start_date.as_deref().unwrap_or(&cx.today),
                &cx.today,
                3,
            )
        }
        _ => Vec::new(),
    };
    let parent = text(t, "parent");
    Some(TaskCard {
        row: row(t),
        body: text(t, "body").unwrap_or_default(),
        checklist: objects(t, "checklist")
            .filter_map(|c| {
                Some(CheckItem {
                    id: text(c, "id")?,
                    text: text(c, "text").unwrap_or_default(),
                    done: truthy(c.get("done")),
                })
            })
            .collect(),
        checklist_mode: truthy(t.get("checklistMode")),
        subtasks: view
            .subtasks
            .get(id)
            .into_iter()
            .flatten()
            .filter_map(|s| view.tasks.get(s))
            .map(row)
            .collect(),
        comments: objects(t, "comments")
            .filter_map(|c| {
                Some(Comment {
                    id: text(c, "id")?,
                    author: text(c, "author"),
                    body: text(c, "body").unwrap_or_default(),
                    created_at: text(c, "createdAt"),
                    edited_at: text(c, "editedAt"),
                    attachments: u32::try_from(objects(c, "attachments").count())
                        .unwrap_or(u32::MAX),
                })
            })
            .collect(),
        attachments: objects(t, "attachments")
            .filter_map(|a| {
                Some(Attachment {
                    id: text(a, "id")?,
                    name: text(a, "name").unwrap_or_default(),
                    media_type: text(a, "type").unwrap_or_default(),
                    size: whole(a.get("size")),
                })
            })
            .collect(),
        repeat,
        next,
        reminders: reminders(t, "reminders", t.get("start"), cx),
        deadline_reminders: reminders(t, "deadlineReminders", t.get("deadline"), cx),
        duration: whole(t.get("duration")),
        created_by: text(t, "createdBy"),
        assigned_by: text(t, "assignedBy"),
        completed_by: text(t, "completedBy"),
        completed_at: text(t, "completedAt"),
        parent_title: parent
            .as_ref()
            .and_then(|p| view.tasks.get(p))
            .and_then(|p| text(p, "title")),
        parent,
    })
}
