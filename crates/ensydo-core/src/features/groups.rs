//! Settings › Groups (gpdH6hma, feature `groups.manage`): the groups this user is in, making one,
//! and on a group's page its people (inviting by address or by email, removing someone or
//! withdrawing their invitation, handing the group over), its name, and ending or leaving it.
//! Mirrors the web's `groups.svelte.ts` and `GroupPage.svelte` (`add`, `userFor`, `invite`,
//! `done`, `leave`) and `GroupInvitations.svelte` (an invitation to a group, or a request to join
//! one, answered), `packages/client`'s `groupsApi` for the server calls, on the kernel's
//! `groups.rs`, which does the work (DR-2): [`create_group`], [`rename_group`],
//! [`invite_to_group`], [`invite_pending_to_group`], [`withdraw_pending_from_group`],
//! [`owned_in_group`], [`leave_group`] and [`complete_pending_group_invites`].
//!
//! Like the sharing flows these are futures on the core's executor that need the open engine (the
//! group's name is sealed for each member with this user's keys): a flow fails with `not_open`
//! when there is none. Their server calls are [`crate::ServerOp::Fetch`] requests ([`Api`]).
//! Each ends with one notification, [`GroupsOp::Done`], holding its [`Outcome`]. A flow that
//! works on a group reads the groups from the server first, so it never works on a stale copy.
//! The Groups screen ([`crate::screens::groups`]) asks [`Event::Load`] itself while it's shown,
//! and again after each change and sync.
//!
//! The invitations and requests waiting for this user ([`Waiting`]) come with sharing's
//! `ReceiveShares` for the invitations screen ([`receive`]). One the user said yes to already (a
//! request) is joined without asking, there and in the housekeeping ([`keep_in_step`]), only where
//! the kernel's `expectedGroupInvitation` says so.
//!
//! Not yet as the web: without user discovery the web suggests the user's contacts under the
//! address field; here the address is typed (a contact's is still found, as the web's `userFor`).

use std::cell::RefCell;

use ensydo_kernel::groups::{
    GroupsApi, LOOK_ONLY_REFUSED, accept_group_invitation, complete_pending_group_invites,
    create_group, expected_group_invitation, invite_pending_to_group, invite_to_group,
    join_expected_group, keep_groups_in_step, leave_group, open_group_name, owned_in_group,
    read_groups, rename_group, set_group_role, share_with_group, withdraw_pending_from_group,
};
use ensydo_kernel::nesting::LinkRole;
use ensydo_kernel::protocol_groups::{
    GroupInfo, GroupInvite, GroupInvited, GroupPerson, GroupSpace, GroupsResponse, PendingInvite,
};
use ensydo_kernel::sharing::{KeyStatus, check_key, trust_contact};
use ensydo_kernel::sync::engine::EngineError;
use ensydo_kernel::sync::transport::{Method, encode_uri_component as enc};
use ensydo_types::protocol::SpaceRole;
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};

use crate::boundary::Effect;
use crate::feature::Effects;
use crate::features::account::api::{Api, Failure, requests_from, shares_from, user_of};
use crate::features::sharing::sharer::{CoreSharer, link_group, role_of};
use crate::features::sharing::{
    self, KeyState, Request, Role, Sender, ShownRequest, account_failure, every_list_of,
    fingerprint_of, lists_of, sharing_failure, user_for,
};
use crate::features::sync::{Engine, Host};

/// What the shell asks of groups. Each carries the time (ms).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(
    tag = "event",
    rename_all = "camelCase",
    rename_all_fields = "camelCase"
)]
pub enum Event {
    /// The groups this user is in, their names opened ([`Outcome::Groups`]); the invitations by
    /// email that can go out now are sent first (`completePendingGroupInvites`). The Groups
    /// screen sends it itself.
    Load {
        /// The time.
        now: i64,
        /// Which ask of the Groups screen this is, given back in [`Call::ask`].
        #[serde(default, skip_serializing_if = "Option::is_none")]
        ask: Option<u32>,
    },
    /// Makes a group this user owns, named `name` (trimmed; cut at `MAX_GROUP_NAME`).
    Create {
        /// The time.
        now: i64,
        /// Its name.
        name: String,
    },
    /// The owner renames the group: sealed again for each member whose key this user knows.
    Rename {
        /// The time.
        now: i64,
        /// The group.
        group: String,
        /// Its new name (trimmed).
        name: String,
    },
    /// The owner invites someone by address, with what's shared with the group: syncs first,
    /// finds the account (as the share dialog: without user discovery, a contact of this user's),
    /// refuses someone in the group or invited already, checks the key (a changed one ends with
    /// [`Outcome::KeyChanged`] unless `trusted_fingerprint` is exactly its fingerprint now) and
    /// trusts a new one on first use. Nobody with that address: [`Outcome::NoAccount`].
    Invite {
        /// The time.
        now: i64,
        /// The group.
        group: String,
        /// Their address.
        email: String,
        /// The fingerprint of the [`Outcome::KeyChanged`] the user looked at and trusts.
        #[serde(default)]
        trusted_fingerprint: Option<String>,
    },
    /// The owner invites an address with no account here by email: the group invitation goes out
    /// once its account is ready (`invitePendingToGroup`).
    InviteByEmail {
        /// The time.
        now: i64,
        /// The group.
        group: String,
        /// The address.
        email: String,
        /// The language of the email (`en` or `de`).
        #[serde(default)]
        locale: Option<String>,
    },
    /// The owner withdraws an invitation by email.
    WithdrawPending {
        /// The time.
        now: i64,
        /// The group.
        group: String,
        /// The invitation by email ([`Pending::id`]).
        pending: String,
    },
    /// The owner takes someone out of the group, or withdraws their invitation; syncs after.
    Remove {
        /// The time.
        now: i64,
        /// The group.
        group: String,
        /// The person.
        user: String,
    },
    /// The owner hands the group to one of its members.
    MakeOwner {
        /// The time.
        now: i64,
        /// The group.
        group: String,
        /// The member.
        user: String,
    },
    /// The owner ends the group: what's shared through it stays shared with the same people.
    End {
        /// The time.
        now: i64,
        /// The group.
        group: String,
    },
    /// The lists and areas this user owns that are shared with the group and can go to its
    /// owner (`ownedInGroup`), for the leave dialog: [`Outcome::Owned`].
    Owned {
        /// The time.
        now: i64,
        /// The group.
        group: String,
    },
    /// Leaves a group, the lists in `hand_over` handed to its owner first; syncs after.
    Leave {
        /// The time.
        now: i64,
        /// The group.
        group: String,
        /// Lists of [`Outcome::Owned`] to hand to the group's owner.
        #[serde(default)]
        hand_over: Vec<String>,
    },
    /// Shares a list or area with everyone in a group (the share sheet's Add, `shareWithGroup`):
    /// syncs, notes it with the server, then invites the group's people not in it yet whose
    /// key this user's devices take (the one they know, or a first one on first use; a changed
    /// key isn't taken: that person is left out); syncs after.
    Share {
        /// The time.
        now: i64,
        /// The group.
        group: String,
        /// The list or area.
        list: String,
        /// To look only (`viewer`, TZUZD20X); none: to change it. A server that can't note it
        /// refuses with `look_only_unsupported`: nobody was invited then.
        #[serde(default)]
        role: Option<Role>,
    },
    /// The list's owner says what a group's people may do in it, and in the lists inside it that
    /// are shared with the group (`setGroupRole`, TZUZD20X); syncs after.
    SetRole {
        /// The time.
        now: i64,
        /// The group.
        group: String,
        /// The list or area.
        list: String,
        /// The role.
        role: Role,
    },
    /// The list's owner stops sharing it with a group (`unshareFromGroup`): who had it only
    /// through the group leaves it; syncs after.
    Unshare {
        /// The time.
        now: i64,
        /// The group.
        group: String,
        /// The list or area.
        list: String,
    },
    /// Says yes to an invitation to a group ([`Waiting::invitations`]): joins the group and every
    /// list the invitation carries at once (`acceptGroupInvitation`); syncs after. The invitation
    /// as the server has it now must still be the one shown: for the same group, else
    /// [`Outcome::Gone`]; from keys of exactly `expected_fingerprint`, and a changed key only when
    /// the user was warned (`key_changed`), else it fails with `key_changed`. Nothing is taken,
    /// trusted or joined then.
    AcceptInvitation {
        /// The time.
        now: i64,
        /// The invitation ([`Invitation::id`]).
        invite: String,
        /// The group it was shown for.
        group: String,
        /// The fingerprint shown ([`Invitation::from`]'s).
        expected_fingerprint: String,
        /// The changed-key warning was shown.
        #[serde(default)]
        key_changed: bool,
    },
    /// Says no to an invitation to a group.
    DeclineInvitation {
        /// The time.
        now: i64,
        /// The invitation.
        invite: String,
    },
    /// Says yes to a request to join someone's group (a server without user discovery,
    /// `acceptGroupRequest`), with the checks of sharing's `AcceptRequest`: the group is joined
    /// without asking again once that person's invitation comes.
    AcceptRequest {
        /// The time.
        now: i64,
        /// The request.
        request: String,
        /// The group it was shown for.
        group: String,
        /// Whom the request shown was from (their id).
        from: String,
        /// Their address as shown.
        #[serde(default)]
        email: Option<String>,
        /// The fingerprint shown.
        expected_fingerprint: String,
        /// The changed-key warning was shown.
        #[serde(default)]
        key_changed: bool,
    },
    /// Says no to a request to join someone's group.
    DeclineRequest {
        /// The time.
        now: i64,
        /// The request.
        request: String,
    },
}

