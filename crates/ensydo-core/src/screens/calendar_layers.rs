//! What the calendar shows (1GSQVFon): the web's `calendar-layers.svelte.ts` `CalendarLayers`
//! and the rows of `CalendarLayers.svelte`. The Inbox and Deadlines on top, then the areas with
//! their lists as the sidebar has them, then the routines the user takes part in, then the
//! subscribed calendars. Everything shows until hidden: lists, deadlines and routines in the
//! settings record's `calendarHidden`, a calendar in its own `hidden`.
//!
//! Each row carries what its tap and its "Only this" change, and each group what its Show all
//! and Hide all change, so the shell only hands them back in
//! [`crate::features::calendar::Event::Layers`].

use serde::{Deserialize, Serialize};
use serde_json::{Map, Value};

use ensydo_kernel::areas::{SHARED_WITH_YOU, area_groups, shows_areas};
use ensydo_kernel::js::truthy;
use ensydo_kernel::view::ViewData;
use ensydo_types::protocol::{SpaceInfo, SpaceRole};

use super::browse::{ListIcon, listed_lists};
use super::calendars::Feeds;
use super::routine_move::{role_in, shared_in};

/// Keys to show and keys to hide (`setMany`'s pairs, split).
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
pub struct Changes {
    /// Keys to show.
    pub show: Vec<String>,
    /// Keys to hide.
    pub hide: Vec<String>,
}

impl Changes {
    /// Every key of `keys` to `on`.
    fn all<'a>(keys: impl IntoIterator<Item = &'a String>, on: bool) -> Self {
        let keys: Vec<String> = keys.into_iter().cloned().collect();
        if on {
            Self {
                show: keys,
                hide: Vec::new(),
            }
        } else {
            Self {
                show: Vec::new(),
                hide: keys,
            }
        }
    }
}

/// A row's mark.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(
    tag = "kind",
    rename_all = "camelCase",
    rename_all_fields = "camelCase"
)]
pub enum Mark {
    /// A list (the Inbox among them): its icon and colour, as in the sidebar.
    List {
        /// Its icon.
        icon: ListIcon,
        /// The Inbox (drawn in its own ink).
        inbox: bool,
        /// Its colour as stored; none for none.
        color: Option<String>,
    },
    /// An area's heading: its eye is all its lists'.
    Area {
        /// "Shared with you" (the shell words it, as the area without a name: "Personal").
        shared: bool,
        /// Its icon, as Tasks heads it (the web's AreaIcon); an area with none stored
        /// ("Personal" among them) has the plain list glyph. None for "Shared with you", which
        /// is no area.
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
    /// Deadlines (the shell words it).
    Deadlines,
    /// A routine: its icon (`lucide:target` when it has none) and colour.
    Habit {
        /// Its icon, `lucide:<name>` or `emoji:<emoji>` (a bare stored name or junk read as a
        /// list's, `listIcon`), as the Routines screen draws it.
        icon: String,
        /// Its colour as stored.
        color: Option<String>,
    },
    /// A subscribed calendar: its colour.
    Calendar {
        /// Its colour as stored.
        color: Option<String>,
    },
}

/// One row.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct LayerRow {
    /// Its key (`list:<id>`, `deadlines`, `habit:<id>`, `calendar:<id>`; an area's heading
    /// `area:<key>`), unique on the screen.
    pub key: String,
    /// Its name; none: the shell words it (the Inbox, Deadlines, an area without one). Empty:
    /// untitled.
    pub name: Option<String>,
    /// Its mark.
    pub mark: Mark,
    /// Whether it shows (an area: unless all its lists are hidden).
    pub shown: bool,
    /// A step in, under an area's heading.
    pub nested: bool,
    /// What a tap changes.
    pub toggle: Changes,
    /// What "Only this" changes: it shows, the rest of its group hides. None for an area.
    pub only: Option<Changes>,
}

