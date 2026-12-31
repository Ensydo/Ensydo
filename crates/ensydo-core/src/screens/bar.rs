//! The phone bar's four places and the picker that sets one (feature `views.phone-bar`):
//! `apps/web` `mobile-nav/bar-slots.svelte.ts` (`placesOf`, `withSlot`, `DEFAULTS`, `SLOT_COUNT`,
//! `BAR_TOOLS`) and `mobile-nav/items.svelte.ts` (`slotItem`, `opens`, `slotLayout`), over
//! Browse's places ([`super::browse`]). Facts only: the shell words the views and the tools.
//!
//! The stored places live on the device, so they come in the key, with what the shell can open.

use ensydo_kernel::view::ViewData;
use ensydo_types::protocol::SpaceInfo;
use serde::{Deserialize, Serialize};
use serde_json::Value;

use super::Cx;
use super::browse::{self, AreaEntry, Browse, ListIcon, Place, SmartKind};

/// `bar-slots.svelte.ts` `SEARCH_SLOT`: the bar's Search button as a place's value.
pub const SEARCH_SLOT: &str = "search";

/// `bar-slots.svelte.ts` `DEFAULTS`: what each place opens until another is picked (or its list
/// is gone). A bar stored with three places gets Routines as its fourth.
pub const DEFAULTS: [&str; 4] = ["inbox", "today", SEARCH_SLOT, "habits"];

/// `bar-slots.svelte.ts` `SLOT_COUNT`: how many places the bar has.
pub const SLOT_COUNT: usize = DEFAULTS.len();

/// `bar-slots.svelte.ts` `BAR_TOOLS`: the tools a place can open.
pub const BAR_TOOLS: [&str; 4] = ["habits", "calendar", "updates", "history"];

/// The smart views every shell opens, in the web's order around the optional ones
/// (`nav.svelte.ts` `smartViews`).
const VIEWS: [&str; 4] = ["today", "upcoming", "anytime", "someday"];

/// `bar-slots.svelte.ts` `slotDefault`: what slot `i` opens until another is picked.
#[must_use]
pub fn slot_default(i: usize) -> &'static str {
    DEFAULTS.get(i).copied().unwrap_or("inbox")
}

/// `bar-slots.svelte.ts` `placesOf`: what each place opens, from the stored values: its stored
/// value, or (none stored, it doesn't open anything, or an earlier place holds the same) a
/// default no other place holds, its own first. Always [`SLOT_COUNT`] values. (Ported tests:
/// `bar-slots.test.ts`.)
#[must_use]
pub fn places_of(saved: &[String], opens: &dyn Fn(&str) -> bool) -> Vec<String> {
    let stored: Vec<Option<&str>> = (0..SLOT_COUNT)
        .map(|i| saved.get(i).map(String::as_str))
        .collect();
    let kept: Vec<Option<&str>> = stored
        .iter()
        .enumerate()
        .map(|(i, v)| {
            v.filter(|v| stored.iter().position(|s| *s == Some(*v)) == Some(i) && opens(v))
        })
        .collect();
    let mut out: Vec<String> = Vec::with_capacity(SLOT_COUNT);
    for (i, v) in kept.iter().enumerate() {
        let own = slot_default(i);
        let pick = v.unwrap_or_else(|| {
            std::iter::once(own)
                .chain(DEFAULTS)
                .find(|d| !kept.contains(&Some(*d)) && !out.iter().any(|o| o == d))
                .unwrap_or(own)
        });
        out.push(pick.to_owned());
    }
    out
}

/// `bar-slots.svelte.ts` `withSlot`: what setting place `i` to `value` stores; a value another
/// place holds swaps the two.
#[must_use]
pub fn with_slot(
    saved: &[String],
    i: usize,
    value: &str,
    opens: &dyn Fn(&str) -> bool,
) -> Vec<String> {
    let mut next = places_of(saved, opens);
    let here = next.get(i).cloned();
    if let Some(other) = next
        .iter()
        .enumerate()
        .position(|(n, v)| n != i && v == value)
        && let (Some(slot), Some(here)) = (next.get_mut(other), here)
    {
        *slot = here;
    }
    if let Some(slot) = next.get_mut(i) {
        value.clone_into(slot);
    }
    next
}

