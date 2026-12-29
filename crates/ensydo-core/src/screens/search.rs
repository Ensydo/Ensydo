//! Search results (`apps/web` `SearchDialog.svelte`: what it finds for what's typed, with
//! `search-query.ts` for the filters and `taskHit`, `search-hits.ts` for what a found task shows;
//! the TS core's `tasks.ts` `searchTasks`, `searchLists`, `searchTags`, `recentTasks`).
//!
//! The tasks related by meaning (n232y15P) come from the shell, which asks the model
//! (`ensydo-core-uniffi`'s `Meaning`) and passes the hits in the key: [`related_tasks`] shows them
//! after the found ones, as the web's `FloatSearch.svelte` does.
//!
//! Not here: habits, commands and the tags' locale collation (tags sort by UTF-16 code units; the shell
//! words and sorts labels in the user's language). The web's "Search older done tasks too" isn't
//! needed: the screens read every record at start, so tasks done long ago are searched already.
//!
//! Filters are chips in the web's field. Here they are words in the query: `#tag` (a tag in use,
//! its subtags with it), `in:list` (a list's name or id), `@person` (`@me`, a user id or a
//! profile's name) and `is:open` or `is:done`. A word that names nothing stays a word to search
//! for. The results name the filters (`filters`, each with the token a shell's chip writes back)
//! and, while one is being typed at the end, what can follow it (`options`). The people offered
//! are the user, those whose profiles they have and the others known to be in their lists; who has
//! no profile name is named by their address when it's known ([`Cx::emails`]; the lists whose
//! people would tell it are asked for, [`unnamed_lists`], 0mn7OSZk). Words typed without a prefix
//! suggest the filters they could mean ([`suggested`]).

use std::collections::{BTreeMap, BTreeSet};

use ensydo_kernel::js::{cmp_utf16, truthy};
use ensydo_kernel::matching::{
    Word, count_hits, fold, fold_umlauts, folded, has_any, query_words, ranges,
};
use ensydo_kernel::tags::{TagNode, build_tag_tree, parent_tag, tag_key, visible_tag_rows};
use ensydo_kernel::tasks::{
    Obj, SearchText, all_tags, count_matches, may_match, recent_tasks, search_lists, search_tags,
    search_tasks_in, search_text,
};
use ensydo_kernel::view::ViewData;
use serde::{Deserialize, Serialize};
use serde_json::Value;

pub use crate::ago::{Ago, AgoUnit, ago};

use super::Cx;
use super::arrange::{as_read, hide_escapes};
use super::browse::ListIcon;
use super::calendars::Calendars;
use super::row::{Rows, TaskRow};
use super::search_events::EventHit;
use crate::ahead::labels_only;

/// How many tasks a typed search shows (`SearchDialog.svelte` `byWords.slice(0, 50)`).
const MOST_TASKS: usize = 50;
/// Tasks shown with nothing typed (`FEW_TASKS`).
const FEW_TASKS: usize = 6;
/// Tags shown with nothing typed (`FEW_TAGS`).
const FEW_TAGS: usize = 12;
/// How many recent tasks are read (`recentTasks(view, 20)`).
const RECENT: f64 = 20.0;
/// "+N" stops counting here (`search-query.ts` `MOST`).
const MOST: f64 = 99.0;

/// Where in a text the words are: `[start, end)` in UTF-16 code units (as JS strings count).
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Span {
    /// First code unit.
    pub start: usize,
    /// One past the last.
    pub end: usize,
}

/// Where a word was found in a task besides its title (`search-query.ts` `HitSource`).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(
    tag = "kind",
    rename_all = "camelCase",
    rename_all_fields = "camelCase"
)]
pub enum HitSource {
    /// The description.
    Body,
    /// A checklist line.
    Checklist {
        /// The line is checked.
        done: bool,
    },
    /// A comment.
    Comment {
        /// The author's user id.
        author: String,
        /// When (ISO).
        at: String,
        /// The author's profile name, else their address's name when it's known (empty when
        /// neither is).
        name: String,
        /// The author is the user.
        you: bool,
        /// How long ago it was written (`timeAgo`); none: just now.
        ago: Option<Ago>,
    },
    /// An attached file's name, or the text read from it.
    File {
        /// The file's name.
        name: String,
    },
    /// A tag (the text is `#tag`).
    Tag,
}

/// The line of context under a found task: a bit of text around the first word, with the words
/// marked (`taskHit` `context`).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Context {
    /// Where it's from.
    pub source: HitSource,
    /// The bit of text, with `…` where it was cut.
    pub text: String,
    /// The words in `text`.
    pub ranges: Vec<Span>,
}

/// A found task (`search-query.ts` `TaskHit`, with the row).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TaskHit {
    /// The task as a row shows it.
    pub row: TaskRow,
    /// The words in the row's title.
    pub title: Vec<Span>,
    /// A place a word is in when not all are in the title.
    pub context: Option<Context>,
    /// How many more times the words appear, besides the title and the context (at most 99).
    pub more: u32,
}

/// A found list (`SearchDialog.svelte` `foundLists`).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ListHit {
    /// The list's id.
    pub id: String,
    /// Its name.
    pub name: String,
    /// The section whose name matched, when the list's didn't.
    pub section: Option<String>,
    /// Its icon and colour, as Browse draws the list.
    #[serde(flatten)]
    pub mark: ListMark,
}

/// How a list is drawn where it's named: its icon in its colour (the web's `ListIcon` in
/// SearchDialog's found lists and the filter chips).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ListMark {
    /// Its icon (the Inbox's for the Inbox without one of its own).
    pub icon: ListIcon,
    /// Its colour as stored, `None` for none.
    pub color: Option<String>,
    /// It's the Inbox (drawn in the Inbox's colour when it has none of its own).
    pub inbox: bool,
}

impl ListMark {
    /// List `id`'s mark, from its record.
    pub(super) fn of(view: &ViewData, id: &str) -> Self {
        let fields = view.all_lists.get(id).map(|l| &l.fields);
        let stored = |key| fields.and_then(|f| text(f, key)).filter(|v| !v.is_empty());
        let inbox = fields.is_some_and(|f| truthy(f.get("inbox")));
        Self {
            icon: ListIcon::of(stored("icon"), inbox),
            color: stored("color").map(str::to_owned),
            inbox,
        }
    }
}

