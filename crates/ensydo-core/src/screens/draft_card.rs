//! A new task's card before it's added (`NewTaskDraft.svelte`'s `draft`): what's picked on it by
//! hand (its dates, tags, priority, assignee), changed a tap at a time, and the card that shows
//! it. No task id: the picks live in the shell's card until ✓ hands them to the add
//! ([`crate::features::add::Draft`]'s `picks`).

use ensydo_kernel::repo::checklist::{Line, join_checklist, split_checklist};
use ensydo_kernel::tasks::Obj;
use ensydo_kernel::view::ViewData;
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};

use super::Cx;
use super::quick_add::{PICKED_WHEN, QuickAddInput, picked_when};
use super::task::{TaskCard, card_of};
use super::when_text::read_when;
use crate::features::add::{AddedFrom, DraftLine, plan};
use crate::features::batch::tagged;
use crate::features::when::{Edit, changes, typed_changes, written};
use ensydo_kernel::tags::tag_key;

/// What the shell asks: the card of the picks `picks`, after `edit` when there is one.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DraftInput {
    /// What's picked so far (the last answer's [`DraftCard::picks`]); empty: nothing yet.
    #[serde(default)]
    pub picks: Obj,
    /// The title as typed and where it's added from, as the add will get them: what they give
    /// (the title's date, repeat, tags, priority; Today's date, Someday) is what the card shows
    /// where nothing's picked, and what a tap starts from (`shown`). None: nothing.
    #[serde(default)]
    pub title: Option<Title>,
    /// The list it goes to.
    #[serde(default)]
    pub list: Option<String>,
    /// The time (ms).
    pub now: i64,
    /// What was tapped; none: just the card.
    #[serde(default)]
    pub edit: Option<DraftEdit>,
    /// The files that go with it once it's added (`files`), for the card's rows, in the order
    /// picked.
    #[serde(default)]
    pub files: Vec<DraftFile>,
}

/// A new task's notes and checklist as its checklist button changes them: asked with what's
/// written and where it's going, answered with what the card then holds.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DraftChecklist {
    /// The checklist goes on (`checklistMode`), else off.
    pub on: bool,
    /// Its notes (Markdown).
    #[serde(default)]
    pub body: String,
    /// Its lines, in order.
    #[serde(default)]
    pub checklist: Vec<DraftLine>,
}

/// The checklist button on a new task's card, as on a task's (`features::checklist`'s `Mode`): on,
/// the notes' checkbox lines go to the end of the checklist; off, its lines go to the end of the
/// notes as checkbox lines. Nothing written is lost either way.
#[must_use]
pub fn draft_checklist(input: DraftChecklist) -> DraftChecklist {
    let DraftChecklist {
        on,
        body,
        mut checklist,
    } = input;
    if on {
        let (body, found) = split_checklist(&body);
        checklist.extend(found.into_iter().map(|l| DraftLine {
            text: l.text,
            done: l.done,
        }));
        return DraftChecklist {
            on,
            body,
            checklist,
        };
    }
    let lines: Vec<Line> = checklist
        .into_iter()
        .map(|l| Line {
            text: l.text,
            done: l.done,
        })
        .collect();
    DraftChecklist {
        on,
        body: join_checklist(&body, &lines),
        checklist: Vec::new(),
    }
}

/// A file picked for a new task: the shell holds it until the task is added.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DraftFile {
    /// The shell's name for it, its row's id.
    pub id: String,
    /// Its name.
    pub name: String,
    /// Its type, empty when unknown.
    #[serde(default, rename = "type")]
    pub media_type: String,
    /// Its size in bytes, when known.
    #[serde(default)]
    pub size: Option<u64>,
}

/// The title as typed and the screen it's added from ([`crate::features::add::Event::Add`]'s).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Title {
    /// What's typed.
    pub input: QuickAddInput,
    /// The screen it's added from.
    pub from: AddedFrom,
    /// The lists this device shows as notebooks (the add's `notebooks`): written into one
    /// (`~name`), it's a note.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub notebooks: Vec<String>,
}

