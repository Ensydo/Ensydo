//! Today (`apps/web` `model.svelte.ts` `dueToday` and `smartGroups`, `arrange.ts` `arrangeToday`
//! with the default config: grouped by list, sorted by date).

use std::cmp::Ordering;
use std::collections::BTreeMap;

use ensydo_kernel::dates::compare_due;
use ensydo_kernel::evening::is_evening;
use ensydo_kernel::js::{cmp_num, cmp_utf16, truthy};
use ensydo_kernel::tasks::{
    Obj, When, done_today, in_today, newest_done, overdue_since, overdue_task, when_of,
};
use ensydo_kernel::view::ViewData;
use ensydo_kernel::zone::Zone as _;
use serde::{Deserialize, Serialize};
use serde_json::{Map, Value, json};

use super::Cx;
use super::arrange::{
    Dir, GroupKey, Grouping, OverduePlace, SORTINGS, Sorting, ViewConfig, arrange, sort_tasks,
    sort_tasks_tie,
};
use super::browse::ListIcon;
use super::list::{DoneMode, ListLook, ListOptions, text};
use super::list_chips::Chips;
use super::list_filter::{ListFilters, count_of, shown_done, view_filters};
use super::routines::{self, RoutineRow};
use super::row::{Rows, TaskRow, list_name};
use super::views::VIEW_GROUPINGS;
use crate::features::batch::TodayDrop;

/// The list a group of Today's is, for its heading (grouped by list).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TodayList {
    /// The list's id.
    pub list_id: String,
    /// Its name.
    pub name: String,
    /// Its icon, for its heading (the web's TaskGroups: the list's icon in its colour).
    pub icon: ListIcon,
    /// Its colour as stored, `None` for none: the heading's tone (the web's `colorHeading`).
    pub color: Option<String>,
    /// It's the Inbox (its heading in the Inbox's colour when it has none of its own).
    pub inbox: bool,
}

/// A group of the day's tasks, as View options group them (`arrangeToday`'s day part).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TodayGroup {
    /// Which (the shell words its heading; [`GroupKey::All`] has none).
    pub key: GroupKey,
    /// A list's group: the list, for its heading.
    pub list: Option<TodayList>,
    /// Its tasks.
    pub rows: Vec<TaskRow>,
    /// What a task let go on it gets (batch `dropToday`): a list's group its list; `None`, other
    /// groupings' groups (they take no drop yet).
    pub drop: Option<TodayDrop>,
}

/// A group of Today without tasks, shown while a task is dragged so it can be dropped there
/// (`groupSlots` with This Evening, `withEmptyGroups`): a shown list's, or This Evening.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct EmptyGroup {
    /// The list, for its heading; `None`: This Evening.
    pub list: Option<TodayList>,
    /// What a task let go on it gets (batch `dropToday`).
    pub drop: TodayDrop,
    /// It goes before the part at `before`, the parts being those Today shows (Pinned, Overdue,
    /// the day's groups, This Evening, Overdue at the bottom, each when it has tasks; not
    /// Completed): after the last one when that's how many there are.
    pub before: u32,
}

