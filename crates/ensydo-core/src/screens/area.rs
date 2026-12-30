//! An area's page (`apps/web` `MainPane.svelte` with an area shown, `SublistSections.svelte`;
//! `model.svelte.ts` `sublists`, from `areas.svelte.ts` `sidebarAreas`): a part per list of the
//! area, in the sidebar's order, each with its open top-level tasks in their order and their open
//! subtasks under them. No view options apply, nothing is pinned apart; a part's heading opens its
//! list. With the Completed chip on (the area's look, `model.doneSubtasksShown`), each open task's
//! completed subtasks show under it, and the area's own completed tasks (`listDone`) in a
//! Completed section at the end.
//!
//! Unlike the web, the area's own open tasks (tasks filed in the area itself, not in one of its
//! lists) aren't on the page: so the completed subtasks of those count for the chip
//! (`doneSubtasks` over the area and its lists) but have no parent to show under, and with the
//! chip inline (`doneSection` off) the area's own completed tasks still come in the Completed
//! section, where the web shows them among the area's own groups.
//!
//! Laid out as a board (`AreaBoardView.svelte`, owXoeCwF): [`build_board`], the area's own
//! routines first, then a column per list with that list's sections inside.

use std::collections::BTreeSet;

use ensydo_kernel::areas::{AreaList, area_groups};
use ensydo_kernel::js::truthy;
use ensydo_kernel::tasks::{self, Obj, list_rows};
use ensydo_kernel::view::ViewData;
use ensydo_types::protocol::{SpaceInfo, SpaceRole};
use serde::{Deserialize, Serialize};

use super::Cx;
use super::arrange::{Grouping, ViewConfig};
use super::board::{self, BoardColumn, ColumnKey};
use super::browse::{ListIcon, listed_lists};
use super::list::{
    DoneMode, Layout, ListLook, ListOptions, ListPart, ListRow, ListScreen, PartHead, Section,
    describe, routines_in, text,
};
use super::list_filter::filters_of;
use super::routine_move::{role_in, shared_in};
use super::row::Rows;

/// An area's page.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AreaScreen {
    /// The area's id.
    pub id: String,
    /// Its name.
    pub name: String,
    /// Its icon.
    pub icon: ListIcon,
    /// Its colour as stored, `None` for none.
    pub color: Option<String>,
    /// Its lists, in the sidebar's order.
    pub lists: Vec<AreaPart>,
    /// Its layout on this device: the look's, else the record's (View options' List or Board).
    /// A board's columns are the [`build_board`] screen's.
    #[serde(default)]
    pub layout: Layout,
    /// View options as they apply to its board: no grouping (the columns are the lists) and no
    /// Completed column; its sorting sorts each column's sections.
    pub options: ListOptions,
    /// The Completed chip, as the area's look says (off, inline or section).
    pub done_mode: DoneMode,
    /// What the chip counts: the completed subtasks of open tasks in the area and its lists, and
    /// the area's own completed tasks (`listDone`, `doneSubtasks`); the chip shows while it's on
    /// or this isn't 0.
    pub done_total: u32,
    /// The area's own completed tasks (in the list's order of completed ones) while the chip is
    /// on: the Completed section.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub done: Vec<ListRow>,
}

/// An area as a board (`AreaBoardView.svelte`): a column per list.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AreaBoardScreen {
    /// The area's id.
    pub id: String,
    /// Its name.
    pub name: String,
    /// View options as they apply ([`AreaScreen::options`]).
    pub options: ListOptions,
    /// A column per list, in the sidebar's order.
    pub columns: Vec<AreaColumn>,
    /// The area's own routines: the board's first column, before the lists' (`ListHabits.svelte`
    /// `column` with the area, 3CA8rO8T), shown only when there are any; none while the filter's
    /// Types hides them.
    #[serde(default)]
    pub routines: Vec<super::routines::RoutineRow>,
    /// The day it was built for (`YYYY-MM-DD`): the day its routines' checks check in.
    #[serde(default)]
    pub today: String,
    /// When that day ends (ms): the shell sends a [`super::Event::Tick`] then, so its routines
    /// check in on the new day and show as they are on it.
    #[serde(default)]
    pub next_day_at: Option<i64>,
}

