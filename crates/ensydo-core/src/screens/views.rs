//! The views that collect tasks from every list: Anytime, Someday, Assigned and a saved filter
//! (`apps/web` `model.svelte.ts` `smartTasks`, `viewDone`, `smartShown`, `smartGroups` and
//! `doneMode`; the TS core's `tasks.ts` `anytimeTasks`, `somedayTasks`, `doneTasks`,
//! `filters.ts` `filterTasks`; `arrange.ts` `arrange`). Laid out as View options say, as a list.

use ensydo_kernel::filters::matches_filter;
use ensydo_kernel::js::truthy;
use ensydo_kernel::tasks::{Obj, assigned_to, in_someday, newest_done, tagged_within};
use std::collections::BTreeSet;

use ensydo_kernel::view::{ListOut, ViewData};
use serde::{Deserialize, Serialize};
use serde_json::Value;

use super::Cx;
use super::arrange::{Dir, GroupKey, Grouping, SORTINGS, Sorting, ViewConfig, arrange};
use super::list::{DoneMode, ListLook, ListOptions};
use super::list_chips::Chips;
use super::list_filter::{ListFilters, count_of, shown_done, view_filters};
use super::row::{Row, Rows, list_name};
use super::settings::TagColor;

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
    /// Assigned: the open tasks assigned to me (`assignedTasks`). The web also asks whether I'm
    /// a member of the task's list (`isMember`): that only leaves out an assignee left on a task
    /// moved out of a shared list before moves dropped them (tgNZbCa8), which the core doesn't
    /// know lists' members to tell; Browse's Assigned count doesn't either.
    Assigned,
    /// A saved filter.
    Filter {
        /// Its id.
        id: String,
    },
    /// A tag's view (the web's `tag:<name>`): the open tasks with the tag or one inside it
    /// ("work" includes "work/meeting"), by due date.
    Tag {
        /// The tag as opened (matched in any spelling).
        tag: String,
    },
}

impl ViewKind {
    /// The tag, of a tag's view.
    #[must_use]
    pub fn tag(&self) -> Option<&str> {
        match self {
            Self::Tag { tag } => Some(tag),
            _ => None,
        }
    }