/// What a place opens.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum ChoiceKind {
    /// The Inbox (`inbox`, or the Inbox list's id).
    Inbox,
    /// A smart view (`today`, `upcoming`, `anytime`, `someday`, `assigned`, `notes`).
    View,
    /// A tool ([`BAR_TOOLS`]).
    Tool,
    /// The bar's Search button.
    Search,
    /// A saved filter (`filter:<id>`).
    Filter,
    /// A list.
    List,
    /// An area's page.
    Area,
}

/// A place: what a bar slot or a picker row opens (`items.svelte.ts` `slotItem`).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Choice {
    /// Its value as stored.
    pub value: String,
    /// What it is.
    pub kind: ChoiceKind,
    /// A list's, area's or filter's name; `None` for the others (the shell words them).
    pub name: Option<String>,
    /// Its icon: a list's and the Inbox's, a filter's, an area's own; `None` for the others (an
    /// area without one draws the shell's area icon).
    pub icon: Option<ListIcon>,
    /// A list's colour as stored.
    pub color: Option<String>,
}

/// A heading in the picker: an area that isn't a place of its own (Personal, Shared with you, a
/// list from before areas).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Heading {
    /// Its name; `None` for Personal and Shared with you (the shell words them).
    pub name: Option<String>,
    /// Shared with you.
    pub shared: bool,
}

/// The picker's groups, a hairline between them.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum Group {
    /// The Inbox and the smart views.
    Views,
    /// The saved filters.
    Filters,
    /// Search and the tools.
    Tools,
    /// The areas and their lists.
    Lists,
}

/// A row of the picker (`items.svelte.ts` `slotLayout`): a choice or a heading.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Row {
    /// What it opens; `None` for a heading.
    pub choice: Option<Choice>,
    /// Its heading; `None` for a choice.
    pub heading: Option<Heading>,
    /// Its group.
    pub group: Group,
    /// 0, or 1 for a list under its area or heading.
    pub depth: u8,
    /// It can be one of Browse's favourites (a heading: it has places that can be): not what the
    /// phone always has one tap away ([`ALWAYS_NEAR`]).
    pub favourite: bool,
}

/// The bar's model.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Bar {
    /// What the places open, [`SLOT_COUNT`] of them (`placesOf`).
    pub places: Vec<Choice>,
    /// What a place can be set to, in the picker's order (`slotLayout`).
    pub choices: Vec<Row>,
    /// A place slid right (`items.svelte.ts` `peekItems`): the Inbox and the smart views no place
    /// opens, in the picker's order.
    pub peek: Vec<Choice>,
    /// Search slid left (`items.svelte.ts` `recentItems`): the places opened last on this
    /// device that are still there (lists with the Inbox, smart views, saved filters), newest
    /// first, not the one shown, at most [`RECENT_LISTS`].
    pub recent: Vec<Choice>,
    /// Browse's favourites that still open something here, in their order, at most
    /// [`FAVOURITES`]; not what the phone always has near ([`ALWAYS_NEAR`]).
    pub favourites: Vec<Choice>,
}

/// How many favourites Browse shows (`browse-row.svelte.ts` `CELL_COUNT`).
pub const FAVOURITES: usize = 5;

/// What the new phone navigation always has one tap away, in its bar, on Browse's tiles or in its
/// search field: never a favourite, it would show twice (as `browse-row.svelte.ts` `rowOf` leaves
/// out what the pill opens).
const ALWAYS_NEAR: [&str; 6] = [
    "inbox",
    "today",
    "upcoming",
    SEARCH_SLOT,
    "habits",
    "calendar",
];

/// `nav.svelte.ts` `RECENT_LISTS`: how many recent places Search slid left offers.
pub const RECENT_LISTS: usize = 3;

/// The places opened last on this device, as the shell keeps them (`ensydo:recent-lists`).
#[derive(Debug, Clone, Copy, Default)]
pub struct Recent<'a> {
    /// Newest first: a list's or the Inbox's id, a smart view, `filter:<id>`.
    pub ids: &'a [String],
    /// The place shown, left out.
    pub current: Option<&'a str>,
}