/// What search shows.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SearchResults {
    /// The query, as given.
    pub query: String,
    /// Found tasks (typed), or the recent ones (nothing typed): those opened last on this device,
    /// then the recently changed.
    pub tasks: Vec<TaskHit>,
    /// Recent tasks not shown (nothing typed).
    pub hidden_tasks: u32,
    /// Lists with the words in their name or a section's.
    pub lists: Vec<ListHit>,
    /// Tags with the words in them (typed), or the first of all in reading order.
    pub tags: Vec<String>,
    /// Tags not shown (nothing typed).
    pub hidden_tags: u32,
    /// Nothing typed: `tasks` are the recent ones.
    pub recent: bool,
    /// The filters in the query, in its order: what the shell shows as chips.
    pub filters: Vec<FilterOption>,
    /// The kind of filter being typed at the end of the query (`#tr`, `in:`), if one is.
    pub typing: Option<FilterKind>,
    /// What can follow it (`SearchDialog.svelte` `options`), without the filters already on: at
    /// most 12, all of them while only the prefix is there (`#`, `in:`).
    pub options: Vec<FilterOption>,
    /// The filters the last words typed could mean, without a prefix (`trip` for the list "Trip
    /// to Lisbon"): at most [`MOST_SUGGESTED`], without those already on ([`suggested`]).
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub suggested: Vec<Suggestion>,
    /// The shown calendars' events the words find (at most 5; none with filters on or nothing
    /// typed): [`super::search_events`].
    #[serde(default)]
    pub events: Vec<EventHit>,
    /// The tasks related by meaning that the words didn't find, best first: shown after
    /// `tasks`, under "Related" ([`related_tasks`]).
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub related: Vec<RelatedTask>,
    /// The colours of the tags it names, by tag ([`super::settings::tag_colors`]): the tags
    /// found, the filters on and offered, and those a task was found by.
    #[serde(default, skip_serializing_if = "BTreeMap::is_empty")]
    pub tag_colors: BTreeMap<String, String>,
}

impl SearchResults {
    /// Gives the tags it names their colours, from the settings record's `fields`.
    pub(super) fn color_tags(&mut self, fields: Option<&Obj>) {
        let filters = self
            .filters
            .iter()
            .chain(&self.options)
            .chain(self.suggested.iter().map(|s| &s.option))
            .filter(|o| o.kind == FilterKind::Tag)
            .map(|o| o.name.as_str());
        let hits = self
            .tasks
            .iter()
            .filter(|t| {
                t.context
                    .as_ref()
                    .is_some_and(|c| matches!(c.source, HitSource::Tag))
            })
            .flat_map(|t| t.row.tags.iter().map(String::as_str));
        let tags = self.tags.iter().map(String::as_str);
        self.tag_colors = super::settings::tag_colors(fields, tags.chain(filters).chain(hits));
    }
}

/// A related task as the shell passes it in the search's key: the binding's `MeaningHit` without
/// its score (a key is compared and ordered; the score is only for the order, which is kept).
#[derive(Debug, Clone, PartialEq, Eq, PartialOrd, Ord, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RelatedHit {
    /// The task's id.
    pub id: String,
    /// Which of its pieces matched (`meaning::pieces::task_pieces`).
    pub row: usize,
    /// The key of the texts it was indexed from: another key now and the piece isn't named.
    pub key: String,
}

/// What a related task matched by (`related.svelte.ts` `RelatedWhy`): the shell words it
/// (`search_why_title`, the file's name or `search_why_file`, `search_in_description`,
/// `search_in_checklist`) and adds `": text"` to all but the title.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RelatedWhy {
    /// Where the piece is from.
    pub kind: crate::meaning::pieces::PieceKind,
    /// The piece.
    pub text: String,
    /// The file's name, when it matched by one file's text.
    pub name: Option<String>,
}

/// A task search by meaning found (`FloatSearch.svelte`'s `near`).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RelatedTask {
    /// The task as a row shows it.
    pub row: TaskRow,
    /// What it matched by; none when the task changed since it was indexed.
    pub why: Option<RelatedWhy>,
}

/// A filter's kind (`search-query.ts` `FilterKind`).
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum FilterKind {
    /// `#tag`
    Tag,
    /// `in:list`
    List,
    /// `@person`
    Person,
    /// `is:open`, `is:done`
    Status,
}

/// A filter, on or offered: what it is called and what it is in a query.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct FilterOption {
    /// Its kind.
    pub kind: FilterKind,
    /// The word that means it in a query, by id where names can have spaces: `#travel`,
    /// `in:<list id>`, `@<user id>`, `is:done`.
    pub token: String,
    /// The tag, the list's name (empty: untitled), the person's profile name (else their
    /// address's name when it's known), or `open`/`done`.
    pub name: String,
    /// The person is the user.
    pub you: bool,
    /// A list's icon and colour (lists only).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub mark: Option<ListMark>,
}

/// A filter the last words typed could mean.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Suggestion {
    /// The filter.
    #[serde(flatten)]
    pub option: FilterOption,
    /// How many of the last words typed it stands for: they go when it's picked.
    pub replaces: usize,
}

/// A filter written in the query (`search-query.ts` `Filter`).
enum Filter {
    Tag(String),
    List(String),
    Person(String),
    Done(bool),
}

fn text<'a>(t: &'a Obj, key: &str) -> Option<&'a str> {
    t.get(key).and_then(Value::as_str)
}

fn objects<'a>(t: &'a Obj, key: &str) -> impl Iterator<Item = &'a Obj> {
    t.get(key)
        .and_then(Value::as_array)
        .into_iter()
        .flatten()
        .filter_map(Value::as_object)
}

fn list_field<'a>(view: &'a ViewData, id: &str, key: &str) -> Option<&'a str> {
    view.all_lists
        .get(id)
        .and_then(|l| l.fields.get(key))
        .and_then(Value::as_str)
}

/// The lists search offers (`nav.shownLists` without the lists made for a routine): the shown
/// ones, then the archived.
fn searchable(view: &ViewData) -> impl Iterator<Item = &String> {
    view.lists.iter().chain(&view.archived_lists).filter(|id| {
        !view
            .all_lists
            .get(id.as_str())
            .is_some_and(|l| truthy(l.fields.get("forRoutine")))
    })
}

/// `peopleOf`: who made, completed or is assigned a task, and who commented.
fn involves(t: &Obj, user: &str) -> bool {
    ["createdBy", "completedBy", "assignee"]
        .iter()
        .any(|k| text(t, k) == Some(user))
        || objects(t, "comments").any(|c| text(c, "author") == Some(user))
}

