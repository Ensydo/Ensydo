//! Browse, the phone's Places card (`apps/web` `MobileNavMenu.svelte` rendering `SidebarColumn`
//! as `browse`; `nav.svelte.ts` `smartViews`, `dueNow`, `todayDue`, `lateNow`; `areas.svelte.ts`
//! `sidebarAreas` over the TS core's `areas.ts` `areaGroups`). Facts only: the shell words
//! the names of the smart views and the area headings.
//!
//! The groups go by the spaces stored at the last pull (their roles and members; before any, every
//! list is the user's own and no one else's), and an assignee counts as a member of the task's
//! list.

use std::collections::BTreeMap;

use ensydo_kernel::areas::{AreaList, area_groups, shows_areas};
use ensydo_kernel::nesting::{nested_lists_of, sublists_deep};
use ensydo_kernel::tasks::{Obj, in_today, missed_deadline};
use ensydo_kernel::view::ViewData;
use serde::{Deserialize, Serialize};
use serde_json::Value;

use super::Cx;
use super::colors::{PALETTE, hue_of};
use super::list::{Section, sections_of};
use super::routine_move::{role_in, shared_in};
use super::row::list_name;
use ensydo_types::protocol::{SpaceInfo, SpaceRole};

/// A number next to a place (`nav.svelte.ts` `Due`): missed deadlines (`late`, red) and the rest
/// of Today (`today`, grey); each is hidden at 0.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Count {
    /// Tasks past their deadline.
    pub late: u32,
    /// The rest of Today's.
    pub today: u32,
}

/// A list, the Inbox or an area's list.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Place {
    /// Its id.
    pub id: String,
    /// Its name as shown (a path like "Garden › Beds" for a list nested in one).
    pub name: String,
    /// Its number (`lateNow`: missed deadlines only).
    pub count: Count,
    /// Its icon (`lists.ts` `listIcon`).
    pub icon: ListIcon,
    /// Its icon as stored, for Edit list to start from; `None` for the default.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub icon_stored: Option<String>,
    /// Its colour as stored (`blue`, `hue:200`, `hue:200:soft`), `None` for none.
    pub color: Option<String>,
    /// Its tasks show its colour in views that mix lists (a `tint` stored, YAFjltcK): Edit
    /// list's switch starts from it (the web's ListEditor `marked`).
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    pub marked: bool,
    /// Its sections in their order, for Move to's second step (`MoveToMenu.svelte`).
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub sections: Vec<Section>,
    /// The user may only look at it (`onlyLooks`): Move to and the other pickers of a list to put
    /// something in leave it out.
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    pub look_only: bool,
    /// Where Arrange may drag it (area-drag's `mayGo`); always among its own area's lists.
    #[serde(default, skip_serializing_if = "Reach::is_own")]
    pub reach: Reach,
    /// The drops into another area that ask first, as [`MoveTarget::ask`] (AreaMoveDialog): into
    /// a shared area "Share … ?", out of the shared area that shares it "Stop sharing … ?". A
    /// drop into an area not named here just moves.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub asks: Vec<DropAsk>,
}

/// What a list's drop into one area asks first ([`Place::asks`]).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DropAsk {
    /// The area's id; `None` for no area (the unnamed personal one).
    pub area: Option<String>,
    /// The question.
    pub ask: AreaAsk,
}

/// Where a list may be dragged to from its area (area-drag's `mayGo`).
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum Reach {
    /// The user's own: into any area but "Shared with you".
    #[default]
    Own,
    /// Someone else's, not shared through its area: into any area, "Shared with you" too.
    Others,
    /// It stays in its area: someone else's shared through it (its owner moves it out).
    Stays,
}

impl Reach {
    /// The user's own (left out of the JSON).
    #[must_use]
    pub fn is_own(&self) -> bool {
        *self == Self::Own
    }
}

/// A list's icon (`lists.ts` `listIcon`): a Lucide icon by name, or an emoji.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(tag = "kind", rename_all = "camelCase")]
pub enum ListIcon {
    /// A Lucide icon (`house`); the shell draws `list` for one it doesn't carry.
    Lucide {
        /// Its name.
        name: String,
    },
    /// An emoji.
    Emoji {
        /// The emoji.
        emoji: String,
    },
}

