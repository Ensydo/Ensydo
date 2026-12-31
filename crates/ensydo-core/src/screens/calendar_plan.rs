//! The calendar's Plan mode on phones (`apps/web` `calendar-page/plan.svelte.ts` `phonePlan`,
//! `toSchedule`; `view.svelte.ts` `bookedOn`, `gapsOn`; `calendar-layout.ts` `bookedMinutes`,
//! `freeGaps`; `plan-hours.ts` `planWindow`): what's left to schedule, and per day the hours
//! booked and the free stretches within its planning hours. Placing a task is the `calendar`
//! `move` event.

use ensydo_kernel::dates::add_days;
use ensydo_kernel::habits::weekday_of;
use ensydo_kernel::js::{cmp_utf16, truthy};
use ensydo_kernel::tasks::Obj;
use ensydo_kernel::view::ViewData;
use ensydo_kernel::zone::Zone as _;
use serde::{Deserialize, Serialize};
use serde_json::Value;

use super::Cx;
use super::calendar_page::{Layers, Timed, text};
use super::calendars::collate;

/// The most tasks To schedule offers on a phone.
pub const MAX_TASKS: usize = 200;
/// The shortest free stretch shown (minutes).
const MIN_GAP: i64 = 45;
/// Schedule shows the booked hours and free stretches of this many days from today.
const AGENDA_DAYS: f64 = 3.0;

/// A task To schedule offers.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PlanTask {
    /// The task's id.
    pub id: String,
    /// Its title.
    pub title: String,
    /// Its list.
    pub list_id: String,
    /// Its start day when that's past (overdue), else none (no date).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub overdue: Option<String>,
    /// How long it takes (minutes), when set.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub duration: Option<u32>,
}

/// The screen [`super::ScreenKey::CalendarPlan`]: To schedule.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CalendarPlan {
    /// Overdue tasks, then those without a date (not Someday), each by priority then title; at
    /// most [`MAX_TASKS`].
    pub tasks: Vec<PlanTask>,
    /// How many there are in all (the plan bar's count).
    pub count: u32,
    /// Today, `YYYY-MM-DD` (overdue days and the slot's day are named from it).
    pub today: String,
}

/// A free stretch of a day (minutes from midnight).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct Gap {
    /// Where it starts.
    pub start: u16,
    /// Where it ends (exclusive).
    pub end: u16,
}

/// A day's Plan mode facts, today and after.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DayPlan {
    /// Minutes booked by timed tasks and events (not those marked free).
    pub booked: u16,
    /// Its free stretches within its planning hours (from now today), at least 45 min each.
    pub gaps: Vec<Gap>,
    /// Schedule shows them (today and the two days after).
    pub soon: bool,
}

/// To schedule from the shown lists' open tasks.
#[must_use]
pub(super) fn build(view: &ViewData, cx: &Cx, layers: &Layers<'_>) -> CalendarPlan {
    let today = cx.today.as_str();
    let mut overdue: Vec<&Obj> = Vec::new();
    let mut undated: Vec<&Obj> = Vec::new();
    for id in &view.lists {
        if !layers.shown(&format!("list:{id}")) {
            continue;
        }
        // Nothing in a list the user may only look at is theirs to schedule.
        let Some(list) = (view.all_lists.get(id)).filter(|l| !truthy(l.fields.get("lookOnly")))
        else {
            continue;
        };
        for t in list.open.iter().filter_map(|id| view.tasks.get(id)) {
            if text(t, "kind").is_some_and(|k| k != "task") {
                continue;
            }
            match start_date(t) {
                Some(d) if cmp_utf16(d, today).is_lt() => overdue.push(t),
                None if !truthy(t.get("someday")) => undated.push(t),
                _ => {}
            }
        }
    }
    let order = |a: &&Obj, b: &&Obj| {
        priority(b).cmp(&priority(a)).then_with(|| {
            collate(
                text(a, "title").unwrap_or(""),
                text(b, "title").unwrap_or(""),
            )
        })
    };
    overdue.sort_by(order);
    undated.sort_by(order);
    let count = u32::try_from(overdue.len() + undated.len()).unwrap_or(u32::MAX);
    let tasks = overdue
        .iter()
        .chain(undated.iter())
        .take(MAX_TASKS)
        .map(|t| PlanTask {
            id: text(t, "id").unwrap_or_default().to_owned(),
            title: text(t, "title").unwrap_or_default().to_owned(),
            list_id: text(t, "listId").unwrap_or_default().to_owned(),
            overdue: start_date(t)
                .filter(|d| cmp_utf16(d, today).is_lt())
                .map(str::to_owned),
            duration: t
                .get("duration")
                .and_then(Value::as_f64)
                .filter(|d| *d >= 1.0)
                .map(minutes),
        })
        .collect();
    CalendarPlan {
        tasks,
        count,
        today: today.to_owned(),
    }
}

