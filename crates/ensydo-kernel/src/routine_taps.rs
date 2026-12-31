//! What a tap on a routine writes, over a habit as the view resolves it (`ResolvedHabit`:
//! `routine`, `data`, `byPerson`, `listId`): the core works it out from the habit as stored, the
//! web from the one it shows (its `withTaps`), so taps in a row each see the one before them.

use indexmap::IndexMap;
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};

use crate::habits::{Day, HabitDays, days_from_json};
use crate::js::truthy;
use crate::merge::Obj;
use crate::routines::{Kind, Track, day_progress, routine_day_state, routine_stats, turn_of};

/// `routines.ts` `MAX_DAY_AMOUNT`: the most a day holds.
pub const MAX_DAY_AMOUNT: f64 = 99_999.0;

/// `habits.ts` `CheckinChange`: what a day's check-in becomes.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Change {
    /// How much, in the routine's unit.
    pub count: f64,
    /// Skipped that day.
    pub skipped: bool,
    /// Whom it's for: absent leaves it as it is; `Some(None)` the user; else a member's id.
    #[serde(
        rename = "for",
        default,
        skip_serializing_if = "Option::is_none",
        with = "for_user"
    )]
    pub for_user: Option<Option<String>>,
    /// An Undo's: the user's own count before the tap (in a Together routine `count` is
    /// everyone's), which is all it puts back: what others checked in since stays.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub own: Option<f64>,
    /// An Undo's: the user's own count the tap left. When the day has another by then (their other
    /// device checked in too), only what the tap changed is taken back.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub tapped: Option<f64>,
}

// Counts come from JSON numbers and the routine's, never NaN: equal to themselves.
impl Eq for Change {}

impl Change {
    /// The change as `setHabitDay` takes it, in the web's key order (`count`, `skipped`, `for`,
    /// `own`, `tapped`).
    #[must_use]
    pub fn to_obj(&self) -> Obj {
        let mut o = Obj::new();
        o.insert("count".into(), number(self.count));
        o.insert("skipped".into(), json!(self.skipped));
        if let Some(f) = &self.for_user {
            o.insert("for".into(), json!(f));
        }
        if let Some(own) = self.own {
            o.insert("own".into(), number(own));
        }
        if let Some(tapped) = self.tapped {
            o.insert("tapped".into(), number(tapped));
        }
        o
    }
}

/// `for` given (`null`: the user) or left out.
mod for_user {
    use serde::{Deserialize as _, Deserializer, Serialize as _, Serializer};

    pub fn serialize<S: Serializer>(v: &Option<Option<String>>, s: S) -> Result<S::Ok, S::Error> {
        match v {
            Some(f) => f.serialize(s),
            None => s.serialize_none(),
        }
    }

    pub fn deserialize<'de, D: Deserializer<'de>>(
        d: D,
    ) -> Result<Option<Option<String>>, D::Error> {
        Option::<String>::deserialize(d).map(Some)
    }
}

/// A whole number as JS writes it (`1`, not `1.0`).
fn number(n: f64) -> Value {
    #[expect(
        clippy::cast_possible_truncation,
        reason = "whole and within a day's most"
    )]
    if n.fract() == 0.0 && n.abs() <= MAX_DAY_AMOUNT * 2.0 {
        json!(n as i64)
    } else {
        json!(n)
    }
}

/// What a tap on a routine's ring does (`TapPlan`).
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(
    tag = "plan",
    rename_all = "camelCase",
    rename_all_fields = "camelCase"
)]
pub enum Plan {
    /// Avoid: "Log a slip" is asked first.
    AskSlip,
    /// A chore in a shared list completed on someone else's turn: "Who did it?".
    AskWho {
        /// Whose turn it is.
        turn: String,
    },
    /// Written as it is; `toast`: a chore done by the user in a shared list says so.
    Write {
        /// The day's check-in.
        change: Change,
        /// "Done by you · Change".
        toast: bool,
    },
}

/// What a tap on a day of a routine's history does (`dayTap`).
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(tag = "tap", rename_all = "camelCase", rename_all_fields = "camelCase")]
pub enum DayTap {
    /// The day's Add sheet opens.
    Edit,
    /// The day cycles (`cycleDay`).
    Write {
        /// The day's check-in.
        change: Change,
    },
}

fn track(h: &Obj) -> Track {
    Track::from_json(h.get("data").unwrap_or(&Value::Null))
}

/// A habit's `byPerson`: each person's days.
#[must_use]
pub fn by_person_days(h: &Obj) -> IndexMap<String, HabitDays> {
    h.get("byPerson")
        .and_then(Value::as_object)
        .into_iter()
        .flatten()
        .map(|(k, v)| (k.clone(), days_from_json(Some(v))))
        .collect()
}

/// Whether the day's goal is reached (Do, chores); Avoid: never "done".
#[must_use]
pub fn done_on(t: &Track, date: &str) -> bool {
    t.routine.kind != Kind::Avoid && day_progress(t, date).fraction >= 1.0
}