impl Event {
    fn now(&self) -> i64 {
        match self {
            Self::Load { now, .. }
            | Self::Create { now, .. }
            | Self::Rename { now, .. }
            | Self::Invite { now, .. }
            | Self::InviteByEmail { now, .. }
            | Self::WithdrawPending { now, .. }
            | Self::Remove { now, .. }
            | Self::MakeOwner { now, .. }
            | Self::End { now, .. }
            | Self::Owned { now, .. }
            | Self::Leave { now, .. }
            | Self::Share { now, .. }
            | Self::SetRole { now, .. }
            | Self::Unshare { now, .. }
            | Self::AcceptInvitation { now, .. }
            | Self::DeclineInvitation { now, .. }
            | Self::AcceptRequest { now, .. }
            | Self::DeclineRequest { now, .. } => *now,
        }
    }

    fn call(&self) -> Call {
        let (call, group) = match self {
            Self::Load { .. } => (CallKind::Load, None),
            Self::Create { .. } => (CallKind::Create, None),
            Self::Rename { group, .. } => (CallKind::Rename, Some(group)),
            Self::Invite { group, .. } => (CallKind::Invite, Some(group)),
            Self::InviteByEmail { group, .. } => (CallKind::InviteByEmail, Some(group)),
            Self::WithdrawPending { group, .. } => (CallKind::WithdrawPending, Some(group)),
            Self::Remove { group, .. } => (CallKind::Remove, Some(group)),
            Self::MakeOwner { group, .. } => (CallKind::MakeOwner, Some(group)),
            Self::End { group, .. } => (CallKind::End, Some(group)),
            Self::Owned { group, .. } => (CallKind::Owned, Some(group)),
            Self::Leave { group, .. } => (CallKind::Leave, Some(group)),
            Self::Share { group, .. } => (CallKind::Share, Some(group)),
            Self::SetRole { group, .. } => (CallKind::SetRole, Some(group)),
            Self::Unshare { group, .. } => (CallKind::Unshare, Some(group)),
            Self::AcceptInvitation { group, .. } => (CallKind::AcceptInvitation, Some(group)),
            Self::DeclineInvitation { .. } => (CallKind::DeclineInvitation, None),
            Self::AcceptRequest { group, .. } => (CallKind::AcceptRequest, Some(group)),
            Self::DeclineRequest { .. } => (CallKind::DeclineRequest, None),
        };
        Call {
            call,
            group: group.cloned(),
            ask: match self {
                Self::Load { ask, .. } => *ask,
                _ => None,
            },
            list: match self {
                Self::Share { list, .. }
                | Self::SetRole { list, .. }
                | Self::Unshare { list, .. } => Some(list.clone()),
                _ => None,
            },
            invite: match self {
                Self::AcceptInvitation { invite: id, .. }
                | Self::DeclineInvitation { invite: id, .. }
                | Self::AcceptRequest { request: id, .. }
                | Self::DeclineRequest { request: id, .. } => Some(id.clone()),
                _ => None,
            },
        }
    }
}

/// Which event a [`GroupsOp::Done`] is for.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum CallKind {
    /// [`Event::Load`]
    Load,
    /// [`Event::Create`]
    Create,
    /// [`Event::Rename`]
    Rename,
    /// [`Event::Invite`]
    Invite,
    /// [`Event::InviteByEmail`]
    InviteByEmail,
    /// [`Event::WithdrawPending`]
    WithdrawPending,
    /// [`Event::Remove`]
    Remove,
    /// [`Event::MakeOwner`]
    MakeOwner,
    /// [`Event::End`]
    End,
    /// [`Event::Owned`]
    Owned,
    /// [`Event::Leave`]
    Leave,
    /// [`Event::Share`]
    Share,
    /// [`Event::SetRole`]
    SetRole,
    /// [`Event::Unshare`]
    Unshare,
    /// [`Event::AcceptInvitation`]
    AcceptInvitation,
    /// [`Event::DeclineInvitation`]
    DeclineInvitation,
    /// [`Event::AcceptRequest`]
    AcceptRequest,
    /// [`Event::DeclineRequest`]
    DeclineRequest,
}

