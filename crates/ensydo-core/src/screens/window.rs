//! A long screen as the shell reads it (iwSTm6K1): a list's, a view's or an area's head (everything but its
//! rows) with `count`, its items in order (headings and rows, as one flat list), and only the
//! items of the window the shell draws ([`super::Event::Window`]). Writing, copying and reading
//! a change to a list of thousands then costs the window, whatever the list's size.
//!
//! The items, in the order the shell draws them:
//! - a list: each of its [`ListPart`]s, its heading if it has one (`{"head":{…PartHead}}`) and
//!   its rows (`{"row":{…ListRow}}`);
//! - a view: each group's heading (`{"group":{"key","listName"}}`) and rows
//!   (`{"task":{…TaskRow}}`), then, with completed tasks in their section, its heading
//!   (`{"done":{"count"}}`) and rows (`{"task":…}`);
//! - Upcoming: its pinned tasks under a pinned group's heading, then each group's heading
//!   (by date `{"day":{"kind","date","days"}}`, else a view's `{"group":{"key","listName"}}`)
//!   and rows (`{"task":…}`). Its completed tasks are items only with the Completed chip on
//!   Section (`{"done":{"count"}}`, as a view's); `doneCount` counts them. Its week's events are
//!   in the head (`events`).
//! - an area's page: each of its lists' heading (`{"sublist":{"id","name","icon","color","open"}}`)
//!   and rows (`{"row":{…ListRow}}`).
//! - Today: its pinned tasks under a pinned group's heading, its overdue ones under
//!   `{"heading":{"name":"overdue"}}` (after the evening when View options put Overdue at the
//!   bottom), the day's groups (a list's under `{"todayList":{"listId","name","icon","color",
//!   "inbox"}}`, another grouping's under `{"group":{"key","listName"}}`), this evening's under
//!   `{"heading":{"name":"evening"}}` and, with the Completed chip on Section, those completed
//!   today under `{"done":{"count"}}`, each row a `{"task":…}`. Its routines and events stay in
//!   the head (zQK6zDIE).
//! - Notes: each group's heading (`{"group":{"key","listName"}}`) and its notes
//!   (`{"note":{…NoteRow}}`) (zQK6zDIE).
//!
//! The head's `parts` say, for each part (a list's with its `key`, an area's with its list's id), its heading, where its rows
//! are among the items, how many and how many are open: the shell lays the whole screen out (folds, counts, the sticky heading) from them,
//! and draws a row it hasn't read yet as a placeholder until its window comes. A Completed
//! section with won't-do tasks counts them apart (`completed`, [`Completed`]) and holds only the
//! kind the shell asked for ([`Window::done`]). Its `filters` have
//! the first [`TAGS`] tags and the chosen ones; all of them while the shell's Tags sheet is open.

use serde::{Deserialize, Serialize};
use serde_json::Value;

use super::Screen;
use super::area::{AreaPart, AreaScreen};
use super::arrange::{GroupKey, OverduePlace};
use super::browse::ListIcon;
use super::list::{DoneMode, ListRow, ListScreen, PartHead};
use super::list_filter::ListFilters;
use super::notes::{NoteRow, NotesScreen};
use super::row::{Row, TaskRow};
use super::today::Today;
use super::upcoming::{GroupKind, Upcoming};
use super::views::ViewScreen;
use crate::features::batch::{DropDay, TodayDrop};

/// How many tags a head's filter offers while the Tags chip's sheet is closed, besides the chosen
/// ones: what the chip says and the sheet's first screen. An account can have thousands, so all
/// of them cross only while the sheet is open ([`Window::all_tags`]).
pub const TAGS: usize = 30;

/// Which of its tasks a Completed section shows (`DoneSection.svelte`'s chips): only while it has
/// won't-do ones, else all of them whatever was picked.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum DoneKind {
    /// All of them.
    #[default]
    All,
    /// Those done.
    Done,
    /// Those that won't be done.
    Wontdo,
}

impl DoneKind {
    const fn shows(self, cancelled: bool) -> bool {
        match self {
            Self::All => true,
            Self::Done => !cancelled,
            Self::Wontdo => cancelled,
        }
    }
}

/// A Completed section's tasks counted apart, when some of them won't be done.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Completed {
    /// How many are done.
    pub done: usize,
    /// How many won't be done.
    pub wontdo: usize,
    /// Which of them its rows are.
    pub kind: DoneKind,
}

