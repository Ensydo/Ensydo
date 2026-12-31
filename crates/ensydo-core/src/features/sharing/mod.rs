//! The sharing flows: inviting people to a list (by account or by email), the members and
//! their roles, removing someone, handing a list over, leaving one, receiving and answering
//! invitations, and the housekeeping after a sync. Mirrors the web's `ShareDialog.svelte`
//! (`add`, `userFor`, `invite`, `remove`, `handOver`), `app/sharing.svelte.ts` (`#sync`,
//! `accept`, `decline`) and `nesting.ts`, `packages/client`'s `sharingApi` for the server calls,
//! all on the kernel's `nesting.rs`, `account.rs` and `sharing.rs`, which do the work: nothing
//! of them is written again here.
//!
//! Like the account flows these are futures on the core's executor
//! ([`crate::features::sync::Host`]), except that they need the open engine: a flow waits for an
//! `Open` in progress and fails with `not_open` when there is none. Their server calls are
//! [`crate::ServerOp::Fetch`] requests ([`crate::features::account::api::Api`]), their reads and
//! writes of records the engine's [`crate::StorageOp`]s. Each ends with one notification,
//! [`SharingOp::Done`], holding its [`Outcome`].
//!
//! Where the TS sources of each flow are:
//!
//! | Event | TS |
//! |---|---|
//! | [`Event::RegisterIdentity`] | `registerIdentity` (`account.ts`) |
//! | [`Event::Invite`] | `ShareDialog.svelte` `add`, `userFor` (with its contact fallback) and `invite`, with `inviteToList` |
//! | [`Event::Contacts`] | `listContacts` (`sharing.ts`); with `screens`, `ShareDialog.svelte`'s `getInstanceInfo` (`discovery`, `shareInvites`) and `app.nameOf` for each |
//! | [`Event::InviteByEmail`], [`Event::WithdrawInvite`] | `api.ts` `invitePending`, `withdrawPending` |
//! | [`Event::Members`] | `api.ts` `getMembers` |
//! | [`Event::SetRole`], [`Event::Remove`], [`Event::MakeOwner`], [`Event::Leave`] | `nesting.ts` `setRole`, `removeFromList`, `makeOwner`, `leaveList` |
//! | [`Event::ReceiveShares`] | `receiveShares` (`account.ts`) |
//! | [`Event::TakeKeys`] | none: the native app's background sync |
//! | [`Event::Accept`], [`Event::Decline`] | `SharingState.accept` and `decline` |
//! | [`Event::Refresh`] | `SharingState.#sync`, the parts the kernel has |
//! | [`Event::UpdateProfile`] | `ProfileSettings.svelte` `save`, `show`, `picked`, `ask-name.svelte.ts` `saveName`, with `updateProfile` in the stored profile space (a native app's makes it first when there's none) |
//! | `Event::AcceptRequest`, `Event::DeclineRequest` (feature `screens`) | `ShareRequests.svelte` `answer`, `SharingState.acceptRequest` and `declineRequest`, with `acceptShareRequest` and `declineShareRequest` |
//! | `Event::InviteAgent` (feature `screens`) | `ShareDialog.svelte` `addAgent`, `agents.svelte.ts` `asUser`, with `trustContact` and `inviteToList` |
//! | `Event::SyncProfile` (native apps) | `Profiles.sync` (`app/profiles.svelte.ts`), after every sync: `profile.rs` |
//!
//! **Which lists:** the flows that walk the lists inside a list (`inviteToList`, `setRole`,
//! `removeFromList`, `makeOwner`, `leaveList`, the housekeeping) get them from the records the
//! core's store holds: [`project`] over the lists' own records and this user's placements
//! ([`ensydo_kernel::nesting::lists_view_records`]: the order and nesting of lists come from
//! those alone, so no task is read), then
//! [`ensydo_kernel::nesting::nested_lists_of`], which walks the view's ordered `lists` as the web
//! does (`view.lists`: the active lists, so an archived or trashed one isn't shared along).
//! Taking someone out, a new role, handing on and leaving walk every list instead
//! ([`every_nested_list_of`]): an archived or trashed one keeps its members and its key.
//!
//! **A changed key is trusted only as the user saw it:** [`Outcome::KeyChanged`] carries the key
//! (and its fingerprint) the server gave; [`Event::Invite`] comes back with that fingerprint as
//! `trusted_fingerprint`, and the flow trusts the key only when the server's keys now have
//! exactly that fingerprint, else it ends with [`Outcome::KeyChanged`] for the current ones. The
//! fingerprint covers both keys, so a swapped KEM key (the one the list key is sealed to) under
//! the same signing key asks again too. [`Event::Accept`] with `verified` vouches for the
//! sender's keys only when their fingerprint is the `expected_fingerprint` the user compared (the
//! invitation's [`Sender::fingerprint`]); else it fails with `key_changed`.
//!
//! **One housekeeping flow at a time:** [`Event::Refresh`], [`Event::ReceiveShares`],
//! [`Event::TakeKeys`] and [`Event::Accept`] each hold one lock for the whole flow, so they run one after the other, as
//! the web chains `#sync` (770coNuj). The others (invitations, roles, members) don't wait.
//!
//! **The members cache:** [`State::members`] keeps the last [`Outcome::Members`] of each list for
//! the members screen. A flow that changes who is in a list or what they may do (invite, invite
//! by email, withdraw, role, remove, hand over, leave) drops the list's entry once it succeeded,
//! so the screen asks [`Event::Members`] again; it never shows a stale list. A list the server
//! doesn't know yet (404) has just this user: [`Event::Members`] gives it empty, as the web's
//! `load()` does.
//!
//! Share requests (a server without user discovery) are native only (feature `screens`): the
//! invitations screen's [`Event::ReceiveShares`] brings them, `Event::AcceptRequest` and
//! `Event::DeclineRequest` answer them on the kernel's `share_requests.rs`.
//!
//! **After a sync** (feature `screens`): the native core runs `#sync` itself
//! (`screens::housekeeping`: [`Event::Refresh`] after each sync, the profile's
//! [`Event::SyncProfile`] and the invitations screen's [`Event::ReceiveShares`]; asked for in
//! that order, but the gate isn't FIFO, so only that they never overlap is sure, and any order
//! is safe). That last one asks the server only when the pull says the shares changed
//! (`receiveChangedShares`); one sent without an `ask` always does.

mod profile;
pub mod sharer;

use std::cell::{Cell, RefCell};
use std::collections::BTreeMap;
use std::rc::Rc;

use ensydo_kernel::account::{
    AccountApi as _, AccountError, ReceiveOptions, ShareKind, join_list, receive_shares,
    register_identity,
};
use ensydo_kernel::groups::LOOK_ONLY_REFUSED;
use ensydo_kernel::nesting::{
    NestedList, NestingState, RemoveError, Sharer as _, complete_pending_invites,
    confirm_key_versions, ensure_owners, every_nested_list_of, invite_to_list, invited_done,
    leave_list, make_owner, nested_lists_of, note_invited, reencrypt_lists, rekey_lists,
    remove_from_list, resend_invites, set_role, still_in_lists, take_list_keys, take_new_keys,
};
use ensydo_kernel::sharing::{
    KeyStatus, SharingError, check_key, list_contacts, peek_key, trust_contact, update_profile,
};
use ensydo_kernel::sync::gate::Lock;
use ensydo_kernel::sync::storage::StorageAdapter as _;
use ensydo_kernel::sync::transport::{Method, encode_uri_component as enc};
use ensydo_kernel::view::{Record, ViewData, ViewOptions, project};
use ensydo_types::protocol::{SpaceKind, SpaceRole};
use indexmap::IndexMap;
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};

use self::sharer::{CoreSharer, encode_query};
use crate::boundary::Effect;
use crate::feature::Effects;
use crate::features::account::api::{Api, Failure, user_of};
use crate::features::sync::{Engine, Host, host::Bridge};

/// The role an invitation or a change gives (the owner is made by [`Event::MakeOwner`]).
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Role {
    /// May only read (6p0xZrPZ).
    Viewer,
    /// May write.
    Editor,
}

impl From<Role> for SpaceRole {
    fn from(role: Role) -> Self {
        match role {
            Role::Viewer => Self::Viewer,
            Role::Editor => Self::Editor,
        }
    }
}

