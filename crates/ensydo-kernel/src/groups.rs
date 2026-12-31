//! Port of the TS core's `groups.ts` (gpdH6hma; docs/architecture/sharing.md, "Groups"): a
//! named set of people with one owner, to share areas and lists with. No group key: sharing with
//! a group invites each of its people as usual, and the group's people keep it in step. The
//! server keeps the group, its members and what's shared with it; the name it never sees: each
//! member's copy is sealed for them (share box v2) by the owner.
//!
//! The flows that invite to lists take nesting.ts' [`Sharer`]. Tests: `groups.test.ts` on the
//! shim, and unit tests of the sealed name's JSON as TS writes and reads it.

use crate::sorted::CollectSorted as _;
use core::cell::RefCell;
use std::collections::{BTreeMap, BTreeSet};

use ensydo_types::protocol::SpaceRole;
use serde_json::{Value, json};
use zeroize::Zeroizing;

use crate::account::{AccountError, AccountResult, IncomingShare, ShareKind, take_invitation};
use crate::ids::new_id;
use crate::js::stringify;
use crate::keys::fingerprint;
use crate::members::vouch_for_self;
use crate::nesting::{
    LinkRole, MembersResponse, NestedList, NestingState, ShareKeyRequest, ShareKind as KeyKind,
    Sharer, invite_to_list, invited_done, invited_here, linked_as, make_owner, note_invited,
    role_in, sublists_deep,
};
use crate::pq::{self, Recipient};
use crate::protocol_groups::{GroupInfo, GroupInvite, GroupRequest, GroupsResponse};
use crate::quickadd::text::trim;
use crate::repo::{Result, fail};
use crate::share_requests::{
    ShareRequestApi, accept_share_request, expected_done, expected_invite,
};
use crate::sharing::{
    KeyStatus, SharingError, UserInfo, can_seal, check_key, peek_key, trust_contact,
};
use crate::sync::engine::SyncEngine;
use crate::sync::shell::{Shell, ShellRandom};
use crate::sync::storage::StorageAdapter;
use crate::sync::transport::Transport;

/// `MAX_GROUP_NAME`: longest group name, in UTF-16 code units.
pub const MAX_GROUP_NAME: usize = 100;

/// `GroupsApi`: the server calls the group flows make (`packages/client` implements it).
#[expect(
    async_fn_in_trait,
    reason = "the kernel names no executor; the shell's futures stay local"
)]
pub trait GroupsApi {
    /// `create(id, sealed)`.
    ///
    /// # Errors
    /// What the call threw.
    async fn create(&self, id: &str, sealed: &str) -> Result<()>;
    /// `rename(groupId, names)`: each `(user, sealed)`.
    ///
    /// # Errors
    /// What the call threw.
    async fn rename(&self, group_id: &str, names: &[(String, String)]) -> Result<()>;
    /// `acceptInvite(inviteId)`: false when the invitation is gone.
    ///
    /// # Errors
    /// What the call threw.
    async fn accept_invite(&self, invite_id: &str) -> Result<bool>;
    /// `invite(groupId, { to, sealed, shares })`: `shares` as `(spaceId, sealed)`.
    ///
    /// # Errors
    /// What the call threw.
    async fn invite(
        &self,
        group_id: &str,
        to: &str,
        sealed: &str,
        shares: &[(String, String)],
    ) -> Result<()>;
    /// `remove(groupId, userId)`.
    ///
    /// # Errors
    /// What the call threw.
    async fn remove(&self, group_id: &str, user_id: &str) -> Result<()>;
    /// `link(spaceId, groupId, role)`: shares a list with everyone in the group, and says which
    /// role the link has on the server ([`Sharer::link_group`]).
    ///
    /// # Errors
    /// What the call threw.
    async fn link(&self, space_id: &str, group_id: &str, role: LinkRole) -> Result<LinkRole>;
    /// `unlink(spaceId, groupId)`: stops sharing a list with the group.
    ///
    /// # Errors
    /// What the call threw.
    async fn unlink(&self, space_id: &str, group_id: &str) -> Result<()>;
    /// `setRole(spaceId, groupId, role)`: the list's owner says what the group's people may do.
    ///
    /// # Errors
    /// What the call threw.
    async fn set_role(&self, space_id: &str, group_id: &str, role: SpaceRole) -> Result<()>;
    /// What `invitePending` answers (`PendingInviteResult | null`), as the shell has it.
    type Pending;
    /// `invitePending(groupId, email, locale?)`.
    ///
    /// # Errors
    /// What the call threw.
    async fn invite_pending(
        &self,
        group_id: &str,
        email: &str,
        locale: Option<&str>,
    ) -> Result<Self::Pending>;
    /// `withdrawPending(groupId, pendingId)`.
    ///
    /// # Errors
    /// What the call threw.
    async fn withdraw_pending(&self, group_id: &str, pending_id: &str) -> Result<()>;
}

