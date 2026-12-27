//! Upcoming's model patched with what a change touched, instead of laid out again (as
//! [`super::views_patch`] does a view's): a change to one task of thousands coming up costs
//! about what it costs among a few.
//!
//! Only where the patch is the layout's own result, else the caller lays Upcoming out again
//! ([`super::upcoming::build_from`]): touched tasks that are top-level, not pinned and without
//! subtasks, before and after. Such a task is one row: its old row goes, and its row as it is
//! now goes in where the layout puts it: its group (`dueBucket`), made where the groups' order
//! puts it when it isn't there, and its place in it by the layout's own comparison
//! ([`super::today::DateSort`], a total order: it ends with the manual order and the id). Among
//! the completed ones (newest first), ties keep the order they were picked in: by list, then the
//! list's. `tests/screens_upcoming_patch.rs` checks patched models against laid-out ones.

use std::cmp::Ordering;
use std::collections::BTreeSet;

use ensydo_kernel::js::{cmp_utf16, truthy};
use ensydo_kernel::tasks::{Obj, newest_done};
use ensydo_kernel::view::ViewData;
use serde_json::Value;

use super::Cx;
use super::list::DoneMode;
use super::list_filter::ViewChange;
use super::list_patch::Patched;
use super::row::{Row, Rows, days_between};
use super::state::Touched;
use super::today::DateSort;
use super::upcoming::{
    DayGroup, GroupKind, Upcoming, bucket, drop_of, empty_groups, keeps_empty, order,
};
use super::views::ViewPicks;

/// Patches `model` (laid out before the change) with the tasks a change touched, each as it was
/// or is now (`touched`); `picks`: what Upcoming picks from each shown list now.
pub(super) fn patch(
    model: &mut Upcoming,
    touched: &Touched,
    picks: &[&ViewPicks],
    rows: &Rows<'_>,
    view: &ViewData,
    cx: &Cx,
) -> Patched {
    let today = cx.today.as_str();
    // (Patched by date in the default order only: View options' others are laid out again.)
    let o = &model.options;
    let default = super::upcoming::UPCOMING_CONFIG;
    if model.today != today
        || (o.group, o.sort, o.dir) != (default.group, default.sort, default.dir)
        || o.done_mode == DoneMode::Inline
    {
        return Patched::Not;
    }
    let alone = |t: &Obj| {
        !truthy(t.get("parent"))
            && !truthy(t.get("pinnedAt"))
            && t.get("id")
                .and_then(Value::as_str)
                .is_some_and(|i| view.subtasks.get(i).is_none_or(Vec::is_empty))
    };
    let mut ids: BTreeSet<&str> = BTreeSet::new();
    for t in &touched.tasks {
        let Some(id) = t.get("id").and_then(Value::as_str) else {
            return Patched::Not;
        };
        if !alone(t) || view.tasks.get(id).is_some_and(|now| !alone(now)) {
            return Patched::Not;
        }
        ids.insert(id);
    }
    let picked = |id: &str, of: fn(&ViewPicks) -> &Vec<String>| {
        picks.iter().any(|p| of(p).iter().any(|x| x == id))
    };
    let came: Vec<(&Obj, bool, bool)> = ids
        .iter()
        .filter_map(|id| {
            let t = view.tasks.get(*id)?;
            Some((t, picked(id, |p| &p.shown), picked(id, |p| &p.done)))
        })
        .collect();
    let before = rows_of(model, &ids);
    match apply(model, &ids, &came, picks, rows, view, today) {
        Some(()) => {
            model.empty = empty_groups(&model.groups, !model.pinned.is_empty(), today);
            let filters = ViewChange {
                read: &touched.read,
                had: &|id| {
                    before
                        .iter()
                        .filter(|(_, _, r)| r.id == id)
                        .fold((false, false), |(g, d), (gi, ..)| {
                            (g || *gi != usize::MAX, d || *gi == usize::MAX)
                        })
                },
                came: &came,
                picks,
                shows_done: model.options.done_mode == DoneMode::Section,
            }
            .filters(&mut model.chips, view, cx, None);
            let done_count = u32::try_from(model.done.len()).unwrap_or(u32::MAX);
            let told = before != rows_of(model, &ids)
                || model.filters != filters
                || model.done_count != done_count;
            model.filters = filters;
            model.done_count = done_count;
            Patched::Done(told)
        }
        None => Patched::Spoiled,
    }
}

