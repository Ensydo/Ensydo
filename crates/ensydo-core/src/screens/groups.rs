//! Settings › Groups (feature `groups.manage`): the web's `GroupsPage.svelte` (each group with the
//! faces of its first people, how many they are and whether it's the user's) and
//! `GroupPage.svelte` (its people, the owner first; what the owner may do about each; the
//! invitations by email; the areas and lists shared with it that the user sees). Facts only: the
//! shell words them ("Owner", "Member", "Untitled", "(you)").
//!
//! The groups come from the server: while [`super::ScreenKey::Groups`] is shown the core sends
//! [`groups::Event::Load`] itself (each time it's shown, after each change a groups flow made
//! and after every sync that reached the server) and keeps what it brought ([`follow`]). The
//! changes are the groups feature's events, which the shell sends.
//!
//! The share sheet's groups (feature `share.groups`, the web's `ShareGroups.svelte`) are
//! [`super::ScreenKey::ShareGroups`], from the same answers ([`build_share`]): while one is shown
//! the groups are followed as for the Groups screen.

use ensydo_kernel::view::ViewData;
use ensydo_types::protocol::SpaceRole;
use serde::{Deserialize, Serialize};
use serde_json::Value;

use super::members::{self, Avatar, Fetch, PendingRow};
use super::{Cx, ScreenKey, Screens};
use crate::boundary::{Effect, SyncOp};
use crate::feature::Effects;
use crate::features::groups::{self, CallKind, Group, GroupsOp, Outcome};
use crate::features::sync::Call as SyncCall;

/// Someone in a group or invited to it, as their row shows them.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct GroupPersonRow {
    /// Their id.
    pub id: String,
    /// Their name; empty when there is none (the shell shows "Untitled").
    pub name: String,
    /// Their address under the name, when it isn't the name.
    pub email: Option<String>,
    /// The user's own row ("(you)").
    pub me: bool,
    /// The group's owner ("Owner"; else "Member", or for an invitation "Invited").
    pub owner: bool,
    /// Invited, not in the group yet.
    pub invited: bool,
    /// The owner's menu on a member: Make owner, Remove.
    pub can_manage: bool,
    /// The owner's Withdraw on an invitation.
    pub can_withdraw: bool,
    /// Their circle.
    pub avatar: Avatar,
}

/// An area or list shared with the group that this user sees.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SharedRow {
    /// The list.
    pub id: String,
    /// Its name (empty: "Untitled").
    pub name: String,
    /// An area (else a list).
    pub area: bool,
}

/// A group, as its row in the list and its page show it.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct GroupRow {
    /// Its id (the groups events).
    pub id: String,
    /// Its name; none when it can't be opened here ("Unnamed group").
    pub name: Option<String>,
    /// The user owns it: they may invite, rename, remove and end it; else they may leave.
    pub mine: bool,
    /// How many people are in it.
    pub count: u32,
    /// The owner's name, for "Only {name} can invite people" and the hand-over (empty:
    /// "Untitled").
    pub owner_name: String,
    /// The first three people's circles, for the row.
    pub faces: Vec<Avatar>,
    /// Its people: the owner, the other members as the server lists them, then the invitations.
    pub people: Vec<GroupPersonRow>,
    /// Its invitations by email (the owner's), in the server's order.
    pub pending: Vec<PendingRow>,
    /// What's shared with it that the user sees, in the server's order.
    pub shared: Vec<SharedRow>,
}

/// [`super::ScreenKey::Groups`]' model.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct GroupsScreen {
    /// How far the groups are.
    pub fetch: Fetch,
    /// The last ask failed (offline): what's shown may be old.
    pub offline: bool,
    /// The groups, in the server's order.
    pub groups: Vec<GroupRow>,
}

/// What the Groups screen keeps of the server's answers.
#[derive(Debug, Default)]
pub(super) struct GroupsSlot {
    /// The last groups the server gave.
    pub(super) data: Option<Vec<Group>>,
    /// To be asked again (once shown).
    pub(super) stale: bool,
    /// An ask is on its way.
    pub(super) asking: bool,
    /// The last ask failed.
    pub(super) failed: bool,
    /// Counts the accounts: an answer asked for another is dropped.
    pub(super) generation: u32,
}

impl GroupsSlot {
    fn fetch(&self) -> Fetch {
        match (&self.data, self.asking) {
            (None, false) if self.failed => Fetch::Failed,
            (None, _) => Fetch::Loading,
            (Some(_), true) => Fetch::Refreshing,
            (Some(_), false) => Fetch::Ready,
        }
    }

