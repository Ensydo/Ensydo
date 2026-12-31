//! The calendar's Day, 3 days and Schedule on phones (`apps/web` `CalendarPhone.svelte`, its data
//! from `calendar-page/view.svelte.ts`: `byDay`, `spans`, `agendaOf`; `calendar-layout.ts`
//! `placeBlocks`, `taskBlock`, `minutesInDay`). A run of consecutive days with, per day, what
//! covers it whole, its untimed items and its timed blocks placed side by side where they
//! overlap. Facts only: the shell names the days, draws the hour grid and the rows.

use ensydo_kernel::dates::add_days;
use ensydo_kernel::habits::{week_of, weekday_of};
use ensydo_kernel::js::cmp_utf16;
use ensydo_kernel::view::ViewData;
use serde::{Deserialize, Serialize};

use super::Cx;
use super::calendar_page::{
    Collected, ItemKind, Layers, MonthBar, MonthItem, POINT_ROOM, SNAP, Span, Timed, collect,
    on_grid, span_bars,
};
use super::calendar_plan::DayPlan;
use super::calendar_rings::{DayRing, RingRoutine};
use super::calendars::{Calendars, collate};
use super::views::ViewPicks;

/// The most days a key shows (Schedule's 14).
pub const MAX_DAYS: u8 = 14;

/// A timed item placed in its day's column.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DayBlock {
    /// What it is.
    pub item: MonthItem,
    /// Minutes from midnight.
    pub start: u16,
    /// Minutes from midnight, exclusive; `start` for a point.
    pub end: u16,
    /// A task with a time but no duration: a chip at its time, no length.
    pub point: bool,
    /// Its column among the blocks it overlaps, from 0.
    pub column: u8,
    /// How many columns its group of overlapping blocks shares.
    pub columns: u8,
}

/// One day of the run.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DaysDay {
    /// `YYYY-MM-DD`.
    pub date: String,
    /// Day of the month.
    pub day: u8,
    /// Day of the week, 0 = Sunday.
    pub weekday: u8,
    /// Whether it's today.
    pub today: bool,
    /// What covers it whole (Schedule's rows on top): tasks over several days, all-day events.
    pub spans: Vec<MonthItem>,
    /// Its untimed items: deadlines, tasks, done ones, repeats.
    pub untimed: Vec<MonthItem>,
    /// Its timed items by start, placed.
    pub blocks: Vec<DayBlock>,
    /// Its routines' ring (today and before, while a routine shows): the screen's `routines`.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub ring: Option<DayRing>,
    /// Plan mode's booked hours and free stretches (today and after; the shell shows them while
    /// Plan is on).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub plan: Option<DayPlan>,
}

/// The screen [`super::ScreenKey::CalendarDays`].
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CalendarDays {
    /// The first day.
    pub from: String,
    /// The first day one page earlier and later.
    pub prev: String,
    /// See `prev`.
    pub next: String,
    /// Today, `YYYY-MM-DD`.
    pub today: String,
    /// When today ends (epoch ms): the shell sends `tick` then.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub next_day_at: Option<i64>,
    /// When today's free stretches next move (epoch ms), while Plan mode is on: the shell sends
    /// `tick` then too.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub plan_moves_at: Option<i64>,
    /// The bars over the run's days (the time grid's all-day row), as the month's per week.
    pub bars: Vec<MonthBar>,
    /// The days, in order.
    pub days: Vec<DaysDay>,
    /// The routines the days' rings count, in their order (`calendar_rings`).
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub routines: Vec<RingRoutine>,
}

/// The run's first day: `from` (none: today); for a run of 7 days, the first day of its week
/// (the phone's Week, the web's `rangeDays(…, 'week', weekStartsOn())`).
fn first_of(cx: &Cx, from: Option<&str>, count: u8) -> String {
    let first = from.filter(|f| weekday_of(f).is_ok()).unwrap_or(&cx.today);
    if count == WEEK
        && let Ok(week) = week_of(first, cx.week_start)
    {
        return week;
    }
    first.to_owned()
}

/// A run of this many days is a week, from its first day.
pub const WEEK: u8 = 7;