    /// `defaultConfig(view)`: by list in the dragged order; Assigned by list and date; a filter
    /// ungrouped by date.
    #[must_use]
    pub fn default_config(&self) -> ViewConfig {
        match self {
            Self::Anytime | Self::Someday => ViewConfig {
                group: Grouping::List,
                sort: Sorting::Manual,
                dir: Dir::Asc,
                done: None,
                lines: None,
                notes: None,
                cards: None,
                card: None,
                overdue: None,
                picked: None,
            },
            Self::Assigned => ViewConfig {
                group: Grouping::List,
                sort: Sorting::Due,
                dir: Dir::Asc,
                done: None,
                lines: None,
                notes: None,
                cards: None,
                card: None,
                overdue: None,
                picked: None,
            },
            Self::Filter { .. } | Self::Tag { .. } => ViewConfig {
                group: Grouping::None,
                sort: Sorting::Due,
                dir: Dir::Asc,
                done: None,
                lines: None,
                notes: None,
                cards: None,
                card: None,
                overdue: None,
                picked: None,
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
    pub rows: Vec<Row>,
}

/// A view of tasks from every list.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ViewScreen {
    /// Which.
    pub view: ViewKind,
    /// A saved filter's name.
    pub name: Option<String>,
    /// A saved filter's description as stored (markdown; `ListDescription.svelte`'s
    /// `filter.description ?? ''`), none when it has none or it's empty, as a list's
    /// ([`super::list::ListScreen::description`]). Anytime, Someday and a tag have none.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub description: Option<String>,
    /// View options as they apply (`groupings` without sections).
    pub options: ListOptions,
    /// The groups in order, pinned first.
    pub groups: Vec<ViewGroup>,
    /// The completed tasks it would show if they were open, newest first: the Completed
    /// section's when [`DoneMode::Section`]. Empty for a filter that picks by status itself (it
    /// has no Completed chip: `offersDone` false).
    pub done: Vec<Row>,
    /// Whether the Completed chip is offered.
    pub offers_done: bool,
    /// A tag's view: the tag's colour, its heading's icon in it (the web's PageHeader
    /// `tag-colour`); filled in by the screens' state from the settings record.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub tag_color: Option<TagColor>,
    /// What the filter bar offers (Assigned to and Tags), of the tasks before the filter.
    #[serde(default)]
    pub filters: ListFilters,
    /// How many completed tasks there are before the filter: the Completed chip's count.
    #[serde(default)]
    pub done_count: u32,
    /// The tasks counted for `filters`, to patch them.
    #[serde(skip)]
    pub(super) chips: Chips,
}

/// Whether task `t` (as it was or is now) can be part of the view, among its tasks or its
/// completed ones: a change to tasks that can't, before and after, leaves it as it was. A saved
/// filter that isn't there concerns none (its own change is a filters change).
pub(super) fn concerns(view: &ViewData, cx: &Cx, kind: &ViewKind, t: &Obj) -> bool {
    let today = cx.today.as_str();
    match kind {
        ViewKind::Anytime => {
            truthy(t.get("completedAt"))
                || (!truthy(t.get("someday"))
                    && t.get("start")
                        .and_then(Value::as_object)
                        .and_then(|s| s.get("date"))
                        .and_then(Value::as_str)
                        .is_none_or(|d| d <= today))
        }
        ViewKind::Someday => in_someday(t, today),
        ViewKind::Assigned => cx.me.as_deref().is_some_and(|me| assigned_to(t, me)),
        ViewKind::Tag { tag } => tagged_within(t, tag),
        ViewKind::Filter { .. } => {
            // (No rules is no rules: every open task, as `rules_of` reads it.)
            let Some((_, Some(rules))) = rules_of(view, kind) else {
                return false;
            };
            let rules = &rules;
            let me = cx.me.as_deref();
            let mut all = rules.clone();
            all.insert("status".into(), Value::String("all".into()));
            matches_filter(t, rules, today, me) || matches_filter(t, &all, today, me)
        }
    }
}

/// A saved filter's record; `None` for another view, or one that isn't there.
fn filter_of<'a>(view: &'a ViewData, kind: &ViewKind) -> Option<&'a Obj> {
    let ViewKind::Filter { id } = kind else {
        return None;
    };
    view.filters
        .iter()
        .find(|f| f.get("id").and_then(Value::as_str) == Some(id.as_str()))
}

/// A saved filter's description, none when it has none or it's empty.
fn description_of(view: &ViewData, kind: &ViewKind) -> Option<String> {
    filter_of(view, kind)?
        .get("description")
        .and_then(Value::as_str)
        .filter(|d| !d.is_empty())
        .map(str::to_owned)
}

/// A saved filter's name and rules; `None` when it isn't there. Anytime, Someday and a tag have none.
fn rules_of(view: &ViewData, kind: &ViewKind) -> Option<(Option<String>, Option<Obj>)> {
    match kind {
        ViewKind::Filter { .. } => {
            let f = filter_of(view, kind)?;
            let rules = f
                .get("rules")
                .and_then(Value::as_object)
                .cloned()
                .unwrap_or_default();
            let name = f.get("name").and_then(Value::as_str).map(str::to_owned);
            Some((name, Some(rules)))
        }
        _ => Some((None, None)),
    }
}

/// A filter's status (`open` unless its rules say).
fn status_of(rules: Option<&Obj>) -> String {
    rules
        .and_then(|r| r.get("status"))
        .and_then(Value::as_str)
        .unwrap_or("open")
        .to_owned()
}

/// What a view (or Upcoming) takes from one list, in the list's order: the tasks it shows and
/// the completed ones it offers (`viewDone`). Each depends only on the task, the day and the
/// user, so a change to tasks the view doesn't concern ([`concerns`]) leaves it as it was.
#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub(super) struct ViewPicks {
    /// The tasks it shows.
    pub(super) shown: Vec<String>,
    /// The completed ones.
    pub(super) done: Vec<String>,
}

