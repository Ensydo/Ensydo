//! Checking a routine in: what the web's `HabitUi` writes (`workspace/habits.svelte.ts` `tap`,
//! `checkin`, `credit`, and `RoutineAsk.svelte`'s and `RoutineAmount.svelte`'s buttons), through
//! the kernel's `setHabitDay` and `setCheckin`.
//!
//! The shell says what was tapped; the core works out the change ([`crate::screens::routine_taps`])
//! from the habit as stored when the check-in runs. Check-ins run first in first out, each after
//! the one before it is written, so taps in a row each see the last (the web's `withTaps`). Done
//! tells [`SyncOp::Done`] with [`Call::Checkin`]: what was written and its toast, or what the
//! tap asks first.
//!
//! Archiving and deleting a routine (the details' ⋯ menu, `workspace/habits.svelte.ts` `archive`
//! and `remove`) go through the kernel's `updateHabit`, in the same queue; done tells
//! [`Call::RoutineSet`], with the toast's Undo when there is one.
//!
//! Moving a routine into another list, out to Only me, or changing only whose check-ins count
//! (`HabitMoveDialog.svelte`'s "In a list"; `habits.svelte.ts` `moveTo` and `#setMode`) goes
//! through the kernel's `moveHabit`, in the same queue; done tells [`Call::RoutineMoved`].
//!
//! Sharing it with people (`HabitMoveDialog.svelte`'s "With people"; `habits.svelte.ts`
//! `shareWith` and `#invite`) carries out [`crate::screens::routine_share`]'s plan: the local
//! writes in the same queue (a new list made for it and the move into it, or its mode), then,
//! on the server, the changes to its own list's people and the invitations, through the sharing
//! feature's own flows ([`sharing::Flows`]); done tells [`Call::RoutineShared`].

use std::collections::BTreeSet;
use std::rc::Rc;

use ensydo_kernel::keys::record_ids;
use ensydo_kernel::merge::Obj;
use ensydo_kernel::order::order_between;
use ensydo_kernel::repo::gone::habit_here;
use ensydo_kernel::repo::habits::{
    checkin_log_id, create_habit, habit_of, habit_records_of, join_habit, move_habit, set_checkin,
    set_habit_day, update_habit, update_habit_typed,
};
use ensydo_kernel::repo::iso_string;
use ensydo_kernel::repo::lists::{create_list, delete_list};
use ensydo_kernel::sync::storage::StorageAdapter as _;
use ensydo_types::protocol::SpaceRole;
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};

use crate::boundary::{Effect, SyncOp};
use crate::feature::Effects;
use crate::features::account::api::Failure;
use crate::features::lists::own_inbox;
use crate::features::sharing::{self, Member, Role};
use crate::features::sync::{self, Call, Engine};
use crate::screens::Screens;
use crate::screens::routine_editor::{self, Draft};
use crate::screens::routine_move;
use crate::screens::routine_share::{self, Pick, SharePlan, email_id, email_of_id};
use crate::screens::routine_taps::{self, Change, Plan};

/// What the shell asks of this feature.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(
    tag = "event",
    rename_all = "camelCase",
    rename_all_fields = "camelCase"
)]
pub enum Event {
    /// A check-in of routine `id` on `date`, as `tap` says.
    Checkin {
        /// The habit's id.
        id: String,
        /// The day.
        date: String,
        /// The time (ms): the engine's clock.
        now: i64,
        /// What was tapped.
        tap: Tap,
    },
    /// Archives, restores, deletes or brings back routine `id` (the details' ⋯ menu, and its
    /// toast's Undo).
    Set {
        /// The habit's id.
        id: String,
        /// The time (ms): the engine's clock, and when it's archived or deleted.
        now: i64,
        /// What changes.
        set: Set,
    },
    /// Joins (or leaves) Each-of-us routine `id` (`ListHabitRow.svelte`'s Join, `joinHabit`):
    /// the user's check-ins stay for when they're back.
    Join {
        /// The habit's id.
        id: String,
        /// Join; `false`: leave.
        join: bool,
        /// The time (ms): the engine's clock.
        now: i64,
    },
    /// Saves the routine editor's draft (`HabitEditor.svelte` `save`): a new routine (in the
    /// list picked, else the user's own; last, starting today), or routine `draft.id`'s changes.
    Save {
        /// The draft (`screens::routine_editor`).
        draft: Box<Draft>,
        /// The time (ms): the engine's clock.
        now: i64,
    },
    /// Moves routine `id` into `list` (one the Move sheet offers, or the one it's in: only its
    /// mode changes), or with `list` none out to Only me (`habits.svelte.ts` `moveTo`,
    /// `#setMode`).
    Move {
        /// The habit's id.
        id: String,
        /// Where it goes; none: Only me.
        #[serde(default)]
        list: Option<String>,
        /// Whose check-ins count there: `together` or `each` (Only me: ignored).
        mode: String,
        /// The time (ms): the engine's clock.
        now: i64,
    },
    /// Share… "With people"'s Share (`habits.svelte.ts` `shareWith`): the plan the sheet with
    /// these picks and mode shows ([`crate::screens::ScreenKey::RoutineShare`]), worked out
    /// again from what the screens know now, carried out; with `widen`, its "Add … to all of
    /// {list}" instead.
    Share {
        /// The habit's id.
        id: String,
        /// Who's ticked, as the sheet had them.
        picks: Vec<Pick>,
        /// Whose check-ins count: `together` or `each`.
        mode: String,
        /// Add the people to all of the list it's in instead of a list of its own.
        #[serde(default)]
        widen: bool,
        /// The language of an invitation by email (`en` or `de`).
        #[serde(default)]
        locale: Option<String>,
        /// The profile has no account (local mode, the web's `app.local`): the share is refused
        /// before anything is written, and the shell asks to set up sync first.
        #[serde(default, skip_serializing_if = "std::ops::Not::not")]
        local: bool,
        /// The time (ms): the engine's clock.
        now: i64,
    },
    /// The user said yes to one of Share's asks ([`ShareAsk`]): invites them again, a changed
    /// key trusted as the user saw it (the sharing feature's `invite` with
    /// `trustedFingerprint`, to watch only as Share would have), an address with no account by
    /// email; done tells [`Call::RoutineAnswered`] with its toast and any new ask.
    Answer {
        /// The ask, as Share's end gave it.
        ask: ShareAsk,
        /// The language of an invitation by email (`en` or `de`).
        #[serde(default)]
        locale: Option<String>,
        /// The time (ms): the engine's clock.
        now: i64,
    },
    /// Adds, renames, moves or deletes one of the user's routine categories (the Routines
    /// page's headings: `HabitsPage.svelte` `addCategory`, the heading's name field,
    /// `moveCategory`, `removeCategory` and its toast's Undo); done tells
    /// [`Call::RoutineCategory`].
    Category {
        /// What it does.
        act: CategoryAct,
        /// The time (ms): the engine's clock, and when it's deleted.
        now: i64,
    },
    /// Shows and hides rows of the Routines page's switches (`HabitUi.setMany`): the settings
    /// record's `habitsHidden`, as the page's [`crate::screens::routine_layers::LayerAct`] gave
    /// it; done tells [`Call::Batch`].
    Shown {
        /// The keys shown again and hidden.
        changes: crate::screens::calendar_layers::Changes,
        /// The time (ms): the engine's clock.
        now: i64,
    },
    /// Files routine `id` in one of the user's own categories, last there, or with none out of
    /// it (a routine dropped on a category's heading, `habits.svelte.ts` `dropInto`'s place;
    /// the way to file one the user only watches, whose editor they don't have). Done tells
    /// [`Call::RoutineSaved`].
    File {
        /// The habit's id.
        id: String,
        /// The category; none: no category (a routine shared with the user: Shared with me).
        #[serde(default)]
        category: Option<String>,
        /// The time (ms): the engine's clock.
        now: i64,
    },
    /// Sets routine `id`'s description, typed in place in its details (`HabitDetail.svelte`'s
    /// `RoutineDescription`, the ⋯ menu's Add description; `habits.svelte.ts` `describe`): one
    /// line, as typed (the apps stop typing past [`routine_editor::DESCRIPTION_MAX`]; a longer
    /// one isn't cut). The same text writes
    /// nothing; a routine the user only watches is refused. Done tells [`Call::RoutineSaved`].
    Describe {
        /// The habit's id.
        id: String,
        /// The description as typed ("": none).
        description: String,
        /// The description it was typed over, as the screen had it: what came into it since stays,
        /// and the same text writes nothing. Missing, the new one replaces what's stored.
        #[serde(default, skip_serializing_if = "Option::is_none")]
        was: Option<String>,
        /// The time (ms): the engine's clock.
        now: i64,
    },
    /// Leaves the list of routine `id` someone else made for it (`habits.svelte.ts` `unwatch`,
    /// the details' Stop watching and Leave routine; `confirmLeave`): it goes from the user's
    /// Routines page. Only a routine the user only watches, or one in a list made for it that
    /// isn't theirs; done tells [`Call::RoutineLeft`].
    Leave {
        /// The habit's id.
        id: String,
        /// The time (ms): the engine's clock.
        now: i64,
    },
}

/// What [`Event::Category`] does. The core works out the order; the shell names only the
/// category and the way.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(tag = "act", rename_all = "camelCase", rename_all_fields = "camelCase")]
pub enum CategoryAct {
    /// A new category, after the last (`addCategory`: `orderBetween(last.order, null)`), named
    /// `name` (the shell's "Category").
    Add {
        /// Its name.
        name: String,
    },
    /// Category `id` is called `name` now (the heading's name field).
    Rename {
        /// The category's id.
        id: String,
        /// Its new name.
        name: String,
    },
    /// Category `id` goes up (or down) past the category next to it (`moveCategory`: its order
    /// between the two on that side). The first can't go up, nor the last down.
    Move {
        /// The category's id.
        id: String,
        /// Up; `false`: down.
        up: bool,
    },
    /// Deleted (Delete, `deleteHabitCategory`) or not (Undo): `deletedAt`. Its routines stay,
    /// shown without a category meanwhile.
    Deleted {
        /// The category's id.
        id: String,
        /// Deleted.
        deleted: bool,
    },
}

impl CategoryAct {
    /// The toast's Undo: deleting has one ("Category deleted"), nothing else does.
    #[must_use]
    pub fn undo(&self) -> Option<Self> {
        match self {
            Self::Deleted { id, deleted: true } => Some(Self::Deleted {
                id: id.clone(),
                deleted: false,
            }),
            _ => None,
        }
    }
}

/// Someone taken out of a routine's own list, or given another role there.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PeopleChange {
    /// Their id.
    pub person: String,
    /// Their new role; none: taken out.
    pub role: Option<Role>,
    /// How it went: `removed`, `roleSet` or `failed` (the sharing feature's).
    pub outcome: sharing::Outcome,
}

/// Someone a routine's Share invited.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Invitee {
    /// Their id, or `email:<address>` for an address.
    pub person: String,
    /// Their address, when known: what the sharing feature's `invite` takes to send it again.
    pub email: Option<String>,
    /// Invited to watch only.
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    pub watches: bool,
    /// How it went (the sharing feature's: `invited`, `invitedByEmail`, `noMail`, `noAccount`,
    /// `keyChanged` or `failed`).
    pub outcome: sharing::Outcome,
}