/// A list's column on an area's board.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AreaColumn {
    /// The list's id (its heading opens it).
    pub id: String,
    /// Its name.
    pub name: String,
    /// Its icon.
    pub icon: ListIcon,
    /// Its colour as stored, `None` for none.
    pub color: Option<String>,
    /// Its open top-level tasks (the heading's count).
    pub open: u32,
    /// Its sections, in order (a part's heading shows while it has any).
    pub sections: Vec<Section>,
    /// Its parts, as its own board's columns by section (`sectionGroups`): the tasks without a
    /// section while there are any, then every section, empty ones too; each card with its open
    /// subtasks under it, sorted by the area's sorting. At most [`COLUMN_CARDS`] cards in all:
    /// the first in order, the part that reaches it cut there and the parts after it left out
    /// (each part's `count` stays its whole number).
    pub columns: Vec<BoardColumn>,
    /// The cards left out past [`COLUMN_CARDS`] (the shell's "more", which opens the list); 0
    /// when the column holds them all.
    #[serde(default)]
    pub more: u32,
}

/// The most cards an area board's column carries (the rest open with its list): about the
/// shell's first window of a long screen (a phone's screens of rows, and some), so a board of
/// big lists costs per change what its columns show, not every task of the area.
pub const COLUMN_CARDS: usize = 60;

/// A list of an area, on its page.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AreaPart {
    /// The list's id (its heading opens it).
    pub id: String,
    /// Its name.
    pub name: String,
    /// Its icon.
    pub icon: ListIcon,
    /// Its colour as stored, `None` for none.
    pub color: Option<String>,
    /// Its open top-level tasks.
    pub open: u32,
    /// Those tasks in the list's order, each followed by its open subtasks (`depth` > 0), and
    /// its completed ones while the Completed chip is on.
    pub rows: Vec<ListRow>,
}

/// Whether list `id` is an area (a live one, archived or not): its page, empty when archived.
pub(super) fn is_area(view: &ViewData, id: &str) -> bool {
    view.all_lists.get(id).is_some_and(|l| {
        l.fields.get("kind").and_then(serde_json::Value::as_str) == Some("area")
            && !truthy(l.fields.get("deletedAt"))
    })
}

/// Area `id`'s lists among `all` (the sidebar's: [`listed`]), in its order: as the web's `sidebarAreas`
/// groups them, a list shared with the user alone and not filed is Shared with you's, and one
/// with no area goes to the first area not shared with others (`spaces`: the stored roles).
/// `None` when it isn't an area.
fn members<'a>(
    view: &ViewData,
    all: &'a [AreaList],
    spaces: &[SpaceInfo],
    id: &str,
) -> Option<Vec<&'a AreaList>> {
    if !is_area(view, id) {
        return None;
    }
    let groups = area_groups(
        all,
        &mut |l| role_in(spaces, l) == SpaceRole::Owner,
        &mut |l| shared_in(spaces, l),
    );
    let Some(group) = groups.into_iter().find(|g| {
        g.area
            .and_then(|i| all.get(i))
            .is_some_and(|a| a.id == id && a.is_area)
    }) else {
        // An archived area isn't in the sidebar: its page is there, without lists.
        return Some(Vec::new());
    };
    Some(
        group
            .lists
            .into_iter()
            .filter_map(|(i, _)| all.get(i))
            .filter(|l| !l.inbox && !l.archived)
            .collect(),
    )
}

/// The lists as the sidebar has them (the web's `listedList`): not one made for a routine, nor
/// one the user only watches (a viewer: a routine shared with them, on the Routines page).
fn listed(view: &ViewData, spaces: &[SpaceInfo]) -> Vec<AreaList> {
    let mut all = listed_lists(view);
    all.retain(|l| role_in(spaces, &l.id) != SpaceRole::Viewer);
    all
}

/// The ids of area `id`'s lists; `None` when it isn't an area.
pub(super) fn lists_of(view: &ViewData, spaces: &[SpaceInfo], id: &str) -> Option<Vec<String>> {
    let all = listed(view, spaces);
    Some(
        members(view, &all, spaces, id)?
            .into_iter()
            .map(|l| l.id.clone())
            .collect(),
    )
}

/// Area `id`'s page, as `look` shows it; `None` when it isn't an area (or is gone). `spaces`: the
/// stored roles.
#[must_use]
pub fn build(
    view: &ViewData,
    cx: &Cx,
    spaces: &[SpaceInfo],
    id: &str,
    look: &ListLook,
) -> Option<AreaScreen> {
    build_with(
        &Rows::fresh(view, &cx.today, cx.me.as_deref()),
        view,
        spaces,
        id,
        look,
    )
}