fn apply(
    model: &mut Upcoming,
    ids: &BTreeSet<&str>,
    came: &[(&Obj, bool, bool)],
    picks: &[&ViewPicks],
    rows: &Rows<'_>,
    view: &ViewData,
    today: &str,
) -> Option<()> {
    // The tasks as they were leave.
    for g in &mut model.groups {
        g.rows.retain(|r| !ids.contains(r.id.as_str()));
    }
    let kept: Vec<bool> = model
        .groups
        .iter()
        .map(|g| !g.rows.is_empty() || keeps_empty(model, g))
        .collect();
    let mut keep = kept.into_iter();
    model.groups.retain(|_| keep.next().unwrap_or(true));
    model.done.retain(|r| !ids.contains(r.id.as_str()));
    // As they are now, they go where the layout puts them.
    let sort = DateSort::new(view, today);
    let task = |r: &Row| view.tasks.get(&r.id);
    for &(t, shown, done) in came {
        if shown {
            let (kind, date) = bucket(t, today);
            let key = order(kind, date.as_deref());
            let key_of = |g: &DayGroup| order(g.kind, g.date.as_deref());
            // Groups by their place (`dueBucket`'s `order`).
            let gi = model
                .groups
                .partition_point(|g| cmp_utf16(&key_of(g), &key) == Ordering::Less);
            if model.groups.get(gi).is_none_or(|g| key_of(g) != key) {
                let days = date.as_deref().and_then(|d| days_between(today, d));
                model.groups.insert(
                    gi,
                    DayGroup {
                        drop: drop_of(kind, date.as_deref()),
                        kind,
                        date,
                        days,
                        rows: Vec::new(),
                    },
                );
            }
            let g = model.groups.get_mut(gi)?;
            let keys = sort.keys(t);
            let mut err = false;
            let at = g.rows.partition_point(|r| match task(r) {
                Some(x) => DateSort::cmp(&sort.keys(x), &keys) == Ordering::Less,
                None => {
                    err = true;
                    false
                }
            });
            if err {
                return None;
            }
            // A day group's rows don't say its day again (`groupDate`).
            let on = (g.kind == GroupKind::Day)
                .then_some(g.date.as_deref())
                .flatten();
            g.rows.insert(at, rows.row_on(t, on));
        }
        if done {
            // Newest first; at the same time, in the order picked (by list, then the list's).
            let rank = |x: &Obj| {
                let id = x.get("id").and_then(Value::as_str)?;
                let list = x.get("listId").and_then(Value::as_str)?;
                let li = view.lists.iter().position(|l| l == list)?;
                let at = picks.get(li)?.done.iter().position(|d| d == id)?;
                Some((li, at))
            };
            let mine = rank(t)?;
            let mut err = false;
            let at = model.done.partition_point(|r| match task(r) {
                Some(x) => match newest_done(x, t) {
                    Ordering::Equal => rank(x).map_or_else(
                        || {
                            err = true;
                            false
                        },
                        |r| r < mine,
                    ),
                    o => o == Ordering::Less,
                },
                None => {
                    err = true;
                    false
                }
            });
            if err {
                return None;
            }
            model.done.insert(at, rows.row(t));
        }
    }
    Some(())
}

/// The rows of `ids` in `model`, with where they are (group, index; `usize::MAX`: completed).
fn rows_of(model: &Upcoming, ids: &BTreeSet<&str>) -> Vec<(usize, usize, Row)> {
    let mut out = Vec::new();
    for (gi, g) in model.groups.iter().enumerate() {
        for (i, r) in g.rows.iter().enumerate() {
            if ids.contains(r.id.as_str()) {
                out.push((gi, i, Row::clone(r)));
            }
        }
    }
    for (i, r) in model.done.iter().enumerate() {
        if ids.contains(r.id.as_str()) {
            out.push((usize::MAX, i, Row::clone(r)));
        }
    }
    out
}
