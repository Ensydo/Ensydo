//! The screens' view models: what a native app draws for Today, a list, a task's card and quick
//! add's preview, worked out from the local data as the web app works them out of its view
//! (`apps/web` stores and derivations over `packages/core` `view.ts` and `tasks.ts`).
//!
//! The flow, in the core's pattern (`crates/docs/core-pattern.md`):
//! - [`Event::Start`] gives the context (the time, the zone, the user) and reads every record
//!   once ([`StorageOp::All`]) into the kernel's [`ViewBuilder`]. Before that, the models kept at
//!   the last [`Event::Keep`] (the app went to the background) are read and shown, so a large
//!   account's start shows its screens before every record is read ([`kept`]).
//! - [`Event::Show`] and [`Event::Hide`] say which screens the shell draws ([`ScreenKey`]).
//! - When records change, the core reads just those again ([`StorageOp::GetMany`]): after a
//!   write or a sync of its own engine (its `Received` and `Done` notifications) by itself, and
//!   after one it didn't see when the shell sends [`Event::Changed`].
//! - Whenever a shown screen's model changed, the core tells the shell
//!   [`Effect::Screens`] with their keys; the shell reads them with [`crate::Core::screen`].
//! - [`Event::Tick`] moves the clock: the screens are worked out again when the day changed
//!   (each [`today::Today`] says when that is), or a shown screen's `next_change_at` came (Today's
//!   and Upcoming's events, the Reminders tool, a task card's evening chips). Only a tick moves
//!   it: the shell ticks before showing a screen that reads the clock after a while unseen.
//!
//! The kernel's builder patches its view with what changed (`ViewBuilder::update`), and after a
//! sync only the records whose `rev` or `seq` moved, or that went, are handed to it: a change
//! costs what it touches, not what the account holds (iwSTm6K1). After a read of changed records
//! that touched only tasks, a shown screen none of them concerns (as it was or is now: another
//! list's, not in Upcoming, not found by the search…) keeps its model without being worked out
//! again ([`Touched`]). Labels aren't here: rows carry dates and counts, the shell words them.

pub mod alarms;
pub mod area;
pub mod arrange;
pub mod attachment;
pub mod bar;
pub mod bins;
pub mod board;
pub mod browse;
pub mod calendar_days;
pub mod calendar_event;
pub mod calendar_layers;
pub mod calendar_page;
pub mod calendars;
pub mod colors;
pub mod delete_account;
pub mod draft_card;
mod held;
mod kept;
pub mod list;
pub mod list_filter;
mod list_patch;
pub mod members;
pub mod notes;
pub mod quick_add;
pub mod reminder_other;
pub mod reminders;
pub mod routine_day;
pub mod routine_editor;
pub mod routine_month;
pub mod routine_move;
pub mod routine_people;
pub mod routine_share;
pub mod routine_taps;
pub mod routines;
pub mod routines_page;
pub mod row;
pub mod search;
pub mod selection;
pub mod settings;
pub mod tag_picker;
pub mod task;
#[cfg(feature = "markdown")]
mod title_links;
pub mod today;
pub mod upcoming;
mod upcoming_patch;
pub mod views;
mod views_patch;
pub mod when_text;
pub mod window;
pub mod zone;

use std::collections::{BTreeMap, BTreeSet};

use ensydo_kernel::habits::HabitRecord;
use ensydo_kernel::quickadd::{ListName, Reading};
use ensydo_kernel::sync::storage::LocalRecord;
use ensydo_kernel::tasks::Obj;
use ensydo_kernel::view::{Record, ViewBuilder, ViewData, ViewDelta, ViewOptions};
use ensydo_kernel::zone::Zone as _;
use indexmap::IndexMap;
use serde::{Deserialize, Serialize};
use std::sync::Arc;

use self::zone::Tz;
use crate::boundary::{Answer, Effect, Request, StorageOp, SyncOp, ViewError};
use crate::core::Model;
use crate::feature::{Effects, WrongAnswer};
use crate::features::account;
use crate::features::sharing;
use crate::features::sync::Call;

/// How quick add reads dates in the user's language (`quickadd.ts` `ReadingOptions`, as the web's
/// `reading()` makes them).
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Language {
    /// `"en"`, `"de"`.
    pub language: String,
    /// "10/12" is 10 December: true but for English in the US and the Philippines.
    pub day_first: bool,
}

/// What the shell tells the screens.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(
    tag = "event",
    rename_all = "camelCase",
    rename_all_fields = "camelCase"
)]
pub enum Event {
    /// The context, and (again) every record: at start, and when the user or the zone changed.
    Start {
        /// The time (ms).
        now: i64,
        /// The user's IANA time zone (`Europe/Berlin`).
        zone: String,
        /// The user's id, `None` before sign-in (then guessed from their personal records).
        me: Option<String>,
        /// The Inbox's name in the app's language.
        inbox_name: String,
        /// How dates are read.
        language: Language,
        /// The first day of the week, as the shell's settings and region say: 1 Monday (when
        /// not given), 0 Sunday.
        #[serde(default)]
        week_starts_on: Option<u8>,
        /// The account's email, `None` before sign-in: one of the user's own addresses in a
        /// calendar's events (an event they declined).
        #[serde(default)]
        email: Option<String>,
        /// The server's address, `None` before sign-in: links in titles to its tasks are chips.
        #[serde(default)]
        server: Option<String>,
    },
    /// The time now: on resume, before showing the Reminders tool or a task card after a while,
    /// and at the earliest time a shown screen names ([`today::Today::next_day_at`], Today's and
    /// Upcoming's events', the Reminders tool's and a task card's `next_change_at`).
    Tick {
        /// The time (ms).
        now: i64,
    },
    /// The shell draws this screen: keep its model.
    Show {
        /// Which.
        key: ScreenKey,
    },
    /// The items of long screen `key` (a list, a view: [`window`]) the shell draws, from `from`
    /// to before `to`: the model the shell reads holds those. Until it says, it reads the whole
    /// model (a shell that doesn't draw by windows never says). It may come before `Show` (so
    /// the first read is a window already); `Hide` forgets it.
    Window {
        /// Which.
        key: ScreenKey,
        /// The first item.
        from: u32,
        /// After the last.
        to: u32,
    },
    /// The shell no longer draws it.
    Hide {
        /// Which.
        key: ScreenKey,
    },
    /// These records changed in a way the core didn't see (another writer of the store).
    Changed {
        /// Their ids.
        ids: Vec<String>,
    },
    /// Fetch one external calendar (`id`), or every shown one (none), now: Refresh.
    RefreshCalendars {
        /// The calendar's id; `None`: all.
        #[serde(default)]
        id: Option<String>,
    },
    /// The app went to the background: keep the shown screens' models (and Today's) on the
    /// device, for the next start to show at once ([`kept`]).
    Keep,
    /// Settings' Add calendar or a calendar's Change link: try `url` (fetch it once, as
    /// `tryCalendar`) and, when it's a calendar, add or save it. [`ScreenKey::Calendars`]' `check`
    /// says how it goes.
    TryCalendar {
        /// The link as pasted.
        url: String,
        /// What it's for.
        #[serde(flatten)]
        then: calendars::Then,
    },
    /// The form closed: its check is forgotten.
    ForgetCalendarCheck,
    /// The task the card shows (`None`: the card closed): while it's open, a smart view keeps
    /// it where it was even when it no longer belongs ([`held`], the web's `#held`).
    CardTask {
        /// The task's id.
        #[serde(default)]
        id: Option<String>,
    },
}

/// A screen the shell can show.
#[derive(Debug, Clone, PartialEq, Eq, PartialOrd, Ord, Serialize, Deserialize)]
#[serde(
    tag = "screen",
    rename_all = "camelCase",
    rename_all_fields = "camelCase"
)]
pub enum ScreenKey {
    /// Today.
    Today,
    /// A list.
    List {
        /// Its id.
        id: String,
        /// How this device shows it (View options, the Completed chip): the shell keeps it per
        /// list, as the web's `ensydo:list-looks`. Changing it is a new key: hide the old one.
        #[serde(default, skip_serializing_if = "list::ListLook::is_empty")]
        look: list::ListLook,
    },
    /// An area's page: its lists' open tasks, a part per list.
    Area {
        /// The area's id.
        id: String,
    },
    /// A list as a board: its columns and Completed column. Takes the same look as
    /// [`ScreenKey::List`]; a list shows as one or the other.
    Board {
        /// Its id.
        id: String,
        /// How this device shows it (View options, the Completed chip).
        #[serde(default, skip_serializing_if = "list::ListLook::is_empty")]
        look: list::ListLook,
    },
    /// A task's card.
    Task {
        /// Its id.
        id: String,
    },
    /// Upcoming.
    Upcoming,
    /// Browse: the places to go (smart views, lists by area, saved filters).
    Browse,
    /// The phone bar's four places and its place picker ([`bar`]).
    Bar {
        /// The places as this device stores them (`ensydo:bar-slots`); missing ones take their
        /// defaults.
        #[serde(default)]
        slots: Vec<String>,
        /// The optional kinds the shell can open (`habits`, `calendar`, `updates`, `history`,
        /// `filter`, `assigned`, `notes`).
        #[serde(default)]
        opens: Vec<String>,
        /// The places opened last on this device, newest first (`ensydo:recent-lists`: a list's
        /// or the Inbox's id, a smart view, `filter:<id>`), for Search slid left.
        #[serde(default, skip_serializing_if = "Vec::is_empty")]
        recent: Vec<String>,
        /// The place shown (as [`recent`](ScreenKey::Bar::recent) names it), left out of the
        /// recent ones.
        #[serde(default, skip_serializing_if = "Option::is_none")]
        current: Option<String>,
    },
    /// The Archive: archived lists, to take out of it.
    Archive,
    /// The Trash's lists, to restore.
    Trash,
    /// Search results for what's typed.
    Search {
        /// The query.
        query: String,
    },
    /// A view of tasks from every list: Anytime, Someday, a saved filter.
    View {
        /// Which.
        view: views::ViewKind,
        /// This device's View options and Completed chip for it (the web's
        /// `ensydo:view-config` by kind and `ensydo:view-done`), as a list's.
        #[serde(default, skip_serializing_if = "list::ListLook::is_empty")]
        look: list::ListLook,
    },
    /// A shared list's people: the core asks the server for them while it's shown.
    Members {
        /// The list.
        list: String,
    },
    /// The external calendars and how their fetching goes (Settings).
    Calendars,
    /// The calendar's month (phones): tasks, deadlines, repeats and events by day.
    Calendar {
        /// The month, `YYYY-MM`; none: today's.
        #[serde(default, skip_serializing_if = "Option::is_none")]
        month: Option<String>,
    },
    /// The calendar's Day, 3 days or Schedule (phones): `count` days from `from` with their
    /// spans, untimed items and placed timed blocks.
    CalendarDays {
        /// The first day, `YYYY-MM-DD`; none: today.
        #[serde(default, skip_serializing_if = "Option::is_none")]
        from: Option<String>,
        /// How many days (1 to 14).
        count: u8,
    },
    /// An external calendar's event, by its key on the calendar page: its details.
    CalendarEvent {
        /// `<calendar id>/<occurrence key>`.
        key: String,
    },
    /// What the calendar shows: its lists, deadlines, routines and calendars.
    CalendarLayers,
    /// The Routines page.
    Routines {
        /// How this device shows it (grouping, switches, Relevant today) and which lists the
        /// user doesn't own. Changing it is a new key: hide the old one.
        #[serde(default, skip_serializing_if = "routines_page::RoutinesLook::is_empty")]
        look: routines_page::RoutinesLook,
    },
    /// A routine's details.
    Routine {
        /// The habit's id.
        id: String,
    },
    /// A routine's month calendar ([`routine_month`]).
    RoutineMonth {
        /// The habit's id.
        id: String,
        /// The month (`YYYY-MM`); `None`: today's.
        #[serde(default, skip_serializing_if = "Option::is_none")]
        month: Option<String>,
    },
    /// A routine's Move to a list…: the lists it can go into, Only me, its mode
    /// ([`routine_move`]).
    RoutineMove {
        /// The habit's id.
        id: String,
        /// What the sheet has picked; none yet: where it is.
        #[serde(default, skip_serializing_if = "Option::is_none")]
        pick: Option<routine_move::MovePick>,
    },
    /// A routine's Share… "With people": the people offered, who's ticked, and what Share does
    /// ([`routine_share`]). Ticking someone is a new key: hide the old one.
    RoutineShare {
        /// The habit's id.
        id: String,
        /// Who's ticked; none: as the sheet opens (the people of its list).
        #[serde(default, skip_serializing_if = "Option::is_none")]
        picks: Option<Vec<routine_share::Pick>>,
        /// Whose check-ins count, as picked (`together` or `each`); none: as it is.
        #[serde(default, skip_serializing_if = "Option::is_none")]
        mode: Option<String>,
    },
    /// A routine's day: its Add sheet and what a tap asks ([`routine_day`]).
    RoutineDay {
        /// The habit's id.
        id: String,
        /// The day.
        date: String,
    },
    /// The Reminders tool: missed and coming up. Choosing kinds is a new key: hide the old one.
    Reminders {
        /// The kinds this device shows (the web's `ensydo:reminders-kinds`); none: all.
        #[serde(default, skip_serializing_if = "Vec::is_empty")]
        kinds: Vec<reminders::Kind>,
    },
    /// The reminders this device fires itself ([`alarms`]): a native app's alarm, shown for as
    /// long as the core runs, so every write and sync that moves one says so.
    Alarms,
    /// The Notes view: every note, pinned first, then This week and Earlier.
    Notes {
        /// This device's View options for it (the web's `ensydo:view-config`'s `notes`).
        #[serde(default, skip_serializing_if = "list::ListLook::is_empty")]
        look: list::ListLook,
    },
    /// Settings: the settings record's preferences, and the tags.
    Settings,
    /// Delete account: the shared lists the user owns, each handed to a member or deleted
    /// ([`delete_account`]); the core asks the server for their people while it's shown.
    /// Picking is a new key: hide the old one.
    DeleteAccount {
        /// What's picked for a list (`to` none: deleted); a list without a pick goes to its
        /// first member.
        #[serde(default, skip_serializing_if = "Vec::is_empty")]
        picks: Vec<account::Handover>,
    },
    /// What searching Settings finds for `query` ([`settings::search`]), with the shell's words
    /// for the settings (`labels`, by message name) and sections (`sections`, by id). Typing is a
    /// new key: hide the old one.
    SettingsSearch {
        /// What's typed.
        query: String,
        /// Each setting's label (the [`settings::SEARCH_ROWS`] message), in the shell's words.
        #[serde(default)]
        labels: BTreeMap<String, String>,
        /// Each section's name and description, by its id.
        #[serde(default)]
        sections: BTreeMap<String, settings::SectionWords>,
    },
    /// The tasks selected for a bulk action, in the order picked ([`selection`]). Selecting or
    /// unselecting one is a new key: hide the old one.
    Selection {
        /// The selected tasks' ids.
        ids: Vec<String>,
    },
    /// The tag sheet of tasks `ids` (one: a card's; several: the selection's), with `query`
    /// typed ([`tag_picker`]). Typing is a new key: hide the old one.
    TagPicker {
        /// The tasks.
        ids: Vec<String>,
        /// What's typed.
        #[serde(default)]
        query: String,
        /// The tags on when it opened (the screen's `first`); none: it just opened.
        #[serde(default)]
        first: Option<Vec<String>>,
        /// For the selection (the bulk bar): a task with no room is skipped rather than the tag
        /// held back (`TagSheet`'s `many`).
        #[serde(default)]
        many: bool,
        /// A new task's card's (no `ids`): the tags picked on it so far ([`draft_card`]).
        #[serde(default)]
        draft: Option<Vec<String>>,
    },
}