/// `passesFilters`: every kind of filter that is there, any one of its kind.
fn passes(t: &Obj, filters: &[Filter]) -> bool {
    let of = |keep: &dyn Fn(&Filter) -> bool, ok: &dyn Fn(&Filter) -> bool| {
        !filters.iter().any(keep) || filters.iter().filter(|f| keep(f)).any(ok)
    };
    let tags: Vec<&str> = t
        .get("tags")
        .and_then(Value::as_array)
        .into_iter()
        .flatten()
        .filter_map(Value::as_str)
        .collect();
    of(&|f| matches!(f, Filter::Tag(_)), &|f| {
        // A tag takes its subtags along: #work finds work/meeting too.
        matches!(f, Filter::Tag(tag) if tags.iter().any(|x| x == tag
            || x.strip_prefix(tag.as_str()).is_some_and(|r| r.starts_with('/'))))
    }) && of(
        &|f| matches!(f, Filter::List(_)),
        &|f| matches!(f, Filter::List(id) if text(t, "listId") == Some(id)),
    ) && of(
        &|f| matches!(f, Filter::Person(_)),
        &|f| matches!(f, Filter::Person(user) if involves(t, user)),
    ) && of(
        &|f| matches!(f, Filter::Done(_)),
        &|f| matches!(f, Filter::Done(done) if truthy(t.get("completedAt")) == *done),
    )
}

/// The part of `token` after `prefix`, when it starts with it (any case).
fn after_prefix<'a>(token: &'a str, prefix: &str) -> Option<&'a str> {
    let head = token.get(..prefix.len())?;
    head.eq_ignore_ascii_case(prefix)
        .then(|| token.get(prefix.len()..))
        .flatten()
        .filter(|r| !r.is_empty())
}

/// `tags` with the parents only their subtags name (`work` of `work/trip`), each before its first:
/// the tags shown with nothing typed have them too, and one filters like any other.
fn with_parents(tags: &[String]) -> Vec<String> {
    let mut seen: BTreeSet<String> = tags.iter().map(|t| tag_key(t)).collect();
    let mut all = Vec::with_capacity(tags.len());
    for tag in tags {
        let at = all.len();
        let mut of = parent_tag(tag);
        while let Some(parent) = of {
            if seen.insert(tag_key(parent)) {
                all.insert(at, parent.to_owned());
            }
            of = parent_tag(parent);
        }
        all.push(tag.clone());
    }
    all
}

/// The user a `@name` means: `me`, a user id, or the name of a profile.
fn person(view: &ViewData, cx: &Cx, name: &str) -> Option<String> {
    let lower = name.to_lowercase();
    if lower == "me" {
        return cx.me.clone();
    }
    if cx.me.as_deref() == Some(name) {
        return Some(name.to_owned());
    }
    view.profile_spaces
        .iter()
        .find_map(|(user, space)| {
            let profile = view.profiles.get(space.as_str()?)?;
            let named = text(profile, "name")?.to_lowercase() == lower;
            (named || user == name).then(|| user.clone())
        })
        // Someone in the user's lists without a profile (as offered: by id, 0mn7OSZk).
        .or_else(|| in_a_list(cx, name).then(|| name.to_owned()))
}

/// Splits the query into filters and the words left to search for.
fn read_query(view: &ViewData, cx: &Cx, tags: &[String], query: &str) -> (Vec<Filter>, String) {
    let mut filters = Vec::new();
    let mut rest: Vec<&str> = Vec::new();
    for token in query.split_whitespace() {
        let found = if let Some(name) = token.strip_prefix('#').filter(|n| !n.is_empty()) {
            let key = tag_key(name);
            tags.iter()
                .find(|t| tag_key(t) == key)
                .map(|t| Filter::Tag(t.clone()))
        } else if let Some(name) = after_prefix(token, "in:") {
            let lower = name.to_lowercase();
            // A list's name, or its id (what a chip writes: names can have spaces).
            searchable(view)
                .find(|id| {
                    *id == name
                        || list_field(view, id, "name").is_some_and(|n| n.to_lowercase() == lower)
                })
                .map(|id| Filter::List(id.clone()))
        } else if let Some(name) = token.strip_prefix('@').filter(|n| !n.is_empty()) {
            person(view, cx, name).map(Filter::Person)
        } else if let Some(status) = after_prefix(token, "is:") {
            let word = status.to_lowercase();
            STATUS_WORDS
                .iter()
                .find(|(_, words)| words.contains(&word.as_str()))
                .map(|(done, _)| Filter::Done(*done))
        } else {
            None
        };
        match found {
            Some(f) => filters.push(f),
            None => rest.push(token),
        }
    }
    (filters, rest.join(" "))
}

/// What a status is typed as after `is:`, in the apps' languages: English (what a chip writes)
/// first.
const STATUS_WORDS: [(bool, [&str; 2]); 2] =
    [(false, ["open", "offen"]), (true, ["done", "erledigt"])];

/// How many options a filter with letters typed offers (`options.slice(0, 12)`).
const MOST_OPTIONS: usize = 12;

/// How many filters are suggested for the words typed.
const MOST_SUGGESTED: usize = 4;

/// How many of the last words typed a suggested filter can stand for.
const MOST_REPLACED: usize = 5;
/// A tag is suggested for letters inside one of its words from this many on.
const LETTERS_INSIDE: usize = 3;

/// What each kind is typed as (`FILTER_PREFIXES`), in the web's order.
const PREFIXES: [(FilterKind, &str); 4] = [
    (FilterKind::Tag, "#"),
    (FilterKind::List, "in:"),
    (FilterKind::Person, "@"),
    (FilterKind::Status, "is:"),
];

/// A person's profile name (empty when they have none shared).
fn profile_name<'a>(view: &'a ViewData, user: &str) -> &'a str {
    view.profile_spaces
        .get(user)
        .and_then(Value::as_str)
        .and_then(|space| view.profiles.get(space))
        .and_then(|p| text(p, "name"))
        .unwrap_or("")
}

/// A person's name (`SearchDialog.svelte`'s `nameOf(id, email)`): their profile name; someone
/// else's without one, their address's name when it's known ([`Cx::emails`], 0mn7OSZk); else
/// empty.
fn name_of(view: &ViewData, cx: &Cx, user: &str) -> String {
    let own = profile_name(view, user);
    if !own.is_empty() || cx.me.as_deref() == Some(user) {
        return own.to_owned();
    }
    super::members::person_known(view, &cx.emails, user).0
}

/// Whether `user` is among the people known of a list ([`Cx::people`]).
fn in_a_list(cx: &Cx, user: &str) -> bool {
    cx.people.values().any(|p| p.contains(user))
}

fn person_option(view: &ViewData, cx: &Cx, user: &str) -> FilterOption {
    FilterOption {
        kind: FilterKind::Person,
        token: format!("@{user}"),
        name: name_of(view, cx, user),
        you: cx.me.as_deref() == Some(user),
        mark: None,
    }
}

fn status_option(done: bool) -> FilterOption {
    FilterOption {
        kind: FilterKind::Status,
        token: if done { "is:done" } else { "is:open" }.to_owned(),
        name: if done { "done" } else { "open" }.to_owned(),
        you: false,
        mark: None,
    }
}