    /// Another account: none of the last one's groups, and none of the answers on their way.
    pub(super) fn forget(&mut self) {
        *self = Self {
            stale: true,
            generation: self.generation.wrapping_add(1),
            ..Self::default()
        };
    }

    /// Shown (again): asked again unless an ask is on its way.
    pub(super) fn shown(&mut self) {
        self.stale = !self.asking;
    }
}

fn person_row(
    view: &ViewData,
    g: &Group,
    p: &groups::Person,
    me: &str,
    invited: bool,
) -> GroupPersonRow {
    let (name, email, avatar) = members::person_named(view, &p.id, p.email.as_deref());
    let mine = g.owner == me;
    GroupPersonRow {
        me: p.id == me,
        owner: !invited && p.id == g.owner,
        invited,
        can_manage: mine && !invited && p.id != g.owner,
        can_withdraw: mine && invited,
        id: p.id.clone(),
        name,
        email,
        avatar,
    }
}

fn group_row(view: &ViewData, g: &Group, me: &str) -> GroupRow {
    let mine = g.owner == me;
    let owner_first = g
        .members
        .iter()
        .filter(|p| p.id == g.owner)
        .chain(g.members.iter().filter(|p| p.id != g.owner));
    let mut people: Vec<GroupPersonRow> = owner_first
        .map(|p| person_row(view, g, p, me, false))
        .collect();
    people.extend(g.invited.iter().map(|p| person_row(view, g, p, me, true)));
    let owner_name = g
        .members
        .iter()
        .find(|p| p.id == g.owner)
        .map_or_else(String::new, |p| {
            members::person_named(view, &p.id, p.email.as_deref()).0
        });
    let shared = g
        .spaces
        .iter()
        .filter(|s| view.lists.contains(&s.id))
        .filter_map(|s| {
            let fields = &view.all_lists.get(&s.id)?.fields;
            Some(SharedRow {
                id: s.id.clone(),
                name: fields
                    .get("name")
                    .and_then(Value::as_str)
                    .unwrap_or_default()
                    .to_owned(),
                area: fields.get("kind").and_then(Value::as_str) == Some("area"),
            })
        })
        .collect();
    GroupRow {
        id: g.id.clone(),
        name: g.name.clone().filter(|n| !n.is_empty()),
        mine,
        count: u32::try_from(g.members.len()).unwrap_or(u32::MAX),
        owner_name,
        faces: g
            .members
            .iter()
            .take(3)
            .map(|p| members::person_named(view, &p.id, p.email.as_deref()).2)
            .collect(),
        people,
        pending: if mine {
            g.pending
                .iter()
                .map(|p| PendingRow {
                    id: p.id.clone(),
                    email: p.email.clone(),
                    via: p.via.clone(),
                    can_withdraw: true,
                    looks: false,
                    can_set_role: false,
                })
                .collect()
        } else {
            Vec::new()
        },
        shared,
    }
}

/// The Groups screen's model.
pub(super) fn build(view: &ViewData, cx: &Cx, slot: &GroupsSlot) -> GroupsScreen {
    let me = cx.me.as_deref().unwrap_or_default();
    GroupsScreen {
        fetch: slot.fetch(),
        offline: slot.failed,
        groups: slot
            .data
            .as_deref()
            .unwrap_or_default()
            .iter()
            .map(|g| group_row(view, g, me))
            .collect(),
    }
}

/// A group a list is shared with, as the share sheet's "Everyone in {group}" row shows it.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct LinkedGroup {
    /// Its id ([`groups::Event::Unshare`]).
    pub id: String,
    /// Its name; none when it can't be opened here ("Unnamed group").
    pub name: Option<String>,
    /// Its members' names, in the server's order (`peopleOf`): a name, else the address, else
    /// "?"; empty for the user's own ("You").
    pub people: Vec<String>,
    /// The first two other members' circles.
    pub faces: Vec<Avatar>,
    /// Its people only look at the list (TZUZD20X).
    pub looks: bool,
}

/// A group of the user's the list isn't shared with: the sheet's "Add {group}".
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AddableGroup {
    /// Its id ([`groups::Event::Share`]).
    pub id: String,
    /// Its name; none when it can't be opened here ("Unnamed group").
    pub name: Option<String>,
}

/// [`super::ScreenKey::ShareGroups`]' model: the share sheet's groups (`ShareGroups.svelte`,
/// feature `share.groups`). Nothing to show for someone in no group.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ShareGroupsScreen {
    /// How far the groups are.
    pub fetch: Fetch,
    /// The user owns the list: each linked group's menu has Remove ("Member" otherwise).
    pub owner: bool,
    /// The groups the list is shared with, in the server's order.
    pub linked: Vec<LinkedGroup>,
    /// The user's groups it isn't shared with, for an owner or editor (who may invite).
    pub addable: Vec<AddableGroup>,
}

