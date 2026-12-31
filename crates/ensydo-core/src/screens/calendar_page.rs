//! The calendar's month on phones (`apps/web` `CalendarPhone.svelte`'s `phoneMonth`, its data from
//! `calendar-page/view.svelte.ts`: `byDay`, `spans`; `calendar-layout.ts` `rangeDays`,
//! `spanBars`, `minutesInDay`, `taskBlock`; `calendar-repeats.ts` `repeatsAhead`;
//! `calendar-layers.svelte.ts`). Facts only: the shell names the month and the weekdays, colours
//! each item by its kind and colour, and shows as many of a day's items as its row has room for.

use std::cmp::Ordering;
use std::collections::BTreeMap;

use ensydo_kernel::calendar::When;
use ensydo_kernel::dates::add_days;
use ensydo_kernel::habits::{week_of, weekday_of};
use ensydo_kernel::js::{cmp_utf16, truthy};
use ensydo_kernel::repeat::{advance, dates_only};
use ensydo_kernel::tasks::Obj;
use ensydo_kernel::view::ViewData;
use ensydo_kernel::zone::Zone as _;
use serde::{Deserialize, Serialize};
use serde_json::{Map, Value};

use super::Cx;
use super::calendars::{self, Calendars, collate};
use super::views::ViewPicks;

/// What a day's item is.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum ItemKind {
    /// An external calendar's event (timed, under a day).
    Event,
    /// A task on its start day.
    Task,
    /// A task's deadline (no fill; in the today colour when it's due or past).
    Deadline,
    /// A repeating task's later occurrence (muted, a dashed border).
    Ghost,
}

/// One chip in a day.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct MonthItem {
    /// Unique in its day: the task's id, `dl:<id>`, `rep:<id>:<date>` or the event's key.
    pub key: String,
    /// Which.
    pub kind: ItemKind,
    /// The task's id (not an event's).
    pub task_id: Option<String>,
    /// The task's list (not an event's): where its card opens.
    pub list_id: Option<String>,
    /// The title, '' if none (the shell shows "Untitled").
    pub title: String,
    /// A task's list colour or an event's calendar colour (a stored colour, `null`: neutral).
    pub color: Option<String>,
    /// An event marked free: drawn lighter, outlined.
    pub free: bool,
    /// Struck through and faded: a completed task, or an event the user declined.
    pub done: bool,
    /// A deadline that is due today or past (the today colour).
    pub due: bool,
    /// The task's list may only be looked at: no circle to tick, nothing to drag.
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    pub look_only: bool,
}

/// A bar across days in a week: an all-day event, an event of a day or more, a task over
/// several days (`spanBars`).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct MonthBar {
    /// The event's key, or `span:<task id>`.
    pub key: String,
    /// Its first and last column in the week (0 to 6, inclusive).
    pub start: u8,
    /// Its last column.
    pub end: u8,
    /// Its line under the days' numbers (0 first).
    pub line: u32,
    /// It began before the week's first day: square on the left.
    pub cut_start: bool,
    /// It goes on after the week's last day: square on the right.
    pub cut_end: bool,
    /// The task's id (not an event's).
    pub task_id: Option<String>,
    /// The task's list (not an event's).
    pub list_id: Option<String>,
    /// The title, '' if none.
    pub title: String,
    /// The list's or the calendar's colour; `null`: neutral.
    pub color: Option<String>,
    /// An event marked free.
    pub free: bool,
    /// The task's list may only be looked at ([`MonthItem::look_only`]).
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    pub look_only: bool,
}