impl ListIcon {
    /// The icon of a list whose stored icon is `stored` (`lucide:house`, `emoji:🏡`, or a bare
    /// Lucide name from before 0.639.0): the tray for the Inbox, else `list` for none or junk.
    #[must_use]
    pub fn of(stored: Option<&str>, inbox: bool) -> Self {
        let lucide = |name: &str| Self::Lucide {
            name: name.to_owned(),
        };
        let is_name = |v: &str| {
            !v.is_empty()
                && v.bytes()
                    .all(|b| matches!(b, b'a'..=b'z' | b'0'..=b'9' | b'-'))
        };
        if inbox {
            return lucide("inbox");
        }
        let Some(icon) = stored else {
            return lucide("list");
        };
        match icon.split_once(':') {
            Some(("emoji", e)) if !e.is_empty() => Self::Emoji {
                emoji: e.to_owned(),
            },
            Some(("lucide", n)) if is_name(n) => lucide(n),
            _ if is_name(icon) => lucide(icon),
            _ => lucide("list"),
        }
    }

    /// The icon of a saved filter whose stored icon is `stored`: `list-filter` for none.
    #[must_use]
    pub fn of_filter(stored: Option<&str>) -> Self {
        let stored = stored.filter(|i| !i.is_empty());
        Self::of(Some(stored.unwrap_or("lucide:list-filter")), false)
    }
}

/// A smart view the Places card shows.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum SmartKind {
    /// Today.
    Today,
    /// Upcoming.
    Upcoming,
    /// Assigned to me.
    Assigned,
}

/// A smart view with its number.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Smart {
    /// Which.
    pub view: SmartKind,
    /// Today's: `todayDue`; Assigned to me's: `lateNow`; Upcoming's: none.
    pub count: Count,
}

/// A saved filter.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct FilterEntry {
    /// Its id.
    pub id: String,
    /// Its name.
    pub name: String,
    /// Its icon ([`ListIcon::of_filter`]).
    pub icon: ListIcon,
}

/// A template a new list can be made from (New list's Template, `ListEditor.svelte`).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TemplateEntry {
    /// Its id.
    pub id: String,
    /// Its name.
    pub name: String,
    /// Its icon as stored (`lucide:house`, `emoji:🏡`); `None` for the default.
    pub icon: Option<String>,
    /// Its list's colour as stored; `None` for none.
    pub color: Option<String>,
}

/// An area (`areas.ts` `AreaGroup`) and its lists.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AreaEntry {
    /// The area's id; `None` for "Shared with you" and the "Personal" one made when needed.
    pub id: Option<String>,
    /// The area's name; `None` for those two (the shell words them).
    pub name: Option<String>,
    /// "Shared with you": lists shared with the user alone.
    pub shared: bool,
    /// Its icon as stored, for Edit area to start from; `None` for the default.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub icon_stored: Option<String>,
    /// Its colour as stored, for Edit area to start from; `None` for none.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub color: Option<String>,
    /// Its icon, for its heading (the web's ListIcon of the area); `None` for "Shared with you"
    /// and "Personal", which have none.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub icon: Option<ListIcon>,
    /// A plain list heading the group (nesting from before areas, the kernel's `legacy`): its
    /// icon drawn as a list's, not on an area's square.
    pub legacy: bool,
    /// The names of the lists inside it, theirs and so on (`sublistsDeep`), for the question its
    /// Archive and Delete ask first (AreaArchiveDialog, TrashListDialog); empty: no question.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub inside: Vec<String>,
    /// The user owns it (`ownsList`): its Archive and Delete are theirs.
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    pub mine: bool,
    /// Its place among the areas the user can move, their own in this order (ArrangeSheet's
    /// `movable`, `moveArea`'s `to`); none for one they can't move.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub movable: Option<Movable>,
    /// Its lists in order.
    pub lists: Vec<Place>,
}

/// An area's place among the user's own areas, for its Move up and Move down.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Movable {
    /// Its index among them (`moveArea`'s `to` is one less or more).
    pub at: u32,
    /// It's the last of them (no Move down; the first, `at` 0, has no Move up).
    pub last: bool,
}

/// An area a list's Move to area offers (`ListMenuItems.svelte` `areaChoices`).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct MoveTarget {
    /// The area's id.
    pub id: String,
    /// Its name; empty: the shell's "Untitled".
    pub name: String,
    /// The list shows there now (checked; picking it does nothing).
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    pub here: bool,
    /// The move changes who sees the list: the shell asks first (AreaMoveDialog).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub ask: Option<AreaAsk>,
}

