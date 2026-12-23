//! A list's filter chips (`TagFilterBar.svelte`, `filter.svelte.ts` `TaskFilter`): Types,
//! Assigned to and Tags. What's chosen is the shell's, for the session (the web keeps it nowhere
//! either), sent in the list's [`super::list::ListLook::filter`]; the core picks the tasks shown
//! and works out what each chip offers ([`ListFilters`]).
//!
//! The page filter (F, `fuzzy.ts`) rides along in [`ListFilter::query`]: what's typed narrows the
//! tasks further ([`PageQuery`]).
//!
//! The web's Types chip also counts a list's routines; the native list doesn't show routines, so
//! its kinds are tasks and notes.

use std::collections::{BTreeMap, BTreeSet};

use ensydo_kernel::filters::{NOBODY, Pick, assignee_matches};
use ensydo_kernel::js::cmp_utf16;
use ensydo_kernel::tags::{has_tag_within, matches_tag_filter, tag_key};
use ensydo_kernel::tasks::Obj;
use ensydo_kernel::view::ViewData;
use serde::{Deserialize, Serialize};
use serde_json::Value;
use unicode_normalization::UnicodeNormalization as _;
use unicode_normalization::char::is_combining_mark;

use super::Cx;
use super::list::{DoneMode, text};
use super::list_chips::Chips;
use super::members::{Avatar, auto_tag_color, person_known, person_of};
use super::state::Change;
use super::views::ViewPicks;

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
    /// What's typed in the page filter (`TaskFilter.query`, F), as typed: every word must match
    /// ([`PageQuery`]).
    #[serde(default, skip_serializing_if = "String::is_empty")]
    pub query: String,
    /// Tasks added while filtering (`TaskFilter.added`): shown though they don't match, so a task
    /// written under the filter doesn't vanish as it's saved (OLyuWU5R). The shell adds the add's
    /// new id while the filter is on and empties it when the filter changes. On their own they
    /// filter nothing ([`Self::is_empty`]).
    #[serde(default, skip_serializing_if = "BTreeSet::is_empty")]
    pub added: BTreeSet<String>,
}

impl ListFilter {
    /// Nothing chosen and nothing typed (what was added aside: it only keeps tasks shown).
    #[must_use]
    pub fn is_empty(&self) -> bool {
        self.chips_empty() && self.query.split(is_space).all(str::is_empty)
    }

    /// Nothing chosen in the chips (what's typed aside): Reset doesn't show.
    #[must_use]
    pub fn chips_empty(&self) -> bool {
        self.tags.is_empty() && self.assignees.is_empty() && self.hidden_kinds.is_empty()
    }

    fn picks(&self) -> Vec<(String, Pick)> {
        self.assignees
            .iter()
            .map(|(k, p)| (k.clone(), p.kernel()))
            .collect()
    }

    /// Whether task `t` passes on its own (`TaskFilter.shown`, without its subtasks).
    fn passes(&self, cx: &Cx, t: &Obj, picks: &[(String, Pick)]) -> bool {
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
        picks.is_empty() || assignee_matches(cx.assignee_of(t), picks)
    }