/// What a routine's Share toasts once it's done (the web's `feedback.note` in `shareWith`): the
/// first that holds of someone not invited, everyone invited, it moved elsewhere; none for the rest
/// (only its mode changed, only roles or people taken out, or only asks).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(
    tag = "toast",
    rename_all = "camelCase",
    rename_all_fields = "camelCase"
)]
pub enum ShareToast {
    /// "Not everyone could be invited": a change or an invitation failed (offline, no mail, no
    /// key).
    Failed,
    /// "Invited {names} to “{list}”".
    Invited {
        /// Who was invited, by name as the sheet showed them ("" for none: the shell's
        /// "Untitled"; an address's: the address), in the order picked.
        names: Vec<String>,
        /// The list ("" when untitled).
        list_name: String,
    },
    /// "“{name}” moved to {list}", or with no list "“{name}” is only yours again".
    Moved {
        /// The routine's name ("" when untitled).
        name: String,
        /// The list's name ("" when untitled); none: Only me.
        list_name: Option<String>,
    },
}

/// An invitation Share asks the user about: the shell asks, and a yes sends the sharing
/// feature's event ([`sharing::Event::Invite`] with the fingerprint, or
/// [`sharing::Event::InviteByEmail`]).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(tag = "ask", rename_all = "camelCase", rename_all_fields = "camelCase")]
pub enum ShareAsk {
    /// Their key changed since the user last shared with them: show `fingerprint`; trusting it
    /// invites them again with it.
    KeyChanged {
        /// The list.
        list: String,
        /// Its name ("" when untitled).
        list_name: String,
        /// Their address.
        email: String,
        /// Their name as the sheet showed them ("" for none), for the toast once invited.
        name: String,
        /// Invited to watch only.
        #[serde(default, skip_serializing_if = "std::ops::Not::not")]
        watches: bool,
        /// Their key's fingerprint now.
        fingerprint: String,
    },
    /// Nobody has that address here: "Email them an invite".
    NoAccount {
        /// The list.
        list: String,
        /// Its name ("" when untitled).
        list_name: String,
        /// The address.
        email: String,
        /// Their name as the sheet showed them ("" for none), for the toast once invited.
        name: String,
        /// The server finds people by email, as it said when asked for this address: the
        /// question is worded as the list's Share words it (`ShareInviteNew.svelte`).
        #[cfg(feature = "screens")]
        #[serde(default = "yes")]
        discovery: bool,
        /// How the server invites them, as it said when asked for this address.
        #[cfg(feature = "screens")]
        #[serde(default = "unknown_mode")]
        invites: sharing::InviteMode,
    },
}

#[cfg(feature = "screens")]
const fn yes() -> bool {
    true
}

#[cfg(feature = "screens")]
const fn unknown_mode() -> sharing::InviteMode {
    sharing::InviteMode::Unknown
}

/// What the shell shows of a routine's Share once it's done.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ShareEnd {
    /// What it toasts; none: nothing.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub toast: Option<ShareToast>,
    /// The invitations to ask the user about, in order (a key that changed, an address with no
    /// account).
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub asks: Vec<ShareAsk>,
}

/// Share's toast and asks from how its changes and invitations went (see [`ShareToast`]):
/// `list` the list it's in now and its name, `moved` its Move's toast when it moved elsewhere.
fn share_end(
    changes: &[PeopleChange],
    invites: &[(Invitee, String)],
    list: Option<(&str, &str)>,
    moved: Option<ShareToast>,
) -> (Option<ShareToast>, Vec<ShareAsk>) {
    let mut failed = changes
        .iter()
        .any(|c| matches!(c.outcome, sharing::Outcome::Failed(_)));
    let mut names = Vec::new();
    let mut asks = Vec::new();
    for (i, name) in invites {
        let (list, list_name) = list.map_or((String::new(), String::new()), |(l, n)| {
            (l.to_owned(), n.to_owned())
        });
        match (&i.outcome, &i.email) {
            (sharing::Outcome::Invited { .. } | sharing::Outcome::InvitedByEmail { .. }, _) => {
                names.push(name.clone());
            }
            (sharing::Outcome::KeyChanged { fingerprint, .. }, Some(email)) if !list.is_empty() => {
                asks.push(ShareAsk::KeyChanged {
                    list,
                    list_name,
                    email: email.clone(),
                    name: name.clone(),
                    watches: i.watches,
                    fingerprint: fingerprint.clone(),
                });
            }
            #[cfg_attr(
                not(feature = "screens"),
                expect(unused_variables, reason = "the modes are read only with screens")
            )]
            (
                sharing::Outcome::NoAccount {
                    email,
                    #[cfg(feature = "screens")]
                    discovery,
                    #[cfg(feature = "screens")]
                    invites,
                },
                _,
            ) if !list.is_empty() => {
                asks.push(ShareAsk::NoAccount {
                    list,
                    list_name,
                    email: email.clone(),
                    name: name.clone(),
                    #[cfg(feature = "screens")]
                    discovery: *discovery,
                    #[cfg(feature = "screens")]
                    invites: *invites,
                });
            }
            _ => failed = true,
        }
    }
    let toast = if failed {
        Some(ShareToast::Failed)
    } else if !names.is_empty() {
        Some(ShareToast::Invited {
            names,
            list_name: list.map(|(_, n)| n.to_owned()).unwrap_or_default(),
        })
    } else {
        moved
    };
    (toast, asks)
}

/// What [`Event::Set`] changes.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(tag = "set", rename_all = "camelCase", rename_all_fields = "camelCase")]
pub enum Set {
    /// Archived (Archive) or not (Restore, Undo): the user's own `archivedAt`.
    Archived {
        /// Archived.
        archived: bool,
    },
    /// Deleted (Delete) or not (Undo): `deletedAt`, for everyone.
    Deleted {
        /// Deleted.
        deleted: bool,
    },
}

impl Set {
    /// The toast's Undo: archiving and deleting have one, undoing them doesn't.
    #[must_use]
    pub fn undo(self) -> Option<Self> {
        match self {
            Self::Archived { archived: true } => Some(Self::Archived { archived: false }),
            Self::Deleted { deleted: true } => Some(Self::Deleted { deleted: false }),
            _ => None,
        }
    }
}

// Amounts come from JSON numbers, never NaN: equal to themselves.
impl Eq for Event {}

/// What was tapped.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(tag = "tap", rename_all = "camelCase", rename_all_fields = "camelCase")]
pub enum Tap {
    /// The ring (or a row's check): `tapPlan`.
    Ring,
    /// "Log a slip", asked first.
    Slip,
    /// "Who did it?" on someone else's turn: the user (`None`, or their own id) or a member.
    Who {
        /// Whom it's ticked off for.
        member: Option<String>,
    },
    /// A day of the Routines page's table (`HabitTable`): Avoid opens the Add sheet, a chore's
    /// today is the ring, a count or an amount adds a step, a plain day cycles.
    TableDay,
    /// A day of the details' month calendar (`HabitHistory` `dayTap`): a plain once-a-day day
    /// cycles (done, skipped, nothing); a count, an amount or Avoid opens the Add sheet.
    Day,
    /// The Add sheet's minus and plus, and its +n: the day's amount moved by `by`.
    By {
        /// How much, in the unit (negative: less).
        by: f64,
    },
    /// The Add sheet's amount typed in.
    Set {
        /// The amount.
        count: f64,
    },
    /// The Add sheet's All: the day's goal.
    All,
    /// The details' minus: one step less, the skip kept.
    Less,
    /// The details' Skip today: the count kept.
    Skip,
    /// The Add sheet's Skip this day: nothing counted.
    SkipDay,
    /// "Who did it?" after "Done by you": whom the user's check-in is credited to.
    Credit {
        /// The member (`None`, or the user's own id: their own).
        member: Option<String>,
    },
    /// A toast's Undo: the day as it was, as [`Toast::undo`] gave it.
    Undo {
        /// The day as it was.
        change: Change,
    },
}

impl Eq for Tap {}

/// What a tap asks before it writes.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(tag = "ask", rename_all = "camelCase", rename_all_fields = "camelCase")]
pub enum Ask {
    /// "Log a slip".
    Slip,
    /// "Sam's turn. Who did it?".
    Who {
        /// Whose turn it is.
        turn: String,
    },
    /// The day's Add sheet.
    Add,
}

/// A toast after the write.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum ToastKind {
    /// "Done by you", with Change.
    DoneByYou,
    /// "Slip logged".
    SlipLogged,
}

/// A toast and its Undo.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Toast {
    /// Which.
    pub kind: ToastKind,
    /// The day as it was: sent back as [`Tap::Undo`].
    pub undo: Change,
}

/// How a check-in ended.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(
    tag = "outcome",
    rename_all = "camelCase",
    rename_all_fields = "camelCase"
)]
pub enum Outcome {
    /// Written; with a toast to show.
    Written {
        /// The toast, if any.
        toast: Option<Toast>,
    },
    /// Nothing written: the tap asks first.
    Asked {
        /// What it asks.
        ask: Ask,
    },
    /// Nothing to write (a routine the user only watches).
    Nothing,
}

/// The feature's state: the queue the check-ins and the other routine changes take turns in (a
/// reminder's Done on a routine takes one too).
pub type Checkins = sync::turns::Turns;

/// What a check-in runs with, read from the screens when it comes in.
struct Inputs {
    id: String,
    date: String,
    tap: Tap,
    me: String,
    today: String,
    people: Option<Vec<String>>,
}

/// The routine an event is about.
fn routine_in(event: &mut Event) -> Option<&mut String> {
    match event {
        Event::Checkin { id, .. }
        | Event::Set { id, .. }
        | Event::Join { id, .. }
        | Event::Move { id, .. }
        | Event::Share { id, .. }
        | Event::File { id, .. }
        | Event::Leave { id, .. }
        | Event::Describe { id, .. } => Some(id),
        Event::Save { draft, .. } => draft.id.as_mut(),
        Event::Answer { .. } | Event::Category { .. } | Event::Shown { .. } => None,
    }
}

/// `id`, or where the user moved that routine by the time the writes before this one are done
/// ([`habit_here`]).
async fn here(engine: &Engine, id: &str) -> Result<String, String> {
    habit_here(engine, id).await.map_err(|e| e.to_string())
}