/// A task's duration as whole minutes.
#[expect(
    clippy::cast_possible_truncation,
    clippy::cast_sign_loss,
    reason = "clamped to u32 first"
)]
fn minutes(d: f64) -> u32 {
    d.round().clamp(0.0, f64::from(u32::MAX)) as u32
}

fn start_date(t: &Obj) -> Option<&str> {
    t.get("start")?
        .as_object()?
        .get("date")?
        .as_str()
        .filter(|d| !d.is_empty())
}

fn priority(t: &Obj) -> i64 {
    t.get("priority").and_then(Value::as_i64).unwrap_or(0)
}

/// `minutesOf`: "HH:mm" as minutes ("24:00" is 1440).
fn minutes_of(time: &str) -> Option<i64> {
    let (h, m) = time.split_once(':')?;
    Some(h.parse::<i64>().ok()? * 60 + m.parse::<i64>().ok()?)
}

/// `planWindow`: `day`'s planning hours in minutes from the settings' `planHours` (Sunday first;
/// missing: 8:00 to 21:00 every day), or none on a day without planning.
#[must_use]
pub fn window(hours: Option<&Value>, day: &str) -> Option<(i64, i64)> {
    let weekday = usize::try_from(weekday_of(day).ok()?).ok()?;
    let (from, to) = match hours.and_then(Value::as_array) {
        Some(days) => {
            let d = days.get(weekday)?.as_object()?;
            (
                minutes_of(d.get("from")?.as_str()?)?,
                minutes_of(d.get("to")?.as_str()?)?,
            )
        }
        None => (8 * 60, 21 * 60),
    };
    (to > from).then_some((from, to))
}

/// `bookedMinutes`: the minutes the blocks cover, overlaps counted once.
fn booked(blocks: &[(i64, i64)]) -> i64 {
    let mut total = 0;
    let mut up_to = 0;
    for &(s, e) in blocks {
        let start = s.max(up_to);
        if e > start {
            total += e - start;
        }
        up_to = up_to.max(e);
    }
    total
}

/// `freeGaps`: the stretches of `[from, to)` no block covers, at least [`MIN_GAP`] long.
fn free_gaps(blocks: &[(i64, i64)], from: i64, to: i64) -> Vec<(i64, i64)> {
    let mut out = Vec::new();
    let mut at = from;
    for &(s, e) in blocks {
        if e <= at {
            continue;
        }
        if s >= to {
            break;
        }
        if s - at >= MIN_GAP {
            out.push((at, s));
        }
        at = at.max(e);
    }
    if to - at >= MIN_GAP {
        out.push((at, to));
    }
    out
}

/// The minutes of the day now.
fn now_minute(cx: &Cx) -> i64 {
    minutes_of(&cx.tz.local_time(cx.now)).unwrap_or(0)
}

