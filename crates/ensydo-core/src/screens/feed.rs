//! The activity feed's cards (the web's `activity-feed.ts` `feedCards`, `cardLines`,
//! `seenLineAt`, and `history.ts` `describe`, `runSummary`, `withoutAreasMade`), shared by
//! Updates › For you and the Activity timeline: the kernel's history events (newest first) as
//! one card per task (or list) per day, each with its lines (one person's changes right after
//! each other), newest first. Facts only: what a line says is a [`Said`] with its values, which
//! the shell words in the user's language, as a row's dates are.

use std::cell::RefCell;
use std::collections::{BTreeMap, BTreeSet};

use ensydo_kernel::history::{HistoryEvent, HistoryIndex, HistoryOptions};
use ensydo_kernel::merge::Obj;
use ensydo_kernel::sync::storage::LocalRecord;
use ensydo_kernel::view::ViewData;
use ensydo_kernel::zone::Zone as _;
use serde::{Deserialize, Serialize};
use serde_json::Value;

use super::Cx;
use super::arrange::plain_title;
use super::list::sections_of;
use super::members::{Avatar, Emails, person_known, unnamed};
use super::notes::note_preview;
use super::row::{DateFact, Row, Rows, fact_on};
use super::search::ListMark;
use crate::ago::{Ago, ago_ms};

/// At most this long between two of one person's changes that share a line (ms, `RUN_GAP`).
pub const RUN_GAP: f64 = 60.0 * 60_000.0;
/// A card shows this many lines, the rest behind "N more changes" (`LINES`).
pub const LINES: usize = 3;
/// A comment's quote is cut to this many characters (with "…").
const QUOTE_MAX: usize = 280;

/// Who did it.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct FeedPerson {
    /// Their user id.
    pub id: String,
    /// Their name from the profile they share; empty: the shell's "Someone".
    pub name: String,
    /// The user (the shell's "You").
    pub you: bool,
    /// Their circle.
    pub avatar: Avatar,
}

/// A section as a section move says it.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(tag = "is", rename_all = "camelCase")]
pub enum SectionSaid {
    /// None (`no_section`).
    None,
    /// One that's gone (`history_section_gone`).
    Gone,
    /// This one; an empty name: "Untitled".
    Named {
        /// Its name.
        name: String,
    },
}

/// What a change was (`describe`'s action): the shell words it, one message each
/// (`history_<said>`).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(
    tag = "said",
    rename_all = "camelCase",
    rename_all_fields = "camelCase"
)]
pub enum Said {
    /// `history_created`.
    Created,
    /// `history_completed`.
    Completed,
    /// `history_cancelled`.
    Cancelled,
    /// `history_reopened`.
    Reopened,
    /// `history_deleted`.
    Deleted,
    /// `history_restored`.
    Restored,
    /// `history_moved_to`; no list: "another list".
    MovedTo {
        /// The list's name ("" for the Inbox: the shell's Inbox), none when not known.
        list: Option<String>,
        /// It's the Inbox.
        inbox: bool,
    },
    /// `history_moved_from`; no list: "another list".
    MovedFrom {
        /// As [`Said::MovedTo`]'s.
        list: Option<String>,
        /// It's the Inbox.
        inbox: bool,
    },
    /// `history_commented`.
    Commented,
    /// `history_unassigned`.
    Unassigned,
    /// `history_assigned_you`.
    AssignedYou,
    /// `history_assigned`; an empty name: "Someone".
    Assigned {
        /// Their name.
        name: String,
    },
    /// `history_renamed`.
    Renamed,
    /// `history_set_body`.
    SetBody,
    /// `history_set_due`.
    SetDue,
    /// `history_set_deadline`.
    SetDeadline,
    /// `history_set_priority`.
    SetPriority,
    /// `history_set_tags`.
    SetTags,
    /// `history_set_repeat`.
    SetRepeat,
    /// `history_set_section`.
    SetSection,
    /// `history_section_moved`.
    SectionMoved {
        /// From.
        from: SectionSaid,
        /// To.
        to: SectionSaid,
    },
    /// `history_set_parent`.
    SetParent,
    /// `history_to_note`.
    ToNote,
    /// `history_to_task`.
    ToTask,
    /// `history_to_someday`.
    ToSomeday,
    /// `history_from_someday`.
    FromSomeday,
    /// `history_set_checklist`.
    SetChecklist,
    /// `history_set_attachments`.
    SetAttachments,
    /// `history_changed`.
    Changed,
    /// A list's (`area`: an area's): `history_list_created` / `history_area_created`.
    ListCreated {
        /// An area.
        area: bool,
    },
    /// `history_list_deleted` / `history_area_deleted`.
    ListDeleted {
        /// An area.
        area: bool,
    },
    /// `history_list_restored` / `history_area_restored`.
    ListRestored {
        /// An area.
        area: bool,
    },
    /// `history_list_archived` / `history_area_archived`.
    ListArchived {
        /// An area.
        area: bool,
    },
    /// `history_list_unarchived` / `history_area_unarchived`.
    ListUnarchived {
        /// An area.
        area: bool,
    },
    /// `history_list_renamed` / `history_area_renamed`.
    ListRenamed {
        /// An area.
        area: bool,
    },
}