/// What the shell asks of sharing. Each carries the time (ms).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(
    tag = "event",
    rename_all = "camelCase",
    rename_all_fields = "camelCase"
)]
pub enum Event {
    /// Registers this user's public keys with the server (`registerIdentity`): before the first
    /// invitation is sent or received (the server shows a share only to keys older than it).
    RegisterIdentity {
        /// The time.
        now: i64,
    },
    /// Invites a person with an account to a list (and the lists inside it): syncs first (the
    /// list must be on the server), finds the account, refuses one that is a member already,
    /// checks the key (a changed one ends with [`Outcome::KeyChanged`] unless `trusted_fingerprint`
    /// is exactly the fingerprint of the keys the server gives now) and trusts a new one on first use.
    Invite {
        /// The time.
        now: i64,
        /// The list.
        list: String,
        /// The person's email.
        email: String,
        /// Read only (`viewer`) or `editor`; none: the server's default, an editor.
        #[serde(default)]
        role: Option<Role>,
        /// The fingerprint of the [`Outcome::KeyChanged`] the user looked at and wants to invite
        /// anyway: trusted only while the server's keys still have that fingerprint.
        #[serde(default)]
        trusted_fingerprint: Option<String>,
    },
    /// Invites an address that has no account here (`api.invitePending`): notes it first (the
    /// web's `noteInvited`, so the list's keys reach them once their account is ready), then the
    /// server emails them a sign-up link.
    InviteByEmail {
        /// The time.
        now: i64,
        /// The list.
        list: String,
        /// The address.
        email: String,
        /// The language of the email (`en` or `de`).
        #[serde(default)]
        locale: Option<String>,
        /// To look only (`viewer`, TZUZD20X); none: to change it. A server that can't note it
        /// refuses with `look_only_unsupported`, and the invitation is withdrawn.
        #[serde(default)]
        role: Option<Role>,
    },
    /// The owner changes what someone invited by email may do ([`Pending::id`], TZUZD20X).
    SetInviteRole {
        /// The time.
        now: i64,
        /// The list.
        list: String,
        /// The pending invitation.
        pending: String,
        /// The new role.
        role: Role,
    },
    /// Withdraws an invitation by email ([`Pending::id`]).
    WithdrawInvite {
        /// The time.
        now: i64,
        /// The list.
        list: String,
        /// The pending invitation.
        pending: String,
    },
    /// A list's members, invitations and invitations by email.
    Members {
        /// The time.
        now: i64,
        /// The list.
        list: String,
    },
    /// Makes someone in a list (and in the lists inside it that this user owns) an editor or a
    /// viewer.
    SetRole {
        /// The time.
        now: i64,
        /// The list.
        list: String,
        /// The member.
        user: String,
        /// Their new role.
        role: Role,
    },
    /// Removes someone from a list this user owns (or withdraws their invitation), and from the
    /// lists inside it; the lists they were in get new keys.
    Remove {
        /// The time.
        now: i64,
        /// The list.
        list: String,
        /// The person.
        user: String,
    },
    /// Hands a list this user owns to another member; this user stays as an editor.
    MakeOwner {
        /// The time.
        now: i64,
        /// The list.
        list: String,
        /// The member.
        user: String,
    },
    /// Leaves a list someone shared with this user, and the lists inside it.
    Leave {
        /// The time.
        now: i64,
        /// The list.
        list: String,
    },
    /// This user's contacts (`listContacts`): whom the web suggests when the server has no user
    /// discovery.
    Contacts {
        /// The time.
        now: i64,
    },
    /// After a sync with the app closed: stores the new key versions of this user's lists, brings
    /// in what's written under them and says so in the lists ([`take_list_keys`]). Nothing else of
    /// [`Event::ReceiveShares`], which the open app sends.
    TakeKeys {
        /// The time.
        now: i64,
    },
    /// After a sync: stores new key versions and profiles, joins what needs no answer, and
    /// returns the invitations that wait for one.
    ReceiveShares {
        /// The time.
        now: i64,
        /// Which ask of the invitations screen this is, given back in [`Call::ReceiveShares`]:
        /// an answer started for an account signed out meanwhile is dropped by it.
        #[serde(default, skip_serializing_if = "Option::is_none")]
        ask: Option<u32>,
    },
    /// Joins a list somebody shared (an invitation of [`Outcome::Received`]); the shell syncs
    /// after it, which brings the list.
    Accept {
        /// The time.
        now: i64,
        /// The share.
        share_id: String,
        /// The user compared the fingerprints of the sender's key.
        #[serde(default)]
        verified: bool,
        /// The fingerprint of the sender's keys as the user saw it ([`Sender::fingerprint`], the
        /// invitation row's `fingerprint`): when given, the share's keys must still have exactly
        /// that fingerprint, else `key_changed` (the server can't swap them between what was
        /// shown and what is joined). With `verified` it must be given.
        #[serde(default)]
        expected_fingerprint: Option<String>,
        /// The list the user saw it was for (the invitation row's `spaceId`): when given, the
        /// share must still be for it, else `share_gone`.
        #[serde(default, skip_serializing_if = "Option::is_none")]
        space_id: Option<String>,
    },
    /// Declines an invitation.
    Decline {
        /// The time.
        now: i64,
        /// The share.
        share_id: String,
    },
    /// The housekeeping after a sync: owners, new keys, rekeys, invitations by email that can go
    /// out now, lists shared with a group kept in step with its people (`screens`), key versions.
    Refresh {
        /// The time.
        now: i64,
    },
    /// Changes this user's own profile, what the people they share lists with see
    /// (`updateProfile`): in their profile space, the one the stored spaces name (kind `profile`,
    /// theirs), with its key on this device; else `no_profile` (never a key of its own: one
    /// minted here would be a second version 1). Works offline.
    UpdateProfile {
        /// The time.
        now: i64,
        /// The fields to change ([`PROFILE_FIELDS`]), each a text or `null` (none): `name` and
        /// `initials` are trimmed (`initials` upper-cased), and empty is none, as the web saves
        /// them.
        changes: serde_json::Map<String, Value>,
    },
    /// Adds one of this user's agents to a list (the share dialog's "Your agents"): syncs first
    /// (the list must be on the server), then takes the agent as the user whose keys are derived
    /// from its master key kept in this user's space (`getAgent`, `deriveIdentity`,
    /// `deriveKemIdentity`), only if the server lists it as this user's agent with that same
    /// public key (`agents.asUser`: the server can't swap in its own), else `no_key`; trusts those
    /// keys as verified (`trustContact(user, true)`) and invites it to the list and the lists
    /// inside it (`inviteToList`, the server's default role). Refuses one that is a member
    /// already.
    InviteAgent {
        /// The time.
        now: i64,
        /// The list.
        list: String,
        /// The agent's user id.
        agent: String,
    },
    /// This user's profile space made if there's none yet (its key minted only once a pull has
    /// listed the space empty), and its key sent to the people they share lists with (and taken
    /// from those they don't): the web's `Profiles.sync`, after every sync that reached the
    /// server (the core sends it itself). See `profile.rs`.
    SyncProfile {
        /// The time.
        now: i64,
    },
    /// Says yes to a share request (`ShareRequests.svelte`'s Accept, `acceptShareRequest`): the
    /// request as the server has it now must still be what the user saw: from the same person
    /// (`from`, `email`) with keys of exactly `expected_fingerprint` (the security code shown),
    /// else `key_changed`; for the same list, else `share_gone`; and its key may only be a
    /// changed one when the user was warned (`key_changed`), else `key_changed`. Nothing is
    /// trusted, noted or answered then. Else the kernel trusts that key (unless it's known
    /// already), notes the list to join when that person's invitation sealed by it comes, and
    /// tells the server.
    AcceptRequest {
        /// The time.
        now: i64,
        /// The request.
        request_id: String,
        /// The fingerprint shown ([`Request::from`]'s).
        expected_fingerprint: String,
        /// Whom the request shown was from (their id).
        from: String,
        /// Their address as shown.
        #[serde(default)]
        email: Option<String>,
        /// The list the request shown was for.
        space_id: String,
        /// The changed-key warning was shown.
        #[serde(default)]
        key_changed: bool,
    },
    /// Says no to a share request (`declineShareRequest`).
    DeclineRequest {
        /// The time.
        now: i64,
        /// The request.
        request_id: String,
    },
}

/// The fields of a profile [`Event::UpdateProfile`] changes (`ProfileValues`), in the order it
/// writes them.
pub const PROFILE_FIELDS: [&str; 4] = ["name", "initials", "color", "avatar"];

impl Event {
    fn now(&self) -> i64 {
        match self {
            Self::RegisterIdentity { now }
            | Self::Invite { now, .. }
            | Self::InviteByEmail { now, .. }
            | Self::WithdrawInvite { now, .. }
            | Self::SetInviteRole { now, .. }
            | Self::Members { now, .. }
            | Self::SetRole { now, .. }
            | Self::Remove { now, .. }
            | Self::MakeOwner { now, .. }
            | Self::Leave { now, .. }
            | Self::Contacts { now }
            | Self::ReceiveShares { now, .. }
            | Self::Accept { now, .. }
            | Self::Decline { now, .. }
            | Self::Refresh { now }
            | Self::TakeKeys { now }
            | Self::UpdateProfile { now, .. } => *now,
            Self::InviteAgent { now, .. }
            | Self::AcceptRequest { now, .. }
            | Self::DeclineRequest { now, .. } => *now,
            Self::SyncProfile { now } => *now,
        }
    }

    fn call(&self) -> Call {
        match self {
            Self::RegisterIdentity { .. } => Call::RegisterIdentity,
            Self::Invite { list, email, .. } => Call::Invite {
                list: list.clone(),
                email: Some(email.clone()),
            },
            Self::InviteByEmail { list, email, .. } => Call::InviteByEmail {
                list: list.clone(),
                email: Some(email.clone()),
            },
            Self::WithdrawInvite { list, .. } => Call::WithdrawInvite { list: list.clone() },
            Self::SetInviteRole { list, .. } => Call::SetInviteRole { list: list.clone() },
            Self::Members { list, .. } => Call::Members { list: list.clone() },
            Self::SetRole { list, user, .. } => Call::SetRole {
                list: list.clone(),
                user: user.clone(),
            },
            Self::Remove { list, user, .. } => Call::Remove {
                list: list.clone(),
                user: user.clone(),
            },
            Self::MakeOwner { list, .. } => Call::MakeOwner { list: list.clone() },
            Self::Leave { list, .. } => Call::Leave { list: list.clone() },
            Self::Contacts { .. } => Call::Contacts,
            Self::ReceiveShares { ask, .. } => Call::ReceiveShares { ask: *ask },
            Self::Accept { share_id, .. } => Call::Accept {
                share_id: share_id.clone(),
            },
            Self::Decline { share_id, .. } => Call::Decline {
                share_id: share_id.clone(),
            },
            Self::Refresh { .. } => Call::Refresh,
            Self::TakeKeys { .. } => Call::TakeKeys,
            Self::UpdateProfile { .. } => Call::UpdateProfile,
            Self::InviteAgent { list, agent, .. } => Call::InviteAgent {
                list: list.clone(),
                agent: agent.clone(),
            },
            Self::SyncProfile { .. } => Call::SyncProfile,
            Self::AcceptRequest { request_id, .. } => Call::AcceptRequest {
                request_id: request_id.clone(),
            },
            Self::DeclineRequest { request_id, .. } => Call::DeclineRequest {
                request_id: request_id.clone(),
            },
        }
    }
}

/// Which event a [`SharingOp::Done`] is for.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(
    tag = "call",
    rename_all = "camelCase",
    rename_all_fields = "camelCase"
)]
pub enum Call {
    /// [`Event::RegisterIdentity`]
    RegisterIdentity,
    /// [`Event::Invite`]
    Invite {
        /// The list.
        list: String,
        /// Whom: their address (none for someone invited by the keys their lists know without
        /// one), so the shell knows which of its invitations ended.
        #[serde(default, skip_serializing_if = "Option::is_none")]
        email: Option<String>,
    },
    /// [`Event::InviteByEmail`]
    InviteByEmail {
        /// The list.
        list: String,
        /// The address invited.
        #[serde(default, skip_serializing_if = "Option::is_none")]
        email: Option<String>,
    },
    /// [`Event::WithdrawInvite`]
    WithdrawInvite {
        /// The list.
        list: String,
    },
    /// [`Event::SetInviteRole`]
    SetInviteRole {
        /// The list.
        list: String,
    },
    /// [`Event::Members`]
    Members {
        /// The list.
        list: String,
    },
    /// [`Event::SetRole`]
    SetRole {
        /// The list.
        list: String,
        /// The member.
        user: String,
    },
    /// [`Event::Remove`]
    Remove {
        /// The list.
        list: String,
        /// The person.
        user: String,
    },
    /// [`Event::MakeOwner`]
    MakeOwner {
        /// The list.
        list: String,
    },
    /// [`Event::Leave`]
    Leave {
        /// The list.
        list: String,
    },
    /// [`Event::Contacts`]
    Contacts,
    /// [`Event::ReceiveShares`]
    ReceiveShares {
        /// [`Event::ReceiveShares`]' `ask`.
        #[serde(default, skip_serializing_if = "Option::is_none")]
        ask: Option<u32>,
    },
    /// [`Event::Accept`]
    Accept {
        /// The share.
        share_id: String,
    },
    /// [`Event::Decline`]
    Decline {
        /// The share.
        share_id: String,
    },
    /// [`Event::Refresh`]
    Refresh,
    /// [`Event::TakeKeys`]
    TakeKeys,
    /// [`Event::UpdateProfile`]
    UpdateProfile,
    /// `Event::InviteAgent`
    InviteAgent {
        /// The list.
        list: String,
        /// The agent.
        agent: String,
    },
    /// [`Event::SyncProfile`]
    SyncProfile,
    /// `Event::AcceptRequest`
    AcceptRequest {
        /// The request.
        request_id: String,
    },
    /// `Event::DeclineRequest`
    DeclineRequest {
        /// The request.
        request_id: String,
    },
}

/// A contact: someone this user's devices remember (`Contact`, without the keys).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ContactInfo {
    /// Their id.
    pub user_id: String,
    /// Their email.
    pub email: String,
    /// The generation of identity keys the key pinned for them is of.
    pub key_epoch: u32,
    /// Their name as the share sheet's suggestions show it (`app.nameOf(userId, email)`): the
    /// profile's name they share, else their address's name.
    pub name: String,
}

/// How the server invites someone who has no account yet (`InstanceInfo.shareInvites`, the
/// web's `ShareInviteNew.svelte` `mode`).
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum InviteMode {
    /// `email`: they get a link to sign up.
    Email,
    /// `admin`: an invite-only server; its admin is asked to invite them.
    Admin,
    /// `null`: open sign-up without email; the user passes the server's address on.
    NoMail,
    /// Not said (an older server, or it couldn't be asked): it can't hold an invitation.
    Unknown,
}

/// What the share sheet reads of `/api/instance`'s answer (`None`: it couldn't be asked):
/// whether the server finds people by email (`info.discovery ?? true`, `true` when the request
/// fails) and how it invites someone without an account (`info.shareInvites`).
#[must_use]
pub fn invite_modes(info: Option<&Value>) -> (bool, InviteMode) {
    let discovery = discovery_of(info);
    let Some(info) = info else {
        return (true, InviteMode::Unknown);
    };
    let mode = match info.get("shareInvites") {
        Some(Value::Null) => InviteMode::NoMail,
        Some(Value::String(m)) if m == "email" => InviteMode::Email,
        Some(Value::String(m)) if m == "admin" => InviteMode::Admin,
        _ => InviteMode::Unknown,
    };
    (discovery, mode)
}

