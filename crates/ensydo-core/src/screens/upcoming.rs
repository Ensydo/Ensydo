//! Upcoming (`apps/web` `model.svelte.ts`, the TS core's `tasks.ts` `upcomingTasks` and
//! `doneTasks`, `arrange.ts` `arrangeUnpinned` and `dueBucket` with the default config
//! `{ group: 'due', sort: 'due' }`). The web projects no repeats here. Above the tasks, the
//! external calendars' events of the week (`ScheduleBlock` with `days={7}`), by day:
//! [`super::calendars::UpcomingEvents`], set by the screens from what's parsed.

use ensydo_kernel::dates::add_days;
use ensydo_kernel::js::{cmp_utf16, truthy};
use ensydo_kernel::tasks::{
    Obj, When, in_upcoming, missed_deadline, newest_done, pinned_tasks, when_of,
};
use ensydo_kernel::view::ViewData;
use serde::{Deserialize, Serialize};

use super::Cx;
use super::arrange::{
    Dir, GroupKey, Grouping, SORTINGS, Sorting, ViewConfig, arrange_unpinned, sort_tasks,
};
use super::list::{DoneMode, ListLook, ListOptions};
use super::list_chips::Chips;
use super::list_filter::{ListFilters, count_of, shown_done, view_filters};
use super::row::{Row, Rows, days_between, list_name};
use super::today::done_mode;
use super::views::{VIEW_GROUPINGS, ViewGroup, ViewPicks};
use crate::features::batch::DropDay;

/// What a group of Upcoming is.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum GroupKind {
    /// A missed deadline (`dueBucket`'s `overdue`).
    Overdue,
    /// A day within the week (today plus 6 at most): `date` and `days` are set.
    Day,
    /// Further away than the week.
    Later,
    /// Without a date.
    None,
}

/// One group of Upcoming (`dueBucket`).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DayGroup {
    /// Which.
    pub kind: GroupKind,
    /// A day group's date, `YYYY-MM-DD`.
    pub date: Option<String>,
    /// A day group's distance from today (1 is tomorrow).
    pub days: Option<i64>,
    /// Its tasks.
    pub rows: Vec<Row>,
    /// What a task let go on it gets (batch `dropDay`); `None`: Overdue takes no drop.
    pub drop: Option<DropDay>,
}

/// What Upcoming shows.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Upcoming {
    /// The date, `YYYY-MM-DD`.
    pub today: String,
    /// View options as they apply (this device's for Upcoming, [`UPCOMING_CONFIG`] until chosen).
    pub options: ListOptions,
    /// Pinned tasks, by when they were pinned (`arrange`'s Pinned group, above the others).
    pub pinned: Vec<Row>,
    /// Grouped by date (`options.group` `due`): the groups in the web's order: overdue, the
    /// days, later, no date. Empty under another grouping.
    pub groups: Vec<DayGroup>,
    /// Grouped otherwise (none, list, priority, tag): the groups as a view's. Empty by date.
    #[serde(default)]
    pub parts: Vec<ViewGroup>,
    /// Completed tasks that were in Upcoming (`doneTasks(view, inUpcoming)`), newest first:
    /// what the Completed chip counts; in their own section with [`DoneMode::Section`], among
    /// the others with [`DoneMode::Inline`].
    pub done: Vec<Row>,
    /// The external calendars' events of the week (those with `inToday`): under their days grouped
    /// by date, else a Schedule after the groups ([`set_events`]).
    #[serde(default)]
    pub events: super::calendars::UpcomingEvents,
    /// The groups a drag shows besides `groups`: every day of the week from today, Later and
    /// No date that has no tasks (`groupSlots` and `withEmptyGroups`), each with where it goes.
    /// Grouped by date only.
    pub empty: Vec<EmptyGroup>,
    /// What the filter bar offers (Assigned to and Tags), of the tasks before the filter.
    #[serde(default)]
    pub filters: ListFilters,
    /// How many completed tasks there are before the filter: the Completed chip's count.
    #[serde(default)]
    pub done_count: u32,
    /// The tasks counted for `filters`, to patch them.
    #[serde(skip)]
    pub(super) chips: Chips,
}