/// What changed, after the action (`describe`'s detail): old → new.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(
    tag = "detail",
    rename_all = "camelCase",
    rename_all_fields = "camelCase"
)]
pub enum Detail {
    /// Two names, quoted (a title: plain, an empty one "Untitled"; a list's as stored).
    Names {
        /// Before.
        old: String,
        /// After.
        new: String,
    },
    /// Two dates; none: "none" (`history_none`).
    Dates {
        /// Before.
        old: Option<DateFact>,
        /// After.
        new: Option<DateFact>,
    },
    /// Two priorities (0 none … 3 high).
    Priorities {
        /// Before.
        old: i64,
        /// After.
        new: i64,
    },
    /// Tags added (`+#a`) and taken off (`−#b`), as one text.
    Tags {
        /// The text.
        text: String,
    },
    /// The repeat taken off ("none").
    NoRepeat,
}

/// How many times a change was made in a line's run (`runSummary`: `×n` above 1).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SaidCount {
    /// The change.
    #[serde(flatten)]
    pub said: Said,
    /// How often.
    pub count: u32,
}

/// When a line happened: how long ago today (`timeAgo`; none: just now), else its clock time.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct LineWhen {
    /// Today's: how long ago.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub ago: Option<Ago>,
    /// It happened today: the line says how long ago ([`LineWhen::ago`]; none: just now).
    pub today: bool,
    /// Its local time (`HH:MM`).
    pub time: String,
}

/// A line of a card: one person's changes right after each other (`CardLine`).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct FeedLine {
    /// Stable (its newest event's key).
    pub key: String,
    /// Its newest event's kind (`created`, `comment`, …).
    pub kind: String,
    /// Who; none: not known (the shell's "Someone", the person glyph).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub by: Option<FeedPerson>,
    /// New to the user (For you): a dot.
    pub fresh: bool,
    /// What it did, oldest first (`runSummary`'s order), each with how often.
    pub says: Vec<SaidCount>,
    /// The values changed, for a line of one change that kept them.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub detail: Option<Detail>,
    /// Done through an AI app (`history_via_mcp`).
    pub via_ai: bool,
    /// A comment's first lines.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub quote: Option<String>,
    /// When.
    pub when: LineWhen,
    /// How many events it is.
    pub entries: u32,
}

/// The list a list's card is about.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct FeedList {
    /// Its id.
    pub id: String,
    /// Its name; empty: the shell's "Untitled".
    pub name: String,
    /// Its mark.
    pub mark: ListMark,
    /// It's in the trash (struck through; it opens the Trash).
    pub trashed: bool,
}

/// A card: one task's (or list's) events on one day (`FeedCard`).
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct FeedCard {
    /// The day, kind and task (or list): stays as events join it.
    pub key: String,
    /// The task's (or list's) id.
    pub item: String,
    /// Its day, worded as a heading (`dayLabel`).
    pub day: DateFact,
    /// It's the first card of its day: the heading goes above it.
    pub first_of_day: bool,
    /// The task's row, as its list shows it, when the view has the task.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub task: Option<Row>,
    /// The list, for a list's card when the user can see it.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub list: Option<FeedList>,
    /// Otherwise its title back then; none: "A deleted task" / "A deleted list" (`on_list`).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub title: Option<String>,
    /// It's about a list.
    pub on_list: bool,
    /// Its lines, newest first.
    pub lines: Vec<FeedLine>,
    /// How many lines folding hides ("N more changes"); 0: it shows them all.
    pub folded: u32,
    /// How many of its events are new (For you: none dims it).
    pub fresh: u32,
}

