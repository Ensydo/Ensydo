//! Bulk actions on the tasks selected (wACw0oRv): the bulk bar's Done, Delete, Date and Move, as
//! the web's `workspace/batch.svelte.ts` `BatchActions.actions` runs them (`ondone` through
//! `TaskActions.completeAll`, `ondelete`, `ondue` with a start, `onmove`), through the kernel's
//! `complete_item`, `trash_tree`, `update_items` and `move_tree`. The shell sends the ids of the selection's
//! screen ([`crate::screens::selection`]); the screens follow the writes as they follow any.
//!
//! Each runs as a task on the engine and ends in one [`SyncOp::Done`] for [`Call::Batch`] with the
//! records it wrote (the screens read those again), then a push soon when it wrote any.
//!
//! Undo (YAFjltcK), as the web's toasts do it (`feedback.svelte.ts`, `actions.svelte.ts`): an
//! action that wrote ends with an [`Undoable`], the toast the shell shows and the number its Undo
//! sends back ([`Event::Undo`]). The core keeps the action's inverse, not a copy of the tasks: a
//! Done the tasks it completed (`completedAt` cleared, or the kernel's `undo_complete` for a
//! repeating one, with the fields that puts back), a Delete the ids it trashed (`deletedAt`
//! cleared), a Date, Pin, Priority, Turn into or Move within the list the fields as they were (the web's
//! `back` and `sectionsBack`), a Move to another list where each copy came from (`moveTree` back, the sections,
//! the notes and the assignees put back).

use std::cell::{Cell, RefCell};
use std::collections::{BTreeMap, BTreeSet};
use std::rc::Rc;

use ensydo_kernel::dates::add_days;
use ensydo_kernel::evening::evening_cleared;
use ensydo_kernel::js::truthy;
use ensydo_kernel::keys::record_ids;
use ensydo_kernel::merge::Obj;
use ensydo_kernel::order::order_between;
use ensydo_kernel::repo::comments::comments_of;
use ensydo_kernel::repo::complete::{complete_item, skip_changes, skip_item, undo_complete};
use ensydo_kernel::repo::gone::{id_here, ids_here};
use ensydo_kernel::repo::habits::{create_habit, update_habit};
use ensydo_kernel::repo::items::{
    Moved, RandomIds, Restored, descendant_ids, duplicate_item, item_changes, move_tree,
    restore_item, trash_tree, update_items_checked, with_subtasks_along,
};
use ensydo_kernel::repo::settings::{
    default_reminder, settings_fields, settings_record_id, update_settings_with,
    with_default_reminder,
};
use ensydo_kernel::repo::trash::take_back_copy;
use ensydo_kernel::repo::{iso_string, parse_date};
use ensydo_kernel::sync::engine::EngineError;
use ensydo_kernel::sync::shell::Shell as _;
use ensydo_kernel::sync::storage::StorageAdapter as _;
use ensydo_kernel::tags::{MAX_TAGS, clean_tag_name, rename_colors, rename_tags, tag_key};
use ensydo_kernel::tasks::{is_apart, overdue_task, reorder, when_obj, with_tag};
use ensydo_kernel::view::ViewData;
use serde::{Deserialize, Serialize};
use serde_json::Value;

use crate::boundary::{Effect, SyncOp};
use crate::feature::Effects;
use crate::features::sync::host::Bridge;
use crate::features::sync::{self, Call, Engine, new_task, readable};
use crate::features::{sharing, when};
use crate::screens::arrange::{
    Dir, GroupKey, Grouping, Sorting, group_key, plain_title, same_group,
};
use crate::screens::board::ColumnKey;
use crate::screens::list::sections_of;
use crate::screens::offers::{often_for, routine_like};
use crate::screens::quick_edit::quick_date;
use crate::screens::row::{DateFact, date_fact, fact_on, list_name};
use crate::screens::smart_board::SmartOf;
use crate::screens::today as today_screen;
use crate::screens::when_text::{TypedWhen, read_when};
use crate::screens::zone::Tz;
use crate::screens::{Screen, Screens};

/// How many Undos the core keeps: the shell offers the newest while its toast is up, so older
/// ones are dropped. Each holds its action's inverse, never a copy of the tasks.
const KEPT: usize = 20;

/// What the shell asks of this feature: one action on the tasks `ids` (the selection's).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(
    tag = "event",
    rename_all = "camelCase",
    rename_all_fields = "camelCase"
)]
pub enum Event {
    /// Done: completes the open ones (a repeating one moves on to its next occurrence and
    /// leaves a completed copy, as a single tick does). Done and trashed ones stay as they are.
    Complete {
        /// The time (ms).
        now: i64,
        /// The tasks.
        ids: Vec<String>,
    },
    /// Not done: reopens the done ones (`toggle(task, false)`); one closed as won't do is no
    /// longer (the kernel's `editedBy`). Open and trashed ones stay as they are.
    Reopen {
        /// The time (ms).
        now: i64,
        /// The tasks.
        ids: Vec<String>,
    },
    /// Won't do: closes them as given up, not done (the web's `wontDo`). A done one only turns
    /// won't do; an open repeating one gives up this occurrence and moves on (a won't-do copy
    /// stays behind), or with `series` closes the whole series, its rule kept. Notes, trashed
    /// ones and ones already won't do stay as they are.
    WontDo {
        /// The time (ms).
        now: i64,
        /// The tasks.
        ids: Vec<String>,
        /// A repeating one: true = the whole series, else this occurrence.
        #[serde(default)]
        series: bool,
    },
    /// Skip this one (the open task's ⋯, the web's `skip`): each open repeating task moves on to
    /// its next occurrence with no completed copy (the kernel's `skipItem`). One with no next
    /// occurrence, a done one or a note stays as it is. Toast `toast_skipped_next` with its Undo.
    Skip {
        /// The time (ms).
        now: i64,
        /// The tasks.
        ids: Vec<String>,
    },
    /// Delete: moves them to the trash, each with its subtasks.
    Trash {
        /// The time (ms).
        now: i64,
        /// The tasks.
        ids: Vec<String>,
    },
    /// Restore: takes the trashed ones out of the trash (the Trash's restore), each alone and
    /// where it was. One whose list is deleted goes to the user's Inbox instead, its subtasks
    /// along (`restore_item`, Y4PC6e3H), and the end says so. Others stay as they are.
    Restore {
        /// The time (ms).
        now: i64,
        /// The tasks.
        ids: Vec<String>,
    },
    /// Date: sets their start (`None` clears it). A date without a time keeps each task's own
    /// time; a snooze ends, an evening on another day ends, and a task that gets a time gets the
    /// automatic reminder (`ondue`'s `withDefaultReminder` and `eveningCleared`).
    Date {
        /// The time (ms).
        now: i64,
        /// The tasks.
        ids: Vec<String>,
        /// The new start, `{ "date": "2026-12-16", "time": null }`, or `None`. `{ "days": n }`
        /// is today plus `n`, with no new time (each keeps its own): a row's swipe to Today or
        /// Tomorrow (TaskRow.svelte `swiped`), so the shell works out no date.
        start: Option<Value>,
    },
    /// Move: puts them into section `section` of list `list_id` (`None`: no section), each with
    /// its subtasks; a subtask whose parent is picked too goes along with it. Within its list
    /// only the section changes (the subtasks with it follow, `withSubtasksAlong`); to another
    /// list it's copied with new ids (`moveTree`), the copy at the top, into a notebook a note.
    /// Those already there stay as they are.
    Move {
        /// The time (ms).
        now: i64,
        /// The tasks.
        ids: Vec<String>,
        /// The list they go to.
        list_id: String,
        /// The section there; none: no section.
        #[serde(default)]
        section: Option<String>,
        /// The shell shows that list as a notebook (`notebooks.ts` `isNotebook`, a look kept on
        /// the device): a task moved there becomes a note (`intoNotebook`).
        #[serde(default)]
        notebook: bool,
        /// The user ids of that list's members: an assignee who isn't one is dropped
        /// (`moveItem`'s `members`). None: the core takes that list's itself, as the web's
        /// `moveTree` does.
        #[serde(default)]
        members: Option<Vec<String>>,
    },
    /// Drop: task `id`, dragged on its list's page, let go at `place` among the top-level
    /// tasks of part `part` there (a [`ListPart`](crate::screens::list::ListPart) key of the
    /// list's screen as shown: `none` or `sec:<id>`), the web's drag `#dropped`. The place names
    /// a task, not a count, so a shell that has only a window of the page read can say it. In
    /// manual order it takes an order key between its new neighbours (every task there a new one
    /// when those tie, `reorder`), among the part's shown top-level rows (completed ones shown
    /// among them too); sorted by date or priority, a new place within its own part takes the
    /// neighbour's date (never a past one) or priority, the one above it, else below (the web's
    /// `adoptChanges`), with a toast saying so and its Undo. Into another section only the
    /// section changes, and it goes with its subtasks; out of Pinned it's unpinned; a completed
    /// one opens again. Into Pinned (part `pinned`, while it shows) or within it, a task is
    /// pinned between the ones beside it there (`pinnedBetween`; Pinned is in the order they were
    /// pinned). Completed and the parts of other groupings take no drop. No other toast, as on
    /// the web. A subtask shown under its parent, let go among the tasks of the part it shows in
    /// or of Pinned, becomes a task of its own there (toast `toast_unnested`, Undo); in another
    /// section it stays a subtask, shown there (toast `moved`, Undo; the web's
    /// `#droppedApart`). Dragged with others selected (`with`, the web's `#droppedMany`): each
    /// open one that's a row of its own goes there too, in the order they were shown in.
    Drop {
        /// The time (ms).
        now: i64,
        /// The task.
        id: String,
        /// Its list.
        list_id: String,
        /// The part it was let go in.
        part: String,
        /// Its place among that part's top-level tasks: on a board (its board screen shown),
        /// among the column's cards, pinned ones too.
        place: Place,
        /// The other selected tasks dragged along with it.
        #[serde(default, skip_serializing_if = "Vec::is_empty")]
        with: Vec<String>,
    },
    /// Drop on a day: task `id`, dragged onto Today (or Tomorrow) in Browse or onto a group of
    /// Upcoming, goes to that day keeping its time (`dayChanges`, the web's `#quickDropped` and
    /// `groupChanges`). A task that gets a time gets the automatic reminder, as a Date's. Toast
    /// `drop_day` (`drop_no_date`) with its Undo; one on that day already, or a note, stays as
    /// it is.
    DropDay {
        /// The time (ms).
        now: i64,
        /// The task.
        id: String,
        /// The day it was let go on.
        day: DropDay,
    },
    /// Drop on Today: task `id`, dragged on Today, let go on This Evening or a list's group
    /// (the web's `groupChanges` with Today's grouping by list). This Evening: it's this
    /// evening's, on today when it's on another day (`dayChanges`, keeping its time). A list's
    /// group: out of This Evening it's no longer the evening's, out of Overdue it's today's; of
    /// another list it's moved there as a Move is (the web's `toList`, and nothing else). The
    /// part it came from is the one Today shows it in (Pinned, Overdue, This Evening, its
    /// list's). Toast `drop_evening`, `drop_not_evening`, `drop_day` with its Undo; one where
    /// it is already, or a note on This Evening, stays as it is.
    DropToday {
        /// The time (ms).
        now: i64,
        /// The task.
        id: String,
        /// Where it was let go.
        to: TodayDrop,
    },
    /// Drop in a column: task `id`, dragged on a smart view's board (Today, Upcoming, a tag's, a
    /// saved filter's, …; [`crate::screens::smart_board`]), let go in column `to` out of column
    /// `from` (the board's [`ColumnKey`]s), the web's `groupChanges` (`#groupDropped`). This
    /// Evening: it's this evening's, on today when it's on another day. Out of This Evening it's
    /// no longer the evening's; out of Overdue, other than onto a day, it's today's. A day's
    /// column puts it on that day keeping its time, Later a week from today (unless it's later
    /// already), No date takes its dates off (a note takes no date); a priority's sets it; a
    /// tag's swaps its first tag for that one, No tag takes its first off; another list's moves
    /// it there as a Move is (the web's `toList`, and nothing else). Pinned and Overdue take no
    /// drop, nor does its own column. Toast `droppedColumn` with its Undo; nothing when nothing
    /// changes. Let go at `place` among the cards of board `of` as shown (the web's
    /// `#groupPlan`): a new place in its own column, sorted by date or priority, takes the
    /// neighbour's value (above, else below; never a past date) while that keeps it in its
    /// column (`adoptChanges`, toast `droppedDay` or `droppedPriority`); sorted by hand, a new
    /// place in any column takes an order key between its neighbours of its own list (others
    /// can't be ordered against), without a toast. Dragged with others selected (`with`, the
    /// web's `#groupDroppedMany`): each open one gets the column's field (no place; another
    /// list's column moves them all there, as a Move), one Undo for all, the first one's toast.
    DropColumn {
        /// The time (ms).
        now: i64,
        /// The task.
        id: String,
        /// The column it came out of.
        from: ColumnKey,
        /// The column it was let go in.
        to: ColumnKey,
        /// Its place among that column's cards; none: the sorting puts it.
        #[serde(default)]
        place: Option<Place>,
        /// The board it was dragged on (its place is among that one's cards); none: the first
        /// shown whose column `from` holds it.
        #[serde(default)]
        of: Option<SmartOf>,
        /// The other selected tasks dragged along with it.
        #[serde(default, skip_serializing_if = "Vec::is_empty")]
        with: Vec<String>,
    },
    /// Quick edit (aflUdm3v): task `id`, dragged, let go on Quick edit's option `to` (the
    /// web's `#quickDropped`, [`crate::screens::quick_edit`]): `today`, `tomorrow`, `week` (next
    /// Monday) or `nodate` as a [`Event::DropDay`] there; `p0`…`p3` sets its priority (toast
    /// `drop_priority` with its Undo); `s:` or `s:<id>` moves it into that section of its list,
    /// `l:<id>` to that list, as a [`Event::Move`]; `done` completes it, as a [`Event::Complete`].
    /// One that has it already stays as it is. Dragged with others selected (`picked` holds it
    /// too), it's made to all of them as the bulk bar makes it (`#withOthers`): a day as a
    /// [`Event::Date`] (each keeps its time), a priority as an [`Event::Priority`], a section of
    /// the dragged one's list or a list as an [`Event::Move`], Complete as an [`Event::Complete`].
    Quick {
        /// The time (ms).
        now: i64,
        /// The task.
        id: String,
        /// The option let go on.
        to: String,
        /// The tasks selected for a bulk action, when there are.
        #[serde(default)]
        picked: Vec<String>,
    },
    /// Pin: pins them at `now`, or unpins them all when every one is pinned already (`onpin`).
    Pin {
        /// The time (ms).
        now: i64,
        /// The tasks.
        ids: Vec<String>,
    },
    /// Priority: sets their priority, 0 (none) to 3 (high) (`onpriority`).
    Priority {
        /// The time (ms).
        now: i64,
        /// The tasks.
        ids: Vec<String>,
        /// The priority.
        priority: u8,
    },
    /// Duplicate: copies each with its subtasks right below it (`duplicate`, `duplicateAll`);
    /// the copies are open, without comments, and their files come along when they can be copied.
    Duplicate {
        /// The time (ms).
        now: i64,
        /// The tasks.
        ids: Vec<String>,
    },
    /// Turn into: open tasks into notes, or notes into tasks (`onkind`); done ones and notes in a
    /// notebook (they stay notes, 1Gbh2nbZ) stay as they are.
    Kind {
        /// The time (ms).
        now: i64,
        /// The tasks.
        ids: Vec<String>,
        /// What they turn into.
        kind: ItemKind,
        /// The lists the shell shows as notebooks (`notebooks.ts`, a look kept on the device).
        #[serde(default)]
        notebooks: Vec<String>,
    },
    /// When: one tap in the When picker, made to each of them as the task card's picker makes it
    /// to one (`when::changes`: a day keeps each one's own time; typed text sets what it reads as),
    /// in one write (`ondue`).
    When {
        /// The time (ms).
        now: i64,
        /// The tasks.
        ids: Vec<String>,
        /// What was tapped.
        #[serde(flatten)]
        edit: when::Edit,
    },
    /// Make it a task (`unnest`, `unnestAll`): subtasks become top-level tasks of their own.
    /// One shown apart from its parent (in another section) stays where it shows; any other goes
    /// right after its top ancestor shown with it, in that one's section. Unpinned either way;
    /// tasks that aren't subtasks stay as they are.
    Unnest {
        /// The time (ms).
        now: i64,
        /// The subtasks.
        ids: Vec<String>,
    },
    /// Reschedule (Today's Overdue heading, `RescheduleButton.svelte`, the web's `reschedule`):
    /// every task Today shows that is overdue (started on an earlier day, or past its deadline;
    /// not a note) goes to day `to` in one write: a start or a deadline before today takes that
    /// day and keeps its time, a date not overdue stays; a snooze ends, an evening on another
    /// day ends. Toast `toast_rescheduled` with its Undo.
    Reschedule {
        /// The time (ms).
        now: i64,
        /// The day they go to.
        to: RescheduleTo,
    },
    /// Make it a routine (the guide's offer, `toRoutine`): a routine named as task `id`, due as
    /// often as it repeats (every day, or its days), the last of the user's own and starting
    /// today; the task goes to the trash with its subtasks. One that doesn't repeat like that
    /// ([`crate::screens::offers`]) stays as it is. Toast `offer_routine_done`; its Undo takes
    /// both back.
    ToRoutine {
        /// The time (ms).
        now: i64,
        /// The task.
        id: String,
    },
    /// Undo: puts back what the action numbered `undo` ([`Undoable::undo`]) did. One undone
    /// already, or dropped (more than [`KEPT`] since), does nothing.
    Undo {
        /// The time (ms).
        now: i64,
        /// The action's number.
        undo: u64,
    },
    /// Tag: adds `tag` to those without it (and with room for it, `MAX_TAGS`), or removes it from
    /// all of them, in any spelling (`ontag`).
    Tag {
        /// The time (ms).
        now: i64,
        /// The tasks.
        ids: Vec<String>,
        /// The tag, as it's written.
        tag: String,
        /// Adds it; false: removes it.
        add: bool,
    },
    /// Rename a tag (Settings → Tags, `renameTag`): `from` and the tags inside it ("work" →
    /// "job" turns "work/a" into "job/a") on every task, the long completed ones too, and their
    /// colours along; onto a tag that exists, they merge. A name that cleans up to nothing or to
    /// `from` does nothing.
    RenameTag {
        /// The time (ms).
        now: i64,
        /// The tag, as shown.
        from: String,
        /// The new name, as typed (`cleanTagName` makes it a tag).
        to: String,
    },
    /// Remove a tag (`removeTag`): takes it, in any spelling, off every task that has it.
    RemoveTag {
        /// The time (ms).
        now: i64,
        /// The tag.
        tag: String,
    },
    /// Pick a tag's colour (Settings → Tags, `setTagColor`): a palette name, or `None` to go back
    /// to the automatic one. Applies at once; no Undo, as on the web.
    ColorTag {
        /// The time (ms).
        now: i64,
        /// The tag.
        tag: String,
        /// The colour's name; none: automatic.
        color: Option<String>,
    },
    /// Assign: assigns them to the member `assignee`, or unassigns them (`None`) (`onassign`);
    /// the write notes who assigned them (`assignedBy`).
    Assign {
        /// The time (ms).
        now: i64,
        /// The tasks.
        ids: Vec<String>,
        /// The member's user id; none: unassigned.
        assignee: Option<String>,
    },
}

