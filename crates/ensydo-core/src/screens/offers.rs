//! The guide's offers in the first week (the web's `guide.ts` `offerDue`, X6hx668Y): at most one
//! a day, each when the user's own tasks call for it. The first one due that wasn't made before
//! (`tipsSeen["offer-<id>"]`), with the task it's about.
//!
//! The shell shows it on a calm screen while a bubble may show
//! ([`crate::features::sync::Call::Tips`]'s `allowed`), as [`crate::features::tips::Event::Shown`],
//! and answers it with [`crate::features::tips::Event::Learned`]. Once none is `left` it stops
//! asking: hide the screen.

use ensydo_kernel::js::truthy;
use ensydo_kernel::repo::parse_date;
use ensydo_kernel::view::ViewData;
use serde::{Deserialize, Serialize};
use serde_json::{Map, Value, json};

use super::Cx;
use super::list::{is_shopping, sections_of};
use super::start::{Started, tour_lists};

/// Tasks with a time it takes before Calendar is offered (`CALENDAR_TIMED`).
pub const CALENDAR_TIMED: usize = 3;
/// Open Inbox tasks it takes before lists are offered (`LISTS_INBOX`).
pub const LISTS_INBOX: usize = 10;
/// Sections a list has before its board is offered.
const BOARD_SECTIONS: usize = 2;
/// How long after the guide offers are made, in ms (`OFFER_DAYS`).
const OFFER_MS: f64 = 7.0 * 86_400_000.0;

/// An offer, in the order they're looked at (`OFFERS`).
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum OfferId {
    /// Tasks with a time are on the Calendar too.
    Calendar,
    /// A task done often, as a routine ([`crate::features::batch::Event::ToRoutine`]).
    Routine,
    /// The list shown, as a board.
    Board,
    /// Lists for a full Inbox.
    Lists,
}

impl OfferId {
    const ALL: [Self; 4] = [Self::Calendar, Self::Routine, Self::Board, Self::Lists];

    /// Its key in `tipsSeen`.
    fn key(self) -> &'static str {
        match self {
            Self::Calendar => "offer-calendar",
            Self::Routine => "offer-routine",
            Self::Board => "offer-board",
            Self::Lists => "offer-lists",
        }
    }
}

/// The offer due.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Offer {
    /// Which.
    pub id: OfferId,
    /// The routine offer's task.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub task_id: Option<String>,
}

/// The offers' screen.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct OffersScreen {
    /// One may still come (`offersLeft`).
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    pub left: bool,
    /// The one due now.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub offer: Option<Offer>,
}

/// `routineLike`: every day, or every week on three days or more.
pub(crate) fn routine_like(repeat: Option<&Value>) -> bool {
    let Some(r) = repeat.filter(|r| truthy(Some(r))) else {
        return false;
    };
    let each = r.get("interval").and_then(Value::as_f64) == Some(1.0);
    match r.get("freq").and_then(Value::as_str) {
        Some("daily") => each,
        Some("weekly") => {
            each && r
                .get("days")
                .and_then(Value::as_array)
                .is_some_and(|d| d.len() >= 3)
        }
        _ => false,
    }
}

/// `oftenFor`: how often the routine made of a task repeating as `repeat` is due.
pub(crate) fn often_for(repeat: &Value) -> Value {
    let mut often = json!({ "type": "times", "per": "day", "count": 1 });
    let days = repeat
        .get("days")
        .and_then(Value::as_array)
        .filter(|d| !d.is_empty());
    if repeat.get("freq").and_then(Value::as_str) == Some("weekly")
        && let Some(days) = days
    {
        let mut days = days.clone();
        days.sort_by_key(Value::as_i64);
        if let Some(o) = often.as_object_mut() {
            o.insert("days".to_owned(), Value::Array(days));
        }
    }
    often
}