/// A screen that keeps what it picks from each list ([`views::ViewPicks`]).
#[derive(Debug, Clone, PartialEq, Eq, PartialOrd, Ord)]
enum Picker {
    Upcoming,
    View(views::ViewKind),
    /// The calendar's month (none: today's).
    Calendar(Option<String>),
    /// The calendar's run of days.
    CalendarDays(Option<String>, u8),
}

impl Picker {
    fn of(key: &ScreenKey) -> Option<Self> {
        match key {
            ScreenKey::Upcoming => Some(Self::Upcoming),
            ScreenKey::View { view, .. } => Some(Self::View(view.clone())),
            ScreenKey::Calendar { month } => Some(Self::Calendar(month.clone())),
            ScreenKey::CalendarDays { from, count } => {
                Some(Self::CalendarDays(from.clone(), *count))
            }
            _ => None,
        }
    }

    /// What it picks from list `list`.
    fn picks_of(&self, view: &ViewData, cx: &Cx, list: &str) -> views::ViewPicks {
        match self {
            Self::Upcoming => upcoming::picks_of(view, cx, list),
            Self::View(kind) => views::picks_of(view, cx, kind, list),
            Self::Calendar(month) => calendar_page::picks_of(view, cx, month.as_deref(), list),
            Self::CalendarDays(from, count) => {
                calendar_days::picks_of(view, cx, from.as_deref(), *count, list)
            }
        }
    }

    /// Whether it can pick task `t` ([`upcoming::concerns`], [`views::concerns`]).
    fn concerns(&self, view: &ViewData, cx: &Cx, t: &Obj) -> bool {
        match self {
            Self::Upcoming => upcoming::concerns(cx, t),
            Self::View(kind) => views::concerns(view, cx, kind, t),
            Self::Calendar(month) => calendar_page::concerns(t, cx, month.as_deref()),
            Self::CalendarDays(from, count) => {
                calendar_days::concerns(t, cx, from.as_deref(), *count)
            }
        }
    }
}

/// The tasks a read of changed records touched, each as it was and as it is now, and their
/// parents and those whose subtasks changed (their rows count them): a shown screen none of them concerns keeps its
/// model. Only made when nothing else changed (`touched`).
struct Touched {
    tasks: Vec<Obj>,
}

/// What a read of changed records (`before`: each as the view had it, `None` when it wasn't a
/// task) touched, when it touched tasks alone; `None` when it touched more (a list, a habit, the
/// settings, a task's derived fields through another record…): every screen is worked out again.
fn touched(
    delta: &ViewDelta,
    before: BTreeMap<String, Option<Obj>>,
    view: &ViewData,
) -> Option<Touched> {
    // (`trashed_tasks` is the Trash's alone: its tasks are touched, in the trash as they were or are.)
    let rest = ViewDelta {
        tasks: Vec::new(),
        subtasks: BTreeSet::new(),
        lists: BTreeSet::new(),
        trashed_tasks: false,
        ..delta.clone()
    };
    if !rest.is_empty() {
        return None;
    }
    let mut tasks: Vec<Obj> = Vec::new();
    for (id, was) in before {
        let now = view.tasks.get(&id);
        if was.is_none() && now.is_none() {
            return None;
        }
        tasks.extend(was);
        tasks.extend(now.cloned());
    }
    let list_of = |t: &Obj| {
        t.get("listId")
            .and_then(serde_json::Value::as_str)
            .map(str::to_owned)
    };
    let lists: BTreeSet<String> = tasks.iter().filter_map(list_of).collect();
    let read = |id: &str| {
        tasks
            .iter()
            .any(|t| t.get("id").and_then(serde_json::Value::as_str) == Some(id))
    };
    if delta.tasks.iter().any(|c| !read(&c.id)) || !delta.lists.is_subset(&lists) {
        return None;
    }
    // A row counts its subtasks (open and done): the parents of the tasks touched, as they are.
    let parents: BTreeSet<&str> = tasks
        .iter()
        .filter_map(|t| t.get("parent").and_then(serde_json::Value::as_str))
        .collect();
    let mut more: Vec<Obj> = parents
        .into_iter()
        .filter_map(|p| view.tasks.get(p).cloned())
        .collect();
    for parent in &delta.subtasks {
        more.push(view.tasks.get(parent)?.clone());
    }
    tasks.extend(more);
    Some(Touched { tasks })
}

/// A screen's model.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(tag = "screen", rename_all = "camelCase")]
pub enum Screen {
    /// [`ScreenKey::Today`].
    Today(Box<today::Today>),
    /// [`ScreenKey::List`].
    List(Box<list::ListScreen>),
    /// [`ScreenKey::Board`].
    Board(Box<board::BoardScreen>),
    /// [`ScreenKey::Area`].
    Area(Box<area::AreaScreen>),
    /// [`ScreenKey::Task`].
    Task(Box<task::TaskCard>),
    /// [`ScreenKey::Upcoming`].
    Upcoming(Box<upcoming::Upcoming>),
    /// [`ScreenKey::Browse`].
    Browse(Box<browse::Browse>),
    /// [`ScreenKey::Bar`].
    Bar(Box<bar::Bar>),
    /// [`ScreenKey::Archive`].
    Archive(Box<bins::Bin>),
    /// [`ScreenKey::Trash`].
    Trash(Box<bins::Bin>),
    /// [`ScreenKey::Search`].
    Search(Box<search::SearchResults>),
    /// [`ScreenKey::View`].
    View(Box<views::ViewScreen>),
    /// [`ScreenKey::Members`].
    Members(Box<members::MembersScreen>),
    /// [`ScreenKey::DeleteAccount`].
    DeleteAccount(Box<delete_account::DeleteAccount>),
    /// [`ScreenKey::Calendars`].
    Calendars(Box<calendars::CalendarsScreen>),
    /// [`ScreenKey::Calendar`].
    Calendar(Box<calendar_page::CalendarMonth>),
    /// [`ScreenKey::CalendarDays`].
    CalendarDays(Box<calendar_days::CalendarDays>),
    /// [`ScreenKey::CalendarEvent`].
    CalendarEvent(Box<calendar_event::CalendarEvent>),
    /// [`ScreenKey::CalendarLayers`].
    CalendarLayers(Box<calendar_layers::CalendarLayers>),
    /// [`ScreenKey::Routines`].
    Routines(Box<routines_page::RoutinesPage>),
    /// [`ScreenKey::Routine`].
    Routine(Box<routines_page::RoutineDetails>),
    /// [`ScreenKey::RoutineDay`].
    RoutineDay(Box<routine_day::RoutineDay>),
    /// [`ScreenKey::RoutineMonth`].
    RoutineMonth(Box<routine_month::RoutineMonth>),
    /// [`ScreenKey::RoutineMove`].
    RoutineMove(Box<routine_move::RoutineMove>),
    /// [`ScreenKey::RoutineShare`].
    RoutineShare(Box<routine_share::RoutineShare>),
    /// [`ScreenKey::Reminders`].
    Reminders(Box<reminders::RemindersScreen>),
    /// [`ScreenKey::Alarms`].
    Alarms(Box<alarms::Alarms>),
    /// [`ScreenKey::Notes`].
    Notes(Box<notes::NotesScreen>),
    /// [`ScreenKey::Settings`].
    Settings(Box<settings::SettingsScreen>),
    /// [`ScreenKey::SettingsSearch`].
    SettingsSearch(Box<settings::SettingsHits>),
    /// [`ScreenKey::Selection`].
    Selection(Box<selection::Selection>),
    /// [`ScreenKey::TagPicker`].
    TagPicker(Box<tag_picker::TagPicker>),
    /// The list or task isn't there (deleted, or not synced yet).
    Missing,
    /// The records are still being read.
    Loading,
}

/// What a request of the screens waits for.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(tag = "for", rename_all = "camelCase", rename_all_fields = "camelCase")]
pub enum Waiting {
    /// Every record.
    Load {
        /// Which start ([`Event::Start`]) it's for.
        generation: u32,
    },
    /// Records that changed.
    Reread {
        /// Which start it's for.
        generation: u32,
        /// Their ids, as asked.
        ids: Vec<String>,
    },
    /// The calendar files kept on the device.
    CalendarCache,
    /// A calendar's file.
    CalendarFetch(calendars::Fetching),
    /// A link tried before it's added or saved.
    CalendarTry(calendars::Trying),
    /// A calendar file written or removed.
    CalendarWrite,
    /// The kept screens ([`kept`]), read before every record.
    Kept {
        /// Which start it's for.
        generation: u32,
    },
    /// The shown screens kept ([`Event::Keep`]).
    Keep,
    /// The spaces stored at the last pull ([`Screens::spaces`]).
    Spaces {
        /// Which start it's for.
        generation: u32,
    },
}

/// What the screens' models are worked out with.
#[derive(Debug, Clone)]
pub struct Cx {
    /// The time (ms).
    pub now: f64,
    /// The local date of `now`.
    pub today: String,
    /// The user's zone.
    pub tz: Tz,
    /// The user's id.
    pub me: Option<String>,
    /// The Inbox's name.
    pub inbox_name: String,
    /// How dates are read.
    pub language: Language,
    /// The first day of the week: 1 Monday, 0 Sunday (`format.svelte.ts` `weekStartsOn`).
    pub week_start: i64,
    /// The account's email (`app.me.email`), `None` before sign-in.
    pub email: Option<String>,
}

impl Cx {
    /// Quick add's reading options.
    #[must_use]
    pub fn reading(&self) -> Reading {
        Reading {
            language: Some(self.language.language.clone()),
            day_first: Some(self.language.day_first),
            silent: None,
            all_date: None,
        }
    }
}

/// Quick add's preview over these lists in `cx`, or in UTC and English without one.
fn quick_preview(
    lists: &[ListName],
    cx: Option<&Cx>,
    input: &quick_add::QuickAddInput,
) -> quick_add::QuickAddPreview {
    if let Some(cx) = cx {
        return quick_add::preview_in(lists, cx, input);
    }
    quick_add::preview_in(lists, &fallback_cx(input.now), input)
}