/// A member of a list, or someone invited to it.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Member {
    /// Their id.
    pub id: String,
    /// Their email, if the server gives it.
    pub email: Option<String>,
    /// Their X25519 public key (base64), for the fingerprint.
    pub public_key: String,
    /// Their X-Wing public key, once their app registered one: in the fingerprint too.
    #[serde(default)]
    pub kem_public_key: Option<String>,
    /// The user whose agent this is, for an agent.
    #[serde(default)]
    pub agent_of: Option<String>,
    /// `owner`, `editor` or `viewer`: an invitation's only when it is to read only.
    pub role: Option<SpaceRole>,
    /// `false` when they're in the list only through a group.
    pub direct: Option<bool>,
    /// The groups they're in it through.
    pub groups: Vec<String>,
    /// Who sent the invitation.
    pub invited_by: Option<String>,
    /// Their keys against what this user's devices remember (`peekKey`, as the web's `person()`
    /// asks it for each row): set by [`Event::Members`] for everyone with a key (the user's own
    /// row is `known`), none where nobody asked.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub key_status: Option<KeyState>,
}

/// An invitation by email that waits for an account.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Pending {
    /// Its id ([`Event::WithdrawInvite`]).
    pub id: String,
    /// The address.
    pub email: String,
    /// How the invitation goes out (`email` or `admin`).
    pub via: Option<String>,
    /// Who sent it.
    pub invited_by: Option<String>,
    /// The account with that address, once it's ready.
    pub user: Option<String>,
    /// To look only (TZUZD20X).
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    pub looks: bool,
}

/// Who sent an invitation.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Sender {
    /// Their id.
    pub id: String,
    /// Their email, if the server gives it.
    pub email: Option<String>,
    /// Their X25519 public key (base64), as the share carries it.
    pub public_key: String,
    /// Their X-Wing public key, if they registered one.
    pub kem_public_key: Option<String>,
    /// The fingerprint of both, to compare with the sender's own.
    pub fingerprint: String,
}

/// The sender's key against what this user's devices knew.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum KeyState {
    /// Never seen.
    New,
    /// As remembered.
    Known,
    /// Another key than the one remembered: warn.
    Changed,
}

impl From<KeyStatus> for KeyState {
    fn from(status: KeyStatus) -> Self {
        match status {
            KeyStatus::New => Self::New,
            KeyStatus::Known => Self::Known,
            KeyStatus::Changed => Self::Changed,
        }
    }
}

/// An invitation that waits for the user's answer.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Invitation {
    /// The share ([`Event::Accept`], [`Event::Decline`]).
    pub share_id: String,
    /// The list.
    pub space_id: String,
    /// The list's name, if the invitation opened and named it (a routine's: its name).
    pub name: Option<String>,
    /// To a list made for one routine.
    pub routine: bool,
    /// Who sent it.
    pub from: Sender,
    /// Their key against what this user's devices knew.
    pub key_status: KeyState,
    /// To read only.
    pub viewer: bool,
}

/// A share request (a server without user discovery, `ShareRequests.svelte`): someone invited
/// the user's confirmed address to a list and waits for the user's yes
/// ([`Event::AcceptRequest`], [`Event::DeclineRequest`]).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Request {
    /// The request's id.
    pub id: String,
    /// The list.
    pub space_id: String,
    /// Who asks, with the keys the server gives for them and their fingerprint.
    pub from: Sender,
    /// Their key against the contact this user's devices keep (read only, `shown_key_state`),
    /// for one not accepted yet; else `known`.
    pub key_status: KeyState,
    /// Said yes: the invitation comes once one of the inviter's devices is online.
    pub accepted: bool,
}

/// A list inside another one that someone removed from that one is still in.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct StillInList {
    /// The list's id.
    pub id: String,
    /// Its name.
    pub name: String,
    /// Its owner's id.
    pub owner_id: String,
    /// Its owner's name: their profile's, else their address's.
    pub owner: String,
}

/// How a sharing flow ended.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(
    tag = "outcome",
    rename_all = "camelCase",
    rename_all_fields = "camelCase"
)]
pub enum Outcome {
    /// The keys are registered.
    Registered,
    /// The person was invited to the list.
    Invited {
        /// Their id.
        user_id: String,
    },
    /// Nobody with an account (and a key) has that address: [`Event::InviteByEmail`] can invite it.
    NoAccount {
        /// The address.
        email: String,
        /// The server finds people by email, as it said when asked for this address
        /// ([`invite_modes`]).
        discovery: bool,
        /// How the server invites them, as it said when asked for this address.
        invites: InviteMode,
    },
    /// The person's key is not the one remembered: send the event again with
    /// `trustedFingerprint` set to `fingerprint` once the user has compared it and agrees.
    KeyChanged {
        /// Their id.
        user_id: String,
        /// Their X25519 public key (base64) now.
        public_key: String,
        /// Their X-Wing public key now, if they have one.
        kem_public_key: Option<String>,
        /// The fingerprint of both.
        fingerprint: String,
    },
    /// The address was invited by email.
    InvitedByEmail {
        /// How the invitation goes out (`email` or `admin`).
        via: Option<String>,
    },
    /// The server can't invite by email (open sign-up without SMTP).
    NoMail,
    /// The invitation by email is withdrawn.
    Withdrawn,
    /// A list's people.
    Members {
        /// Who is in it.
        members: Vec<Member>,
        /// Who is invited.
        invited: Vec<Member>,
        /// The invitations by email.
        pending: Vec<Pending>,
    },
    /// This user's contacts.
    Contacts {
        /// Those with an email, sorted by it.
        contacts: Vec<ContactInfo>,
        /// The server finds people by email ([`invite_modes`]): off, the share sheet suggests
        /// these contacts.
        discovery: bool,
        /// How the server invites someone without an account ([`invite_modes`]).
        invites: InviteMode,
    },
    /// The role changed.
    RoleSet,
    /// The person is out of the list (and the lists inside it).
    Removed {
        /// Whether they were a member of the list itself.
        was_member: bool,
        /// The lists inside it they're still in: only those lists' owners can take them out.
        #[serde(default, skip_serializing_if = "Vec::is_empty")]
        still_in: Vec<StillInList>,
    },
    /// The list is theirs.
    OwnerMade {
        /// How many lists inside it went along.
        along: u32,
    },
    /// This user left the list.
    Left,
    /// What came in.
    Received {
        /// Lists joined without asking.
        joined: u32,
        /// Keys were stored: the next sync brings the lists' new versions.
        got_keys: bool,
        /// Invitations waiting for an answer.
        invitations: Vec<Invitation>,
        /// Share requests (feature `screens`, from an ask of the invitations screen): those
        /// waiting for an answer, and those accepted whose invitation hasn't come yet.
        #[serde(default, skip_serializing_if = "Vec::is_empty")]
        requests: Vec<Request>,
        /// The invitations and requests about groups (from an ask of the invitations screen);
        /// none: not known (the server couldn't be asked).
        #[serde(default, skip_serializing_if = "Option::is_none")]
        groups: Option<crate::features::groups::Waiting>,
    },
    /// [`Event::TakeKeys`] is done.
    KeysTaken {
        /// How many lists got a new key version.
        lists: u32,
    },
    /// The list is joined; sync to bring it.
    Joined {
        /// The list.
        space_id: String,
    },
    /// The invitation is declined.
    Declined,
    /// [`Event::AcceptRequest`]: said yes; the list joins when the invitation comes.
    RequestAccepted,
    /// [`Event::DeclineRequest`] went through.
    RequestDeclined,
    /// [`Event::AcceptRequest`], [`Event::DeclineRequest`]: the request is gone (answered on
    /// another device, withdrawn or expired).
    RequestGone,
    /// This user's profile changed.
    ProfileUpdated {
        /// Their profile space.
        space_id: String,
    },
    /// This user's profile space is there, shared with whom it should be.
    ProfileSynced {
        /// Their profile space.
        space_id: String,
        /// Whether its profile record was made now.
        made: bool,
        /// The people its key went to now.
        shared: u32,
        /// The people taken out of it (no shared list with them any more).
        removed: u32,
    },
    /// The housekeeping is done: how many of each it did.
    Refreshed {
        /// Lists that got a new owner or a note of theirs.
        owners: u32,
        /// New key versions taken.
        new_keys: u32,
        /// Lists that got a new key because someone who held it went.
        rekeyed: u32,
        /// Read-only links sealed again (the list's key or people changed), or turned off
        /// (feature `screens`; else 0).
        links: u32,
        /// Invitations that went out (by email, sent again after an identity reset, and to people
        /// of a group a list is shared with), and groups joined that the user said yes to.
        invited: u32,
        /// Lists where this user said which key version they hold.
        confirmed: u32,
        /// Records marked to be re-encrypted under the newest key.
        reencrypted: u32,
    },
    /// It failed. Codes of its own: `not_open`, `already_member`, `share_gone`, `key_conflict`,
    /// `still_in_lists` (the message lists the lists), `no_such_list`, `no_kem_key`,
    /// `bad_share`, `bad_profile` ([`Event::UpdateProfile`]: a field it doesn't know, or not a
    /// text), `no_profile` ([`Event::UpdateProfile`]: this device holds no profile space with its
    /// key yet), `key_changed` ([`Event::Accept`]: the sender's key isn't the one compared, or
    /// isn't the one shown; `Event::AcceptRequest`: the request's keys aren't the ones shown),
    /// plus the server's (`email_unconfirmed`, `too_many_attempts`, …).
    Failed(Failure),
}

/// Sharing's notifications.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(tag = "op", rename_all = "camelCase", rename_all_fields = "camelCase")]
pub enum SharingOp {
    /// An event's flow ended.
    Done {
        /// The event.
        call: Call,
        /// How.
        result: Outcome,
    },
    /// What a flow told developers (`console.warn`: never content or keys).
    Warn {
        /// The message.
        message: String,
    },
}

/// The sharing feature's own state: what the kernel keeps per engine, and whether the keys
/// went to the server yet. Not in the model, since the flows share it.
#[derive(Default)]
pub struct State {
    nesting: Rc<NestingState>,
    registered: Rc<Cell<bool>>,
    /// The last [`Outcome::Members`] of each list ([`Event::Members`]), for the members screen;
    /// a list drops out when a flow changed its people (see the module doc) or the user left it.
    members: Rc<RefCell<BTreeMap<String, Outcome>>>,
    /// Held by [`Event::Refresh`], [`Event::ReceiveShares`], [`Event::TakeKeys`] and
    /// [`Event::Accept`] while they run.
    housekeeping: Rc<Lock>,
    /// The shares as the invitations screen's last ask fetched them ([`ChangedShares`]).
    shares_seen: Rc<RefCell<Option<ChangedShares>>>,
    /// The shares when the housekeeping's groups step last ran ([`crate::features::groups::Seen`]).
    groups_seen: Rc<RefCell<Option<crate::features::groups::Seen>>>,
    /// This user's profile space and whom its key went to ([`Event::SyncProfile`]).
    profile: Rc<RefCell<profile::Sent>>,
    /// The names of this user's contacts by id, as the profiles had them when the last
    /// [`Event::Contacts`] or [`Event::Remove`] was sent ([`State::set_names`]).
    names: Rc<RefCell<BTreeMap<String, String>>>,
}

/// The shares as an [`Event::ReceiveShares`] of the invitations screen (one with an `ask`) last
/// fetched them, as the web's `SharingState.sharesSeen`: the next ask goes to the server only
/// when a pull says they changed, the user's spaces did or an hour went by
/// (`receiveChangedShares`); else it ends with what the last one brought. For one account (the
/// engine's user); an answer to an invitation forgets it.
struct ChangedShares {
    /// Whose.
    me: String,
    /// The pull's tag and spaces then.
    seen: ensydo_kernel::account::SharesSeen,
    /// What that ask ended with: its invitations, no keys taken.
    received: Outcome,
}

