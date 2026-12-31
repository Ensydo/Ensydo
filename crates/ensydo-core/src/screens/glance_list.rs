//! What a phone's widget of one place shows ([`super::ScreenKey::GlanceList`]): a list by its
//! sections, the Inbox, Today or Upcoming, and the lists such a widget can be put on
//! ([`super::ScreenKey::GlancePlaces`]).
//!
//! As the Today widget's ([`super::glance`]) it's drawn with the app closed, so the model has each
//! of the coming days as it will look when nothing changes. Only open tasks are in it, no notes,
//! and a subtask only where the list shows it away from its parent.

use std::cmp::Ordering;
use std::collections::BTreeMap;

use ensydo_kernel::dates::{add_days, compare_due};
use ensydo_kernel::js::{cmp_utf16, truthy};
use ensydo_kernel::tasks::{Obj, in_upcoming, is_note};
use ensydo_kernel::view::ViewData;
use ensydo_types::protocol::{SpaceInfo, SpaceRole};
use serde::{Deserialize, Serialize};
use serde_json::Value;

use super::Cx;
use super::arrange::{Dir, Grouping, Sorting, ViewConfig, sort_tasks};
use super::browse::{self, ListIcon};
use super::glance::{AHEAD_DAYS, GlanceTask, first, glance_task, time_format};
use super::list::{self, ListLook};
use super::routine_move::role_in;
use super::row::{DateFact, Rows, fact_on};
use super::upcoming::{GroupKind, bucket, order};

/// The most tasks a day shows; how many more there are is said ([`GlanceListDay::more`]).
pub const MAX_ROWS: usize = 200;
/// The longest name kept, in characters: it shows on one line.
const MAX_NAME: usize = 100;

/// What a widget is of.
#[derive(Debug, Clone, PartialEq, Eq, PartialOrd, Ord, Hash, Serialize, Deserialize)]
#[serde(tag = "kind", rename_all = "camelCase")]
pub enum GlancePlace {
    /// A list.
    List {
        /// Its id.
        id: String,
    },
    /// The Inbox.
    Inbox,
    /// Today, as the Today widget.
    Today,
    /// Upcoming, by day.
    Upcoming,
}

/// A heading between a widget's tasks.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(tag = "kind", rename_all = "camelCase")]
pub enum GlanceHead {
    /// A section of the list.
    Section {
        /// Its name.
        name: String,
    },
    /// A day of Upcoming (the shell words it).
    Day {
        /// The day, seen from the day it's shown on.
        day: DateFact,
    },
    /// Upcoming's tasks further away than a week.
    Later,
}

/// A line of a widget's.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(tag = "kind", rename_all = "camelCase")]
pub enum GlanceItem {
    /// A heading; there's always a task below it.
    Head {
        /// What it says.
        head: GlanceHead,
    },
    /// A task.
    Task {
        /// Which of [`GlanceList::tasks`].
        at: usize,
        /// Its date seen from that day; `None`: nothing to say.
        due: Option<DateFact>,
        /// Say `due`'s time alone: where it stands says the day already.
        #[serde(rename = "timeOnly")]
        time_only: bool,
        /// It's from an earlier day.
        late: bool,
    },
}

/// A day of the widget's.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct GlanceListDay {
    /// `YYYY-MM-DD`.
    pub date: String,
    /// What it shows, from the top.
    pub items: Vec<GlanceItem>,
    /// How many tasks there are after those shown ([`MAX_ROWS`]).
    pub more: usize,
}

/// What a widget of one place shows, today and on the days after.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct GlanceList {
    /// What it's of.
    pub place: GlancePlace,
    /// The list's name; `None` for the Inbox, Today and Upcoming, which the shell words.
    pub name: Option<String>,
    /// The list's icon; `None` for Today and Upcoming.
    pub icon: Option<ListIcon>,
    /// The list's colour as stored; `None` for none.
    pub color: Option<String>,
    /// The user may only look at the list: no +, and each of its tasks is
    /// [`GlanceTask::view_only`].
    pub view_only: bool,
    /// The tasks its days show.
    pub tasks: Vec<GlanceTask>,
    /// Today, then the next [`AHEAD_DAYS`].
    pub days: Vec<GlanceListDay>,
    /// The clock its times are shown on: the synced setting, `auto`, `24` or `12`.
    pub time_format: String,
}

