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
//! [`super::routines_page::RoutinesLook`]. Each says what changes, not the whole list after it,
//! so the shell applies it to the look as it is at the tap (the web's `soloMany` and `setMany`
//! on the current prefs): two quick taps on the model before the first one's add up. A row
//! offers both ways ([`LayerRow::show`] and [`LayerRow::hide`], [`LayerRow::solo`] and
//! [`LayerRow::unsolo`]): the shell picks by what it last set, before the model says so.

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
    /// What changes in this device's soloed rows; none: nothing.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub solo: Option<SoloChange>,
    /// What changes in this device's kinds switched off; none: nothing.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub kinds_hidden: Option<KindsChange>,
}

/// Which soloed rows [`SoloChange::clear`] takes out (`#clearSolo`).
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum SoloClear {
    /// The places' (Only me, the lists, Shared with people: keys without `cat:` or `kind:`).
    Place,
    /// The categories' (`cat:…`).
    Cat,
    /// The kinds' (`kind:…`).
    Kind,
    /// All of them.
    All,
}

impl SoloClear {
    /// `key` is one this takes out.
    #[must_use]
    pub fn takes(self, key: &str) -> bool {
        match self {
            Self::All => true,
            Self::Kind => key.starts_with("kind:"),
            Self::Cat => key.starts_with("cat:"),
            Self::Place => is_place(key),
        }
    }
}

/// A change to the soloed rows, applied in order: [`Self::clear`], then [`Self::remove`], then
/// [`Self::add`] (each key once, at the end).
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SoloChange {
    /// Rows whose solos go first; none: none.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub clear: Option<SoloClear>,
    /// Soloed now.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub add: Vec<String>,
    /// No longer soloed.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub remove: Vec<String>,
}

impl SoloChange {
    /// The solos after it.
    #[must_use]
    pub fn apply(&self, solo: &[String]) -> Vec<String> {
        let mut out: Vec<String> = solo
            .iter()
            .filter(|k| !self.clear.is_some_and(|c| c.takes(k)))
            .filter(|k| !self.remove.contains(k))
            .cloned()
            .collect();
        for k in &self.add {
            if !out.contains(k) {
                out.push(k.clone());
            }
        }
        out
    }
}

/// A change to the kinds switched off: [`Self::set`] all of them, else [`Self::remove`] then
/// [`Self::add`].
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct KindsChange {
    /// The kinds off after it, whatever they were.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub set: Option<Vec<String>>,
    /// Switched off now.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub add: Vec<String>,
    /// Switched on again.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub remove: Vec<String>,
}

impl KindsChange {
    /// The kinds off after it.
    #[must_use]
    pub fn apply(&self, hidden: &[String]) -> Vec<String> {
        let mut out: Vec<String> = self.set.clone().unwrap_or_else(|| {
            hidden
                .iter()
                .filter(|k| !self.remove.contains(k))
                .cloned()
                .collect()
        });
        for k in &self.add {
            if !out.contains(k) {
                out.push(k.clone());
            }
        }
        out
    }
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
        /// Its icon, as Tasks heads it (the web's AreaIcon); none for "Shared with you" and
        /// "Personal", which have none.
        #[serde(default, skip_serializing_if = "Option::is_none")]
        icon: Option<ListIcon>,
        /// Its colour as stored; none for none.
        #[serde(default, skip_serializing_if = "Option::is_none")]
        color: Option<String>,
        /// A plain list heading the group (nesting from before areas): its icon drawn as a
        /// list's, not on an area's square.
        #[serde(default, skip_serializing_if = "std::ops::Not::not")]
        legacy: bool,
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
    /// The key of the area's heading it's under (`area:<key>`), which folds it away (the web's
    /// `toggleFold`, kept on the device); none: not under one.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub under: Option<String>,
    /// What a tap on it while it's off changes (an area: all its lists on).
    pub show: LayerAct,
    /// What a tap on it while it shows changes.
    pub hide: LayerAct,
    /// What "Show only this" changes; none for an area's heading.
    pub only: Option<LayerAct>,
    /// What its solo button changes while it isn't soloed.
    pub solo: LayerAct,
    /// What its solo button changes while it's soloed.
    pub unsolo: LayerAct,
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

impl State<'_> {
    fn soloed(&self, key: &str) -> bool {
        self.solo.iter().any(|k| k == key)
    }

    fn solo_act(keys: &[String], on: bool) -> LayerAct {
        let (add, remove) = if on {
            (keys.to_vec(), Vec::new())
        } else {
            (Vec::new(), keys.to_vec())
        };
        LayerAct {
            solo: Some(SoloChange {
                clear: None,
                add,
                remove,
            }),
            ..LayerAct::default()
        }
    }

