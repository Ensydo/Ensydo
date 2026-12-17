//! The Archive and the Trash's lists (`apps/web` `ArchiveView.svelte` over `view.archivedLists`,
//! `TrashView.svelte` over `view.trashedLists`). Facts only: the shell words the counts and the
//! days left, and restores a list with the lists feature's `archive` (`archived: false`) and
//! `restore` events.

use ensydo_kernel::js::truthy;
use ensydo_kernel::repo::parse_date;
use ensydo_kernel::repo::write::TRASH_DAYS;
use ensydo_kernel::tasks::Obj;
use ensydo_kernel::tasks::days_left;
use ensydo_kernel::view::ViewData;
use serde::{Deserialize, Serialize};
use serde_json::Value;

use super::Cx;
use super::browse::ListIcon;

/// Which bin.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Which {
    /// The Archive: archived lists, not in the trash.
    Archive,
    /// The Trash: lists in the trash, not those made for a routine.
    Trash,
}

/// A list in a bin.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct BinList {
    /// Its id.
    pub id: String,
    /// Its name as stored; empty: the shell's "Untitled".
    pub name: String,
    /// Its icon (`ListIcon.svelte`).
    pub icon: ListIcon,
    /// Its colour as stored (`blue`, `hue:200`), `None` for none.
    pub color: Option<String>,
    /// Its tasks: the open ones in the Archive (`l.open.length`), every one in the Trash
    /// (`open + done + trashed`).
    pub tasks: u32,
    /// In the Trash: whole days until it's deleted for good (`daysLeft(deletedAt, TRASH_DAYS)`).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub days_left: Option<u32>,
}

/// The Archive's or the Trash's model.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Bin {
    /// Its lists, in the view's order.
    pub lists: Vec<BinList>,
}

/// The ids of the lists bin `which` shows.
fn ids(view: &ViewData, which: Which) -> impl Iterator<Item = &String> {
    let ids = match which {
        Which::Archive => &view.archived_lists,
        Which::Trash => &view.trashed_lists,
    };
    ids.iter().filter(move |id| {
        which == Which::Archive
            || !view
                .all_lists
                .get(*id)
                .is_some_and(|l| truthy(l.fields.get("forRoutine")))
    })
}

/// Bin `which`'s model.
#[must_use]
pub fn build(view: &ViewData, cx: &Cx, which: Which) -> Bin {
    let lists = ids(view, which)
        .filter_map(|id| view.all_lists.get(id).map(|l| (id, l)))
        .map(|(id, l)| {
            let f = &l.fields;
            let stored = |key: &str| {
                f.get(key)
                    .and_then(Value::as_str)
                    .filter(|v| !v.is_empty())
                    .map(str::to_owned)
            };
            let tasks = match which {
                Which::Archive => l.open.len(),
                Which::Trash => l.open.len() + l.done.len() + l.trashed.len(),
            };
            let days_left = match which {
                Which::Archive => None,
                Which::Trash => {
                    let at = f.get("deletedAt").and_then(Value::as_str).unwrap_or("");
                    let d = days_left(parse_date(at), TRASH_DAYS, cx.now);
                    #[expect(
                        clippy::cast_possible_truncation,
                        clippy::cast_sign_loss,
                        reason = "whole days, 0..=TRASH_DAYS"
                    )]
                    let d = if d.is_finite() { d as u32 } else { 0 };
                    Some(d)
                }
            };
            BinList {
                id: id.clone(),
                name: stored("name").unwrap_or_default(),
                icon: ListIcon::of(stored("icon").as_deref(), truthy(f.get("inbox"))),
                color: stored("color"),
                tasks: u32::try_from(tasks).unwrap_or(u32::MAX),
                days_left,
            }
        })
        .collect();
    Bin { lists }
}

/// Whether task `t` (as it was or is now) can change bin `which`: one of its lists' tasks.
pub(super) fn concerns(view: &ViewData, which: Which, t: &Obj) -> bool {
    let list = t.get("listId").and_then(Value::as_str);
    list.is_some_and(|list| ids(view, which).any(|id| id == list))
}