/// What the bar reads of Browse, and of the records Browse doesn't carry (a list's own name, an
/// area's icon, a filter's icon).
struct Places<'a> {
    browse: &'a Browse,
    view: Option<&'a ViewData>,
    opens: &'a [String],
}

impl Places<'_> {
    fn can(&self, kind: &str) -> bool {
        self.opens.iter().any(|o| o == kind)
    }

    fn assigned(&self) -> bool {
        self.can("assigned")
            && self
                .browse
                .smart
                .iter()
                .any(|s| s.view == SmartKind::Assigned)
    }

    fn fields(&self, id: &str) -> Option<&serde_json::Map<String, Value>> {
        self.view
            .and_then(|v| v.all_lists.get(id))
            .map(|l| &l.fields)
    }

    fn stored(&self, id: &str, key: &str) -> Option<String> {
        self.fields(id)
            .and_then(|f| f.get(key))
            .and_then(Value::as_str)
            .map(str::to_owned)
    }

    /// The areas that are places of their own (not a list from before areas, whose group's first
    /// list is itself).
    fn own_area(a: &AreaEntry) -> Option<&str> {
        let id = a.id.as_deref()?;
        (a.lists.first().map(|l| l.id.as_str()) != Some(id)).then_some(id)
    }

    fn list(&self, id: &str) -> Option<&Place> {
        self.browse
            .areas
            .iter()
            .flat_map(|a| a.lists.iter())
            .find(|l| l.id == id)
    }

    /// `slotItem`: what value `v` opens, whatever the shell can open.
    fn choice(&self, v: &str) -> Option<Choice> {
        let plain = |kind| Choice {
            value: v.to_owned(),
            kind,
            name: None,
            icon: None,
            color: None,
        };
        let inbox = self.browse.inbox.as_ref();
        if v == "inbox" || inbox.is_some_and(|i| i.id == v) {
            return Some(Choice {
                icon: Some(ListIcon::of(None, true)),
                color: inbox.and_then(|i| i.color.clone()),
                ..plain(ChoiceKind::Inbox)
            });
        }
        if v == SEARCH_SLOT {
            return Some(plain(ChoiceKind::Search));
        }
        if BAR_TOOLS.contains(&v) {
            return Some(plain(ChoiceKind::Tool));
        }
        if let Some(area) = self
            .browse
            .areas
            .iter()
            .filter(|a| Self::own_area(a) == Some(v))
            .find_map(|a| a.id.as_ref())
        {
            let name = self
                .browse
                .areas
                .iter()
                .find(|a| a.id.as_ref() == Some(area))
                .and_then(|a| a.name.clone());
            return Some(Choice {
                name: Some(name.unwrap_or_default()),
                icon: self
                    .stored(area, "icon")
                    .filter(|i| !i.is_empty())
                    .map(|i| ListIcon::of(Some(&i), false)),
                ..plain(ChoiceKind::Area)
            });
        }
        if let Some(l) = self.list(v) {
            return Some(Choice {
                name: Some(self.stored(v, "name").unwrap_or_else(|| l.name.clone())),
                icon: Some(l.icon.clone()),
                color: l.color.clone(),
                ..plain(ChoiceKind::List)
            });
        }
        if VIEWS.contains(&v) || v == "notes" || v == "assigned" {
            return Some(plain(ChoiceKind::View));
        }
        let f = v
            .strip_prefix("filter:")
            .and_then(|id| self.browse.filters.iter().find(|f| f.id == id))?;
        let icon = self
            .view
            .and_then(|view| {
                view.filters
                    .iter()
                    .find(|x| x.get("id").and_then(Value::as_str) == Some(f.id.as_str()))
            })
            .and_then(|x| x.get("icon"))
            .and_then(Value::as_str)
            .filter(|i| !i.is_empty())
            .unwrap_or("lucide:list-filter");
        Some(Choice {
            name: Some(f.name.clone()),
            icon: Some(ListIcon::of(Some(icon), false)),
            ..plain(ChoiceKind::Filter)
        })
    }

    /// `items.svelte.ts` `opens`: whether value `v` opens something this shell can open (the
    /// Inbox does, even before it's read).
    fn opens(&self, v: &str) -> bool {
        if v == "inbox" || v == SEARCH_SLOT || VIEWS.contains(&v) {
            return true;
        }
        match v {
            "notes" => return self.can("notes"),
            "assigned" => return self.assigned(),
            _ => {}
        }
        if BAR_TOOLS.contains(&v) {
            return self.can(v);
        }
        if v.starts_with("filter:") {
            return self.can("filter") && self.choice(v).is_some();
        }
        self.choice(v).is_some()
    }

    /// The Inbox (once it's read) and the smart views this shell opens, in the picker's order.
    fn views(&self) -> Vec<&'static str> {
        let mut views: Vec<&str> = vec!["inbox", "today", "upcoming"];
        if self.can("notes") {
            views.push("notes");
        }
        views.extend(["anytime", "someday"]);
        if self.assigned() {
            views.push("assigned");
        }
        views.retain(|v| *v != "inbox" || self.browse.inbox.is_some());
        views
    }

    /// `items.svelte.ts` `recentItems`: what each recent value opens, when it's a list, the Inbox,
    /// a smart view or a saved filter this shell opens; not the one shown.
    fn recent(&self, recent: &Recent<'_>) -> Vec<Choice> {
        let shown = recent.current.and_then(|v| self.choice(v));
        let mut out: Vec<Choice> = Vec::new();
        for id in recent.ids {
            if !self.opens(id) {
                continue;
            }
            let Some(c) = self.choice(id) else { continue };
            if shown.as_ref().is_some_and(|s| same(s, &c)) {
                continue;
            }
            let kept = matches!(
                c.kind,
                ChoiceKind::Inbox | ChoiceKind::List | ChoiceKind::View | ChoiceKind::Filter
            );
            // (The Inbox stored both ways counts once.)
            if kept && !out.iter().any(|o| o.kind == c.kind && same(o, &c)) {
                out.push(c);
            }
        }
        out.truncate(RECENT_LISTS);
        out
    }

    /// `items.svelte.ts` `slotLayout`, each value as `slotItem` shows it (one that opens nothing
    /// here is left out).
    fn layout(&self) -> Vec<Row> {
        let row = |choice: Option<Choice>, group, depth| {
            choice.map(|c| Row {
                favourite: can_be_favourite(&c),
                choice: Some(c),
                heading: None,
                group,
                depth,
            })
        };
        let mut out: Vec<Row> = self
            .views()
            .into_iter()
            .filter_map(|v| row(self.choice(v), Group::Views, 0))
            .collect();
        if self.can("filter") {
            out.extend(
                self.browse.filters.iter().filter_map(|f| {
                    row(self.choice(&format!("filter:{}", f.id)), Group::Filters, 0)
                }),
            );
        }
        out.extend(
            std::iter::once(SEARCH_SLOT)
                .chain(BAR_TOOLS.into_iter().filter(|t| self.can(t)))
                .filter_map(|v| row(self.choice(v), Group::Tools, 0)),
        );
        // (Every area of the user's own is a place, even the only one; a built-in group is a
        // heading only beside others.)
        let many = self.browse.areas.len() > 1;
        for area in &self.browse.areas {
            let head = if let Some(id) = Self::own_area(area) {
                row(self.choice(id), Group::Lists, 0)
            } else if many {
                Some(Row {
                    choice: None,
                    heading: Some(Heading {
                        name: area.name.clone(),
                        shared: area.shared,
                    }),
                    group: Group::Lists,
                    depth: 0,
                    favourite: !area.lists.is_empty(),
                })
            } else {
                None
            };
            let depth = u8::from(head.is_some());
            out.extend(head);
            out.extend(
                area.lists
                    .iter()
                    .filter_map(|l| row(self.choice(&l.id), Group::Lists, depth)),
            );
        }
        out
    }

    /// The stored favourites that open something here, each once.
    fn favourites(&self, stored: &[String]) -> Vec<Choice> {
        let mut out: Vec<Choice> = Vec::new();
        for c in stored
            .iter()
            .filter(|v| self.opens(v))
            .filter_map(|v| self.choice(v))
        {
            if can_be_favourite(&c) && !out.iter().any(|o| same(o, &c)) {
                out.push(c);
            }
        }
        out.truncate(FAVOURITES);
        out
    }

    fn bar(&self, slots: &[String], recent: &Recent<'_>, favourites: &[String]) -> Bar {
        let places: Vec<Choice> = places_of(slots, &|v| self.opens(v))
            .iter()
            .enumerate()
            .filter_map(|(i, v)| self.choice(v).or_else(|| self.choice(slot_default(i))))
            .collect();
        let peek = self
            .views()
            .into_iter()
            .filter_map(|v| self.choice(v))
            .filter(|c| !places.iter().any(|p| same(p, c)))
            .collect();
        Bar {
            peek,
            recent: self.recent(recent),
            favourites: self.favourites(favourites),
            places,
            choices: self.layout(),
        }
    }
}

