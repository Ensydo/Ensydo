//! Which routines the Routines page shows (`HabitShowTree.svelte`, the sidebar in Routines and
//! the phone's Layers sheet; `workspace/habits.svelte.ts` `HabitUi`'s switches): Relevant today
//! and a switch per kind first, then the user's categories (none, Shared with me), then the
//! places: Only me, the areas with their lists as the sidebar has them, Shared with people. Each
//! row is a switch with "Show only this" and a solo (a mixer's S: while any row of its kind is
//! soloed, only the soloed ones show, several adding up).
//!
//! What a tap changes is worked out here and handed to the shell as a [`LayerAct`]: the settings
//! record's `habitsHidden` (synced, written by [`crate::features::routine::Event::Shown`]) and
//! this device's solos and kinds switched off (the web's `prefs.habitsSolo`,
//! `prefs.habitKindsHidden`), which the shell keeps and puts in the page's
//! [`super::routines_page::RoutinesLook`].

use std::collections::BTreeSet;

use ensydo_kernel::areas::{SHARED_WITH_YOU, area_groups, shows_areas};
use ensydo_kernel::view::ViewData;
use serde::{Deserialize, Serialize};

use super::browse::{ListIcon, listed_lists};
use super::calendar_layers::Changes;

/// Every kind there is, in the sidebar's order (`ROUTINE_KINDS`).
pub const KINDS: [&str; 3] = ["build", "avoid", "chore"];

/// What a tap on a row changes.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct LayerAct {
    /// The settings record's `habitsHidden`: the keys shown again and hidden (sent back in
    /// [`crate::features::routine::Event::Shown`] when either has any).
    pub hidden: Changes,
    /// This device's soloed rows after it; none: as they are.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub solo: Option<Vec<String>>,
    /// This device's kinds switched off after it; none: as they are.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub kinds_hidden: Option<Vec<String>>,
}

/// A row's mark (`{"mark":"list",…}`): the shell draws it and words the rows without a name.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(
    tag = "mark",
    rename_all = "camelCase",
    rename_all_fields = "camelCase"
)]
pub enum LayerMark {
    /// A kind of routine (`build`, `avoid`, `chore`): its look and name.
    Kind {
        /// The kind.
        kind: String,
    },
    /// One of the user's categories (its name is the row's).
    Category,
    /// Routines without a category ("No category").
    NoCategory,
    /// Routines others shared with the user, not filed in a category of theirs.
    SharedWithMe,
    /// The user's own routines (Only me).
    Mine,
    /// An area's heading: its switch is all its lists'. `shared`: "Shared with you" (the shell
    /// words it, as the area without a name: "Personal").
    Area {
        /// "Shared with you".
        shared: bool,
    },
    /// A list: its icon and colour, as in the sidebar.
    List {
        /// Its icon.
        icon: ListIcon,
        /// Its colour as stored.
        color: Option<String>,
    },
    /// The lists made for a routine (Shared with people).
    People,
}

/// One row.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct LayerRow {
    /// Its key (`kind:<kind>`, `cat:<id>`, `cat:`, `cat:shared`, `mine`, `list:<id>`, `people`;
    /// an area's heading `area:<key>`), unique on the page.
    pub key: String,
    /// Its name (a category's, a list's as shown in its area, an area's); none: the shell words
    /// it from its mark. Empty: untitled.
    pub name: Option<String>,
    /// Its mark.
    pub mark: LayerMark,
    /// It shows (an area: while any of its lists does).
    pub shown: bool,
    /// It's soloed (an area: all its lists are).
    pub soloed: bool,
    /// An area's heading (bolder).
    pub heading: bool,
    /// A step in, under an area's heading.
    pub nested: bool,
    /// What a tap changes.
    pub toggle: LayerAct,
    /// What "Show only this" changes; none for an area's heading.
    pub only: Option<LayerAct>,
    /// What its solo button changes.
    pub solo: LayerAct,
}