/// `JSON.stringify({ groupId, name: name.slice(0, MAX_GROUP_NAME) })`, as TS writes it: a
/// surrogate pair the cut splits keeps its first half, escaped (`\ud83d`), as JS does.
fn group_note(group_id: &str, name: &str) -> String {
    let mut units: Vec<u16> = name.encode_utf16().take(MAX_GROUP_NAME).collect();
    let lone = units
        .last()
        .copied()
        .filter(|u| (0xD800..0xDC00).contains(u));
    if lone.is_some() {
        units.pop();
    }
    let mut name = stringify(&json!(String::from_utf16_lossy(&units)));
    if let Some(u) = lone {
        name.pop();
        name.push_str(&format!("\\u{u:04x}\""));
    }
    format!(
        "{{\"groupId\":{},\"name\":{name}}}",
        stringify(&json!(group_id))
    )
}

/// `sealGroupName(s, to, groupId, name)`: the group's name sealed for one person (the owner's,
/// or the inviter's for an invitee).
///
/// # Errors
/// The engine's (no identity), and sealing's (no post-quantum key to seal to).
pub fn seal_group_name<St: StorageAdapter, T: Transport, Sh: Shell>(
    engine: &SyncEngine<St, T, Sh>,
    to_public_key: &str,
    to_kem_public_key: Option<&str>,
    group_id: &str,
    name: &str,
) -> Result<String> {
    let identity = engine.identity()?;
    let note = Zeroizing::new(group_note(group_id, name));
    Ok(pq::seal_for_user(
        &mut ShellRandom(&engine.shell),
        note.as_bytes(),
        to_public_key,
        to_kem_public_key,
        identity.secret_key.as_slice(),
    )?)
}

/// `openGroupName(s, sealed, from, groupId)`: a group's name as sealed for this user by `from`;
/// `None` if it doesn't open with their key, isn't a group note (`GroupNoteSchema`) or names
/// another group (the server could swap two groups' copies). A lone surrogate in it (a pair the
/// name's cut split) reads as U+FFFD, as a Rust string can't hold it.
pub fn open_group_name<St: StorageAdapter, T: Transport, Sh: Shell>(
    engine: &SyncEngine<St, T, Sh>,
    sealed: &str,
    from_public_key: &str,
    group_id: &str,
) -> Option<String> {
    let identity = engine.identity().ok()?;
    let kem = engine.kem_identity().ok()?;
    let recipient = Recipient {
        public_key: &identity.public_key,
        secret_key: identity.secret_key.as_slice(),
        kem_public_key: &kem.public_key,
        kem_secret_key: kem.secret_key.as_slice(),
    };
    let opened = pq::open_from_user(sealed, from_public_key, &recipient).ok()?;
    let text = String::from_utf8_lossy(&opened);
    let text = text.strip_prefix('\u{feff}').unwrap_or(&text);
    let note: Value = serde_json::from_str(&lone_surrogates_replaced(text)).ok()?;
    let name = note.get("name")?.as_str()?;
    let id = note.get("groupId")?.as_str()?;
    (id == group_id && name.encode_utf16().count() <= MAX_GROUP_NAME).then(|| name.to_owned())
}

/// JSON text with each `\uXXXX` escape of a lone surrogate written as `\ufffd`, so serde_json
/// reads what `JSON.parse` does (a pair stays as it is).
fn lone_surrogates_replaced(text: &str) -> String {
    fn unit(s: &str) -> Option<u16> {
        let hex = s.strip_prefix("\\u")?.get(..4)?;
        u16::from_str_radix(hex, 16).ok()
    }
    let is_high = |u: u16| (0xD800..0xDC00).contains(&u);
    let is_low = |u: u16| (0xDC00..0xE000).contains(&u);
    let mut out = String::with_capacity(text.len());
    let mut rest = text;
    while let Some(at) = rest.find('\\') {
        out.push_str(rest.get(..at).unwrap_or_default());
        rest = rest.get(at..).unwrap_or_default();
        match unit(rest) {
            Some(u) if is_high(u) && rest.get(6..).and_then(unit).is_some_and(is_low) => {
                out.push_str(rest.get(..12).unwrap_or_default());
                rest = rest.get(12..).unwrap_or_default();
            }
            Some(u) if is_high(u) || is_low(u) => {
                out.push_str("\\ufffd");
                rest = rest.get(6..).unwrap_or_default();
            }
            // Any other escape: its two characters as they are (`\\` is one).
            _ => {
                let len = rest.chars().take(2).map(char::len_utf8).sum();
                out.push_str(rest.get(..len).unwrap_or_default());
                rest = rest.get(len..).unwrap_or_default();
            }
        }
    }
    out.push_str(rest);
    out
}