/// What Today shows.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Today {
    /// The date, `YYYY-MM-DD`.
    pub today: String,
    /// When the day changes (ms): send a `tick` then.
    pub next_day_at: Option<i64>,
    /// View options as they apply (this device's for Today, [`TODAY_CONFIG`] until chosen);
    /// `options.view.overdue` says where the Overdue group goes.
    pub options: ListOptions,
    /// Pinned tasks, by when they were pinned.
    pub pinned: Vec<TaskRow>,
    /// Overdue tasks, sorted as the options say (by date: longest overdue first).
    pub overdue: Vec<TaskRow>,
    /// The day's tasks as the options group and sort them (by list, by date until chosen).
    pub groups: Vec<TodayGroup>,
    /// This evening's.
    pub evening: Vec<TaskRow>,
    /// Completed today, newest first (what the Completed chip counts). Shown in their own
    /// section with [`DoneMode::Section`]; with [`DoneMode::Inline`] they're among the groups
    /// and the evening too.
    pub done: Vec<TaskRow>,
    /// The routines due today, those still to do first ([`routines::today_routines`]).
    pub routines: Vec<RoutineRow>,
    /// The external calendars' events of the day (those with `inToday`).
    #[serde(default)]
    pub events: super::calendars::TodayEvents,
    /// The groups a drag shows besides the others: grouped by list, every shown list without
    /// tasks today; This Evening when it has none. Each with where it goes.
    #[serde(default)]
    pub empty: Vec<EmptyGroup>,
    /// How many tasks Reschedule moves (Overdue's heading: shown with any; batch `reschedule`,
    /// [`overdue_picks`]): those Today shows overdue, pinned ones too, whatever the filter.
    #[serde(default)]
    pub reschedule: usize,
    /// What the filter bar offers (Assigned to and Tags), of the tasks before the filter.
    #[serde(default)]
    pub filters: ListFilters,
    /// How many completed tasks there are before the filter: the Completed chip's count.
    #[serde(default)]
    pub done_count: u32,
}

/// How many tasks Today has to do ([`super::ScreenKey::TodayCount`]): its open tasks, notes
/// aside, for the Android quick-add notification's "3 tasks today".
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TodayCount {
    /// How many.
    pub count: usize,
    /// When the day changes (ms): the count is of another day from then on.
    pub next_day_at: Option<i64>,
}

/// Today's count from its picks.
pub(super) fn count(view: &ViewData, cx: &Cx, picks: &TodayPicks) -> TodayCount {
    TodayCount {
        count: picks
            .open
            .iter()
            .filter_map(|id| view.tasks.get(id))
            .filter(|t| t.get("kind").and_then(Value::as_str) != Some("note"))
            .count(),
        next_day_at: cx.tz.next_midnight(cx.now),
    }
}

/// `{ date: today, time: null }`.
fn today_due(today: &str) -> Obj {
    let mut o = Map::new();
    o.insert("date".into(), Value::String(today.to_owned()));
    o.insert("time".into(), Value::Null);
    o
}

/// A task's date field as an object, `None` when null or absent.
fn due<'a>(t: &'a Obj, key: &str) -> Option<&'a Obj> {
    t.get(key).and_then(Value::as_object)
}

/// The date `when` names on `t`.
fn pick<'a>(t: &'a Obj, when: When, today: &'a Obj) -> Option<&'a Obj> {
    match when {
        When::Start => due(t, "start"),
        When::Deadline => due(t, "deadline"),
        When::Today => Some(today),
    }
}

/// The task's priority as a number.
fn priority(t: &Obj) -> f64 {
    t.get("priority").and_then(Value::as_f64).unwrap_or(0.0)
}

/// A task's keys for [`DateSort`]: worked out once per task, not per comparison.
pub(super) struct DateKeys<'b> {
    when: Option<&'b Obj>,
    priority: f64,
    list: usize,
    order: &'b str,
    id: &'b str,
}

/// The date order's comparison, its keys made by [`DateSort::keys`]: Upcoming sorts thousands,
/// and patches its model by it ([`super::upcoming_patch`]).
pub(super) struct DateSort<'v> {
    today: &'v str,
    day: Obj,
    lists: BTreeMap<&'v str, usize>,
}

impl<'v> DateSort<'v> {
    pub(super) fn new(view: &'v ViewData, today: &'v str) -> Self {
        Self {
            today,
            day: today_due(today),
            lists: view
                .lists
                .iter()
                .enumerate()
                .rev()
                .map(|(i, l)| (l.as_str(), i))
                .collect(),
        }
    }

