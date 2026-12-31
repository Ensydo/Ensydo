//! A list's model patched with what a change touched, instead of laid out again (iwSTm6K1): a
//! change to one task of a list of thousands costs about what it costs in a short one.
//!
//! Only where the patch is the layout's own result, else the caller lays the list out again
//! ([`super::list::build_with`]): the list shown by section in its dragged order with completed
//! tasks hidden (the Inbox's and a new list's look), and touched tasks that are top-level, not
//! pinned and without subtasks, before and after. Such a task is one row: its old row goes, and
//! its row as it is now goes in where the layout puts it, found by the layout's own comparison
//! (`listRows`' order among open tasks; the view's newest first among completed ones). That
//! comparison is a total order only while every task of the list has an order (and every
//! completed one its time), which [`Tally`] keeps; the progress is kept there as counts.
//! `tests/screens_list_patch.rs` checks patched models against laid-out ones.

use std::cmp::Ordering;
use std::collections::BTreeSet;

use ensydo_kernel::js::{cmp_utf16, truthy};
use ensydo_kernel::tasks::{Obj, section_key};
use ensydo_kernel::view::ViewData;
use serde_json::Value;

use super::arrange::{Grouping, Sorting};
use super::list::{DoneMode, ListPart, ListRow, ListScreen, PartHead};
use super::list_chips::Chips;
use super::row::{Row, Rows};
use super::state::Change;

/// What patching a list's model needs besides the model: worked out with each layout
/// ([`tally`]) and kept up to date by each patch.
#[derive(Debug, Clone, PartialEq, Eq)]
pub(super) struct Tally {
    /// Top-level tasks (not notes) completed, for the progress.
    finished: usize,
    /// Top-level tasks (not notes), open or completed.
    total: usize,
    /// Every open and completed task has an order, and every completed one its time: the
    /// layout's comparisons are a total order.
    ordered: bool,
    /// What the filter chips count of its open tasks.
    pub(super) chips: Chips,
}

impl Tally {
    /// The chips' counts of list `id`, its tasks changed as `read` says.
    pub(super) fn count(&mut self, read: &[Change], view: &ViewData, id: &str) {
        let open = |t: &&Obj| str_of(t, "listId") == Some(id) && bucket(t) == Some(false);
        let told = read.iter().all(|c| {
            let was = c.was.as_ref().filter(open);
            self.chips.change(was, c.now.as_ref().filter(open))
        });
        if !told {
            self.chips = chips(view, id);
        }
    }
}

/// List `id`'s open tasks, counted for the filter chips.
fn chips(view: &ViewData, id: &str) -> Chips {
    let open = view.all_lists.get(id).map(|l| l.open.as_slice());
    Chips::of(
        open.unwrap_or_default()
            .iter()
            .filter_map(|t| view.tasks.get(t)),
    )
}

fn str_of<'a>(t: &'a Obj, key: &str) -> Option<&'a str> {
    t.get(key).and_then(Value::as_str)
}

/// Counted by the progress (`listProgress`' `isTask`).
fn counted(t: &Obj) -> bool {
    str_of(t, "kind") == Some("task") && !truthy(t.get("parent"))
}

/// Where a task of the list goes: `None` in the trash, else whether it's completed.
fn bucket(t: &Obj) -> Option<bool> {
    (!truthy(t.get("deletedAt"))).then(|| truthy(t.get("completedAt")))
}

/// List `id`'s [`Tally`], as its tasks are now.
pub(super) fn tally(view: &ViewData, id: &str) -> Option<Tally> {
    let list = view.all_lists.get(id)?;
    // An area's page holds its lists' tasks too ([`super::area::add_lists`]): laid out again.
    if list.fields.get("kind").and_then(Value::as_str) == Some("area") {
        return None;
    }
    let mut tally = Tally {
        finished: 0,
        total: 0,
        ordered: true,
        chips: chips(view, id),
    };
    for (done, ids) in [(false, &list.open), (true, &list.done)] {
        for t in ids.iter().filter_map(|t| view.tasks.get(t)) {
            tally.ordered &= str_of(t, "order").is_some()
                && str_of(t, "id").is_some()
                && (!done || str_of(t, "completedAt").is_some());
            if counted(t) {
                tally.total += 1;
                tally.finished += usize::from(done);
            }
        }
    }
    Some(tally)
}

