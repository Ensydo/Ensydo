//! A list as a board (`apps/web` `BoardView.svelte` and `BoardColumn.svelte`; `model.svelte.ts`
//! `boardGroup`, `groups`, `listGroups` with `unpinned` and `listDone`; `drag.svelte.ts`
//! `boardGroups` and `orderedBoardGroups`; `tasks.ts` `sectionGroups`; `arrange.ts`
//! `BOARD_GROUPINGS`): a column per section, or per group of a date, priority or tag, and the
//! completed tasks for the Completed column.
//!
//! What the shell keeps (the column width, the cards' look, the habits column, dragging, the
//! completed tasks not read yet) isn't here.

use std::collections::BTreeMap;

use ensydo_kernel::js::truthy;
use ensydo_kernel::tasks::{self, Obj, list_rows};
use ensydo_kernel::view::ViewData;
use serde::{Deserialize, Serialize};

use super::Cx;
use super::arrange::{
    BOARD_GROUPINGS, DoneColumn, GroupKey, Grouping, Sorting, ViewConfig, arrange_unpinned,
    sort_tasks,
};
use super::calendars::ScheduleDay;
use super::list::{DoneMode, ListLook, ListOptions, ListRow, Section, blocks, sections_of, text};
use super::row::{Row, Rows};

/// Which column.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(
    tag = "kind",
    rename_all = "camelCase",
    rename_all_fields = "camelCase"
)]
pub enum ColumnKey {
    /// The tasks without a section (or whose section is gone): named after the list while it has
    /// no sections, else "No section".
    NoSection,
    /// A section's tasks.
    Section {
        /// The section's id.
        id: String,
    },
    /// A group of a date, priority or tag (the shell words it as a list's group heading); on a
    /// smart view's board also Pinned, Overdue and a list's ([`super::smart_board`]).
    Group {
        /// Which.
        group: GroupKey,
    },
    /// Today's This Evening, on its board ([`super::smart_board`]).
    Evening,
}

/// A board's column.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct BoardColumn {
    /// Which.
    pub key: ColumnKey,
    /// Its cards: the top-level ones (depth 0), each followed by its subtasks' rows.
    pub rows: Vec<ListRow>,
    /// How many cards (the column's count).
    pub count: u32,
    /// A list's group's name, on a smart view's board ([`super::smart_board`]).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub list_name: Option<String>,
    /// A card of another column can be let go in it (a smart view's board: every column but
    /// Pinned and Overdue, [`crate::features::batch::Event::DropColumn`]). A list's board says
    /// it by its columns' keys.
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    pub drops: bool,
    /// Its day's calendar events, above its cards, on a smart view's board by date
    /// ([`super::smart_board::set_events`]). They aren't cards: `count` leaves them out.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub events: Option<ScheduleDay>,
}

/// A list's board.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct BoardScreen {
    /// The list's id.
    pub id: String,
    /// Its name (the Inbox's in the app's language).
    pub name: String,
    /// View options as they apply: a grouping the board doesn't offer is by section; `doneMode`
    /// is `section` while the Completed chip is on (the Completed column open), else `off`.
    pub options: ListOptions,
    /// Its sections, in order.
    pub sections: Vec<Section>,
    /// The columns in order. By section: "No section" (only while it has cards or the list has
    /// no sections), then every section, empty ones too; pinned cards stay in their column. By
    /// a date, priority or tag: the groups with cards, without a pinned one.
    pub columns: Vec<BoardColumn>,
    /// The completed tasks, newest first, without done subtasks of open tasks (`listDone`): the
    /// Completed column's, its count their number.
    pub done: Vec<Row>,
    /// The board shows a Completed column: `view.done` isn't `hidden`, or the Completed chip is
    /// on. The shell shows it only when it has tasks (or ones not read yet), and on a phone only
    /// while the chip is on.
    pub done_column: bool,
    /// The list's routines: the board's first column, before the tasks' (`ListHabits.svelte`
    /// `column`, 3CA8rO8T), shown only when there are any; none while the filter's Types hides
    /// them.
    pub routines: Vec<super::routines::RoutineRow>,
}