/// Handles an [`Event`]: queues the check-in on the engine. A routine the user has moved since
/// the shell drew it (a move makes a new one) is the one it is now.
pub fn update(
    checkins: &Checkins,
    screens: &Screens,
    sharing: &sharing::State,
    host: &mut sync::Host,
    mut event: Event,
    fx: &mut Effects<'_>,
) {
    if let Some(id) = routine_in(&mut event) {
        *id = screens.routine_here(id);
    }
    let (id, date, now, tap) = match event {
        Event::Checkin { id, date, now, tap } => (id, date, now, tap),
        Event::Set { id, now, set } => {
            return set_routine(checkins, screens, host, id, now, set, fx);
        }
        Event::Join { id, join, now } => {
            return join_routine(checkins, host, id, join, now, fx);
        }
        Event::Save { draft, now } => {
            return save_routine(checkins, screens, host, &draft, now, fx);
        }
        Event::Move {
            id,
            list,
            mode,
            now,
        } => {
            return move_routine(checkins, screens, host, Move { id, list, mode }, now, fx);
        }
        Event::Share {
            id,
            picks,
            mode,
            widen,
            locale,
            local,
            now,
        } => {
            let share = Share {
                id,
                picks,
                mode,
                widen,
                locale,
                local,
            };
            return share_routine(checkins, screens, sharing, host, share, now, fx);
        }
        Event::Answer { ask, locale, now } => {
            return answer(sharing, host, ask, locale, now, fx);
        }
        Event::Category { act, now } => {
            return category(checkins, screens, host, act, now, fx);
        }
        Event::Shown { changes, now } => return shown(checkins, host, changes, now, fx),
        Event::File { id, category, now } => {
            return file(checkins, screens, host, id, category, now, fx);
        }
        Event::Leave { id, now } => return leave(screens, sharing, host, &id, now, fx),
        Event::Describe {
            id,
            description,
            was,
            now,
        } => {
            let typed = (description, was);
            return describe(checkins, screens, host, id, typed, now, fx);
        }
    };
    let cx = screens.cx_at(now);
    let view = screens.view();
    let shown = view
        .habits
        .iter()
        .chain(&view.archived_habits)
        .find(|h| h.get("id").and_then(Value::as_str) == Some(id.as_str()));
    let list = shown
        .and_then(|h| h.get("listId"))
        .and_then(Value::as_str)
        .filter(|l| !l.is_empty());
    let watching = shown.is_some_and(|h| ensydo_kernel::js::truthy(h.get("watching")));
    let mut inputs = Inputs {
        people: list.and_then(|l| screens.list_people(l)),
        me: cx.me.clone().unwrap_or_default(),
        today: cx.today.clone(),
        id,
        date,
        tap,
    };
    let call = |outcome: Option<Outcome>, written: Vec<String>, i: &Inputs| Call::Checkin {
        id: i.id.clone(),
        date: i.date.clone(),
        outcome,
        written,
    };
    // Someone else's routine the user only watches: theirs to check off. One whose list isn't
    // known (the spaces couldn't be read, and no good copy says it's the user's: it may be
    // someone else's) changes nothing too, until a read works, which this asks for; its error
    // says why, so the shell can say it can't be saved right now, to try again shortly.
    let not_known = unknown(screens, shown, fx);
    if watching || not_known.is_some() {
        fx.tell(Effect::Sync(SyncOp::Done {
            call: call(Some(Outcome::Nothing), Vec::new(), &inputs),
            error: not_known.filter(|_| !watching).map(str::to_owned),
        }));
        return;
    }
    let turn = checkins.turn();
    host.run_task(now, fx, move |engine| async move {
        turn.wait().await;
        let done = match engine {
            Some(engine) => match here(&engine, &inputs.id).await {
                Ok(id) => {
                    inputs.id = id;
                    checkin(engine, &inputs).await
                }
                Err(e) => Err(e),
            },
            None => Err("the engine isn't open".to_owned()),
        };
        match done {
            Ok((outcome, written)) => {
                let wrote = !written.is_empty();
                let mut out = vec![Effect::Sync(SyncOp::Done {
                    call: call(Some(outcome), written, &inputs),
                    error: None,
                })];
                if wrote {
                    out.push(Effect::Sync(SyncOp::PushSoon));
                }
                out
            }
            Err(error) => vec![Effect::Sync(SyncOp::Done {
                call: call(None, Vec::new(), &inputs),
                error: Some(error),
            })],
        }
    });
}

/// The day of the stored habit, as the toast's Undo writes it back: its count and skip, and
/// (for "Done by you") whom the user's own was for.
fn day_as_it_was(h: &Obj, date: &str, me: &str, with_for: bool) -> Change {
    let day = h
        .get("data")
        .and_then(|d| d.get("checkins"))
        .and_then(|c| c.get(date));
    let count = day
        .and_then(|d| d.get("count"))
        .and_then(Value::as_f64)
        .unwrap_or(0.0);
    let skipped = ensydo_kernel::js::truthy(day.and_then(|d| d.get("skipped")));
    let was_for = h
        .get("byPerson")
        .and_then(|b| b.get(me))
        .and_then(|d| d.get(date))
        .and_then(|d| d.get("for"))
        .and_then(Value::as_str)
        .map(str::to_owned);
    Change {
        count,
        skipped,
        for_user: with_for.then_some(was_for),
    }
}

/// `member` as `for` takes it: the user's own is `null`.
fn credit_of(member: Option<String>, me: &str) -> Option<String> {
    member.filter(|m| m != me)
}

/// Runs a check-in: how it ended, and the records it wrote.
async fn checkin(engine: Rc<Engine>, i: &Inputs) -> Result<(Outcome, Vec<String>), String> {
    let h = habit_of(&engine, &i.id)
        .await
        .map_err(|e| e.to_string())?
        .ok_or_else(|| format!("No habit {}", i.id))?;
    let date = i.date.as_str();
    let me = i.me.as_str();
    let kind = h
        .get("routine")
        .and_then(|r| r.get("kind"))
        .and_then(Value::as_str)
        .unwrap_or("build")
        .to_owned();
    let ring = |h: &Obj| match routine_taps::tap_plan(h, date, me, i.people.as_deref()) {
        Plan::AskSlip => Err(Ask::Slip),
        Plan::AskWho { turn } => Err(Ask::Who { turn }),
        Plan::Write { change, toast } => Ok((
            change,
            toast.then(|| Toast {
                kind: ToastKind::DoneByYou,
                undo: day_as_it_was(h, date, me, true),
            }),
        )),
    };
    let (amount, _) = routine_taps::day_of(&h, date);
    let planned = match &i.tap {
        Tap::Ring => ring(&h),
        Tap::TableDay if kind == "avoid" => Err(Ask::Add),
        Tap::TableDay if kind == "chore" && date == i.today => ring(&h),
        Tap::TableDay => Ok((routine_taps::table_change(&h, date), None)),
        Tap::Day => match routine_taps::day_tap(&h, date) {
            routine_taps::DayTap::Edit => Err(Ask::Add),
            routine_taps::DayTap::Write { change } => Ok((change, None)),
        },
        Tap::Slip => Ok((
            routine_taps::tap_change(&h, date),
            Some(Toast {
                kind: ToastKind::SlipLogged,
                undo: day_as_it_was(&h, date, me, false),
            }),
        )),
        Tap::Who { member } => {
            let mut change = routine_taps::tap_change(&h, date);
            change.for_user = Some(credit_of(member.clone(), me));
            Ok((change, None))
        }
        Tap::By { by } => Ok((routine_taps::set_to(amount + by), None)),
        Tap::Set { count } => Ok((routine_taps::set_to(*count), None)),
        Tap::All => Ok((routine_taps::set_to(routine_taps::need_of(&h, date)), None)),
        Tap::Less => Ok((routine_taps::less(&h, date), None)),
        Tap::Skip => Ok((routine_taps::skip_keeping(&h, date), None)),
        Tap::SkipDay => Ok((routine_taps::skip_day(&h, date), None)),
        Tap::Undo { change } => Ok((change.clone(), None)),
        Tap::Credit { member } => {
            // Only `for` changes; the count stays (`credit`: `setCheckin`, not `setHabitDay`).
            let mut only = Obj::new();
            only.insert("for".into(), json!(credit_of(member.clone(), me)));
            set_checkin(&engine, &i.id, date, &only)
                .await
                .map_err(|e| e.to_string())?;
            return Ok((Outcome::Written { toast: None }, logged(&engine, i).await?));
        }
    };
    let (change, toast) = match planned {
        Ok(p) => p,
        Err(ask) => return Ok((Outcome::Asked { ask }, Vec::new())),
    };
    set_habit_day(&engine, &h, date, &change.to_obj())
        .await
        .map_err(|e| e.to_string())?;
    Ok((Outcome::Written { toast }, logged(&engine, i).await?))
}

/// The habitLog a check-in wrote.
async fn logged(engine: &Engine, i: &Inputs) -> Result<Vec<String>, String> {
    checkin_log_id(engine, &i.id, &i.date)
        .await
        .map(|id| vec![id])
        .map_err(|e| e.to_string())
}

/// Handles [`Event::Set`]: queues the change after the writes before it. Archiving sets the
/// user's `archivedAt`, deleting `deletedAt` (`habits.svelte.ts` `archive`, `remove`).
fn set_routine(
    checkins: &Checkins,
    screens: &Screens,
    host: &mut sync::Host,
    id: String,
    now: i64,
    set: Set,
    fx: &mut Effects<'_>,
) {
    let view = screens.view();
    let shown = view
        .habits
        .iter()
        .chain(&view.archived_habits)
        .find(|h| h.get("id").and_then(Value::as_str) == Some(id.as_str()));
    let name = shown
        .and_then(|h| h.get("name"))
        .and_then(Value::as_str)
        .unwrap_or_default()
        .to_owned();
    if let Some(why) = refused(shown, set).or_else(|| unknown(screens, shown, fx)) {
        fx.tell(Effect::Sync(SyncOp::Done {
            call: Call::RoutineSet {
                id,
                set,
                name,
                undo: None,
                written: Vec::new(),
            },
            error: Some(why.to_owned()),
        }));
        return;
    }
    let turn = checkins.turn();
    host.run_task(now, fx, move |engine| async move {
        turn.wait().await;
        let done = match engine {
            Some(engine) => write_set(&engine, &id, now, set).await,
            None => Err("the engine isn't open".to_owned()),
        };
        let call = |written: Vec<String>| Call::RoutineSet {
            id: id.clone(),
            set,
            name: name.clone(),
            undo: set.undo(),
            written,
        };
        match done {
            Ok(written) => vec![
                Effect::Sync(SyncOp::Done {
                    call: call(written),
                    error: None,
                }),
                Effect::Sync(SyncOp::PushSoon),
            ],
            Err(error) => vec![Effect::Sync(SyncOp::Done {
                call: call(Vec::new()),
                error: Some(error),
            })],
        }
    });
}

/// Handles [`Event::Join`]: queues it after the writes before it.
#[expect(
    clippy::cast_precision_loss,
    reason = "ms times are well within f64's integers"
)]
fn join_routine(
    checkins: &Checkins,
    host: &mut sync::Host,
    mut id: String,
    join: bool,
    now: i64,
    fx: &mut Effects<'_>,
) {
    let turn = checkins.turn();
    host.run_task(now, fx, move |engine| async move {
        turn.wait().await;
        let done = match engine {
            Some(engine) => match here(&engine, &id).await {
                Ok(now_id) => {
                    id = now_id;
                    join_habit(&engine, &id, Value::Bool(join), now as f64)
                        .await
                        .map_err(|e| e.to_string())
                }
                Err(e) => Err(e),
            },
            None => Err("the engine isn't open".to_owned()),
        };
        match done {
            Ok(()) => vec![
                Effect::Sync(SyncOp::Done {
                    call: Call::RoutineJoined {
                        written: vec![id.clone()],
                        id,
                        join,
                    },
                    error: None,
                }),
                Effect::Sync(SyncOp::PushSoon),
            ],
            Err(error) => vec![Effect::Sync(SyncOp::Done {
                call: Call::RoutineJoined {
                    id,
                    join,
                    written: Vec::new(),
                },
                error: Some(error),
            })],
        }
    });
}

