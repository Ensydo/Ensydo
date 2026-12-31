//! The area flows of [`super`] (ZqLVYZTM): the web's `workspace/list-actions.svelte.ts`
//! `newArea`, `moveArea`, `moveToArea`/`#moveToArea` (after its question, AreaMoveDialog, was
//! answered "move"), and what `confirmArchive`, `#archive` and `#trash` read of an area's lists,
//! through the kernel's `create_area`, `ensure_personal_area`, `nest_list` and `reorder`.
//!
//! Where a list is and which lists show where are worked out as the sidebar does
//! (`sidebarAreas`, the kernel's `area_groups`) over the lists' own records and this user's
//! placements (`lists_view_records`): no task is read, but every list record and placement is,
//! once per area event, so the shell runs the core off its main thread (as it does every event).

use std::rc::Rc;

use ensydo_kernel::areas::{AreaGroup, AreaList, DEFAULT_AREA, SHARED_WITH_YOU, area_groups};
use ensydo_kernel::js::cmp_utf16;
use ensydo_kernel::keys::record_ids;
use ensydo_kernel::merge::Obj;
use ensydo_kernel::nesting::{
    AreaValues, create_area, ensure_personal_area, lists_view_records, nested_lists_of,
    sublists_deep,
};
use ensydo_kernel::order::order_between;
use ensydo_kernel::repo::lists::update_list;
use ensydo_kernel::tasks::reorder;
use ensydo_kernel::view::{ListOwners, Record, ViewData, ViewOptions, project};
use ensydo_types::protocol::{SpaceInfo, SpaceRole};
use indexmap::IndexMap;
use serde_json::Value;

use crate::features::sharing::Flows;
use crate::features::sync::Engine;
use crate::features::sync::host::Bridge;
use crate::screens::browse::listed_lists;

/// The lists as the web's `view` has them, and the spaces the last pull saw.
pub(super) struct Lists {
    view: ViewData,
    spaces: Vec<SpaceInfo>,
}

impl Lists {
    /// Reads them: the lists' records and this user's placements, then the spaces.
    pub(super) async fn read(engine: &Engine) -> Result<Self, String> {
        let err = |e: ensydo_kernel::sync::engine::EngineError| e.to_string();
        let records = lists_view_records(engine, false).await.map_err(err)?;
        let spaces = engine.spaces().await.map_err(err)?;
        let watched = IndexMap::new();
        let view = project(
            records.into_iter().map(|r| Record {
                id: r.id,
                space_id: r.space_id,
                payload: r.payload,
            }),
            &ViewOptions {
                inbox_name: "Inbox",
                me: Some(engine.personal_space()),
                watched: &watched,
                owners: &ListOwners::of(&spaces),
                german: false,
            },
        );
        Ok(Self { view, spaces })
    }

    /// A list's text field (`None` for none, null or `''`).
    fn text(&self, id: &str, key: &str) -> Option<&str> {
        self.view
            .all_lists
            .get(id)
            .and_then(|l| l.fields.get(key))
            .and_then(Value::as_str)
            .filter(|s| !s.is_empty())
    }

    /// Whether `id` is an area (`kind: 'area'`).
    pub(super) fn is_area(&self, id: &str) -> bool {
        self.text(id, "kind") == Some("area")
    }

    /// This user's role in a list (one the server doesn't know yet: theirs).
    fn role(&self, id: &str) -> SpaceRole {
        self.spaces
            .iter()
            .find(|s| s.id == id)
            .map_or(SpaceRole::Owner, |s| s.role)
    }

    /// `ownsList`.
    fn mine(&self, id: &str) -> bool {
        self.role(id) == SpaceRole::Owner
    }

    /// Whether the last pull saw a list with other people in it.
    fn shared(&self, id: &str) -> bool {
        self.spaces
            .iter()
            .find(|s| s.id == id)
            .is_some_and(|s| s.members > 1)
    }

    /// Whether moving list `id` into `area` may stop sharing it (the web's `areaMove` with `ask:
    /// 'unshare'`): the user owns it, it's shared through its `sharedParent`, an area others are
    /// in, and `area` is another one.
    fn may_stop(&self, id: &str, area: Option<&str>) -> bool {
        let from = self.text(id, "sharedParent");
        self.mine(id) && from.is_some_and(|p| self.is_area(p) && self.shared(p)) && area != from
    }

    /// `view.lists.filter((x) => x.parent === area)`: the live lists right inside it, as this
    /// user sees them.
    pub(super) fn inside(&self, area: &str) -> Vec<String> {
        self.view
            .lists
            .iter()
            .filter(|id| self.text(id, "parent") == Some(area))
            .cloned()
            .collect()
    }

