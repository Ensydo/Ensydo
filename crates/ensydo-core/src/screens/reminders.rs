//! The Reminders tool (`apps/web` `workspace/reminders.svelte.ts` `Reminders`, shown by
//! `RemindersPage.svelte`; its rows' subjects from `reminder-rows.ts` `reminderSubject`): the
//! reminders that fired in the last week (a routine's: today) and still wait (Missed, one row
//! per task or routine, newest first), whether each was seen on some device, and those of the coming week.
//!
//! Worked out from the records as they are (`packages/core` `reminders.ts` `reminderTimeline`,
//! the kernel's [`reminder_timeline`]), so nothing is logged and every device shows the same: a
//! reminder dealt with (done, checked in, snoozed) leaves Missed by itself. Facts only: the
//! shell words the time, the source and the routine's line.

use std::collections::BTreeMap;

use ensydo_kernel::habits::HabitRecord;
use ensydo_kernel::reminders::{TimelineEntry, reminder_timeline};
use ensydo_kernel::view::ViewData;
use serde::{Deserialize, Serialize};
use serde_json::Value;

use super::Cx;
use super::arrange::plain_title;
use super::row::list_name;

/// How far back Missed looks, and how far ahead Coming up shows (`MISSED_DAYS`, `COMING_DAYS`).
pub const DAYS: f64 = 7.0;
const DAY_MS: f64 = 86_400_000.0;

/// What a reminder is of (`reminderSubject`).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Subject {
    /// The task's title (its links as their text) or the routine's name; empty: "Untitled".
    pub title: String,
    /// The list's icon for a task, the routine's own for a routine.
    pub icon: Option<String>,
    /// The same for its colour.
    pub color: Option<String>,
    /// It's a routine.
    pub habit: bool,
    /// A task's list, `None` for a routine.
    pub list_id: Option<String>,
    /// That list's name (empty for the Inbox: the shell says "Inbox").
    pub list_name: Option<String>,
    /// The task's list is the Inbox.
    pub inbox: bool,
}

/// A reminder of the timeline.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Reminder {
    /// The task's or the routine's id.
    pub id: String,
    /// When it fires or fired (ms).
    pub at: f64,
    /// What for: `start`, `deadline`, `snooze`, `habit`, `streak`.
    pub source: String,
    /// Which occurrence: a task's start date (empty without one), a routine's day.
    pub occ: String,
    /// What it's of; `None` when that isn't in the view.
    pub subject: Option<Subject>,
}

/// A task or routine whose reminders fired and still wait: one row, however many fired.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Missed {
    /// The newest of them.
    pub last: Reminder,
    /// The occurrences missed, oldest first (a repeating task's days; one for the rest).
    pub occs: Vec<String>,
    /// Seen on some device (its notification tapped or swiped away, or marked seen).
    pub seen: bool,
}

/// The Reminders tool.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RemindersScreen {
    /// Missed, newest first.
    pub missed: Vec<Missed>,
    /// How many of them weren't seen: the bell's number.
    pub unseen: usize,
    /// Coming up, earliest first.
    pub coming: Vec<Reminder>,
    /// When a row moves (one comes due, or a missed one leaves the week): send `tick` then.
    pub next_change_at: Option<f64>,
}

fn text<'a>(o: &'a serde_json::Map<String, Value>, k: &str) -> Option<&'a str> {
    o.get(k).and_then(Value::as_str)
}

