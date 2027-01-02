//! The task open in the card stays in the view it was opened from (dZMelzwY), as the web's
//! `#held` (`apps/web/src/lib/workspace/model.svelte.ts`): one that no longer belongs (its date
//! removed in Today, its tag in the tag's view) stays where it was, up to date, until the card
//! closes ([`super::Event::CardTask`]). It doesn't vanish from under the editing, the rows around
//! it don't jump, and the card closes back into its row. A completed or deleted task isn't
//! held. Smart views only (Today, Upcoming, Notes, a tag's or a filter's view, and those as boards), as
//! the web's.

/// Puts task `id`'s row now (`fresh`, from its row then) back into `now`'s groups where it was in `before`'s, when it
/// was there and now isn't anywhere: after the row that was before it, if that's still there,
/// else first; when its group went with it, the group comes back, with it alone, after the
/// groups that were before it. `rows` reads a group's rows, `same` says two groups are the same
/// (their key), `id_of` a row's task. Whether it was put back.
pub(super) fn hold<G: Clone, R>(
    before: &[G],
    now: &mut Vec<G>,
    id: &str,
    fresh: impl FnOnce(&R) -> R,
    rows: impl Fn(&mut G) -> &mut Vec<R>,
    same: impl Fn(&G, &G) -> bool,
    id_of: impl Fn(&R) -> &str,
) -> bool {
    let has = |g: &mut G| rows(g).iter().any(|r| id_of(r) == id);
    if now.iter_mut().any(&has) {
        return false;
    }
    let mut before = before.to_vec();
    let Some(was) = before.iter_mut().position(has) else {
        return false;
    };
    let (earlier, rest) = before.split_at_mut(was);
    let Some(group) = rest.first_mut() else {
        return false;
    };
    let then = rows(group);
    let Some(at) = then.iter().position(|r| id_of(r) == id) else {
        return false;
    };
    let prev = at
        .checked_sub(1)
        .and_then(|i| then.get(i))
        .map(|r| id_of(r).to_owned());
    let Some(row) = then.get(at).map(fresh) else {
        return false;
    };
    if let Some(g) = now.iter_mut().find(|g| same(g, group)) {
        let tasks = rows(g);
        // After the row that was before it, if it's still there.
        let i = prev
            .and_then(|p| tasks.iter().position(|r| id_of(r) == p))
            .map_or(0, |i| i + 1);
        tasks.insert(i, row);
        return true;
    }
    // Its group went with it: back where it was among the others.
    let i = now
        .iter()
        .rposition(|g| earlier.iter().any(|a| same(a, g)))
        .map_or(0, |i| i + 1);
    let mut group = group.clone();
    let only = rows(&mut group);
    only.clear();
    only.push(row);
    now.insert(i, group);
    true
}

use ensydo_kernel::js::truthy;
use ensydo_kernel::view::ViewData;

use super::row::Rows;
use super::{Screen, ScreenKey};

/// Whether screen `key` keeps the task held: the smart views, as the web's (not a list's page or an
/// area, which are lists on the web).
pub(super) const fn holds(key: &ScreenKey) -> bool {
    matches!(
        key,
        ScreenKey::Today { .. }
            | ScreenKey::Upcoming { .. }
            | ScreenKey::Notes { .. }
            | ScreenKey::View { .. }
            | ScreenKey::SmartBoard { .. }
    )
}

