//! Port of `packages/core/src/areas.ts`: the sidebar's areas and the lists in each. Every list
//! lives in one area, an area holds lists and no tasks; data from before areas may still nest
//! lists in lists until the owner's device folds it, and then shows a top-level list with lists
//! inside as an area (docs/decisions). Tests: `areas.test.ts` on the WASM shim.
//!
//! The functions work on positions in the slice they're handed, so a shell keeps its own list
//! objects (TS gives back the very objects it was handed).

use std::cmp::Ordering;

use indexmap::{IndexMap, IndexSet};

use crate::js::cmp_utf16;

/// `areas.ts` `SHARED_WITH_YOU`: the group key of lists shared with this user alone, not filed
/// by them.
pub const SHARED_WITH_YOU: &str = "shared-with-you";
/// `areas.ts` `DEFAULT_AREA`: the group key of the first area while the user has none
/// ("Personal", made when needed).
pub const DEFAULT_AREA: &str = "default-area";

/// `areas.ts` `AreaList`: what grouping reads of a list.
#[derive(Debug, Clone, PartialEq, Eq, Default)]
pub struct AreaList {
    /// `id`
    pub id: String,
    /// `name`
    pub name: String,
    /// `inbox` (truthy)
    pub inbox: bool,
    /// `order`
    pub order: String,
    /// `parent` (as shown); `None` for null or empty
    pub parent: Option<String>,
    /// `kind === 'area'`
    pub is_area: bool,
    /// `archivedAt` is set (truthy)
    pub archived: bool,
    /// `deletedAt` is set (truthy)
    pub deleted: bool,
}

/// `areas.ts` `AreaGroup`, with lists as positions in the slice handed to [`area_groups`].
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct AreaGroup {
    /// An area's ID, [`SHARED_WITH_YOU`] or [`DEFAULT_AREA`]
    pub key: String,
    /// The area (an area record, or a list from before areas with lists inside); `None` for
    /// the others
    pub area: Option<usize>,
    /// Not an area yet: a list from before areas, shown as one until `foldAreas` makes it one
    pub legacy: bool,
    /// Its lists in order, each with its name as shown in it
    pub lists: Vec<(usize, String)>,
}

/// `byOrder`: by `order`, then by `id` (JS's `<` on strings: UTF-16 code units).
fn by_order(a: &AreaList, b: &AreaList) -> Ordering {
    cmp_utf16(&a.order, &b.order).then_with(|| cmp_utf16(&a.id, &b.id))
}