/// The area's view config as it applies (a list's: the look's, the record's, this device's
/// defaults), its grouping by section; its layout; and View options as they apply.
fn arranged(f: &Obj, look: &ListLook) -> (ViewConfig, Layout, ListOptions) {
    let record = ViewConfig::of_record(f.get("view"));
    let mut config = look
        .view
        .or(record)
        .or(look.default_view)
        .unwrap_or(ViewConfig::LIST);
    config.group = Grouping::Section;
    let layout = look
        .layout
        .unwrap_or_else(|| Layout::of_record(f.get("layout")));
    let options = ListOptions::of_list(
        config,
        look,
        record,
        DoneMode::Off,
        Vec::new(),
        layout == Layout::Board,
    );
    (config, layout, options)
}

/// [`build`] with the screens' rows.
pub(super) fn build_with(
    rows: &Rows<'_>,
    view: &ViewData,
    spaces: &[SpaceInfo],
    id: &str,
    look: &ListLook,
) -> Option<AreaScreen> {
    let done_mode = match (
        look.show_done.unwrap_or(false),
        look.done_section
            .or(look.default_done_section)
            .unwrap_or(false),
    ) {
        (false, _) => DoneMode::Off,
        (true, true) => DoneMode::Section,
        (true, false) => DoneMode::Inline,
    };
    let shown = done_mode != DoneMode::Off;
    // A completed task whose parent is open (`doneSubtasks`).
    let under_open = |t: &Obj| {
        text(t, "parent")
            .filter(|p| !p.is_empty())
            .and_then(|p| view.tasks.get(p.as_str()))
            .is_some_and(|p| !truthy(p.get("completedAt")))
    };
    let all = listed(view, spaces);
    let (lists, mut done_total) =
        list_parts(rows, view, &members(view, &all, spaces, id)?, shown, None);
    let area = view.all_lists.get(id)?;
    let (_, layout, options) = arranged(&area.fields, look);
    // The area's own completed tasks (`listDone`), in the order the list keeps them.
    let own: Vec<&Obj> = area
        .done
        .iter()
        .filter_map(|t| view.tasks.get(t))
        .filter(|t| {
            text(t, "parent").is_none_or(|p| p.is_empty())
                || text(t, "parent")
                    .and_then(|p| view.tasks.get(p.as_str()))
                    .is_some_and(|p| truthy(p.get("completedAt")))
        })
        .collect();
    // `doneSubtasks` counts the area's own too (`[nav.list, ...sublists]`).
    let own_under_open = area
        .done
        .iter()
        .filter_map(|t| view.tasks.get(t))
        .filter(|t| under_open(t))
        .count();
    done_total += own.len() + own_under_open;
    let done = if shown {
        own.into_iter()
            .map(|t| ListRow {
                section: None,
                pinned: false,
                depth: 0,
                apart: None,
                task: rows.row(t),
                plus: false,
                description: None,
                fold: None,
            })
            .collect()
    } else {
        Vec::new()
    };
    Some(AreaScreen {
        id: id.to_owned(),
        name: text(&area.fields, "name").unwrap_or_default(),
        icon: ListIcon::of(stored(&area.fields, "icon").as_deref(), false),
        color: stored(&area.fields, "color"),
        lists,
        layout,
        options,
        done_mode,
        done_total: u32::try_from(done_total).unwrap_or(u32::MAX),
        done,
    })
}