/// What the switches show.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RoutineLayers {
    /// Relevant today is on (the shell flips it in the look).
    pub today_only: bool,
    /// A switch per kind, when there's more than one kind.
    pub kinds: Vec<LayerRow>,
    /// The categories' rows: none while only "No category" is there and shown.
    pub categories: Vec<LayerRow>,
    /// Only me, the areas' lists (with the areas' headings when there's more than one), Shared
    /// with people: the places with a routine.
    pub lists: Vec<LayerRow>,
    /// Headings over the categories and the lists (Categories, Lists): both are there.
    pub titled: bool,
    /// How many rows are off ("2 hidden").
    pub hidden: usize,
    /// Show all: every row on again, no solos.
    pub show_all: LayerAct,
    /// Hide all: every place off (the kinds and categories stay).
    pub hide_all: LayerAct,
}

/// The rows' state, as [`super::routines_page`]'s switches have it.
pub(super) struct State<'a> {
    /// The places with a routine (Only me first, Shared with people last).
    pub places: &'a [String],
    /// The category rows with a routine.
    pub cats: &'a [String],
    /// The kinds there are.
    pub kinds: &'a [&'static str],
    /// `habitsHidden` (and the look's).
    pub hidden: &'a BTreeSet<&'a str>,
    /// The look's solos.
    pub solo: &'a [String],
    /// The look's kinds switched off.
    pub kinds_hidden: &'a [String],
    /// A place is soloed.
    pub place_solo: bool,
    /// A category is soloed.
    pub cat_solo: bool,
    /// A kind is soloed.
    pub kind_solo: bool,
    /// Relevant today.
    pub today_only: bool,
    /// `shown(key)`.
    pub shown: &'a dyn Fn(&str) -> bool,
    /// `kindShown(kind)`.
    pub kind_shown: &'a dyn Fn(&str) -> bool,
}

fn is_place(key: &str) -> bool {
    !key.starts_with("cat:") && !key.starts_with("kind:")
}

/// Which solos `clearSolo` takes out.
#[derive(Clone, Copy)]
enum Clear {
    Place,
    Cat,
    Kind,
    All,
}

