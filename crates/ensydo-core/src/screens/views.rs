//! The views that collect tasks from every list: Anytime, Someday and a saved filter
//! (`apps/web` `model.svelte.ts` `smartTasks`, `viewDone`, `smartShown`, `smartGroups` and
//! `doneMode`; `packages/core` `tasks.ts` `anytimeTasks`, `somedayTasks`, `doneTasks`,
//! `filters.ts` `filterTasks`; `arrange.ts` `arrange`). Laid out as View options say, as a list.

use ensydo_kernel::filters::matches_filter;
use ensydo_kernel::js::truthy;
use ensydo_kernel::tasks::{Obj, in_someday, newest_done};
use ensydo_kernel::view::ViewData;
use serde::{Deserialize, Serialize};
use serde_json::Value;

use super::Cx;
use super::arrange::{Dir, GroupKey, Grouping, SORTINGS, Sorting, ViewConfig, arrange};
use super::list::{DoneMode, ListLook, ListOptions};
use super::row::{TaskRow, list_name, task_row};

/// Which view.
#[derive(Debug, Clone, PartialEq, Eq, PartialOrd, Ord, Hash, Serialize, Deserialize)]
#[serde(
    tag = "kind",
    rename_all = "camelCase",
    rename_all_fields = "camelCase"
)]
pub enum ViewKind {
    /// Anytime: open tasks not put off and not starting later.
    Anytime,
    /// Someday: the tasks put off.
    Someday,
    /// A saved filter.
    Filter {
        /// Its id.
        id: String,
    },
}

impl ViewKind {
    /// `defaultConfig(view)`: by list in the dragged order; a filter ungrouped by date.
    #[must_use]
    pub fn default_config(&self) -> ViewConfig {
        match self {
            Self::Anytime | Self::Someday => ViewConfig {
                group: Grouping::List,
                sort: Sorting::Manual,
                dir: Dir::Asc,
                done: None,
            },
            Self::Filter { .. } => ViewConfig {
                group: Grouping::None,
                sort: Sorting::Due,
                dir: Dir::Asc,
                done: None,
            },
        }
    }
}

/// `groupings(view)` for a view across lists.
pub const VIEW_GROUPINGS: [Grouping; 5] = [
    Grouping::None,
    Grouping::List,
    Grouping::Due,
    Grouping::Priority,
    Grouping::Tag,
];

/// A group of a view.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ViewGroup {
    /// Which (the shell words its heading; [`GroupKey::All`] has none).
    pub key: GroupKey,
    /// A list's group: the list's name.
    pub list_name: Option<String>,
    /// Its tasks (subtasks as rows of their own, as the web's views show them).
    pub rows: Vec<TaskRow>,
}

/// A view of tasks from every list.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ViewScreen {
    /// Which.
    pub view: ViewKind,
    /// A saved filter's name.
    pub name: Option<String>,
    /// View options as they apply (`groupings` without sections).
    pub options: ListOptions,
    /// The groups in order, pinned first.
    pub groups: Vec<ViewGroup>,
    /// The completed tasks it would show if they were open, newest first: the Completed
    /// section's when [`DoneMode::Section`]. Empty for a filter that picks by status itself (it
    /// has no Completed chip: `offersDone` false).
    pub done: Vec<TaskRow>,
    /// Whether the Completed chip is offered.
    pub offers_done: bool,
}

