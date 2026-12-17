//! Browse, the phone's Places card (`apps/web` `MobileNavMenu.svelte` rendering `SidebarColumn`
//! as `browse`; `nav.svelte.ts` `smartViews`, `dueNow`, `todayDue`, `lateNow`; `areas.svelte.ts`
//! `sidebarAreas` over `packages/core/src/areas.ts` `areaGroups`). Facts only: the shell words
//! the names of the smart views and the area headings.
//!
//! The core doesn't know the spaces' roles or members yet, so every list counts as the user's own
//! (so "Shared with you" stays empty and no area is shared) and an assignee counts as a member of
//! the task's list.

use std::collections::BTreeMap;

use ensydo_kernel::areas::{AreaList, area_groups, shows_areas};
use ensydo_kernel::tasks::{Obj, in_today, missed_deadline};
use ensydo_kernel::view::ViewData;
use serde::{Deserialize, Serialize};
use serde_json::Value;

use super::Cx;
use super::list::{Section, sections_of};
use super::row::list_name;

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
    /// Its sections in their order, for Move to's second step (`MoveToMenu.svelte`).
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub sections: Vec<Section>,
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
}

/// An area (`areas.ts` `AreaGroup`) and its lists.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AreaEntry {
    /// The area's id; `None` for "Shared with you" and the "Personal" one made when needed.
    pub id: Option<String>,
    /// The area's name; `None` for those two (the shell words them).
    pub name: Option<String>,
    /// "Shared with you": lists shared with the user alone.
    pub shared: bool,
    /// Its lists in order.
    pub lists: Vec<Place>,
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
}

/// The palette's colours a new list can get, as `colors.ts` `PALETTE` (not gray), with their hues.
const FRESH: [(&str, u16); 21] = [
    ("red", 25),
    ("orange", 50),
    ("amber", 75),
    ("yellow", 100),
    ("lime", 125),
    ("green", 145),
    ("emerald", 165),
    ("teal", 185),
    ("cyan", 210),
    ("sky", 235),
    ("blue", 255),
    ("indigo", 275),
    ("violet", 290),
    ("purple", 305),
    ("magenta", 330),
    ("pink", 350),
    ("rose", 5),
    ("sand", 75),
    ("sage", 145),
    ("slate", 235),
    ("mauve", 320),
];

/// A stored colour's hue (`parseColor`), none for none, gray or one this version doesn't know.
fn hue_of(color: &str) -> Option<u16> {
    if let Some(&(_, hue)) = FRESH.iter().find(|(name, _)| *name == color) {
        return Some(hue);
    }
    let rest = color.strip_prefix("hue:")?;
    let digits = rest.strip_suffix(":soft").unwrap_or(rest);
    if digits.is_empty() || digits.len() > 3 || !digits.bytes().all(|b| b.is_ascii_digit()) {
        return None;
    }
    let hue: u16 = digits.parse().ok()?;
    // `snap`: to the nearest step of 5, within 0–359.
    Some(((hue + 2) / 5 * 5) % 360)
}

/// `freshColor`: of the palette's colours, the first whose hue `used` has the fewest times (a
/// soft colour shares its vivid twin's hue, a custom hue counts).
#[must_use]
pub fn fresh_color<'a>(used: impl IntoIterator<Item = &'a str>) -> &'static str {
    let mut by_hue: BTreeMap<u16, u32> = BTreeMap::new();
    for hue in used.into_iter().filter_map(hue_of) {
        *by_hue.entry(hue).or_default() += 1;
    }
    let uses = |hue: u16| by_hue.get(&hue).copied().unwrap_or(0);
    FRESH
        .iter()
        .min_by_key(|(_, hue)| uses(*hue))
        .map_or("red", |(name, _)| name)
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

/// The lists the sidebar lists (`listedList`: not one made for a routine; the core doesn't know
/// the watched ones), for `areaGroups`.
fn listed_lists(view: &ViewData) -> Vec<AreaList> {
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
            sections: fields.map(sections_of).unwrap_or_default(),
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
    let groups = area_groups(&area_lists, &mut |_| true, &mut |_| false);
    let areas = groups
        .iter()
        .map(|g| {
            let head = g.area.and_then(|i| area_lists.get(i));
            AreaEntry {
                id: head.map(|a| a.id.clone()),
                name: head.map(|a| a.name.clone()),
                shared: g.key == ensydo_kernel::areas::SHARED_WITH_YOU,
                lists: g
                    .lists
                    .iter()
                    .filter_map(|(i, name)| area_lists.get(*i).map(|l| place(&l.id, name.clone())))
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
            })
            .collect(),
        areas,
        headings: shows_areas(&groups),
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
    }
}