/// What a list's move into or out of a shared area asks first (the web's AreaMoveDialog).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(tag = "kind", rename_all = "camelCase")]
pub enum AreaAsk {
    /// Into an area shared with others: "Share … ?" (its people get the list); Share moves it.
    Share,
    /// Out of the shared area that shares it: "Stop sharing … ?"; Keep sharing moves it,
    /// Stop sharing moves it and removes the others (`moveToArea`'s `stop`).
    Unshare {
        /// The shared area's name (empty: the shell's "Untitled").
        area: String,
    },
}

/// What Browse shows.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Browse {
    /// The Inbox, when there is one.
    pub inbox: Option<Place>,
    /// The smart views, in the web's order (Notes, Anytime and Someday are the shell's to add or
    /// leave out: Anytime and Someday are hidden, Notes is a device setting).
    pub smart: Vec<Smart>,
    /// The saved filters, in order.
    pub filters: Vec<FilterEntry>,
    /// The areas with their lists.
    pub areas: Vec<AreaEntry>,
    /// There's more than one place for lists: show the areas' headings (`showsAreas`).
    pub headings: bool,
    /// A new list's colour (`freshColor`): the first of the palette's colours the user's lists
    /// and habits have the fewest of (the web picks one of those at random).
    pub fresh_color: String,
    /// The templates New list offers, in order: picking one takes its icon and colour, unless
    /// others were chosen already.
    #[serde(default)]
    pub templates: Vec<TemplateEntry>,
    /// The user's own circle, as others see it (their profile's picture, letters and colour):
    /// the account button's. None until their profile is on this device, and without an account.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub me: Option<super::members::Avatar>,
}

/// `freshColor`: of the palette's colours, the first whose hue `used` has the fewest times (a
/// soft colour shares its vivid twin's hue, a custom hue counts).
#[must_use]
pub fn fresh_color<'a>(used: impl IntoIterator<Item = &'a str>) -> &'static str {
    let mut by_hue: BTreeMap<i64, u32> = BTreeMap::new();
    for hue in used.into_iter().filter_map(hue_of) {
        *by_hue.entry(hue).or_default() += 1;
    }
    let uses = |hue: i64| by_hue.get(&hue).copied().unwrap_or(0);
    PALETTE
        .iter()
        .min_by_key(|(_, hue, _)| uses(*hue))
        .map_or("red", |(name, _, _)| name)
}

/// `dueNow`: of open tasks, those of Today's that are tasks (not notes), and how many of them
/// missed their deadline.
fn due_now<'a>(tasks: impl IntoIterator<Item = &'a Obj>, today: &str) -> Count {
    let (mut late, mut rest) = (0_u32, 0_u32);
    for t in tasks
        .into_iter()
        .filter(|t| t.get("kind").and_then(Value::as_str) == Some("task") && in_today(t, today))
    {
        if missed_deadline(t, today) {
            late = late.saturating_add(1);
        } else {
            rest = rest.saturating_add(1);
        }
    }
    Count { late, today: rest }
}

/// `lateNow`: missed deadlines only.
fn late_now<'a>(tasks: impl IntoIterator<Item = &'a Obj>, today: &str) -> Count {
    Count {
        late: due_now(tasks, today).late,
        today: 0,
    }
}

fn text(o: &Obj, key: &str) -> String {
    o.get(key)
        .and_then(Value::as_str)
        .unwrap_or_default()
        .to_owned()
}

fn truthy(o: &Obj, key: &str) -> bool {
    ensydo_kernel::js::truthy(o.get(key))
}

/// The lists the sidebar lists (`listedList`: not one made for a routine), for `areaGroups`. One the
/// user may only look at is there ([`Place::look_only`]).
pub(crate) fn listed_lists(view: &ViewData) -> Vec<AreaList> {
    view.lists
        .iter()
        .filter_map(|id| view.all_lists.get(id).map(|l| (id, &l.fields)))
        .filter(|(_, f)| !truthy(f, "forRoutine"))
        .map(|(id, f)| AreaList {
            id: id.clone(),
            name: text(f, "name"),
            inbox: truthy(f, "inbox"),
            order: text(f, "order"),
            parent: Some(text(f, "parent")).filter(|p| !p.is_empty()),
            is_area: f.get("kind").and_then(Value::as_str) == Some("area"),
            archived: truthy(f, "archivedAt"),
            deleted: truthy(f, "deletedAt"),
        })
        .collect()
}