/// `listRows`' order among open tasks (`tasks.ts`): by order, then id. Total over ordered tasks.
fn by_order(a: &Obj, b: &Obj) -> Ordering {
    let key = |t| {
        (
            str_of(t, "order").unwrap_or_default(),
            str_of(t, "id").unwrap_or_default(),
        )
    };
    let ((ao, ai), (bo, bi)) = (key(a), key(b));
    cmp_utf16(ao, bo).then_with(|| cmp_utf16(ai, bi))
}

/// The view's completed tasks' order (`view.ts` `newestFirst('completedAt')`): newest first,
/// then by order.
fn newest_first(a: &Obj, b: &Obj) -> Ordering {
    let at = |t| str_of(t, "completedAt").unwrap_or_default();
    cmp_utf16(at(b), at(a)).then_with(|| by_order(a, b))
}

/// How a patch went.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(super) enum Patched {
    /// Done: whether the model changed.
    Done(bool),
    /// It can't be patched (untouched): lay the list out again.
    Not,
    /// Given up halfway (something wasn't as the model said): lay it out again, and tell.
    Spoiled,
}

/// Patches `model` (list `id`'s, worked out before the change) with the tasks a change touched,
/// each as it was or is now (`touched`), and `tally` with it.
pub(super) fn patch(
    model: &mut ListScreen,
    tally: &mut Tally,
    touched: &[Obj],
    rows: &Rows<'_>,
    view: &ViewData,
) -> Patched {
    match patchable(model, tally, touched, view) {
        None => Patched::Not,
        Some(ids) if ids.is_empty() => Patched::Done(false),
        Some(ids) => apply(model, tally, &ids, rows, view).map_or(Patched::Spoiled, Patched::Done),
    }
}

/// The ids of the list's touched tasks, when the model can be patched with them.
fn patchable<'a>(
    model: &ListScreen,
    tally: &Tally,
    touched: &'a [Obj],
    view: &'a ViewData,
) -> Option<BTreeSet<&'a str>> {
    let id = model.id.as_str();
    let o = &model.options;
    // Rows with their descriptions are laid out again.
    if o.group != Grouping::Section
        || o.sort != Sorting::Manual
        || o.done_mode != DoneMode::Off
        || o.notes
        || model.notebook
        // Its groups come and go with what's in them, and so does what's often bought.
        || model.shopping
    {
        return None;
    }
    if !tally.ordered {
        return None;
    }
    let in_list = |t: &Obj| str_of(t, "listId") == Some(id);
    let alone = |t: &Obj| {
        !truthy(t.get("parent"))
            && !truthy(t.get("pinnedAt"))
            && str_of(t, "id").is_some_and(|i| view.subtasks.get(i).is_none_or(Vec::is_empty))
    };
    // Every touched task of the list, as it was and as it is now, is a row of its own.
    let mut ids: BTreeSet<&str> = BTreeSet::new();
    for t in touched {
        let now = str_of(t, "id").and_then(|i| view.tasks.get(i));
        for t in std::iter::once(t).chain(now) {
            if in_list(t) {
                if !alone(t) {
                    return None;
                }
                ids.insert(str_of(t, "id")?);
            }
        }
    }
    Some(ids)
}

