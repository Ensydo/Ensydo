//! A routine's Share… "With people" (`ScreenKey::RoutineShare`): the "With people" way of
//! `HabitMoveDialog.svelte` over `routine-share.ts`, ported here (`emailId`, `planShare`,
//! `sharePeople`, `ownList`, with the TS tests in `tests/routine_share.rs`).
//!
//! A routine sits in one place, "Only me" or one list, and is encrypted with that list's key:
//! whoever is in the list sees it. So the people picked are matched to a place ([`plan_share`]):
//! the same people as its list: it stays; nobody: back to "Only me"; its own list (made for it,
//! the user's, holding only it): that list's people change; anyone else: it moves into a new list
//! of its own with them, named after it, or (`widen`) they're added to all of the list it's in.
//! Each person picked does it too or only watches (6p0xZrPZ: a viewer of the list).
//!
//! The sheet's picks are the key's: the shell sends who's ticked (by id, or a new address) and
//! who only watches; with none it opens as the web's does, the people of its list ticked. Facts
//! only: the shell words them. The share itself is
//! [`crate::features::routine::Event::Share`], which works the plan out again the same way.
//!
//! Who's in each list comes from the server (the core asks for the people of every list the
//! user shares, and of the routine's own list for who's invited to it, while the sheet is shown),
//! roles from the spaces stored at the last pull, as for the Move sheet.

use std::collections::{BTreeMap, BTreeSet};

use ensydo_kernel::js::truthy;
use ensydo_kernel::view::ViewData;
use ensydo_types::protocol::{SpaceInfo, SpaceRole};
use serde::{Deserialize, Serialize};
use serde_json::Value;

use super::Cx;
use super::members::{Avatar, People, person_named};
use super::routine_move::{list_of, role_in, shared_in, shown};
use super::row::list_name;
use crate::features::sharing::{Member, Role};

/// `emailId`: someone new by an address with no account found here, ticked like a person as
/// this id and invited by email once there's a list.
#[must_use]
pub fn email_id(email: &str) -> String {
    format!("email:{}", email.to_lowercase())
}

/// `emailOfId`: the address of an [`email_id`], else `None`.
#[must_use]
pub fn email_of_id(id: &str) -> Option<&str> {
    id.strip_prefix("email:")
}

/// Someone who stays in the routine's own list and now does it too or only watches.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RoleChange {
    /// Their id.
    pub id: String,
    /// `editor` (does it too) or `viewer` (only watches).
    pub role: Role,
}

/// `SharePlan`: what Share does when pressed.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(
    tag = "kind",
    rename_all = "camelCase",
    rename_all_fields = "camelCase"
)]
pub enum SharePlan {
    /// Nothing to do.
    None,
    /// Into this list (none: Only me); possibly only its mode changes.
    Move {
        /// The list; none: Only me.
        list_id: Option<String>,
    },
    /// Its own list's people change: invite `add`, take out `remove`; `roles`: those who stay
    /// and now do it too or only watch.
    Members {
        /// The list.
        list_id: String,
        /// Who's invited.
        add: Vec<String>,
        /// Who's taken out.
        remove: Vec<String>,
        /// Who stays with another role.
        #[serde(default, skip_serializing_if = "Vec::is_empty")]
        roles: Vec<RoleChange>,
    },
    /// Into a new list of its own, shared with `people`.
    New {
        /// Who's invited to it.
        people: Vec<String>,
    },
}

/// Who's in a list, or who only watches there, by id.
pub type PeopleOf<'a> = &'a dyn Fn(&str) -> Vec<String>;

/// `ShareInput`: what [`plan_share`] matches.
pub struct ShareInput<'a> {
    /// The list it's in now (none: Only me).
    pub current: Option<&'a str>,
    /// The list it's in now holds only it, and the user owns that list ([`own_list`]).
    pub own_list: bool,
    /// The place the picks are matched to (none: Only me).
    pub base: Option<&'a str>,
    /// The people (other than the user, no agents) in each list, by id.
    pub people_of: PeopleOf<'a>,
    /// Who's ticked.
    pub picked: &'a [String],
    /// Its mode changed (only matters when it stays where it is).
    pub mode_changed: bool,
    /// (6p0xZrPZ) Of those ticked, who only watches.
    pub watchers: &'a [String],
    /// (6p0xZrPZ) Who only watches in each list now, by id.
    pub watchers_of: Option<PeopleOf<'a>>,
}