/// Whether list `id` is one to add tasks to or move them into (the web's `changeable`): not one made
/// for a routine, nor one the user may only look at.
pub(crate) fn changeable(view: &ViewData, id: &str) -> bool {
    !view
        .all_lists
        .get(id)
        .is_some_and(|l| truthy(&l.fields, "forRoutine") || truthy(&l.fields, "lookOnly"))
}

/// The real lists in the sidebar's order, each with its name as shown in its area
/// (`HabitsPage.svelte` `areaLists`: `sidebarAreas`' lists but the Inbox and the archived ones).
/// `mine`: whether the user owns a list (one they don't, not filed in an area, is Shared with
/// you, last).
pub(crate) fn sidebar_lists(view: &ViewData, mine: &dyn Fn(&str) -> bool) -> Vec<(String, String)> {
    let area_lists = listed_lists(view);
    area_groups(&area_lists, &mut |id| mine(id), &mut |_| false)
        .into_iter()
        .flat_map(|g| g.lists)
        .filter_map(|(i, name)| area_lists.get(i).map(|l| (l, name)))
        .filter(|(l, _)| !l.inbox && !l.archived)
        .map(|(l, name)| (l.id.clone(), name))
        .collect()
}

/// Whether task `t` (as it was or is now) counts on Browse: an open one of Today's (its counts) or
/// assigned to me (whether Assigned shows). A change to tasks that don't, before and after,
/// leaves Browse as it was (its lists change only with list records).
pub(super) fn concerns(cx: &Cx, t: &Obj) -> bool {
    // (Only open tasks count: a list's `open`.)
    let open = !ensydo_kernel::js::truthy(t.get("completedAt"))
        && !ensydo_kernel::js::truthy(t.get("deletedAt"));
    open && ((t.get("kind").and_then(Value::as_str) == Some("task") && in_today(t, &cx.today))
        || cx
            .me
            .as_deref()
            .is_some_and(|me| t.get("assignee").and_then(Value::as_str) == Some(me)))
}

/// Browse's model.
#[must_use]
pub fn build(view: &ViewData, cx: &Cx) -> Browse {
    build_with(view, cx, &[])
}