/// What [`Event::Category`] writes.
#[derive(Debug, Clone, PartialEq)]
enum CategoryWrite {
    /// A new category with these fields (`createHabitCategory`).
    Create(Obj),
    /// These changes to category `.0` (`updateHabitCategory`).
    Update(String, Obj),
}

/// What [`Event::Category`] writes, from `all` (the user's live categories as stored, in their
/// order: `id`, `name`, `order`) less those the Routines page hides (`hidden`): a move takes its
/// order between the two shown categories on that side (`moveCategory`, past the next one shown),
/// a new one after the last of all (`addCategory`). `None`: nothing to write (a name emptied or
/// unchanged: the heading keeps it). Errs (writing nothing) on a category that isn't there or
/// isn't shown (a deleted one's Undo aside: it's gone, still in storage), or the first shown moved
/// up or the last down.
#[expect(
    clippy::cast_precision_loss,
    reason = "ms times are well within f64's integers"
)]
fn category_write(
    all: &[Obj],
    hidden: &BTreeSet<String>,
    act: &CategoryAct,
    now: i64,
) -> Result<Option<CategoryWrite>, String> {
    fn order(c: Option<&Obj>) -> Option<&str> {
        c.and_then(|c| c.get("order")).and_then(Value::as_str)
    }
    let id_of = |c: &Obj| c.get("id").and_then(Value::as_str).map(str::to_owned);
    let find = |id: &str| {
        all.iter()
            .find(|c| id_of(c).as_deref() == Some(id))
            .ok_or_else(|| "no such category".to_owned())
    };
    let one = |field: &str, value: Value| {
        let mut o = Obj::new();
        o.insert(field.to_owned(), value);
        o
    };
    Ok(Some(match act {
        CategoryAct::Add { name } => {
            let order = order_between(order(all.last()), None).map_err(|e| e.to_string())?;
            let mut values = one("name", json!(name));
            values.insert("order".to_owned(), json!(order));
            CategoryWrite::Create(values)
        }
        CategoryAct::Rename { id, name } => {
            let was = find(id)?.get("name").and_then(Value::as_str);
            // (an emptied name keeps the old one, as the heading's field does)
            let name = name.trim();
            if name.is_empty() || was == Some(name) {
                return Ok(None);
            }
            CategoryWrite::Update(id.clone(), one("name", json!(name)))
        }
        CategoryAct::Move { id, up } => {
            let shown: Vec<&Obj> = all
                .iter()
                .filter(|c| id_of(c).is_some_and(|i| !hidden.contains(&i)))
                .collect();
            let i = shown
                .iter()
                .position(|c| id_of(c).as_deref() == Some(id.as_str()))
                .ok_or_else(|| "no such category shown".to_owned())?;
            let at = |j: Option<usize>| j.and_then(|j| shown.get(j)).copied();
            let (before, after) = if *up {
                let Some(j) = i.checked_sub(1) else {
                    return Err("the first category can't go up".to_owned());
                };
                (at(j.checked_sub(1)), at(Some(j)))
            } else {
                if i + 1 >= shown.len() {
                    return Err("the last category can't go down".to_owned());
                }
                (at(Some(i + 1)), at(Some(i + 2)))
            };
            let order = order_between(order(before), order(after)).map_err(|e| e.to_string())?;
            CategoryWrite::Update(id.clone(), one("order", json!(order)))
        }
        CategoryAct::Deleted { id, deleted } => {
            let value = if *deleted {
                find(id)?;
                json!(iso_string(now as f64).map_err(|e| e.to_string())?)
            } else {
                Value::Null
            };
            CategoryWrite::Update(id.clone(), one("deletedAt", value))
        }
    }))
}

/// The user's live routine categories as stored now (`id`, `name`, `order`), in their order (the
/// screens' `habitCategories`).
async fn live_categories(engine: &Engine) -> Result<Vec<Obj>, String> {
    let records = engine
        .storage
        .by_space(engine.personal_space())
        .await
        .map_err(|e| e.to_string())?;
    let mut all: Vec<Obj> = records
        .iter()
        .filter_map(|r| {
            let p = r.payload.as_ref()?;
            (p.get("type")?.as_str()? == "habitCategory").then_some(())?;
            let f = p.get("fields")?.as_object()?;
            (!ensydo_kernel::js::truthy(f.get("deletedAt"))).then_some(())?;
            let mut c = Obj::new();
            c.insert("id".to_owned(), json!(r.id));
            for k in ["name", "order"] {
                c.insert(k.to_owned(), f.get(k).cloned().unwrap_or(Value::Null));
            }
            Some(c)
        })
        .collect();
    let text = |c: &Obj, k: &str| c.get(k).and_then(Value::as_str).map(str::to_owned);
    all.sort_by(|a, b| {
        ensydo_kernel::js::cmp_text(text(a, "order").as_deref(), text(b, "order").as_deref())
            .then_with(|| text(a, "id").cmp(&text(b, "id")))
    });
    Ok(all)
}

/// The categories the Routines page hides as it's shown now (grouped by category: those it has
/// no heading for); none while it isn't shown.
fn hidden_categories(screens: &Screens) -> BTreeSet<String> {
    let Some(page) = screens.shown().values().find_map(|s| match s {
        crate::screens::Screen::Routines(p)
            if p.groups
                .iter()
                .any(|g| g.kind == crate::screens::routines_page::GroupKind::None) =>
        {
            Some(p)
        }
        _ => None,
    }) else {
        return BTreeSet::new();
    };
    let shown: BTreeSet<&str> = page
        .groups
        .iter()
        .filter_map(|g| match &g.kind {
            crate::screens::routines_page::GroupKind::Category { id, .. } => Some(id.as_str()),
            _ => None,
        })
        .collect();
    screens
        .view()
        .habit_categories
        .iter()
        .filter_map(|c| c.get("id").and_then(Value::as_str))
        .filter(|id| !shown.contains(id))
        .map(str::to_owned)
        .collect()
}

/// Handles [`Event::Category`]: queues it after the writes before it, and when its turn comes
/// works the write out from the categories as stored then (taps in a row each see the last) less
/// those the Routines page hid when it came in; one that can't be (see [`category_write`])
/// writes nothing.
fn category(
    checkins: &Checkins,
    screens: &Screens,
    host: &mut sync::Host,
    act: CategoryAct,
    now: i64,
    fx: &mut Effects<'_>,
) {
    let known = match &act {
        CategoryAct::Add { .. } => None,
        CategoryAct::Rename { id, .. }
        | CategoryAct::Move { id, .. }
        | CategoryAct::Deleted { id, .. } => Some(id.clone()),
    };
    let hidden = hidden_categories(screens);
    let turn = checkins.turn();
    host.run_task(now, fx, move |engine| async move {
        turn.wait().await;
        let done = match engine {
            None => Err("the engine isn't open".to_owned()),
            Some(engine) => write_category(&engine, &act, &hidden, now).await,
        };
        match done {
            Ok(Some(id)) => vec![
                Effect::Sync(SyncOp::Done {
                    call: Call::RoutineCategory {
                        undo: act.undo(),
                        act,
                        written: vec![id.clone()],
                        id: Some(id),
                    },
                    error: None,
                }),
                Effect::Sync(SyncOp::PushSoon),
            ],
            Ok(None) => vec![Effect::Sync(SyncOp::Done {
                call: Call::RoutineCategory {
                    act,
                    id: known,
                    undo: None,
                    written: Vec::new(),
                },
                error: None,
            })],
            Err(error) => vec![Effect::Sync(SyncOp::Done {
                call: Call::RoutineCategory {
                    act,
                    id: known,
                    undo: None,
                    written: Vec::new(),
                },
                error: Some(error),
            })],
        }
    });
}

