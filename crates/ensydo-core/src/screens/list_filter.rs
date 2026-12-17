//! A list's filter chips (`TagFilterBar.svelte`, `filter.svelte.ts` `TaskFilter`): Types,
//! Assigned to and Tags. What's chosen is the shell's, for the session (the web keeps it nowhere
//! either), sent in the list's [`super::list::ListLook::filter`]; the core picks the tasks shown
//! and works out what each chip offers ([`ListFilters`]).
//!
//! The web's Types chip also counts a list's routines; the native list doesn't show routines, so
//! its kinds are tasks and notes.

use std::collections::{BTreeMap, BTreeSet};

use ensydo_kernel::filters::{NOBODY, Pick, assignee_matches};
use ensydo_kernel::js::{cmp_utf16, truthy};
use ensydo_kernel::tags::{filter_tags, has_tag_within, matches_tag_filter, tag_key};
use ensydo_kernel::tasks::Obj;
use ensydo_kernel::view::ViewData;
use serde::{Deserialize, Serialize};
use serde_json::Value;

use super::list::text;
use super::members::{Avatar, auto_tag_color, person_of};

/// A chip's choice of one option: taken in, or left out (`AssigneePick`).
#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord, Hash, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum FilterPick {
    /// Only the tasks with it (`'in'`).
    In,
    /// Every task but those with it (`'out'`).
    Out,
}

impl FilterPick {
    const fn kernel(self) -> Pick {
        match self {
            Self::In => Pick::In,
            Self::Out => Pick::Out,
        }
    }
}

/// What the chips have chosen (`TaskFilter`'s `tags`, `excludedTags`, `assignees`,
/// `hiddenKinds`). Empty parts are left out of the key.
#[derive(Debug, Clone, Default, PartialEq, Eq, PartialOrd, Ord, Hash, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ListFilter {
    /// Tags taken in or left out, by the tag as offered.
    #[serde(default, skip_serializing_if = "BTreeMap::is_empty")]
    pub tags: BTreeMap<String, FilterPick>,
    /// People taken in or left out: a user id, or `none` for nobody.
    #[serde(default, skip_serializing_if = "BTreeMap::is_empty")]
    pub assignees: BTreeMap<String, FilterPick>,
    /// Kinds hidden: `task`, `note`.
    #[serde(default, skip_serializing_if = "BTreeSet::is_empty")]
    pub hidden_kinds: BTreeSet<String>,
}

impl ListFilter {
    /// Nothing chosen.
    #[must_use]
    pub fn is_empty(&self) -> bool {
        self.tags.is_empty() && self.assignees.is_empty() && self.hidden_kinds.is_empty()
    }

    fn picks(&self) -> Vec<(String, Pick)> {
        self.assignees
            .iter()
            .map(|(k, p)| (k.clone(), p.kernel()))
            .collect()
    }

    /// Whether task `t` passes on its own (`TaskFilter.shown`, without its subtasks).
    fn passes(&self, t: &Obj, picks: &[(String, Pick)]) -> bool {
        let kind = text(t, "kind").unwrap_or_else(|| "task".to_owned());
        if self.hidden_kinds.contains(&kind) {
            return false;
        }
        let tags = tags_of(t);
        let taken: Vec<String> = self
            .tags
            .iter()
            .filter(|(_, p)| **p == FilterPick::In)
            .map(|(k, _)| k.clone())
            .collect();
        if !matches_tag_filter(&tags, &taken) {
            return false;
        }
        if self
            .tags
            .iter()
            .any(|(k, p)| *p == FilterPick::Out && has_tag_within(&tags, k))
        {
            return false;
        }
        picks.is_empty()
            || assignee_matches(
                text(t, "assignee").filter(|a| !a.is_empty()).as_deref(),
                picks,
            )
    }

    /// The ids of the tasks among `tasks` to show: those that pass, and the tasks they're inside
    /// of, so a subtask that matches keeps its parent.
    #[must_use]
    pub fn shown<'a>(&self, view: &'a ViewData, tasks: &[&'a Obj]) -> BTreeSet<&'a str> {
        let picks = self.picks();
        let mut ids: BTreeSet<&str> = BTreeSet::new();
        for t in tasks {
            if !self.passes(t, &picks) {
                continue;
            }
            let mut at: Option<&Obj> = Some(t);
            while let Some(task) = at {
                let Some(id) = task.get("id").and_then(Value::as_str) else {
                    break;
                };
                if !ids.insert(id) {
                    break;
                }
                at = task
                    .get("parent")
                    .and_then(Value::as_str)
                    .and_then(|p| view.tasks.get(p));
            }
        }
        ids
    }
}

fn tags_of(t: &Obj) -> Vec<String> {
    t.get("tags")
        .and_then(Value::as_array)
        .into_iter()
        .flatten()
        .filter_map(Value::as_str)
        .map(str::to_owned)
        .collect()
}

/// A tag the Tags chip offers.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TagOption {
    /// The tag (what [`ListFilter::tags`] takes).
    pub tag: String,
    /// Its colour's name.
    pub color: String,
    /// How many of the tasks have it (or one inside it).
    pub count: u32,
    /// Chosen.
    pub pick: Option<FilterPick>,
}