/// A group: lists (with deadlines), routines or calendars.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct LayerGroup {
    /// `lists`, `habits` or `calendars`.
    pub id: String,
    /// It has a heading (its title): routines and calendars, not the lists.
    pub heading: bool,
    /// Its rows in order.
    pub rows: Vec<LayerRow>,
    /// Every key of it is hidden: its eye is crossed out (Show all), else open (Hide all).
    pub all_hidden: bool,
    /// What its heading's eye changes; none: no eye (the lists, an empty group).
    pub eye: Option<Changes>,
    /// What Show all changes.
    pub show_all: Changes,
    /// What Hide all changes.
    pub hide_all: Changes,
}

/// What the layers sheet shows.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CalendarLayers {
    /// Lists, then routines (when the user takes part in any), then calendars.
    pub groups: Vec<LayerGroup>,
    /// How many are hidden over all groups ("2 hidden · Show all").
    pub hidden: u32,
    /// What Show all (everything) changes.
    pub show_everything: Changes,
    /// What Hide all (everything) changes.
    pub hide_everything: Changes,
    /// Whether done tasks show (the view menu's Show completed; key `completed`).
    pub completed: bool,
    /// Whether events the user declined show (Show declined; key `declined`).
    pub declined: bool,
    /// How the shown calendars' fetching goes; `None`: nothing to say.
    pub feeds: Option<Feeds>,
}

fn text(o: &Map<String, Value>, key: &str) -> Option<String> {
    o.get(key)
        .and_then(Value::as_str)
        .filter(|s| !s.is_empty())
        .map(str::to_owned)
}

/// `calendarHidden` from the settings record's fields.
fn hidden_of(fields: Option<&Map<String, Value>>) -> Vec<&str> {
    fields
        .and_then(|f| f.get("calendarHidden"))
        .and_then(Value::as_array)
        .map(|a| a.iter().filter_map(Value::as_str).collect())
        .unwrap_or_default()
}

/// A row before its changes are known.
struct Draft {
    key: String,
    name: Option<String>,
    mark: Mark,
    shown: bool,
    nested: bool,
    /// An area's lists' keys.
    lists: Option<Vec<String>>,
}

impl Draft {
    fn row(&self, keys: &[String]) -> LayerRow {
        let (toggle, only) = match &self.lists {
            // An area's heading: shown unless all its lists are hidden; a tap hides them all, or
            // shows them all when all are hidden (`areaHidden`).
            Some(lists) => (Changes::all(lists, !self.shown), None),
            None => {
                let only = Changes {
                    show: vec![self.key.clone()],
                    hide: keys.iter().filter(|k| **k != self.key).cloned().collect(),
                };
                (Changes::all([&self.key], !self.shown), Some(only))
            }
        };
        LayerRow {
            key: self.key.clone(),
            name: self.name.clone(),
            mark: self.mark.clone(),
            shown: self.shown,
            nested: self.nested,
            toggle,
            only,
        }
    }
}

/// A group: `keys` are what its "only", Show all and Hide all act on (`keys(group)`, in its
/// order), `hidden` how many of them are hidden.
fn group(id: &str, heading: bool, drafts: &[Draft], keys: &[String], hidden: usize) -> LayerGroup {
    let all_hidden = hidden == keys.len();
    let show_all = Changes::all(keys, true);
    let hide_all = Changes::all(keys, false);
    let eye = (heading && !keys.is_empty()).then(|| {
        if all_hidden {
            show_all.clone()
        } else {
            hide_all.clone()
        }
    });
    LayerGroup {
        id: id.to_owned(),
        heading,
        rows: drafts.iter().map(|d| d.row(keys)).collect(),
        all_hidden,
        eye,
        show_all,
        hide_all,
    }
}