/// The parts of `members` (an area's lists) on the area's page: each list's open top-level tasks
/// in the list's order, each followed by its open subtasks and, while completed tasks show
/// (`shown`), its completed ones; with `keep`, only the tasks it holds (the page filter's).
/// Also how many completed subtasks of open tasks the lists have (`doneSubtasks`), whatever shows.
fn list_parts(
    rows: &Rows<'_>,
    view: &ViewData,
    members: &[&AreaList],
    shown: bool,
    keep: Option<&BTreeSet<&str>>,
) -> (Vec<AreaPart>, usize) {
    // A completed task whose parent is open (`doneSubtasks`).
    let under_open = |t: &Obj| {
        text(t, "parent")
            .filter(|p| !p.is_empty())
            .and_then(|p| view.tasks.get(p.as_str()))
            .is_some_and(|p| !truthy(p.get("completedAt")))
    };
    let kept = |t: &&Obj| {
        keep.is_none_or(|k| {
            t.get("id")
                .and_then(serde_json::Value::as_str)
                .is_some_and(|i| k.contains(i))
        })
    };
    let mut done_total = 0usize;
    let parts = members
        .iter()
        .filter_map(|l| view.all_lists.get(&l.id).map(|list| (l, list)))
        .map(|(l, list)| {
            let mut open: Vec<&Obj> = list.open.iter().filter_map(|t| view.tasks.get(t)).collect();
            let done_sub: Vec<&Obj> = list
                .done
                .iter()
                .filter_map(|t| view.tasks.get(t))
                .filter(|t| under_open(t))
                .collect();
            done_total += done_sub.len();
            if shown {
                open.extend(done_sub);
            }
            // `!t.parent`: an empty parent is none.
            let top_level = |t: &Obj| text(t, "parent").is_none_or(|p| p.is_empty());
            // The heading counts them all, whatever the filter hides (`top.length`).
            let count = open
                .iter()
                .filter(|t| top_level(t) && !truthy(t.get("completedAt")))
                .count();
            open.retain(kept);
            // Each top-level task with its subtasks under it (`list_rows` with no sections), in
            // the list's order: pinned ones keep their place (the page doesn't pin apart). Completed
            // subtasks (while shown) go under their open parents.
            let mut tops: Vec<(usize, Vec<tasks::ListRow>)> = Vec::new();
            for r in list_rows(&[], &open) {
                if r.depth == 0 {
                    tops.push((r.task, Vec::new()));
                }
                if let Some((_, block)) = tops.last_mut() {
                    block.push(r);
                }
            }
            tops.retain(|(i, _)| open.get(*i).is_some_and(|t| top_level(t)));
            tops.sort_by_key(|(i, _)| *i);
            let laid = tops
                .into_iter()
                .flat_map(|(_, block)| block)
                .filter_map(|r| {
                    Some(ListRow {
                        section: None,
                        pinned: false,
                        depth: r.depth,
                        apart: None,
                        task: rows.row(open.get(r.task)?),
                        plus: false,
                        description: None,
                        fold: None,
                    })
                })
                .collect();
            AreaPart {
                id: l.id.clone(),
                name: l.name.clone(),
                icon: ListIcon::of(stored(&list.fields, "icon").as_deref(), false),
                color: stored(&list.fields, "color"),
                open: u32::try_from(count).unwrap_or(u32::MAX),
                rows: laid,
            }
        })
        .collect();
    (parts, done_total)
}

/// An area's page in the List layout (`ListView.svelte` / `SectionListView.svelte` with an area
/// shown, then `SublistSections.svelte`): the area's own list screen `l` (its own tasks as its
/// View options group them, its routines above them) gets a part per list of the area after
/// them, before the Completed section (key `list:<id>`, [`PartHead::Sublist`]; the rows as
/// [`list_parts`] lays them out, which no drop takes). The filter chips offer what the area and
/// its lists hold, and filter both (`model.filterable`); the Completed chip counts the lists'
/// completed subtasks too (`doneSubtasks`). Nothing for a list that isn't an area.
pub(super) fn add_lists(
    l: &mut ListScreen,
    rows: &Rows<'_>,
    view: &ViewData,
    spaces: &[SpaceInfo],
    look: &ListLook,
    cx: &Cx,
) {
    let Some(area) = view.all_lists.get(&l.id).filter(|_| is_area(view, &l.id)) else {
        return;
    };
    l.area = true;
    // Laid out as a board, its lists are the area board's columns ([`build_board`]).
    if l.layout == Layout::Board {
        return;
    }
    let all = listed(view, spaces);
    let Some(members) = members(view, &all, spaces, &l.id) else {
        return;
    };
    if members.is_empty() {
        return;
    }
    let shown = l.options.done_mode != DoneMode::Off;
    let tasks_of =
        |ids: &[String]| -> Vec<&Obj> { ids.iter().filter_map(|t| view.tasks.get(t)).collect() };
    let mut filterable = tasks_of(&area.open);
    if shown {
        filterable.extend(tasks_of(&area.done));
    }
    for m in &members {
        if let Some(list) = view.all_lists.get(&m.id) {
            filterable.extend(tasks_of(&list.open));
            if shown {
                filterable.extend(tasks_of(&list.done));
            }
        }
    }
    let filter = look.filter.clone().unwrap_or_default();
    l.filters = filters_of(view, cx, &filter, &filterable, routines_in(view, &l.id));
    let keep = (!filter.is_empty()).then(|| filter.shown(view, cx, &filterable));
    let (parts, done_sub) = list_parts(rows, view, &members, shown, keep.as_ref());
    l.done_subtasks = l
        .done_subtasks
        .saturating_add(u32::try_from(done_sub).unwrap_or(u32::MAX));
    let at = l
        .parts
        .iter()
        .position(|p| p.head == Some(PartHead::Completed))
        .unwrap_or(l.parts.len());
    let notes = l.options.notes;
    let added: Vec<ListPart> = parts
        .into_iter()
        .map(|p| {
            let mut rows = p.rows;
            super::list::fold_subtasks(&mut rows, view, &look.folded_subtasks);
            if notes {
                describe(&mut rows, view);
            }
            ListPart {
                key: format!("list:{}", p.id),
                head: Some(PartHead::Sublist {
                    id: p.id,
                    name: p.name,
                    icon: p.icon,
                    color: p.color,
                }),
                rows,
                open: p.open,
            }
        })
        .collect();
    l.parts.splice(at..at, added);
}