/// A day in the grid.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct MonthDay {
    /// `YYYY-MM-DD`.
    pub date: String,
    /// The day of the month.
    pub day: u8,
    /// In the month shown (the others are drawn muted).
    pub in_month: bool,
    /// Today.
    pub today: bool,
    /// The lines of the week's bars that cross this day, ascending: its items start under those
    /// the row shows, and the rest count in its "+n".
    pub bar_lines: Vec<u32>,
    /// Its items, in order: untimed ones first (deadlines, open tasks, done tasks, repeats;
    /// each by priority, highest first), then timed tasks and events by start; the first
    /// [`MOST_A_DAY`].
    pub items: Vec<MonthItem>,
    /// The items and bars over this day past the first [`MOST_A_DAY`] of each, left out: they
    /// count in its "+n" (zQK6zDIE: a month hands the shell as much at any account size).
    pub more: u32,
}

/// The most items, and bar lines, a day of the month carries: more than a day's cell shows on
/// any screen; the rest are only counted ([`MonthDay::more`]).
pub const MOST_A_DAY: usize = 12;

/// A week's row.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct MonthWeek {
    /// Its seven days.
    pub days: Vec<MonthDay>,
    /// Its bars, each on the first line free for all its days, longer ones first.
    pub bars: Vec<MonthBar>,
}

/// The month.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CalendarMonth {
    /// The month shown, `YYYY-MM`.
    pub month: String,
    /// The months before and after, for paging (`shiftAnchor`).
    pub prev: String,
    /// The month after.
    pub next: String,
    /// Today's month: what Today goes to.
    pub this_month: String,
    /// Today, `YYYY-MM-DD`.
    pub today: String,
    /// When the day changes (ms), as Today's: send a `tick` then, so today's circle and the
    /// deadlines due move on.
    pub next_day_at: Option<i64>,
    /// The weekdays of the columns (0 Sunday), from the week's first day.
    pub weekdays: Vec<u8>,
    /// Its weeks, 4 to 6: only those with days of the month.
    pub weeks: Vec<MonthWeek>,
}

/// What the screen reads besides the view: the settings record's `calendarHidden` (`list:<id>`,
/// `deadlines`, `completed`, `declined`).
pub(super) struct Layers<'a> {
    hidden: Vec<&'a str>,
}

impl<'a> Layers<'a> {
    /// From the settings record's fields.
    pub(super) fn of(fields: Option<&'a Map<String, Value>>) -> Self {
        let hidden = fields
            .and_then(|f| f.get("calendarHidden"))
            .and_then(Value::as_array)
            .map(|a| a.iter().filter_map(Value::as_str).collect())
            .unwrap_or_default();
        Self { hidden }
    }

    pub(super) fn shown(&self, key: &str) -> bool {
        !self.hidden.contains(&key)
    }
}

/// `YYYY-MM` of a month, or `None` when it isn't one.
fn month_of(month: &str) -> Option<(i64, i64)> {
    let (y, m) = month.split_once('-')?;
    let (y, m) = (y.parse::<i64>().ok()?, m.parse::<i64>().ok()?);
    ((1..=9999).contains(&y) && (1..=12).contains(&m)).then_some((y, m))
}

/// The month `by` months from `(y, m)`, `YYYY-MM`.
fn shift_month((y, m): (i64, i64), by: i64) -> String {
    let i = y * 12 + (m - 1) + by;
    format!("{:04}-{:02}", i.div_euclid(12), i.rem_euclid(12) + 1)
}

/// `rangeDays(anchor, 'month', startsOn)`: the weeks covering the month, whole ones.
fn month_days(month: &str, week_start: i64) -> Vec<String> {
    let first_of = format!("{month}-01");
    let Ok(first) = week_of(&first_of, week_start) else {
        return Vec::new();
    };
    let mut days: Vec<String> = Vec::new();
    let mut d = first;
    while days.len() < 42 {
        if days.len().is_multiple_of(7) && !days.is_empty() && !d.starts_with(month) {
            break;
        }
        let next = add_days(&d, 1.0);
        days.push(d);
        d = next;
    }
    days
}

/// The days the month's grid shows, first and the day after its last: what a task must touch
/// to be on it.
pub(super) fn range(month: &str, week_start: i64) -> Option<(String, String)> {
    let days = month_days(month, week_start);
    let first = days.first()?.clone();
    let end = add_days(days.last()?, 1.0);
    Some((first, end))
}