    /// Task `t`'s keys.
    pub(super) fn keys<'b>(&'b self, t: &'b Obj) -> DateKeys<'b> {
        let text = |k: &str| -> &'b str { t.get(k).and_then(Value::as_str).unwrap_or_default() };
        DateKeys {
            when: pick(t, when_of(t, self.today), &self.day),
            priority: priority(t),
            list: t
                .get("listId")
                .and_then(Value::as_str)
                .and_then(|id| self.lists.get(id).copied())
                .unwrap_or(0),
            order: text("order"),
            id: text("id"),
        }
    }

    /// The order of two tasks by their keys.
    pub(super) fn cmp(a: &DateKeys<'_>, b: &DateKeys<'_>) -> Ordering {
        // Tasks without a date go last.
        match (a.when.is_some(), b.when.is_some()) {
            (true, false) => return Ordering::Less,
            (false, true) => return Ordering::Greater,
            _ => {}
        }
        compare_due(a.when, b.when)
            .then_with(|| cmp_num(b.priority, a.priority))
            .then_with(|| a.list.cmp(&b.list))
            .then_with(|| cmp_utf16(a.order, b.order))
            .then_with(|| cmp_utf16(a.id, b.id))
    }
}

/// `localDate(new Date(iso))` in the user's zone.
pub(super) fn day_of(cx: &Cx, iso: &str) -> String {
    #[expect(
        clippy::cast_precision_loss,
        reason = "ms since 1970 are far below 2^53"
    )]
    let ms = iso
        .parse::<jiff::Timestamp>()
        .map_or(f64::NAN, |t| t.as_millisecond() as f64);
    cx.tz.local_date(ms)
}

/// The part of Today an open task in it shows in.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) enum Part {
    /// Pinned (before the others).
    Pinned,
    /// Overdue.
    Overdue,
    /// This Evening.
    Evening,
    /// Its list's group.
    Day,
}

/// Which part of Today task `t` shows in on `today`: Pinned, then Overdue, then This Evening,
/// else its list's group (`arrangeToday`).
pub(crate) fn part_of(t: &Obj, today: &str) -> Part {
    if truthy(t.get("pinnedAt")) {
        Part::Pinned
    } else if overdue_task(t, today) {
        Part::Overdue
    } else if is_evening(
        &json!({ "evening": t.get("evening"), "start": t.get("start") }),
        today,
    ) {
        Part::Evening
    } else {
        Part::Day
    }
}

/// Today's model: `tasks.ts` `todayTasks` and `todayDone` (collected from every shown list as
/// `picks.ts` does), arranged as `arrange.ts` `arrangeToday` does with this device's View options
/// (`look`), and the routines due today. `people`: a list's people for turns
/// ([`routines::list_people`]).
#[must_use]
pub fn build(
    view: &ViewData,
    cx: &Cx,
    people: &dyn Fn(&str) -> Option<Vec<String>>,
    look: &ListLook,
) -> Today {
    let mut picks = TodayPicks::default();
    for id in &view.lists {
        let (open, done) = picks_of(view, cx, id);
        picks.open.extend(open);
        picks.done.extend(done);
    }
    let rows = Rows::fresh(view, &cx.today, cx.me.as_deref());
    build_from(&rows, view, cx, people, &picks, look)
}

/// Some tasks Today shows: open ones in Today and ones done today, by id, in their lists' order.
#[derive(Debug, Default, Clone, PartialEq, Eq)]
pub(super) struct TodayPicks {
    pub open: Vec<String>,
    pub done: Vec<String>,
}

/// List `id`'s tasks Today shows (`todayTasks`, `todayDone`): its open tasks in Today and its
/// tasks done today, by id. They change only with the list's tasks or the day (and the zone).
pub(super) fn picks_of(view: &ViewData, cx: &Cx, id: &str) -> (Vec<String>, Vec<String>) {
    let today = cx.today.as_str();
    let Some(l) = view.all_lists.get(id) else {
        return (Vec::new(), Vec::new());
    };
    let pick = |ids: &[String], keep: &dyn Fn(&Obj) -> bool| -> Vec<String> {
        ids.iter()
            .filter(|id| view.tasks.get(*id).is_some_and(keep))
            .cloned()
            .collect()
    };
    (
        pick(&l.open, &|t| in_today(t, today)),
        pick(&l.done, &|t| done_today(t, today, &|iso| day_of(cx, iso))),
    )
}