/// List `id`'s routines as its board's first column (`ListHabits.svelte` `column`): none while
/// `look`'s filter Types hides them.
pub(super) fn routines_column(
    view: &ViewData,
    cx: &Cx,
    id: &str,
    look: &ListLook,
) -> Vec<super::routines::RoutineRow> {
    let hides = look
        .filter
        .as_ref()
        .is_some_and(|f| f.hidden_kinds.contains("habit"));
    if hides {
        Vec::new()
    } else {
        super::routines::list_routines(view, cx, id)
    }
}

/// The board of list `id` as `look` shows it, `None` when there's no such list.
///
/// The open tasks (with the completed subtasks of open parents while the Completed chip is on)
/// are laid out by `listRows`. By section, each column's cards are in the dragged order, or
/// sorted as the options say (`BoardColumn`'s `sortTasks`); otherwise the top-level tasks are
/// arranged into groups (`arrange` with `unpinned`), each card with its subtasks under it.
/// Completed tasks never go among the open ones: they're the Completed column's.
#[must_use]
pub fn build(view: &ViewData, cx: &Cx, id: &str, look: &ListLook) -> Option<BoardScreen> {
    build_with(
        &Rows::fresh(view, &cx.today, cx.me.as_deref()),
        view,
        cx,
        id,
        look,
    )
}