/// The context before a start: UTC and English at `now` (ms).
fn fallback_cx(now: i64) -> Cx {
    #[expect(clippy::cast_precision_loss, reason = "ms, < 2^53")]
    let now = now as f64;
    let tz = Tz::utc();
    Cx {
        now,
        today: tz.local_date(now),
        tz,
        me: None,
        inbox_name: String::new(),
        language: Language {
            language: "en".into(),
            day_first: false,
        },
        week_start: 1,
        email: None,
    }
}

/// A snapshot of what quick add reads ([`Screens::quick_source`]): `Send`, so a host can preview
/// on its own thread while the core works.
#[derive(Debug, Clone)]
pub struct QuickSource {
    /// The lists "~name" can name (shared, not copied)
    lists: Arc<[ListName]>,
    cx: Option<Cx>,
}

impl QuickSource {
    /// Quick add's preview, as [`Screens::quick_add`] would give it.
    #[must_use]
    pub fn preview(&self, input: &quick_add::QuickAddInput) -> quick_add::QuickAddPreview {
        quick_preview(&self.lists, self.cx.as_ref(), input)
    }

    /// A typed date's reading, as [`Screens::when_text`] would give it.
    #[must_use]
    pub fn when_text(&self, input: &when_text::WhenTextInput) -> Option<when_text::WhenReading> {
        match &self.cx {
            Some(cx) => when_text::reading(cx, input),
            None => when_text::reading(&fallback_cx(input.now), input),
        }
    }

    /// The When picker's "Other…" reminder, as [`Screens::reminder_other`] would give it.
    #[must_use]
    pub fn reminder_other(
        &self,
        input: &reminder_other::OtherInput,
    ) -> reminder_other::OtherReminder {
        match &self.cx {
            Some(cx) => reminder_other::other(cx, input),
            None => reminder_other::other(&fallback_cx(input.now), input),
        }
    }
}

/// The screens' state: the data, the context and the models of what's shown. Not in [`Model`]:
/// the view builder isn't a plain value to compare.
#[derive(Debug, Default)]
pub struct Screens {
    cx: Option<Cx>,
    /// The spaces the user is in as of the last pull (the engine's stored `spaces`): each one's
    /// role and how many are in it. Read while a routine's Move sheet is shown; empty before a
    /// pull, or until read.
    spaces: Vec<ensydo_types::protocol::SpaceInfo>,
    /// [`Self::spaces`] were read since the start.
    spaces_read: bool,
    /// The zone as the start named it (`cx`'s, by name: what [`kept`] compares).
    zone: String,
    /// The models kept from the last run ([`kept`]), shown until every record is read.
    kept: BTreeMap<ScreenKey, Screen>,
    /// The long screens' rows, kept between computes ([`row::RowCache`]).
    rows: std::cell::RefCell<row::RowCache>,
    /// Every tag in use with its colour ([`settings::tag_rows`]), for the tag sheet: worked out
    /// when it opens, kept while it's typed in, let go when a task's tags or the settings change.
    tags: std::cell::RefCell<Option<std::rc::Rc<Vec<settings::TagRow>>>>,
    /// What patching each shown list's model needs ([`list_patch`]), as of its model.
    tallies: BTreeMap<ScreenKey, list_patch::Tally>,
    /// The windows the shell draws of long screens ([`Event::Window`]).
    windows: BTreeMap<ScreenKey, (u32, u32)>,
    /// How often a long screen was written out whole, without a window ([`Screens::whole_reads`]).
    whole_reads: std::cell::Cell<u64>,
    /// The server's address (`Event::Start`): which links in titles are to its tasks.
    server: Option<String>,
    /// The tasks each screen's titles link to, as the shell last read them
    /// ([`Screens::shell_json`]): a change to one tells that screen again.
    #[cfg(feature = "markdown")]
    linked: std::cell::RefCell<BTreeMap<ScreenKey, title_links::Linked>>,
    /// Finds tasks by their links' codes, read when first asked and kept up to date task by task.
    #[cfg(feature = "markdown")]
    link_index: std::cell::RefCell<ensydo_kernel::links::LinkIndex>,
    /// Counts the starts, so a read for an earlier one is dropped.
    generation: u32,
    /// Every record was read for the current start.
    loaded: bool,
    builder: ViewBuilder,
    /// The `rev` and `seq` of each record in `builder`: an older read never replaces a newer one.
    /// Both, as the store's compare-and-set: a local write moves `rev`, a server version merged
    /// into a clean record moves only `seq`.
    revs: BTreeMap<String, (u64, u64)>,
    /// The lists quick add's "~name" can name, worked out again only when lists changed.
    targets: Arc<[ListName]>,
    /// Each list's tasks Today shows ([`today::picks_of`]), kept until its tasks change, and the
    /// start and day they were picked for: Today doesn't walk every task on each change.
    today_picks: BTreeMap<String, (Vec<String>, Vec<String>)>,
    today_picked: Option<(u32, String)>,
    /// What each shown view ([`ScreenKey::View`]) and Upcoming take from each list, by the
    /// screen and the list, as [`Screens::today_picks`] for Today.
    view_picks: BTreeMap<(Picker, String), views::ViewPicks>,
    /// The start and the day [`Screens::view_picks`] are of.
    view_picked: Option<(u32, String)>,
    /// Ids that changed while every record was being read: read again after.
    stale: BTreeSet<String>,
    /// The shown screens and their models.
    shown: BTreeMap<ScreenKey, Screen>,
    /// The task the card shows ([`Event::CardTask`]): kept in the smart views ([`held`]).
    held: Option<String>,
    /// The people of the lists whose [`ScreenKey::Members`] is shown, and with Today shown, of
    /// the lists whose chores take turns ([`Screens::wanted_people`]).
    people: BTreeMap<String, PeopleSlot>,
    /// The lists whose people are asked and not answered yet (kept when the screen is hidden,
    /// so showing it again doesn't ask twice).
    asking: BTreeSet<String>,
    /// Members screens shown in this step: told once, by [`people`].
    unannounced: BTreeSet<ScreenKey>,
    /// The external calendars: their kept files, occurrences and fetches.
    calendars: calendars::Calendars,
    /// The records in `builder` that have a part in reminders (`concerns_reminders`), kept as
    /// records come and go so the Reminders tool doesn't walk them all.
    reminder_ids: BTreeSet<String>,
    /// The settings records in `builder` (one: its id comes from the user's key; two only after
    /// a backup of another account was restored): the first by id is read, where the web keeps
    /// the first it read.
    settings_ids: BTreeSet<String>,
    /// The first day of the week the shell sent ([`Event::Start`]): its region's, or the
    /// settings' as the shell read them; the settings record's `weekStart` goes first.
    shell_week_start: i64,
}

/// [`Screens::picks`] from the picks kept (`current`: of this start and day).
fn picks_in<'a>(
    kept: &'a BTreeMap<(Picker, String), views::ViewPicks>,
    current: bool,
    picker: &Picker,
    v: &ViewData,
    cx: &Cx,
) -> Vec<std::borrow::Cow<'a, views::ViewPicks>> {
    v.lists
        .iter()
        .map(
            |l| match kept.get(&(picker.clone(), l.clone())).filter(|_| current) {
                Some(p) => std::borrow::Cow::Borrowed(p),
                None => std::borrow::Cow::Owned(picker.picks_of(v, cx, l)),
            },
        )
        .collect()
}

/// What the screens know of a list's people ([`people`]).
#[derive(Debug, Default)]
struct PeopleSlot {
    /// The server's last answer.
    data: Option<members::People>,
    /// To be asked: the screen was shown, or a flow changed the people since the last ask.
    stale: bool,
    /// The last ask failed: no rows, not asked again until the screen is shown again.
    failed: bool,
}

impl PeopleSlot {
    fn fetch(&self, asking: bool) -> members::Fetch {
        match (asking || self.stale, &self.data) {
            (true, None) => members::Fetch::Loading,
            (true, Some(_)) => members::Fetch::Refreshing,
            (false, _) if self.failed => members::Fetch::Failed,
            (false, Some(_)) => members::Fetch::Ready,
            (false, None) => members::Fetch::Loading,
        }
    }
}

/// The list whose people a finished sharing flow changed (as `sharing::State` drops its kept
/// members for).
fn changes_people<'a>(call: &'a sharing::Call, result: &sharing::Outcome) -> Option<&'a str> {
    use sharing::{Call as C, Outcome as O};
    match (call, result) {
        (
            C::Invite { list, .. }
            | C::InviteByEmail { list, .. }
            | C::WithdrawInvite { list }
            | C::SetRole { list, .. }
            | C::Remove { list, .. }
            | C::MakeOwner { list }
            | C::Leave { list },
            O::Invited { .. }
            | O::InvitedByEmail { .. }
            | O::Withdrawn
            | O::RoleSet
            | O::Removed { .. }
            | O::OwnerMade { .. }
            | O::Left,
        ) => Some(list),
        _ => None,
    }
}

/// The lists [`people`] keeps the people of, for these shown screens.
fn wanted_people(
    shown: &BTreeMap<ScreenKey, Screen>,
    cx: Option<&Cx>,
    view: &ViewData,
    spaces: &[ensydo_types::protocol::SpaceInfo],
) -> BTreeSet<String> {
    let mut out: BTreeSet<String> = shown
        .keys()
        .filter_map(|k| match k {
            ScreenKey::Members { list } => Some(list.clone()),
            _ => None,
        })
        .collect();
    // Delete account: every shared list the user owns.
    if shown
        .keys()
        .any(|k| matches!(k, ScreenKey::DeleteAccount { .. }))
    {
        out.extend(delete_account::wanted(spaces));
    }
    // Kept through a start (the view read again is the last one meanwhile), so a start
    // doesn't ask again. Only the chores Today could show: the user's, taking turns.
    let me = cx.and_then(|cx| cx.me.as_ref());
    // The Routines page: every chore taking turns, whoever takes part (its card says whose
    // turn it is); a routine's details and day: its own, archived or not.
    let page = shown
        .keys()
        .any(|k| matches!(k, ScreenKey::Routines { .. }));
    let details: BTreeSet<&str> = shown
        .keys()
        .filter_map(|k| match k {
            ScreenKey::Routine { id }
            | ScreenKey::RoutineDay { id, .. }
            | ScreenKey::RoutineMonth { id, .. } => Some(id.as_str()),
            _ => None,
        })
        .collect();
    // A routine's Move sheet: its own list's people (who's invited to it); its Share sheet's
    // also those of every list the user shares.
    for k in shown.keys() {
        match k {
            ScreenKey::RoutineMove { id, .. } => out.extend(routine_move::wanted(view, id)),
            ScreenKey::RoutineShare { id, .. } => {
                out.extend(routine_share::wanted(view, id, spaces));
            }
            _ => {}
        }
    }
    let routine_open: BTreeSet<&str> = shown
        .keys()
        .filter_map(|k| match k {
            ScreenKey::Routine { id } => Some(id.as_str()),
            _ => None,
        })
        .collect();
    let today = shown.contains_key(&ScreenKey::Today);
    if me.is_some() && (page || today || !details.is_empty()) {
        let all = view.habits.iter().chain(&view.archived_habits);
        out.extend(all.filter_map(|h| {
            let routine = h.get("routine")?;
            let active = !ensydo_kernel::js::truthy(h.get("archivedAt"));
            let asked = details.contains(text(h.get("id")).unwrap_or_default())
                || (active && (page || (today && ensydo_kernel::js::truthy(h.get("takesPart")))));
            // Where it can be checked in (the page, its details and day), any chore's: whether
            // its list is shared decides what a tap asks (`tapPlan`), and "Who did it?" names them.
            let checkable =
                details.contains(text(h.get("id")).unwrap_or_default()) || (active && page);
            let turns = text(routine.get("who").and_then(|w| w.get("mode"))) == Some("turns");
            // A routine's details: its list's people (its faces, whose it is, its people block).
            let wanted = routine_open.contains(text(h.get("id")).unwrap_or_default())
                || (text(routine.get("kind")) == Some("chore") && ((turns && asked) || checkable));
            let list = text(h.get("listId")).filter(|l| !l.is_empty())?;
            wanted.then(|| list.to_owned())
        }));
    }
    out
}

/// A JSON string, if it is one.
fn text(v: Option<&serde_json::Value>) -> Option<&str> {
    v.and_then(serde_json::Value::as_str)
}

impl Screens {
    /// The model of a shown screen.
    #[must_use]
    pub fn screen(&self, key: &ScreenKey) -> Option<&Screen> {
        self.shown.get(key)
    }

    /// The models of what's shown, by key.
    #[must_use]
    pub fn shown(&self) -> &BTreeMap<ScreenKey, Screen> {
        &self.shown
    }