/// [`patch`] with the touched tasks `ids`: `None` when something wasn't as the model said.
fn apply(
    model: &mut ListScreen,
    tally: &mut Tally,
    ids: &BTreeSet<&str>,
    rows: &Rows<'_>,
    view: &ViewData,
) -> Option<bool> {
    let id = model.id.clone();
    let in_list = |t: &Obj| str_of(t, "listId") == Some(id.as_str());
    // The tasks as they were leave: their rows, and their part of the progress (by the row:
    // what the model counted).
    // (Where they were, in the model as it was: removed from the last, so these stay right.)
    let gone: Vec<(usize, ListRow)> = at_ids(&model.rows, ids, |r| &r.task.id);
    let gone_done: Vec<(usize, Row)> = at_ids(&model.done, ids, |r| &r.id);
    for (at, _) in gone.iter().rev() {
        let row = model.rows.remove(*at);
        part_remove(&mut model.parts, *at, &row)?;
    }
    for (at, _) in gone_done.iter().rev() {
        model.done.remove(*at);
    }
    for row in gone
        .iter()
        .map(|(_, r)| &r.task)
        .chain(gone_done.iter().map(|(_, r)| r))
    {
        if row.kind == "task" && row.parent.is_none() {
            tally.total = tally.total.checked_sub(1)?;
            if row.done {
                tally.finished = tally.finished.checked_sub(1)?;
            }
        }
    }
    // As they are now, they go where the layout puts them.
    let sections: Vec<&str> = model.sections.iter().map(|s| s.id.as_str()).collect();
    let known: BTreeSet<&str> = sections.iter().copied().collect();
    let part = |r: &ListRow| match (&r.pinned, &r.section) {
        (true, _) => Some(0),
        (false, None) => Some(1),
        (false, Some(s)) => sections.iter().position(|x| x == s).map(|i| i + 2),
    };
    let task_of = |r: &ListRow| view.tasks.get(&r.task.id);
    let mut came: Vec<(usize, ListRow)> = Vec::new();
    let mut came_done: Vec<(usize, Row)> = Vec::new();
    for tid in ids {
        let Some(t) = view.tasks.get(*tid).filter(|t| in_list(t)) else {
            continue;
        };
        let Some(done) = bucket(t) else { continue };
        if str_of(t, "order").is_none() || (done && str_of(t, "completedAt").is_none()) {
            tally.ordered = false;
            return None;
        }
        if counted(t) {
            tally.total += 1;
            tally.finished += usize::from(done);
        }
        if done {
            let mut err = false;
            let at = model.done.partition_point(|r| match view.tasks.get(&r.id) {
                Some(x) => newest_first(x, t) == Ordering::Less,
                None => {
                    err = true;
                    false
                }
            });
            if err {
                return None;
            }
            let row = rows.row(t);
            model.done.insert(at, Row::clone(&row));
            came_done.push((at, row));
            continue;
        }
        let section = section_key(t, &known).map(str::to_owned);
        let p = match &section {
            None => 1,
            Some(s) => sections.iter().position(|x| x == s)? + 2,
        };
        let mut err = false;
        let mut part_of = |r: &ListRow| {
            part(r).unwrap_or_else(|| {
                err = true;
                0
            })
        };
        let lo = model.rows.partition_point(|r| part_of(r) < p);
        let hi = model.rows.partition_point(|r| part_of(r) <= p);
        if err {
            return None;
        }
        let at = place(&model.rows, lo, hi, |top| {
            task_of(top).map(|x| by_order(x, t) == Ordering::Less)
        })?;
        let row = ListRow {
            section,
            pinned: false,
            depth: 0,
            apart: None,
            // Under its section's heading: without its name, as laid out.
            task: rows.row_bare(t),
            // (Patched only by section in the dragged order: an open top-level task.)
            plus: true,
            description: None,
            fold: None,
        };
        part_insert(&mut model.parts, at, &row)?;
        model.rows.insert(at, row.clone());
        came.push((at, row));
    }
    #[expect(clippy::cast_precision_loss, reason = "counts of tasks")]
    let share = if tally.total == 0 {
        0.0
    } else {
        tally.finished as f64 / tally.total as f64
    };
    #[expect(
        clippy::cast_possible_truncation,
        clippy::cast_sign_loss,
        reason = "0..=1000"
    )]
    let progress = (share * 1000.0).round().clamp(0.0, 1000.0) as u32;
    let moved = progress != model.progress;
    model.progress = progress;
    // Each row back where it was, as it was: nothing to tell. (Where they went is where they
    // are once all went in: with more than one, found again.)
    let unchanged = if came.len() + came_done.len() <= 1 {
        same(&gone, came) && same(&gone_done, came_done)
    } else {
        same(&gone, at_ids(&model.rows, ids, |r| &r.task.id))
            && same(&gone_done, at_ids(&model.done, ids, |r| &r.id))
    };
    Some(moved || !unchanged)
}

/// Whether `row` counts toward its part's heading: an open top-level task.
fn opens(row: &ListRow) -> bool {
    row.depth == 0 && !row.task.done
}

