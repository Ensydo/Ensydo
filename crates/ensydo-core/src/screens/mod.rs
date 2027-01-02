//! The screens' view models: what a native app draws for Today, a list, a task's card and quick
//! add's preview, worked out from the local data as the web app works them out of its view
//! (`apps/web` stores and derivations over the TS core's `view.ts` and `tasks.ts`).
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

pub mod activity;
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
pub mod calendar_plan;
pub mod calendar_rings;
pub mod calendars;
pub mod colors;
pub mod commands;
mod comment_drafts;
pub mod completed;
mod cx;
pub mod delete_account;
pub mod draft_card;
pub mod drafts;
pub mod event_text;
pub mod feed;
pub mod filter_editor;
pub mod glance;
pub mod glance_list;
pub mod groups;
pub mod guide;
mod held;
mod housekeeping;
pub mod invitations;
mod kept;
pub mod length;
pub mod link;
pub mod list;
mod list_chips;
pub mod list_filter;
mod list_patch;
pub mod list_progress;
pub mod members;
#[cfg(feature = "markdown")]
pub mod mentions;
pub mod notes;
pub mod notices;
pub mod offers;
mod people;
pub mod quick_add;
pub mod quick_edit;
pub mod readers;
pub mod reminder_other;
pub mod reminders;
pub mod routine_day;
pub mod routine_editor;
pub mod routine_layers;
pub mod routine_month;
pub mod routine_move;
pub mod routine_people;
pub mod routine_share;
pub mod routine_taps;
pub mod routines;
pub mod routines_page;
pub mod row;
mod row_people;
pub mod search;
pub mod search_events;
pub mod selection;
pub mod settings;
pub mod share_link;
pub mod smart_board;
pub mod start;
mod state;
pub mod tag_picker;
pub mod task;
pub mod task_calendar;
pub mod templates;
pub mod tiles;
#[cfg(feature = "markdown")]
mod title_links;
pub mod today;
pub mod upcoming;
mod upcoming_patch;
mod update;
pub mod updates;
pub mod views;
mod views_patch;
pub mod watch;
pub mod when_text;
pub mod window;
pub mod zone;

use std::collections::{BTreeMap, BTreeSet};

use ensydo_kernel::habits::HabitRecord;
use ensydo_kernel::quickadd::{ListName, Reading};
use ensydo_kernel::sync::storage::LocalRecord;
use ensydo_kernel::tasks::Obj;
use ensydo_kernel::view::{ListOwners, Record, ViewBuilder, ViewData, ViewDelta, ViewOptions};
use ensydo_kernel::zone::Zone as _;
use indexmap::IndexMap;
use serde::{Deserialize, Serialize};
use std::sync::Arc;

