//! History's Drafts (the web's `DraftsView`, W1W0v2AG): what this device kept of tasks deleted for
//! good or moved away elsewhere meanwhile, newest first, each with what happened to it and what
//! was changed here. From the engine's kept queue ([`Rescued`], read from storage while shown) and
//! the records (comments left on it, its list's history); [`crate::features::history`] restores
//! one or lets it go.

use std::collections::BTreeSet;

use ensydo_kernel::repo::drafts::{Draft, draft_fate, drafts};
use ensydo_kernel::sync::engine::{LookOnly, Rescued};
use ensydo_kernel::sync::storage::LocalRecord;
use ensydo_kernel::view::ViewData;
use ensydo_kernel::zone::Zone as _;
use serde::{Deserialize, Serialize};
use serde_json::Value;

use super::Cx;
use super::arrange::plain_title;
use super::members::{Emails, person_known, unnamed};
use super::row::days_between;

/// A list as a draft names it.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DraftList {
    /// The Inbox (the shell's word for it).
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    pub inbox: bool,
    /// Its name (empty: the shell's "Untitled").
    pub name: String,
}

/// What happened to a draft's task (`draftFateText`).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DraftFate {
    /// Moved elsewhere (else deleted for good).
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    pub moved: bool,
    /// Neither: it's still there, but the user may only look at its list.
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    pub viewed: bool,
    /// Who did it, when it was someone else (empty: the shell's "Someone"); none for the user
    /// (their other device) or when not known.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub by: Option<String>,
    /// The list it moved to, when the user can see it.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub to: Option<DraftList>,
}

/// A change kept here (`DraftChange`), as the shell words it (`draftChanges`).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(tag = "what", rename_all = "camelCase")]
pub enum DraftChange {
    /// Renamed.
    Title,
    /// The description: its first added line (plain), none when only lines went.
    Body {
        /// The line.
        #[serde(default, skip_serializing_if = "Option::is_none")]
        line: Option<String>,
    },
    /// Checklist lines.
    Checklist {
        /// How many.
        count: u32,
    },
    /// Files.
    Files {
        /// How many.
        count: u32,
    },
    /// Completed.
    Completed,
    /// Reopened.
    Reopened,
    /// Dates.
    Dates,
    /// Tags.
    Tags,
    /// Priority.
    Priority,
    /// Something else.
    Other,
    /// Comments kept with it.
    Comments {
        /// How many.
        count: u32,
    },
    /// Subtasks kept with it.
    Subtasks {
        /// How many.
        count: u32,
    },
    /// A comment kept without its task: its first line (plain).
    Comment {
        /// The line.
        body: String,
    },
}

/// A draft as its row shows it.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DraftRow {
    /// The kept task's id (a comment's, when only that was kept): what the events take.
    pub id: String,
    /// A comment kept without its task.
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    pub comment: bool,
    /// The task's title, plain (a comment's: its task's); empty: the shell's "Untitled".
    pub title: String,
    /// The list it was in, when the user can see it (else the shell's "a list").
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub list: Option<DraftList>,
    /// What happened to it.
    pub fate: DraftFate,
    /// When it was last changed here: the day (`YYYY-MM-DD`, the user's zone)…
    pub day: String,
    /// …days from today to it…
    pub days: i64,
    /// …whether it's in this year…
    pub this_year: bool,
    /// …and the local time (`HH:MM`).
    pub time: String,
    /// What was changed here, in order.
    pub changes: Vec<DraftChange>,
}

/// Changes of a kind no draft shows, which aren't kept (`lookOnlyNotice`), as the shell words them.
#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum Lost {
    /// Routines.
    Routines,
    /// Check-ins.
    Checkins,
    /// Sections.
    Sections,
    /// The list's name and settings.
    List,
    /// Something else.
    Other,
}

/// A list the user may only look at now, with changes made here that couldn't go out: the shell's
/// banner until it's closed ([`crate::features::history::Event::LookOnlyTold`]).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Looked {
    /// Its name; none: the shell's "Untitled".
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub list: Option<DraftList>,
    /// How many changes are in Drafts.
    pub kept: usize,
    /// What isn't kept, in the order it's said.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub lost: Vec<Lost>,
    /// What was moved or deleted there is back where it was.
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    pub back: bool,
    /// What was told, for the event that says so.
    pub told: LookOnly,
}

