//! An area's page (`apps/web` `MainPane.svelte` with an area shown, `SublistSections.svelte`;
//! `model.svelte.ts` `sublists`, from `areas.svelte.ts` `sidebarAreas`): a part per list of the
//! area, in the sidebar's order, each with its open top-level tasks in their order and their open
//! subtasks under them. No view options apply, nothing is pinned apart, nothing completed shows;
//! a part's heading opens its list. Not yet ported: completed subtasks under their tasks and
//! the page's Done section (the web's `SublistSections` with completed tasks shown).

use ensydo_kernel::areas::{AreaList, area_groups};
use ensydo_kernel::js::truthy;
use ensydo_kernel::tasks::{self, Obj, list_rows};
use ensydo_kernel::view::ViewData;
use ensydo_types::protocol::{SpaceInfo, SpaceRole};
use serde::{Deserialize, Serialize};

use super::Cx;
use super::browse::{ListIcon, listed_lists};
use super::list::{ListRow, text};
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
}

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
    /// Those tasks in the list's order, each followed by its open subtasks (`depth` > 0).
    pub rows: Vec<ListRow>,
}

/// Whether list `id` is an area (a live one, archived or not): its page, empty when archived.
fn is_area(view: &ViewData, id: &str) -> bool {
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

/// Area `id`'s page; `None` when it isn't an area (or is gone). `spaces`: the stored roles.
#[must_use]
pub fn build(view: &ViewData, cx: &Cx, spaces: &[SpaceInfo], id: &str) -> Option<AreaScreen> {
    build_with(
        &Rows::fresh(view, &cx.today, cx.me.as_deref()),
        view,
        spaces,
        id,
    )
}

/// [`build`] with the screens' rows.
pub(super) fn build_with(
    rows: &Rows<'_>,
    view: &ViewData,
    spaces: &[SpaceInfo],
    id: &str,
) -> Option<AreaScreen> {
    let all = listed(view, spaces);
    let lists = members(view, &all, spaces, id)?
        .into_iter()
        .filter_map(|l| view.all_lists.get(&l.id).map(|list| (l, list)))
        .map(|(l, list)| {
            let open: Vec<&Obj> = list.open.iter().filter_map(|t| view.tasks.get(t)).collect();
            // `!t.parent`: an empty parent is none.
            let top_level = |t: &Obj| text(t, "parent").is_none_or(|p| p.is_empty());
            // Each top-level task with its subtasks under it (`list_rows` with no sections), in
            // the list's order: pinned ones keep their place (the page doesn't pin apart).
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
            let count = tops.len();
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
                        description: None,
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
    let area = view.all_lists.get(id)?;
    Some(AreaScreen {
        id: id.to_owned(),
        name: text(&area.fields, "name").unwrap_or_default(),
        icon: ListIcon::of(stored(&area.fields, "icon").as_deref(), false),
        color: stored(&area.fields, "color"),
        lists,
    })
}

/// A field as stored, `None` when unset or empty.
fn stored(f: &Obj, key: &str) -> Option<String> {
    text(f, key).filter(|v| !v.is_empty())
}