/// Handles [`Event::Shown`]: `habitsHidden` after `changes`, written when it changes.
fn shown(
    checkins: &Checkins,
    host: &mut sync::Host,
    changes: crate::screens::calendar_layers::Changes,
    now: i64,
    fx: &mut Effects<'_>,
) {
    let turn = checkins.turn();
    host.run_task(now, fx, move |engine| async move {
        turn.wait().await;
        let done = match engine {
            None => Err("the engine isn't open".to_owned()),
            Some(engine) => write_shown(&engine, &changes).await,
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

async fn write_shown(
    engine: &Engine,
    changes: &crate::screens::calendar_layers::Changes,
) -> Result<Vec<String>, String> {
    use ensydo_kernel::repo::settings::{settings_fields, settings_record_id, update_settings};
    let e = |e: ensydo_kernel::sync::engine::EngineError| e.to_string();
    let fields = settings_fields(engine).await.map_err(e)?;
    let current: Vec<String> = fields
        .as_ref()
        .and_then(|f| f.get("habitsHidden"))
        .and_then(Value::as_array)
        .map(|a| {
            a.iter()
                .filter_map(Value::as_str)
                .map(str::to_owned)
                .collect()
        })
        .unwrap_or_default();
    let Some(hidden) = crate::screens::calendar_layers::hidden_after(&current, changes) else {
        return Ok(Vec::new());
    };
    let mut c = Obj::new();
    c.insert("habitsHidden".into(), json!(hidden));
    update_settings(engine, &c).await.map_err(e)?;
    Ok(vec![settings_record_id(engine).await.map_err(e)?])
}

/// Handles [`Event::File`]: routine `id`'s category (the user's own part of it), and its order
/// after the last routine of that category on the page; a routine that isn't there, or a
/// category that isn't, writes nothing.
fn file(
    checkins: &Checkins,
    screens: &Screens,
    host: &mut sync::Host,
    id: String,
    category: Option<String>,
    now: i64,
    fx: &mut Effects<'_>,
) {
    let view = screens.view();
    let id_of = |h: &Obj| h.get("id").and_then(Value::as_str).map(str::to_owned);
    let there = view
        .habits
        .iter()
        .any(|h| id_of(h).as_deref() == Some(id.as_str()));
    let known = category.as_deref().is_none_or(|c| {
        view.habit_categories
            .iter()
            .any(|k| k.get("id").and_then(Value::as_str) == Some(c))
    });
    // Last among the routines filed there (by the order they're shown in).
    let last = view
        .habits
        .iter()
        .filter(|h| id_of(h).as_deref() != Some(id.as_str()))
        .filter(|h| h.get("category").and_then(Value::as_str) == category.as_deref())
        .filter_map(|h| h.get("order").and_then(Value::as_str))
        .max_by(|a, b| ensydo_kernel::js::cmp_utf16(a, b))
        .map(str::to_owned);
    let turn = checkins.turn();
    host.run_task(now, fx, move |engine| async move {
        turn.wait().await;
        let done = match engine {
            None => Err("the engine isn't open".to_owned()),
            Some(_) if !there || !known => Ok(Vec::new()),
            Some(engine) => write_file(&engine, &id, category.as_deref(), last.as_deref()).await,
        };
        let (written, error) = match done {
            Ok(w) => (w, None),
            Err(e) => (Vec::new(), Some(e)),
        };
        let pushes = !written.is_empty();
        let mut out = vec![Effect::Sync(SyncOp::Done {
            call: Call::RoutineSaved {
                id: Some(id),
                created: false,
                written,
            },
            error,
        })];
        if pushes {
            out.push(Effect::Sync(SyncOp::PushSoon));
        }
        out
    });
}

/// Handles [`Event::Describe`]: the description made one line and cut to its length, written
/// through the kernel's `updateHabit` after the writes before it; the same text writes nothing.
/// `typed`: the text, and the one it was typed over.
fn describe(
    checkins: &Checkins,
    screens: &Screens,
    host: &mut sync::Host,
    id: String,
    (description, was): (String, Option<String>),
    now: i64,
    fx: &mut Effects<'_>,
) {
    let view = screens.view();
    let shown = view
        .habits
        .iter()
        .chain(&view.archived_habits)
        .find(|h| h.get("id").and_then(Value::as_str) == Some(id.as_str()));
    // Not cut to the field's length: the apps only stop typing past it (`maxlength`), and a
    // longer one from elsewhere stays as it is.
    let text: String = routine_editor::one_line(&description);
    let call = |id: String, written: Vec<String>| Call::RoutineSaved {
        id: Some(id),
        created: false,
        written,
    };
    if let Some(why) =
        refused(shown, Set::Archived { archived: false }).or_else(|| unknown(screens, shown, fx))
    {
        fx.tell(Effect::Sync(SyncOp::Done {
            call: call(id, Vec::new()),
            error: Some(why.to_owned()),
        }));
        return;
    }
    let turn = checkins.turn();
    host.run_task(now, fx, move |engine| async move {
        turn.wait().await;
        let done = match engine {
            None => Err("the engine isn't open".to_owned()),
            Some(engine) => write_description(&engine, &id, text, was.as_deref()).await,
        };
        match done {
            Ok(written) if written.is_empty() => vec![Effect::Sync(SyncOp::Done {
                call: call(id, written),
                error: None,
            })],
            Ok(written) => vec![
                Effect::Sync(SyncOp::Done {
                    call: call(id, written),
                    error: None,
                }),
                Effect::Sync(SyncOp::PushSoon),
            ],
            Err(error) => vec![Effect::Sync(SyncOp::Done {
                call: call(id, Vec::new()),
                error: Some(error),
            })],
        }
    });
}

/// Writes habit `id`'s description `text`, unless it's what's stored once the writes before it
/// are (a second edit typed before the first one's write isn't compared with the old text).
async fn write_description(
    engine: &Engine,
    id: &str,
    text: String,
    was: Option<&str>,
) -> Result<Vec<String>, String> {
    let id = &here(engine, id).await?;
    let stored = engine.storage.get(id).await.map_err(|e| e.to_string())?;
    let now = stored
        .as_ref()
        .and_then(|r| r.payload.as_ref())
        .and_then(|p| p.get("fields"))
        .and_then(|f| f.get("description"))
        .and_then(Value::as_str)
        .unwrap_or_default();
    if now == text || was.is_some_and(|w| routine_editor::one_line(w) == text) {
        return Ok(Vec::new());
    }
    let mut changes = Obj::new();
    changes.insert("description".into(), json!(text));
    save_habit(engine, id, &changes, was)
        .await
        .map(|()| vec![id.to_owned()])
        .map_err(|e| e.to_string())
}

async fn write_file(
    engine: &Engine,
    id: &str,
    category: Option<&str>,
    last: Option<&str>,
) -> Result<Vec<String>, String> {
    let id = &here(engine, id).await?;
    let order = order_between(last, None).map_err(|e| e.to_string())?;
    let mut changes = Obj::new();
    changes.insert("category".into(), category.map_or(Value::Null, Value::from));
    changes.insert("order".into(), json!(order));
    update_habit(engine, id, &changes)
        .await
        .map_err(|e| e.to_string())?;
    let key = engine.id_key().await.map_err(|e| e.to_string())?;
    let prefs = record_ids::habit_prefs(key.as_slice(), id).map_err(|e| e.to_string())?;
    Ok(vec![prefs])
}

/// The list routine `id` can be left by: it's someone else's routine the user only watches, or
/// it's in a list made for it the user doesn't own (`canLeave`); with its name.
pub(crate) fn leavable(screens: &Screens, id: &str) -> Option<(String, String, bool)> {
    let view = screens.view();
    let h = view
        .habits
        .iter()
        .chain(&view.archived_habits)
        .find(|h| h.get("id").and_then(Value::as_str) == Some(id))?;
    let list = h
        .get("listId")
        .and_then(Value::as_str)
        .filter(|l| !l.is_empty())?;
    let watching = ensydo_kernel::js::truthy(h.get("watching"));
    let marked = view
        .all_lists
        .get(list)
        .is_some_and(|l| ensydo_kernel::js::truthy(l.fields.get("forRoutine")));
    let owned = routine_move::role_in(screens.spaces(), list) == SpaceRole::Owner;
    (watching || (marked && !owned)).then(|| {
        let name = h
            .get("name")
            .and_then(Value::as_str)
            .unwrap_or_default()
            .to_owned();
        (list.to_owned(), name, watching)
    })
}

/// Handles [`Event::Leave`]: the sharing feature's Leave of the routine's list, then a sync soon
/// (the server no longer sends its records: they go). One that can't be left writes nothing.
fn leave(
    screens: &Screens,
    sharing: &sharing::State,
    host: &mut sync::Host,
    id: &str,
    now: i64,
    fx: &mut Effects<'_>,
) {
    let Some((list, name, watched)) = leavable(screens, id) else {
        fx.tell(Effect::Sync(SyncOp::Done {
            call: Call::RoutineLeft {
                id: id.to_owned(),
                name: String::new(),
                watched: false,
                left: false,
            },
            error: None,
        }));
        return;
    };
    let flows = sharing.flows();
    let bridge = host.bridge();
    let id = id.to_owned();
    host.run_task(now, fx, move |engine| async move {
        let outcome = match engine {
            None => sharing::Outcome::Failed(Failure::code("no_engine")),
            Some(engine) => {
                flows
                    .run(engine, &bridge, sharing::Event::Leave { now, list })
                    .await
            }
        };
        let left = matches!(outcome, sharing::Outcome::Left);
        // Why not, as the sharing flow said (`unreachable`, …): the shell words it.
        let error = match outcome {
            sharing::Outcome::Left => None,
            sharing::Outcome::Failed(f) => Some(f.code),
            _ => Some("failed".to_owned()),
        };
        let mut out = vec![Effect::Sync(SyncOp::Done {
            call: Call::RoutineLeft {
                id,
                name,
                watched,
                left,
            },
            error,
        })];
        if left {
            out.push(Effect::Sync(SyncOp::PushSoon));
        }
        out
    });
}

/// Writes [`Event::Category`] as storage has it now; the category it wrote, none when there was
/// nothing to write.
async fn write_category(
    engine: &Engine,
    act: &CategoryAct,
    hidden: &BTreeSet<String>,
    now: i64,
) -> Result<Option<String>, String> {
    let all = live_categories(engine).await?;
    match category_write(&all, hidden, act, now)? {
        None => Ok(None),
        Some(CategoryWrite::Create(values)) => {
            ensydo_kernel::repo::habits::create_habit_category(engine, &values)
                .await
                .map(Some)
                .map_err(|e| e.to_string())
        }
        Some(CategoryWrite::Update(id, changes)) => {
            ensydo_kernel::repo::write::update_fields(engine, "habitCategory", &id, changes)
                .await
                .map(|()| Some(id))
                .map_err(|e| e.to_string())
        }
    }
}

/// Handles [`Event::Save`]: the draft's changes, written after the writes before it; a draft
/// without a name, or of a routine that isn't there or the user only watches, writes nothing.
fn save_routine(
    checkins: &Checkins,
    screens: &Screens,
    host: &mut sync::Host,
    draft: &Draft,
    now: i64,
    fx: &mut Effects<'_>,
) {
    let view = screens.view();
    let shown = draft.id.as_deref().map(|id| {
        view.habits
            .iter()
            .chain(&view.archived_habits)
            .find(|h| h.get("id").and_then(Value::as_str) == Some(id))
    });
    let cx = screens.cx_at(now);
    let at = routine_editor::setting(view, &cx, &|list| screens.list_members(list), draft);
    let changes = routine_editor::changes(draft, &at);
    // A new routine goes into its list (`create_habit`'s), else it's the user's own.
    let list = draft.list.clone().filter(|_| at.in_list);
    let why = match (&changes, shown) {
        (None, _) => Some("a routine needs a name"),
        (_, Some(shown)) => refused(shown, Set::Archived { archived: false })
            .or_else(|| unknown(screens, shown, fx)),
        (Some(_), None) => None,
    };
    let call = |id: Option<String>, written: Vec<String>| Call::RoutineSaved {
        id,
        created: draft.id.is_none(),
        written,
    };
    let Some(mut changes) = changes.filter(|_| why.is_none()) else {
        fx.tell(Effect::Sync(SyncOp::Done {
            call: call(draft.id.clone(), Vec::new()),
            error: Some(why.unwrap_or_default().to_owned()),
        }));
        return;
    };
    if draft.id.is_none() {
        // Last of the user's routines, starting today (`habits.svelte.ts` `save`).
        let last = view
            .habits
            .last()
            .and_then(|h| h.get("order"))
            .and_then(Value::as_str);
        match order_between(last, None) {
            Ok(order) => changes.insert("order".into(), order.into()),
            Err(e) => {
                fx.tell(Effect::Sync(SyncOp::Done {
                    call: call(None, Vec::new()),
                    error: Some(e.to_string()),
                }));
                return;
            }
        };
        changes.insert("startDate".into(), cx.today.clone().into());
    }
    let id = draft.id.clone();
    // The description as the editor opened: what came into it since stays.
    let was = draft.opened.as_deref().map(|o| o.description.clone());
    let created = id.is_none();
    let turn = checkins.turn();
    host.run_task(now, fx, move |engine| async move {
        turn.wait().await;
        let done = match engine {
            Some(engine) => {
                write_save(
                    &engine,
                    id.as_deref(),
                    list.as_deref(),
                    &changes,
                    was.as_deref(),
                )
                .await
            }
            None => Err("the engine isn't open".to_owned()),
        };
        match done {
            Ok((id, written)) => vec![
                Effect::Sync(SyncOp::Done {
                    call: Call::RoutineSaved {
                        id: Some(id),
                        created,
                        written,
                    },
                    error: None,
                }),
                Effect::Sync(SyncOp::PushSoon),
            ],
            Err(error) => vec![Effect::Sync(SyncOp::Done {
                call: Call::RoutineSaved {
                    id,
                    created,
                    written: Vec::new(),
                },
                error: Some(error),
            })],
        }
    });
}

/// What [`Event::Move`] asks.
struct Move {
    id: String,
    list: Option<String>,
    mode: String,
}

/// Handles [`Event::Move`]: queues the move after the writes before it. The list Share made for
/// the routine (`forRoutine`), left empty and the user's, goes to the trash with it, as on the
/// web; a routine that isn't there, that the user only watches, a list the sheet doesn't offer or
/// a mode that isn't one writes nothing. Checked as the screens have it when the event comes, and
/// again from storage when its turn comes (an Undo queued before it may have changed it).
fn move_routine(
    checkins: &Checkins,
    screens: &Screens,
    host: &mut sync::Host,
    m: Move,
    now: i64,
    fx: &mut Effects<'_>,
) {
    let view = screens.view();
    let shown = routine_move::shown(view, &m.id);
    let text = |k: &str| shown.and_then(|h| h.get(k)).and_then(Value::as_str);
    let name = text("name").unwrap_or_default().to_owned();
    let from = text("listId").filter(|l| !l.is_empty()).map(str::to_owned);
    let offered = |l: &str| {
        from.as_deref() == Some(l)
            || routine_move::targets(view, screens.spaces())
                .iter()
                .any(|(id, _)| id == l)
    };
    let why = move_refused(shown, m.list.as_deref().map(|l| (l, offered(l))), &m.mode)
        .or_else(|| unknown(screens, shown, fx));
    let list_name = m
        .list
        .as_deref()
        .map(|l| crate::screens::row::list_name(view, l));
    let (id, list, mode) = (m.id.clone(), m.list.clone(), m.mode.clone());
    let call = move |id: &str, moved: Option<String>, toast: bool, written: Vec<String>| {
        Call::RoutineMoved {
            id: id.to_owned(),
            moved,
            name: name.clone(),
            list: m.list.clone(),
            list_name: list_name.clone(),
            toast,
            written,
        }
    };
    if let Some(why) = why {
        fx.tell(Effect::Sync(SyncOp::Done {
            call: call(&m.id, None, false, Vec::new()),
            error: Some(why.to_owned()),
        }));
        return;
    }
    let turn = checkins.turn();
    host.run_task(now, fx, move |engine| async move {
        turn.wait().await;
        let done = match engine {
            Some(engine) => write_move(&engine, &id, list.as_deref(), &mode, now).await,
            None => Err("the engine isn't open".to_owned()),
        };
        match done {
            Ok(Moved {
                from,
                id: moved,
                toast,
                written,
            }) => vec![
                Effect::Sync(SyncOp::Done {
                    call: call(&from, Some(moved), toast, written),
                    error: None,
                }),
                Effect::Sync(SyncOp::PushSoon),
            ],
            Err(error) => vec![Effect::Sync(SyncOp::Done {
                call: call(&id, None, false, Vec::new()),
                error: Some(error),
            })],
        }
    });
}

/// Why [`Event::Move`] can't move `shown` (the routine as the screens have it) into `list` (and
/// whether the Move sheet offers it, or it's the one the routine is in): one that isn't there, or
/// someone else's the user only watches, can't be moved; a list must be one offered, the mode one
/// of the two.
fn move_refused(
    shown: Option<&Obj>,
    list: Option<(&str, bool)>,
    mode: &str,
) -> Option<&'static str> {
    match (shown, list) {
        (None, _) => Some("no such routine"),
        (Some(h), _) if ensydo_kernel::js::truthy(h.get("watching")) => {
            Some("a routine the user only watches")
        }
        (_, Some((_, false))) => Some("no such list"),
        (_, Some(_)) if !matches!(mode, "together" | "each") => Some("no such mode"),
        _ => None,
    }
}

/// How [`write_move`] went.
struct Moved {
    /// Its id before (not the one asked for, when a move before this one went first).
    from: String,
    /// The routine's id now.
    id: String,
    /// It went to another place (not only its mode changed).
    toast: bool,
    /// The records it wrote or removed.
    written: Vec<String>,
}

/// A stored list's fields, if it's a list.
async fn list_fields(engine: &Engine, id: &str) -> Result<Option<Obj>, String> {
    let r = engine.storage.get(id).await.map_err(|e| e.to_string())?;
    Ok(r.and_then(|r| r.payload)
        .filter(|p| p.get("type").and_then(Value::as_str) == Some("list"))
        .and_then(|p| p.get("fields").and_then(Value::as_object).cloned()))
}

/// Writes [`Event::Move`] as storage has it now: the routine and its list, the stored spaces'
/// roles. A list must be the one it's in or one the Move sheet offers (not the Inbox, an area, one
/// archived, in the trash, made for a routine, or one the user only watches). The list made for
/// it that it leaves empty goes to the trash with it when the user owns it; if that fails, the
/// move still stands. Returns its id now and the records it wrote or removed (the old habit's and
/// the new one's, and the list).
#[expect(
    clippy::cast_precision_loss,
    reason = "ms times are well within f64's integers"
)]
async fn write_move(
    engine: &Engine,
    id: &str,
    list: Option<&str>,
    mode: &str,
    now: i64,
) -> Result<Moved, String> {
    let truthy = |f: &Obj, k: &str| ensydo_kernel::js::truthy(f.get(k));
    let id = &here(engine, id).await?;
    let h = habit_of(engine, id)
        .await
        .map_err(|e| e.to_string())?
        .ok_or_else(|| "no such routine".to_owned())?;
    let from = h
        .get("spaceId")
        .and_then(Value::as_str)
        .filter(|s| *s != engine.personal_space())
        .map(str::to_owned);
    let spaces = engine.spaces().await.map_err(|e| e.to_string())?;
    let toast = list != from.as_deref();
    if let Some(l) = list.filter(|_| toast) {
        let offered = list_fields(engine, l).await?.is_some_and(|f| {
            !["forRoutine", "archivedAt", "deletedAt"]
                .iter()
                .any(|k| truthy(&f, k))
                && f.get("kind").and_then(Value::as_str) != Some("area")
        }) && own_inbox(engine).await?.as_deref() != Some(l)
            && routine_move::role_in(&spaces, l) != SpaceRole::Viewer;
        if !offered {
            return Err("no such list".to_owned());
        }
    }
    let (moved, mut written) = move_writing(engine, id, list, mode, now).await?;
    if let Some(from) = from.filter(|_| toast)
        && emptied(engine, &from, &spaces).await
        && delete_list(engine, &from, now as f64).await.is_ok()
    {
        written.push(from);
    }
    let mut seen = BTreeSet::new();
    written.retain(|w| seen.insert(w.clone()));
    Ok(Moved {
        from: id.clone(),
        id: moved,
        toast,
        written,
    })
}

/// Moves routine `id` into `list` (none: Only me) with `mode` (`moveHabit`); its id now and
/// the records written or removed (the old habit's and the new one's).
#[expect(
    clippy::cast_precision_loss,
    reason = "ms times are well within f64's integers"
)]
async fn move_writing(
    engine: &Engine,
    id: &str,
    list: Option<&str>,
    mode: &str,
    now: i64,
) -> Result<(String, Vec<String>), String> {
    let mut written = vec![id.to_owned()];
    written.extend(
        habit_records_of(engine, &[id.to_owned()], None)
            .await
            .map_err(|e| e.to_string())?,
    );
    let moved = move_habit(engine, id, list, mode, now as f64)
        .await
        .map_err(|e| e.to_string())?;
    written.push(moved.clone());
    written.extend(
        habit_records_of(engine, std::slice::from_ref(&moved), None)
            .await
            .map_err(|e| e.to_string())?,
    );
    Ok((moved, written))
}