    /// How many times [`Screens::shell_json`] wrote a long screen ([`window::is_long`]: a list,
    /// a view, Upcoming, an area, Today, Notes) out whole, for a shell that gave it no window:
    /// what grows with the account (zQK6zDIE). A shell reads it to see which screens it still
    /// reads whole.
    #[must_use]
    pub fn whole_reads(&self) -> u64 {
        self.whole_reads.get()
    }

    /// Shown screen `key`'s model as the shell reads it, as JSON: a long screen's head and the
    /// window the shell asked for ([`Event::Window`], [`window`]); else the whole model.
    ///
    /// # Errors
    /// When it can't be written (it always can: plain values).
    pub fn shell_json(&self, key: &ScreenKey) -> Option<serde_json::Result<String>> {
        let model = self.shown.get(key)?;
        let json = self
            .windows
            .get(key)
            .and_then(|&at| window::json(model, at))
            .or_else(|| {
                if window::is_long(model) {
                    self.whole_reads
                        .set(self.whole_reads.get().saturating_add(1));
                }
                Some(serde_json::to_string(model))
            })?;
        #[cfg(feature = "markdown")]
        let json = json.and_then(|json| {
            title_links::with_linked_tasks(
                json,
                self.server.as_deref(),
                self.builder.view(),
                &mut self.link_index.borrow_mut(),
            )
            .map(|(json, linked)| {
                let mut all = self.linked.borrow_mut();
                match linked {
                    Some(l) => all.insert(key.clone(), l),
                    None => all.remove(key),
                };
                json
            })
        });
        Some(json)
    }

    /// The context, once started.
    #[must_use]
    pub fn cx(&self) -> Option<&Cx> {
        self.cx.as_ref()
    }

    /// The view the screens are worked out of.
    #[must_use]
    pub fn view(&self) -> &ViewData {
        self.builder.view()
    }

    /// Quick add's preview, in the started context (UTC and English before a start).
    #[must_use]
    pub fn quick_add(&self, input: &quick_add::QuickAddInput) -> quick_add::QuickAddPreview {
        quick_preview(&self.targets, self.cx.as_ref(), input)
    }

    /// What a date typed into the When picker reads as (`when_text`), in the started context (UTC
    /// and English before a start); `None` while it isn't all date.
    #[must_use]
    pub fn when_text(&self, input: &when_text::WhenTextInput) -> Option<when_text::WhenReading> {
        when_text::reading(&self.cx_at(input.now), input)
    }

    /// The When picker's "Other…" reminder (`reminder_other`), in the started context.
    #[must_use]
    pub fn reminder_other(
        &self,
        input: &reminder_other::OtherInput,
    ) -> reminder_other::OtherReminder {
        reminder_other::other(&self.cx_at(input.now), input)
    }

    /// A new task's card before it's added (`draft_card`): its picks after a tap, and the card
    /// that shows them, in the started context.
    #[must_use]
    pub fn draft_card(&self, input: draft_card::DraftInput) -> draft_card::DraftCard {
        draft_card::build(self.view(), &self.cx_at(input.now), input)
    }

    /// The routine editor for `input` (`routine_editor`), in the started context; none for a
    /// routine that isn't there or that the user only watches.
    #[must_use]
    pub fn routine_editor(
        &self,
        input: routine_editor::EditorInput,
    ) -> Option<routine_editor::Editor> {
        let fallback;
        let cx = if let Some(cx) = self.cx.as_ref() {
            cx
        } else {
            fallback = fallback_cx(0);
            &fallback
        };
        routine_editor::editor(self.view(), cx, &|list| self.list_members(list), input)
    }

    /// What quick add reads, as a value another thread can keep: the lists it can name (shared,
    /// not copied) and the context. A host previews keystrokes with it without waiting for the
    /// core.
    #[must_use]
    pub fn quick_source(&self) -> QuickSource {
        QuickSource {
            lists: Arc::clone(&self.targets),
            cx: self.cx.clone(),
        }
    }

    /// A list's people as the screens know them (`None` while not known).
    pub(crate) fn list_members(&self, list: &str) -> Option<&members::People> {
        self.people.get(list)?.data.as_ref()
    }

    /// A list's people for turns (`listPeople`), `None` while not known.
    pub(crate) fn list_people(&self, list: &str) -> Option<Vec<String>> {
        let data = self.people.get(list)?.data.as_ref()?;
        let me = self.cx.as_ref().and_then(|cx| cx.me.as_deref());
        routines::list_people(&data.members, me)
    }

    /// The Share sheet asked for, worked out as it would be shown (shown or not), with who each
    /// person is; `None` before a start or for a routine that isn't there.
    pub(crate) fn routine_share(
        &self,
        asked: &routine_share::Asked<'_>,
    ) -> Option<routine_share::Worked> {
        let cx = self.cx.as_ref()?;
        let members = |list: &str| self.people.get(list)?.data.as_ref();
        let failed = |list: &str| self.people.get(list).is_some_and(|p| p.failed);
        let known = routine_share::Known {
            spaces: &self.spaces,
            people: &members,
            failed: &failed,
        };
        routine_share::work_out(self.builder.view(), cx, asked, &known)
    }

    /// The spaces the user is in as of the last pull.
    pub(crate) fn spaces(&self) -> &[ensydo_types::protocol::SpaceInfo] {
        &self.spaces
    }