impl State {
    /// The last [`Outcome::Members`] the server gave for `list`, if any was asked.
    #[must_use]
    pub fn members(&self, list: &str) -> Option<Outcome> {
        self.members.borrow().get(list).cloned()
    }

    /// The profile names (by user id) [`Event::Contacts`] names the contacts with, and
    /// [`Event::Remove`] the owners of the lists someone is still in; an empty or
    /// missing one is their address's name.
    pub(crate) fn set_names(&self, names: BTreeMap<String, String>) {
        *self.names.borrow_mut() = names;
    }

    /// The members kept, for [`move_members`] in another feature's task.
    pub(crate) fn kept_members(&self) -> Rc<RefCell<BTreeMap<String, Outcome>>> {
        Rc::clone(&self.members)
    }
}

/// The user ids a task moved into list `list` may stay assigned to: the web's
/// `app.membersOf(listId)` that `moveTree` hands `moveItem` (an assignee not among them is
/// dropped). A list the last pull didn't see shared (fewer than two people, as `refreshMembers`
/// skips it) has none, so it needs no server, offline and without an account. A shared one's
/// members are the ones a `Members` brought, else they're asked of the server first (and kept);
/// when that fails it's an error: a move never goes ahead without them.
///
/// # Errors
/// When the stored spaces can't be read, or a shared list's members can't be fetched.
pub(crate) async fn move_members(
    kept: &RefCell<BTreeMap<String, Outcome>>,
    engine: &Engine,
    bridge: &Rc<Bridge>,
    list: &str,
) -> Result<Vec<String>, String> {
    let spaces = engine.spaces().await.map_err(|e| e.to_string())?;
    if !spaces.iter().any(|s| s.id == list && s.members >= 2) {
        return Ok(Vec::new());
    }
    let known = kept.borrow().get(list).cloned();
    let people = match known {
        Some(o) => o,
        None => {
            let api = Api::new(Rc::clone(bridge));
            let fetched = members(&api, list).await;
            for message in api.warnings.take() {
                bridge.tell(Effect::Sharing(SharingOp::Warn { message }));
            }
            let fetched = fetched.map_err(|f| format!("the list's members: {}", f.code))?;
            kept.borrow_mut().insert(list.to_owned(), fetched.clone());
            fetched
        }
    };
    Ok(match people {
        Outcome::Members { members, .. } => members.into_iter().map(|m| m.id).collect(),
        _ => Vec::new(),
    })
}

impl std::fmt::Debug for State {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_struct("State")
            .field("registered", &self.registered.get())
            .finish_non_exhaustive()
    }
}

/// Handles an event: starts its flow on the host's executor, behind an `Open` in progress, and
/// runs it as far as it goes.
pub fn update(state: &State, host: &mut Host, event: Event, fx: &mut Effects<'_>) {
    host.set_now(event.now());
    let call = event.call();
    let bridge = host.bridge();
    let flows = state.flows();
    host.spawn_with_engine(move |engine| async move {
        let result = match engine {
            None => Outcome::Failed(Failure::code("not_open")),
            Some(engine) => flows.run(engine, &bridge, event).await,
        };
        bridge.tell(Effect::Sharing(SharingOp::Done { call, result }));
    });
    host.run_tasks(fx);
}

/// What another feature's flow needs to run sharing's flows on the open engine (a routine's
/// Share invites through them): the state the flows share, as [`update`] hands it to each.
#[derive(Clone)]
pub(crate) struct Flows {
    nesting: Rc<NestingState>,
    registered: Rc<Cell<bool>>,
    kept: Rc<RefCell<BTreeMap<String, Outcome>>>,
    gate: Rc<Lock>,
    shares_seen: Rc<RefCell<Option<ChangedShares>>>,
    groups_seen: Rc<RefCell<Option<crate::features::groups::Seen>>>,
    profile: Rc<RefCell<profile::Sent>>,
    names: Rc<RefCell<BTreeMap<String, String>>>,
}

impl State {
    /// The handle [`Flows::run`] runs a flow with.
    pub(crate) fn flows(&self) -> Flows {
        Flows {
            nesting: Rc::clone(&self.nesting),
            registered: Rc::clone(&self.registered),
            kept: Rc::clone(&self.members),
            gate: Rc::clone(&self.housekeeping),
            shares_seen: Rc::clone(&self.shares_seen),
            groups_seen: Rc::clone(&self.groups_seen),
            profile: Rc::clone(&self.profile),
            names: Rc::clone(&self.names),
        }
    }
}

impl Flows {
    /// The housekeeping's lock, for a flow it mustn't run alongside (a view link's change).
    pub(crate) async fn hold(&self) -> ensydo_kernel::sync::gate::Held<'_> {
        self.gate.lock().await
    }

    /// An invitation was answered: the invitations screen's next ask goes to the server.
    pub(crate) fn forget_shares(&self) {
        self.shares_seen.borrow_mut().take();
    }

    /// The sharer the flows work with, on `engine`.
    pub(crate) fn sharer(&self, engine: Rc<Engine>, bridge: &Rc<Bridge>) -> CoreSharer {
        CoreSharer {
            me: engine.personal_space().to_owned(),
            engine,
            state: Rc::clone(&self.nesting),
            api: Api::new(Rc::clone(bridge)),
        }
    }

    /// Runs `event`'s flow on the open engine to its end, as [`update`] does, telling its
    /// warnings and keeping (or dropping) the members it brought or changed; returns how it ended
    /// (the caller tells it).
    pub(crate) async fn run(
        &self,
        engine: Rc<Engine>,
        bridge: &Rc<Bridge>,
        event: Event,
    ) -> Outcome {
        let call = event.call();
        let s = self.sharer(engine, bridge);
        if let Event::ReceiveShares { now, ask: Some(_) } = event {
            let _held = self.gate.lock().await;
            let result = receive_changed(&s, &self.shares_seen, now)
                .await
                .unwrap_or_else(Outcome::Failed);
            self.after(&s, bridge, &call, &result);
            return result;
        }
        if let Event::Refresh { now } = event {
            let _held = self.gate.lock().await;
            let result = refresh(&s, &self.registered, now, Some(&self.groups_seen))
                .await
                .unwrap_or_else(Outcome::Failed);
            self.after(&s, bridge, &call, &result);
            return result;
        }
        let result = match event {
            Event::SyncProfile { .. } => {
                let _held = self.gate.lock().await;
                profile::sync(&s, &self.profile).await
            }
            Event::UpdateProfile { changes, .. } => {
                update_own_profile(&s, &changes, &self.profile, &self.gate).await
            }
            event => run(&s, &self.registered, &self.gate, &self.kept, event).await,
        }
        .unwrap_or_else(Outcome::Failed);
        let result = self.named(result);
        self.after(&s, bridge, &call, &result);
        result
    }

    /// Invites someone the user already shares a list with, by their id (the routine's Share,
    /// the web's `#invite`): the keys the server has for their address now when that account is
    /// theirs (their lists' copy may be from before they reset it), else the `known` keys their
    /// lists have, never another account's; then [`Event::Invite`] from its check of the key on,
    /// after a sync. No keys at all: `no_key`.
    pub(crate) async fn invite_member(
        &self,
        engine: Rc<Engine>,
        bridge: &Rc<Bridge>,
        list: &str,
        known: Member,
        role: Option<Role>,
    ) -> Outcome {
        let call = Call::Invite {
            list: list.to_owned(),
            email: known.email.clone(),
        };
        let s = self.sharer(engine, bridge);
        let result = async {
            s.engine
                .sync()
                .await
                .map_err(|e| Failure::from_engine(&e))?;
            let fresh = match &known.email {
                Some(email) => find_user(&s, email).await.ok().flatten(),
                None => None,
            };
            let user = match fresh.filter(|f| f.id == known.id) {
                Some(f) => f,
                None if !known.public_key.is_empty() => ensydo_kernel::sharing::UserInfo {
                    id: known.id.clone(),
                    email: known.email.clone(),
                    public_key: known.public_key.clone(),
                    kem_public_key: known.kem_public_key.clone(),
                },
                None => return Ok(Outcome::Failed(Failure::code("no_key"))),
            };
            invite_user(&s, list, user, role, None).await
        }
        .await
        .unwrap_or_else(Outcome::Failed);
        self.after(&s, bridge, &call, &result);
        result
    }

    /// `nestList` (the web's `nestInto`) on the open engine: list `id` into `parent` (an area or
    /// a list; `None`: no area), among the lists the store holds. Into a shared one, a list this
    /// user owns gets its `parent` and is shared with its people (offline: shared the next time);
    /// elsewhere only this user's placement changes. Its warnings are told, its kept members
    /// dropped (a move can share it).
    ///
    /// # Errors
    /// The engine's or the server's, as a message.
    pub(crate) async fn nest(
        &self,
        engine: Rc<Engine>,
        bridge: &Rc<Bridge>,
        id: &str,
        parent: Option<&str>,
    ) -> Result<(), String> {
        let s = self.sharer(engine, bridge);
        let done = async {
            let lists = lists_of(&s).await.map_err(|f| f.code)?;
            let list = lists
                .iter()
                .find(|l| l.id == id)
                .cloned()
                .unwrap_or_else(|| NestedList {
                    id: id.to_owned(),
                    ..NestedList::default()
                });
            ensydo_kernel::nesting::nest_list(&s, &lists, &list, parent)
                .await
                .map_err(|e| e.to_string())
        }
        .await;
        for message in s.api.warnings.take() {
            bridge.tell(Effect::Sharing(SharingOp::Warn { message }));
        }
        self.kept.borrow_mut().remove(id);
        done
    }

    /// Stops sharing list `id` (the answer "Stop sharing" to a move out of the shared area that
    /// shared it, the web's `confirmAreaMove('stop')`): everyone in it or invited to it but this
    /// user is removed (`removeFromList`, so it gets a new key). Its warnings are told, its kept
    /// members dropped.
    ///
    /// # Errors
    /// When its members can't be fetched or someone can't be removed: the code a sharing flow's
    /// [`Outcome::Failed`] would have (`unreachable`, `still_in_lists`, the server's, …).
    pub(crate) async fn stop_sharing(
        &self,
        engine: Rc<Engine>,
        bridge: &Rc<Bridge>,
        id: &str,
    ) -> Result<(), String> {
        let s = self.sharer(engine, bridge);
        let done = async {
            let people = match members(&s.api, id).await.map_err(|f| f.code)? {
                Outcome::Members {
                    members, invited, ..
                } => members.into_iter().chain(invited).map(|m| m.id),
                _ => return Ok(()),
            };
            // (Removing someone changes keys, not how the lists nest: one read does for all.)
            let lists = every_list_of(&s).await.map_err(|f| f.code)?;
            for person in people.filter(|p| *p != s.me).collect::<Vec<_>>() {
                remove_from_list(&s, &lists, id, &person)
                    .await
                    .map_err(|e| match e {
                        // The Remove flow's code ([`Event::Remove`]), for the shell to word.
                        RemoveError::StillInLists { .. } => "still_in_lists".to_owned(),
                        RemoveError::Sharing(e) => sharing_failure(&e).code,
                    })?;
            }
            Ok(())
        }
        .await;
        for message in s.api.warnings.take() {
            bridge.tell(Effect::Sharing(SharingOp::Warn { message }));
        }
        self.kept.borrow_mut().remove(id);
        done
    }

    /// [`Outcome::Contacts`] with each contact's name, [`Outcome::Removed`] with the owners'.
    fn named(&self, mut result: Outcome) -> Outcome {
        let names = self.names.borrow();
        let name = |id: &str, email: &str| contact_name(names.get(id).map(String::as_str), email);
        match &mut result {
            Outcome::Contacts { contacts, .. } => {
                for c in contacts {
                    c.name = name(&c.user_id, &c.email);
                }
            }
            Outcome::Removed { still_in, .. } => {
                for l in still_in {
                    l.owner = name(&l.owner_id, &l.owner);
                }
            }
            _ => {}
        }
        result
    }

    /// After a flow: its warnings told, the members it brought kept, those it changed dropped.
    fn after(&self, s: &CoreSharer, bridge: &Rc<Bridge>, call: &Call, result: &Outcome) {
        for message in s.api.warnings.take() {
            bridge.tell(Effect::Sharing(SharingOp::Warn { message }));
        }
        match (call, result) {
            (Call::Members { list }, Outcome::Members { .. }) => {
                self.kept.borrow_mut().insert(list.clone(), result.clone());
            }
            (
                Call::Invite { list, .. }
                | Call::InviteByEmail { list, .. }
                | Call::WithdrawInvite { list }
                | Call::SetInviteRole { list }
                | Call::SetRole { list, .. }
                | Call::Remove { list, .. }
                | Call::MakeOwner { list }
                | Call::Leave { list },
                Outcome::Invited { .. }
                | Outcome::InvitedByEmail { .. }
                | Outcome::Withdrawn
                | Outcome::RoleSet
                | Outcome::Removed { .. }
                | Outcome::OwnerMade { .. }
                | Outcome::Left,
            ) => {
                self.kept.borrow_mut().remove(list);
            }
            (Call::InviteAgent { list, .. }, Outcome::Invited { .. }) => {
                self.kept.borrow_mut().remove(list);
            }
            // The shares changed: the invitations screen's next ask goes to the server.
            (
                Call::Accept { .. }
                | Call::Decline { .. }
                | Call::AcceptRequest { .. }
                | Call::DeclineRequest { .. },
                _,
            ) => {
                self.shares_seen.borrow_mut().take();
            }
            _ => {}
        }
    }
}