/// A group of Upcoming without tasks, shown while a task is dragged so it can be dropped there.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct EmptyGroup {
    /// Which ([`GroupKind::Day`], [`GroupKind::Later`] or [`GroupKind::None`]).
    pub kind: GroupKind,
    /// A day's date, `YYYY-MM-DD`.
    pub date: Option<String>,
    /// A day's distance from today (0 is today).
    pub days: Option<i64>,
    /// What a task let go on it gets (batch `dropDay`).
    pub drop: Option<DropDay>,
    /// It goes before the part at `before`, the parts being the Pinned group (when there are
    /// pinned tasks) and then `groups`: after the last one when that's how many there are.
    pub before: u32,
}

/// What a drop on a group gets (`groupChanges` by due date): a day its date, Later and No date
/// theirs; Overdue none.
pub(super) fn drop_of(kind: GroupKind, date: Option<&str>) -> Option<DropDay> {
    match kind {
        GroupKind::Overdue => None,
        GroupKind::Day => date.map(|d| DropDay::On(d.to_owned())),
        GroupKind::Later => Some(DropDay::Later),
        GroupKind::None => Some(DropDay::None),
    }
}

/// Sets `u`'s week of `events`. Grouped by date, each day's events go under that day's group
/// (a day with events and no tasks gets a group of its own, which goes again with them), so they
/// read in date order with the tasks (6zRmgfRH); grouped otherwise they stay a Schedule of their
/// own after the groups (Overdue still first).
pub(super) fn set_events(u: &mut Upcoming, mut events: super::calendars::UpcomingEvents) {
    if u.options.group != Grouping::Due {
        u.events = events;
        return;
    }
    events.by_day = true;
    let dates = |e: &super::calendars::UpcomingEvents| -> Vec<String> {
        e.days.iter().map(|d| d.date.clone()).collect()
    };
    if u.events.by_day && dates(&u.events) == dates(&events) {
        // The same days (an event ended): the groups stay as they are.
        u.events = events;
        return;
    }
    u.groups.retain(|g| !g.rows.is_empty());
    for d in &events.days {
        let key = order(GroupKind::Day, Some(&d.date));
        let have = |g: &DayGroup| order(g.kind, g.date.as_deref());
        let at = u
            .groups
            .partition_point(|g| cmp_utf16(&have(g), &key).is_lt());
        if u.groups.get(at).is_some_and(|g| have(g) == key) {
            continue;
        }
        u.groups.insert(
            at,
            DayGroup {
                kind: GroupKind::Day,
                date: Some(d.date.clone()),
                days: Some(d.days),
                rows: Vec::new(),
                drop: drop_of(GroupKind::Day, Some(&d.date)),
            },
        );
    }
    u.empty = empty_groups(&u.groups, !u.pinned.is_empty(), &u.today);
    u.events = events;
}

/// Whether group `g` of `u` stays without tasks: a day of its events.
pub(super) fn keeps_empty(u: &Upcoming, g: &DayGroup) -> bool {
    u.events.by_day
        && g.kind == GroupKind::Day
        && u.events
            .days
            .iter()
            .any(|d| g.date.as_deref() == Some(d.date.as_str()))
}

/// [`Upcoming::empty`] for `groups` (in their order) on `today`, below the Pinned group when
/// `pinned`: `withEmptyGroups` of `groupSlots` (today and the 6 days after it, Later, No date).
pub(super) fn empty_groups(groups: &[DayGroup], pinned: bool, today: &str) -> Vec<EmptyGroup> {
    let mut slots: Vec<(GroupKind, Option<String>)> = (0..7)
        .map(|n| (GroupKind::Day, Some(add_days(today, f64::from(n)))))
        .collect();
    slots.push((GroupKind::Later, None));
    slots.push((GroupKind::None, None));
    let key = |kind: GroupKind, date: Option<&str>| order(kind, date);
    let have: Vec<String> = groups
        .iter()
        .map(|g| key(g.kind, g.date.as_deref()))
        .collect();
    let mut out = Vec::new();
    let mut next = 0;
    let put = |out: &mut Vec<EmptyGroup>, s: &(GroupKind, Option<String>), before: usize| {
        if !have.contains(&key(s.0, s.1.as_deref())) {
            out.push(EmptyGroup {
                kind: s.0,
                date: s.1.clone(),
                days: s.1.as_deref().and_then(|d| days_between(today, d)),
                drop: drop_of(s.0, s.1.as_deref()),
                before: u32::try_from(before + usize::from(pinned)).unwrap_or(u32::MAX),
            });
        }
    };
    for (gi, k) in have.iter().enumerate() {
        if let Some(at) = slots.iter().position(|s| key(s.0, s.1.as_deref()) == *k) {
            for s in slots.get(next..at).unwrap_or_default() {
                put(&mut out, s, gi);
            }
            next = next.max(at + 1);
        }
    }
    for s in slots.get(next..).unwrap_or_default() {
        put(&mut out, s, have.len());
    }
    out
}