/// A routine's icon as the Routines screen draws it: `lucide:<name>` or `emoji:<emoji>`
/// (`habitIcon`: `lucide:target` for none, then read as a list's icon).
pub(super) fn habit_icon(stored: Option<&str>) -> String {
    match ListIcon::of(Some(stored.unwrap_or("lucide:target")), false) {
        ListIcon::Lucide { name } => format!("lucide:{name}"),
        ListIcon::Emoji { emoji } => format!("emoji:{emoji}"),
    }
}

/// The screen, from the view, the settings record's fields and the spaces the user is in (whose
/// lists are theirs and which are shared, for the areas as the sidebar has them), and how the
/// calendars' fetching goes.
#[must_use]
pub fn build(
    view: &ViewData,
    settings: Option<&Map<String, Value>>,
    spaces: &[SpaceInfo],
    feeds: Option<Feeds>,
) -> CalendarLayers {
    let hidden = hidden_of(settings);
    let shown = |key: &str| !hidden.contains(&key);

    // Lists: the Inbox and Deadlines on top, then the areas (`sidebarAreas`, `areaRows`).
    let area_lists = listed_lists(view);
    let groups = area_groups(
        &area_lists,
        &mut |l| role_in(spaces, l) == SpaceRole::Owner,
        &mut |l| shared_in(spaces, l),
    );
    let headings = shows_areas(&groups);
    let list_draft = |id: &str, name: Option<String>, nested: bool| {
        let fields = view.all_lists.get(id).map(|l| &l.fields);
        let stored = |k: &str| fields.and_then(|f| text(f, k));
        let inbox = view.inbox.as_deref() == Some(id);
        let key = format!("list:{id}");
        Draft {
            shown: shown(&key),
            key,
            name,
            mark: Mark::List {
                icon: ListIcon::of(stored("icon").as_deref(), inbox),
                inbox,
                color: stored("color"),
            },
            nested,
            lists: None,
        }
    };
    let mut lists = Vec::new();
    if let Some(inbox) = area_lists
        .iter()
        .find(|l| l.inbox && !l.archived && !l.deleted)
    {
        lists.push(list_draft(&inbox.id, None, false));
    }
    lists.push(Draft {
        key: "deadlines".into(),
        name: None,
        mark: Mark::Deadlines,
        shown: shown("deadlines"),
        nested: false,
        lists: None,
    });
    for g in &groups {
        let rows: Vec<Draft> = g
            .lists
            .iter()
            .filter_map(|(i, name)| area_lists.get(*i).map(|l| (l, name)))
            .filter(|(l, _)| !l.inbox && !l.archived && !l.deleted && !l.is_area)
            .map(|(l, name)| list_draft(&l.id, Some(name.clone()), headings))
            .collect();
        if headings {
            let head = g.area.and_then(|i| area_lists.get(i));
            let look = |key: &str| {
                head.and_then(|a| view.all_lists.get(&a.id))
                    .and_then(|l| text(&l.fields, key))
            };
            lists.push(Draft {
                key: format!("area:{}", g.key),
                name: head.map(|a| a.name.clone()),
                mark: Mark::Area {
                    shared: g.key == SHARED_WITH_YOU,
                    icon: head.map(|_| ListIcon::of(look("icon").as_deref(), false)),
                    color: look("color"),
                    legacy: g.legacy,
                },
                shown: rows.is_empty() || rows.iter().any(|r| r.shown),
                nested: false,
                lists: Some(rows.iter().map(|r| r.key.clone()).collect()),
            });
        }
        lists.extend(rows);
    }
    // `keys('lists')`: the lists in the view's order, then deadlines.
    let mut list_keys: Vec<String> = area_lists
        .iter()
        .filter(|l| !l.archived && !l.deleted && !l.is_area)
        .map(|l| format!("list:{}", l.id))
        .collect();
    list_keys.push("deadlines".into());

    // Routines the user takes part in, and the calendars.
    let habits: Vec<Draft> = view
        .habits
        .iter()
        .filter(|h| truthy(h.get("takesPart")))
        .filter_map(|h| {
            let id = h.get("id").and_then(Value::as_str)?;
            // (The view's routine has its name, icon and colour on top, as the web's.)
            let stored = |k: &str| text(h, k);
            let key = format!("habit:{id}");
            Some(Draft {
                shown: shown(&key),
                key,
                name: Some(stored("name").unwrap_or_default()),
                mark: Mark::Habit {
                    icon: habit_icon(stored("icon").as_deref()),
                    color: stored("color"),
                },
                nested: false,
                lists: None,
            })
        })
        .collect();
    let calendars: Vec<Draft> = view
        .calendars
        .iter()
        .filter_map(|c| {
            let id = c.get("id").and_then(Value::as_str)?;
            Some(Draft {
                key: format!("calendar:{id}"),
                name: Some(text(c, "name").unwrap_or_default()),
                mark: Mark::Calendar {
                    color: text(c, "color"),
                },
                shown: !truthy(c.get("hidden")),
                nested: false,
                lists: None,
            })
        })
        .collect();
    let keys_of = |d: &[Draft]| -> Vec<String> { d.iter().map(|d| d.key.clone()).collect() };
    let hidden_in = |d: &[Draft]| d.iter().filter(|d| !d.shown).count();

    let lists_hidden = list_keys.iter().filter(|k| !shown(k)).count();
    let mut out = vec![group("lists", false, &lists, &list_keys, lists_hidden)];
    let mut count = lists_hidden;
    // Routines and calendars: a heading each, when there are any (the web's Calendars heading
    // without calendars carries only its +, which this app hasn't).
    for (id, drafts) in [("habits", &habits), ("calendars", &calendars)] {
        if !drafts.is_empty() {
            let n = hidden_in(drafts);
            count += n;
            out.push(group(id, true, drafts, &keys_of(drafts), n));
        }
    }
    let every = |f: fn(&LayerGroup) -> &Changes| Changes {
        show: out.iter().flat_map(|g| f(g).show.clone()).collect(),
        hide: out.iter().flat_map(|g| f(g).hide.clone()).collect(),
    };
    let show_everything = every(|g| &g.show_all);
    let hide_everything = every(|g| &g.hide_all);
    CalendarLayers {
        groups: out,
        hidden: u32::try_from(count).unwrap_or(u32::MAX),
        show_everything,
        hide_everything,
        completed: shown("completed"),
        declined: shown("declined"),
        feeds,
    }
}