/// What an action that wrote ends with ([`Call::Batch`]): the toast, and the number its Undo
/// sends back.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Undoable {
    /// Sent back as [`Event::Undo`].
    pub undo: u64,
    /// What the toast says.
    pub toast: Toast,
}

/// The day an [`Event::DropDay`] puts a task on (`"today"`, `"tomorrow"`, `{"on": date}`,
/// `"later"`, `"none"`): Browse's Today and Tomorrow, Upcoming's groups (`groupChanges`).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum DropDay {
    /// Today.
    Today,
    /// Tomorrow.
    Tomorrow,
    /// This date, `YYYY-MM-DD`: an Upcoming day.
    On(String),
    /// Upcoming's Later: a week from today, unless it's later than the week already.
    Later,
    /// Upcoming's No date: its dates go.
    None,
}

/// The day an [`Event::Reschedule`] moves the overdue tasks to (`"today"`, `"tomorrow"`,
/// `"nextWeek"`, `{"on": date}`): the menu's Today, Tomorrow, Next week, or a day of its calendar.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum RescheduleTo {
    /// Today.
    Today,
    /// Tomorrow.
    Tomorrow,
    /// Next week: the next Monday after today (`nextMonday`; on a Monday, a week later).
    NextWeek,
    /// This date, `YYYY-MM-DD`.
    On(String),
}

/// Where an [`Event::DropToday`] lets a task go on Today (`"evening"`, `{"list": id}`).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum TodayDrop {
    /// This Evening.
    Evening,
    /// The group of this list.
    List(String),
}

/// Where a [`Event::Drop`] lets a task go among a part's top-level tasks.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum Place {
    /// At the top (`"start"`).
    Start,
    /// At the bottom (`"end"`).
    End,
    /// Right before this top-level task (`{"before": id}`).
    Before(String),
}

/// The section a Move within its list went to, as its toast names it (the web's `sectionName`).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct MovedWithin {
    /// Its name (empty: `untitled`); none: `no_section`.
    pub name: Option<String>,
    /// A subtask that's in another section than its parent now: the toast offers to make it a
    /// task too (`undo_make_task`, [`Event::Unnest`]).
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    pub apart: bool,
}

/// What a toast says; the shell has the words (the web's messages named on each).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(
    tag = "kind",
    rename_all = "camelCase",
    rename_all_fields = "camelCase"
)]
pub enum Toast {
    /// One: "Done" (`toast_done`); a repeating one that moved on: "Done. Next: {next}"
    /// (`toast_done_next`, `next` said as `dueLabel`, none: `toast_soon`). More:
    /// `toast_batch_done`.
    Done {
        /// How many.
        count: usize,
        /// One that moved on to its next occurrence.
        moved_on: bool,
        /// Its next start.
        next: Option<DateFact>,
    },
    /// One: "Won't do" (`toast_wontdo`); a repeating one that moved on: "Won't do. Next: {next}"
    /// (`toast_wontdo_next`, `next` said as `dueLabel`, none: `toast_soon`). More:
    /// `toast_batch_wontdo`.
    WontDo {
        /// How many.
        count: usize,
        /// One that moved on to its next occurrence.
        moved_on: bool,
        /// Its next start.
        next: Option<DateFact>,
    },
    /// Skipped: "Skipped. Next: {next}" (`toast_skipped_next`, `next` said as `dueLabel`, none:
    /// `toast_soon`).
    Skipped {
        /// How many.
        count: usize,
        /// The next start, when one was skipped.
        next: Option<DateFact>,
    },
    /// One: `toast_task_trashed`; more: `toast_batch_trashed`.
    Trashed {
        /// How many picked (subtasks along not counted).
        count: usize,
    },
    /// One: `toast_moved_to`; more: `toast_batch_moved`. Its Show (`undo_show_in`) opens the
    /// list `to` at `task` (the web's `follow`).
    Moved {
        /// How many.
        count: usize,
        /// The list's name; empty: `toast_another_list`.
        list: String,
        /// It's the Inbox (the shell's word for it).
        inbox: bool,
        /// The list's id.
        to: String,
        /// The first of them, where it is now.
        #[serde(default, skip_serializing_if = "Option::is_none")]
        task: Option<String>,
        /// All were in that list already: the toast names the section instead.
        #[serde(default, skip_serializing_if = "Option::is_none")]
        within: Option<MovedWithin>,
        /// The list is a notebook as its screen reads it (the view type the user picked on any
        /// device over this one's, 6zRmgfRH): what went there is notes now (1Gbh2nbZ).
        #[serde(default, skip_serializing_if = "std::ops::Not::not")]
        notebook: bool,
    },
    /// Restored from the trash into the Inbox, as their lists are in the trash: one,
    /// `toast_restored_to_inbox`; more, counted by the native apps' own words. Its Show opens the
    /// list `to` at `task`, as a move's (Y4PC6e3H).
    RestoredToInbox {
        /// How many went there (not those restored in their own list).
        count: usize,
        /// The Inbox's id.
        to: String,
        /// The first of them, where it is now.
        #[serde(default, skip_serializing_if = "Option::is_none")]
        task: Option<String>,
        /// The ID it was asked for by: a card open on it goes on with `task`.
        #[serde(default, skip_serializing_if = "Option::is_none")]
        from: Option<String>,
    },
    /// A drop that took its neighbour's date: `drop_day` (`day` said as `dueLabel`), none:
    /// `drop_no_date`.
    DroppedDay {
        /// The new date.
        day: Option<DateFact>,
    },
    /// A drop on Today: `drop_evening` (`evening` true), `drop_not_evening` (false), then
    /// `drop_day` (`day` said as `dueLabel`) when it's on today now, joined by " · ".
    DroppedToday {
        /// Into This Evening (true) or out of it (false).
        evening: Option<bool>,
        /// The new date, when it changed.
        day: Option<DateFact>,
    },
    /// A drop in a board's column ([`Event::DropColumn`]): what changed, each said and joined by
    /// " · " in this order: `drop_evening` (`evening` true), `drop_not_evening` (false);
    /// `drop_day` (`day` said as `dueLabel`), or `drop_no_date` (`noDate`); `drop_priority`;
    /// `drop_tag`; `drop_untag`.
    DroppedColumn {
        /// Into This Evening (true) or out of it (false).
        evening: Option<bool>,
        /// The new date, when it changed to one.
        day: Option<DateFact>,
        /// Its dates were taken off.
        no_date: bool,
        /// The new priority.
        level: Option<u64>,
        /// The tag it got, as spelled.
        tag: Option<String>,
        /// The tag taken off, as spelled.
        untag: Option<String>,
    },
    /// A drop that took its neighbour's priority: `drop_priority`.
    DroppedPriority {
        /// The new priority.
        level: u64,
    },
    /// The new date: `batch_date`.
    Dated {
        /// How many.
        count: usize,
    },
    /// Pinned: `pin_task`; unpinned: `unpin_task`.
    Pinned {
        /// How many.
        count: usize,
        /// They were unpinned.
        unpinned: bool,
    },
    /// The new priority: `priority`.
    Prioritized {
        /// How many.
        count: usize,
    },
    /// Duplicated: one, `toast_task_duplicated`; more, `toast_batch_duplicated`. `filesLeft`: some
    /// files couldn't be copied (`duplicate_files_left`).
    Duplicated {
        /// How many.
        count: usize,
        /// Files left behind.
        files_left: bool,
    },
    /// Turned into notes: `toast_batch_to_notes`; into tasks: `toast_batch_to_tasks`.
    Kinded {
        /// How many.
        count: usize,
        /// What they turned into.
        into: ItemKind,
    },
    /// A tag renamed (or merged) on `count` tasks; its new name `name`.
    TagRenamed {
        /// How many tasks.
        count: usize,
        /// The new name.
        name: String,
    },
    /// A tag taken off `count` tasks.
    TagRemoved {
        /// How many tasks.
        count: usize,
    },
    /// A calendar event made a task in the Inbox: `event_task_made` (its Undo takes it out
    /// again; its Show opens `task`, the web's `to`).
    TaskMade {
        /// The new task.
        task: String,
    },
    /// Subtasks made tasks: one, `toast_unnested` (its parent named, plain; none: `untitled`);
    /// more, `toast_batch_unnested`.
    Unnested {
        /// How many.
        count: usize,
        /// The parent's title, plain, when it's one.
        under: Option<String>,
    },
    /// Overdue tasks rescheduled: `toast_rescheduled` (`day` said as `dueLabel`).
    Rescheduled {
        /// How many.
        count: usize,
        /// The day they went to.
        day: Option<DateFact>,
    },
    /// A task made a routine: `offer_routine_done`.
    RoutineMade,
}

/// One action's inverse.
#[derive(Debug, Clone)]
enum Back {
    /// Done: each task with the fields `undo_complete` puts back and its completed copy, or
    /// none (`completedAt` cleared).
    Complete(Vec<(String, Obj, Option<String>)>),
    /// Delete: the ids trashed (each with its subtasks).
    Trash(Vec<String>),
    /// Restore into the Inbox: the ids there, which go to its trash. Not back into the deleted
    /// lists, which would delete them with those.
    Restored(Vec<String>),
    /// Date (and the When picker's), Pin, Priority, Turn into, a Move within the list: the
    /// fields as they were.
    Fields(Vec<(String, Obj)>),
    /// Duplicate: the copies made, each its records' ids, the copy's own first
    /// (`take_back_copy`).
    Created(Vec<Vec<String>>),
    /// A Move to another list: each tree moved, as the copies to move back.
    Moved(Vec<Tree>),
    /// A Move of some within their list and some from others.
    Both(Vec<(String, Obj)>, Vec<Tree>),
    /// Won't do: the fields to put back (a done one, a series) and the ones closed as a Done is.
    Closed(Vec<(String, Obj)>, Vec<(String, Obj, Option<String>)>),
    /// A tag renamed or removed: each task's tags as they were, and the tag colours before and
    /// after when they changed.
    Tags(Vec<(String, Obj)>, Option<(Obj, Obj)>),
    /// Make it a routine: the routine, which goes to the trash, and the ids trashed for it.
    Routine(String, Vec<String>),
}

/// An Undo kept under its number: the inverse, and the fields it puts back as the action left
/// them ([`left_by`]).
type Kept = (u64, Back, Left);

/// Each task's fields as an action left them.
type Left = BTreeMap<String, Obj>;

/// A task moved to another list with its subtasks: where it was, and each copy with the
/// fields it had there.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub(crate) struct Tree {
    /// The top copy.
    pub(crate) copy: String,
    /// The list it was in.
    pub(crate) list: String,
    /// Its parent there.
    parent: Option<String>,
    /// Each copy, with its `section` (and `kind` when it became a note, its `assignee` and
    /// `assignedBy`) as the original had them.
    was: Vec<(String, Obj)>,
}

/// A task or a note.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum ItemKind {
    /// A task, with a checkbox.
    Task,
    /// A note.
    Note,
}

impl ItemKind {
    /// Its name in an item's `kind`.
    fn name(self) -> &'static str {
        match self {
            Self::Task => "task",
            Self::Note => "note",
        }
    }
}

/// The tasks a Done is completing now: another Done skips them (a double tap would move a
/// repeating one on twice), as the web's `toggle` skips one it's `checking`.
#[derive(Debug, Default)]
pub struct Batches {
    completing: Rc<RefCell<BTreeSet<String>>>,
    /// The Undos kept, the newest last.
    undos: Rc<RefCell<Vec<Kept>>>,
    /// The last Undo's number.
    last: Rc<Cell<u64>>,
}

impl Batches {
    /// Where a write outside the bulk actions keeps its Undo (a calendar event's Make a task),
    /// for its task to use when it's written.
    pub(crate) fn keeper(&self) -> UndoKeeper {
        UndoKeeper {
            undos: Rc::clone(&self.undos),
            last: Rc::clone(&self.last),
        }
    }
}

/// Keeps a write's Undo with the bulk actions' ([`Batches::keeper`]): its [`Event::Undo`] runs
/// it.
pub(crate) struct UndoKeeper {
    undos: Rc<RefCell<Vec<Kept>>>,
    last: Rc<Cell<u64>>,
}

impl UndoKeeper {
    /// Tasks `made` (each purged with its subtasks on Undo), with the toast that says so.
    pub(crate) fn created(self, made: Vec<String>, toast: Toast) -> Undoable {
        let n = self.last.get() + 1;
        self.last.set(n);
        let mut undos = self.undos.borrow_mut();
        undos.push((
            n,
            Back::Created(made.into_iter().map(|id| vec![id]).collect()),
            Left::new(),
        ));
        let over = undos.len().saturating_sub(KEPT);
        undos.drain(..over);
        Undoable { undo: n, toast }
    }
}

/// Takes `ids` off [`Batches::completing`] when the Done is over, however it ends.
struct Completed(Rc<RefCell<BTreeSet<String>>>, Vec<String>);

impl Drop for Completed {
    fn drop(&mut self) {
        let mut set = self.0.borrow_mut();
        for id in &self.1 {
            set.remove(id);
        }
    }
}

/// Handles an [`Event`]: starts the action on the engine.
pub fn update(
    batches: &Batches,
    screens: &Screens,
    sharing: &sharing::State,
    host: &mut sync::Host,
    mut event: Event,
    fx: &mut Effects<'_>,
) {
    let now = match &event {
        Event::Complete { now, .. }
        | Event::Reopen { now, .. }
        | Event::WontDo { now, .. }
        | Event::Skip { now, .. }
        | Event::Trash { now, .. }
        | Event::Restore { now, .. }
        | Event::Date { now, .. }
        | Event::Move { now, .. }
        | Event::Drop { now, .. }
        | Event::DropDay { now, .. }
        | Event::DropToday { now, .. }
        | Event::DropColumn { now, .. }
        | Event::Quick { now, .. }
        | Event::Pin { now, .. }
        | Event::Priority { now, .. }
        | Event::Kind { now, .. }
        | Event::Duplicate { now, .. }
        | Event::When { now, .. }
        | Event::Tag { now, .. }
        | Event::RenameTag { now, .. }
        | Event::RemoveTag { now, .. }
        | Event::ColorTag { now, .. }
        | Event::Assign { now, .. }
        | Event::Unnest { now, .. }
        | Event::Reschedule { now, .. }
        | Event::ToRoutine { now, .. }
        | Event::Undo { now, .. } => *now,
    };
    // Quick edit's options are the drops and moves they make; a priority stays itself.
    if let Event::Quick {
        now,
        id,
        to,
        picked,
    } = &event
        && let Some(as_event) = quick_event(screens, *now, id, to, picked)
    {
        event = as_event;
    }
    let undid = match &event {
        Event::Undo { undo, .. } => Some(*undo),
        _ => None,
    };
    // An Undo takes its inverse off the stack: it runs once.
    let back = match &event {
        Event::Undo { undo, .. } => {
            let mut undos = batches.undos.borrow_mut();
            let at = undos.iter().position(|(n, ..)| n == undo);
            Some(at.map(|i| undos.remove(i)))
        }
        _ => None,
    };
    // A Done takes only the tasks no other Done is completing, and holds them till it's over.
    let held = match &mut event {
        Event::Complete { ids, .. } | Event::WontDo { ids, .. } | Event::Skip { ids, .. } => {
            let mut set = batches.completing.borrow_mut();
            ids.retain(|id| set.insert(id.clone()));
            Some(Completed(Rc::clone(&batches.completing), ids.clone()))
        }
        _ => None,
    };
    let cx = screens.cx_at(now);
    let (tz, today) = (cx.tz.clone(), cx.today.clone());
    // A start counted in days from today: that day.
    if let Event::Date {
        start: Some(start), ..
    } = &mut event
        && let Some(days) = start.get("days").and_then(Value::as_i64)
    {
        #[expect(clippy::cast_precision_loss, reason = "a swipe's day or two")]
        let date = add_days(&today, days as f64);
        *start = serde_json::json!({ "date": date, "time": null });
    }
    // A drop on another list's group on Today is a Move there (the web's `toList`).
    if let Event::DropToday {
        now,
        id,
        to: TodayDrop::List(list_id),
    } = &event
    {
        let view = screens.view();
        let of = view
            .tasks
            .get(id)
            .and_then(|t| t.get("listId"))
            .and_then(Value::as_str);
        if of.is_some_and(|of| of != list_id) {
            event = Event::Move {
                now: *now,
                ids: vec![id.clone()],
                list_id: list_id.clone(),
                section: None,
                notebook: false,
                members: None,
            };
        }
    }
    // A drop on another list's column of a smart view's board is a Move there (the web's
    // `toList`).
    if let Event::DropColumn {
        now,
        id,
        from,
        to: to @ ColumnKey::Group {
            group: GroupKey::List { id: list_id },
        },
        with,
        ..
    } = &event
        && from != to
    {
        let view = screens.view();
        let of = view
            .tasks
            .get(id)
            .and_then(|t| t.get("listId"))
            .and_then(Value::as_str);
        // Several: all of them there (the web's `onmove`).
        if !with.is_empty() || of.is_some_and(|of| of != list_id) {
            event = Event::Move {
                now: *now,
                ids: std::iter::once(id).chain(with).cloned().collect(),
                list_id: list_id.clone(),
                section: None,
                notebook: false,
                members: None,
            };
        }
    }
    // (6zRmgfRH) A list is a notebook as its screen reads it: the view type picked on any of the
    // user's devices over this device's own.
    match &mut event {
        Event::Move {
            list_id, notebook, ..
        } => {
            *notebook = crate::screens::list::is_notebook(
                screens.view(),
                &(if *notebook {
                    vec![list_id.clone()]
                } else {
                    Vec::new()
                }),
                list_id,
            );
        }
        Event::Kind { notebooks, .. } => {
            *notebooks = crate::screens::list::notebooks_of(screens.view(), notebooks);
        }
        _ => {}
    }
    // The list a Move goes to, as its toast names it.
    let target = match &event {
        Event::Move {
            ids,
            list_id,
            section,
            ..
        } => Some(move_target(
            screens.view(),
            ids,
            list_id,
            section.as_deref(),
        )),
        Event::Drop {
            id, list_id, part, ..
        } if part != PINNED => Some(move_target(
            screens.view(),
            std::slice::from_ref(id),
            list_id,
            part.strip_prefix("sec:"),
        )),
        _ => None,
    };
    let shown = match &event {
        Event::Drop { list_id, part, .. } => shown_part(screens, list_id, part),
        _ => None,
    };
    let column = match &event {
        Event::DropColumn {
            id,
            from,
            to,
            place: Some(place),
            of,
            ..
        } => column_place(screens, of.as_ref(), id, from, to, place),
        _ => None,
    };
    let unnest = match &event {
        Event::Unnest { ids, .. } => unnest_plan(screens.view(), ids),
        _ => Unnest::default(),
    };
    let overdue = match &event {
        Event::Reschedule { .. } => today_screen::overdue_picks(screens.view(), &cx),
        _ => Vec::new(),
    };
    // Typed text is read here, as for one task: text that isn't all date changes nothing.
    let typed = match &event {
        Event::When {
            edit: when::Edit::Typed { text },
            ..
        } => read_when(text, now, &cx),
        _ => None,
    };
    let last_routine = match &event {
        Event::ToRoutine { .. } => screens
            .view()
            .habits
            .last()
            .and_then(|h| h.get("order"))
            .and_then(Value::as_str)
            .map(str::to_owned),
        _ => None,
    };
    let (kept, bridge) = (sharing.kept_members(), host.bridge());
    #[expect(clippy::cast_precision_loss, reason = "ms of a date, far below 2^53")]
    let at_ms = now as f64;
    let (undos, last) = (Rc::clone(&batches.undos), Rc::clone(&batches.last));
    // A Delete forever asked for after it reads what's still in the trash (history.rs).
    let restores = matches!(event, Event::Restore { .. });
    let write = move |engine: Option<Rc<Engine>>| async move {
        let _held = held;
        let mut wrote = Vec::new();
        let people = People(&kept, &bridge);
        // An Undo that fails goes back on the stack under its number: a second tap tries again.
        let again = |entry: Kept| {
            let mut undos = undos.borrow_mut();
            let at = undos.partition_point(|(n, ..)| *n < entry.0);
            undos.insert(at, entry);
        };
        let done = match (engine, back) {
            (None, Some(Some(entry))) => {
                again(entry);
                Err("the engine isn't open".to_owned())
            }
            (None, _) => Err("the engine isn't open".to_owned()),
            (Some(_), Some(None)) => Ok(None),
            (Some(engine), Some(Some((n, back, left)))) => {
                let undone = match still_left(&engine, back.clone(), &left).await {
                    Ok(back) => undo(&engine, back, at_ms, &people, &mut wrote).await,
                    Err(e) => Err(e),
                };
                if undone.is_err() {
                    again((n, back, left));
                }
                undone.map(|()| None)
            }
            (Some(engine), None) => {
                let at = At {
                    tz: &tz,
                    today: &today,
                    target,
                    shown,
                    column,
                    unnest,
                    overdue,
                    typed,
                    last_routine,
                };
                match run(&engine, event, &at, &people, &mut wrote).await {
                    Ok(Some((back, toast))) => {
                        let left = left_by(&engine, &back).await;
                        Ok(Some((back, left, toast)))
                    }
                    Ok(None) => Ok(None),
                    Err(e) => Err(e),
                }
            }
        };
        let (undo, error) = match done {
            Ok(Some((back, left, toast))) => {
                let n = last.get() + 1;
                last.set(n);
                let mut undos = undos.borrow_mut();
                undos.push((n, back, left));
                let over = undos.len().saturating_sub(KEPT);
                undos.drain(..over);
                (Some(Undoable { undo: n, toast }), None)
            }
            Ok(None) => (None, None),
            Err(e) => (None, Some(e)),
        };
        let pushes = !wrote.is_empty();
        let mut out = vec![Effect::Sync(SyncOp::Done {
            call: Call::Batch {
                ids: wrote,
                undo,
                undid,
            },
            error,
        })];
        if pushes {
            out.push(Effect::Sync(SyncOp::PushSoon));
        }
        out
    };
    if restores {
        host.run_edit(now, fx, write);
    } else {
        host.run_task(now, fx, write);
    }
}