/// `dueBucket`: the group key (its `order` is the position: overdue, days by date, later, none)
/// of a task: kind, date.
pub(super) fn bucket(t: &Obj, today: &str) -> (GroupKind, Option<String>) {
    if missed_deadline(t, today) {
        return (GroupKind::Overdue, None);
    }
    let date = match when_of(t, today) {
        When::Today => Some(today),
        When::Start => date_of(t, "start"),
        When::Deadline => date_of(t, "deadline"),
    };
    let Some(date) = date.filter(|d| !d.is_empty()) else {
        return (GroupKind::None, None);
    };
    if cmp_utf16(date, &add_days(today, 6.0)).is_le() {
        (GroupKind::Day, Some(date.to_owned()))
    } else {
        (GroupKind::Later, None)
    }
}

fn date_of<'a>(t: &'a Obj, key: &str) -> Option<&'a str> {
    t.get(key)?.as_object()?.get("date")?.as_str()
}

/// The position of a group: `dueBucket`'s `order` (`0`, `1<date>`, `8`, `9`).
pub(super) fn order(kind: GroupKind, date: Option<&str>) -> String {
    match kind {
        GroupKind::Overdue => "0".into(),
        GroupKind::Day => format!("1{}", date.unwrap_or_default()),
        GroupKind::Later => "8".into(),
        GroupKind::None => "9".into(),
    }
}

/// Whether task `t` (as it was or is now) can be part of Upcoming: a change to tasks it isn't,
/// before and after, leaves Upcoming as it was.
pub(super) fn concerns(cx: &Cx, t: &Obj) -> bool {
    in_upcoming(t, &cx.today)
}

/// List `list`'s open and done tasks in Upcoming (`upcomingTasks`' part of it), in its order.
pub(super) fn picks_of(view: &ViewData, cx: &Cx, list: &str) -> ViewPicks {
    let Some(l) = view.all_lists.get(list) else {
        return ViewPicks::default();
    };
    let pick = |ids: &[String]| -> Vec<String> {
        ids.iter()
            .filter(|id| {
                view.tasks
                    .get(*id)
                    .is_some_and(|t| in_upcoming(t, &cx.today))
            })
            .cloned()
            .collect()
    };
    ViewPicks {
        shown: pick(&l.open),
        done: pick(&l.done),
    }
}

/// `defaultConfig('upcoming')`: grouped and sorted by date.
pub const UPCOMING_CONFIG: ViewConfig = ViewConfig {
    group: Grouping::Due,
    sort: Sorting::Due,
    dir: Dir::Asc,
    done: None,
    lines: None,
    notes: None,
    cards: None,
    card: None,
    overdue: None,
    picked: None,
};

/// Upcoming's model: `upcomingTasks` (every shown list's open tasks that are in Upcoming, as
/// `picks.ts` collects them), arranged by `arrange` as this device's View options say (`look`;
/// grouped and sorted by date until chosen).
#[must_use]
pub fn build(view: &ViewData, cx: &Cx, look: &ListLook) -> Upcoming {
    let picks: Vec<ViewPicks> = view.lists.iter().map(|l| picks_of(view, cx, l)).collect();
    let rows = Rows::fresh(view, &cx.today, cx.me.as_deref());
    build_from(&rows, view, cx, &picks.iter().collect::<Vec<_>>(), look)
}