impl CallKind {
    /// Whether this call changes the groups (the screen asks for them again once it went
    /// through).
    #[must_use]
    pub const fn changes(self) -> bool {
        !matches!(self, Self::Load | Self::Owned)
    }

    /// Whether this call answers an invitation or a request of [`Waiting`].
    #[must_use]
    pub const fn answers(self) -> bool {
        matches!(
            self,
            Self::AcceptInvitation
                | Self::DeclineInvitation
                | Self::AcceptRequest
                | Self::DeclineRequest
        )
    }
}

/// Which event a [`GroupsOp::Done`] is for, and its group.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Call {
    /// The event.
    pub call: CallKind,
    /// The group it was about, if one.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub group: Option<String>,
    /// [`Event::Load`]'s `ask`.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub ask: Option<u32>,
    /// The list or area it was about ([`Event::Share`], [`Event::SetRole`], [`Event::Unshare`]).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub list: Option<String>,
    /// The invitation or request it answered ([`CallKind::answers`]).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub invite: Option<String>,
}

/// An invitation to a group that waits for the user's answer.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Invitation {
    /// Its id ([`Event::AcceptInvitation`], [`Event::DeclineInvitation`]).
    pub id: String,
    /// The group.
    pub group: String,
    /// The group's name; none when it can't be opened here (it can only be declined then).
    pub name: Option<String>,
    /// Who sent it.
    pub from: Sender,
    /// Their key against the contact this user's devices keep (read only).
    pub key_status: KeyState,
    /// How many areas and lists come with it.
    pub lists: usize,
}

/// What waits for this user's answer about groups.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Waiting {
    /// The invitations, in the server's order.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub invitations: Vec<Invitation>,
    /// The requests to join someone's group (a server without user discovery), each one's
    /// `space_id` the group's id: those waiting, and those accepted whose invitation hasn't come.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub requests: Vec<Request>,
}

/// Someone in a group, or invited to it, as the server lists them (without their keys).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Person {
    /// Their id.
    pub id: String,
    /// Their address, if the server gives it.
    pub email: Option<String>,
    /// The user whose agent this is, for an agent.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub agent_of: Option<String>,
}

/// An area or list shared with a group.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Space {
    /// The list.
    pub id: String,
    /// The group's people only look at it (TZUZD20X).
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    pub looks: bool,
}

/// An invitation to a group by email that waits for an account.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Pending {
    /// Its id ([`Event::WithdrawPending`]).
    pub id: String,
    /// The address.
    pub email: String,
    /// How the invitation goes out (`email` or `admin`).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub via: Option<String>,
}

/// A group as this user sees it.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Group {
    /// Its id.
    pub id: String,
    /// Its owner's id.
    pub owner: String,
    /// Its name; none when it can't be opened here.
    pub name: Option<String>,
    /// Who is in it, in the server's order.
    pub members: Vec<Person>,
    /// Who is invited.
    pub invited: Vec<Person>,
    /// What's shared with it.
    pub spaces: Vec<Space>,
    /// The invitations by email (the owner's).
    pub pending: Vec<Pending>,
}

/// A list of [`Outcome::Owned`].
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct OwnedList {
    /// The list or area.
    pub id: String,
    /// Its name (empty: "Untitled").
    pub name: String,
}

/// How a groups flow ended.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(
    tag = "outcome",
    rename_all = "camelCase",
    rename_all_fields = "camelCase"
)]
pub enum Outcome {
    /// [`Event::Load`]: the groups, in the server's order.
    Groups {
        /// The groups.
        groups: Vec<Group>,
    },
    /// [`Event::Create`]: the new group.
    Created {
        /// Its id.
        id: String,
    },
    /// [`Event::Invite`]: the person is invited.
    Invited {
        /// Their id.
        user_id: String,
    },
    /// [`Event::Invite`]: nobody here has that address (as far as this user may know):
    /// [`Event::InviteByEmail`] can invite it.
    NoAccount {
        /// The address, lower-cased.
        email: String,
        /// The server finds people by email, as it said when asked for this address
        /// ([`sharing::invite_modes`]; `GroupPage.svelte`'s `discovery`).
        #[cfg(feature = "screens")]
        discovery: bool,
        /// How the server invites them, as it said when asked for this address
        /// (`ShareInviteNew.svelte`'s `mode`).
        #[cfg(feature = "screens")]
        invites: sharing::InviteMode,
    },
    /// [`Event::Invite`]: the person's key is not the one remembered: send it again with
    /// `trustedFingerprint` once the user compared and agrees.
    KeyChanged {
        /// Their id.
        user_id: String,
        /// Their address.
        email: Option<String>,
        /// The fingerprint of their keys now.
        fingerprint: String,
    },
    /// [`Event::InviteByEmail`]: the address was invited.
    InvitedByEmail {
        /// How the invitation goes out (`email` or `admin`).
        via: Option<String>,
    },
    /// [`Event::InviteByEmail`]: the server can't invite by email (open sign-up without SMTP).
    NoMail,
    /// [`Event::Owned`]: the lists the user may hand to the group's owner as they leave.
    Owned {
        /// In the group's order.
        lists: Vec<OwnedList>,
    },
    /// [`Event::Leave`]: this user left; the lists whose hand-over failed stayed theirs.
    Left {
        /// Those lists.
        kept: Vec<String>,
    },
    /// Any other change went through.
    Done,
    /// The invitation or request answered is gone (withdrawn, expired, answered on another
    /// device), or the invitation is for another group now: nothing was joined.
    Gone,
    /// It failed. Codes of its own: `not_open`, `no_such_group`, `empty_name`, `already_member`,
    /// `group_full`, `no_such_list` ([`Event::Share`]), `unreadable` and `key_changed` (the
    /// answers: the invitation doesn't open here; its key isn't the one shown), plus the server's (`email_unconfirmed`,
    /// `too_many_attempts`, …).
    Failed(Failure),
}

/// The groups' notifications.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(tag = "op", rename_all = "camelCase", rename_all_fields = "camelCase")]
pub enum GroupsOp {
    /// An event's flow ended.
    Done {
        /// The event.
        call: Call,
        /// How.
        result: Outcome,
    },
}

/// Handles an event: starts its flow on the host's executor, behind an `Open` in progress, and
/// runs it as far as it goes.
pub fn update(sharing: &sharing::State, host: &mut Host, event: Event, fx: &mut Effects<'_>) {
    host.set_now(event.now());
    let call = event.call();
    let bridge = host.bridge();
    let flows = sharing.flows();
    host.spawn_with_engine(move |engine| async move {
        let result = match engine {
            None => Outcome::Failed(Failure::code("not_open")),
            Some(engine) => {
                let s = flows.sharer(engine, &bridge);
                let result = if call.call.answers() {
                    // Not alongside the housekeeping or an ask, which join and read them too.
                    let _held = flows.hold().await;
                    let result = answer(&s, event).await;
                    // Whatever came of it: the invitations screen's next ask goes to the server.
                    flows.forget_shares();
                    result
                } else {
                    run(&s, event).await
                }
                .unwrap_or_else(Outcome::Failed);
                for message in s.api.warnings.take() {
                    bridge.tell(Effect::Sharing(sharing::SharingOp::Warn { message }));
                }
                result
            }
        };
        bridge.tell(Effect::Groups(GroupsOp::Done { call, result }));
    });
    host.run_tasks(fx);
}