    /// The started context, or before a start UTC and English at `now` (ms).
    pub(crate) fn cx_at(&self, now: i64) -> std::borrow::Cow<'_, Cx> {
        self.cx.as_ref().map_or_else(
            || std::borrow::Cow::Owned(fallback_cx(now)),
            std::borrow::Cow::Borrowed,
        )
    }

    fn compute(&self, key: &ScreenKey) -> Screen {
        let Some(cx) = self.cx.as_ref().filter(|_| self.loaded) else {
            return self.kept.get(key).cloned().unwrap_or(Screen::Loading);
        };
        let v = self.builder.view();
        let rows = row::Rows::kept(v, &cx.today, cx.me.as_deref(), &self.rows);
        let people = |list: &str| {
            let data = self.people.get(list)?.data.as_ref()?;
            routines::list_people(&data.members, cx.me.as_deref())
        };
        match key {
            ScreenKey::Today => {
                // (Picked by `refresh_telling` beforehand; a list not picked is walked here, and
                // every list when the picks are of another start or day: Today shown again.)
                let current = self.today_picked.as_ref().is_some_and(|(generation, day)| {
                    *generation == self.generation && *day == cx.today
                });
                let mut picks = today::TodayPicks::default();
                for id in &v.lists {
                    let fresh;
                    let (open, done) = match self.today_picks.get(id).filter(|_| current) {
                        Some(p) => p,
                        None => {
                            fresh = today::picks_of(v, cx, id);
                            &fresh
                        }
                    };
                    picks.open.extend(open.iter().cloned());
                    picks.done.extend(done.iter().cloned());
                }
                let mut t = today::build_from(v, cx, &people, &picks);
                t.events = calendars::today(&self.calendars, v, cx);
                Screen::Today(Box::new(t))
            }
            ScreenKey::Routines { look } => {
                Screen::Routines(Box::new(routines_page::page(v, cx, look, &people)))
            }
            ScreenKey::Routine { id } => {
                let members = |list: &str| self.people.get(list)?.data.as_ref();
                routines_page::details(v, cx, id, &people, &self.spaces, &members)
                    .map_or(Screen::Missing, |d| Screen::Routine(Box::new(d)))
            }
            ScreenKey::RoutineDay { id, date } => {
                let members = |list: &str| self.people.get(list)?.data.as_ref();
                routine_day::build(v, cx, id, date, &people, &members)
                    .map_or(Screen::Missing, |d| Screen::RoutineDay(Box::new(d)))
            }
            ScreenKey::RoutineMove { id, pick } => {
                let members = |list: &str| self.people.get(list)?.data.as_ref();
                routine_move::build(v, cx, id, pick.as_ref(), &self.spaces, &members)
                    .map_or(Screen::Missing, |m| Screen::RoutineMove(Box::new(m)))
            }
            ScreenKey::RoutineShare { id, picks, mode } => {
                let members = |list: &str| self.people.get(list)?.data.as_ref();
                let failed = |list: &str| self.people.get(list).is_some_and(|p| p.failed);
                let asked = routine_share::Asked {
                    id,
                    picks: picks.as_deref(),
                    mode: mode.as_deref(),
                };
                let known = routine_share::Known {
                    spaces: &self.spaces,
                    people: &members,
                    failed: &failed,
                };
                routine_share::work_out(v, cx, &asked, &known)
                    .map_or(Screen::Missing, |w| Screen::RoutineShare(Box::new(w.model)))
            }
            ScreenKey::RoutineMonth { id, month } => {
                let members = |list: &str| self.people.get(list)?.data.as_ref();
                routine_month::build(v, cx, id, month.as_deref(), &members)
                    .map_or(Screen::Missing, |m| Screen::RoutineMonth(Box::new(m)))
            }
            ScreenKey::Reminders { .. } | ScreenKey::Alarms => {
                let records: Vec<HabitRecord<'_>> = self
                    .reminder_ids
                    .iter()
                    .filter_map(|id| self.builder.get(id))
                    .map(|r| HabitRecord {
                        id: &r.id,
                        space_id: &r.space_id,
                        payload: r.payload.as_ref(),
                    })
                    .collect();
                match key {
                    ScreenKey::Reminders { kinds } => {
                        Screen::Reminders(Box::new(reminders::build(&records, v, cx, kinds)))
                    }
                    _ => {
                        // The nudge reads every record (what's overdue, the settings, the lists).
                        let all: Vec<HabitRecord<'_>> = self
                            .builder
                            .ids()
                            .filter_map(|id| self.builder.get(id))
                            .map(|r| HabitRecord {
                                id: &r.id,
                                space_id: &r.space_id,
                                payload: r.payload.as_ref(),
                            })
                            .collect();
                        let watched = alarms::watched_lists(&self.spaces);
                        Screen::Alarms(Box::new(alarms::build(&records, &all, &watched, v, cx)))
                    }
                }
            }
            ScreenKey::Notes { look } => Screen::Notes(Box::new(notes::build(v, cx, look))),
            ScreenKey::Settings => {
                Screen::Settings(Box::new(settings::build(v, self.settings_fields())))
            }
            ScreenKey::SettingsSearch {
                query,
                labels,
                sections,
            } => Screen::SettingsSearch(Box::new(settings::search(query, labels, sections))),
            ScreenKey::Calendars => {
                Screen::Calendars(Box::new(calendars::screen(&self.calendars, v, cx)))
            }
            ScreenKey::Calendar { month } => {
                let layers = calendar_page::Layers::of(self.settings_fields());
                let picks = self.picks(&Picker::Calendar(month.clone()), v, cx);
                let picks: Vec<&views::ViewPicks> = picks.iter().map(AsRef::as_ref).collect();
                Screen::Calendar(Box::new(calendar_page::build(
                    v,
                    cx,
                    &self.calendars,
                    &layers,
                    month.as_deref(),
                    &picks,
                )))
            }
            ScreenKey::CalendarDays { from, count } => {
                let layers = calendar_page::Layers::of(self.settings_fields());
                let picks = self.picks(&Picker::CalendarDays(from.clone(), *count), v, cx);
                let picks: Vec<&views::ViewPicks> = picks.iter().map(AsRef::as_ref).collect();
                Screen::CalendarDays(Box::new(calendar_days::build(
                    v,
                    cx,
                    &self.calendars,
                    &layers,
                    (from.as_deref(), *count),
                    &picks,
                )))
            }
            ScreenKey::List { id, look } => {
                list::build_with(&rows, v, cx, id, look).map_or(Screen::Missing, |mut l| {
                    l.move_targets = browse::move_targets(v, &self.spaces, id);
                    Screen::List(Box::new(l))
                })
            }
            ScreenKey::Board { id, look } => board::build_with(&rows, v, cx, id, look)
                .map_or(Screen::Missing, |b| Screen::Board(Box::new(b))),
            ScreenKey::Area { id } => area::build_with(&rows, v, &self.spaces, id)
                .map_or(Screen::Missing, |a| Screen::Area(Box::new(a))),
            ScreenKey::CalendarLayers => Screen::CalendarLayers(Box::new(calendar_layers::build(
                v,
                self.settings_fields(),
                &self.spaces,
            ))),
            ScreenKey::CalendarEvent { key } => calendar_event::build(&self.calendars, v, cx, key)
                .map_or(Screen::Missing, |e| Screen::CalendarEvent(Box::new(e))),
            ScreenKey::Task { id } => task::build(v, cx, id).map_or(Screen::Missing, |t| {
                #[cfg(feature = "markdown")]
                let t = task::TaskCard {
                    code: self.link_index.borrow_mut().task_code(id, v),
                    ..t
                };
                Screen::Task(Box::new(t))
            }),
            ScreenKey::Upcoming => {
                let picks = self.picks(&Picker::Upcoming, v, cx);
                let picks: Vec<&views::ViewPicks> = picks.iter().map(AsRef::as_ref).collect();
                let mut u = upcoming::build_from(&rows, v, cx, &picks);
                u.events = calendars::upcoming(&self.calendars, v, cx);
                Screen::Upcoming(Box::new(u))
            }
            ScreenKey::Browse => Screen::Browse(Box::new(browse::build_with(v, cx, &self.spaces))),
            ScreenKey::Bar {
                slots,
                opens,
                recent,
                current,
            } => Screen::Bar(Box::new(bar::build(
                v,
                cx,
                slots,
                opens,
                &bar::Recent {
                    ids: recent,
                    current: current.as_deref(),
                },
            ))),
            ScreenKey::Archive => {
                Screen::Archive(Box::new(bins::build(v, cx, bins::Which::Archive)))
            }
            ScreenKey::Trash => Screen::Trash(Box::new(bins::build(v, cx, bins::Which::Trash))),
            ScreenKey::View { view, look } => {
                let picks = self.picks(&Picker::View(view.clone()), v, cx);
                let picks: Vec<&views::ViewPicks> = picks.iter().map(AsRef::as_ref).collect();
                views::build_from(&rows, v, cx, view, look, &picks)
                    .map_or(Screen::Missing, |s| Screen::View(Box::new(s)))
            }
            ScreenKey::Search { query } => {
                Screen::Search(Box::new(search::build_from(&rows, v, cx, query)))
            }
            ScreenKey::Selection { ids } => {
                Screen::Selection(Box::new(selection::build(v, cx, ids)))
            }
            ScreenKey::TagPicker {
                ids,
                query,
                first,
                many,
                draft,
            } => {
                let known = std::rc::Rc::clone(self.tags.borrow_mut().get_or_insert_with(|| {
                    std::rc::Rc::new(settings::tag_rows(v, self.settings_fields()))
                }));
                if let Some(draft) = draft {
                    return Screen::TagPicker(Box::new(tag_picker::build_draft(
                        self.settings_fields(),
                        &known,
                        draft,
                        query,
                        first.as_deref(),
                    )));
                }
                Screen::TagPicker(Box::new(tag_picker::build(
                    v,
                    self.settings_fields(),
                    &known,
                    ids,
                    query,
                    first.as_deref(),
                    *many,
                )))
            }
            ScreenKey::Members { list } => {
                let slot = self.people.get(list);
                let asking = self.asking.contains(list);
                let fetch = slot.map_or(members::Fetch::Loading, |p| p.fetch(asking));
                let people = slot.and_then(|p| p.data.as_ref());
                Screen::Members(Box::new(members::build(v, cx, list, people, fetch)))
            }
            ScreenKey::DeleteAccount { picks } => {
                let people = |list: &str| self.people.get(list)?.data.as_ref();
                let fetch = |list: &str| {
                    let asking = self.asking.contains(list);
                    self.people
                        .get(list)
                        .map_or(members::Fetch::Loading, |p| p.fetch(asking))
                };
                let known = delete_account::Known {
                    spaces: self.spaces_read.then_some(self.spaces.as_slice()),
                    people: &people,
                    fetch: &fetch,
                };
                Screen::DeleteAccount(Box::new(delete_account::build(
                    v,
                    cx.me.as_deref(),
                    picks,
                    &known,
                )))
            }
        }
    }

    /// Whether screen `key` can change with the tasks `touched` touched; those it can't keep
    /// their models. Screens that read more than their tasks (Today's events, a task's card, the
    /// tools) are worked out again whatever.
    fn concerns(&self, key: &ScreenKey, touched: &Touched) -> bool {
        let Some(cx) = self.cx.as_ref() else {
            return true;
        };
        let v = self.builder.view();
        let any = |f: &dyn Fn(&Obj) -> bool| touched.tasks.iter().any(f);
        match key {
            ScreenKey::List { id, .. } | ScreenKey::Board { id, .. } => {
                any(&|t| t.get("listId").and_then(serde_json::Value::as_str) == Some(id.as_str()))
            }
            ScreenKey::Area { id } => {
                // Its lists (a list moved into or out of it is a list change: every screen is
                // worked out again; a task moved out is touched as it was too).
                let lists = area::lists_of(v, &self.spaces, id).unwrap_or_default();
                any(&|t| {
                    t.get("listId")
                        .and_then(serde_json::Value::as_str)
                        .is_some_and(|l| lists.iter().any(|x| x == l))
                })
            }
            ScreenKey::Upcoming => any(&|t| upcoming::concerns(cx, t)),
            // (The bar's places are Browse's: Assigned shows with a task assigned to me.)
            ScreenKey::Browse | ScreenKey::Bar { .. } => any(&|t| browse::concerns(cx, t)),
            ScreenKey::Archive => any(&|t| bins::concerns(v, bins::Which::Archive, t)),
            ScreenKey::Trash => any(&|t| bins::concerns(v, bins::Which::Trash, t)),
            ScreenKey::Search { query } => any(&|t| search::concerns(v, cx, query, t)),
            ScreenKey::View { view, .. } => any(&|t| views::concerns(v, cx, view, t)),
            ScreenKey::Notes { .. } => any(&|t| notes::concerns(t)),
            // Words only: no task changes it.
            ScreenKey::SettingsSearch { .. } => false,
            // (The view's task leaves its snooze out: the stored record has it. A snooze taken
            // off a task without reminders is dropped at the alarm's tick.)
            ScreenKey::Alarms => any(&|t| {
                alarms::concerns(t)
                    || t.get("id")
                        .and_then(serde_json::Value::as_str)
                        .and_then(|id| self.builder.get(id))
                        .and_then(|r| r.payload.as_ref())
                        .and_then(|p| p.get("fields"))
                        .is_some_and(|f| ensydo_kernel::js::truthy(f.get("snoozedUntil")))
            }),
            ScreenKey::Selection { ids } => any(&|t| selection::concerns(ids, t)),
            ScreenKey::TagPicker { ids, .. } => any(&|t| tag_picker::concerns(ids, t)),
            ScreenKey::Calendar { month } => {
                any(&|t| calendar_page::concerns(t, cx, month.as_deref()))
            }
            ScreenKey::CalendarDays { from, count } => {
                any(&|t| calendar_days::concerns(t, cx, from.as_deref(), *count))
            }
            // Its tags and their open counts: only a task carrying tags (as it was or is now)
            // changes them; the settings record changing is more than tasks (worked out again).
            ScreenKey::Settings => any(&|t| tag_picker::tagged(t)),
            // Its calendar's records and files, never a task.
            ScreenKey::CalendarEvent { .. } => false,
            // Lists, routines and calendars: never a task.
            ScreenKey::CalendarLayers => false,
            _ => true,
        }
    }

    /// The settings record's fields: the first by id, as the web keeps the first it read.
    fn settings_fields(&self) -> Option<&serde_json::Map<String, serde_json::Value>> {
        self.settings_ids
            .iter()
            .find_map(|id| self.builder.get(id))
            .and_then(|r| r.payload.as_ref())
            .and_then(|p| p.get("fields"))
            .and_then(serde_json::Value::as_object)
    }

    /// Sets the week's first day as `format.svelte.ts` `weekStartsOn`: the settings record's
    /// `weekStart` ("mon", "sun"), else ("auto") the shell's. A change picks every list again.
    fn follow_week_start(&mut self) {
        let week_start = match self
            .settings_fields()
            .and_then(|f| f.get("weekStart"))
            .and_then(serde_json::Value::as_str)
        {
            Some("sun") => 0,
            Some("mon") => 1,
            _ => self.shell_week_start,
        };
        if let Some(cx) = self.cx.as_mut().filter(|cx| cx.week_start != week_start) {
            cx.week_start = week_start;
            self.today_picked = None;
            self.view_picked = None;
        }
    }

    /// Works out every shown screen again; tells the shell those that changed.
    fn refresh(&mut self, fx: &mut Effects<'_>) {
        self.refresh_telling(fx, BTreeSet::new(), None);
    }

    /// [`Screens::refresh`], telling `also` (shown keys) whether or not they changed; with
    /// `touched`, only the screens it concerns.
    fn refresh_telling(
        &mut self,
        fx: &mut Effects<'_>,
        also: BTreeSet<ScreenKey>,
        touched: Option<&Touched>,
    ) {
        self.follow_week_start();
        // A task's tags changed (or more than tasks did): the tag sheet's tags are read again.
        if touched.is_none_or(|t| t.tasks.iter().any(tag_picker::tagged)) {
            self.tags.borrow_mut().take();
        }
        if self.shown.contains_key(&ScreenKey::Today) {
            self.pick_today();
        }
        self.pick_views();
        let keys: Vec<ScreenKey> = self.shown.keys().cloned().collect();
        let mut changed: Vec<ScreenKey> = also
            .into_iter()
            .filter(|k| self.shown.contains_key(k))
            .collect();
        let held_touched = touched.is_some_and(|t| {
            self.held.as_deref().is_some_and(|h| {
                t.tasks
                    .iter()
                    .any(|o| o.get("id").and_then(serde_json::Value::as_str) == Some(h))
            })
        });
        for key in keys {
            // A change to the task held reaches the views holding it even once it no longer
            // belongs there, and isn't patched in: worked out again, it's kept where it was.
            let holds = held_touched && held::holds(&key);
            if !holds && touched.is_some_and(|t| !self.concerns(&key, t)) {
                continue;
            }
            let patched = touched.filter(|_| !holds).map(|t| self.patch(&key, t));
            if let Some(list_patch::Patched::Done(told)) = patched {
                if told && !changed.contains(&key) {
                    changed.push(key);
                }
                continue;
            }
            let mut next = self.compute(&key);
            if let (Some(id), Some(cx)) = (&self.held, self.cx.as_ref().filter(|_| self.loaded)) {
                let v = self.builder.view();
                let rows = row::Rows::kept(v, &cx.today, cx.me.as_deref(), &self.rows);
                held::apply(
                    self.shown.get(&key),
                    &mut next,
                    id,
                    v,
                    &rows,
                    &cx.today,
                    cx.me.as_deref(),
                );
            }
            self.tally(&key);
            // (A patch that gave up may have left the model half done: told all the same.)
            if patched == Some(list_patch::Patched::Spoiled) || self.shown.get(&key) != Some(&next)
            {
                self.shown.insert(key.clone(), next);
                if !changed.contains(&key) {
                    changed.push(key);
                }
            }
        }
        #[cfg(feature = "markdown")]
        for (key, linked) in self.linked.borrow().iter() {
            if self.shown.contains_key(key)
                && !changed.contains(key)
                && touched.is_none_or(|t| linked.touched_by(&t.tasks))
            {
                changed.push(key.clone());
            }
        }
        if !changed.is_empty() {
            fx.tell(Effect::Screens { changed });
        }
    }

    /// Works out again only the events of shown Today and Upcoming (an event ended, nothing else
    /// moved), telling those that changed; their tasks are kept as they are.
    fn refresh_events(&mut self, fx: &mut Effects<'_>) {
        let Some(cx) = self.cx.as_ref() else {
            return;
        };
        let view = self.builder.view();
        let mut changed = Vec::new();
        if let Some(Screen::Today(t)) = self.shown.get_mut(&ScreenKey::Today) {
            let events = calendars::today(&self.calendars, view, cx);
            if t.events != events {
                t.events = events;
                changed.push(ScreenKey::Today);
            }
        }
        if let Some(Screen::Upcoming(u)) = self.shown.get_mut(&ScreenKey::Upcoming) {
            let events = calendars::upcoming(&self.calendars, view, cx);
            if u.events != events {
                u.events = events;
                changed.push(ScreenKey::Upcoming);
            }
        }
        if !changed.is_empty() {
            fx.tell(Effect::Screens { changed });
        }
    }

    /// Patches shown screen `key`'s model with what `touched` touched ([`list_patch`],
    /// [`views_patch`], [`upcoming_patch`]).
    fn patch(&mut self, key: &ScreenKey, touched: &Touched) -> list_patch::Patched {
        let Some(cx) = self.cx.as_ref().filter(|_| self.loaded) else {
            return list_patch::Patched::Not;
        };
        if let Some(picker @ (Picker::View(_) | Picker::Upcoming)) = Picker::of(key) {
            let view = self.builder.view();
            let current = self.view_picked.as_ref().is_some_and(|(generation, day)| {
                *generation == self.generation && *day == cx.today
            });
            let picks = picks_in(&self.view_picks, current, &picker, view, cx);
            let picks: Vec<&views::ViewPicks> = picks.iter().map(AsRef::as_ref).collect();
            let rows = row::Rows::kept(view, &cx.today, cx.me.as_deref(), &self.rows);
            return match self.shown.get_mut(key) {
                Some(Screen::View(model)) => {
                    views_patch::patch(model, &touched.tasks, &picks, &rows, view, &cx.today)
                }
                Some(Screen::Upcoming(model)) => {
                    upcoming_patch::patch(model, &touched.tasks, &picks, &rows, view, &cx.today)
                }
                _ => list_patch::Patched::Not,
            };
        }
        let (Some(mut tally), Some(Screen::List(model))) =
            (self.tallies.get(key).copied(), self.shown.get_mut(key))
        else {
            return list_patch::Patched::Not;
        };
        let view = self.builder.view();
        let rows = row::Rows::kept(view, &cx.today, cx.me.as_deref(), &self.rows);
        let patched = list_patch::patch(model, &mut tally, &touched.tasks, &rows, view);
        if matches!(patched, list_patch::Patched::Done(true)) {
            // The chips count the list's tasks: their tags, people and kinds may have changed.
            model.filters = list::filters_unfiltered(view, cx.me.as_deref(), &model.id);
        }
        if matches!(patched, list_patch::Patched::Done(_)) {
            self.tallies.insert(key.clone(), tally);
        }
        patched
    }

    /// Keeps what patching `key`'s model needs, as it was just worked out.
    fn tally(&mut self, key: &ScreenKey) {
        let tally = match key {
            // A filtered list is laid out again on each change (the filter picks among its tasks).
            ScreenKey::List { id, look } if self.loaded && look.filter.is_none() => {
                list_patch::tally(self.builder.view(), id)
            }
            _ => None,
        };
        match tally {
            Some(t) => self.tallies.insert(key.clone(), t),
            None => self.tallies.remove(key),
        };
    }

    /// Brings [`Screens::today_picks`] up to the view: the lists not picked yet (all of them on a
    /// new start or day).
    fn pick_today(&mut self) {
        let Some(cx) = self.cx.as_ref().filter(|_| self.loaded) else {
            return;
        };
        let stamp = (self.generation, cx.today.clone());
        if self.today_picked.as_ref() != Some(&stamp) {
            self.today_picks.clear();
            self.today_picked = Some(stamp);
        }
        let view = self.builder.view();
        for id in &view.lists {
            if !self.today_picks.contains_key(id) {
                self.today_picks
                    .insert(id.clone(), today::picks_of(view, cx, id));
            }
        }
    }

    /// What `picker` takes from each shown list: picked by `refresh_telling` beforehand (as
    /// Today's), else (another start or day: shown again) picked here.
    fn picks<'a>(
        &'a self,
        picker: &Picker,
        v: &ViewData,
        cx: &Cx,
    ) -> Vec<std::borrow::Cow<'a, views::ViewPicks>> {
        let current = self
            .view_picked
            .as_ref()
            .is_some_and(|(generation, day)| *generation == self.generation && *day == cx.today);
        picks_in(&self.view_picks, current, picker, v, cx)
    }

    /// Brings [`Screens::view_picks`] up to the view for the shown views and Upcoming, as
    /// [`Screens::pick_today`]; forgets those of screens not shown.
    fn pick_views(&mut self) {
        let Some(cx) = self.cx.as_ref().filter(|_| self.loaded) else {
            return;
        };
        let stamp = (self.generation, cx.today.clone());
        if self.view_picked.as_ref() != Some(&stamp) {
            self.view_picks.clear();
            self.view_picked = Some(stamp);
        }
        let pickers: BTreeSet<Picker> = self.shown.keys().filter_map(Picker::of).collect();
        self.view_picks.retain(|(p, _), _| pickers.contains(p));
        let view = self.builder.view();
        for picker in pickers {
            for id in &view.lists {
                self.view_picks
                    .entry((picker.clone(), id.clone()))
                    .or_insert_with(|| picker.picks_of(view, cx, id));
            }
        }
    }

    /// The lists [`people`] keeps the people of.
    fn wanted_people(&self) -> BTreeSet<String> {
        wanted_people(
            &self.shown,
            self.cx.as_ref(),
            self.builder.view(),
            &self.spaces,
        )
    }

    /// Keeps the calendars in step with the records and the clock (once every record was read);
    /// whether what the screens show changed.
    fn calendars_step(&mut self, fx: &mut Effects<'_>) -> bool {
        let Some(cx) = self.cx.as_ref().filter(|_| self.loaded) else {
            return false;
        };
        calendars::step(&mut self.calendars, self.builder.view(), cx, fx)
    }

    /// Brings the view up to the records: the kernel patches it with what changed since. With
    /// `before` (the records read, as the view had them), what they touched when that was tasks
    /// alone.
    fn rebuild(&mut self, before: Option<BTreeMap<String, Option<Obj>>>) -> Option<Touched> {
        let cx = self.cx.as_ref()?;
        let watched = IndexMap::new();
        let guess = self.builder.personal_guess().map(str::to_owned);
        let delta = self.builder.update(&ViewOptions {
            inbox_name: &cx.inbox_name,
            me: cx.me.as_deref().or(guess.as_deref()),
            watched: &watched,
        });
        #[cfg(feature = "markdown")]
        title_links::follow(
            self.link_index.get_mut(),
            before.as_ref().filter(|_| !delta.full),
            self.builder.view(),
        );
        let touched = before.and_then(|b| touched(&delta, b, self.builder.view()));
        // The rows of what changed are made again; all of them when more than tasks changed.
        match &touched {
            Some(t) => self.rows.get_mut().forget(
                t.tasks
                    .iter()
                    .filter_map(|t| t.get("id").and_then(serde_json::Value::as_str)),
            ),
            None => self.rows.get_mut().clear(),
        }
        if delta.full {
            self.today_picks.clear();
        }
        // A list's picks stay while what changed in it is no task Today can pick (as it was or is
        // now): the others keep their order.
        let forget: BTreeSet<String> = match (&touched, self.cx.as_ref()) {
            (Some(t), Some(cx)) => t
                .tasks
                .iter()
                .filter(|t| today::concerns(cx, t))
                .filter_map(|t| t.get("listId").and_then(serde_json::Value::as_str))
                .map(str::to_owned)
                .collect(),
            _ => delta
                .lists
                .iter()
                .chain(
                    delta
                        .tasks
                        .iter()
                        .flat_map(|c| [&c.before, &c.after])
                        .flatten()
                        .map(|t| &t.list_id),
                )
                .cloned()
                .collect(),
        };
        for list in &forget {
            self.today_picks.remove(list);
        }
        // A view's and Upcoming's, the same by what they concern; a filter's rules changing, all.
        match (&touched, self.cx.as_ref()) {
            _ if delta.full || delta.filters => self.view_picks.clear(),
            (Some(t), Some(cx)) => {
                let view = self.builder.view();
                self.view_picks.retain(|(picker, list), picks| {
                    let ids: BTreeSet<&str> = t
                        .tasks
                        .iter()
                        .filter(|t| {
                            t.get("listId").and_then(serde_json::Value::as_str)
                                == Some(list.as_str())
                                && picker.concerns(view, cx, t)
                        })
                        .filter_map(|t| t.get("id").and_then(serde_json::Value::as_str))
                        .collect();
                    // A view's picks of the touched tasks alone, the list's others kept.
                    ids.is_empty()
                        || matches!(picker, Picker::View(kind)
                            if views::patch_picks(view, cx, kind, list, picks, &ids).is_some())
                });
            }
            _ => self
                .view_picks
                .retain(|(_, list), _| !forget.contains(list)),
        }
        if delta.full || delta.list_order || !delta.lists.is_empty() {
            let targets = quick_add::targets(self.builder.view());
            if *self.targets != *targets {
                self.targets = targets.into();
            }
        }
        touched
    }

    /// Takes the records read (`None`: gone), patches the view and works the shown screens out
    /// again: with `touched_only`, only those what the records touched concerns ([`Touched`]).
    fn apply(
        &mut self,
        records: Vec<(String, Option<LocalRecord>)>,
        touched_only: bool,
        fx: &mut Effects<'_>,
    ) {
        let before = touched_only.then(|| {
            let view = self.builder.view();
            records
                .iter()
                .map(|(id, _)| (id.clone(), view.tasks.get(id).cloned()))
                .collect::<BTreeMap<String, Option<Obj>>>()
        });
        for (id, r) in records {
            self.take(&id, r);
        }
        let touched = self.rebuild(before);
        // (The calendars changing what shows is more than tasks.)
        let calendars = self.calendars_step(fx);
        self.refresh_telling(fx, BTreeSet::new(), touched.as_ref().filter(|_| !calendars));
    }

    /// Takes a record as read: added or replaced unless what's there is newer; removed when it's
    /// gone or has no payload (one the device can't read yet).
    fn take(&mut self, id: &str, record: Option<LocalRecord>) {
        if let Some(r) = &record
            && self
                .revs
                .get(id)
                .is_some_and(|&(rev, seq)| rev > r.rev || seq > r.seq)
        {
            return;
        }
        match record {
            Some(r) if r.payload.is_some() => {
                self.revs.insert(r.id.clone(), (r.rev, r.seq));
                self.builder.add(Record {
                    id: r.id,
                    space_id: r.space_id,
                    payload: r.payload,
                });
            }
            _ => {
                self.revs.remove(id);
                self.builder.remove(id);
            }
        }
        self.note(id);
    }

    /// Keeps [`Screens::reminder_ids`] and [`Screens::settings_ids`] up to date for `id`, as
    /// `builder` holds it now.
    fn note(&mut self, id: &str) {
        let payload = self.builder.get(id).and_then(|r| r.payload.as_ref());
        let concerns = ensydo_kernel::reminders::concerns_reminders(payload);
        let settings = payload
            .and_then(|p| p.get("type"))
            .is_some_and(|t| t == "settings");
        for (set, on) in [
            (&mut self.reminder_ids, concerns),
            (&mut self.settings_ids, settings),
        ] {
            if on {
                set.insert(id.to_owned());
            } else {
                set.remove(id);
            }
        }
    }

    /// Reads every record again, keeping the models meanwhile: after a sync, which may also have
    /// removed records without telling (a list left, a purge), so reading what it named isn't
    /// enough.
    fn reload(&mut self, fx: &mut Effects<'_>) {
        if self.cx.is_none() || !self.loaded {
            return;
        }
        fx.ask(
            Effect::Storage(StorageOp::All),
            crate::Waiting::Screens(Waiting::Load {
                generation: self.generation,
            }),
        );
        self.read_spaces(fx);
    }

    /// Asks for the spaces stored at the last pull ([`Screens::spaces`]), while a screen that
    /// needs them is shown (a routine's Move sheet, Browse's shared areas): when it's shown, and
    /// after a sync.
    fn read_spaces(&self, fx: &mut Effects<'_>) {
        if !self.shown.keys().any(needs_spaces) {
            return;
        }
        fx.ask(
            Effect::Storage(StorageOp::GetMeta {
                key: ensydo_kernel::sync::engine::meta::SPACES.to_owned(),
            }),
            crate::Waiting::Screens(Waiting::Spaces {
                generation: self.generation,
            }),
        );
    }

    fn reread(&mut self, ids: Vec<String>, fx: &mut Effects<'_>) {
        if ids.is_empty() || self.cx.is_none() {
            return;
        }
        if !self.loaded {
            self.stale.extend(ids);
            return;
        }
        let generation = self.generation;
        fx.ask(
            Effect::Storage(StorageOp::GetMany { ids: ids.clone() }),
            crate::Waiting::Screens(Waiting::Reread { generation, ids }),
        );
    }
}