/// [`build`] of what [`picks_of`] picked from every shown list, in the lists' order, its rows
/// from `rows` (the screens keep them between computes: a change makes only its task's again).
pub(super) fn build_from(
    rows: &Rows<'_>,
    view: &ViewData,
    cx: &Cx,
    picks: &[&ViewPicks],
    look: &ListLook,
) -> Upcoming {
    let today = cx.today.as_str();
    let tasks_of = |ids: &[String]| {
        ids.iter()
            .filter_map(|id| view.tasks.get(id))
            .collect::<Vec<&Obj>>()
    };
    let mut open: Vec<&Obj> = picks.iter().flat_map(|p| tasks_of(&p.shown)).collect();
    let mut finished: Vec<&Obj> = picks.iter().flat_map(|p| tasks_of(&p.done)).collect();
    let done_mode = done_mode(look);
    let chips = Chips::of_view(&open, shown_done(done_mode, &finished));
    let filters = view_filters(view, cx, look.filter.as_ref(), &chips, None);
    let done_count = count_of(&finished);
    super::list_filter::narrow(view, cx, look.filter.as_ref(), &mut open, &mut finished);
    finished.sort_by(|a, b| newest_done(a, b));
    let config = look
        .view
        .map_or(UPCOMING_CONFIG, |v| v.over(UPCOMING_CONFIG, None));
    if done_mode == DoneMode::Inline {
        open.extend(finished.iter().copied());
    }
    let options = ListOptions::of(
        config,
        done_mode,
        VIEW_GROUPINGS.to_vec(),
        SORTINGS.to_vec(),
    );

    let pinned_all: Vec<&Obj> = open
        .iter()
        .copied()
        .filter(|t| truthy(t.get("pinnedAt")))
        .collect();
    let pinned: Vec<&Obj> = pinned_tasks(&pinned_all)
        .into_iter()
        .filter_map(|i| pinned_all.get(i).copied())
        .collect();
    let mut rest: Vec<&Obj> = open
        .iter()
        .copied()
        .filter(|t| !truthy(t.get("pinnedAt")))
        .collect();
    // A day group's rows don't say its day again (`groupDate`).
    let row = |t: &Obj, on: Option<&str>| rows.row_on(t, on);
    if config.group != Grouping::Due {
        let parts = arrange_unpinned(view, rest, config, today)
            .into_iter()
            .map(|(key, tasks)| ViewGroup {
                list_name: match &key {
                    GroupKey::List { id } => Some(list_name(view, id)),
                    _ => None,
                },
                key,
                rows: tasks.into_iter().map(|t| row(t, None)).collect(),
            })
            .collect();
        return Upcoming {
            today: cx.today.clone(),
            options,
            empty: Vec::new(),
            pinned: pinned.into_iter().map(|t| row(t, None)).collect(),
            groups: Vec::new(),
            parts,
            done: finished.into_iter().map(|t| row(t, None)).collect(),
            events: super::calendars::UpcomingEvents::default(),
            filters,
            done_count,
            chips,
        };
    }
    sort_tasks(view, &mut rest, config.sort, config.dir, today);
    // Groups in the order their first task came, then by their position (a stable sort).
    let mut groups: Vec<(String, DayGroup)> = Vec::new();
    for t in rest {
        let (kind, date) = bucket(t, today);
        let key = order(kind, date.as_deref());
        let at = match groups.iter().position(|(k, _)| *k == key) {
            Some(at) => at,
            None => {
                let at = groups.len();
                let days = date.as_deref().and_then(|d| days_between(today, d));
                groups.push((
                    key,
                    DayGroup {
                        drop: drop_of(kind, date.as_deref()),
                        kind,
                        date,
                        days,
                        rows: Vec::new(),
                    },
                ));
                at
            }
        };
        if let Some((_, g)) = groups.get_mut(at) {
            let on = (g.kind == GroupKind::Day)
                .then_some(g.date.as_deref())
                .flatten();
            g.rows.push(row(t, on));
        }
    }
    groups.sort_by(|a, b| cmp_utf16(&a.0, &b.0));
    let groups: Vec<DayGroup> = groups.into_iter().map(|(_, g)| g).collect();
    Upcoming {
        today: cx.today.clone(),
        options,
        empty: empty_groups(&groups, !pinned.is_empty(), today),
        pinned: pinned.into_iter().map(|t| row(t, None)).collect(),
        groups,
        parts: Vec::new(),
        done: finished.into_iter().map(|t| row(t, None)).collect(),
        events: super::calendars::UpcomingEvents::default(),
        filters,
        done_count,
        chips,
    }
}