/// `setMany` for the settings record's part: `calendarHidden` after `changes` (calendars left
/// out: theirs is their own `hidden`), or none when no key changes. As the web's Set has it, each
/// key once, and newly hidden keys go last.
#[must_use]
pub fn hidden_after(current: &[String], changes: &Changes) -> Option<Vec<String>> {
    let mut hidden: Vec<String> = Vec::with_capacity(current.len());
    for key in current {
        if !hidden.contains(key) {
            hidden.push(key.clone());
        }
    }
    let mut changed = false;
    for key in changes.show.iter().filter(|k| !k.starts_with("calendar:")) {
        if hidden.contains(key) {
            hidden.retain(|h| h != key);
            changed = true;
        }
    }
    for key in changes.hide.iter().filter(|k| !k.starts_with("calendar:")) {
        if !hidden.contains(key) {
            hidden.push(key.clone());
            changed = true;
        }
    }
    changed.then_some(hidden)
}

/// The calendars `changes` switches: `(id, hidden)`.
#[must_use]
pub fn calendars_after(changes: &Changes) -> Vec<(String, bool)> {
    let of = |keys: &[String], hidden: bool| -> Vec<(String, bool)> {
        keys.iter()
            .filter_map(|k| k.strip_prefix("calendar:"))
            .map(|id| (id.to_owned(), hidden))
            .collect()
    };
    let mut out = of(&changes.show, false);
    out.extend(of(&changes.hide, true));
    out
}
