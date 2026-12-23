//! The command palette's commands (6mdGTUh4): the web's `workspace/commands.svelte.ts`
//! `taskCommands` (what can be done to the open task) and `appCommands` (going somewhere, the
//! app), in its order. Facts only: the shell words each one (its label and icon by [`Command`]'s
//! kind, the more words it is found by by [`Command::words`]' message names) and finds them with
//! the page filter's loose match (`fuzzy_matches`).
//!
//! A task command carries what the shell sends for it: the batch's event on that task
//! (`complete`/`reopen`, `wontDo`, `date` with [`Command::Date::start`], `duplicate`, `priority`,
//! `move`), the card's writes, so the palette and the card do the same.

use ensydo_kernel::habits::weekday_of;
use ensydo_kernel::js::truthy;
use ensydo_kernel::view::ViewData;
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};

use super::Cx;
use super::row::list_name;

/// The smart views kept out of the navigation, Go to and the palette for now (the web's
/// `nav.svelte.ts` `HIDDEN_VIEWS`): it's not settled what to do with Anytime and Someday
/// (K1QQfQmn). Their pages and links stay.
pub const HIDDEN_VIEWS: [&str; 2] = ["anytime", "someday"];

/// The places Go to goes to after the Inbox, in the web's order, those of [`HIDDEN_VIEWS`]
/// left out: the smart views, then the tools.
const PLACES: [&str; 10] = [
    "today",
    "upcoming",
    "anytime",
    "someday",
    "habits",
    "calendar",
    "updates",
    "reminders",
    "activity",
    "completed",
];

/// A day the Date commands put the task on.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum Day {
    /// Today (`day_today`).
    Today,
    /// Tomorrow (`day_tomorrow`).
    Tomorrow,
    /// The next Monday after today (`next_week`; on a Monday, a week later).
    NextWeek,
    /// No date (`no_date`).
    None,
}

/// One command, in the palette's order.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(
    tag = "kind",
    rename_all = "camelCase",
    rename_all_fields = "camelCase"
)]
pub enum Command {
    /// The open task done, or not done again when it is (`mark_done`, `mark_not_done`): the
    /// batch's `complete` or `reopen`.
    Complete {
        /// It's done now: this one reopens it.
        done: bool,
        /// More words it's found by, as message names.
        words: Vec<String>,
    },
    /// Won't do (`wontdo_action`): the batch's `wontDo` of this occurrence. Not for one given up
    /// already.
    WontDo {
        /// More words.
        words: Vec<String>,
    },
    /// Date (`cmd_date`: the day's name): the batch's `date` with `start`.
    Date {
        /// Which day.
        day: Day,
        /// The batch's `start`: `{ "days": n }` from today, keeping the task's own time, or
        /// `null` for No date (only for a task with a start).
        start: Value,
    },
    /// Duplicate (`duplicate`): the batch's `duplicate`.
    Duplicate {
        /// More words.
        words: Vec<String>,
    },
    /// Priority (`priority`: the level's name), none to high: the batch's `priority`.
    Priority {
        /// 0 (none) to 3 (high).
        level: u8,
    },
    /// Move to a list (`move_to` and its name; empty: `untitled`): the batch's `move` into it, no
    /// section. Every other list but those made for a routine; found by typing only (not listed
    /// while nothing is typed).
    Move {
        /// The list.
        list_id: String,
        /// Its name as stored.
        name: String,
        /// More words.
        words: Vec<String>,
    },
    /// New task (`new_task`).
    NewTask,
    /// Go to a place (`cmd_go_to` and the place's name): the Inbox (`inbox`, with its list's id),
    /// a smart view or a tool by the web's name for it (`today`, `habits`, `reminders`, …). A
    /// place the shell has no page for it leaves out.
    Go {
        /// The place.
        place: String,
        /// The Inbox's list.
        #[serde(default, skip_serializing_if = "Option::is_none")]
        list_id: Option<String>,
    },
    /// Open Settings (`shortcut_settings`).
    Settings,
}

impl Command {
    /// Whether it's one of the open task's (the palette's `task` group).
    #[must_use]
    pub const fn is_task(&self) -> bool {
        !matches!(self, Self::NewTask | Self::Go { .. } | Self::Settings)
    }
}

/// The palette's commands.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Commands {
    /// The open task's (none without one, or for a note: it has no date), then the app's.
    pub commands: Vec<Command>,
}

/// Message names, as the shell's words.
fn words(names: &[&str]) -> Vec<String> {
    names.iter().map(|n| (*n).to_owned()).collect()
}

/// The commands with task `task` open (none: no task), as `view` has it, on `cx`'s day.
#[must_use]
pub fn build(view: &ViewData, cx: &Cx, task: Option<&str>) -> Commands {
    let mut commands = task.map(|id| of_task(view, cx, id)).unwrap_or_default();
    commands.push(Command::NewTask);
    if let Some(inbox) = &view.inbox {
        commands.push(Command::Go {
            place: "inbox".into(),
            list_id: Some(inbox.clone()),
        });
    }
    commands.extend(
        PLACES
            .iter()
            .filter(|p| !HIDDEN_VIEWS.contains(p))
            .map(|p| Command::Go {
                place: (*p).to_owned(),
                list_id: None,
            }),
    );
    commands.push(Command::Settings);
    Commands { commands }
}

/// Days from `today` to the next Monday after it (`nextMonday`): 7 on a Monday.
fn to_monday(today: &str) -> i64 {
    let day = weekday_of(today).unwrap_or(1);
    match (1 - day).rem_euclid(7) {
        0 => 7,
        n => n,
    }
}

/// Task `id`'s commands (`taskCommands`): none for a note, or one not there or in the trash.
fn of_task(view: &ViewData, cx: &Cx, id: &str) -> Vec<Command> {
    let Some(t) = view.tasks.get(id) else {
        return Vec::new();
    };
    let kind = t.get("kind").and_then(Value::as_str).unwrap_or("task");
    if kind != "task" || truthy(t.get("deletedAt")) {
        return Vec::new();
    }
    let date = |day: Day, days: i64| Command::Date {
        day,
        start: json!({ "days": days }),
    };
    let mut list = vec![Command::Complete {
        done: truthy(t.get("completedAt")),
        words: words(&["cmd_complete"]),
    }];
    if !truthy(t.get("cancelled")) {
        list.push(Command::WontDo {
            words: words(&["cmd_wontdo"]),
        });
    }
    list.push(date(Day::Today, 0));
    list.push(date(Day::Tomorrow, 1));
    list.push(date(Day::NextWeek, to_monday(&cx.today)));
    if truthy(t.get("start")) {
        list.push(Command::Date {
            day: Day::None,
            start: Value::Null,
        });
    }
    list.push(Command::Duplicate {
        words: words(&["cmd_copy"]),
    });
    list.extend((0..=3).map(|level| Command::Priority { level }));
    let own = t.get("listId").and_then(Value::as_str);
    for l in &view.lists {
        let routine = view
            .all_lists
            .get(l)
            .is_some_and(|l| truthy(l.fields.get("forRoutine")));
        if Some(l.as_str()) != own && !routine {
            list.push(Command::Move {
                list_id: l.clone(),
                name: list_name(view, l),
                words: words(&["cmd_move"]),
            });
        }
    }
    list
}

/// Whether task `t` (as it was or is now) changes the commands of the open task `task`: only
/// that one does (a list's change works every screen out again).
#[must_use]
pub fn concerns(task: Option<&str>, t: &ensydo_kernel::tasks::Obj) -> bool {
    task.is_some_and(|id| t.get("id").and_then(Value::as_str) == Some(id))
}