/// What `readGroups` returns: each group's and invitation's name opened (in the response's
/// order; `None`: it can't be read), and the requests.
#[derive(Debug, Clone, PartialEq, Eq, Default)]
pub struct ReadGroups {
    /// A name per group.
    pub groups: Vec<Option<String>>,
    /// A name per invitation.
    pub invitations: Vec<Option<String>>,
}

/// `readGroups(s, res)`: the names of the groups and invitations from `GET /api/groups`.
pub fn read_groups<St: StorageAdapter, T: Transport, Sh: Shell>(
    engine: &SyncEngine<St, T, Sh>,
    res: &GroupsResponse,
) -> ReadGroups {
    ReadGroups {
        groups: res
            .groups
            .iter()
            .map(|g| {
                g.sealed_by
                    .as_ref()
                    .and_then(|by| open_group_name(engine, &g.sealed, &by.public_key, &g.id))
            })
            .collect(),
        invitations: res
            .invites
            .iter()
            .map(|i| open_group_name(engine, &i.sealed, &i.from.public_key, &i.group_id))
            .collect(),
    }
}

/// `createGroup(s, api, name)`: makes a group this user owns; returns its ID.
///
/// # Errors
/// The engine's and the API's.
pub async fn create_group<St: StorageAdapter, T: Transport, Sh: Shell>(
    engine: &SyncEngine<St, T, Sh>,
    api: &impl GroupsApi,
    name: &str,
) -> Result<String> {
    let id = new_id(&mut ShellRandom(&engine.shell));
    let public_key = engine.identity()?.public_key;
    let kem_public_key = engine.kem_identity()?.public_key;
    let sealed = seal_group_name(engine, &public_key, Some(&kem_public_key), &id, name)?;
    api.create(&id, &sealed).await?;
    Ok(id)
}

/// `renameGroup(s, api, group, name)`: the owner renames the group, the name sealed again for
/// each member who can be sealed for (`canSeal`) with the key this user knows for them. The others
/// keep the name they have.
///
/// # Errors
/// The engine's and the API's.
pub async fn rename_group<St: StorageAdapter, T: Transport, Sh: Shell>(
    engine: &SyncEngine<St, T, Sh>,
    api: &impl GroupsApi,
    group: &GroupInfo,
    name: &str,
) -> Result<()> {
    let mut names = Vec::new();
    for m in &group.members {
        let UserInfo {
            id,
            public_key,
            kem_public_key,
            ..
        } = &m.user;
        let takes = id == engine.personal_space()
            || check_key(engine, &m.user).await?.status == KeyStatus::Known;
        if takes && can_seal(Some(public_key), kem_public_key.as_deref()) {
            let sealed = seal_group_name(
                engine,
                public_key,
                kem_public_key.as_deref(),
                &group.id,
                name,
            )?;
            names.push((id.clone(), sealed));
        }
    }
    api.rename(&group.id, &names).await
}