/// Whether [`Bar::favourites`] may have it ([`ALWAYS_NEAR`]).
fn can_be_favourite(c: &Choice) -> bool {
    c.kind != ChoiceKind::Inbox && !ALWAYS_NEAR.contains(&c.value.as_str())
}

/// Whether two choices open the same place (`slotTarget`: the Inbox as `inbox` or by its id).
fn same(a: &Choice, b: &Choice) -> bool {
    a.value == b.value || (a.kind == ChoiceKind::Inbox && b.kind == ChoiceKind::Inbox)
}

/// The bar's model from Browse's: the places the stored `slots` open and the picker's rows, for a
/// shell that `opens` these optional kinds (`habits`, `calendar`, `updates`, `history`, `filter`,
/// `assigned`, `notes`). `view` gives what Browse doesn't carry (a list's own name, an area's and
/// a filter's icon); `recent` gives Search slid left its places, `favourites` are Browse's as stored.
#[must_use]
pub fn from_browse(
    browse: &Browse,
    view: Option<&ViewData>,
    slots: &[String],
    opens: &[String],
    recent: &Recent<'_>,
    favourites: &[String],
) -> Bar {
    Places {
        browse,
        view,
        opens,
    }
    .bar(slots, recent, favourites)
}

/// The bar's model; `spaces` as [`browse::build_with`] takes them.
#[must_use]
pub fn build(
    view: &ViewData,
    cx: &Cx,
    spaces: &[SpaceInfo],
    slots: &[String],
    opens: &[String],
    recent: &Recent<'_>,
    favourites: &[String],
) -> Bar {
    let browse = browse::build_with(view, cx, spaces);
    from_browse(&browse, Some(view), slots, opens, recent, favourites)
}

