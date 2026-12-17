//! Delete account (`ScreenKey::DeleteAccount`): the web's `DeleteAccount.svelte` over
//! `delete-account.ts` (`ownedLists`, `pickOf`, `handovers`). Every shared list the user owns
//! must be handed to one of its members or deleted before the account goes (the server refuses
//! otherwise, 7Pck1ZTq): the screen says which lists, who could take each (not the user, not an
//! agent; a list with nobody to take it has nothing to decide), who's picked (the first until
//! another is) and what [`crate::features::account::Event::DeleteAccount`] sends for them.
//! Vectors: `fixtures/delete_account.fixture.json`, written by
//! `apps/web/src/lib/rust-delete-account-fixtures.test.ts`.
//!
//! The picks are the key's: picking is a new key. Who's in each list comes from the server (the
//! core asks for the people of every shared list the user owns while the screen is shown), the
//! lists and roles from the spaces stored at the last pull. Facts only: the shell words them
//! ("Hand over to {name}", "Delete for everyone", an empty name "Untitled").

use ensydo_kernel::view::ViewData;
use ensydo_types::protocol::{SpaceInfo, SpaceKind, SpaceRole};
use serde::{Deserialize, Serialize};

use super::members::{Fetch, People, person_named};
use super::row::list_name;
use crate::features::account::Handover;

/// Someone who could take a list over.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Heir {
    /// Their id: the pick.
    pub id: String,
    /// Their name as the app shows it (`nameOf`).
    pub name: String,
}

/// A shared list the user owns, and what becomes of it.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct HandoverRow {
    /// The list's id.
    pub id: String,
    /// Its name ("" when untitled).
    pub name: String,
    /// Who could take it over, in the server's order.
    pub heirs: Vec<Heir>,
    /// Who's picked to keep it; `None`: it's deleted for everyone.
    pub to: Option<String>,
}

/// The screen's model.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DeleteAccount {
    /// The lists to decide on, in the stored spaces' order.
    pub lists: Vec<HandoverRow>,
    /// What [`crate::features::account::Event::DeleteAccount`] sends as its `lists`.
    pub handovers: Vec<Handover>,
    /// How far the lists' people are: until `ready` (or `refreshing`), a list may be missing, so
    /// the account isn't deleted yet; `failed`: one couldn't be asked (offline).
    pub fetch: Fetch,
    /// Every list's people are known (`fetch` is `ready` or `refreshing`): the account can be
    /// deleted with [`Self::handovers`].
    pub ready: bool,
}

/// The shared lists the user owns (`ownedLists`' spaces): their people are asked for.
pub(crate) fn wanted(spaces: &[SpaceInfo]) -> impl Iterator<Item = String> + '_ {
    spaces
        .iter()
        .filter(|s| s.kind == SpaceKind::List && s.role == SpaceRole::Owner && s.members > 1)
        .map(|s| s.id.clone())
}

/// `ownedLists`: each list to decide on with who could take it (their ids, in order). A list
/// whose people aren't known has none yet.
pub fn owned_lists<'a>(
    spaces: &[SpaceInfo],
    people: &dyn Fn(&str) -> Option<&'a People>,
    me: Option<&str>,
) -> Vec<(String, Vec<&'a crate::features::sharing::Member>)> {
    wanted(spaces)
        .map(|id| {
            let heirs = people(&id)
                .map(|p| {
                    p.members
                        .iter()
                        .filter(|m| Some(m.id.as_str()) != me && m.agent_of.is_none())
                        .collect()
                })
                .unwrap_or_default();
            (id, heirs)
        })
        .filter(|(_, heirs): &(String, Vec<_>)| !heirs.is_empty())
        .collect()
}

/// `pickOf`: who takes list `id` over, the first of `heirs` until `picks` says (`None` there
/// deletes it). A pick for another list is no pick, and so is one for someone no longer in it
/// (they left while the form was open).
pub fn pick_of(id: &str, heirs: &[&str], picks: &[Handover]) -> Option<String> {
    match picks.iter().find(|p| p.list == id) {
        Some(p) if p.to.as_deref().is_none_or(|to| heirs.contains(&to)) => p.to.clone(),
        _ => heirs.first().map(|h| (*h).to_owned()),
    }
}

/// What's known to the screen.
pub struct Known<'a> {
    /// The spaces stored at the last pull; `None` until they're read.
    pub spaces: Option<&'a [SpaceInfo]>,
    /// The people of a list, if they came.
    pub people: &'a dyn Fn(&str) -> Option<&'a People>,
    /// How far the people of a list are.
    pub fetch: &'a dyn Fn(&str) -> Fetch,
}

/// The screen for `picks`.
#[must_use]
pub fn build(
    view: &ViewData,
    me: Option<&str>,
    picks: &[Handover],
    known: &Known<'_>,
) -> DeleteAccount {
    let Some(spaces) = known.spaces else {
        return DeleteAccount {
            lists: Vec::new(),
            handovers: Vec::new(),
            fetch: Fetch::Loading,
            ready: false,
        };
    };
    let lists: Vec<HandoverRow> = owned_lists(spaces, known.people, me)
        .into_iter()
        .map(|(id, heirs)| {
            let ids: Vec<&str> = heirs.iter().map(|m| m.id.as_str()).collect();
            let to = pick_of(&id, &ids, picks);
            HandoverRow {
                name: list_name(view, &id),
                heirs: heirs
                    .iter()
                    .map(|m| Heir {
                        id: m.id.clone(),
                        name: person_named(view, &m.id, m.email.as_deref()).0,
                    })
                    .collect(),
                to,
                id,
            }
        })
        .collect();
    let handovers = lists
        .iter()
        .map(|l| Handover {
            list: l.id.clone(),
            to: l.to.clone(),
        })
        .collect();
    // The least far of the lists' people.
    let fetch = wanted(spaces)
        .map(|id| (known.fetch)(&id))
        .max_by_key(|f| match f {
            Fetch::Ready => 0,
            Fetch::Refreshing => 1,
            Fetch::Loading => 2,
            Fetch::Failed => 3,
        })
        .unwrap_or(Fetch::Ready);
    DeleteAccount {
        lists,
        handovers,
        ready: matches!(fetch, Fetch::Ready | Fetch::Refreshing),
        fetch,
    }
}