/// The tasks Today shows that are overdue (`RescheduleButton.svelte`: `dueToday`'s tasks, not
/// notes, `overdueTask`), by id, in their lists' order: what Reschedule moves.
pub(crate) fn overdue_picks(view: &ViewData, cx: &Cx) -> Vec<String> {
    let today = cx.today.as_str();
    view.lists
        .iter()
        .flat_map(|id| picks_of(view, cx, id).0)
        .filter(|id| view.tasks.get(id).is_some_and(|t| reschedules(t, today)))
        .collect()
}

/// Whether Reschedule moves task `t` of Today's: overdue, and not a note.
fn reschedules(t: &Obj, today: &str) -> bool {
    overdue_task(t, today) && t.get("kind").and_then(Value::as_str) != Some("note")
}

/// Whether [`picks_of`] can pick task `t` (as it was or is now): a change to tasks it can't,
/// before and after, leaves a list's picks as they were (the others keep their order).
pub(super) fn concerns(cx: &Cx, t: &Obj) -> bool {
    // (`open` picks by `in_today`, `done` by `done_today`: a list's buckets.)
    let open = !truthy(t.get("completedAt")) && !truthy(t.get("deletedAt"));
    (open && in_today(t, &cx.today)) || (!open && done_today(t, &cx.today, &|iso| day_of(cx, iso)))
}

/// Today's View options until chosen on this device: by date (Overdue, the day, This Evening),
/// the most important first (6zRmgfRH; the web's `defaultConfig('today')` is by list, by date).
pub const TODAY_CONFIG: ViewConfig = ViewConfig {
    group: Grouping::Due,
    sort: Sorting::Priority,
    dir: Dir::Asc,
    done: None,
    lines: None,
    notes: None,
    cards: None,
    card: None,
    overdue: None,
    picked: None,
};

/// Today's default before 6zRmgfRH (by list, by date): stored without [`ViewConfig::picked`], it
/// wasn't chosen ([`ViewConfig::over`]).
pub const TODAY_OLD: (Grouping, Sorting) = (Grouping::List, Sorting::Due);

/// Today's board until chosen: a column for each list the tasks come from, each by date (a board
/// by date would be one column).
pub const TODAY_BOARD_CONFIG: ViewConfig = ViewConfig {
    group: Grouping::List,
    sort: Sorting::Due,
    ..TODAY_CONFIG
};

/// How a look shows completed tasks (`doneMode`): off unless chosen, then in a section unless
/// chosen otherwise.
pub(super) fn done_mode(look: &ListLook) -> DoneMode {
    match (
        look.show_done.unwrap_or(false),
        look.done_section.unwrap_or(true),
    ) {
        (false, _) => DoneMode::Off,
        (true, true) => DoneMode::Section,
        (true, false) => DoneMode::Inline,
    }
}

/// The parts of `arrangeToday`: pinned, overdue, the day's groups and the evening.
pub(super) struct TodayParts<'a> {
    pub pinned: Vec<&'a Obj>,
    pub overdue: Vec<&'a Obj>,
    pub groups: Vec<(GroupKey, Vec<&'a Obj>)>,
    pub evening: Vec<&'a Obj>,
}