#[cfg(test)]
mod tests {
    use super::super::browse::{Count, FilterEntry, Smart};
    use super::*;

    fn s(v: &[&str]) -> Vec<String> {
        v.iter().map(|x| (*x).to_owned()).collect()
    }

    fn all(_: &str) -> bool {
        true
    }

    fn place(id: &str, name: &str) -> Place {
        Place {
            id: id.into(),
            name: name.into(),
            count: Count::default(),
            icon: ListIcon::of(None, false),
            icon_stored: None,
            color: None,
            marked: false,
            sections: Vec::new(),
            look_only: false,
            reach: browse::Reach::Own,
            asks: Vec::new(),
        }
    }

    fn browse() -> Browse {
        Browse {
            inbox: Some(place("in", "Inbox")),
            smart: vec![
                Smart {
                    view: SmartKind::Today,
                    count: Count::default(),
                },
                Smart {
                    view: SmartKind::Upcoming,
                    count: Count::default(),
                },
            ],
            filters: vec![FilterEntry {
                id: "f1".into(),
                name: "Urgent".into(),
                icon: ListIcon::of_filter(None),
            }],
            areas: vec![
                AreaEntry {
                    id: Some("home".into()),
                    name: Some("Home".into()),
                    shared: false,
                    lists: vec![place("garden", "Garden"), place("chores", "Chores")],
                    ..Default::default()
                },
                AreaEntry {
                    id: None,
                    name: None,
                    shared: true,
                    lists: vec![place("trip", "Trip")],
                    ..Default::default()
                },
            ],
            headings: true,
            fresh_color: "red".into(),
            templates: Vec::new(),
            me: None,
        }
    }