    /// `setMany` with the solos as they are; `cleared`: after `#clearSolo` of the keys' own
    /// kind of row, so none of them is soloing. A key already as it should be is left out, but
    /// for a row's own [`LayerRow::show`] and [`LayerRow::hide`] (`every`): the shell sends
    /// those by what it last set, which the model may not show yet (the core's write keeps
    /// `habitsHidden` as it is when nothing changes).
    fn set_many(
        &self,
        changes: &[(String, bool)],
        cleared: Option<SoloClear>,
        every: bool,
    ) -> LayerAct {
        let mut hidden = Changes::default();
        let mut solo: Option<SoloChange> = cleared.map(|c| SoloChange {
            clear: Some(c),
            ..SoloChange::default()
        });
        for (key, on) in changes {
            let soloing = cleared.is_none()
                && if is_place(key) {
                    self.place_solo
                } else {
                    self.cat_solo
                };
            if soloing {
                let s = solo.get_or_insert_with(SoloChange::default);
                if *on {
                    s.add.push(key.clone());
                } else {
                    s.remove.push(key.clone());
                }
                continue;
            }
            if !every && *on == !self.hidden.contains(key.as_str()) {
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
        let keys = if place { self.places } else { self.cats };
        let changes: Vec<(String, bool)> = keys.iter().map(|k| (k.clone(), k == key)).collect();
        let clear = if place {
            SoloClear::Place
        } else {
            SoloClear::Cat
        };
        self.set_many(&changes, Some(clear), false)
    }

    /// A kind's switch to `on`: a solo while a kind is soloed, else this device's kinds off.
    fn set_kind(&self, kind: &str, on: bool) -> LayerAct {
        if self.kind_solo {
            return Self::solo_act(&[format!("kind:{kind}")], on);
        }
        let k = vec![kind.to_owned()];
        let (add, remove) = if on { (Vec::new(), k) } else { (k, Vec::new()) };
        LayerAct {
            kinds_hidden: Some(KindsChange {
                set: None,
                add,
                remove,
            }),
            ..LayerAct::default()
        }
    }

    fn only_kind(kind: &str) -> LayerAct {
        LayerAct {
            solo: Some(SoloChange {
                clear: Some(SoloClear::Kind),
                ..SoloChange::default()
            }),
            kinds_hidden: Some(KindsChange {
                set: Some(
                    KINDS
                        .iter()
                        .filter(|k| **k != kind)
                        .map(|k| (*k).to_owned())
                        .collect(),
                ),
                ..KindsChange::default()
            }),
            ..LayerAct::default()
        }
    }

    fn hide_all(&self) -> LayerAct {
        let changes: Vec<(String, bool)> = self.places.iter().map(|k| (k.clone(), false)).collect();
        self.set_many(&changes, Some(SoloClear::Place), false)
    }

    fn show_all(&self) -> LayerAct {
        let changes: Vec<(String, bool)> = self
            .places
            .iter()
            .chain(self.cats)
            .map(|k| (k.clone(), true))
            .collect();
        LayerAct {
            kinds_hidden: Some(KindsChange {
                set: Some(Vec::new()),
                ..KindsChange::default()
            }),
            ..self.set_many(&changes, Some(SoloClear::All), false)
        }
    }

    /// A place's or a category's row.
    fn row(&self, key: &str, name: Option<String>, mark: LayerMark, nested: bool) -> LayerRow {
        let keys = [key.to_owned()];
        LayerRow {
            key: key.to_owned(),
            name,
            mark,
            shown: (self.shown)(key),
            soloed: self.soloed(key),
            heading: false,
            nested,
            under: None,
            show: self.set_many(&[(key.to_owned(), true)], None, true),
            hide: self.set_many(&[(key.to_owned(), false)], None, true),
            only: Some(self.only(key)),
            solo: Self::solo_act(&keys, true),
            unsolo: Self::solo_act(&keys, false),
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
                let keys = [key.clone()];
                LayerRow {
                    shown: (s.kind_shown)(kind),
                    soloed: s.soloed(&key),
                    solo: State::solo_act(&keys, true),
                    unsolo: State::solo_act(&keys, false),
                    key,
                    name: None,
                    mark: LayerMark::Kind {
                        kind: (*kind).to_owned(),
                    },
                    heading: false,
                    nested: false,
                    under: None,
                    show: s.set_kind(kind, true),
                    hide: s.set_kind(kind, false),
                    only: Some(State::only_kind(kind)),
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
            let all = |on: bool| -> Vec<(String, bool)> {
                keys.iter().map(|k| (k.clone(), on)).collect()
            };
            let head = g.area.and_then(|i| area_lists.get(i));
            let look = |key: &str| {
                head.and_then(|a| view.all_lists.get(&a.id))
                    .and_then(|l| l.fields.get(key))
                    .and_then(|v| v.as_str())
                    .filter(|v| !v.is_empty())
                    .map(str::to_owned)
            };
            lists.push(LayerRow {
                key: format!("area:{}", g.key),
                name: head.map(|a| a.name.clone()).filter(|n| !n.is_empty()),
                mark: LayerMark::Area {
                    shared: g.key == SHARED_WITH_YOU,
                    icon: head.map(|_| ListIcon::of(look("icon").as_deref(), false)),
                    color: look("color"),
                    legacy: g.legacy,
                },
                shown: any_shown,
                soloed: all_soloed,
                heading: true,
                nested: false,
                under: None,
                show: s.set_many(&all(true), None, true),
                hide: s.set_many(&all(false), None, true),
                only: None,
                solo: State::solo_act(&keys, true),
                unsolo: State::solo_act(&keys, false),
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
            let mut row = s.row(
                &format!("list:{}", l.id),
                Some(name.clone()),
                LayerMark::List {
                    icon: ListIcon::of(stored("icon"), false),
                    color: stored("color").map(str::to_owned),
                },
                headings,
            );
            row.under = headings.then(|| format!("area:{}", g.key));
            lists.push(row);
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