/// `packages/client`'s `groupsApi`, over the core's server calls.
struct Server<'a>(&'a Api);

impl Server<'_> {
    async fn ok(&self, method: Method, path: &str, body: &Value) -> Result<(), EngineError> {
        self.0
            .ok(method, path, Some(body))
            .await
            .map(drop)
            .map_err(Failure::into_engine)
    }
}

impl GroupsApi for Server<'_> {
    /// The answer of `POST /groups/:id/pending`; none: the server can't send email (`no_mail`).
    type Pending = Option<Value>;

    async fn create(&self, id: &str, sealed: &str) -> Result<(), EngineError> {
        self.ok(
            Method::Post,
            "/groups",
            &json!({ "id": id, "sealed": sealed }),
        )
        .await
    }

    async fn rename(&self, group_id: &str, names: &[(String, String)]) -> Result<(), EngineError> {
        let names: Vec<Value> = names
            .iter()
            .map(|(user, sealed)| json!({ "user": user, "sealed": sealed }))
            .collect();
        let path = format!("/groups/{}/names", enc(group_id));
        self.ok(Method::Put, &path, &json!({ "names": names }))
            .await
    }

    async fn accept_invite(&self, invite_id: &str) -> Result<bool, EngineError> {
        let path = format!("/groups/invites/{}/accept", enc(invite_id));
        let (status, json) = self
            .0
            .fetch(Method::Post, &path, None)
            .await
            .map_err(Failure::into_engine)?;
        match status {
            200..300 => Ok(true),
            404 => Ok(false),
            _ => Err(Failure::of(status, &json).into_engine()),
        }
    }

    async fn invite(
        &self,
        group_id: &str,
        to: &str,
        sealed: &str,
        shares: &[(String, String)],
    ) -> Result<(), EngineError> {
        let shares: Vec<Value> = shares
            .iter()
            .map(|(space, sealed)| json!({ "spaceId": space, "sealed": sealed }))
            .collect();
        let path = format!("/groups/{}/invites", enc(group_id));
        let body = json!({ "to": to, "sealed": sealed, "shares": shares });
        self.ok(Method::Post, &path, &body).await
    }

    async fn remove(&self, group_id: &str, user_id: &str) -> Result<(), EngineError> {
        let path = format!("/groups/{}/members/{}", enc(group_id), enc(user_id));
        self.0
            .ok(Method::Delete, &path, None)
            .await
            .map(drop)
            .map_err(Failure::into_engine)
    }

    async fn link(
        &self,
        space_id: &str,
        group_id: &str,
        role: LinkRole,
    ) -> Result<LinkRole, EngineError> {
        link_group(self.0, space_id, group_id, role).await
    }

    async fn unlink(&self, space_id: &str, group_id: &str) -> Result<(), EngineError> {
        let path = format!("/spaces/{}/groups/{}", enc(space_id), enc(group_id));
        self.0
            .ok(Method::Delete, &path, None)
            .await
            .map(drop)
            .map_err(Failure::into_engine)
    }

    async fn set_role(
        &self,
        space_id: &str,
        group_id: &str,
        role: SpaceRole,
    ) -> Result<(), EngineError> {
        let path = format!("/spaces/{}/groups/{}", enc(space_id), enc(group_id));
        self.0
            .ok(Method::Put, &path, Some(&json!({ "role": role })))
            .await
            .map(drop)
            .map_err(Failure::into_engine)
    }

    async fn invite_pending(
        &self,
        group_id: &str,
        email: &str,
        locale: Option<&str>,
    ) -> Result<Option<Value>, EngineError> {
        let mut body = serde_json::Map::new();
        body.insert("email".into(), json!(email));
        if let Some(locale) = locale {
            body.insert("locale".into(), json!(locale));
        }
        let path = format!("/groups/{}/pending", enc(group_id));
        let (status, json) = self
            .0
            .fetch(Method::Post, &path, Some(&Value::Object(body)))
            .await
            .map_err(Failure::into_engine)?;
        if (200..300).contains(&status) {
            return Ok(Some(json));
        }
        if json.get("error").and_then(Value::as_str) == Some("no_mail") {
            return Ok(None);
        }
        Err(Failure::of(status, &json).into_engine())
    }

    async fn withdraw_pending(&self, group_id: &str, pending_id: &str) -> Result<(), EngineError> {
        let path = format!("/groups/{}/pending/{}", enc(group_id), enc(pending_id));
        let (status, json) = self
            .0
            .fetch(Method::Delete, &path, None)
            .await
            .map_err(Failure::into_engine)?;
        match status {
            200..300 | 404 => Ok(()),
            _ => Err(Failure::of(status, &json).into_engine()),
        }
    }
}

fn items<'a>(json: &'a Value, field: &str) -> &'a [Value] {
    json.get(field)
        .and_then(Value::as_array)
        .map_or(&[], Vec::as_slice)
}

fn text(json: &Value, field: &str) -> Option<String> {
    json.get(field).and_then(Value::as_str).map(str::to_owned)
}

fn person_of(json: &Value) -> GroupPerson {
    GroupPerson {
        user: user_of(json),
        agent_of: text(json, "agentOf"),
    }
}

/// A group of `GET /groups`, as the kernel reads it; and how its invitations by email go out.
fn group_of(json: &Value) -> (GroupInfo, Vec<Option<String>>) {
    let pending = items(json, "pending");
    let info = GroupInfo {
        id: text(json, "id").unwrap_or_default(),
        owner: text(json, "owner").unwrap_or_default(),
        sealed: text(json, "sealed").unwrap_or_default(),
        sealed_by: json.get("sealedBy").filter(|b| b.is_object()).map(user_of),
        members: items(json, "members").iter().map(person_of).collect(),
        invited: items(json, "invited")
            .iter()
            .map(|i| GroupInvited {
                person: person_of(i),
                invite_id: text(i, "inviteId").unwrap_or_default(),
            })
            .collect(),
        spaces: items(json, "spaces")
            .iter()
            .map(|s| GroupSpace {
                id: text(s, "id").unwrap_or_default(),
                added_by: text(s, "addedBy"),
                role: s.get("role").and_then(role_of),
                missing: items(s, "missing")
                    .iter()
                    .filter_map(|m| m.as_str().map(str::to_owned))
                    .collect(),
            })
            .collect(),
        pending: pending
            .iter()
            .map(|p| PendingInvite {
                id: text(p, "id").unwrap_or_default(),
                email: text(p, "email").unwrap_or_default(),
                invited_by: text(p, "invitedBy").unwrap_or_default(),
                user: p.get("user").filter(|u| u.is_object()).map(user_of),
            })
            .collect(),
    };
    (info, pending.iter().map(|p| text(p, "via")).collect())
}