/// `areas.ts` `areaGroups`: the sidebar's areas and their lists, in order. `mine(id)`: whether
/// this user owns a list (a list someone else shared with them alone, not filed into one of
/// their areas, goes to "Shared with you"). Lists with no area that are this user's show in
/// their first own area that isn't shared (`shared(id)`), or in a "Personal" area
/// ([`DEFAULT_AREA`]) while they have none. The Inbox, archived and trashed lists are left out.
/// The default area comes first, "Shared with you" last.
pub fn area_groups(
    lists: &[AreaList],
    mine: &mut dyn FnMut(&str) -> bool,
    shared: &mut dyn FnMut(&str) -> bool,
) -> Vec<AreaGroup> {
    let mut live: Vec<usize> = (0..lists.len())
        .filter(|&i| {
            lists
                .get(i)
                .is_some_and(|l| !l.inbox && !l.archived && !l.deleted)
        })
        .collect();
    let at = |i: usize| lists.get(i);
    // `new Map(live.map(...))`: the last of a repeated ID wins.
    let mut by_id: IndexMap<&str, usize> = IndexMap::new();
    for &i in &live {
        if let Some(l) = at(i) {
            by_id.insert(l.id.as_str(), i);
        }
    }
    // The way from a list up to its top (itself first); the view has broken any loops.
    let path = |i: usize| -> Vec<usize> {
        let mut way = vec![i];
        let mut seen: IndexSet<&str> = IndexSet::new();
        let Some(first) = at(i) else { return way };
        seen.insert(first.id.as_str());
        let mut here = first;
        while let Some(parent) = here.parent.as_deref().filter(|_| !here.is_area) {
            let Some(&up) = by_id.get(parent) else { break };
            let Some(up_list) = at(up) else { break };
            if seen.contains(up_list.id.as_str()) {
                break;
            }
            way.push(up);
            seen.insert(up_list.id.as_str());
            here = up_list;
        }
        way
    };
    live.sort_by(|&a, &b| match (at(a), at(b)) {
        (Some(x), Some(y)) => by_order(x, y),
        _ => Ordering::Equal,
    });
    let mut tops: IndexMap<String, usize> = IndexMap::new();
    // (list, top, name)
    let mut placed: Vec<(usize, Option<usize>, String)> = Vec::new();
    for &i in &live {
        let Some(l) = at(i) else { continue };
        if l.is_area {
            tops.insert(l.id.clone(), i);
            continue;
        }
        let way = path(i);
        let top = way.last().copied().unwrap_or(i);
        if top == i {
            placed.push((i, None, l.name.clone()));
            continue;
        }
        if let Some(t) = at(top) {
            tops.insert(t.id.clone(), top);
        }
        // The names below the area, top down: "Garden › Beds"
        let below: Vec<&str> = way
            .iter()
            .take(way.len().saturating_sub(1))
            .rev()
            .filter_map(|&j| at(j).map(|x| x.name.as_str()))
            .collect();
        placed.push((i, Some(top), below.join(" › ")));
    }
    let mut ordered_tops: Vec<usize> = tops.values().copied().collect();
    ordered_tops.sort_by(|&a, &b| match (at(a), at(b)) {
        (Some(x), Some(y)) => by_order(x, y),
        _ => Ordering::Equal,
    });
    let mut groups: IndexMap<String, AreaGroup> = IndexMap::new();
    for top in ordered_tops {
        let Some(t) = at(top) else { continue };
        let legacy = !t.is_area;
        groups.insert(
            t.id.clone(),
            AreaGroup {
                key: t.id.clone(),
                area: Some(top),
                legacy,
                // A list from before areas keeps its own tasks: it shows as the first list in
                // its area.
                lists: if legacy {
                    vec![(top, t.name.clone())]
                } else {
                    Vec::new()
                },
            },
        );
    }
    // Not a shared one: a list there would look shared with its people.
    let first_area = groups
        .values()
        .find(|g| !g.legacy && mine(&g.key) && !shared(&g.key))
        .map(|g| g.key.clone());
    for (list, top, name) in placed {
        let Some(l) = at(list) else { continue };
        // A list from before areas that has lists inside is its own area's first list (above).
        if top.is_none() && groups.get(l.id.as_str()).is_some_and(|g| g.legacy) {
            continue;
        }
        let key = if let Some(t) = top.and_then(at) {
            t.id.clone()
        } else if !mine(&l.id) {
            SHARED_WITH_YOU.to_owned()
        } else if let Some(first) = &first_area {
            first.clone()
        } else {
            DEFAULT_AREA.to_owned()
        };
        let group = groups.entry(key.clone()).or_insert_with(|| AreaGroup {
            key,
            area: None,
            legacy: false,
            lists: Vec::new(),
        });
        group.lists.push((list, name));
    }
    let all: Vec<AreaGroup> = groups.into_values().collect();
    let (mut out, rest): (Vec<_>, Vec<_>) = all.into_iter().partition(|g| g.key == DEFAULT_AREA);
    let (shared_with_you, middle): (Vec<_>, Vec<_>) =
        rest.into_iter().partition(|g| g.key == SHARED_WITH_YOU);
    out.extend(middle);
    out.extend(shared_with_you);
    out
}

/// `areas.ts` `showsAreas`: whether area headings show, only with more than one place for lists.
#[must_use]
pub fn shows_areas<G>(groups: &[G]) -> bool {
    groups.len() > 1
}