/// A task's fields as stored, when it is one and not in the trash.
async fn fields(engine: &Engine, id: &str) -> Result<Option<Obj>, String> {
    Ok(stored(engine, id).await?.map(|(_, f)| f))
}

/// A task's list and fields as stored, when it is one and not in the trash.
pub(crate) async fn stored(engine: &Engine, id: &str) -> Result<Option<(String, Obj)>, String> {
    let record = engine.storage.get(id).await.map_err(|e| e.to_string())?;
    Ok(record.and_then(|r| {
        let fields = r
            .payload
            .filter(|p| p.get("type").and_then(Value::as_str) == Some("item"))
            .and_then(|p| p.get("fields").and_then(Value::as_object).cloned())
            .filter(|f| !truthy(f.get("deletedAt")))?;
        Some((r.space_id, fields))
    }))
}

/// The tasks not in the trash that may carry tag `tag` (or one inside it) with their fields, from
/// storage: the long completed ones too, which the view doesn't hold (the web's `loadCold`
/// before a tag's rename or removal). The store's tag index finds them (zQK6zDIE), not a read of
/// every record; the caller checks each one's tags.
async fn tagged_tasks(engine: &Engine, tag: &str) -> Result<Vec<(String, Obj)>, String> {
    let records = engine
        .storage
        .tagged(tag)
        .await
        .map_err(|e| e.to_string())?;
    Ok(records
        .into_iter()
        .filter_map(|r| {
            let fields = r
                .payload
                .filter(|p| p.get("type").and_then(Value::as_str) == Some("item"))
                .and_then(|p| p.get("fields").and_then(Value::as_object).cloned())
                .filter(|f| !truthy(f.get("deletedAt")))?;
            Some((r.id, fields))
        })
        .collect())
}

/// A field's strings (a task's `tags`).
fn strings(fields: &Obj, key: &str) -> Vec<String> {
    fields
        .get(key)
        .and_then(Value::as_array)
        .map(|a| {
            a.iter()
                .filter_map(Value::as_str)
                .map(str::to_owned)
                .collect()
        })
        .unwrap_or_default()
}

/// The settings record's tag colours (`tagColors`), empty when there are none.
async fn tag_colors(engine: &Engine) -> Result<serde_json::Map<String, Value>, String> {
    Ok(settings_fields(engine)
        .await
        .map_err(|e| e.to_string())?
        .and_then(|f| f.get("tagColors").and_then(Value::as_object).cloned())
        .unwrap_or_default())
}

/// Changes the tag colours (`setTagColors`), the settings record among `wrote`: them before and
/// after, `None` when `change` leaves them as they are.
async fn change_tag_colors(
    engine: &Engine,
    change: impl Fn(&Obj) -> Obj,
    wrote: &mut Vec<String>,
) -> Result<Option<(Obj, Obj)>, String> {
    let before = tag_colors(engine).await?;
    if change(&before) == before {
        return Ok(None);
    }
    let mut changed = None;
    // From what the write finds: a colour that came by sync in between stays.
    update_settings_with(engine, |f| {
        let before = f.get("tagColors").and_then(Value::as_object);
        let before = before.cloned().unwrap_or_default();
        let after = change(&before);
        changed = Some((before, after.clone()));
        one("tagColors", Value::Object(after))
    })
    .await
    .map_err(|e| e.to_string())?;
    wrote.push(
        settings_record_id(engine)
            .await
            .map_err(|e| e.to_string())?,
    );
    Ok(changed)
}

/// The colours `now` with what an action changed (`before` to `after`) put back, but for those
/// changed again since.
fn colors_back(now: &Obj, before: &Obj, after: &Obj) -> Obj {
    let mut colors = now.clone();
    for key in before.keys().chain(after.keys()) {
        if before.get(key) == after.get(key) || now.get(key) != after.get(key) {
            continue;
        }
        match before.get(key) {
            Some(color) => colors.insert(key.clone(), color.clone()),
            None => colors.remove(key),
        };
    }
    colors
}

/// The tasks of an action that means them wherever they are: one that another device has just moved
/// to another list gets it there. Not those about the list or the place it was in (a move, a drop,
/// who it's for).
fn followed(event: &mut Event) -> Option<&mut Vec<String>> {
    match event {
        Event::Complete { ids, .. }
        | Event::Reopen { ids, .. }
        | Event::WontDo { ids, .. }
        | Event::Skip { ids, .. }
        | Event::Trash { ids, .. }
        | Event::Restore { ids, .. }
        | Event::Date { ids, .. }
        | Event::Pin { ids, .. }
        | Event::Priority { ids, .. }
        | Event::Duplicate { ids, .. }
        | Event::Kind { ids, .. }
        | Event::When { ids, .. }
        | Event::Tag { ids, .. } => Some(ids),
        _ => None,
    }
}

/// Restores task `id` ([`restore_item`]); `came` gets the tasks it moved to the Inbox, `wrote`
/// what it wrote, also before a failure.
async fn restore(
    engine: &Engine,
    id: &str,
    came: &mut BTreeSet<String>,
    wrote: &mut Vec<String>,
) -> Result<Option<Restored>, String> {
    // (Read before the originals are gone.)
    let mut all = vec![id.to_owned()];
    let mut at = 0;
    while let Some(parent) = all.get(at).cloned() {
        let below = engine.storage.children_of(&[parent]).await;
        for r in below.map_err(|e| e.to_string())? {
            if !all.contains(&r.id) {
                all.push(r.id);
            }
        }
        at += 1;
    }
    let mut moved = Pairs(Vec::new());
    let done = restore_item(engine, id, &mut moved).await;
    if !moved.0.is_empty() {
        // Its comments went along: the originals are gone, their copies are new.
        wrote.extend(all);
        wrote.extend(comments_on(engine, moved.copies()).await);
        came.extend(moved.copies());
    }
    wrote.append(&mut moved.0);
    let done = done.map_err(|e| e.to_string())?;
    wrote.extend(done.iter().map(|d| d.id.clone()));
    let mut seen = BTreeSet::new();
    wrote.retain(|id| seen.insert(id.clone()));
    Ok(done)
}

/// `ids` with each task after those of its parents that are among them: restored into another
/// list, a parent takes its subtasks along.
async fn parents_first(engine: &Engine, ids: Vec<String>) -> Result<Vec<String>, String> {
    let picked: BTreeSet<String> = ids.iter().cloned().collect();
    let mut sorted = Vec::with_capacity(ids.len());
    for id in ids {
        let (mut depth, mut seen) = (0_usize, BTreeSet::from([id.clone()]));
        let mut up = parent_of(engine, &id).await?;
        while let Some(p) = up.filter(|p| seen.insert(p.clone())) {
            depth += usize::from(picked.contains(&p));
            up = parent_of(engine, &p).await?;
        }
        sorted.push((depth, id));
    }
    sorted.sort_by_key(|(depth, _)| *depth);
    Ok(sorted.into_iter().map(|(_, id)| id).collect())
}

/// The parent a task's record names, in the trash or not.
async fn parent_of(engine: &Engine, id: &str) -> Result<Option<String>, String> {
    let f = fields_here(engine, id).await?;
    Ok(f.and_then(|f| text(&f, "parent").map(str::to_owned)))
}

/// A string field (`None` when missing or null).
fn text<'f>(fields: &'f Obj, key: &str) -> Option<&'f str> {
    fields.get(key).and_then(Value::as_str)
}

/// Collects the ids [`move_tree`] moves, the copy's after the original's.
struct Pairs(Vec<String>);

impl Pairs {
    /// The copies' ids.
    fn copies(&self) -> Vec<String> {
        self.0.iter().skip(1).step_by(2).cloned().collect()
    }
}

impl Moved for Pairs {
    async fn moved(&mut self, from: &str, to: &str) -> ensydo_kernel::repo::Result<()> {
        self.0.push(from.to_owned());
        self.0.push(to.to_owned());
        Ok(())
    }
}

/// Where a Move of `ids` to section `section` of list `list_id` goes, read from the view.
fn move_target(
    view: &ViewData,
    ids: &[String],
    list_id: &str,
    section: Option<&str>,
) -> MoveTarget {
    let sections = view
        .all_lists
        .get(list_id)
        .map(|l| sections_of(&l.fields))
        .unwrap_or_default();
    let known: BTreeSet<&str> = sections.iter().map(|s| s.id.as_str()).collect();
    // A subtask alone: in another section than its parent then (the web's `apartFrom`).
    let apart = match ids {
        [id] => view.tasks.get(id).is_some_and(|t| {
            let mut t = t.clone();
            t.insert("section".into(), section.map_or(Value::Null, Value::from));
            let parent = text(&t, "parent").and_then(|p| view.tasks.get(p));
            text(&t, "listId") == Some(list_id) && is_apart(&t, parent, &known)
        }),
        _ => false,
    };
    MoveTarget {
        name: list_name(view, list_id),
        inbox: view.inbox.as_deref() == Some(list_id),
        section: section.map(|id| {
            sections
                .iter()
                .find(|s| s.id == id)
                .map(|s| s.name.clone())
                .unwrap_or_default()
        }),
        apart,
    }
}

/// Where a Move goes, as its toast names it.
#[derive(Default, Clone)]
struct MoveTarget {
    /// The list's name.
    name: String,
    /// It's the Inbox.
    inbox: bool,
    /// The section's name; none: no section.
    section: Option<String>,
    /// A subtask alone that's in another section than its parent then.
    apart: bool,
}

/// What an action's toast and dates need: the zone, today, and where a Move goes.
struct At<'a> {
    tz: &'a Tz,
    today: &'a str,
    target: Option<MoveTarget>,
    /// A Drop's part as its list's screen shows it ([`shown_part`]).
    shown: Option<Shown>,
    /// A DropColumn's place among its column's cards ([`column_place`]).
    column: Option<ColumnPlace>,
    /// An Unnest's writes, worked out of the view ([`unnest_plan`]).
    unnest: Unnest,
    /// A Reschedule's tasks: those Today shows overdue ([`today_screen::overdue_picks`]).
    overdue: Vec<String>,
    /// What a When's typed text reads as.
    typed: Option<TypedWhen>,
    /// A ToRoutine's: the order of the user's last routine.
    last_routine: Option<String>,
}

/// What a Make it a task writes: each subtask's changes and its fields as they were, and its
/// parent's plain title when it's one.
#[derive(Default, Clone)]
struct Unnest {
    writes: Vec<(String, Obj, Obj)>,
    parent: Option<String>,
}

/// The fields an Unnest changes (and its Undo puts back).
const UNNEST_KEYS: [&str; 4] = ["parent", "section", "order", "pinnedAt"];

/// `unnest` for each of `ids` that's an open subtask in the view: apart from its parent (another
/// of the list's sections), only `parent` and `pinnedAt` cleared; else also into its top
/// ancestor's section (no further up than one shown apart) and `order` right after that one,
/// before the next open top-level task there. Several under one top go after it in the order
/// given (the web's one-by-one `unnestAll` puts each later one first: a selection comes out
/// reversed there; nothing sends several here yet).
fn unnest_plan(view: &ViewData, ids: &[String]) -> Unnest {
    let tasks = &view.tasks;
    let parent_of = |t: &Obj| {
        t.get("parent")
            .and_then(Value::as_str)
            .and_then(|p| tasks.get(p))
    };
    let known = |t: &Obj| -> BTreeSet<&str> {
        let list = t
            .get("listId")
            .and_then(Value::as_str)
            .and_then(|l| view.all_lists.get(l));
        list.and_then(|l| l.fields.get("sections")?.as_array())
            .into_iter()
            .flatten()
            .filter_map(|s| s.get("id")?.as_str())
            .collect()
    };
    let text = |t: &Obj, k: &str| t.get(k).and_then(Value::as_str).map(str::to_owned);
    let mut out = Unnest::default();
    // The order each top's next one goes after: the last one placed there.
    let mut after: BTreeMap<String, String> = BTreeMap::new();
    for id in ids {
        let Some(task) = tasks.get(id) else { continue };
        if !truthy(task.get("parent")) || truthy(task.get("deletedAt")) {
            continue;
        }
        // (A subtask whose parent is gone isn't in the view: no row offers it.)
        let Some(parent) = parent_of(task) else {
            continue;
        };
        let known = known(task);
        let mut changes = Obj::new();
        changes.insert("parent".into(), Value::Null);
        changes.insert("pinnedAt".into(), Value::Null);
        let apart = is_apart(task, Some(parent), &known);
        if !apart {
            let mut top = parent;
            while let Some(up) = parent_of(top)
                && !is_apart(top, Some(up), &known)
            {
                top = up;
            }
            let top_id = text(top, "id").unwrap_or_default();
            let top_order = text(top, "order");
            let before = after.get(&top_id).cloned().or(top_order.clone());
            let section = top.get("section").cloned().unwrap_or(Value::Null);
            let list = top.get("listId");
            let next = tasks
                .values()
                .filter(|t| {
                    t.get("listId") == list
                        && !truthy(t.get("parent"))
                        && !truthy(t.get("deletedAt"))
                        && !truthy(t.get("completedAt"))
                        && t.get("section").unwrap_or(&Value::Null) == &section
                })
                .filter_map(|t| t.get("order").and_then(Value::as_str))
                .filter(|o| top_order.as_deref().is_some_and(|top| *o > top))
                .min();
            let Ok(order) = order_between(before.as_deref(), next) else {
                continue;
            };
            after.insert(top_id, order.clone());
            changes.insert("section".into(), section);
            changes.insert("order".into(), order.into());
        }
        if out.writes.is_empty() {
            let title = parent.get("title").and_then(Value::as_str).unwrap_or("");
            out.parent = Some(plain_title(title));
        }
        // Undo puts back what changed: apart, only `parent` and `pinnedAt`.
        let was = if apart {
            as_was(task, ["parent", "pinnedAt"].iter())
        } else {
            as_was(task, UNNEST_KEYS.iter())
        };
        out.writes.push((id.clone(), changes, was));
    }
    if out.writes.len() != 1 {
        out.parent = None;
    }
    out
}

/// [`Event::Drop`] of subtask `id` (`task`, shown under its parent) at index `to` among the
/// top-level tasks of part `part` of list `list_id` (`shown`). In the part its top ancestor shows
/// in, or the section a pinned one is in: a task of its own there (`parent`, `pinnedAt` cleared,
/// in manual order between its new neighbours; sorted, the sorting places it). In Pinned: a task
/// of its own, pinned there. Both with the toast `toast_unnested` and its Undo. In another
/// section it's [`dropped_apart`]. A completed one, or one under a completed task or a task of
/// another list (the web's `canDragOut`): nothing.
async fn dropped_out(
    engine: &Engine,
    id: &str,
    task: &Obj,
    (list_id, part, now): (&str, &str, i64),
    (shown, target): (&Shown, Option<&MoveTarget>),
    to: u32,
    wrote: &mut Vec<String>,
) -> Result<Option<(Back, Toast)>, String> {
    if truthy(task.get("completedAt")) {
        return Ok(None);
    }
    let Some(parent) = text(task, "parent").map(str::to_owned) else {
        return Ok(None);
    };
    let Some((mut top_list, direct)) = stored(engine, &parent).await? else {
        return Ok(None);
    };
    // The part it shows in: its top ancestor's (one shown apart is a top of its own).
    let (mut top, mut at) = (direct.clone(), parent.clone());
    for _ in 0..64 {
        if shown.apart.contains(&at) {
            break;
        }
        let Some(up) = text(&top, "parent").map(str::to_owned) else {
            break;
        };
        let Some((l, f)) = stored(engine, &up).await? else {
            break;
        };
        (top_list, top, at) = (l, f, up);
    }
    // Only out of an open task of this list (the web's `canDragOut`).
    if top_list != list_id || truthy(top.get("completedAt")) {
        return Ok(None);
    }
    let section = part.strip_prefix("sec:");
    let mut updates: Vec<(String, Obj)> = Vec::new();
    let mut changes = Obj::new();
    changes.insert("parent".into(), Value::Null);
    if part == PINNED {
        let at = pinned_places(engine, &shown.tops, &[id.to_owned()], to, now).await?;
        changes.extend(at.into_iter().flat_map(|(_, c)| c));
    } else {
        // Its top shows in this part, or is in this section and shows under Pinned.
        if text(&top, "section") != section && !shown.tops.contains(&at) {
            return dropped_apart(
                engine,
                (id, task),
                (list_id, section),
                shown,
                target,
                to,
                wrote,
            )
            .await;
        }
        if text(task, "section") != section {
            changes.insert("section".into(), section.map_or(Value::Null, Value::from));
        }
        if truthy(task.get("pinnedAt")) {
            changes.insert("pinnedAt".into(), Value::Null);
        }
        if shown.sort == Sorting::Manual {
            for (t, order) in placed(engine, &shown.tops, &[id.to_owned()], to).await? {
                if t == id {
                    changes.insert("order".into(), Value::String(order));
                } else {
                    updates.push((t, one("order", Value::String(order))));
                }
            }
        }
    }
    let back = Back::Fields(vec![(id.to_owned(), as_was(task, changes.keys()))]);
    updates.push((id.to_owned(), changes));
    write(engine, updates, wrote).await?;
    let title = direct.get("title").and_then(Value::as_str).unwrap_or("");
    Ok(Some((
        back,
        Toast::Unnested {
            count: 1,
            under: Some(plain_title(title)),
        },
    )))
}

