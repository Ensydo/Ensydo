//! Port of the TS core's `protocol-groups.ts`: the groups API's shapes (gpdH6hma;
//! the server's `routes/sharing/groups.rs`), as [`crate::groups`] reads them. The request schemas
//! (`NewGroupSchema`, `GroupNamesSchema`, …) are the server's; their limits are
//! here.

use ensydo_types::protocol::SpaceRole;

use crate::account::IncomingShare;
use crate::share_requests::ShareRequest;
use crate::sharing::UserInfo;

/// `MAX_GROUP_SEALED`: longest sealed group name (base64; `{ groupId, name }` sealed for one
/// member).
pub const MAX_GROUP_SEALED: usize = 2048;
/// `MAX_GROUP_PEOPLE`: most people in a group (members and open invitations).
pub const MAX_GROUP_PEOPLE: usize = 50;
/// `MAX_GROUPS_OWNED`: most groups one person owns.
pub const MAX_GROUPS_OWNED: usize = 20;

/// Someone in a group, as the server lists them (`UserInfo` with `agentOf`).
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct GroupPerson {
    /// Who they are, with their keys.
    pub user: UserInfo,
    /// `agentOf`: the person whose agent this is.
    pub agent_of: Option<String>,
}

/// `GroupInfo['invited'][number]`: someone invited to the group, not in it yet.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct GroupInvited {
    /// Who.
    pub person: GroupPerson,
    /// `inviteId`: the invitation's ID.
    pub invite_id: String,
}

/// `GroupInfo['spaces'][number]`: an area or list shared with the group that this user is in.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct GroupSpace {
    /// The list's or area's ID.
    pub id: String,
    /// `addedBy`: who shared it with the group.
    pub added_by: Option<String>,
    /// `role`: `viewer` when the group's people only look at it (TZUZD20X), else none.
    pub role: Option<SpaceRole>,
    /// The group's people still to invite there (not in it, not invited, never left it).
    pub missing: Vec<String>,
}

/// `PendingInvite` (protocol.ts): an invitation by email to someone without an account (or a
/// confirmed email and a key) yet.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct PendingInvite {
    /// Its ID.
    pub id: String,
    /// The address.
    pub email: String,
    /// `invitedBy`: who invited it.
    pub invited_by: String,
    /// The account to send the invitation to, once it has a confirmed email and a key.
    pub user: Option<UserInfo>,
}

/// `GroupInfo`: a group this user is in, as `GET /api/groups` lists it.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct GroupInfo {
    /// Its ID.
    pub id: String,
    /// Its owner's user ID.
    pub owner: String,
    /// Its name, sealed for this user by `sealed_by`.
    pub sealed: String,
    /// `sealedBy`: `None` once whoever sealed it deleted their account.
    pub sealed_by: Option<UserInfo>,
    /// Its members.
    pub members: Vec<GroupPerson>,
    /// Open invitations to the group (the owner sees all, the others none).
    pub invited: Vec<GroupInvited>,
    /// What's shared with it that this user is in.
    pub spaces: Vec<GroupSpace>,
    /// The owner's invitations by email (only for the owner).
    pub pending: Vec<PendingInvite>,
}

/// `GroupInvite`: an invitation to a group, with the invitations to what's shared with it.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct GroupInvite {
    /// Its ID.
    pub id: String,
    /// `groupId`.
    pub group_id: String,
    /// Who invited the user.
    pub from: UserInfo,
    /// The group's name, sealed for the user by `from`.
    pub sealed: String,
    /// The invitations to what's shared with the group.
    pub shares: Vec<IncomingShare>,
}

/// `GroupRequest`: a request to join a group (servers without user discovery); a share request
/// whose `space_id` is the group's ID (`groupId`).
pub type GroupRequest = ShareRequest;

/// `GroupsResponse` (GET /api/groups).
#[derive(Debug, Clone, PartialEq, Eq, Default)]
pub struct GroupsResponse {
    /// The groups.
    pub groups: Vec<GroupInfo>,
    /// The invitations.
    pub invites: Vec<GroupInvite>,
    /// The requests (only from servers without user discovery).
    pub requests: Vec<GroupRequest>,
}