/// List `from`, which a routine just left, is the one made for it (`forRoutine`), the user's
/// (as the stored spaces say: one no pull has seen was made here), and no routine is left in it
/// (archived ones too). A read that fails counts as not: the list stays.
async fn emptied(
    engine: &Engine,
    from: &str,
    spaces: &[ensydo_types::protocol::SpaceInfo],
) -> bool {
    let made_for_it = matches!(list_fields(engine, from).await, Ok(Some(f))
        if ensydo_kernel::js::truthy(f.get("forRoutine")));
    if !made_for_it || routine_move::role_in(spaces, from) != SpaceRole::Owner {
        return false;
    }
    engine.storage.by_space(from).await.is_ok_and(|records| {
        !records.iter().any(|r| {
            r.payload.as_ref().is_some_and(|p| {
                p.get("type").and_then(Value::as_str) == Some("habit")
                    && !ensydo_kernel::js::truthy(p.get("fields").and_then(|f| f.get("deletedAt")))
            })
        })
    })
}

/// What [`Event::Share`] asks.
struct Share {
    id: String,
    picks: Vec<Pick>,
    mode: String,
    widen: bool,
    locale: Option<String>,
    local: bool,
}

/// Someone to invite, as the sheet knows them.
struct Person {
    /// Their id, or an [`routine_share::email_id`].
    id: String,
    /// Their address, when known.
    email: Option<String>,
    /// Them as the lists they're in know them (someone the user shares a list with).
    known: Option<Member>,
    /// Their name as the sheet shows them (an address's: the address), for the toast.
    name: String,
    /// Invited to watch only.
    watches: bool,
}

