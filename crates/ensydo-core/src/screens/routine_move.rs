//! A routine's Move to a list… (`ScreenKey::RoutineMove { id, pick }`): the "In a list" way of
//! `HabitMoveDialog.svelte`, what its `MoveToMenu` over `habits.svelte.ts` `lists` offers and
//! whether `shared` offers "Only me (not in a list)", and the mode `HabitModeChoice` starts at.
//! Facts only: the shell words them; the move is [`crate::features::routine::Event::Move`].
//! The sheet's picks (the list, Only me, the mode) are its key's [`MovePick`]: what they'd do
//! ([`MoveAction`], the button: Move to Home, Move to Only me, Save, or nothing yet) is worked
//! out here.
//!
//! Roles and who's in a list come from the spaces stored at the last pull (the web's
//! `app.spaces`; a list no pull has seen yet was made here: the user's own, nobody else in it).
//! While it's shown, the core also asks for the people of the routine's own list, as the web does
//! on opening: someone invited and not joined yet makes it shared too.

use ensydo_kernel::js::truthy;
use ensydo_kernel::tasks::Obj;
use ensydo_kernel::view::ViewData;
use ensydo_types::protocol::{SpaceInfo, SpaceRole};
use serde::{Deserialize, Serialize};
use serde_json::Value;

use super::Cx;
use super::members::People;
use super::row::list_name;

/// A list the routine can go into.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct MoveList {
    /// Its id.
    pub id: String,
    /// Its name as the sidebar shows it ("Garden › Beds" in an area; "" when untitled).
    pub name: String,
    /// The routine is in it now.
    pub current: bool,
    /// Others are in it (shared, as of the last pull).
    pub others: bool,
    /// It's the one picked (at first: the one it's in).
    pub picked: bool,
}

/// What the sheet has picked (its key's `pick`; none: where it is, its mode).
#[derive(Debug, Clone, PartialEq, Eq, PartialOrd, Ord, Hash, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct MovePick {
    /// The list picked; `None`: Only me.
    #[serde(default)]
    pub list: Option<String>,
    /// Whose check-ins count there: `together` or `each`.
    pub mode: String,
}

/// What the sheet's button does with the picks (`HabitMoveDialog.svelte` `action`).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(
    tag = "action",
    rename_all = "camelCase",
    rename_all_fields = "camelCase"
)]
pub enum MoveAction {
    /// Nothing to do: it's where it is with its mode, it's watched, or the pick isn't offered
    /// ("Move", off).
    None,
    /// Only its mode changes, in the list it's in ("Save").
    Save,
    /// Into list `list` ("Move to {name}"; `name` "" when untitled).
    MoveTo {
        /// The list's id.
        list: String,
        /// Its name as the sheet shows it.
        name: String,
    },
    /// Out of its list ("Move to Only me").
    MoveToMe,
}

/// The Move sheet of a routine.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RoutineMove {
    /// The routine's id.
    pub id: String,
    /// Its name ("" when untitled).
    pub name: String,
    /// The list it's in now; `None`: Only me.
    pub list: Option<String>,
    /// The lists it can go into, in the sidebar's order (not the Inbox, not archived, not one made
    /// for a routine, not one the user only watches). The mode choice applies to each.
    pub lists: Vec<MoveList>,
    /// "Only me (not in a list)" is offered: it's shared now (others are in its list, or are
    /// invited to it). The mode choice doesn't apply to it.
    pub only_me: bool,
    /// Whose check-ins count in a list now: `together` or `each`.
    pub mode: String,
    /// Someone else's routine the user only watches: it can't be moved.
    pub watching: bool,
    /// What's picked: the key's pick, else where it is and its mode.
    pub pick: MovePick,
    /// Only me is the one picked.
    pub only_me_picked: bool,
    /// The mode choice shows: a list is picked (Only me has no mode).
    pub mode_shown: bool,
    /// What the button does.
    pub action: MoveAction,
}

/// The user's role in list `list` as the stored spaces say: `owner` for one no pull has seen
/// (made here), as the web's `ownsList`.
pub(crate) fn role_in(spaces: &[SpaceInfo], list: &str) -> SpaceRole {
    spaces
        .iter()
        .find(|s| s.id == list)
        .map_or(SpaceRole::Owner, |s| s.role)
}

/// Others are in list `list`, as the stored spaces say (more than one in it).
pub(crate) fn shared_in(spaces: &[SpaceInfo], list: &str) -> bool {
    spaces.iter().any(|s| s.id == list && s.members >= 2)
}

