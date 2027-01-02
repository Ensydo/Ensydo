//! Adding a task from quick add: what's typed, read as the draft's preview reads it
//! ([`crate::screens::quick_add`]), becomes a new task record exactly as the web app writes it,
//! through the core's sync engine (its HLC, ids and `write`), then a push soon.
//!
//! The web's flow, as one function: `apps/web` `NewTaskDraft.svelte` `submit` (an untouched
//! draft: nothing picked with the buttons, no description, checklist or files) hands
//! `workspace/actions.svelte.ts` `TaskActions.addTask` the new task, which picks its place and
//! calls the TS core's `repo/items.ts` `createItem`. Fixtures: `fixtures/add.fixture.json`
//! (`apps/web/src/lib/workspace/rust-add-fixtures.test.ts`).
//!
//! The parse and the list's tasks are read when the event comes in, from the screens' view (as the
//! web reads its view); the rest runs as a task on the engine: the automatic reminder (the
//! settings record), the list from storage when the view doesn't have it, the order, then
//! `create_item`. The engine's requests are its own ([`crate::features::sync::Waiting`]).
//!
//! Adds run first in first out, as the web's `data.edit` keeps them: each waits for the one
//! before it to be written (or to fail) before it reads anything, so adds in a row get their
//! order, and are written, in the order they came in, whatever order the shell answers in.
//!
//! A task card's "Add a subtask" ([`Event::Subtask`]) is the web's `TaskActions.addSubtask`: a
//! new task under the card's, after its open subtasks, in the same queue.

use ensydo_kernel::js::truthy;
use std::cell::RefCell;
use std::collections::BTreeMap;
use std::rc::Rc;

use ensydo_kernel::dates::add_days;
use ensydo_kernel::filters::NOBODY;
use ensydo_kernel::ids::new_id;
use ensydo_kernel::js::cmp_utf16;
use ensydo_kernel::link_titles::with_link_titles;
use ensydo_kernel::merge::Obj;
use ensydo_kernel::order::{order_between, orders_between};
use ensydo_kernel::quickadd::{
    self, Due, ListName, Reading, parse_marks, parse_note_marks, parse_quick_add,
};
use ensydo_kernel::repo::checklist::Titled;
use ensydo_kernel::repo::gone::id_here;
use ensydo_kernel::repo::iso_string;
use ensydo_kernel::repo::items::{create_item, new_checklist};
use ensydo_kernel::repo::settings::default_reminder;
use ensydo_kernel::repo::write::update_fields_with;
use ensydo_kernel::sync::shell::ShellRandom;
use ensydo_kernel::sync::storage::{LocalRecord, StorageAdapter as _, is_cold};
use ensydo_kernel::tags::tag_key;
use ensydo_kernel::tasks::{order_at_end, section_groups, with_tag};
use ensydo_kernel::view::{ListOut, ListOwners, Record, ViewData, ViewOptions, project};
use ensydo_kernel::zone::Zone as _;
use indexmap::IndexMap;
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};

use crate::boundary::{Effect, SyncOp};
use crate::feature::Effects;
use crate::features::ask::question::MadeTask;
use crate::features::calendar;
use crate::features::shared;
use crate::features::sync::{self, Call, Engine};
use crate::screens::quick_add::{QuickAddInput, has_note_prefix, picked_when, targets};
use crate::screens::{Cx, Screens};

/// `COLD_DAYS` of `sync/storage.ts`: tasks completed longer ago than this aren't in the web's view
/// (`hotOf`), so they don't count for the end of a list.
const COLD_DAYS: f64 = 7.0;
const DAY_MS: f64 = 24.0 * 60.0 * 60.0 * 1000.0;

/// What the shell asks of this feature.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(
    tag = "event",
    rename_all = "camelCase",
    rename_all_fields = "camelCase"
)]
pub enum Event {
    /// Quick add's Enter: adds what's typed as a new task. Done tells
    /// [`SyncOp::Done`] with [`Call::Add`] (the new task's id, or the error), then
    /// [`SyncOp::PushSoon`].
    Add {
        /// What's typed, as for the preview; its `now` is the time of the add (the engine's
        /// clock too).
        input: QuickAddInput,
        /// The screen it's added from.
        from: AddedFrom,
        /// The lists the shell shows as notebooks (`notebooks.ts` `isNotebook`, a look kept on the
        /// device): a task added to one is a note.
        #[serde(default)]
        notebooks: Vec<String>,
        /// The page filter's picks while it's on (`addTask`'s `filter.active`): the task takes
        /// its tags and person (`forNew`). None: no filter, or none picked.
        #[serde(default)]
        filter: Option<Filter>,
        /// What the new task's card holds besides its title (the web's draft, `submit`): its
        /// notes and checklist. None: only its title (quick add).
        #[serde(default)]
        draft: Option<Box<Draft>>,
    },
    /// Something shared from another app (the Android share sheet; the web's `saveShared`): a new
    /// Inbox task, its title and description made of what was shared ([`shared::shared_task`],
    /// with `files` the names of the files shared with it, [`shared::shared_files_task`]), not
    /// read for dates or tags. Ends as [`Event::Add`] does, with the new task's id.
    Shared {
        /// The time (ms).
        now: i64,
        /// What the app named it (`EXTRA_SUBJECT`: a page's title).
        #[serde(default)]
        title: String,
        /// Its text (`EXTRA_TEXT`).
        #[serde(default)]
        text: String,
        /// Its link, when the app gave one apart.
        #[serde(default)]
        url: String,
        /// The names of the files shared with it (the shell attaches them to the new task).
        #[serde(default)]
        files: Vec<String>,
        /// The new task's id, when the shell made it and may send this again after a cut (as
        /// [`Event::Quick`]'s): a task that's there already isn't written twice.
        #[serde(default)]
        id: Option<String>,
    },
    /// Typed or spoken outside the app's window (Android's quick add over other apps, the watch; the
    /// web's `queue.ts` `add`), kept by the shell until it's written: read as quick add reads it,
    /// but silently, as nothing showed what was read. The shell may send it again after a cut:
    /// a task `id` that's there already isn't written twice. Ends as [`Event::Add`] does, with `id`.
    Quick {
        /// The time (ms).
        now: i64,
        /// The time it was typed, when that was before `now`: its dates are read from it.
        #[serde(default)]
        typed: Option<i64>,
        /// The new task's id, made by the shell when it was typed.
        id: String,
        /// What's typed.
        title: String,
        /// Its description.
        #[serde(default)]
        body: String,
        /// The page shared with it: the title links to it ([`shared::with_link`]).
        #[serde(default)]
        link: String,
        /// The list picked for it, over a "~list" typed; gone meanwhile: as none picked.
        #[serde(default)]
        list: Option<String>,
        /// The day (`YYYY-MM-DD`) it starts when neither a date nor a deadline is typed.
        #[serde(default)]
        or_start: Option<String>,
    },
    /// A task card's "Add a subtask" field's Enter (`TaskActions.addSubtask`): what's typed, read
    /// as the web reads it (`parseQuickAdd` with `silentReading`: its dates, repeat, deadline,
    /// tags and priority, no lists), becomes a new task under `parent`, after its open subtasks,
    /// in its list and section. Several in a row go in the order they came in (each after the
    /// one before, though the view hasn't read it yet). Moved to another list meanwhile, it goes
    /// along. Done tells [`SyncOp::Done`] with
    /// [`Call::Batch`] (the new subtask's id; none when nothing was added: blank, or the parent
    /// gone), then [`SyncOp::PushSoon`].
    Subtask {
        /// The time (ms) of the add: the dates typed are read from it.
        now: i64,
        /// The task it goes under.
        parent: String,
        /// What's typed.
        text: String,
        /// `text` is the title word for word, nothing is read from it (a step Ask suggested, kept
        /// as it was shown).
        #[serde(default)]
        as_written: bool,
    },
    /// The pages' titles of the links in new task `id`'s title and notes (`#titleLinks`,
    /// link-titles.ts, u16iJLeB): the shell read the pages the core named
    /// (`ensydo_kernel::link_titles::links_to_title`) after the add. The links still written as
    /// their address become `[title](url)`, in the task as it is now (typed in meanwhile, only
    /// those change). Done tells [`Call::Batch`] with the task, or no ids when nothing changed.
    LinkTitles {
        /// The time (ms).
        now: i64,
        /// The task.
        id: String,
        /// Each address's page title.
        titles: BTreeMap<String, String>,
        /// A new task's checklist lines, as added, whose links get their titles too.
        #[serde(default)]
        lines: Vec<String>,
        /// A checklist line just written in a task that exists: only its links get their titles,
        /// not the ones in the title, the notes and the other lines.
        #[serde(default)]
        line: Option<WrittenLine>,
    },
}