async fn run(
    s: &CoreSharer,
    registered: &Cell<bool>,
    gate: &Lock,
    kept: &RefCell<BTreeMap<String, Outcome>>,
    event: Event,
) -> Result<Outcome, Failure> {
    match event {
        Event::RegisterIdentity { .. } => {
            register(s).await?;
            registered.set(true);
            Ok(Outcome::Registered)
        }
        Event::Invite {
            list,
            email,
            role,
            trusted_fingerprint,
            ..
        } => invite(s, &list, &email, role, trusted_fingerprint.as_deref()).await,
        Event::InviteByEmail {
            now,
            list,
            email,
            locale,
            role,
        } => invite_by_email(s, &list, &email, now, locale, role).await,
        Event::SetInviteRole {
            list,
            pending,
            role,
            ..
        } => {
            let path = pending_path(&list, &pending);
            let body = json!({ "role": role });
            let (status, json) = s.api.fetch(Method::Put, &path, Some(&body)).await?;
            match status {
                200..300 => Ok(Outcome::RoleSet),
                _ => Err(Failure::of(status, &json)),
            }
        }
        Event::WithdrawInvite { list, pending, .. } => {
            // The address, when this user sent it (the web's `p.invitedBy === me`): from the
            // people the members screen shows, which the withdrawal was tapped on; asked again
            // when a flow since dropped them.
            let cached = kept.borrow().get(&list).cloned();
            let people = match cached {
                Some(people) => people,
                None => members(&s.api, &list).await?,
            };
            let noted = match &people {
                Outcome::Members { pending: all, .. } => all
                    .iter()
                    .find(|p| p.id == pending && p.invited_by.as_deref() == Some(s.me.as_str()))
                    .map(|p| p.email.clone()),
                _ => None,
            };
            withdraw_pending(&s.api, &list, &pending).await?;
            // Not sent later, even if the server kept it (cyy6scp7): `invitedDone`.
            if let Some(email) = noted {
                invited_done(&s.engine, &list, &email)
                    .await
                    .map_err(|e| Failure::from_engine(&e))?;
            }
            Ok(Outcome::Withdrawn)
        }
        Event::Members { list, .. } => {
            let mut people = members(&s.api, &list).await?;
            if let Outcome::Members {
                members, invited, ..
            } = &mut people
            {
                for m in members.iter_mut().chain(invited.iter_mut()) {
                    m.key_status = Some(key_state(s, m).await?);
                }
            }
            Ok(people)
        }
        Event::Contacts { .. } => contacts(s).await,
        Event::InviteAgent { list, agent, .. } => invite_agent(s, &list, &agent).await,
        Event::AcceptRequest {
            now,
            request_id,
            expected_fingerprint,
            from,
            email,
            space_id,
            key_changed,
        } => {
            let _held = gate.lock().await;
            let shown = ShownRequest {
                id: &request_id,
                fingerprint: &expected_fingerprint,
                from: &from,
                email: email.as_deref(),
                space_id: &space_id,
                key_changed,
            };
            accept_request(s, now, &shown).await
        }
        Event::DeclineRequest { request_id, .. } => decline_request(s, &request_id).await,
        Event::SetRole {
            list, user, role, ..
        } => {
            let lists = every_list_of(s).await?;
            set_role(s, &lists, &list, &user, role.into())
                .await
                .map_err(|e| sharing_failure(&e))?;
            Ok(Outcome::RoleSet)
        }
        Event::Remove { list, user, .. } => {
            let lists = every_list_of(s).await?;
            match remove_from_list(s, &lists, &list, &user).await {
                Ok(was_member) => {
                    let still = still_in_lists(s, &lists, &list, &user)
                        .await
                        .map_err(|e| sharing_failure(&e))?;
                    let named = |id: &str| lists.iter().find(|l| l.id == id);
                    let still_in = still
                        .into_iter()
                        .map(|x| StillInList {
                            name: named(&x.list).map_or_else(String::new, |l| l.name.clone()),
                            id: x.list,
                            owner_id: x.owner.id,
                            // The address, until `named` puts the name there.
                            owner: x.owner.email.unwrap_or_default(),
                        })
                        .collect();
                    Ok(Outcome::Removed {
                        was_member,
                        still_in,
                    })
                }
                Err(RemoveError::StillInLists { lists, cause }) => Err(Failure {
                    message: Some(lists.join(",")),
                    status: Failure::status_of_sharing(&cause),
                    ..Failure::code("still_in_lists")
                }),
                Err(RemoveError::Sharing(e)) => Err(sharing_failure(&e)),
            }
        }
        Event::MakeOwner { list, user, .. } => {
            let lists = every_list_of(s).await?;
            let along = make_owner(s, &lists, &list, &user)
                .await
                .map_err(|e| sharing_failure(&e))?;
            Ok(Outcome::OwnerMade { along })
        }
        Event::Leave { list, .. } => {
            let lists = every_list_of(s).await?;
            unassign_me(s, &lists, &list).await?;
            leave_list(s, &lists, &list)
                .await
                .map_err(|e| sharing_failure(&e))?;
            Ok(Outcome::Left)
        }
        Event::ReceiveShares { now, .. } => {
            let _held = gate.lock().await;
            receive(s, now).await
        }
        Event::Accept {
            share_id,
            verified,
            expected_fingerprint,
            space_id,
            ..
        } => {
            let _held = gate.lock().await;
            let seen = Seen {
                fingerprint: expected_fingerprint.as_deref(),
                space_id: space_id.as_deref(),
            };
            accept(s, &share_id, verified, seen).await
        }
        Event::Decline { share_id, .. } => {
            s.api
                .decline_share(&share_id)
                .await
                .map_err(|e| Failure::from_engine(&e))?;
            Ok(Outcome::Declined)
        }
        Event::TakeKeys { .. } => {
            let _held = gate.lock().await;
            let lists = take_list_keys(s).await.map_err(|e| sharing_failure(&e))?;
            Ok(Outcome::KeysTaken {
                lists: u32::try_from(lists).unwrap_or(u32::MAX),
            })
        }
        Event::Refresh { now } => {
            let _held = gate.lock().await;
            refresh(s, registered, now, None).await
        }
        // Run by `Flows::run`, with the profile's state.
        Event::UpdateProfile { .. } | Event::SyncProfile { .. } => Err(Failure::code("failed")),
    }
}

/// A person's keys against what this user's devices remember, as the web's `person()` asks for
/// a row: the user's own are known; someone without a key yet is new (not checked); anyone else
/// `peekKey` (what `checkKey` would say, taking no key: a row on screen remembers nothing).
async fn key_state(s: &CoreSharer, m: &Member) -> Result<KeyState, Failure> {
    if m.id == s.me {
        return Ok(KeyState::Known);
    }
    if m.public_key.is_empty() {
        return Ok(KeyState::New);
    }
    let user = ensydo_kernel::sharing::UserInfo {
        id: m.id.clone(),
        email: m.email.clone(),
        public_key: m.public_key.clone(),
        kem_public_key: m.kem_public_key.clone(),
    };
    let check = peek_key(&s.engine, &user)
        .await
        .map_err(|e| sharing_failure(&e.into()))?;
    Ok(check.status.into())
}

/// Before leaving a list (`confirmLeave`): this user's tasks in it and the lists inside it are
/// no longer assigned to them (`updateItems`), synced while they're still a member (or the
/// server refuses it). A viewer writes nothing there (the web's `watched`, from the stored
/// spaces).
async fn unassign_me(s: &CoreSharer, lists: &[NestedList], list: &str) -> Result<(), Failure> {
    let spaces = s
        .engine
        .spaces()
        .await
        .map_err(|e| Failure::from_engine(&e))?;
    if spaces
        .iter()
        .any(|sp| sp.id == list && sp.role == SpaceRole::Viewer)
    {
        return Ok(());
    }
    let mut ids = vec![list.to_owned()];
    ids.extend(
        ensydo_kernel::nesting::sublists_deep(lists, list)
            .into_iter()
            .map(|l| l.id.clone()),
    );
    let mut records = Vec::new();
    for id in &ids {
        let got = s
            .engine
            .storage
            .by_space(id)
            .await
            .map_err(|e| Failure::from_engine(&e.into()))?;
        records.extend(got.into_iter().map(|r| Record {
            id: r.id,
            space_id: r.space_id,
            payload: r.payload,
        }));
    }
    let owners = (s.engine.list_owners().await).map_err(|e| Failure::from_engine(&e))?;
    let watched = IndexMap::new();
    let view = project(
        records,
        &ViewOptions {
            inbox_name: "Inbox",
            me: Some(&s.me),
            watched: &watched,
            owners: &owners,
        },
    );
    let mine: Vec<(String, ensydo_kernel::tasks::Obj)> = view
        .tasks
        .iter()
        .filter(|(_, t)| {
            t.get("listId")
                .and_then(Value::as_str)
                .is_some_and(|l| ids.iter().any(|id| id == l))
                && t.get("assignee").and_then(Value::as_str) == Some(s.me.as_str())
        })
        .map(|(id, _)| {
            let mut changes = ensydo_kernel::tasks::Obj::new();
            changes.insert("assignee".into(), Value::Null);
            (id.clone(), changes)
        })
        .collect();
    if mine.is_empty() {
        return Ok(());
    }
    ensydo_kernel::repo::items::update_items(&s.engine, mine, true)
        .await
        .map_err(|e| Failure::from_engine(&e))?;
    s.engine
        .sync()
        .await
        .map_err(|e| Failure::from_engine(&e))?;
    Ok(())
}

/// [`Event::UpdateProfile`]'s changes as `updateProfile` takes them, the way the web saves them
/// (`name.trim() || null`, `letters.trim().toUpperCase() || null`); `bad_profile` for a field
/// that isn't a profile's or a value that isn't a text or `null`.
///
/// # Errors
/// `bad_profile`.
pub fn profile_changes(
    changes: &serde_json::Map<String, Value>,
) -> Result<Vec<(String, Option<Value>)>, Failure> {
    if changes
        .keys()
        .any(|k| !PROFILE_FIELDS.contains(&k.as_str()))
    {
        return Err(Failure::code("bad_profile"));
    }
    let mut out = Vec::new();
    for field in PROFILE_FIELDS {
        let Some(value) = changes.get(field) else {
            continue;
        };
        let value = match value {
            Value::Null => Value::Null,
            Value::String(t) => {
                let t = match field {
                    "name" => t.trim().to_owned(),
                    "initials" => t.trim().to_uppercase(),
                    _ => t.clone(),
                };
                if t.is_empty() { Value::Null } else { json!(t) }
            }
            _ => return Err(Failure::code("bad_profile")),
        };
        out.push((field.to_owned(), Some(value)));
    }
    Ok(out)
}