/// `acceptGroupInvitation(s, api, invitation, verified, trusted)`: takes the keys of every list
/// the invitation carries (as joining each would), then joins the group and all of them at once.
/// Lists whose invitation can't be used, or comes from anyone but the inviter with the keys the
/// invitation names, are left out. An inviter whose key isn't the one known for them is taken
/// only with `trusted`, the security code of the keys the user was warned about. False: the
/// invitation is gone.
///
/// # Errors
/// [`AccountError::KeyChanged`] (nothing is taken or joined), the engine's and the API's.
pub async fn accept_group_invitation<St: StorageAdapter, T: Transport, Sh: Shell>(
    engine: &SyncEngine<St, T, Sh>,
    api: &impl GroupsApi,
    invitation: &GroupInvite,
    verified: bool,
    trusted: Option<&str>,
) -> AccountResult<bool> {
    let from = &invitation.from;
    if peek_key(engine, from).await?.status == KeyStatus::Changed && !agreed(from, trusted)? {
        return Err(AccountError::KeyChanged);
    }
    let mut taken = Vec::new();
    for share in &invitation.shares {
        // The user said yes to the inviter: the server sends their invitations only.
        if !same_keys(&share.from, from) {
            continue;
        }
        // A bad or replayed invitation, or a list this user is in already: nothing to take.
        if let Ok(message) = take_invitation(engine, share, verified).await {
            taken.push((message.space_id.clone(), share.viewer));
        }
    }
    // The lists' records must be here before the server counts us as a member.
    engine.sync().await?;
    if !api.accept_invite(&invitation.id).await? {
        return Ok(false);
    }
    // Without a list to take, nothing has remembered the key the user said yes to. (Another one that
    // only came with the sync above stays: nobody was asked about that.)
    let take = match check_key(engine, from).await?.status {
        KeyStatus::Known => false,
        KeyStatus::New => true,
        KeyStatus::Changed => agreed(from, trusted)?,
    };
    if take {
        trust_contact(engine, from, verified).await?;
    }
    for (id, viewer) in &taken {
        // (A viewer can't write in the list, as in `join_list`.)
        if !viewer {
            vouch_for_self(engine, id).await?;
        }
    }
    Ok(true)
}

/// Whether `trusted` is the security code of this person's keys.
fn agreed(user: &UserInfo, trusted: Option<&str>) -> AccountResult<bool> {
    let code = fingerprint(&user.public_key, user.kem_public_key.as_deref())?;
    Ok(trusted == Some(code.as_str()))
}

/// Whether both are the same person with the same keys.
fn same_keys(a: &UserInfo, b: &UserInfo) -> bool {
    a.id == b.id && a.public_key == b.public_key && a.kem_public_key == b.kem_public_key
}

/// `acceptGroupRequest(api, s, request, now, trusted)`: accepts a request to join a group as a
/// share request, so the group invitation that follows joins without a second question.
///
/// # Errors
/// The engine's and the API's.
pub async fn accept_group_request<St: StorageAdapter, T: Transport, Sh: Shell>(
    api: &impl ShareRequestApi,
    engine: &SyncEngine<St, T, Sh>,
    request: &GroupRequest,
    now: f64,
    trusted: Option<&str>,
) -> Result<bool> {
    accept_share_request(api, engine, request, now, trusted).await
}

/// `expectedGroupInvitation(s, invitation, now)`: whether the user said yes to this group
/// invitation already (a request they accepted): its name opens with that key (`name` is
/// `Some`), every list invitation in it is from that person and key, that key is the one known
/// for them, and the request's note holds.
///
/// # Errors
/// The engine's.
pub async fn expected_group_invitation<St: StorageAdapter, T: Transport, Sh: Shell>(
    engine: &SyncEngine<St, T, Sh>,
    invitation: &GroupInvite,
    name: Option<&str>,
    now: i64,
) -> Result<bool> {
    if name.is_none() {
        return Ok(false);
    }
    let from = &invitation.from;
    if invitation
        .shares
        .iter()
        .any(|sh| !same_keys(&sh.from, from))
    {
        return Ok(false);
    }
    // Their key changed since the yes: the invitation shows, with the warning.
    if peek_key(engine, from).await?.status == KeyStatus::Changed {
        return Ok(false);
    }
    let share = IncomingShare {
        id: invitation.id.clone(),
        space_id: invitation.group_id.clone(),
        kind: ShareKind::Invite,
        from: from.clone(),
        sealed: invitation.sealed.clone(),
        viewer: false,
    };
    expected_invite(engine, &share, now).await
}

/// `joinExpectedGroup(s, api, invitation)`: joins a group invitation the user said yes to
/// already (a request); the note is used up.
///
/// # Errors
/// The engine's and the API's.
pub async fn join_expected_group<St: StorageAdapter, T: Transport, Sh: Shell>(
    engine: &SyncEngine<St, T, Sh>,
    api: &impl GroupsApi,
    invitation: &GroupInvite,
) -> AccountResult<bool> {
    let ok = accept_group_invitation(engine, api, invitation, false, None).await?;
    expected_done(engine, &invitation.group_id, &invitation.from.id).await?;
    Ok(ok)
}

/// `address.trim().toLowerCase()`.
fn address(email: &str) -> String {
    trim(email).to_lowercase()
}

