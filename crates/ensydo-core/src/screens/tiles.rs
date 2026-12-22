//! What the phone's Browse says on its two tiles: Routines ("1 of 3 done today") and Calendar
//! ("Next: Lunch, 12:00"). A screen of its own, as [`super::list_progress`]: only a shell that
//! draws the tiles asks for it. Facts only: the words are the shell's.

use ensydo_kernel::js::truthy;
use ensydo_kernel::view::ViewData;
use serde::{Deserialize, Serialize};

use super::calendars::{self, Calendars, NextEvent};
use super::{Cx, routines};

/// The tiles' numbers.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Tiles {
    /// How many routines the user takes part in; none: the tile offers the first one, and so
    /// does Today.
    pub routines: usize,
    /// How many of them today asks for ([`routines::today_routines`]).
    pub due: usize,
    /// How many of those are done.
    pub done: usize,
    /// The user has a calendar: without an event left today the tile says so.
    pub calendars: bool,
    /// The next event of today that hasn't started; all-day ones aside.
    pub next: Option<NextEvent>,
    /// When that one starts, or the day ends before: send a `tick` then.
    pub next_change_at: Option<i64>,
}

/// When the tiles next change by themselves: `next` starts, or a new day does.
pub(super) fn change_at(next: Option<&NextEvent>, cx: &Cx) -> Option<i64> {
    let midnight = cx.tz.next_midnight(cx.now);
    next.map(|n| n.start_ms).into_iter().chain(midnight).min()
}

/// The tiles, from the view and the calendars parsed so far.
pub(super) fn build(
    view: &ViewData,
    cx: &Cx,
    cals: &Calendars,
    people: &dyn Fn(&str) -> Option<Vec<String>>,
) -> Tiles {
    let due = routines::today_routines(view, cx, people);
    let next = calendars::next_today(cals, view, cx);
    Tiles {
        routines: view
            .habits
            .iter()
            .filter(|h| truthy(h.get("takesPart")))
            .count(),
        due: due.len(),
        done: due.iter().filter(|r| r.done).count(),
        calendars: calendars::any(view),
        next_change_at: change_at(next.as_ref(), cx),
        next,
    }
}