/// A screen built with the stored spaces ([`Screens::spaces`]): a routine's Move and Share
/// sheets, Browse (its areas' owners and people), a list (its Move to area) and a routine's
/// details (whose a watched one is: its list's owner).
fn needs_spaces(key: &ScreenKey) -> bool {
    matches!(
        key,
        ScreenKey::RoutineMove { .. }
            | ScreenKey::RoutineShare { .. }
            | ScreenKey::DeleteAccount { .. }
            | ScreenKey::Browse
            | ScreenKey::List { .. }
            | ScreenKey::Routine { .. }
    )
}

/// Handles an [`Event`].
pub fn update(s: &mut Screens, event: Event, fx: &mut Effects<'_>) {
    match event {
        Event::Start {
            now,
            zone,
            me,
            inbox_name,
            language,
            week_starts_on,
            email,
            server,
        } => {
            let tz = Tz::named(&zone);
            s.server = server;
            s.zone = zone;
            s.shell_week_start = i64::from(week_starts_on.unwrap_or(1).min(1));
            s.kept.clear();
            #[expect(clippy::cast_precision_loss, reason = "ms, < 2^53")]
            let now = now as f64;
            s.cx = Some(Cx {
                now,
                today: tz.local_date(now),
                tz,
                me,
                inbox_name,
                language,
                week_start: s.shell_week_start,
                email,
            });
            s.generation = s.generation.wrapping_add(1);
            s.loaded = false;
            s.spaces_read = false;
            s.stale.clear();
            // The kept screens first, then every record.
            fx.ask(
                Effect::Storage(StorageOp::GetMeta {
                    key: kept::KEY.to_owned(),
                }),
                crate::Waiting::Screens(Waiting::Kept {
                    generation: s.generation,
                }),
            );
            s.refresh(fx);
        }
        Event::Tick { now } => {
            let Some(cx) = s.cx.as_mut() else { return };
            let now_ms = now;
            #[expect(clippy::cast_precision_loss, reason = "ms, < 2^53")]
            let now = now as f64;
            cx.now = now;
            let today = cx.tz.local_date(now);
            let new_day = today != cx.today;
            if new_day {
                cx.today = today;
            }
            // The shell's one timer has fired (perhaps a little early): the next due time is
            // told again even when it's the same.
            s.calendars.wake_at = None;
            let changed = s.calendars_step(fx);
            // Today's and Upcoming's events turn past as the clock moves.
            let event_ended = matches!(
                s.shown.get(&ScreenKey::Today),
                Some(Screen::Today(t)) if t.events.next_change_at.is_some_and(|at| at <= now_ms)
            ) || matches!(
                s.shown.get(&ScreenKey::Upcoming),
                Some(Screen::Upcoming(u)) if u.events.next_change_at.is_some_and(|at| at <= now_ms)
            );
            // A reminder comes due, or a missed one leaves the week.
            let reminder_moved = s.shown.values().any(|v| {
                matches!(v, Screen::Reminders(r) if r.next_change_at.is_some_and(|at| at <= now))
            });
            // The next alarm's time came: the alarms are worked out from then.
            let alarm_came = matches!(
                s.shown.get(&ScreenKey::Alarms),
                Some(Screen::Alarms(a)) if a.next_change_at.is_some_and(|at| at <= now)
            );
            // A note turns a week old.
            let note_aged = s.shown.values().any(|v| {
                matches!(v, Screen::Notes(n) if n.next_change_at.is_some_and(|at| at <= now_ms))
            });
            // Tonight's reminder chips lose an hour.
            let card_moved = s.shown.values().any(
                |v| matches!(v, Screen::Task(t) if t.next_change_at.is_some_and(|at| at <= now_ms)),
            );
            if new_day || changed || reminder_moved || alarm_came || card_moved || note_aged {
                s.refresh(fx);
            } else if event_ended {
                // Only the events moved: the tasks' parts stay as they are.
                s.refresh_events(fx);
            }
        }
        Event::Show { key } => {
            // A members screen asks for its people each time it's shown (the dialog's `load()`),
            // unless an ask is on its way already, and is told once, after the ask ([`people`]).
            if let ScreenKey::Members { list } = &key {
                let asking = s.asking.contains(list);
                let slot = s.people.entry(list.clone()).or_default();
                slot.stale = !asking;
                slot.failed = false;
                let screen = s.compute(&key);
                s.shown.insert(key.clone(), screen);
                s.unannounced.insert(key);
                return;
            }
            let screen = s.compute(&key);
            let spaces = needs_spaces(&key);
            if s.shown.get(&key) != Some(&screen) {
                s.shown.insert(key.clone(), screen);
                fx.tell(Effect::Screens { changed: vec![key] });
            }
            if spaces && s.cx.is_some() {
                s.read_spaces(fx);
            }
        }
        Event::Window { key, from, to } => {
            // Kept for a screen not shown yet too: a shell sends it before `Show`, so the first
            // model it reads is already the window (not a whole long list).
            let at = (from, to.max(from));
            if s.windows.insert(key.clone(), at) != Some(at) && s.shown.contains_key(&key) {
                fx.tell(Effect::Screens { changed: vec![key] });
            }
        }
        Event::Hide { key } => {
            // The people it needed are let go by [`people`], unless Today still needs them.
            s.shown.remove(&key);
            s.tallies.remove(&key);
            s.windows.remove(&key);
        }
        Event::Changed { ids } => s.reread(ids, fx),
        Event::Keep => {
            let Some(cx) = s.cx.as_ref().filter(|_| s.loaded) else {
                return;
            };
            // Today too when it isn't shown: the screen a start most wants at once.
            let today =
                (!s.shown.contains_key(&ScreenKey::Today)).then(|| s.compute(&ScreenKey::Today));
            let shown = s
                .shown
                .iter()
                .chain(today.as_ref().map(|t| (&ScreenKey::Today, t)));
            if let Some(value) = kept::write(cx, &s.zone, shown) {
                fx.ask(
                    Effect::Storage(StorageOp::SetMeta {
                        key: kept::KEY.to_owned(),
                        value,
                    }),
                    crate::Waiting::Screens(Waiting::Keep),
                );
            }
        }
        Event::RefreshCalendars { id } => {
            calendars::refresh(&mut s.calendars, id.as_deref(), s.builder.view());
            if s.calendars_step(fx) {
                s.refresh(fx);
            }
        }
        Event::TryCalendar { url, then } => {
            calendars::try_link(&mut s.calendars, &url, then, s.builder.view(), fx);
            s.refresh(fx);
        }
        Event::ForgetCalendarCheck => {
            if calendars::forget_check(&mut s.calendars) {
                s.refresh(fx);
            }
        }
        Event::CardTask { id } => {
            if s.held != id {
                // Closed (or another task): the one held leaves the views it no longer belongs in.
                let left = s.held.is_some();
                s.held = id;
                if left {
                    s.refresh(fx);
                }
            }
        }
    }
}