/// What a group's list invitations do once the list is linked: kept for a group invitation
/// (`inviteToGroup`), or sent tagged with the group (`inviteMissing`).
enum Sending {
    Keep(RefCell<Vec<(String, String)>>),
    Tag,
}

/// `forGroup(s, api, group, linked, send)`: a Sharer whose list invitations go out for a group:
/// each list they're for is shared with the group first, then `send` takes the invitation.
struct ForGroup<'a, S: Sharer, A: GroupsApi> {
    s: &'a S,
    api: &'a A,
    group_id: &'a str,
    linked: RefCell<BTreeSet<String>>,
    send: Sending,
}

impl<S: Sharer, A: GroupsApi> Sharer for ForGroup<'_, S, A> {
    type St = S::St;
    type T = S::T;
    type Sh = S::Sh;
    fn engine(&self) -> &SyncEngine<S::St, S::T, S::Sh> {
        self.s.engine()
    }
    fn me(&self) -> &str {
        self.s.me()
    }
    fn state(&self) -> &NestingState {
        self.s.state()
    }
    async fn members(&self, space_id: &str) -> Result<MembersResponse> {
        self.s.members(space_id).await
    }
    async fn share_key(&self, space_id: &str, req: &ShareKeyRequest) -> Result<()> {
        if req.kind != KeyKind::Invite {
            return self.s.share_key(space_id, req).await;
        }
        let linked = self.linked.borrow().contains(space_id);
        if !linked {
            link_as(self.api, space_id, self.group_id, req.role, true).await?;
            self.linked.borrow_mut().insert(space_id.to_owned());
        }
        match &self.send {
            Sending::Keep(shares) => {
                shares
                    .borrow_mut()
                    .push((space_id.to_owned(), req.sealed.clone()));
                Ok(())
            }
            Sending::Tag => {
                let tagged = ShareKeyRequest {
                    to: req.to.clone(),
                    kind: KeyKind::Invite,
                    sealed: req.sealed.clone(),
                    group: Some(self.group_id.to_owned()),
                    role: req.role,
                    version: None,
                };
                self.s.share_key(space_id, &tagged).await
            }
        }
    }
    async fn remove_member(&self, space_id: &str, user_id: &str) -> Result<()> {
        self.s.remove_member(space_id, user_id).await
    }
    fn has_set_role(&self) -> bool {
        self.s.has_set_role()
    }
    async fn set_role(&self, space_id: &str, user_id: &str, role: SpaceRole) -> Result<()> {
        self.s.set_role(space_id, user_id, role).await
    }
    async fn check_owner(&self, space_id: &str, user_id: &str) -> Result<()> {
        self.s.check_owner(space_id, user_id).await
    }
    async fn make_owner(&self, space_id: &str, user_id: &str, version: u64) -> Result<()> {
        self.s.make_owner(space_id, user_id, version).await
    }
    async fn rekeyed(&self, space_id: &str, seen: &str) -> Result<()> {
        self.s.rekeyed(space_id, seen).await
    }
    async fn shares(&self) -> Result<Vec<IncomingShare>> {
        self.s.shares().await
    }
    async fn accept_share(&self, id: &str) -> Result<()> {
        self.s.accept_share(id).await
    }
    async fn decline_share(&self, id: &str) -> Result<()> {
        self.s.decline_share(id).await
    }
    fn has_link_group(&self) -> bool {
        self.s.has_link_group()
    }
    async fn link_group(&self, space_id: &str, group_id: &str, role: LinkRole) -> Result<LinkRole> {
        self.s.link_group(space_id, group_id, role).await
    }
    fn refused(&self, err: &SharingError) -> bool {
        self.s.refused(err)
    }
    fn no_room(&self, err: &SharingError) -> bool {
        self.s.no_room(err)
    }
    fn newer_key(&self, err: &SharingError) -> bool {
        self.s.newer_key(err)
    }
}

/// `takesKey(s, user, firstUse)`: whether this user's devices take `user`'s key: the one they
/// know, or (`first_use`) a first one, trusted on first use. A changed key isn't taken.
async fn takes_key<S: Sharer>(s: &S, user: &UserInfo, first_use: bool) -> Result<bool> {
    if !can_seal(Some(&user.public_key), user.kem_public_key.as_deref()) {
        return Ok(false);
    }
    let known = check_key(s.engine(), user).await?;
    if known.status == KeyStatus::Known {
        return Ok(true);
    }
    if known.status == KeyStatus::Changed || !first_use {
        return Ok(false);
    }
    trust_contact(s.engine(), user, false).await?;
    Ok(true)
}