    /// The ids of the tasks among `tasks` to show: those that pass or were [`Self::added`], and
    /// the tasks they're inside of, so a subtask that matches keeps its parent.
    #[must_use]
    pub fn shown<'a>(&self, view: &'a ViewData, cx: &Cx, tasks: &[&'a Obj]) -> BTreeSet<&'a str> {
        let picks = self.picks();
        let chips = !self.chips_empty();
        let mut query = PageQuery::new(&self.query);
        let mut ids: BTreeSet<&str> = BTreeSet::new();
        for t in tasks {
            let added = t
                .get("id")
                .and_then(Value::as_str)
                .is_some_and(|i| self.added.contains(i));
            if !added && ((chips && !self.passes(cx, t, &picks)) || !query.matches(t)) {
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

/// `fuzzy.ts` `fold`: lower case, without accents ("Café" finds "cafe"): NFD, the marks
/// (`\p{M}`) taken off, then the whole string lower-cased as JS's `toLowerCase` does (a final
/// sigma included); plain ASCII only lower-cased. Appended to `out`.
fn fold_into(s: &str, out: &mut String) {
    if s.is_ascii() {
        let at = out.len();
        out.push_str(s);
        if let Some(added) = out.get_mut(at..) {
            added.make_ascii_lowercase();
        }
    } else {
        let bare: String = s.nfd().filter(|c| !is_combining_mark(*c)).collect();
        out.push_str(&bare.to_lowercase());
    }
}

/// `fuzzy.ts` `fold`, on its own.
#[must_use]
pub fn fold(s: &str) -> String {
    let mut out = String::with_capacity(s.len());
    fold_into(s, &mut out);
    out
}

/// JS's `\s` (what `fuzzy.ts` splits the query on).
const fn is_space(c: char) -> bool {
    matches!(
        c,
        '\t' | '\n' | '\u{0B}' | '\u{0C}' | '\r' | ' ' | '\u{A0}' | '\u{1680}' | '\u{2000}'
            ..='\u{200A}'
                | '\u{2028}'
                | '\u{2029}'
                | '\u{202F}'
                | '\u{205F}'
                | '\u{3000}'
                | '\u{FEFF}'
    )
}

/// `fuzzy.ts` `subsequence`: the letters of `term` appear in `text` in that order, gaps allowed
/// ("rpt" finds "report").
fn subsequence(term: &str, text: &str) -> bool {
    let mut rest = text;
    for c in term.chars() {
        let Some(at) = rest.find(c) else {
            return false;
        };
        rest = rest.get(at + c.len_utf8()..).unwrap_or_default();
    }
    true
}

/// What's typed in the page filter, ready to match many tasks (`fuzzy.ts` `fuzzyMatcher`): the
/// query folded and split into words once; each task's title, and its description and tags only
/// when a word isn't in the title, folded once per task into buffers kept between tasks.
pub struct PageQuery {
    words: Vec<String>,
    title: String,
    /// The description and the tags, folded, one per line: a word (no whitespace in it) can't
    /// match across two of them.
    rest: String,
}

impl PageQuery {
    /// The query's words (`fold(query).split(/\s+/).filter(Boolean)`).
    #[must_use]
    pub fn new(query: &str) -> Self {
        Self {
            words: fold(query)
                .split(is_space)
                .filter(|w| !w.is_empty())
                .map(str::to_owned)
                .collect(),
            title: String::new(),
            rest: String::new(),
        }
    }

    /// Nothing typed but whitespace: every task matches.
    #[must_use]
    pub fn is_empty(&self) -> bool {
        self.words.is_empty()
    }

    /// `fuzzyMatches(query, title, rest)`: every word is in `title` loosely (its letters in
    /// order) or in one of `rest` as written, both folded.
    pub fn texts_match<'a>(
        &mut self,
        title: &str,
        rest: impl IntoIterator<Item = &'a str>,
    ) -> bool {
        let Self {
            words,
            title: t,
            rest: r,
        } = self;
        if words.is_empty() {
            return true;
        }
        t.clear();
        fold_into(title, t);
        let mut rest = Some(rest);
        for w in words.iter() {
            if subsequence(w, t) {
                continue;
            }
            if let Some(texts) = rest.take() {
                r.clear();
                for o in texts {
                    fold_into(o, r);
                    r.push('\n');
                }
            }
            if !r.contains(w.as_str()) {
                return false;
            }
        }
        true
    }

    /// Whether task `t` matches: its title loosely, its description (`body`) and tags as written
    /// (`TaskFilter.shown`'s `matches(f.title, f.rest)`).
    pub fn matches(&mut self, t: &Obj) -> bool {
        if self.words.is_empty() {
            return true;
        }
        let str_of = |k: &str| t.get(k).and_then(Value::as_str).unwrap_or_default();
        let tags = t
            .get("tags")
            .and_then(Value::as_array)
            .into_iter()
            .flatten()
            .filter_map(Value::as_str);
        self.texts_match(str_of("title"), std::iter::once(str_of("body")).chain(tags))
    }
}

/// Narrows a smart view's tasks (Today, Upcoming, a view) to what `filter` shows, when anything
/// is chosen or typed (`TaskFilter.hides`, which every view of tasks takes): `open` and `done`
/// keep the tasks that pass and the tasks a passing one is inside of.
pub(super) fn narrow<'a>(
    view: &'a ViewData,
    cx: &Cx,
    filter: Option<&ListFilter>,
    open: &mut Vec<&'a Obj>,
    done: &mut Vec<&'a Obj>,
) {
    let Some(filter) = filter.filter(|f| !f.is_empty()) else {
        return;
    };
    // Every task is matched, as the web's `TaskFilter.shown` does: a matching subtask that isn't
    // on this screen still keeps the task it's inside of.
    let all: Vec<&Obj> = view.tasks.values().collect();
    let shown = filter.shown(view, cx, &all);
    let keep = |t: &&Obj| {
        t.get("id")
            .and_then(Value::as_str)
            .is_some_and(|i| shown.contains(i))
    };
    open.retain(keep);
    done.retain(keep);
}

/// What a view of tasks from every list (Today, Upcoming, a tag, …) offers in its filter bar:
/// Assigned to and Tags of the tasks counted. Types are a list's only (`nav.list`); a tag's own
/// page ([`super::views::ViewKind::Tag`], `here`) doesn't offer that tag.
pub(super) fn view_filters(
    view: &ViewData,
    cx: &Cx,
    filter: Option<&ListFilter>,
    chips: &Chips,
    here: Option<&str>,
) -> ListFilters {
    let none = ListFilter::default();
    let mut f = options_of(view, cx, filter.unwrap_or(&none), chips, 0);
    f.kinds = Vec::new();
    f.kinds_chip = None;
    if let Some(here) = here.map(tag_key) {
        f.tags.retain(|t| tag_key(&t.tag) != here);
        f.tags_chip = chip_pick(f.tags.iter().map(|t| t.pick.is_some()));
    }
    f
}

/// A change to a view of tasks from every list, for the filter bar's part of the patched models
/// ([`super::views_patch`], [`super::upcoming_patch`]).
pub(super) struct ViewChange<'a> {
    /// The tasks read, as they were and as they are now.
    pub(super) read: &'a [Change],
    /// Whether the view had task `id` among its open ones, and among its completed ones.
    pub(super) had: &'a dyn Fn(&str) -> (bool, bool),
    /// The tasks touched that are there now, and whether the view has them, open and completed.
    pub(super) came: &'a [(&'a Obj, bool, bool)],
    /// What the view picks from each list now.
    pub(super) picks: &'a [&'a ViewPicks],
    /// Its completed tasks show.
    pub(super) shows_done: bool,
}

