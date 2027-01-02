//! A smart view as a board (Sk7dTdLv): Today, Upcoming, a tag's view and the other views of
//! tasks from every list, a column per group (`apps/web` `MainPane.svelte`'s smart board,
//! `BoardView.svelte` and `BoardColumn.svelte` with `grouped`; `model.svelte.ts` `config` (an
//! ungrouped view's board is by list), `smartShown` (completed tasks among the open ones while
//! the Completed chip is on) and `smartGroups` (`arrangeToday` without an Overdue place, or
//! `arrange`); `drag.svelte.ts` `shownTaskGroups`; `arrange.ts` `SMART_BOARD_GROUPINGS`;
//! `SubtaskRows.svelte` under each card).
//!
//! The columns are the view's groups as its list layout arranges them, in that order; a card is
//! a task with its subtasks under it. There's no Completed column: shown, completed tasks are in
//! the columns. The calendars' events of the day (Today's) or the week (Upcoming's) are filled in
//! by the screens' state ([`set_events`]): by date at the top of their day's column, else in a
//! Schedule column before the others. What the shell keeps (the column width, dragging) isn't here.

use ensydo_kernel::js::truthy;
use ensydo_kernel::tasks::{Obj, newest_done};
use ensydo_kernel::view::ViewData;
use serde::{Deserialize, Serialize};

use super::Cx;
use super::arrange::{GroupKey, Grouping, SORTINGS, ViewConfig, arrange};
use super::board::{BoardColumn, ColumnKey};
use super::calendars::ScheduleDay;
use super::list::{DoneMode, ListLook, ListOptions, ListRow};
use super::list_chips::Chips;
use super::list_filter::{ListFilters, count_of, view_filters};
use super::routines::RoutineRow;
use super::row::{Rows, list_name};
use super::settings::TagColor;
use super::today::{self, TodayPicks};
use super::upcoming;
use super::views::{ViewKind, ViewPicks};

/// Which smart view the board shows.
#[derive(Debug, Clone, PartialEq, Eq, PartialOrd, Ord, Hash, Serialize, Deserialize)]
#[serde(
    tag = "kind",
    rename_all = "camelCase",
    rename_all_fields = "camelCase"
)]
pub enum SmartOf {
    /// Today: its routines are the first column (`ListHabits.svelte` `column` without a list).
    Today,
    /// Upcoming.
    Upcoming,
    /// A view of tasks from every list: a tag's, Anytime, Someday, Assigned, a saved filter.
    View {
        /// Which.
        view: ViewKind,
    },
}

/// `SMART_BOARD_GROUPINGS`: a smart view's board's columns are the groups of a list, date,
/// priority or tag; no "none" (it's columns).
pub const SMART_BOARD_GROUPINGS: [Grouping; 4] = [
    Grouping::List,
    Grouping::Due,
    Grouping::Priority,
    Grouping::Tag,
];

/// A smart view's board.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SmartBoard {
    /// Which view.
    pub of: SmartOf,
    /// A saved filter's name.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub name: Option<String>,
    /// The date, `YYYY-MM-DD` (Today's routines check in on it).
    pub today: String,
    /// When the day changes (ms): send a `tick` then (the date groups move on).
    pub next_day_at: Option<i64>,
    /// View options: `group` as the board applies it (a grouping it doesn't offer, none, is by
    /// list), `view` as stored (a choice changes only what it changes, so the list layout stays
    /// ungrouped); `doneMode` is `section` while the Completed chip is on, else `off`.
    pub options: ListOptions,
    /// The columns, in the view's order: Today's pinned, Overdue, the day's groups and This
    /// Evening ([`ColumnKey::Evening`]); another view's groups as `arrange` makes them. Only
    /// groups with cards, and by date the days with events.
    pub columns: Vec<BoardColumn>,
    /// How many completed tasks the view offers, before the filter (the Completed chip's count).
    pub done_count: u32,
    /// Whether the Completed chip is offered (not by a saved filter that picks by status).
    pub offers_done: bool,
    /// Today's routines due today, those still to do first: a column before the tasks', after the
    /// Schedule's. Empty for the other views.
    pub routines: Vec<RoutineRow>,
    /// The Schedule column, the board's first, while it isn't by date: the days with calendar
    /// events (Today's one, Upcoming's week); empty, there's no such column ([`set_events`]).
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub schedule: Vec<ScheduleDay>,
    /// When one of the events ends (and shows as past): send a `tick` then.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub events_change_at: Option<i64>,
    /// A tag's board: the tag's colour, as its list's ([`super::views::ViewScreen::tag_color`]);
    /// filled in by the screens' state.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub tag_color: Option<TagColor>,
    /// What the filter bar offers (Assigned to and Tags), of the tasks before the filter.
    #[serde(default)]
    pub filters: ListFilters,
}