/// What the shell draws of a long screen ([`super::Event::Window`]).
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Window {
    /// The first item.
    pub from: u32,
    /// After the last.
    pub to: u32,
    /// Every tag the filter offers, for the open sheet; else the first [`TAGS`] and the chosen.
    pub all_tags: bool,
    /// Which of its tasks its Completed section shows.
    pub done: DoneKind,
}

/// The pinned group's key, for Upcoming's pinned tasks' heading.
static PINNED: GroupKey = GroupKey::Pinned;

/// An item of a long screen.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase", rename_all_fields = "camelCase")]
pub enum Item<'a> {
    /// A list's part's heading.
    Head(&'a PartHead),
    /// A group's heading.
    Group {
        /// Which.
        key: &'a GroupKey,
        /// A list's group: the list's name.
        list_name: Option<&'a str>,
    },
    /// An Upcoming group's heading (`dueBucket`'s).
    Day {
        /// Which.
        kind: GroupKind,
        /// A day's date, `YYYY-MM-DD`.
        date: Option<&'a str>,
        /// A day's distance from today (1 is tomorrow).
        days: Option<i64>,
        /// What a task let go on it gets (batch `dropDay`).
        drop: Option<&'a DropDay>,
    },
    /// An area's list's heading, on the area's page ([`AreaPart`] without its rows).
    Sublist {
        /// The list's id (the heading opens it).
        id: &'a str,
        /// Its name as shown in the area.
        name: &'a str,
        /// Its icon.
        icon: &'a ListIcon,
        /// Its colour as stored, `None` for none.
        color: Option<&'a str>,
        /// Its open top-level tasks.
        open: u32,
    },
    /// A heading of Today's: `overdue`, `evening`.
    Heading {
        /// Which.
        name: &'static str,
    },
    /// Today's list's heading ([`super::today::TodayList`]).
    TodayList {
        /// The list's id.
        list_id: &'a str,
        /// Its name.
        name: &'a str,
        /// Its icon.
        icon: &'a ListIcon,
        /// Its colour as stored, `None` for none.
        color: Option<&'a str>,
        /// It's the Inbox.
        inbox: bool,
        /// What a task let go on it gets (batch `dropToday`).
        drop: Option<&'a TodayDrop>,
    },
    /// The Completed section's heading.
    Done {
        /// How many it holds.
        count: usize,
    },
    /// A list's row.
    Row(&'a ListRow),
    /// A view's or the Completed section's row.
    Task(&'a TaskRow),
    /// A note's row on Notes.
    Note(&'a NoteRow),
}

/// A part's rows.
enum Rows<'a> {
    List(&'a [ListRow]),
    Tasks(&'a [Row]),
    Plain(&'a [TaskRow]),
    Notes(&'a [NoteRow]),
    /// Those of a Completed section's of the picked kind.
    Picked(Vec<Item<'a>>),
}

impl<'a> Rows<'a> {
    const fn len(&self) -> usize {
        match self {
            Self::List(r) => r.len(),
            Self::Tasks(t) => t.len(),
            Self::Plain(t) => t.len(),
            Self::Notes(n) => n.len(),
            Self::Picked(p) => p.len(),
        }
    }

    /// Its open tasks (top-level ones, in a list).
    fn open(&self) -> usize {
        match self {
            Self::List(r) => r.iter().filter(|r| r.depth == 0 && !r.task.done).count(),
            Self::Tasks(t) => t.iter().filter(|t| !t.done).count(),
            Self::Plain(t) => t.iter().filter(|t| !t.done).count(),
            Self::Notes(n) => n.iter().filter(|n| !n.row.done).count(),
            Self::Picked(_) => 0,
        }
    }

    /// Its rows in `range` as items.
    fn items(&self, range: std::ops::Range<usize>, out: &mut Vec<Item<'a>>) {
        match self {
            Self::List(r) => out.extend(r.get(range).into_iter().flatten().map(Item::Row)),
            Self::Tasks(t) => out.extend(
                t.get(range)
                    .into_iter()
                    .flatten()
                    .map(|t| Item::Task(t.as_ref())),
            ),
            Self::Plain(t) => out.extend(t.get(range).into_iter().flatten().map(Item::Task)),
            Self::Notes(n) => out.extend(n.get(range).into_iter().flatten().map(Item::Note)),
            Self::Picked(p) => out.extend(p.get(range).into_iter().flatten()),
        }
    }

    /// Whether each of a Completed section's rows won't be done.
    fn cancelled(&self) -> Vec<bool> {
        match self {
            Self::List(r) => r.iter().map(|r| r.task.cancelled).collect(),
            Self::Tasks(t) => t.iter().map(|t| t.cancelled).collect(),
            Self::Plain(t) => t.iter().map(|t| t.cancelled).collect(),
            Self::Notes(_) | Self::Picked(_) => Vec::new(),
        }
    }
}

/// A heading (or none) and its rows.
struct Seg<'a> {
    key: Option<&'a str>,
    head: Option<Item<'a>>,
    rows: Rows<'a>,
    open: usize,
    completed: Option<Completed>,
}

impl<'a> Seg<'a> {
    fn new(head: Option<Item<'a>>, rows: Rows<'a>) -> Self {
        Self {
            key: None,
            head,
            open: rows.open(),
            rows,
            completed: None,
        }
    }

    /// A Completed section with won't-do tasks counts them apart and holds those of `kind`.
    fn picked(mut self, kind: DoneKind) -> Self {
        if !matches!(
            self.head,
            Some(Item::Done { .. } | Item::Head(PartHead::Completed))
        ) {
            return self;
        }
        let cancelled = self.rows.cancelled();
        let wontdo = cancelled.iter().filter(|c| **c).count();
        if wontdo == 0 {
            return self;
        }
        self.completed = Some(Completed {
            done: cancelled.len() - wontdo,
            wontdo,
            kind,
        });
        if kind != DoneKind::All {
            let mut all = Vec::with_capacity(cancelled.len());
            self.rows.items(0..cancelled.len(), &mut all);
            self.rows = Rows::Picked(
                all.into_iter()
                    .zip(cancelled)
                    .filter_map(|(row, c)| kind.shows(c).then_some(row))
                    .collect(),
            );
        }
        self
    }

    const fn len(&self) -> usize {
        self.head.is_some() as usize + self.rows.len()
    }
}

/// A part of a long screen as the shell lays it out, so it can lay out the whole screen from the
/// head and fill in the window's rows: its heading (none for a list's pinned rows and those
/// without a section), where its rows start among the items, how many and how many are open.
#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Part<'a> {
    /// A list's part's key ([`super::list::ListPart::key`]); an area's part's list's id.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub key: Option<&'a str>,
    /// Its heading (also the item before `at`).
    pub head: Option<Item<'a>>,
    /// Its first row's index among the items.
    pub at: usize,
    /// How many rows.
    pub rows: usize,
    /// How many of them are open (a list's: its heading's count).
    pub open: usize,
    /// A Completed section's with won't-do tasks: how many of each, and which are shown.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub completed: Option<Completed>,
}

fn list_segments(l: &ListScreen) -> Vec<Seg<'_>> {
    l.parts
        .iter()
        .map(|p| Seg {
            key: Some(p.key.as_str()),
            head: p.head.as_ref().map(Item::Head),
            rows: Rows::List(&p.rows),
            open: p.open as usize,
            completed: None,
        })
        .collect()
}

/// An area's Completed section's heading.
static COMPLETED: PartHead = PartHead::Completed;

fn area_segments(a: &AreaScreen) -> Vec<Seg<'_>> {
    let done = (!a.done.is_empty()).then(|| Seg {
        key: Some("done"),
        head: Some(Item::Head(&COMPLETED)),
        rows: Rows::List(&a.done),
        open: 0,
        completed: None,
    });
    a.lists
        .iter()
        .map(|p: &AreaPart| Seg {
            key: Some(p.id.as_str()),
            head: Some(Item::Sublist {
                id: &p.id,
                name: &p.name,
                icon: &p.icon,
                color: p.color.as_deref(),
                open: p.open,
            }),
            rows: Rows::List(&p.rows),
            open: p.open as usize,
            completed: None,
        })
        .chain(done)
        .collect()
}

fn view_segments(v: &ViewScreen) -> Vec<Seg<'_>> {
    let mut out = Vec::new();
    for g in &v.groups {
        let head = Item::Group {
            key: &g.key,
            list_name: g.list_name.as_deref(),
        };
        out.push(Seg::new(Some(head), Rows::Tasks(&g.rows)));
    }
    if v.options.done_mode == DoneMode::Section {
        let head = Item::Done {
            count: v.done.len(),
        };
        out.push(Seg::new(Some(head), Rows::Tasks(&v.done)));
    }
    out
}

fn upcoming_segments(u: &Upcoming) -> Vec<Seg<'_>> {
    let mut out = Vec::new();
    if !u.pinned.is_empty() {
        let head = Item::Group {
            key: &PINNED,
            list_name: None,
        };
        out.push(Seg::new(Some(head), Rows::Tasks(&u.pinned)));
    }
    for g in &u.groups {
        let head = Item::Day {
            kind: g.kind,
            date: g.date.as_deref(),
            days: g.days,
            drop: g.drop.as_ref(),
        };
        out.push(Seg::new(Some(head), Rows::Tasks(&g.rows)));
    }
    for g in &u.parts {
        let head = Item::Group {
            key: &g.key,
            list_name: g.list_name.as_deref(),
        };
        out.push(Seg::new(Some(head), Rows::Tasks(&g.rows)));
    }
    if u.options.done_mode == DoneMode::Section {
        let head = Item::Done {
            count: u.done.len(),
        };
        out.push(Seg::new(Some(head), Rows::Tasks(&u.done)));
    }
    out
}

fn today_segments<'a>(t: &'a Today) -> Vec<Seg<'a>> {
    let mut out = Vec::new();
    let mut part = |head, rows: &'a [TaskRow]| {
        if !rows.is_empty() {
            out.push(Seg::new(Some(head), Rows::Plain(rows)));
        }
    };
    let overdue = Item::Heading { name: "overdue" };
    let at_bottom = t.options.view.overdue == Some(OverduePlace::Bottom);
    part(
        Item::Group {
            key: &PINNED,
            list_name: None,
        },
        &t.pinned,
    );
    if !at_bottom {
        part(overdue, &t.overdue);
    }
    for g in &t.groups {
        let head = match &g.list {
            Some(l) => Item::TodayList {
                list_id: &l.list_id,
                name: &l.name,
                icon: &l.icon,
                color: l.color.as_deref(),
                inbox: l.inbox,
                drop: g.drop.as_ref(),
            },
            None => Item::Group {
                key: &g.key,
                list_name: None,
            },
        };
        part(head, &g.rows);
    }
    part(Item::Heading { name: "evening" }, &t.evening);
    if at_bottom {
        part(overdue, &t.overdue);
    }
    if t.options.done_mode == DoneMode::Section {
        part(
            Item::Done {
                count: t.done.len(),
            },
            &t.done,
        );
    }
    out
}