/// `rolesOf(s)`: this user's role in each list, as the last pull said; a list it doesn't name is
/// one this user made and hasn't pushed yet (theirs).
async fn roles_of<S: Sharer>(s: &S) -> Result<impl Fn(&str) -> SpaceRole> {
    let roles: BTreeMap<String, SpaceRole> = s
        .engine()
        .spaces()
        .await?
        .into_iter()
        .map(|sp| (sp.id, sp.role))
        .collect_map();
    Ok(move |id: &str| roles.get(id).copied().unwrap_or(SpaceRole::Owner))
}

fn may_invite(role: SpaceRole) -> bool {
    matches!(role, SpaceRole::Owner | SpaceRole::Editor)
}

/// `inviteToGroup(s, api, lists, group, user)`.
pub async fn invite_to_group<S: Sharer>(
    s: &S,
    api: &impl GroupsApi,
    lists: &[NestedList],
    group: &GroupInfo,
    name: Option<&str>,
    user: &UserInfo,
) -> core::result::Result<(), SharingError> {
    let bundle = ForGroup {
        s,
        api,
        group_id: &group.id,
        linked: RefCell::new(group.spaces.iter().map(|sp| sp.id.clone()).collect()),
        send: Sending::Keep(RefCell::default()),
    };
    let role = roles_of(s).await?;
    for sp in &group.spaces {
        let Some(list) = lists.iter().find(|l| l.id == sp.id) else {
            continue;
        };
        let Sending::Keep(shares) = &bundle.send else {
            continue;
        };
        if !may_invite(role(&sp.id)) || shares.borrow().iter().any(|(id, _)| *id == sp.id) {
            continue;
        }
        invite_to_list(&bundle, lists, list, user, sp.role).await?;
    }
    let Sending::Keep(shares) = bundle.send else {
        return Ok(());
    };
    let sealed = seal_group_name(
        s.engine(),
        &user.public_key,
        user.kem_public_key.as_deref(),
        &group.id,
        name.unwrap_or(""),
    )?;
    api.invite(&group.id, &user.id, &sealed, &shares.into_inner())
        .await?;
    Ok(())
}

/// `shareWithGroup(s, api, lists, list, group)`: shares a list (or an area, with the lists inside
/// it) with everyone in a group: notes it, then invites the group's people not in it yet. `role`
/// `viewer`: they only look at it (TZUZD20X).
pub async fn share_with_group<S: Sharer>(
    s: &S,
    api: &impl GroupsApi,
    lists: &[NestedList],
    list: &NestedList,
    group: &GroupInfo,
    role: LinkRole,
) -> Result<u32> {
    // The list must be on the server before it can be shared.
    s.engine().sync().await?;
    let before = group.spaces.iter().any(|sp| sp.id == list.id);
    let role = link_as(api, &list.id, &group.id, role, before).await?;
    let people: Vec<String> = group.members.iter().map(|m| m.user.id.clone()).collect();
    invite_missing(s, api, lists, list, group, &people, true, role).await
}

/// `setGroupRole(s, api, lists, listId, group, role)`: the owner of a list shared with a group says
/// whether its people may change it or only look at it (TZUZD20X), also in the lists inside it
/// that the owner owns and that are shared with the group. Those go first, as in
/// [`crate::nesting::set_role`].
///
/// # Errors
/// The server's.
pub async fn set_group_role<S: Sharer>(
    s: &S,
    api: &impl GroupsApi,
    lists: &[NestedList],
    list_id: &str,
    group: &GroupInfo,
    role: SpaceRole,
) -> Result<()> {
    for sub in sublists_deep(lists, list_id) {
        if sub.shared_parent == sub.parent
            && group.spaces.iter().any(|sp| sp.id == sub.id)
            && role_in(s.engine(), &sub.id).await? == SpaceRole::Owner
        {
            api.set_role(&sub.id, &group.id, role).await?;
        }
    }
    api.set_role(list_id, &group.id, role).await
}

/// What [`share_with_group`] fails with when the server can't share a list with a group to look at
/// only (one from before the role), or it's shared with it for changing already.
pub const LOOK_ONLY_REFUSED: &str = "look_only_unsupported";

