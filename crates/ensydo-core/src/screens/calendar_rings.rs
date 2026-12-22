//! A day's routines as one ring (JzEIUm07; the web's `CalendarPage.svelte` `habitDots`): the
//! routines the calendar shows (the user takes part in them and hasn't hidden them in What
//! shows), less Avoid ones (not a to-do: 4hmBGNL8), each with how the day went
//! (`routineDayState`). Only for today and the days before it. The shell draws a segment per
//! routine that counts that day (in its colour once kept, faint once partly), and lists them in
//! a popover whose tap is the routine's `checkin` (`day` tap: it cycles, or the core asks for its
//! Add sheet; a chore today: `ring`, which may ask who did it).

use ensydo_kernel::habits::first_day;
use ensydo_kernel::js::{cmp_utf16, truthy};
use ensydo_kernel::routines::{Kind, Track, routine_day_state_from};
use ensydo_kernel::view::ViewData;
use serde::{Deserialize, Serialize};
use serde_json::Value;

use super::calendar_layers::habit_icon;
use super::calendar_page::Layers;

/// A routine the rings count, in the order the calendar lists them (What shows).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RingRoutine {
    /// Its ID.
    pub id: String,
    /// Its name ('' when it has none: the shell says "Untitled").
    pub name: String,
    /// Its icon, `lucide:<name>` or `emoji:<emoji>`.
    pub icon: String,
    /// Its colour as stored.
    pub color: Option<String>,
    /// A chore: a tap on today asks who did it on someone else's turn (`ring` tap).
    pub chore: bool,
}

/// A day's ring.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DayRing {
    /// How the day went for each of the screen's `routines`, in their order
    /// (`routineDayState`: `done`, `partial`, `open`, `missed`, `off`, `skipped`, `none`, …).
    pub states: Vec<String>,
    /// How many are done that day.
    pub done: u16,
    /// How many count that day (not `none`, `off` or `skipped`): one segment each.
    pub count: u16,
}

/// Whether a day's state counts in its ring.
fn counts(state: &str) -> bool {
    !matches!(state, "none" | "off" | "skipped")
}

/// The routines the rings count: those the user takes part in, shown in the calendar, but no
/// Avoid one; each with its track.
pub(super) fn routines(view: &ViewData, layers: &Layers<'_>) -> Vec<(RingRoutine, Track)> {
    view.habits
        .iter()
        .filter(|h| truthy(h.get("takesPart")))
        .filter_map(|h| {
            let id = h.get("id").and_then(Value::as_str)?;
            if !layers.shown(&format!("habit:{id}")) {
                return None;
            }
            let track = Track::from_json(h.get("data").unwrap_or(&Value::Null));
            if track.routine.kind == Kind::Avoid {
                return None;
            }
            let text = |k: &str| {
                h.get(k)
                    .and_then(Value::as_str)
                    .filter(|s| !s.is_empty())
                    .map(str::to_owned)
            };
            Some((
                RingRoutine {
                    id: id.to_owned(),
                    name: text("name").unwrap_or_default(),
                    icon: habit_icon(text("icon").as_deref()),
                    color: text("color"),
                    chore: track.routine.kind == Kind::Chore,
                },
                track,
            ))
        })
        .collect()
}

/// Each of `days`' ring: `None` after `today`, or when no routine shows.
pub(super) fn rings(
    routines: &[(RingRoutine, Track)],
    days: &[String],
    today: &str,
    week_start: i64,
) -> Vec<Option<DayRing>> {
    if routines.is_empty() {
        return vec![None; days.len()];
    }
    // Reads every check-in: once a routine, not once a day.
    let firsts: Vec<String> = routines.iter().map(|(_, t)| first_day(&t.data)).collect();
    days.iter()
        .map(|day| {
            if cmp_utf16(day, today).is_gt() {
                return None;
            }
            let states: Vec<String> = routines
                .iter()
                .zip(&firsts)
                .map(|((_, t), first)| {
                    routine_day_state_from(t, day, today, week_start, first)
                        .unwrap_or("none")
                        .to_owned()
                })
                .collect();
            let count = states.iter().filter(|s| counts(s)).count();
            let done = states.iter().filter(|s| *s == "done").count();
            Some(DayRing {
                done: u16::try_from(done).unwrap_or(u16::MAX),
                count: u16::try_from(count).unwrap_or(u16::MAX),
                states,
            })
        })
        .collect()
}

#[cfg(test)]
mod tests {
    use serde_json::{Map, json};

    use super::*;

    fn habit(id: &str, kind: &str, checkins: &Value) -> Map<String, Value> {
        json!({
            "id": id, "takesPart": true, "name": id, "icon": null, "color": "blue",
            "data": {
                "goal": { "per": "day", "count": 1 },
                "startDate": "2026-12-10",
                "checkins": checkins,
                "routine": { "kind": kind, "often": { "type": "times", "per": "day", "count": 1 } },
            },
        })
        .as_object()
        .cloned()
        .unwrap_or_default()
    }

    fn days() -> Vec<String> {
        ["2026-12-14", "2026-12-15", "2026-12-16"]
            .map(str::to_owned)
            .to_vec()
    }

    // @feature:calendar.routine-rings
    #[test]
    fn a_days_ring_counts_the_shown_routines_but_avoid_and_ends_today() {
        let view = ViewData {
            habits: vec![
                habit("run", "build", &json!({ "2026-12-14": { "count": 1 } })),
                habit(
                    "read",
                    "build",
                    &json!({ "2026-12-13": { "count": 1 }, "2026-12-15": { "count": 1 } }),
                ),
                habit("sweets", "avoid", &json!({})),
                habit("hidden", "build", &json!({})),
            ],
            ..ViewData::default()
        };
        let fields = json!({ "calendarHidden": ["habit:hidden"] });
        let layers = Layers::of(fields.as_object());
        let shown = routines(&view, &layers);
        let ids: Vec<&str> = shown.iter().map(|(r, _)| r.id.as_str()).collect();
        assert_eq!(ids, ["run", "read"]);
        assert_eq!(shown[0].0.icon, "lucide:target");
        let rings = rings(&shown, &days(), "2026-12-15", 1);
        let monday = rings[0].as_ref().unwrap();
        assert_eq!(monday.states, ["done", "missed"]);
        assert_eq!((monday.done, monday.count), (1, 2));
        let today = rings[1].as_ref().unwrap();
        assert_eq!(today.states, ["open", "done"]);
        // After today: no ring.
        assert_eq!(rings[2], None);
    }

    // @feature:calendar.routine-rings
    #[test]
    fn no_routine_shown_no_rings() {
        let view = ViewData::default();
        let shown = routines(&view, &Layers::of(None));
        assert_eq!(
            rings(&shown, &days(), "2026-12-16", 1),
            vec![None, None, None]
        );
    }
}