fn s<'a>(e: &'a HistoryEvent, k: &str) -> Option<&'a str> {
    e.get(k).and_then(Value::as_str)
}

fn at_of(e: &HistoryEvent) -> f64 {
    e.get("at").and_then(Value::as_f64).unwrap_or(f64::NAN)
}

fn on_list(e: &HistoryEvent) -> bool {
    s(e, "on") == Some("list")
}

/// The shared lists (`shared`) of `events` in which the feed would name someone "Someone" (no
/// profile name, no known address): who did it, or whom a task was assigned to. Their people
/// are asked for, so the feed names them by their address (the web's `activity.ts`, 0mn7OSZk).
pub(super) fn unnamed_lists<'e>(
    view: &ViewData,
    cx: &Cx,
    emails: &Emails,
    shared: &BTreeSet<String>,
    events: impl IntoIterator<Item = &'e HistoryEvent>,
) -> BTreeSet<String> {
    let me = cx.me.as_deref();
    let mut out = BTreeSet::new();
    for e in events {
        let Some(list) = s(e, "list").filter(|l| shared.contains(*l) && !out.contains(*l)) else {
            continue;
        };
        let to = (s(e, "kind") == Some("assigned"))
            .then(|| s(e, "new"))
            .flatten();
        let by = s(e, "by");
        if [by, to]
            .into_iter()
            .flatten()
            .any(|p| unnamed(view, emails, me, p))
        {
            out.insert(list.to_owned());
        }
    }
    out
}

/// `withoutAreasMade`: whether `e` is an area being made (left out of the feed).
#[must_use]
pub fn area_made(view: &ViewData, e: &HistoryEvent) -> bool {
    on_list(e)
        && s(e, "kind") == Some("created")
        && super::area::is_area(view, s(e, "item").unwrap_or(""))
}

/// Whether a list is an area (as the feed's words take it: one in the trash too).
fn is_area(view: &ViewData, id: &str) -> bool {
    view.all_lists
        .get(id)
        .is_some_and(|l| l.fields.get("kind").and_then(Value::as_str) == Some("area"))
}

/// A list's name as a move says it, and whether it's the Inbox; `None`: not known.
pub(super) fn list_said(view: &ViewData, id: Option<&str>) -> (Option<String>, bool) {
    let Some(l) = id.and_then(|id| view.all_lists.get(id)) else {
        return (None, false);
    };
    let inbox = ensydo_kernel::js::truthy(l.fields.get("inbox"));
    let name = l.fields.get("name").and_then(Value::as_str).unwrap_or("");
    if inbox {
        return (Some(String::new()), true);
    }
    (Some(name.to_owned()).filter(|n| !n.is_empty()), false)
}

/// What a list's own event says (`listAction`).
fn list_action(e: &HistoryEvent, area: bool) -> (Said, Option<Detail>) {
    let said = match s(e, "kind").unwrap_or("") {
        "created" => Said::ListCreated { area },
        "deleted" => Said::ListDeleted { area },
        "restored" => Said::ListRestored { area },
        "archived" => Said::ListArchived { area },
        "unarchived" => Said::ListUnarchived { area },
        "edited" if s(e, "field") == Some("name") => {
            let detail = e.contains_key("new").then(|| Detail::Names {
                old: string_of(e.get("old")),
                new: string_of(e.get("new")),
            });
            return (Said::ListRenamed { area }, detail);
        }
        _ => Said::Changed,
    };
    (said, None)
}

/// `String(v ?? '')`.
fn string_of(v: Option<&Value>) -> String {
    match v {
        None | Some(Value::Null) => String::new(),
        Some(Value::String(s)) => s.clone(),
        Some(v) => v.to_string(),
    }
}

