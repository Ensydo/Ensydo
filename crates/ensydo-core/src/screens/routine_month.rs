//! A routine's month calendar (`ScreenKey::RoutineMonth { id, month }`): the month at the foot of
//! its details (`HabitHistory.svelte` `mode="month"`, as `HabitDetail.svelte` shows it). Each day's
//! state and pie as the year's ([`super::routines_page::RoutineDetails::year`]), whether a tap
//! cycles it or opens its Add sheet (`dayTap`), and on a chore in a list, whom each done day is
//! credited to (`credits`). Facts only: the shell words the month and the weekdays.

use ensydo_kernel::habits::{first_day, shift_date, week_of};
use ensydo_kernel::js::truthy;
use ensydo_kernel::routines::{Kind, Track, credits, day_progress, days_between};
use ensydo_kernel::view::ViewData;
use serde::{Deserialize, Serialize};
use serde_json::Value;

use super::Cx;
use super::members::{self, Avatar, Fetch, People};
use super::routine_taps::{self, DayTap};
use super::routines::by_person_days;
use super::routines_page::day_state_from;

/// What a tap on a day does (`dayTap`).
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum MonthTap {
    /// It cycles: done, skipped, nothing (send `routine::Tap::Day`).
    Cycle,
    /// It opens the day's Add sheet (`ScreenKey::RoutineDay`).
    Edit,
}

/// Whom a done day is credited to.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Face {
    /// Their user id.
    pub id: String,
    /// Their avatar.
    pub avatar: Avatar,
}

/// A day of the month.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct MonthDay {
    /// The date.
    pub date: String,
    /// The day of the month (1–31).
    pub day: u32,
    /// `routineDayState` (as [`super::routines_page::HistoryDay::state`]).
    pub state: String,
    /// A part-done day's pie (0–360).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub pie: Option<u16>,
    /// After today.
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    pub ahead: bool,
    /// Today (a ring around it).
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    pub today: bool,
    /// Its number goes on the fill's ink (`onFill`: done, kept, over).
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    pub on_fill: bool,
    /// What a tap does; `None`: not a button (after today, or the user doesn't take part).
    pub tap: Option<MonthTap>,
    /// A chore in a list, done that day: whom it's credited to.
    pub face: Option<Face>,
    /// Days from today to the day (0 today, -1 yesterday), for its label (`dayLabel`).
    pub days: i64,
    /// A part-done day: how much of how much, for its label (`habit_state_partial`).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub of: Option<Of>,
}

/// How much of a day's goal is checked in.
#[derive(Debug, Clone, Copy, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Of {
    /// Checked in, in the unit.
    pub amount: f64,
    /// Of this much.
    pub need: f64,
}

/// The hint under the month (`HabitDetail.svelte`, the touch words).
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum Hint {
    /// A plain once-a-day routine: "Tap a day to mark it done or skipped".
    Plain,
    /// A count or an amount: "Tap a day to change its amount".
    Count,
}

/// A routine's month.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RoutineMonth {
    /// The routine's id.
    pub id: String,
    /// The month shown (`YYYY-MM`).
    pub month: String,
    /// It's in today's year (its name leaves the year out).
    pub this_year: bool,
    /// The month's name and its buttons show (the user takes part: days are buttons).
    pub nav: bool,
    /// The month before (the key's `month` for ‹).
    pub prev: String,
    /// The month after; `None` when this is today's month (› is off).
    pub next: Option<String>,
    /// The header's weekdays in order (0 = Sunday), from the week's first day.
    pub weekdays: Vec<i64>,
    /// Blanks before the 1st.
    pub pad: usize,
    /// The month's days.
    pub days: Vec<MonthDay>,
    /// The hint under it; `None` for Avoid and a routine the user only watches.
    pub hint: Option<Hint>,
}

/// `YYYY-MM` moved by `by` months; `None` when `month` isn't one.
fn move_month(month: &str, by: i32) -> Option<String> {
    let b = month.as_bytes();
    let digits =
        |r: std::ops::Range<usize>| b.get(r).is_some_and(|d| d.iter().all(u8::is_ascii_digit));
    if b.len() != 7 || b.get(4) != Some(&b'-') || !digits(0..4) || !digits(5..7) {
        return None;
    }
    let y: i32 = month.get(..4)?.parse().ok()?;
    let m: i32 = month.get(5..7)?.parse().ok()?;
    if !(1..=12).contains(&m) {
        return None;
    }
    let n = y * 12 + (m - 1) + by;
    Some(format!(
        "{:04}-{:02}",
        n.div_euclid(12),
        n.rem_euclid(12) + 1
    ))
}

