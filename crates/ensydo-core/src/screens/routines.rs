//! Today's routines (`apps/web` `routine-view.ts` `todayRoutines`, shown by `ListHabits.svelte`
//! on Today): the habits the user takes part in that are due today, a shared chore only for
//! whoever's it is, the ones still to do first.
//!
//! The progress beside a name is told as numbers ([`Progress`]), not as `progressText`'s words:
//! the shell writes them in its language and units.

use ensydo_kernel::js::truthy;
use ensydo_kernel::routines::{Kind, Period, Track, day_progress, is_due_on, period_progress};
use ensydo_kernel::tasks::Obj;
use ensydo_kernel::view::ViewData;
use serde::{Deserialize, Serialize};
use serde_json::Value;

use ensydo_types::protocol::SpaceRole;

use super::Cx;
use super::row::list_name;
use crate::features::sharing::Member;

/// How far a routine is today, beside its name (`progressText`, as numbers).
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(
    tag = "type",
    rename_all = "camelCase",
    rename_all_fields = "camelCase"
)]
pub enum Progress {
    /// Counted in times: "4/6" (today's, or the week's or month's for a goal per period).
    Times {
        /// Done.
        done: f64,
        /// Of.
        need: f64,
    },
    /// In a unit of its own: "12 / 20 pages" (minutes from an hour as time).
    Amount {
        /// Done, in the unit.
        amount: f64,
        /// Of, in the unit.
        need: f64,
        /// `pages`, `min`, …
        unit: String,
    },
}

/// A routine on Today.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RoutineRow {
    /// The habit's id.
    pub id: String,
    /// Its name (empty: the shell says "Untitled").
    pub name: String,
    /// Its icon, if one was picked.
    pub icon: Option<String>,
    /// Its colour, if one was picked.
    pub color: Option<String>,
    /// `build` (Do), `avoid` or `chore`.
    pub kind: String,
    /// The day's goal is reached.
    pub done: bool,
    /// Today is skipped (the row's swipe says Don't skip, `ListHabitRow.svelte` `shown`).
    pub skipped: bool,
    /// 0–1, for the ring.
    pub fraction: f64,
    /// Beside the name; `None`: nothing (once a day).
    pub progress: Option<Progress>,
    /// A check-in adds one more rather than finishing the day: more than once a day, or in a unit
    /// (the swipe says One more, else Mark as done; `ListHabitRow.svelte` `shown`).
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    pub more: bool,
    /// The list it's in, `None` for the user's own.
    pub list_id: Option<String>,
    /// That list's name.
    pub list_name: Option<String>,
    /// Together, in a list: who checked in today, the user too (user ids).
    pub checked_by: Vec<String>,
    /// The user takes part (always on Today); an Each-of-us routine they're not in shows Join
    /// instead of the check and its progress.
    pub takes_part: bool,
    /// It shows Join: the user isn't in it and has an account (`ListHabitRow.svelte`).
    pub join: bool,
}

/// `routine-view.ts` `listPeople`: a list's people for turns (agents and viewers left out), the
/// user first; `None` while its members aren't known (then nobody is left out of the turns).
#[must_use]
pub fn list_people(members: &[Member], me: Option<&str>) -> Option<Vec<String>> {
    let people: Vec<&Member> = members.iter().filter(|p| p.agent_of.is_none()).collect();
    if people.is_empty() {
        return None;
    }
    let mut out: Vec<String> = Vec::new();
    let ids = people
        .iter()
        .filter(|p| p.role != Some(SpaceRole::Viewer))
        .map(|p| p.id.as_str());
    for id in me.into_iter().chain(ids) {
        if !id.is_empty() && !out.iter().any(|o| o == id) {
            out.push(id.to_owned());
        }
    }
    Some(out)
}

fn text<'a>(h: &'a Obj, k: &str) -> Option<&'a str> {
    h.get(k).and_then(Value::as_str)
}

/// The routine's unit (`routine.amount.unit`), `times` when none.
pub(super) fn unit_of(h: &Obj) -> String {
    h.get("routine")
        .and_then(|r| r.get("amount"))
        .and_then(|a| a.get("unit"))
        .and_then(Value::as_str)
        .unwrap_or("times")
        .to_owned()
}

/// `doneOn`: the day's goal is reached (never for Avoid).
pub(super) fn done_on(t: &Track, date: &str) -> bool {
    t.routine.kind != Kind::Avoid && day_progress(t, date).fraction >= 1.0
}

/// `routine-view.ts` `mine`: whether a chore in a shared list is the user's to do today.
fn mine(h: &Obj, t: &Track, today: &str, me: &str, members: Option<&[String]>) -> bool {
    use ensydo_kernel::routines::Who;
    let in_list = text(h, "listId").is_some_and(|l| !l.is_empty());
    let who = match (&t.routine.kind, &t.routine.who) {
        (Kind::Chore, Some(who)) if in_list => who,
        _ => return true,
    };
    match who {
        Who::Anyone => true,
        Who::One(person) => person == me,
        Who::Turns(_) if done_on(t, today) => h
            .get("byPerson")
            .and_then(Value::as_object)
            .into_iter()
            .flatten()
            .any(|(by, days)| {
                days.get(today)
                    .filter(|d| truthy(Some(d)))
                    .is_some_and(|d| by == me || d.get("for").and_then(Value::as_str) == Some(me))
            }),
        Who::Turns(_) => {
            let by_person = by_person_days(h);
            ensydo_kernel::routines::turn_of(&by_person, &t.routine, members)
                .is_none_or(|turn| turn == me)
        }
    }
}