impl State<'_> {
    fn soloed(&self, key: &str) -> bool {
        self.solo.iter().any(|k| k == key)
    }

    /// `#clearSolo`.
    fn cleared(&self, which: Clear) -> Vec<String> {
        self.solo
            .iter()
            .filter(|k| match which {
                Clear::All => false,
                Clear::Kind => !k.starts_with("kind:"),
                Clear::Cat => !k.starts_with("cat:"),
                Clear::Place => !is_place(k),
            })
            .cloned()
            .collect()
    }

    /// `soloMany` on `solo`.
    fn solo_many(solo: &mut Vec<String>, keys: &[String], on: bool) {
        for k in keys {
            if on {
                if !solo.contains(k) {
                    solo.push(k.clone());
                }
            } else {
                solo.retain(|s| s != k);
            }
        }
    }

    fn solo_act(&self, keys: &[String], on: bool) -> LayerAct {
        let mut solo = self.solo.to_vec();
        Self::solo_many(&mut solo, keys, on);
        LayerAct {
            solo: Some(solo),
            ..LayerAct::default()
        }
    }

    /// `setMany` with the solos as they are (`soloing`: as the web reads them).
    fn set_many(&self, changes: &[(String, bool)], mut solo: Option<Vec<String>>) -> LayerAct {
        let place_solo = solo.as_ref().map_or(self.place_solo, |s| {
            self.places.iter().any(|k| s.contains(k))
        });
        let cat_solo = solo
            .as_ref()
            .map_or(self.cat_solo, |s| self.cats.iter().any(|k| s.contains(k)));
        let mut hidden = Changes::default();
        for (key, on) in changes {
            if if is_place(key) { place_solo } else { cat_solo } {
                let s = solo.get_or_insert_with(|| self.solo.to_vec());
                Self::solo_many(s, std::slice::from_ref(key), *on);
                continue;
            }
            if *on == !self.hidden.contains(key.as_str()) {
                continue;
            }
            if *on {
                hidden.show.push(key.clone());
            } else {
                hidden.hide.push(key.clone());
            }
        }
        LayerAct {
            hidden,
            solo,
            kinds_hidden: None,
        }
    }

    /// `only`: `key` shows, the rest of its kind of row hides, their solos gone.
    fn only(&self, key: &str) -> LayerAct {
        let place = is_place(key);
        let solo = self.cleared(if place { Clear::Place } else { Clear::Cat });
        let keys = if place { self.places } else { self.cats };
        let changes: Vec<(String, bool)> = keys.iter().map(|k| (k.clone(), k == key)).collect();
        self.set_many(&changes, Some(solo))
    }

    fn toggle_kind(&self, kind: &str) -> LayerAct {
        let key = format!("kind:{kind}");
        if self.kind_solo {
            return self.solo_act(std::slice::from_ref(&key), !self.soloed(&key));
        }
        let mut hidden = self.kinds_hidden.to_vec();
        if hidden.iter().any(|k| k == kind) {
            hidden.retain(|k| k != kind);
        } else {
            hidden.push(kind.to_owned());
        }
        LayerAct {
            kinds_hidden: Some(hidden),
            ..LayerAct::default()
        }
    }

    fn only_kind(&self, kind: &str) -> LayerAct {
        LayerAct {
            solo: Some(self.cleared(Clear::Kind)),
            kinds_hidden: Some(
                KINDS
                    .iter()
                    .filter(|k| **k != kind)
                    .map(|k| (*k).to_owned())
                    .collect(),
            ),
            ..LayerAct::default()
        }
    }

    fn hide_all(&self) -> LayerAct {
        let changes: Vec<(String, bool)> = self.places.iter().map(|k| (k.clone(), false)).collect();
        self.set_many(&changes, Some(self.cleared(Clear::Place)))
    }

    fn show_all(&self) -> LayerAct {
        let changes: Vec<(String, bool)> = self
            .places
            .iter()
            .chain(self.cats)
            .map(|k| (k.clone(), true))
            .collect();
        LayerAct {
            kinds_hidden: Some(Vec::new()),
            ..self.set_many(&changes, Some(self.cleared(Clear::All)))
        }
    }

    /// A place's or a category's row.
    fn row(&self, key: &str, name: Option<String>, mark: LayerMark, nested: bool) -> LayerRow {
        let shown = (self.shown)(key);
        LayerRow {
            key: key.to_owned(),
            name,
            mark,
            shown,
            soloed: self.soloed(key),
            heading: false,
            nested,
            toggle: self.set_many(&[(key.to_owned(), !shown)], None),
            only: Some(self.only(key)),
            solo: self.solo_act(&[key.to_owned()], !self.soloed(key)),
        }
    }
}