/// A checklist line that was just written ([`Event::LinkTitles`]).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct WrittenLine {
    /// The line; none for one just added, whose id the shell doesn't know.
    #[serde(default)]
    pub id: Option<String>,
    /// What it says: changed since, it stays as it is.
    pub text: String,
}

/// A new task's card's notes and checklist (`NewTaskDraft.svelte` `submit`'s `body`,
/// `checklistMode` and `checklist`).
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Draft {
    /// Its notes (Markdown).
    #[serde(default)]
    pub body: String,
    /// The checklist is on (`checklistMode`).
    #[serde(default)]
    pub checklist_mode: bool,
    /// Its checklist's lines, in order; blank ones are left out (as `submit` leaves them).
    #[serde(default)]
    pub checklist: Vec<DraftLine>,
    /// What was picked on the card by hand (`screens::draft_card`'s `fields`): its dates, tags,
    /// priority and assignee, over what the title's marks say (`shown`).
    #[serde(default)]
    pub picks: Obj,
    /// How many files the shell attaches to it once it's added (`files`).
    #[serde(default)]
    pub files: usize,
    /// The title it gets without one of its own while something else is written ([`Draft::filled`];
    /// `unnamed_task`, `unnamed_note`, in the shell's words). Empty: nothing is added then.
    #[serde(default)]
    pub unnamed: String,
}

impl Draft {
    /// Something is written besides a title (`filled`): a description, checklist lines, files.
    /// Dates, tags and the like picked alone aren't.
    fn filled(&self) -> bool {
        !self.body.trim().is_empty()
            || self.files > 0
            || (self.checklist_mode && self.checklist.iter().any(|l| !l.text.trim().is_empty()))
    }
}

/// A line of a new task's checklist.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DraftLine {
    /// What it says.
    pub text: String,
    /// Ticked: done when the task is added.
    #[serde(default)]
    pub done: bool,
}

/// What the page filter (`workspace/filter.svelte.ts` `TaskFilter`) has picked: what a task added
/// under it takes so it matches (`forNew`). Only the picks count: what's typed into it, the tags
/// left out and the hidden kinds give a new task nothing.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Filter {
    /// The tags chosen in the filter bar (`tags`).
    #[serde(default)]
    pub tags: Vec<String>,
    /// The people chosen (`assignees`): a user id, or `none` for nobody, taken in or left out.
    #[serde(default)]
    pub assignees: BTreeMap<String, AssigneePick>,
}

/// `AssigneePick`: someone's tasks taken in, or left out.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum AssigneePick {
    /// `'in'`
    In,
    /// `'out'`
    Out,
}

/// The screen quick add was opened on: where the task goes and what it gets by default
/// (`MainApp.svelte`'s `listId` and `defaultDue`, `addTask`'s `nav`).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(
    tag = "from",
    rename_all = "camelCase",
    rename_all_fields = "camelCase"
)]
pub enum AddedFrom {
    /// Today: the Inbox, starting today (`model.defaultStart`).
    Today,
    /// Upcoming: the Inbox, starting tomorrow.
    Upcoming,
    /// Anytime: the Inbox, no date.
    Anytime,
    /// Someday: the Inbox, put off to Someday unless a date is typed (`addTask`'s `someday`).
    Someday,
    /// The Notes view: the Inbox, as a note (`addTask`'s `current === 'notes'`).
    Notes,
    /// A tag's view: the Inbox, with the tag (`addTask`'s `withTag`).
    Tag {
        /// The tag.
        tag: String,
    },
    /// A list.
    List {
        /// Its id.
        id: String,
        /// Where in it (`new-task.ts` `Place`); none: the end of its first section, as quick add
        /// opened on a list puts it (`NewTaskDraft.svelte` `blank`).
        #[serde(default)]
        place: Option<Place>,
    },
    /// The calendar's hours or a day (the web's `calendar-page/place.svelte.ts` `newTask`): the
    /// Inbox, on `date`, at the half hour `minute` is in ([`calendar::new_at`]), or all day;
    /// dragged down to `end`, that long ([`calendar::new_length`], `startMaking`).
    Calendar {
        /// `YYYY-MM-DD`.
        date: String,
        /// Minutes from midnight where the finger was, unsnapped; none: the day, no time.
        #[serde(default)]
        minute: Option<i64>,
        /// Minutes from midnight where a drag from `minute` was let go, unsnapped; none: a tap
        /// (no length).
        #[serde(default, skip_serializing_if = "Option::is_none")]
        end: Option<i64>,
        /// + let go on the hours: at the quarter hour nearest `minute` ([`calendar::snapped`]).
        #[serde(default)]
        quarter: bool,
    },
    /// An area's page: the Inbox, or the list of the task it's written beside ([`Self::Group`]).
    Area,
    /// Written in a group of a view (+ dragged there; the web's `dropPlace`): as on the view, and
    /// what makes the task belong to that group ([`AddGroup`]), over the view's default.
    Group {
        /// The screen: any of the others.
        view: Box<AddedFrom>,
        /// The group.
        group: AddGroup,
        /// Right above or below this task of it, where both are in the same list; the view's
        /// sorting says the rest.
        #[serde(default)]
        beside: Option<Beside>,
    },
    /// Any other screen (Browse, search…): the Inbox, no date. (The page filter is
    /// on top of a screen, not one: [`Event::Add`]'s `filter`.)
    Other,
}

impl AddedFrom {
    /// The screen, whatever group of it.
    #[must_use]
    pub fn screen(&self) -> &Self {
        match self {
            Self::Group { view, .. } => view.screen(),
            _ => self,
        }
    }

    /// The group it's written in, and the task beside.
    fn group(&self) -> (Option<&AddGroup>, Option<&Beside>) {
        match self {
            Self::Group { group, beside, .. } => (Some(group), beside.as_ref()),
            _ => (None, None),
        }
    }
}

/// A group of a view a new task is written in: the rows' [`GroupKey`](crate::screens::arrange::GroupKey)
/// or Today's own parts, as far as they give it something.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(
    tag = "kind",
    rename_all = "camelCase",
    rename_all_fields = "camelCase"
)]
pub enum AddGroup {
    /// Pinned: added pinned, whatever list it goes to.
    Pinned,
    /// Overdue: today (never a date in the past).
    Overdue,
    /// Today's This Evening.
    Evening,
    /// A day: that date.
    Day {
        /// `YYYY-MM-DD`.
        date: String,
    },
    /// Further than the week: a week from today.
    Later,
    /// Without a date.
    NoDate,
    /// A list's: that list.
    List {
        /// Its id.
        id: String,
    },
    /// A priority's.
    Priority {
        /// Which.
        priority: u8,
    },
    /// A tag's.
    Tag {
        /// The tag.
        tag: String,
    },
    /// Any other: nothing more than the view gives.
    #[serde(other)]
    Other,
}