/// A person the Assigned to chip offers, or nobody.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PersonOption {
    /// Their id (what [`ListFilter::assignees`] takes), `none` for nobody.
    pub id: String,
    /// It's the user (the shell says "You").
    pub me: bool,
    /// It's nobody: Unassigned.
    pub nobody: bool,
    /// Their name from the profile they share; empty when there's none (the shell says
    /// "Someone").
    pub name: String,
    /// Their avatar (none for nobody).
    pub avatar: Option<Avatar>,
    /// Chosen.
    pub pick: Option<FilterPick>,
}

/// A kind the Types chip offers.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct KindOption {
    /// `task` or `note`.
    pub kind: String,
    /// How many the list holds.
    pub count: u32,
    /// Hidden.
    pub hidden: bool,
}

/// What a chosen Tags or Assigned to chip says (`FilterChipMenu`): the first chosen option, and
/// how many more are chosen ("work +2").
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ChipPick {
    /// The first chosen option's index among the chip's options.
    pub first: u32,
    /// How many others are chosen.
    pub more: u32,
}

/// What a chosen Types chip says (`KindFilterChip`).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(
    tag = "kind",
    rename_all = "camelCase",
    rename_all_fields = "camelCase"
)]
pub enum KindsChip {
    /// One kind left: "Notes only".
    Only {
        /// The kind shown.
        shown: String,
    },
    /// Every kind hidden: "Nothing shown".
    Nothing,
    /// Some hidden: "Not Notes, Tasks".
    Not {
        /// The kinds hidden, in the chip's order.
        hidden: Vec<String>,
    },
}

/// The chips' options, each empty when its chip isn't shown (`TagFilterBar`'s `kinds`,
/// `assignees`, `chips`).
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ListFilters {
    /// The Types chip's kinds, when the list holds more than one (or one is hidden).
    pub kinds: Vec<KindOption>,
    /// What the Types chip says while a kind is hidden.
    pub kinds_chip: Option<KindsChip>,
    /// The Assigned to chip's people: the user first, then by name, nobody last.
    pub assignees: Vec<PersonOption>,
    /// What the Assigned to chip says while someone is chosen.
    pub assignees_chip: Option<ChipPick>,
    /// The Tags chip's tags, by name, then chosen ones no task has any more.
    pub tags: Vec<TagOption>,
    /// What the Tags chip says while a tag is chosen.
    pub tags_chip: Option<ChipPick>,
    /// Anything is chosen (Reset shows; the Completed chip counts too, the shell knows that).
    pub active: bool,
}

/// The Types chip's kinds: tasks and notes are rows; routines are the block above them
/// (`TagFilterBar.svelte` `kinds`).
const KINDS: [&str; 3] = ["task", "note", "habit"];

fn chip_pick(picks: impl Iterator<Item = bool>) -> Option<ChipPick> {
    let chosen: Vec<usize> = picks
        .enumerate()
        .filter(|(_, p)| *p)
        .map(|(i, _)| i)
        .collect();
    let first = u32::try_from(*chosen.first()?).ok()?;
    Some(ChipPick {
        first,
        more: u32::try_from(chosen.len() - 1).unwrap_or(u32::MAX),
    })
}

fn count(n: usize) -> u32 {
    u32::try_from(n).unwrap_or(u32::MAX)
}