    /// `view.archivedLists.filter((x) => x.parent === area && x.archivedAt === at)`: the lists
    /// archived with it.
    pub(super) fn archived_with(&self, area: &str, at: &str) -> Vec<String> {
        self.view
            .archived_lists
            .iter()
            .filter(|id| {
                self.text(id, "parent") == Some(area) && self.text(id, "archivedAt") == Some(at)
            })
            .cloned()
            .collect()
    }

    /// `sublistsDeep(view, id)`: the live lists inside a list, theirs, and so on.
    pub(super) fn sublists(&self, id: &str) -> Vec<String> {
        let lists = nested_lists_of(&self.view);
        sublists_deep(&lists, id)
            .into_iter()
            .map(|l| l.id.clone())
            .collect()
    }

    /// The lists the sidebar shows where list `id` goes into `area` (`None`: no area): that
    /// area's group; for no area, "Shared with you" for someone else's list, else "Personal"
    /// before the user has an area, or their first own area that isn't shared.
    fn shown_in(&self, id: &str, area: Option<&str>) -> Vec<String> {
        let (all, groups) = self.groups();
        let first_own = || {
            groups.iter().find(|g| {
                !g.legacy && g.area.is_some() && self.mine(&g.key) && !self.shared(&g.key)
            })
        };
        let group = match area {
            Some(a) => groups.iter().find(|g| g.key == a),
            None if !self.mine(id) => groups.iter().find(|g| g.key == SHARED_WITH_YOU),
            None => groups
                .iter()
                .find(|g| g.key == DEFAULT_AREA)
                .or_else(first_own),
        };
        group
            .map(|g| {
                g.lists
                    .iter()
                    .filter_map(|(i, _)| all.get(*i).map(|l| l.id.clone()))
                    .collect()
            })
            .unwrap_or_default()
    }

    /// The live lists right inside `area` (`None`: the loose ones, no Inbox, no area), by order:
    /// `view.lists.filter((x) => (v ? x.parent === v : !x.inbox && x.kind !== 'area' &&
    /// !x.parent)).sort(by order)`.
    fn right_in(&self, area: Option<&str>) -> Vec<String> {
        let mut there: Vec<&String> = self
            .view
            .lists
            .iter()
            .filter(|x| match area {
                Some(a) => self.text(x, "parent") == Some(a),
                None => {
                    let inbox = self
                        .view
                        .all_lists
                        .get(*x)
                        .is_some_and(|l| ensydo_kernel::js::truthy(l.fields.get("inbox")));
                    !inbox && !self.is_area(x) && self.text(x, "parent").is_none()
                }
            })
            .collect();
        there.sort_by(|a, b| {
            cmp_utf16(
                self.text(a, "order").unwrap_or_default(),
                self.text(b, "order").unwrap_or_default(),
            )
        });
        there.into_iter().cloned().collect()
    }

    /// `sidebarAreas(view.lists)`: the sidebar's lists and its groups over them.
    fn groups(&self) -> (Vec<AreaList>, Vec<AreaGroup>) {
        let lists = listed_lists(&self.view);
        let groups = area_groups(&lists, &mut |id| self.mine(id), &mut |id| self.shared(id));
        (lists, groups)
    }
}

/// `newArea`: the user's "Personal" area first (`personal`: its name in their language) if they
/// have no area of their own yet, so the new one doesn't take their lists; then an area after the
/// others with its name, icon and colour. Returns the new area's ID; `wrote` gets the records
/// written.
pub(super) async fn create(
    engine: &Engine,
    values: (String, Option<String>, Option<String>),
    personal: &str,
    wrote: &mut Vec<String>,
) -> Result<String, String> {
    let err = |e: ensydo_kernel::sync::engine::EngineError| e.to_string();
    let lists = Lists::read(engine).await?;
    let mut orders: Vec<String> = lists
        .view
        .lists
        .iter()
        .filter(|id| lists.is_area(id))
        .map(|id| lists.text(id, "order").unwrap_or_default().to_owned())
        .collect();
    let made = ensure_personal_area(engine, personal, Some(lists.view))
        .await
        .map_err(err)?;
    if let Some((id, _)) = &made {
        wrote.push(id.clone());
    }
    // `[...orders, personal?.order ?? ''].sort().at(-1) || null`
    orders.push(made.map(|(_, order)| order).unwrap_or_default());
    let last = orders
        .into_iter()
        .max_by(|a, b| cmp_utf16(a, b))
        .filter(|o| !o.is_empty());
    let order = order_between(last.as_deref(), None).map_err(|e| e.to_string())?;
    let (name, icon, color) = values;
    let area = AreaValues {
        name,
        order,
        icon,
        color,
    };
    let id = create_area(engine, &area, None).await.map_err(err)?;
    wrote.push(id.clone());
    Ok(id)
}