/// The tasks collected for the days, each once.
struct Picked<'v> {
    /// The user's roles in the lists.
    spaces: &'v [SpaceInfo],
    at: BTreeMap<&'v str, usize>,
    tasks: Vec<GlanceTask>,
}

impl<'v> Picked<'v> {
    fn new(spaces: &'v [SpaceInfo]) -> Self {
        Self {
            spaces,
            at: BTreeMap::new(),
            tasks: Vec::new(),
        }
    }

    fn add(&mut self, t: &'v Obj) -> usize {
        let next = self.tasks.len();
        let at = *self.at.entry(text(t, "id")).or_insert(next);
        if at == next {
            self.tasks.push(glance_task(t, self.spaces));
        }
        at
    }
}

/// A day's tasks in order, each under its heading's key and heading, if it has one.
type Lines<'v> = Vec<(&'v Obj, Option<(String, GlanceHead)>)>;

fn text<'a>(o: &'a Obj, key: &str) -> &'a str {
    o.get(key).and_then(Value::as_str).unwrap_or_default()
}

fn cut(name: &str) -> String {
    name.chars().take(MAX_NAME).collect()
}

/// The list a place is of.
fn list_of<'a>(view: &'a ViewData, place: &'a GlancePlace) -> Option<&'a str> {
    match place {
        GlancePlace::List { id } => Some(id),
        GlancePlace::Inbox => view.inbox.as_deref(),
        GlancePlace::Today | GlancePlace::Upcoming => None,
    }
}

/// Whether task `t` (as it was or is now) can have a part in `place`'s widget.
pub(super) fn concerns(view: &ViewData, cx: &Cx, place: &GlancePlace, t: &Obj) -> bool {
    match place {
        GlancePlace::Today => super::glance::concerns(cx, t),
        // (A day more than today: each of the coming days has its own.)
        GlancePlace::Upcoming => !is_note(t) && first(t).is_some(),
        GlancePlace::List { .. } | GlancePlace::Inbox => {
            !is_note(t) && list_of(view, place) == Some(text(t, "listId"))
        }
    }
}

/// The widget of `place`; `None` when its list is gone: deleted, archived (out of the lists a task
/// can go to) or not shared any more.
pub(super) fn build(
    rows: &Rows<'_>,
    view: &ViewData,
    settings: Option<&Obj>,
    cx: &Cx,
    spaces: &[SpaceInfo],
    place: &GlancePlace,
) -> Option<GlanceList> {
    if *place == GlancePlace::Today {
        return Some(today(view, settings, cx, spaces));
    }
    let mut picked = Picked::new(spaces);
    let list = list_of(view, place);
    let fields = match (place, list) {
        (GlancePlace::Upcoming, _) => None,
        (_, id) => {
            let f = &view.all_lists.get(id?)?.fields;
            if truthy(f.get("deletedAt")) || truthy(f.get("archivedAt")) {
                return None;
            }
            Some(f)
        }
    };
    let in_list = match list {
        Some(id) => Some(list_lines(rows, view, cx, id)?),
        None => None,
    };
    let days = (0..=AHEAD_DAYS)
        .map(|n| {
            let date = add_days(&cx.today, f64::from(n));
            match &in_list {
                Some(lines) => lay(&mut picked, lines, &date, false),
                None => lay(&mut picked, &upcoming_lines(view, &date), &date, true),
            }
        })
        .collect();
    let stored = |key: &str| fields.map(|f| text(f, key)).filter(|v| !v.is_empty());
    let inbox = *place == GlancePlace::Inbox || (list.is_some() && list == view.inbox.as_deref());
    Some(GlanceList {
        place: place.clone(),
        name: fields.filter(|_| !inbox).map(|f| cut(text(f, "name"))),
        icon: fields.map(|_| ListIcon::of(stored("icon"), inbox)),
        color: stored("color").map(str::to_owned),
        view_only: list.is_some_and(|id| role_in(spaces, id) == SpaceRole::Viewer),
        tasks: picked.tasks,
        days,
        time_format: time_format(settings),
    })
}