/// `day`'s booked minutes and free stretches (`timed`: its timed items), none before today.
#[must_use]
pub(super) fn day(cx: &Cx, hours: Option<&Value>, date: &str, timed: &[Timed]) -> Option<DayPlan> {
    let today = cx.today.as_str();
    if cmp_utf16(date, today).is_lt() {
        return None;
    }
    let mut blocks: Vec<(i64, i64)> = timed
        .iter()
        .filter(|t| !t.item.free)
        .map(|t| (t.start, t.end))
        .collect();
    blocks.sort_by_key(|b| b.0);
    let gaps = window(hours, date)
        .map(|(from, to)| {
            let from = if date == today {
                from.max((now_minute(cx) + 29) / 30 * 30)
            } else {
                from
            };
            free_gaps(&blocks, from, to)
        })
        .unwrap_or_default();
    let minute = |m: i64| u16::try_from(m.clamp(0, 24 * 60)).unwrap_or_default();
    Some(DayPlan {
        booked: minute(booked(&blocks)),
        gaps: gaps
            .into_iter()
            .map(|(start, end)| Gap {
                start: minute(start),
                end: minute(end),
            })
            .collect(),
        soon: cmp_utf16(date, &add_days(today, AGENDA_DAYS)).is_lt(),
    })
}

/// When today's free stretches next move (epoch ms): the minute after the next half hour, when
/// "from now" rounds up to the half hour after it (at 10:31 they start at 11:00, the web's
/// `Math.ceil(nowMin / 30) * 30` read each minute); none once today's planning hours are behind,
/// or when the run doesn't show today.
#[must_use]
pub(super) fn moves_at(cx: &Cx, hours: Option<&Value>, days: &[String]) -> Option<i64> {
    if !days.contains(&cx.today) {
        return None;
    }
    let (_, to) = window(hours, &cx.today)?;
    let next = next_move(now_minute(cx));
    // From then on the stretches start at `next + 29`: past the planning hours, nothing moves.
    if next > to {
        return None;
    }
    let time = format!("{:02}:{:02}", next / 60, next % 60);
    // The days the clocks change (`local_ms`, as `Date`): a time skipped in spring lands after
    // the gap, so they move a little late once; in autumn's repeated hour a time is its first
    // pass, already behind during the second, so the shell's tick for it is spent at once and the
    // stretches wait for the next refresh: up to half an hour late, once a year. Left so.
    #[expect(clippy::cast_possible_truncation, reason = "ms, < 2^53")]
    Some(cx.tz.local_ms(&cx.today, &time) as i64)
}

/// The next minute after `now` where `ceil(minute / 30)` grows: one past a half hour.
fn next_move(now: i64) -> i64 {
    ((now - 1).div_euclid(30) + 1) * 30 + 1
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn booked_counts_overlaps_once() {
        assert_eq!(booked(&[(540, 600), (570, 630), (700, 700)]), 90);
    }

    #[test]
    fn free_gaps_as_the_web() {
        // 8:00–12:00 with a block 9:00–10:00 and a point at 11:00 (`freeGaps` in calendar-layout.ts).
        assert_eq!(
            free_gaps(&[(540, 600), (660, 660)], 480, 720),
            vec![(480, 540), (600, 660), (660, 720)]
        );
        assert_eq!(free_gaps(&[(500, 700)], 480, 720), Vec::<(i64, i64)>::new());
    }

    #[test]
    fn the_stretches_move_the_minute_after_each_half_hour() {
        assert_eq!(next_move(0), 1);
        assert_eq!(next_move(1), 31);
        assert_eq!(next_move(629), 631);
        // 10:30 still starts at 10:30; 10:31 starts at 11:00, so the next move is 11:01.
        assert_eq!(next_move(630), 631);
        assert_eq!(next_move(631), 661);
        assert_eq!(next_move(659), 661);
        assert_eq!(next_move(660), 661);
    }

    #[test]
    fn window_reads_the_planning_hours() {
        // 2026-12-20 is a Sunday.
        assert_eq!(window(None, "2026-12-20"), Some((480, 1260)));
        let hours = json!([null, {"from": "09:00", "to": "17:30"}, null, null, null, null, null]);
        assert_eq!(window(Some(&hours), "2026-12-20"), None);
        assert_eq!(window(Some(&hours), "2026-12-21"), Some((540, 1050)));
        let backwards = json!([{"from": "10:00", "to": "09:00"}]);
        assert_eq!(window(Some(&backwards), "2026-12-20"), None);
    }
}