/// The web's `#droppedApart`: subtask `id` (`task`) let go at index `to` among the top-level tasks
/// (`shown`) of another section of its list than its parent's: still its subtask, a row of its
/// own there (in manual order between its new neighbours), its own subtasks along. Toast `moved`
/// (`target`), whose Undo puts back the sections and its order.
async fn dropped_apart(
    engine: &Engine,
    (id, task): (&str, &Obj),
    (list_id, section): (&str, Option<&str>),
    shown: &Shown,
    target: Option<&MoveTarget>,
    to: u32,
    wrote: &mut Vec<String>,
) -> Result<Option<(Back, Toast)>, String> {
    let (mut others, mut changes) = (Vec::new(), Obj::new());
    changes.insert("section".into(), section.map_or(Value::Null, Value::from));
    if truthy(task.get("pinnedAt")) {
        changes.insert("pinnedAt".into(), Value::Null);
    }
    if shown.sort == Sorting::Manual {
        for (t, order) in placed(engine, &shown.tops, &[id.to_owned()], to).await? {
            if t == id {
                changes.insert("order".into(), Value::String(order));
            } else {
                others.push((t, one("order", Value::String(order))));
            }
        }
    }
    let own = with_subtasks_along(engine, vec![(id.to_owned(), changes)])
        .await
        .map_err(|e| e.to_string())?;
    let mut back = Vec::new();
    for (t, c) in &own {
        if let Some(f) = fields(engine, t).await? {
            back.push((t.clone(), as_was(&f, c.keys())));
        }
    }
    others.extend(own);
    wrote.extend(others.iter().map(|(t, _)| t.clone()));
    update_items(engine, others, false)
        .await
        .map_err(|e| e.to_string())?;
    let target = target.cloned().unwrap_or_default();
    Ok(Some((
        Back::Fields(back),
        Toast::Moved {
            count: 1,
            list: target.name,
            inbox: target.inbox,
            task: Some(id.to_owned()),
            within: Some(MovedWithin {
                name: target.section,
                apart: target.apart,
            }),
            notebook: false,
            to: list_id.to_owned(),
        },
    )))
}

/// The order keys that put `block` (one after the other) at index `to` among the other tasks of
/// `tops`, one at a time as [`reorder`] does: theirs, and those of others it had to renumber.
async fn placed(
    engine: &Engine,
    tops: &[String],
    block: &[String],
    to: u32,
) -> Result<Vec<(String, String)>, String> {
    let mut row: Vec<(String, String)> = Vec::new();
    for t in tops {
        if let Some(f) = fields(engine, t).await? {
            row.push((t.clone(), text(&f, "order").unwrap_or_default().to_owned()));
        }
    }
    // Several: out of the row first, so each is placed between the ones beside it then.
    if block.len() > 1 {
        row.retain(|(t, _)| !block.contains(t));
    }
    let mut out: BTreeMap<String, String> = BTreeMap::new();
    for (i, id) in (to..).zip(block) {
        let pairs: Vec<(&str, &str)> = row.iter().map(|(t, o)| (t.as_str(), o.as_str())).collect();
        let changed = reorder(&pairs, id, f64::from(i)).map_err(|e| e.to_string())?;
        for (t, order) in changed {
            match row.iter_mut().find(|(r, _)| *r == t) {
                Some((_, o)) => o.clone_from(&order),
                None => row.insert(row.len().min(i as usize), (t.clone(), order.clone())),
            }
            out.insert(t, order);
        }
    }
    Ok(out.into_iter().collect())
}

/// When each of `block` was pinned, dropped at index `to` among the other tasks `tops` of Pinned,
/// so they sort there one after the other (`#droppedManyPinned`; one: [`pinned_between`]).
async fn pinned_places(
    engine: &Engine,
    tops: &[String],
    block: &[String],
    to: u32,
    now: i64,
) -> Result<Vec<(String, Obj)>, String> {
    let rest: Vec<&String> = tops.iter().filter(|t| !block.contains(t)).collect();
    let mut beside = [None, None];
    let to = to as usize;
    for (at, i) in beside.iter_mut().zip([to.checked_sub(1), Some(to)]) {
        if let Some(t) = i.and_then(|i| rest.get(i))
            && let Some(f) = fields(engine, t).await?
        {
            *at = text(&f, "pinnedAt")
                .map(parse_date)
                .filter(|ms| ms.is_finite());
        }
    }
    let [before, after] = beside;
    #[expect(clippy::cast_precision_loss, reason = "a time in ms, a count")]
    let (now, len) = (now as f64, block.len() as f64);
    let first = pinned_between(before, after, now);
    let step = after.map_or(1.0, |a| ((a - first) / len).max(1.0));
    let mut at = first;
    let mut out = Vec::new();
    for id in block {
        let stamp = iso_string(at.round()).map_err(|e| e.to_string())?;
        out.push((id.clone(), one("pinnedAt", Value::String(stamp))));
        at += step;
    }
    Ok(out)
}

/// `pinnedBetween`: when a task dropped between two pinned ones (when they were, none: none on
/// that side) was pinned, so it sorts there. Last or alone: now, unless that's before the one
/// above it.
fn pinned_between(before: Option<f64>, after: Option<f64>, now: f64) -> f64 {
    match (before, after) {
        (None, None) => now,
        (Some(b), None) => now.max(b + 1.0),
        (None, Some(a)) => a - 1000.0,
        (Some(b), Some(a)) => b + (a - b) / 2.0,
    }
}

/// [`Event::Drop`] of the selected tasks `block` (in the order shown) at index `to` among the
/// other top-level tasks of part `part` (`#droppedMany`, `#droppedManyPinned`): each into the
/// section, unpinned; in manual order one after the other there, sorted only the section.
async fn dropped_many(
    engine: &Engine,
    block: &[String],
    part: &str,
    shown: &Shown,
    to: u32,
    now: i64,
) -> Result<Vec<(String, Obj)>, String> {
    if part == PINNED {
        return pinned_places(engine, &shown.tops, block, to, now).await;
    }
    let section = part.strip_prefix("sec:");
    let mut updates = Vec::new();
    if shown.sort == Sorting::Manual {
        for (t, order) in placed(engine, &shown.tops, block, to).await? {
            updates.push((t, one("order", Value::String(order))));
        }
    }
    for id in block {
        let Some(task) = fields(engine, id).await? else {
            continue;
        };
        let mut changes = Obj::new();
        if text(&task, "section") != section {
            changes.insert("section".into(), section.map_or(Value::Null, Value::from));
        }
        if truthy(task.get("pinnedAt")) {
            changes.insert("pinnedAt".into(), Value::Null);
        }
        if changes.is_empty() {
            continue;
        }
        match updates.iter_mut().find(|(t, _)| t == id) {
            Some((_, own)) => own.extend(changes),
            None => updates.push((id.clone(), changes)),
        }
    }
    Ok(updates)
}

/// A [`Event::Reschedule`]'s changes to `task` (as stored) moving to `date`: its start and
/// deadline before `today` take that day, keeping their time; its snooze ends; an evening on
/// another day ends (`itemChanges`). None when it's no longer overdue, or a note.
fn rescheduled(task: &Obj, date: &str, today: &str) -> Option<Obj> {
    if !overdue_task(task, today) || text(task, "kind") == Some("note") {
        return None;
    }
    let mut changes = Obj::new();
    for key in ["start", "deadline"] {
        if let Some(due) = task.get(key).and_then(Value::as_object)
            && due
                .get("date")
                .and_then(Value::as_str)
                .is_some_and(|d| d < today)
        {
            let mut due = due.clone();
            due.insert("date".into(), Value::String(date.to_owned()));
            changes.insert(key.into(), Value::Object(due));
        }
    }
    changes.insert("snoozedUntil".into(), Value::Null);
    Some(item_changes(task, &changes))
}

/// A part of a list's page a task can be dropped in: its top-level tasks in the order shown,
/// and how the list is sorted.
struct Shown {
    tops: Vec<String>,
    sort: Sorting,
    /// The list's subtasks shown away from their parent, as top-level rows of a part (Completed too).
    apart: Vec<String>,
    /// The page's open top-level rows, in the order shown (the order several dragged keep).
    open: Vec<String>,
}

/// The key of a list's Pinned part.
const PINNED: &str = "pinned";

/// Where a [`Event::DropColumn`] lets a card go among its column's cards on the board as shown:
/// its neighbours there (it not counted), whether that's a new place, and how the board is
/// sorted and grouped.
struct ColumnPlace {
    prev: Option<String>,
    next: Option<String>,
    moved: bool,
    sort: Sorting,
    dir: Dir,
    group: Grouping,
}

/// [`ColumnPlace`] of task `id` let go at `place` in column `to` out of `from` of smart board
/// `of` as shown (none: the first shown whose column `from` holds it as a card).
fn column_place(
    screens: &Screens,
    of: Option<&SmartOf>,
    id: &str,
    from: &ColumnKey,
    to: &ColumnKey,
    place: &Place,
) -> Option<ColumnPlace> {
    let cards = |b: &crate::screens::smart_board::SmartBoard, key: &ColumnKey| {
        b.columns.iter().find(|c| c.key == *key).map(|c| {
            c.rows
                .iter()
                .filter(|r| r.depth == 0)
                .map(|r| r.task.id.clone())
                .collect::<Vec<_>>()
        })
    };
    screens.shown().values().find_map(|s| {
        let Screen::SmartBoard(b) = s else {
            return None;
        };
        if of.is_some_and(|of| *of != b.of) {
            return None;
        }
        let was = cards(b, from)?.iter().position(|t| t == id)?;
        let rest: Vec<String> = cards(b, to)
            .unwrap_or_default()
            .into_iter()
            .filter(|t| t != id)
            .collect();
        let at = match place {
            Place::Start => 0,
            Place::End => rest.len(),
            Place::Before(before) => rest.iter().position(|t| t == before)?,
        };
        Some(ColumnPlace {
            prev: at.checked_sub(1).and_then(|i| rest.get(i)).cloned(),
            next: rest.get(at).cloned(),
            moved: from != to || was != at,
            sort: b.options.sort,
            dir: b.options.dir,
            group: b.options.group,
        })
    })
}

/// Part `part` of list `list_id`'s screen as shown, when it takes a drop (a section's, or the
/// tasks without one, grouped by section; Pinned while it shows): its board's column while the
/// list shows as a board (its pinned cards stay in it), else its list's part.
fn shown_part(screens: &Screens, list_id: &str, part: &str) -> Option<Shown> {
    if part != "none" && part != PINNED && !part.starts_with("sec:") {
        return None;
    }
    let column = screens.shown().values().find_map(|s| match s {
        Screen::Board(b) if b.id == list_id && b.options.group == Grouping::Section => {
            let rows = &b
                .columns
                .iter()
                .find(|c| match &c.key {
                    ColumnKey::NoSection => part == "none",
                    ColumnKey::Section { id } => part.strip_prefix("sec:") == Some(id.as_str()),
                    ColumnKey::Group { .. } | ColumnKey::Evening => false,
                })?
                .rows;
            Some(Shown {
                tops: rows
                    .iter()
                    .filter(|r| r.depth == 0)
                    .map(|r| r.task.id.clone())
                    .collect(),
                sort: b.options.sort,
                apart: b
                    .columns
                    .iter()
                    .flat_map(|c| &c.rows)
                    .filter(|r| r.depth == 0 && r.apart.is_some())
                    .map(|r| r.task.id.clone())
                    .collect(),
                open: b
                    .columns
                    .iter()
                    .flat_map(|c| &c.rows)
                    .filter(|r| r.depth == 0 && !r.task.done)
                    .map(|r| r.task.id.clone())
                    .collect(),
            })
        }
        _ => None,
    });
    if column.is_some() {
        return column;
    }
    screens.shown().values().find_map(|s| match s {
        Screen::List(l) if l.id == list_id && l.options.group == Grouping::Section => {
            // (The tasks without a section have no part while there are none: they still take one.)
            let rows = match l.parts.iter().find(|p| p.key == part) {
                Some(p) => p.rows.as_slice(),
                None if part == "none" => &[],
                None => return None,
            };
            Some(Shown {
                tops: rows
                    .iter()
                    .filter(|r| r.depth == 0)
                    .map(|r| r.task.id.clone())
                    .collect(),
                sort: l.options.sort,
                // (A completed one of a completed task is a row of its own under Completed.)
                apart: l
                    .parts
                    .iter()
                    .flat_map(|p| p.rows.iter().map(move |r| (p.key == "done", r)))
                    .filter(|(done, r)| r.depth == 0 && (*done || r.apart.is_some()))
                    .map(|(_, r)| r)
                    .map(|r| r.task.id.clone())
                    .collect(),
                open: l
                    .parts
                    .iter()
                    .flat_map(|p| &p.rows)
                    .filter(|r| r.depth == 0 && !r.task.done)
                    .map(|r| r.task.id.clone())
                    .collect(),
            })
        }
        _ => None,
    })
}

/// The index among the other top-level tasks `tops` of part a drop of `id` at `place` goes to
/// (as [`reorder`] counts it); none when its task isn't there (the page changed meanwhile).
fn place_index(tops: &[String], id: &str, place: &Place) -> Option<u32> {
    let mut rest = tops.iter().filter(|t| *t != id);
    let at = match place {
        Place::Start => 0,
        Place::End => rest.count(),
        // Before itself: where it is.
        Place::Before(b) if b == id => tops.iter().position(|t| t == id)?,
        Place::Before(b) => rest.position(|t| t == b)?,
    };
    u32::try_from(at).ok()
}

/// The task a drop of `id` at place `to` of part `tops` sits beside, when it's a new place in
/// the part it was in: the one above it, else the one below (`#droppedSorted`).
fn neighbour(tops: &[String], id: &str, to: u32) -> Option<String> {
    let from = tops.iter().position(|t| t == id)?;
    let to = usize::try_from(to).ok()?.min(tops.len() - 1);
    if from == to {
        return None;
    }
    // The others in order: it goes between rest[to - 1] and rest[to].
    let rest: Vec<&String> = tops.iter().filter(|t| *t != id).collect();
    to.checked_sub(1)
        .and_then(|i| rest.get(i))
        .or_else(|| rest.get(to))
        .map(|t| (*t).clone())
}

/// `adoptChanges` within a section's part (no group to leave): sorted by date, `n`'s date (one
/// that's passed: today); by priority, its priority; with the toast that says it. A note takes
/// nothing.
fn adopt(task: &Obj, n: &Obj, sort: Sorting, today: &str) -> Option<(Obj, Toast)> {
    if text(task, "kind") == Some("note") {
        return None;
    }
    match sort {
        Sorting::Due => {
            let date_of = |t: &Obj| {
                let d = when_obj(t, today)?;
                d.get("date").and_then(Value::as_str).map(str::to_owned)
            };
            let date = date_of(n).map(|d| {
                if d.as_str() < today {
                    today.to_owned()
                } else {
                    d
                }
            });
            if date == date_of(task) {
                return None;
            }
            let day = date.as_deref().and_then(|d| fact_on(d, None, today));
            Some((
                day_changes(task, date.as_deref()),
                Toast::DroppedDay { day },
            ))
        }
        Sorting::Priority => {
            let of = |t: &Obj| t.get("priority").and_then(Value::as_u64).unwrap_or(0);
            let priority = of(n);
            (priority != of(task)).then(|| {
                (
                    one("priority", Value::from(priority)),
                    Toast::DroppedPriority { level: priority },
                )
            })
        }
        _ => None,
    }
}

/// `groupChanges` for a card of a smart view's board let go in column `to` out of `from`: the
/// fields that change and the toast that says it; none when nothing changes. Another list's
/// column is a Move, made before ([`update`]); its own list's changes only what leaving This
/// Evening or Overdue does.
fn column_changes(
    task: &Obj,
    from: &ColumnKey,
    to: &ColumnKey,
    today: &str,
) -> Option<(Obj, Toast)> {
    let group = |k: &ColumnKey| match k {
        ColumnKey::Group { group } => Some(group.clone()),
        _ => None,
    };
    let (from_group, to_group) = (group(from), group(to));
    if from == to || matches!(to_group, Some(GroupKey::Pinned | GroupKey::Overdue)) {
        return None;
    }
    let note = text(task, "kind") == Some("note");
    let mut changes = Obj::new();
    let mut evening = None;
    let mut day = None;
    let mut no_date = false;
    let mut on_day = |changes: &mut Obj, date: Option<&str>| {
        changes.extend(day_changes(task, date));
        match date {
            Some(d) => day = fact_on(d, None, today),
            None => no_date = true,
        }
    };
    if *to == ColumnKey::Evening {
        if note {
            return None;
        }
        changes.insert("evening".into(), Value::Bool(true));
        evening = Some(true);
        let on = task
            .get("start")
            .and_then(|s| s.get("date"))
            .and_then(Value::as_str);
        if on != Some(today) {
            on_day(&mut changes, Some(today));
        }
    } else {
        if *from == ColumnKey::Evening {
            changes.insert("evening".into(), Value::Bool(false));
            evening = Some(false);
        }
        let to_day = matches!(
            to_group,
            Some(GroupKey::Day { .. } | GroupKey::Later | GroupKey::NoDate)
        );
        // Out of Overdue (other than onto a day): it's today's now, or it would go straight back.
        if from_group == Some(GroupKey::Overdue) && !to_day && !note {
            on_day(&mut changes, Some(today));
        }
        match &to_group {
            Some(GroupKey::Day { date, .. }) if !note => on_day(&mut changes, Some(date)),
            Some(GroupKey::Later) if !note => {
                let on = when_obj(task, today)
                    .and_then(|d| d.get("date").and_then(Value::as_str).map(str::to_owned));
                if !on.is_some_and(|d| d > add_days(today, 6.0)) {
                    on_day(&mut changes, Some(&add_days(today, 7.0)));
                }
            }
            Some(GroupKey::NoDate) if !note => on_day(&mut changes, None),
            _ => {}
        }
    }
    let mut priority = None;
    let mut tag = None;
    let mut untag = None;
    match &to_group {
        Some(GroupKey::Priority { priority: p }) => {
            let p = u64::try_from((*p).clamp(0, 3)).unwrap_or(0);
            changes.insert("priority".into(), Value::from(p));
            priority = Some(p);
        }
        Some(GroupKey::Tag { tag: want }) => {
            let tags = tags_of(task);
            let key = tag_key(want);
            let spelled = tags
                .iter()
                .find(|t| tag_key(t) == key)
                .cloned()
                .unwrap_or_else(|| want.clone());
            let mut next = vec![spelled.clone()];
            next.extend(tags.iter().skip(1).filter(|t| tag_key(t) != key).cloned());
            changes.insert("tags".into(), Value::from(next));
            tag = Some(spelled);
        }
        Some(GroupKey::NoTag) => {
            let tags = tags_of(task);
            if let Some(first) = tags.first() {
                changes.insert(
                    "tags".into(),
                    Value::from(tags.get(1..).unwrap_or_default().to_vec()),
                );
                untag = Some(first.clone());
            }
        }
        _ => {}
    }
    // Only what differs from the task as it is.
    changes.retain(|k, v| task.get(k).unwrap_or(&Value::Null) != v);
    if changes.is_empty() {
        return None;
    }
    let toast = Toast::DroppedColumn {
        evening: evening.filter(|_| changes.contains_key("evening")),
        day: day.filter(|_| changes.contains_key("start") || changes.contains_key("deadline")),
        no_date: no_date && (changes.contains_key("start") || changes.contains_key("deadline")),
        level: priority.filter(|_| changes.contains_key("priority")),
        tag: tag.filter(|_| changes.contains_key("tags")),
        untag: untag.filter(|_| changes.contains_key("tags")),
    };
    Some((changes, toast))
}