/// Today's: the Today widget's rows.
fn today(view: &ViewData, settings: Option<&Obj>, cx: &Cx, spaces: &[SpaceInfo]) -> GlanceList {
    let g = super::glance::build(view, settings, cx, spaces);
    let due = super::glance::due(view, cx);
    let until = |day: &str| {
        due.iter()
            .filter_map(|t| first(t))
            .take_while(|d| text(d, "date") <= day)
            .count()
    };
    GlanceList {
        place: GlancePlace::Today,
        name: None,
        icon: None,
        color: None,
        view_only: false,
        tasks: g.tasks,
        days: g
            .days
            .into_iter()
            .map(|d| GlanceListDay {
                more: until(&d.date).saturating_sub(d.rows.len()),
                date: d.date,
                items: d
                    .rows
                    .into_iter()
                    .enumerate()
                    .map(|(at, r)| GlanceItem::Task {
                        at,
                        due: r.due,
                        time_only: !r.late,
                        late: r.late,
                    })
                    .collect(),
            })
            .collect(),
        time_format: g.time_format,
    }
}

/// A list's open tasks as its page has them by section, in the list's own sorting: pinned ones
/// first, then those without a section, then each section's under its name.
fn list_lines<'v>(rows: &Rows<'_>, view: &'v ViewData, cx: &Cx, id: &str) -> Option<Lines<'v>> {
    let stored = ViewConfig::of_record(view.all_lists.get(id)?.fields.get("view"));
    let look = ListLook {
        view: Some(ViewConfig {
            group: Grouping::Section,
            ..stored.unwrap_or(ViewConfig::LIST)
        }),
        ..ListLook::default()
    };
    let page = list::build_with(rows, view, cx, id, &look)?;
    let names: BTreeMap<&str, &str> = page
        .sections
        .iter()
        .map(|s| (s.id.as_str(), s.name.as_str()))
        .collect();
    Some(
        page.rows
            .iter()
            .filter(|r| r.depth == 0 || r.apart.is_some())
            .filter_map(|r| {
                let t = view.tasks.get(&r.task.id).filter(|t| !is_note(t))?;
                let section = r.section.as_deref().filter(|_| !r.pinned);
                let head = section.and_then(|s| {
                    let name = cut(names.get(s)?);
                    Some((s.to_owned(), GlanceHead::Section { name }))
                });
                Some((t, head))
            })
            .collect(),
    )
}

/// Upcoming as it is on `day`: pinned tasks first, as on its page, then by date.
fn upcoming_lines<'v>(view: &'v ViewData, day: &str) -> Lines<'v> {
    let mut tasks: Vec<&Obj> = view
        .lists
        .iter()
        .filter_map(|id| view.all_lists.get(id))
        .flat_map(|l| &l.open)
        .filter_map(|id| view.tasks.get(id))
        .filter(|t| !is_note(t) && in_upcoming(t, day))
        .collect();
    sort_tasks(view, &mut tasks, Sorting::Due, Dir::Asc, day);
    let (mut pinned, tasks): (Vec<_>, Vec<_>) =
        tasks.into_iter().partition(|t| truthy(t.get("pinnedAt")));
    pinned.sort_by(|a, b| cmp_utf16(text(a, "pinnedAt"), text(b, "pinnedAt")));
    let mut keyed: Vec<_> = tasks
        .into_iter()
        .map(|t| {
            let (kind, date) = bucket(t, day);
            let head = match (kind, date.as_deref()) {
                (GroupKind::Day, Some(d)) => {
                    fact_on(d, None, day).map(|day| GlanceHead::Day { day })
                }
                _ => Some(GlanceHead::Later),
            };
            let key = order(kind, date.as_deref());
            (t, head.map(|h| (key, h)))
        })
        .collect();
    keyed.sort_by(|(_, a), (_, b)| match (a, b) {
        (Some((a, _)), Some((b, _))) => cmp_utf16(a, b),
        _ => Ordering::Equal,
    });
    pinned.into_iter().map(|t| (t, None)).chain(keyed).collect()
}