/// Where in a list (`new-task.ts` `Place`; `pinned` only a list's own).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Place {
    /// The section; none: with the tasks that have none.
    pub section: Option<String>,
    /// Right above or below this task, in its section (+ dragged in, Shift+Enter's next task):
    /// `besideOrder`. A task no longer in the list's open tasks: at the section's end.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub beside: Option<Box<Beside>>,
    /// Written in the list's Pinned (+ dragged into it): added pinned, at Pinned's end, when it
    /// goes to that list (`NewTaskDraft.svelte`'s `place.pinned`).
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    pub pinned: bool,
}

/// `Place.beside`: a task of the list, and whether the new one goes above it.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Beside {
    /// The task's id.
    pub id: String,
    /// Above it; else below.
    #[serde(default)]
    pub before: bool,
}

/// The feature's state: the last order a new task got, by list and section (`addTask`'s
/// `#ends`), so a task added right after another goes after it though the view hasn't read the
/// first yet (ZxXsCbuv). Shared with the engine tasks that pick the order.
#[derive(Default)]
pub struct Adds {
    ends: Rc<RefCell<BTreeMap<String, String>>>,
    /// The queue `data.edit` keeps: adds pick their order and write first in first out.
    turns: sync::turns::Turns,
}

impl std::fmt::Debug for Adds {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_struct("Adds")
            .field("ends", &self.ends)
            .field("turns", &self.turns)
            .finish()
    }
}

/// A list's tasks as far as its end needs them: its section ids and its top-level tasks' fields.
#[derive(Debug, Clone, Default, PartialEq)]
struct ListEnd {
    sections: Vec<String>,
    tasks: Vec<Obj>,
    /// Its open tasks, by order (for [`Place::beside`]).
    open: Vec<Obj>,
}

/// What [`plan`] works out of the event: the task's values and where it goes.
#[derive(Debug, Clone, PartialEq)]
pub struct Plan {
    /// The list.
    pub list_id: String,
    /// `NewTask`'s values as `addTask` gets them (without `listId` and `kind`), in its key order.
    pub values: Obj,
    /// A note.
    pub note: bool,
    /// Put off to Someday (no start date, added from Someday).
    pub someday: bool,
    /// Right above or below a task of the list (the place's `beside`), when it goes to the list
    /// it was added from.
    pub beside: Option<Beside>,
    /// Pinned (the place's `pinned`), when it goes to the list it was added from.
    pub pinned: bool,
}

/// Why nothing was added (as `submit` returns false).
#[derive(Debug, Clone, PartialEq, Eq, thiserror::Error)]
pub enum NotAdded {
    /// Nothing but marks and spaces typed: no title.
    #[error("nothing to add: no title")]
    NoTitle,
    /// No list to add it to (the Inbox isn't known yet).
    #[error("no list to add the task to")]
    NoList,
}

/// `NOTE_PREFIX.replace` of `workspace/views.ts` (`/^note:\s*/i`), then `trim()`.
fn without_note_prefix(title: &str) -> String {
    let rest = if has_note_prefix(title) {
        title.get(5..).unwrap_or_default()
    } else {
        title
    };
    rest.trim().to_owned()
}

/// `.replace(/\s+/g, ' ').trim()`.
fn one_line(s: &str) -> String {
    s.split_whitespace().collect::<Vec<_>>().join(" ")
}

fn due(d: Option<Due>) -> Value {
    d.map_or(Value::Null, |d| json!({ "date": d.date, "time": d.time }))
}

/// A list's first section (`NewTaskDraft.svelte` `firstSection`).
fn first_section(view: &ViewData, id: &str) -> Option<String> {
    view.all_lists
        .get(id)?
        .fields
        .get("sections")?
        .as_array()?
        .first()?
        .get("id")?
        .as_str()
        .map(str::to_owned)
}

/// What the web's `NewTaskDraft.svelte` (`blank`, `parsed`, `marks`, `goesTo`, `shown`, `submit`)
/// and the start of `addTask` (the tag, `someday`, `note`) make of what's typed on `from`, in
/// `cx`'s zone and language, under the page `filter` if it's on. `view` is the screens' (the
/// web's `data.view`).
///
/// # Errors
/// [`NotAdded`] when nothing is to be added.
pub fn plan(
    view: &ViewData,
    cx: &Cx,
    input: &QuickAddInput,
    from: &AddedFrom,
    notebooks: &[String],
    filter: Option<&Filter>,
) -> Result<Plan, NotAdded> {
    plan_read(view, cx, input, from, notebooks, filter, false)
}