fn notes_segments(n: &NotesScreen) -> Vec<Seg<'_>> {
    n.groups
        .iter()
        .map(|g| {
            let head = Item::Group {
                key: &g.key,
                list_name: g.list_name.as_deref(),
            };
            Seg::new(Some(head), Rows::Notes(&g.rows))
        })
        .collect()
}

fn segments(screen: &Screen, done: DoneKind) -> Option<Vec<Seg<'_>>> {
    let segments = match screen {
        Screen::List(l) => Some(list_segments(l)),
        Screen::View(v) => Some(view_segments(v)),
        Screen::Upcoming(u) => Some(upcoming_segments(u)),
        Screen::Area(a) => Some(area_segments(a)),
        Screen::Today(t) => Some(today_segments(t)),
        Screen::Notes(n) => Some(notes_segments(n)),
        _ => None,
    }?;
    Some(segments.into_iter().map(|s| s.picked(done)).collect())
}

/// `segments`' parts.
fn parts<'a>(segments: &[Seg<'a>]) -> Vec<Part<'a>> {
    let mut at = 0;
    segments
        .iter()
        .map(|s| {
            let first = at + usize::from(s.head.is_some());
            at += s.len();
            Part {
                key: s.key,
                head: s.head,
                at: first,
                rows: s.rows.len(),
                open: s.open,
                completed: s.completed,
            }
        })
        .collect()
}