/// A day's lines as items: the first [`MAX_ROWS`] tasks, a heading where it changes.
/// `coming`: Upcoming's, where a day's heading says the date.
fn lay<'v>(picked: &mut Picked<'v>, lines: &Lines<'v>, day: &str, coming: bool) -> GlanceListDay {
    let mut items = Vec::new();
    let mut under: Option<&str> = None;
    for (t, head) in lines.iter().take(MAX_ROWS) {
        let key = head.as_ref().map(|(k, _)| k.as_str());
        if key != under {
            under = key;
            if let Some((_, head)) = head {
                items.push(GlanceItem::Head { head: head.clone() });
            }
        }
        let time_only = matches!(head, Some((_, GlanceHead::Day { .. })));
        let date = if coming { next(t, day) } else { first(t) };
        let due = date.and_then(|d| {
            let time = Some(text(d, "time")).filter(|s| !s.is_empty());
            if time_only && time.is_none() {
                return None;
            }
            fact_on(text(d, "date"), time.map(str::to_owned), day)
        });
        items.push(GlanceItem::Task {
            at: picked.add(t),
            late: due.as_ref().is_some_and(|d| d.days < 0),
            due,
            time_only,
        });
    }
    GlanceListDay {
        date: day.to_owned(),
        items,
        more: lines.len().saturating_sub(MAX_ROWS),
    }
}

/// The date a task is in Upcoming for on `day`: the first of its start and its deadline that's
/// still to come.
fn next<'a>(t: &'a Obj, day: &str) -> Option<&'a Obj> {
    ["start", "deadline"]
        .into_iter()
        .filter_map(|key| t.get(key).and_then(Value::as_object))
        .filter(|d| text(d, "date") > day)
        .min_by(|a, b| compare_due(Some(a), Some(b)))
}

/// A list a widget can be put on.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct GlanceChoice {
    /// Its id.
    pub id: String,
    /// Its name as Browse shows it.
    pub name: String,
    /// Its icon.
    pub icon: ListIcon,
    /// Its colour as stored; `None` for none.
    pub color: Option<String>,
}

/// The lists of an area, or those in none.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct GlanceChoices {
    /// The area's name; `None`: Personal, or Shared with you (the shell words both).
    pub area: Option<String>,
    /// It's Shared with you.
    pub shared: bool,
    /// Its lists, in order.
    pub lists: Vec<GlanceChoice>,
}

/// What a widget can be put on, besides the Inbox, Today and Upcoming.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct GlancePlaces {
    /// There's more than one area: show their headings.
    pub headings: bool,
    /// The areas that have lists, as Browse orders them.
    pub areas: Vec<GlanceChoices>,
}

/// The lists a widget can be put on, as Browse has them.
#[must_use]
pub fn places(view: &ViewData, cx: &Cx, spaces: &[SpaceInfo]) -> GlancePlaces {
    let areas: Vec<GlanceChoices> = browse::build_with(view, cx, spaces)
        .areas
        .into_iter()
        .filter(|a| !a.lists.is_empty())
        .map(|a| GlanceChoices {
            area: a.name,
            shared: a.shared,
            lists: a
                .lists
                .into_iter()
                .map(|l| GlanceChoice {
                    id: l.id,
                    name: cut(&l.name),
                    icon: l.icon,
                    color: l.color,
                })
                .collect(),
        })
        .collect();
    GlancePlaces {
        headings: areas.len() > 1,
        areas,
    }
}