/// [`plan`], what's typed read silently (`silentReading`) when nothing showed what was read.
fn plan_read(
    view: &ViewData,
    cx: &Cx,
    input: &QuickAddInput,
    from: &AddedFrom,
    notebooks: &[String],
    filter: Option<&Filter>,
    silent: bool,
) -> Result<Plan, NotAdded> {
    let (group, near) = from.group();
    let from = from.screen();
    let lists = targets(view);
    #[expect(clippy::cast_precision_loss, reason = "ms of a date, far below 2^53")]
    let now = input.now as f64;
    let zone = quickadd::Zone::new(cx.tz.clone());
    let reading = Reading {
        language: Some(cx.language.language.clone()),
        day_first: Some(cx.language.day_first),
        silent: silent.then_some(true),
        all_date: None,
    };
    let today = cx.tz.local_date(now);
    // MainApp.svelte: `listId={shell.quickList ?? nav.list?.id ?? data.view.inbox?.id ?? ''}`.
    // `dropPlace`: grouped by list, the group's; on an area's page, the list of the task beside.
    let asked = match (from, group, near) {
        (_, Some(AddGroup::List { id }), _) | (AddedFrom::List { id, .. }, ..) => Some(id.clone()),
        (AddedFrom::Area, _, Some(b)) => view
            .tasks
            .get(&b.id)
            .and_then(|t| t.get("listId"))
            .and_then(Value::as_str)
            .map(str::to_owned),
        _ => view.inbox.clone(),
    };
    // `blank()`: the list, if a task can go there, else the Inbox.
    let is_inbox = |l: &&ListName| {
        view.all_lists
            .get(&l.id)
            .is_some_and(|o| truthy(o.fields.get("inbox")))
    };
    let draft_list = lists
        .iter()
        .find(|l| Some(&l.id) == asked.as_ref())
        .or_else(|| lists.iter().find(is_inbox))
        .map(|l| l.id.clone())
        .or(asked)
        .ok_or(NotAdded::NoList)?;
    let draft_section = match from {
        AddedFrom::List {
            place: Some(place), ..
        } => place.section.clone(),
        _ => first_section(view, &draft_list),
    };
    // `model.defaultStart`.
    let day = |date: String| Some(json!({ "date": date, "time": null }));
    let in_group = match group {
        Some(AddGroup::Overdue | AddGroup::Evening) => Some(day(today.clone())),
        Some(AddGroup::Day { date }) => Some(day(date.clone())),
        Some(AddGroup::Later) => Some(day(add_days(&today, 7.0))),
        Some(AddGroup::NoDate) => Some(None),
        _ => None,
    };
    // Someday shows no task that starts, Anytime none that starts later: by date they group those
    // by deadline, so that's what a new one gets there.
    let by_deadline = match (from, &in_group) {
        (AddedFrom::Someday, Some(_)) => true,
        (AddedFrom::Anytime, Some(Some(d))) => {
            d.get("date").and_then(Value::as_str) > Some(today.as_str())
        }
        _ => false,
    };
    let (in_group, group_deadline) = if by_deadline {
        (Some(None), in_group.flatten())
    } else {
        (in_group, None)
    };
    let default_due = in_group.unwrap_or_else(|| match from {
        AddedFrom::Today => Some(json!({ "date": today, "time": null })),
        AddedFrom::Upcoming => Some(json!({ "date": add_days(&today, 1.0), "time": null })),
        AddedFrom::Calendar {
            date,
            minute,
            quarter,
            ..
        } => {
            let at = if *quarter {
                calendar::snapped
            } else {
                calendar::new_at
            };
            Some(json!({ "date": date, "time": minute.map(|m| calendar::hhmm(at(m))) }))
        }
        _ => None,
    });
    let text = &input.text;
    let ignored = &input.ignored;
    let read = |note: bool| {
        let note_title = note || has_note_prefix(text);
        let parsed = (!note_title && !input.picked)
            .then(|| parse_quick_add(text, now, &zone, &reading, &lists, ignored));
        let marks = if note_title {
            let m = parse_note_marks(text, &lists, ignored, now, &zone);
            (m.rest, m.tags, 0, m.list_id, None)
        } else {
            let m = parse_marks(text, &lists, ignored, now, &zone, &reading);
            (m.rest, m.tags, m.priority, m.list_id, m.deadline)
        };
        (parsed, marks)
    };
    let goes_to = |marks: &(String, Vec<String>, u8, Option<String>, Option<Due>)| match &marks.3 {
        Some(id) if !marks.0.trim().is_empty() => id.clone(),
        _ => draft_list.clone(),
    };
    let mut kind_note = input.note;
    let (mut parsed, mut marks) = read(kind_note);
    // Written into a notebook, it's a note (the draft's `$effect`).
    if !kind_note && notebooks.contains(&goes_to(&marks)) {
        kind_note = true;
        (parsed, marks) = read(true);
    }
    let goes = goes_to(&marks);
    let section = if goes == draft_list {
        draft_section
    } else {
        first_section(view, &goes)
    };
    let (rest, mark_tags, priority, _, deadline) = marks;
    let has_rest = !rest.trim().is_empty();
    let start = if kind_note {
        Value::Null
    } else {
        parsed
            .as_ref()
            .and_then(|q| q.when.clone())
            .map(|d| due(Some(d)))
            .or(default_due)
            .unwrap_or(Value::Null)
    };
    let repeat = parsed
        .as_ref()
        .and_then(|q| q.repeat.as_ref())
        .and_then(|r| serde_json::to_value(r).ok())
        .unwrap_or(Value::Null);
    // (A date typed takes it out of This Evening.)
    let evening = parsed.as_ref().is_some_and(|q| q.evening)
        || group == Some(&AddGroup::Evening) && parsed.as_ref().is_none_or(|q| q.when.is_none());
    let priority = match group {
        Some(AddGroup::Priority { priority: p }) if priority == 0 => *p,
        _ => priority,
    };
    let deadline = deadline
        .filter(|_| has_rest)
        .map(|d| due(Some(d)))
        .or(group_deadline)
        .unwrap_or(Value::Null);
    let mut tags: Vec<String> = Vec::new();
    if has_rest {
        for t in mark_tags {
            if !tags.contains(&t) {
                tags.push(t);
            }
        }
    }
    // `submit`'s title: `QuickAdd.text`, else what's left of the marks, else as typed.
    let pick = parsed
        .as_ref()
        .map(|q| q.text.clone())
        .filter(|t| !t.is_empty())
        .or_else(|| Some(rest.trim().to_owned()).filter(|t| !t.is_empty()))
        .unwrap_or_else(|| text.clone());
    let title = one_line(&pick);
    if title.is_empty() {
        return Err(NotAdded::NoTitle);
    }
    // `onadd`'s object, without `listId` and `kind` (`addTask` takes those apart).
    let mut values = Obj::new();
    values.insert("title".into(), json!(title));
    values.insert("start".into(), start.clone());
    values.insert("reminders".into(), json!([]));
    values.insert("repeat".into(), repeat);
    values.insert("deadline".into(), deadline);
    values.insert("deadlineReminders".into(), json!([]));
    // The hours dragged over (`draft.duration`, kept whatever date is typed).
    if let AddedFrom::Calendar {
        minute: Some(minute),
        end: Some(end),
        ..
    } = from
    {
        values.insert(
            "duration".into(),
            json!(calendar::new_length(*minute, *end)),
        );
    }
    if evening && !start.is_null() {
        values.insert("evening".into(), json!(true));
    }
    values.insert("tags".into(), json!(tags));
    values.insert("priority".into(), json!(priority));
    values.insert("body".into(), json!(""));
    values.insert("section".into(), section.map_or(Value::Null, Value::String));
    values.insert("assignee".into(), Value::Null);
    // `addTask`: the tag's view adds its tag.
    // (Grouped by tag, a task is in its first one's group, so the group's goes first; it's
    // already on the view's page when it's one of its subtags.)
    let mut inside = false;
    if let Some(AddGroup::Tag { tag }) = group {
        let key = tag_key(tag);
        tags.retain(|t| tag_key(t) != key);
        tags.insert(0, tag.clone());
        values.insert("tags".into(), json!(tags));
        inside = matches!(from, AddedFrom::Tag { tag: v } if key.starts_with(&format!("{}/", tag_key(v))));
    }
    if let AddedFrom::Tag { tag } = from
        && !inside
        && let Some(with) = with_tag(&tags, tag)
    {
        tags = with;
        values.insert("tags".into(), json!(tags));
    }
    // Then the filter's: `Object.assign(values, filter.forNew(values.tags, listId))`.
    if let Some(filter) = filter {
        // `nav.list`: the list on screen, shown or archived.
        let on_screen = match from {
            AddedFrom::List { id, .. } => {
                (view.lists.contains(id) || view.archived_lists.contains(id)).then_some(id)
            }
            _ => None,
        };
        let (with, assignee) = for_new(filter, &tags, on_screen == Some(&goes));
        values.insert("tags".into(), json!(with));
        if let Some(assignee) = assignee {
            values.insert("assignee".into(), json!(assignee));
        }
    }
    let someday = start.is_null() && *from == AddedFrom::Someday;
    let note = kind_note
        || has_note_prefix(&title)
        || notebooks.contains(&goes)
        || *from == AddedFrom::Notes;
    let (beside, pinned) = match from {
        AddedFrom::List {
            place: Some(place), ..
        } if goes == draft_list => (place.beside.as_deref().cloned(), place.pinned),
        _ => (near.filter(|_| goes == draft_list).cloned(), false),
    };
    Ok(Plan {
        list_id: goes,
        values,
        note,
        someday,
        beside,
        pinned: pinned || group == Some(&AddGroup::Pinned),
    })
}

/// `TaskFilter.forNew`: the task's `tags` and the filter's chosen ones it hasn't (by
/// `tagKey`), and the one person taken in, if just one is and it's someone, when the task goes
/// to the list on screen (`in_list_shown`; elsewhere they may not be a member).
fn for_new(filter: &Filter, tags: &[String], in_list_shown: bool) -> (Vec<String>, Option<String>) {
    let mut out = tags.to_vec();
    for t in &filter.tags {
        if !tags.iter().any(|x| tag_key(x) == tag_key(t)) {
            out.push(t.clone());
        }
    }
    let mut taken = filter
        .assignees
        .iter()
        .filter(|(_, p)| **p == AssigneePick::In)
        .map(|(id, _)| id);
    let assignee = match (taken.next(), taken.next()) {
        (Some(one), None) if one != NOBODY && in_list_shown => Some(one.clone()),
        _ => None,
    };
    (out, assignee)
}

/// `addTask`'s values for `createItem` without the order and the reminder:
/// `{ ...values, someday, ...noteValues }`.
fn task_values(plan: &Plan) -> Obj {
    let mut v = plan.values.clone();
    v.insert("someday".into(), json!(plan.someday));
    if plan.note {
        let title = v
            .get("title")
            .and_then(Value::as_str)
            .map(without_note_prefix)
            .unwrap_or_default();
        v.insert("kind".into(), json!("note"));
        v.insert("title".into(), json!(title));
        v.insert("start".into(), Value::Null);
        v.insert("reminders".into(), json!([]));
        v.insert("repeat".into(), Value::Null);
        v.insert("deadline".into(), Value::Null);
        v.insert("deadlineReminders".into(), json!([]));
        v.insert("completedAt".into(), Value::Null);
    }
    v
}