impl ViewChange<'_> {
    /// `chips`, counted before the change, brought up to it: what the filter bar offers now (as
    /// [`view_filters`] of an unfiltered view counted again).
    pub(super) fn filters(
        &self,
        chips: &mut Chips,
        view: &ViewData,
        cx: &Cx,
        here: Option<&str>,
    ) -> ListFilters {
        if !self.count(chips) {
            let of = |ids: fn(&ViewPicks) -> &Vec<String>| -> Vec<&Obj> {
                self.picks
                    .iter()
                    .flat_map(|p| ids(p))
                    .filter_map(|id| view.tasks.get(id))
                    .collect()
            };
            let done = if self.shows_done {
                of(|p| &p.done)
            } else {
                Vec::new()
            };
            *chips = Chips::of_view(&of(|p| &p.shown), &done);
        }
        view_filters(view, cx, None, chips, here)
    }

    /// `false` when the counts can't tell ([`Chips::change`]).
    fn count(&self, chips: &mut Chips) -> bool {
        self.read.iter().all(|c| {
            let Some(id) = c.was.as_ref().or(c.now.as_ref()).and_then(id_of) else {
                return false;
            };
            let had = (self.had)(id);
            let has = self
                .came
                .iter()
                .find(|(t, ..)| id_of(t) == Some(id))
                .map_or((false, false), |&(_, shown, done)| (shown, done));
            let (was, now) = (c.was.as_ref(), c.now.as_ref());
            // (Had, but not a task before: can't be told.)
            if (had.0 || had.1) && was.is_none() || (has.0 || has.1) && now.is_none() {
                return false;
            }
            chips.change(was.filter(|_| had.0), now.filter(|_| has.0))
                && (!self.shows_done
                    || chips.change_done(was.filter(|_| had.1), now.filter(|_| has.1)))
        })
    }
}