fn looked(view: &ViewData, l: &LookOnly) -> Looked {
    let lost: BTreeSet<Lost> = l
        .lost
        .values()
        .map(|t| match t.as_str() {
            "habit" => Lost::Routines,
            "habitLog" => Lost::Checkins,
            "section" => Lost::Sections,
            "list" => Lost::List,
            _ => Lost::Other,
        })
        .collect();
    Looked {
        list: list_of(view, &l.space_id),
        kept: l.kept.len(),
        lost: lost.into_iter().collect(),
        back: l.back,
        told: l.clone(),
    }
}

/// History's Drafts.
#[derive(Debug, Clone, PartialEq, Eq, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Drafts {
    /// The Inbox's id: where Restore puts a draft whose list is gone.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub inbox: Option<String>,
    /// Newest first.
    pub drafts: Vec<DraftRow>,
    /// What to tell of lists the user may only look at now.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub looked: Vec<Looked>,
}

/// The records a draft reads of the view's: the comments left on it, and the tasks that were moved
/// here (one a comment was left behind by isn't gone, and no draft). (Its list's history is read
/// from the store: the view keeps history without its content.)
#[must_use]
pub(super) fn reads(payload: &serde_json::Map<String, Value>) -> bool {
    match payload.get("type").and_then(Value::as_str) {
        Some("comment") => true,
        Some("item") => payload
            .get("fields")
            .and_then(Value::as_object)
            .is_some_and(moved_here),
        _ => false,
    }
}

/// Whether the task with these fields is a copy that a move made.
#[must_use]
pub(super) fn moved_here(fields: &serde_json::Map<String, Value>) -> bool {
    fields
        .get("formerIds")
        .and_then(Value::as_array)
        .is_some_and(|ids| !ids.is_empty())
}

/// Whom the drafts name, and how.
pub(super) struct Names<'a> {
    /// The addresses known of people: who has no profile name is named by theirs.
    pub(super) emails: &'a Emails,
    /// The lists others are in.
    pub(super) shared: &'a BTreeSet<String>,
}

/// The drafts in `rescued`, with `records` ([`reads`], and the lists' history); and
/// the shared lists in which a draft says "Someone" (no profile name, no known address), whose
/// people are asked for (0mn7OSZk).
pub(super) fn build(
    view: &ViewData,
    cx: &Cx,
    rescued: &[Rescued],
    looks: &[LookOnly],
    names: &Names<'_>,
    records: impl FnOnce() -> Vec<LocalRecord>,
) -> (Drafts, BTreeSet<String>) {
    let mut lists = BTreeSet::new();
    let looked = looks.iter().map(|l| looked(view, l)).collect();
    if rescued.iter().all(|k| k.partial.unwrap_or(false)) {
        let none = Drafts {
            inbox: view.inbox.clone(),
            drafts: Vec::new(),
            looked,
        };
        return (none, lists);
    }
    let records = records();
    let drafts = drafts(rescued, &records)
        .into_iter()
        .map(|d| row(view, cx, names, &mut lists, &records, &d))
        .collect();
    let drafts = Drafts {
        inbox: view.inbox.clone(),
        drafts,
        looked,
    };
    (drafts, lists)
}

fn list_of(view: &ViewData, id: &str) -> Option<DraftList> {
    let l = view.all_lists.get(id)?;
    let inbox =
        view.inbox.as_deref() == Some(id) || ensydo_kernel::js::truthy(l.fields.get("inbox"));
    let name = l
        .fields
        .get("name")
        .and_then(Value::as_str)
        .unwrap_or_default()
        .to_owned();
    Some(DraftList { inbox, name })
}