/// `withDefaultReminder(null, values, minutes)` for a new task: a time and no reminders gets the
/// automatic one.
fn with_reminder(mut values: Obj, minutes: &Value) -> Obj {
    let timed = truthy(values.get("start").and_then(|s| s.get("time")));
    let none = values
        .get("reminders")
        .and_then(Value::as_array)
        .is_none_or(Vec::is_empty);
    if !minutes.is_null() && timed && none {
        values.insert("reminders".into(), json!([js_number(minutes)]));
    }
    values
}

/// A JSON number as JS writes it: an integral float (`DEFAULT_REMINDER`, `0.0`) as an integer.
fn js_number(v: &Value) -> Value {
    match v.as_f64() {
        Some(f) if v.is_f64() && f.fract() == 0.0 && f.abs() < 9_007_199_254_740_992.0 => {
            #[expect(
                clippy::cast_possible_truncation,
                reason = "integral and below 2^53: exact"
            )]
            let i = f as i64;
            json!(i)
        }
        _ => v.clone(),
    }
}

/// The tasks a list's end is worked out of (`orderAtEnd`'s `list.open` and `list.done`), from a
/// view of its records; done tasks completed before `cutoff` aren't in the web's view.
fn list_end(view: &ViewData, list: &ListOut, cutoff: &str) -> ListEnd {
    let sections = list
        .fields
        .get("sections")
        .and_then(Value::as_array)
        .into_iter()
        .flatten()
        .filter_map(|s| s.get("id")?.as_str().map(str::to_owned))
        .collect();
    let hot = |t: &&Obj| {
        t.get("completedAt")
            .and_then(Value::as_str)
            .is_none_or(|at| !cmp_utf16(at, cutoff).is_lt())
    };
    let tasks = list
        .open
        .iter()
        .chain(&list.done)
        .filter_map(|id| view.tasks.get(id))
        .filter(hot)
        .cloned()
        .collect();
    let open = list
        .open
        .iter()
        .filter_map(|id| view.tasks.get(id))
        .cloned()
        .collect();
    ListEnd {
        sections,
        tasks,
        open,
    }
}

/// The list `id` of the view's `lists` (not archived or in the trash), as `addTask` finds it.
fn shown_list<'v>(view: &'v ViewData, id: &str) -> Option<&'v ListOut> {
    view.lists
        .iter()
        .any(|l| l == id)
        .then(|| view.all_lists.get(id))
        .flatten()
}

/// `addTask`'s place at the end: `orderAtEnd`, then after the last one added here if that's later.
fn pick_order(
    ends: &RefCell<BTreeMap<String, String>>,
    list_id: &str,
    list: Option<&ListEnd>,
    section: Option<&str>,
) -> Result<String, String> {
    let end = match list {
        Some(l) => {
            let sections: Vec<&str> = l.sections.iter().map(String::as_str).collect();
            let tasks: Vec<&Obj> = l.tasks.iter().collect();
            order_at_end(&sections, &tasks, section)
        }
        None => order_between(None, None),
    }
    .map_err(|e| e.to_string())?;
    let known = list
        .zip(section)
        .filter(|(l, s)| l.sections.iter().any(|x| x == s))
        .map_or("", |(_, s)| s);
    let key = format!("{list_id} {known}");
    let mut ends = ends.borrow_mut();
    let order = match ends.get(&key) {
        Some(given) if !cmp_utf16(given, &end).is_lt() => {
            order_between(Some(given), None).map_err(|e| e.to_string())?
        }
        _ => end,
    };
    ends.insert(key, order.clone());
    Ok(order)
}

/// `besideOrder`: the order and section for a task right above or below `beside` among the
/// top-level tasks of its section; none when it isn't one of the list's open tasks.
fn beside_order(
    list: &ListEnd,
    beside: &Beside,
) -> Result<Option<(String, Option<String>)>, String> {
    let open: Vec<&Obj> = list.open.iter().collect();
    let sections: Vec<&str> = list.sections.iter().map(String::as_str).collect();
    let order_of = |k: Option<&usize>| {
        k.and_then(|&k| open.get(k))
            .and_then(|t| t.get("order"))
            .and_then(Value::as_str)
    };
    for (s, group) in section_groups(&open, &sections) {
        let Some(i) = group.iter().position(|&k| {
            open.get(k)
                .and_then(|t| t.get("id"))
                .and_then(Value::as_str)
                == Some(beside.id.as_str())
        }) else {
            continue;
        };
        let (a, b) = if beside.before {
            (i.checked_sub(1).and_then(|j| group.get(j)), group.get(i))
        } else {
            (group.get(i), group.get(i + 1))
        };
        let order = order_between(order_of(a), order_of(b)).map_err(|e| e.to_string())?;
        let section = s.and_then(|s| sections.get(s)).map(|s| (*s).to_owned());
        return Ok(Some((order, section)));
    }
    Ok(None)
}

/// The list's end from storage (`hotListFromStorage`): its space's records, but cold and later ones.
async fn stored_list(
    engine: &Engine,
    list_id: &str,
    cx: &Cx,
    cutoff: &str,
) -> Result<Option<ListEnd>, String> {
    let records: Vec<LocalRecord> = engine
        .storage
        .by_space(list_id)
        .await
        .map_err(|e| e.to_string())?;
    let hot = records
        .into_iter()
        .filter(|r| !is_cold(r, cutoff) && !ensydo_kernel::local_crypto::is_later(r))
        .map(|r| Record {
            id: r.id,
            space_id: r.space_id,
            payload: r.payload,
        });
    let watched = IndexMap::new();
    let view = project(
        hot,
        &ViewOptions {
            inbox_name: &cx.inbox_name,
            me: cx.me.as_deref(),
            watched: &watched,
            owners: &ListOwners::default(),
        },
    );
    Ok(shown_list(&view, list_id).map(|l| list_end(&view, l, cutoff)))
}

/// The task `id` when it's there already (also done with or deleted since): an earlier try at
/// [`Event::Quick`] wrote it.
async fn written(engine: &Engine, id: Option<&str>) -> Result<Option<String>, String> {
    let Some(id) = id else { return Ok(None) };
    let record = engine.storage.get(id).await.map_err(|e| e.to_string())?;
    Ok(record.map(|_| id.to_owned()))
}

/// The engine task: the automatic reminder, the order, `createItem`.
async fn add(
    engine: Rc<Engine>,
    plan: Plan,
    lines: Vec<DraftLine>,
    known: Option<ListEnd>,
    (cx, now): (Cx, f64),
    ends: Rc<RefCell<BTreeMap<String, String>>>,
    id: Option<String>,
) -> Result<String, String> {
    let cutoff = iso_string(now - COLD_DAYS * DAY_MS).map_err(|e| e.to_string())?;
    let reminder = if plan.note {
        Value::Null
    } else {
        default_reminder(engine.as_ref())
            .await
            .map_err(|e| e.to_string())?
    };
    let list = match known {
        Some(l) => Some(l),
        None => stored_list(engine.as_ref(), &plan.list_id, &cx, &cutoff).await?,
    };
    let near = match (&plan.beside, &list) {
        (Some(b), Some(l)) => beside_order(l, b)?,
        _ => None,
    };
    let mut values = task_values(&plan);
    if let Some((order, section)) = near {
        values.insert("section".into(), section.map_or(Value::Null, Value::String));
        values.insert("order".into(), json!(order));
    } else {
        let section = plan.values.get("section").and_then(Value::as_str);
        let order = pick_order(&ends, &plan.list_id, list.as_ref(), section)?;
        values.insert("order".into(), json!(order));
    }
    if plan.pinned {
        values.insert(
            "pinnedAt".into(),
            json!(iso_string(now).map_err(|e| e.to_string())?),
        );
    }
    let mut values = with_reminder(values, &reminder);
    // Its checklist's lines with it, in one write: a cut never leaves it without them.
    if !lines.is_empty() {
        let orders = orders_between(None, None, lines.len()).map_err(|e| e.to_string())?;
        let mut checklist = IndexMap::new();
        let stamp = iso_string(now).map_err(|e| e.to_string())?;
        for (line, order) in lines.into_iter().zip(orders) {
            let mut c = Obj::new();
            c.insert("text".into(), json!(line.text));
            c.insert(
                "done".into(),
                if line.done { json!(stamp) } else { Value::Null },
            );
            c.insert("order".into(), json!(order));
            checklist.insert(new_id(&mut ShellRandom(&engine.shell)), c);
        }
        values.insert("checklist".into(), new_checklist(&checklist, &engine.now()));
    }
    create_item(engine.as_ref(), &plan.list_id, &values, id)
        .await
        .map_err(|e| e.to_string())
}