/// A filter as a chip shows it.
fn option_of(view: &ViewData, cx: &Cx, f: &Filter) -> FilterOption {
    match f {
        Filter::Tag(tag) => FilterOption {
            kind: FilterKind::Tag,
            token: format!("#{tag}"),
            name: tag.clone(),
            you: false,
            mark: None,
        },
        Filter::List(id) => FilterOption {
            kind: FilterKind::List,
            token: format!("in:{id}"),
            name: list_field(view, id, "name").unwrap_or("").to_owned(),
            you: false,
            mark: Some(ListMark::of(view, id)),
        },
        Filter::Person(user) => person_option(view, cx, user),
        Filter::Done(done) => status_option(*done),
    }
}

/// The filter being typed at the end of the query (`typedFilter`): its kind and what follows the
/// prefix. A query that ends in a space has finished its last word.
fn typed_filter(query: &str) -> Option<(FilterKind, &str)> {
    if query.ends_with(char::is_whitespace) {
        return None;
    }
    let last = query.split_whitespace().last()?;
    PREFIXES.iter().find_map(|&(kind, prefix)| {
        let head = last.get(..prefix.len())?;
        head.eq_ignore_ascii_case(prefix)
            .then(|| last.get(prefix.len()..))
            .flatten()
            .map(|rest| (kind, rest))
    })
}

/// `matchOptions`: the options whose names have every typed word, those with a word that starts
/// with the first typed word first. The user is also `me`.
fn match_options(options: Vec<FilterOption>, typed: &str) -> Vec<FilterOption> {
    let words = query_words(typed);
    let Some(first) = words.first() else {
        return options;
    };
    let named = |o: &FilterOption| {
        if o.you && o.name.is_empty() {
            "me".to_owned()
        } else if o.you {
            format!("{} me", o.name)
        } else if o.kind == FilterKind::Status {
            // In any of the apps' languages.
            STATUS_WORDS
                .iter()
                .find(|(_, words)| words.contains(&o.name.as_str()))
                .map_or_else(|| o.name.clone(), |(_, words)| words.join(" "))
        } else {
            o.name.clone()
        }
    };
    let has: Vec<FilterOption> = options
        .into_iter()
        .filter(|o| {
            let name = named(o);
            words
                .iter()
                .all(|w| has_any(&name, std::slice::from_ref(w)))
        })
        .collect();
    let starts = |o: &FilterOption| {
        query_words(&named(o))
            .iter()
            .any(|w| w.plain.starts_with(&first.plain))
    };
    let (first_ones, rest): (Vec<_>, Vec<_>) = has.into_iter().partition(|o| starts(o));
    first_ones.into_iter().chain(rest).collect()
}

/// Every filter of a kind.
fn options_of(view: &ViewData, cx: &Cx, tags: &[String], kind: FilterKind) -> Vec<FilterOption> {
    match kind {
        FilterKind::Tag => tags
            .iter()
            .map(|t| option_of(view, cx, &Filter::Tag(t.clone())))
            .collect(),
        FilterKind::List => searchable(view)
            .map(|id| option_of(view, cx, &Filter::List(id.clone())))
            .collect(),
        // The user, then the people whose profiles they have, then the others in their lists
        // (`SearchDialog.svelte`'s `people`: named by their address, 0mn7OSZk).
        FilterKind::Person => {
            let profiled = view
                .profile_spaces
                .keys()
                .filter(|u| Some(*u) != cx.me.as_ref());
            let listed: BTreeSet<&String> = cx
                .people
                .values()
                .flatten()
                .filter(|u| Some(*u) != cx.me.as_ref() && !view.profile_spaces.contains_key(*u))
                .collect();
            cx.me
                .iter()
                .chain(profiled)
                .chain(listed)
                .map(|u| person_option(view, cx, u))
                .filter(|o| o.you || !o.name.is_empty())
                .collect()
        }
        FilterKind::Status => vec![status_option(false), status_option(true)],
    }
}

/// What can follow the filter being typed (`options`), without the ones already on.
fn offered(
    view: &ViewData,
    cx: &Cx,
    tags: &[String],
    kind: FilterKind,
    typed: &str,
    on: &[FilterOption],
) -> Vec<FilterOption> {
    let most = if typed.is_empty() {
        usize::MAX
    } else {
        MOST_OPTIONS
    };
    match_options(options_of(view, cx, tags, kind), typed)
        .into_iter()
        .filter(|o| !on.iter().any(|f| f.token == o.token))
        .take(most)
        .collect()
}

/// A text's words for [`suggested`], split at everything but letters and digits: each without its
/// accents, and with ä as ae.
fn name_words(s: &str) -> Vec<[String; 2]> {
    s.split(|c: char| !c.is_alphanumeric())
        .filter(|w| !w.is_empty())
        .map(|w| [fold(w), fold_umlauts(w)])
        .collect()
}

/// Whether the typed words follow each other in a name: whole ones, the last as far as it's typed.
/// Where in the name they start.
fn run_in(name: &[[String; 2]], typed: &[[String; 2]]) -> Option<usize> {
    let last = typed.len().checked_sub(1)?;
    name.windows(typed.len()).position(|run| {
        run.iter().zip(typed).enumerate().all(|(i, (n, t))| {
            n.iter().any(|n| {
                t.iter()
                    .any(|t| if i == last { n.starts_with(t) } else { n == t })
            })
        })
    })
}