/// [`build`] with the spaces stored at the last pull: who owns which list, who else is in it.
#[must_use]
pub fn build_with(view: &ViewData, cx: &Cx, spaces: &[SpaceInfo]) -> Browse {
    let today = cx.today.as_str();
    let open_of = |id: &str| -> Vec<&Obj> {
        view.all_lists
            .get(id)
            .into_iter()
            .flat_map(|l| l.open.iter())
            .filter_map(|t| view.tasks.get(t))
            .collect()
    };
    let place = |id: &str, name: String| {
        let fields = view.all_lists.get(id).map(|l| &l.fields);
        let stored = |key: &str| {
            fields
                .and_then(|f| f.get(key))
                .and_then(Value::as_str)
                .filter(|v| !v.is_empty())
                .map(str::to_owned)
        };
        Place {
            id: id.to_owned(),
            name,
            count: late_now(open_of(id), today),
            icon: ListIcon::of(stored("icon").as_deref(), view.inbox.as_deref() == Some(id)),
            icon_stored: stored("icon"),
            color: stored("color"),
            marked: stored("tint").is_some(),
            sections: fields.map(sections_of).unwrap_or_default(),
            look_only: fields.is_some_and(|f| truthy(f, "lookOnly")),
            reach: Reach::Own,
            asks: Vec::new(),
        }
    };

    let all_open: Vec<&Obj> = view.lists.iter().flat_map(|id| open_of(id)).collect();
    let assigned: Vec<&Obj> = match cx.me.as_deref() {
        Some(me) => all_open
            .iter()
            .copied()
            .filter(|t| t.get("assignee").and_then(Value::as_str) == Some(me))
            .collect(),
        None => Vec::new(),
    };
    let mut smart = vec![
        Smart {
            view: SmartKind::Today,
            count: due_now(all_open.iter().copied(), today),
        },
        Smart {
            view: SmartKind::Upcoming,
            count: Count::default(),
        },
    ];
    if !assigned.is_empty() {
        smart.push(Smart {
            view: SmartKind::Assigned,
            count: late_now(assigned.iter().copied(), today),
        });
    }

    let area_lists = listed_lists(view);
    let mine = |id: &str| role_in(spaces, id) == SpaceRole::Owner;
    let groups = area_groups(&area_lists, &mut |id| mine(id), &mut |id| {
        shared_in(spaces, id)
    });
    let nested = nested_lists_of(view);
    // The areas the user can move (`moveArea`): their own, in the sidebar's order.
    let own: Vec<&str> = groups
        .iter()
        .filter_map(|g| g.area.and_then(|i| area_lists.get(i)))
        .map(|a| a.id.as_str())
        .filter(|id| mine(id))
        .collect();
    // Where Arrange drops a list: the areas' groups but "Shared with you" (`None`: no area).
    let drops: Vec<Option<&str>> = groups
        .iter()
        .filter(|g| g.key != ensydo_kernel::areas::SHARED_WITH_YOU)
        .map(|g| {
            g.area
                .and_then(|i| area_lists.get(i))
                .map(|a| a.id.as_str())
        })
        .collect();
    let areas = groups
        .iter()
        .map(|g| {
            let head = g.area.and_then(|i| area_lists.get(i));
            let movable = head
                .and_then(|a| own.iter().position(|x| *x == a.id))
                .map(|at| Movable {
                    at: u32::try_from(at).unwrap_or(u32::MAX),
                    last: at + 1 == own.len(),
                });
            let look = |key: &str| {
                head.and_then(|a| view.all_lists.get(&a.id))
                    .and_then(|l| l.fields.get(key))
                    .and_then(Value::as_str)
                    .filter(|v| !v.is_empty())
                    .map(str::to_owned)
            };
            AreaEntry {
                id: head.map(|a| a.id.clone()),
                name: head.map(|a| a.name.clone()),
                shared: g.key == ensydo_kernel::areas::SHARED_WITH_YOU,
                icon_stored: look("icon"),
                color: look("color"),
                icon: head.map(|_| ListIcon::of(look("icon").as_deref(), false)),
                legacy: g.legacy,
                inside: head
                    .map(|a| {
                        sublists_deep(&nested, &a.id)
                            .into_iter()
                            .map(|l| l.name.clone())
                            .collect()
                    })
                    .unwrap_or_default(),
                mine: head.is_some_and(|a| mine(&a.id)),
                movable,
                lists: g
                    .lists
                    .iter()
                    .filter_map(|(i, name)| {
                        area_lists.get(*i).map(|l| {
                            let here = head.map(|a| a.id.as_str());
                            let (reach, asks) =
                                arrange_reach(view, spaces, &area_lists, &l.id, here, &drops);
                            Place {
                                reach,
                                asks,
                                ..place(&l.id, name.clone())
                            }
                        })
                    })
                    .collect(),
            }
        })
        .collect();

    Browse {
        inbox: view
            .inbox
            .as_deref()
            .map(|id| place(id, list_name(view, id))),
        smart,
        filters: view
            .filters
            .iter()
            .map(|f| FilterEntry {
                id: text(f, "id"),
                name: text(f, "name"),
                icon: ListIcon::of_filter(f.get("icon").and_then(Value::as_str)),
            })
            .collect(),
        areas,
        headings: shows_areas(&groups),
        templates: view
            .templates
            .iter()
            .map(|t| {
                let stored = |v: Option<&Value>| {
                    v.and_then(Value::as_str)
                        .filter(|s| !s.is_empty())
                        .map(str::to_owned)
                };
                TemplateEntry {
                    id: text(t, "id"),
                    name: text(t, "name"),
                    icon: stored(t.get("icon")),
                    color: stored(t.get("content").and_then(|c| c.get("color"))),
                }
            })
            .collect(),
        fresh_color: fresh_color(
            view.lists
                .iter()
                .filter_map(|id| view.all_lists.get(id))
                .filter_map(|l| l.fields.get("color").and_then(Value::as_str))
                .chain(
                    view.habits
                        .iter()
                        .filter_map(|h| h.get("color").and_then(Value::as_str)),
                ),
        )
        .to_owned(),
        me: None,
    }
}