/// What was picked on a new task's card on its values, as `NewTaskDraft.svelte`'s `shown` has
/// them: a picked date (or Someday) for the title's, with its repeat, This Evening and reminders;
/// a picked deadline for the title's; a picked length, priority and assignee; the picked tags with the
/// title's.
fn with_picks(plan: &mut Plan, picks: &Obj) {
    let picked = |k: &str| picks.get(k).cloned();
    if picked_when(picks) {
        let start = picked("start").unwrap_or(Value::Null);
        plan.someday = start.is_null() && truthy(picked("someday").as_ref());
        if !start.is_null() && truthy(picked("evening").as_ref()) {
            plan.values.insert("evening".into(), json!(true));
        } else {
            plan.values.shift_remove("evening");
        }
        plan.values.insert("start".into(), start);
        plan.values
            .insert("repeat".into(), picked("repeat").unwrap_or(Value::Null));
        plan.values
            .insert("reminders".into(), picked("reminders").unwrap_or(json!([])));
    }
    if picks.contains_key("deadline") {
        plan.values
            .insert("deadline".into(), picked("deadline").unwrap_or(Value::Null));
        plan.values.insert("deadlineReminders".into(), json!([]));
    }
    // (Picked alone they're the title's deadline's.)
    if let Some(reminders) = picked("deadlineReminders") {
        plan.values.insert("deadlineReminders".into(), reminders);
    }
    for k in ["duration", "priority", "assignee"] {
        if let Some(v) = picked(k) {
            plan.values.insert(k.into(), v);
        }
    }
    if let Some(Value::Array(tags)) = picks.get("tags") {
        let mut all: Vec<String> = tags
            .iter()
            .filter_map(Value::as_str)
            .map(str::to_owned)
            .collect();
        let marks = plan.values.get("tags").and_then(Value::as_array);
        for t in marks.into_iter().flatten().filter_map(Value::as_str) {
            if let Some(with) = with_tag(&all, t) {
                all = with;
            }
        }
        plan.values.insert("tags".into(), json!(all));
    }
}

/// A new task's card's notes and checklist on its values (`submit`'s `body`, `checklistMode`);
/// the checklist's lines, without the blank ones, to write once it's made (a note's too, as
/// `addTask` writes them).
fn with_draft(plan: &mut Plan, draft: Option<Draft>) -> Vec<DraftLine> {
    let Some(d) = draft else { return Vec::new() };
    with_picks(plan, &d.picks);
    plan.values.insert("body".into(), json!(d.body));
    if !d.checklist_mode {
        return Vec::new();
    }
    plan.values.insert("checklistMode".into(), json!(true));
    d.checklist
        .into_iter()
        .map(|l| DraftLine {
            text: one_line(&l.text),
            done: l.done,
        })
        .filter(|l| !l.text.is_empty())
        .collect()
}

/// What [`Event::Quick`] makes: [`plan`] read silently, in the picked `list` when a task can go
/// there, on `or_start` when no date or deadline was typed.
fn plan_quick(
    view: &ViewData,
    cx: &Cx,
    input: &QuickAddInput,
    list: Option<&str>,
    or_start: Option<&str>,
) -> Result<Plan, NotAdded> {
    let list = list.filter(|id| targets(view).iter().any(|l| l.id == *id));
    let mut p = plan_read(view, cx, input, &AddedFrom::Other, &[], None, true)?;
    if let Some(id) = list.filter(|id| *id != p.list_id) {
        id.clone_into(&mut p.list_id);
        let section = first_section(view, id).map_or(Value::Null, Value::String);
        p.values.insert("section".into(), section);
    }
    let undated = |k: &str| p.values.get(k).is_none_or(Value::is_null);
    if let Some(date) = or_start.filter(|d| is_day(d))
        && undated("start")
        && undated("deadline")
    {
        p.values
            .insert("start".into(), json!({ "date": date, "time": null }));
    }
    Ok(p)
}

/// The tasks picked of Ask's answer ([`crate::features::ask::Event::Make`]), to be written one after
/// the other in the adds' queue.
pub(crate) struct Batch {
    plans: Vec<(Result<Plan, NotAdded>, Option<ListEnd>)>,
    cx: Cx,
    now: f64,
    ends: Rc<RefCell<BTreeMap<String, String>>>,
    turn: sync::turns::Turn,
}

/// What [`Batch::write`] will write: each task as the web's `AskSession.make` adds it, its title
/// as it is, in its list while a task can go there, else in the Inbox.
pub(crate) fn batch(adds: &Adds, screens: &Screens, now: i64, tasks: &[MadeTask]) -> Batch {
    let (view, cx) = (screens.view(), screens.cx_at(now).into_owned());
    #[expect(clippy::cast_precision_loss, reason = "ms of a date, far below 2^53")]
    let at = now as f64;
    let cutoff = iso_string(at - COLD_DAYS * DAY_MS).ok();
    let plans = tasks
        .iter()
        .map(|t| {
            let planned = plan_made(view, &cx, now, t);
            let known = planned.as_ref().ok().and_then(|p| {
                let list = shown_list(view, &p.list_id)?;
                Some(list_end(view, list, cutoff.as_deref()?))
            });
            (planned, known)
        })
        .collect();
    Batch {
        plans,
        cx,
        now: at,
        ends: Rc::clone(&adds.ends),
        turn: adds.turns.turn(),
    }
}

/// One task of a [`Batch`].
fn plan_made(view: &ViewData, cx: &Cx, now: i64, task: &MadeTask) -> Result<Plan, NotAdded> {
    let title = one_line(task.title.expose());
    if title.is_empty() {
        return Err(NotAdded::NoTitle);
    }
    // A plain Inbox task's values, from no screen; nothing is read from its title.
    let input = QuickAddInput {
        text: "-".to_owned(),
        ignored: Vec::new(),
        now,
        note: false,
        picked: false,
    };
    let list = task.list.as_ref().map(|l| l.id.as_str());
    let mut p = plan_quick(view, cx, &input, list, task.date.as_deref())?;
    p.values.insert("title".into(), json!(title));
    let body = task.note.as_ref().map_or("", |n| n.expose().trim());
    p.values.insert("body".into(), json!(body));
    Ok(p)
}

impl Batch {
    /// Writes them, in their order, up to the first that fails: the ids of those written, and
    /// the error.
    pub(crate) async fn write(self, engine: Option<Rc<Engine>>) -> (Vec<String>, Option<String>) {
        self.turn.wait().await;
        let mut ids = Vec::new();
        let Some(engine) = engine else {
            return (ids, Some("the engine isn't open".to_owned()));
        };
        for (planned, known) in self.plans {
            let added = match planned {
                Ok(plan) => {
                    let (at, ends) = ((self.cx.clone(), self.now), Rc::clone(&self.ends));
                    add(Rc::clone(&engine), plan, Vec::new(), known, at, ends, None).await
                }
                Err(e) => Err(e.to_string()),
            };
            match added {
                Ok(id) => ids.push(id),
                Err(e) => return (ids, Some(e)),
            }
        }
        (ids, None)
    }
}