/// A due (`{date, time?}`) as a date fact; none for none.
fn due_fact(v: Option<&Value>, today: &str) -> Option<DateFact> {
    let o = v?.as_object()?;
    let date = o.get("date")?.as_str()?;
    let time = o.get("time").and_then(Value::as_str).map(str::to_owned);
    fact_on(date, time, today)
}

/// A section as a section move says it.
fn section_said(v: Option<&Value>, names: &BTreeMap<String, String>) -> SectionSaid {
    match v.and_then(Value::as_str).filter(|s| !s.is_empty()) {
        None => SectionSaid::None,
        Some(id) => names
            .get(id)
            .map_or(SectionSaid::Gone, |n| SectionSaid::Named {
                name: n.clone(),
            }),
    }
}

/// What the feed needs to say its events.
pub struct Say<'a> {
    /// The view.
    pub view: &'a ViewData,
    /// The context.
    pub cx: &'a Cx,
    /// Every section's name by id.
    pub sections: BTreeMap<String, String>,
    /// The addresses known of people: who has no profile name is named by theirs.
    pub emails: &'a Emails,
}

impl<'a> Say<'a> {
    /// For this view and context, with the addresses known of people.
    #[must_use]
    pub fn new(view: &'a ViewData, cx: &'a Cx, emails: &'a Emails) -> Self {
        let mut sections = BTreeMap::new();
        for l in view.all_lists.values() {
            for s in sections_of(&l.fields) {
                sections.insert(s.id, s.name);
            }
        }
        Self {
            view,
            cx,
            sections,
            emails,
        }
    }

    /// `describe`: what an event says, and the values it changed.
    #[must_use]
    pub fn describe(&self, e: &HistoryEvent) -> (Said, Option<Detail>) {
        let view = self.view;
        if on_list(e) {
            return list_action(e, is_area(view, s(e, "item").unwrap_or("")));
        }
        let said = match s(e, "kind").unwrap_or("") {
            "created" => Said::Created,
            "completed" => Said::Completed,
            "cancelled" => Said::Cancelled,
            "reopened" => Said::Reopened,
            "deleted" => Said::Deleted,
            "restored" => Said::Restored,
            "archived" | "unarchived" => return list_action(e, false),
            "moved" => {
                if let Some(to) = s(e, "to") {
                    let (list, inbox) = list_said(view, Some(to));
                    Said::MovedTo { list, inbox }
                } else {
                    let (list, inbox) = list_said(view, s(e, "from"));
                    Said::MovedFrom { list, inbox }
                }
            }
            "comment" => Said::Commented,
            "assigned" => match e
                .get("new")
                .and_then(Value::as_str)
                .filter(|t| !t.is_empty())
            {
                None => Said::Unassigned,
                Some(to) if Some(to) == self.cx.me.as_deref() => Said::AssignedYou,
                Some(to) => Said::Assigned {
                    name: person_known(view, self.emails, to).0,
                },
            },
            "edited" => return self.edited(e),
            _ => Said::Changed,
        };
        (said, None)
    }

