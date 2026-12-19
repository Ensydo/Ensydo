//! The tag sheet (wACw0oRv): the tags of one task (its card) or of the selected tasks (the bulk
//! bar) to switch on and off, and a new one to make. The web's `TagSheet.svelte` and
//! `tag-picks.ts` `tagPicks` (NN9A03kT).
//!
//! The key holds the tasks, what's typed and the tags that were on when the sheet opened
//! (`first`, from the screen's own [`TagPicker::first`]): those stay on top while they're
//! switched on and off, so nothing moves under a finger.

use std::collections::{BTreeMap, BTreeSet};

use ensydo_kernel::js::truthy;
use ensydo_kernel::tags::{MAX_TAGS, tag_key, typed_tag};
use ensydo_kernel::tasks::Obj;
use ensydo_kernel::view::ViewData;
use serde::{Deserialize, Serialize};
use serde_json::Value;

use super::members::auto_tag_color;
use super::settings::TagRow;

/// A row of the sheet: a tag, and what a tap on it does.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TagPick {
    /// The tag, as first spelt.
    pub tag: String,
    /// Its colour (a palette name).
    pub color: String,
    /// Every one of the tasks has it: drawn ticked.
    pub on: bool,
    /// Some of the tasks have it, not all: `"2/5"`, drawn after it.
    pub trail: Option<String>,
    /// What a tap does: adds it to those without it (true), removes it from all (false), or
    /// nothing (`None`: one task that has `MAX_TAGS` already).
    pub add: Option<bool>,
}

/// The tag sheet.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TagPicker {
    /// The tasks still there, in the key's order: the ids the shell's tag event is for.
    pub ids: Vec<String>,
    /// The tags on when the sheet opened: the shell's next keys carry them as `first`.
    pub first: Vec<String>,
    /// The tags to show: those on when it opened, then the other tags in use by name, then new
    /// ones made since; those matching what's typed.
    pub rows: Vec<TagPick>,
    /// What's typed as a tag (no "#", spaces as "-", at most 64 characters): the new tag's name.
    pub typed: String,
    /// `typed` is no tag yet and can be added: a "+ typed" row shows.
    pub can_create: bool,
}

/// The sheet for tasks `ids` (`many`: the selection's), `query` typed, with `first` on top
/// (`None`: just opened); `known` is every tag in use ([`super::settings::tag_rows`]), `fields`
/// the settings record's (the colours picked).
#[must_use]
pub fn build(
    view: &ViewData,
    fields: Option<&Obj>,
    known: &[TagRow],
    ids: &[String],
    query: &str,
    first: Option<&[String]>,
    many: bool,
) -> TagPicker {
    let tasks: Vec<(&String, &Obj)> = ids
        .iter()
        .filter_map(|id| view.tasks.get(id).map(|t| (id, t)))
        .filter(|(_, t)| !truthy(t.get("deletedAt")))
        .collect();
    let sets: Vec<Vec<&str>> = tasks.iter().map(|(_, t)| tags_of(t)).collect();
    let ids = tasks.iter().map(|(id, _)| (*id).clone()).collect();
    sheet(ids, &sets, fields, known, query, first, many)
}

/// The tag sheet of a new task's card (`draft`: the tags picked on it so far): as one task's.
#[must_use]
pub fn build_draft(
    fields: Option<&Obj>,
    known: &[TagRow],
    draft: &[String],
    query: &str,
    first: Option<&[String]>,
) -> TagPicker {
    let sets = vec![draft.iter().map(String::as_str).collect()];
    sheet(Vec::new(), &sets, fields, known, query, first, false)
}

/// The sheet for the tag sets `sets` (one per task) of tasks `ids`.
fn sheet(
    ids: Vec<String>,
    sets: &[Vec<&str>],
    fields: Option<&Obj>,
    known: &[TagRow],
    query: &str,
    first: Option<&[String]>,
    many: bool,
) -> TagPicker {
    let total = sets.len();
    // One task (a card's) with no room left takes no other tag; the selection's adds to those
    // with room.
    let full = !many && sets.first().is_some_and(|s| s.len() >= MAX_TAGS);
    let mut counts: BTreeMap<String, usize> = BTreeMap::new();
    for set in sets {
        let keys: BTreeSet<String> = set.iter().map(|t| tag_key(t)).collect();
        for k in keys {
            *counts.entry(k).or_default() += 1;
        }
    }
    let applied = || -> Vec<String> {
        let mut seen = BTreeSet::new();
        sets.iter()
            .flatten()
            .filter(|t| seen.insert(tag_key(t)))
            .map(|t| (*t).to_owned())
            .collect()
    };
    let first = first.map_or_else(applied, <[String]>::to_vec);
    // `app.tagColor`: the one picked, else its automatic one, in use or not.
    let picked = fields
        .and_then(|f| f.get("tagColors"))
        .and_then(Value::as_object);
    let color = |key: &str| {
        picked
            .and_then(|p| p.get(key))
            .and_then(Value::as_str)
            .map_or_else(|| auto_tag_color(key).to_owned(), str::to_owned)
    };
    let typed = typed(query);
    let wanted = tag_key(&typed);
    let mut seen = BTreeSet::new();
    let mut rows = Vec::new();
    let mut can_create = !typed.is_empty() && !full;
    let all = first
        .iter()
        .map(String::as_str)
        .chain(known.iter().map(|r| r.tag.as_str()))
        .chain(sets.iter().flatten().copied());
    for tag in all {
        let key = tag_key(tag);
        if !seen.insert(key.clone()) {
            continue;
        }
        if key == wanted {
            can_create = false;
        }
        if !wanted.is_empty() && !key.contains(&wanted) {
            continue;
        }
        let count = counts.get(&key).copied().unwrap_or(0);
        let add = count < total;
        rows.push(TagPick {
            color: color(&key),
            tag: tag.to_owned(),
            on: total > 0 && count == total,
            trail: (count > 0 && count < total).then(|| format!("{count}/{total}")),
            add: (!(add && full)).then_some(add),
        });
    }
    TagPicker {
        ids,
        first,
        rows,
        typed,
        can_create,
    }
}

/// A task's tags.
fn tags_of(t: &Obj) -> Vec<&str> {
    t.get("tags")
        .and_then(Value::as_array)
        .map(|a| a.iter().filter_map(Value::as_str).collect())
        .unwrap_or_default()
}

/// What's typed as a tag (`TagSheet`'s `typed`): [`typed_tag`].
#[must_use]
pub fn typed(query: &str) -> String {
    typed_tag(query)
}

/// Whether task `t` (as it was or is now) carries tags: a change to it may change the tags in use.
#[must_use]
pub fn tagged(t: &Obj) -> bool {
    t.get("tags")
        .and_then(Value::as_array)
        .is_some_and(|a| !a.is_empty())
}

/// Whether task `t` is one of `ids`, or carries tags (the tags in use): only those change the
/// sheet.
#[must_use]
pub fn concerns(ids: &[String], t: &Obj) -> bool {
    tagged(t)
        || t.get("id")
            .and_then(Value::as_str)
            .is_some_and(|id| ids.iter().any(|s| s == id))
}