/// The days a key shows: `count` (1 to [`MAX_DAYS`]) from [`first_of`].
fn days_of(cx: &Cx, from: Option<&str>, count: u8) -> Vec<String> {
    let first = first_of(cx, from, count);
    let mut out = vec![first];
    for _ in 1..count.clamp(1, MAX_DAYS) {
        let next = add_days(out.last().map_or("", String::as_str), 1.0);
        out.push(next);
    }
    out
}

/// The first day and the day after the last.
fn bounds(cx: &Cx, from: Option<&str>, count: u8) -> (String, String) {
    let first = first_of(cx, from, count);
    let end = add_days(&first, f64::from(count.clamp(1, MAX_DAYS)));
    (first, end)
}

/// Whether task `t` can be on the run.
pub(super) fn concerns(
    t: &ensydo_kernel::tasks::Obj,
    cx: &Cx,
    from: Option<&str>,
    count: u8,
) -> bool {
    let (first, end) = bounds(cx, from, count);
    on_grid(t, &first, &end)
}

/// List `list`'s open and done tasks that can be on the run, in its order.
pub(super) fn picks_of(
    view: &ViewData,
    cx: &Cx,
    from: Option<&str>,
    count: u8,
    list: &str,
) -> ViewPicks {
    let Some(l) = view.all_lists.get(list) else {
        return ViewPicks::default();
    };
    let (first, end) = bounds(cx, from, count);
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

/// `placeBlocks`: each group of blocks that overlap one another (directly or through others)
/// shares the width; a block takes the first column free at its start. A point counts as
/// [`POINT_ROOM`] long, anything else at least [`SNAP`].
fn place(mut timed: Vec<Timed>) -> Vec<DayBlock> {
    timed.sort_by(|a, b| {
        a.start
            .cmp(&b.start)
            .then(b.end.cmp(&a.end))
            .then_with(|| collate(&a.item.key, &b.item.key))
    });
    let mut out: Vec<DayBlock> = Vec::with_capacity(timed.len());
    let mut group_from = 0;
    let mut group_end = -1;
    let mut column_ends: Vec<i64> = Vec::new();
    let close = |out: &mut Vec<DayBlock>, from: usize, ends: &mut Vec<i64>| {
        let n = u8::try_from(ends.len()).unwrap_or(u8::MAX);
        for b in out.iter_mut().skip(from) {
            b.columns = n;
        }
        ends.clear();
    };
    for t in timed {
        let room = if t.point { POINT_ROOM } else { SNAP };
        let end = t.end.max(t.start + room);
        if t.start >= group_end {
            close(&mut out, group_from, &mut column_ends);
            group_from = out.len();
        }
        let column = if let Some((i, e)) = column_ends
            .iter_mut()
            .enumerate()
            .find(|(_, e)| **e <= t.start)
        {
            *e = end;
            i
        } else {
            column_ends.push(end);
            column_ends.len() - 1
        };
        group_end = group_end.max(end);
        out.push(DayBlock {
            item: t.item,
            start: u16::try_from(t.start).unwrap_or_default(),
            end: u16::try_from(t.end).unwrap_or_default(),
            point: t.point,
            column: u8::try_from(column).unwrap_or(u8::MAX),
            columns: 1,
        });
    }
    close(&mut out, group_from, &mut column_ends);
    out
}

/// A span as a row of the days it covers.
fn span_item(s: &Span) -> MonthItem {
    MonthItem {
        key: s.key.clone(),
        kind: if s.task_id.is_some() {
            ItemKind::Task
        } else {
            ItemKind::Event
        },
        task_id: s.task_id.clone(),
        list_id: s.list_id.clone(),
        title: s.title.clone(),
        color: s.color.clone(),
        free: s.free,
        done: false,
        due: false,
        look_only: s.look_only,
    }
}

/// `count` days from `from` (none: today). A page is `count` days, or 7 for longer runs
/// (Schedule's 14 move by a week). `picks`: what [`picks_of`] took from each of `view.lists`.
/// `plan`: the settings' `planHours`, and whether Plan mode is on (To schedule shown): only then
/// is [`CalendarDays::plan_moves_at`] set, so the clock wakes nothing while it's off.
#[must_use]
pub(super) fn build(
    view: &ViewData,
    cx: &Cx,
    cals: &Calendars,
    layers: &Layers<'_>,
    (from, count): (Option<&str>, u8),
    picks: &[&ViewPicks],
    (plan_hours, plan_on): (Option<&serde_json::Value>, bool),
) -> CalendarDays {
    let days = days_of(cx, from, count);
    let first = days.first().cloned().unwrap_or_default();
    let step = f64::from(count.clamp(1, 7));
    let Collected { spans, days_out } = collect(view, cx, cals, layers, &days, picks);
    let bars = span_bars(&spans, &days);
    let routines = super::calendar_rings::routines(view, layers);
    let rings = super::calendar_rings::rings(&routines, &days, &cx.today, cx.week_start);
    let out = days
        .iter()
        .zip(days_out)
        .zip(rings)
        .map(|((date, (untimed, timed)), ring)| {
            let covers =
                |s: &&Span| cmp_utf16(&s.from, date).is_le() && cmp_utf16(&s.to, date).is_gt();
            DaysDay {
                day: date
                    .get(8..)
                    .and_then(|d| d.parse().ok())
                    .unwrap_or_default(),
                weekday: weekday_of(date)
                    .ok()
                    .and_then(|w| u8::try_from(w).ok())
                    .unwrap_or_default(),
                today: *date == cx.today,
                plan: super::calendar_plan::day(cx, plan_hours, date, &timed),
                spans: spans.iter().filter(covers).map(span_item).collect(),
                untimed,
                blocks: place(timed),
                date: date.clone(),
                ring,
            }
        })
        .collect();
    CalendarDays {
        prev: add_days(&first, -step),
        next: add_days(&first, step),
        from: first,
        today: cx.today.clone(),
        next_day_at: cx.tz.next_midnight(cx.now),
        plan_moves_at: plan_on
            .then(|| super::calendar_plan::moves_at(cx, plan_hours, &days))
            .flatten(),
        bars,
        days: out,
        routines: routines.into_iter().map(|(r, _)| r).collect(),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn timed(key: &str, start: i64, end: i64, point: bool) -> Timed {
        Timed {
            start,
            end,
            point,
            item: MonthItem {
                key: key.into(),
                kind: ItemKind::Task,
                task_id: None,
                list_id: None,
                title: String::new(),
                color: None,
                free: false,
                done: false,
                due: false,
                look_only: false,
            },
        }
    }

    #[test]
    fn overlapping_blocks_share_the_width() {
        let placed = place(vec![
            timed("a", 540, 600, false),
            timed("b", 570, 630, false),
            timed("c", 600, 660, false),
            timed("d", 720, 720, true),
            timed("e", 740, 800, false),
        ]);
        let got: Vec<(&str, u8, u8)> = placed
            .iter()
            .map(|b| (b.item.key.as_str(), b.column, b.columns))
            .collect();
        // a and b overlap, c takes a's column once a ends; d is a point with 30 min room, so e
        // (at 12:20) sits beside it.
        assert_eq!(
            got,
            vec![
                ("a", 0, 2),
                ("b", 1, 2),
                ("c", 0, 2),
                ("d", 0, 2),
                ("e", 1, 2)
            ]
        );
    }

    /// The web's `placeBlocks` on the same days (`apps/web/src/lib/rust-calendar-month-fixtures.test.ts`
    /// writes the file).
    #[test]
    fn placing_matches_the_web() {
        let fx: serde_json::Value =
            serde_json::from_str(include_str!("../../fixtures/calendar-month.fixture.json"))
                .unwrap_or_default();
        let days = fx["placed"].as_array().cloned().unwrap_or_default();
        assert_eq!(days.len(), 3);
        for d in &days {
            let blocks = d["blocks"]
                .as_array()
                .into_iter()
                .flatten()
                .map(|b| {
                    timed(
                        b["key"].as_str().unwrap_or_default(),
                        b["start"].as_i64().unwrap_or_default(),
                        b["end"].as_i64().unwrap_or_default(),
                        b["point"].as_bool().unwrap_or_default(),
                    )
                })
                .collect();
            let got: Vec<serde_json::Value> = place(blocks)
                .into_iter()
                .map(|b| {
                    serde_json::json!({ "key": b.item.key, "column": b.column, "columns": b.columns })
                })
                .collect();
            assert_eq!(serde_json::Value::from(got), d["placed"]);
        }
    }
}