/// What [`list_labels`] reads of a group.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct LabelGroup {
    /// The group's key
    pub key: String,
    /// The area's name, `None` without an area
    pub area_name: Option<String>,
    /// Its lists' IDs and names as shown
    pub lists: Vec<(String, String)>,
}

/// `areas.ts` `ListLabel`: a list's area and name as shown together ("Personal › Groceries").
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ListLabel {
    /// The area's name; `None` where there's only one place lists live, or none
    pub area: Option<String>,
    /// The list's name as shown
    pub name: String,
}

/// `areas.ts` `listLabels`: each list's label, by list ID (a `Map`: a repeated ID keeps its
/// first place and its last label).
#[must_use]
pub fn list_labels(groups: &[LabelGroup]) -> IndexMap<String, ListLabel> {
    let headings = shows_areas(groups);
    let mut labels = IndexMap::new();
    for g in groups {
        let area = if !headings {
            None
        } else if let Some(name) = &g.area_name {
            Some(name.clone())
        } else if g.key == SHARED_WITH_YOU {
            Some(SHARED_WITH_YOU.to_owned())
        } else {
            Some(DEFAULT_AREA.to_owned())
        };
        for (id, name) in &g.lists {
            labels.insert(
                id.clone(),
                ListLabel {
                    area: area.clone(),
                    name: name.clone(),
                },
            );
        }
    }
    labels
}

/// `areas.ts` `areaOf`: the position of the group a list is in, given each group's list IDs;
/// `None` for the Inbox and archived lists.
#[must_use]
pub fn area_of(groups: &[Vec<String>], list_id: &str) -> Option<usize> {
    groups
        .iter()
        .position(|ids| ids.iter().any(|id| id == list_id))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn list(id: &str, order: &str, parent: Option<&str>, is_area: bool) -> AreaList {
        AreaList {
            id: id.into(),
            name: id.to_uppercase(),
            order: order.into(),
            parent: parent.map(Into::into),
            is_area,
            ..AreaList::default()
        }
    }

    fn shape(groups: &[AreaGroup]) -> Vec<(String, bool, Vec<String>)> {
        groups
            .iter()
            .map(|g| {
                let names = g.lists.iter().map(|(_, n)| n.clone()).collect();
                (g.key.clone(), g.legacy, names)
            })
            .collect()
    }

    #[test]
    fn legacy_nesting_shows_as_an_area_with_paths() {
        let lists = [
            list("home", "a0", None, false),
            list("garden", "a1", Some("home"), false),
            list("beds", "a2", Some("garden"), false),
            list("loose", "a3", None, false),
        ];
        let groups = area_groups(&lists, &mut |_| true, &mut |_| false);
        assert_eq!(
            shape(&groups),
            vec![
                (DEFAULT_AREA.into(), false, vec!["LOOSE".into()]),
                (
                    "home".into(),
                    true,
                    vec!["HOME".into(), "GARDEN".into(), "GARDEN › BEDS".into()]
                ),
            ]
        );
    }

    #[test]
    fn a_loop_of_parents_stops() {
        let lists = [
            list("a", "a0", Some("b"), false),
            list("b", "a1", Some("a"), false),
        ];
        let groups = area_groups(&lists, &mut |_| true, &mut |_| false);
        assert_eq!(groups.len(), 2);
    }

    #[test]
    fn labels_and_area_of() {
        let groups = [
            LabelGroup {
                key: "home".into(),
                area_name: Some("Home".into()),
                lists: vec![("x".into(), "X".into())],
            },
            LabelGroup {
                key: SHARED_WITH_YOU.into(),
                area_name: None,
                lists: vec![("y".into(), "Y".into())],
            },
        ];
        let labels = list_labels(&groups);
        assert_eq!(
            labels.get("y"),
            Some(&ListLabel {
                area: Some(SHARED_WITH_YOU.into()),
                name: "Y".into()
            })
        );
        assert_eq!(area_of(&[vec!["a".into()], vec!["b".into()]], "b"), Some(1));
        assert_eq!(area_of(&[], "b"), None);
    }
}