/// `/^\d{4}-\d{2}-\d{2}$/`.
fn is_day(s: &str) -> bool {
    s.len() == 10
        && s.bytes().enumerate().all(|(i, b)| match i {
            4 | 7 => b == b'-',
            _ => b.is_ascii_digit(),
        })
}

/// Handles an [`Event`]: reads what's typed in the screens' context and starts the add on the
/// engine.
pub fn update(
    adds: &Adds,
    screens: &Screens,
    host: &mut sync::Host,
    event: Event,
    fx: &mut Effects<'_>,
) {
    let (input, planned, draft, id) = match event {
        Event::Add {
            mut input,
            from,
            notebooks,
            filter,
            draft,
        } => {
            input.picked |= draft.as_ref().is_some_and(|d| picked_when(&d.picks));
            let cx = screens.cx_at(input.now);
            // Without a title, but not empty: "Unnamed task", its words not read (`submit`).
            let unnamed = draft
                .as_ref()
                .filter(|d| input.text.trim().is_empty() && d.filled())
                .map(|d| one_line(&d.unnamed))
                .filter(|t| !t.is_empty());
            if unnamed.is_some() {
                "-".clone_into(&mut input.text);
            }
            // (6zRmgfRH) The view type picked on any of the user's devices over this one's.
            let notebooks = crate::screens::list::notebooks_of(screens.view(), &notebooks);
            let mut planned = plan(
                screens.view(),
                &cx,
                &input,
                &from,
                &notebooks,
                filter.as_ref(),
            );
            if let (Some(title), Ok(p)) = (unnamed, &mut planned) {
                p.values.insert("title".into(), json!(title));
            }
            (input, planned, draft.map(|d| *d), None)
        }
        Event::Shared {
            now,
            title,
            text,
            url,
            files,
            id,
        } => {
            let made = if files.is_empty() {
                shared::shared_task(&title, &text, &url)
            } else {
                shared::shared_files_task(&title, &text, &files)
            };
            // A plain Inbox task's values (a title without marks, from no screen), with what was
            // shared for its title as it is (no dates or tags read from a page's title).
            let input = QuickAddInput {
                text: "-".to_owned(),
                ignored: Vec::new(),
                now,
                note: false,
                picked: false,
            };
            let cx = screens.cx_at(now);
            let planned = if made.title.trim().is_empty() {
                Err(NotAdded::NoTitle)
            } else {
                plan(screens.view(), &cx, &input, &AddedFrom::Other, &[], None).map(|mut p| {
                    p.values.insert("title".into(), json!(made.title));
                    p
                })
            };
            let draft = Draft {
                body: made.body,
                ..Draft::default()
            };
            (input, planned, Some(draft), id)
        }
        Event::Quick {
            now,
            typed,
            id,
            title,
            body,
            link,
            list,
            or_start,
        } => {
            let mut input = QuickAddInput {
                text: title,
                ignored: Vec::new(),
                now: typed.unwrap_or(now),
                note: false,
                picked: false,
            };
            let cx = screens.cx_at(input.now);
            let mut body = body.trim().to_owned();
            let quick = |input: &QuickAddInput| {
                let (list, day) = (list.as_deref(), or_start.as_deref());
                plan_quick(screens.view(), &cx, input, list, day)
            };
            let planned = match quick(&input) {
                // Marks or a date only ("#home"): nobody is there to ask, so they are the title.
                Err(NotAdded::NoTitle) if !input.text.trim().is_empty() => {
                    let plain = QuickAddInput {
                        text: "-".to_owned(),
                        ..input.clone()
                    };
                    quick(&plain).map(|mut p| {
                        p.values
                            .insert("title".into(), json!(one_line(&input.text)));
                        p
                    })
                }
                planned => planned,
            }
            .map(|mut p| {
                let title = p.values.get("title").and_then(Value::as_str);
                let made = shared::with_link(title.unwrap_or_default(), &link, &body);
                p.values.insert("title".into(), json!(made.title));
                body = made.body;
                p
            });
            // Read as it was typed, written now: the engine's clock never goes back.
            input.now = now;
            let draft = Draft {
                body,
                ..Draft::default()
            };
            (input, planned, Some(draft), Some(id))
        }
        Event::Subtask {
            now,
            parent,
            text,
            as_written,
        } => {
            let line = Line {
                text: &text,
                as_written,
            };
            return subtask(adds, screens, host, now, parent, line, fx);
        }
        Event::LinkTitles {
            now,
            id,
            titles,
            lines,
            line,
        } => {
            let (only_line, which) = match line {
                Some(l) => (
                    true,
                    Titled::One {
                        id: l.id,
                        text: l.text,
                    },
                ),
                None => (false, Titled::Saying(lines)),
            };
            return link_titles(host, now, id, titles, which, only_line, fx);
        }
    };
    let cx = screens.cx_at(input.now).into_owned();
    let view = screens.view();
    let mut plan = match planned {
        Ok(p) => p,
        Err(e) => {
            fx.tell(Effect::Sync(SyncOp::Done {
                call: Call::Add { id: None },
                error: Some(e.to_string()),
            }));
            return;
        }
    };
    let lines = with_draft(&mut plan, draft);
    #[expect(clippy::cast_precision_loss, reason = "ms of a date, far below 2^53")]
    let now = input.now as f64;
    let known = iso_string(now - COLD_DAYS * DAY_MS)
        .ok()
        .and_then(|cutoff| shown_list(view, &plan.list_id).map(|l| list_end(view, l, &cutoff)));
    let ends = Rc::clone(&adds.ends);
    // In the queue: after the add before this one, before the next.
    let turn = adds.turns.turn();
    host.run_task(input.now, fx, move |engine| async move {
        turn.wait().await;
        let done = match engine {
            Some(engine) => match written(&engine, id.as_deref()).await {
                Ok(Some(id)) => Ok(id),
                Ok(None) => add(engine, plan, lines, known, (cx, now), ends, id).await,
                Err(e) => Err(e),
            },
            None => Err("the engine isn't open".to_owned()),
        };
        match done {
            Ok(id) => vec![
                Effect::Sync(SyncOp::Done {
                    call: Call::Add { id: Some(id) },
                    error: None,
                }),
                Effect::Sync(SyncOp::PushSoon),
            ],
            Err(error) => vec![Effect::Sync(SyncOp::Done {
                call: Call::Add { id: None },
                error: Some(error),
            })],
        }
    });
}

/// A new subtask's line: typed ([`Event::Subtask`]'s `text`), or its title word for word.
#[derive(Clone, Copy)]
struct Line<'a> {
    text: &'a str,
    as_written: bool,
}

/// What `TaskActions.addSubtask` reads from a line: the new subtask's values in its key order,
/// without what its parent gives it ([`add_subtask`]; `order` keeps its place). What's typed is
/// read silently in `cx`'s zone and language. None when it's blank.
fn subtask_values(cx: &Cx, now: i64, line: Line<'_>) -> Option<Obj> {
    let zone = quickadd::Zone::new(cx.tz.clone());
    // `silentReading()`: what's often not a date stays text, as nothing shows what was read.
    let reading = Reading {
        language: Some(cx.language.language.clone()),
        day_first: Some(cx.language.day_first),
        silent: Some(true),
        all_date: None,
    };
    #[expect(clippy::cast_precision_loss, reason = "ms of a date, far below 2^53")]
    let mut q = parse_quick_add(
        if line.as_written { "" } else { line.text },
        now as f64,
        &zone,
        &reading,
        &[],
        &[],
    );
    if line.as_written {
        line.text.trim().clone_into(&mut q.text);
    }
    if q.text.is_empty() {
        return None;
    }
    let mut values = Obj::new();
    values.insert("title".into(), json!(q.text));
    values.insert("order".into(), Value::Null);
    values.insert("start".into(), due(q.when));
    values.insert(
        "repeat".into(),
        q.repeat
            .as_ref()
            .and_then(|r| serde_json::to_value(r).ok())
            .unwrap_or(Value::Null),
    );
    values.insert("deadline".into(), due(q.deadline));
    if q.evening {
        values.insert("evening".into(), json!(true));
    }
    values.insert("tags".into(), json!(q.tags));
    values.insert("priority".into(), json!(q.priority));
    Some(values)
}