/// Instead of [`SharePlan::New`]: add `add` to all of `list_id`.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Widen {
    /// The list.
    pub list_id: String,
    /// Who's added to it.
    pub add: Vec<String>,
}

/// `ShareResult`.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ShareResult {
    /// What Share does.
    pub plan: SharePlan,
    /// Ticked, not in the base list.
    pub added: Vec<String>,
    /// In the base list, not ticked.
    pub removed: Vec<String>,
    /// Instead of `new`: everyone added to all of the base list (`can_invite` decides whether
    /// it's offered).
    pub widen: Option<Widen>,
}

fn minus(a: &[String], b: &[String]) -> Vec<String> {
    a.iter().filter(|x| !b.contains(x)).cloned().collect()
}

/// `planShare`: what Share does with these picks (see the module's doc).
#[must_use]
pub fn plan_share(s: &ShareInput<'_>, can_invite: &dyn Fn(&str) -> bool) -> ShareResult {
    let base_people = s.base.map(|b| (s.people_of)(b)).unwrap_or_default();
    let added = minus(s.picked, &base_people);
    let removed = minus(&base_people, s.picked);
    let watched_before = match (s.base, s.watchers_of) {
        (Some(b), Some(of)) => of(b),
        _ => Vec::new(),
    };
    // Ticked, in the base list, with another role there than picked.
    let switched: Vec<&String> = s
        .picked
        .iter()
        .filter(|id| {
            base_people.contains(id) && s.watchers.contains(id) != watched_before.contains(id)
        })
        .collect();
    let result = |plan: SharePlan, widen: Option<Widen>| ShareResult {
        plan,
        added: added.clone(),
        removed: removed.clone(),
        widen,
    };
    if added.is_empty() && removed.is_empty() && switched.is_empty() {
        let stays = s.base == s.current;
        if stays && (s.current.is_none() || !s.mode_changed) {
            return result(SharePlan::None, None);
        }
        return result(
            SharePlan::Move {
                list_id: s.base.map(str::to_owned),
            },
            None,
        );
    }
    // Nobody left: back to the user alone.
    if s.picked.is_empty() {
        return result(SharePlan::Move { list_id: None }, None);
    }
    if let Some(base) = s.base.filter(|b| Some(*b) == s.current && s.own_list) {
        let roles = switched
            .iter()
            .map(|id| RoleChange {
                id: (*id).clone(),
                role: if s.watchers.contains(id) {
                    Role::Viewer
                } else {
                    Role::Editor
                },
            })
            .collect();
        return result(
            SharePlan::Members {
                list_id: base.to_owned(),
                add: added.clone(),
                remove: removed.clone(),
                roles,
            },
            None,
        );
    }
    let widen = s
        .base
        .filter(|b| {
            removed.is_empty()
                && switched.is_empty()
                && !added.iter().any(|id| s.watchers.contains(id))
                && can_invite(b)
        })
        .map(|b| Widen {
            list_id: b.to_owned(),
            add: added.clone(),
        });
    result(
        SharePlan::New {
            people: s.picked.to_vec(),
        },
        widen,
    )
}

/// `sharePeople`: the people to offer: those in the base list first (as they are there), then
/// everyone else the user shares a list with, in the order of the lists; each once.
#[must_use]
pub fn share_people(
    base: Option<&str>,
    lists: &[String],
    people_of: &dyn Fn(&str) -> Vec<String>,
) -> Vec<String> {
    let mut seen = BTreeSet::new();
    let mut out = Vec::new();
    for id in base.into_iter().chain(lists.iter().map(String::as_str)) {
        for p in people_of(id) {
            if seen.insert(p.clone()) {
                out.push(p);
            }
        }
    }
    out
}

/// `OwnListCheck`: what [`own_list`] reads of a list.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct OwnListCheck {
    /// The list is marked `forRoutine`.
    pub for_routine: bool,
    /// This user owns the list.
    pub owner: bool,
    /// Other routines (archived too) in it, lists inside it.
    pub others: usize,
}