/// Whether the shell reads `screen` by windows.
#[must_use]
pub const fn is_long(screen: &Screen) -> bool {
    matches!(
        screen,
        Screen::List(_)
            | Screen::View(_)
            | Screen::Upcoming(_)
            | Screen::Area(_)
            | Screen::Today(_)
            | Screen::Notes(_)
    )
}

/// The items of `segments` in `from..to` (within their items), and how many they have.
fn items<'a>(segments: &[Seg<'a>], from: usize, to: usize) -> (usize, Vec<Item<'a>>) {
    let count = segments.iter().map(Seg::len).sum();
    let mut out = Vec::new();
    let mut at = 0;
    for s in segments {
        if let Some(head) = s.head {
            if (from..to).contains(&at) {
                out.push(head);
            }
            at += 1;
        }
        let len = s.rows.len();
        let (lo, hi) = (from.max(at), to.min(at + len));
        if lo < hi {
            s.rows.items(lo - at..hi - at, &mut out);
        }
        at += len;
        if at >= to {
            break;
        }
    }
    (count, out)
}

/// Long screen `screen`'s JSON for the shell: its head with `count`, its `parts`, `doneCount`
/// (its completed tasks; a view's before its filter), `from` and the `items` in `window`; `None` for any other screen.
///
/// # Errors
/// When it can't be written (it always can: plain values).
pub fn json(screen: &Screen, window: Window) -> Option<serde_json::Result<String>> {
    let (from, to) = (window.from as usize, window.to as usize);
    let filters = |f: &ListFilters| {
        if window.all_tags {
            f.clone()
        } else {
            f.with_tags_up_to(TAGS)
        }
    };
    let head = match screen {
        Screen::List(l) => Screen::List(Box::new(ListScreen {
            rows: Vec::new(),
            groups: Vec::new(),
            done: Vec::new(),
            parts: Vec::new(),
            id: l.id.clone(),
            name: l.name.clone(),
            description: l.description.clone(),
            inbox: l.inbox,
            can_add_section: l.can_add_section,
            icon: l.icon.clone(),
            color: l.color.clone(),
            archived: l.archived,
            trashed: l.trashed,
            options: l.options.clone(),
            sections: l.sections.clone(),
            done_subtasks: l.done_subtasks,
            progress: l.progress,
            filters: filters(&l.filters),
            layout: l.layout,
            routines: l.routines.clone(),
            today: l.today.clone(),
            next_day_at: l.next_day_at,
            area: l.area,
            move_targets: l.move_targets.clone(),
            notify: l.notify.clone(),
            member: l.member,
            tour: l.tour,
            link: l.link,
            notebook: l.notebook,
            shopping: l.shopping,
            often: l.often.clone(),
        })),
        Screen::View(v) => Screen::View(Box::new(ViewScreen {
            groups: Vec::new(),
            done: Vec::new(),
            view: v.view.clone(),
            name: v.name.clone(),
            description: v.description.clone(),
            options: v.options.clone(),
            offers_done: v.offers_done,
            tag_color: v.tag_color.clone(),
            filters: filters(&v.filters),
            done_count: v.done_count,
            chips: super::list_chips::Chips::default(),
        })),
        Screen::Upcoming(u) => Screen::Upcoming(Box::new(Upcoming {
            today: u.today.clone(),
            options: u.options.clone(),
            pinned: Vec::new(),
            groups: Vec::new(),
            parts: Vec::new(),
            done: Vec::new(),
            events: u.events.clone(),
            empty: u.empty.clone(),
            filters: filters(&u.filters),
            done_count: u.done_count,
            chips: super::list_chips::Chips::default(),
        })),
        Screen::Area(a) => Screen::Area(Box::new(AreaScreen {
            lists: Vec::new(),
            done: Vec::new(),
            done_mode: a.done_mode,
            done_total: a.done_total,
            id: a.id.clone(),
            name: a.name.clone(),
            icon: a.icon.clone(),
            color: a.color.clone(),
            layout: a.layout,
            options: a.options.clone(),
        })),
        Screen::Today(t) => Screen::Today(Box::new(Today {
            today: t.today.clone(),
            next_day_at: t.next_day_at,
            options: t.options.clone(),
            pinned: Vec::new(),
            overdue: Vec::new(),
            groups: Vec::new(),
            evening: Vec::new(),
            done: Vec::new(),
            routines: t.routines.clone(),
            events: t.events.clone(),
            empty: t.empty.clone(),
            reschedule: t.reschedule,
            filters: filters(&t.filters),
            done_count: t.done_count,
        })),
        Screen::Notes(n) => Screen::Notes(Box::new(NotesScreen {
            options: n.options.clone(),
            groups: Vec::new(),
            next_change_at: n.next_change_at,
            filters: filters(&n.filters),
        })),
        _ => return None,
    };
    let segments = segments(screen, window.done)?;
    let (count, items) = items(&segments, from, to);
    let parts = parts(&segments);
    let done = match screen {
        Screen::List(l) => l.done.len(),
        Screen::View(v) => v.done_count as usize,
        Screen::Upcoming(u) => u.done_count as usize,
        Screen::Today(t) => t.done_count as usize,
        Screen::Area(a) => a.done.len(),
        _ => 0,
    };
    Some((|| {
        let mut head = serde_json::to_value(head)?;
        if let Value::Object(o) = &mut head {
            for all in [
                "rows", "groups", "done", "parts", "pinned", "lists", "overdue", "evening",
            ] {
                o.remove(all);
            }
            o.insert("count".into(), count.into());
            o.insert("parts".into(), serde_json::to_value(parts)?);
            o.insert("doneCount".into(), done.into());
            o.insert("from".into(), from.min(count).into());
            o.insert("items".into(), serde_json::to_value(items)?);
        }
        serde_json::to_string(&head)
    })())
}
