//! Quick edit (aflUdm3v): while a task is dragged, a target by the bottom bar that, held over,
//! opens into the common changes (`QuickEdit.svelte`, `workspace/quick-edit.ts`): When,
//! Priority, the task's list's sections (a list with sections) or the lists to move it to, and
//! Complete. Facts only: the shell words When's and Priority's options by their id, and names a
//! section or a list by its name. Let go on one, the shell sends the batch's `quick` with its id
//! ([`crate::features::batch::Event::Quick`]).

use ensydo_kernel::dates::add_days;
use ensydo_kernel::js::truthy;
use ensydo_kernel::tasks::when_obj;
use ensydo_kernel::view::ViewData;
use serde::{Deserialize, Serialize};
use serde_json::Value;

use super::Cx;
use super::list::sections_of;
use super::row::list_name;
use crate::features::when::next_weekday;

/// What a group of options sets.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum GroupKind {
    /// When (`when`): `today`, `tomorrow`, `week` (next Monday), `nodate`.
    When,
    /// Priority (`priority`): `p0` (none) to `p3` (high).
    Priority,
    /// Section (`section`): `s:` (no section), `s:<id>`.
    Section,
    /// Move to (`move_to`): `l:<id>`.
    Move,
}

/// One option: what [`crate::features::batch::Event::Quick`] takes.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct QuickOption {
    /// `today`, `p2`, `s:<id>`, `l:<id>`, …
    pub id: String,
    /// A section's or a list's name (`""`: untitled); none for When's and Priority's.
    pub name: Option<String>,
    /// The task has it already (`quickCurrent`): greyed, and a drop there does nothing.
    pub current: bool,
}

/// A group of options, in the web's order.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct QuickGroup {
    /// What it sets, which names it.
    pub kind: GroupKind,
    /// Its options.
    pub options: Vec<QuickOption>,
}

/// Quick edit of the dragged task (`quickGroups`); no groups for a task that isn't there.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct QuickEdit {
    /// When, Priority, then Section or Move to.
    pub groups: Vec<QuickGroup>,
}

/// The day a When option sets (`quickDate`): `None` for No date, `Some(None)` for none of When's.
#[must_use]
pub fn quick_date(id: &str, today: &str) -> Option<Option<String>> {
    match id {
        "today" => Some(Some(today.to_owned())),
        "tomorrow" => Some(Some(add_days(today, 1.0))),
        "week" => Some(Some(next_weekday(1, today))),
        "nodate" => Some(None),
        _ => None,
    }
}

/// Quick edit of task `id`.
#[must_use]
pub fn build(view: &ViewData, cx: &Cx, id: &str) -> QuickEdit {
    let Some(t) = view.tasks.get(id).filter(|t| !truthy(t.get("deletedAt"))) else {
        return QuickEdit::default();
    };
    let today = cx.today.as_str();
    let on =
        when_obj(t, today).and_then(|d| d.get("date").and_then(Value::as_str).map(str::to_owned));
    let when = ["today", "tomorrow", "week", "nodate"]
        .into_iter()
        .map(|o| QuickOption {
            id: o.to_owned(),
            name: None,
            // Next week is never the task's already (the web's: a drop there sets it anew).
            current: o != "week" && quick_date(o, today).is_some_and(|d| d == on),
        })
        .collect();
    let priority = t.get("priority").and_then(Value::as_u64).unwrap_or(0);
    // The web's PRIORITIES: high first.
    let priorities = (0..=3_u64)
        .rev()
        .map(|p| QuickOption {
            id: format!("p{p}"),
            name: None,
            current: p == priority,
        })
        .collect();
    let own = t.get("listId").and_then(Value::as_str).unwrap_or_default();
    let sections = view
        .all_lists
        .get(own)
        .map(|l| sections_of(&l.fields))
        .unwrap_or_default();
    let last = if sections.is_empty() {
        QuickGroup {
            kind: GroupKind::Move,
            options: view
                .lists
                .iter()
                .filter(|l| {
                    !view
                        .all_lists
                        .get(*l)
                        .is_some_and(|l| truthy(l.fields.get("forRoutine")))
                })
                .map(|l| QuickOption {
                    id: format!("l:{l}"),
                    name: Some(list_name(view, l)),
                    current: l == own,
                })
                .collect(),
        }
    } else {
        let section = t.get("section").and_then(Value::as_str).unwrap_or_default();
        let none = QuickOption {
            id: "s:".to_owned(),
            name: None,
            current: section.is_empty(),
        };
        QuickGroup {
            kind: GroupKind::Section,
            options: std::iter::once(none)
                .chain(sections.into_iter().map(|s| QuickOption {
                    current: s.id == section,
                    id: format!("s:{}", s.id),
                    name: Some(s.name),
                }))
                .collect(),
        }
    };
    QuickEdit {
        groups: vec![
            QuickGroup {
                kind: GroupKind::When,
                options: when,
            },
            QuickGroup {
                kind: GroupKind::Priority,
                options: priorities,
            },
            last,
        ],
    }
}

/// Whether task `t` (as it was or is now) changes Quick edit of task `id`: only that one does
/// (a list's change works every screen out again).
#[must_use]
pub fn concerns(id: &str, t: &ensydo_kernel::tasks::Obj) -> bool {
    t.get("id").and_then(Value::as_str) == Some(id)
}