/// Task `t`'s tags, as it has them.
fn tags_of(t: &Obj) -> Vec<String> {
    t.get("tags")
        .and_then(Value::as_array)
        .map(|a| {
            a.iter()
                .filter_map(Value::as_str)
                .map(str::to_owned)
                .collect()
        })
        .unwrap_or_default()
}

/// `dayChanges`: what puts `t` on `date` (none: no date), keeping its time. One with only a
/// deadline: that's its date; a deadline before the new start moves along.
fn day_changes(t: &Obj, date: Option<&str>) -> Obj {
    let due = |k: &str| t.get(k).and_then(Value::as_object);
    let on = |d: &Obj, date: &str| {
        let mut d = d.clone();
        d.insert("date".into(), Value::from(date));
        Value::Object(d)
    };
    let date_is = |d: &Obj, date: &str| d.get("date").and_then(Value::as_str) == Some(date);
    let mut c = Obj::new();
    let (start, deadline) = (due("start"), due("deadline"));
    let Some(date) = date else {
        if start.is_some() || deadline.is_some() {
            for k in ["start", "deadline", "snoozedUntil"] {
                c.insert(k.into(), Value::Null);
            }
        }
        return c;
    };
    match (start, deadline) {
        (None, Some(d)) => {
            if !date_is(d, date) {
                c.insert("deadline".into(), on(d, date));
            }
        }
        _ => {
            if !start.is_some_and(|s| date_is(s, date)) {
                let fresh = one("time", Value::Null);
                c.insert("start".into(), on(start.unwrap_or(&fresh), date));
                c.insert("snoozedUntil".into(), Value::Null);
            }
            if let Some(d) = deadline
                && d.get("date")
                    .and_then(Value::as_str)
                    .is_some_and(|x| x < date)
            {
                c.insert("deadline".into(), on(d, date));
            }
        }
    }
    c
}

/// What a Move needs to take its target list's members itself ([`sharing::move_members`]).
pub(crate) struct People<'a>(
    pub(crate) &'a RefCell<BTreeMap<String, sharing::Outcome>>,
    pub(crate) &'a Rc<Bridge>,
);