/// An invitation to a group of `GET /groups`, as the kernel reads it.
fn invite_of(json: &Value) -> GroupInvite {
    GroupInvite {
        id: text(json, "id").unwrap_or_default(),
        group_id: text(json, "groupId").unwrap_or_default(),
        from: user_of(json.get("from").unwrap_or(&Value::Null)),
        sealed: text(json, "sealed").unwrap_or_default(),
        shares: shares_from(items(json, "shares")),
    }
}

/// What `GET /groups` has for this user to answer: the invitations and the requests (a server
/// without groups has none).
async fn fetch_waiting(api: &Api) -> Result<GroupsResponse, Failure> {
    let (status, json) = api.fetch(Method::Get, "/groups", None).await?;
    match status {
        200..300 => Ok(waiting_of(&json)),
        404 => Ok(GroupsResponse::default()),
        _ => Err(Failure::of(status, &json)),
    }
}

fn waiting_of(json: &Value) -> GroupsResponse {
    GroupsResponse {
        groups: Vec::new(),
        invites: items(json, "invites").iter().map(invite_of).collect(),
        requests: requests_from(items(json, "requests"), "groupId"),
    }
}

/// What joining the invitations the user said yes to already came to.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq)]
struct Joined {
    /// Groups joined.
    joined: u32,
    /// At least one is gone or was joined: what the server lists changed.
    changed: bool,
    /// At least one couldn't be joined now: tried again after the next sync.
    failed: bool,
}

/// Joins the invitations the user said yes to already (a request they accepted), as the web's
/// `syncGroups`: only those the kernel's `expectedGroupInvitation` says so of. One that fails
/// keeps none of the others back.
async fn join_expected(s: &CoreSharer, invites: &[GroupInvite], now: i64) -> Joined {
    let server = Server(&s.api);
    let mut out = Joined::default();
    for inv in invites {
        let name = open_group_name(&s.engine, &inv.sealed, &inv.from.public_key, &inv.group_id);
        match expected_group_invitation(&s.engine, inv, name.as_deref(), now).await {
            Ok(true) => {}
            Ok(false) => continue,
            Err(_) => {
                out.failed = true;
                continue;
            }
        }
        match join_expected_group(&s.engine, &server, inv).await {
            Ok(joined) => {
                out.joined += u32::from(joined);
                out.changed = true;
            }
            Err(_) => out.failed = true,
        }
    }
    out
}

/// What an ask of the invitations screen found out about groups ([`receive`]).
pub(crate) struct Received {
    /// What waits for an answer.
    pub(crate) waiting: Waiting,
    /// Groups joined without asking: their lists come with a sync.
    pub(crate) joined: u32,
    /// Everything was tried: nothing left to do before the shares change.
    pub(crate) whole: bool,
}

/// The invitations and requests about groups that wait for this user, for the invitations screen
/// (the web's `syncGroups`, up to its keeping in step): those they said yes to already are joined
/// first, the rest is read again and shown; one that couldn't be joined is among them.
///
/// # Errors
/// The server's (`GET /groups`), the engine's: what waits isn't known then.
pub(crate) async fn receive(s: &CoreSharer, now: i64) -> Result<Received, Failure> {
    let mut res = fetch_waiting(&s.api).await?;
    let done = join_expected(s, &res.invites, now).await;
    if done.changed {
        res = fetch_waiting(&s.api).await?;
    }
    let names = read_groups(&s.engine, &res).invitations;
    let mut invitations = Vec::with_capacity(res.invites.len());
    let mut whole = !done.failed;
    let epoch = sharing::identity_epoch(s).await?;
    for (inv, name) in res.invites.iter().zip(names) {
        // Not checked: left out (no Accept that would trust a key unseen), asked again.
        let Some(key_status) = sharing::shown_key(s, &inv.from, epoch).await else {
            whole = false;
            continue;
        };
        invitations.push(Invitation {
            id: inv.id.clone(),
            group: inv.group_id.clone(),
            name,
            from: sharing::sender_of(&inv.from),
            key_status,
            lists: inv.shares.len(),
        });
    }
    Ok(Received {
        waiting: Waiting {
            invitations,
            requests: sharing::requests_of(s, &res.requests).await?,
        },
        joined: done.joined,
        whole,
    })
}

/// The answers to an invitation to a group or a request to join one ([`CallKind::answers`]).
async fn answer(s: &CoreSharer, event: Event) -> Result<Outcome, Failure> {
    match event {
        Event::AcceptInvitation {
            invite,
            group,
            expected_fingerprint,
            key_changed,
            ..
        } => accept_invitation(s, &invite, &group, &expected_fingerprint, key_changed).await,
        Event::DeclineInvitation { invite, .. } => {
            let path = format!("/groups/invites/{}", enc(&invite));
            let (status, json) = s.api.fetch(Method::Delete, &path, None).await?;
            match status {
                // Gone already (declined on another device, withdrawn): what the user wanted.
                200..300 | 404 => Ok(Outcome::Done),
                _ => Err(Failure::of(status, &json)),
            }
        }
        Event::AcceptRequest {
            now,
            request,
            group,
            from,
            email,
            expected_fingerprint,
            key_changed,
        } => {
            let shown = ShownRequest {
                id: &request,
                fingerprint: &expected_fingerprint,
                from: &from,
                email: email.as_deref(),
                space_id: &group,
                key_changed,
            };
            let found = open_request(s, &request).await?;
            Ok(
                match sharing::accept_found_request(s, now, found, &shown).await? {
                    sharing::Outcome::RequestGone => Outcome::Gone,
                    _ => Outcome::Done,
                },
            )
        }
        Event::DeclineRequest { request, .. } => {
            let found = open_request(s, &request).await?;
            // (Gone already: what the user wanted.)
            sharing::decline_found_request(s, found).await?;
            Ok(Outcome::Done)
        }
        _ => Err(Failure::code("not_an_answer")),
    }
}

/// The request to join a group `id` as the server has it now, not answered yet.
async fn open_request(
    s: &CoreSharer,
    id: &str,
) -> Result<Option<ensydo_kernel::share_requests::ShareRequest>, Failure> {
    let waiting = fetch_waiting(&s.api).await?;
    Ok(waiting
        .requests
        .into_iter()
        .find(|r| r.id == id && !r.accepted))
}