/// Handles [`Event::Share`]: works the plan out as the sheet does, refuses one that can't be
/// carried out (no account, no such routine or mode, one the user only watches, its list's people not known
/// yet, nothing to do, a `widen` not offered), then queues it: the local writes after the writes
/// before it, then the server's part.
fn share_routine(
    checkins: &Checkins,
    screens: &Screens,
    sharing: &sharing::State,
    host: &mut sync::Host,
    sh: Share,
    now: i64,
    fx: &mut Effects<'_>,
) {
    let asked = routine_share::Asked {
        id: &sh.id,
        picks: Some(&sh.picks),
        mode: Some(&sh.mode),
    };
    let worked = screens.routine_share(&asked);
    let view = screens.view();
    let shown = routine_move::shown(view, &sh.id);
    let text = |k: &str| shown.and_then(|h| h.get(k)).and_then(Value::as_str);
    let name = text("name").unwrap_or_default().to_owned();
    let mode_changed = sh.mode != text("mode").unwrap_or("together");
    let why = match &worked {
        // No account (local mode): nothing goes out, so nothing is written either.
        _ if sh.local => Some("no account"),
        _ if !matches!(sh.mode.as_str(), "together" | "each") => Some("no such mode"),
        None => Some("no such routine"),
        Some(w) if w.model.watching => Some("a routine the user only watches"),
        Some(_) if unknown(screens, shown, fx).is_some() => Some(UNKNOWN),
        Some(w) if !w.model.ready => Some("its list's people aren't known yet"),
        Some(w) if sh.widen && w.model.widen.is_none() => {
            Some("adding to all of its list isn't offered")
        }
        // Someone ticked by id the sheet doesn't know (its people aren't asked: not shown).
        Some(w)
            if sh.picks.iter().any(|p| {
                p.id.as_ref().is_some_and(|id| {
                    !id.is_empty() && email_of_id(id).is_none() && !w.users.contains_key(id)
                })
            }) =>
        {
            Some("someone picked isn't known")
        }
        Some(w) if !sh.widen && w.model.plan == SharePlan::None => Some("nothing to share"),
        _ => None,
    };
    let plan = worked
        .as_ref()
        .map_or(SharePlan::None, |w| w.model.plan.clone());
    let (id, widen) = (sh.id.clone(), sh.widen);
    let done = {
        let (id, name, plan) = (id.clone(), name.clone(), plan.clone());
        // `moved`: what it was, and is now.
        move |moved: Option<(String, String)>,
              list: Option<(String, String)>,
              changes: Vec<PeopleChange>,
              invites: Vec<Invitee>,
              written: Vec<String>,
              (toast, asks): (Option<ShareToast>, Vec<ShareAsk>),
              error: Option<String>| {
            let (list, list_name) = list.map_or((None, None), |(l, n)| (Some(l), Some(n)));
            let (from, moved) = moved.unzip();
            Effect::Sync(SyncOp::Done {
                call: Call::RoutineShared {
                    id: from.unwrap_or_else(|| id.clone()),
                    moved,
                    name: name.clone(),
                    plan: Box::new(plan.clone()),
                    widen,
                    list,
                    list_name,
                    changes,
                    invites,
                    end: Box::new(ShareEnd { toast, asks }),
                    written,
                },
                error,
            })
        }
    };
    let Some(w) = worked.filter(|_| why.is_none()) else {
        let error = why.unwrap_or_default().to_owned();
        fx.tell(done(
            None,
            None,
            vec![],
            vec![],
            vec![],
            Default::default(),
            Some(error),
        ));
        return;
    };
    let watchers: Vec<&str> = w
        .model
        .people
        .iter()
        .filter(|p| p.watches)
        .map(|p| p.id.as_str())
        .collect();
    let person = |id: &String| {
        let user = w.users.get(id);
        Person {
            id: id.clone(),
            email: email_of_id(id)
                .map(str::to_owned)
                .or_else(|| user.and_then(|u| u.email.clone())),
            known: user.cloned(),
            name: w
                .model
                .people
                .iter()
                .find(|p| p.id == *id)
                .map(|p| p.name.clone())
                .or_else(|| email_of_id(id).map(str::to_owned))
                .unwrap_or_default(),
            watches: watchers.contains(&id.as_str()),
        }
    };
    let invited: Vec<String> = match (&w.model.widen, &plan) {
        (Some(offer), _) if widen => offer.add.clone(),
        (_, SharePlan::New { people }) => people.clone(),
        (_, SharePlan::Members { add, .. }) => add.clone(),
        _ => Vec::new(),
    };
    let people: Vec<Person> = invited.iter().map(person).collect();
    // Where it goes, by name: a new list is named after it.
    let target = match (&w.model.widen, &plan) {
        (Some(offer), _) if widen => Target::Into(Some(offer.list.clone())),
        (_, SharePlan::Move { list_id }) => Target::Into(list_id.clone()),
        (_, SharePlan::Members { list_id, .. }) if mode_changed => {
            Target::Into(Some(list_id.clone()))
        }
        (_, SharePlan::Members { list_id, .. }) => Target::Stays(list_id.clone()),
        (_, SharePlan::New { .. }) => Target::New,
        (_, SharePlan::None) => Target::Stays(String::new()),
    };
    let list_name = |l: &str| crate::screens::row::list_name(view, l);
    let named = match &target {
        Target::Into(Some(l)) | Target::Stays(l) => list_name(l),
        Target::Into(None) | Target::New => name.clone(),
    };
    // It moves elsewhere (not only its mode where it is): "moved to {list}".
    let moved_toast = match &plan {
        SharePlan::Move { list_id } if !widen && *list_id != w.model.list => {
            Some(ShareToast::Moved {
                name: name.clone(),
                list_name: list_id.as_deref().map(list_name),
            })
        }
        _ => None,
    };
    let (mode, locale) = (sh.mode, sh.locale);
    let turn = checkins.turn();
    let flows = sharing.flows();
    let bridge = host.bridge();
    host.run_task(now, fx, move |engine| async move {
        turn.wait().await;
        let Some(engine) = engine else {
            let error = "the engine isn't open".to_owned();
            return vec![done(
                None,
                None,
                vec![],
                vec![],
                vec![],
                Default::default(),
                Some(error),
            )];
        };
        // The local writes first: they stand whatever the server says.
        let local = match &target {
            Target::Into(list) => write_move(&engine, &id, list.as_deref(), &mode, now)
                .await
                .map(|m| ((m.from, m.id), list.clone(), m.written)),
            Target::Stays(list) => here(&engine, &id)
                .await
                .map(|id| ((id.clone(), id), Some(list.clone()), Vec::new())),
            Target::New => write_new(&engine, &id, &name, &mode, now)
                .await
                .map(|(list, moved, written)| (moved, Some(list), written)),
        };
        drop(turn);
        let (moved, list, written) = match local {
            Ok(l) => l,
            Err(error) => {
                return vec![done(
                    None,
                    None,
                    vec![],
                    vec![],
                    vec![],
                    Default::default(),
                    Some(error),
                )];
            }
        };
        let list = list.filter(|l| !l.is_empty());
        let mut changes = Vec::new();
        let mut error = None;
        if let (
            SharePlan::Members {
                list_id,
                remove,
                roles,
                ..
            },
            false,
        ) = (&plan, widen)
        {
            let steps = remove
                .iter()
                .map(|user| (user.clone(), None))
                .chain(roles.iter().map(|r| (r.id.clone(), Some(r.role))));
            for (user, role) in steps {
                let (list, user_id) = (list_id.clone(), user.clone());
                let event = match role {
                    None => sharing::Event::Remove { now, list, user },
                    Some(role) => sharing::Event::SetRole {
                        now,
                        list,
                        user,
                        role,
                    },
                };
                let outcome = flows.run(Rc::clone(&engine), &bridge, event).await;
                let failed = match &outcome {
                    sharing::Outcome::Failed(f) => Some(f.code.clone()),
                    _ => None,
                };
                changes.push(PeopleChange {
                    person: user_id,
                    role,
                    outcome,
                });
                if failed.is_some() {
                    error = failed;
                    break;
                }
            }
        }
        let mut invites = Vec::new();
        if let Some(to) = list.as_deref().filter(|_| error.is_none()) {
            for p in &people {
                let outcome = invite(&flows, &engine, &bridge, to, p, now, locale.clone()).await;
                let invitee = Invitee {
                    person: p.id.clone(),
                    email: p.email.clone(),
                    watches: p.watches,
                    outcome,
                };
                invites.push((invitee, p.name.clone()));
            }
        }
        let end = share_end(
            &changes,
            &invites,
            list.as_deref().map(|l| (l, named.as_str())),
            moved_toast,
        );
        let invites: Vec<Invitee> = invites.into_iter().map(|(i, _)| i).collect();
        let wrote = !written.is_empty();
        let mut out = vec![done(
            Some(moved),
            list.map(|l| (l, named)),
            changes,
            invites,
            written,
            end,
            error,
        )];
        if wrote {
            out.push(Effect::Sync(SyncOp::PushSoon));
        }
        out
    });
}

/// Handles [`Event::Answer`]: the invitation asked about, sent again through the sharing
/// feature's flows; its end worded as Share's ([`share_end`]): invited, a key that changed again
/// (asked anew), or failed.
fn answer(
    sharing: &sharing::State,
    host: &mut sync::Host,
    ask: ShareAsk,
    locale: Option<String>,
    now: i64,
    fx: &mut Effects<'_>,
) {
    let (list, list_name, email, name, watches) = match &ask {
        ShareAsk::KeyChanged {
            list,
            list_name,
            email,
            name,
            watches,
            ..
        } => (list, list_name, email, name, *watches),
        ShareAsk::NoAccount {
            list,
            list_name,
            email,
            name,
            ..
        } => (list, list_name, email, name, false),
    };
    let (list, list_name, email, name) =
        (list.clone(), list_name.clone(), email.clone(), name.clone());
    let flows = sharing.flows();
    let bridge = host.bridge();
    host.run_task(now, fx, move |engine| async move {
        let outcome = match engine {
            None => sharing::Outcome::Failed(Failure::code("no_engine")),
            Some(engine) => match &ask {
                ShareAsk::KeyChanged { fingerprint, .. } => {
                    let event = sharing::Event::Invite {
                        now,
                        list: list.clone(),
                        email: email.clone(),
                        role: watches.then_some(Role::Viewer),
                        trusted_fingerprint: Some(fingerprint.clone()),
                    };
                    flows.run(engine, &bridge, event).await
                }
                ShareAsk::NoAccount { .. } => {
                    invite_by_email(&flows, &engine, &bridge, &list, &email, now, locale).await
                }
            },
        };
        let invitee = Invitee {
            person: email_id(&email),
            email: Some(email.clone()),
            watches,
            outcome,
        };
        let (toast, asks) = share_end(
            &[],
            &[(invitee.clone(), name)],
            Some((list.as_str(), list_name.as_str())),
            None,
        );
        vec![Effect::Sync(SyncOp::Done {
            call: Call::RoutineAnswered {
                list,
                invite: invitee,
                end: Box::new(ShareEnd { toast, asks }),
            },
            error: None,
        })]
    });
}

/// Invites `address` to `list` by email: the sharing flow notes it first (as the list's Share
/// does for an address with no account), so the list's keys reach them once their account is ready.
async fn invite_by_email(
    flows: &sharing::Flows,
    engine: &Rc<Engine>,
    bridge: &Rc<sync::host::Bridge>,
    list: &str,
    address: &str,
    now: i64,
    locale: Option<String>,
) -> sharing::Outcome {
    let event = sharing::Event::InviteByEmail {
        now,
        list: list.to_owned(),
        email: address.to_owned(),
        locale,
    };
    flows.run(Rc::clone(engine), bridge, event).await
}

/// Where [`Event::Share`] puts the routine.
enum Target {
    /// Into this list (none: Only me), or only its mode changes where it is.
    Into(Option<String>),
    /// It stays in this list as it is ("" for nowhere: nothing to do).
    Stays(String),
    /// Into a new list of its own.
    New,
}

/// `#invite` for one person: an address is invited as the account the server finds for it,
/// else by email (noted first, as the list's Share does, so the list's keys reach them once
/// their account is ready); someone the user shares a list with by the keys the server has for
/// their address when that account is theirs, else by the keys their lists know. Through the sharing feature's flows: their key is checked, a changed
/// one ends in `keyChanged`.
async fn invite(
    flows: &sharing::Flows,
    engine: &Rc<Engine>,
    bridge: &Rc<sync::host::Bridge>,
    list: &str,
    p: &Person,
    now: i64,
    locale: Option<String>,
) -> sharing::Outcome {
    let role = p.watches.then_some(Role::Viewer);
    let by_email = |email: &str| sharing::Event::Invite {
        now,
        list: list.to_owned(),
        email: email.to_owned(),
        role,
        trusted_fingerprint: None,
    };
    if let Some(address) = email_of_id(&p.id) {
        let outcome = flows
            .run(Rc::clone(engine), bridge, by_email(address))
            .await;
        if !matches!(outcome, sharing::Outcome::NoAccount { .. }) {
            return outcome;
        }
        return invite_by_email(flows, engine, bridge, list, address, now, locale).await;
    }
    match &p.known {
        Some(known) => {
            flows
                .invite_member(Rc::clone(engine), bridge, list, known.clone(), role)
                .await
        }
        None => sharing::Outcome::Failed(Failure::code("no_key")),
    }
}

/// Writes [`Event::Share`]'s new list of its own (`createList` named after it, last, marked
/// `forRoutine`) and moves the routine into it; the list, the routine's id now and the records
/// written.
async fn write_new(
    engine: &Engine,
    id: &str,
    name: &str,
    mode: &str,
    now: i64,
) -> Result<(String, (String, String), Vec<String>), String> {
    let id = &here(engine, id).await?;
    let last = crate::features::lists::last_order(engine).await?;
    let order = order_between(last.as_deref(), None).map_err(|e| e.to_string())?;
    let mut values = Obj::new();
    values.insert("name".into(), json!(name));
    values.insert("order".into(), json!(order));
    values.insert("forRoutine".into(), json!(true));
    let list = create_list(engine, &values, None)
        .await
        .map_err(|e| e.to_string())?;
    let (moved, mut written) = move_writing(engine, id, Some(&list), mode, now).await?;
    written.push(list.clone());
    Ok((list, (id.clone(), moved), written))
}