/// The engine task; `wrote` gets the ids of the records written, also those written before a
/// failure (the screens read them again, and they're pushed). Ends with the action's inverse and
/// its toast when it wrote.
async fn run(
    engine: &Rc<Engine>,
    event: Event,
    at: &At<'_>,
    people: &People<'_>,
    wrote: &mut Vec<String>,
) -> Result<Option<(Back, Toast)>, String> {
    let engine = engine.as_ref();
    let mut event = event;
    let asked = match &event {
        Event::Restore { ids, .. } => ids.clone(),
        _ => Vec::new(),
    };
    if let Some(ids) = followed(&mut event) {
        ids_here(engine, ids).await.map_err(|e| e.to_string())?;
    }
    if let Event::DropDay { id, .. } | Event::Quick { id, .. } = &mut event {
        *id = id_here(engine, id).await.map_err(|e| e.to_string())?;
    }
    let done = match event {
        Event::Complete { now, ids } => {
            #[expect(clippy::cast_precision_loss, reason = "ms of a date, far below 2^53")]
            let now = now as f64;
            let mut back = Vec::new();
            for id in ids {
                let done = async {
                    let Some(before) = fields(engine, &id).await? else {
                        return Ok(());
                    };
                    if truthy(before.get("completedAt")) {
                        return Ok(());
                    }
                    back.push(close(engine, id, before, now, false, at.tz, wrote).await?);
                    Ok(())
                };
                if let Err(e) = done.await {
                    stopped(engine, back.len(), e)?;
                    break;
                }
            }
            let moved_on = match back.as_slice() {
                [(id, _, Some(_))] => Some(fields(engine, id).await.unwrap_or_default()),
                _ => None,
            };
            let toast = Toast::Done {
                count: back.len(),
                moved_on: moved_on.is_some(),
                next: moved_on
                    .flatten()
                    .and_then(|f| date_fact(&f, "start", at.today)),
            };
            (!back.is_empty()).then_some((Back::Complete(back), toast))
        }
        Event::Reopen { ids, .. } => {
            let mut changes = Vec::new();
            for id in ids {
                let done = fields(engine, &id)
                    .await?
                    .is_some_and(|f| truthy(f.get("completedAt")));
                if done {
                    changes.push((id, one("completedAt", Value::Null)));
                }
            }
            write(engine, changes, wrote).await?;
            // An untick offers no Undo, as on the web.
            None
        }
        Event::WontDo { now, ids, series } => {
            #[expect(clippy::cast_precision_loss, reason = "ms of a date, far below 2^53")]
            let now = now as f64;
            let (mut fields_back, mut back) = (Vec::new(), Vec::new());
            for id in ids {
                let done = async {
                    let Some(before) = fields(engine, &id).await? else {
                        return Ok(());
                    };
                    let task =
                        before.get("kind").and_then(Value::as_str).unwrap_or("task") == "task";
                    if !task || truthy(before.get("cancelled")) {
                        return Ok(());
                    }
                    // Each with what its Undo writes.
                    let (changes, undo) = if truthy(before.get("completedAt")) {
                        // Undo: done again, not won't do.
                        (
                            one("cancelled", Value::Bool(true)),
                            one("cancelled", Value::Bool(false)),
                        )
                    } else if series && truthy(before.get("repeat")) && truthy(before.get("start"))
                    {
                        let mut closed = one(
                            "completedAt",
                            Value::String(iso_string(now).map_err(|e| e.to_string())?),
                        );
                        closed.insert("cancelled".into(), Value::Bool(true));
                        // Undo: reopened (which ends the won't do).
                        (closed, one("completedAt", Value::Null))
                    } else {
                        back.push(close(engine, id, before, now, true, at.tz, wrote).await?);
                        return Ok(());
                    };
                    write(engine, vec![(id.clone(), changes)], wrote).await?;
                    fields_back.push((id, undo));
                    Ok(())
                };
                if let Err(e) = done.await {
                    stopped(engine, fields_back.len() + back.len(), e)?;
                    break;
                }
            }
            let moved_on = match (fields_back.as_slice(), back.as_slice()) {
                ([], [(id, _, Some(_))]) => Some(fields(engine, id).await.unwrap_or_default()),
                _ => None,
            };
            let toast = Toast::WontDo {
                count: fields_back.len() + back.len(),
                moved_on: moved_on.is_some(),
                next: moved_on
                    .flatten()
                    .and_then(|f| date_fact(&f, "start", at.today)),
            };
            (!fields_back.is_empty() || !back.is_empty())
                .then_some((Back::Closed(fields_back, back), toast))
        }
        Event::Skip { now, ids } => {
            #[expect(clippy::cast_precision_loss, reason = "ms of a date, far below 2^53")]
            let now = now as f64;
            let mut back = Vec::new();
            for id in ids {
                let done = async {
                    let Some(before) = fields(engine, &id).await? else {
                        return Ok(());
                    };
                    let task =
                        before.get("kind").and_then(Value::as_str).unwrap_or("task") == "task";
                    if !task || truthy(before.get("completedAt")) {
                        return Ok(());
                    }
                    // What it changes, as its Undo puts back; none: no next occurrence.
                    let Some(changes) =
                        skip_changes(&before, now, at.tz).map_err(|e| e.to_string())?
                    else {
                        return Ok(());
                    };
                    if skip_item(engine, &id, now, at.tz)
                        .await
                        .map_err(|e| e.to_string())?
                    {
                        wrote.push(id.clone());
                        back.push((
                            id,
                            as_was(
                                &before,
                                SKIP_BACK.iter().filter(|k| {
                                    changes.contains_key(**k)
                                        || (**k == "repeatEnd" && changes.contains_key("repeat"))
                                }),
                            ),
                        ));
                    }
                    Ok(())
                };
                if let Err(e) = done.await {
                    stopped(engine, back.len(), e)?;
                    break;
                }
            }
            let next = match back.as_slice() {
                [(id, _)] => fields(engine, id)
                    .await?
                    .and_then(|f| date_fact(&f, "start", at.today)),
                _ => None,
            };
            let count = back.len();
            (count > 0).then_some((Back::Fields(back), Toast::Skipped { count, next }))
        }
        Event::Trash { now, ids } => {
            #[expect(clippy::cast_precision_loss, reason = "ms of a date, far below 2^53")]
            let now = now as f64;
            let (mut gone, mut count) = (Vec::new(), 0);
            for id in ids {
                // A subtask whose parent was picked went along with it already.
                let done = async {
                    if fields(engine, &id).await?.is_some() {
                        let these = trash_tree(engine, &id, now)
                            .await
                            .map_err(|e| e.to_string())?;
                        wrote.extend(these.iter().cloned());
                        gone.extend(these);
                        count += 1;
                    }
                    Ok(())
                };
                if let Err(e) = done.await {
                    stopped(engine, count, e)?;
                    break;
                }
            }
            (!gone.is_empty()).then_some((Back::Trash(gone), Toast::Trashed { count }))
        }
        Event::Duplicate { ids, .. } => {
            let (mut made, mut files_left) = (Vec::new(), false);
            for id in ids {
                if fields(engine, &id).await?.is_none() {
                    continue;
                }
                // One that fails stops here; the copies made so far keep their Undo, as the
                // web's `allWithOneUndo` keeps the ones that worked.
                let (copy, left) = match duplicate_item(engine, &id, None).await {
                    Ok(made) => made,
                    Err(e) if made.is_empty() => return Err(e.to_string()),
                    Err(_) => break,
                };
                files_left |= left;
                let mut all = vec![copy.clone()];
                all.extend(
                    descendant_ids(engine, &copy)
                        .await
                        .map_err(|e| e.to_string())?,
                );
                wrote.extend(all.clone());
                made.push(all);
            }
            let count = made.len();
            (count > 0).then_some((Back::Created(made), Toast::Duplicated { count, files_left }))
        }
        Event::Restore { ids, .. } => {
            let (mut to, mut from, mut there) = (None, None, Vec::new());
            let mut came = BTreeSet::new();
            for id in parents_first(engine, ids).await? {
                match restore(engine, &id, &mut came, wrote).await {
                    Ok(None) => {}
                    Ok(Some(Restored { id: now, inbox })) => {
                        // (Or already there, taken along by its parent.)
                        if inbox.is_some() || came.contains(&now) {
                            to = to.or(inbox);
                            there.push(now);
                        }
                    }
                    // (Those back in their lists have no toast that would say something was done.)
                    Err(e) => {
                        stopped(engine, there.len(), e)?;
                        break;
                    }
                }
            }
            // By the ID it was asked for by, which another device's move may have changed.
            for id in asked {
                let now = id_here(engine, &id).await.map_err(|e| e.to_string())?;
                if from.is_none() && there.first() == Some(&now) {
                    from = Some(id);
                }
            }
            // Back in its list, a restore says nothing and offers no Undo, as on the web.
            to.map(|to| {
                let toast = Toast::RestoredToInbox {
                    count: there.len(),
                    to,
                    task: there.first().cloned(),
                    from,
                };
                (Back::Restored(there), toast)
            })
        }
        Event::Date { ids, start, .. } => {
            let reminder = default_reminder(engine).await.map_err(|e| e.to_string())?;
            let (mut updates, mut back) = (Vec::new(), Vec::new());
            for id in ids {
                let Some(task) = fields(engine, &id).await? else {
                    continue;
                };
                let changes = date_changes(&task, start.as_ref(), &reminder);
                back.push((id.clone(), as_was(&task, changes.keys())));
                updates.push((id, changes));
            }
            if updates.is_empty() {
                None
            } else {
                let ids: Vec<String> = updates.iter().map(|(id, _)| id.clone()).collect();
                update_items(engine, updates, true)
                    .await
                    .map_err(|e| e.to_string())?;
                wrote.extend(ids);
                let count = back.len();
                Some((Back::Fields(back), Toast::Dated { count }))
            }
        }
        Event::Move {
            ids,
            list_id,
            section,
            notebook,
            members,
            ..
        } => {
            // Those already there stay as they are.
            let mut tasks = Vec::new();
            for id in ids {
                if let Some((list, f)) = stored(engine, &id).await?
                    && (list != list_id || text(&f, "section") != section.as_deref())
                {
                    tasks.push((id, list, f));
                }
            }
            // To another list: without the shell's, that list's members, as the web's `moveTree`
            // takes them (`app.membersOf`); fetched first when they aren't known, and none moves
            // without them. Within its list none are needed.
            let members = match members {
                None if tasks.iter().any(|(_, list, _)| *list != list_id) => {
                    Some(sharing::move_members(people.0, engine, people.1, &list_id).await?)
                }
                given => given,
            };
            // Subtasks go along with their parent.
            let picked: BTreeSet<String> = tasks.iter().map(|(id, ..)| id.clone()).collect();
            let section = section.map_or(Value::Null, Value::String);
            let (mut sections, mut trees, mut count) = (Vec::new(), Vec::new(), 0);
            for (id, list, f) in tasks {
                let done = async {
                    if text(&f, "parent").is_some_and(|p| picked.contains(p)) {
                        return Ok(());
                    }
                    // One whose grandparent (or one further up) was picked went along with it
                    // already: moved to another list, it's gone.
                    if stored(engine, &id).await?.is_none() {
                        return Ok(());
                    }
                    let mut put = Obj::new();
                    put.insert("section".into(), section.clone());
                    // Within its list, only the section changes (the subtasks with it follow); the
                    // Undo puts back the sections of those that went (`sectionsBack`).
                    if list == list_id {
                        let updates = with_subtasks_along(engine, vec![(id, put)])
                            .await
                            .map_err(|e| e.to_string())?;
                        // (One picked along with a task it went with already: its section is the
                        // first one kept.)
                        let mut was: Vec<(String, Obj)> = Vec::new();
                        for (id, _) in &updates {
                            if !sections.iter().any(|(kept, _)| kept == id)
                                && let Some(f) = fields(engine, id).await?
                            {
                                was.push((id.clone(), as_was(&f, ["section"].iter())));
                            }
                        }
                        let ids: Vec<String> = updates.iter().map(|(id, _)| id.clone()).collect();
                        update_items(engine, updates, false)
                            .await
                            .map_err(|e| e.to_string())?;
                        wrote.extend(ids);
                        sections.extend(was);
                        count += 1;
                        return Ok(());
                    }
                    // (Kept before a failure that follows: it has moved all the same.)
                    let before = trees.len();
                    let to = MoveTo {
                        list: &list_id,
                        members: members.as_deref(),
                        notebook,
                    };
                    let moved = move_to(engine, (&id, list, &f), &to, put, &mut trees, wrote).await;
                    count += trees.len() - before;
                    moved?;
                    Ok(())
                };
                if let Err(e) = done.await {
                    stopped(engine, count, e)?;
                    break;
                }
            }
            let target = at.target.clone().unwrap_or_default();
            let toast = Toast::Moved {
                count,
                list: target.name,
                inbox: target.inbox,
                task: trees
                    .first()
                    .map(|t| t.copy.clone())
                    .or_else(|| sections.first().map(|(id, _)| id.clone())),
                within: trees.is_empty().then_some(MovedWithin {
                    name: target.section,
                    apart: target.apart,
                }),
                notebook: notebook && !trees.is_empty(),
                to: list_id,
            };
            match (sections.is_empty(), trees.is_empty()) {
                (true, true) => None,
                (false, true) => Some((Back::Fields(sections), toast)),
                (true, false) => Some((Back::Moved(trees), toast)),
                // Some within the list and some from others: both put back.
                (false, false) => Some((Back::Both(sections, trees), toast)),
            }
        }
        Event::Drop {
            now,
            id,
            list_id,
            part,
            place,
            with,
        } => {
            let (Some(shown), Some((list, task))) = (&at.shown, stored(engine, &id).await?) else {
                return Ok(None);
            };
            let Some(to) = place_index(&shown.tops, &id, &place) else {
                return Ok(None);
            };
            if list != list_id {
                return Ok(None);
            }
            // A subtask under its parent, let go among the tasks of the part it shows in: a task
            // of its own there (the web's `#droppedOut`).
            if text(&task, "parent").is_some() && !shown.apart.contains(&id) {
                let into = (shown, at.target.as_ref());
                let on = (list_id.as_str(), part.as_str(), now);
                return dropped_out(engine, &id, &task, on, into, to, wrote).await;
            }
            // Several selected: with it those of this list that are open rows of their own (the
            // web's `block`; an area's page shows other lists' tasks too, which stay). A subtask
            // shown apart goes alone (`#withOthers`), and into Pinned none goes along.
            let mut block: Vec<String> = Vec::new();
            if !with.is_empty() && text(&task, "parent").is_none() {
                for t in &shown.open {
                    if *t == id {
                        block.push(id.clone());
                    } else if with.contains(t)
                        && let Some((list, f)) = stored(engine, t).await?
                        && list == list_id
                        && (part != PINNED || text(&f, "parent").is_none())
                    {
                        block.push(t.clone());
                    }
                }
            }
            if block.len() > 1 && block.contains(&id) {
                let before = shown.tops.iter().filter(|t| **t != id).take(to as usize);
                let gone = before.filter(|t| block.contains(t)).count();
                let to = to.saturating_sub(u32::try_from(gone).unwrap_or(0));
                let updates = dropped_many(engine, &block, &part, shown, to, now).await?;
                write(engine, updates, wrote).await?;
                return Ok(None);
            }
            if part == PINNED {
                // Where it is already, or a completed one: nothing.
                let same = shown.tops.iter().position(|t| *t == id) == usize::try_from(to).ok();
                if same || truthy(task.get("completedAt")) {
                    return Ok(None);
                }
                let updates = pinned_places(engine, &shown.tops, &[id], to, now).await?;
                write(engine, updates, wrote).await?;
                return Ok(None);
            }
            let mut updates: Vec<(String, Obj)> = Vec::new();
            // A completed one takes its place even sorted, as the web's: it has it in manual order.
            if shown.sort == Sorting::Manual || truthy(task.get("completedAt")) {
                for (t, order) in placed(engine, &shown.tops, std::slice::from_ref(&id), to).await?
                {
                    updates.push((t, one("order", Value::String(order))));
                }
            }
            let section = part.strip_prefix("sec:");
            let mut changes = Obj::new();
            if text(&task, "section") != section {
                changes.insert("section".into(), section.map_or(Value::Null, Value::from));
            }
            if truthy(task.get("pinnedAt")) {
                changes.insert("pinnedAt".into(), Value::Null);
            }
            if truthy(task.get("completedAt")) {
                changes.insert("completedAt".into(), Value::Null);
            }
            // Sorted, a new place within its own part takes the neighbour's value; into another
            // part only the part's field changes (P5T0rBpB).
            let mut toast = None;
            if let Some(n) = neighbour(&shown.tops, &id, to)
                && let Some(n) = fields(engine, &n).await?
                && let Some((adopt, said)) = adopt(&task, &n, shown.sort, at.today)
            {
                let adopt = if matches!(said, Toast::DroppedDay { .. }) {
                    let reminder = default_reminder(engine).await.map_err(|e| e.to_string())?;
                    when::written(&when::as_viewed(&task), adopt, &reminder)
                } else {
                    adopt
                };
                changes.extend(adopt);
                toast = Some(said);
            }
            let back = toast.map(|t| {
                (
                    Back::Fields(vec![(id.clone(), as_was(&task, changes.keys()))]),
                    t,
                )
            });
            if !changes.is_empty() {
                match updates.iter_mut().find(|(t, _)| *t == id) {
                    Some((_, own)) => own.extend(changes),
                    None => updates.push((id, changes)),
                }
            }
            write(engine, updates, wrote).await?;
            back
        }
        Event::Reschedule { to, .. } => {
            let date = match to {
                RescheduleTo::Today => at.today.to_owned(),
                RescheduleTo::Tomorrow => add_days(at.today, 1.0),
                RescheduleTo::NextWeek => when::next_weekday(1, at.today),
                RescheduleTo::On(date) => date,
            };
            let (mut updates, mut back) = (Vec::new(), Vec::new());
            for id in &at.overdue {
                let Some(task) = fields(engine, id).await? else {
                    continue;
                };
                let Some(changes) = rescheduled(&task, &date, at.today) else {
                    continue;
                };
                back.push((id.clone(), as_was(&task, changes.keys())));
                updates.push((id.clone(), changes));
            }
            if updates.is_empty() {
                None
            } else {
                let count = updates.len();
                write(engine, updates, wrote).await?;
                let day = fact_on(&date, None, at.today);
                Some((Back::Fields(back), Toast::Rescheduled { count, day }))
            }
        }
        Event::DropDay { id, day, .. } => {
            let Some(task) = fields(engine, &id).await? else {
                return Ok(None);
            };
            // A note takes no date from Upcoming's groups (`groupChanges`); Browse's Today and
            // Tomorrow give it one (`#quickDropped`).
            let upcoming = !matches!(day, DropDay::Today | DropDay::Tomorrow);
            if upcoming && text(&task, "kind") == Some("note") {
                return Ok(None);
            }
            let date = match day {
                DropDay::Today => Some(at.today.to_owned()),
                DropDay::Tomorrow => Some(add_days(at.today, 1.0)),
                DropDay::On(date) => Some(date),
                DropDay::Later => {
                    let week = add_days(at.today, 6.0);
                    let on = when_obj(&task, at.today)
                        .and_then(|d| d.get("date").and_then(Value::as_str).map(str::to_owned));
                    if on.is_some_and(|d| d > week) {
                        return Ok(None);
                    }
                    Some(add_days(at.today, 7.0))
                }
                DropDay::None => None,
            };
            dropped_on(engine, id, &task, date, at.today, wrote).await?
        }
        Event::DropToday { id, to, .. } => {
            let Some(task) = fields(engine, &id).await? else {
                return Ok(None);
            };
            let today = at.today;
            let note = text(&task, "kind") == Some("note");
            // The part Today shows it in: Pinned, Overdue, This Evening, its list's.
            let part = today_screen::part_of(&task, today);
            let (overdue, evening) = (
                part == today_screen::Part::Overdue,
                part == today_screen::Part::Evening,
            );
            let mut changes = Obj::new();
            let mut into = None;
            let mut day = false;
            match to {
                TodayDrop::Evening => {
                    if note || evening {
                        return Ok(None);
                    }
                    changes.insert("evening".into(), Value::Bool(true));
                    into = Some(true);
                    let on = task
                        .get("start")
                        .and_then(|s| s.get("date"))
                        .and_then(Value::as_str);
                    if on != Some(today) {
                        changes.extend(day_changes(&task, Some(today)));
                        day = true;
                    }
                }
                TodayDrop::List(_) => {
                    if evening {
                        changes.insert("evening".into(), Value::Bool(false));
                        into = Some(false);
                    }
                    if overdue && !note {
                        changes.extend(day_changes(&task, Some(today)));
                        day = true;
                    }
                }
            }
            if changes.is_empty() {
                return Ok(None);
            }
            let reminder = default_reminder(engine).await.map_err(|e| e.to_string())?;
            let changes = when::written(&when::as_viewed(&task), changes, &reminder);
            let back = Back::Fields(vec![(id.clone(), as_was(&task, changes.keys()))]);
            let day = day.then(|| fact_on(today, None, today)).flatten();
            write(engine, vec![(id, changes)], wrote).await?;
            Some((back, Toast::DroppedToday { evening: into, day }))
        }
        Event::DropColumn {
            id, from, to, with, ..
        } if !with.is_empty() => {
            let (mut updates, mut back, mut said) = (Vec::new(), Vec::new(), None);
            for id in std::iter::once(id).chain(with) {
                let Some(task) = fields(engine, &id).await? else {
                    continue;
                };
                if truthy(task.get("completedAt")) {
                    continue;
                }
                let Some((changes, toast)) = column_changes(&task, &from, &to, at.today) else {
                    continue;
                };
                let changes = if changes.contains_key("start") || changes.contains_key("deadline") {
                    let reminder = default_reminder(engine).await.map_err(|e| e.to_string())?;
                    when::written(&when::as_viewed(&task), changes, &reminder)
                } else {
                    changes
                };
                said.get_or_insert(toast);
                back.push((id.clone(), as_was(&task, changes.keys())));
                updates.push((id, changes));
            }
            let Some(toast) = said else {
                return Ok(None);
            };
            write(engine, updates, wrote).await?;
            Some((Back::Fields(back), toast))
        }
        Event::DropColumn { id, from, to, .. } => {
            let Some(task) = fields(engine, &id).await? else {
                return Ok(None);
            };
            let (mut changes, mut toast) = column_changes(&task, &from, &to, at.today)
                .map_or((Obj::new(), None), |(c, t)| (c, Some(t)));
            if let Some(place) = &at.column
                && place.moved
            {
                let prev = match &place.prev {
                    Some(p) => fields(engine, p).await?,
                    None => None,
                };
                let next = match &place.next {
                    Some(n) => fields(engine, n).await?,
                    None => None,
                };
                // A new place in its own column takes the neighbour's value while it stays in it
                // (This Evening's takes none).
                if from == to
                    && to != ColumnKey::Evening
                    && let Some(n) = prev.as_ref().or(next.as_ref())
                    && let Some((adopt, said)) = adopt(&task, n, place.sort, at.today)
                {
                    let mut after = task.clone();
                    after.extend(adopt.clone());
                    let (was, now) = (
                        group_key(&task, place.group, at.today),
                        group_key(&after, place.group, at.today),
                    );
                    if same_group(&was, &now) {
                        changes.extend(adopt);
                        toast = Some(said);
                    }
                }
                // Sorted by hand: between its neighbours of its own list.
                if place.sort == Sorting::Manual {
                    let own = |t: &Option<Obj>| {
                        t.clone().filter(|t| t.get("listId") == task.get("listId"))
                    };
                    let (mut before, mut after) = (own(&prev), own(&next));
                    if place.dir == Dir::Desc {
                        std::mem::swap(&mut before, &mut after);
                    }
                    let order = |t: &Option<Obj>| {
                        t.as_ref().and_then(|t| text(t, "order").map(str::to_owned))
                    };
                    if (before.is_some() || after.is_some())
                        && let Ok(o) =
                            order_between(order(&before).as_deref(), order(&after).as_deref())
                    {
                        changes.insert("order".into(), Value::String(o));
                    }
                }
            }
            changes.retain(|k, v| task.get(k).unwrap_or(&Value::Null) != v);
            if changes.is_empty() {
                return Ok(None);
            }
            let changes = if changes.contains_key("start") || changes.contains_key("deadline") {
                let reminder = default_reminder(engine).await.map_err(|e| e.to_string())?;
                when::written(&when::as_viewed(&task), changes, &reminder)
            } else {
                changes
            };
            let back = toast.map(|t| {
                (
                    Back::Fields(vec![(id.clone(), as_was(&task, changes.keys()))]),
                    t,
                )
            });
            write(engine, vec![(id, changes)], wrote).await?;
            back
        }
        Event::Pin { now, ids } => {
            let mut tasks = Vec::new();
            for id in ids {
                if let Some(f) = fields(engine, &id).await? {
                    tasks.push((id, f));
                }
            }
            // All pinned: Pin unpins them; else every one is pinned now (the pinned ones too, as
            // the web's `onpin` does: they keep their order among themselves by this time).
            let unpinned = tasks.iter().all(|(_, f)| truthy(f.get("pinnedAt")));
            #[expect(clippy::cast_precision_loss, reason = "ms of a date, far below 2^53")]
            let at = if unpinned {
                Value::Null
            } else {
                Value::String(iso_string(now as f64).map_err(|e| e.to_string())?)
            };
            let back = was_of(&tasks, "pinnedAt");
            let changes = tasks
                .into_iter()
                .map(|(id, _)| (id, one("pinnedAt", at.clone())));
            write(engine, changes.collect(), wrote).await?;
            let count = back.len();
            (count > 0).then_some((Back::Fields(back), Toast::Pinned { count, unpinned }))
        }
        Event::Unnest { .. } => {
            let Unnest { writes, parent } = &at.unnest;
            let (count, parent) = (writes.len(), parent.clone());
            let mut back = Vec::new();
            let mut changes = Vec::new();
            for (id, c, was) in writes {
                back.push((id.clone(), was.clone()));
                changes.push((id.clone(), c.clone()));
            }
            write(engine, changes, wrote).await?;
            (count > 0).then_some((
                Back::Fields(back),
                Toast::Unnested {
                    count,
                    under: parent,
                },
            ))
        }
        Event::Quick { id, to, .. } => {
            let Some(task) = fields(engine, &id).await? else {
                return Ok(None);
            };
            // A day, a note's too: Quick edit isn't Upcoming's groups (`#quickDropped`).
            if let Some(date) = quick_date(&to, at.today) {
                return dropped_on(engine, id, &task, date, at.today, wrote).await;
            }
            let Some(priority) = to.strip_prefix('p').and_then(|p| p.parse::<u64>().ok()) else {
                return Ok(None);
            };
            if task.get("priority").and_then(Value::as_u64).unwrap_or(0) == priority.min(3) {
                return Ok(None);
            }
            let back = Back::Fields(vec![(id.clone(), as_was(&task, ["priority"].iter()))]);
            let level = priority.min(3);
            write(
                engine,
                vec![(id, one("priority", Value::from(level)))],
                wrote,
            )
            .await?;
            Some((back, Toast::DroppedPriority { level }))
        }
        Event::Priority { ids, priority, .. } => {
            let mut tasks = Vec::new();
            for id in ids {
                if let Some(f) = fields(engine, &id).await? {
                    tasks.push((id, f));
                }
            }
            let back = was_of(&tasks, "priority");
            let changes = tasks
                .into_iter()
                .map(|(id, _)| (id, one("priority", Value::from(priority.min(3)))));
            write(engine, changes.collect(), wrote).await?;
            let count = back.len();
            (count > 0).then_some((Back::Fields(back), Toast::Prioritized { count }))
        }
        Event::Kind {
            ids,
            kind,
            notebooks,
            ..
        } => {
            // `convertible`: open ones of the other kind; a note in a notebook stays one.
            let mut tasks = Vec::new();
            for id in ids {
                if let Some((list, f)) = stored(engine, &id).await?
                    // (A kind this version doesn't know stays as it is.)
                    && matches!(text(&f, "kind").unwrap_or("task"), k @ ("task" | "note") if k != kind.name())
                    && !truthy(f.get("completedAt"))
                    && !(kind == ItemKind::Task && notebooks.contains(&list))
                {
                    tasks.push((id, f));
                }
            }
            let back = was_of(&tasks, "kind");
            let changes = tasks
                .into_iter()
                .map(|(id, _)| (id, one("kind", Value::from(kind.name()))));
            write(engine, changes.collect(), wrote).await?;
            let count = back.len();
            (count > 0).then_some((Back::Fields(back), Toast::Kinded { count, into: kind }))
        }
        Event::When { ids, edit, .. } => {
            let reminder = default_reminder(engine).await.map_err(|e| e.to_string())?;
            let (mut updates, mut back) = (Vec::new(), Vec::new());
            for id in ids {
                let Some(stored) = fields(engine, &id).await? else {
                    continue;
                };
                let task = when::as_viewed(&stored);
                let changes = match &at.typed {
                    Some(typed) => when::typed_changes(&task, typed, at.today),
                    None => when::changes(&task, &edit, at.today),
                };
                if let Some(changes) = changes {
                    let changes = when::written(&task, changes, &reminder);
                    // `repeatEnd` goes with `repeat`, or writing the rule back would clear its end.
                    let end = changes.contains_key("repeat").then_some("repeatEnd");
                    let keys = changes.keys().map(String::as_str).chain(end);
                    back.push((id.clone(), as_was(&stored, keys)));
                    updates.push((id, changes));
                }
            }
            write(engine, updates, wrote).await?;
            let count = back.len();
            (count > 0).then_some((Back::Fields(back), Toast::Dated { count }))
        }
        Event::RenameTag { from, to, .. } => {
            let to = clean_tag_name(&to);
            if to.is_empty() || to == from {
                return Ok(None);
            }
            let (mut updates, mut back) = (Vec::new(), Vec::new());
            for (id, f) in tagged_tasks(engine, &from).await? {
                if let Some(tags) = rename_tags(&strings(&f, "tags"), &from, &to) {
                    updates.push((id.clone(), one("tags", Value::from(tags))));
                    back.push((
                        id,
                        one(
                            "tags",
                            f.get("tags")
                                .cloned()
                                .unwrap_or_else(|| Value::Array(Vec::new())),
                        ),
                    ));
                }
            }
            let count = updates.len();
            write(engine, updates, wrote).await?;
            let colors =
                change_tag_colors(engine, |now| rename_colors(now, &from, &to), wrote).await?;
            Some((
                Back::Tags(back, colors),
                Toast::TagRenamed { count, name: to },
            ))
        }
        Event::ColorTag { tag, color, .. } => {
            let key = tag_key(&tag);
            let color = color.filter(|c| !c.is_empty());
            let set = |now: &Obj| {
                let mut colors = now.clone();
                colors.remove(&key);
                if let Some(color) = &color {
                    colors.insert(key.clone(), Value::String(color.clone()));
                }
                colors
            };
            change_tag_colors(engine, set, wrote).await?;
            None
        }
        Event::RemoveTag { tag, .. } => {
            let key = tag_key(&tag);
            let (mut updates, mut back) = (Vec::new(), Vec::new());
            for (id, f) in tagged_tasks(engine, &tag).await? {
                let tags = strings(&f, "tags");
                if tags.iter().any(|x| tag_key(x) == key) {
                    let kept: Vec<String> =
                        tags.into_iter().filter(|x| tag_key(x) != key).collect();
                    updates.push((id.clone(), one("tags", Value::from(kept))));
                    back.push((
                        id,
                        one(
                            "tags",
                            f.get("tags")
                                .cloned()
                                .unwrap_or_else(|| Value::Array(Vec::new())),
                        ),
                    ));
                }
            }
            let count = updates.len();
            write(engine, updates, wrote).await?;
            Some((Back::Tags(back, None), Toast::TagRemoved { count }))
        }
        Event::Tag { ids, tag, add, .. } => {
            // As the sheet makes it of what's typed: never an empty or too long tag.
            let tag = crate::screens::tag_picker::typed(&tag);
            if tag.is_empty() {
                return Ok(None);
            }
            let mut changes = Vec::new();
            for id in ids {
                if let Some(f) = fields(engine, &id).await?
                    && let Some(tags) = tagged(&f, &tag, add)
                {
                    changes.push((id, one("tags", Value::from(tags))));
                }
            }
            write(engine, changes, wrote).await?;
            // No toast or Undo, as on the web.
            None
        }
        Event::Assign { ids, assignee, .. } => {
            let to = assignee.map_or(Value::Null, Value::String);
            let mut changes = Vec::new();
            for id in ids {
                if let Some(f) = fields(engine, &id).await?
                    && f.get("assignee").unwrap_or(&Value::Null) != &to
                {
                    changes.push((id, one("assignee", to.clone())));
                }
            }
            write(engine, changes, wrote).await?;
            // No toast or Undo, as on the web.
            None
        }
        Event::ToRoutine { now, id } => {
            #[expect(clippy::cast_precision_loss, reason = "ms of a date, far below 2^53")]
            let now = now as f64;
            make_routine(engine, &id, now, at, wrote)
                .await?
                .map(|(routine, gone)| (Back::Routine(routine, gone), Toast::RoutineMade))
        }
        // Handled by `undo`.
        Event::Undo { .. } => None,
    };
    Ok(done)
}

/// [`Event::ToRoutine`]: the routine made of task `id`, and the ids trashed for it.
async fn make_routine(
    engine: &Engine,
    id: &str,
    now: f64,
    at: &At<'_>,
    wrote: &mut Vec<String>,
) -> Result<Option<(String, Vec<String>)>, String> {
    let Some(task) = fields(engine, id).await? else {
        return Ok(None);
    };
    let Some(repeat) = task.get("repeat").filter(|r| routine_like(Some(r))) else {
        return Ok(None);
    };
    let order = order_between(at.last_routine.as_deref(), None).map_err(|e| e.to_string())?;
    let mut values = Obj::new();
    values.insert(
        "name".into(),
        task.get("title").cloned().unwrap_or_else(|| "".into()),
    );
    values.insert("kind".into(), "build".into());
    values.insert("often".into(), often_for(repeat));
    values.insert("amount".into(), Value::Null);
    values.insert("reminders".into(), Value::Array(Vec::new()));
    values.insert("order".into(), order.into());
    values.insert("startDate".into(), at.today.into());
    let routine = create_habit(engine, &values, None)
        .await
        .map_err(|e| e.to_string())?;
    wrote.push(routine.clone());
    let key = engine.id_key().await.map_err(|e| e.to_string())?;
    wrote.push(record_ids::habit_prefs(key.as_slice(), &routine).map_err(|e| e.to_string())?);
    match trash_tree(engine, id, now).await {
        Ok(gone) => {
            wrote.extend(gone.iter().cloned());
            Ok(Some((routine, gone)))
        }
        // The task stays, so its routine doesn't: never both.
        Err(e) => {
            trash_routine(engine, &routine, now).await?;
            Err(e.to_string())
        }
    }
}

