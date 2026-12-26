//! What the phone gives the watch app (Wear OS) ([`super::ScreenKey::Watch`]): Today, the next
//! days, the Inbox and the lists a task can be added to, as the Capacitor app's snapshot had them
//! (`apps/web` `native/snapshot.ts` `buildSnapshot`). The shell words the dates and sends it; the
//! watch has no keys and works nothing out. Only a phone with a watch shows this screen.

use std::collections::BTreeMap;

use ensydo_kernel::areas::list_labels;
use ensydo_kernel::js::{cmp_utf16, truthy};
use ensydo_kernel::tasks::Obj;
use ensydo_kernel::view::ViewData;
use ensydo_types::protocol::SpaceInfo;
use serde::{Deserialize, Serialize};
use serde_json::Value;

use super::Cx;
use super::arrange::plain_title;
use super::glance::{GlanceDue, GlanceTask, MAX_TASKS, cmp, due_on, first, row, text};
use super::notes::note_preview;
use super::row::{AreaName, fact_on, sidebar_groups};

/// The most tasks of the next days (`snapshot.ts` `MAX_UPCOMING`).
pub const MAX_UPCOMING: usize = 100;
/// The most tasks of the Inbox (`snapshot.ts` `MAX_INBOX`).
pub const MAX_INBOX: usize = 60;
/// The most lists (`WatchView.kt` `MAX_LISTS`).
pub const MAX_LISTS: usize = 50;
/// How much of a description it takes, in characters (`snapshot.ts` `DETAIL_NOTES`).
const NOTES: usize = 200;
/// How many of a description's lines that's read from.
const NOTE_LINES: usize = 6;
/// How many checklist lines (`snapshot.ts` `DETAIL_CHECKLIST`), and how long each may be.
const CHECKLIST: usize = 4;
const LINE: usize = 100;

/// A checklist's line.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct WatchLine {
    /// Its plain text.
    pub text: String,
    /// It's checked.
    pub done: bool,
}

/// How far a checklist is.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct WatchCount {
    /// Its checked lines.
    pub done: usize,
    /// All of its lines.
    pub total: usize,
}

/// A task of the watch's.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct WatchTask {
    /// Its id, title, priority and occurrence.
    #[serde(flatten)]
    pub task: GlanceTask,
    /// What to say of its date.
    #[serde(flatten)]
    pub due: GlanceDue,
    /// Its day (`YYYY-MM-DD`; empty without one), which groups the next days'.
    pub date: String,
    /// The description's start as plain text; empty without one.
    pub notes: String,
    /// The checklist's first lines, open ones first.
    pub checklist: Vec<WatchLine>,
    /// How far the whole checklist is; `None` without lines.
    pub checklist_count: Option<WatchCount>,
}

/// A list a task can be added to.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct WatchList {
    /// Its id.
    pub id: String,
    /// Its name as the sidebar shows it (the Inbox's: the shell's word).
    pub name: String,
    /// It's the Inbox.
    pub inbox: bool,
    /// The area it's in, where there's more than one.
    pub area: Option<AreaName>,
}

/// What the watch shows.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Watch {
    /// Today's and overdue tasks, in the widget's order.
    pub today: Vec<WatchTask>,
    /// Those of the next [`super::glance::AHEAD_DAYS`] days, in date order.
    pub upcoming: Vec<WatchTask>,
    /// The Inbox's open tasks as its list has them, without subtasks.
    pub inbox: Vec<WatchTask>,
    /// The lists: the Inbox, then the sidebar's.
    pub lists: Vec<WatchList>,
    /// The clock its times are shown on: the synced setting, `auto`, `24` or `12`.
    pub time_format: String,
}

/// The first `max` characters of `s`.
fn cut(s: &str, max: usize) -> String {
    s.chars().take(max).collect()
}

fn notes(t: &Obj) -> String {
    let all = note_preview(text(t, "body"), NOTE_LINES).join(" ");
    let start = cut(&all, NOTES);
    if start.len() == all.len() {
        return all;
    }
    format!("{}…", start.trim_end())
}

fn task(t: &Obj, due: GlanceDue, date: &str) -> WatchTask {
    let lines: Vec<WatchLine> = if truthy(t.get("checklistMode")) {
        // (The view has them in order already: `checklist_items`.)
        t.get("checklist")
            .and_then(Value::as_array)
            .into_iter()
            .flatten()
            .filter_map(Value::as_object)
            .filter(|l| !text(l, "text").trim().is_empty())
            .map(|l| WatchLine {
                text: cut(&plain_title(text(l, "text")), LINE),
                done: truthy(l.get("done")),
            })
            .collect()
    } else {
        Vec::new()
    };
    let count = WatchCount {
        done: lines.iter().filter(|l| l.done).count(),
        total: lines.len(),
    };
    WatchTask {
        task: row(t),
        due,
        date: date.to_owned(),
        notes: notes(t),
        checklist: lines.into_iter().take(CHECKLIST).collect(),
        checklist_count: (count.total > 0).then_some(count),
    }
}