/// Where Arrange may drag list `id`, shown in area `here` (area-drag's `mayGo`), and what its
/// drops into the areas `drops` ask first ([`Place::asks`]).
fn arrange_reach(
    view: &ViewData,
    spaces: &[SpaceInfo],
    area_lists: &[AreaList],
    id: &str,
    here: Option<&str>,
    drops: &[Option<&str>],
) -> (Reach, Vec<DropAsk>) {
    if role_in(spaces, id) != SpaceRole::Owner {
        // Someone else's shared through its area: its owner moves it out.
        let shared_parent = view
            .all_lists
            .get(id)
            .and_then(|l| l.fields.get("sharedParent"))
            .and_then(Value::as_str)
            .filter(|v| !v.is_empty());
        let reach = if shared_parent.is_some() {
            Reach::Stays
        } else {
            Reach::Others
        };
        return (reach, Vec::new());
    }
    let asks = drops
        .iter()
        .filter_map(|to| {
            area_ask(view, spaces, area_lists, id, here, *to).map(|ask| DropAsk {
                area: to.map(str::to_owned),
                ask,
            })
        })
        .collect();
    (Reach::Own, asks)
}

/// What moving list `id`, shown in area `here`, into area `to` (`None`: no area) asks first: the
/// web's `moveToArea` (AreaMoveDialog). Only for a list the user owns that the move takes
/// elsewhere: into an area shared with others that doesn't share it yet "Share … ?"; else, out of
/// the shared area that shares it, "Stop sharing … ?".
fn area_ask(
    view: &ViewData,
    spaces: &[SpaceInfo],
    area_lists: &[AreaList],
    id: &str,
    here: Option<&str>,
    to: Option<&str>,
) -> Option<AreaAsk> {
    let list = view.all_lists.get(id)?;
    // Where the user sees it (`parent`) and the list's own parent (`sharedParent`).
    let text = |key: &str| {
        list.fields
            .get(key)
            .and_then(Value::as_str)
            .filter(|v| !v.is_empty())
    };
    let (parent, shared_parent) = (text("parent"), text("sharedParent"));
    if to == here || parent == to || role_in(spaces, id) != SpaceRole::Owner {
        return None;
    }
    // (Into an area the user may only look at it doesn't go: refused, nothing to ask.)
    if to.is_some_and(|to| role_in(spaces, to) == SpaceRole::Viewer) {
        return None;
    }
    let shared_area = |x: &str| {
        area_lists
            .iter()
            .find(|a| a.id == x && a.is_area && !a.deleted)
            .filter(|a| shared_in(spaces, &a.id))
    };
    if to.and_then(shared_area).is_some() && shared_parent != to {
        return Some(AreaAsk::Share);
    }
    shared_parent
        .and_then(shared_area)
        .map(|a| AreaAsk::Unshare {
            area: a.name.clone(),
        })
}

/// The areas list `id`'s Move to area offers (`ListMenuItems.svelte` `areaChoices`), the one it
/// shows in now marked `here`: every live area, each with the question the web's `moveToArea`
/// asks first when the move changes who sees a list the user owns (AreaMoveDialog: into an area
/// shared with others, or out of the shared area that shares it). None for an area, the Inbox,
/// or a list that's gone. Areas the user may only look at take no list of theirs, so those aren't
/// offered for one (TZUZD20X). `spaces`: the stored roles and members.
#[must_use]
pub fn move_targets(view: &ViewData, spaces: &[SpaceInfo], id: &str) -> Vec<MoveTarget> {
    let Some(list) = view.all_lists.get(id) else {
        return Vec::new();
    };
    let field = |key: &str| list.fields.get(key);
    if field("kind").and_then(Value::as_str) == Some("area")
        || ensydo_kernel::js::truthy(field("inbox"))
        || ensydo_kernel::js::truthy(field("deletedAt"))
    {
        return Vec::new();
    }
    let area_lists = listed_lists(view);
    let mine = |x: &str| role_in(spaces, x) == SpaceRole::Owner;
    let groups = area_groups(&area_lists, &mut |x| mine(x), &mut |x| shared_in(spaces, x));
    let here = groups
        .iter()
        .find(|g| {
            g.lists
                .iter()
                .any(|(i, _)| area_lists.get(*i).is_some_and(|l| l.id == id))
        })
        .and_then(|g| g.area.and_then(|i| area_lists.get(i)))
        .map(|a| a.id.as_str());
    area_lists
        .iter()
        .filter(|a| a.is_area && !a.archived && !a.deleted)
        .filter(|a| {
            !mine(id) || Some(a.id.as_str()) == here || role_in(spaces, &a.id) != SpaceRole::Viewer
        })
        .map(|a| MoveTarget {
            id: a.id.clone(),
            name: a.name.clone(),
            here: Some(a.id.as_str()) == here,
            ask: area_ask(view, spaces, &area_lists, id, here, Some(&a.id)),
        })
        .collect()
}