/// What the board shows of the view: the tasks it picked, open and completed, by id in their
/// lists' order.
pub(super) enum Picked<'a> {
    /// Today's ([`today::picks_of`]).
    Today(&'a TodayPicks),
    /// Upcoming's or a view's, a list's at a time ([`super::views::picks_of`]).
    Views(&'a [&'a ViewPicks]),
}

/// The view's default View options (`defaultConfig(view)`).
fn default_config(of: &SmartOf) -> ViewConfig {
    match of {
        SmartOf::Today => today::TODAY_BOARD_CONFIG,
        SmartOf::Upcoming => upcoming::UPCOMING_CONFIG,
        SmartOf::View { view } => view.default_config(),
    }
}

/// Whether the view offers its completed tasks (a saved filter by a status of its own doesn't),
/// and its name (a saved filter's); `None` for a saved filter that isn't there.
fn named(view: &ViewData, of: &SmartOf) -> Option<(Option<String>, bool)> {
    let SmartOf::View {
        view: ViewKind::Filter { id },
    } = of
    else {
        return Some((None, true));
    };
    let f = view
        .filters
        .iter()
        .find(|f| f.get("id").and_then(serde_json::Value::as_str) == Some(id.as_str()))?;
    let status = f
        .get("rules")
        .and_then(|r| r.get("status"))
        .and_then(serde_json::Value::as_str)
        .unwrap_or("open");
    let name = f
        .get("name")
        .and_then(serde_json::Value::as_str)
        .map(str::to_owned);
    Some((name, status == "open"))
}