pub(super) fn text<'a>(o: &'a Obj, key: &str) -> Option<&'a str> {
    o.get(key).and_then(Value::as_str)
}

fn date_of<'a>(t: &'a Obj, key: &str) -> Option<&'a str> {
    t.get(key)?.as_object()?.get("date")?.as_str()
}

fn start_time(t: &Obj) -> Option<&str> {
    t.get("start")?
        .as_object()?
        .get("time")?
        .as_str()
        .filter(|s| !s.is_empty())
}

fn duration(t: &Obj) -> f64 {
    t.get("duration").and_then(Value::as_f64).unwrap_or(0.0)
}

/// `multiDay`: a start day (no time) and more than a day long, not repeating.
fn multi_day(t: &Obj) -> bool {
    date_of(t, "start").is_some()
        && start_time(t).is_none()
        && duration(t) > 24.0 * 60.0
        && !truthy(t.get("repeat"))
}

/// The month shown: `month` when it is one, else today's.
fn month_or_today(month: Option<&str>, cx: &Cx) -> (i64, i64) {
    month
        .and_then(month_of)
        .or_else(|| month_of(cx.today.get(..7).unwrap_or_default()))
        .unwrap_or((1970, 1))
}

/// Whether task `t` (as it was or is now) can be on the month `month` shows: its start or
/// deadline in the grid's days, or a repeat or a span from before its end.
pub(super) fn concerns(t: &Obj, cx: &Cx, month: Option<&str>) -> bool {
    grid(cx, month).is_some_and(|(first, end)| on_grid(t, &first, &end))
}

/// The grid's first day and the day after its last.
fn grid(cx: &Cx, month: Option<&str>) -> Option<(String, String)> {
    range(&shift_month(month_or_today(month, cx), 0), cx.week_start)
}

/// Whether task `t` can be on a grid of `[first, end)`.
pub(super) fn on_grid(t: &Obj, first: &str, end: &str) -> bool {
    if text(t, "kind").is_some_and(|k| k != "task") {
        return false;
    }
    let within = |d: &str| cmp_utf16(d, first).is_ge() && cmp_utf16(d, end).is_lt();
    let start = date_of(t, "start");
    if start.is_some_and(within) || date_of(t, "deadline").is_some_and(within) {
        return true;
    }
    (truthy(t.get("repeat")) || multi_day(t)) && start.is_some_and(|s| cmp_utf16(s, end).is_lt())
}

/// `repeatsAhead`: the days a repeating task comes back on after `date`, in `[from, to)`.
fn repeats_ahead(date: &str, rule: &Map<String, Value>, from: &str, to: &str) -> Vec<String> {
    if text(rule, "from") == Some("done") {
        return Vec::new();
    }
    let mut out = Vec::new();
    let mut at = (date.to_owned(), dates_only(rule));
    for _ in 0..400 {
        let Ok(Some((next, rule))) = advance(&at.0, &at.1, &at.0) else {
            break;
        };
        if cmp_utf16(&next, to).is_ge() {
            break;
        }
        if cmp_utf16(&next, from).is_ge() {
            out.push(next.clone());
        }
        at = (next, rule);
    }
    out
}

/// `minutesOf`: `HH:MM` as minutes.
fn minutes_of(time: &str) -> i64 {
    let (h, m) = time.split_once(':').unwrap_or((time, "0"));
    h.parse::<i64>().unwrap_or(0) * 60 + m.parse::<i64>().unwrap_or(0)
}

/// `minutesInDay`: minutes from `day`'s midnight of an instant, clamped to the day.
fn minutes_in_day(ms: f64, day: &str, cx: &Cx) -> i64 {
    let date = cx.tz.local_date(ms);
    match cmp_utf16(&date, day) {
        Ordering::Less => 0,
        Ordering::Greater => 24 * 60,
        Ordering::Equal => minutes_of(&cx.tz.local_time(ms)),
    }
}