/// `arrange.ts` `arrangeToday(tasks, config, { lists, today })`: pinned ones first, then the
/// Overdue group (started on an earlier day or past the deadline, whatever the grouping; by date
/// or dragged order longest overdue first, else sorted as the view says with ties longest
/// overdue first), the day's part as `config` says, then This Evening, sorted the same way. Where
/// the Overdue group shows (`config.overdue`) is the shell's.
#[must_use]
pub(super) fn arrange_today<'a>(
    view: &ViewData,
    tasks: &[&'a Obj],
    config: ViewConfig,
    today: &str,
) -> TodayParts<'a> {
    let mut late: Vec<&Obj> = Vec::new();
    let mut day: Vec<&Obj> = Vec::new();
    let mut evening: Vec<&Obj> = Vec::new();
    for t in tasks.iter().copied() {
        match part_of(t, today) {
            // `arrange` puts the pinned ones first.
            Part::Pinned | Part::Day => day.push(t),
            Part::Overdue => late.push(t),
            Part::Evening => evening.push(t),
        }
    }
    let mut groups = arrange(view, &day, config, today);
    let pinned = match groups.first() {
        Some((GroupKey::Pinned, _)) => groups.remove(0).1,
        _ => Vec::new(),
    };
    let none = Obj::new();
    let longest = |a: &Obj, b: &Obj| {
        compare_due(
            pick(a, overdue_since(a), &none),
            pick(b, overdue_since(b), &none),
        )
    };
    if matches!(config.sort, Sorting::Due | Sorting::Manual) {
        // By date, then by priority (a stable sort keeps that order on ties).
        sort_tasks(view, &mut late, Sorting::Priority, Dir::Asc, today);
        let desc = config.sort == Sorting::Due && config.dir == Dir::Desc;
        late.sort_by(|a, b| {
            let o = longest(a, b);
            if desc { o.reverse() } else { o }
        });
    } else {
        sort_tasks_tie(view, &mut late, config.sort, config.dir, today, &longest);
    }
    sort_tasks(view, &mut evening, config.sort, config.dir, today);
    TodayParts {
        pinned,
        overdue: late,
        groups,
        evening,
    }
}

/// [`build`] of the tasks [`picks_of`] picked from every shown list, in the lists' order.
pub(super) fn build_from(
    made: &Rows<'_>,
    view: &ViewData,
    cx: &Cx,
    people: &dyn Fn(&str) -> Option<Vec<String>>,
    picks: &TodayPicks,
    look: &ListLook,
) -> Today {
    let today = cx.today.as_str();
    let tasks_of =
        |ids: &[String]| -> Vec<&Obj> { ids.iter().filter_map(|id| view.tasks.get(id)).collect() };
    let mut shown = tasks_of(&picks.open);
    let mut finished = tasks_of(&picks.done);
    let done_mode = done_mode(look);
    let chips = Chips::of_view(&shown, shown_done(done_mode, &finished));
    let filters = view_filters(view, cx, look.filter.as_ref(), &chips, None);
    let done_count = count_of(&finished);
    super::list_filter::narrow(view, cx, look.filter.as_ref(), &mut shown, &mut finished);
    // `todayDone`: newest first.
    finished.sort_by(|a, b| newest_done(a, b));
    let config = look
        .view
        .map_or(TODAY_CONFIG, |v| v.over(TODAY_CONFIG, Some(TODAY_OLD)));
    if done_mode == DoneMode::Inline {
        shown.extend(finished.iter().copied());
    }
    let parts = arrange_today(view, &shown, config, today);

    // (Made now, not kept: Today's rows don't say their start on its day.)
    let rows = |ts: &[&Obj]| -> Vec<TaskRow> {
        ts.iter().map(|t| made.make(t, Some(today), true)).collect()
    };
    let groups = parts
        .groups
        .iter()
        .map(|(key, ts)| {
            let list = match key {
                GroupKey::List { id } => Some(today_list(view, id)),
                _ => None,
            };
            TodayGroup {
                drop: list.as_ref().map(|l| TodayDrop::List(l.list_id.clone())),
                list,
                key: key.clone(),
                rows: rows(ts),
            }
        })
        .collect();
    let mut out = Today {
        today: cx.today.clone(),
        next_day_at: cx.tz.next_midnight(cx.now),
        options: ListOptions::of(
            config,
            done_mode,
            VIEW_GROUPINGS.to_vec(),
            SORTINGS.to_vec(),
        ),
        pinned: rows(&parts.pinned),
        overdue: rows(&parts.overdue),
        groups,
        evening: rows(&parts.evening),
        done: rows(&finished),
        routines: routines::today_routines(view, cx, people),
        // The screens add them: they're kept beside the view.
        events: super::calendars::TodayEvents::default(),
        empty: Vec::new(),
        reschedule: picks
            .open
            .iter()
            .filter(|id| view.tasks.get(*id).is_some_and(|t| reschedules(t, today)))
            .count(),
        filters,
        done_count,
    };
    out.empty = empty_groups(view, config, &out);
    out
}