/// This user's profile space: the one the stored spaces name (a `profile` space they own), with
/// its key on this device; else `no_profile` (the web's Settings › Profile and name prompt wait
/// for the profile the same way).
async fn own_profile_space(s: &CoreSharer) -> Result<String, Failure> {
    let fail = |e: ensydo_kernel::sync::engine::EngineError| Failure::from_engine(&e);
    let spaces = s.engine.spaces().await.map_err(fail)?;
    let Some(space) = spaces
        .iter()
        .find(|x| x.kind == SpaceKind::Profile && x.role == SpaceRole::Owner)
    else {
        return Err(Failure::code("no_profile"));
    };
    // Its key comes with the account's keys (the device that made the space minted it): without
    // it, writing would mint a second version 1 of it (`ensureProfile`), which no other device
    // and nobody the profile is shared with could read.
    if s.engine
        .current_key_id(&space.id)
        .await
        .map_err(fail)?
        .is_none()
    {
        return Err(Failure::code("no_profile"));
    }
    Ok(space.id.clone())
}

/// `updateProfile(engine, profileSpace, changes)`, in the profile space this device holds the key
/// of; a native app's makes the space first when there's none yet (Settings › Profile, the name
/// asked before accepting an invitation), as `profile.rs` makes it after a sync.
async fn update_own_profile(
    s: &CoreSharer,
    changes: &serde_json::Map<String, Value>,
    sent: &RefCell<profile::Sent>,
    gate: &Lock,
) -> Result<Outcome, Failure> {
    let changes = profile_changes(changes)?;
    let avatar = changes.iter().find(|(k, _)| k == "avatar").map(|(_, v)| v);
    if let Some(Some(Value::String(url))) = avatar
        && !profile::is_avatar(url)
    {
        return Err(Failure::code("bad_profile"));
    }
    let space_id = match own_profile_space(s).await {
        Err(f) if f.code == "no_profile" => {
            let _held = gate.lock().await;
            profile::own_space(s, sent).await?.0
        }
        other => other?,
    };
    // Letters instead of the picture: the picture is kept in the user's settings first, so
    // Picture brings it back (ProfileSettings.svelte `show`).
    if let Some(Some(Value::Null)) = avatar {
        let shown = s
            .engine
            .storage
            .get(&space_id)
            .await
            .map_err(|e| Failure::from_engine(&e.into()))?
            .and_then(|r| r.payload)
            .and_then(|p| p.get("fields")?.get("avatar")?.as_str().map(str::to_owned));
        if let Some(shown) = shown {
            profile::keep_avatar(s, &shown).await?;
        }
    }
    update_profile(&s.engine, &space_id, &changes)
        .await
        .map_err(|e| Failure::from_engine(&e))?;
    // A picture picked is kept too (`picked`).
    if let Some(Some(Value::String(url))) = avatar {
        profile::keep_avatar(s, url).await?;
    }
    Ok(Outcome::ProfileUpdated { space_id })
}

/// `registerIdentity(api, engine)`.
async fn register(s: &CoreSharer) -> Result<(), Failure> {
    register_identity(&s.api, &s.engine)
        .await
        .map_err(|e| Failure::from_engine(&e))
}

/// A failure of a sharing flow.
pub(crate) fn sharing_failure(err: &SharingError) -> Failure {
    match err {
        SharingError::Engine(e) => Failure::from_engine(e),
        SharingError::NoKemKey => Failure::code("no_kem_key"),
        SharingError::BadShare(_) => Failure::code("bad_share"),
    }
}

/// A failure of an account flow.
pub(crate) fn account_failure(err: AccountError) -> Failure {
    match err {
        AccountError::Engine(e) => Failure::from_engine(&e),
        AccountError::ShareGone => Failure::code("share_gone"),
        AccountError::KeyConflict => Failure::code("key_conflict"),
        AccountError::KeyChanged => Failure::code("key_changed"),
        AccountError::KeysConflict => Failure::code("keys_conflict"),
        AccountError::NotPasswordAccount => Failure::code("not_password_account"),
        AccountError::Sharing(e) => sharing_failure(&e),
    }
}

impl Failure {
    /// The HTTP status a sharing error carried, if it did.
    fn status_of_sharing(err: &SharingError) -> Option<u16> {
        match err {
            SharingError::Engine(e) => Self::status_of(e),
            _ => None,
        }
    }
}

/// The active lists the store holds as the flows read them ([`nested_lists_of`] over `project`):
/// for sharing along and nesting.
pub(crate) async fn lists_of(s: &CoreSharer) -> Result<Vec<NestedList>, Failure> {
    lists_view(s).await.map(|v| nested_lists_of(&v))
}

/// Every list the store holds, the archived and trashed ones too ([`every_nested_list_of`]): for
/// the flows that take someone out, change their role or hand a list on.
pub(crate) async fn every_list_of(s: &CoreSharer) -> Result<Vec<NestedList>, Failure> {
    lists_view(s).await.map(|v| every_nested_list_of(&v))
}

/// The view of the lists alone: their records are read here, the lists worked out from them.
async fn lists_view(s: &CoreSharer) -> Result<ViewData, Failure> {
    let records = ensydo_kernel::nesting::lists_view_records(&s.engine, false)
        .await
        .map_err(|e| Failure::from_engine(&e))?;
    let owners = (s.engine.list_owners().await).map_err(|e| Failure::from_engine(&e))?;
    let watched = IndexMap::new();
    Ok(project(
        records.into_iter().map(|r| Record {
            id: r.id,
            space_id: r.space_id,
            payload: r.payload,
        }),
        &ViewOptions {
            inbox_name: "Inbox",
            me: Some(&s.me),
            watched: &watched,
            owners: &owners,
        },
    ))
}

/// `findUser`: `None` for no such account (404, or a malformed address: 400).
async fn find_user(
    s: &CoreSharer,
    email: &str,
) -> Result<Option<ensydo_kernel::sharing::UserInfo>, Failure> {
    let path = format!("/users?email={}", encode_query(email));
    let (status, json) = s.api.fetch(Method::Get, &path, None).await?;
    match status {
        200..300 => Ok(Some(user_of(&json))),
        400 | 404 => Ok(None),
        _ => Err(Failure::of(status, &json)),
    }
}

/// What the server says about itself (`api.getInstanceInfo()`); `None` when it couldn't be asked.
async fn instance(s: &CoreSharer) -> Option<Value> {
    match s.api.fetch(Method::Get, "/instance", None).await {
        Ok((200..300, json)) => Some(json),
        _ => None,
    }
}

/// Whether the server finds people by email: [`instance`]'s `discovery`, which the web reads as
/// `info.discovery ?? true` (and `true` when the request fails).
fn discovery_of(info: Option<&Value>) -> bool {
    info.and_then(|i| i.get("discovery"))
        .and_then(Value::as_bool)
        .unwrap_or(true)
}

/// [`user_for`]'s answer: the user to invite, or nobody, with what the server said about itself
/// when asked ([`instance`]; `None`: it couldn't be).
pub(crate) enum Found {
    /// The user the invitation is sealed for.
    User(ensydo_kernel::sharing::UserInfo),
    /// Nobody here has that address (as far as this user may know).
    Nobody(Option<Value>),
}

/// [`Outcome::NoAccount`] for `email`, with how the server finds and invites people as its
/// `instance` answer says ([`invite_modes`]), fresh for each address as the web's
/// `ShareInviteNew` asks.
#[must_use]
pub fn no_account(email: &str, instance: Option<&Value>) -> Outcome {
    let (discovery, invites) = invite_modes(instance);
    Outcome::NoAccount {
        email: email.to_lowercase(),
        discovery,
        invites,
    }
}

/// The fingerprint of a person's keys (`fingerprint`, keys.ts); empty without a key.
pub(crate) fn fingerprint_of(public_key: &str, kem_public_key: Option<&str>) -> String {
    if public_key.is_empty() {
        return String::new();
    }
    ensydo_kernel::keys::fingerprint(public_key, kem_public_key).unwrap_or_default()
}

/// `ShareDialog.svelte`'s `userFor`: who to invite for an address. The server's account (anyone
/// with discovery; without it, only people in a list with this user now, with their current key),
/// else a contact of this user's whose key is of the current generation (an older one they no
/// longer hold; yHxA385P), as the user the invitation is sealed for.
pub(crate) async fn user_for(s: &CoreSharer, email: &str) -> Result<Found, Failure> {
    if let Some(user) = find_user(s, email).await? {
        return Ok(Found::User(user));
    }
    let info = instance(s).await;
    if discovery_of(info.as_ref()) {
        return Ok(Found::Nobody(info));
    }
    let wanted = email.to_lowercase();
    let contacts = list_contacts(&s.engine, Ord::cmp)
        .await
        .map_err(|e| Failure::from_engine(&e))?;
    let epoch = s
        .engine
        .identity_epoch()
        .await
        .map_err(|e| Failure::from_engine(&e))?;
    Ok(contacts
        .into_iter()
        .find(|c| c.email.as_deref() == Some(wanted.as_str()))
        .filter(|c| c.key_epoch >= f64::from(epoch))
        .map_or(Found::Nobody(info), |c| {
            Found::User(ensydo_kernel::sharing::UserInfo {
                id: c.user_id,
                email: c.email,
                public_key: c.public_key,
                kem_public_key: c.kem_public_key,
            })
        }))
}

/// `app.nameOf(userId, email)`: the profile's name, else the address's name.
#[must_use]
pub fn contact_name(profile_name: Option<&str>, email: &str) -> String {
    match profile_name {
        Some(n) if !n.is_empty() => n.to_owned(),
        _ => crate::screens::members::display_name(Some(email)).to_owned(),
    }
}

/// `listContacts`: the contacts with an email.
async fn contacts(s: &CoreSharer) -> Result<Outcome, Failure> {
    let contacts = list_contacts(&s.engine, Ord::cmp)
        .await
        .map_err(|e| Failure::from_engine(&e))?;
    // The share sheet asks the server how it finds and invites people when it opens.
    let (discovery, invites) = match s.api.fetch(Method::Get, "/instance", None).await {
        Ok((200..300, json)) => invite_modes(Some(&json)),
        _ => invite_modes(None),
    };
    Ok(Outcome::Contacts {
        contacts: contacts
            .into_iter()
            .filter_map(|c| {
                Some(ContactInfo {
                    user_id: c.user_id,
                    email: c.email?,
                    #[expect(
                        clippy::cast_possible_truncation,
                        clippy::cast_sign_loss,
                        reason = "a small whole number; the cast saturates"
                    )]
                    key_epoch: c.key_epoch as u32,
                    // Named by [`Flows::run`], which has the profiles.
                    name: String::new(),
                })
            })
            .collect(),
        discovery,
        invites,
    })
}

async fn invite(
    s: &CoreSharer,
    list: &str,
    email: &str,
    role: Option<Role>,
    trusted_fingerprint: Option<&str>,
) -> Result<Outcome, Failure> {
    // The list must be on the server first.
    s.engine
        .sync()
        .await
        .map_err(|e| Failure::from_engine(&e))?;
    let user = match user_for(s, email).await? {
        Found::User(user) => user,
        Found::Nobody(info) => return Ok(no_account(email, info.as_ref())),
    };
    invite_user(s, list, user, role, trusted_fingerprint).await
}