    fn values(bar: &Bar) -> Vec<&str> {
        bar.places.iter().map(|c| c.value.as_str()).collect()
    }

    // bar-slots.test.ts
    #[test]
    fn opens_inbox_today_search_routines_by_default() {
        assert_eq!(SLOT_COUNT, 4);
        assert_eq!(
            places_of(&s(&["inbox", "today"]), &all),
            s(&["inbox", "today", "search", "habits"])
        );
    }

    #[test]
    fn gives_a_bar_stored_with_three_places_routines_as_its_fourth() {
        assert_eq!(
            places_of(&s(&["today", "calendar", "search"]), &all),
            s(&["today", "calendar", "search", "habits"])
        );
    }

    #[test]
    fn gives_the_fourth_another_default_when_routines_is_in_the_bar_already() {
        assert_eq!(
            places_of(&s(&["habits", "calendar", "search"]), &all),
            s(&["habits", "calendar", "search", "inbox"])
        );
    }

    #[test]
    fn picks_for_the_fourth_place_swapping_with_the_place_that_held_it() {
        assert_eq!(
            with_slot(&s(&["inbox", "today"]), 3, "today", &all),
            s(&["inbox", "habits", "search", "today"])
        );
    }

    #[test]
    fn a_repeated_or_closed_value_takes_a_default() {
        assert_eq!(
            places_of(&s(&["today", "today", "gone"]), &|v| v != "gone"),
            s(&["today", "inbox", "search", "habits"])
        );
    }

    #[test]
    fn the_picker_lists_views_filters_tools_then_lists_by_area() {
        let bar = from_browse(
            &browse(),
            None,
            &[],
            &s(&["habits", "calendar", "filter", "assigned"]),
            &Recent::default(),
            &[],
        );
        let rows: Vec<(String, Group, u8)> = bar
            .choices
            .iter()
            .map(|r| {
                let what = match (&r.choice, &r.heading) {
                    (Some(c), _) => c.value.clone(),
                    (None, Some(h)) => format!("heading:{}", h.shared),
                    (None, None) => String::new(),
                };
                (what, r.group, r.depth)
            })
            .collect();
        let want = |v: &str, g, d| (v.to_owned(), g, d);
        assert_eq!(
            rows,
            vec![
                want("inbox", Group::Views, 0),
                want("today", Group::Views, 0),
                want("upcoming", Group::Views, 0),
                want("anytime", Group::Views, 0),
                want("someday", Group::Views, 0),
                // (No one assigned anything to me: no Assigned, though the shell opens it.)
                want("filter:f1", Group::Filters, 0),
                want("search", Group::Tools, 0),
                want("habits", Group::Tools, 0),
                want("calendar", Group::Tools, 0),
                want("home", Group::Lists, 0),
                want("garden", Group::Lists, 1),
                want("chores", Group::Lists, 1),
                want("heading:true", Group::Lists, 0),
                want("trip", Group::Lists, 1),
            ]
        );
        let home = bar.choices.iter().find_map(|r| {
            r.choice
                .as_ref()
                .filter(|c| c.value == "home")
                .map(|c| (c.kind, c.name.clone()))
        });
        assert_eq!(home, Some((ChoiceKind::Area, Some("Home".into()))));
    }