/// `ownList`: the list a routine is in is its own: made for it, the user's, and holding no
/// other routine. Only then do the people ticked change the list's people.
#[must_use]
pub fn own_list(c: OwnListCheck) -> bool {
    c.owner && c.for_routine && c.others == 0
}

/// One tick of the sheet: someone offered (by `id`) or a new address (`email`), and whether
/// they only watch.
#[derive(Debug, Clone, Default, PartialEq, Eq, PartialOrd, Ord, Hash, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Pick {
    /// A person offered ([`SharePerson::id`]).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub id: Option<String>,
    /// An address typed into Someone new…: someone offered with that address, else invited by
    /// it (an account the server finds for it is invited as a person, else by email).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub email: Option<String>,
    /// Only watches (a viewer of the list); not for an address invited by email.
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    pub watches: bool,
}

/// A person the sheet offers.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SharePerson {
    /// Their id, or `email:<address>` for an address to invite by email.
    pub id: String,
    /// Their name ("" for none: the shell's "Untitled"); an address's: the address.
    pub name: String,
    /// Their address under the name, when it isn't the name.
    pub email: Option<String>,
    /// Their circle.
    pub avatar: Avatar,
    /// Ticked.
    pub ticked: bool,
    /// Ticked and only watches.
    pub watches: bool,
    /// In the routine's list now (marked with its name, [`RoutineShare::via`]).
    pub in_list: bool,
    /// An address to invite by email: it has no watch choice.
    pub by_email: bool,
    /// What ticking them (or changing whether they watch) puts in the picks: their id, or an
    /// address's `email`. The shell adds or takes out exactly this.
    pub pick: Pick,
}

/// The way the Share sheet opens on (`way` in the dialog): "In a list" for a routine in one of
/// the user's lists (not one made for it), else "With people".
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum Way {
    /// With people: who it's shared with.
    People,
    /// In a list: the routine's Move ([`crate::screens::ScreenKey::RoutineMove`]).
    List,
}

/// What the main button says (`action` in the dialog, the "With people" way).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(
    tag = "action",
    rename_all = "camelCase",
    rename_all_fields = "camelCase"
)]
pub enum Action {
    /// "Save": only who's in its own list changes with nobody new, or only its mode.
    Save,
    /// "Share with {name}" (one ticked) or "Share with {count} people".
    ShareWith {
        /// How many are ticked.
        count: u32,
        /// The one ticked's name, when there's one ([`SharePerson::name`]).
        name: Option<String>,
    },
    /// "Move to {list}", or with none "Only me".
    MoveTo {
        /// The list; none: Only me.
        list: Option<String>,
        /// Its name ("" when untitled).
        list_name: Option<String>,
    },
    /// "Share" (nothing to do yet).
    Share,
}

/// The alternative to a new list: add them to all of the list it's in.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct WidenOffer {
    /// The list.
    pub list: String,
    /// Its name ("" when untitled).
    pub list_name: String,
    /// Who's added to it.
    pub add: Vec<String>,
    /// Their names, in the same order ("" for none: the shell's "Untitled"; an address's: the
    /// address).
    pub names: Vec<String>,
}