/// `parts` (a list by section's: the rows in their parts, in order) without the row at `at` among
/// the rows, `row`; a part without a section that's left empty goes. `None` when they don't
/// hold it there.
fn part_remove(parts: &mut Vec<ListPart>, at: usize, row: &ListRow) -> Option<()> {
    let mut start = 0;
    for (i, p) in parts.iter_mut().enumerate() {
        if at < start + p.rows.len() {
            if p.rows.get(at - start)? != row {
                return None;
            }
            p.rows.remove(at - start);
            if opens(row) {
                p.open = p.open.checked_sub(1)?;
            }
            if p.rows.is_empty() && p.key == "none" {
                parts.remove(i);
            } else {
                heading_plus(p);
            }
            return Some(());
        }
        start += p.rows.len();
    }
    None
}

/// `parts` with `row` (open, top-level, not pinned) at `at` among the rows: in its section's
/// part, or the part without a section, made after the pinned one when there's none yet. `None`
/// when `at` isn't in that part.
fn part_insert(parts: &mut Vec<ListPart>, at: usize, row: &ListRow) -> Option<()> {
    let key = row
        .section
        .as_ref()
        .map_or_else(|| "none".to_owned(), |s| format!("sec:{s}"));
    let i = match parts.iter().position(|p| p.key == key) {
        Some(i) => i,
        None if row.section.is_none() => {
            let i = usize::from(parts.first().is_some_and(|p| p.key == "pinned"));
            parts.insert(
                i,
                ListPart {
                    key,
                    head: None,
                    rows: Vec::new(),
                    open: 0,
                },
            );
            i
        }
        None => return None,
    };
    let start: usize = parts.get(..i)?.iter().map(|p| p.rows.len()).sum();
    let p = parts.get_mut(i)?;
    let off = at.checked_sub(start).filter(|o| *o <= p.rows.len())?;
    p.rows.insert(off, row.clone());
    if opens(row) {
        p.open += 1;
    }
    heading_plus(p);
    Some(())
}

/// `p`'s section heading takes the + while it shows no rows ([`PartHead::Section`]'s `plus`).
fn heading_plus(p: &mut ListPart) {
    if let Some(PartHead::Section { plus, .. }) = &mut p.head {
        *plus = p.rows.is_empty();
    }
}

/// The same rows at the same places.
fn same<T: PartialEq>(gone: &[(usize, T)], mut came: Vec<(usize, T)>) -> bool {
    came.sort_by_key(|(at, _)| *at);
    gone.len() == came.len() && gone.iter().zip(&came).all(|(a, b)| a == b)
}

/// The rows of `ids` in `rows`, with where they are.
fn at_ids<T: Clone>(
    rows: &[T],
    ids: &BTreeSet<&str>,
    id: impl Fn(&T) -> &String,
) -> Vec<(usize, T)> {
    rows.iter()
        .enumerate()
        .filter(|(_, r)| ids.contains(id(r).as_str()))
        .map(|(at, r)| (at, r.clone()))
        .collect()
}

/// Where in `rows[lo..hi]` (one part of the layout: whole blocks, a top-level row each followed
/// by its subtasks' rows) a new top-level row goes: before the first block whose top row
/// `before` says doesn't go before it. `None` when `before` couldn't tell.
fn place(
    rows: &[ListRow],
    mut lo: usize,
    mut hi: usize,
    before: impl Fn(&ListRow) -> Option<bool>,
) -> Option<usize> {
    // Block starts are found by walking from the middle: blocks are short.
    let top = |mut i: usize, floor: usize| {
        while i > floor && rows.get(i).is_some_and(|r| r.depth > 0) {
            i -= 1;
        }
        i
    };
    let next = |mut i: usize, ceil: usize| {
        i += 1;
        while i < ceil && rows.get(i).is_some_and(|r| r.depth > 0) {
            i += 1;
        }
        i
    };
    while lo < hi {
        let mid = top(lo + (hi - lo) / 2, lo);
        if before(rows.get(mid)?)? {
            lo = next(mid, hi);
        } else {
            hi = mid;
        }
    }
    Some(lo)
}
