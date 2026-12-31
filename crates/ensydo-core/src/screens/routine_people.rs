//! A routine's people, in its details (`HabitPeople.svelte`, and the header's faces and the
//! watch note of `HabitDetail.svelte`): who it's shared with, whose it is when it's only
//! watched, and the per-person block: Together's last days and check-ins by person, Each of us's
//! weeks side by side with Join and Leave. Facts only: the shell words them.

use ensydo_kernel::habits::{HabitData, HabitDays, first_day, habit_stats, shift_date, week_of};
use ensydo_kernel::merge::Obj;
use ensydo_kernel::routines::{Kind, Track, credits};
use ensydo_kernel::view::ViewData;
use ensydo_types::protocol::{SpaceInfo, SpaceRole};
use serde::{Deserialize, Serialize};
use serde_json::Value;

use super::Cx;
use super::members::{self, People};
use super::routine_day::Person;
use super::routines_page::{HistoryDay, day_state_from};
use ensydo_kernel::routine_taps::by_person_days;

/// One of a day's people, or of Together's "By person": who, and how much.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PersonCount {
    /// Who.
    pub person: Person,
    /// How much (a day's: the shell shows "×n" above 1; By person's: check-ins).
    pub count: f64,
}

/// One of Together's last days.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PeopleDay {
    /// The date.
    pub date: String,
    /// Days from today (0 today, -1 yesterday): the shell names it.
    pub days: i64,
    /// What's checked in that day, all together.
    pub count: f64,
    /// How many marks to draw (the day's goal, or more when more was done; at most 12): the
    /// first `count` are filled.
    pub marks: u32,
    /// Who did it, and how much each (a chore's as credited).
    pub people: Vec<PersonCount>,
}

/// One of Each of us's people who take part.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PersonWeek {
    /// Who.
    pub person: Person,
    /// Their streak (0: none shown).
    pub streak: f64,
    /// This week's days from its first.
    pub week: Vec<HistoryDay>,
}

/// The per-person block (`HabitPeople.svelte`), for a routine in a list.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RoutinePeople {
    /// The list's id (its icon).
    pub list_id: String,
    /// The list's name; `None` for a list made for the routine (it isn't a list to the user).
    pub list: Option<String>,
    /// `together` or `each` as the header names it; `None` for a chore (no mode shown).
    pub mode: Option<String>,
    /// Together's days and by person; else Each of us's weeks (a chore's too, by its mode).
    pub together: bool,
    /// Together: the last seven days, today first.
    pub days: Vec<PeopleDay>,
    /// Together: each person's check-ins in the last three weeks, the user first.
    pub by_person: Vec<PersonCount>,
    /// Each of us: who takes part, the user first.
    pub joined: Vec<PersonWeek>,
    /// Each of us: who doesn't ("not in"); the user's row (`you`) offers Join.
    pub not_in: Vec<Person>,
    /// Each of us: Leave is offered (the user takes part).
    pub can_leave: bool,
}

/// What [`super::routines_page::RoutineDetails`] shows of a routine's people.
#[derive(Debug, Clone, Default, PartialEq)]
pub struct Facts {
    /// The others in its list (agents left out): the header's faces.
    pub shared_with: Vec<Person>,
    /// Only watched: the name of whose it is (the list's owner), when known.
    pub owner: Option<String>,
    /// The per-person block; `None` outside a list.
    pub people: Option<RoutinePeople>,
}

fn text<'a>(h: &'a Obj, k: &str) -> Option<&'a str> {
    h.get(k).and_then(Value::as_str)
}

/// The facts of routine `h` with track `t`. `members`: a list's people, once the server gave them.
#[must_use]
pub fn facts<'a>(
    view: &ViewData,
    cx: &Cx,
    h: &Obj,
    t: &Track,
    spaces: &[SpaceInfo],
    members: &dyn Fn(&str) -> Option<&'a People>,
) -> Facts {
    let Some(list_id) = text(h, "listId").filter(|l| !l.is_empty()) else {
        return Facts::default();
    };
    let me = cx.me.as_deref().unwrap_or("");
    let found = members(list_id)
        .map(|p| p.members.as_slice())
        .unwrap_or_default();
    let person = |id: &str| {
        let email = found
            .iter()
            .find(|m| m.id == id)
            .and_then(|m| m.email.as_deref());
        let (name, _, avatar) = members::person_named(view, id, email);
        Person {
            id: id.to_owned(),
            name,
            you: id == me,
            avatar,
        }
    };
    let watching = ensydo_kernel::js::truthy(h.get("watching"));
    if watching {
        // Read only (`OpenHabit.svelte`): no Share, no people block; whose it is.
        let owner = spaces
            .iter()
            .find(|s| s.id == list_id)
            .and_then(|s| s.owner.as_deref())
            .map(|id| person(id).name);
        return Facts {
            owner,
            ..Facts::default()
        };
    }
    let shared_with = found
        .iter()
        .filter(|m| m.id != me && m.agent_of.is_none())
        .map(|m| person(&m.id))
        .collect();
    let people = view
        .lists
        .iter()
        .any(|l| l == list_id)
        .then(|| block(view, cx, h, t, list_id, found, &person));
    Facts {
        shared_with,
        owner: None,
        people,
    }
}