/// The view's model, `None` for a saved filter that isn't there.
///
/// `look` is this device's choice for the view (`ensydo:view-config` and `ensydo:view-done` by
/// its kind): unset, Anytime starts with its completed tasks hidden, in a section once shown.
#[must_use]
pub fn build(view: &ViewData, cx: &Cx, kind: &ViewKind, look: &ListLook) -> Option<ViewScreen> {
    let today = cx.today.as_str();
    let me = cx.me.as_deref();
    let (name, rules) = match kind {
        ViewKind::Filter { id } => {
            let f = view
                .filters
                .iter()
                .find(|f| f.get("id").and_then(Value::as_str) == Some(id.as_str()))?;
            let rules = f
                .get("rules")
                .and_then(Value::as_object)
                .cloned()
                .unwrap_or_default();
            let name = f.get("name").and_then(Value::as_str).map(str::to_owned);
            (name, Some(rules))
        }
        _ => (None, None),
    };
    let status = rules
        .as_ref()
        .and_then(|r| r.get("status"))
        .and_then(Value::as_str)
        .unwrap_or("open")
        .to_owned();
    let picks = |t: &Obj| -> bool {
        match kind {
            ViewKind::Anytime => {
                !truthy(t.get("someday"))
                    && t.get("start")
                        .and_then(Value::as_object)
                        .and_then(|s| s.get("date"))
                        .and_then(Value::as_str)
                        .is_none_or(|d| d <= today)
            }
            ViewKind::Someday => in_someday(t, today),
            ViewKind::Filter { .. } => rules
                .as_ref()
                .is_some_and(|r| matches_filter(t, r, today, me)),
        }
    };
    let tasks_of =
        |ids: &[String]| -> Vec<&Obj> { ids.iter().filter_map(|id| view.tasks.get(id)).collect() };
    let lists: Vec<_> = view
        .lists
        .iter()
        .filter_map(|id| view.all_lists.get(id))
        .collect();
    // `filterTasks`' `from`: a filter's status says which of a list's tasks it looks at (open:
    // the open ones; all: both; done, won't do: the closed ones).
    let from_open = status == "open" || status == "all";
    let from_done = matches!(kind, ViewKind::Filter { .. }) && status != "open";
    let mut shown: Vec<&Obj> = Vec::new();
    for l in &lists {
        if from_open {
            shown.extend(tasks_of(&l.open).into_iter().filter(|t| picks(t)));
        }
        if from_done {
            shown.extend(tasks_of(&l.done).into_iter().filter(|t| picks(t)));
        }
    }
    // `viewDone`: a filter by status has none; one of open tasks offers its rules' done ones.
    let done_rules = rules.as_ref().map(|r| {
        let mut r = r.clone();
        r.insert("status".into(), Value::String("all".into()));
        r
    });
    let offers_done = status == "open";
    let mut done: Vec<&Obj> = Vec::new();
    if offers_done {
        for l in &lists {
            done.extend(tasks_of(&l.done).into_iter().filter(|t| {
                match kind {
                    ViewKind::Anytime => true,
                    ViewKind::Someday => in_someday(t, today),
                    ViewKind::Filter { .. } => done_rules
                        .as_ref()
                        .is_some_and(|r| matches_filter(t, r, today, me)),
                }
            }));
        }
        done.sort_by(|a, b| newest_done(a, b));
    }
    let config = look.view.unwrap_or_else(|| kind.default_config());
    let show_done = look.show_done.unwrap_or(false);
    let done_mode = match (show_done, look.done_section.unwrap_or(true)) {
        (false, _) => DoneMode::Off,
        (true, true) => DoneMode::Section,
        (true, false) => DoneMode::Inline,
    };
    if done_mode == DoneMode::Inline {
        shown.extend(done.iter().copied());
    }
    let row = |t: &Obj| task_row(view, t, today, me);
    let groups = arrange(view, &shown, config, today)
        .into_iter()
        .map(|(key, tasks)| ViewGroup {
            list_name: match &key {
                GroupKey::List { id } => Some(list_name(view, id)),
                _ => None,
            },
            key,
            rows: tasks.into_iter().map(row).collect(),
        })
        .collect();
    Some(ViewScreen {
        view: kind.clone(),
        name,
        options: ListOptions {
            group: config.group,
            sort: config.sort,
            dir: config.dir,
            done_mode,
            groupings: VIEW_GROUPINGS.to_vec(),
            sortings: SORTINGS.to_vec(),
        },
        groups,
        done: done.into_iter().map(row).collect(),
        offers_done,
    })
}