/// [`invite`] once the person is known (with their keys): refuses a member, checks the key,
/// trusts a new one, invites them to the list and the lists inside it.
async fn invite_user(
    s: &CoreSharer,
    list: &str,
    user: ensydo_kernel::sharing::UserInfo,
    role: Option<Role>,
    trusted_fingerprint: Option<&str>,
) -> Result<Outcome, Failure> {
    let people = s
        .members(list)
        .await
        .map_err(|e| Failure::from_engine(&e))?;
    if people.members.iter().any(|p| p.user.id == user.id) {
        return Err(Failure::code("already_member"));
    }
    let lists = lists_of(s).await?;
    let Some(nested) = lists.iter().find(|l| l.id == list) else {
        return Err(Failure::code("no_such_list"));
    };
    // Trust on first use; only a changed key asks (YodAdst8). Someone without a key yet is new
    // (the web's `person()` doesn't check them).
    let status = if user.public_key.is_empty() {
        KeyStatus::New
    } else {
        check_key(&s.engine, &user)
            .await
            .map_err(|e| sharing_failure(&e.into()))?
            .status
    };
    // A changed key is trusted only as the user saw it (both keys, by their fingerprint): any
    // other keys they see first.
    let fingerprint = fingerprint_of(&user.public_key, user.kem_public_key.as_deref());
    if status == KeyStatus::Changed
        && (fingerprint.is_empty() || trusted_fingerprint != Some(fingerprint.as_str()))
    {
        return Ok(Outcome::KeyChanged {
            fingerprint,
            user_id: user.id,
            public_key: user.public_key,
            kem_public_key: user.kem_public_key,
        });
    }
    if status != KeyStatus::Known {
        trust_contact(&s.engine, &user, false)
            .await
            .map_err(|e| sharing_failure(&e.into()))?;
    }
    invite_to_list(s, &lists, nested, &user, role.map(Into::into))
        .await
        .map_err(|e| sharing_failure(&e))?;
    Ok(Outcome::Invited { user_id: user.id })
}

/// `Event::InviteAgent`'s flow: the agent as a user with the keys derived here from the master
/// key kept in this user's space, never the server's (`agents.svelte.ts` `asUser`).
async fn invite_agent(s: &CoreSharer, list: &str, agent: &str) -> Result<Outcome, Failure> {
    use ensydo_kernel::{agents::get_agent, keys::derive_identity, pq::derive_kem_identity};
    s.engine
        .sync()
        .await
        .map_err(|e| Failure::from_engine(&e))?;
    let listed = s.api.ok(Method::Get, "/agents", None).await?;
    let on_server = listed
        .get("agents")
        .and_then(Value::as_array)
        .into_iter()
        .flatten()
        .find(|a| a.get("id").and_then(Value::as_str) == Some(agent))
        .and_then(|a| a.get("publicKey").and_then(Value::as_str));
    let kept = get_agent(&s.engine, agent)
        .await
        .map_err(|e| Failure::from_engine(&e))?;
    let (Some(on_server), Some(kept)) = (on_server, kept) else {
        return Err(Failure::code("no_key"));
    };
    let no_key = |_| Failure::code("no_key");
    let public_key = derive_identity(&kept.master_key)
        .map_err(no_key)?
        .public_key;
    if public_key != on_server {
        return Err(Failure::code("no_key"));
    }
    let user = ensydo_kernel::sharing::UserInfo {
        id: agent.to_owned(),
        email: None,
        public_key,
        kem_public_key: Some(
            derive_kem_identity(&kept.master_key)
                .map_err(no_key)?
                .public_key,
        ),
    };
    // The master key isn't needed past the two keys: gone before the network calls.
    drop(kept);
    let people = s
        .members(list)
        .await
        .map_err(|e| Failure::from_engine(&e))?;
    // In it or invited already (the web's `addable` leaves out both).
    if people
        .members
        .iter()
        .chain(&people.invited)
        .any(|p| p.user.id == user.id)
    {
        return Err(Failure::code("already_member"));
    }
    let lists = lists_of(s).await?;
    let Some(nested) = lists.iter().find(|l| l.id == list) else {
        return Err(Failure::code("no_such_list"));
    };
    trust_contact(&s.engine, &user, true)
        .await
        .map_err(|e| sharing_failure(&e.into()))?;
    invite_to_list(s, &lists, nested, &user, None)
        .await
        .map_err(|e| sharing_failure(&e))?;
    Ok(Outcome::Invited { user_id: user.id })
}

#[expect(
    clippy::cast_precision_loss,
    reason = "ms times are well within f64's integers"
)]
async fn invite_by_email(
    s: &CoreSharer,
    list: &str,
    email: &str,
    now: i64,
    locale: Option<String>,
    role: Option<Role>,
) -> Result<Outcome, Failure> {
    // Noted first (the web's `noteInvited`): only an address noted here gets the list's keys once
    // its account is ready (cyy6scp7).
    // To look only: noted after the server said it took it that way, else its keys would go out
    // with more rights than meant.
    let looks = role == Some(Role::Viewer);
    let note = async || {
        note_invited(&s.engine, list, email, now as f64)
            .await
            .map_err(|e| Failure::from_engine(&e))
    };
    if !looks {
        note().await?;
    }
    // The list (and the note) must be on the server first (the web's `syncNow`).
    s.engine
        .sync()
        .await
        .map_err(|e| Failure::from_engine(&e))?;
    let mut body = serde_json::Map::new();
    body.insert("email".into(), json!(email));
    if let Some(locale) = locale {
        body.insert("locale".into(), json!(locale));
    }
    if let Some(role) = role {
        body.insert("role".into(), json!(role));
    }
    let body = Value::Object(body);
    let path = format!("/spaces/{}/pending", enc(list));
    let (status, json) = s.api.fetch(Method::Post, &path, Some(&body)).await?;
    match status {
        // A server from before the role invited them to change the list: not what was asked.
        200..300 if looks && json.get("role") != Some(&json!("viewer")) => {
            take_back(s, list, email).await?;
            Err(Failure::code(LOOK_ONLY_REFUSED))
        }
        200..300 => {
            if looks {
                note().await?;
                let _ = s.engine.sync().await;
            }
            Ok(Outcome::InvitedByEmail {
                via: json.get("via").and_then(Value::as_str).map(str::to_owned),
            })
        }
        409 if json.get("error").and_then(Value::as_str) == Some("no_mail") => Ok(Outcome::NoMail),
        409 => Err(Failure {
            status: Some(409),
            ..Failure::code("already_member")
        }),
        _ => Err(Failure::of(status, &json)),
    }
}

fn pending_path(list: &str, pending: &str) -> String {
    format!("/spaces/{}/pending/{}", enc(list), enc(pending))
}

/// Withdraws an invitation by email; one that's gone is fine.
async fn withdraw_pending(api: &Api, list: &str, pending: &str) -> Result<(), Failure> {
    let path = pending_path(list, pending);
    let (status, json) = api.fetch(Method::Delete, &path, None).await?;
    match status {
        200..300 | 404 => Ok(()),
        _ => Err(Failure::of(status, &json)),
    }
}

/// Undoes an invitation by email that went out with more rights than meant. The note goes first:
/// without it this user's devices never hand the address the list's keys.
async fn take_back(s: &CoreSharer, list: &str, email: &str) -> Result<(), Failure> {
    invited_done(&s.engine, list, email)
        .await
        .map_err(|e| Failure::from_engine(&e))?;
    let Outcome::Members { pending, .. } = members(&s.api, list).await? else {
        return Ok(());
    };
    let address = email.trim().to_lowercase();
    for p in pending {
        if p.email.to_lowercase() == address {
            withdraw_pending(&s.api, list, &p.id).await?;
        }
    }
    Ok(())
}

/// A list's people, with the ids the raw answer has and the kernel's types leave out.
async fn members(api: &Api, list: &str) -> Result<Outcome, Failure> {
    // A list the server doesn't know yet has just this user (the web's `load()`).
    let path = format!("/spaces/{}/members", enc(list));
    let (status, json) = api.fetch(Method::Get, &path, None).await?;
    let json = match status {
        200..300 => json,
        404 => json!({}),
        _ => return Err(Failure::of(status, &json)),
    };
    let of = |key: &str| -> Vec<Member> {
        json.get(key)
            .and_then(Value::as_array)
            .map(Vec::as_slice)
            .unwrap_or_default()
            .iter()
            .map(|v| {
                let p = sharer::members_of(&json!({ "members": [v] }));
                let person = p.members.into_iter().next().unwrap_or_default();
                Member {
                    id: person.user.id,
                    email: person.user.email,
                    public_key: person.user.public_key,
                    kem_public_key: person.user.kem_public_key,
                    agent_of: v.get("agentOf").and_then(Value::as_str).map(str::to_owned),
                    role: person.role,
                    direct: person.direct,
                    groups: person.groups,
                    invited_by: person.invited_by,
                    key_status: None,
                }
            })
            .collect()
    };
    let pending = json
        .get("pending")
        .and_then(Value::as_array)
        .map(Vec::as_slice)
        .unwrap_or_default()
        .iter()
        .map(|p| {
            let text = |key: &str| p.get(key).and_then(Value::as_str).map(str::to_owned);
            Pending {
                id: text("id").unwrap_or_default(),
                email: text("email").unwrap_or_default(),
                via: text("via"),
                invited_by: text("invitedBy"),
                user: p
                    .get("user")
                    .filter(|u| u.is_object())
                    .map(|u| user_of(u).id),
                looks: p.get("role").and_then(sharer::role_of) == Some(SpaceRole::Viewer),
            }
        })
        .collect();
    Ok(Outcome::Members {
        members: of("members"),
        invited: of("invited"),
        pending,
    })
}

async fn receive(s: &CoreSharer, now: i64) -> Result<Outcome, Failure> {
    let received = receive_shares(
        &s.api,
        &s.engine,
        ReceiveOptions {
            profiles: true,
            join_from: None,
            now,
        },
    )
    .await
    .map_err(account_failure)?;
    Ok(received_outcome(received))
}

/// [`Event::ReceiveShares`] of the invitations screen: [`receive`] only when the last pull says
/// the shares changed since the last one, as the web's `#sync` asks (`receiveChangedShares`,
/// [`ChangedShares`]); else what that one ended with.
async fn receive_changed(
    s: &CoreSharer,
    kept: &RefCell<Option<ChangedShares>>,
    now: i64,
) -> Result<Outcome, Failure> {
    let me = s.engine.personal_space();
    let seen = kept
        .borrow()
        .as_ref()
        .filter(|k| k.me == me)
        .map(|k| k.seen.clone());
    let (received, seen) = ensydo_kernel::account::receive_changed_shares(
        &s.api,
        &s.engine,
        ReceiveOptions {
            profiles: true,
            join_from: None,
            now,
        },
        seen,
        now,
    )
    .await
    .map_err(account_failure)?;
    let Some(received) = received else {
        // Unchanged: what the last ask brought (none of it taken again).
        return Ok(kept
            .borrow()
            .as_ref()
            .map(|k| k.received.clone())
            .unwrap_or(Outcome::Received {
                joined: 0,
                got_keys: false,
                invitations: Vec::new(),
                requests: Vec::new(),
                groups: None,
            }));
    };
    let requests = requests_of(s, &received.requests).await?;
    // Groups (their failure keeps nothing else back): not known then, and asked again.
    let about_groups = crate::features::groups::receive(s, now).await.ok();
    let whole = about_groups.as_ref().is_some_and(|g| g.whole);
    let joined_groups = about_groups.as_ref().is_some_and(|g| g.joined > 0);
    let mut outcome = received_outcome(received);
    if let Outcome::Received {
        requests: r,
        groups,
        ..
    } = &mut outcome
    {
        *r = requests;
        *groups = about_groups.map(|g| g.waiting);
    }
    *kept.borrow_mut() = seen.filter(|_| whole).map(|seen| ChangedShares {
        me: me.to_owned(),
        seen,
        received: outcome.clone(),
    });
    // Joined now, not by the next ask that finds nothing new: the lists come with a sync.
    if joined_groups && let Outcome::Received { got_keys, .. } = &mut outcome {
        *got_keys = true;
    }
    Ok(outcome)
}