/// Area `id`'s board (`AreaBoardView.svelte`); `None` when it isn't an area (or is gone).
/// `look`: how this device shows the area (its sorting sorts every column).
#[must_use]
pub fn build_board(
    view: &ViewData,
    cx: &Cx,
    spaces: &[SpaceInfo],
    id: &str,
    look: &ListLook,
) -> Option<AreaBoardScreen> {
    build_board_with(
        &Rows::fresh(view, &cx.today, cx.me.as_deref()),
        view,
        cx,
        spaces,
        id,
        look,
    )
}

/// [`build_board`] with the screens' rows.
pub(super) fn build_board_with(
    rows: &Rows<'_>,
    view: &ViewData,
    cx: &Cx,
    spaces: &[SpaceInfo],
    id: &str,
    look: &ListLook,
) -> Option<AreaBoardScreen> {
    let all = listed(view, spaces);
    let members = members(view, &all, spaces, id)?;
    let area = view.all_lists.get(id)?;
    let (config, _, options) = arranged(&area.fields, look);
    // Each list as its own board by section, sorted as the area is, without completed tasks.
    let each = ListLook {
        view: Some(config),
        ..ListLook::default()
    };
    let columns = members
        .into_iter()
        .filter_map(|l| {
            let list = view.all_lists.get(&l.id)?;
            let mut b = board::build_with(rows, view, cx, &l.id, &each)?;
            // (+ let go beside one is added from the area, as on its page: no place in a list.)
            for r in b.columns.iter_mut().flat_map(|c| &mut c.rows) {
                r.plus = false;
            }
            // `sectionGroups(sub).filter((g) => g.section || g.tasks.length)`.
            let (columns, more) = capped(
                b.columns
                    .into_iter()
                    .filter(|c| c.key != ColumnKey::NoSection || !c.rows.is_empty())
                    .collect(),
            );
            Some(AreaColumn {
                id: l.id.clone(),
                name: l.name.clone(),
                icon: ListIcon::of(stored(&list.fields, "icon").as_deref(), false),
                color: stored(&list.fields, "color"),
                // `sub.open.filter((t) => !t.parent).length`.
                open: u32::try_from(
                    list.open
                        .iter()
                        .filter_map(|t| view.tasks.get(t))
                        .filter(|t| text(t, "parent").is_none_or(|p| p.is_empty()))
                        .count(),
                )
                .unwrap_or(u32::MAX),
                sections: b.sections,
                columns,
                more,
            })
        })
        .collect();
    Some(AreaBoardScreen {
        id: id.to_owned(),
        name: text(&area.fields, "name").unwrap_or_default(),
        options,
        columns,
        routines: board::routines_column(view, cx, id, look),
        today: cx.today.clone(),
        next_day_at: cx.tz.next_midnight(cx.now),
    })
}

/// `parts` cut to their first [`COLUMN_CARDS`] cards (a card is a top-level row, its subtasks'
/// rows go with it), and how many cards were left out.
fn capped(parts: Vec<BoardColumn>) -> (Vec<BoardColumn>, u32) {
    let mut left = COLUMN_CARDS;
    let mut more = 0usize;
    let mut kept = Vec::with_capacity(parts.len());
    for mut p in parts {
        let cards = p.rows.iter().filter(|r| r.depth == 0).count();
        // Past the cap: left out (an empty section too, once cards were).
        if left == 0 && (cards > 0 || more > 0) {
            more += cards;
            continue;
        }
        if cards > left {
            // Cut at the first card past the cap, with its subtasks.
            let cut = p
                .rows
                .iter()
                .enumerate()
                .filter(|(_, r)| r.depth == 0)
                .nth(left)
                .map_or(p.rows.len(), |(i, _)| i);
            p.rows.truncate(cut);
            more += cards - left;
            left = 0;
        } else {
            left -= cards;
        }
        kept.push(p);
    }
    (kept, u32::try_from(more).unwrap_or(u32::MAX))
}

/// A field as stored, `None` when unset or empty.
fn stored(f: &Obj, key: &str) -> Option<String> {
    text(f, key).filter(|v| !v.is_empty())
}