/// A day's count; one without a readable count has none (`f64::min` would make it the most).
fn amount_of(t: &Track, date: &str) -> f64 {
    let count = t.data.checkins.get(date).map_or(0.0, |d| d.count);
    if count.is_nan() { 0.0 } else { count }
}

fn routine_amount(h: &Obj, key: &str) -> Option<Value> {
    h.get("routine")
        .and_then(|r| r.get("amount"))
        .and_then(|a| a.get(key))
        .cloned()
}

/// `tapChange`: Do and chores, one step more, and back to nothing once the goal is reached;
/// Avoid, one slip more. Never past [`MAX_DAY_AMOUNT`]. A chore's tap is done by the user.
#[must_use]
pub fn tap_change(h: &Obj, date: &str) -> Change {
    let t = track(h);
    let amount = amount_of(&t, date);
    let step = step(h);
    if t.routine.kind == Kind::Avoid {
        return Change {
            count: MAX_DAY_AMOUNT.min(amount + step),
            skipped: false,
            for_user: None,
            own: None,
            tapped: None,
        };
    }
    let need = day_progress(&t, date).need;
    let count = if amount >= need {
        0.0
    } else {
        MAX_DAY_AMOUNT.min(amount + step)
    };
    Change {
        count,
        skipped: false,
        for_user: (t.routine.kind == Kind::Chore).then_some(None),
        own: None,
        tapped: None,
    }
}

/// `cycleDay`: a plain day not done → done (the day's whole count) → skipped → nothing; a
/// chore done → nothing.
#[must_use]
pub fn cycle_day(h: &Obj, date: &str) -> Change {
    let t = track(h);
    let need = day_progress(&t, date).need;
    let day = t.data.checkins.get(date);
    let done = amount_of(&t, date) >= need;
    let (count, skipped, for_user) = if t.routine.kind == Kind::Chore {
        (if done { 0.0 } else { need }, false, Some(None))
    } else if done {
        (0.0, true, None)
    } else if day.is_some_and(|d| d.skipped) {
        (0.0, false, None)
    } else {
        (need, false, None)
    };
    Change {
        count,
        skipped,
        for_user,
        own: None,
        tapped: None,
    }
}

/// `dayTap`: a plain once-a-day routine cycles; counts, amounts and Avoid's slips open the
/// day's Add sheet.
#[must_use]
pub fn day_tap(h: &Obj, date: &str) -> DayTap {
    let t = track(h);
    let unit = routine_amount(h, "unit");
    let times = unit
        .as_ref()
        .and_then(Value::as_str)
        .is_none_or(|u| u == "times");
    if t.routine.kind == Kind::Avoid || !times || day_progress(&t, date).need > 1.0 {
        return DayTap::Edit;
    }
    DayTap::Write {
        change: cycle_day(h, date),
    }
}

/// `tapPlan`: Avoid asks first; a chore in a list shared with others asks who did it when it
/// completes the day on someone else's turn; anything else writes, and a chore completed by the
/// user in a shared list says so. `people`: the list's (`listPeople`).
#[must_use]
pub fn tap_plan(h: &Obj, date: &str, me: &str, people: Option<&[String]>) -> Plan {
    let t = track(h);
    if t.routine.kind == Kind::Avoid {
        return Plan::AskSlip;
    }
    let change = tap_change(h, date);
    let in_list = h
        .get("listId")
        .and_then(Value::as_str)
        .is_some_and(|l| !l.is_empty());
    let shared = in_list && people.is_some_and(|p| p.len() > 1);
    if t.routine.kind != Kind::Chore || !shared {
        return Plan::Write {
            change,
            toast: false,
        };
    }
    let completes = change.count >= day_progress(&t, date).need && !done_on(&t, date);
    if !completes {
        return Plan::Write {
            change,
            toast: false,
        };
    }
    match turn_of(&by_person_days(h), &t.routine, people) {
        Some(turn) if !turn.is_empty() && turn != me => Plan::AskWho { turn },
        _ => Plan::Write {
            change,
            toast: true,
        },
    }
}

/// `turnAfter`: whose turn it is after the user ticks the day off as `member`'s (credited to
/// them, or the user's own).
#[must_use]
pub fn turn_after(
    h: &Obj,
    date: &str,
    member: &str,
    me: &str,
    people: Option<&[String]>,
) -> Option<String> {
    let t = track(h);
    let mut by_person = by_person_days(h);
    let own = by_person.entry(me.to_owned()).or_default();
    let count = own.get(date).map_or(0.0, |d| d.count);
    own.insert(
        date.to_owned(),
        Day {
            count: t.routine.target.max(1.0).max(count),
            skipped: false,
            for_user: (member != me).then(|| member.to_owned()),
        },
    );
    turn_of(&by_person, &t.routine, people)
}

