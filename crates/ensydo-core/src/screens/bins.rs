//! The Archive and the Trash (`apps/web` `ArchiveView.svelte` over `view.archivedLists`,
//! `TrashView.svelte` over `view.trashedLists` and `view.trashedTasks`). Facts only: the shell
//! words the counts and the days left, restores a list with the lists feature's `archive`
//! (`archived: false`) and `restore` events, and a task with the batch's `restore`; deletes for
//! good with the history feature's `purgeItems` and `purgeList` (what the user owns, or can
//! edit), and leaves a list someone else owns with sharing's `leave`.

use ensydo_kernel::js::truthy;
use ensydo_kernel::repo::parse_date;
use ensydo_kernel::repo::write::TRASH_DAYS;
use ensydo_kernel::tasks::Obj;
use ensydo_kernel::tasks::days_left;
use ensydo_kernel::view::ViewData;
use ensydo_types::protocol::{SpaceInfo, SpaceRole};
use serde::{Deserialize, Serialize};
use serde_json::Value;

use super::Cx;
use super::browse::ListIcon;
use super::routine_move::role_in;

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
    /// In the Trash: the user owns it, so it can be deleted for good (`ownsList`); else only
    /// left (`leaveTrashed`).
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    pub owned: bool,
    /// The user may only look at it (TZUZD20X): no restoring it, nor out of the Archive.
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    pub look_only: bool,
}

/// A task in the Trash, in a list that isn't (`view.trashedTasks`).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct BinTask {
    /// Its id.
    pub id: String,
    /// Its title as stored; empty: the shell's "Untitled".
    pub title: String,
    /// Its list's name, when that list is one of the sidebar's with a name; `None`: the shell's
    /// "a list" (`trash_a_list`).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub list: Option<String>,
    /// Whole days until it's deleted for good.
    pub days_left: u32,
    /// The user may delete it for good, and restore it: not a viewer of its list (`canPurgeTask`).
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    pub can_purge: bool,
}

/// The Archive's or the Trash's model.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Bin {
    /// Its lists, in the view's order.
    pub lists: Vec<BinList>,
    /// The Trash's tasks, newest deletion first; none in the Archive.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub tasks: Vec<BinTask>,
    /// The Trash: how many days what's deleted stays in it (`TRASH_DAYS`, its note).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub keep_days: Option<u32>,
    /// The Trash: what Empty trash deletes for good (`emptyTrash`): the tasks the user may delete
    /// and their own lists, not what others own.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub empty_tasks: Vec<String>,
    /// See [`empty_tasks`](Self::empty_tasks).
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub empty_lists: Vec<String>,
}

/// Whole days until something deleted at `at` (ISO) is deleted for good.
fn left(at: &str, cx: &Cx) -> u32 {
    let d = days_left(parse_date(at), TRASH_DAYS, cx.now);
    #[expect(
        clippy::cast_possible_truncation,
        clippy::cast_sign_loss,
        reason = "whole days, 0..=TRASH_DAYS"
    )]
    let d = if d.is_finite() { d as u32 } else { 0 };
    d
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
pub fn build(view: &ViewData, cx: &Cx, spaces: &[SpaceInfo], which: Which) -> Bin {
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
                Which::Trash => Some(left(
                    f.get("deletedAt").and_then(Value::as_str).unwrap_or(""),
                    cx,
                )),
            };
            BinList {
                id: id.clone(),
                name: stored("name").unwrap_or_default(),
                icon: ListIcon::of(stored("icon").as_deref(), truthy(f.get("inbox"))),
                color: stored("color"),
                tasks: u32::try_from(tasks).unwrap_or(u32::MAX),
                days_left,
                owned: which == Which::Trash && role_in(spaces, id) == SpaceRole::Owner,
                look_only: role_in(spaces, id) == SpaceRole::Viewer,
            }
        })
        .collect::<Vec<BinList>>();
    let tasks: Vec<BinTask> = match which {
        Which::Archive => Vec::new(),
        Which::Trash => view
            .trashed_tasks
            .iter()
            .filter_map(|id| view.tasks.get(id).map(|t| (id, t)))
            .map(|(id, t)| {
                let str_at = |key: &str| t.get(key).and_then(Value::as_str).unwrap_or("");
                let list_id = str_at("listId");
                let list = view
                    .lists
                    .iter()
                    .any(|l| l == list_id)
                    .then(|| view.all_lists.get(list_id))
                    .flatten()
                    .and_then(|l| l.fields.get("name").and_then(Value::as_str))
                    .filter(|n| !n.is_empty())
                    .map(str::to_owned);
                BinTask {
                    id: id.clone(),
                    title: str_at("title").to_owned(),
                    list,
                    days_left: left(str_at("deletedAt"), cx),
                    can_purge: role_in(spaces, list_id) != SpaceRole::Viewer,
                }
            })
            .collect(),
    };
    #[expect(
        clippy::cast_possible_truncation,
        clippy::cast_sign_loss,
        reason = "a whole number of days"
    )]
    let keep_days = (which == Which::Trash).then_some(TRASH_DAYS as u32);
    let purged = tasks.iter().filter(|t| t.can_purge);
    let owned = lists.iter().filter(|l| l.owned);
    Bin {
        empty_tasks: purged.map(|t| t.id.clone()).collect(),
        empty_lists: owned.map(|l| l.id.clone()).collect(),
        lists,
        tasks,
        keep_days,
    }
}

/// Whether task `t` (as it was or is now) can change bin `which`: one of its lists' tasks, or in
/// the Trash one in the trash.
pub(super) fn concerns(view: &ViewData, which: Which, t: &Obj) -> bool {
    let list = t.get("listId").and_then(Value::as_str);
    (which == Which::Trash && truthy(t.get("deletedAt")))
        || list.is_some_and(|list| ids(view, which).any(|id| id == list))
}