/// The filters the last words typed could mean, without the ones `on`: a tag, list, person or
/// status with a word that starts like the last one typed (`tr`: the tag `travel`, the list "Trip to
/// Lisbon"); more words typed of the same name count together, and such a name comes first. Then
/// each kind's best, in turn. The user's `me` only as the whole word. A space after the word doesn't
/// end it: some keyboards write one after every word.
fn suggested(
    view: &ViewData,
    cx: &Cx,
    tags: &[String],
    query: &str,
    on: &[FilterOption],
) -> Vec<Suggestion> {
    let is_filter = |w: &str| {
        PREFIXES.iter().any(|(_, p)| {
            w.get(..p.len())
                .is_some_and(|head| head.eq_ignore_ascii_case(p))
        })
    };
    let last: Vec<&str> = query
        .split_whitespace()
        .rev()
        .take_while(|w| !is_filter(w))
        .take(MOST_REPLACED)
        .collect();
    // The last word, the last two, …: the most first.
    let runs: Vec<(usize, Vec<[String; 2]>)> = (1..=last.len())
        .rev()
        .filter_map(|n| {
            let mut run: Vec<&str> = last.iter().take(n).copied().collect();
            run.reverse();
            let words = name_words(&run.join(" "));
            (!words.is_empty()).then_some((n, words))
        })
        .collect();
    let means = |o: &FilterOption| -> Option<(usize, usize)> {
        let names: Vec<&str> = if o.kind == FilterKind::Status {
            // In any of the apps' languages.
            STATUS_WORDS
                .iter()
                .filter(|(_, words)| words.contains(&o.name.as_str()))
                .flat_map(|(_, words)| words.iter().copied())
                .collect()
        } else {
            vec![o.name.as_str()]
        };
        let names: Vec<Vec<[String; 2]>> = names.into_iter().map(name_words).collect();
        runs.iter()
            .find_map(|(n, typed)| {
                let at = names.iter().filter_map(|name| run_in(name, typed)).min()?;
                Some((*n, at))
            })
            // Tags show nowhere else among what's found: also by letters inside a word, after the others.
            .or_else(|| {
                let word = runs.last().filter(|(n, _)| *n == 1)?.1.last()?;
                let inside = o.kind == FilterKind::Tag
                    && word[0].chars().count() >= LETTERS_INSIDE
                    && names
                        .iter()
                        .flatten()
                        .any(|name| name.iter().any(|n| word.iter().any(|w| n.contains(w))));
                inside.then_some((1, usize::MAX))
            })
            .or_else(|| {
                let me = o.you && last.first().is_some_and(|w| w.eq_ignore_ascii_case("me"));
                me.then_some((1, 0))
            })
    };
    // (By the words it stands for, the most first; then its place in its kind; then the kinds.)
    let mut found: Vec<(std::cmp::Reverse<usize>, usize, Suggestion)> = Vec::new();
    for (kind, _) in PREFIXES {
        let mut of_kind: Vec<((std::cmp::Reverse<usize>, usize), FilterOption)> =
            options_of(view, cx, tags, kind)
                .into_iter()
                .filter(|o| !on.iter().any(|f| f.token == o.token))
                .filter_map(|o| {
                    let (n, at) = means(&o)?;
                    Some(((std::cmp::Reverse(n), at), o))
                })
                .collect();
        of_kind.sort_by_key(|(rank, _)| *rank);
        found.extend(of_kind.into_iter().take(MOST_SUGGESTED).enumerate().map(
            |(i, ((n, _), option))| {
                let replaces = n.0;
                (n, i, Suggestion { option, replaces })
            },
        ));
    }
    found.sort_by_key(|(n, i, _)| (*n, *i));
    found
        .into_iter()
        .take(MOST_SUGGESTED)
        .map(|f| f.2)
        .collect()
}

/// The shared lists (`shared`) in which `results` would call someone "Someone" (no profile name,
/// no known address in `emails`): a found comment's author's (the task's list), a person filter's
/// (the lists known to have them), and while a person is typed every one whose people aren't known
/// or include such a one (`SearchDialog.svelte`'s `people` reads every list's). Their people are
/// asked for, so they're named by their address (0mn7OSZk).
pub(super) fn unnamed_lists(
    view: &ViewData,
    cx: &Cx,
    emails: &super::members::Emails,
    shared: &BTreeSet<String>,
    results: &SearchResults,
) -> BTreeSet<String> {
    let unnamed = |u: &str| super::members::unnamed(view, emails, cx.me.as_deref(), u);
    let mut out = BTreeSet::new();
    for hit in &results.tasks {
        if let Some(Context {
            source: HitSource::Comment { author, .. },
            ..
        }) = &hit.context
            && shared.contains(&hit.row.list_id)
            && unnamed(author)
        {
            out.insert(hit.row.list_id.clone());
        }
    }
    let chosen = results
        .filters
        .iter()
        .filter(|f| f.kind == FilterKind::Person)
        .filter_map(|f| f.token.strip_prefix('@'))
        .filter(|u| unnamed(u));
    for user in chosen {
        let theirs = cx.people.iter().filter(|(_, p)| p.contains(user));
        out.extend(
            theirs
                .map(|(l, _)| l)
                .filter(|l| shared.contains(*l))
                .cloned(),
        );
    }
    if results.typing == Some(FilterKind::Person) {
        let ask = |l: &&String| {
            cx.people
                .get(*l)
                .is_none_or(|p| p.iter().any(|u| unnamed(u)))
        };
        out.extend(shared.iter().filter(ask).cloned());
    }
    out
}

/// `plainMarkdown`: markdown as it reads (no markers, links as their text, one line).
pub(crate) fn plain_markdown(md: &str) -> String {
    let text = labels_only(&labels_only(&hide_escapes(md), "!["), "[");
    let lines: String = text
        .split('\n')
        .map(strip_block)
        .collect::<Vec<_>>()
        .join("\n");
    let plain = lines
        .replace("**", "")
        .replace("__", "")
        .replace("~~", "")
        .replace('`', "");
    let emphasised = as_read(&unemphasise(&plain.chars().collect::<Vec<_>>()));
    emphasised.split_whitespace().collect::<Vec<_>>().join(" ")
}

/// Every run of whitespace as one space, the ends kept (`replace(/\s+/g, ' ')`).
fn one_space(s: &str) -> String {
    let mut out = String::with_capacity(s.len());
    let mut gap = false;
    for c in s.chars() {
        if c.is_whitespace() {
            if !gap {
                out.push(' ');
            }
            gap = true;
        } else {
            out.push(c);
            gap = false;
        }
    }
    out
}

/// A line without its heading, quote, list or task marker.
fn strip_block(line: &str) -> &str {
    let indent: usize = line
        .chars()
        .take_while(|c| c.is_whitespace())
        .map(char::len_utf8)
        .sum();
    if line.get(..indent).map_or(0, |s| s.chars().count()) > 3 {
        return line;
    }
    let Some(body) = line.get(indent..) else {
        return line;
    };
    let marker = |s: &str| -> usize {
        let hashes = s.chars().take_while(|&c| c == '#').count();
        if (1..=6).contains(&hashes) {
            return hashes;
        }
        if s.starts_with('>') {
            return 1;
        }
        if let Some(r) = s.strip_prefix(['-', '*', '+'])
            && let Some(inner) = r.trim_start().strip_prefix('[')
            && r.starts_with(char::is_whitespace)
            && inner.get(1..2) == Some("]")
            && inner.starts_with([' ', 'x', 'X'])
            && inner
                .get(2..)
                .is_some_and(|a| a.starts_with(char::is_whitespace))
        {
            return s.len() - inner.get(2..).unwrap_or_default().len();
        }
        if s.starts_with(['-', '*', '+']) {
            return 1;
        }
        let digits = s.chars().take_while(char::is_ascii_digit).count();
        if digits > 0 && s.get(digits..).is_some_and(|r| r.starts_with(['.', ')'])) {
            return digits + 1;
        }
        0
    };
    let len = marker(body);
    let after = body.get(len..).unwrap_or_default();
    if len > 0 && after.starts_with(char::is_whitespace) {
        after.trim_start()
    } else {
        line
    }
}