/// [`Event::AcceptInvitation`]'s flow: the invitation the server has now, checked against what the
/// user saw (the server can't swap its group or its keys between the row and the yes), then the
/// kernel's `acceptGroupInvitation`. Nothing is vouched for: the user compared no code. A changed
/// key is taken only by the code the user was warned about.
async fn accept_invitation(
    s: &CoreSharer,
    invite: &str,
    group: &str,
    expected_fingerprint: &str,
    key_changed: bool,
) -> Result<Outcome, Failure> {
    let invites = fetch_waiting(&s.api).await?.invites;
    let Some(inv) = invites
        .iter()
        .find(|i| i.id == invite && i.group_id == group)
    else {
        return Ok(Outcome::Gone);
    };
    let from = &inv.from;
    let fingerprint = fingerprint_of(&from.public_key, from.kem_public_key.as_deref());
    if fingerprint.is_empty() || fingerprint != expected_fingerprint {
        return Err(Failure::code("key_changed"));
    }
    if open_group_name(&s.engine, &inv.sealed, &from.public_key, &inv.group_id).is_none() {
        return Err(Failure::code("unreadable"));
    }
    let trusted = key_changed.then_some(expected_fingerprint);
    if !accept_group_invitation(&s.engine, &Server(&s.api), inv, false, trusted)
        .await
        .map_err(account_failure)?
    {
        return Ok(Outcome::Gone);
    }
    // The group's lists come with this sync.
    sync_after(s).await;
    Ok(Outcome::Done)
}

/// The groups this user is in (`GET /groups`), with how each one's invitations by email go out.
async fn fetch(api: &Api) -> Result<Vec<(GroupInfo, Vec<Option<String>>)>, Failure> {
    let json = api.ok(Method::Get, "/groups", None).await?;
    Ok(items(&json, "groups").iter().map(group_of).collect())
}

/// One group, as the server has it now.
async fn group(api: &Api, id: &str) -> Result<GroupInfo, Failure> {
    fetch(api)
        .await?
        .into_iter()
        .map(|(g, _)| g)
        .find(|g| g.id == id)
        .ok_or_else(|| Failure::code("no_such_group"))
}

/// A group's name as sealed for this user, opened.
fn name_of(engine: &Engine, g: &GroupInfo) -> Option<String> {
    g.sealed_by
        .as_ref()
        .and_then(|by| open_group_name(engine, &g.sealed, &by.public_key, &g.id))
}

fn person(p: &GroupPerson) -> Person {
    Person {
        id: p.user.id.clone(),
        email: p.user.email.clone(),
        agent_of: p.agent_of.clone(),
    }
}

/// What the screen gets of a group.
fn shown(g: &GroupInfo, name: Option<String>, via: &[Option<String>]) -> Group {
    Group {
        id: g.id.clone(),
        owner: g.owner.clone(),
        name,
        members: g.members.iter().map(person).collect(),
        invited: g.invited.iter().map(|i| person(&i.person)).collect(),
        spaces: g
            .spaces
            .iter()
            .map(|s| Space {
                id: s.id.clone(),
                looks: s.role == Some(SpaceRole::Viewer),
            })
            .collect(),
        pending: g
            .pending
            .iter()
            .zip(via.iter().cloned().chain(std::iter::repeat(None)))
            .map(|(p, via)| Pending {
                id: p.id.clone(),
                email: p.email.clone(),
                via,
            })
            .collect(),
    }
}

fn engine_failure(err: &EngineError) -> Failure {
    match err {
        EngineError::Other(m) if m == LOOK_ONLY_REFUSED => Failure::code(LOOK_ONLY_REFUSED),
        _ => Failure::from_engine(err),
    }
}

/// A conflict the server gives no code of its own: the web's `AlreadyMemberError`.
fn already_member(f: Failure) -> Failure {
    if f.code == "http_409" {
        Failure {
            status: Some(409),
            ..Failure::code("already_member")
        }
    } else {
        f
    }
}

/// Syncs after a change that moves people in or out of lists (the web's `app.syncNow()`); a
/// failed sync is the next one's.
async fn sync_after(s: &CoreSharer) {
    let _ = s.engine.sync().await;
}

#[expect(
    clippy::cast_precision_loss,
    reason = "a time in ms is well inside f64's exact integers"
)]
fn ms(now: i64) -> f64 {
    now as f64
}