/// How a view picks a list's tasks, one task at a time (`smartTasks`, `viewDone`).
struct Pick<'a> {
    kind: &'a ViewKind,
    rules: Option<Obj>,
    /// An open tasks filter's rules for its completed ones.
    done_rules: Option<Obj>,
    /// `filterTasks`' `from`: a filter's status says which of a list's tasks it looks at (open:
    /// the open ones; all: both; done, won't do: the closed ones).
    from_open: bool,
    from_done: bool,
    /// `viewDone`: a filter by status has none; one of open tasks offers its rules' done ones.
    offers_done: bool,
    today: &'a str,
    me: Option<&'a str>,
}

impl<'a> Pick<'a> {
    /// `None` for a saved filter that isn't there.
    fn new(view: &ViewData, cx: &'a Cx, kind: &'a ViewKind) -> Option<Self> {
        let (_, rules) = rules_of(view, kind)?;
        let status = status_of(rules.as_ref());
        let done_rules = rules.as_ref().map(|r| {
            let mut r = r.clone();
            r.insert("status".into(), Value::String("all".into()));
            r
        });
        Some(Self {
            kind,
            rules,
            done_rules,
            from_open: status == "open" || status == "all",
            from_done: matches!(kind, ViewKind::Filter { .. }) && status != "open",
            offers_done: status == "open",
            today: cx.today.as_str(),
            me: cx.me.as_deref(),
        })
    }

    /// Whether it shows task `t` (of the tasks it looks at).
    fn shows(&self, t: &Obj) -> bool {
        match self.kind {
            ViewKind::Anytime => {
                !truthy(t.get("someday"))
                    && t.get("start")
                        .and_then(Value::as_object)
                        .and_then(|s| s.get("date"))
                        .and_then(Value::as_str)
                        .is_none_or(|d| d <= self.today)
            }
            ViewKind::Someday => in_someday(t, self.today),
            ViewKind::Assigned => self.me.is_some_and(|me| assigned_to(t, me)),
            ViewKind::Tag { tag } => tagged_within(t, tag),
            ViewKind::Filter { .. } => self
                .rules
                .as_ref()
                .is_some_and(|r| matches_filter(t, r, self.today, self.me)),
        }
    }

    /// Whether completed task `t` is among its completed ones.
    fn done(&self, t: &Obj) -> bool {
        self.offers_done
            && match self.kind {
                ViewKind::Anytime => true,
                ViewKind::Someday => in_someday(t, self.today),
                ViewKind::Assigned => self.me.is_some_and(|me| assigned_to(t, me)),
                ViewKind::Tag { tag } => tagged_within(t, tag),
                ViewKind::Filter { .. } => self
                    .done_rules
                    .as_ref()
                    .is_some_and(|r| matches_filter(t, r, self.today, self.me)),
            }
    }

    /// Where the tasks it shows come from, in order.
    fn sources<'l>(&self, l: &'l ListOut) -> impl Iterator<Item = &'l String> {
        let open = if self.from_open {
            l.open.as_slice()
        } else {
            &[]
        };
        let done = if self.from_done {
            l.done.as_slice()
        } else {
            &[]
        };
        open.iter().chain(done)
    }
}

/// [`ViewPicks`] of list `list` (none for a saved filter that isn't there).
pub(super) fn picks_of(view: &ViewData, cx: &Cx, kind: &ViewKind, list: &str) -> ViewPicks {
    let (Some(pick), Some(l)) = (Pick::new(view, cx, kind), view.all_lists.get(list)) else {
        return ViewPicks::default();
    };
    let task = |id: &String| view.tasks.get(id);
    ViewPicks {
        shown: pick
            .sources(l)
            .filter(|id| task(id).is_some_and(|t| pick.shows(t)))
            .cloned()
            .collect(),
        done: if pick.offers_done {
            l.done
                .iter()
                .filter(|id| task(id).is_some_and(|t| pick.done(t)))
                .cloned()
                .collect()
        } else {
            Vec::new()
        },
    }
}