/// `*x*` and `_x_` as `x`, where they stand apart from word characters.
fn unemphasise(chars: &[char]) -> String {
    let word = |c: char| c.is_ascii_alphanumeric() || c == '_';
    let mut out = String::new();
    let mut i = 0;
    while let Some(&c) = chars.get(i) {
        if matches!(c, '*' | '_') && (i == 0 || chars.get(i - 1).is_some_and(|&p| !word(p))) {
            let from = i + 1;
            let close = chars
                .get(from..)
                .and_then(|r| r.iter().position(|&x| matches!(x, '*' | '_')));
            if let Some(close) = close.map(|p| p + from)
                && let Some(inner) = chars.get(from..close).filter(|s| {
                    s.first().is_some_and(|c| !c.is_whitespace())
                        && s.last().is_some_and(|c| !c.is_whitespace())
                })
                && chars.get(close + 1).is_none_or(|&n| !word(n))
            {
                out.extend(inner);
                i = close + 1;
                continue;
            }
        }
        out.push(c);
        i += 1;
    }
    out
}

fn spans(rs: Vec<(usize, usize)>) -> Vec<Span> {
    rs.into_iter()
        .map(|(start, end)| Span { start, end })
        .collect()
}

/// `snippet`: the bit of `text` around the first of the words in it, about `radius` code units
/// before it and `after` after, cut at a space where there's one near, with `…` where it was cut.
fn snippet(text: &str, words: &[Word], radius: usize, after: usize) -> Option<(String, Vec<Span>)> {
    let rs = ranges(text, words);
    let first = *rs.first()?;
    let u: Vec<u16> = text.encode_utf16().collect();
    let len = u.len();
    // Near the end, the window starts earlier instead of cutting a text that would fit.
    let mut start = first
        .0
        .saturating_sub(radius)
        .min(len.saturating_sub(radius + after));
    let mut end = len.min(first.1 + after);
    let space = u16::from(b' ');
    if start > 0
        && let Some(s) = u
            .get(start..)
            .and_then(|r| r.iter().position(|&c| c == space))
        && start + s < first.0
    {
        start = start + s + 1;
    }
    if end < len
        && let Some(s) = u
            .get(..=end)
            .and_then(|r| r.iter().rposition(|&c| c == space))
        && s > first.1
    {
        end = s;
    }
    let cut_start = start > 0;
    let shift = usize::from(cut_start);
    let inside = rs
        .iter()
        .filter(|r| r.1 > start && r.0 < end)
        .map(|r| Span {
            start: r.0.max(start) - start + shift,
            end: r.1.min(end) - start + shift,
        })
        .collect();
    let body = String::from_utf16_lossy(u.get(start..end)?);
    let mut out = String::new();
    if cut_start {
        out.push('…');
    }
    out.push_str(&body);
    if end < len {
        out.push('…');
    }
    Some((out, inside))
}

/// `countMatchesIn`: about how many places the words are in `text`, at most 99.
fn count(text: &str, words: &[Word]) -> f64 {
    count_hits(&folded(text), words, MOST, 0.0, 0.0)
}

/// `f64` count to a number.
fn whole(n: f64) -> u32 {
    #[expect(
        clippy::cast_possible_truncation,
        clippy::cast_sign_loss,
        reason = "a count from 0 to 99"
    )]
    let n = n.max(0.0).round() as u32;
    n
}

/// `taskHit`: what a found task shows: its title with the words marked, a line of context when a
/// word isn't in the title (a comment first), and how many more matches it has.
/// A comment's context says who wrote it and how long ago (`personName`, `timeAgo`).
fn with_author(mut hit: TaskHit, view: &ViewData, cx: &Cx) -> TaskHit {
    if let Some(Context {
        source:
            HitSource::Comment {
                author,
                at,
                name,
                you,
                ago: when,
            },
        ..
    }) = hit.context.as_mut()
    {
        *name = name_of(view, cx, author);
        *you = cx.me.as_deref() == Some(author.as_str());
        *when = ago(at, cx.now);
    }
    hit
}

fn task_hit(row: TaskRow, t: &Obj, words: &[Word]) -> TaskHit {
    let title = text(t, "title").unwrap_or_default();
    let marked = spans(ranges(title, words));
    let total = count_matches(t, words, MOST);
    let missing: Vec<Word> = words
        .iter()
        .filter(|w| !has_any(title, std::slice::from_ref(w)))
        .cloned()
        .collect();
    let bare = |more: f64| TaskHit {
        row: row.clone(),
        title: marked.clone(),
        context: None,
        more: whole(more),
    };
    if missing.is_empty() {
        return bare(total);
    }
    let mut places: Vec<(HitSource, String)> = Vec::new();
    places.push((
        HitSource::Body,
        plain_markdown(text(t, "body").unwrap_or("")),
    ));
    for line in objects(t, "checklist") {
        places.push((
            HitSource::Checklist {
                done: truthy(line.get("done")),
            },
            text(line, "text").unwrap_or_default().to_owned(),
        ));
    }
    // Newest comment first: the latest word on it is the likeliest to matter.
    let comments: Vec<&Obj> = objects(t, "comments").collect();
    for c in comments.iter().rev() {
        places.push((
            HitSource::Comment {
                author: text(c, "author").unwrap_or_default().to_owned(),
                at: text(c, "createdAt").unwrap_or_default().to_owned(),
                name: String::new(),
                you: false,
                ago: None,
            },
            plain_markdown(text(c, "body").unwrap_or("")),
        ));
    }
    for x in std::iter::once(t).chain(comments.iter().copied()) {
        for a in objects(x, "attachments") {
            let name = text(a, "name").unwrap_or_default();
            let read = one_space(text(a, "text").unwrap_or_default());
            for body in [name.to_owned(), read] {
                places.push((
                    HitSource::File {
                        name: name.to_owned(),
                    },
                    body,
                ));
            }
        }
    }
    for tag in t
        .get("tags")
        .and_then(Value::as_array)
        .into_iter()
        .flatten()
    {
        if let Some(tag) = tag.as_str() {
            places.push((HitSource::Tag, format!("#{tag}")));
        }
    }
    // The place to show has a word the title lacks: a comment if one does, else the first.
    let useful: Vec<&(HitSource, String)> = places
        .iter()
        .filter(|(_, body)| !body.is_empty() && has_any(body, &missing))
        .collect();
    let best = useful
        .iter()
        .find(|p| matches!(p.0, HitSource::Comment { .. }))
        .or_else(|| useful.iter().find(|p| !matches!(p.0, HitSource::Tag)))
        .or_else(|| useful.first());
    let Some((source, body)) = best else {
        return bare(total);
    };
    let (shown, marks) = snippet(body, words, 18, 90).unwrap_or_default();
    TaskHit {
        row,
        title: marked,
        context: Some(Context {
            source: source.clone(),
            text: shown,
            ranges: marks,
        }),
        more: whole(total - count(body, words)),
    }
}