/// List `id` as a heading of Today's.
fn today_list(view: &ViewData, id: &str) -> TodayList {
    let fields = view.all_lists.get(id).map(|l| &l.fields);
    let stored = |key| fields.and_then(|f| text(f, key)).filter(|v| !v.is_empty());
    let inbox = fields.is_some_and(|f| truthy(f.get("inbox")));
    TodayList {
        list_id: id.to_owned(),
        name: list_name(view, id),
        icon: ListIcon::of(stored("icon").as_deref(), inbox),
        color: stored("color"),
        inbox,
    }
}

/// The empty groups a drag shows ([`Today::empty`]): the web's `withEmptyGroups` with
/// `groupSlots` (grouped by list: every shown list, in the lists' order; then This Evening), put
/// in among the parts Today shows.
fn empty_groups(view: &ViewData, config: ViewConfig, t: &Today) -> Vec<EmptyGroup> {
    let mut slots: Vec<TodayDrop> = Vec::new();
    if matches!(config.group, Grouping::List) {
        slots.extend(view.lists.iter().map(|id| TodayDrop::List(id.clone())));
    }
    slots.push(TodayDrop::Evening);
    // The parts Today shows, in order (as `today_segments` has them, without Completed), each
    // with the slot it is.
    let at_bottom = t.options.view.overdue == Some(OverduePlace::Bottom);
    let evening = TodayDrop::Evening;
    let mut parts: Vec<(bool, Option<&TodayDrop>)> = vec![
        (!t.pinned.is_empty(), None),
        (!at_bottom && !t.overdue.is_empty(), None),
    ];
    parts.extend(
        t.groups
            .iter()
            .map(|g| (!g.rows.is_empty(), g.drop.as_ref())),
    );
    // The slots left after the last one shown go where This Evening goes: before an Overdue at
    // the bottom.
    let tail = parts.iter().filter(|p| p.0).count();
    parts.push((!t.evening.is_empty(), Some(&evening)));
    parts.push((at_bottom && !t.overdue.is_empty(), None));
    let parts: Vec<Option<&TodayDrop>> = parts
        .into_iter()
        .filter_map(|(shown, slot)| shown.then_some(slot))
        .collect();
    let have = |s: &TodayDrop| parts.contains(&Some(s));
    let empty = |s: &TodayDrop, at: usize| EmptyGroup {
        list: match s {
            TodayDrop::List(id) => Some(today_list(view, id)),
            TodayDrop::Evening => None,
        },
        drop: s.clone(),
        before: before(at),
    };
    let mut out = Vec::new();
    let mut next = 0;
    for (shown, p) in parts.iter().enumerate() {
        let Some(at) = p.and_then(|p| slots.iter().position(|s| s == p)) else {
            continue;
        };
        for s in slots.get(next..at).unwrap_or_default() {
            if !have(s) {
                out.push(empty(s, shown));
            }
        }
        next = next.max(at + 1);
    }
    for s in slots.get(next..).unwrap_or_default() {
        if !have(s) {
            out.push(empty(s, tail));
        }
    }
    out
}

/// A part's index as [`EmptyGroup::before`] has it.
fn before(at: usize) -> u32 {
    u32::try_from(at).unwrap_or(u32::MAX)
}