/// [`build`], with the rows from `rows`.
pub(super) fn build_with(
    rows: &Rows<'_>,
    view: &ViewData,
    cx: &Cx,
    id: &str,
    look: &ListLook,
) -> Option<BoardScreen> {
    let list = view.all_lists.get(id)?;
    let f = &list.fields;
    let record = ViewConfig::of_record(f.get("view"));
    let config = look
        .view
        .or(record)
        .or(look.default_view)
        .unwrap_or(ViewConfig::LIST);
    let group = if BOARD_GROUPINGS.contains(&config.group) {
        config.group
    } else {
        Grouping::Section
    };
    let show_done = look.show_done.unwrap_or(false);
    let sections = sections_of(f);
    let open: Vec<&Obj> = list.open.iter().filter_map(|t| view.tasks.get(t)).collect();
    let done: Vec<&Obj> = list.done.iter().filter_map(|t| view.tasks.get(t)).collect();
    let parent_done = |t: &Obj| {
        text(t, "parent")
            .and_then(|p| view.tasks.get(&p))
            .is_some_and(|p| truthy(p.get("completedAt")))
    };
    let list_done: Vec<&Obj> = done
        .iter()
        .copied()
        .filter(|t| text(t, "parent").is_none() || parent_done(t))
        .collect();
    let mut laid: Vec<&Obj> = open.clone();
    if show_done {
        laid.extend(
            done.iter()
                .copied()
                .filter(|t| text(t, "parent").is_some() && !parent_done(t)),
        );
    }
    // By section in the dragged order, + dragged into a column adds beside its cards, as in the
    // list ([`super::list`]); a pinned one too, which keeps its place among them here.
    let plus_order = group == Grouping::Section && config.sort == Sorting::Manual;
    // A board's cards don't name their section (`BoardView.svelte`).
    let row = |t: &Obj| rows.row_bare(t);
    let to_row = |r: tasks::ListRow| -> Option<ListRow> {
        let task = row(laid.get(r.task)?);
        Some(ListRow {
            plus: plus_order && (r.depth == 0 || r.apart.is_some()) && !task.done,
            section: r.section,
            pinned: r.pinned,
            depth: r.depth,
            apart: r.apart,
            task,
            // Not yet on a board's cards: there's no native board.
            description: None,
            fold: None,
        })
    };
    let by_id = |id: &str| -> Option<&Obj> { view.tasks.get(id) };
    let column = |key: ColumnKey, cards: Vec<Vec<ListRow>>| BoardColumn {
        key,
        count: u32::try_from(cards.len()).unwrap_or(u32::MAX),
        rows: cards.into_iter().flatten().collect(),
        list_name: None,
        drops: false,
        events: None,
    };

    let columns = if group == Grouping::Section {
        let section_ids: Vec<&str> = sections.iter().map(|s| s.id.as_str()).collect();
        let mut parts: Vec<(Option<String>, Vec<Vec<ListRow>>)> = std::iter::once(None)
            .chain(sections.iter().map(|s| Some(s.id.clone())))
            .map(|s| (s, Vec::new()))
            .collect();
        let laid_rows: Vec<ListRow> = list_rows(&section_ids, &laid)
            .into_iter()
            .filter_map(to_row)
            .collect();
        for mut b in blocks(laid_rows) {
            let Some(top) = b.first() else { continue };
            // `sectionGroups`: a subtask is a card only apart from its open parent; one whose
            // parent isn't open (completed, or elsewhere) is on no board.
            if top.apart.is_none()
                && by_id(&top.task.id).is_some_and(|t| text(t, "parent").is_some())
            {
                continue;
            }
            // A board has no pinned part: a pinned card stays in its section's column.
            let pinned = top.pinned;
            let section = if pinned {
                by_id(&top.task.id)
                    .and_then(|t| text(t, "section"))
                    .filter(|s| section_ids.contains(&s.as_str()))
            } else {
                top.section.clone()
            };
            if pinned {
                for r in &mut b {
                    r.section.clone_from(&section);
                }
            }
            if let Some(p) = parts.iter_mut().find(|p| p.0 == section) {
                p.1.push(b);
            }
        }
        // `sectionGroups` keeps the list's order; sorted, each column is sorted on its own.
        let at_open: BTreeMap<&str, usize> = open
            .iter()
            .enumerate()
            .filter_map(|(i, t)| Some((t.get("id")?.as_str()?, i)))
            .collect();
        let has_sections = !sections.is_empty();
        parts
            .into_iter()
            .enumerate()
            .filter(|(i, p)| *i > 0 || !has_sections || !p.1.is_empty())
            .map(|(_, (section, mut cards))| {
                let at: BTreeMap<&str, usize> = if config.sort == Sorting::Manual {
                    at_open.clone()
                } else {
                    let mut tops: Vec<&Obj> = cards
                        .iter()
                        .filter_map(|b| b.first().and_then(|r| by_id(&r.task.id)))
                        .collect();
                    sort_tasks(view, &mut tops, config.sort, config.dir, &cx.today);
                    tops.iter()
                        .enumerate()
                        .filter_map(|(i, t)| Some((t.get("id")?.as_str()?, i)))
                        .collect()
                };
                cards.sort_by_cached_key(|b| {
                    b.first()
                        .and_then(|r| at.get(r.task.id.as_str()).copied())
                        .unwrap_or(usize::MAX)
                });
                let key = match section {
                    Some(id) => ColumnKey::Section { id },
                    None => ColumnKey::NoSection,
                };
                column(key, cards)
            })
            .collect()
    } else {
        // Laid out without sections: a subtask stays under its parent whatever its section.
        let mut under: BTreeMap<String, Vec<ListRow>> = blocks(
            list_rows(&[], &laid)
                .into_iter()
                .filter_map(to_row)
                .collect(),
        )
        .into_iter()
        .filter_map(|b| Some((b.first()?.task.id.clone(), b)))
        .collect();
        let tops: Vec<&Obj> = open
            .iter()
            .copied()
            .filter(|t| text(t, "parent").is_none())
            .collect();
        let config = ViewConfig { group, ..config };
        arrange_unpinned(view, tops, config, &cx.today)
            .into_iter()
            .map(|(key, tasks)| {
                let cards = tasks
                    .into_iter()
                    .map(|t| {
                        let id = text(t, "id").unwrap_or_default();
                        let mut b = match under.remove(&id) {
                            Some(b) => b,
                            None => vec![ListRow {
                                section: None,
                                pinned: truthy(t.get("pinnedAt")),
                                depth: 0,
                                apart: None,
                                task: row(t),
                                plus: false,
                                description: None,
                                fold: None,
                            }],
                        };
                        for r in &mut b {
                            r.section = None;
                            r.apart = None;
                        }
                        b
                    })
                    .collect();
                column(ColumnKey::Group { group: key }, cards)
            })
            .collect()
    };
    Some(BoardScreen {
        routines: routines_column(view, cx, id, look),
        id: id.to_owned(),
        name: text(f, "name").unwrap_or_default(),
        options: ListOptions {
            group,
            ..ListOptions::of_list(
                config,
                look,
                record,
                if show_done {
                    DoneMode::Section
                } else {
                    DoneMode::Off
                },
                BOARD_GROUPINGS.to_vec(),
                true,
            )
        },
        sections,
        columns,
        done: list_done.into_iter().map(row).collect(),
        done_column: config.done != Some(DoneColumn::Hidden) || show_done,
    })
}