    /// `edited`: a field's change.
    fn edited(&self, e: &HistoryEvent) -> (Said, Option<Detail>) {
        let has = e.contains_key("new");
        let (old, new) = (e.get("old"), e.get("new"));
        let today = self.cx.today.as_str();
        let dates = || {
            has.then(|| Detail::Dates {
                old: due_fact(old, today),
                new: due_fact(new, today),
            })
        };
        match s(e, "field").unwrap_or("") {
            "title" => (
                Said::Renamed,
                has.then(|| Detail::Names {
                    old: plain_title(&string_of(old)),
                    new: plain_title(&string_of(new)),
                }),
            ),
            "body" => (Said::SetBody, None),
            "start" | "due" => (Said::SetDue, dates()),
            "deadline" => (Said::SetDeadline, dates()),
            "priority" => (
                Said::SetPriority,
                has.then(|| Detail::Priorities {
                    old: priority(old),
                    new: priority(new),
                }),
            ),
            "tags" => {
                if !has {
                    return (Said::SetTags, None);
                }
                let tags = |v: Option<&Value>| -> Vec<String> {
                    v.and_then(Value::as_array)
                        .into_iter()
                        .flatten()
                        .filter_map(Value::as_str)
                        .map(str::to_owned)
                        .collect()
                };
                let (before, after) = (tags(old), tags(new));
                let mut parts: Vec<String> = Vec::new();
                let mut seen = BTreeSet::new();
                for t in &after {
                    if !before.contains(t) && seen.insert(t) {
                        parts.push(format!("+#{t}"));
                    }
                }
                let mut gone = BTreeSet::new();
                for t in &before {
                    if !after.contains(t) && gone.insert(t) {
                        parts.push(format!("\u{2212}#{t}"));
                    }
                }
                let detail = (!parts.is_empty()).then(|| Detail::Tags {
                    text: parts.join(" "),
                });
                (Said::SetTags, detail)
            }
            // (The repeat's words are the web's `repeatLabel`: the shell says only that it changed,
            // or that it was taken off.)
            "repeat" => (
                Said::SetRepeat,
                (has && !ensydo_kernel::js::truthy(new)).then_some(Detail::NoRepeat),
            ),
            "section" => {
                if !has {
                    return (Said::SetSection, None);
                }
                (
                    Said::SectionMoved {
                        from: section_said(old, &self.sections),
                        to: section_said(new, &self.sections),
                    },
                    None,
                )
            }
            "parent" => (Said::SetParent, None),
            "kind" => (
                if new.and_then(Value::as_str) == Some("note") {
                    Said::ToNote
                } else {
                    Said::ToTask
                },
                None,
            ),
            "someday" => (
                if ensydo_kernel::js::truthy(new) {
                    Said::ToSomeday
                } else {
                    Said::FromSomeday
                },
                None,
            ),
            "checklist" => (Said::SetChecklist, None),
            "attachments" => (Said::SetAttachments, None),
            _ => (Said::Changed, None),
        }
    }

    /// Who did it: their name and circle.
    pub(super) fn person(&self, id: &str) -> FeedPerson {
        let (name, avatar) = person_known(self.view, self.emails, id);
        FeedPerson {
            id: id.to_owned(),
            name,
            you: self.cx.me.as_deref() == Some(id),
            avatar,
        }
    }

    /// A comment's first lines, as the card quotes it.
    fn quote(&self, e: &HistoryEvent) -> Option<String> {
        let comment = s(e, "comment")?;
        let task = self.view.tasks.get(s(e, "item")?)?;
        let c = task
            .get("comments")
            .and_then(Value::as_array)
            .into_iter()
            .flatten()
            .filter_map(Value::as_object)
            .find(|c| c.get("id").and_then(Value::as_str) == Some(comment))?;
        let text = note_preview(c.get("body").and_then(Value::as_str).unwrap_or(""), 3).join(" ");
        if text.is_empty() {
            return None;
        }
        // (`text.slice(0, 279)` in UTF-16 units: by chars here.)
        if text.chars().count() > QUOTE_MAX {
            let cut: String = text.chars().take(QUOTE_MAX - 1).collect();
            return Some(format!("{cut}\u{2026}"));
        }
        Some(text)
    }

    /// When an event happened, as its line says it.
    fn when(&self, at: f64) -> LineWhen {
        let tz = &self.cx.tz;
        let today = tz.local_date(at) == tz.local_date(self.cx.now);
        LineWhen {
            ago: if today { ago_ms(at, self.cx.now) } else { None },
            today,
            time: tz.local_time(at),
        }
    }
}

/// `Number(v ?? 0)` as a priority.
fn priority(v: Option<&Value>) -> i64 {
    #[expect(clippy::cast_possible_truncation, reason = "a priority: 0..=3")]
    v.and_then(Value::as_f64).map_or(0, |p| p as i64)
}