/// A span (`Span`): whole days `from` up to `to` (exclusive).
pub(super) struct Span {
    pub(super) key: String,
    pub(super) from: String,
    pub(super) to: String,
    pub(super) task_id: Option<String>,
    pub(super) list_id: Option<String>,
    pub(super) title: String,
    pub(super) color: Option<String>,
    pub(super) free: bool,
    pub(super) look_only: bool,
}

/// `spanBars` over a week.
pub(super) fn span_bars(spans: &[Span], days: &[String]) -> Vec<MonthBar> {
    let (Some(first), Some(last)) = (days.first(), days.last()) else {
        return Vec::new();
    };
    let after = add_days(last, 1.0);
    let col = |d: &str| days.iter().position(|x| x == d).unwrap_or(0);
    let mut in_row: Vec<(&Span, usize, usize, bool, bool)> = spans
        .iter()
        .filter(|s| cmp_utf16(&s.from, &after).is_lt() && cmp_utf16(&s.to, first).is_gt())
        .map(|s| {
            let start = if cmp_utf16(&s.from, first).is_le() {
                0
            } else {
                col(&s.from)
            };
            let end = if cmp_utf16(&s.to, &after).is_ge() {
                days.len() - 1
            } else {
                col(&add_days(&s.to, -1.0))
            };
            let cut_start = cmp_utf16(&s.from, first).is_lt();
            let cut_end = cmp_utf16(&s.to, &after).is_gt();
            (s, start, end, cut_start, cut_end)
        })
        .collect();
    in_row.sort_by(|a, b| {
        a.1.cmp(&b.1)
            .then(b.2.cmp(&a.2))
            .then_with(|| collate(&a.0.key, &b.0.key))
    });
    let mut lines: Vec<usize> = Vec::new();
    in_row
        .into_iter()
        .map(|(s, start, end, cut_start, cut_end)| {
            let line = if let Some((i, e)) = lines.iter_mut().enumerate().find(|(_, e)| **e < start)
            {
                *e = end;
                i
            } else {
                lines.push(end);
                lines.len() - 1
            };
            #[expect(clippy::cast_possible_truncation, reason = "columns of a week, < 7")]
            MonthBar {
                key: s.key.clone(),
                start: start as u8,
                end: end as u8,
                line: u32::try_from(line).unwrap_or(u32::MAX),
                cut_start,
                cut_end,
                task_id: s.task_id.clone(),
                list_id: s.list_id.clone(),
                title: s.title.clone(),
                color: s.color.clone(),
                free: s.free,
                look_only: s.look_only,
            }
        })
        .collect()
}

/// An untimed item with what orders it (`rank`, then priority, highest first).
struct Untimed {
    rank: u8,
    priority: i64,
    item: MonthItem,
}

/// List `list`'s open and done tasks that can be on the month (`concerns`), in its order.
pub(super) fn picks_of(view: &ViewData, cx: &Cx, month: Option<&str>, list: &str) -> ViewPicks {
    let (Some(l), Some((first, end))) = (view.all_lists.get(list), grid(cx, month)) else {
        return ViewPicks::default();
    };
    let pick = |ids: &[String]| -> Vec<String> {
        ids.iter()
            .filter(|id| {
                view.tasks
                    .get(*id)
                    .is_some_and(|t| on_grid(t, &first, &end))
            })
            .cloned()
            .collect()
    };
    ViewPicks {
        shown: pick(&l.open),
        done: pick(&l.done),
    }
}

/// A day's items as they come: untimed ones and timed ones with their start (minutes).
#[derive(Default)]
struct Slot {
    untimed: Vec<Untimed>,
    timed: Vec<Timed>,
}