/// Shares a list with a group as `role` says, or not at all: a server from before the role would
/// let its people change a list they were meant to look at, so the link it made goes again. One
/// that was there `before` stays: people may be in the list through it. Returns the link's role:
/// one that was there keeps its own, whatever is asked for now.
async fn link_as(
    api: &impl GroupsApi,
    space: &str,
    group: &str,
    role: LinkRole,
    before: bool,
) -> Result<LinkRole> {
    let role = role.filter(|r| *r == SpaceRole::Viewer);
    let got = api.link(space, group, role).await?;
    if linked_as(role, got) {
        return Ok(got.filter(|r| *r == SpaceRole::Viewer));
    }
    if got.is_none() && !before {
        api.unlink(space, group).await?;
    }
    Err(fail(LOOK_ONLY_REFUSED))
}

/// `inviteMissing(…)`: invites the given people of a group to a list shared with it, as the
/// group's, to do what its link says (`role`). One who can't be invited (in it meanwhile, no
/// connection) is left for the next round.
#[expect(
    clippy::too_many_arguments,
    reason = "a list, a group and whom of it, how"
)]
async fn invite_missing<S: Sharer>(
    s: &S,
    api: &impl GroupsApi,
    lists: &[NestedList],
    list: &NestedList,
    group: &GroupInfo,
    people: &[String],
    first_use: bool,
    role: LinkRole,
) -> Result<u32> {
    let mut linked: BTreeSet<String> = group.spaces.iter().map(|sp| sp.id.clone()).collect_set();
    linked.insert(list.id.clone());
    let tagged = ForGroup {
        s,
        api,
        group_id: &group.id,
        linked: RefCell::new(linked),
        send: Sending::Tag,
    };
    let mut invited = 0;
    for id in people {
        let Some(person) = group.members.iter().find(|m| m.user.id == *id) else {
            continue;
        };
        if person.user.id == s.me() || person.agent_of.as_deref().is_some_and(|a| !a.is_empty()) {
            continue;
        }
        if !takes_key(s, &person.user, first_use).await? {
            continue;
        }
        // In it meanwhile, or no connection: the next round sees what's still missing.
        if invite_to_list(&tagged, lists, list, &person.user, role)
            .await
            .is_ok()
        {
            invited += 1;
        }
    }
    Ok(invited)
}

/// `keepGroupsInStep(s, api, lists, groups)`: someone in a group and not yet in a list shared
/// with it is invited by the list's owner, by whoever shared it with the group, and by the
/// group's owner. Returns how many invitations went out.
pub async fn keep_groups_in_step<S: Sharer>(
    s: &S,
    api: &impl GroupsApi,
    lists: &[NestedList],
    groups: &[GroupInfo],
) -> Result<u32> {
    let role_of = roles_of(s).await?;
    let mut invited = 0;
    for group in groups {
        for sp in &group.spaces {
            if sp.missing.is_empty() {
                continue;
            }
            let role = role_of(&sp.id);
            if !may_invite(role) {
                continue;
            }
            if role != SpaceRole::Owner
                && sp.added_by.as_deref() != Some(s.me())
                && group.owner != s.me()
            {
                continue;
            }
            let Some(list) = lists.iter().find(|l| l.id == sp.id) else {
                continue;
            };
            invited +=
                invite_missing(s, api, lists, list, group, &sp.missing, false, sp.role).await?;
        }
    }
    Ok(invited)
}

/// `leaveGroup(s, api, lists, group, handOver)`: leaves a group, the lists in `hand_over` handed
/// to the group's owner first. Returns those that stayed this user's (a hand-over failed). When
/// the owner has no room for one, this user stays in the group: they'd leave it still owning
/// lists they meant to give away.
///
/// # Errors
/// The API's (leaving), [`Sharer::no_room`]'s.
pub async fn leave_group<S: Sharer>(
    s: &S,
    api: &impl GroupsApi,
    lists: &[NestedList],
    group: &GroupInfo,
    hand_over: &[String],
) -> core::result::Result<Vec<String>, SharingError> {
    let mut kept = Vec::new();
    for id in hand_over {
        match make_owner(s, lists, id, &group.owner).await {
            Ok(_) => {}
            Err(e) if s.no_room(&e) => return Err(e),
            Err(_) => kept.push(id.clone()),
        }
    }
    api.remove(&group.id, s.me()).await?;
    Ok(kept)
}

/// `ownedInGroup(s, group)`: the lists and areas this user owns that are shared with the group
/// and can go to its owner (the owner is in them). Offline: none offered.
///
/// # Errors
/// The engine's.
pub async fn owned_in_group<S: Sharer>(s: &S, group: &GroupInfo) -> Result<Vec<String>> {
    let role = roles_of(s).await?;
    let mut owned = Vec::new();
    for sp in &group.spaces {
        if role(&sp.id) != SpaceRole::Owner || group.owner == s.me() {
            continue;
        }
        if let Ok(res) = s.members(&sp.id).await
            && res.members.iter().any(|m| m.user.id == group.owner)
        {
            owned.push(sp.id.clone());
        }
    }
    Ok(owned)
}

