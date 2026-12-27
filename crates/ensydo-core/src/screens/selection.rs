//! The tasks selected for a bulk action (wACw0oRv): what the bulk bar shows for them. The web's
//! `workspace/selection.svelte.ts` `picked`, `pickedTasks` and `SelectionBar.svelte`'s facts.
//!
//! The selection is the key ([`super::ScreenKey::Selection`]): selecting or unselecting a task is
//! a new key (show it, hide the old one), as a list's look is. There is one selection at a time,
//! for the screen it was made on; the shell drops it when that screen goes (the web clears
//! `picked` on another view). A row is selected when its id is in [`Selection::ids`].

use ensydo_kernel::js::truthy;
use ensydo_kernel::tasks::Obj;
use ensydo_kernel::view::ViewData;
use serde::{Deserialize, Serialize};
use serde_json::Value;

use super::Cx;
use super::task::{self, Picker};

/// What the bulk bar shows for the selected tasks.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Selection {
    /// The selected tasks that are still there (not deleted, not in the trash), in the key's
    /// order: a row draws as selected when its id is here.
    pub ids: Vec<String>,
    /// Their list when they are all in one (Move marks it), else `None`.
    pub list_id: Option<String>,
    /// How many of them are open: Done completes those.
    pub open: u32,
    /// Whether every one is pinned: Pin unpins them then (`BatchBar`'s `pinned`).
    pub pinned: bool,
    /// The priority every one of them has (0 none to 3 high), else `None`: Priority ticks it.
    pub priority: Option<u64>,
    /// Whether some are open tasks: Turn into a note shows then (`BatchBar`'s `kinds.note`).
    pub to_note: bool,
    /// Whether some are notes: Turn into a task shows then (`kinds.task`).
    pub to_task: bool,
    /// The When picker's facts for all of them (`DueEditor`'s `many`): its tiles' dates, with
    /// nothing set, no start to work from and no tile on, as each one's own dates differ.
    pub picker: Picker,
}

/// The selection of tasks `ids` as `view` has them, on `cx`'s day.
#[must_use]
pub fn build(view: &ViewData, cx: &Cx, ids: &[String]) -> Selection {
    let tasks: Vec<(&String, &Obj)> = ids
        .iter()
        .filter_map(|id| view.tasks.get(id).map(|t| (id, t)))
        .filter(|(_, t)| !truthy(t.get("deletedAt")))
        .collect();
    let list = |t: &Obj| t.get("listId").and_then(Value::as_str).map(str::to_owned);
    let list_id = tasks
        .first()
        .and_then(|(_, t)| list(t))
        .filter(|first| tasks.iter().all(|(_, t)| list(t).as_ref() == Some(first)));
    let priority_of = |t: &Obj| t.get("priority").and_then(Value::as_u64).unwrap_or(0);
    let priority = tasks
        .first()
        .map(|(_, t)| priority_of(t))
        .filter(|first| tasks.iter().all(|(_, t)| priority_of(t) == *first));
    let open = tasks
        .iter()
        .filter(|(_, t)| !truthy(t.get("completedAt")))
        .count();
    Selection {
        ids: tasks.iter().map(|(id, _)| (*id).clone()).collect(),
        list_id,
        open: u32::try_from(open).unwrap_or(u32::MAX),
        pinned: !tasks.is_empty() && tasks.iter().all(|(_, t)| truthy(t.get("pinnedAt"))),
        priority,
        to_note: tasks
            .iter()
            .any(|(_, t)| kind(t) == Some("task") && !truthy(t.get("completedAt"))),
        to_task: tasks.iter().any(|(_, t)| kind(t) == Some("note")),
        picker: if tasks.is_empty() {
            Picker::default()
        } else {
            many_picker(cx)
        },
    }
}

/// The picker of a task with nothing set, less its draft start and the tile that marks.
fn many_picker(cx: &Cx) -> Picker {
    let mut p = task::picker(&Obj::new(), cx);
    p.start = None;
    p.draft = false;
    for q in p.quick.iter_mut().chain(p.deadline_quick.iter_mut()) {
        q.on = false;
    }
    p
}

/// A task's kind, `task` or `note`.
fn kind(t: &Obj) -> Option<&str> {
    t.get("kind").and_then(Value::as_str)
}

/// Whether task `t` (as it was or is now) is one of `ids`: only those change the selection.
#[must_use]
pub fn concerns(ids: &[String], t: &Obj) -> bool {
    t.get("id")
        .and_then(Value::as_str)
        .is_some_and(|id| ids.iter().any(|s| s == id))
}