/// New orders for the lists `ids` (in the order shown) with `id` moved to `to` among them,
/// written; `wrote` gets the lists written.
async fn reorder_lists(
    engine: &Engine,
    lists: &Lists,
    ids: &[String],
    id: &str,
    to: u32,
    wrote: &mut Vec<String>,
) -> Result<(), String> {
    let orders: Vec<(&str, &str)> = ids
        .iter()
        .map(|x| (x.as_str(), lists.text(x, "order").unwrap_or_default()))
        .collect();
    for (x, order) in reorder(&orders, id, f64::from(to)).map_err(|e| e.to_string())? {
        let mut changes = Obj::new();
        changes.insert("order".into(), Value::String(order));
        update_list(engine, &x, changes)
            .await
            .map_err(|e| e.to_string())?;
        wrote.push(x);
    }
    Ok(())
}

/// `moveArea`: area `id` (or a list from before areas with lists in it) to `to` among the areas
/// the user can move, their own, in the sidebar's order (ArrangeSheet's `movable`).
///
/// # Errors
/// `No area …` when `id` isn't one of them; the engine's.
pub(super) async fn move_area(
    engine: &Engine,
    id: &str,
    to: u32,
    wrote: &mut Vec<String>,
) -> Result<(), String> {
    let lists = Lists::read(engine).await?;
    let (all, groups) = lists.groups();
    let areas: Vec<String> = groups
        .iter()
        .filter_map(|g| g.area.and_then(|i| all.get(i)))
        .filter(|a| lists.mine(&a.id))
        .map(|a| a.id.clone())
        .collect();
    if !areas.iter().any(|a| a == id) {
        return Err(format!("No area {id}"));
    }
    reorder_lists(engine, &lists, &areas, id, to, wrote).await
}

/// `nestInto`: list `id` into `area` (`None`: out of its area). `wrote` gets the list and this
/// user's placement of it, where the area is written unless it's shared: the screens read only
/// what `wrote` names again.
pub(super) async fn nest(
    engine: &Rc<Engine>,
    flows: &Flows,
    bridge: &Rc<Bridge>,
    (id, area): (&str, Option<&str>),
    wrote: &mut Vec<String>,
) -> Result<(), String> {
    flows.nest(Rc::clone(engine), bridge, id, area).await?;
    let key = engine.id_key().await.map_err(|e| e.to_string())?;
    wrote.push(id.to_owned());
    wrote.push(record_ids::placement(key.as_slice(), id).map_err(|e| e.to_string())?);
    Ok(())
}

/// `moveToArea` once it's settled (`#moveToArea`): list `id` into `area` (`None`: no area), at
/// `to` among the lists the sidebar shows there now (`None`: after them). It's nested there when
/// it isn't yet (`nestInto`); its place is written only where the user may change the list
/// (owner or editor: its order is everyone's).
///
/// Not here: the question the web asks first when the move changes who sees the list
/// (AreaMoveDialog, `areaMove`): the shell asks it; this is its "move". With `stop` (its "Stop
/// sharing") the move must be the one that question is about: the user's own list out of the
/// shared area that shares it ([`Lists::may_stop`]); the caller then removes its people.
///
/// # Errors
/// `No list …` when there's no live list `id`; `Can't stop sharing …` for a `stop` the question
/// doesn't ask (nothing moves then); the engine's and the server's.
pub(super) async fn move_to_area(
    engine: Rc<Engine>,
    flows: &Flows,
    bridge: &Rc<Bridge>,
    (id, area, to, stop): (&str, Option<&str>, Option<u32>, bool),
    wrote: &mut Vec<String>,
) -> Result<(), String> {
    let lists = Lists::read(&engine).await?;
    if !lists.view.lists.iter().any(|l| l == id) {
        return Err(format!("No list {id}"));
    }
    if stop && !lists.may_stop(id, area) {
        return Err(format!(
            "Can't stop sharing {id}: it doesn't leave a shared area of its own"
        ));
    }
    // Dragged to `to`: among the lists the sidebar shows there. Else after the lists right
    // inside the area, or the loose ones for no area (the ⋯'s and the sheet's `there`).
    let (before, to) = match to {
        Some(to) => (lists.shown_in(id, area), to),
        None => {
            let there = lists.right_in(area);
            let end = u32::try_from(there.len()).unwrap_or(u32::MAX);
            (there, end)
        }
    };
    if lists.text(id, "parent") != area {
        nest(&engine, flows, bridge, (id, area), wrote).await?;
    }
    if !matches!(lists.role(id), SpaceRole::Owner | SpaceRole::Editor) {
        return Ok(());
    }
    reorder_lists(&engine, &lists, &before, id, to, wrote).await
}