/// The board of smart view `of` as `look` shows it, of the tasks `picked`; `None` for a saved
/// filter that isn't there. `routines`: Today's, for its first column.
#[must_use]
pub(super) fn build_from(
    rows: &Rows<'_>,
    view: &ViewData,
    cx: &Cx,
    of: &SmartOf,
    look: &ListLook,
    picked: &Picked<'_>,
    routines: Vec<RoutineRow>,
) -> Option<SmartBoard> {
    let today = cx.today.as_str();
    let (name, offers_done) = named(view, of)?;
    let tasks_of =
        |ids: &[String]| -> Vec<&Obj> { ids.iter().filter_map(|id| view.tasks.get(id)).collect() };
    let (mut shown, mut done): (Vec<&Obj>, Vec<&Obj>) = match picked {
        Picked::Today(p) => (tasks_of(&p.open), tasks_of(&p.done)),
        Picked::Views(ps) => (
            ps.iter().flat_map(|p| tasks_of(&p.shown)).collect(),
            ps.iter().flat_map(|p| tasks_of(&p.done)).collect(),
        ),
    };
    if !offers_done {
        done.clear();
    }
    let show_done = look.show_done.unwrap_or(false);
    let filters = view_filters(
        view,
        cx,
        look.filter.as_ref(),
        &Chips::of_view(&shown, if show_done { &done } else { &[] }),
        match of {
            SmartOf::View { view } => view.tag(),
            _ => None,
        },
    );
    let done_count = count_of(&done);
    super::list_filter::narrow(view, cx, look.filter.as_ref(), &mut shown, &mut done);
    done.sort_by(|a, b| newest_done(a, b));
    let old = matches!(of, SmartOf::Today).then_some(today::TODAY_OLD);
    let stored = look
        .view
        .map_or_else(|| default_config(of), |v| v.over(default_config(of), old));
    let group = if SMART_BOARD_GROUPINGS.contains(&stored.group) {
        stored.group
    } else {
        Grouping::List
    };
    // (Overdue's place is a list layout's choice: the board has no control for it.)
    let config = ViewConfig {
        group,
        overdue: None,
        ..stored
    };
    // (A board has no Completed section: shown, they're in its columns.)
    if show_done {
        shown.extend(done.iter().copied());
    }
    let groups: Vec<(ColumnKey, Vec<&Obj>)> = if *of == SmartOf::Today {
        let parts = today::arrange_today(view, &shown, config, today);
        let group = |key: GroupKey| ColumnKey::Group { group: key };
        let mut out = Vec::new();
        if !parts.pinned.is_empty() {
            out.push((group(GroupKey::Pinned), parts.pinned));
        }
        if !parts.overdue.is_empty() {
            out.push((group(GroupKey::Overdue), parts.overdue));
        }
        out.extend(parts.groups.into_iter().map(|(k, ts)| (group(k), ts)));
        if !parts.evening.is_empty() {
            out.push((ColumnKey::Evening, parts.evening));
        }
        out
    } else {
        arrange(view, &shown, config, today)
            .into_iter()
            .map(|(key, tasks)| (ColumnKey::Group { group: key }, tasks))
            .collect()
    };
    let on = (*of == SmartOf::Today).then_some(today);
    let columns = groups
        .into_iter()
        .filter(|(_, tasks)| !tasks.is_empty())
        .map(|(key, tasks)| {
            let list = match &key {
                ColumnKey::Group {
                    group: GroupKey::List { id },
                } => Some(list_name(view, id)),
                _ => None,
            };
            let mut rows_of = Vec::new();
            for t in &tasks {
                card(view, rows, t, on, show_done, &mut rows_of);
            }
            // Pinned and Overdue take no drop (the web's `REFUSES_DROPS`).
            let drops = !matches!(
                key,
                ColumnKey::Group {
                    group: GroupKey::Pinned | GroupKey::Overdue
                }
            );
            BoardColumn {
                drops,
                key,
                count: u32::try_from(tasks.len()).unwrap_or(u32::MAX),
                rows: rows_of,
                list_name: list,
                events: None,
            }
        })
        .collect();
    Some(SmartBoard {
        of: of.clone(),
        name,
        today: today.to_owned(),
        next_day_at: cx.tz.next_midnight(cx.now),
        options: ListOptions {
            group,
            // The board's own column width on this device, else the device's (`board.svelte.ts` `columnWidth`).
            column_width: look
                .own_column_width()
                .unwrap_or_else(|| look.device_column_width()),
            ..ListOptions::of(
                stored,
                if show_done {
                    DoneMode::Section
                } else {
                    DoneMode::Off
                },
                SMART_BOARD_GROUPINGS.to_vec(),
                SORTINGS.to_vec(),
            )
        },
        columns,
        done_count,
        offers_done,
        routines,
        schedule: Vec::new(),
        events_change_at: None,
        tag_color: None,
        filters,
    })
}

/// Where column `key` of a board by date goes: Pinned, Overdue, the days in order, Later, No
/// date, This Evening (the web's `dayRank`).
fn day_rank(key: &ColumnKey) -> (u8, &str) {
    match key {
        ColumnKey::Group { group } => match group {
            GroupKey::Pinned => (0, ""),
            GroupKey::Overdue => (1, ""),
            GroupKey::Day { date, .. } => (2, date),
            GroupKey::Later => (3, ""),
            GroupKey::NoDate => (4, ""),
            _ => (5, ""),
        },
        _ => (5, ""),
    }
}