/// Moves and resizes snap to this many minutes (`calendar-layout.ts` `SNAP`); an event is drawn
/// at least this long.
pub(crate) const SNAP: i64 = 15;
/// `POINT_ROOM`: the minutes a timed task without a duration keeps free below it in the layout.
pub(super) const POINT_ROOM: i64 = 30;

/// A timed item in its day (`Timed`): minutes from midnight, end exclusive.
pub(super) struct Timed {
    pub(super) start: i64,
    pub(super) end: i64,
    /// A time but no duration: a chip at its time with no length (`taskBlock`).
    pub(super) point: bool,
    pub(super) item: MonthItem,
}

impl Timed {
    /// `taskBlock`: from `start` for `duration` minutes, cut at midnight; none: a point.
    fn task(start: i64, duration: f64, item: MonthItem) -> Self {
        #[expect(clippy::cast_possible_truncation, reason = "minutes of a day")]
        let end = (start + duration.round() as i64).min(24 * 60);
        Self {
            start,
            end: if duration > 0.0 { end } else { start },
            point: duration <= 0.0,
            item,
        }
    }
}

/// What [`collect`] found for a run of days: the spans over several days, and each day's items.
pub(super) struct Collected {
    /// Tasks over several days, then events covering whole days.
    pub(super) spans: Vec<Span>,
    /// Per day (each of `days`, in order): its untimed items sorted (deadlines, tasks, done
    /// ones, repeats; higher priority first) and its timed ones by start.
    pub(super) days_out: Vec<(Vec<MonthItem>, Vec<Timed>)>,
}

