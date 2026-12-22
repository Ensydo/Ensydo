//! "Add to calendar" for a task (`tasks.add-to-calendar`, the web's `addTaskToCalendar`): the
//! event a calendar app is handed, with the .ics file it goes in when no app takes the event
//! itself. The event and the file are the kernel's (`calendar::task_event`, `to_ics`,
//! `ics_name`), as on the web.

use ensydo_kernel::calendar::{IcsTask, IcsWhen, ics_name, task_event, to_ics};
use ensydo_kernel::dates::days_from_civil;
use ensydo_kernel::view::ViewData;
use serde::{Deserialize, Serialize};
use serde_json::Value;

use super::Cx;
use super::arrange::plain_title;

/// What the shell asks: the task, and the time (the file's DTSTAMP).
#[derive(Debug, Clone, PartialEq, Deserialize)]
pub struct CalendarInput {
    /// The task's id.
    pub id: String,
    /// The time (ms).
    pub now: f64,
}

/// A task as a calendar app takes it: what Android's `CalendarContract` insert carries, and
/// the .ics file for the share sheet.
#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct TaskCalendar {
    /// The event's title (the task's, links as their text).
    pub title: String,
    /// Its notes, trimmed; none when empty.
    pub description: Option<String>,
    /// All day (a task without a time).
    pub all_day: bool,
    /// Its start in ms: the instant, or an all-day one's date at midnight UTC (as calendar apps
    /// take all-day events).
    pub begin: i64,
    /// Its end in ms, exclusive, as [`begin`](Self::begin).
    pub end: i64,
    /// The .ics file's text.
    pub ics: String,
    /// The file's name (`icsName`).
    pub name: String,
}

/// Midnight UTC of `YYYY-MM-DD`, or the instant itself, in whole ms.
#[expect(clippy::cast_possible_truncation, reason = "whole ms of a real date")]
fn ms(at: &IcsWhen) -> Option<i64> {
    match at {
        IcsWhen::Ms(ms) => ms.is_finite().then(|| ms.round() as i64),
        IcsWhen::Date(d) => {
            let mut p = d.split('-').map(|x| x.parse::<i64>().ok());
            let (y, m, day) = (p.next()??, p.next()??, p.next()??);
            Some(days_from_civil(y, m, day) * 86_400_000)
        }
    }
}

/// Task `input.id` as a calendar app takes it; none for a task that isn't there or has no date.
#[must_use]
pub fn build(view: &ViewData, cx: &Cx, input: &CalendarInput) -> Option<TaskCalendar> {
    let t = view.tasks.get(&input.id)?;
    let mut task: IcsTask = serde_json::from_value(Value::Object(t.clone())).ok()?;
    task.title = plain_title(&task.title);
    let event = task_event(&task, &cx.tz)?;
    Some(TaskCalendar {
        begin: ms(&event.start)?,
        end: ms(&event.end)?,
        name: ics_name(&event.title),
        ics: to_ics(std::slice::from_ref(&event), input.now),
        title: event.title,
        description: event.description,
        all_day: event.all_day,
    })
}