#[expect(
    clippy::too_many_lines,
    reason = "one arm per event, each a call or two"
)]
async fn run(s: &CoreSharer, event: Event) -> Result<Outcome, Failure> {
    let now = event.now();
    let api = &s.api;
    let server = Server(api);
    match event {
        Event::Load { .. } => {
            let mut groups = fetch(api).await?;
            // Someone this user invited by email has an account now: the group invitation
            // goes out (the web's `syncGroups`).
            let waiting = groups.iter().any(|(g, _)| {
                g.owner == s.me
                    && g.pending
                        .iter()
                        .any(|p| p.user.is_some() && p.invited_by == s.me)
            });
            if waiting {
                let lists = lists_of(s).await?;
                let named: Vec<(GroupInfo, Option<String>)> = groups
                    .iter()
                    .map(|(g, _)| (g.clone(), name_of(&s.engine, g)))
                    .collect();
                if complete_pending_group_invites(s, &server, &lists, &named, ms(now)).await > 0 {
                    groups = fetch(api).await?;
                }
            }
            let res = GroupsResponse {
                groups: groups.iter().map(|(g, _)| g.clone()).collect(),
                ..GroupsResponse::default()
            };
            let names = read_groups(&s.engine, &res).groups;
            Ok(Outcome::Groups {
                groups: groups
                    .iter()
                    .zip(names)
                    .map(|((g, via), name)| shown(g, name, via))
                    .collect(),
            })
        }
        Event::Create { name, .. } => {
            let name = name.trim();
            if name.is_empty() {
                return Err(Failure::code("empty_name"));
            }
            let id = create_group(&s.engine, &server, name)
                .await
                .map_err(|e| engine_failure(&e))?;
            Ok(Outcome::Created { id })
        }
        Event::Rename {
            group: id, name, ..
        } => {
            let name = name.trim();
            if name.is_empty() {
                return Err(Failure::code("empty_name"));
            }
            let g = group(api, &id).await?;
            rename_group(&s.engine, &server, &g, name)
                .await
                .map_err(|e| engine_failure(&e))?;
            Ok(Outcome::Done)
        }
        Event::Invite {
            group: id,
            email,
            trusted_fingerprint,
            ..
        } => {
            invite(
                s,
                &server,
                &id,
                email.trim(),
                trusted_fingerprint.as_deref(),
            )
            .await
        }
        Event::InviteByEmail {
            group: id,
            email,
            locale,
            ..
        } => {
            let sent = invite_pending_to_group(
                &s.engine,
                &server,
                &id,
                email.trim(),
                locale.as_deref(),
                ms(now),
            )
            .await
            .map_err(|e| already_member(engine_failure(&e)))?;
            Ok(match sent {
                Some(json) => Outcome::InvitedByEmail {
                    via: text(&json, "via"),
                },
                None => Outcome::NoMail,
            })
        }
        Event::WithdrawPending {
            group: id, pending, ..
        } => {
            let g = group(api, &id).await?;
            match g.pending.iter().find(|p| p.id == pending) {
                Some(p) => withdraw_pending_from_group(&s.engine, &server, &id, &pending, &p.email)
                    .await
                    .map_err(|e| engine_failure(&e))?,
                // Gone meanwhile (another device): nothing to note.
                None => server
                    .withdraw_pending(&id, &pending)
                    .await
                    .map_err(|e| engine_failure(&e))?,
            }
            Ok(Outcome::Done)
        }
        Event::Remove {
            group: id, user, ..
        } => {
            server
                .remove(&id, &user)
                .await
                .map_err(|e| engine_failure(&e))?;
            sync_after(s).await;
            Ok(Outcome::Done)
        }
        Event::MakeOwner {
            group: id, user, ..
        } => {
            let path = format!("/groups/{}/owner", enc(&id));
            api.ok(Method::Post, &path, Some(&json!({ "to": user })))
                .await?;
            Ok(Outcome::Done)
        }
        Event::End { group: id, .. } => {
            api.ok(Method::Delete, &format!("/groups/{}", enc(&id)), None)
                .await?;
            sync_after(s).await;
            Ok(Outcome::Done)
        }
        Event::Owned { group: id, .. } => {
            let g = group(api, &id).await?;
            let owned = owned_in_group(s, &g)
                .await
                .map_err(|e| engine_failure(&e))?;
            let lists = lists_of(s).await?;
            Ok(Outcome::Owned {
                lists: owned
                    .into_iter()
                    .map(|id| OwnedList {
                        name: lists
                            .iter()
                            .find(|l| l.id == id)
                            .map(|l| l.name.clone())
                            .unwrap_or_default(),
                        id,
                    })
                    .collect(),
            })
        }
        Event::Leave {
            group: id,
            hand_over,
            ..
        } => {
            let g = group(api, &id).await?;
            let lists = lists_of(s).await?;
            let kept = leave_group(s, &server, &lists, &g, &hand_over)
                .await
                .map_err(|e| sharing_failure(&e))?;
            sync_after(s).await;
            Ok(Outcome::Left { kept })
        }
        Event::Share {
            group: id,
            list,
            role,
            ..
        } => {
            let g = group(api, &id).await?;
            let lists = lists_of(s).await?;
            let list = lists
                .iter()
                .find(|l| l.id == list)
                .ok_or_else(|| Failure::code("no_such_list"))?;
            share_with_group(s, &server, &lists, list, &g, role.map(Into::into))
                .await
                .map_err(|e| engine_failure(&e))?;
            sync_after(s).await;
            Ok(Outcome::Done)
        }
        Event::SetRole {
            group: id,
            list,
            role,
            ..
        } => {
            let g = group(api, &id).await?;
            let lists = every_list_of(s).await?;
            set_group_role(s, &server, &lists, &list, &g, role.into())
                .await
                .map_err(|e| engine_failure(&e))?;
            sync_after(s).await;
            Ok(Outcome::Done)
        }
        Event::Unshare {
            group: id, list, ..
        } => {
            server
                .unlink(&list, &id)
                .await
                .map_err(|e| engine_failure(&e))?;
            sync_after(s).await;
            Ok(Outcome::Done)
        }
        event @ (Event::AcceptInvitation { .. }
        | Event::DeclineInvitation { .. }
        | Event::AcceptRequest { .. }
        | Event::DeclineRequest { .. }) => answer(s, event).await,
    }
}

/// The shares as the housekeeping's groups step last saw them ([`keep_in_step_when_changed`]):
/// whose, the pull's shares tag with the user's spaces, and when.
#[derive(Debug, Clone, PartialEq, Eq)]
pub(crate) struct Seen {
    me: String,
    key: Option<String>,
    at: i64,
    /// How often in a row a group the user said yes to couldn't be joined (0: all is done).
    failed: u32,
}

/// Joins that failed this often in a row wait [`JOIN_PAUSE_MS`] before the next try.
const JOIN_TRIES: u32 = 3;
const JOIN_PAUSE_MS: i64 = 5 * 60_000;

/// Whether the groups step is due (the web's `syncGroups(sharesChanged)`, which runs when
/// `receiveChangedShares` fetched the shares again, or before the groups were first fetched):
/// never run for this user, no shares tag, another tag or other spaces, or an hour since
/// (`SHARES_RECHECK_MS`). One that couldn't join a group is due after the next sync, and once that
/// failed [`JOIN_TRIES`] times every few minutes: a join that never works mustn't ask the server
/// after every sync.
fn due(seen: Option<&Seen>, me: &str, key: Option<&str>, now: i64) -> bool {
    match seen {
        Some(seen) if seen.me == me && key.is_some() && seen.key.as_deref() == key => {
            let pause = match seen.failed {
                0 => ensydo_kernel::account::SHARES_RECHECK_MS,
                1..JOIN_TRIES => 0,
                _ => JOIN_PAUSE_MS,
            };
            now.saturating_sub(seen.at) >= pause
        }
        _ => true,
    }
}

/// [`keep_in_step`] when it's [`due`]; a run that worked is noted in `seen`, a failed one is
/// tried again after the next sync, and so is one that couldn't join a group the user said yes
/// to (with a pause when it keeps failing). Returns how many invitations went out and groups were joined.
pub(crate) async fn keep_in_step_when_changed(
    s: &CoreSharer,
    seen: &RefCell<Option<Seen>>,
    now: i64,
) -> u32 {
    let key = match (s.engine.shares_tag().await, s.engine.spaces().await) {
        (Ok(Some(tag)), Ok(spaces)) => {
            let mut ids: Vec<String> = spaces.into_iter().map(|sp| sp.id).collect();
            ids.sort();
            Some(format!("{tag}|{}", ids.join(",")))
        }
        _ => None,
    };
    if !due(seen.borrow().as_ref(), &s.me, key.as_deref(), now) {
        return 0;
    }
    match keep_in_step(s, now).await {
        Ok((sent, whole)) => {
            let before = seen
                .borrow()
                .as_ref()
                .filter(|b| b.me == s.me)
                .map(|b| b.failed);
            let failed = if whole {
                0
            } else {
                before.unwrap_or(0).saturating_add(1)
            };
            *seen.borrow_mut() = Some(Seen {
                me: s.me.clone(),
                key,
                at: now,
                failed,
            });
            sent
        }
        Err(_) => 0,
    }
}