/// The write a tried calendar link left ([`Event::TryCalendar`]), for the calendar feature to
/// carry out (the core's `follow`).
pub fn calendar_write(s: &mut Screens) -> Option<calendars::CalendarWrite> {
    calendars::take_write(&mut s.calendars)
}

/// Continues after storage answered a [`Waiting`]. Answers for an earlier start are dropped.
///
/// # Errors
/// [`WrongAnswer`] when storage answered with the wrong kind of answer.
pub fn resolve(
    s: &mut Screens,
    model: &mut Model,
    waiting: Waiting,
    answer: Answer,
    fx: &mut Effects<'_>,
) -> Result<(), WrongAnswer> {
    match (waiting, answer) {
        (Waiting::Load { generation }, Answer::Records { records }) => {
            if generation != s.generation {
                return Ok(());
            }
            // Only what moved goes to the builder: a record at the `rev` and `seq` it has is as it
            // was, one it knows newer is kept (a write read again meanwhile: `take`), one the
            // read doesn't have went (a list left, a purge).
            let mut read: BTreeSet<String> = BTreeSet::new();
            let mut moved: Vec<(String, Option<LocalRecord>)> = Vec::new();
            for r in records {
                read.insert(r.id.clone());
                if s.revs.get(&r.id) != Some(&(r.rev, r.seq)) {
                    moved.push((r.id.clone(), Some(r)));
                }
            }
            moved.extend(
                s.revs
                    .keys()
                    .filter(|id| !read.contains(*id))
                    .map(|id| (id.clone(), None)),
            );
            // (Read again after a sync, the screens shown keep their models unless what moved
            // concerns them; the first read after a start works every screen out.)
            let again = s.loaded;
            s.loaded = true;
            // Every shown screen is worked out now; one whose model is the kept one isn't told.
            s.kept.clear();
            s.apply(moved, again, fx);
            let stale = std::mem::take(&mut s.stale);
            s.reread(stale.into_iter().collect(), fx);
        }
        (Waiting::Reread { generation, ids }, Answer::Many { records }) => {
            if generation != s.generation {
                return Ok(());
            }
            if records.len() != ids.len() {
                model.error = Some(crate::features::list::wrong_answer());
                return Err(WrongAnswer);
            }
            s.apply(ids.into_iter().zip(records).collect(), true, fx);
        }
        (Waiting::CalendarCache, answer) => {
            let cx = s.cx.as_ref().filter(|_| s.loaded);
            match calendars::cache_read(&mut s.calendars, answer, s.builder.view(), cx, fx) {
                Ok(true) => s.refresh(fx),
                Ok(false) => {}
                Err(e) => {
                    model.error = Some(crate::features::list::wrong_answer());
                    return Err(e);
                }
            }
        }
        (Waiting::CalendarFetch(w), answer) => {
            let cx = s.cx.as_ref().filter(|_| s.loaded);
            match calendars::fetched(&mut s.calendars, &w, answer, s.builder.view(), cx, fx) {
                Ok(true) => s.refresh(fx),
                Ok(false) => {}
                Err(e) => {
                    model.error = Some(crate::features::list::wrong_answer());
                    return Err(e);
                }
            }
        }
        (Waiting::CalendarTry(w), answer) => {
            let cx = s.cx.as_ref();
            match calendars::tried(&mut s.calendars, &w, answer, s.builder.view(), cx) {
                Ok(true) => s.refresh(fx),
                Ok(false) => {}
                Err(e) => {
                    model.error = Some(crate::features::list::wrong_answer());
                    return Err(e);
                }
            }
        }
        // A file that couldn't be kept is fetched again on the next start.
        (Waiting::CalendarWrite, Answer::Done | Answer::Failed { .. }) => {}
        // Screens that couldn't be kept are worked out at the next start, as before.
        (Waiting::Keep, Answer::Done | Answer::Failed { .. }) => {}
        (Waiting::Kept { generation }, answer @ (Answer::Meta { .. } | Answer::Failed { .. })) => {
            if generation != s.generation {
                return Ok(());
            }
            if let (Answer::Meta { value: Some(value) }, Some(cx)) = (answer, s.cx.as_ref()) {
                s.kept = kept::read(&value, cx, &s.zone).into_iter().collect();
            }
            // The shown screens still loading show what was kept.
            let mut changed = Vec::new();
            for (key, model) in &mut s.shown {
                if let (Screen::Loading, Some(kept)) = (&*model, s.kept.get(key)) {
                    *model = kept.clone();
                    changed.push(key.clone());
                }
            }
            if !changed.is_empty() {
                fx.tell(Effect::Screens { changed });
            }
            // Asked before every record, so they're read first (a store answers in order).
            if !s.kept.is_empty() {
                calendars::read_ahead(&mut s.calendars, fx);
            }
            fx.ask(
                Effect::Storage(StorageOp::All),
                crate::Waiting::Screens(Waiting::Load { generation }),
            );
            s.read_spaces(fx);
        }
        (Waiting::Spaces { generation }, answer) => {
            if generation != s.generation {
                return Ok(());
            }
            if let Answer::Meta { value } = answer {
                let spaces = value
                    .and_then(|v| serde_json::from_str(&v).ok())
                    .unwrap_or_default();
                if spaces != s.spaces || !s.spaces_read {
                    s.spaces = spaces;
                    s.spaces_read = true;
                    s.refresh(fx);
                }
            }
        }
        (
            Waiting::Load { generation } | Waiting::Reread { generation, .. },
            Answer::Failed { message },
        ) => {
            if generation == s.generation {
                model.error = Some(ViewError::Shell { message });
                fx.render();
                // The records couldn't be read: the kept models aren't shown as if they were.
                if !s.loaded && !s.kept.is_empty() {
                    s.kept.clear();
                    s.refresh(fx);
                }
            }
        }
        _ => {
            model.error = Some(crate::features::list::wrong_answer());
            return Err(WrongAnswer);
        }
    }
    Ok(())
}

/// What a call's requests say changed in storage: records a sync brought in, and records a
/// write finished with (the screens read those again); and whether a sync or an open finished
/// (the screens read everything again).
pub(crate) fn changed_ids(requests: &[Request]) -> (Vec<String>, bool) {
    let mut ids = BTreeSet::new();
    let mut synced = false;
    for r in requests {
        match &r.effect {
            Effect::Sync(SyncOp::Done {
                call: Call::Sync | Call::Open,
                ..
            }) => synced = true,
            Effect::Sync(SyncOp::Received { ids: got }) => ids.extend(got.iter().cloned()),
            Effect::Sync(SyncOp::Done {
                call: Call::Write { id } | Call::Add { id: Some(id) },
                error: None,
            }) => {
                ids.insert(id.clone());
            }
            Effect::Sync(SyncOp::Done {
                call:
                    Call::Batch { ids: wrote, .. }
                    | Call::Reminder { ids: wrote }
                    | Call::Lists { ids: wrote, .. },
                ..
            }) => ids.extend(wrote.iter().cloned()),
            #[cfg(feature = "screens")]
            Effect::Sync(SyncOp::Done {
                call:
                    Call::Checkin { written, .. }
                    | Call::RoutineSet { written, .. }
                    | Call::RoutineCategory { written, .. }
                    | Call::RoutineJoined { written, .. }
                    | Call::RoutineMoved { written, .. }
                    | Call::RoutineShared { written, .. }
                    | Call::RoutineSaved { written, .. },
                error: None,
            }) => ids.extend(written.iter().cloned()),
            _ => {}
        }
    }
    (ids.into_iter().collect(), synced)
}