/// The share sheet's groups for list `list`, as this user's role in it allows (`roleOf`: a
/// list the stored spaces don't name is the user's own, not pushed yet).
pub(super) fn build_share(
    view: &ViewData,
    cx: &Cx,
    slot: &GroupsSlot,
    role: SpaceRole,
    list: &str,
) -> ShareGroupsScreen {
    let me = cx.me.as_deref().unwrap_or_default();
    let all = slot.data.as_deref().unwrap_or_default();
    let (linked, rest): (Vec<&Group>, Vec<&Group>) = all
        .iter()
        .partition(|g| g.spaces.iter().any(|s| s.id == list));
    let can_invite = matches!(role, SpaceRole::Owner | SpaceRole::Editor);
    ShareGroupsScreen {
        fetch: slot.fetch(),
        owner: role == SpaceRole::Owner,
        linked: linked
            .into_iter()
            .map(|g| LinkedGroup {
                id: g.id.clone(),
                name: g.name.clone().filter(|n| !n.is_empty()),
                people: g
                    .members
                    .iter()
                    .map(|p| {
                        if p.id == me {
                            return String::new();
                        }
                        let (name, _, _) = members::person_named(view, &p.id, p.email.as_deref());
                        if !name.is_empty() {
                            name
                        } else {
                            p.email
                                .clone()
                                .filter(|e| !e.is_empty())
                                .unwrap_or_else(|| "?".to_owned())
                        }
                    })
                    .collect(),
                faces: g
                    .members
                    .iter()
                    .filter(|p| p.id != me)
                    .take(2)
                    .map(|p| members::person_named(view, &p.id, p.email.as_deref()).2)
                    .collect(),
                looks: g.spaces.iter().any(|s| s.id == list && s.looks),
            })
            .collect(),
        addable: if can_invite {
            rest.into_iter()
                .map(|g| AddableGroup {
                    id: g.id.clone(),
                    name: g.name.clone().filter(|n| !n.is_empty()),
                })
                .collect()
        } else {
            Vec::new()
        },
    }
}

/// The keys [`follow`] serves: the Groups screen and the share sheets' groups.
fn follows(key: &ScreenKey) -> bool {
    matches!(key, ScreenKey::Groups | ScreenKey::ShareGroups { .. })
}

/// After a step: the shown Groups screen takes what a `Load` brought, and asks again where the
/// groups are stale (shown again, a change went through, a sync reached the server). `ask`
/// sends the `Load` with the screen's generation.
pub(crate) fn follow(
    s: &mut Screens,
    fx: &mut Effects<'_>,
    mut ask: impl FnMut(u32, &mut Effects<'_>),
) {
    let shown = s.shown.keys().any(follows);
    let mut seen = 0;
    let mut changed = false;
    loop {
        let requests = fx.requests();
        for r in requests.get(seen..).unwrap_or_default() {
            match &r.effect {
                Effect::Sync(SyncOp::Done {
                    call: SyncCall::Sync,
                    error: None,
                }) => s.groups.stale = true,
                Effect::Groups(GroupsOp::Done { call, result }) => match (call.call, result) {
                    (CallKind::Load, _) if call.ask != Some(s.groups.generation) => {}
                    (CallKind::Load, Outcome::Groups { groups }) => {
                        s.groups.asking = false;
                        s.groups.failed = false;
                        s.groups.data = Some(groups.clone());
                        changed = true;
                    }
                    (CallKind::Load, _) => {
                        // Offline: what was there stays, asked again when shown or synced.
                        s.groups.asking = false;
                        s.groups.failed = true;
                        changed = true;
                    }
                    // Through, or refused (gone meanwhile): what the server has now.
                    (kind, _) if kind.changes() => s.groups.stale = true,
                    _ => {}
                },
                _ => {}
            }
        }
        seen = requests.len();
        if !(shown && s.groups.stale && !s.groups.asking) {
            break;
        }
        s.groups.stale = false;
        s.groups.asking = true;
        changed = true;
        ask(s.groups.generation, fx);
    }
    if changed && shown {
        let keys: Vec<ScreenKey> = s.shown.keys().filter(|k| follows(k)).cloned().collect();
        let mut moved = Vec::new();
        for key in keys {
            let next = s.compute(&key);
            if s.shown.get(&key) != Some(&next) {
                s.shown.insert(key.clone(), next);
                moved.push(key);
            }
        }
        if !moved.is_empty() {
            fx.tell(Effect::Screens { changed: moved });
        }
    }
}