/// Puts the calendars' events of `days` (those with any, in order) on board `b` (aANPPMy5): by
/// date each day's at the top of that day's column (a day without tasks gets a column for them,
/// which goes again with them), else all in the Schedule column. `change_at`: when one of them
/// ends. Whether the board changed.
pub(super) fn set_events(
    b: &mut SmartBoard,
    days: Vec<ScheduleDay>,
    change_at: Option<i64>,
) -> bool {
    let by_date = b.options.group == Grouping::Due;
    let same = if by_date {
        b.schedule.is_empty() && b.columns.iter().filter_map(|c| c.events.as_ref()).eq(&days)
    } else {
        b.schedule == days
    };
    if same && b.events_change_at == change_at {
        return false;
    }
    b.events_change_at = change_at;
    if same {
        return true;
    }
    if !by_date {
        b.schedule = days;
        return true;
    }
    b.schedule.clear();
    b.columns.retain_mut(|c| {
        c.events = None;
        !c.rows.is_empty()
    });
    for d in days {
        let key = ColumnKey::Group {
            group: GroupKey::Day {
                date: d.date.clone(),
                days: d.days,
            },
        };
        let at = b
            .columns
            .partition_point(|c| day_rank(&c.key) < day_rank(&key));
        if let Some(c) = b.columns.get_mut(at)
            && day_rank(&c.key) == day_rank(&key)
        {
            c.events = Some(d);
            continue;
        }
        b.columns.insert(
            at,
            BoardColumn {
                key,
                rows: Vec::new(),
                count: 0,
                list_name: None,
                drops: true,
                events: Some(d),
            },
        );
    }
    true
}

/// How deep subtasks go under a card at most (a loop in the records ends there).
const MAX_DEPTH: u32 = 16;

/// Task `t`'s card into `out`: its row, then its subtasks' under it (`SubtaskRows.svelte`, each
/// one's own under it), in the view's order (open ones first); completed ones only while
/// `show_done` (`doneSubtasksShown`). `on`: Today's day, its rows as Today's.
fn card(
    view: &ViewData,
    rows: &Rows<'_>,
    t: &Obj,
    on: Option<&str>,
    show_done: bool,
    out: &mut Vec<ListRow>,
) {
    fn under(
        view: &ViewData,
        rows: &Rows<'_>,
        id: &str,
        depth: u32,
        on: Option<&str>,
        show_done: bool,
        out: &mut Vec<ListRow>,
    ) {
        if depth > MAX_DEPTH {
            return;
        }
        for kid in view.subtasks.get(id).into_iter().flatten() {
            let Some(k) = view.tasks.get(kid) else {
                continue;
            };
            if truthy(k.get("completedAt")) && !show_done {
                continue;
            }
            out.push(ListRow {
                section: None,
                pinned: truthy(k.get("pinnedAt")),
                depth,
                apart: None,
                task: rows.row_on(k, on),
                plus: false,
                description: None,
                fold: None,
            });
            under(view, rows, kid, depth.saturating_add(1), on, show_done, out);
        }
    }
    out.push(ListRow {
        section: None,
        pinned: truthy(t.get("pinnedAt")),
        depth: 0,
        apart: None,
        task: rows.row_on(t, on),
        plus: false,
        description: None,
        fold: None,
    });
    if let Some(id) = t.get("id").and_then(serde_json::Value::as_str) {
        under(view, rows, id, 1, on, show_done, out);
    }
}

/// [`build_from`] with every list's tasks picked afresh and no routines (tests, and the shells'
/// one-off reads).
#[must_use]
pub fn build(view: &ViewData, cx: &Cx, of: &SmartOf, look: &ListLook) -> Option<SmartBoard> {
    let rows = Rows::fresh(view, &cx.today, cx.me.as_deref());
    match of {
        SmartOf::Today => {
            let mut picks = TodayPicks::default();
            for id in &view.lists {
                let (open, done) = today::picks_of(view, cx, id);
                picks.open.extend(open);
                picks.done.extend(done);
            }
            build_from(
                &rows,
                view,
                cx,
                of,
                look,
                &Picked::Today(&picks),
                super::routines::today_routines(view, cx, &|_| None),
            )
        }
        SmartOf::Upcoming | SmartOf::View { .. } => {
            let picks: Vec<ViewPicks> = view
                .lists
                .iter()
                .map(|l| match of {
                    SmartOf::View { view: kind } => super::views::picks_of(view, cx, kind, l),
                    _ => upcoming::picks_of(view, cx, l),
                })
                .collect();
            let refs: Vec<&ViewPicks> = picks.iter().collect();
            build_from(&rows, view, cx, of, look, &Picked::Views(&refs), Vec::new())
        }
    }
}

/// Whether task `t` is a subtask: its change can change its parent's card.
pub(super) fn is_subtask(t: &Obj) -> bool {
    t.get("parent")
        .and_then(serde_json::Value::as_str)
        .is_some_and(|p| !p.is_empty())
}