/// Someone besides `me` is in the list or invited to it (agents aside): the web's `usersOf`.
fn others_in(people: &People, me: Option<&str>) -> bool {
    people
        .members
        .iter()
        .chain(&people.invited)
        .any(|p| p.agent_of.is_none() && Some(p.id.as_str()) != me)
}

/// The lists a routine can go into, with their names as the sidebar shows them.
pub(crate) fn targets(view: &ViewData, spaces: &[SpaceInfo]) -> Vec<(String, String)> {
    super::browse::sidebar_lists(view, &|id| role_in(spaces, id) == SpaceRole::Owner)
        .into_iter()
        .filter(|(id, _)| role_in(spaces, id) != SpaceRole::Viewer)
        .collect()
}

/// The routine as the screens have it, archived or not.
pub(crate) fn shown<'a>(view: &'a ViewData, id: &str) -> Option<&'a Obj> {
    view.habits
        .iter()
        .chain(&view.archived_habits)
        .find(|h| h.get("id").and_then(Value::as_str) == Some(id))
}

/// The list the routine is in; none: Only me.
pub(crate) fn list_of(h: &Obj) -> Option<&str> {
    h.get("listId")
        .and_then(Value::as_str)
        .filter(|l| !l.is_empty())
}

/// The list whose people the sheet of routine `id` needs: its own (who's invited to it).
pub(crate) fn wanted(view: &ViewData, id: &str) -> Option<String> {
    shown(view, id).and_then(list_of).map(str::to_owned)
}

/// What the picks do: nothing while they're where it is (or not offered), Save when only the
/// mode changes in its list, else a move into the list picked or to Only me.
fn action(
    pick: &MovePick,
    list: Option<&str>,
    mode: &str,
    lists: &[MoveList],
    only_me: bool,
    watching: bool,
) -> MoveAction {
    let to = pick.list.as_deref();
    let known = matches!(pick.mode.as_str(), "together" | "each");
    let offered = match to {
        Some(l) => to == list || lists.iter().any(|m| m.id == l),
        None => only_me || list.is_none(),
    };
    if watching || !known || !offered {
        return MoveAction::None;
    }
    match to {
        _ if to == list => {
            if to.is_some() && pick.mode != mode {
                MoveAction::Save
            } else {
                MoveAction::None
            }
        }
        None => MoveAction::MoveToMe,
        Some(l) => MoveAction::MoveTo {
            list: l.to_owned(),
            name: lists
                .iter()
                .find(|m| m.id == l)
                .map(|m| m.name.clone())
                .unwrap_or_default(),
        },
    }
}

/// The Move sheet of routine `id` with the sheet's `pick` (none yet: where it is); `None` when
/// there's no such routine. `spaces`: the stored spaces; `people`: a list's people once the
/// server gave them.
#[must_use]
pub fn build<'a>(
    view: &ViewData,
    cx: &Cx,
    id: &str,
    pick: Option<&MovePick>,
    spaces: &[SpaceInfo],
    people: &dyn Fn(&str) -> Option<&'a People>,
) -> Option<RoutineMove> {
    let h = shown(view, id)?;
    let me = cx.me.as_deref();
    let text = |k: &str| h.get(k).and_then(Value::as_str);
    let list = list_of(h).map(str::to_owned);
    let mode = text("mode").unwrap_or("together").to_owned();
    let pick = pick.cloned().unwrap_or_else(|| MovePick {
        list: list.clone(),
        mode: mode.clone(),
    });
    let lists: Vec<MoveList> = targets(view, spaces)
        .into_iter()
        .map(|(l, name)| MoveList {
            current: list.as_deref() == Some(l.as_str()),
            others: shared_in(spaces, &l),
            picked: pick.list.as_deref() == Some(l.as_str()),
            name: Some(name)
                .filter(|n| !n.is_empty())
                .unwrap_or_else(|| list_name(view, &l)),
            id: l,
        })
        .collect();
    let only_me = list
        .as_deref()
        .is_some_and(|l| shared_in(spaces, l) || people(l).is_some_and(|p| others_in(p, me)));
    let watching = truthy(h.get("watching"));
    let action = action(&pick, list.as_deref(), &mode, &lists, only_me, watching);
    Some(RoutineMove {
        id: id.to_owned(),
        name: text("name").unwrap_or_default().to_owned(),
        only_me_picked: pick.list.is_none(),
        mode_shown: pick.list.is_some(),
        lists,
        only_me,
        mode,
        watching,
        list,
        pick,
        action,
    })
}