/// After any call: reads again what the call's requests say changed, and `wrote` (records the
/// core's own features wrote).
pub(crate) fn follow(s: &mut Screens, fx: &mut Effects<'_>, wrote: Vec<String>) {
    let (mut ids, synced) = changed_ids(fx.requests());
    if synced {
        s.reload(fx);
        return;
    }
    ids.extend(wrote);
    s.reread(ids, fx);
}

/// After any call, for the shown [`ScreenKey::Members`]: takes the people a finished
/// [`sharing::Event::Members`] brought, and asks for them (`ask`) where they're stale (the screen
/// was shown, or a flow changed the people) and no ask is on its way. A change while an ask is on
/// its way asks again once it's answered, as that answer may be from before the change. A failed
/// ask isn't repeated until the screen is shown again. Tells the screens shown in this step once.
pub(crate) fn people(
    s: &mut Screens,
    fx: &mut Effects<'_>,
    mut ask: impl FnMut(String, &mut Effects<'_>),
) {
    let mut seen = 0;
    let mut changed = false;
    // The lists whose people are needed: those of the shown members screens, and with Today
    // shown, the shared lists whose chores take turns (whose turn it is). Others are let go.
    let wanted = s.wanted_people();
    s.people.retain(|list, _| wanted.contains(list));
    for list in wanted {
        if !s.people.contains_key(&list) {
            let stale = !s.asking.contains(&list);
            s.people.insert(
                list,
                PeopleSlot {
                    stale,
                    ..PeopleSlot::default()
                },
            );
        }
    }
    loop {
        let requests = fx.requests();
        for r in requests.get(seen..).unwrap_or_default() {
            // A sync that reached the server: a failed ask is worth another (offline at start).
            if let Effect::Sync(SyncOp::Done {
                call: Call::Sync,
                error: None,
            }) = &r.effect
            {
                for slot in s.people.values_mut().filter(|p| p.failed) {
                    slot.failed = false;
                    slot.stale = true;
                    changed = true;
                }
                continue;
            }
            // A routine's Share changed the people of the list it's in now.
            if let Effect::Sync(SyncOp::Done {
                call:
                    Call::RoutineShared {
                        list: Some(list),
                        changes,
                        invites,
                        ..
                    },
                ..
            }) = &r.effect
            {
                if (!changes.is_empty() || !invites.is_empty())
                    && let Some(slot) = s.people.get_mut(list)
                {
                    slot.stale = true;
                    changed = true;
                }
                continue;
            }
            // The server refused a delete over the shared lists (their people changed meanwhile):
            // the lists again, as they are now, as the web's `open()` after `shared_lists`.
            if let Effect::Account(account::AccountOp::Done {
                call: account::Call::DeleteAccount,
                result: account::Outcome::Failed(failure),
            }) = &r.effect
            {
                if failure.code == "shared_lists" {
                    for slot in s.people.values_mut() {
                        slot.stale = true;
                        changed = true;
                    }
                }
                continue;
            }
            // One of its asks answered: the people of that list changed.
            if let Effect::Sync(SyncOp::Done {
                call: Call::RoutineAnswered { list, .. },
                ..
            }) = &r.effect
            {
                if let Some(slot) = s.people.get_mut(list) {
                    slot.stale = true;
                    changed = true;
                }
                continue;
            }
            let Effect::Sharing(sharing::SharingOp::Done { call, result }) = &r.effect else {
                continue;
            };
            if let sharing::Call::Members { list } = call {
                s.asking.remove(list);
                if let Some(slot) = s.people.get_mut(list) {
                    match result {
                        sharing::Outcome::Members {
                            members,
                            invited,
                            pending,
                        } => {
                            slot.data = Some(members::People {
                                members: members.clone(),
                                invited: invited.clone(),
                                pending: pending.clone(),
                            });
                            slot.failed = false;
                        }
                        _ if !slot.stale => {
                            slot.data = None;
                            slot.failed = true;
                        }
                        _ => {}
                    }
                    changed = true;
                }
            } else if let Some(list) = changes_people(call, result)
                && let Some(slot) = s.people.get_mut(list)
            {
                slot.stale = true;
                changed = true;
            }
        }
        seen = requests.len();
        let due: Vec<String> = s
            .people
            .iter()
            .filter(|(list, slot)| slot.stale && !s.asking.contains(*list))
            .map(|(list, _)| list.clone())
            .collect();
        if due.is_empty() {
            break;
        }
        for list in due {
            if let Some(slot) = s.people.get_mut(&list) {
                slot.stale = false;
            }
            s.asking.insert(list.clone());
            changed = true;
            ask(list, fx);
        }
    }
    let shown = std::mem::take(&mut s.unannounced);
    if changed || !shown.is_empty() {
        s.refresh_telling(fx, shown, None);
    }
}

#[cfg(test)]
mod tests {
    use super::changed_ids;
    use crate::boundary::{Effect, Request, SyncOp};
    use crate::features::sync::Call;

    fn tell(op: SyncOp) -> Request {
        Request {
            id: None,
            effect: Effect::Sync(op),
        }
    }

    #[test]
    fn a_sync_and_a_finished_write_name_what_changed() {
        let requests = [
            tell(SyncOp::Received {
                ids: vec!["b".into(), "a".into()],
            }),
            tell(SyncOp::Done {
                call: Call::Write { id: "c".into() },
                error: None,
            }),
            tell(SyncOp::Done {
                call: Call::Write { id: "d".into() },
                error: Some("refused".into()),
            }),
            tell(SyncOp::Done {
                call: Call::Sync,
                error: None,
            }),
        ];
        assert_eq!(
            changed_ids(&requests),
            (vec!["a".to_owned(), "b".to_owned(), "c".to_owned()], true)
        );
        assert!(!changed_ids(&requests[..1]).1);
        // A routine's ⋯ menu names what it wrote.
        let set = |error: Option<String>| {
            tell(SyncOp::Done {
                call: Call::RoutineSet {
                    id: "h".into(),
                    set: crate::features::routine::Set::Deleted { deleted: true },
                    name: String::new(),
                    undo: None,
                    written: vec!["h".into()],
                },
                error,
            })
        };
        assert_eq!(changed_ids(&[set(None)]).0, ["h"]);
        assert!(changed_ids(&[set(Some("refused".into()))]).0.is_empty());
    }

    /// The records with a part in reminders and the settings record are kept as sets as records
    /// come, change and go, so the Reminders tool and Settings don't walk every record.
    #[test]
    fn reminder_and_settings_records_are_kept_as_they_change() {
        use ensydo_kernel::view::Record;
        use serde_json::json;

        use super::Screens;

        let mut s = Screens::default();
        let put = |s: &mut Screens, id: &str, payload: serde_json::Value| {
            s.builder.add(Record {
                id: id.into(),
                space_id: "me".into(),
                payload: payload.as_object().cloned(),
            });
            s.note(id);
        };
        // An open task with a start counts (`concernsReminders`); a done one doesn't.
        let task = |done: bool| {
            json!({ "type": "item", "fields": { "kind": "task", "title": "t", "order": "a",
                "start": { "date": "2026-12-15", "time": "09:00" }, "reminders": [0],
                "completedAt": done.then_some("2026-12-15T10:00:00.000Z") } })
        };
        put(&mut s, "t", task(false));
        put(&mut s, "done", task(true));
        put(
            &mut s,
            "note",
            json!({ "type": "item", "fields": { "kind": "note", "order": "a" } }),
        );
        put(&mut s, "set", json!({ "type": "settings", "fields": {} }));
        assert_eq!(s.reminder_ids.iter().collect::<Vec<_>>(), ["set", "t"]);
        assert_eq!(s.settings_ids.iter().collect::<Vec<_>>(), ["set"]);
        put(&mut s, "t", task(true));
        s.builder.remove("set");
        s.note("set");
        assert!(s.reminder_ids.is_empty());
        assert!(s.settings_ids.is_empty());
    }

    /// Settings (shown for the whole run by the Android app, for the rows' swipes) is worked out
    /// again only when a task carrying tags was touched, or more than tasks (the settings record):
    /// a plain task write doesn't walk every task for its tags.
    #[test]
    fn settings_is_worked_out_again_only_when_its_tags_can_change() {
        use std::collections::BTreeMap;

        use ensydo_kernel::view::Record;
        use serde_json::json;

        use super::{Screen, ScreenKey, Screens, Touched, fallback_cx};
        use crate::feature::Effects;

        let mut s = Screens {
            cx: Some(fallback_cx(0)),
            loaded: true,
            ..Screens::default()
        };
        let task = |tags: serde_json::Value| {
            json!({ "id": "t", "listId": "l", "kind": "task", "title": "t", "tags": tags })
                .as_object()
                .cloned()
                .unwrap_or_default()
        };
        s.builder.add(Record {
            id: "set".into(),
            space_id: "me".into(),
            payload: json!({ "type": "settings", "fields": { "swipeRight": "delete" } })
                .as_object()
                .cloned(),
        });
        s.note("set");
        let open = BTreeMap::new();
        let refresh = |s: &mut Screens, touched: Option<&Touched>| {
            s.shown.insert(ScreenKey::Settings, Screen::Loading);
            let mut fx = Effects::new(&open, 1);
            s.refresh_telling(&mut fx, std::collections::BTreeSet::new(), touched);
            matches!(s.shown.get(&ScreenKey::Settings), Some(Screen::Settings(_)))
        };
        // A task without tags, as it was and is now: kept as it was.
        let plain = Touched {
            tasks: vec![task(json!([])), task(json!([]))],
        };
        assert!(!refresh(&mut s, Some(&plain)));
        // Tagged now, or as it was: worked out again.
        let tagged = Touched {
            tasks: vec![task(json!([])), task(json!(["work"]))],
        };
        assert!(refresh(&mut s, Some(&tagged)));
        let untagged = Touched {
            tasks: vec![task(json!(["work"])), task(json!([]))],
        };
        assert!(refresh(&mut s, Some(&untagged)));
        // The settings record (more than tasks): worked out again, with its swipes.
        assert!(refresh(&mut s, None));
        let Some(Screen::Settings(set)) = s.shown.get(&ScreenKey::Settings) else {
            panic!("no settings");
        };
        assert_eq!(set.prefs.swipe_right, "delete");
    }

    /// A routine's details ask for its own list's people (archived or not), the Routines page
    /// for every chore taking turns, Today only for the user's own.
    #[test]
    fn routines_screens_want_the_people_of_chores_taking_turns() {
        use std::collections::BTreeMap;

        use ensydo_kernel::view::ViewData;
        use serde_json::json;

        use super::{ScreenKey, fallback_cx, wanted_people};

        let chore = |id: &str, list: &str, more: serde_json::Value| {
            let mut h = json!({
                "id": id, "listId": list, "takesPart": false,
                "routine": { "kind": "chore", "who": { "mode": "turns", "members": [] } },
            });
            h.as_object_mut()
                .into_iter()
                .for_each(|o| o.extend(more.as_object().cloned().unwrap_or_default()));
            h.as_object().cloned().unwrap_or_default()
        };
        let mut cx = fallback_cx(0);
        cx.me = Some("me".into());
        let view = ViewData {
            habits: vec![chore("a", "l1", json!({}))],
            archived_habits: vec![chore("b", "l2", json!({ "archivedAt": "2026-01-01" }))],
            ..ViewData::default()
        };
        let wanted = |key: ScreenKey| {
            let shown = BTreeMap::from([(key, super::Screen::Loading)]);
            wanted_people(&shown, Some(&cx), &view, &[])
                .into_iter()
                .collect::<Vec<_>>()
        };
        assert!(wanted(ScreenKey::Today).is_empty());
        assert_eq!(
            wanted(ScreenKey::Routines {
                look: super::routines_page::RoutinesLook::default()
            }),
            ["l1"]
        );
        assert_eq!(wanted(ScreenKey::Routine { id: "b".into() }), ["l2"]);
    }

    /// A members screen whose ask failed (offline) asks again once a sync reached the server,
    /// not after a sync that failed.
    #[test]
    fn a_failed_ask_is_tried_again_after_a_sync() {
        use std::collections::BTreeMap;

        use super::{PeopleSlot, ScreenKey, Screens, people};
        use crate::feature::Effects;

        let mut s = Screens::default();
        let key = ScreenKey::Members { list: "l1".into() };
        s.shown.insert(key.clone(), super::Screen::Loading);
        s.people.insert(
            "l1".into(),
            PeopleSlot {
                failed: true,
                ..PeopleSlot::default()
            },
        );
        let open = BTreeMap::new();
        let mut asked = Vec::new();
        let mut step = |s: &mut Screens, error: Option<&str>| {
            let mut fx = Effects::new(&open, 1);
            fx.tell(Effect::Sync(SyncOp::Done {
                call: Call::Sync,
                error: error.map(str::to_owned),
            }));
            people(s, &mut fx, |list, _| asked.push(list));
        };
        step(&mut s, Some("offline"));
        step(&mut s, None);
        assert_eq!(asked, ["l1"]);
        assert!(s.asking.contains("l1"));
    }
}