/// Puts a routine into the trash (`unmake`).
async fn trash_routine(engine: &Engine, id: &str, now: f64) -> Result<(), String> {
    let at = iso_string(now).map_err(|e| e.to_string())?;
    update_habit(engine, id, &one("deletedAt", at.into()))
        .await
        .map_err(|e| e.to_string())
}

/// Closes a task (`cancelled`: as won't do), a repeating one moved on: what its Undo puts back.
async fn close(
    engine: &Engine,
    id: String,
    before: Obj,
    now: f64,
    cancelled: bool,
    tz: &Tz,
    wrote: &mut Vec<String>,
) -> Result<(String, Obj, Option<String>), String> {
    let copy = complete_item(engine, &id, now, cancelled, tz)
        .await
        .map_err(|e| e.to_string())?;
    wrote.push(id.clone());
    wrote.extend(copy.clone());
    // What `undo_complete` puts back, when it moved on; else nothing.
    let kept = if copy.is_some() {
        // One it hasn't got too, so that one set since is known (`still_left`).
        as_was(&before, COMPLETE_BACK.iter())
    } else {
        Obj::new()
    };
    Ok((id, kept, copy))
}

/// A task of a bulk action failed after `done` others were written: those keep their toast and
/// Undo, and the action stops there (as Duplicate does). The first one failing is the action's
/// error.
fn stopped(engine: &Engine, done: usize, error: String) -> Result<(), String> {
    if done == 0 {
        return Err(error);
    }
    engine
        .shell
        .warn(&format!("a bulk action stopped after {done}: {error}"));
    Ok(())
}

/// The fields a repeating task's Done changes, as `undo_complete` puts them back.
const COMPLETE_BACK: [&str; 6] = [
    "start",
    "deadline",
    "repeat",
    "repeatEnd",
    "snoozedUntil",
    "checklist",
];

/// What a Skip's Undo puts back, as the web's `skip` does: the dates and the rule, never
/// `occurrence` (its merge would move the task on again, as `undo_complete` knows) nor the
/// checklist (written whole, it would drop lines edited since). `repeatEnd` goes with `repeat`,
/// or writing the rule alone would clear its end.
const SKIP_BACK: [&str; 4] = ["start", "deadline", "repeat", "repeatEnd"];

/// What a move to another list may change on a copy, as its Undo puts back.
const MOVE_BACK: [&str; 4] = ["section", "kind", "assignee", "assignedBy"];

/// Each task's `key` as it is, to be written back.
fn was_of(tasks: &[(String, Obj)], key: &str) -> Vec<(String, Obj)> {
    tasks
        .iter()
        .map(|(id, f)| (id.clone(), as_was(f, [key].iter())))
        .collect()
}

/// `task`'s `keys` as they are (missing: null), to be written back with [`to_write`].
pub(crate) fn as_was<'k>(
    task: &Obj,
    keys: impl Iterator<Item = &'k (impl AsRef<str> + 'k + ?Sized)>,
) -> Obj {
    keys.map(|k| {
        let k = k.as_ref();
        (k.to_owned(), task.get(k).cloned().unwrap_or(Value::Null))
    })
    .collect()
}

/// Fields read with [`as_was`], as they're written: one the task didn't have gets its empty value
/// where it has one, else null.
pub(crate) fn to_write(mut was: Obj) -> Obj {
    for (key, value) in &mut was {
        if value.is_null()
            && let Some(empty) = empty(key)
        {
            *value = empty;
        }
    }
    was
}

/// The empty value of a task's field `key`. None for one whose empty value is null.
fn empty(key: &str) -> Option<Value> {
    ensydo_types::payload::empty_value("item", key)
}

/// A task's fields as stored where it is now, in the trash too.
async fn fields_here(engine: &Engine, id: &str) -> Result<Option<Obj>, String> {
    let id = id_here(engine, id).await.map_err(|e| e.to_string())?;
    let record = engine.storage.get(&id).await.map_err(|e| e.to_string())?;
    Ok(record
        .and_then(|r| r.payload)
        .and_then(|p| p.get("fields").and_then(Value::as_object).cloned()))
}

/// The fields `back` puts back, as the action that has just ended left them. One that can't be
/// read is left out: its Undo then puts back everything.
async fn left_by(engine: &Engine, back: &Back) -> Left {
    let (fields, done, trees) = match back {
        Back::Fields(f) | Back::Tags(f, _) => (f.as_slice(), &[][..], &[][..]),
        Back::Both(f, trees) => (f.as_slice(), &[][..], trees.as_slice()),
        Back::Closed(f, done) => (f.as_slice(), done.as_slice(), &[][..]),
        Back::Complete(done) => (&[][..], done.as_slice(), &[][..]),
        Back::Moved(trees) => (&[][..], &[][..], trees.as_slice()),
        Back::Trash(_) | Back::Restored(_) | Back::Created(_) | Back::Routine(..) => {
            return Left::new();
        }
    };
    let done = done.iter().map(|(id, was, _)| (id, was));
    let moved = trees.iter().flat_map(|t| &t.was).map(|(id, was)| (id, was));
    let mut left = Left::new();
    for (id, was) in fields
        .iter()
        .map(|(id, was)| (id, was))
        .chain(done)
        .chain(moved)
    {
        if let Ok(Some(now)) = fields_here(engine, id).await {
            left.insert(id.clone(), as_was(&now, was.keys()));
        }
    }
    left
}

/// `back` without what was changed again since the action (on another device, say), which its
/// Undo leaves alone.
async fn still_left(engine: &Engine, back: Back, left: &Left) -> Result<Back, String> {
    let fields = async |fields: Vec<(String, Obj)>| {
        let mut kept = Vec::with_capacity(fields.len());
        for (id, was) in fields {
            let was = match (left.get(&id), fields_here(engine, &id).await?) {
                (Some(left), Some(now)) => not_changed_since(was, left, &now),
                // Deleted for good since: the others' Undo goes on.
                (Some(_), None) => continue,
                _ => was,
            };
            if !was.is_empty() {
                kept.push((id, was));
            }
        }
        Ok::<_, String>(kept)
    };
    let done = async |done: Vec<(String, Obj, Option<String>)>| {
        let mut kept = Vec::with_capacity(done.len());
        for (id, was, copy) in done {
            let was = match (left.get(&id), fields_here(engine, &id).await?) {
                (Some(left), Some(now)) => {
                    // `undo_complete` clears what isn't given: what stays is given as it is now.
                    // The checklist it merges by line itself.
                    let checklist = was.get("checklist").cloned();
                    let mut all = as_was(&now, was.keys());
                    all.extend(not_changed_since(was, left, &now));
                    all.extend(checklist.map(|c| ("checklist".to_owned(), c)));
                    all
                }
                (Some(_), None) => continue,
                _ => was,
            };
            kept.push((id, was, copy));
        }
        Ok::<_, String>(kept)
    };
    let trees = async |mut trees: Vec<Tree>| {
        for (id, was) in trees.iter_mut().flat_map(|t| &mut t.was) {
            if let (Some(left), Some(now)) = (left.get(id), fields_here(engine, id).await?) {
                let changed = |key: &str| !same(left, &now, key);
                // Not its section: one of the list it's moved back out of.
                if changed("kind") {
                    was.remove("kind");
                }
                if changed("assignee") {
                    was.remove("assignee");
                    was.remove("assignedBy");
                }
            }
        }
        Ok::<_, String>(trees)
    };
    Ok(match back {
        Back::Fields(f) => Back::Fields(fields(f).await?),
        Back::Both(f, t) => Back::Both(fields(f).await?, trees(t).await?),
        Back::Moved(t) => Back::Moved(trees(t).await?),
        Back::Tags(f, colors) => Back::Tags(fields(f).await?, colors),
        Back::Closed(f, d) => Back::Closed(fields(f).await?, done(d).await?),
        Back::Complete(d) => Back::Complete(done(d).await?),
        Back::Trash(_) | Back::Restored(_) | Back::Created(_) | Back::Routine(..) => back,
    })
}

/// Whether field `key` is the same in both (missing or null: its empty value).
fn same(a: &Obj, b: &Obj, key: &str) -> bool {
    let of = |task: &Obj| {
        let value = task.get(key).filter(|v| !v.is_null()).cloned();
        value.or_else(|| empty(key))
    };
    of(a) == of(b)
}

/// Of the fields `was` (before an action), those to put back: the ones that are `now` still as
/// the action `left` them. Tags changed since keep that change: only the action's own is taken
/// back.
fn not_changed_since(was: Obj, left: &Obj, now: &Obj) -> Obj {
    let changed = |key: &str| !same(left, now, key);
    // Writing a rule without its end would clear that one: they go together.
    let rule = changed("repeat") || (left.contains_key("repeatEnd") && changed("repeatEnd"));
    let start = was.contains_key("start") && changed("start");
    was.into_iter()
        .filter_map(|(key, was)| match key.as_str() {
            "tags" if changed("tags") => {
                let before = strings(&one("tags", was), "tags");
                let (left, mut tags) = (strings(left, "tags"), strings(now, "tags"));
                let has =
                    |tags: &[String], tag: &str| tags.iter().any(|t| tag_key(t) == tag_key(tag));
                tags.retain(|t| has(&before, t) || !has(&left, t));
                for tag in before {
                    if !has(&left, &tag) && !has(&tags, &tag) {
                        tags.push(tag);
                    }
                }
                Some((key, Value::from(tags)))
            }
            "repeat" | "repeatEnd" => (!rule).then_some((key, was)),
            // A date that stays keeps what it came with.
            "reminders" | "someday" | "evening" | "snoozedUntil" if start => None,
            _ => (!changed(&key)).then_some((key, was)),
        })
        .collect()
}

/// Puts back what an action did, from its inverse; `wrote` gets the records written.
async fn undo(
    engine: &Rc<Engine>,
    back: Back,
    now: f64,
    people: &People<'_>,
    wrote: &mut Vec<String>,
) -> Result<(), String> {
    let engine = engine.as_ref();
    match back {
        Back::Complete(tasks) => complete_back(engine, tasks, wrote).await,
        Back::Closed(fields, tasks) => {
            put_back(engine, fields, wrote).await?;
            complete_back(engine, tasks, wrote).await
        }
        Back::Trash(ids) => untrash(engine, ids, false, wrote).await,
        Back::Restored(ids) => {
            // Its subtasks too, as Delete's: one that came along out of the trash was hidden with
            // the deleted list, and would be left loose in the Inbox. Those in the trash stay.
            // One deleted for good since is passed over; with none left, its error is the answer.
            let (mut any, mut gone) = (false, None);
            for id in ids {
                match trash_tree(engine, &id, now).await {
                    Ok(trashed) => {
                        wrote.extend(trashed);
                        any = true;
                    }
                    Err(e) if is_there(engine, &id).await? => return Err(e.to_string()),
                    Err(e) => gone = gone.or(Some(e.to_string())),
                }
            }
            match gone {
                Some(e) if !any => Err(e),
                _ => Ok(()),
            }
        }
        Back::Routine(routine, ids) => {
            // The task first: if the rest fails, nothing is missing. Gone for good itself, its
            // routine is all that's left of it and stays.
            untrash(engine, ids, true, wrote).await?;
            trash_routine(engine, &routine, now).await?;
            wrote.push(routine);
            Ok(())
        }
        Back::Fields(fields) => put_back(engine, fields, wrote).await,
        Back::Created(copies) => {
            for made in copies {
                take_back_copy(engine, &made)
                    .await
                    .map_err(|e| e.to_string())?;
                wrote.extend(made);
            }
            Ok(())
        }
        Back::Tags(fields, colors) => {
            put_back(engine, fields, wrote).await?;
            match colors {
                Some((before, after)) => {
                    let back = |now: &Obj| colors_back(now, &before, &after);
                    change_tag_colors(engine, back, wrote).await.map(|_| ())
                }
                None => Ok(()),
            }
        }
        Back::Moved(trees) => move_back(engine, trees, people, wrote).await,
        Back::Both(fields, trees) => {
            trees_go_back(engine, &trees)?;
            put_back(engine, fields, wrote).await?;
            move_back(engine, trees, people, wrote).await
        }
    }
}

/// Whether a task is still there, in another list say, and not deleted for good. One that can't be
/// read is there.
async fn is_there(engine: &Engine, id: &str) -> Result<bool, String> {
    let id = id_here(engine, id).await.map_err(|e| e.to_string())?;
    let found = engine.storage.get(&id).await;
    Ok(found.map_err(|e| e.to_string())?.is_some())
}

/// Takes tasks out of the trash again, in one write: all or none of them. Those deleted for good
/// since are left out, which is looked for only once the write has failed; with none left, or when
/// it failed for another reason, the error is the write's. So it is with `first` when the first of
/// them is gone: the others are its subtasks.
async fn untrash(
    engine: &Engine,
    mut ids: Vec<String>,
    first: bool,
    wrote: &mut Vec<String>,
) -> Result<(), String> {
    loop {
        let restore = ids
            .iter()
            .map(|id| (id.clone(), one("deletedAt", Value::Null)))
            .collect();
        let Err(failed) = put_back(engine, restore, wrote).await else {
            return Ok(());
        };
        let mut left = Vec::with_capacity(ids.len());
        for id in &ids {
            if is_there(engine, id).await? {
                left.push(id.clone());
            }
        }
        let none = left.is_empty() || first && left.first() != ids.first();
        if none || left.len() == ids.len() {
            return Err(failed);
        }
        ids = left;
    }
}

/// Undoes a Done (or a Won't do closed as one): the plain ones reopened, in one write, then
/// each that moved on put back by the kernel's `undo_complete`.
async fn complete_back(
    engine: &Engine,
    tasks: Vec<(String, Obj, Option<String>)>,
    wrote: &mut Vec<String>,
) -> Result<(), String> {
    // The plain ones first, in one write; then each that moved on.
    let (moved_on, plain): (Vec<_>, Vec<_>) =
        tasks.into_iter().partition(|(_, _, copy)| copy.is_some());
    let reopen = plain
        .into_iter()
        .map(|(id, ..)| {
            let mut c = Obj::new();
            c.insert("completedAt".into(), Value::Null);
            (id, c)
        })
        .collect();
    put_back(engine, reopen, wrote).await?;
    for (id, before, copy) in moved_on.into_iter().rev() {
        let Some(copy) = copy else { continue };
        let id = id_here(engine, &id).await.map_err(|e| e.to_string())?;
        undo_complete(engine, &id, &before, &copy)
            .await
            .map_err(|e| e.to_string())?;
        wrote.push(id);
        wrote.push(copy);
    }
    Ok(())
}

/// Writes `updates` ([`to_write`]; no subtasks along), in one write.
async fn put_back(
    engine: &Engine,
    updates: Vec<(String, Obj)>,
    wrote: &mut Vec<String>,
) -> Result<(), String> {
    if updates.is_empty() {
        return Ok(());
    }
    let now = engine.shell.wall();
    updates
        .iter()
        .try_for_each(|(_, was)| goes_back(was, now))?;
    let mut ids: Vec<String> = updates.iter().map(|(id, _)| id.clone()).collect();
    // What's read again is each where it is now.
    ids_here(engine, &mut ids)
        .await
        .map_err(|e| e.to_string())?;
    let updates = updates.into_iter().map(|(id, was)| (id, to_write(was)));
    update_items_checked(engine, updates.collect(), false, None)
        .await
        .map_err(|e| e.to_string())?;
    wrote.extend(ids);
    Ok(())
}

/// Where [`move_to`] moves a task.
pub(crate) struct MoveTo<'a> {
    /// The list.
    pub(crate) list: &'a str,
    /// Its members, whom a task may stay assigned to.
    pub(crate) members: Option<&'a [String]>,
    /// It's a notebook: a task becomes a note there (1Gbh2nbZ).
    pub(crate) notebook: bool,
}

/// The ids of the comments on `tasks`: a move takes them along under new ids, and a screen shows
/// only what it's told of. (Can't be read: they show with the next read of everything; the move
/// itself is done.)
async fn comments_on(engine: &Engine, tasks: Vec<String>) -> Vec<String> {
    let comments = comments_of(engine, &tasks, None).await.unwrap_or_default();
    comments.into_iter().map(|c| c.id).collect()
}

/// Moves task `id` of list `list` (its fields: `f`) to another list with its subtasks, then
/// writes `put` on the copy. `trees` gets what its Undo needs as soon as it has moved, also when
/// what follows fails.
pub(crate) async fn move_to(
    engine: &Engine,
    (id, list, f): (&str, String, &Obj),
    to: &MoveTo<'_>,
    put: Obj,
    trees: &mut Vec<Tree>,
    wrote: &mut Vec<String>,
) -> Result<(), String> {
    // What the Undo puts back on each copy: read before the originals are gone.
    let mut was = BTreeMap::new();
    let along = descendant_ids(engine, id).await;
    for one in std::iter::once(id.to_owned()).chain(along.map_err(|e| e.to_string())?) {
        if let Some(f) = fields(engine, &one).await? {
            was.insert(one, as_was(&f, MOVE_BACK.iter()));
        }
    }
    let gone = comments_on(engine, was.keys().cloned().collect()).await;
    let mut moved = Pairs(Vec::new());
    let copy = move_tree(
        engine,
        id,
        to.list,
        None,
        &mut moved,
        to.members,
        &mut RandomIds(&engine.shell),
    )
    .await
    .map_err(|e| e.to_string())?;
    wrote.extend(moved.0.iter().cloned());
    wrote.extend(gone);
    wrote.extend(comments_on(engine, moved.copies()).await);
    trees.push(Tree {
        copy: copy.clone(),
        list,
        parent: text(f, "parent").map(str::to_owned),
        was: moved
            .0
            .chunks(2)
            .filter_map(|p| match p {
                [from, to] => Some((to.clone(), was.remove(from)?)),
                _ => None,
            })
            .collect(),
    });
    if to.notebook {
        let mut notes = Vec::new();
        for to in moved.0.iter().skip(1).step_by(2) {
            let task = fields(engine, to).await?;
            if task.is_some_and(|f| text(&f, "kind") != Some("note")) {
                notes.push((to.clone(), one("kind", Value::from("note"))));
            }
        }
        if !notes.is_empty() {
            update_items(engine, notes, false)
                .await
                .map_err(|e| e.to_string())?;
        }
    }
    if put.is_empty() {
        return Ok(());
    }
    update_items(engine, vec![(copy, put)], true)
        .await
        .map_err(|e| e.to_string())
}