/// `byDay` and `spans` (`calendar-page/view.svelte.ts`) over `days` (consecutive). `picks`: what
/// [`picks_of`] took from each of `view.lists`, in their order.
pub(super) fn collect(
    view: &ViewData,
    cx: &Cx,
    cals: &Calendars,
    layers: &Layers<'_>,
    days: &[String],
    picks: &[&ViewPicks],
) -> Collected {
    let (Some(first), Some(last)) = (days.first().cloned(), days.last()) else {
        return Collected {
            spans: Vec::new(),
            days_out: Vec::new(),
        };
    };
    let end = add_days(last, 1.0);
    let within = |d: &str| cmp_utf16(d, &first).is_ge() && cmp_utf16(d, &end).is_lt();
    let today = cx.today.as_str();

    let color_of = |t: &Obj| -> Option<String> {
        let list = view.all_lists.get(text(t, "listId")?)?;
        text(&list.fields, "color")
            .filter(|c| !c.is_empty())
            .map(str::to_owned)
    };
    let list_of = |t: &Obj| text(t, "listId").map(str::to_owned);
    let id_of = |t: &Obj| text(t, "id").unwrap_or_default().to_owned();
    let title_of = |t: &Obj| text(t, "title").unwrap_or_default().to_owned();
    let priority_of = |t: &Obj| t.get("priority").and_then(Value::as_i64).unwrap_or(0);

    // `all`: the shown lists' tasks (open, then done unless Show completed is off), not hidden.
    let shows_done = layers.shown("completed");
    let mut all: Vec<&Obj> = Vec::new();
    for (id, p) in view.lists.iter().zip(picks) {
        if !layers.shown(&format!("list:{id}")) {
            continue;
        }
        let ids = p.shown.iter().chain(p.done.iter().filter(|_| shows_done));
        all.extend(
            ids.filter_map(|id| view.tasks.get(id))
                .filter(|t| text(t, "kind").is_none_or(|k| k == "task")),
        );
    }
    let shows_declined = layers.shown("declined");
    let events: Vec<calendars::RangeEvent<'_>> =
        calendars::between(cals, view, &first, &end, &cx.tz, cx.email.as_deref())
            .into_iter()
            .filter(|e| shows_declined || !e.declined)
            .collect();

    // `spans`: tasks over several days, then events covering whole days.
    let mut spans: Vec<Span> = all
        .iter()
        .filter(|t| multi_day(t))
        .filter_map(|t| {
            let from = date_of(t, "start")?.to_owned();
            let to = add_days(&from, (duration(t) / (24.0 * 60.0)).ceil());
            Some(Span {
                key: format!("span:{}", id_of(t)),
                from,
                to,
                task_id: Some(id_of(t)),
                list_id: list_of(t),
                title: title_of(t),
                color: color_of(t),
                free: false,
                look_only: truthy(t.get("lookOnly")),
            })
        })
        .collect();
    let day_ms = 24.0 * 60.0 * 60.0 * 1000.0;
    let mut spanned: Vec<String> = Vec::new();
    for e in &events {
        let o = e.occ;
        let (from, to) = match (&o.start, &o.end) {
            (When::Date(a), When::Date(b)) if o.all_day => (a.clone(), b.clone()),
            (When::Ms(a), When::Ms(b)) if !o.all_day && b - a >= day_ms => (
                cx.tz.local_date(*a),
                add_days(&cx.tz.local_date(b - 1.0), 1.0),
            ),
            _ => continue,
        };
        let key = format!("{}/{}", e.calendar_id, o.key);
        spanned.push(key.clone());
        spans.push(Span {
            key,
            from,
            to,
            task_id: None,
            list_id: None,
            title: o.title.clone(),
            color: Some(e.color.clone()).filter(|c| !c.is_empty()),
            free: o.free,
            look_only: false,
        });
    }

    // `byDay`: per day, the untimed items and the timed ones (with their start in the day).
    let mut slots: BTreeMap<&str, Slot> =
        days.iter().map(|d| (d.as_str(), Slot::default())).collect();
    let task_item = |t: &Obj, kind: ItemKind, key: String| MonthItem {
        key,
        kind,
        task_id: Some(id_of(t)),
        list_id: list_of(t),
        title: title_of(t),
        color: color_of(t),
        free: false,
        done: truthy(t.get("completedAt")),
        due: false,
        look_only: truthy(t.get("lookOnly")),
    };
    let mut starts: Vec<(&str, Untimed)> = Vec::new();
    for t in &all {
        let done = truthy(t.get("completedAt"));
        if !multi_day(t)
            && let Some(start) = date_of(t, "start").filter(|d| within(d))
            && let Some(slot) = slots.get_mut(start)
        {
            let item = task_item(t, ItemKind::Task, id_of(t));
            if let Some(time) = start_time(t) {
                slot.timed
                    .push(Timed::task(minutes_of(time), duration(t), item));
            } else {
                starts.push((
                    start,
                    Untimed {
                        rank: if done { 2 } else { 1 },
                        priority: priority_of(t),
                        item,
                    },
                ));
            }
        }
        if layers.shown("deadlines")
            && !done
            && let Some(deadline) = date_of(t, "deadline").filter(|d| within(d))
            && let Some(slot) = slots.get_mut(deadline)
        {
            let mut item = task_item(t, ItemKind::Deadline, format!("dl:{}", id_of(t)));
            item.due = cmp_utf16(deadline, today).is_le();
            slot.untimed.push(Untimed {
                rank: 0,
                priority: priority_of(t),
                item,
            });
        }
        if !done
            && let Some(rule) = t.get("repeat").and_then(Value::as_object)
            && let Some(start) = date_of(t, "start")
        {
            for d in repeats_ahead(start, rule, &first, &end) {
                if let Some(slot) = slots.get_mut(d.as_str()) {
                    let key = format!("rep:{}:{d}", id_of(t));
                    slot.untimed.push(Untimed {
                        rank: 3,
                        priority: priority_of(t),
                        item: task_item(t, ItemKind::Ghost, key),
                    });
                }
            }
        }
    }
    for (day, u) in starts {
        if let Some(slot) = slots.get_mut(day) {
            slot.untimed.push(u);
        }
    }
    for (day, slot) in &mut slots {
        let from = cx.tz.local_ms(day, "00:00");
        let to = cx.tz.local_ms(&add_days(day, 1.0), "00:00");
        for e in &events {
            let o = e.occ;
            let (When::Ms(s), When::Ms(t)) = (&o.start, &o.end) else {
                continue;
            };
            let key = format!("{}/{}", e.calendar_id, o.key);
            if o.all_day || spanned.contains(&key) || *s >= to || *t <= from {
                continue;
            }
            let start = minutes_in_day(*s, day, cx);
            slot.timed.push(Timed {
                start,
                end: minutes_in_day(*t, day, cx).max(start + SNAP),
                point: false,
                item: MonthItem {
                    key,
                    kind: ItemKind::Event,
                    task_id: None,
                    list_id: None,
                    title: o.title.clone(),
                    color: Some(e.color.clone()).filter(|c| !c.is_empty()),
                    free: o.free,
                    done: e.declined,
                    due: false,
                    look_only: false,
                },
            });
        }
    }

    let days_out = days
        .iter()
        .map(|d| slots.remove(d.as_str()).unwrap_or_default())
        .map(
            |Slot {
                 mut untimed,
                 mut timed,
             }| {
                untimed.sort_by(|a, b| a.rank.cmp(&b.rank).then(b.priority.cmp(&a.priority)));
                timed.sort_by_key(|t| t.start);
                (untimed.into_iter().map(|u| u.item).collect(), timed)
            },
        )
        .collect();
    Collected { spans, days_out }
}