/// `picks` ([`picks_of`] list `list` before the change) brought up to the view after a change
/// to the tasks `ids` alone: each picked or not again and put where [`picks_of`] puts it, the
/// others kept. Costs the list's ids once, not a test of each task. `None` when the list or the
/// saved filter isn't there: pick it again.
pub(super) fn patch_picks(
    view: &ViewData,
    cx: &Cx,
    kind: &ViewKind,
    list: &str,
    picks: &mut ViewPicks,
    ids: &BTreeSet<&str>,
) -> Option<()> {
    let pick = Pick::new(view, cx, kind)?;
    let l = view.all_lists.get(list)?;
    picks.shown.retain(|id| !ids.contains(id.as_str()));
    picks.done.retain(|id| !ids.contains(id.as_str()));
    for id in ids {
        let Some(t) = view.tasks.get(*id) else {
            continue;
        };
        if pick.shows(t) {
            put_in_order(&mut picks.shown, pick.sources(l), id);
        }
        if pick.offers_done && pick.done(t) {
            put_in_order(&mut picks.done, l.done.iter(), id);
        }
    }
    Some(())
}

/// Puts `id` into `picked` (some of `from`, in its order) where it is in `from`; not at all when
/// `from` doesn't have it.
fn put_in_order<'l>(picked: &mut Vec<String>, from: impl Iterator<Item = &'l String>, id: &str) {
    let mut at = 0;
    for f in from {
        if f == id {
            picked.insert(at, id.to_owned());
            return;
        }
        if picked.get(at) == Some(f) {
            at += 1;
        }
    }
}

/// The view's model, `None` for a saved filter that isn't there.
///
/// `look` is this device's choice for the view (`ensydo:view-config` and `ensydo:view-done` by
/// its kind): unset, Anytime starts with its completed tasks hidden, in a section once shown.
#[must_use]
pub fn build(view: &ViewData, cx: &Cx, kind: &ViewKind, look: &ListLook) -> Option<ViewScreen> {
    let picks: Vec<ViewPicks> = view
        .lists
        .iter()
        .map(|l| picks_of(view, cx, kind, l))
        .collect();
    let rows = Rows::fresh(view, &cx.today, cx.me.as_deref());
    build_from(
        &rows,
        view,
        cx,
        kind,
        look,
        &picks.iter().collect::<Vec<_>>(),
    )
}

/// [`build`] of what [`picks_of`] picked from every shown list, in the lists' order, with the
/// rows from `rows`.
pub(super) fn build_from(
    rows: &Rows<'_>,
    view: &ViewData,
    cx: &Cx,
    kind: &ViewKind,
    look: &ListLook,
    picks: &[&ViewPicks],
) -> Option<ViewScreen> {
    let today = cx.today.as_str();
    let (name, rules) = rules_of(view, kind)?;
    let offers_done = status_of(rules.as_ref()) == "open";
    let tasks_of = |ids: &[String]| {
        ids.iter()
            .filter_map(|id| view.tasks.get(id))
            .collect::<Vec<&Obj>>()
    };
    let mut shown: Vec<&Obj> = picks.iter().flat_map(|p| tasks_of(&p.shown)).collect();
    let mut done: Vec<&Obj> = picks.iter().flat_map(|p| tasks_of(&p.done)).collect();
    done.sort_by(|a, b| newest_done(a, b));
    let config = look.view.map_or_else(
        || kind.default_config(),
        |v| v.over(kind.default_config(), None),
    );
    let show_done = look.show_done.unwrap_or(false);
    let done_mode = match (show_done, look.done_section.unwrap_or(true)) {
        (false, _) => DoneMode::Off,
        (true, true) => DoneMode::Section,
        (true, false) => DoneMode::Inline,
    };
    let chips = Chips::of_view(&shown, shown_done(done_mode, &done));
    let filters = view_filters(view, cx, look.filter.as_ref(), &chips, kind.tag());
    let done_count = count_of(&done);
    super::list_filter::narrow(view, cx, look.filter.as_ref(), &mut shown, &mut done);
    if done_mode == DoneMode::Inline {
        shown.extend(done.iter().copied());
    }
    let row = |t: &Obj| rows.row(t);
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
        description: description_of(view, kind),
        options: ListOptions::of(
            config,
            done_mode,
            VIEW_GROUPINGS.to_vec(),
            SORTINGS.to_vec(),
        ),
        groups,
        done: done.into_iter().map(row).collect(),
        offers_done,
        tag_color: None,
        filters,
        done_count,
        chips,
    })
}