    #[test]
    fn a_lone_built_in_group_has_no_heading_and_notes_assigned_show_when_opened() {
        let mut b = browse();
        b.areas.remove(0);
        b.smart.push(Smart {
            view: SmartKind::Assigned,
            count: Count::default(),
        });
        let bar = from_browse(
            &b,
            None,
            &[],
            &s(&["notes", "assigned"]),
            &Recent::default(),
            &[],
        );
        let values: Vec<(&str, u8)> = bar
            .choices
            .iter()
            .filter_map(|r| r.choice.as_ref().map(|c| (c.value.as_str(), r.depth)))
            .collect();
        assert_eq!(
            values,
            vec![
                ("inbox", 0),
                ("today", 0),
                ("upcoming", 0),
                ("notes", 0),
                ("anytime", 0),
                ("someday", 0),
                ("assigned", 0),
                ("search", 0),
                ("trip", 0),
            ]
        );
        assert!(bar.choices.iter().all(|r| r.heading.is_none()));
    }

    #[test]
    fn a_place_whose_list_is_gone_or_kind_isnt_opened_falls_back() {
        let slots = s(&["garden", "calendar", "filter:f1", "gone"]);
        let bar = from_browse(
            &browse(),
            None,
            &slots,
            &s(&["habits"]),
            &Recent::default(),
            &[],
        );
        // garden stays; calendar and the filter aren't opened here; the gone list neither.
        assert_eq!(values(&bar), vec!["garden", "today", "search", "habits"]);
        let garden = bar.places.first().cloned();
        assert_eq!(
            garden,
            Some(Choice {
                value: "garden".into(),
                kind: ChoiceKind::List,
                name: Some("Garden".into()),
                icon: Some(ListIcon::of(None, false)),
                color: None,
            })
        );
        let mut b = browse();
        b.areas.clear();
        let bar = from_browse(
            &b,
            None,
            &slots,
            &s(&["habits", "calendar", "filter"]),
            &Recent::default(),
            &[],
        );
        assert_eq!(
            values(&bar),
            vec!["inbox", "calendar", "filter:f1", "habits"]
        );
        assert_eq!(bar.places.len(), SLOT_COUNT);
    }

    #[test]
    fn kinds_of_the_default_places() {
        let bar = from_browse(&browse(), None, &[], &[], &Recent::default(), &[]);
        let kinds: Vec<ChoiceKind> = bar.places.iter().map(|c| c.kind).collect();
        assert_eq!(
            kinds,
            vec![
                ChoiceKind::Inbox,
                ChoiceKind::View,
                ChoiceKind::Search,
                ChoiceKind::Tool
            ]
        );
        // (The shell can't open Routines: the tool isn't in the picker, though placesOf's default
        // still names it.)
        assert!(
            bar.choices
                .iter()
                .all(|r| r.choice.as_ref().is_none_or(|c| c.value != "habits"))
        );
    }

