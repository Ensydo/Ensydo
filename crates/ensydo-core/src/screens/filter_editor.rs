//! The saved filter editor (`apps/web` `FilterEditor.svelte`): a draft and what its chips show. The
//! shell keeps the draft while the editor is open and sends it back with each tap
//! ([`FilterInput::Change`]); [`crate::features::lists::Event::SaveFilter`] writes it.
//!
//! A row with nothing chosen doesn't restrict; the rows together all have to match. An assignee
//! chip goes round as it's tapped again: Me, Not me, off (Unassigned, Assigned, off).

use ensydo_kernel::filters::{cycle_pick, format_assignees, parse_assignees};
use ensydo_kernel::merge::Obj;
use ensydo_kernel::tags::tag_key;
use ensydo_kernel::view::ViewData;
use serde::{Deserialize, Serialize};
use serde_json::Value;

use super::browse::{ListIcon, listed_lists};
use super::settings::TagRow;

/// The rules the editor sets (`KNOWN`): any other, a newer client's, is kept as it is.
const KNOWN: [&str; 8] = [
    "tags",
    "tagsAll",
    "lists",
    "priorities",
    "assignees",
    "start",
    "deadline",
    "status",
];

/// The longest name the editor takes (the web field's `maxlength`).
const NAME_MAX: usize = 200;

/// `DATE_PRESETS`, in the web's order.
const DATES: [&str; 7] = [
    "overdue", "today", "tomorrow", "next7", "later", "any", "none",
];

/// The status when no rule says one.
const OPEN: &str = "open";

/// Start or deadline.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum DateRule {
    /// The start date.
    Start,
    /// The deadline.
    Deadline,
}

/// What's being edited.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct Draft {
    /// The filter; none: a new one.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub id: Option<String>,
    /// Its name.
    pub name: String,
    /// Its icon as stored; none for the default.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub icon: Option<String>,
    /// Tags: any of these, or with [`Self::tags_all`] all of them.
    pub tags: Vec<String>,
    /// All the tags.
    pub tags_all: bool,
    /// Lists, by id.
    pub lists: Vec<String>,
    /// Priorities, 0 (none) to 3 (high).
    pub priorities: Vec<u8>,
    /// Assignees as stored (`me`, `!me`, `none`, `!none`, and others the editor doesn't show).
    pub assignees: Vec<String>,
    /// Start dates, as stored (`overdue`, `today`, `tomorrow`, `next7`, `later`, `any`, `none`).
    pub start: Vec<String>,
    /// Deadlines.
    pub deadline: Vec<String>,
    /// The status: `open`, `done`, `wontdo` or `all`.
    pub status: String,
    /// An edit's draft as the editor opened (the shell sends it back as it came): only what
    /// changed since is saved, so another device's change meanwhile stays.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub opened: Option<Box<Draft>>,
}

impl Default for Draft {
    fn default() -> Self {
        Self {
            id: None,
            name: String::new(),
            icon: None,
            tags: Vec::new(),
            tags_all: false,
            lists: Vec::new(),
            priorities: Vec::new(),
            assignees: Vec::new(),
            start: Vec::new(),
            deadline: Vec::new(),
            status: OPEN.into(),
            opened: None,
        }
    }
}

/// What the shell asks.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(tag = "op", rename_all = "camelCase")]
pub enum FilterInput {
    /// The editor opens on filter `id`, or on a new one.
    Start {
        /// The filter; none: a new one.
        #[serde(default)]
        id: Option<String>,
    },
    /// A tap.
    Change {
        /// The draft as it is.
        draft: Box<Draft>,
        /// The tap.
        change: Change,
    },
}

/// One tap in the editor.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(tag = "change", rename_all = "camelCase")]
pub enum Change {
    /// A tag chosen or let go.
    Tag {
        /// The tag.
        tag: String,
    },
    /// Any of the tags, or all of them.
    TagsAll {
        /// All.
        all: bool,
    },
    /// A list chosen or let go.
    List {
        /// Its id.
        id: String,
    },
    /// A priority chosen or let go.
    Priority {
        /// 0 (none) to 3 (high).
        priority: u8,
    },
    /// A date chosen or let go.
    Date {
        /// For the start or the deadline.
        rule: DateRule,
        /// The date.
        date: String,
    },
    /// An assignee chip, to its next step (`cyclePick`).
    Assignee {
        /// `me` or `none`.
        who: String,
    },
    /// The status.
    Status {
        /// The one picked.
        status: String,
    },
    /// The icon.
    Icon {
        /// As stored; none for the default.
        #[serde(default)]
        icon: Option<String>,
    },
}