/// A sentence of the note under the sheet (`HabitMoveDialog.svelte`'s `note()` and its watch
/// note): which message, with its words. Names are as the sheet shows them ("" for none: the
/// shell's "Untitled"; an address's: the address), joined by the shell; `name` is the routine's
/// and `list` a list's ("" when untitled). A `lead` sentence is said first and stronger.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(
    tag = "part",
    rename_all = "camelCase",
    rename_all_fields = "camelCase"
)]
pub enum NotePart {
    /// `routine_share_loses` (lead): "{names} won't see “{name}” any more."
    Loses {
        /// Who loses it.
        names: Vec<String>,
        /// The routine's name.
        name: String,
    },
    /// `routine_share_leaves`: "It moves out of {list} into its own list with {names}. …"
    Leaves {
        /// The list it leaves.
        list: String,
        /// Who it goes with.
        names: Vec<String>,
    },
    /// `routine_share_role_moves`: who does it and who watches counts for all of {list}, so it
    /// moves into its own list with {names}.
    RoleMoves {
        /// The routine's name.
        name: String,
        /// Who it goes with.
        names: Vec<String>,
        /// The list it leaves.
        list: String,
    },
    /// `routine_share_not_in_one` (lead): "{name} isn't in {list}."
    NotInOne {
        /// The person's name.
        name: String,
        /// The list it's in.
        list: String,
    },
    /// `routine_share_not_in_many` (lead): "{names} aren't in {list}."
    NotInMany {
        /// Their names.
        names: Vec<String>,
        /// The list it's in.
        list: String,
    },
    /// `routine_share_own_list`: "So “{name}” moves out of it into its own list, with {names}. …"
    OwnList {
        /// The routine's name.
        name: String,
        /// Who it goes with.
        names: Vec<String>,
        /// The list it leaves.
        list: String,
    },
    /// `habit_move_sees` (lead): "{names} will see it and its history."
    Sees {
        /// Who will see it.
        names: Vec<String>,
    },
    /// `habit_move_sees_nobody` (lead): nobody else is in the list yet.
    SeesNobody,
    /// `routine_share_does_now` (lead): "{names} will do it too, with a check."
    DoesNow {
        /// Who does it now.
        names: Vec<String>,
    },
    /// `habit_move_yours`: "Your check-ins so far come along as yours."
    Yours,
    /// `routine_share_stays`: "It stays in {category} for you; …"
    Stays {
        /// The user's category of it.
        category: String,
    },
    /// `habit_move_prefs`: reminders and its place stay the user's.
    Prefs,
    /// `habit_move_out`: "Only you will see it. …"
    Out,
    /// `routine_share_watch`: "{names} will see “{name}” and its check-ins in their app. …"
    Watch {
        /// Who only watches.
        names: Vec<String>,
        /// The routine's name.
        name: String,
    },
}

/// The Share sheet's "With people".
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RoutineShare {
    /// The routine's id.
    pub id: String,
    /// Its name ("" when untitled).
    pub name: String,
    /// The list it's in now; none: Only me.
    pub list: Option<String>,
    /// That list's name when it's one of the user's lists (not one made for it): its people are
    /// marked with it.
    pub via: Option<String>,
    /// Everyone the user shares a list with, the routine's list's people first, then the
    /// addresses added.
    pub people: Vec<SharePerson>,
    /// The picks as the sheet has them ([`SharePerson::pick`] of each one ticked, in the order
    /// of `people`): what the shell's changes start from, and what Share sends.
    pub picks: Vec<Pick>,
    /// The addresses ticked to be invited by email ("An invitation goes to … when you share").
    pub by_email: Vec<String>,
    /// The way the sheet opens on.
    pub opens: Way,
    /// Who's in the routine's list is known (asked of the server): Share waits for it.
    pub ready: bool,
    /// Whose check-ins count: `together` or `each` (as picked, else as it is).
    pub mode: String,
    /// It ends up in a list: the mode choice applies.
    pub in_list: bool,
    /// Shared now (its list has other people).
    pub shared: bool,
    /// Its list is its own: the people ticked change that list's people.
    pub own_list: bool,
    /// What Share does.
    pub plan: SharePlan,
    /// Ticked, not in its list.
    pub added: Vec<String>,
    /// In its list, not ticked.
    pub removed: Vec<String>,
    /// "Add … to all of {list}" instead of a list of its own, when offered.
    pub widen: Option<WidenOffer>,
    /// What Share does, said under the people (`note()`): who will see it, who loses it, roles
    /// that move it, leaving a list; none: nothing to say.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub note: Vec<NotePart>,
    /// What those who only watch will see, said apart (the web's watch note); none: nobody
    /// ticked only watches, or nobody is invited.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub watch_note: Vec<NotePart>,
    /// What the button says.
    pub action: Action,
    /// Share can be pressed: ready, something to do, and not someone else's routine the user
    /// only watches.
    pub can_share: bool,
    /// Someone else's routine the user only watches: it can't be shared.
    pub watching: bool,
}

/// What [`work_out`] gives: the sheet and who each person is (to invite them by their keys).
pub(crate) struct Worked {
    /// The sheet.
    pub model: RoutineShare,
    /// The people offered whose account is known, by id.
    pub users: BTreeMap<String, Member>,
}