fn row(
    view: &ViewData,
    cx: &Cx,
    names: &Names<'_>,
    unnamed_in: &mut BTreeSet<String>,
    records: &[LocalRecord],
    d: &Draft,
) -> DraftRow {
    let comment = d.kind == "comment";
    let item = d.item.as_ref().and_then(Value::as_str);
    let title = if comment {
        item.and_then(|i| view.tasks.get(i))
            .and_then(|t| t.get("title"))
            .and_then(Value::as_str)
            .map(plain_title)
            .unwrap_or_default()
    } else {
        d.title
            .as_ref()
            .and_then(Value::as_str)
            .map(plain_title)
            .unwrap_or_default()
    };
    let fate = if d.viewed {
        Value::Null
    } else {
        draft_fate(records, &d.kind, &d.id, item, &d.space_id)
    };
    let by = fate
        .get("by")
        .and_then(Value::as_str)
        .filter(|by| cx.me.as_deref() != Some(*by));
    if by.is_some_and(|by| unnamed(view, names.emails, cx.me.as_deref(), by))
        && names.shared.contains(&d.space_id)
    {
        unnamed_in.insert(d.space_id.clone());
    }
    let by = by.map(|by| person_known(view, names.emails, by).0);
    let fate = DraftFate {
        moved: fate.get("how").and_then(Value::as_str) == Some("moved"),
        viewed: d.viewed,
        by,
        to: fate
            .get("to")
            .and_then(Value::as_str)
            .and_then(|to| list_of(view, to)),
    };
    let at = d.changed_at.unwrap_or(d.at);
    let day = cx.tz.local_date(at);
    DraftRow {
        id: d.id.clone(),
        comment,
        title,
        list: list_of(view, &d.space_id),
        fate,
        days: days_between(&cx.today, &day).unwrap_or(0),
        this_year: day.get(..4) == cx.today.get(..4),
        day,
        time: cx.tz.local_time(at),
        changes: d.changes.iter().filter_map(change).collect(),
    }
}

/// A line of Markdown as plain text: without a list's, heading's or checkbox's marker
/// (`plainLine`).
fn plain_line(line: &str) -> String {
    let t = line.trim();
    let rest = if let Some(r) = t
        .strip_prefix(['-', '*', '+'])
        .filter(|r| r.starts_with(char::is_whitespace))
    {
        let r = r.trim_start();
        ["[ ]", "[x]", "[X]"]
            .iter()
            .find_map(|b| {
                r.strip_prefix(b)
                    .filter(|r| r.starts_with(char::is_whitespace))
            })
            .unwrap_or(r)
    } else if let Some(r) = heading(t) {
        r
    } else if let Some(r) = numbered(t) {
        r
    } else if let Some(r) = t.strip_prefix('>') {
        r
    } else {
        t
    };
    rest.trim().to_owned()
}

/// `#{1,6}\s+`
fn heading(t: &str) -> Option<&str> {
    let n = t.chars().take_while(|c| *c == '#').count();
    let r = t.get(n..)?;
    ((1..=6).contains(&n) && r.starts_with(char::is_whitespace)).then_some(r)
}

/// `\d+[.)]\s+`
fn numbered(t: &str) -> Option<&str> {
    let n = t.chars().take_while(char::is_ascii_digit).count();
    let r = t.get(n..)?.strip_prefix(['.', ')'])?;
    (n > 0 && r.starts_with(char::is_whitespace)).then_some(r)
}

fn count(c: &Value) -> u32 {
    c.get("count")
        .and_then(Value::as_u64)
        .and_then(|n| u32::try_from(n).ok())
        .unwrap_or(0)
}

fn change(c: &Value) -> Option<DraftChange> {
    Some(match c.get("what").and_then(Value::as_str)? {
        "title" => DraftChange::Title,
        "body" => DraftChange::Body {
            line: c
                .get("added")
                .and_then(Value::as_array)
                .into_iter()
                .flatten()
                .filter_map(Value::as_str)
                .map(plain_line)
                .find(|l| !l.is_empty()),
        },
        "checklist" => DraftChange::Checklist { count: count(c) },
        "files" => DraftChange::Files { count: count(c) },
        "completed" => DraftChange::Completed,
        "reopened" => DraftChange::Reopened,
        "dates" => DraftChange::Dates,
        "tags" => DraftChange::Tags,
        "priority" => DraftChange::Priority,
        "comments" => DraftChange::Comments { count: count(c) },
        "subtasks" => DraftChange::Subtasks { count: count(c) },
        "comment" => DraftChange::Comment {
            body: c
                .get("body")
                .and_then(Value::as_str)
                .unwrap_or_default()
                .split('\n')
                .map(plain_line)
                .find(|l| !l.is_empty())
                .unwrap_or_default(),
        },
        _ => DraftChange::Other,
    })
}

#[cfg(test)]
mod tests {
    use super::plain_line;

    #[test]
    fn a_line_loses_its_marker() {
        assert_eq!(plain_line("  - [x] Buy milk "), "Buy milk");
        assert_eq!(plain_line("* Eggs"), "Eggs");
        assert_eq!(plain_line("## Plan"), "Plan");
        assert_eq!(plain_line("12) Twelve"), "Twelve");
        assert_eq!(plain_line("> quoted"), "quoted");
        assert_eq!(plain_line("#hashtag"), "#hashtag");
        assert_eq!(plain_line("-dash"), "-dash");
    }
}