/// A tag's chip.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct TagChip {
    /// The tag.
    pub tag: String,
    /// Chosen.
    pub on: bool,
}

/// A list's chip.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct ListChip {
    /// Its id.
    pub id: String,
    /// Its name as stored (the shell words the Inbox's and an empty one).
    pub name: String,
    /// The Inbox.
    pub inbox: bool,
    /// Its icon.
    pub icon: ListIcon,
    /// Its colour as stored; none for none.
    pub color: Option<String>,
    /// Chosen.
    pub on: bool,
}

/// A date's chip.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct DateChip {
    /// The date.
    pub date: String,
    /// Chosen.
    pub on: bool,
}

/// An assignee's chip: off, only theirs, or all but theirs.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct AssigneeChip {
    /// `me` or `none`.
    pub who: String,
    /// `in` (Me, Unassigned), `out` (Not me, Assigned); none: off.
    pub pick: Option<String>,
}

/// What the editor shows.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Editor {
    /// Sent back with the next change.
    pub draft: Draft,
    /// The longest name the field takes.
    pub name_max: usize,
    /// The filter's icon to draw.
    pub icon: ListIcon,
    /// The tags in use, then chosen ones nothing has any more (to let go).
    pub tags: Vec<TagChip>,
    /// Any or All of the tags is asked: two or more are chosen.
    pub asks_all: bool,
    /// The lists, as the sidebar orders them.
    pub lists: Vec<ListChip>,
    /// The start dates.
    pub start: Vec<DateChip>,
    /// The deadlines.
    pub deadline: Vec<DateChip>,
    /// Me and Unassigned.
    pub assignees: Vec<AssigneeChip>,
}

/// Takes `x` out of `xs` when it's there, else adds it at the end (`toggle`).
fn toggle<T>(xs: &mut Vec<T>, x: T, same: impl Fn(&T, &T) -> bool) {
    let had = xs.len();
    xs.retain(|y| !same(y, &x));
    if xs.len() == had {
        xs.push(x);
    }
}

/// The draft of filter `id`; none when it isn't there.
fn draft_of(view: &ViewData, id: &str) -> Option<Draft> {
    let f = view
        .filters
        .iter()
        .find(|f| f.get("id").and_then(Value::as_str) == Some(id))?;
    let none = Obj::new();
    let rules = f.get("rules").and_then(Value::as_object).unwrap_or(&none);
    let all = |k: &str| -> Vec<&Value> {
        rules
            .get(k)
            .and_then(Value::as_array)
            .map(|a| a.iter().collect())
            .unwrap_or_default()
    };
    let texts = |k: &str| -> Vec<String> {
        all(k)
            .into_iter()
            .filter_map(|v| v.as_str().map(str::to_owned))
            .collect()
    };
    let draft = Draft {
        id: Some(id.to_owned()),
        name: f
            .get("name")
            .and_then(Value::as_str)
            .unwrap_or("")
            .to_owned(),
        icon: f
            .get("icon")
            .and_then(Value::as_str)
            .filter(|i| !i.is_empty())
            .map(str::to_owned),
        tags: texts("tags"),
        tags_all: ensydo_kernel::js::truthy(rules.get("tagsAll")),
        lists: texts("lists"),
        priorities: all("priorities")
            .into_iter()
            .filter_map(|v| u8::deserialize(v).ok())
            .collect(),
        assignees: texts("assignees"),
        start: texts("start"),
        deadline: texts("deadline"),
        status: rules
            .get("status")
            .and_then(Value::as_str)
            .unwrap_or(OPEN)
            .to_owned(),
        opened: None,
    };
    Some(Draft {
        opened: Some(Box::new(draft.clone())),
        ..draft
    })
}

/// `draft` after `change`.
fn changed(mut draft: Draft, change: Change) -> Draft {
    match change {
        Change::Tag { tag } => toggle(&mut draft.tags, tag, |a, b| tag_key(a) == tag_key(b)),
        Change::TagsAll { all } => draft.tags_all = all,
        Change::List { id } => toggle(&mut draft.lists, id, PartialEq::eq),
        Change::Priority { priority } => toggle(&mut draft.priorities, priority, PartialEq::eq),
        Change::Date { rule, date } => {
            let dates = match rule {
                DateRule::Start => &mut draft.start,
                DateRule::Deadline => &mut draft.deadline,
            };
            toggle(dates, date, PartialEq::eq);
        }
        Change::Assignee { who } => {
            let mut picks = parse_assignees(&draft.assignees);
            let at = picks.iter().position(|(k, _)| *k == who);
            let next = cycle_pick(at.and_then(|i| picks.get(i)).map(|(_, p)| *p));
            match (at.and_then(|i| picks.get_mut(i)), next) {
                (Some(e), Some(p)) => e.1 = p,
                (Some(_), None) => picks.retain(|(k, _)| *k != who),
                (None, Some(p)) => picks.push((who, p)),
                (None, None) => {}
            }
            draft.assignees = format_assignees(&picks);
        }
        Change::Status { status } => draft.status = status,
        Change::Icon { icon } => draft.icon = icon,
    }
    draft
}