/// Whether task `t` (as it was or is now) can change what `query` finds: with nothing typed (the
/// recent tasks) or a `#tag` typed, any task; a task with tags (the tags offered, what `#` reads);
/// else one the words can find (with a typo or not) or, with filters alone, one through them. A
/// change to tasks that can't, before and after, leaves the results as they were.
pub(super) fn concerns(view: &ViewData, cx: &Cx, query: &str, t: &Obj) -> bool {
    if query.trim().is_empty()
        || query.split_whitespace().any(|w| w.starts_with('#'))
        || t.get("tags")
            .and_then(Value::as_array)
            .is_some_and(|tags| !tags.is_empty())
    {
        return true;
    }
    // (Tags read only `#` tokens: there are none.)
    let (filters, words) = read_query(view, cx, &[], query);
    if words.trim().is_empty() {
        filters.is_empty() || passes(t, &filters)
    } else {
        may_match(&search_text(t), &words)
    }
}

/// The search's model for `query`, with the tasks `opened` last on this device: [`SearchResults`].
#[must_use]
pub fn build(view: &ViewData, cx: &Cx, query: &str, opened: &[String]) -> SearchResults {
    build_related(view, cx, query, opened, &[])
}

/// [`build`] with the tasks search by meaning found `related` (the key's).
#[must_use]
pub fn build_related(
    view: &ViewData,
    cx: &Cx,
    query: &str,
    opened: &[String],
    related: &[RelatedHit],
) -> SearchResults {
    build_from(
        &Rows::fresh(view, &cx.today, cx.me.as_deref()),
        view,
        cx,
        query,
        opened,
        None,
        related,
    )
}

/// The tasks of `opened` (opened or added last on this device, newest first) that are still in a
/// shown list, as `items.svelte.ts` `recentTaskItems` keeps them.
fn still_there<'a>(view: &'a ViewData, opened: &[String]) -> Vec<&'a Obj> {
    opened
        .iter()
        .filter_map(|id| {
            let t = view.tasks.get(id)?;
            let list = text(t, "listId")?;
            let l = view.all_lists.get(list)?;
            (view.lists.iter().any(|x| x == list) && (l.open.contains(id) || l.done.contains(id)))
                .then_some(t)
        })
        .collect()
}

/// [`build`] with the tasks' texts kept in `rows`' cache between searches: typing a letter
/// searches again without folding every task's text again. With nothing typed, the tasks of
/// `opened` come first and the recently changed ones fill up.
pub(super) fn build_from(
    rows: &Rows<'_>,
    view: &ViewData,
    cx: &Cx,
    query: &str,
    opened: &[String],
    calendars: Option<&Calendars>,
    related: &[RelatedHit],
) -> SearchResults {
    let tasks_of =
        |ids: &[String]| -> Vec<&Obj> { ids.iter().filter_map(|id| view.tasks.get(id)).collect() };
    // Each shown list's open tasks, then its done ones (`allTags`'s and `recentTasks`' parts).
    let mut parts: Vec<Vec<&Obj>> = Vec::new();
    for l in view.lists.iter().filter_map(|id| view.all_lists.get(id)) {
        parts.push(tasks_of(&l.open));
        parts.push(tasks_of(&l.done));
    }
    let slices: Vec<&[&Obj]> = parts.iter().map(Vec::as_slice).collect();
    let collate = |a: &str, b: &str| cmp_utf16(a, b);
    let counted = all_tags(&slices, &collate);
    let tags: Vec<String> = counted.iter().map(|t| t.0.clone()).collect();
    let filterable = with_parents(&tags);
    // With its list's look, not its section (the web's search names only the list).
    let row = |t: &Obj| rows.make(t, None, false);

    let (filters, words) = read_query(view, cx, &filterable, query);
    let on: Vec<FilterOption> = filters.iter().map(|f| option_of(view, cx, f)).collect();
    let typing = typed_filter(query);
    let options = typing.map_or_else(Vec::new, |(kind, typed)| {
        // Without the filters already chips (the word being typed isn't one yet).
        let head = query.trim_end_matches(|c: char| !c.is_whitespace());
        let (chips, _) = read_query(view, cx, &filterable, head);
        let chips: Vec<FilterOption> = chips.iter().map(|f| option_of(view, cx, f)).collect();
        offered(view, cx, &filterable, kind, typed, &chips)
    });
    let typing = typing.map(|t| t.0);
    let suggested = if typing.is_none() {
        suggested(view, cx, &filterable, query, &on)
    } else {
        Vec::new()
    };
    let has_text = !words.trim().is_empty();
    if !has_text && filters.is_empty() {
        // Nothing typed: the recent tasks (a few), the tags in reading order (a few).
        let mut recent = still_there(view, opened);
        let changed = recent_tasks(&slices, RECENT);
        for t in changed
            .iter()
            .filter_map(|&(p, i)| slices.get(p)?.get(i).copied())
        {
            if !recent.iter().any(|r| text(r, "id") == text(t, "id")) {
                recent.push(t);
            }
        }
        let shown: Vec<TaskHit> = recent
            .iter()
            .take(FEW_TASKS)
            .map(|t| task_hit(row(t), t, &[]))
            .collect();
        let tree = build_tag_tree(&counted, &collate);
        let rows = visible_tag_rows(&tree, &|_| false, &|n: &TagNode| n.tag.clone(), &|n| {
            n.children.clone()
        });
        let hidden = |all: usize, shown: usize| u32::try_from(all - shown).unwrap_or(u32::MAX);
        return SearchResults {
            query: query.to_owned(),
            hidden_tasks: hidden(recent.len(), shown.len()),
            tasks: shown,
            lists: Vec::new(),
            hidden_tags: hidden(rows.len(), rows.len().min(FEW_TAGS)),
            tags: rows.into_iter().take(FEW_TAGS).map(|n| n.tag).collect(),
            recent: true,
            filters: on,
            typing,
            options,
            suggested,
            events: Vec::new(),
            related: Vec::new(),
            tag_colors: BTreeMap::new(),
        };
    }

    // The tasks the words find (all of them when only filters are typed), through the filters.
    // Every list's open tasks first, then every list's done ones, as the web concatenates.
    let all: Vec<&Obj> = slices
        .iter()
        .step_by(2)
        .chain(slices.iter().skip(1).step_by(2))
        .flat_map(|p| p.iter().copied())
        .collect();
    let (order, found_words) = if has_text {
        let texts: Vec<std::sync::Arc<SearchText>> = all.iter().map(|t| rows.text(t)).collect();
        let refs: Vec<&SearchText> = texts.iter().map(AsRef::as_ref).collect();
        search_tasks_in(&all, &refs, &words)
    } else {
        ((0..all.len()).collect(), Vec::new())
    };
    let tasks: Vec<TaskHit> = order
        .iter()
        .filter_map(|&i| all.get(i).copied())
        .filter(|t| passes(t, &filters))
        .take(MOST_TASKS)
        .map(|t| with_author(task_hit(row(t), t, &found_words), view, cx))
        .collect();

    // With filters on, only tasks are found (the filters are about tasks).
    let (lists, tags, events) = if filters.is_empty() {
        let events = calendars.map_or_else(Vec::new, |c| {
            super::calendars::search(c, view, cx, &query_words(&words))
        });
        (found_lists(view, &words), found_tags(&tags, &words), events)
    } else {
        (Vec::new(), Vec::new(), Vec::new())
    };
    let related = related_tasks(&tasks, view, &filters, related, &row);
    SearchResults {
        query: query.to_owned(),
        tasks,
        hidden_tasks: 0,
        lists,
        tags,
        hidden_tags: 0,
        recent: false,
        filters: on,
        typing,
        options,
        suggested,
        events,
        related,
        tag_colors: BTreeMap::new(),
    }
}

