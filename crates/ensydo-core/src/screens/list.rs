//! A list's screen (`apps/web` `model.svelte.ts` list groups; `tasks.ts` `listRows`).

use ensydo_kernel::js::truthy;
use ensydo_kernel::tasks::{Obj, list_progress, list_rows};
use ensydo_kernel::view::ViewData;
use serde::{Deserialize, Serialize};
use serde_json::Value;

use super::Cx;
use super::row::{TaskRow, task_row};

/// A section of a list.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Section {
    /// The section's id.
    pub id: String,
    /// Its name.
    pub name: String,
}

/// A row of a list (`tasks.ts` `ListRow`).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ListRow {
    /// The section's id; `None` for the pinned tasks and those without a section.
    pub section: Option<String>,
    /// Pinned.
    pub pinned: bool,
    /// 0 for a top-level task, 1 for its subtasks, and so on.
    pub depth: u32,
    /// A subtask shown in its own section, away from its parent: the parent's id.
    pub apart: Option<String>,
    /// The task.
    pub task: TaskRow,
}

/// A list's screen, as the web shows it by default (grouped by section, in manual order).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ListScreen {
    /// The list's id.
    pub id: String,
    /// Its name (the Inbox's in the app's language).
    pub name: String,
    /// Its description, empty when it has none.
    pub description: String,
    /// It's the Inbox.
    pub inbox: bool,
    /// It's archived.
    pub archived: bool,
    /// It's in the trash.
    pub trashed: bool,
    /// Its sections, in order.
    pub sections: Vec<Section>,
    /// The open tasks laid out (`listRows`), with the done subtasks of open parents under them.
    pub rows: Vec<ListRow>,
    /// The completed tasks, newest first, without done subtasks of open tasks (`listDone`).
    pub done: Vec<TaskRow>,
    /// The share of its top-level tasks done, as thousandths (0 to 1000).
    pub progress: u32,
}

fn text(o: &Obj, key: &str) -> Option<String> {
    o.get(key).and_then(Value::as_str).map(str::to_owned)
}

/// The screen of list `id`, `None` when there's no such list.
///
/// `listRows` is given the list's open tasks and, as the web shows them, the completed subtasks
/// of open parents (`listDone` leaves those out: they sit under their parent, after its open
/// subtasks). `progress` is `listProgress` over all open and completed tasks, in thousandths so
/// the model stays comparable.
#[must_use]
pub fn build(view: &ViewData, cx: &Cx, id: &str) -> Option<ListScreen> {
    let list = view.all_lists.get(id)?;
    let f = &list.fields;
    let sections: Vec<Section> = f
        .get("sections")
        .and_then(Value::as_array)
        .into_iter()
        .flatten()
        .filter_map(Value::as_object)
        .filter_map(|s| {
            Some(Section {
                id: text(s, "id")?,
                name: text(s, "name").unwrap_or_default(),
            })
        })
        .collect();
    let open: Vec<&Obj> = list.open.iter().filter_map(|t| view.tasks.get(t)).collect();
    let done: Vec<&Obj> = list.done.iter().filter_map(|t| view.tasks.get(t)).collect();
    let parent_done = |t: &Obj| {
        text(t, "parent")
            .and_then(|p| view.tasks.get(&p))
            .is_some_and(|p| truthy(p.get("completedAt")))
    };
    let is_open_id = |p: &str| list.open.iter().any(|o| o == p);
    let mut laid: Vec<&Obj> = open.clone();
    laid.extend(
        done.iter()
            .copied()
            .filter(|t| text(t, "parent").is_some_and(|p| is_open_id(&p))),
    );
    let section_ids: Vec<&str> = sections.iter().map(|s| s.id.as_str()).collect();
    let row = |t: &Obj| task_row(view, t, &cx.today, cx.me.as_deref());
    let rows = list_rows(&section_ids, &laid)
        .into_iter()
        .filter_map(|r| {
            Some(ListRow {
                section: r.section,
                pinned: r.pinned,
                depth: r.depth,
                apart: r.apart,
                task: row(laid.get(r.task)?),
            })
        })
        .collect();
    let shown_done = done
        .iter()
        .copied()
        .filter(|t| text(t, "parent").is_none() || parent_done(t))
        .map(row)
        .collect();
    let share = list_progress(&open, &done);
    #[expect(
        clippy::cast_possible_truncation,
        clippy::cast_sign_loss,
        reason = "0..=1000"
    )]
    let progress = (share * 1000.0).round().clamp(0.0, 1000.0) as u32;
    Some(ListScreen {
        id: id.to_owned(),
        name: text(f, "name").unwrap_or_default(),
        description: text(f, "description").unwrap_or_default(),
        inbox: truthy(f.get("inbox")),
        archived: truthy(f.get("archivedAt")),
        trashed: truthy(f.get("deletedAt")),
        sections,
        rows,
        done: shown_done,
        progress,
    })
}