/// The editor for `input`; none for a filter that isn't there. `known`: the tags in use.
#[must_use]
pub fn editor(view: &ViewData, known: &[TagRow], input: FilterInput) -> Option<Editor> {
    let draft = match input {
        FilterInput::Start { id: Some(id) } => draft_of(view, &id)?,
        FilterInput::Start { id: None } => Draft::default(),
        FilterInput::Change { draft, change } => changed(*draft, change),
    };
    let chosen: Vec<String> = draft.tags.iter().map(|t| tag_key(t)).collect();
    let used: Vec<String> = known.iter().map(|r| tag_key(&r.tag)).collect();
    let tags = known
        .iter()
        .zip(&used)
        .map(|(r, k)| TagChip {
            tag: r.tag.clone(),
            on: chosen.contains(k),
        })
        .chain(
            draft
                .tags
                .iter()
                .zip(&chosen)
                .filter(|(_, k)| !used.contains(k))
                .map(|(t, _)| TagChip {
                    tag: t.clone(),
                    on: true,
                }),
        )
        .collect();
    let lists = listed_lists(view)
        .into_iter()
        .map(|l| {
            let stored = |k: &str| {
                view.all_lists
                    .get(&l.id)
                    .and_then(|x| x.fields.get(k))
                    .and_then(Value::as_str)
                    .filter(|v| !v.is_empty())
            };
            ListChip {
                on: draft.lists.contains(&l.id),
                icon: ListIcon::of(stored("icon"), l.inbox),
                color: stored("color").map(str::to_owned),
                inbox: l.inbox,
                name: l.name,
                id: l.id,
            }
        })
        .collect();
    let dates = |on: &[String]| {
        DATES
            .iter()
            .map(|d| DateChip {
                date: (*d).to_owned(),
                on: on.iter().any(|x| x == d),
            })
            .collect()
    };
    let picks = parse_assignees(&draft.assignees);
    let assignees = ["me", "none"]
        .into_iter()
        .map(|who| AssigneeChip {
            who: who.to_owned(),
            pick: picks
                .iter()
                .find(|(k, _)| k == who)
                .map(|(_, p)| p.as_str().to_owned()),
        })
        .collect();
    Some(Editor {
        name_max: NAME_MAX,
        icon: ListIcon::of_filter(draft.icon.as_deref()),
        tags,
        asks_all: draft.tags.len() > 1,
        lists,
        start: dates(&draft.start),
        deadline: dates(&draft.deadline),
        assignees,
        draft,
    })
}

/// What saving `draft` writes: its name (trimmed), icon and [`rules`].
#[must_use]
pub fn values(draft: &Draft, stored: Option<&Obj>) -> Obj {
    let mut out = Obj::new();
    out.insert("name".into(), draft.name.trim().into());
    out.insert("icon".into(), draft.icon.clone().into());
    out.insert("rules".into(), Value::Object(rules(draft, stored)));
    out
}

/// The rules `draft` writes over `stored` ones (`save`): only the rows with something chosen, and
/// what a newer client wrote that this one doesn't know.
#[must_use]
pub fn rules(draft: &Draft, stored: Option<&Obj>) -> Obj {
    let mut out: Obj = stored
        .into_iter()
        .flatten()
        .filter(|(k, _)| !KNOWN.contains(&k.as_str()))
        .map(|(k, v)| (k.clone(), v.clone()))
        .collect();
    let mut put = |k: &str, v: Value| {
        if v.as_array().is_none_or(|a| !a.is_empty()) {
            out.insert(k.to_owned(), v);
        }
    };
    put("tags", draft.tags.clone().into());
    if draft.tags_all && draft.tags.len() > 1 {
        put("tagsAll", true.into());
    }
    put("lists", draft.lists.clone().into());
    put("priorities", draft.priorities.clone().into());
    put("assignees", draft.assignees.clone().into());
    put("start", draft.start.clone().into());
    put("deadline", draft.deadline.clone().into());
    if draft.status != OPEN {
        put("status", draft.status.clone().into());
    }
    out
}