/// Whether task `t` is among the related ones: a change to it changes the search.
pub(super) fn is_related(related: &[RelatedHit], t: &Obj) -> bool {
    !related.is_empty() && text(t, "id").is_some_and(|id| related.iter().any(|h| h.id == id))
}

/// `relatedRows` and `rowsAfter` (`fuse.ts`, `related.svelte.ts`): the related tasks to show
/// after the found ones: not among them, not deleted, in a shown list, through the query's
/// filters, none twice; [`crate::meaning::rules::WITH_WORDS`] at most after found tasks,
/// [`crate::meaning::rules::ALONE`] when the words found none. The shell asks only for a query
/// of [`crate::meaning::rules::MIN_QUERY`] characters or more.
fn related_tasks(
    found: &[TaskHit],
    view: &ViewData,
    filters: &[Filter],
    related: &[RelatedHit],
    row: &dyn Fn(&Obj) -> TaskRow,
) -> Vec<RelatedTask> {
    use crate::meaning::{pieces, rules};
    let most = if found.is_empty() {
        rules::ALONE
    } else {
        rules::WITH_WORDS
    };
    let mut seen: BTreeSet<&str> = found.iter().map(|h| h.row.id.as_str()).collect();
    let mut out = Vec::new();
    for hit in related {
        if out.len() >= most {
            break;
        }
        if !seen.insert(hit.id.as_str()) {
            continue;
        }
        let Some(t) = view.tasks.get(&hit.id) else {
            continue;
        };
        let shown = text(t, "listId").is_some_and(|l| view.lists.iter().any(|x| x == l));
        if truthy(t.get("deletedAt")) || !shown || !passes(t, filters) {
            continue;
        }
        let ps = pieces::task_pieces(t);
        let texts: Vec<&str> = ps.iter().map(|p| p.text.as_str()).collect();
        let why = (pieces::texts_key(&texts) == hit.key)
            .then(|| ps.into_iter().nth(hit.row))
            .flatten()
            .map(|p| RelatedWhy {
                kind: p.kind,
                text: p.text,
                name: p.name,
            });
        out.push(RelatedTask { row: row(t), why });
    }
    out
}

/// `foundTags`: the tags with the words in them.
fn found_tags(tags: &[String], words: &str) -> Vec<String> {
    let names: Vec<&str> = tags.iter().map(String::as_str).collect();
    search_tags(&names, words).map_or_else(
        || tags.to_vec(),
        |ix| {
            ix.into_iter()
                .filter_map(|i| tags.get(i).cloned())
                .collect()
        },
    )
}

/// `foundLists`: lists (the archived too) by name, or by a section's name (which then shows).
fn found_lists(view: &ViewData, words: &str) -> Vec<ListHit> {
    let shown: Vec<(&String, &str)> = searchable(view)
        .filter_map(|id| Some((id, list_field(view, id, "name")?)))
        .collect();
    let names: Vec<&str> = shown.iter().map(|l| l.1).collect();
    let by_name = search_lists(&names, words);
    shown
        .iter()
        .enumerate()
        .filter_map(|(i, &(id, name))| {
            if by_name.contains(&i) {
                return Some(ListHit {
                    id: id.clone(),
                    name: name.to_owned(),
                    section: None,
                    mark: ListMark::of(view, id),
                });
            }
            let sections: Vec<&str> = view
                .all_lists
                .get(id)
                .map(|l| {
                    objects(&l.fields, "sections")
                        .filter_map(|s| text(s, "name"))
                        .collect()
                })
                .unwrap_or_default();
            let first = *search_lists(&sections, words).first()?;
            Some(ListHit {
                id: id.clone(),
                name: name.to_owned(),
                section: sections.get(first).map(|s| (*s).to_owned()),
                mark: ListMark::of(view, id),
            })
        })
        .collect()
}

#[cfg(test)]
mod tests {
    use super::{one_space, plain_markdown, snippet};
    use ensydo_kernel::matching::query_words;

    #[test]
    fn markdown_reads_plain() {
        assert_eq!(
            plain_markdown("# Title\n- [x] done *it* and **bold** [link](http://a) `code`"),
            "Title done it and bold link code"
        );
        assert_eq!(plain_markdown("snake_case stays"), "snake_case stays");
        assert_eq!(plain_markdown("\t- buy milk"), "buy milk");
        assert_eq!(plain_markdown("- [x]done"), "[x]done");
        assert_eq!(plain_markdown("24\\. Dec\n\\- x\n\\# y"), "24. Dec - x # y");
    }

    #[test]
    fn whitespace_runs_become_one_space_with_the_ends_kept() {
        assert_eq!(one_space("\n\nquarterly  report\t"), " quarterly report ");
    }

    #[test]
    fn a_snippet_marks_the_word_and_cuts_with_dots() {
        let text = "alpha beta gamma delta epsilon zeta eta theta iota kappa lambda mu nu xi";
        let (out, marks) = snippet(text, &query_words("kappa"), 10, 10).unwrap();
        assert!(out.starts_with('…') && out.ends_with('…'));
        let m = marks[0];
        let units: Vec<u16> = out.encode_utf16().collect();
        assert_eq!(String::from_utf16_lossy(&units[m.start..m.end]), "kappa");
    }

    #[test]
    fn long_texts_are_read_in_linear_time() {
        for mark in ["[", "![", "[a](", "*a "] {
            crate::ahead::assert_linear(
                |part| mark.repeat(40_000 / part),
                |md| {
                    let _ = plain_markdown(md);
                },
            );
        }
    }
}