/// The month `month` (`YYYY-MM`; `None`: today's): every day of its weeks with its items, and
/// each week's bars. `picks`: what [`picks_of`] took from each of `view.lists`, in their order.
#[must_use]
pub(super) fn build(
    view: &ViewData,
    cx: &Cx,
    cals: &Calendars,
    layers: &Layers<'_>,
    month: Option<&str>,
    picks: &[&ViewPicks],
) -> CalendarMonth {
    let this_month = cx.today.get(..7).unwrap_or_default().to_owned();
    let ym = month_or_today(month, cx);
    let month = shift_month(ym, 0);
    let days = month_days(&month, cx.week_start);
    if days.is_empty() {
        return CalendarMonth {
            prev: shift_month(ym, -1),
            next: shift_month(ym, 1),
            month,
            this_month,
            today: cx.today.clone(),
            next_day_at: cx.tz.next_midnight(cx.now),
            weekdays: Vec::new(),
            weeks: Vec::new(),
        };
    }
    let Collected { spans, days_out } = collect(view, cx, cals, layers, &days, picks);
    let mut days_out = days_out.into_iter();
    let today = cx.today.as_str();

    let mut weeks = Vec::new();
    for week in days.chunks(7) {
        let mut bars = span_bars(&spans, week);
        let most = u32::try_from(MOST_A_DAY).unwrap_or(u32::MAX);
        let mut out_days = Vec::new();
        for (col, date) in week.iter().enumerate() {
            let (un, ti) = days_out.next().unwrap_or_default();
            let mut bar_lines: Vec<u32> = bars
                .iter()
                .filter(|b| usize::from(b.start) <= col && usize::from(b.end) >= col)
                .map(|b| b.line)
                .collect();
            bar_lines.sort_unstable();
            let items: Vec<MonthItem> = un
                .into_iter()
                .chain(ti.into_iter().map(|t| t.item))
                .collect();
            let hidden = bar_lines.iter().filter(|&&l| l >= most).count()
                + items.len().saturating_sub(MOST_A_DAY);
            bar_lines.retain(|&l| l < most);
            out_days.push(MonthDay {
                day: date
                    .get(8..)
                    .and_then(|d| d.parse().ok())
                    .unwrap_or_default(),
                in_month: date.starts_with(&month),
                today: date == today,
                date: date.clone(),
                bar_lines,
                items: items.into_iter().take(MOST_A_DAY).collect(),
                more: u32::try_from(hidden).unwrap_or(u32::MAX),
            });
        }
        bars.retain(|b| b.line < most);
        weeks.push(MonthWeek {
            days: out_days,
            bars,
        });
    }
    let weekdays = days
        .iter()
        .take(7)
        .filter_map(|d| weekday_of(d).ok())
        .filter_map(|w| u8::try_from(w).ok())
        .collect();
    CalendarMonth {
        prev: shift_month(ym, -1),
        next: shift_month(ym, 1),
        month,
        this_month,
        today: cx.today.clone(),
        next_day_at: cx.tz.next_midnight(cx.now),
        weekdays,
        weeks,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn month_days_cover_whole_weeks() {
        // December 2026 starts on a Tuesday: Monday-first weeks from Nov 30, five rows.
        let d = month_days("2026-12", 1);
        assert_eq!(d.first().map(String::as_str), Some("2026-11-30"));
        assert_eq!(d.len(), 35);
        assert_eq!(d.last().map(String::as_str), Some("2027-01-03"));
        // Sunday first: Nov 29 to Jan 2.
        let d = month_days("2026-12", 0);
        assert_eq!(d.first().map(String::as_str), Some("2026-11-29"));
        assert_eq!(d.last().map(String::as_str), Some("2027-01-02"));
        // February 2026 from Sunday: exactly four weeks.
        assert_eq!(month_days("2026-02", 0).len(), 28);
    }

    /// The web's `rangeDays`, `spanBars` and `repeatsAhead` on the same input
    /// (`apps/web/src/lib/rust-calendar-month-fixtures.test.ts` writes the file).
    #[test]
    fn grids_bars_and_repeats_match_the_web() {
        let fx: Value =
            serde_json::from_str(include_str!("../../fixtures/calendar-month.fixture.json"))
                .unwrap_or_default();
        let strs = |v: &Value| -> Vec<String> {
            v.as_array()
                .into_iter()
                .flatten()
                .filter_map(Value::as_str)
                .map(str::to_owned)
                .collect()
        };
        let grids = fx["grids"].as_array().cloned().unwrap_or_default();
        assert_eq!(grids.len(), 12);
        for g in &grids {
            let month = g["month"].as_str().unwrap_or_default();
            let days = month_days(month, g["startsOn"].as_i64().unwrap_or_default());
            assert_eq!(days, strs(&g["days"]), "{month} {}", g["startsOn"]);
        }
        let spans: Vec<Span> = fx["spans"]
            .as_array()
            .into_iter()
            .flatten()
            .map(|s| Span {
                key: s["key"].as_str().unwrap_or_default().to_owned(),
                from: s["from"].as_str().unwrap_or_default().to_owned(),
                to: s["to"].as_str().unwrap_or_default().to_owned(),
                task_id: None,
                list_id: None,
                title: String::new(),
                color: None,
                free: false,
                look_only: false,
            })
            .collect();
        for w in fx["bars"].as_array().into_iter().flatten() {
            let bars: Vec<Value> = span_bars(&spans, &strs(&w["week"]))
                .into_iter()
                .map(|b| {
                    serde_json::json!({ "key": b.key, "start": b.start, "end": b.end,
                        "line": b.line, "cutStart": b.cut_start, "cutEnd": b.cut_end })
                })
                .collect();
            assert_eq!(Value::from(bars), w["bars"], "{}", w["week"][0]);
        }
        for r in fx["repeats"].as_array().into_iter().flatten() {
            let rule = r["rule"].as_object().cloned().unwrap_or_default();
            let text = |k: &str| r[k].as_str().unwrap_or_default();
            let days = repeats_ahead(text("date"), &rule, text("from"), text("to"));
            assert_eq!(days, strs(&r["days"]), "{r}");
        }
    }

    #[test]
    fn months_shift_over_years() {
        assert_eq!(shift_month((2026, 12), 1), "2027-01");
        assert_eq!(shift_month((2026, 1), -1), "2025-12");
        assert_eq!(month_of("2026-13"), None);
        assert_eq!(month_of("x"), None);
    }
}