/// The lists whose people the sheet of routine `id` needs: its own (who's invited to it) and
/// every list of the user's shared as the stored spaces say (who's in it).
pub(crate) fn wanted(view: &ViewData, id: &str, spaces: &[SpaceInfo]) -> Vec<String> {
    let own = shown(view, id).and_then(list_of).map(str::to_owned);
    own.into_iter()
        .chain(
            people_lists(view)
                .into_iter()
                .filter(|l| shared_in(spaces, l)),
        )
        .collect()
}

/// Where people come from: every list the user is in (not the Inbox, not archived), those made
/// for a routine too, in the view's order.
fn people_lists(view: &ViewData) -> Vec<String> {
    view.lists
        .iter()
        .filter(|l| {
            view.inbox.as_ref() != Some(*l)
                && view.all_lists.get(*l).is_none_or(|o| {
                    !truthy(o.fields.get("inbox")) && !truthy(o.fields.get("archivedAt"))
                })
        })
        .cloned()
        .collect()
}

/// A list's fields, if the view has it.
fn fields_of<'a>(view: &'a ViewData, list: &str) -> Option<&'a ensydo_kernel::tasks::Obj> {
    view.all_lists.get(list).map(|o| &o.fields)
}

/// What the sheet is asked for: the routine, the picks (none: as it opens) and the mode (none:
/// as it is).
pub(crate) struct Asked<'b> {
    /// The routine's id.
    pub id: &'b str,
    /// Who's ticked.
    pub picks: Option<&'b [Pick]>,
    /// The mode picked.
    pub mode: Option<&'b str>,
}

/// What the screens know of the lists' people: a list's once the server gave them, and whether
/// asking for them failed (offline).
pub(crate) struct Known<'a, 'f> {
    /// The stored spaces.
    pub spaces: &'f [SpaceInfo],
    /// A list's people.
    pub people: &'f dyn Fn(&str) -> Option<&'a People>,
    /// Asking for a list's people failed.
    pub failed: &'f dyn Fn(&str) -> bool,
}