/// Routine `id`'s `month` (`YYYY-MM`; `None`: today's), archived or not; `None` when there's no
/// such routine or the month isn't one.
#[must_use]
pub fn build<'a>(
    view: &ViewData,
    cx: &Cx,
    id: &str,
    month: Option<&str>,
    members: &dyn Fn(&str) -> Option<&'a People>,
) -> Option<RoutineMonth> {
    let h = view
        .habits
        .iter()
        .chain(&view.archived_habits)
        .find(|h| h.get("id").and_then(Value::as_str) == Some(id))?;
    let today = cx.today.as_str();
    let ws = cx.week_start;
    let month = month.unwrap_or(today.get(..7)?).to_owned();
    // A month that isn't one: no such screen.
    move_month(&month, 0)?;
    let first = format!("{month}-01");
    let start = week_of(&first, ws).ok()?;
    let t = Track::from_json(h.get("data").unwrap_or(&Value::Null));
    let takes_part = truthy(h.get("takesPart"));
    let watching = truthy(h.get("watching"));
    let list = h
        .get("listId")
        .and_then(Value::as_str)
        .filter(|l| !l.is_empty());
    // A chore in a list: who each done day is credited to (the last of the day).
    let faces: Option<std::collections::BTreeMap<String, String>> =
        (t.routine.kind == Kind::Chore && list.is_some()).then(|| {
            credits(&by_person_days(h), t.routine.target)
                .into_iter()
                .map(|c| (c.date, c.member))
                .collect()
        });
    let found = faces.as_ref().and(list).and_then(members);
    let rows =
        found.map(|p| members::build(view, cx, list.unwrap_or(""), Some(p), Fetch::Ready).people);
    let avatar = |user: &str| {
        rows.iter()
            .flatten()
            .find(|r| r.id == user)
            .map_or_else(|| members::person_of(view, user).1, |r| r.avatar.clone())
    };
    let pad = usize::try_from(days_between(&start, &first).unwrap_or(0)).unwrap_or(0);
    let mut days = Vec::new();
    // Where its history starts, found once (it reads every check-in).
    let begins = first_day(&t.data);
    let mut d = first.clone();
    let mut n = 1;
    while d.starts_with(&month) {
        let hd = day_state_from(&t, d.clone(), today, ws, &begins);
        let tap = (takes_part && d.as_str() <= today).then(|| match routine_taps::day_tap(h, &d) {
            DayTap::Edit => MonthTap::Edit,
            DayTap::Write { .. } => MonthTap::Cycle,
        });
        let face = (hd.state == "done")
            .then(|| faces.as_ref().and_then(|f| f.get(&d)))
            .flatten()
            .map(|m| Face {
                id: m.clone(),
                avatar: avatar(m),
            });
        let of = (hd.state == "partial").then(|| {
            let p = day_progress(&t, &d);
            Of {
                amount: p.amount,
                need: p.need,
            }
        });
        days.push(MonthDay {
            days: days_between(today, &d).unwrap_or(0),
            of,
            day: n,
            today: d == today,
            on_fill: matches!(hd.state.as_str(), "done" | "kept" | "over"),
            state: hd.state,
            pie: hd.pie,
            ahead: hd.ahead,
            date: d.clone(),
            tap,
            face,
        });
        n += 1;
        let Ok(next) = shift_date(&d, 1) else { break };
        d = next;
    }
    let plain = routine_taps::day_tap(h, today) != DayTap::Edit;
    Some(RoutineMonth {
        id: id.to_owned(),
        this_year: month.get(..4) == today.get(..4),
        nav: takes_part,
        prev: move_month(&month, -1)?,
        next: (month.as_str() < today.get(..7)?)
            .then(|| move_month(&month, 1))
            .flatten(),
        weekdays: (0..7).map(|i| (ws + i) % 7).collect(),
        pad,
        days,
        hint: (t.routine.kind != Kind::Avoid && !watching).then_some(if plain {
            Hint::Plain
        } else {
            Hint::Count
        }),
        month,
    })
}

#[cfg(test)]
mod tests {
    use super::move_month;

    #[test]
    fn months_move_across_years() {
        assert_eq!(move_month("2026-12", 1).as_deref(), Some("2027-01"));
        assert_eq!(move_month("2026-01", -1).as_deref(), Some("2025-12"));
        assert_eq!(move_month("2026-05", -1).as_deref(), Some("2026-04"));
        assert_eq!(move_month("bad", 1), None);
        assert_eq!(move_month("", 0), None);
        assert_eq!(move_month("2026-13", 0), None);
        assert_eq!(move_month("-001-01", 0), None);
    }
}
