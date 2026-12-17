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
//!   (`{"day":{"kind","date","days"}}`) and rows (`{"task":…}`). Its completed tasks aren't
//!   items (the web shows them only with the Completed chip): `doneCount` counts them. Its
//!   week's events are in the head (`events`).
//! - an area's page: each of its lists' heading (`{"sublist":{"id","name","icon","color","open"}}`)
//!   and rows (`{"row":{…ListRow}}`).
//!
//! The head's `parts` say, for each part (a list's with its `key`, an area's with its list's id), its heading, where its rows
//! are among the items, how many and how many are open: the shell lays the whole screen out (folds, counts, the sticky heading) from them,
//! and draws a row it hasn't read yet as a placeholder until its window comes.

use serde::Serialize;
use serde_json::Value;

use super::Screen;
use super::area::{AreaPart, AreaScreen};
use super::arrange::GroupKey;
use super::browse::ListIcon;
use super::list::{DoneMode, ListRow, ListScreen, PartHead};
use super::row::{Row, TaskRow};
use super::upcoming::{GroupKind, Upcoming};
use super::views::ViewScreen;
use crate::features::batch::DropDay;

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
    /// The Completed section's heading.
    Done {
        /// How many it holds.
        count: usize,
    },
    /// A list's row.
    Row(&'a ListRow),
    /// A view's or the Completed section's row.
    Task(&'a TaskRow),
}

/// A part's rows.
#[derive(Clone, Copy)]
enum Rows<'a> {
    List(&'a [ListRow]),
    Tasks(&'a [Row]),
}

impl Rows<'_> {
    const fn len(self) -> usize {
        match self {
            Self::List(r) => r.len(),
            Self::Tasks(t) => t.len(),
        }
    }

    /// Its open tasks (top-level ones, in a list).
    fn open(self) -> usize {
        match self {
            Self::List(r) => r.iter().filter(|r| r.depth == 0 && !r.task.done).count(),
            Self::Tasks(t) => t.iter().filter(|t| !t.done).count(),
        }
    }
}

/// A heading (or none) and its rows.
struct Seg<'a> {
    key: Option<&'a str>,
    head: Option<Item<'a>>,
    rows: Rows<'a>,
    open: usize,
}

impl<'a> Seg<'a> {
    fn new(head: Option<Item<'a>>, rows: Rows<'a>) -> Self {
        Self {
            key: None,
            head,
            rows,
            open: rows.open(),
        }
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
}

fn list_segments(l: &ListScreen) -> Vec<Seg<'_>> {
    l.parts
        .iter()
        .map(|p| Seg {
            key: Some(p.key.as_str()),
            head: p.head.as_ref().map(Item::Head),
            rows: Rows::List(&p.rows),
            open: p.open as usize,
        })
        .collect()
}

fn area_segments(a: &AreaScreen) -> Vec<Seg<'_>> {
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
        })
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
    out
}

fn segments(screen: &Screen) -> Option<Vec<Seg<'_>>> {
    match screen {
        Screen::List(l) => Some(list_segments(l)),
        Screen::View(v) => Some(view_segments(v)),
        Screen::Upcoming(u) => Some(upcoming_segments(u)),
        Screen::Area(a) => Some(area_segments(a)),
        _ => None,
    }
}

/// Long screen `screen`'s parts; `None` for any other screen.
#[must_use]
pub fn parts(screen: &Screen) -> Option<Vec<Part<'_>>> {
    let mut at = 0;
    Some(
        segments(screen)?
            .into_iter()
            .map(|s| {
                let first = at + usize::from(s.head.is_some());
                at += s.len();
                Part {
                    key: s.key,
                    head: s.head,
                    at: first,
                    rows: s.rows.len(),
                    open: s.open,
                }
            })
            .collect(),
    )
}

/// Whether the shell reads `screen` by windows.
#[must_use]
pub const fn is_long(screen: &Screen) -> bool {
    matches!(
        screen,
        Screen::List(_) | Screen::View(_) | Screen::Upcoming(_) | Screen::Area(_)
    )
}

/// The items of long screen `screen` in `from..to` (within its items), and how many it has;
/// `None` for any other screen.
#[must_use]
pub fn items(screen: &Screen, from: usize, to: usize) -> Option<(usize, Vec<Item<'_>>)> {
    let segments = segments(screen)?;
    let count = segments.iter().map(Seg::len).sum();
    let mut out = Vec::new();
    let mut at = 0;
    for s in &segments {
        if let Some(head) = s.head {
            if (from..to).contains(&at) {
                out.push(head);
            }
            at += 1;
        }
        let len = s.rows.len();
        let (lo, hi) = (from.max(at), to.min(at + len));
        if lo < hi {
            let range = lo - at..hi - at;
            match s.rows {
                Rows::List(r) => out.extend(r.get(range).into_iter().flatten().map(Item::Row)),
                Rows::Tasks(t) => out.extend(
                    t.get(range)
                        .into_iter()
                        .flatten()
                        .map(|t| Item::Task(t.as_ref())),
                ),
            }
        }
        at += len;
        if at >= to {
            break;
        }
    }
    Some((count, out))
}

/// Long screen `screen`'s JSON for the shell: its head with `count`, its `parts`, `doneCount`
/// (its completed tasks), `from` and the `items` in `window`; `None` for any other screen.
///
/// # Errors
/// When it can't be written (it always can: plain values).
pub fn json(screen: &Screen, window: (u32, u32)) -> Option<serde_json::Result<String>> {
    let (from, to) = (window.0 as usize, window.1 as usize);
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
            filters: l.filters.clone(),
            layout: l.layout,
            routines: l.routines.clone(),
            today: l.today.clone(),
            next_day_at: l.next_day_at,
            move_targets: l.move_targets.clone(),
        })),
        Screen::View(v) => Screen::View(Box::new(ViewScreen {
            groups: Vec::new(),
            done: Vec::new(),
            view: v.view.clone(),
            name: v.name.clone(),
            options: v.options.clone(),
            offers_done: v.offers_done,
        })),
        Screen::Upcoming(u) => Screen::Upcoming(Box::new(Upcoming {
            today: u.today.clone(),
            pinned: Vec::new(),
            groups: Vec::new(),
            done: Vec::new(),
            events: u.events.clone(),
            empty: u.empty.clone(),
        })),
        Screen::Area(a) => Screen::Area(Box::new(AreaScreen {
            lists: Vec::new(),
            id: a.id.clone(),
            name: a.name.clone(),
            icon: a.icon.clone(),
            color: a.color.clone(),
        })),
        _ => return None,
    };
    let (count, items) = items(screen, from, to)?;
    let parts = parts(screen)?;
    let done = match screen {
        Screen::List(l) => l.done.len(),
        Screen::View(v) => v.done.len(),
        Screen::Upcoming(u) => u.done.len(),
        _ => 0,
    };
    Some((|| {
        let mut head = serde_json::to_value(head)?;
        if let Value::Object(o) = &mut head {
            for all in ["rows", "groups", "done", "parts", "pinned", "lists"] {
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