/// The sheet asked for; `None` when there's no such routine.
pub(crate) fn work_out<'a>(
    view: &ViewData,
    cx: &Cx,
    asked: &Asked<'_>,
    known: &Known<'a, '_>,
) -> Option<Worked> {
    let Asked { id, picks, mode } = *asked;
    let (spaces, people, failed) = (known.spaces, known.people, known.failed);
    let h = shown(view, id)?;
    let me = cx.me.as_deref();
    let current = list_of(h);
    let person = |m: &&Member| m.agent_of.is_none() && Some(m.id.as_str()) != me;
    // `usersOf`: joined, then (its own list) invited.
    let users_of = |list: &str| -> Vec<&'a Member> {
        let Some(p) = people(list) else {
            return Vec::new();
        };
        let mut out: Vec<&Member> = p.members.iter().filter(person).collect();
        if Some(list) == current {
            for m in p.invited.iter().filter(person) {
                if !out.iter().any(|o| o.id == m.id) {
                    out.push(m);
                }
            }
        }
        out
    };
    let people_of =
        |list: &str| -> Vec<String> { users_of(list).into_iter().map(|m| m.id.clone()).collect() };
    let watchers_of = |list: &str| -> Vec<String> {
        users_of(list)
            .into_iter()
            .filter(|m| m.role == Some(SpaceRole::Viewer))
            .map(|m| m.id.clone())
            .collect()
    };
    let lists = people_lists(view);
    // `memberOf`: who each id is, for their name and keys.
    let mut users: BTreeMap<String, Member> = BTreeMap::new();
    for m in current
        .into_iter()
        .chain(lists.iter().map(String::as_str))
        .flat_map(users_of)
    {
        users.entry(m.id.clone()).or_insert_with(|| m.clone());
    }
    // An address of someone offered is them.
    let by_address = |email: &str| {
        let wanted = email.trim().to_lowercase();
        users
            .values()
            .find(|m| m.email.as_deref().map(str::to_lowercase).as_deref() == Some(&wanted))
            .map(|m| m.id.clone())
    };
    let my_email = cx.email.as_deref().map(str::to_lowercase);
    let (picked, watchers) = match picks {
        None => (
            current.map(people_of).unwrap_or_default(),
            current.map(watchers_of).unwrap_or_default(),
        ),
        Some(picks) => {
            let mut picked: Vec<String> = Vec::new();
            let mut watchers = Vec::new();
            for p in picks {
                let id = match (&p.id, &p.email) {
                    (Some(id), _) if !id.is_empty() => id.clone(),
                    (_, Some(email)) => {
                        let email = email.trim();
                        if email.is_empty() || my_email.as_deref() == Some(&email.to_lowercase()) {
                            continue;
                        }
                        by_address(email).unwrap_or_else(|| email_id(email))
                    }
                    _ => continue,
                };
                if Some(id.as_str()) == me || picked.contains(&id) {
                    continue;
                }
                if p.watches && email_of_id(&id).is_none() {
                    watchers.push(id.clone());
                }
                picked.push(id);
            }
            (picked, watchers)
        }
    };
    let text = |k: &str| h.get(k).and_then(Value::as_str);
    let mode = mode
        .filter(|m| matches!(*m, "together" | "each"))
        .or_else(|| text("mode"))
        .unwrap_or("together")
        .to_owned();
    let mode_changed = mode != text("mode").unwrap_or("together");
    let is_own_list = current.is_some_and(|l| {
        let others = view
            .habits
            .iter()
            .chain(&view.archived_habits)
            .filter(|o| list_of(o) == Some(l) && o.get("id").and_then(Value::as_str) != Some(id))
            .count()
            + view
                .lists
                .iter()
                .filter(|x| {
                    fields_of(view, x)
                        .and_then(|f| f.get("parent"))
                        .and_then(Value::as_str)
                        == Some(l)
                })
                .count();
        own_list(OwnListCheck {
            for_routine: fields_of(view, l).is_some_and(|f| truthy(f.get("forRoutine"))),
            owner: role_in(spaces, l) == SpaceRole::Owner,
            others,
        })
    });
    let can_invite = |l: &str| matches!(role_in(spaces, l), SpaceRole::Owner | SpaceRole::Editor);
    let watching_picked: Vec<String> = watchers
        .iter()
        .filter(|w| picked.contains(w))
        .cloned()
        .collect();
    let result = plan_share(
        &ShareInput {
            current,
            own_list: is_own_list,
            base: current,
            people_of: &people_of,
            picked: &picked,
            mode_changed,
            watchers: &watching_picked,
            watchers_of: Some(&watchers_of),
        },
        &can_invite,
    );
    let in_base = current.map(people_of).unwrap_or_default();
    let mut offered = share_people(current, &lists, &people_of);
    for id in &picked {
        if !offered.contains(id) {
            offered.push(id.clone());
        }
    }
    let real_list = |l: &str| fields_of(view, l).is_some_and(|f| !truthy(f.get("forRoutine")));
    let name_of = |l: &str| list_name(view, l);
    let named = |id: &str| -> (String, Option<String>, Avatar) {
        match email_of_id(id) {
            Some(address) => {
                let (_, _, avatar) = person_named(view, "", Some(address));
                (address.to_owned(), None, avatar)
            }
            None => person_named(view, id, users.get(id).and_then(|m| m.email.as_deref())),
        }
    };
    let people_rows: Vec<SharePerson> = offered
        .iter()
        .map(|id| {
            let (name, email, avatar) = named(id);
            let ticked = picked.contains(id);
            SharePerson {
                id: id.clone(),
                name,
                email,
                avatar,
                ticked,
                watches: ticked && watchers.contains(id),
                in_list: in_base.contains(id),
                by_email: email_of_id(id).is_some(),
                pick: match email_of_id(id) {
                    Some(address) => Pick {
                        email: Some(address.to_owned()),
                        ..Pick::default()
                    },
                    None => Pick {
                        id: Some(id.clone()),
                        watches: ticked && watchers.contains(id),
                        ..Pick::default()
                    },
                },
            }
        })
        .collect();
    let ticked = || people_rows.iter().filter(|p| p.ticked);
    let picks: Vec<Pick> = ticked().map(|p| p.pick.clone()).collect();
    let by_email: Vec<String> = ticked()
        .filter(|p| p.by_email)
        .map(|p| p.name.clone())
        .collect();
    let plan = result.plan.clone();
    let in_list = match &plan {
        SharePlan::New { .. } | SharePlan::Members { .. } => true,
        SharePlan::Move { list_id } => list_id.is_some(),
        SharePlan::None => current.is_some(),
    };
    let move_to = |l: Option<&str>| Action::MoveTo {
        list: l.map(str::to_owned),
        list_name: l.map(name_of),
    };
    let action = match &plan {
        SharePlan::Members { add, .. } if add.is_empty() => Action::Save,
        SharePlan::Move { list_id } if list_id.as_deref() == current => Action::Save,
        SharePlan::New { .. } | SharePlan::Members { .. } => Action::ShareWith {
            count: u32::try_from(picked.len()).unwrap_or(u32::MAX),
            name: match picked.as_slice() {
                [one] => Some(named(one).0),
                _ => None,
            },
        },
        SharePlan::Move { list_id } => move_to(list_id.as_deref()),
        SharePlan::None => Action::Share,
    };
    let shared = current.is_some_and(|l| !people_of(l).is_empty());
    let ready = current.is_none_or(|l| people(l).is_some() || (failed(l) && !shared_in(spaces, l)));
    let watching = truthy(h.get("watching"));
    let widen = result.widen.map(|w| WidenOffer {
        list_name: name_of(&w.list_id),
        list: w.list_id,
        names: w.add.iter().map(|a| named(a).0).collect(),
        add: w.add,
    });
    let can_share = ready && !watching && plan != SharePlan::None;
    let names = |ids: &[String]| -> Vec<String> { ids.iter().map(|i| named(i).0).collect() };
    let routine = text("name").unwrap_or_default().to_owned();
    let category = text("category").and_then(|c| {
        view.habit_categories
            .iter()
            .find(|x| x.get("id").and_then(Value::as_str) == Some(c))
            .and_then(|x| x.get("name").and_then(Value::as_str))
            .filter(|n| !n.is_empty())
            .map(str::to_owned)
    });
    let watch_note = note_of_watchers(
        &plan,
        &watching_picked,
        widen.is_some(),
        current.is_none() && picked.iter().all(|p| watching_picked.contains(p)),
    )
    .map(|yours| {
        let mut parts = vec![NotePart::Watch {
            names: names(&watching_picked),
            name: routine.clone(),
        }];
        if yours {
            parts.push(NotePart::Yours);
        }
        parts
    })
    .unwrap_or_default();
    let note = note_of(&Noted {
        plan: &plan,
        current,
        base_people: &in_base,
        picked: &picked,
        watching: &watching_picked,
        added: &result.added,
        removed: &result.removed,
        watch_note: !watch_note.is_empty(),
        category,
        routine: &routine,
        names: &names,
        list_name: &name_of,
        people_of: &people_of,
    });
    Some(Worked {
        model: RoutineShare {
            id: id.to_owned(),
            name: text("name").unwrap_or_default().to_owned(),
            list: current.map(str::to_owned),
            via: current.filter(|l| real_list(l)).map(name_of),
            people: people_rows,
            picks,
            by_email,
            opens: if current.is_some_and(real_list) {
                Way::List
            } else {
                Way::People
            },
            ready,
            mode,
            in_list,
            shared,
            own_list: is_own_list,
            plan,
            added: result.added,
            removed: result.removed,
            widen,
            note,
            watch_note,
            action,
            can_share,
            watching,
        },
        users,
    })
}