pub use self::cx::ListPeople;
pub use self::cx::QuickSource;
pub(crate) use self::housekeeping::housekeeping;
pub(crate) use self::invitations::invitations;
pub(crate) use self::people::people;
pub(crate) use self::update::follow;
pub use self::update::{calendar_write, notices, resolve, update};
use self::zone::Tz;
use self::{cx::*, people::*, state::*};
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
        /// Every tag its filter offers too (the Tags chip's sheet is open); else the first few
        /// and the chosen ones ([`window::TAGS`]).
        #[serde(default)]
        all_tags: bool,
        /// Which of its tasks its Completed section shows (its chips, there while some won't be
        /// done); every one unless it says.
        #[serde(default)]
        done: window::DoneKind,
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
    /// The shell told these notices ([`notices`]: a card, a notification): they go.
    NoticesTold {
        /// Their keys.
        keys: Vec<String>,
    },
    /// The own card went ([`notices`]): what's on it is forgotten.
    OwnGone,
    /// The comment written on task `task`'s card and not sent, as typed (Markdown): kept on this
    /// device until it's sent or emptied ([`comment_drafts`]; blank: none). Its card isn't told.
    CommentDraft {
        /// The task.
        task: String,
        /// What's written.
        body: String,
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
    Today {
        /// This device's View options and Completed chip for it (the web's
        /// `ensydo:view-config` and `ensydo:view-done` for `today`), as a view's.
        #[serde(default, skip_serializing_if = "list::ListLook::is_empty")]
        look: list::ListLook,
    },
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
        /// How this device shows it (View options' layout, sorting, column width, the Completed
        /// chip): kept per area as a list's look. Changing it is a new key: hide the old one.
        #[serde(default, skip_serializing_if = "list::ListLook::is_empty")]
        look: list::ListLook,
    },
    /// An area as a board: a column per list, its sections inside. Takes the same look as
    /// [`ScreenKey::Area`]; an area shows as one or the other.
    AreaBoard {
        /// The area's id.
        id: String,
        /// How this device shows it.
        #[serde(default, skip_serializing_if = "list::ListLook::is_empty")]
        look: list::ListLook,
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
    /// What links to a task or note ([`mentions`]).
    #[cfg(feature = "markdown")]
    Mentions {
        /// The task's id.
        task: String,
    },
    /// Upcoming.
    Upcoming {
        /// This device's View options and Completed chip for it, as Today's.
        #[serde(default, skip_serializing_if = "list::ListLook::is_empty")]
        look: list::ListLook,
    },
    /// Browse: the places to go (smart views, lists by area, saved filters).
    Browse,
    /// How far each list is, for the pies beside Browse's lists ([`list_progress`]).
    ListProgress,
    /// Whether the list of a task just ticked off has no open task left ([`list_progress`]).
    AllDone {
        /// The task's id.
        task: String,
    },
    /// What the phone's Browse says on its Routines and Calendar tiles ([`tiles`]).
    Tiles,
    /// How many tasks Today has to do, for the Android quick-add notification
    /// ([`today::TodayCount`]).
    TodayCount,
    /// What the phone's Today widget shows, today and on the days after ([`glance`]).
    Glance,
    /// What a phone's widget of a list, the Inbox, Today or Upcoming shows ([`glance_list`]);
    /// [`Screen::Missing`] once its list is deleted or not shared any more.
    GlanceList {
        /// What the widget is of.
        place: glance_list::GlancePlace,
    },
    /// The lists such a widget can be put on ([`glance_list::places`]).
    GlancePlaces,
    /// What the phone hands to a paired watch ([`watch`]).
    Watch,
    /// What a sync just brought in that the user hears about ([`notices`]): others' activity
    /// and the user's own edits on another device. Shown by the app for as long as it runs.
    Notices,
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
        /// The phone's favourite places in Browse as this device stores them, in their order.
        #[serde(default, skip_serializing_if = "Vec::is_empty")]
        favourites: Vec<String>,
    },
    /// The Archive: archived lists, to take out of it.
    Archive,
    /// The Trash's lists, to restore.
    Trash,
    /// History's Completed, or its Won't do ([`completed`]).
    Completed {
        /// The Won't do tab.
        #[serde(default, skip_serializing_if = "std::ops::Not::not")]
        wontdo: bool,
        /// The days (`YYYY-MM-DD`) folded on this device.
        #[serde(default, skip_serializing_if = "Vec::is_empty")]
        folded: Vec<String>,
        /// How many rows at most; none: [`completed::PAGE`].
        #[serde(default, skip_serializing_if = "Option::is_none")]
        limit: Option<u32>,
    },
    /// History's Drafts: what this device kept of tasks gone elsewhere ([`drafts`]).
    Drafts,
    /// Search results for what's typed.
    Search {
        /// The query.
        query: String,
        /// The tasks opened or added last on this device, newest first (`ensydo:recent-tasks`):
        /// first among the recent ones, with nothing typed.
        #[serde(default, skip_serializing_if = "Vec::is_empty")]
        opened: Vec<String>,
        /// The tasks search by meaning found related to `query` (the binding's `Meaning.search`),
        /// best first: shown after the found ones ([`search::RelatedTask`]).
        #[serde(default, skip_serializing_if = "Vec::is_empty")]
        related: Vec<search::RelatedHit>,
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
    /// A smart view as a board (Sk7dTdLv): Today, Upcoming, a tag's view, ... a column per
    /// group ([`smart_board`]). Takes the same look as the view's own key; the view shows as one
    /// or the other.
    SmartBoard {
        /// Which view.
        of: smart_board::SmartOf,
        /// This device's View options and Completed chip for the view.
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
    /// Invitations to shared lists that wait for an answer ([`invitations`]): the core asks the
    /// server for them while it's shown. Show it only with an account.
    Invitations,
    /// Settings › Groups ([`groups`]): the groups this user is in, each with its page's facts;
    /// the core asks the server for them while it's shown. Show it only with an account.
    Groups,
    /// A list's read-only link in its share sheet ([`share_link`]): the core asks the server for
    /// it while it's shown. Show it only with an account.
    ShareLink {
        /// The list.
        list: String,
    },
    /// A list's or area's share sheet's groups ([`groups::ShareGroupsScreen`]): the core asks the
    /// server for the groups while it's shown. Show it only with an account.
    ShareGroups {
        /// The list or area.
        list: String,
    },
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
    /// The calendar's Plan mode on phones: To schedule.
    CalendarPlan,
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
    /// Updates › For you ([`updates`]): others' news in the shared lists and the missed
    /// reminders. What's seen is taken when it opens: a new `opened` takes it again.
    Updates {
        /// When it opened (ms): the shell's, a new one each time it opens or comes back.
        opened: i64,
        /// How many events show ("Show more" adds [`updates::STEP`]); 0: the first step.
        #[serde(default, skip_serializing_if = "is_zero")]
        limit: u32,
    },
    /// Activity ([`activity`]): what happened in the user's lists, filtered. Choosing a filter
    /// is a new key: hide the old one.
    Activity {
        /// The filters chosen.
        #[serde(default, flatten)]
        filters: activity::Filters,
        /// How many events show ("Show more" adds [`activity::STEP`]); 0: the first step.
        #[serde(default, skip_serializing_if = "is_zero")]
        limit: u32,
    },
    /// The Notes view: every note, pinned first, then This week and Earlier.
    Notes {
        /// This device's View options for it (the web's `ensydo:view-config`'s `notes`).
        #[serde(default, skip_serializing_if = "list::ListLook::is_empty")]
        look: list::ListLook,
    },
    /// Settings: the settings record's preferences, and the tags.
    Settings,
    /// Get started atop the Inbox and Today ([`start`]), for what this device is and has. A
    /// change of the device's facts is a new key: hide the old one.
    Start {
        /// What this device is and has.
        #[serde(default, flatten)]
        device: start::StartDevice,
    },
    /// The guide for someone new ([`guide`]), where it stands ([`crate::features::guide`]). A
    /// change of that is a new key: hide the old one.
    Guide {
        /// Where it stands; none: it isn't running here.
        #[serde(default, skip_serializing_if = "Option::is_none")]
        state: Option<crate::features::guide::State>,
        /// The data is complete (Get started's `ready`).
        #[serde(default)]
        ready: bool,
    },
    /// The guide's offers in the first week ([`offers`]). Another list or layout shown is a new
    /// key: hide the old one, and don't ask again once none is `left`.
    Offers {
        /// The list open; none: another view.
        #[serde(default, skip_serializing_if = "Option::is_none")]
        list: Option<String>,
        /// It's shown as a board.
        #[serde(default)]
        board: bool,
    },
    /// Settings › Templates: the user's list templates ([`templates`]).
    Templates,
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
    /// The command palette's commands ([`commands`]), with task `task` open (none: no task).
    /// Another task opened is a new key: hide the old one.
    Commands {
        /// The open task.
        #[serde(default, skip_serializing_if = "Option::is_none")]
        task: Option<String>,
    },
    /// The tasks selected for a bulk action, in the order picked ([`selection`]). Selecting or
    /// unselecting one is a new key: hide the old one.
    Selection {
        /// The selected tasks' ids.
        ids: Vec<String>,
    },
    /// Quick edit of task `id`, dragged ([`quick_edit`]). Another task dragged is a new key:
    /// hide the old one.
    QuickEdit {
        /// The dragged task.
        id: String,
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

impl ScreenKey {
    /// Today as it shows until this device chooses View options for it.
    #[must_use]
    pub fn today() -> Self {
        Self::Today {
            look: list::ListLook::default(),
        }
    }

    /// Upcoming as it shows until this device chooses View options for it.
    #[must_use]
    pub fn upcoming() -> Self {
        Self::Upcoming {
            look: list::ListLook::default(),
        }
    }

    /// Whether it's Today, shown as any look.
    #[must_use]
    pub const fn is_today(&self) -> bool {
        matches!(self, Self::Today { .. })
    }

    /// Whether it shows Today's tasks and routines: Today, or Today as a board.
    #[must_use]
    pub const fn shows_today(&self) -> bool {
        matches!(
            self,
            Self::Today { .. }
                | Self::SmartBoard {
                    of: smart_board::SmartOf::Today,
                    ..
                }
        )
    }

    /// Whether it's worked out from Today's picks ([`Screens::today_picks`]): Today's screens
    /// and its count.
    #[must_use]
    pub const fn keeps_today_picks(&self) -> bool {
        self.shows_today() || matches!(self, Self::TodayCount)
    }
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
            ScreenKey::Upcoming { .. } => Some(Self::Upcoming),
            ScreenKey::View { view, .. }
            | ScreenKey::SmartBoard {
                of: smart_board::SmartOf::View { view },
                ..
            } => Some(Self::View(view.clone())),
            ScreenKey::SmartBoard {
                of: smart_board::SmartOf::Upcoming,
                ..
            } => Some(Self::Upcoming),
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
    /// [`ScreenKey::AreaBoard`].
    AreaBoard(Box<area::AreaBoardScreen>),
    /// [`ScreenKey::Task`].
    Task(Box<task::TaskCard>),
    /// [`ScreenKey::Mentions`].
    #[cfg(feature = "markdown")]
    Mentions(Box<mentions::Mentions>),
    /// [`ScreenKey::Upcoming`].
    Upcoming(Box<upcoming::Upcoming>),
    /// [`ScreenKey::Browse`].
    Browse(Box<browse::Browse>),
    /// [`ScreenKey::ListProgress`].
    ListProgress(Box<list_progress::ListProgress>),
    /// [`ScreenKey::AllDone`].
    AllDone(list_progress::AllDone),
    /// [`ScreenKey::Tiles`].
    Tiles(Box<tiles::Tiles>),
    /// [`ScreenKey::TodayCount`].
    TodayCount(today::TodayCount),
    /// [`ScreenKey::Glance`].
    Glance(Box<glance::Glance>),
    /// [`ScreenKey::GlanceList`].
    GlanceList(Box<glance_list::GlanceList>),
    /// [`ScreenKey::GlancePlaces`].
    GlancePlaces(Box<glance_list::GlancePlaces>),
    /// [`ScreenKey::Watch`].
    Watch(Box<watch::Watch>),
    /// [`ScreenKey::Notices`].
    Notices(Box<notices::Notices>),
    /// [`ScreenKey::Bar`].
    Bar(Box<bar::Bar>),
    /// [`ScreenKey::Archive`].
    Archive(Box<bins::Bin>),
    /// [`ScreenKey::Trash`].
    Trash(Box<bins::Bin>),
    /// [`ScreenKey::Completed`].
    Completed(Box<completed::Completed>),
    /// [`ScreenKey::Drafts`].
    Drafts(Box<drafts::Drafts>),
    /// [`ScreenKey::Search`].
    Search(Box<search::SearchResults>),
    /// [`ScreenKey::View`].
    View(Box<views::ViewScreen>),
    /// [`ScreenKey::SmartBoard`].
    SmartBoard(Box<smart_board::SmartBoard>),
    /// [`ScreenKey::Members`].
    Members(Box<members::MembersScreen>),
    /// [`ScreenKey::Invitations`].
    Invitations(Box<invitations::InvitationsScreen>),
    /// [`ScreenKey::Groups`].
    Groups(Box<groups::GroupsScreen>),
    /// [`ScreenKey::ShareLink`].
    ShareLink(Box<share_link::ShareLinkScreen>),
    /// [`ScreenKey::ShareGroups`].
    ShareGroups(Box<groups::ShareGroupsScreen>),
    /// [`ScreenKey::DeleteAccount`].
    DeleteAccount(Box<delete_account::DeleteAccount>),
    /// [`ScreenKey::Calendars`].
    Calendars(Box<calendars::CalendarsScreen>),
    /// [`ScreenKey::Calendar`].
    Calendar(Box<calendar_page::CalendarMonth>),
    /// [`ScreenKey::CalendarDays`].
    CalendarDays(Box<calendar_days::CalendarDays>),
    /// [`ScreenKey::CalendarPlan`].
    CalendarPlan(Box<calendar_plan::CalendarPlan>),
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
    /// [`ScreenKey::Updates`].
    Updates(Box<updates::UpdatesScreen>),
    /// [`ScreenKey::Activity`].
    Activity(Box<activity::ActivityScreen>),
    /// [`ScreenKey::Notes`].
    Notes(Box<notes::NotesScreen>),
    /// [`ScreenKey::Settings`].
    Settings(Box<settings::SettingsScreen>),
    /// [`ScreenKey::Start`].
    Start(Box<start::StartScreen>),
    /// [`ScreenKey::Guide`].
    Guide(Box<guide::GuideScreen>),
    /// [`ScreenKey::Offers`].
    Offers(Box<offers::OffersScreen>),
    /// [`ScreenKey::Templates`].
    Templates(Box<templates::Templates>),
    /// [`ScreenKey::SettingsSearch`].
    SettingsSearch(Box<settings::SettingsHits>),
    /// [`ScreenKey::Commands`].
    Commands(Box<commands::Commands>),
    /// [`ScreenKey::Selection`].
    Selection(Box<selection::Selection>),
    /// [`ScreenKey::QuickEdit`].
    QuickEdit(Box<quick_edit::QuickEdit>),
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
    /// Every record's version, after a sync: what moved is read again.
    Versions {
        /// Which start it's for.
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
    /// A task's comment not sent ([`comment_drafts`]), read when its card is first shown.
    CommentDraft {
        /// Which start (or cleared store) it's for.
        epoch: u32,
        /// The task.
        task: String,
    },
    /// A comment not sent, written ([`Event::CommentDraft`]).
    CommentDraftKept {
        /// Which start (or cleared store) it's for.
        epoch: u32,
        /// The task.
        task: String,
        /// Which of the task's writes.
        write: u32,
    },
    /// The spaces stored at the last pull ([`Screens::spaces`]).
    Spaces {
        /// Which start it's for.
        generation: u32,
    },
    /// What the engine kept for Drafts ([`Screens::rescued`]).
    Rescued {
        /// Which start it's for.
        generation: u32,
    },
    /// A kept draft's list's records, for its history ([`Screens::draft_logs`]).
    DraftLogs {
        /// Which start it's for.
        generation: u32,
        /// The list.
        space: String,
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
    /// Who's in each list whose people are known.
    pub people: ListPeople,
    /// The addresses known of people, by user id ([`Screens`]' own, from the lists' people
    /// asked): who has no profile name is named by theirs (0mn7OSZk).
    pub emails: Arc<members::Emails>,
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
    /// What the engine kept (its stored `rescued`), read while Drafts shows.
    rescued: Vec<ensydo_kernel::sync::engine::Rescued>,
    /// [`Self::rescued`] was asked for and answered since the start.
    rescued_read: bool,
    /// The history of the drafts' lists, by list, read with [`Self::rescued`] (the view keeps
    /// history without its content).
    draft_logs: BTreeMap<String, Vec<LocalRecord>>,
    /// The last read of the spaces failed (or didn't parse): [`Self::spaces`] are the ones known
    /// before it. Read again after the next sync, when a screen needing them is shown, at each
    /// tick and when a write is refused for it ([`Screens::watch_unknown`]).
    spaces_failed: bool,
    /// [`Self::spaces`] are a good copy: a read of them that worked, this run or kept from the
    /// last ([`kept`]), for this user. With one, a list not among them is the user's own when it
    /// was made on this device and never synced; without one, or for a list with a record from
    /// the server, whether a routine in it is only watched isn't known while the read fails.
    spaces_good: bool,
    /// Spaces that didn't parse asked for a sync: not asked for again until the screens start
    /// again or a read of them parses.
    spaces_sync_asked: bool,
    /// The first read of every record failed: the end of a sync, a write, a tick or a screen
    /// shown tries it again (a profile without an account never syncs).
    load_failed: bool,
    /// The error the failed first read left, which is over when a later one works.
    load_error: Option<ViewError>,
    /// A sync ended while the first read was on its way, which may have missed what it removed:
    /// every record's version is compared after it.
    behind: bool,
    /// Reads of the records not answered yet: the first, and after a sync the versions
    /// ([`Screens::reload`]) and what moved ([`Screens::reread`]). Until they are, the records
    /// may be the ones from before the sync.
    reads_open: u32,
    /// A reminder upload asked while [`Screens::reads_open`]: sent once they're in, so the
    /// server isn't told a schedule from before the sync (its time, ms).
    upload_at: Option<i64>,
    /// The zone as the start named it (`cx`'s, by name: what [`kept`] compares).
    zone: String,
    /// The models kept from the last run ([`kept`]), shown until every record is read.
    kept: BTreeMap<ScreenKey, Screen>,
    /// The comments not sent, by task ([`comment_drafts`]): a task card's `draft`.
    comment_drafts: comment_drafts::Drafts,
    /// The long screens' rows, kept between computes ([`row::RowCache`]).
    rows: std::cell::RefCell<row::RowCache>,
    /// Every tag in use with its colour ([`settings::tag_rows`]), for the tag sheet: worked out
    /// when it opens, kept while it's typed in, let go when a task's tags or the settings change.
    tags: std::cell::RefCell<Option<std::rc::Rc<Vec<settings::TagRow>>>>,
    /// What patching each shown list's model needs ([`list_patch`]), as of its model.
    tallies: BTreeMap<ScreenKey, list_patch::Tally>,
    /// The windows the shell draws of long screens ([`Event::Window`]).
    windows: BTreeMap<ScreenKey, window::Window>,
    /// How often a long screen was written out whole, without a window ([`Screens::whole_reads`]).
    whole_reads: std::cell::Cell<u64>,
    /// The server's address (`Event::Start`): which links in titles are to its tasks.
    server: Option<String>,
    /// The tasks each screen's titles link to, as the shell last read them
    /// ([`Screens::shell_json`]): a change to one tells that screen again.
    #[cfg(feature = "markdown")]
    linked: std::cell::RefCell<BTreeMap<ScreenKey, title_links::Linked>>,
    /// The people each screen's rows name, as the shell last read them
    /// ([`Screens::shell_json`]): a change to one tells that screen again.
    row_people: std::cell::RefCell<BTreeMap<ScreenKey, row_people::Said>>,
    /// Finds tasks by their links' codes, read when first asked and kept up to date task by task.
    #[cfg(feature = "markdown")]
    link_index: std::cell::RefCell<ensydo_kernel::links::LinkIndex>,
    /// What links to each task, read when first asked and kept up to date task by task.
    #[cfg(feature = "markdown")]
    mentions: std::cell::RefCell<ensydo_kernel::mentions::Mentions>,
    /// Counts the starts, so a read for an earlier one is dropped.
    generation: u32,
    /// Every record was read for the current start.
    loaded: bool,
    builder: ViewBuilder,
    /// The `rev` and `seq` of each record in `builder`: an older read never replaces a newer one.
    /// Both, as the store's compare-and-set: a local write moves `rev`, a server version merged
    /// into a clean record moves only `seq`.
    revs: BTreeMap<String, (u64, u64)>,
    /// The history, while For you shows it ([`feed::HistorySlot`]).
    history: feed::HistorySlot,
    /// What was seen as For you opened: the start and the key's `opened` it's of.
    updates_seen: std::cell::RefCell<Option<(u32, i64, updates::Seen)>>,
    /// The lists quick add's "~name" can name, worked out again only when lists changed.
    targets: Arc<[ListName]>,
    /// Each list's tasks Today shows ([`today::picks_of`]), kept until its tasks change, and the
    /// start and day they were picked for: Today doesn't walk every task on each change.
    today_picks: BTreeMap<String, (Vec<String>, Vec<String>)>,
    today_picked: Option<(u32, String)>,
    /// Today's look as it was shown last: what Keep keeps when Today isn't shown.
    today_look: list::ListLook,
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
    /// The shown screens [`Screens::held`] was put back in: only these change when the card
    /// closes.
    held_in: BTreeSet<ScreenKey>,
    /// Browse's model, with the start and the day it's of ([`Screens::browse`]).
    browse: std::cell::RefCell<Option<(u32, String, std::rc::Rc<browse::Browse>)>>,
    /// The people of the lists whose [`ScreenKey::Members`] is shown, and with Today shown, of
    /// the lists whose chores take turns ([`Screens::wanted_people`]).
    people: BTreeMap<String, PeopleSlot>,
    /// The shared lists with a task assigned to someone else ([`Screens::find_assigned`]): their
    /// people are kept whatever is shown, to know who left ([`Screens::gone_from`]).
    assigned_in: BTreeSet<String>,
    /// Who was in each list when last asked, kept with the shown screens ([`kept`]) for a start
    /// without a server and while an ask fails.
    were_in: BTreeMap<String, BTreeSet<String>>,
    /// The addresses of the people of the lists asked ([`people`]), by user id: the news, the
    /// feed and Drafts name someone without a profile name by theirs (0mn7OSZk). Kept while the
    /// lists' people are let go, so a list is asked for this once.
    emails: members::Emails,
    /// The shared lists in which each shown news screen (Notices, For you, Activity, Drafts)
    /// would call someone "Someone", as last worked out: their people are asked for
    /// ([`Screens::wanted_by`]), and the screen is worked out again once they come.
    unnamed_in: std::cell::RefCell<BTreeMap<ScreenKey, BTreeSet<String>>>,
    /// The lists whose people came (`false`) or couldn't be had (`true`, offline) in this run:
    /// the news screens don't ask for them again to name someone, who stays unnamed when they
    /// left or have no address. Let go when a pull says the list's people changed
    /// ([`people_moved`]), the failed ones after a sync ([`people`]), all on another account.
    named: BTreeMap<String, bool>,
    /// The lists whose people are asked and not answered yet (kept when the screen is hidden,
    /// so showing it again doesn't ask twice).
    asking: BTreeSet<String>,
    /// Members screens shown in this step: told once, by [`people`].
    unannounced: BTreeSet<ScreenKey>,
    /// The invitations the server gave last ([`invitations`]).
    invites: invitations::InvitesSlot,
    /// The groups the server gave last ([`groups::follow`]).
    groups: groups::GroupsSlot,
    /// The links of the lists whose [`ScreenKey::ShareLink`] is shown ([`share_link::follow`]).
    links: BTreeMap<String, share_link::LinkSlot>,
    /// The last ask for one: its answer names it.
    link_asks: u32,
    /// The sharing housekeeping after a sync ([`housekeeping`]).
    housekeeping: housekeeping::HousekeepingSlot,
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
    /// What syncs brought in, waiting to be told ([`notices`]).
    notices: notices::NoticeState,
}

impl Screens {
    /// The tasks Today shows from every shown list: picked by `refresh_telling` beforehand; a
    /// list not picked is walked here, and every list when the picks are of another start or day
    /// (Today shown again).
    fn today_picks_of(&self, v: &ViewData, cx: &Cx) -> today::TodayPicks {
        let current = self
            .today_picked
            .as_ref()
            .is_some_and(|(generation, day)| *generation == self.generation && *day == cx.today);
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
        picks
    }

    /// The user's own profile ([`invitations::own_profile`]), once the spaces were read.
    fn own_profile(&self, v: &ViewData, cx: &Cx) -> Option<invitations::OwnProfile> {
        invitations::own_profile(
            v,
            self.spaces_read.then_some(self.spaces.as_slice()),
            cx.me.as_deref(),
            cx.email.as_deref(),
        )
    }

    /// For you ([`updates`]): the history kept while it shows, what was seen as it opened.
    fn updates(
        &self,
        key: &ScreenKey,
        v: &ViewData,
        cx: &Cx,
        rows: &row::Rows<'_>,
        opened: i64,
        limit: u32,
    ) -> Screen {
        let me = cx.me.clone().unwrap_or_default();
        let shared = self.shared_spaces();
        let seen = {
            let mut slot = self.updates_seen.borrow_mut();
            match slot.as_ref() {
                Some((g, o, s)) if *g == self.generation && *o == opened => s.clone(),
                _ => {
                    let looked = self
                        .builder
                        .ids()
                        .filter_map(|id| self.builder.get(id)?.payload.as_ref())
                        .filter(|p| {
                            p.get("type").and_then(serde_json::Value::as_str) == Some("looked")
                        });
                    let s = updates::Seen::take(v, looked);
                    *slot = Some((self.generation, opened, s.clone()));
                    s
                }
            }
        };
        let reminders: Vec<HabitRecord<'_>> = self
            .reminder_ids
            .iter()
            .filter_map(|id| self.builder.get(id))
            .map(|r| HabitRecord {
                id: &r.id,
                space_id: &r.space_id,
                payload: r.payload.as_ref(),
            })
            .collect();
        let missed = reminders::build(&reminders, v, cx, &[]).missed;
        let record = |id: &str| {
            let r = self.builder.get(id)?;
            let (_, seq) = self.revs.get(id)?;
            Some((r.space_id.clone(), *seq))
        };
        self.history.with_events(
            self.generation,
            &me,
            &shared,
            || self.history_records(),
            |events| {
                // (Newest first: For you lists only those of its days.)
                let since = cx.now - updates::NEWS_DAYS * 86_400_000.0;
                let recent = events.iter().take_while(|e| {
                    e.get("at")
                        .and_then(serde_json::Value::as_f64)
                        .is_some_and(|at| at >= since)
                });
                self.note_unnamed(key, v, cx, &shared, recent);
                Screen::Updates(Box::new(updates::build(
                    v,
                    cx,
                    rows,
                    updates::Inputs {
                        events,
                        seen: &seen,
                        record: &record,
                        shared: &shared,
                        missed,
                        limit,
                        emails: &self.emails,
                    },
                )))
            },
        )
    }

    /// The lists others are in, as the stored spaces say (the history's `shared`).
    fn shared_spaces(&self) -> BTreeSet<String> {
        self.spaces
            .iter()
            .filter(|s| s.members > 1)
            .map(|s| s.id.clone())
            .collect()
    }

    /// Every record as the history reads it, to build it anew.
    fn history_records(&self) -> Vec<LocalRecord> {
        self.builder
            .ids()
            .filter_map(|id| {
                let r = self.builder.get(id)?;
                let (rev, seq) = self.revs.get(id).copied().unwrap_or_default();
                Some(feed::history_record(
                    &r.id,
                    &r.space_id,
                    r.payload.clone(),
                    rev,
                    seq,
                ))
            })
            .collect()
    }

    /// Keeps the shared lists in which `key`'s `events` would call someone "Someone"
    /// ([`feed::unnamed_lists`]), whose people are asked for.
    fn note_unnamed<'e>(
        &self,
        key: &ScreenKey,
        v: &ViewData,
        cx: &Cx,
        shared: &BTreeSet<String>,
        events: impl IntoIterator<Item = &'e ensydo_kernel::history::HistoryEvent>,
    ) {
        let lists = feed::unnamed_lists(v, cx, &self.emails, shared, events);
        self.note_lists(key, lists);
    }

    /// Keeps `lists` as those in which `key` would call someone "Someone", but for the lists
    /// already asked for that ([`Screens::named`]): each is asked once a run, again only when its
    /// people changed (or after a sync, when the ask failed).
    fn note_lists(&self, key: &ScreenKey, mut lists: BTreeSet<String>) {
        lists.retain(|l| !self.named.contains_key(l));
        self.unnamed_in.borrow_mut().insert(key.clone(), lists);
    }

    /// The task's list, when it's shared and the card would call someone there "Someone" (no
    /// profile name, no known address): whom it's assigned to or who wrote a comment
    /// (0mn7OSZk). The card doesn't read the stored spaces itself; once read (by the app's other
    /// screens), every screen is built again and it asks then.
    fn unnamed_on_card(&self, v: &ViewData, cx: &Cx, card: &task::TaskCard) -> BTreeSet<String> {
        let list = &card.row.list_id;
        let unnamed = |u: &str| members::unnamed(v, &self.emails, cx.me.as_deref(), u);
        let someone = card.assignee.iter().any(|a| unnamed(&a.id))
            || card
                .comments
                .iter()
                .filter_map(|c| c.author.as_deref())
                .any(unnamed);
        if someone && self.shared_spaces().contains(list) {
            BTreeSet::from([list.clone()])
        } else {
            BTreeSet::new()
        }
    }

    /// Activity ([`activity`]): the history kept while it shows, filtered.
    fn activity(
        &self,
        key: &ScreenKey,
        v: &ViewData,
        cx: &Cx,
        rows: &row::Rows<'_>,
        filters: &activity::Filters,
        limit: u32,
    ) -> Screen {
        let me = cx.me.clone().unwrap_or_default();
        let shared = self.shared_spaces();
        self.history.with_events(
            self.generation,
            &me,
            &shared,
            || self.history_records(),
            |events| {
                self.note_unnamed(key, v, cx, &shared, events);
                Screen::Activity(Box::new(activity::build(
                    v,
                    cx,
                    rows,
                    &activity::Inputs {
                        events,
                        spaces: &self.spaces,
                        filters,
                        limit,
                        emails: &self.emails,
                    },
                )))
            },
        )
    }

    fn compute(&self, key: &ScreenKey) -> Screen {
        let Some(cx) = self.cx.as_ref().filter(|_| self.loaded) else {
            return self.kept.get(key).cloned().unwrap_or(Screen::Loading);
        };
        let v = self.builder.view();
        let rows = row::Rows::kept(v, &cx.today, cx.me.as_deref(), &self.spaces, &self.rows);
        let people = |list: &str| {
            let data = self.people.get(list)?.data.as_ref()?;
            routines::list_people(&data.members, cx.me.as_deref())
        };
        match key {
            ScreenKey::Today { look } => {
                let picks = self.today_picks_of(v, cx);
                let mut t = today::build_from(&rows, v, cx, &people, &picks, look);
                t.events = calendars::today(&self.calendars, v, cx);
                Screen::Today(Box::new(t))
            }
            // Whose lists are whose comes with the stored spaces: until they're read, a routine
            // in someone else's list would show under No category, then jump to Shared with me.
            ScreenKey::Routines { .. } if !self.spaces_read => {
                self.kept.get(key).cloned().unwrap_or(Screen::Loading)
            }
            ScreenKey::Routines { look } => Screen::Routines(Box::new(routines_page::page(
                v,
                cx,
                look,
                &people,
                self.settings_fields(),
                &self.spaces,
            ))),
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
            // Until the kept calendar files are read, a notifying calendar's events aren't known:
            // the alarms aren't published without them (the shell would arm and move on past an
            // event due meanwhile), the ones the phone has stand.
            ScreenKey::Alarms if !calendars::events_known(&self.calendars, v) => Screen::Loading,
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
                        let events = |from: f64, days: f64| {
                            calendars::event_alarms(&self.calendars, v, cx, from, days)
                        };
                        Screen::Alarms(Box::new(alarms::build(
                            &records,
                            &all,
                            &watched,
                            v,
                            self.settings_fields(),
                            cx,
                            &events,
                        )))
                    }
                }
            }
            // Whose lists are shared comes with the stored spaces.
            ScreenKey::Updates { .. } if !self.spaces_read => {
                self.kept.get(key).cloned().unwrap_or(Screen::Loading)
            }
            ScreenKey::Updates { opened, limit } => {
                self.updates(key, v, cx, &rows, *opened, *limit)
            }
            ScreenKey::Activity { .. } if !self.spaces_read => {
                self.kept.get(key).cloned().unwrap_or(Screen::Loading)
            }
            ScreenKey::Activity { filters, limit } => {
                self.activity(key, v, cx, &rows, filters, *limit)
            }
            ScreenKey::Notes { look } => Screen::Notes(Box::new(notes::build(v, cx, look))),
            ScreenKey::Settings => {
                let mut s = settings::build(v, self.settings_fields());
                s.profile = self.own_profile(v, cx);
                Screen::Settings(Box::new(s))
            }
            ScreenKey::Invitations => {
                let own = self.own_profile(v, cx);
                let kept = self.invites.data.as_deref().unwrap_or_default();
                Screen::Invitations(Box::new(invitations::build(
                    v,
                    kept,
                    &self.invites.requests,
                    &self.invites.groups,
                    own.as_ref(),
                    cx.email.as_deref(),
                )))
            }
            ScreenKey::Groups => Screen::Groups(Box::new(groups::build(v, cx, &self.groups))),
            ScreenKey::ShareLink { list } => Screen::ShareLink(Box::new(share_link::build(
                list,
                self.spaces(),
                self.links.get(list),
            ))),
            ScreenKey::ShareGroups { list } => Screen::ShareGroups(Box::new(groups::build_share(
                v,
                cx,
                &self.groups,
                routine_move::role_in(&self.spaces, list),
                list,
            ))),
            ScreenKey::Start { device } => Screen::Start(Box::new(start::build(
                v,
                self.settings_fields(),
                cx,
                device,
            ))),
            ScreenKey::Guide { state, ready } => Screen::Guide(Box::new(guide::build(
                v,
                self.settings_fields(),
                state.as_ref(),
                *ready,
            ))),
            ScreenKey::Offers { list, board } => Screen::Offers(Box::new(offers::build(
                v,
                self.settings_fields(),
                cx,
                list.as_deref(),
                *board,
            ))),
            ScreenKey::Templates => Screen::Templates(Box::new(templates::build(v))),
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
                    (
                        self.settings_fields().and_then(|f| f.get("planHours")),
                        self.shown.contains_key(&ScreenKey::CalendarPlan),
                    ),
                )))
            }
            // (6zRmgfRH) The view type picked on any of the user's devices over this one's.
            ScreenKey::List { id, look } => {
                let look = &*look.synced(v, id);
                list::build_with(&rows, v, cx, id, look).map_or(Screen::Missing, |mut l| {
                    l.move_targets = browse::move_targets(v, &self.spaces, id);
                    // An area's page: its lists after its own tasks.
                    area::add_lists(&mut l, &rows, v, &self.spaces, look, cx);
                    l.notify = list::notify_of(v, &self.spaces, id);
                    l.member = routine_move::role_in(&self.spaces, id)
                        != ensydo_types::protocol::SpaceRole::Owner;
                    l.tour = crate::features::lists::tour::is_tour(self.settings_fields(), id);
                    l.link = self.spaces.iter().any(|s| s.id == *id && s.link.is_some());
                    Screen::List(Box::new(l))
                })
            }
            ScreenKey::Board { id, look } => {
                board::build_with(&rows, v, cx, id, &look.synced(v, id))
                    .map_or(Screen::Missing, |b| Screen::Board(Box::new(b)))
            }
            ScreenKey::Area { id, look } => {
                area::build_with(&rows, v, &self.spaces, id, &look.synced(v, id))
                    .map_or(Screen::Missing, |a| Screen::Area(Box::new(a)))
            }
            ScreenKey::AreaBoard { id, look } => {
                area::build_board_with(&rows, v, cx, &self.spaces, id, &look.synced(v, id))
                    .map_or(Screen::Missing, |a| Screen::AreaBoard(Box::new(a)))
            }
            ScreenKey::CalendarPlan => {
                let layers = calendar_page::Layers::of(self.settings_fields());
                Screen::CalendarPlan(Box::new(calendar_plan::build(v, cx, &layers)))
            }
            ScreenKey::CalendarLayers => Screen::CalendarLayers(Box::new(calendar_layers::build(
                v,
                self.settings_fields(),
                &self.spaces,
                calendars::feeds(&self.calendars, v, cx),
            ))),
            ScreenKey::CalendarEvent { key } => calendar_event::build(&self.calendars, v, cx, key)
                .map_or(Screen::Missing, |e| Screen::CalendarEvent(Box::new(e))),
            ScreenKey::Task { id } => {
                #[cfg(feature = "markdown")]
                let card = {
                    let index = &mut *self.link_index.borrow_mut();
                    task::build_with(v, cx, id, index).map(|t| task::TaskCard {
                        code: index.task_code(id, v),
                        ..t
                    })
                };
                #[cfg(not(feature = "markdown"))]
                let card = task::build(v, cx, id);
                card.map_or(Screen::Missing, |mut t| {
                    let mut ids = self.draft_ids(id);
                    let draft = self.comment_drafts.of(&ids);
                    t.name_me(self.own_profile(v, cx).as_ref(), cx);
                    t.color_tags(self.settings_fields());
                    t.assignee
                        .take_if(|a| self.gone_from(&t.row.list_id, &a.id));
                    t.view_only = routine_move::role_in(&self.spaces, &t.row.list_id)
                        == ensydo_types::protocol::SpaceRole::Viewer;
                    // A viewer's device leaves reading files to a member who may change the task.
                    if !self.spaces_read || t.view_only {
                        t.nothing_unread();
                    }
                    self.note_lists(key, self.unnamed_on_card(v, cx, &t));
                    let former = ids.split_off(1);
                    t.draft = draft;
                    let others = |s: &ensydo_types::protocol::SpaceInfo| {
                        s.members > 1 && s.id == t.row.list_id
                    };
                    t.comments_shown = t.shows_comments(self.spaces.iter().any(others));
                    Screen::Task(Box::new(task::TaskCard { former, ..t }))
                })
            }
            #[cfg(feature = "markdown")]
            ScreenKey::Mentions { task } => Screen::Mentions(Box::new(mentions::build(
                v,
                self.server.as_deref(),
                task,
                &mut self.mentions.borrow_mut(),
                &mut self.link_index.borrow_mut(),
            ))),
            ScreenKey::Upcoming { look } => {
                let picks = self.picks(&Picker::Upcoming, v, cx);
                let picks: Vec<&views::ViewPicks> = picks.iter().map(AsRef::as_ref).collect();
                let mut u = upcoming::build_from(&rows, v, cx, &picks, look);
                upcoming::set_events(&mut u, calendars::upcoming(&self.calendars, v, cx));
                Screen::Upcoming(Box::new(u))
            }
            ScreenKey::Browse => {
                let mut b = self.browse(v, cx).as_ref().clone();
                // (Kept apart from the model kept: a profile's change isn't one of Browse's.)
                let own = self.own_profile(v, cx);
                b.me_name = invitations::own_name(own.as_ref(), cx.email.as_deref());
                b.me = own.map(|p| p.avatar);
                Screen::Browse(Box::new(b))
            }
            ScreenKey::ListProgress => Screen::ListProgress(Box::new(list_progress::build(v))),
            ScreenKey::AllDone { task } => Screen::AllDone(list_progress::all_done(v, task)),
            ScreenKey::Tiles => {
                Screen::Tiles(Box::new(tiles::build(v, cx, &self.calendars, &people)))
            }
            ScreenKey::TodayCount => {
                Screen::TodayCount(today::count(v, cx, &self.today_picks_of(v, cx)))
            }
            ScreenKey::Glance => Screen::Glance(Box::new(glance::build(
                v,
                self.settings_fields(),
                cx,
                &self.spaces,
            ))),
            ScreenKey::GlanceList { place } => {
                glance_list::build(&rows, v, self.settings_fields(), cx, &self.spaces, place)
                    .map_or(Screen::Missing, |g| Screen::GlanceList(Box::new(g)))
            }
            ScreenKey::GlancePlaces => {
                Screen::GlancePlaces(Box::new(glance_list::places(v, cx, &self.spaces)))
            }
            ScreenKey::Watch => Screen::Watch(Box::new(watch::build(
                v,
                self.settings_fields(),
                cx,
                &self.spaces,
            ))),
            ScreenKey::Notices => {
                let shared = self.shared_spaces();
                // (Told at once, "Someone" while no address is known: a shell may tell only this
                // model, as Android's background sync does. Later notices name them.)
                let unnamed = self.notices.unnamed_lists(v, cx, &self.emails, &shared);
                self.note_lists(key, unnamed);
                let mut n = self.notices.build(v, cx, &self.emails);
                for e in &mut n.events {
                    e.link = self
                        .share_link(link::ShareInput {
                            list: e.list_id.clone(),
                            task: Some(e.task_id.clone()),
                            server: None,
                        })
                        .url;
                }
                Screen::Notices(Box::new(n))
            }
            ScreenKey::Bar {
                slots,
                opens,
                recent,
                current,
                favourites,
            } => Screen::Bar(Box::new(bar::from_browse(
                &self.browse(v, cx),
                Some(v),
                slots,
                opens,
                &bar::Recent {
                    ids: recent,
                    current: current.as_deref(),
                },
                favourites,
            ))),
            ScreenKey::Archive => Screen::Archive(Box::new(bins::build(
                v,
                cx,
                &self.spaces,
                bins::Which::Archive,
            ))),
            ScreenKey::Completed {
                wontdo,
                folded,
                limit,
            } => Screen::Completed(Box::new(completed::build(
                &rows,
                v,
                cx,
                *wontdo,
                folded,
                limit.unwrap_or(completed::PAGE),
            ))),
            // Not an empty page before what's kept was read: the apps tell of a draft that wasn't
            // there the first time they looked.
            ScreenKey::Drafts if !self.rescued_read => {
                self.kept.get(key).cloned().unwrap_or(Screen::Loading)
            }
            ScreenKey::Drafts => {
                let shared = self.shared_spaces();
                let names = drafts::Names {
                    emails: &self.emails,
                    shared: &shared,
                };
                let (d, unnamed) = drafts::build(v, cx, &self.rescued, &names, || {
                    self.builder
                        .ids()
                        .filter_map(|id| {
                            let r = self.builder.get(id)?;
                            r.payload.as_ref().filter(|p| drafts::reads(p))?;
                            let (rev, seq) = self.revs.get(id).copied().unwrap_or_default();
                            Some(feed::history_record(
                                &r.id,
                                &r.space_id,
                                r.payload.clone(),
                                rev,
                                seq,
                            ))
                        })
                        .chain(self.draft_logs.values().flatten().cloned())
                        .collect()
                });
                self.note_lists(key, unnamed);
                Screen::Drafts(Box::new(d))
            }
            ScreenKey::Trash => Screen::Trash(Box::new(bins::build(
                v,
                cx,
                &self.spaces,
                bins::Which::Trash,
            ))),
            ScreenKey::View { view, look } => {
                let picks = self.picks(&Picker::View(view.clone()), v, cx);
                let picks: Vec<&views::ViewPicks> = picks.iter().map(AsRef::as_ref).collect();
                views::build_from(&rows, v, cx, view, look, &picks).map_or(
                    Screen::Missing,
                    |mut s| {
                        s.tag_color = self.tag_color_of(view);
                        Screen::View(Box::new(s))
                    },
                )
            }
            ScreenKey::SmartBoard { of, look } => {
                let board = match of {
                    smart_board::SmartOf::Today => {
                        let picks = self.today_picks_of(v, cx);
                        smart_board::build_from(
                            &rows,
                            v,
                            cx,
                            of,
                            look,
                            &smart_board::Picked::Today(&picks),
                            routines::today_routines(v, cx, &people),
                        )
                    }
                    smart_board::SmartOf::Upcoming | smart_board::SmartOf::View { .. } => {
                        let picker = Picker::of(key).unwrap_or(Picker::Upcoming);
                        let picks = self.picks(&picker, v, cx);
                        let picks: Vec<&views::ViewPicks> =
                            picks.iter().map(AsRef::as_ref).collect();
                        smart_board::build_from(
                            &rows,
                            v,
                            cx,
                            of,
                            look,
                            &smart_board::Picked::Views(&picks),
                            Vec::new(),
                        )
                    }
                };
                board.map_or(Screen::Missing, |mut b| {
                    match of {
                        smart_board::SmartOf::Today => {
                            let (days, at) =
                                calendars::today(&self.calendars, v, cx).into_days(&cx.today);
                            smart_board::set_events(&mut b, days, at);
                        }
                        smart_board::SmartOf::Upcoming => {
                            let week = calendars::upcoming(&self.calendars, v, cx);
                            smart_board::set_events(&mut b, week.days, week.next_change_at);
                        }
                        smart_board::SmartOf::View { view } => {
                            b.tag_color = self.tag_color_of(view);
                        }
                    }
                    Screen::SmartBoard(Box::new(b))
                })
            }
            ScreenKey::Search {
                query,
                opened,
                related,
            } => {
                let mut found =
                    search::build_from(&rows, v, cx, query, opened, Some(&self.calendars), related);
                found.color_tags(self.settings_fields());
                let shared = self.shared_spaces();
                let unnamed = search::unnamed_lists(v, cx, &self.emails, &shared, &found);
                self.note_lists(key, unnamed);
                Screen::Search(Box::new(found))
            }
            ScreenKey::Commands { task } => {
                Screen::Commands(Box::new(commands::build(v, cx, task.as_deref())))
            }
            ScreenKey::Selection { ids } => {
                Screen::Selection(Box::new(selection::build(v, cx, ids)))
            }
            ScreenKey::QuickEdit { id } => {
                Screen::QuickEdit(Box::new(quick_edit::build(v, cx, id)))
            }
            ScreenKey::TagPicker {
                ids,
                query,
                first,
                many,
                draft,
            } => {
                let known = self.known_tags();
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
        // Filtered, a task shows for any task below it, however deep: more than what's touched knows.
        if let ScreenKey::Upcoming { look } | ScreenKey::View { look, .. } = key
            && look.filter.as_ref().is_some_and(|f| !f.is_empty())
        {
            return true;
        }
        match key {
            ScreenKey::Board { id, .. } => {
                any(&|t| t.get("listId").and_then(serde_json::Value::as_str) == Some(id.as_str()))
            }
            // (An area's list screen shows its lists' tasks too: `area::add_lists`.)
            ScreenKey::List { id, .. } if !area::is_area(v, id) => {
                any(&|t| t.get("listId").and_then(serde_json::Value::as_str) == Some(id.as_str()))
            }
            ScreenKey::List { id, .. }
            | ScreenKey::Area { id, .. }
            | ScreenKey::AreaBoard { id, .. } => {
                // Its lists and its own completed tasks (a list moved into or out of it is a list change: every screen is
                // worked out again; a task moved out is touched as it was too).
                let lists = area::lists_of(v, &self.spaces, id).unwrap_or_default();
                any(&|t| {
                    t.get("listId")
                        .and_then(serde_json::Value::as_str)
                        .is_some_and(|l| l == id || lists.iter().any(|x| x == l))
                })
            }
            ScreenKey::Upcoming { .. } => any(&|t| upcoming::concerns(cx, t)),
            // (The bar's places are Browse's: Assigned shows with a task assigned to me.)
            ScreenKey::Browse | ScreenKey::Bar { .. } => any(&|t| browse::concerns(cx, t)),
            ScreenKey::ListProgress => any(&|t| list_progress::concerns(t)),
            // (Any task can link to it, or stop to.)
            #[cfg(feature = "markdown")]
            ScreenKey::Mentions { .. } => any(&|_| true),
            // (Any task: one moved out of the list is touched as it is now too.)
            ScreenKey::AllDone { .. } => any(&|_| true),
            ScreenKey::Archive => any(&|t| bins::concerns(v, bins::Which::Archive, t)),
            ScreenKey::Trash => any(&|t| bins::concerns(v, bins::Which::Trash, t)),
            ScreenKey::Completed { .. } => any(&|t| completed::concerns(t)),
            // (Read again when what's kept changes: titles and fates go with it.) A copy a move made
            // hides the task it was made of.
            ScreenKey::Drafts => any(&|t| drafts::moved_here(t)),
            ScreenKey::Search { query, related, .. } => {
                any(&|t| search::concerns(v, cx, query, t) || search::is_related(related, t))
            }
            ScreenKey::View { view, .. } => any(&|t| views::concerns(v, cx, view, t)),
            ScreenKey::SmartBoard { of, .. } => match of {
                // (A card's subtasks are the board's too: a subtask's change reaches its parent's.)
                smart_board::SmartOf::Today => {
                    any(&|t| today::concerns(cx, t) || smart_board::is_subtask(t))
                }
                smart_board::SmartOf::Upcoming => {
                    any(&|t| upcoming::concerns(cx, t) || smart_board::is_subtask(t))
                }
                smart_board::SmartOf::View { view } => {
                    any(&|t| views::concerns(v, cx, view, t) || smart_board::is_subtask(t))
                }
            },
            ScreenKey::Notes { look } => any(&|t| notes::concerns(look, t)),
            // Words only: no task changes it.
            ScreenKey::SettingsSearch { .. } => false,
            // Templates hold their own tasks: a template's change is more than tasks.
            ScreenKey::Templates => false,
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
            ScreenKey::Commands { task } => any(&|t| commands::concerns(task.as_deref(), t)),
            ScreenKey::Selection { ids } => any(&|t| selection::concerns(ids, t)),
            ScreenKey::QuickEdit { id } => any(&|t| quick_edit::concerns(id, t)),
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
            // Lists, routines and calendars, a list's link: never a task.
            ScreenKey::ShareLink { .. } | ScreenKey::CalendarLayers | ScreenKey::Tiles => false,
            // Only a task Today picks (as it was or is now).
            ScreenKey::TodayCount => any(&|t| today::concerns(cx, t)),
            ScreenKey::Glance => any(&|t| glance::concerns(cx, t)),
            ScreenKey::GlanceList { place } => any(&|t| glance_list::concerns(v, cx, place, t)),
            // Lists, never a task.
            ScreenKey::GlancePlaces => false,
            ScreenKey::Watch => any(&|t| watch::concerns(t)),
            // What it tells comes from syncs ([`Screens::notices`]), not from what tasks are.
            ScreenKey::Notices => false,
            _ => true,
        }
    }
}