/// The groups' part of the sharing housekeeping after a sync (the web's `syncGroups`): the groups
/// joined whose invitation the user said yes to already ([`join_expected`]), the
/// invitations by email that can go out now (`completePendingGroupInvites`), and the lists
/// shared with a group kept in step with its people (`keepGroupsInStep`: someone who joined the
/// group later is invited, by the list's owner, whoever shared it with the group or the group's
/// owner). Returns how many invitations went out and groups were joined, and whether every group
/// to join was.
///
/// # Errors
/// The server's (`GET /groups`), the engine's.
pub(crate) async fn keep_in_step(s: &CoreSharer, now: i64) -> Result<(u32, bool), Failure> {
    let json = s.api.ok(Method::Get, "/groups", None).await?;
    // Before the groups are looked at: this may be the user's first one.
    let done = join_expected(s, &waiting_of(&json).invites, now).await;
    let groups = if done.changed {
        fetch(&s.api).await?
    } else {
        items(&json, "groups").iter().map(group_of).collect()
    };
    if groups.is_empty() {
        return Ok((done.joined, !done.failed));
    }
    let server = Server(&s.api);
    let lists = lists_of(s).await?;
    let named: Vec<(GroupInfo, Option<String>)> = groups
        .iter()
        .map(|(g, _)| (g.clone(), name_of(&s.engine, g)))
        .collect();
    let completed = complete_pending_group_invites(s, &server, &lists, &named, ms(now)).await;
    let groups = if completed > 0 {
        fetch(&s.api).await?.into_iter().map(|(g, _)| g).collect()
    } else {
        named.into_iter().map(|(g, _)| g).collect::<Vec<_>>()
    };
    let sent = keep_groups_in_step(s, &server, &lists, &groups)
        .await
        .map_err(|e| engine_failure(&e))?;
    Ok((done.joined + completed + sent, !done.failed))
}

/// `GroupPage.svelte`'s `add` and `invite`, with `inviteToGroup`.
async fn invite(
    s: &CoreSharer,
    server: &Server<'_>,
    id: &str,
    email: &str,
    trusted_fingerprint: Option<&str>,
) -> Result<Outcome, Failure> {
    // The lists shared with the group must be on the server first (the web's `syncNow`).
    s.engine.sync().await.map_err(|e| engine_failure(&e))?;
    let user = match user_for(s, email).await? {
        sharing::Found::User(user) => user,
        #[cfg_attr(
            not(feature = "screens"),
            expect(unused_variables, reason = "the modes are read only with screens")
        )]
        sharing::Found::Nobody(info) => {
            #[cfg(feature = "screens")]
            let (discovery, invites) = sharing::invite_modes(info.as_ref());
            return Ok(Outcome::NoAccount {
                email: email.to_lowercase(),
                #[cfg(feature = "screens")]
                discovery,
                #[cfg(feature = "screens")]
                invites,
            });
        }
    };
    let g = group(&s.api, id).await?;
    let taken = g
        .members
        .iter()
        .chain(g.invited.iter().map(|i| &i.person))
        .any(|p| p.user.id == user.id);
    if taken {
        return Err(Failure::code("already_member"));
    }
    // Trust on first use; only a changed key asks (YodAdst8), and is trusted only as the user saw
    // it (both keys, by their fingerprint).
    let status = if user.public_key.is_empty() {
        KeyStatus::New
    } else {
        check_key(&s.engine, &user)
            .await
            .map_err(|e| sharing_failure(&e.into()))?
            .status
    };
    let fingerprint = fingerprint_of(&user.public_key, user.kem_public_key.as_deref());
    if status == KeyStatus::Changed
        && (fingerprint.is_empty() || trusted_fingerprint != Some(fingerprint.as_str()))
    {
        return Ok(Outcome::KeyChanged {
            user_id: user.id,
            email: user.email,
            fingerprint,
        });
    }
    if status != KeyStatus::Known {
        trust_contact(&s.engine, &user, false)
            .await
            .map_err(|e| sharing_failure(&e.into()))?;
    }
    let lists = lists_of(s).await?;
    let name = name_of(&s.engine, &g);
    invite_to_group(s, server, &lists, &g, name.as_deref(), &user)
        .await
        .map_err(|e| already_member(sharing_failure(&e)))?;
    Ok(Outcome::Invited { user_id: user.id })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_groups_step_runs_again_only_when_the_shares_changed_or_an_hour_went_by() {
        let seen = Seen {
            me: "u1".into(),
            key: Some("t1|a,b".into()),
            at: 1_000,
            failed: 0,
        };
        assert!(due(None, "u1", Some("t1|a,b"), 1_000), "never run");
        assert!(
            !due(Some(&seen), "u1", Some("t1|a,b"), 2_000),
            "nothing changed"
        );
        assert!(
            due(Some(&seen), "u1", Some("t2|a,b"), 2_000),
            "the shares changed"
        );
        assert!(
            due(Some(&seen), "u1", Some("t1|a"), 2_000),
            "the spaces changed"
        );
        assert!(
            due(Some(&seen), "u2", Some("t1|a,b"), 2_000),
            "another account"
        );
        assert!(due(Some(&seen), "u1", None, 2_000), "no tag yet");
        let hour = ensydo_kernel::account::SHARES_RECHECK_MS;
        assert!(due(Some(&seen), "u1", Some("t1|a,b"), 1_000 + hour));
    }

    #[test]
    fn a_group_that_cant_be_joined_is_tried_after_every_sync_then_every_few_minutes() {
        let after = |failed, ms, key| {
            let seen = Seen {
                me: "u1".into(),
                key: Some("t1|a".into()),
                at: 1_000,
                failed,
            };
            due(Some(&seen), "u1", Some(key), 1_000 + ms)
        };
        assert!(after(1, 0, "t1|a"));
        assert!(after(JOIN_TRIES - 1, 0, "t1|a"));
        assert!(!after(JOIN_TRIES, JOIN_PAUSE_MS - 1, "t1|a"));
        assert!(after(JOIN_TRIES, JOIN_PAUSE_MS, "t1|a"));
        assert!(after(JOIN_TRIES, 0, "t2|a"), "the shares changed");
    }

    #[test]
    fn a_group_of_the_server_reads_with_its_people_spaces_and_pending() {
        let (g, via) = group_of(&json!({
            "id": "g1", "owner": "u1", "sealed": "s", "sealedBy": null,
            "members": [{ "id": "u1", "email": "a@x", "publicKey": "pk", "kemPublicKey": null,
                          "agentOf": null }],
            "invited": [{ "id": "u2", "email": "b@x", "publicKey": "pk2", "inviteId": "i1" }],
            "spaces": [{ "id": "l1", "addedBy": "u1", "missing": ["u3"] }],
            "pending": [{ "id": "p1", "email": "c@x", "invitedBy": "u1", "user": null,
                          "via": "email" }],
        }));
        assert_eq!(g.id, "g1");
        assert!(g.sealed_by.is_none());
        assert_eq!(g.members[0].user.public_key, "pk");
        assert_eq!(g.invited[0].invite_id, "i1");
        assert_eq!(g.spaces[0].missing, ["u3"]);
        assert_eq!(g.pending[0].invited_by, "u1");
        let out = shown(&g, Some("Family".into()), &via);
        assert_eq!(out.pending[0].via.as_deref(), Some("email"));
        assert_eq!(out.invited[0].id, "u2");
        assert_eq!(out.name.as_deref(), Some("Family"));
    }

    #[test]
    fn only_changes_ask_for_the_groups_again() {
        assert!(!CallKind::Load.changes());
        assert!(!CallKind::Owned.changes());
        assert!(CallKind::Leave.changes());
        assert!(CallKind::Rename.changes());
    }
}