/// The dated tasks: today's and overdue ones, then the next days'.
fn dated(view: &ViewData, cx: &Cx) -> (Vec<WatchTask>, Vec<WatchTask>) {
    let mut all = super::glance::picked(view, cx);
    all.sort_by(|a, b| cmp(a, b));
    let date = |t: &Obj| {
        first(t)
            .map(|d| text(d, "date").to_owned())
            .unwrap_or_default()
    };
    let (now, later): (Vec<&Obj>, Vec<&Obj>) = all.into_iter().partition(|t| date(t) <= cx.today);
    let made = |t: &Obj, on: Option<&str>| {
        let day = date(t);
        // The next days are grouped by day: the time alone is said, as if it were that day.
        let due = first(t).map_or(
            GlanceDue {
                due: None,
                late: false,
            },
            |d| due_on(d, on.unwrap_or(&day)),
        );
        task(t, due, &day)
    };
    (
        now.into_iter()
            .take(MAX_TASKS)
            .map(|t| made(t, Some(&cx.today)))
            .collect(),
        later
            .into_iter()
            .take(MAX_UPCOMING)
            .map(|t| made(t, None))
            .collect(),
    )
}

/// The Inbox as its list shows it: the top-level tasks (one whose parent isn't an open task of
/// the Inbox too; the view has no loops of parents), those without a section first, then each section's.
fn inbox(view: &ViewData, cx: &Cx) -> Vec<WatchTask> {
    let Some(list) = view.inbox.as_ref().and_then(|id| view.all_lists.get(id)) else {
        return Vec::new();
    };
    let sections: BTreeMap<String, usize> = super::list::sections_of(&list.fields)
        .into_iter()
        .enumerate()
        .map(|(n, s)| (s.id, n))
        .collect();
    let open: BTreeMap<&str, &Obj> = list
        .open
        .iter()
        .filter_map(|id| Some((id.as_str(), view.tasks.get(id)?)))
        .filter(|(_, t)| !ensydo_kernel::tasks::is_note(t))
        .collect();
    let mut tasks: Vec<(Option<usize>, &Obj)> = open
        .values()
        .copied()
        .filter(|t| !open.contains_key(text(t, "parent")))
        .map(|t| (sections.get(text(t, "section")).copied(), t))
        .collect();
    // (`None` comes before every section.)
    tasks.sort_by(|(a, x), (b, y)| {
        a.cmp(b)
            .then_with(|| cmp_utf16(text(x, "order"), text(y, "order")))
            .then_with(|| cmp_utf16(text(x, "id"), text(y, "id")))
    });
    tasks
        .into_iter()
        .take(MAX_INBOX)
        .map(|(_, t)| {
            let Some(d) = first(t) else {
                let none = GlanceDue {
                    due: None,
                    late: false,
                };
                return task(t, none, "");
            };
            // Its day is said whichever it is, today too.
            let (date, time) = (text(d, "date"), text(d, "time"));
            let due = GlanceDue {
                due: fact_on(
                    date,
                    Some(time).filter(|s| !s.is_empty()).map(str::to_owned),
                    &cx.today,
                ),
                late: date < cx.today.as_str(),
            };
            task(t, due, date)
        })
        .collect()
}

fn lists(view: &ViewData, spaces: &[SpaceInfo]) -> Vec<WatchList> {
    let groups = sidebar_groups(view, spaces);
    let labels = list_labels(&groups);
    let inbox = view.inbox.iter().map(|id| WatchList {
        id: id.clone(),
        name: String::new(),
        inbox: true,
        area: None,
    });
    let others = groups
        .iter()
        .flat_map(|g| &g.lists)
        .map(|(id, name)| WatchList {
            id: id.clone(),
            name: name.clone(),
            inbox: false,
            area: AreaName::of(labels.get(id.as_str()).and_then(|l| l.area.as_deref())),
        });
    inbox.chain(others).take(MAX_LISTS).collect()
}

/// The model from the shown lists' open tasks, the lists' `spaces` and the `settings` record's
/// fields.
#[must_use]
pub fn build(view: &ViewData, spaces: &[SpaceInfo], settings: Option<&Obj>, cx: &Cx) -> Watch {
    let (today, upcoming) = dated(view, cx);
    Watch {
        today,
        upcoming,
        inbox: inbox(view, cx),
        lists: lists(view, spaces),
        time_format: super::glance::time_format(settings),
    }
}

/// Whether task `t` (as it was or is now) has a part in it, in the Inbox `inbox`.
pub(super) fn concerns(cx: &Cx, inbox: Option<&str>, t: &Obj) -> bool {
    super::glance::concerns(cx, t)
        || (inbox.is_some() && t.get("listId").and_then(Value::as_str) == inbox)
}
