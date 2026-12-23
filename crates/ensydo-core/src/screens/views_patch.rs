//! A view's model (Anytime, Someday, a saved filter) patched with what a change touched, instead
//! of laid out again (iwSTm6K1): a change to one task of a view of thousands costs about what it
//! costs in a short one.
//!
//! Only where the patch is the layout's own result, else the caller lays the view out again
//! ([`super::views::build_from`]): completed tasks not among the others, grouped by anything but
//! tag, and touched tasks that are top-level, not pinned and without subtasks, before and after.
//! Such a task is one row: its old row goes, and its row as it is now goes in where the layout
//! puts it, found by the layout's own comparison. Among the others that is a total order
//! (`sortTasks` ends in the manual order, by id); among the completed ones (newest first) ties
//! keep the order they were picked in: by list, then the list's.
//! `tests/screens_view_patch.rs` checks patched models against laid-out ones.

use std::cmp::Ordering;
use std::collections::BTreeSet;

use ensydo_kernel::js::truthy;
use ensydo_kernel::tasks::{Obj, newest_done};
use ensydo_kernel::view::ViewData;
use serde_json::Value;

use super::Cx;
use super::arrange::{GroupKey, Grouping, Sorter, group_of, same_group};
use super::list::DoneMode;
use super::list_filter::ViewChange;
use super::list_patch::Patched;
use super::row::{Row, Rows, list_name};
use super::state::Touched;
use super::views::{ViewGroup, ViewPicks, ViewScreen};

/// Where a row is in the model.
#[derive(Debug, PartialEq)]
enum At {
    /// In group `.0`, at `.1`.
    Group(usize, usize, Row),
    /// Among the completed tasks, at `.0`.
    Done(usize, Row),
}

/// Patches `model` (laid out before the change) with the tasks a change touched, each as it was
/// or is now (`touched`); `picks`: what the view picks from each of the view's lists now.
pub(super) fn patch(
    model: &mut ViewScreen,
    touched: &Touched,
    picks: &[&ViewPicks],
    rows: &Rows<'_>,
    view: &ViewData,
    cx: &Cx,
) -> Patched {
    let today = cx.today.as_str();
    let o = &model.options;
    if o.done_mode == DoneMode::Inline || o.group == Grouping::Tag {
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
    let before = at_ids(model, &ids);
    match apply(model, &ids, &came, picks, rows, view, today) {
        Some(()) => {
            let filters = ViewChange {
                read: &touched.read,
                had: &|id| {
                    before.iter().fold((false, false), |(g, d), at| match at {
                        At::Group(_, _, r) => (g || r.id == id, d),
                        At::Done(_, r) => (g, d || r.id == id),
                    })
                },
                came: &came,
                picks,
                shows_done: model.options.done_mode == DoneMode::Section,
            }
            .filters(&mut model.chips, view, cx.me.as_deref(), model.view.tag());
            let done_count = u32::try_from(model.done.len()).unwrap_or(u32::MAX);
            let told = before != at_ids(model, &ids)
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
    model: &mut ViewScreen,
    ids: &BTreeSet<&str>,
    came: &[(&Obj, bool, bool)],
    picks: &[&ViewPicks],
    rows: &Rows<'_>,
    view: &ViewData,
    today: &str,
) -> Option<()> {
    let (group, sort, dir) = (model.options.group, model.options.sort, model.options.dir);
    // The tasks as they were leave.
    for g in &mut model.groups {
        g.rows.retain(|r| !ids.contains(r.id.as_str()));
    }
    model
        .groups
        .retain(|g| !g.rows.is_empty() || g.key == GroupKey::All);
    model.done.retain(|r| !ids.contains(r.id.as_str()));
    // As they are now, they go where the layout puts them.
    let sorter = Sorter::new(view, sort, dir, today);
    let task = |r: &Row| view.tasks.get(&r.id);
    for &(t, shown, done) in came {
        if shown {
            let (key, order) = group_of(view, t, group, today);
            let pinned = usize::from(
                model
                    .groups
                    .first()
                    .is_some_and(|g| g.key == GroupKey::Pinned),
            );
            let gi = match model.groups.iter().position(|g| same_group(&g.key, &key)) {
                Some(i) => i,
                // (Grouping none: its one group is always there.)
                None if key == GroupKey::All => return None,
                None => {
                    // Groups by their place, as `arrangeUnpinned` sorts them.
                    let mut at = model.groups.len();
                    for (i, g) in model.groups.iter().enumerate().skip(pinned) {
                        let first = g.rows.first().and_then(task)?;
                        match ensydo_kernel::js::cmp_utf16(
                            &group_of(view, first, group, today).1,
                            &order,
                        ) {
                            Ordering::Greater => {
                                at = i;
                                break;
                            }
                            Ordering::Equal => return None,
                            Ordering::Less => {}
                        }
                    }
                    let list_name = match &key {
                        GroupKey::List { id } => Some(list_name(view, id)),
                        _ => None,
                    };
                    model.groups.insert(
                        at,
                        ViewGroup {
                            key,
                            list_name,
                            rows: Vec::new(),
                        },
                    );
                    at
                }
            };
            let g = model.groups.get_mut(gi)?;
            let keys = sorter.keys(t);
            let mut err = false;
            let at = g.rows.partition_point(|r| match task(r) {
                Some(x) => sorter.cmp(&sorter.keys(x), &keys) == Ordering::Less,
                None => {
                    err = true;
                    false
                }
            });
            if err {
                return None;
            }
            g.rows.insert(at, rows.row(t));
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

/// The rows of `ids` in `model`, with where they are.
fn at_ids(model: &ViewScreen, ids: &BTreeSet<&str>) -> Vec<At> {
    let mut out = Vec::new();
    for (gi, g) in model.groups.iter().enumerate() {
        for (i, r) in g.rows.iter().enumerate() {
            if ids.contains(r.id.as_str()) {
                out.push(At::Group(gi, i, Row::clone(r)));
            }
        }
    }
    for (i, r) in model.done.iter().enumerate() {
        if ids.contains(r.id.as_str()) {
            out.push(At::Done(i, Row::clone(r)));
        }
    }
    out
}