/// `cardLines`: a card's events as lines.
fn card_lines(
    say: &Say<'_>,
    events: &[&HistoryEvent],
    fresh: &dyn Fn(&HistoryEvent) -> bool,
) -> Vec<FeedLine> {
    // Each line: its first (newest) event, all of them, and whether they're new.
    let mut runs: Vec<(&HistoryEvent, Vec<&HistoryEvent>, bool)> = Vec::new();
    for &e in events {
        let f = fresh(e);
        let joins = runs.last().is_some_and(|(first, line, lf)| {
            let by = s(e, "by").filter(|b| !b.is_empty());
            line.last().is_some_and(|last| {
                by.is_some()
                    && by == s(first, "by")
                    && s(e, "via") == s(last, "via")
                    && *lf == f
                    && s(e, "kind") != Some("comment")
                    && at_of(last) - at_of(e) <= RUN_GAP
            })
        });
        match runs.last_mut() {
            Some((_, line, _)) if joins => line.push(e),
            _ => runs.push((e, vec![e], f)),
        }
    }
    runs.into_iter()
        .map(|(e, events, f)| {
            let (says, detail) = if events.len() == 1 {
                let (said, detail) = say.describe(e);
                (vec![SaidCount { said, count: 1 }], detail)
            } else {
                // `runSummary`: oldest first, the same change counted.
                let mut says: Vec<SaidCount> = Vec::new();
                for x in events.iter().rev() {
                    let (said, _) = say.describe(x);
                    match says.iter_mut().find(|c| c.said == said) {
                        Some(c) => c.count += 1,
                        None => says.push(SaidCount { said, count: 1 }),
                    }
                }
                (says, None)
            };
            FeedLine {
                key: s(e, "key").unwrap_or_default().to_owned(),
                kind: s(e, "kind").unwrap_or_default().to_owned(),
                by: s(e, "by").filter(|b| !b.is_empty()).map(|b| say.person(b)),
                fresh: f,
                says,
                detail,
                via_ai: s(e, "via") == Some("mcp"),
                quote: if s(e, "kind") == Some("comment") {
                    say.quote(e)
                } else {
                    None
                },
                when: say.when(at_of(e)),
                entries: u32::try_from(events.len()).unwrap_or(u32::MAX),
            }
        })
        .collect()
}

/// `feedCards` and their lines: events (newest first) as cards, newest first; a card sits where
/// its newest event is and every other event of its task that day joins it.
pub(super) fn cards(
    say: &Say<'_>,
    rows: &Rows<'_>,
    events: &[&HistoryEvent],
    fresh: &dyn Fn(&HistoryEvent) -> bool,
) -> Vec<FeedCard> {
    let tz = &say.cx.tz;
    let mut order: Vec<(String, String, String, bool, Vec<&HistoryEvent>)> = Vec::new();
    let mut by_key: BTreeMap<String, usize> = BTreeMap::new();
    for &e in events {
        let day = tz.local_date(at_of(e));
        let list = on_list(e);
        let item = s(e, "item").unwrap_or_default();
        let key = format!("{day}|{}|{item}", if list { "list" } else { "task" });
        match by_key.get(&key) {
            Some(&i) => {
                if let Some(card) = order.get_mut(i) {
                    card.4.push(e);
                }
            }
            None => {
                by_key.insert(key.clone(), order.len());
                order.push((key, day, item.to_owned(), list, vec![e]));
            }
        }
    }
    let view = say.view;
    let today = say.cx.today.as_str();
    let mut out: Vec<FeedCard> = Vec::with_capacity(order.len());
    let mut last_day: Option<String> = None;
    for (key, day, item, list, events) in order {
        // (An event without a readable time has no day to go under.)
        let Some(day_fact) = fact_on(&day, None, today) else {
            continue;
        };
        let lines = card_lines(say, &events, fresh);
        let task = (!list)
            .then(|| view.tasks.get(&item))
            .flatten()
            .map(|t| rows.row(t));
        let feed_list = list.then(|| {
            let l = view.all_lists.get(&item)?;
            let (name, inbox) = list_said(view, Some(&item));
            if name.is_none() && !inbox {
                // (A list without a name still shows, as "Untitled".)
                l.fields.get("name")?;
            }
            Some(FeedList {
                id: item.clone(),
                name: name.unwrap_or_default(),
                mark: ListMark::of(view, &item),
                trashed: view.trashed_lists.contains(&item),
            })
        });
        let title = if task.is_none() && feed_list.as_ref().is_none_or(Option::is_none) {
            events
                .first()
                .and_then(|e| s(e, "title"))
                .filter(|t| !t.is_empty())
                .map(str::to_owned)
        } else {
            None
        };
        let folded = if lines.len() <= LINES + 1 {
            0
        } else {
            u32::try_from(lines.len() - LINES).unwrap_or(u32::MAX)
        };
        let fresh_count = events.iter().filter(|e| fresh(e)).count();
        out.push(FeedCard {
            key,
            item,
            day: day_fact,
            first_of_day: last_day.as_deref() != Some(day.as_str()),
            task,
            list: feed_list.flatten(),
            title,
            on_list: list,
            lines,
            folded,
            fresh: u32::try_from(fresh_count).unwrap_or(u32::MAX),
        });
        last_day = Some(day);
    }
    out
}