/// What [`note_of`] words.
struct Noted<'n> {
    plan: &'n SharePlan,
    /// The list it's in now (With people's base).
    current: Option<&'n str>,
    /// Its list's people.
    base_people: &'n [String],
    picked: &'n [String],
    /// Of those ticked, who only watches.
    watching: &'n [String],
    added: &'n [String],
    removed: &'n [String],
    /// The watch note is said.
    watch_note: bool,
    /// The user's category of it, if any.
    category: Option<String>,
    /// The routine's name.
    routine: &'n str,
    names: &'n dyn Fn(&[String]) -> Vec<String>,
    list_name: &'n dyn Fn(&str) -> String,
    people_of: PeopleOf<'n>,
}

/// The note under the sheet (`HabitMoveDialog.svelte` `note()`, With people): its sentences in
/// order, none when there's nothing to say.
fn note_of(n: &Noted<'_>) -> Vec<NotePart> {
    let name = n.routine.to_owned();
    let names = n.names;
    let not_watching = |ids: &[String]| -> Vec<String> {
        ids.iter()
            .filter(|i| !n.watching.contains(i))
            .cloned()
            .collect()
    };
    match (n.plan, n.current) {
        // Out of a shared list it's in, into its own: said by name.
        (SharePlan::New { .. }, Some(base)) if !n.base_people.is_empty() => {
            let list = (n.list_name)(base);
            let with = names(n.picked);
            if !n.removed.is_empty() {
                vec![
                    NotePart::Loses {
                        names: names(n.removed),
                        name,
                    },
                    NotePart::Leaves { list, names: with },
                ]
            } else if n.added.is_empty() {
                // Only someone's role changed: in a list with more in it, that's for all of it.
                vec![NotePart::RoleMoves {
                    name,
                    names: with,
                    list,
                }]
            } else {
                let lead = match n.added {
                    [one] => NotePart::NotInOne {
                        name: names(std::slice::from_ref(one)).concat(),
                        list: list.clone(),
                    },
                    many => NotePart::NotInMany {
                        names: names(many),
                        list: list.clone(),
                    },
                };
                vec![
                    lead,
                    NotePart::OwnList {
                        name,
                        names: with,
                        list,
                    },
                ]
            }
        }
        (SharePlan::New { .. } | SharePlan::Members { .. }, _) => {
            let (doers, now_do, removing) = match n.plan {
                SharePlan::Members {
                    add, remove, roles, ..
                } => (
                    not_watching(add),
                    roles
                        .iter()
                        .filter(|r| r.role == Role::Editor)
                        .map(|r| r.id.clone())
                        .collect(),
                    remove.clone(),
                ),
                _ => (not_watching(n.picked), Vec::new(), Vec::new()),
            };
            let alone = n.current.is_none();
            if removing.is_empty()
                && doers.is_empty()
                && now_do.is_empty()
                && !(alone && !n.watch_note)
            {
                return Vec::new();
            }
            let mut parts = Vec::new();
            if !removing.is_empty() {
                parts.push(NotePart::Loses {
                    names: names(&removing),
                    name,
                });
            }
            if !doers.is_empty() {
                parts.push(NotePart::Sees {
                    names: names(&doers),
                });
            }
            if !now_do.is_empty() {
                parts.push(NotePart::DoesNow {
                    names: names(&now_do),
                });
            }
            if alone {
                parts.push(NotePart::Yours);
            }
            if let Some(category) = n.category.clone().filter(|_| !doers.is_empty()) {
                parts.push(NotePart::Stays { category });
            }
            parts
        }
        (SharePlan::Move { list_id: Some(l) }, _) => {
            let others = (n.people_of)(l);
            let mut parts = vec![if others.is_empty() {
                NotePart::SeesNobody
            } else {
                NotePart::Sees {
                    names: names(&others),
                }
            }];
            if n.current.is_none() {
                parts.push(NotePart::Yours);
            }
            parts.push(NotePart::Prefs);
            parts
        }
        (SharePlan::Move { list_id: None }, Some(_)) => {
            let mut parts = Vec::new();
            if !n.removed.is_empty() {
                parts.push(NotePart::Loses {
                    names: names(n.removed),
                    name,
                });
            }
            parts.push(NotePart::Out);
            parts
        }
        _ => Vec::new(),
    }
}

/// Whether the watch note is said (someone ticked only watches, and they're invited: a new
/// list, its own list's people, or "Add … to all of" offered), and then whether it ends with
/// "yours" (a routine of the user alone going to a list of its own with only watchers).
fn note_of_watchers(
    plan: &SharePlan,
    watching: &[String],
    widen: bool,
    alone_with_watchers: bool,
) -> Option<bool> {
    let invites = matches!(plan, SharePlan::New { .. } | SharePlan::Members { .. });
    (!watching.is_empty() && (invites || widen))
        .then_some(alone_with_watchers && matches!(plan, SharePlan::New { .. }))
}