/// `invitePendingToGroup(s, api, group, email, locale)`: the owner invites an address by email:
/// noted first (only this user's devices send that account the group invitation), then a pending
/// share for the group. `now`: `currentTime()`.
///
/// # Errors
/// The engine's and the API's.
pub async fn invite_pending_to_group<St: StorageAdapter, T: Transport, Sh: Shell, A: GroupsApi>(
    engine: &SyncEngine<St, T, Sh>,
    api: &A,
    group_id: &str,
    email: &str,
    locale: Option<&str>,
    now: f64,
) -> Result<A::Pending> {
    note_invited(engine, group_id, email, now).await?;
    engine.sync().await?;
    api.invite_pending(group_id, &address(email), locale).await
}

/// `withdrawPendingFromGroup(s, api, group, pending)`: the owner withdraws an invitation by email.
///
/// # Errors
/// The engine's and the API's.
pub async fn withdraw_pending_from_group<St: StorageAdapter, T: Transport, Sh: Shell>(
    engine: &SyncEngine<St, T, Sh>,
    api: &impl GroupsApi,
    group_id: &str,
    pending_id: &str,
    email: &str,
) -> Result<()> {
    api.withdraw_pending(group_id, pending_id).await?;
    invited_done(engine, group_id, email).await
}

/// `completePendingGroupInvites(s, api, lists, groups, now)`: sends the group invitations this
/// user's invitations by email waited for. Returns how many went out.
pub async fn complete_pending_group_invites<S: Sharer>(
    s: &S,
    api: &impl GroupsApi,
    lists: &[NestedList],
    groups: &[(GroupInfo, Option<String>)],
    now: f64,
) -> u32 {
    let mut done = 0;
    for (group, name) in groups {
        if group.owner != s.me() {
            continue;
        }
        for p in &group.pending {
            let Some(user) = &p.user else { continue };
            if p.invited_by != s.me() {
                continue;
            }
            let address = address(&p.email);
            if user.email.as_deref().map(self::address) != Some(address.clone()) {
                continue;
            }
            // Next time, whatever fails.
            let sent = async {
                if !invited_here(s.engine(), &group.id, &address, now).await? {
                    return Ok::<_, SharingError>(false);
                }
                if !takes_key(s, user, true).await? {
                    return Ok(false);
                }
                invite_to_group(s, api, lists, group, name.as_deref(), user).await?;
                invited_done(s.engine(), &group.id, &address).await?;
                Ok(true)
            };
            if matches!(sent.await, Ok(true)) {
                done += 1;
            }
        }
    }
    done
}

#[cfg(test)]
mod tests {
    use super::{group_note, lone_surrogates_replaced};

    #[test]
    fn reads_a_cut_pair_as_json_parse_does_as_far_as_rust_can() {
        let note = group_note("g", &format!("{}\u{1F600}", "a".repeat(99)));
        let read: serde_json::Value =
            serde_json::from_str(&lone_surrogates_replaced(&note)).unwrap_or_default();
        assert_eq!(
            read.get("name").and_then(|n| n.as_str()),
            Some(format!("{}\u{FFFD}", "a".repeat(99)).as_str())
        );
        // Pairs, other escapes and an escaped backslash before `u` stay as they are.
        let text = r#"{"a":"\ud83d\ude00 \\ud83d \n \u00e9 \udc00x"}"#;
        assert_eq!(
            lone_surrogates_replaced(text),
            r#"{"a":"\ud83d\ude00 \\ud83d \n \u00e9 \ufffdx"}"#
        );
    }

    #[test]
    fn writes_the_note_as_json_stringify() {
        // `JSON.stringify({ groupId, name: name.slice(0, 100) })` in Node.
        let name = format!("{}\u{1F600}b", "a".repeat(99));
        assert_eq!(
            group_note("g-1", &name),
            format!(
                "{{\"groupId\":\"g-1\",\"name\":\"{}\\ud83d\"}}",
                "a".repeat(99)
            )
        );
        assert_eq!(
            group_note("g", "Fam \"ily\" \u{2028} ü"),
            "{\"groupId\":\"g\",\"name\":\"Fam \\\"ily\\\" \u{2028} ü\"}"
        );
    }
}