/// `updateHabit`, a description in `changes` over `was` when it's known.
async fn save_habit(
    engine: &Engine,
    id: &str,
    changes: &Obj,
    was: Option<&str>,
) -> ensydo_kernel::repo::Result<()> {
    match was {
        Some(was) => update_habit_typed(engine, id, changes, was).await,
        None => update_habit(engine, id, changes).await,
    }
}

/// Writes [`Event::Save`]: creates the routine (in `list`, else the user's own) or changes
/// routine `id`; returns its id and the records it wrote (the habit and the user's habitPrefs).
async fn write_save(
    engine: &Engine,
    id: Option<&str>,
    list: Option<&str>,
    changes: &Obj,
    was: Option<&str>,
) -> Result<(String, Vec<String>), String> {
    let id = match id {
        Some(id) => {
            let id = here(engine, id).await?;
            save_habit(engine, &id, changes, was)
                .await
                .map_err(|e| e.to_string())?;
            id
        }
        None => create_habit(engine, changes, list)
            .await
            .map_err(|e| e.to_string())?,
    };
    let key = engine.id_key().await.map_err(|e| e.to_string())?;
    let prefs = record_ids::habit_prefs(key.as_slice(), &id).map_err(|e| e.to_string())?;
    Ok((id.clone(), vec![id, prefs]))
}

/// The error of a write on a routine refused while whose list it's in isn't known: a code the
/// shells match (as sharing's `still_in_lists`), so they say it can't be saved right now, to try
/// again in a moment; nothing was written, and a later write goes through once the spaces read.
const UNKNOWN: &str = "not_known";

/// [`UNKNOWN`] for routine `shown` while it may be one the user only watches
/// ([`Screens::watch_unknown`]); the spaces are read again then, so a read that works lets the
/// next write through.
fn unknown(screens: &Screens, shown: Option<&Obj>, fx: &mut Effects<'_>) -> Option<&'static str> {
    let why = shown.filter(|h| screens.watch_unknown(h)).map(|_| UNKNOWN);
    if why.is_some() {
        screens.retry_spaces(fx);
    }
    why
}

/// Why [`Event::Set`] can't change `shown` (the routine as the screens have it): someone else's
/// routine the user only watches is theirs to change, and one that isn't there can't be (a
/// deleted one's Undo aside: it's gone from the screens, still in storage).
fn refused(shown: Option<&Obj>, set: Set) -> Option<&'static str> {
    match shown {
        Some(h) if ensydo_kernel::js::truthy(h.get("watching")) => {
            Some("a routine the user only watches")
        }
        None if set != (Set::Deleted { deleted: false }) => Some("no such routine"),
        _ => None,
    }
}

/// Writes [`Event::Set`]; returns the record it wrote.
#[expect(
    clippy::cast_precision_loss,
    reason = "ms times are well within f64's integers"
)]
async fn write_set(engine: &Engine, id: &str, now: i64, set: Set) -> Result<Vec<String>, String> {
    let id = &here(engine, id).await?;
    let at = |on: bool| -> Result<Value, String> {
        Ok(if on {
            json!(iso_string(now as f64).map_err(|e| e.to_string())?)
        } else {
            Value::Null
        })
    };
    let (field, value) = match set {
        Set::Archived { archived } => ("archivedAt", at(archived)?),
        Set::Deleted { deleted } => ("deletedAt", at(deleted)?),
    };
    let mut changes = Obj::new();
    changes.insert(field.to_owned(), value);
    update_habit(engine, id, &changes)
        .await
        .map_err(|e| e.to_string())?;
    Ok(vec![match set {
        // The user's own habitPrefs.
        Set::Archived { .. } => {
            let key = engine.id_key().await.map_err(|e| e.to_string())?;
            record_ids::habit_prefs(key.as_slice(), id).map_err(|e| e.to_string())?
        }
        Set::Deleted { .. } => id.to_owned(),
    }])
}

#[cfg(test)]
mod tests {
    use serde_json::json;

    use std::collections::BTreeSet;

    use super::{CategoryAct, CategoryWrite, Obj, Set, category_write, move_refused, refused};

    /// An address with no account is asked about worded as the server invites (the list's
    /// Share words it so: `ShareInviteNew.svelte`).
    #[cfg(feature = "screens")]
    #[test]
    fn an_address_without_an_account_is_asked_about_with_how_the_server_invites() {
        use super::{Invitee, ShareAsk, share_end};
        use crate::features::sharing::{InviteMode, Outcome};
        let invitee = Invitee {
            person: "email:new@example.com".into(),
            email: Some("new@example.com".into()),
            watches: false,
            outcome: Outcome::NoAccount {
                email: "new@example.com".into(),
                discovery: false,
                invites: InviteMode::Admin,
            },
        };
        let (_, asks) = share_end(&[], &[(invitee, "New".into())], Some(("l", "Family")), None);
        assert_eq!(
            asks,
            [ShareAsk::NoAccount {
                list: "l".into(),
                list_name: "Family".into(),
                email: "new@example.com".into(),
                name: "New".into(),
                discovery: false,
                invites: InviteMode::Admin,
            }]
        );
    }

    #[test]
    fn a_watched_or_missing_routine_is_refused_a_deleted_ones_undo_isnt() {
        let watched: Obj = json!({ "id": "h", "watching": true })
            .as_object()
            .cloned()
            .unwrap_or_default();
        let mine: Obj = json!({ "id": "h" })
            .as_object()
            .cloned()
            .unwrap_or_default();
        let archive = Set::Archived { archived: true };
        assert!(refused(Some(&watched), archive).is_some());
        assert!(refused(Some(&watched), Set::Deleted { deleted: false }).is_some());
        assert_eq!(refused(Some(&mine), archive), None);
        assert!(refused(None, archive).is_some());
        assert!(refused(None, Set::Deleted { deleted: true }).is_some());
        assert_eq!(refused(None, Set::Deleted { deleted: false }), None);
    }

    #[test]
    fn a_watched_or_missing_routine_isnt_moved_nor_into_a_list_not_offered() {
        let obj = |v: serde_json::Value| v.as_object().cloned().unwrap_or_default();
        let watched = obj(json!({ "id": "h", "listId": "l", "watching": true }));
        let mine = obj(json!({ "id": "h" }));
        let into = Some(("l", true));
        assert_eq!(
            move_refused(Some(&watched), into, "together"),
            Some("a routine the user only watches")
        );
        assert_eq!(
            move_refused(Some(&watched), None, "together"),
            Some("a routine the user only watches")
        );
        assert_eq!(move_refused(None, into, "each"), Some("no such routine"));
        assert_eq!(
            move_refused(Some(&mine), Some(("inbox", false)), "each"),
            Some("no such list")
        );
        assert_eq!(
            move_refused(Some(&mine), into, "both"),
            Some("no such mode")
        );
        assert_eq!(move_refused(Some(&mine), into, "each"), None);
        // Only me takes no mode.
        assert_eq!(move_refused(Some(&mine), None, ""), None);
    }

    fn cats() -> Vec<Obj> {
        ["a", "b", "c"]
            .iter()
            .zip(["a0", "a1", "a2"])
            .map(|(id, order)| {
                json!({ "id": id, "name": id, "order": order })
                    .as_object()
                    .cloned()
                    .unwrap_or_default()
            })
            .collect()
    }

    fn order_of(w: Result<Option<CategoryWrite>, String>) -> String {
        match w {
            Ok(Some(CategoryWrite::Update(_, c) | CategoryWrite::Create(c))) => {
                c["order"].as_str().map(str::to_owned).unwrap_or_default()
            }
            Ok(None) => "nothing".to_owned(),
            Err(e) => e,
        }
    }

    #[test]
    fn a_category_moves_past_its_shown_neighbour_and_a_new_one_goes_last() {
        let cats = cats();
        let none = BTreeSet::new();
        let mv = |id: &str, up: bool, hidden: &BTreeSet<String>| {
            order_of(category_write(
                &cats,
                hidden,
                &CategoryAct::Move { id: id.into(), up },
                0,
            ))
        };
        // c up: between a and b; a down: between b and c; b up: before a; b down: after c.
        let c_up = mv("c", true, &none);
        assert!("a0" < c_up.as_str() && c_up.as_str() < "a1", "{c_up}");
        let a_down = mv("a", false, &none);
        assert!("a1" < a_down.as_str() && a_down.as_str() < "a2", "{a_down}");
        assert!(mv("b", true, &none).as_str() < "a0");
        assert!(mv("b", false, &none).as_str() > "a2");
        // b hidden: c up goes past a (the one shown above it), a down past c.
        let hidden = BTreeSet::from(["b".to_owned()]);
        assert!(mv("c", true, &hidden).as_str() < "a0");
        assert!(mv("a", false, &hidden).as_str() > "a2");
        assert!(mv("b", true, &hidden).contains("no such"));
        let add = |cats: &[Obj]| {
            order_of(category_write(
                cats,
                &hidden,
                &CategoryAct::Add { name: "New".into() },
                0,
            ))
        };
        // After the last of all, hidden or not.
        assert!(add(cats.get(..2).unwrap_or_default()).as_str() > "a1");
        assert!(add(&cats).as_str() > "a2");
        assert!(!add(&[]).is_empty());
    }

    #[test]
    fn the_first_up_the_last_down_and_a_missing_category_write_nothing() {
        let cats = cats();
        let none = BTreeSet::new();
        let w = |a: CategoryAct| category_write(&cats, &none, &a, 0);
        let err = |a: CategoryAct| w(a).is_err();
        assert!(err(CategoryAct::Move {
            id: "a".into(),
            up: true
        }));
        assert!(err(CategoryAct::Move {
            id: "c".into(),
            up: false
        }));
        assert!(err(CategoryAct::Move {
            id: "x".into(),
            up: false
        }));
        assert!(err(CategoryAct::Rename {
            id: "x".into(),
            name: "N".into()
        }));
        assert!(err(CategoryAct::Deleted {
            id: "x".into(),
            deleted: true
        }));
        // A deleted one's Undo: gone from storage's live ones, still there to bring back.
        assert_eq!(
            w(CategoryAct::Deleted {
                id: "x".into(),
                deleted: false
            }),
            Ok(Some(CategoryWrite::Update(
                "x".into(),
                json!({ "deletedAt": null })
                    .as_object()
                    .cloned()
                    .unwrap_or_default()
            )))
        );
        // A name is trimmed; emptied or unchanged it writes nothing.
        assert_eq!(
            w(CategoryAct::Rename {
                id: "b".into(),
                name: "  ".into()
            }),
            Ok(None)
        );
        assert_eq!(
            w(CategoryAct::Rename {
                id: "b".into(),
                name: " b ".into()
            }),
            Ok(None)
        );
        assert_eq!(
            w(CategoryAct::Rename {
                id: "b".into(),
                name: " Home ".into()
            }),
            Ok(Some(CategoryWrite::Update(
                "b".into(),
                json!({ "name": "Home" })
                    .as_object()
                    .cloned()
                    .unwrap_or_default()
            )))
        );
    }
}