/// A screen built with the stored spaces ([`Screens::spaces`]): a routine's Move and Share
/// sheets, Browse, the bar's places, an area and the calendar's layers (the areas' owners and
/// people), a list (its Move to area), a routine's details (whose a watched one is: its list's
/// owner), the Routines page (the lists the user doesn't own: their routines are Shared with me)
/// and the alarms (no nudge for a list the user only watches).
fn needs_spaces(key: &ScreenKey) -> bool {
    matches!(
        key,
        ScreenKey::RoutineMove { .. }
            | ScreenKey::RoutineShare { .. }
            | ScreenKey::DeleteAccount { .. }
            | ScreenKey::Browse
            | ScreenKey::Bar { .. }
            | ScreenKey::List { .. }
            | ScreenKey::Routine { .. }
            | ScreenKey::Routines { .. }
            | ScreenKey::Area { .. }
            | ScreenKey::AreaBoard { .. }
            | ScreenKey::CalendarLayers
            // Which lists the user only watches, and whose the others are.
            | ScreenKey::Watch
            // The same of the widgets' tasks and lists, and the areas the lists are in.
            | ScreenKey::Glance
            | ScreenKey::GlanceList { .. }
            | ScreenKey::GlancePlaces
            | ScreenKey::Alarms
            | ScreenKey::Invitations
            // Its people are asked again when a pull says they changed (`people_moved`).
            | ScreenKey::Members { .. }
            | ScreenKey::ShareLink { .. }
            // The user's role in the list: Remove for its owner, Add for who may invite.
            | ScreenKey::ShareGroups { .. }
            | ScreenKey::Settings
            | ScreenKey::Updates { .. }
            | ScreenKey::Activity { .. }
            | ScreenKey::Trash
            // Whose people to ask for, to name someone without a profile name (0mn7OSZk).
            | ScreenKey::Notices
            | ScreenKey::Drafts
            | ScreenKey::Search { .. }
    )
}

#[expect(
    clippy::trivially_copy_pass_by_ref,
    reason = "serde's skip_serializing_if"
)]
const fn is_zero(n: &u32) -> bool {
    *n == 0
}

#[cfg(test)]
mod tests;