/// What [`receive_shares`] brought, as [`Outcome::Received`].
fn received_outcome(received: ensydo_kernel::account::ReceivedShares) -> Outcome {
    let invitations = received
        .invitations
        .into_iter()
        .map(|i| Invitation {
            share_id: i.share.id,
            space_id: i.share.space_id,
            name: i.name,
            routine: i.routine,
            from: sender_of(&i.share.from),
            key_status: i.key_status.into(),
            viewer: i.share.viewer,
        })
        .collect();
    Outcome::Received {
        joined: received.joined,
        got_keys: received.got_keys,
        invitations,
        requests: Vec::new(),
        groups: None,
    }
}

/// Who sent something, with their keys' fingerprint.
pub(crate) fn sender_of(from: &ensydo_kernel::sharing::UserInfo) -> Sender {
    Sender {
        id: from.id.clone(),
        email: from.email.clone(),
        fingerprint: fingerprint_of(&from.public_key, from.kem_public_key.as_deref()),
        public_key: from.public_key.clone(),
        kem_public_key: from.kem_public_key.clone(),
    }
}

/// The app-wide generation of identity keys: a contact kept from an older one isn't warned of.
pub(crate) async fn identity_epoch(s: &CoreSharer) -> Result<f64, Failure> {
    let epoch = s.engine.identity_epoch().await;
    epoch.map(f64::from).map_err(|e| Failure::from_engine(&e))
}

/// A sender's key against the contact this user's devices keep ([`shown_key_state`]); none when
/// it couldn't be checked.
pub(crate) async fn shown_key(
    s: &CoreSharer,
    from: &ensydo_kernel::sharing::UserInfo,
    epoch: f64,
) -> Option<KeyState> {
    let contact = ensydo_kernel::sharing::get_contact(&s.engine, &from.id).await;
    contact
        .ok()
        .map(|c| shown_key_state(c.as_ref(), from, epoch))
}

/// The share requests as [`Request`]s: each sender's fingerprint, and for one not accepted yet
/// their key against the contact this user's devices keep ([`shown_key_state`], read only where
/// `ShareRequests.svelte` asks `peekKey`).
pub(crate) async fn requests_of(
    s: &CoreSharer,
    requests: &[ensydo_kernel::share_requests::ShareRequest],
) -> Result<Vec<Request>, Failure> {
    let mut out = Vec::with_capacity(requests.len());
    let epoch = identity_epoch(s).await?;
    for r in requests {
        let key_status = if r.accepted || r.from.public_key.is_empty() {
            KeyState::Known
        } else {
            match shown_key(s, &r.from, epoch).await {
                Some(state) => state,
                // Not checked: left out (no Accept that would trust a key unseen), and the
                // others and the invitations still shown; asked again with the next ask.
                None => continue,
            }
        };
        out.push(Request {
            id: r.id.clone(),
            space_id: r.space_id.clone(),
            from: sender_of(&r.from),
            key_status,
            accepted: r.accepted,
        });
    }
    Ok(out)
}

/// A share request's keys against the contact this user's devices keep for its sender, without
/// writing anything: a listed request mustn't pin or repin a contact's key (the server lists what
/// it likes, untapped), so another X25519 key is `Changed`, and a first post-quantum key is taken
/// only by the Accept (`acceptShareRequest`'s `checkKey`). A contact kept from before the app-wide
/// identity reset (its `key_epoch` older than [epoch]) is `New`, as `checkKey` sees it: no warning,
/// and nothing repinned until the Accept. A KEM key other than the one kept, or not one, is
/// `Changed`, as `checkKey` says.
fn shown_key_state(
    contact: Option<&ensydo_kernel::sharing::Contact>,
    user: &ensydo_kernel::sharing::UserInfo,
    epoch: f64,
) -> KeyState {
    let Some(c) = contact else {
        return KeyState::New;
    };
    if c.key_epoch < epoch && c.public_key != user.public_key {
        return KeyState::New;
    }
    if c.public_key != user.public_key {
        return KeyState::Changed;
    }
    let kept = c.kem_public_key.as_deref().filter(|k| !k.is_empty());
    match user.kem_public_key.as_deref().filter(|k| !k.is_empty()) {
        None => KeyState::Known,
        Some(kem) if kept == Some(kem) => KeyState::Known,
        Some(kem) if kept.is_none() && ensydo_kernel::sharing::is_kem_public_key(kem) => {
            KeyState::Known
        }
        Some(_) => KeyState::Changed,
    }
}

/// The share request `id` as the server has it now, not answered yet.
async fn open_request(
    s: &CoreSharer,
    id: &str,
) -> Result<Option<ensydo_kernel::share_requests::ShareRequest>, Failure> {
    let shares = s
        .api
        .get_shares()
        .await
        .map_err(|e| Failure::from_engine(&e))?;
    Ok(shares
        .requests
        .into_iter()
        .find(|r| r.id == id && !r.accepted))
}

/// What the user saw of a share request they accept ([`Event::AcceptRequest`], and the groups'
/// `AcceptRequest`, whose `space_id` is the group).
pub(crate) struct ShownRequest<'a> {
    pub(crate) id: &'a str,
    pub(crate) fingerprint: &'a str,
    pub(crate) from: &'a str,
    pub(crate) email: Option<&'a str>,
    pub(crate) space_id: &'a str,
    pub(crate) key_changed: bool,
}

/// [`Event::AcceptRequest`]'s flow: the request the server has now, as the user saw it: the same
/// person (id and address) with the same keys (both, by their fingerprint), for the same list,
/// and a changed key only when the warning was shown. The server can't swap any of them between
/// the sheet and the yes (a stranger's key handed to a verified contact's id would replace that
/// contact's key unwarned). Then the kernel's `acceptShareRequest`, which trusts them as the
/// web's does.
async fn accept_request(
    s: &CoreSharer,
    now: i64,
    shown: &ShownRequest<'_>,
) -> Result<Outcome, Failure> {
    let found = open_request(s, shown.id).await?;
    accept_found_request(s, now, found, shown).await
}

/// [`accept_request`] on the request `found` on the server now (none: gone).
pub(crate) async fn accept_found_request(
    s: &CoreSharer,
    now: i64,
    found: Option<ensydo_kernel::share_requests::ShareRequest>,
    shown: &ShownRequest<'_>,
) -> Result<Outcome, Failure> {
    let Some(request) = found else {
        return Ok(Outcome::RequestGone);
    };
    let fingerprint = fingerprint_of(
        &request.from.public_key,
        request.from.kem_public_key.as_deref(),
    );
    if fingerprint.is_empty()
        || fingerprint != shown.fingerprint
        || request.from.id != shown.from
        // (No address and an empty one are the same: the shell may drop an empty one.)
        || request.from.email.as_deref().filter(|e| !e.is_empty())
            != shown.email.filter(|e| !e.is_empty())
    {
        return Err(Failure::code("key_changed"));
    }
    if request.space_id != shown.space_id {
        return Err(Failure::code("share_gone"));
    }
    // A key the user wasn't warned about must not replace one remembered.
    let check = check_key(&s.engine, &request.from)
        .await
        .map_err(|e| sharing_failure(&e.into()))?;
    if check.status == KeyStatus::Changed && !shown.key_changed {
        return Err(Failure::code("key_changed"));
    }
    #[expect(clippy::cast_precision_loss, reason = "times in ms are far below 2^52")]
    let at = now as f64;
    let accepted = ensydo_kernel::share_requests::accept_share_request(
        &s.api,
        &s.engine,
        &request,
        at,
        shown.key_changed.then_some(shown.fingerprint),
    )
    .await
    .map_err(|e| Failure::from_engine(&e))?;
    Ok(if accepted {
        Outcome::RequestAccepted
    } else {
        Outcome::RequestGone
    })
}

/// [`Event::DeclineRequest`]'s flow: the kernel's `declineShareRequest` for the request the server
/// has now.
async fn decline_request(s: &CoreSharer, id: &str) -> Result<Outcome, Failure> {
    decline_found_request(s, open_request(s, id).await?).await
}

/// [`decline_request`] on the request `found` on the server now (none: gone).
pub(crate) async fn decline_found_request(
    s: &CoreSharer,
    found: Option<ensydo_kernel::share_requests::ShareRequest>,
) -> Result<Outcome, Failure> {
    let Some(request) = found else {
        return Ok(Outcome::RequestGone);
    };
    let declined = ensydo_kernel::share_requests::decline_share_request(&s.api, &request)
        .await
        .map_err(|e| Failure::from_engine(&e))?;
    Ok(if declined {
        Outcome::RequestDeclined
    } else {
        Outcome::RequestGone
    })
}

/// What the user saw of an invitation they accept ([`Event::Accept`]): the share must still be
/// that.
struct Seen<'a> {
    /// The sender's keys' fingerprint.
    fingerprint: Option<&'a str>,
    /// The list it's for.
    space_id: Option<&'a str>,
}

async fn accept(
    s: &CoreSharer,
    share_id: &str,
    verified: bool,
    seen: Seen<'_>,
) -> Result<Outcome, Failure> {
    let expected_fingerprint = seen.fingerprint;
    let shares = s
        .api
        .get_shares()
        .await
        .map_err(|e| Failure::from_engine(&e))?;
    let Some(share) = shares
        .shares
        .iter()
        .find(|x| x.id == share_id && x.kind == ShareKind::Invite)
    else {
        return Err(Failure::code("share_gone"));
    };
    // The list shown is the list joined: the server can't point the share at another one.
    if seen.space_id.is_some_and(|id| id != share.space_id) {
        return Err(Failure::code("share_gone"));
    }
    // Joining is for the keys the user saw (both, by their fingerprint), not whatever the share
    // carries now: vouching for them needs the ones compared, and the ones shown must not have
    // been swapped since (the web joins the very share it showed).
    let fingerprint = fingerprint_of(&share.from.public_key, share.from.kem_public_key.as_deref());
    if (verified || expected_fingerprint.is_some())
        && (fingerprint.is_empty() || expected_fingerprint != Some(fingerprint.as_str()))
    {
        return Err(Failure::code("key_changed"));
    }
    join_list(&s.api, &s.engine, share, verified)
        .await
        .map_err(account_failure)?;
    Ok(Outcome::Joined {
        space_id: share.space_id.clone(),
    })
}

/// `SharingState.#sync`'s steps the kernel has, in its order. The first that fails ends it (as
/// it does in the web): the rest run with the next one.
async fn refresh(
    s: &CoreSharer,
    registered: &Cell<bool>,
    now: i64,
    groups_seen: Option<&RefCell<Option<crate::features::groups::Seen>>>,
) -> Result<Outcome, Failure> {
    if !registered.get() {
        register(s).await?;
        registered.set(true);
    }
    let fail = |e: SharingError| sharing_failure(&e);
    let owners = ensure_owners(s).await.map_err(fail)?;
    let new_keys = take_new_keys(s).await.map_err(fail)?;
    let rekeyed = rekey_lists(s).await.map_err(fail)?;
    #[expect(clippy::cast_precision_loss, reason = "times in ms are far below 2^52")]
    let at = now as f64;
    // Right after the keys: a link is sealed to the list's newest one. A list whose link can't be
    // done now (offline) is left for the next sync, and doesn't keep the rest from running.
    let links = ensydo_kernel::view_links::maintain_view_links(s, at)
        .await
        .map_err(|e| Failure::from_engine(&e))?;
    let mut invited = complete_pending_invites(s, at).await.map_err(fail)?
        + resend_invites(s).await.map_err(fail)?;
    // Groups (the web's `syncGroups`, whose failure ends nothing): lists shared with a group
    // follow its people, when the shares changed since it last ran.
    if let Some(seen) = groups_seen {
        invited += crate::features::groups::keep_in_step_when_changed(s, seen, now).await;
    }
    let confirmed = confirm_key_versions(s).await.map_err(fail)?;
    let reencrypted = reencrypt_lists(s).await.map_err(fail)?;
    Ok(Outcome::Refreshed {
        owners,
        new_keys,
        rekeyed,
        links,
        invited,
        confirmed,
        reencrypted: u32::try_from(reencrypted).unwrap_or(u32::MAX),
    })
}