/// The engine task of [`Event::Subtask`]: the parent as it's stored now, `createItem` in its list
/// and section, after its open subtasks, with the automatic reminder. The screens' view may be
/// behind: another device's move to another list closes the card, and what was still being typed
/// goes to where the task went (8nq2R9Xq). None when the parent is gone, in the trash or a note.
async fn add_subtask(
    engine: &Engine,
    parent: &str,
    mut values: Obj,
) -> Result<Option<String>, String> {
    let fields = |r: &LocalRecord| {
        let p = r.payload.as_ref()?;
        let item = p.get("type").and_then(Value::as_str) == Some("item");
        let fields = p
            .get("fields")
            .and_then(Value::as_object)
            .filter(|_| item)?;
        (!truthy(fields.get("deletedAt"))).then(|| fields.clone())
    };
    let id = id_here(engine, parent).await.map_err(|e| e.to_string())?;
    let stored = engine.storage.get(&id).await.map_err(|e| e.to_string())?;
    let Some((list_id, task)) = stored
        .and_then(|r| Some((r.space_id.clone(), fields(&r)?)))
        .filter(|(_, f)| f.get("kind").and_then(Value::as_str) != Some("note"))
    else {
        return Ok(None);
    };
    // `descendantsDirect(parent.id).filter((k) => !k.completedAt)`, their orders sorted, the last.
    // (An add before this one is among them: they're written in turn.)
    let last = engine
        .storage
        .children_of(std::slice::from_ref(&id))
        .await
        .map_err(|e| e.to_string())?
        .iter()
        .filter_map(fields)
        .filter(|k| !truthy(k.get("completedAt")))
        .filter_map(|k| k.get("order").and_then(Value::as_str).map(str::to_owned))
        .max_by(|a, b| cmp_utf16(a, b));
    let order = order_between(last.as_deref(), None).map_err(|e| e.to_string())?;
    values.insert("order".into(), json!(order));
    let section = task.get("section").cloned().unwrap_or(Value::Null);
    values.insert("section".into(), section);
    values.insert("parent".into(), json!(id));
    let reminder = default_reminder(engine).await.map_err(|e| e.to_string())?;
    let values = with_reminder(values, &reminder);
    create_item(engine, &list_id, &values, None)
        .await
        .map(Some)
        .map_err(|e| e.to_string())
}

/// Handles [`Event::Subtask`]: reads what's typed, and starts the add on the engine, in the adds'
/// queue.
fn subtask(
    adds: &Adds,
    screens: &Screens,
    host: &mut sync::Host,
    now: i64,
    parent: String,
    line: Line<'_>,
    fx: &mut Effects<'_>,
) {
    let done = |ids: Vec<String>, error: Option<String>| {
        Effect::Sync(SyncOp::Done {
            call: Call::Batch {
                ids,
                undo: None,
                undid: None,
            },
            error,
        })
    };
    let cx = screens.cx_at(now).into_owned();
    let Some(values) = subtask_values(&cx, now, line) else {
        fx.tell(done(Vec::new(), None));
        return;
    };
    let turn = adds.turns.turn();
    host.run_task(now, fx, move |engine| async move {
        turn.wait().await;
        let added = match engine {
            Some(engine) => add_subtask(&engine, &parent, values).await,
            None => Err("the engine isn't open".to_owned()),
        };
        match added {
            Ok(Some(id)) => vec![done(vec![id], None), Effect::Sync(SyncOp::PushSoon)],
            Ok(None) => vec![done(Vec::new(), None)],
            Err(error) => vec![done(Vec::new(), Some(error))],
        }
    });
}

/// [`Event::LinkTitles`]: the task's title, notes (not with `only_line`) and the lines `which` names
/// with the titles in, written when they changed (`updateItem`).
fn link_titles(
    host: &mut sync::Host,
    now: i64,
    id: String,
    titles: BTreeMap<String, String>,
    which: Titled,
    only_line: bool,
    fx: &mut Effects<'_>,
) {
    host.run_task(now, fx, move |engine| async move {
        let done = match engine {
            Some(engine) => {
                async {
                    #[expect(clippy::cast_precision_loss, reason = "ms, < 2^53")]
                    let at = now as f64;
                    let lined = !matches!(&which, Titled::Saying(l) if l.is_empty())
                        && ensydo_kernel::repo::checklist::title_links(
                            engine.as_ref(),
                            &id,
                            &which,
                            &titles,
                            at,
                        )
                        .await
                        .map_err(|e| e.to_string())?;
                    let ids = |wrote: bool| if wrote { vec![id.clone()] } else { Vec::new() };
                    if only_line {
                        return Ok(ids(lined));
                    }
                    let titled = |fields: &Obj| {
                        let mut changes = Obj::new();
                        if truthy(fields.get("deletedAt")) {
                            return changes;
                        }
                        for key in ["title", "body"] {
                            let was = fields.get(key).and_then(Value::as_str).unwrap_or("");
                            let next = with_link_titles(was, &titles);
                            if next != was {
                                changes.insert(key.to_owned(), Value::from(next));
                            }
                        }
                        changes
                    };
                    // Nothing to title: nothing written.
                    let record = engine.storage.get(&id).await.map_err(|e| e.to_string())?;
                    let due = record
                        .and_then(|r| r.payload)
                        .filter(|p| p.get("type").and_then(Value::as_str) == Some("item"))
                        .and_then(|p| p.get("fields").and_then(Value::as_object).map(titled))
                        .is_some_and(|changes| !changes.is_empty());
                    if !due {
                        return Ok(ids(lined));
                    }
                    // Made again from the text as the write finds it: what was typed since stays.
                    let mut changed = false;
                    let mut body = None;
                    update_fields_with(engine.as_ref(), "item", &id, |fields| {
                        let changes = titled(fields);
                        changed = !changes.is_empty();
                        let text =
                            |f: &Obj| f.get("body").and_then(Value::as_str).map(str::to_owned);
                        body = text(fields).zip(text(&changes));
                        changes
                    })
                    .await
                    .map_err(|e| e.to_string())?;
                    if !changed {
                        return Ok(ids(lined));
                    }
                    if let Some((old, new)) = body {
                        engine.rewrote(&id, "body", old, new);
                    }
                    Ok::<_, String>(ids(true))
                }
                .await
            }
            None => Err("the engine isn't open".to_owned()),
        };
        let (ids, error) = match done {
            Ok(ids) => (ids, None),
            Err(e) => (Vec::new(), Some(e)),
        };
        let pushes = !ids.is_empty();
        let mut out = vec![Effect::Sync(SyncOp::Done {
            call: Call::Batch {
                ids,
                undo: None,
                undid: None,
            },
            error,
        })];
        if pushes {
            out.push(Effect::Sync(SyncOp::PushSoon));
        }
        out
    });
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_note_prefix_comes_off_with_its_spaces() {
        assert_eq!(without_note_prefix("Note:  read this "), "read this");
        assert_eq!(without_note_prefix("read this"), "read this");
    }

    #[test]
    fn integral_floats_are_written_as_integers() {
        assert_eq!(js_number(&json!(0.0)).to_string(), "0");
        assert_eq!(js_number(&json!(-15)).to_string(), "-15");
        assert_eq!(js_number(&json!(1.5)).to_string(), "1.5");
    }

    #[test]
    fn the_next_add_goes_after_the_last_one_here() {
        let ends = RefCell::new(BTreeMap::new());
        let first = pick_order(&ends, "l", None, None).unwrap_or_default();
        let second = pick_order(&ends, "l", None, None).unwrap_or_default();
        assert_eq!(first, "a0");
        assert_eq!(second, "a1");
    }
}