/// Keeps task `id` in smart view `now` where `before` (the same screen's last model) had it.
/// Whether it was put back: without it held, the screen would be another.
pub(super) fn apply(
    before: Option<&Screen>,
    now: &mut Screen,
    id: &str,
    view: &ViewData,
    rows: &Rows<'_>,
    today: &str,
    me: Option<&str>,
) -> bool {
    let Some(t) = view.tasks.get(id) else {
        return false;
    };
    if truthy(t.get("completedAt")) || truthy(t.get("deletedAt")) {
        return false;
    }
    match (before, now) {
        (Some(Screen::View(b)), Screen::View(n)) => hold(
            &b.groups,
            &mut n.groups,
            id,
            |_| rows.row(t),
            |g| &mut g.rows,
            |a, b| a.key == b.key,
            |r| &r.id,
        ),
        (Some(Screen::Notes(b)), Screen::Notes(n)) => hold(
            &b.groups,
            &mut n.groups,
            id,
            |_| super::notes::note_row(view, t, today, me),
            |g| &mut g.rows,
            |a, b| a.key == b.key,
            |r| &r.row.id,
        ),
        (Some(Screen::SmartBoard(b)), Screen::SmartBoard(n)) => {
            // Back as a card in its column, as the board's rows are (Today's on its day).
            let on = (n.of == super::smart_board::SmartOf::Today).then_some(today);
            let had: Vec<_> = n.columns.iter().map(|c| c.key.clone()).collect();
            let put = hold(
                &b.columns,
                &mut n.columns,
                id,
                |r: &super::list::ListRow| super::list::ListRow {
                    task: rows.row_on(t, on),
                    ..r.clone()
                },
                |c| &mut c.rows,
                |a, b| a.key == b.key,
                |r| &r.task.id,
            );
            for c in &mut n.columns {
                // Back with the card alone: a day that still has events never went.
                if !had.contains(&c.key) {
                    c.events = None;
                }
                let cards = c.rows.iter().filter(|r| r.depth == 0).count();
                c.count = u32::try_from(cards).unwrap_or(u32::MAX);
            }
            put
        }
        (Some(Screen::Upcoming(b)), Screen::Upcoming(n)) => {
            // Pinned is a group of its own, as the web's.
            if b.pinned.iter().any(|r| r.id == id) {
                let elsewhere = n.groups.iter().any(|g| g.rows.iter().any(|r| r.id == id))
                    || n.parts.iter().any(|g| g.rows.iter().any(|r| r.id == id));
                if elsewhere {
                    false
                } else {
                    let mut one = vec![std::mem::take(&mut n.pinned)];
                    let put = hold(
                        std::slice::from_ref(&b.pinned),
                        &mut one,
                        id,
                        |_| rows.row(t),
                        |g| g,
                        |_, _| true,
                        |r| &r.id,
                    );
                    n.pinned = one.pop().unwrap_or_default();
                    put
                }
            } else if n.pinned.iter().any(|r| r.id == id) {
                false
            } else {
                let dated = hold(
                    &b.groups,
                    &mut n.groups,
                    id,
                    |_| rows.row(t),
                    |g| &mut g.rows,
                    |a, b| a.kind == b.kind && a.date == b.date,
                    |r| &r.id,
                );
                // Grouped otherwise (View options), as a view's groups.
                let grouped = hold(
                    &b.parts,
                    &mut n.parts,
                    id,
                    |_| rows.row(t),
                    |g| &mut g.rows,
                    |a, b| super::arrange::same_group(&a.key, &b.key),
                    |r| &r.id,
                );
                dated || grouped
            }
        }
        (Some(Screen::Today(b)), Screen::Today(n)) => {
            // Its flat parts as groups of their own, then the lists' groups.
            let flat =
                |t: &super::today::Today| [t.pinned.clone(), t.overdue.clone(), t.evening.clone()];
            let shown = |t: &super::today::Today| {
                flat(t)
                    .iter()
                    .flatten()
                    .chain(t.groups.iter().flat_map(|g| &g.rows))
                    .any(|r| r.id == id)
            };
            if shown(n) {
                return false;
            }
            let fresh = |_: &super::row::TaskRow| rows.make(t, None, true);
            if b.groups.iter().any(|g| g.rows.iter().any(|r| r.id == id)) {
                return hold(
                    &b.groups,
                    &mut n.groups,
                    id,
                    fresh,
                    |g| &mut g.rows,
                    |a, b| super::arrange::same_group(&a.key, &b.key),
                    |r| &r.id,
                );
            }
            let parts = [
                (&b.pinned, &mut n.pinned),
                (&b.overdue, &mut n.overdue),
                (&b.evening, &mut n.evening),
            ];
            for (was, part) in parts {
                if was.iter().any(|r| r.id == id) {
                    let mut one = vec![std::mem::take(part)];
                    let put = hold(
                        std::slice::from_ref(was),
                        &mut one,
                        id,
                        fresh,
                        |g| g,
                        |_, _| true,
                        |r| &r.id,
                    );
                    *part = one.pop().unwrap_or_default();
                    return put;
                }
            }
            false
        }
        _ => false,
    }
}

#[cfg(test)]
mod tests {
    use super::hold;

    #[derive(Clone, Debug, PartialEq)]
    struct G(&'static str, Vec<&'static str>);

    fn run(before: &[G], now: Vec<G>, id: &'static str) -> Vec<G> {
        let mut now = now;
        hold(
            before,
            &mut now,
            id,
            |_| id,
            |g| &mut g.1,
            |a, b| a.0 == b.0,
            |r| r,
        );
        now
    }

    #[test]
    fn a_task_still_in_the_view_stays_as_it_is() {
        let now = vec![G("a", vec!["x", "t"])];
        assert_eq!(run(&[G("a", vec!["t", "x"])], now.clone(), "t"), now);
    }

    #[test]
    fn a_task_that_left_comes_back_after_the_row_that_was_before_it() {
        let before = [G("a", vec!["w", "t", "x"])];
        assert_eq!(
            run(&before, vec![G("a", vec!["w", "x"])], "t"),
            [G("a", vec!["w", "t", "x"])]
        );
    }

    #[test]
    fn first_when_the_row_before_it_went_too() {
        let before = [G("a", vec!["w", "t", "x"])];
        assert_eq!(
            run(&before, vec![G("a", vec!["x"])], "t"),
            [G("a", vec!["t", "x"])]
        );
    }

    #[test]
    fn its_group_comes_back_after_the_groups_that_were_before_it() {
        let before = [G("a", vec!["w"]), G("b", vec!["t"]), G("c", vec!["x"])];
        let now = vec![G("a", vec!["w"]), G("c", vec!["x"])];
        assert_eq!(
            run(&before, now, "t"),
            [G("a", vec!["w"]), G("b", vec!["t"]), G("c", vec!["x"])]
        );
        // None of the earlier groups left: first.
        let now = vec![G("c", vec!["x"])];
        assert_eq!(
            run(&before[1..], now, "t"),
            [G("b", vec!["t"]), G("c", vec!["x"])]
        );
    }

    #[test]
    fn a_task_that_was_not_shown_is_not_added() {
        let now = vec![G("a", vec!["x"])];
        assert_eq!(run(&[G("a", vec!["x"])], now.clone(), "t"), now);
    }
}