fn block(
    view: &ViewData,
    cx: &Cx,
    h: &Obj,
    t: &Track,
    list_id: &str,
    found: &[crate::features::sharing::Member],
    person: &dyn Fn(&str) -> Person,
) -> RoutinePeople {
    let today = cx.today.as_str();
    let ws = cx.week_start;
    let me = cx.me.as_deref().unwrap_or("");
    let by_person = by_person_days(h);
    // The list's people (agents and who only watches left out), the user first; and anyone with
    // check-ins who left.
    let mut ids: Vec<&str> = Vec::new();
    let doing = found
        .iter()
        .filter(|m| m.agent_of.is_none() && m.role != Some(SpaceRole::Viewer))
        .map(|m| m.id.as_str());
    for id in std::iter::once(me)
        .chain(doing)
        .chain(by_person.keys().map(String::as_str))
    {
        if !id.is_empty() && !ids.contains(&id) {
            ids.push(id);
        }
    }
    let count_of = |id: &str, d: &str| {
        by_person
            .get(id)
            .and_then(|days| days.get(d))
            .map_or(0.0, |c| c.count)
    };
    let fields = view.all_lists.get(list_id).map(|l| &l.fields);
    let list = fields
        .filter(|f| !ensydo_kernel::js::truthy(f.get("forRoutine")))
        .map(|f| text(f, "name").unwrap_or_default().to_owned());
    let chore = t.routine.kind == Kind::Chore;
    let together = text(h, "mode") == Some("together");
    let mut out = RoutinePeople {
        list_id: list_id.to_owned(),
        list,
        mode: (!chore).then(|| if together { "together" } else { "each" }.to_owned()),
        together,
        days: Vec::new(),
        by_person: Vec::new(),
        joined: Vec::new(),
        not_in: Vec::new(),
        can_leave: false,
    };
    if together {
        // A chore's days: who each is credited to, with how much.
        let mut credited: Vec<(String, String, f64)> = Vec::new();
        if chore {
            for c in credits(&by_person, 1.0) {
                let n = count_of(&c.by, &c.date);
                match credited
                    .iter_mut()
                    .find(|(d, m, _)| *d == c.date && *m == c.member)
                {
                    Some(e) => e.2 += n,
                    None => credited.push((c.date, c.member, n)),
                }
            }
        }
        let goal = if t.data.goal.per == "day" {
            t.data.goal.count
        } else {
            1.0
        };
        out.days = (0..7)
            .filter_map(|i| {
                let date = shift_date(today, -i).ok()?;
                let count = t.data.checkins.get(&date).map_or(0.0, |c| c.count);
                let people = if chore {
                    credited
                        .iter()
                        .filter(|(d, _, _)| *d == date)
                        .map(|(_, m, n)| PersonCount {
                            person: person(m),
                            count: *n,
                        })
                        .collect()
                } else {
                    ids.iter()
                        .filter_map(|id| {
                            let n = count_of(id, &date);
                            (n > 0.0).then(|| PersonCount {
                                person: person(id),
                                count: n,
                            })
                        })
                        .collect()
                };
                #[expect(
                    clippy::cast_possible_truncation,
                    clippy::cast_sign_loss,
                    reason = "clamped to 1..=12"
                )]
                let marks = goal.max(count).clamp(1.0, 12.0) as u32;
                Some(PeopleDay {
                    days: -i,
                    date,
                    count,
                    marks,
                    people,
                })
            })
            .collect();
        let from = shift_date(today, -20).unwrap_or_default();
        out.by_person = ids
            .iter()
            .map(|id| PersonCount {
                person: person(id),
                count: by_person.get(*id).map_or(0.0, |days| {
                    days.iter()
                        .filter(|(d, _)| d.as_str() >= from.as_str() && d.as_str() <= today)
                        .map(|(_, c)| c.count)
                        .sum()
                }),
            })
            .collect();
    } else {
        let joined: Vec<&str> = h
            .get("joined")
            .and_then(Value::as_array)
            .into_iter()
            .flatten()
            .filter_map(Value::as_str)
            .collect();
        let week: Vec<String> = week_of(today, ws)
            .ok()
            .map(|w| (0..7).filter_map(|n| shift_date(&w, n).ok()).collect())
            .unwrap_or_default();
        for id in &ids {
            if joined.contains(id) {
                let track = Track {
                    data: HabitData {
                        goal: t.data.goal.clone(),
                        start_date: t.data.start_date.clone(),
                        checkins: by_person.get(*id).cloned().unwrap_or_else(HabitDays::new),
                    },
                    routine: t.routine.clone(),
                };
                let streak = habit_stats(&track.data, today, ws)
                    .ok()
                    .and_then(|s| s.get("streak").and_then(Value::as_f64))
                    .unwrap_or(0.0);
                out.joined.push(PersonWeek {
                    person: person(id),
                    streak,
                    week: {
                        let first = first_day(&track.data);
                        week.iter()
                            .map(|d| day_state_from(&track, d.clone(), today, ws, &first))
                            .collect()
                    },
                });
            } else {
                out.not_in.push(person(id));
            }
        }
        out.can_leave = joined.contains(&me);
    }
    out
}