/// A move to another list's Undo, as the web's `move` does it: each tree moved back (`moveTree`
/// to its list, under its parent), then each copy's section and note-ness as they were, and an
/// assignee dropped on the way given back when they're a member there (`#unassigned`).
pub(crate) async fn move_back(
    engine: &Engine,
    trees: Vec<Tree>,
    people: &People<'_>,
    wrote: &mut Vec<String>,
) -> Result<(), String> {
    // All of them before the first moves.
    trees_go_back(engine, &trees)?;
    for tree in trees.into_iter().rev() {
        let Some((now_in, _)) = stored(engine, &tree.copy).await? else {
            continue;
        };
        if now_in == tree.list {
            continue;
        }
        // A list the user isn't in any more: that one stays, the others still go back.
        let list = engine.storage.get(&tree.list).await;
        if list.map_err(|e| e.to_string())?.is_none() {
            continue;
        }
        // Its list's members, when they can be had; offline, the kernel's own check of each
        // assignee (`keepsAssignee` without them) rather than no Undo.
        let members = sharing::move_members(people.0, engine, people.1, &tree.list)
            .await
            .ok();
        // A parent gone since: back at the top.
        let parent = match tree.parent {
            Some(p) if stored(engine, &p).await?.is_some() => Some(p),
            _ => None,
        };
        let gone = comments_on(engine, tree.was.iter().map(|(id, _)| id.clone()).collect()).await;
        let mut moved = Pairs(Vec::new());
        move_tree(
            engine,
            &tree.copy,
            &tree.list,
            parent.as_deref(),
            &mut moved,
            members.as_deref(),
            &mut RandomIds(&engine.shell),
        )
        .await
        .map_err(|e| e.to_string())?;
        wrote.extend(moved.0.iter().cloned());
        wrote.extend(gone);
        wrote.extend(comments_on(engine, moved.copies()).await);
        let back: BTreeMap<&str, &str> = moved
            .0
            .chunks(2)
            .filter_map(|p| match p {
                [from, to] => Some((from.as_str(), to.as_str())),
                _ => None,
            })
            .collect();
        let mut updates = Vec::new();
        for (copy, mut was) in tree.was {
            let Some(&to) = back.get(copy.as_str()) else {
                continue;
            };
            let Some(now) = fields(engine, to).await? else {
                continue;
            };
            // Only what differs; an assignee only when they're a member here.
            let assignee = text(&was, "assignee").map(str::to_owned);
            let keeps = assignee.is_none_or(|a| members.as_ref().is_some_and(|m| m.contains(&a)));
            if !keeps || text(&now, "assignee").is_some() {
                was.remove("assignee");
                was.remove("assignedBy");
            }
            let mut was = to_write(was);
            let now = to_write(as_was(&now, was.keys()));
            was.retain(|k, v| now.get(k) != Some(v));
            if !was.is_empty() {
                updates.push((to.to_owned(), was));
            }
        }
        if !updates.is_empty() {
            update_items_checked(engine, updates, false, None)
                .await
                .map_err(|e| e.to_string())?;
        }
    }
    Ok(())
}

/// A task's tags after a Tag (`ontag`), `None` when they stay as they are: added unless it has
/// it already or has `MAX_TAGS`, or removed in any spelling.
pub(crate) fn tagged(task: &Obj, tag: &str, add: bool) -> Option<Vec<String>> {
    let tags: Vec<String> = task
        .get("tags")
        .and_then(Value::as_array)
        .map(|a| {
            a.iter()
                .filter_map(Value::as_str)
                .map(str::to_owned)
                .collect()
        })
        .unwrap_or_default();
    if add {
        if tags.len() >= MAX_TAGS {
            return None;
        }
        return with_tag(&tags, tag);
    }
    let key = tag_key(tag);
    let kept: Vec<String> = tags.iter().filter(|t| tag_key(t) != key).cloned().collect();
    (kept.len() != tags.len()).then_some(kept)
}

/// Changes of one field.
fn one(key: &str, value: Value) -> Obj {
    let mut c = Obj::new();
    c.insert(key.into(), value);
    c
}

/// The event Quick edit's option `to` makes of task `id` ([`Event::Quick`]); none for a priority
/// (the engine sets it), its own list or an option it doesn't know (nothing happens).
fn quick_event(
    screens: &Screens,
    now: i64,
    id: &str,
    to: &str,
    picked: &[String],
) -> Option<Event> {
    let view = screens.view();
    // A subtask goes alone (`#withOthers`).
    let parented = view
        .tasks
        .get(id)
        .and_then(|t| text(t, "parent"))
        .is_some_and(|p| !p.is_empty());
    let many = picked.len() > 1 && picked.iter().any(|p| p == id) && !parented;
    let one = || {
        if many {
            picked.to_vec()
        } else {
            vec![id.to_owned()]
        }
    };
    if to == "done" {
        return Some(Event::Complete { now, ids: one() });
    }
    let own = || {
        view.tasks
            .get(id)
            .and_then(|t| t.get("listId"))
            .and_then(Value::as_str)
            .map(str::to_owned)
    };
    if let Some(section) = to.strip_prefix("s:") {
        return Some(Event::Move {
            now,
            ids: one(),
            list_id: own()?,
            section: (!section.is_empty()).then(|| section.to_owned()),
            notebook: false,
            members: None,
        });
    }
    if let Some(list_id) = to.strip_prefix("l:") {
        // Its own list: it's there already (left as a Quick, it does nothing).
        if !many && own().as_deref() == Some(list_id) {
            return None;
        }
        return Some(Event::Move {
            now,
            ids: one(),
            list_id: list_id.to_owned(),
            section: None,
            notebook: false,
            members: None,
        });
    }
    let today = screens.cx_at(now).today.clone();
    let date = quick_date(to, &today);
    if many {
        if let Some(date) = date {
            return Some(Event::Date {
                now,
                ids: one(),
                start: date.map(|date| serde_json::json!({ "date": date, "time": null })),
            });
        }
        let priority = to.strip_prefix('p')?.parse::<u8>().ok()?;
        return Some(Event::Priority {
            now,
            ids: one(),
            priority,
        });
    }
    // One task's day, or its priority: the engine sets it (a note takes a day here too).
    None
}

/// Puts task `id` (its fields `task`) on `date` (`None`: no date), as a drop on a day does:
/// the toast `dropped_day` with its Undo; nothing when it's there already.
async fn dropped_on(
    engine: &Engine,
    id: String,
    task: &Obj,
    date: Option<String>,
    today: &str,
    wrote: &mut Vec<String>,
) -> Result<Option<(Back, Toast)>, String> {
    let changes = day_changes(task, date.as_deref());
    if changes.is_empty() {
        return Ok(None);
    }
    let reminder = default_reminder(engine).await.map_err(|e| e.to_string())?;
    let changes = when::written(&when::as_viewed(task), changes, &reminder);
    let back = Back::Fields(vec![(id.clone(), as_was(task, changes.keys()))]);
    let day = date.as_deref().and_then(|d| fact_on(d, None, today));
    write(engine, vec![(id, changes)], wrote).await?;
    Ok(Some((back, Toast::DroppedDay { day })))
}

/// The kernel's `update_items`, each record checked as a single write's is: one that other devices
/// couldn't open is refused, and with it the whole write. One that can't be opened as it is (a
/// newer app's) is changed as ever.
async fn update_items(
    engine: &Engine,
    updates: Vec<(String, Obj)>,
    along: bool,
) -> Result<(), EngineError> {
    let now = engine.shell.wall();
    let check = |was: &Obj, next: &Obj| {
        readable(next, now).or_else(|e| readable(was, now).map_or(Ok(()), |()| Err(e)))
    };
    update_items_checked(engine, updates, along, Some(&check)).await
}

/// Whether other devices can read a task with the fields `values`.
fn fits(values: Obj, now: i64) -> Result<(), String> {
    let mut task = new_task();
    task.insert("t".into(), "000000000000a".into());
    let mut fields = one("title", "".into());
    fields.insert("order".into(), "a".into());
    fields.extend(values);
    task.insert("fields".into(), Value::Object(fields));
    readable(&task, now).map_err(|e| e.to_string())
}

/// Whether an Undo can write `was` ([`as_was`]) back, asked before it writes anything. What other
/// devices couldn't read before the action either goes back as it was.
fn goes_back(was: &Obj, now: i64) -> Result<(), String> {
    let had = || was.clone().into_iter().filter(|(_, v)| !v.is_null());
    fits(to_write(was.clone()), now)
        .or_else(|e| fits(had().collect(), now).map_or(Ok(()), |()| Err(e)))
}

/// [`goes_back`] for all of `trees`.
fn trees_go_back(engine: &Engine, trees: &[Tree]) -> Result<(), String> {
    let now = engine.shell.wall();
    let mut all = trees.iter().flat_map(|t| &t.was);
    all.try_for_each(|(_, was)| goes_back(was, now))
}

/// Writes `updates` in one go (when there are any) and notes in `wrote` the ids of all it wrote:
/// also of the subtasks a task takes along into another section, which the screens read again too.
async fn write(
    engine: &Engine,
    updates: Vec<(String, Obj)>,
    wrote: &mut Vec<String>,
) -> Result<(), String> {
    if updates.is_empty() {
        return Ok(());
    }
    let updates = with_subtasks_along(engine, updates)
        .await
        .map_err(|e| e.to_string())?;
    let ids: Vec<String> = updates.iter().map(|(id, _)| id.clone()).collect();
    update_items(engine, updates, false)
        .await
        .map_err(|e| e.to_string())?;
    wrote.extend(ids);
    Ok(())
}

/// `ondue`'s changes for one task given a start (`None`: cleared).
fn date_changes(task: &Obj, start: Option<&Value>, reminder: &Value) -> Obj {
    let start = start.filter(|s| !s.is_null()).map(|s| {
        let mut s = s.clone();
        let time = s
            .get("time")
            .filter(|t| !t.is_null())
            .cloned()
            .unwrap_or_else(|| {
                task.get("start")
                    .and_then(|t| t.get("time"))
                    .cloned()
                    .unwrap_or(Value::Null)
            });
        if let Some(o) = s.as_object_mut() {
            o.insert("time".into(), time);
        }
        s
    });
    let mut changes = Obj::new();
    changes.insert("start".into(), start.unwrap_or(Value::Null));
    changes.insert("snoozedUntil".into(), Value::Null);
    if let Value::Object(cleared) = evening_cleared(
        &Value::Object(task.clone()),
        &Value::Object(changes.clone()),
    ) {
        changes.extend(cleared);
    }
    with_default_reminder(Some(task), &changes, Some(reminder))
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    fn obj(v: &Value) -> Obj {
        v.as_object().cloned().unwrap_or_default()
    }

    /// Each of a task's fields a task may be without, and whether an Undo puts it back. A new
    /// field doesn't compile here before it's in one of the two.
    #[test]
    fn undo_leaves_every_field_readable() {
        let fields = serde_json::from_value(json!({ "title": "a", "order": "a0" })).unwrap();
        let ensydo_types::payload::ItemFields {
            // Always there.
            title: _,
            order: _,
            // Put back: in `put_back` below.
            kind: _,
            body: _,
            completed_at: _,
            deleted_at: _,
            start: _,
            due: _,
            reminders: _,
            snoozed_until: _,
            repeat: _,
            repeat_end: _,
            priority: _,
            section: _,
            parent: _,
            tags: _,
            checklist_mode: _,
            pinned_at: _,
            assignee: _,
            deadline: _,
            deadline_reminders: _,
            someday: _,
            duration: _,
            evening: _,
            created_by: _,
            assigned_by: _,
            completed_by: _,
            cancelled: _,
            // Merged by entry, counted on or the app's own: no Undo writes them whole.
            checklist: _,
            attachments: _,
            occurrence: _,
            former_ids: _,
            brought_at: _,
            imported_from: _,
            extra: _,
        } = fields;
        let put_back = [
            ("kind", json!("task")),
            ("body", json!("")),
            ("completedAt", Value::Null),
            ("deletedAt", Value::Null),
            ("start", Value::Null),
            ("due", Value::Null),
            ("reminders", json!([])),
            ("snoozedUntil", Value::Null),
            ("repeat", Value::Null),
            ("repeatEnd", Value::Null),
            ("priority", json!(0)),
            ("section", Value::Null),
            ("parent", Value::Null),
            ("tags", json!([])),
            ("checklistMode", json!(false)),
            ("pinnedAt", Value::Null),
            ("assignee", Value::Null),
            ("deadline", Value::Null),
            ("deadlineReminders", json!([])),
            ("someday", json!(false)),
            ("duration", Value::Null),
            ("evening", json!(false)),
            ("createdBy", Value::Null),
            ("assignedBy", Value::Null),
            ("completedBy", Value::Null),
            ("cancelled", json!(false)),
        ];
        for (key, empty) in put_back {
            let mut fields = to_write(as_was(&Obj::new(), [key].iter()));
            assert_eq!(fields, one(key, empty), "{key}");
            // Without it and with its empty value are the same to an Undo.
            assert!(same(&Obj::new(), &fields, key), "{key}");
            assert!(same(&fields, &Obj::new(), key), "{key}");
            fields.insert("title".into(), "a".into());
            fields.insert("order".into(), "a0".into());
            let t = "00000000100aadev1";
            let json = json!({ "type": "item", "schema": 4, "t": t, "fields": fields }).to_string();
            let read = ensydo_types::payload::parse_payload(&json, 1_797_418_800_000);
            assert!(read.is_ok(), "{key}: {read:?}");
            assert!(
                !fields[key].is_null() || super::empty(key).is_none(),
                "{key}"
            );
        }
    }

    /// An Undo refuses what other devices couldn't read, unless it was like that before the action.
    #[test]
    fn an_undo_is_checked_before_it_writes_but_an_unreadable_value_goes_back() {
        let now = 1_797_418_800_000;
        for was in [
            json!({ "start": null, "priority": null, "tags": null, "section": "s" }),
            json!({ "start": { "date": "2026-12-16", "time": null } }),
            json!({ "start": "someday soon" }),
            json!({ "start": "someday soon", "tags": null }),
        ] {
            assert_eq!(goes_back(&obj(&was), now), Ok(()), "{was}");
        }
        assert!(fits(obj(&json!({ "start": "someday soon" })), now).is_err());
        assert!(fits(obj(&json!({ "tags": null })), now).is_ok());
    }

    /// A field changed since the action stays; one that only got its empty value since is still
    /// as the action left it.
    #[test]
    fn a_field_changed_since_stays_and_an_empty_one_is_not_a_change() {
        let was = obj(&json!({ "priority": 2, "someday": true }));
        let left = as_was(&Obj::new(), was.keys());
        let set = obj(&json!({ "priority": 1, "someday": true }));
        assert_eq!(not_changed_since(was.clone(), &left, &set), Obj::new());
        let empty = obj(&json!({ "priority": 0, "someday": false }));
        assert_eq!(not_changed_since(was.clone(), &left, &empty), was);
        assert_eq!(not_changed_since(was.clone(), &left, &Obj::new()), was);
    }

    #[test]
    fn a_date_keeps_the_tasks_time_and_ends_a_snooze() {
        let task = obj(&json!({ "start": { "date": "2026-12-10", "time": "09:30" },
                               "snoozedUntil": "2026-12-11T08:00:00.000Z", "reminders": [0] }));
        let c = date_changes(
            &task,
            Some(&json!({ "date": "2026-12-20", "time": null })),
            &json!(15),
        );
        assert_eq!(
            c.get("start"),
            Some(&json!({ "date": "2026-12-20", "time": "09:30" }))
        );
        assert_eq!(c.get("snoozedUntil"), Some(&Value::Null));
        // It has reminders: the automatic one isn't added.
        assert_eq!(c.get("reminders"), None);
    }

    #[test]
    fn a_time_picked_wins_and_gets_the_automatic_reminder() {
        let task =
            obj(&json!({ "start": { "date": "2026-12-10", "time": null }, "reminders": [] }));
        let c = date_changes(
            &task,
            Some(&json!({ "date": "2026-12-20", "time": "18:00" })),
            &json!(15),
        );
        assert_eq!(
            c.get("start"),
            Some(&json!({ "date": "2026-12-20", "time": "18:00" }))
        );
        assert_eq!(c.get("reminders"), Some(&json!([15])));
    }

    #[test]
    fn another_day_ends_the_evening_and_none_clears_the_start() {
        let task =
            obj(&json!({ "start": { "date": "2026-12-16", "time": null }, "evening": true }));
        let c = date_changes(
            &task,
            Some(&json!({ "date": "2026-12-17", "time": null })),
            &Value::Null,
        );
        assert_eq!(c.get("evening"), Some(&json!(false)));
        let c = date_changes(&task, None, &Value::Null);
        assert_eq!(c.get("start"), Some(&Value::Null));
        assert_eq!(c.get("evening"), Some(&json!(false)));
    }

    #[test]
    fn a_tag_is_added_once_and_removed_in_any_spelling() {
        let task = obj(&json!({ "tags": ["Work", "home"] }));
        assert_eq!(tagged(&task, "work", true), None);
        assert_eq!(
            tagged(&task, "errand", true),
            Some(vec!["Work".into(), "home".into(), "errand".into()])
        );
        assert_eq!(tagged(&task, "WORK", false), Some(vec!["home".into()]));
        assert_eq!(tagged(&task, "gone", false), None);
        assert_eq!(
            tagged(&obj(&json!({})), "new", true),
            Some(vec!["new".into()])
        );
    }

    #[test]
    fn a_full_task_gets_no_more_tags() {
        let full: Vec<String> = (0..MAX_TAGS).map(|i| format!("t{i}")).collect();
        let task = obj(&json!({ "tags": full }));
        assert_eq!(tagged(&task, "one-more", true), None);
        assert!(tagged(&task, "t0", false).is_some());
    }

    #[test]
    fn tag_and_assign_as_json() {
        let e: Option<Event> = serde_json::from_value(json!({
            "event": "tag", "now": 1, "ids": ["a"], "tag": "work", "add": false
        }))
        .ok();
        assert_eq!(
            e,
            Some(Event::Tag {
                now: 1,
                ids: vec!["a".into()],
                tag: "work".into(),
                add: false,
            })
        );
        let e: Option<Event> = serde_json::from_value(json!({
            "event": "assign", "now": 1, "ids": ["a"], "assignee": null
        }))
        .ok();
        assert_eq!(
            e,
            Some(Event::Assign {
                now: 1,
                ids: vec!["a".into()],
                assignee: None,
            })
        );
    }

    #[test]
    fn the_events_as_json() {
        let e: Event = serde_json::from_value(json!({
            "event": "date", "now": 1, "ids": ["a"], "start": { "date": "2026-12-20", "time": null }
        }))
        .unwrap_or(Event::Trash {
            now: 0,
            ids: vec![],
        });
        assert_eq!(
            e,
            Event::Date {
                now: 1,
                ids: vec!["a".into()],
                start: Some(json!({ "date": "2026-12-20", "time": null })),
            }
        );
        let d: Event =
            serde_json::from_value(json!({ "event": "duplicate", "now": 1, "ids": ["a"] }))
                .unwrap_or(Event::Trash {
                    now: 0,
                    ids: vec![],
                });
        assert_eq!(
            d,
            Event::Duplicate {
                now: 1,
                ids: vec!["a".into()],
            }
        );
        assert_eq!(
            serde_json::to_value(Toast::Duplicated {
                count: 2,
                files_left: true
            })
            .ok(),
            Some(json!({ "kind": "duplicated", "count": 2, "filesLeft": true }))
        );
    }
}