    #[test]
    fn the_key_reads_and_writes_as_the_shell_sends_it() {
        let json = r#"{"screen":"bar","slots":["inbox","today","search","habits"],"opens":["habits","calendar"]}"#;
        let key: super::super::ScreenKey = serde_json::from_str(json).unwrap();
        assert_eq!(
            key,
            super::super::ScreenKey::Bar {
                slots: s(&["inbox", "today", "search", "habits"]),
                opens: s(&["habits", "calendar"]),
                recent: Vec::new(),
                current: None,
                favourites: Vec::new(),
            }
        );
        assert_eq!(serde_json::to_string(&key).unwrap(), json);
        let bare: super::super::ScreenKey = serde_json::from_str(r#"{"screen":"bar"}"#).unwrap();
        assert_eq!(
            bare,
            super::super::ScreenKey::Bar {
                slots: Vec::new(),
                opens: Vec::new(),
                recent: Vec::new(),
                current: None,
                favourites: Vec::new(),
            }
        );
    }

    fn peek(bar: &Bar) -> Vec<&str> {
        bar.peek.iter().map(|c| c.value.as_str()).collect()
    }

    #[test]
    fn a_place_slid_right_offers_the_inbox_and_smart_views_no_place_opens() {
        let bar = from_browse(&browse(), None, &[], &[], &Recent::default(), &[]);
        assert_eq!(values(&bar), ["inbox", "today", "search", "habits"]);
        assert_eq!(peek(&bar), ["upcoming", "anytime", "someday"]);
        // The Inbox stored by its id is the Inbox too.
        let bar = from_browse(
            &browse(),
            None,
            &s(&["in", "anytime", "search", "garden"]),
            &[],
            &Recent::default(),
            &[],
        );
        assert_eq!(peek(&bar), ["today", "upcoming", "someday"]);
    }

    #[test]
    fn search_slid_left_offers_the_recent_places_still_there_not_the_one_shown() {
        let recent = s(&[
            "garden",
            "today",
            "gone",
            "home",
            "search",
            "in",
            "filter:f1",
            "trip",
        ]);
        let bar = from_browse(
            &browse(),
            None,
            &[],
            &s(&["filter"]),
            &Recent {
                ids: &recent,
                current: Some("today"),
            },
            &[],
        );
        let got: Vec<(&str, ChoiceKind)> = bar
            .recent
            .iter()
            .map(|c| (c.value.as_str(), c.kind))
            .collect();
        // (A gone list, an area and Search aren't recent places; three at most.)
        assert_eq!(
            got,
            [
                ("garden", ChoiceKind::List),
                ("in", ChoiceKind::Inbox),
                ("filter:f1", ChoiceKind::Filter),
            ]
        );
        // The Inbox shown, by either name, is left out.
        let bar = from_browse(
            &browse(),
            None,
            &[],
            &[],
            &Recent {
                ids: &s(&["in", "today"]),
                current: Some("inbox"),
            },
            &[],
        );
        let got: Vec<&str> = bar.recent.iter().map(|c| c.value.as_str()).collect();
        assert_eq!(got, ["today"]);
        // A filter this shell can't open is left out.
        let bar = from_browse(
            &browse(),
            None,
            &[],
            &[],
            &Recent {
                ids: &recent,
                current: None,
            },
            &[],
        );
        let got: Vec<&str> = bar.recent.iter().map(|c| c.value.as_str()).collect();
        assert_eq!(got, ["garden", "today", "in"]);
    }

    #[test]
    fn the_key_carries_the_recent_places_and_the_one_shown() {
        let json =
            r#"{"screen":"bar","slots":[],"opens":[],"recent":["in","today"],"current":"in"}"#;
        let key: super::super::ScreenKey = serde_json::from_str(json).unwrap();
        assert_eq!(
            key,
            super::super::ScreenKey::Bar {
                slots: Vec::new(),
                opens: Vec::new(),
                recent: s(&["in", "today"]),
                current: Some("in".into()),
                favourites: Vec::new(),
            }
        );
        assert_eq!(serde_json::to_string(&key).unwrap(), json);
    }

    #[test]
    fn the_favourites_keep_their_order_and_leave_out_what_is_gone_or_always_near() {
        let stored = s(&[
            "trip", "gone", "today", "in", "habits", "home", "trip", "garden",
        ]);
        let bar = from_browse(&browse(), None, &[], &[], &Recent::default(), &stored);
        let got: Vec<&str> = bar.favourites.iter().map(|c| c.value.as_str()).collect();
        assert_eq!(got, ["trip", "home", "garden"]);
        // Five at most.
        let mut b = browse();
        if let Some(a) = b.areas.first_mut() {
            a.lists = (0..7).map(|n| place(&format!("l{n}"), "A list")).collect();
        }
        let stored: Vec<String> = (0..7).map(|n| format!("l{n}")).collect();
        let bar = from_browse(&b, None, &[], &[], &Recent::default(), &stored);
        assert_eq!(bar.favourites.len(), FAVOURITES);
    }

    #[test]
    fn the_picker_says_what_can_be_a_favourite() {
        let bar = from_browse(
            &browse(),
            None,
            &[],
            &s(&["habits", "calendar", "filter"]),
            &Recent::default(),
            &[],
        );
        let can: Vec<&str> = bar
            .choices
            .iter()
            .filter(|r| r.favourite)
            .map(|r| r.choice.as_ref().map_or("heading", |c| c.value.as_str()))
            .collect();
        assert_eq!(
            can,
            [
                "anytime",
                "someday",
                "filter:f1",
                "home",
                "garden",
                "chores",
                "heading",
                "trip"
            ]
        );
    }
}
