//! How far each list is, for the pies beside Browse's lists (`ListPie.svelte`; Settings › Sidebar,
//! off by default). A screen of its own: Browse changes with Today's tasks only, while this
//! counts every task of every list, so only a shell that draws the pies asks for it.

use std::collections::{BTreeMap, BTreeSet};

use ensydo_kernel::js::truthy;
use ensydo_kernel::tasks::{Obj, list_progress};
use ensydo_kernel::view::ViewData;
use serde::{Deserialize, Serialize};
use serde_json::Value;

/// Each list's share done.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ListProgress {
    /// Percent (0 to 100, `listProgress` rounded as the pie's label words it) by list id; the
    /// Inbox has none.
    pub lists: BTreeMap<String, u32>,
}

/// Whether a list has no open task left.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AllDone {
    /// Nothing is open in the list, notes aside (they have no checkbox).
    pub done: bool,
}

/// Whether the list task `id` is in has no open task: the moment a store's review card may come
/// (`isAllDone` of the web's review-prompt.ts). A repeating task that moved on is open again. False
/// for a task the view doesn't have.
#[must_use]
pub fn all_done(view: &ViewData, id: &str) -> AllDone {
    let list = view
        .tasks
        .get(id)
        .and_then(|t| t.get("listId").and_then(Value::as_str))
        .and_then(|l| view.all_lists.get(l));
    let open = |t: &String| {
        let kind = view.tasks.get(t).and_then(|t| t.get("kind"));
        kind.and_then(Value::as_str) == Some("task")
    };
    AllDone {
        done: list.is_some_and(|l| !l.open.iter().any(open)),
    }
}

/// Whether task `t` (as it was or is now) counts in a list's progress: a task (not a note) of its
/// own, not a subtask.
pub(super) fn concerns(t: &Obj) -> bool {
    t.get("kind").and_then(Value::as_str) == Some("task") && !truthy(t.get("parent"))
}

/// List `id`'s percent; `None` for the Inbox and a list the view doesn't have.
fn percent(view: &ViewData, id: &str) -> Option<u32> {
    if view.inbox.as_deref() == Some(id) || !view.lists.iter().any(|l| l == id) {
        return None;
    }
    let list = view.all_lists.get(id)?;
    let of =
        |ids: &[String]| -> Vec<&Obj> { ids.iter().filter_map(|t| view.tasks.get(t)).collect() };
    let share = list_progress(&of(&list.open), &of(&list.done));
    #[expect(
        clippy::cast_possible_truncation,
        clippy::cast_sign_loss,
        reason = "0 to 100"
    )]
    let percent = (share * 100.0).round().clamp(0.0, 100.0) as u32;
    Some(percent)
}

/// Every list's progress.
#[must_use]
pub fn build(view: &ViewData) -> ListProgress {
    let lists = view
        .lists
        .iter()
        .filter_map(|id| Some((id.clone(), percent(view, id)?)))
        .collect();
    ListProgress { lists }
}

/// Counts again only the lists that `touched` (tasks as they were and as they are now) are in,
/// the others kept: a change costs its list, not the account. Whether a pie changed.
pub(super) fn patch(model: &mut ListProgress, touched: &[Obj], view: &ViewData) -> bool {
    let lists: BTreeSet<&str> = touched
        .iter()
        .filter(|t| concerns(t))
        .filter_map(|t| t.get("listId").and_then(Value::as_str))
        .collect();
    let mut changed = false;
    for id in lists {
        let now = percent(view, id);
        changed |= match now {
            Some(p) => model.lists.insert(id.to_owned(), p) != now,
            None => model.lists.remove(id).is_some(),
        };
    }
    changed
}