/// `byPerson` typed for `turnOf`.
pub(super) fn by_person_days(
    h: &Obj,
) -> indexmap::IndexMap<String, ensydo_kernel::habits::HabitDays> {
    h.get("byPerson")
        .and_then(Value::as_object)
        .into_iter()
        .flatten()
        .map(|(k, v)| (k.clone(), ensydo_kernel::habits::days_from_json(Some(v))))
        .collect()
}

/// `progressText`, as numbers.
pub(super) fn progress(t: &Track, unit: &str, today: &str, week_start: i64) -> Option<Progress> {
    use ensydo_kernel::routines::Often;
    let amount = |amount: f64, need: f64| {
        if unit == "times" {
            Progress::Times { done: amount, need }
        } else {
            Progress::Amount {
                amount,
                need,
                unit: unit.to_owned(),
            }
        }
    };
    if t.routine.kind == Kind::Avoid {
        let Often::Times { count, .. } = t.routine.often else {
            return None;
        };
        if count == 0.0 {
            return None;
        }
        let p = period_progress(t, today, week_start, None).ok().flatten()?;
        return Some(amount(p.amount, p.need));
    }
    let day = day_progress(t, today);
    if unit != "times" {
        return Some(amount(day.amount, day.need));
    }
    if let Often::Times { per, .. } = t.routine.often
        && per != Period::Day
    {
        let p = period_progress(t, today, week_start, None).ok().flatten()?;
        return Some(Progress::Times {
            done: p.times,
            need: p.need,
        });
    }
    (day.need > 1.0).then_some(Progress::Times {
        done: day.amount,
        need: day.need,
    })
}

/// Today's routines: `todayRoutines(view.habits.filter(takesPart), today, me, people)`.
/// `people`: a list's people for turns ([`list_people`]), `None` while not known.
#[must_use]
pub fn today_routines(
    view: &ViewData,
    cx: &Cx,
    people: &dyn Fn(&str) -> Option<Vec<String>>,
) -> Vec<RoutineRow> {
    let today = cx.today.as_str();
    let mut todo: Vec<RoutineRow> = Vec::new();
    let mut done_rows: Vec<RoutineRow> = Vec::new();
    for h in view.habits.iter().filter(|h| truthy(h.get("takesPart"))) {
        let t = Track::from_json(h.get("data").unwrap_or(&Value::Null));
        if !is_due_on(&t, today, cx.week_start).unwrap_or(false) {
            continue;
        }
        let done = done_on(&t, today);
        if !done && t.data.checkins.get(today).is_some_and(|d| d.skipped) {
            continue;
        }
        let list_id = text(h, "listId").filter(|l| !l.is_empty());
        if let (Some(me), Some(list)) = (cx.me.as_deref(), list_id)
            && !mine(h, &t, today, me, people(list).as_deref())
        {
            continue;
        }
        let row = row_of(view, cx, h, &t, true);
        if done {
            done_rows.push(row);
        } else {
            todo.push(row);
        }
    }
    todo.extend(done_rows);
    todo
}

/// A routine's row (`ListHabitRow.svelte`): today's check, who checked in today (Together) and
/// how far it is. `takes_part`: the user is in it (else an Each-of-us one shows Join).
fn row_of(view: &ViewData, cx: &Cx, h: &Obj, t: &Track, takes_part: bool) -> RoutineRow {
    let today = cx.today.as_str();
    let done = done_on(t, today);
    let list_id = text(h, "listId").filter(|l| !l.is_empty());
    let unit = unit_of(h);
    let day = day_progress(t, today);
    let together = list_id.is_some() && text(h, "mode") == Some("together");
    // `ListHabitRow.svelte` `by`: everyone with a count today, the user too.
    let checked_by = if together {
        h.get("byPerson")
            .and_then(Value::as_object)
            .into_iter()
            .flatten()
            .filter(|(_, days)| {
                days.get(today)
                    .and_then(|d| d.get("count"))
                    .and_then(Value::as_f64)
                    .is_some_and(|c| c > 0.0)
            })
            .map(|(by, _)| by.clone())
            .collect()
    } else {
        Vec::new()
    };
    RoutineRow {
        id: text(h, "id").unwrap_or_default().to_owned(),
        name: text(h, "name").unwrap_or_default().to_owned(),
        icon: text(h, "icon").map(str::to_owned),
        color: text(h, "color").map(str::to_owned),
        kind: h
            .get("routine")
            .and_then(|r| r.get("kind"))
            .and_then(Value::as_str)
            .unwrap_or("build")
            .to_owned(),
        done,
        skipped: t.data.checkins.get(today).is_some_and(|d| d.skipped),
        fraction: day.fraction,
        progress: progress(t, &unit, today, cx.week_start),
        more: day.need > 1.0 || unit != "times",
        list_id: list_id.map(str::to_owned),
        list_name: list_id.map(|l| list_name(view, l)),
        checked_by,
        takes_part,
        join: !takes_part && cx.me.is_some(),
    }
}

/// A list's routines (`ListHabits.svelte` with a list): every routine in list `list_id`, in the
/// view's order, whether or not it's due today, without the list's name (it's the page's).
#[must_use]
pub fn list_routines(view: &ViewData, cx: &Cx, list_id: &str) -> Vec<RoutineRow> {
    view.habits
        .iter()
        .filter(|h| text(h, "listId") == Some(list_id))
        .map(|h| {
            let t = Track::from_json(h.get("data").unwrap_or(&Value::Null));
            RoutineRow {
                list_name: None,
                ..row_of(view, cx, h, &t, truthy(h.get("takesPart")))
            }
        })
        .collect()
}