/// The day as the habit has it before a tap on its ring ([`tap_change`]), as the toast's Undo
/// writes it back: its count and skip, whom the user `me`'s own check-in was for when it's
/// `credited` ("Done by you"; else left as it is then), and the user's own count before and after
/// the tap. In a Together routine what the others have on the day isn't the user's.
#[must_use]
pub fn day_as_it_was(h: &Obj, date: &str, me: &str, credited: bool) -> Change {
    let day_in = |days: Option<&'_ Value>| days.and_then(|d| d.get(date)).cloned();
    let count_in = |day: Option<&Value>| {
        day.and_then(|d| d.get("count"))
            .and_then(Value::as_f64)
            .unwrap_or(0.0)
    };
    let skip_in = |day: Option<&Value>| truthy(day.and_then(|d| d.get("skipped")));
    let day = day_in(h.get("data").and_then(|d| d.get("checkins")));
    let people = h.get("byPerson").and_then(Value::as_object);
    let mine = day_in(people.and_then(|b| b.get(me)));
    let count = count_in(day.as_ref());
    let together =
        truthy(h.get("listId")) && h.get("mode").and_then(Value::as_str) == Some("together");
    let others: Vec<Value> = people
        .into_iter()
        .flatten()
        .filter(|(id, _)| together && *id != me)
        .filter_map(|(_, days)| day_in(Some(days)))
        .collect();
    // What the others hadn't: the user's own there may lack a tap that is still being saved.
    let theirs: f64 = others.iter().map(|d| count_in(Some(d))).sum();
    let own = |count: f64| (count - theirs).max(0.0);
    let skipped = skip_in(day.as_ref())
        && (skip_in(mine.as_ref()) || !others.iter().any(|d| skip_in(Some(d))));
    Change {
        count,
        skipped,
        for_user: credited.then(|| mine?.get("for")?.as_str().map(str::to_owned)),
        own: Some(own(count)),
        tapped: Some(own(tap_change(h, date).count)),
    }
}

/// The slip note's run (`RoutineAsk`'s `slipNote`): the streak a slip on `date` ends, when it
/// makes the day go over the limit and there is one; `None`: "You can undo it."
#[must_use]
pub fn slip_ends(h: &Obj, date: &str, today: &str, week_start: i64) -> Option<f64> {
    let t = track(h);
    let mut after = t.clone();
    let change = tap_change(h, date);
    after.data.checkins.insert(
        date.to_owned(),
        Day {
            count: change.count,
            skipped: false,
            for_user: None,
        },
    );
    let run = routine_stats(&t, today, week_start)
        .ok()
        .and_then(|s| s.streak)
        .unwrap_or(0.0);
    let breaks = routine_day_state(&after, date, today, week_start).ok() == Some("over");
    (breaks && run > 0.0).then_some(run)
}

/// `RoutineAmount`'s `set`: the day's amount, rounded and within a day, not skipped.
#[must_use]
pub fn set_to(n: f64) -> Change {
    Change {
        count: n.round().clamp(0.0, MAX_DAY_AMOUNT),
        skipped: false,
        for_user: None,
        own: None,
        tapped: None,
    }
}

/// The day as the habit has it: its amount and whether it's skipped.
#[must_use]
pub fn day_of(h: &Obj, date: &str) -> (f64, bool) {
    let t = track(h);
    t.data
        .checkins
        .get(date)
        .map_or((0.0, false), |d| (d.count, d.skipped))
}

/// The day's goal (`dayProgress(…).need`).
#[must_use]
pub fn need_of(h: &Obj, date: &str) -> f64 {
    day_progress(&track(h), date).need
}

/// The routine's step, at least 1.
#[must_use]
pub fn step(h: &Obj) -> f64 {
    routine_amount(h, "step")
        .and_then(|s| s.as_f64())
        .unwrap_or(1.0)
        .max(1.0)
}

/// `HabitDetail`'s minus: one step less, the day's skip kept.
#[must_use]
pub fn less(h: &Obj, date: &str) -> Change {
    let (amount, skipped) = day_of(h, date);
    Change {
        count: (amount - step(h)).max(0.0),
        skipped,
        for_user: None,
        own: None,
        tapped: None,
    }
}

/// `HabitDetail`'s Skip today: the count kept, skipped turned over.
#[must_use]
pub fn skip_keeping(h: &Obj, date: &str) -> Change {
    let (amount, skipped) = day_of(h, date);
    Change {
        count: amount,
        skipped: !skipped,
        for_user: None,
        own: None,
        tapped: None,
    }
}

/// `RoutineAmount`'s Skip this day: nothing counted, skipped turned over.
#[must_use]
pub fn skip_day(h: &Obj, date: &str) -> Change {
    Change {
        count: 0.0,
        skipped: !day_of(h, date).1,
        for_user: None,
        own: None,
        tapped: None,
    }
}

/// `HabitTable`'s tap on a day: a count or an amount adds one step, a plain day cycles.
#[must_use]
pub fn table_change(h: &Obj, date: &str) -> Change {
    match day_tap(h, date) {
        DayTap::Edit => tap_change(h, date),
        DayTap::Write { change } => change,
    }
}

/// `addSteps`: the step, twice and four times it, within a day.
#[must_use]
pub fn add_steps(step: f64) -> Vec<f64> {
    let s = step.max(1.0);
    [s, 2.0 * s, 4.0 * s]
        .into_iter()
        .filter(|n| *n <= MAX_DAY_AMOUNT)
        .collect()
}