/// A tap on a new task's card.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(
    tag = "pick",
    rename_all = "camelCase",
    rename_all_fields = "camelCase"
)]
pub enum DraftEdit {
    /// In the When picker, as on a task's card (`when` `edit`).
    When {
        /// What was tapped.
        #[serde(flatten)]
        edit: Edit,
    },
    /// A tag added or taken away in the tag sheet (as the batch's `tag`).
    Tag {
        /// The tag.
        tag: String,
        /// Added (true) or taken away.
        add: bool,
    },
    /// A priority, 0 (none) to 3 (high).
    Priority {
        /// The priority.
        priority: u8,
    },
    /// Someone to do it, or nobody.
    Assignee {
        /// Their user id; none: nobody.
        assignee: Option<String>,
    },
}

/// The answer: the picks after the tap and the card that shows them.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DraftCard {
    /// What's picked by hand (`start`, `someday`, `evening`, `repeat`, `reminders`, `deadline`,
    /// `deadlineReminders`, `duration`, `tags`, `priority`, `assignee`): a date tapped brings along the rest
    /// of what's shown of the dates, which it started from. The shell keeps it as it is and
    /// hands it back.
    pub picks: Obj,
    /// The card, as a task's ([`super::task::build`]): its chips and the When picker's model.
    pub card: TaskCard,
    /// The list the title (a `~list` mark: `NewTaskDraft.svelte`'s `goesTo`) or the view's group
    /// it's written in sends it to, where that isn't the card's list; none: the card's.
    pub goes: Option<String>,
    /// It's a note (`NewTaskDraft.svelte`'s `kind`): it started as one (the title's `note`, the
    /// Notes view), or the title sends it into a notebook. Its title's words stay words (no dates
    /// read from them), and it shows as a note's card.
    #[serde(default)]
    pub note: bool,
    /// A date is among the picks: the title's date words stay its words ([`QuickAddInput::picked`]).
    #[serde(default)]
    pub picked: bool,
}

/// The dates' keys a tap in the When picker starts from and keeps (`NewTaskDraft.svelte`
/// `change` starts from `shown`).
const DATES: [&str; 8] = [
    "start",
    "someday",
    "evening",
    "repeat",
    "reminders",
    "deadline",
    "deadlineReminders",
    "askEvery",
];

/// The picks after `input`'s edit, and their card.
#[must_use]
pub fn build(view: &ViewData, cx: &Cx, input: DraftInput) -> DraftCard {
    let DraftInput {
        mut picks,
        title,
        list,
        now,
        edit,
        files,
    } = input;
    let (base, goes, note) = title
        .map(|mut t| {
            t.input.picked |= picked_when(&picks);
            from_title(view, cx, t)
        })
        .unwrap_or_default();
    let goes = goes.filter(|g| list.as_ref() != Some(g));
    let task = as_task(&base, &picks, list.as_deref());
    let changed = match edit {
        None => None,
        Some(DraftEdit::When { edit }) => {
            let c = match edit {
                Edit::Typed { text } => {
                    read_when(&text, now, cx).and_then(|t| typed_changes(&task, &t, &cx.today))
                }
                edit => changes(&task, &edit, &cx.today),
            };
            if c.as_ref().is_some_and(picked_when) {
                // What's shown of the date is picked now too: the add takes it as a whole. (Only a
                // deadline or a length picked: the title's date stays the title's.)
                for k in PICKED_WHEN {
                    if let Some(v) = task.get(k).filter(|_| !picks.contains_key(k)) {
                        picks.insert(k.into(), v.clone());
                    }
                }
            }
            c
        }
        Some(DraftEdit::Tag { tag, add }) => {
            let tag = super::tag_picker::typed(&tag);
            // The title's tags stay the title's (`change`: `c.tags` without `marks.tags`).
            let marked = |t: &str| {
                base.get("tags").and_then(Value::as_array).is_some_and(|a| {
                    a.iter()
                        .filter_map(Value::as_str)
                        .any(|m| tag_key(m) == tag_key(t))
                })
            };
            (!tag.is_empty())
                .then(|| tagged(&task, &tag, add))
                .flatten()
                .map(|t| t.into_iter().filter(|x| !marked(x)).collect::<Vec<_>>())
                .map(|t| one("tags", json!(t)))
        }
        Some(DraftEdit::Priority { priority }) => Some(one("priority", json!(priority.min(3)))),
        Some(DraftEdit::Assignee { assignee }) => Some(one("assignee", json!(assignee))),
    };
    if let Some(c) = changed {
        // As a task's card writes them, without the automatic reminder: the add gives it.
        for (k, v) in written(&task, c, &Value::Null) {
            if k != "snoozedUntil" {
                picks.insert(k, v);
            }
        }
    }
    let mut task = as_task(&base, &picks, list.as_deref());
    // As a task's record holds them, so its card shows them the same.
    let files: Vec<Value> = files
        .into_iter()
        .filter_map(|f| serde_json::to_value(f).ok())
        .collect();
    if !files.is_empty() {
        task.insert("attachments".into(), json!(files));
    }
    DraftCard {
        card: card_of(view, cx, "", &task),
        picked: picked_when(&picks),
        picks,
        goes,
        note,
    }
}