/// The switches, from the view and the rows' state.
pub(super) fn build(view: &ViewData, s: &State<'_>, mine: &dyn Fn(&str) -> bool) -> RoutineLayers {
    let kinds = if s.kinds.len() > 1 {
        s.kinds
            .iter()
            .map(|kind| {
                let key = format!("kind:{kind}");
                LayerRow {
                    shown: (s.kind_shown)(kind),
                    soloed: s.soloed(&key),
                    solo: s.solo_act(std::slice::from_ref(&key), !s.soloed(&key)),
                    key,
                    name: None,
                    mark: LayerMark::Kind {
                        kind: (*kind).to_owned(),
                    },
                    heading: false,
                    nested: false,
                    toggle: s.toggle_kind(kind),
                    only: Some(s.only_kind(kind)),
                }
            })
            .collect()
    } else {
        Vec::new()
    };

    let categories: Vec<LayerRow> = if s.cats.iter().any(|k| k != "cat:" || !(s.shown)(k)) {
        s.cats
            .iter()
            .map(|key| {
                let (name, mark) = match key.as_str() {
                    "cat:" => (None, LayerMark::NoCategory),
                    "cat:shared" => (None, LayerMark::SharedWithMe),
                    _ => {
                        let id = key.strip_prefix("cat:").unwrap_or_default();
                        let name = view
                            .habit_categories
                            .iter()
                            .find(|c| c.get("id").and_then(|v| v.as_str()) == Some(id))
                            .and_then(|c| c.get("name").and_then(|v| v.as_str()))
                            .unwrap_or_default()
                            .to_owned();
                        (Some(name), LayerMark::Category)
                    }
                };
                s.row(key, name, mark, false)
            })
            .collect()
    } else {
        Vec::new()
    };

    // The places: Only me, the areas' lists with routines, Shared with people.
    let with: BTreeSet<&str> = s.places.iter().map(String::as_str).collect();
    let mut lists = Vec::new();
    if with.contains("mine") {
        lists.push(s.row("mine", None, LayerMark::Mine, false));
    }
    let area_lists = listed_lists(view);
    let groups: Vec<_> = area_groups(&area_lists, &mut |id| mine(id), &mut |_| false)
        .into_iter()
        .map(|mut g| {
            g.lists.retain(|(i, _)| {
                area_lists.get(*i).is_some_and(|l| {
                    !l.archived && with.contains(format!("list:{}", l.id).as_str())
                })
            });
            g
        })
        .filter(|g| !g.lists.is_empty())
        .collect();
    let headings = shows_areas(&groups);
    for g in &groups {
        let keys: Vec<String> = g
            .lists
            .iter()
            .filter_map(|(i, _)| area_lists.get(*i).map(|l| format!("list:{}", l.id)))
            .collect();
        if headings {
            let any_shown = keys.iter().any(|k| (s.shown)(k));
            let all_soloed = keys.iter().all(|k| s.soloed(k));
            let changes: Vec<(String, bool)> =
                keys.iter().map(|k| (k.clone(), !any_shown)).collect();
            lists.push(LayerRow {
                key: format!("area:{}", g.key),
                name: g
                    .area
                    .and_then(|i| area_lists.get(i))
                    .map(|a| a.name.clone())
                    .filter(|n| !n.is_empty()),
                mark: LayerMark::Area {
                    shared: g.key == SHARED_WITH_YOU,
                },
                shown: any_shown,
                soloed: all_soloed,
                heading: true,
                nested: false,
                toggle: s.set_many(&changes, None),
                only: None,
                solo: s.solo_act(&keys, !all_soloed),
            });
        }
        for (i, name) in &g.lists {
            let Some(l) = area_lists.get(*i) else {
                continue;
            };
            let fields = view.all_lists.get(&l.id).map(|x| &x.fields);
            let stored = |k: &str| {
                fields
                    .and_then(|f| f.get(k))
                    .and_then(|v| v.as_str())
                    .filter(|v| !v.is_empty())
            };
            lists.push(s.row(
                &format!("list:{}", l.id),
                Some(name.clone()),
                LayerMark::List {
                    icon: ListIcon::of(stored("icon"), false),
                    color: stored("color").map(str::to_owned),
                },
                headings,
            ));
        }
    }
    if with.contains("people") {
        lists.push(s.row("people", None, LayerMark::People, false));
    }

    let hidden = s
        .places
        .iter()
        .chain(s.cats)
        .filter(|k| !(s.shown)(k))
        .count()
        + s.kinds.iter().filter(|k| !(s.kind_shown)(k)).count();
    RoutineLayers {
        today_only: s.today_only,
        titled: !categories.is_empty() && !with.is_empty(),
        kinds,
        categories,
        lists,
        hidden,
        show_all: s.show_all(),
        hide_all: s.hide_all(),
    }
}
