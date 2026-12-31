//! What a paired watch shows ([`super::ScreenKey::Watch`], the web's `native/snapshot.ts`): the
//! open tasks of Today, of the next days and of the Inbox, with the start of each one's
//! description and checklist, and the lists a new task can go to. The watch has no account and no
//! keys: the phone's shell words the dates and hands it over.

use std::cmp::Ordering;
use std::collections::BTreeSet;

use ensydo_kernel::areas::{DEFAULT_AREA, SHARED_WITH_YOU};
use ensydo_kernel::dates::{add_days, compare_due};
use ensydo_kernel::js::{cmp_utf16, truthy};
use ensydo_kernel::tasks::Obj;
use ensydo_kernel::view::ViewData;
use ensydo_types::protocol::SpaceInfo;
use serde::{Deserialize, Serialize};
use serde_json::Value;

use super::Cx;
use super::arrange::plain_title;
use super::browse::changeable;
use super::glance::time_format;
use super::list::sections_of;
use super::notes::note_preview;
use super::row::{AreaName, DateFact, date_fact, labelled_lists};

/// Tasks of Today, at most.
const MAX_TODAY: usize = 60;
/// Tasks of the next days, at most, and how many days after today those are.
const MAX_UPCOMING: usize = 100;
const UPCOMING_DAYS: f64 = 7.0;
/// Tasks of the Inbox, at most.
const MAX_INBOX: usize = 60;
/// Lists, at most.
const MAX_LISTS: usize = 50;
/// A title's and a list name's characters, at most.
const MAX_TITLE: usize = 200;
/// The description's lines read, and its characters, at most.
const NOTES_LINES: usize = 6;
const MAX_NOTES: usize = 200;
/// The checklist's lines, and each one's characters, at most.
const MAX_CHECKLIST: usize = 4;
const MAX_LINE: usize = 100;

/// What the watch shows.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Watch {
    /// Due today or before, by date.
    pub today: Vec<WatchTask>,
    /// Due in the seven days after today, by date.
    pub upcoming: Vec<WatchTask>,
    /// The Inbox as its list shows it: top-level tasks, those without a section first.
    pub inbox: Vec<WatchTask>,
    /// Where a new task can go: the Inbox, then the sidebar's lists.
    pub lists: Vec<WatchList>,
    /// When the day changes (ms): it's of another day from then on.
    pub next_day_at: Option<i64>,
    /// The clock its times are shown on: the synced setting, `auto`, `24` or `12`.
    #[serde(default = "auto")]
    pub time_format: String,
}

fn auto() -> String {
    "auto".to_owned()
}

/// A task on the watch.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct WatchTask {
    /// The task.
    pub id: String,
    /// Its title as plain text.
    pub title: String,
    /// The first of its start date and its deadline (the shell words it).
    pub due: Option<DateFact>,
    /// That date is before today.
    pub late: bool,
    /// 0–3.
    pub priority: u8,
    /// The start date it's ticked for (a repeating task's occurrence), `""` for none.
    pub occ: String,
    /// The start of its description as plain text.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub notes: Option<String>,
    /// Its checklist, when it has one with lines.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub checklist: Option<WatchChecklist>,
}

/// The start of a task's checklist.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct WatchChecklist {
    /// Its first lines, open ones first.
    pub lines: Vec<WatchLine>,
    /// Lines done, of all.
    pub done: usize,
    /// All its lines.
    pub total: usize,
}

/// A checklist line.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct WatchLine {
    /// As plain text.
    pub text: String,
    /// Ticked.
    pub done: bool,
}

/// A list a new task can go to.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct WatchList {
    /// The list.
    pub id: String,
    /// Its name, in its area (the shell names the Inbox).
    pub name: String,
    /// Whether it's the Inbox.
    pub inbox: bool,
    /// Its area, where there's more than one.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub area: Option<AreaName>,
}

fn text<'a>(t: &'a Obj, key: &str) -> &'a str {
    t.get(key).and_then(Value::as_str).unwrap_or_default()
}

fn cut(text: &str, max: usize) -> String {
    text.chars().take(max).collect()
}

/// `details`: the start of a task's description.
pub(super) fn notes(t: &Obj) -> Option<String> {
    let whole = note_preview(text(t, "body"), NOTES_LINES).join(" ");
    if whole.is_empty() {
        return None;
    }
    let start = cut(&whole, MAX_NOTES);
    Some(if start.len() < whole.len() {
        format!("{}…", start.trim_end())
    } else {
        whole
    })
}

/// A task's checklist lines with text, while it shows one.
fn lines(t: &Obj) -> Option<Vec<&Obj>> {
    if !truthy(t.get("checklistMode")) {
        return None;
    }
    let all: Vec<&Obj> = t
        .get("checklist")
        .and_then(Value::as_array)?
        .iter()
        .filter_map(Value::as_object)
        .filter(|l| !text(l, "text").trim().is_empty())
        .collect();
    (!all.is_empty()).then_some(all)
}

fn done(l: &Obj) -> bool {
    truthy(l.get("done"))
}

/// How many lines of a task's checklist are done, of how many; `None` without one.
pub(super) fn checked(t: &Obj) -> Option<(usize, usize)> {
    let all = lines(t)?;
    Some((all.iter().filter(|l| done(l)).count(), all.len()))
}

/// `details`: the start of a task's checklist, while it shows one.
fn checklist(t: &Obj) -> Option<WatchChecklist> {
    let all = lines(t)?;
    Some(WatchChecklist {
        lines: all
            .iter()
            .take(MAX_CHECKLIST)
            .map(|l| WatchLine {
                text: cut(&plain_title(text(l, "text")), MAX_LINE),
                done: done(l),
            })
            .collect(),
        done: all.iter().filter(|l| done(l)).count(),
        total: all.len(),
    })
}