/// The chips' options over `filterable` (the list's open tasks before the filter, with its
/// completed ones while they show: `model.filterable`; its open ones count for the Types chip)
/// and `routines` (how many routines the list has, the chip's Routines).
#[must_use]
pub fn filters_of(
    view: &ViewData,
    me: Option<&str>,
    filter: &ListFilter,
    filterable: &[&Obj],
    routines: usize,
) -> ListFilters {
    // Types: open ones only, as the web counts `model.filterable`.
    let open: Vec<&&Obj> = filterable
        .iter()
        .filter(|t| !truthy(t.get("completedAt")))
        .collect();
    let kinds: Vec<KindOption> = KINDS
        .iter()
        .map(|k| KindOption {
            kind: (*k).to_owned(),
            count: count(if *k == "habit" {
                routines
            } else {
                open.iter()
                    .filter(|t| text(t, "kind").as_deref().unwrap_or("task") == *k)
                    .count()
            }),
            hidden: filter.hidden_kinds.contains(*k),
        })
        .filter(|o| o.count > 0 || o.hidden)
        .collect();
    let kinds = if kinds.len() > 1 || !filter.hidden_kinds.is_empty() {
        kinds
    } else {
        Vec::new()
    };
    let shown: Vec<&KindOption> = kinds.iter().filter(|k| !k.hidden).collect();
    let kinds_chip = if filter.hidden_kinds.is_empty() || kinds.is_empty() {
        None
    } else if shown.is_empty() {
        Some(KindsChip::Nothing)
    } else if let [one] = shown.as_slice() {
        Some(KindsChip::Only {
            shown: one.kind.clone(),
        })
    } else {
        Some(KindsChip::Not {
            hidden: kinds
                .iter()
                .filter(|k| k.hidden)
                .map(|k| k.kind.clone())
                .collect(),
        })
    };

    // Assigned to: who the tasks are assigned to, and the chosen ones.
    let mut found: BTreeSet<String> = BTreeSet::new();
    let mut nobody = false;
    for t in filterable {
        match text(t, "assignee").filter(|a| !a.is_empty()) {
            Some(a) => {
                found.insert(a);
            }
            None => nobody = true,
        }
    }
    for id in filter.assignees.keys() {
        if id == NOBODY {
            nobody = true;
        } else {
            found.insert(id.clone());
        }
    }
    let mut assignees: Vec<PersonOption> = if found.is_empty() {
        Vec::new()
    } else {
        found
            .into_iter()
            .map(|id| {
                let (name, avatar) = person_of(view, &id);
                PersonOption {
                    me: me == Some(id.as_str()),
                    nobody: false,
                    name,
                    avatar: Some(avatar),
                    pick: filter.assignees.get(&id).copied(),
                    id,
                }
            })
            .collect()
    };
    assignees.sort_by(|a, b| {
        b.me.cmp(&a.me)
            .then_with(|| cmp_utf16(&a.name.to_lowercase(), &b.name.to_lowercase()))
            .then_with(|| cmp_utf16(&a.id, &b.id))
    });
    if !assignees.is_empty() && nobody {
        assignees.push(PersonOption {
            id: NOBODY.to_owned(),
            me: false,
            nobody: true,
            name: String::new(),
            avatar: None,
            pick: filter.assignees.get(NOBODY).copied(),
        });
    }
    let assignees_chip = chip_pick(assignees.iter().map(|a| a.pick.is_some()));

    // Tags: every tag of the open tasks (and those inside), then the chosen ones without tasks.
    let task_tags: Vec<Vec<String>> = open.iter().map(|t| tags_of(t)).collect();
    let collate = |a: &str, b: &str| cmp_utf16(&a.to_lowercase(), &b.to_lowercase());
    let mut tags: Vec<TagOption> = filter_tags(&task_tags, &collate)
        .into_iter()
        .map(|(tag, n)| {
            #[expect(
                clippy::cast_possible_truncation,
                clippy::cast_sign_loss,
                reason = "a count of tasks"
            )]
            let count = n as u32;
            // A chosen tag is matched by its key (`tagPick`) and offered as it was chosen, so
            // the shell's next choice replaces it.
            let key = tag_key(&tag);
            let chosen = filter.tags.iter().find(|(k, _)| tag_key(k) == key);
            TagOption {
                color: auto_tag_color(&key).to_owned(),
                pick: chosen.map(|(_, p)| *p),
                tag: chosen.map_or(tag, |(k, _)| k.clone()),
                count,
            }
        })
        .collect();
    for (tag, pick) in &filter.tags {
        if !tags.iter().any(|o| tag_key(&o.tag) == tag_key(tag)) {
            tags.push(TagOption {
                tag: tag.clone(),
                color: auto_tag_color(&tag_key(tag)).to_owned(),
                count: 0,
                pick: Some(*pick),
            });
        }
    }
    let tags_chip = chip_pick(tags.iter().map(|t| t.pick.is_some()));

    ListFilters {
        kinds,
        kinds_chip,
        assignees,
        assignees_chip,
        tags,
        tags_chip,
        active: !filter.is_empty(),
    }
}