fn id_of(t: &Obj) -> Option<&str> {
    t.get("id").and_then(Value::as_str)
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

impl ListFilters {
    /// These filters with the first `most` tags and every chosen one, for a shell whose Tags sheet
    /// is closed: an account can have thousands.
    #[must_use]
    pub fn with_tags_up_to(&self, most: usize) -> Self {
        let tags: Vec<TagOption> = self
            .tags
            .iter()
            .enumerate()
            .filter(|(i, t)| *i < most || t.pick.is_some())
            .map(|(_, t)| t.clone())
            .collect();
        Self {
            kinds: self.kinds.clone(),
            kinds_chip: self.kinds_chip.clone(),
            assignees: self.assignees.clone(),
            assignees_chip: self.assignees_chip.clone(),
            // (It names its first tag by its place, which moves when tags before it are left out.)
            tags_chip: chip_pick(tags.iter().map(|t| t.pick.is_some())),
            tags,
            active: self.active,
        }
    }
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

/// How many tasks `ts` are.
pub(super) fn count_of(ts: &[&Obj]) -> u32 {
    count(ts.len())
}

/// A view's completed tasks as [`Chips::of_view`] takes them: only while they show.
pub(super) const fn shown_done<'a, 'b>(mode: DoneMode, done: &'b [&'a Obj]) -> &'b [&'a Obj] {
    match mode {
        DoneMode::Off => &[],
        DoneMode::Inline | DoneMode::Section => done,
    }
}

/// The chips' options over `filterable` (the list's open tasks before the filter, with its
/// completed ones while they show: `model.filterable`; its open ones count for the Types chip)
/// and `routines` (how many routines the list has, the chip's Routines).
#[must_use]
pub fn filters_of(
    view: &ViewData,
    cx: &Cx,
    filter: &ListFilter,
    filterable: &[&Obj],
    routines: usize,
) -> ListFilters {
    // Types and Tags: open ones only, as the web counts `model.filterable`.
    let chips = Chips::of(filterable.iter().copied());
    options_of(view, cx, filter, &chips, routines)
}

/// [`filters_of`] with the tasks counted.
pub(super) fn options_of(
    view: &ViewData,
    cx: &Cx,
    filter: &ListFilter,
    chips: &Chips,
    routines: usize,
) -> ListFilters {
    let kinds: Vec<KindOption> = KINDS
        .iter()
        .map(|k| KindOption {
            kind: (*k).to_owned(),
            count: count(if *k == "habit" {
                routines
            } else {
                chips.kind(k)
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
    let (found, mut nobody) = chips.assignees(cx);
    let mut found: BTreeSet<String> = found.into_iter().map(str::to_owned).collect();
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
                let me = cx.me.as_deref() == Some(id.as_str());
                // Someone else by their address when they have no profile name (0mn7OSZk).
                let (name, avatar) = if me {
                    person_of(view, &id)
                } else {
                    person_known(view, &cx.emails, &id)
                };
                PersonOption {
                    me,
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
    let mut tags: Vec<(String, TagOption)> = chips
        .tags()
        .map(|(key, tag, n)| {
            // A chosen tag is matched by its key (`tagPick`) and offered as it was chosen, so
            // the shell's next choice replaces it.
            let chosen = filter.tags.iter().find(|(k, _)| tag_key(k) == key);
            let option = TagOption {
                color: auto_tag_color(key).to_owned(),
                pick: chosen.map(|(_, p)| *p),
                tag: chosen.map_or(tag, |(k, _)| k.as_str()).to_owned(),
                count: count(n),
            };
            (tag.to_lowercase(), option)
        })
        .collect();
    tags.sort_by(|(a, _), (b, _)| cmp_utf16(a, b));
    let mut tags: Vec<TagOption> = tags.into_iter().map(|(_, o)| o).collect();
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
        active: !filter.chips_empty(),
    }
}
