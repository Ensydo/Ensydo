//! A routine's day (`ScreenKey::RoutineDay { id, date }`): what the sheets a check-in opens show
//! (`RoutineAsk.svelte`): the Add sheet's amounts (`RoutineAmount.svelte`), the slip note, whose
//! turn it is and who's next, and the list's people for "Who did it?". Facts only: the shell words
//! them. What each button writes is the core's ([`crate::features::routine`]).

use ensydo_kernel::merge::Obj;
use ensydo_kernel::view::ViewData;
use serde::{Deserialize, Serialize};
use serde_json::Value;

use super::Cx;
use super::members::{self, Avatar, Fetch, People};
use ensydo_kernel::routine_taps::{self, MAX_DAY_AMOUNT, Plan};

/// One of the list's people, for the sheets.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Person {
    /// Their user id.
    pub id: String,
    /// Their name (the shell says "You" for the user).
    pub name: String,
    /// The user.
    pub you: bool,
    /// Their avatar.
    pub avatar: Avatar,
}

/// "Sam's turn. Who did it?": the chore's turn and who's next once it's ticked off for them.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct WhoAsk {
    /// Whose turn it is.
    pub turn: Person,
    /// Whose turn it is after it's ticked off for them; `None`: nobody's in particular.
    pub next: Option<Person>,
}

/// The day's sheets.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RoutineDay {
    /// The routine's id.
    pub id: String,
    /// Its name ("" when untitled).
    pub name: String,
    /// The day.
    pub date: String,
    /// Days from today to the day (0 today, -1 yesterday).
    pub days: i64,
    /// The day is in today's year (`dayLabel` leaves the year out).
    pub this_year: bool,
    /// `build`, `avoid` or `chore`.
    pub kind: String,
    /// The unit (`times`, `pages`, `minutes`, …).
    pub unit: String,
    /// What's checked in that day, in the unit.
    pub amount: f64,
    /// The day's goal.
    pub need: f64,
    /// One step.
    pub step: f64,
    /// The +n buttons (an amount's, not times').
    pub steps: Vec<f64>,
    /// The amount can be typed in (an amount's, not times': `RoutineAmount.svelte` `amounts`).
    pub field: bool,
    /// "Skip this day" is offered (Do).
    pub can_skip_day: bool,
    /// "All {need}" is offered (not Avoid).
    pub can_all: bool,
    /// The most a day holds.
    pub max: f64,
    /// The minus is on: there's something to take back.
    pub less: bool,
    /// The plus is on: below the most a day holds.
    pub more: bool,
    /// "All {need}" is on: below the day's goal.
    pub all: bool,
    /// Skipped that day.
    pub skipped: bool,
    /// Someone else's routine the user only watches: nothing to check in.
    pub watching: bool,
    /// The streak a slip that day ends; `None`: it ends none.
    pub slip_ends: Option<f64>,
    /// A tap would complete it on someone else's turn.
    pub who: Option<WhoAsk>,
    /// The list's people for "Who did it?" (the user first); empty outside lists or until known.
    pub people: Vec<Person>,
    /// Whom the user's check-in that day is credited to (the user's id when their own).
    pub credited: String,
}

/// The day of routine `id`, archived or not; `None` when there's no such routine.
#[must_use]
pub fn build<'a>(
    view: &ViewData,
    cx: &Cx,
    id: &str,
    date: &str,
    people: &dyn Fn(&str) -> Option<Vec<String>>,
    members: &dyn Fn(&str) -> Option<&'a People>,
) -> Option<RoutineDay> {
    let h = view
        .habits
        .iter()
        .chain(&view.archived_habits)
        .find(|h| h.get("id").and_then(Value::as_str) == Some(id))?;
    let me = cx.me.as_deref().unwrap_or("");
    let text = |o: &Obj, k: &str| o.get(k).and_then(Value::as_str).map(str::to_owned);
    let routine = h.get("routine").and_then(Value::as_object);
    let kind = routine
        .and_then(|r| text(r, "kind"))
        .unwrap_or_else(|| "build".to_owned());
    let unit = super::routines::unit_of(h);
    let list = text(h, "listId").filter(|l| !l.is_empty());
    let ppl = list.as_deref().and_then(people);
    let found = list.as_deref().and_then(members);
    let rows = found.as_ref().map(|p| {
        members::build(
            view,
            cx,
            list.as_deref().unwrap_or(""),
            Some(p),
            Fetch::Ready,
        )
        .people
    });
    let person = |user: &str| {
        let (name, avatar) = rows.iter().flatten().find(|r| r.id == user).map_or_else(
            || members::person_of(view, user),
            |r| (r.name.clone(), r.avatar.clone()),
        );
        Person {
            id: user.to_owned(),
            name,
            you: user == me,
            avatar,
        }
    };
    let (amount, skipped) = routine_taps::day_of(h, date);
    let step = routine_taps::step(h);
    let need = routine_taps::need_of(h, date);
    let watching = ensydo_kernel::js::truthy(h.get("watching"));
    let who = match routine_taps::tap_plan(h, date, me, ppl.as_deref()) {
        Plan::AskWho { turn } => Some(WhoAsk {
            next: routine_taps::turn_after(h, date, &turn, me, ppl.as_deref())
                .filter(|n| !n.is_empty())
                .map(|n| person(&n)),
            turn: person(&turn),
        }),
        _ => None,
    };
    let credited = h
        .get("byPerson")
        .and_then(|b| b.get(me))
        .and_then(|d| d.get(date))
        .and_then(|d| d.get("for"))
        .and_then(Value::as_str)
        .unwrap_or(me)
        .to_owned();
    Some(RoutineDay {
        id: id.to_owned(),
        name: text(h, "name").unwrap_or_default(),
        date: date.to_owned(),
        days: ensydo_kernel::routines::days_between(&cx.today, date).unwrap_or(0),
        this_year: date.get(..4) == cx.today.get(..4),
        field: unit != "times",
        can_skip_day: kind == "build",
        can_all: kind != "avoid",
        steps: if unit == "times" {
            Vec::new()
        } else {
            routine_taps::add_steps(step)
        },
        need,
        less: amount > 0.0,
        more: amount < MAX_DAY_AMOUNT,
        all: amount < need,
        slip_ends: (kind == "avoid")
            .then(|| routine_taps::slip_ends(h, date, &cx.today, cx.week_start))
            .flatten(),
        kind,
        unit,
        amount,
        step,
        max: MAX_DAY_AMOUNT,
        skipped,
        watching,
        who,
        people: ppl.iter().flatten().map(|p| person(p)).collect(),
        credited,
    })
}