/// `seenLineAt`: the card "Seen up to here" goes above: right after the last card with something
/// new, when seen ones follow it.
#[must_use]
pub fn seen_line_at(cards: &[FeedCard]) -> Option<usize> {
    let last = cards.iter().rposition(|c| c.fresh > 0)?;
    (last + 1 < cards.len()).then_some(last + 1)
}

/// The history, kept between changes while a screen shows it ([`HistoryIndex`]): built from
/// every record the first time, then brought up to date with the records read since.
pub(super) struct History {
    /// The start it's of.
    generation: u32,
    /// Who and which lists are shared, as built.
    me: String,
    shared: BTreeSet<String>,
    index: HistoryIndex,
    /// Records read since, not in `index` yet.
    changed: Vec<LocalRecord>,
    /// Records gone since.
    removed: Vec<String>,
}

impl std::fmt::Debug for History {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_struct("History")
            .field("generation", &self.generation)
            .field("events", &self.index.events().len())
            .finish_non_exhaustive()
    }
}

/// A record as the history reads it (no key, merge state or flags: only what it says).
pub(super) fn history_record(
    id: &str,
    space_id: &str,
    payload: Option<Obj>,
    rev: u64,
    seq: u64,
) -> LocalRecord {
    LocalRecord {
        id: id.to_owned(),
        space_id: space_id.to_owned(),
        key_id: String::new(),
        payload,
        seq,
        dirty: false,
        rev,
        synced: None,
        pending: None,
        sent: Vec::new(),
    }
}

/// The slot the screens keep the history in.
#[derive(Debug, Default)]
pub(super) struct HistorySlot(RefCell<Option<History>>);

impl HistorySlot {
    /// A record was read (`None`: gone): kept for the next [`Self::events`], if there's a history.
    pub(super) fn note(&mut self, id: &str, record: Option<LocalRecord>) {
        if let Some(h) = self.0.get_mut() {
            match record {
                Some(r) => h.changed.push(r),
                None => h.removed.push(id.to_owned()),
            }
        }
    }

    /// Let go (nothing shows it).
    pub(super) fn drop_it(&mut self) {
        *self.0.get_mut() = None;
    }

    /// Every event, newest first, for start `generation`, user `me` and the `shared` lists:
    /// the kept history brought up to date, or built anew from `all` (every record).
    pub(super) fn with_events<R>(
        &self,
        generation: u32,
        me: &str,
        shared: &BTreeSet<String>,
        all: impl FnOnce() -> Vec<LocalRecord>,
        f: impl FnOnce(&[HistoryEvent]) -> R,
    ) -> R {
        let mut slot = self.0.borrow_mut();
        let fits = slot
            .as_ref()
            .is_some_and(|h| h.generation == generation && h.me == me && h.shared == *shared);
        if fits {
            if let Some(h) = slot.as_mut()
                && (!h.changed.is_empty() || !h.removed.is_empty())
            {
                let changed = std::mem::take(&mut h.changed);
                let removed = std::mem::take(&mut h.removed);
                h.index.update(changed, &removed);
            }
        } else {
            let set = shared.clone();
            let mut index = HistoryIndex::new(HistoryOptions {
                me: me.to_owned(),
                shared: Box::new(move |id| set.contains(id)),
            });
            index.reset(all());
            *slot = Some(History {
                generation,
                me: me.to_owned(),
                shared: shared.clone(),
                index,
                changed: Vec::new(),
                removed: Vec::new(),
            });
        }
        f(slot.as_ref().map_or(&[], |h| h.index.events()))
    }
}