/// A date of a task as it's stored.
fn due<'a>(t: &'a Obj, key: &str) -> Option<&'a Obj> {
    t.get(key).and_then(Value::as_object)
}

/// The first of a task's start date and deadline: its field's name.
fn first(t: &Obj) -> Option<&'static str> {
    match (due(t, "start"), due(t, "deadline")) {
        (Some(s), Some(d)) if compare_due(Some(s), Some(d)) == Ordering::Greater => {
            Some("deadline")
        }
        (Some(_), _) => Some("start"),
        (None, Some(_)) => Some("deadline"),
        (None, None) => None,
    }
}

fn row(t: &Obj, today: &str) -> WatchTask {
    let due_on = first(t).and_then(|key| date_fact(t, key, today));
    WatchTask {
        id: text(t, "id").to_owned(),
        title: cut(&plain_title(text(t, "title")), MAX_TITLE),
        late: due_on.as_ref().is_some_and(|d| d.days < 0),
        due: due_on,
        priority: priority(t),
        occ: due(t, "start")
            .map(|d| text(d, "date").to_owned())
            .unwrap_or_default(),
        notes: notes(t),
        checklist: checklist(t),
    }
}

fn priority(t: &Obj) -> u8 {
    t.get("priority")
        .and_then(Value::as_u64)
        .and_then(|p| u8::try_from(p).ok())
        .unwrap_or(0)
}

/// `byWhen`: by date, then the more urgent, then by order.
fn by_when(a: &Obj, b: &Obj) -> Ordering {
    let when = |t| first(t).and_then(|key| due(t, key));
    compare_due(when(a), when(b))
        .then_with(|| priority(b).cmp(&priority(a)))
        .then_with(|| cmp_utf16(text(a, "order"), text(b, "order")))
        .then_with(|| cmp_utf16(text(a, "id"), text(b, "id")))
}

/// The Inbox's top-level tasks (a subtask whose parent isn't open in it counts as one: it would be nowhere), without a section first, then each section's in its order.
fn inbox(view: &ViewData) -> Vec<&Obj> {
    let Some(list) = view.inbox.as_ref().and_then(|id| view.all_lists.get(id)) else {
        return Vec::new();
    };
    let sections = sections_of(&list.fields);
    let place = |t: &Obj| sections.iter().position(|s| s.id == text(t, "section"));
    let open: BTreeSet<&str> = list.open.iter().map(String::as_str).collect();
    let mut tasks: Vec<&Obj> = list
        .open
        .iter()
        .filter_map(|id| view.tasks.get(id))
        .filter(|t| is_task(t) && !open.contains(text(t, "parent")))
        .collect();
    // (`None`, no section, sorts first.)
    tasks.sort_by(|a, b| {
        place(a)
            .cmp(&place(b))
            .then_with(|| cmp_utf16(text(a, "order"), text(b, "order")))
            .then_with(|| cmp_utf16(text(a, "id"), text(b, "id")))
    });
    tasks
}

fn is_task(t: &Obj) -> bool {
    text(t, "kind") != "note"
}

/// Whether task `t` (as it was or is now) can be on the watch: a note never is.
pub(super) fn concerns(t: &Obj) -> bool {
    is_task(t)
}

/// What the watch shows now. `spaces` say which lists the user owns. One they may only look at
/// (`changeable`) takes no new task.
#[must_use]
pub fn build(view: &ViewData, settings: Option<&Obj>, cx: &Cx, spaces: &[SpaceInfo]) -> Watch {
    let today = cx.today.as_str();
    let last = add_days(today, UPCOMING_DAYS);
    let mut now: Vec<&Obj> = Vec::new();
    let mut later: Vec<&Obj> = Vec::new();
    for t in view
        .lists
        .iter()
        .filter_map(|id| view.all_lists.get(id))
        .flat_map(|l| &l.open)
        .filter_map(|id| view.tasks.get(id))
        .filter(|t| is_task(t) && !truthy(t.get("someday")))
    {
        let Some(date) = first(t).and_then(|key| date_fact(t, key, today)) else {
            continue;
        };
        if date.days <= 0 {
            now.push(t);
        } else if date.date <= last {
            later.push(t);
        }
    }
    now.sort_by(|a, b| by_when(a, b));
    later.sort_by(|a, b| by_when(a, b));
    let rows = |tasks: Vec<&Obj>, max: usize| -> Vec<WatchTask> {
        tasks.into_iter().take(max).map(|t| row(t, today)).collect()
    };

    let inbox_list = view.inbox.as_ref().map(|id| WatchList {
        id: id.clone(),
        name: String::new(),
        inbox: true,
        area: None,
    });
    let others = labelled_lists(view, spaces)
        .into_iter()
        .filter(|(id, _)| changeable(view, id))
        .map(|(id, label)| WatchList {
            id,
            name: cut(&label.name, MAX_TITLE),
            inbox: false,
            area: label
                .area
                .as_deref()
                .filter(|a| !a.is_empty())
                .map(|a| match a {
                    SHARED_WITH_YOU => AreaName::SharedWithYou,
                    DEFAULT_AREA => AreaName::Default,
                    name => AreaName::Named {
                        name: cut(name, MAX_TITLE),
                    },
                }),
        });
    Watch {
        today: rows(now, MAX_TODAY),
        upcoming: rows(later, MAX_UPCOMING),
        inbox: rows(inbox(view), MAX_INBOX),
        lists: inbox_list
            .into_iter()
            .chain(others)
            .take(MAX_LISTS)
            .collect(),
        next_day_at: cx.tz.next_midnight(cx.now),
        time_format: time_format(settings),
    }
}