/// What the title and the screen give the task, as the add reads them ([`plan`]): its dates,
/// length, tags and priority, the list it goes to, and whether it's a note ([`DraftCard::note`]). A
/// blank title gives only the screen's (Today's date, Someday).
fn from_title(view: &ViewData, cx: &Cx, t: Title) -> (Obj, Option<String>, bool) {
    let mut input = t.input;
    let started = input.note || *t.from.screen() == AddedFrom::Notes;
    let blank = input.text.trim().is_empty();
    if blank {
        input.text = "-".into();
    }
    // (6zRmgfRH) Notebooks as their screens read them: the view type picked on any device first.
    let notebooks = super::list::notebooks_of(view, &t.notebooks);
    let Ok(plan) = plan(view, cx, &input, &t.from, &notebooks, None) else {
        return (Obj::new(), None, started);
    };
    // (In a group of a view, its list before anything is typed.)
    let grouped = matches!(t.from, AddedFrom::Group { .. });
    let goes = (!blank || grouped).then(|| plan.list_id.clone());
    let note = started || goes.as_ref().is_some_and(|g| notebooks.contains(g));
    let mut base: Obj = plan
        .values
        .into_iter()
        .filter(|(k, _)| {
            DATES.contains(&k.as_str()) || matches!(k.as_str(), "duration" | "tags" | "priority")
        })
        .collect();
    base.insert("someday".into(), json!(plan.someday));
    (base, goes, note)
}

/// The task the card shows: what the title gives, the picks over it, untitled, in `list`; the
/// picked tags with the title's.
fn as_task(base: &Obj, picks: &Obj, list: Option<&str>) -> Obj {
    let mut t = base.clone();
    for (k, v) in picks {
        if k == "tags" {
            let mut all: Vec<String> = v
                .as_array()
                .into_iter()
                .flatten()
                .filter_map(Value::as_str)
                .map(str::to_owned)
                .collect();
            let marked = base.get("tags").and_then(Value::as_array);
            for m in marked.into_iter().flatten().filter_map(Value::as_str) {
                if !all.iter().any(|x| tag_key(x) == tag_key(m)) {
                    all.push(m.to_owned());
                }
            }
            t.insert(k.clone(), json!(all));
        } else {
            t.insert(k.clone(), v.clone());
        }
    }
    t.insert("id".into(), json!(""));
    t.insert("title".into(), json!(""));
    t.insert("listId".into(), json!(list));
    t
}

fn one(key: &str, value: Value) -> Obj {
    let mut c = Obj::new();
    c.insert(key.into(), value);
    c
}
