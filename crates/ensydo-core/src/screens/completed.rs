//! History's Completed and Won't do (`apps/web` `CompletedView.svelte` over `model.completed`, the
//! TS core's `completedGroups`): the completed tasks of every list (or the won't-do ones), newest
//! first, by the day they were completed. A day folded on this device shows its heading alone.
//!
//! A large account has tens of thousands: the model holds the newest `limit` rows (folded days'
//! aside), and says when there are more; the shell asks for more as the page scrolls near its end.

use ensydo_kernel::js::truthy;
use ensydo_kernel::tasks::{Obj, newest_done};
use ensydo_kernel::view::ViewData;
use serde::{Deserialize, Serialize};
use serde_json::Value;

use super::Cx;
use super::row::{Row, Rows, days_between};
use super::today::day_of;

/// How many rows a page starts with, and how many more each ask adds.
pub const PAGE: u32 = 200;

/// A day's completed tasks.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CompletedDay {
    /// The day (`YYYY-MM-DD`, the user's zone); the shell words it (`dayLabel`).
    pub day: String,
    /// Days from today to it (`-1`: yesterday), for its words.
    pub days: i64,
    /// It's in this year.
    pub this_year: bool,
    /// How many were completed that day (its heading's count).
    pub count: u32,
    /// Folded on this device: no rows.
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    pub folded: bool,
    /// Its tasks, newest first (each says its list and section).
    pub rows: Vec<Row>,
}

/// The Completed (or Won't do) page.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Completed {
    /// The Won't do tab's.
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    pub wontdo: bool,
    /// Some task is closed as won't do: the Won't do tab shows.
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    pub has_wontdo: bool,
    /// The days, newest first.
    pub days: Vec<CompletedDay>,
    /// Older ones than these: a larger `limit` shows them.
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    pub more: bool,
}

/// The page: won't-do tasks (`wontdo`) or the others, at most `limit` rows, days in `folded`
/// folded.
#[must_use]
pub(super) fn build(
    rows: &Rows<'_>,
    view: &ViewData,
    cx: &Cx,
    wontdo: bool,
    folded: &[String],
    limit: u32,
) -> Completed {
    let mut has_wontdo = false;
    let mut done: Vec<&Obj> = Vec::new();
    for t in view
        .lists
        .iter()
        .filter_map(|l| view.all_lists.get(l))
        .flat_map(|l| l.done.iter())
        .filter_map(|id| view.tasks.get(id))
    {
        let cancelled = truthy(t.get("cancelled"));
        has_wontdo |= cancelled;
        if cancelled == wontdo {
            done.push(t);
        }
    }
    // (Stable, as the web's: the lists' order among those completed at the same time.)
    done.sort_by(|a, b| newest_done(a, b));
    let mut days: Vec<CompletedDay> = Vec::new();
    let mut shown: u32 = 0;
    let mut more = false;
    for t in done {
        let at = t.get("completedAt").and_then(Value::as_str).unwrap_or("");
        let day = day_of(cx, at);
        let same = days.last().is_some_and(|d| d.day == day);
        if !same {
            if shown >= limit {
                more = true;
                break;
            }
            let folded = folded.contains(&day);
            days.push(CompletedDay {
                days: days_between(&cx.today, &day).unwrap_or(0),
                this_year: day.get(..4) == cx.today.get(..4),
                day,
                count: 0,
                folded,
                rows: Vec::new(),
            });
        }
        let Some(d) = days.last_mut() else { break };
        d.count += 1;
        if !d.folded && shown < limit {
            d.rows.push(rows.row(t));
            shown += 1;
        } else if !d.folded {
            // The day goes on past the limit: its count is whole, its rows wait.
            more = true;
        }
    }
    Completed {
        wontdo,
        has_wontdo,
        days,
        more,
    }
}

/// Whether task `t` (as it was or is now) can change the page: a completed one.
pub(super) fn concerns(t: &Obj) -> bool {
    truthy(t.get("completedAt"))
}