/// `reminderSubject`.
pub(super) fn subject(view: &ViewData, e: &TimelineEntry) -> Option<Subject> {
    if e.kind == "habit" {
        let h = view.habits.iter().find(|h| text(h, "id") == Some(&e.id))?;
        return Some(Subject {
            title: text(h, "name").unwrap_or_default().to_owned(),
            icon: text(h, "icon").map(str::to_owned),
            color: text(h, "color").map(str::to_owned),
            habit: true,
            list_id: None,
            list_name: None,
            inbox: false,
        });
    }
    let t = view.tasks.get(&e.id)?;
    let list_id = text(t, "listId").filter(|l| view.lists.iter().any(|x| x == l));
    let fields = list_id
        .and_then(|l| view.all_lists.get(l))
        .map(|l| &l.fields);
    let inbox = fields.is_some_and(|f| ensydo_kernel::js::truthy(f.get("inbox")));
    Some(Subject {
        title: plain_title(text(t, "title").unwrap_or_default()),
        icon: fields.and_then(|f| text(f, "icon")).map(str::to_owned),
        color: fields.and_then(|f| text(f, "color")).map(str::to_owned),
        habit: false,
        list_id: list_id.map(str::to_owned),
        list_name: list_id.map(|l| {
            if inbox {
                String::new()
            } else {
                list_name(view, l)
            }
        }),
        inbox,
    })
}

/// The Reminders tool at `cx.now`, from the records that have a part in reminders (any others
/// are passed over).
#[must_use]
pub fn build(records: &[HabitRecord<'_>], view: &ViewData, cx: &Cx) -> RemindersScreen {
    let now = cx.now;
    let to = now + DAYS * DAY_MS;
    // A day further than Coming up shows, to know when the next one comes into the week.
    let timeline = reminder_timeline(
        records,
        now - DAYS * DAY_MS,
        to + DAY_MS,
        now,
        cx.week_start,
        &cx.tz,
    )
    .unwrap_or_default();
    let row = |e: &TimelineEntry| Reminder {
        id: e.id.clone(),
        at: e.at,
        source: e.source.name().to_owned(),
        occ: e.occ.clone(),
        subject: subject(view, e),
    };
    // One row per task or routine, in the order they first fired: its newest entry and the
    // occurrences missed.
    let mut index: BTreeMap<&str, usize> = BTreeMap::new();
    let mut rows: Vec<(&TimelineEntry, Vec<String>)> = Vec::new();
    for e in timeline.iter().take_while(|e| e.at <= now) {
        if let Some(&i) = index.get(e.id.as_str()) {
            if let Some((last, occs)) = rows.get_mut(i) {
                *last = e;
                if !occs.contains(&e.occ) {
                    occs.push(e.occ.clone());
                }
            }
        } else {
            index.insert(&e.id, rows.len());
            rows.push((e, vec![e.occ.clone()]));
        }
    }
    let mut missed: Vec<Missed> = rows
        .into_iter()
        .map(|(e, occs)| Missed {
            seen: view
                .reminders_seen
                .get(&e.id)
                .and_then(Value::as_f64)
                .unwrap_or(-1.0)
                >= e.at,
            last: row(e),
            occs,
        })
        .collect();
    // Newest first; JS's sort is stable, so equal ones keep the timeline's order.
    missed.sort_by(|a, b| b.last.at.total_cmp(&a.last.at));
    let coming: Vec<Reminder> = timeline
        .iter()
        .filter(|e| e.at > now && e.at <= to)
        .map(row)
        .collect();
    // The ms after the oldest one is a week old it leaves Missed (the timeline keeps `from`).
    let leaves = timeline
        .iter()
        .find(|e| e.at <= now)
        .map(|e| e.at + DAYS * DAY_MS + 1.0);
    // The next one past the week comes into Coming up.
    let enters = timeline
        .iter()
        .find(|e| e.at > to)
        .map(|e| e.at - DAYS * DAY_MS);
    // A routine's reminders are today's only: they leave at midnight.
    #[expect(clippy::cast_precision_loss, reason = "ms, < 2^53")]
    let midnight = cx.tz.next_midnight(now).map(|m| m as f64);
    let next_change_at = [coming.first().map(|c| c.at), leaves, enters, midnight]
        .into_iter()
        .flatten()
        .reduce(f64::min);
    RemindersScreen {
        unseen: missed.iter().filter(|m| !m.seen).count(),
        missed,
        coming,
        next_change_at,
    }
}