/// The offers' screen with list `list` open (none: another view), shown as a `board` or not.
#[must_use]
pub fn build(
    v: &ViewData,
    fields: Option<&Map<String, Value>>,
    cx: &Cx,
    list: Option<&str>,
    board: bool,
) -> OffersScreen {
    let seen = fields
        .and_then(|f| f.get("tipsSeen"))
        .and_then(Value::as_object);
    let open: Vec<OfferId> = OfferId::ALL
        .into_iter()
        .filter(|o| seen.is_none_or(|s| !s.contains_key(o.key())))
        .collect();
    let on = fields
        .and_then(|f| f.get("tips"))
        .and_then(Value::as_bool)
        .unwrap_or(true);
    // An odd date is NaN: not over the week, as on the web.
    let in_time = Started::of(fields)
        .guided_at()
        .map(|at| cx.now - parse_date(at))
        .is_some_and(|age| age.is_nan() || age <= OFFER_MS);
    if !on || !in_time || open.is_empty() {
        return OffersScreen::default();
    }
    let tour = tour_lists(v, fields);
    let list_of = |t: &Map<String, Value>| {
        t.get("listId")
            .and_then(Value::as_str)
            .unwrap_or_default()
            .to_owned()
    };
    // The user's own open tasks, in the view's order.
    let own = || {
        v.tasks.iter().filter(|(_, t)| {
            t.get("kind").and_then(Value::as_str) == Some("task")
                && !truthy(t.get("completedAt"))
                && !truthy(t.get("deletedAt"))
                && !tour.contains(&list_of(t))
        })
    };
    let own_list = |id: &str| {
        !tour.contains(id)
            && v.all_lists.get(id).is_some_and(|l| {
                !truthy(l.fields.get("inbox"))
                    && l.fields.get("kind").and_then(Value::as_str) != Some("area")
            })
    };
    let due = |id: OfferId| -> Option<Offer> {
        let mut task_id = None;
        let due = match id {
            OfferId::Calendar => {
                own()
                    .filter(|(_, t)| {
                        truthy(t.get("start").and_then(|s| s.get("time")))
                            || truthy(t.get("duration"))
                    })
                    .take(CALENDAR_TIMED)
                    .count()
                    == CALENDAR_TIMED
            }
            OfferId::Routine => {
                task_id = own()
                    .find(|(_, t)| routine_like(t.get("repeat")))
                    .map(|(id, _)| id.clone());
                task_id.is_some()
            }
            OfferId::Board => {
                !board
                    && list.is_some_and(|l| {
                        own_list(l)
                            && v.all_lists.get(l).is_some_and(|l| {
                                !is_shopping(&l.fields)
                                    && sections_of(&l.fields).len() >= BOARD_SECTIONS
                            })
                    })
            }
            OfferId::Lists => {
                let has_lists = v.lists.iter().any(|l| {
                    own_list(l)
                        && v.all_lists
                            .get(l)
                            .is_some_and(|l| !truthy(l.fields.get("forRoutine")))
                });
                !has_lists
                    && v.inbox.as_ref().is_some_and(|inbox| {
                        own()
                            .filter(|(_, t)| list_of(t) == *inbox)
                            .take(LISTS_INBOX)
                            .count()
                            == LISTS_INBOX
                    })
            }
        };
        due.then_some(Offer { id, task_id })
    };
    OffersScreen {
        left: true,
        offer: open.into_iter().find_map(due),
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use ensydo_kernel::view::ListOut;

    /// 2026-12-16 12:00 in Berlin.
    const NOON: f64 = 1_797_418_800_000.0;

    fn cx(now: f64) -> Cx {
        #[expect(clippy::cast_possible_truncation, reason = "ms since 1970")]
        super::super::cx::fallback_cx(now as i64)
    }

    fn obj(v: &Value) -> Map<String, Value> {
        v.as_object().cloned().unwrap()
    }

    /// The Inbox (`in`) and `lists`, with `tasks`.
    fn view(lists: &[(&str, Value)], tasks: &[(String, Value)]) -> ViewData {
        let inbox = ("in", json!({ "kind": "list", "inbox": true }));
        let lists: Vec<_> = std::iter::once(&inbox).chain(lists).collect();
        let out = |f: &Value| ListOut {
            fields: obj(f),
            open: vec![],
            done: vec![],
            trashed: vec![],
        };
        ViewData {
            inbox: Some("in".into()),
            lists: lists.iter().map(|(id, _)| (*id).to_owned()).collect(),
            all_lists: lists
                .iter()
                .map(|(id, f)| ((*id).to_owned(), out(f)))
                .collect(),
            tasks: tasks.iter().map(|(id, t)| (id.clone(), obj(t))).collect(),
            ..ViewData::default()
        }
    }

    /// `n` open tasks in list `list` with `more`.
    fn tasks(n: usize, list: &str, more: &Value) -> Vec<(String, Value)> {
        (0..n)
            .map(|i| {
                let mut t = obj(&json!({ "kind": "task", "listId": list }));
                t.extend(obj(more));
                (format!("{list}{i}"), Value::Object(t))
            })
            .collect()
    }

    /// The settings a day after the guide, with `more`.
    fn settings(more: &Value) -> Map<String, Value> {
        let mut f = obj(&json!({ "started": { "done": { "guide": "2026-12-15T11:00:00.000Z" } } }));
        f.extend(obj(more));
        f
    }

    fn due(v: &ViewData, more: &Value) -> Option<OfferId> {
        build(v, Some(&settings(more)), &cx(NOON), None, false)
            .offer
            .map(|o| o.id)
    }

    #[test]
    fn calendar_after_three_open_tasks_with_a_time() {
        let at = |n, more: &Value| due(&view(&[], &tasks(n, "in", more)), &json!({}));
        let timed = json!({ "start": { "date": "2026-12-16", "time": "09:00" } });
        assert_eq!(at(2, &timed), None);
        assert_eq!(at(3, &timed), Some(OfferId::Calendar));
        assert_eq!(at(3, &json!({ "duration": 30 })), Some(OfferId::Calendar));
        let day = json!({ "start": { "date": "2026-12-16", "time": null } });
        assert_eq!(at(3, &day), None);
        for gone in ["completedAt", "deletedAt"] {
            let t = json!({ "duration": 30, gone: "2026-12-16T09:00:00.000Z" });
            assert_eq!(at(3, &t), None, "{gone}");
        }
        assert_eq!(at(3, &json!({ "duration": 30, "kind": "note" })), None);
    }

    #[test]
    fn a_routine_for_a_task_done_every_day_or_on_three_days_a_week() {
        let of = |repeat: Value| {
            let v = view(&[], &tasks(1, "in", &json!({ "repeat": repeat })));
            build(&v, Some(&settings(&json!({}))), &cx(NOON), None, false).offer
        };
        assert_eq!(
            of(json!({ "freq": "daily", "interval": 1 })),
            Some(Offer {
                id: OfferId::Routine,
                task_id: Some("in0".into())
            })
        );
        assert!(of(json!({ "freq": "weekly", "interval": 1, "days": [1, 2, 3] })).is_some());
        for not in [
            json!({ "freq": "daily", "interval": 2 }),
            json!({ "freq": "weekly", "interval": 1, "days": [1, 2] }),
            json!({ "freq": "monthly", "interval": 1 }),
            json!(null),
        ] {
            assert_eq!(of(not.clone()), None, "{not}");
        }
        assert_eq!(
            often_for(&json!({ "freq": "daily", "interval": 1 })),
            json!({ "type": "times", "per": "day", "count": 1 })
        );
    }

    #[test]
    fn a_board_for_the_open_list_with_two_sections() {
        let sections = json!([{ "id": "s1", "name": "A" }, { "id": "s2", "name": "B" }]);
        let v = view(
            &[
                ("l1", json!({ "kind": "list", "sections": sections })),
                ("l2", json!({ "kind": "list" })),
                ("l3", json!({ "kind": "area", "sections": sections })),
            ],
            &[],
        );
        let of = |list, board| {
            let s = settings(&json!({}));
            build(&v, Some(&s), &cx(NOON), list, board)
                .offer
                .map(|o| o.id)
        };
        assert_eq!(of(Some("l1"), false), Some(OfferId::Board));
        assert_eq!(of(Some("l1"), true), None, "a board already");
        assert_eq!(of(Some("l2"), false), None);
        assert_eq!(of(Some("l3"), false), None);
        assert_eq!(of(None, false), None);
    }

    #[test]
    fn lists_for_a_full_inbox_without_a_list_of_ones_own() {
        let full = tasks(LISTS_INBOX, "in", &json!({}));
        assert_eq!(
            due(&view(&[], &full), &json!({})),
            Some(OfferId::Lists),
            "ten"
        );
        assert_eq!(due(&view(&[], &full[1..]), &json!({})), None, "nine");
        let own = [("l1", json!({ "kind": "list" }))];
        assert_eq!(due(&view(&own, &full), &json!({})), None);
        let routine = [("l1", json!({ "kind": "list", "forRoutine": true }))];
        assert_eq!(
            due(&view(&routine, &full), &json!({})),
            Some(OfferId::Lists)
        );
    }

    #[test]
    fn the_tours_tasks_and_lists_are_not_the_users_own() {
        let tour = json!({ "showcases": { "l1": {} } });
        let lists = [("l1", json!({ "kind": "list" }))];
        let mut all = tasks(3, "l1", &json!({ "duration": 30 }));
        assert_eq!(due(&view(&lists, &all), &tour), None);
        all.extend(tasks(LISTS_INBOX, "in", &json!({})));
        assert_eq!(due(&view(&lists, &all), &tour), Some(OfferId::Lists));
    }

    #[test]
    fn each_once_in_the_first_week_and_only_with_tips_on() {
        let mut all = tasks(3, "in", &json!({ "duration": 30 }));
        all.extend(tasks(
            1,
            "x",
            &json!({ "repeat": { "freq": "daily", "interval": 1 } }),
        ));
        let v = view(&[], &all);
        assert_eq!(due(&v, &json!({})), Some(OfferId::Calendar));
        let calendar = json!({ "tipsSeen": { "offer-calendar": "x" } });
        assert_eq!(due(&v, &calendar), Some(OfferId::Routine));

        let left = |fields: Option<&Map<String, Value>>, now| {
            let s = build(&v, fields, &cx(now), None, false);
            assert_eq!(s.left, s.offer.is_some());
            s.left
        };
        let day = 86_400_000.0;
        let s = settings(&json!({}));
        assert!(left(Some(&s), NOON + 5.0 * day));
        assert!(!left(Some(&s), NOON + 7.0 * day), "over a week ago");
        assert!(!left(None, NOON), "the guide isn't over");
        assert!(!left(Some(&settings(&json!({ "tips": false }))), NOON));
        let all = json!({ "tipsSeen": {
            "offer-calendar": "x", "offer-routine": "x", "offer-board": "x", "offer-lists": "x"
        } });
        assert!(!left(Some(&settings(&all)), NOON));
    }
}
