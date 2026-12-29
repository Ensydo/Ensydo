//! Port of the TS core's `nesting.ts`, its sharing flows: sharing lists, and lists inside
//! lists (docs/decisions.md). Where a user puts a list is their own (a placement record in their
//! personal space), except inside a shared list: a shared parent shares all its content, so lists
//! inside it are shared with its members too, and the nesting (the list's own `parent` field) is
//! the same for everyone. Removing someone removes them from those lists as well, and every list
//! they were a member of gets a new key.
//!
//! The server calls go through [`Sharer`] (TS's `Sharer` with its `SharingApi`), which also keeps
//! the per-engine state TS keeps in `WeakMap`s ([`NestingState`]).
//!
//! The areas part folds lists nested from before areas into areas; `createArea` and
//! `ensurePersonalArea` came with backup.ts (71aNPgjF).
//!
//! Tests: `nesting-remove.test.ts`, `view-links.test.ts`, `members.test.ts` on the WASM shim.

use crate::account::{self, IncomingShare, KeyShare, take_key_share};
use crate::sorted::CollectSorted as _;
use std::cell::RefCell;
use std::collections::{BTreeMap, BTreeSet};

use indexmap::IndexMap;

use serde_json::{Value, json};

use crate::hlc::parse_hlc;
use crate::invite_times::{
    clock_ms, end_invitation_at, invitation_done, invited_since, note_gone_at, note_invited_now,
    note_out, out_since,
};
use crate::js::{cmp_utf16, stringify};
use crate::keys::{moved_record_id, record_ids};
use crate::legacy_labels::{old_keyed_record_ids, old_moved_id, old_personal_area_ids};
use crate::members::{
    ask_rewrite, confirm_keys, ever_shared, gone_with_key, held_key_version, held_version,
    keys_said, list_owner, named_with_key, note_list_owner, noted_in, set_list_owner, unasked,
    vouch, vouch_for_self, vouch_invited, vouched,
};
use crate::merge::{Obj, set_fields, time_of};
use crate::order::order_between;
use crate::quickadd::text::trim;
use crate::repo::items::{CopyIds, NoMoved, move_tree};
use crate::repo::{
    fail, fields_of, iso_string, lists::create_list, lists::update_list, parse_date, str_field,
    type_of,
};
use crate::sharing::{
    KeyStatus, SharingError, UserInfo, can_seal, check_key, get_contact, key_id, rotate_space_key,
    seal_space_key, set_placement, trust_contact,
};
use crate::sync::engine::{EngineError, REENCRYPT_STEP, RecordRef, SyncEngine};
use crate::sync::gate::Lock;
use crate::sync::shell::Shell;
use crate::sync::storage::StorageAdapter;
use crate::sync::transport::Transport;
use crate::view::{Record, ViewData, ViewOptions, project};
use crate::view_links::{view_link_handed_over, view_link_of};
use ensydo_types::payload::PAYLOAD_SCHEMA;
use ensydo_types::protocol::{OLD_KEY_IF_SHARED, SpaceInfo, SpaceKind, SpaceRole};

/// What the flows here return.
type Result<T, E = SharingError> = core::result::Result<T, E>;

/// A person in `MembersResponse` (`members` or `invited`): their `UserInfo` and what the server
/// says of them in the list.
#[derive(Debug, Clone, PartialEq, Eq, Default)]
pub struct Person {
    /// Their `UserInfo`.
    pub user: UserInfo,
    /// `role`: a member's role; an invitation's (only ever `viewer`), if any.
    pub role: Option<SpaceRole>,
    /// `direct`: `false` when they're in the list only through groups.
    pub direct: Option<bool>,
    /// `groups`: the groups they're in it through; the one an invitation was sent for.
    pub groups: Vec<String>,
    /// `invitedBy`: who sent the invitation.
    pub invited_by: Option<String>,
    /// `bundled`: the invitation came with one to a group, and is accepted with that.
    pub bundled: bool,
}

/// `MembersResponse` (protocol.ts), what the flows here read of it.
#[derive(Debug, Clone, PartialEq, Eq, Default)]
pub struct MembersResponse {
    /// `members`
    pub members: Vec<Person>,
    /// `groups`: the groups the list is shared with.
    pub groups: Vec<String>,
    /// `invited`
    pub invited: Vec<Person>,
    /// `pending`: invitations by email waiting for an account.
    pub pending: Vec<PendingInvite>,
}

/// `PendingInvite` (protocol.ts), what the flows here read of it.
#[derive(Debug, Clone, PartialEq, Eq, Default)]
pub struct PendingInvite {
    /// `email`: the address invited.
    pub email: String,
    /// `invitedBy`
    pub invited_by: Option<String>,
    /// `user`: the account with that address, once it's ready.
    pub user: Option<UserInfo>,
}

impl MembersResponse {
    /// `[...members, ...invited]`
    fn everyone(&self) -> impl Iterator<Item = &Person> {
        self.members.iter().chain(&self.invited)
    }
}

/// `shareKey`'s `kind`.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum ShareKind {
    /// `invite`
    Invite,
    /// `key`: a new key version for a member.
    Key,
}

/// `shareKey`'s request.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ShareKeyRequest {
    /// `to`
    pub to: String,
    /// `kind`
    pub kind: ShareKind,
    /// `sealed`
    pub sealed: String,
    /// `group`: an invitation sent because the list is shared with that group.
    pub group: Option<String>,
    /// `role`: (6p0xZrPZ) an invitation to read only.
    pub role: Option<SpaceRole>,
    /// `version`: a key share's version, for the server to refuse a handover with an older one
    /// ([`Sharer::make_owner`]). Whoever takes the share goes by the one sealed in it.
    pub version: Option<u64>,
}

/// What TS keeps by engine in `WeakMap`s: `rotations` (one key change at a time, and the rekey
/// marks cleared) and `settled` (lists with nothing left to re-encrypt).
#[derive(Default)]
pub struct NestingState {
    /// `oneAtATime`'s queue.
    rotations: Lock,
    /// `cleared`: each list's rekey mark as cleared.
    cleared: RefCell<BTreeMap<String, String>>,
    /// `settled`: each list's newest key version when nothing was left under older ones.
    settled: RefCell<BTreeMap<String, u64>>,
    /// The people [`follow_area`] asked the server about, by list: once per start.
    followed: RefCell<BTreeSet<(String, String)>>,
    /// The notes ([`INVITING`]) of invitations going out right now.
    inviting: RefCell<BTreeSet<String>>,
}

/// `Sharer` with its `SharingApi`: the engine, this user's ID, and the server calls.
#[expect(
    async_fn_in_trait,
    reason = "the kernel names no executor; the shell's futures stay local"
)]
pub trait Sharer {
    /// The engine's storage.
    type St: StorageAdapter;
    /// The engine's transport.
    type T: Transport;
    /// The engine's shell.
    type Sh: Shell;
    /// `engine`
    fn engine(&self) -> &SyncEngine<Self::St, Self::T, Self::Sh>;
    /// `me`: this user's ID.
    fn me(&self) -> &str;
    /// The engine's [`NestingState`] (one per engine, like TS's `WeakMap`s).
    fn state(&self) -> &NestingState;
    /// `api.members`
    async fn members(&self, space_id: &str) -> Result<MembersResponse, EngineError>;
    /// `api.shareKey`
    async fn share_key(&self, space_id: &str, req: &ShareKeyRequest) -> Result<(), EngineError>;
    /// `api.removeMember`: removes a member or withdraws an invitation.
    async fn remove_member(&self, space_id: &str, user_id: &str) -> Result<(), EngineError>;
    /// Whether `api.setRole` is there (a client without viewers has none).
    fn has_set_role(&self) -> bool;
    /// `api.setRole`
    async fn set_role(
        &self,
        space_id: &str,
        user_id: &str,
        role: SpaceRole,
    ) -> Result<(), EngineError>;
    /// `api.checkOwner`: whether the server would let [`make_owner`](Self::make_owner) go
    /// through (it doesn't when that person has no room for the list). A client or a server that
    /// can't say: yes.
    async fn check_owner(&self, space_id: &str, user_id: &str) -> Result<(), EngineError>;
    /// `api.makeOwner`; `version`: the key version the members were told with. The server refuses
    /// one older than the newest a device of this user said it sent ([`newer_key`](Self::newer_key)).
    async fn make_owner(
        &self,
        space_id: &str,
        user_id: &str,
        version: u64,
    ) -> Result<(), EngineError>;
    /// `api.rekeyed`
    async fn rekeyed(&self, space_id: &str, seen: &str) -> Result<(), EngineError>;
    /// `api.oldKeyDone`: clears a list's [`SpaceInfo::old_key`], the value seen.
    async fn old_key_done(&self, space_id: &str, seen: u8) -> Result<(), EngineError>;
    /// Whether `api.linkGroup` is there (a client without groups has none).
    fn has_link_group(&self) -> bool;
    /// `api.getShares`: the shares waiting on the server for this user.
    async fn shares(&self) -> Result<Vec<IncomingShare>, EngineError>;
    /// `api.acceptShare`
    async fn accept_share(&self, id: &str) -> Result<(), EngineError>;
    /// `api.declineShare`
    async fn decline_share(&self, id: &str) -> Result<(), EngineError>;
    /// `api.linkGroup`
    async fn link_group(&self, space_id: &str, group_id: &str) -> Result<(), EngineError>;
    /// `refused(err)`: the server said no (status 400, 403 or 404), as opposed to not answering.
    fn refused(&self, err: &SharingError) -> bool;
    /// The server said that person has no room for the list (status 413).
    fn no_room(&self, err: &SharingError) -> bool;
    /// The server refused a handover as things changed meanwhile (status 409): the list got a newer
    /// key, or that person left it.
    fn newer_key(&self, err: &SharingError) -> bool;
}

/// `NestedList`: what the flows read of a list.
#[derive(Debug, Clone, PartialEq, Eq, Default)]
pub struct NestedList {
    /// `id`
    pub id: String,
    /// `name`
    pub name: String,
    /// `parent`: where this user sees it.
    pub parent: Option<String>,
    /// `sharedParent`: the list's own `parent` field.
    pub shared_parent: Option<String>,
    /// `forRoutine`: an invitation to watch a routine (6p0xZrPZ).
    pub for_routine: bool,
}

/// What [`remove_from_list`] fails with.
#[derive(Debug, Clone, PartialEq, thiserror::Error)]
pub enum RemoveError {
    /// Any other failure.
    #[error(transparent)]
    Sharing(#[from] SharingError),
    /// `StillInListsError`: the person is still in lists shared inside the one they were removed
    /// from (the server couldn't be reached, or failed, for those). Removing them again finishes
    /// it.
    #[error("They're still in {} list(s) inside it (the server didn't answer): remove them again", lists.len())]
    StillInLists {
        /// The lists they're still in.
        lists: Vec<String>,
        /// The first failure.
        cause: SharingError,
    },
}

impl From<EngineError> for RemoveError {
    fn from(err: EngineError) -> Self {
        Self::Sharing(err.into())
    }
}

/// `sublistsDeep`: the lists inside a list, theirs, and so on (as this user sees them). A cycle
/// (which TS never leaves) stops where it comes back.
pub fn sublists_deep<'a>(lists: &'a [NestedList], id: &str) -> Vec<&'a NestedList> {
    fn walk<'a>(
        lists: &'a [NestedList],
        id: &str,
        seen: &mut BTreeSet<&'a str>,
        out: &mut Vec<&'a NestedList>,
    ) {
        for k in lists.iter().filter(|l| l.parent.as_deref() == Some(id)) {
            out.push(k);
            if seen.insert(&k.id) {
                walk(lists, &k.id, seen, out);
            }
        }
    }
    let mut out = Vec::new();
    walk(lists, id, &mut BTreeSet::new(), &mut out);
    out
}

/// `spaceOf`
async fn space_of<St: StorageAdapter, T: Transport, Sh: Shell>(
    engine: &SyncEngine<St, T, Sh>,
    id: &str,
) -> Result<Option<SpaceInfo>, EngineError> {
    Ok(engine.spaces().await?.into_iter().find(|s| s.id == id))
}

/// `roleIn`: this user's role in a list (a list not on the server yet: theirs).
async fn role_in<St: StorageAdapter, T: Transport, Sh: Shell>(
    engine: &SyncEngine<St, T, Sh>,
    id: &str,
) -> Result<SpaceRole, EngineError> {
    Ok(space_of(engine, id)
        .await?
        .map_or(SpaceRole::Owner, |s| s.role))
}

/// `owns`
async fn owns<St: StorageAdapter, T: Transport, Sh: Shell>(
    engine: &SyncEngine<St, T, Sh>,
    id: &str,
) -> Result<bool, EngineError> {
    Ok(role_in(engine, id).await? == SpaceRole::Owner)
}

/// `shared`
async fn shared<St: StorageAdapter, T: Transport, Sh: Shell>(
    engine: &SyncEngine<St, T, Sh>,
    id: &str,
) -> Result<bool, EngineError> {
    Ok(space_of(engine, id).await?.map_or(1, |s| s.members) > 1)
}

/// `canSeal(user)`
fn sealable(user: &UserInfo) -> bool {
    can_seal(Some(&user.public_key), user.kem_public_key.as_deref())
}

/// `peopleOf`: everyone in a list or invited to it but this user; `None` when the server can't
/// be reached.
async fn people_of<S: Sharer>(s: &S, id: &str) -> Option<Vec<UserInfo>> {
    let res = s.members(id).await.ok()?;
    Some(
        res.everyone()
            .filter(|p| p.user.id != s.me())
            .map(|p| p.user.clone())
            .collect(),
    )
}

/// `ownsKeys`: whether this user acts as a list's owner for its keys: the server says so, and so
/// do this user's own devices, or the owner said they hand it to this user (then that's noted
/// now).
async fn owns_keys<S: Sharer>(s: &S, id: &str) -> Result<bool> {
    let engine = s.engine();
    if !owns(engine, id).await? {
        return Ok(false);
    }
    let owner = list_owner(engine, id).await?;
    let next_is_me = owner.as_ref().and_then(|o| o.next.as_deref()) == Some(s.me());
    if next_is_me {
        set_list_owner(engine, id, s.me(), None, None).await?;
    }
    Ok(owner.is_some_and(|o| o.user == s.me()) || next_is_me)
}

/// Whom an invitation names: `(id, publicKey)`.
type Named = (String, String);

/// `ownerFor`: the list's owner as this user knows them, for an invitation (`None` if unknown),
/// and whom they're handing it to, if anyone.
async fn owner_for<S: Sharer>(s: &S, id: &str) -> Result<Option<(Named, Option<Named>)>> {
    let Some(owner) = list_owner(s.engine(), id).await? else {
        return Ok(None);
    };
    let Some(user) = key_known(s, id, &owner.user).await? else {
        return Ok(None);
    };
    // This user's own handover says itself whom it goes to ([`Invitation::next`]): what's noted
    // may be left from one that didn't go through.
    let next = match owner.next.filter(|n| !n.is_empty() && owner.user != s.me()) {
        Some(next) => key_known(s, id, &next).await?,
        None => None,
    };
    Ok(Some((user, next)))
}

/// A user with the key this user knows for them (`None` if none). A key noted before the identity
/// reset is first checked against the one the server has now.
async fn key_known<S: Sharer>(s: &S, list: &str, user: &str) -> Result<Option<Named>> {
    let engine = s.engine();
    if user == s.me() {
        return Ok(Some((s.me().to_owned(), engine.identity()?.public_key)));
    }
    let mut contact = get_contact(engine, user).await?;
    let epoch = f64::from(engine.identity_epoch().await?);
    if contact.as_ref().is_some_and(|c| c.key_epoch < epoch) {
        let now = people_of(s, list)
            .await
            .and_then(|p| p.into_iter().find(|p| p.id == user));
        let Some(now) = now else {
            return Ok(None);
        };
        if check_key(engine, &now).await?.status != KeyStatus::Known {
            return Ok(None);
        }
        contact = get_contact(engine, user).await?;
    }
    Ok(contact.map(|c| (user.to_owned(), c.public_key)))
}

/// What [`invite`] seals besides the keys.
#[derive(Default)]
struct Invitation<'a> {
    /// `parent`: the list it's inside, which the invitee joins it in.
    parent: Option<&'a str>,
    /// `holds`: the lists an area holds, which the invitee joins with it.
    holds: Option<&'a [String]>,
    /// `group`
    group: Option<&'a str>,
    /// `role`
    role: Option<SpaceRole>,
    /// `next`: whom this user, its owner, is handing the list to now.
    next: Option<Named>,
}

/// `invite`: invites someone to a list and notes them in it (a member record).
async fn invite<S: Sharer>(
    s: &S,
    list: &NestedList,
    user: &UserInfo,
    how: Invitation<'_>,
) -> Result<()> {
    let engine = s.engine();
    let owner = owner_for(s, &list.id).await?;
    let named = |(id, public_key): Named| json!({ "id": id, "publicKey": public_key });
    let mut extra = Obj::new();
    extra.insert("name".into(), json!(list.name));
    if let Some(parent) = how.parent {
        extra.insert("parent".into(), json!(parent));
    }
    if let Some((owner, next)) = owner {
        extra.insert("owner".into(), named(owner));
        if let Some(next) = how.next.or(next) {
            extra.insert("next".into(), named(next));
        }
    }
    if let Some(holds) = how.holds {
        extra.insert("holds".into(), json!(holds));
    }
    if list.for_routine {
        extra.insert("routine".into(), json!(true));
    }
    let sealed = seal_space_key(engine, &list.id, user, &extra).await?;
    let req = ShareKeyRequest {
        to: user.id.clone(),
        kind: ShareKind::Invite,
        sealed,
        group: how.group.map(str::to_owned),
        role: how.role.filter(|r| *r == SpaceRole::Viewer),
        version: None,
    };
    s.share_key(&list.id, &req).await?;
    vouch_for_self(engine, &list.id).await?;
    // First: another device of the owner may be noting them as gone right now.
    if owns(engine, &list.id).await? {
        note_invited_now(engine, &list.id, user).await?;
    }
    vouch_invited(engine, &list.id, user).await?;
    Ok(())
}

/// `groupsOfParent`: for each person in `parent` only through groups, the group to invite them
/// through into a list inside it (gpdH6hma), after linking the list to each of the parent's
/// groups this user is in. Empty without groups, or offline.
async fn groups_of_parent<S: Sharer>(s: &S, list: &str, parent: &str) -> BTreeMap<String, String> {
    let mut through = BTreeMap::new();
    if !s.has_link_group() {
        return through;
    }
    let Ok(res) = s.members(parent).await else {
        return through;
    };
    let mut linked = BTreeSet::new();
    for g in &res.groups {
        // Not in that group (or offline): its people are invited directly.
        if s.link_group(list, g).await.is_ok() {
            linked.insert(g.as_str());
        }
    }
    for m in &res.members {
        if m.direct != Some(false) {
            continue;
        }
        if let Some(g) = m.groups.iter().find(|g| linked.contains(g.as_str())) {
            through.insert(m.user.id.clone(), g.clone());
        }
    }
    through
}

/// `shareWith`: invites people to a list inside `parent` (those not in it or invited yet), naming
/// the parent. Only people the parent itself says are in it, and with `since` none who were taken
/// out of the list after that.
async fn share_with<S: Sharer>(
    s: &S,
    list: &NestedList,
    parent: &str,
    people: &[UserInfo],
    role: Option<SpaceRole>,
    since: Option<f64>,
) -> Result<()> {
    let already: BTreeSet<String> = people_of(s, &list.id)
        .await
        .unwrap_or_default()
        .into_iter()
        .map(|p| p.id)
        .collect_set();
    let through = groups_of_parent(s, &list.id, parent).await;
    for p in people {
        if p.id == s.me() || already.contains(&p.id) || !sealable(p) {
            continue;
        }
        if !vouched(s.engine(), parent, p).await? {
            continue;
        }
        if let Some(at) = since
            && out_since(s.engine(), &list.id, p, at).await?
        {
            continue;
        }
        let how = Invitation {
            parent: Some(parent),
            group: through.get(&p.id).map(String::as_str),
            role,
            ..Invitation::default()
        };
        invite(s, list, p, how).await?;
    }
    Ok(())
}

/// `shareSublists`: shares the lists inside a shared list with the people given, and makes their
/// nesting shared. Lists this user owns are shared on; someone else's only if they're already
/// shared inside it and this user is an editor.
///
/// # Errors
/// The engine's, the server's.
pub async fn share_sublists<S: Sharer>(
    s: &S,
    lists: &[NestedList],
    parent: &str,
    people: &[UserInfo],
    role: Option<SpaceRole>,
) -> Result<()> {
    share_inside(s, lists, parent, people, role, None).await
}

/// [`share_sublists`], with `since` as in [`share_with`].
async fn share_inside<S: Sharer>(
    s: &S,
    lists: &[NestedList],
    parent: &str,
    people: &[UserInfo],
    role: Option<SpaceRole>,
    since: Option<f64>,
) -> Result<()> {
    let engine = s.engine();
    engine.sync().await?;
    for sub in sublists_deep(lists, parent) {
        let Some(sub_parent) = sub.parent.as_deref() else {
            continue;
        };
        let mine = role_in(engine, &sub.id).await?;
        let shared_here = sub.shared_parent == sub.parent;
        if mine != SpaceRole::Owner && !(mine == SpaceRole::Editor && shared_here) {
            continue;
        }
        if !shared_here {
            let mut changes = Obj::new();
            changes.insert("parent".into(), json!(sub_parent));
            update_list(engine, &sub.id, changes).await?;
        }
        share_with(s, sub, sub_parent, people, role, since).await?;
    }
    Ok(())
}

/// `inviteToList`: invites someone to a list (the caller has checked their key), and to the lists
/// shared inside it. `role` `viewer`: to read only. Cut off on the way, the next
/// [`finish_invites`] sends the rest.
///
/// # Errors
/// The engine's, the server's, [`SharingError::NoKemKey`].
pub async fn invite_to_list<S: Sharer>(
    s: &S,
    lists: &[NestedList],
    list: &NestedList,
    user: &UserInfo,
    role: Option<SpaceRole>,
) -> Result<()> {
    // The list must be on the server before someone can join it.
    s.engine().sync().await?;
    let how = Invitation {
        role,
        ..Invitation::default()
    };
    let people = std::slice::from_ref(user);
    if sublists_deep(lists, &list.id).is_empty() {
        invite(s, list, user, how).await?;
        // (Its sync sends who was invited.)
        return share_sublists(s, lists, &list.id, people, role).await;
    }
    let note = format!("{}:{}", list.id, user.id);
    let _going = Going::new(&s.state().inviting, &note);
    let value = json!({
        "list": list.id,
        "user": user.id,
        "publicKey": user.public_key,
        "at": clock_ms(s.engine())?,
    });
    note_inviting(s, &note, Some(&value)).await?;
    if let Err(e) = invite(s, list, user, how).await {
        if s.refused(&e) {
            note_inviting(s, &note, None).await?;
        }
        return Err(e);
    }
    share_sublists(s, lists, &list.id, people, role).await?;
    note_inviting(s, &note, None).await
}

/// Meta: the invitations to a list with others inside it whose rest may not have gone out yet,
/// by list and person: `{ list, user, publicKey, at }`. On this device only: it's the one that
/// was cut off.
const INVITING: &str = "inviting";

/// Writes, or takes back, a note in [`INVITING`].
async fn note_inviting<S: Sharer>(s: &S, note: &str, value: Option<&Value>) -> Result<()> {
    s.engine()
        .storage
        .update_meta(INVITING, &mut |saved| {
            let mut m = meta_map(saved.as_deref()).unwrap_or_default();
            match value {
                Some(v) => m.insert(note.to_owned(), v.clone()),
                None => m.shift_remove(note),
            };
            Some(stringify(&Value::Object(m)))
        })
        .await
        .map_err(EngineError::from)?;
    Ok(())
}

/// A note in [`NestingState::inviting`] while it lives, also when the call is dropped.
struct Going<'a>(&'a RefCell<BTreeSet<String>>, &'a str);

impl<'a> Going<'a> {
    fn new(going: &'a RefCell<BTreeSet<String>>, note: &'a str) -> Self {
        going.borrow_mut().insert(note.to_owned());
        Self(going, note)
    }
}

impl Drop for Going<'_> {
    fn drop(&mut self) {
        self.0.borrow_mut().remove(self.1);
    }
}

/// Finishes the invitations to a list with others inside it that were cut off on the way
/// ([`INVITING`]): whoever is in the list, or invited to it, gets the lists inside it too. Not
/// one who isn't any more, nor a list they were taken out of since. One that fails is tried
/// again after the next sync, and so is one just noted whose person isn't in the list yet: another
/// tab may be sending it right now. Returns how many it finished.
async fn finish_invites<S: Sharer>(s: &S) -> Result<u32> {
    let engine = s.engine();
    let saved = engine
        .storage
        .get_meta(INVITING)
        .await
        .map_err(EngineError::from)?;
    let notes = meta_map(saved.as_deref())?;
    // Almost always none: only then are the lists worked out.
    if notes.is_empty() {
        return Ok(0);
    }
    let view = view_of(engine).await?;
    let lists = nested_lists(&view, &view.lists);
    let mut done = 0;
    for (note, value) in &notes {
        if s.state().inviting.borrow().contains(note) {
            continue;
        }
        match finish_invite(s, &lists, value).await {
            Ok(Finish::Done) => done += 1,
            Ok(Finish::NotSent(age)) if age.abs() < SENDING_MS => continue,
            Ok(Finish::NotSent(_) | Finish::Moot) => {}
            // Next time.
            Err(e) if !s.refused(&e) => continue,
            Err(_) => {}
        }
        note_inviting(s, note, None).await?;
    }
    Ok(done)
}

/// How long an invitation that isn't on the server may still be on its way from another tab.
const SENDING_MS: f64 = 60_000.0;

/// What [`finish_invite`] found.
enum Finish {
    /// It's finished.
    Done,
    /// The person isn't in the list, noted this many ms ago: not sent yet, or gone again.
    NotSent(f64),
    /// There's nothing to finish any more.
    Moot,
}

/// One of [`finish_invites`]'s.
async fn finish_invite<S: Sharer>(s: &S, lists: &[NestedList], note: &Value) -> Result<Finish> {
    let engine = s.engine();
    let text = |name: &str| note.get(name).and_then(Value::as_str).unwrap_or_default();
    let (list, at) = (text("list"), note.get("at").and_then(Value::as_f64));
    let (Some(at), true) = (at, lists.iter().any(|l| l.id == list)) else {
        return Ok(Finish::Moot);
    };
    let res = s.members(list).await?;
    let Some(p) = res.everyone().find(|p| p.user.id == text("user")) else {
        return Ok(Finish::NotSent(clock_ms(engine)? - at));
    };
    // Only to the key the user invited.
    if p.user.public_key != text("publicKey") || out_since(engine, list, &p.user, at).await? {
        return Ok(Finish::Moot);
    }
    // Cut off before the list named them, and maybe this user, without whom they'd be asked about
    // each list inside it.
    if !vouched(engine, list, &p.user).await? {
        if check_key(engine, &p.user).await?.status == KeyStatus::Changed {
            return Ok(Finish::Moot);
        }
        vouch_for_self(engine, list).await?;
        if owns(engine, list).await? {
            note_invited_now(engine, list, &p.user).await?;
        }
        vouch_invited(engine, list, &p.user).await?;
    }
    let people = std::slice::from_ref(&p.user);
    share_inside(s, lists, list, people, p.role, Some(at)).await?;
    Ok(Finish::Done)
}

/// `setRole`: (6p0xZrPZ) the owner makes someone in a list an editor or a viewer, and in the lists
/// shared inside it that the owner owns. Those go first: when one fails or the app is closed on
/// the way, the person still has their old role in the list itself, where the owner sees it and
/// can do it again.
///
/// # Errors
/// `setRole: not supported`, the server's.
pub async fn set_role<S: Sharer>(
    s: &S,
    lists: &[NestedList],
    list_id: &str,
    user_id: &str,
    role: SpaceRole,
) -> Result<()> {
    if !s.has_set_role() {
        return Err(fail("setRole: not supported").into());
    }
    // (Someone who doesn't own it is refused there before anything changes.)
    let owner = owns(s.engine(), list_id).await?;
    if !owner {
        s.set_role(list_id, user_id, role).await?;
    }
    for sub in sublists_deep(lists, list_id) {
        if sub.shared_parent != sub.parent
            || role_in(s.engine(), &sub.id).await? != SpaceRole::Owner
        {
            continue;
        }
        let people = people_of(s, &sub.id).await;
        if people.is_some_and(|p| p.iter().any(|p| p.id == user_id)) {
            s.set_role(&sub.id, user_id, role).await?;
        }
    }
    if owner {
        s.set_role(list_id, user_id, role).await?;
    }
    Ok(())
}

/// `nestList`: puts a list inside another one (or at the top, `None`). Inside a list with other
/// people in it, a list this user owns is shared with them; elsewhere only this user's sidebar
/// changes.
///
/// # Errors
/// The engine's.
pub async fn nest_list<S: Sharer>(
    s: &S,
    lists: &[NestedList],
    list: &NestedList,
    parent: Option<&str>,
) -> Result<()> {
    let engine = s.engine();
    if let Some(parent) = parent
        && owns(engine, &list.id).await?
    {
        let people = people_of(s, parent).await;
        // Offline, a shared parent still takes it in; it's shared the next time it's moved or
        // the parent is shared.
        let into = match &people {
            None => shared(engine, parent).await?,
            Some(p) => !p.is_empty(),
        };
        if into {
            let mut changes = Obj::new();
            changes.insert("parent".into(), json!(parent));
            update_list(engine, &list.id, changes).await?;
            set_placement(engine, &list.id, None).await?;
            let Some(people) = people else {
                return Ok(());
            };
            let shared_on = async {
                engine.sync().await?;
                share_with(s, list, parent, &people, None, None).await?;
                // Lists inside it come along.
                share_sublists(s, lists, &list.id, &people, None).await
            };
            // Offline meanwhile: as above.
            let _ = shared_on.await;
            return Ok(());
        }
    }
    // Out of a shared parent: for everyone (it stays shared with whoever has it).
    let role = role_in(engine, &list.id).await?;
    if list.shared_parent.is_some() && matches!(role, SpaceRole::Owner | SpaceRole::Editor) {
        let mut changes = Obj::new();
        changes.insert("parent".into(), Value::Null);
        update_list(engine, &list.id, changes).await?;
    }
    set_placement(engine, &list.id, parent).await?;
    Ok(())
}

/// A member record's `keyEpoch` (`?? 1`).
fn key_epoch_of(f: &Obj) -> f64 {
    f.get("keyEpoch").and_then(Value::as_f64).unwrap_or(1.0)
}

/// JS truthiness of a field.
fn truthy(f: &Obj, name: &str) -> bool {
    crate::js::truthy(f.get(name))
}

/// Whom a list's member records named ([`people_named`]) and the clock then (ms).
struct Known {
    named: BTreeSet<String>,
    at: f64,
}

/// The people a list's member records name. Read before the server is asked who is in the list
/// ([`rotate_for`]): an invitation is noted here once the server has it, so whoever is named by
/// then and not listed is gone, and someone invited a moment later isn't taken for gone.
async fn people_named<S: Sharer>(s: &S, space_id: &str) -> Result<Known> {
    let at = clock_ms(s.engine())?;
    let named = s
        .engine()
        .storage
        .by_space(space_id)
        .await
        .map_err(EngineError::from)?
        .iter()
        .filter_map(|r| r.payload.as_ref())
        .filter(|p| type_of(p) == "member")
        .map(|p| {
            str_field(fields_of(p), "user")
                .unwrap_or_default()
                .to_owned()
        })
        .collect();
    Ok(Known { named, at })
}

/// `markGone`: notes in a list that these people it names are gone, and for this user's devices
/// that they were `at` that time, the clock from before the server was asked. Not for a record
/// from before the identity reset.
async fn mark_gone<S: Sharer>(
    s: &S,
    space_id: &str,
    gone: &BTreeSet<String>,
    at: f64,
) -> Result<()> {
    let engine = s.engine();
    let epoch = f64::from(engine.identity_epoch().await?);
    let mut seen = BTreeSet::new();
    for r in engine
        .storage
        .by_space(space_id)
        .await
        .map_err(EngineError::from)?
    {
        let Some(p) = &r.payload else { continue };
        if type_of(p) != "member" {
            continue;
        }
        let f = fields_of(p);
        let user = str_field(f, "user").unwrap_or_default();
        if !gone.contains(user) || seen.contains(user) {
            continue;
        }
        let public_key = str_field(f, "publicKey").unwrap_or_default();
        let old = key_epoch_of(f) < epoch;
        if truthy(f, "removed") {
            // By another app, which may have noted no time: an invitation from before is over.
            if !old {
                end_invitation_at(engine, space_id, user, public_key, at).await?;
            }
            continue;
        }
        seen.insert(user.to_owned());
        if old {
            continue;
        }
        note_gone_at(engine, space_id, user, public_key, at).await?;
        vouch(engine, space_id, user, public_key, true).await?;
    }
    Ok(())
}

/// `rotateFor`: a new key for a list, sent to its members if the list says they're in it with
/// that key; returns the others. `before`: [`people_named`] from before `listed`, everyone the
/// server lists who stays.
async fn rotate_for<S: Sharer>(
    s: &S,
    space_id: &str,
    before: Known,
    listed: &[UserInfo],
) -> Result<Vec<UserInfo>> {
    let engine = s.engine();
    let Known {
        named: mut gone,
        at,
    } = before;
    gone.remove(s.me());
    for p in listed {
        gone.remove(&p.id);
    }
    mark_gone(s, space_id, &gone, at).await?;
    // Syncs before and after, and returns once the server has the new key.
    let version = rotate_space_key(engine, space_id, None).await?;
    // Again: those syncs may have brought other copies of these records. Only the same people:
    // someone invited meanwhile, by an editor or on another device, isn't in `listed` but is in
    // the list. (Whoever was gone stays gone, whatever the server lists by now.)
    mark_gone(s, space_id, &gone, at).await?;
    // Asked again: who joined meanwhile holds only the key before.
    let people = s.members(space_id).await?;
    let mut skipped = Vec::new();
    for other in users(people.members.iter()) {
        if other.id == s.me() || gone.contains(&other.id) {
            continue;
        }
        if !sealable(&other) || !vouched(engine, space_id, &other).await? {
            skipped.push(other);
            continue;
        }
        let sealed = seal_space_key(engine, space_id, &other, &Obj::new()).await?;
        s.share_key(space_id, &key_request(&other, sealed, version))
            .await?;
    }
    gone_under_newest_key(s, space_id, &gone).await?;
    Ok(skipped)
}

/// After a rotation, writes the member records of the people who are gone again under the new key
/// ([`rotate_for`]; 9RlP1tPL). Not the others' yet: a device that has only the key before looks
/// there whether the new one comes from someone in the list (its owner may have changed). They
/// follow with the rest, once everyone holds the key ([`reencrypt_lists`]).
async fn gone_under_newest_key<S: Sharer>(
    s: &S,
    space_id: &str,
    gone: &BTreeSet<String>,
) -> Result<()> {
    let engine = s.engine();
    let ids: Vec<String> = engine
        .storage
        .by_space(space_id)
        .await
        .map_err(EngineError::from)?
        .into_iter()
        .filter(|r| {
            r.payload.as_ref().is_some_and(|p| {
                type_of(p) == "member"
                    && gone.contains(str_field(fields_of(p), "user").unwrap_or_default())
            })
        })
        .map(|r| r.id)
        .collect();
    engine.reencrypt_records(space_id, &ids).await?;
    Ok(())
}

/// A `kind: 'key'` request, for a key of `version`.
fn key_request(to: &UserInfo, sealed: String, version: u64) -> ShareKeyRequest {
    ShareKeyRequest {
        to: to.id.clone(),
        kind: ShareKind::Key,
        sealed,
        group: None,
        role: None,
        version: Some(version),
    }
}

/// `clearRekey`: clears a list's rekey mark as the last pull showed it.
async fn clear_rekey<S: Sharer>(s: &S, id: &str) -> Result<()> {
    let mark = space_of(s.engine(), id).await?.and_then(|x| x.rekey);
    let Some(mark) = mark.filter(|m| !m.is_empty()) else {
        return Ok(());
    };
    // Not cleared: rekeyLists makes another version later, which does no harm.
    if s.rekeyed(id, &mark).await.is_ok() {
        s.state().cleared.borrow_mut().insert(id.to_owned(), mark);
    }
    Ok(())
}

/// Before this user makes a new key version of a list: stores those its owner sent them that
/// still wait on the server, so the new one comes after them. Two different keys of one version
/// would leave what's written under the other one unreadable for good (2UISYvKQ). Asks the
/// server itself: the last pull may be older than the share. Must come before the list is noted
/// as this user's ([`owns_keys`]), since from then on nobody else's keys are taken. Whether there
/// was one.
pub(crate) async fn take_waiting<S: Sharer>(s: &S, id: &str) -> Result<bool> {
    let taken = take_waiting_in(s, |space| space == id).await?;
    if taken.is_empty() {
        return Ok(false);
    }
    // First onto the server for this user's other devices, which else find neither the key nor
    // the share and make one of the same version. Brings what the list holds under it too: the
    // new version goes to the people it names.
    s.engine().sync().await?;
    for share in taken {
        s.accept_share(&share.id).await?;
    }
    Ok(true)
}

/// Stores the key versions waiting on the server for the lists `wanted` names, each through
/// [`take_key_share`]; those stored, which the caller accepts once they're synced.
async fn take_waiting_in<S: Sharer>(
    s: &S,
    wanted: impl Fn(&str) -> bool,
) -> Result<Vec<IncomingShare>> {
    let mut taken = Vec::new();
    for share in s.shares().await? {
        if share.kind != account::ShareKind::Key || !wanted(&share.space_id) {
            continue;
        }
        match take_key_share(s.engine(), &share).await? {
            KeyShare::Left => {}
            // Whatever the server says to that: nothing waits for it.
            KeyShare::Unusable => drop(s.decline_share(&share.id).await),
            KeyShare::Taken => taken.push(share),
        }
    }
    Ok(taken)
}

/// After a sync with the app closed: stores the new key versions of this user's lists that wait
/// on the server, brings in what's written under them and says in each list that this user holds
/// it ([`confirm_keys`]). Only that of [`account::receive_shares`], by the same rules
/// ([`take_key_share`]): invitations and profiles stay for the open app. A share is accepted last,
/// so after a run that was cut short at any point the next one does the rest. How many lists got a
/// key.
///
/// # Errors
/// The engine's and the server's.
pub async fn take_list_keys<S: Sharer>(s: &S) -> Result<usize> {
    let engine = s.engine();
    // The pull said that nothing waits.
    if engine.shares_tag().await?.as_deref() == Some("") {
        return Ok(0);
    }
    // Not while this device makes a key of its own.
    let _held = s.state().rotations.lock().await;
    let mine: BTreeSet<String> = engine.spaces().await?.into_iter().map(|x| x.id).collect();
    let taken = take_waiting_in(s, |space| mine.contains(space)).await?;
    if taken.is_empty() {
        return Ok(0);
    }
    engine.sync().await?;
    // As that sync left them: a role may have changed, a list may be gone.
    let roles: BTreeMap<String, SpaceRole> = engine
        .spaces()
        .await?
        .into_iter()
        .map(|x| (x.id, x.role))
        .collect();
    let lists: BTreeSet<&str> = taken.iter().map(|x| x.space_id.as_str()).collect();
    let mut said = false;
    for id in &lists {
        // A viewer can't write it; the owner says no version ([`confirm_key_versions`]).
        if matches!(
            roles.get(*id),
            None | Some(SpaceRole::Viewer | SpaceRole::Owner)
        ) {
            continue;
        }
        // An error: the open app says it.
        said |= confirm_keys(engine, id).await.unwrap_or(false);
    }
    if said {
        engine.sync().await?;
    }
    for share in &taken {
        s.accept_share(&share.id).await?;
    }
    Ok(lists.len())
}

/// The users of people.
fn users<'a>(people: impl IntoIterator<Item = &'a Person>) -> Vec<UserInfo> {
    people.into_iter().map(|p| p.user.clone()).collect()
}

/// `removeFrom` in [`remove_from_list`]: whether they were a member of the list.
async fn remove_from<S: Sharer>(
    s: &S,
    id: &str,
    user_id: &str,
    removed: &mut BTreeSet<String>,
) -> Result<bool> {
    let engine = s.engine();
    let mut before = people_named(s, id).await?;
    let mut people = s.members(id).await?;
    let Some(them) = people.everyone().find(|p| p.user.id == user_id).cloned() else {
        return Ok(false);
    };
    let was_member = people.members.iter().any(|p| p.user.id == user_id);
    // A list this device has no owner record for: noted first.
    ensure_owner(s, id, Some(&people)).await?;
    let mut owner = owns(engine, id).await?;
    let me = people.members.iter().find(|p| p.user.id == s.me());
    if !owner && me.is_some_and(|p| p.role == Some(SpaceRole::Owner)) {
        // Handed to this user since the last pull: they make the new key as well.
        engine.sync().await?;
        owner = owns(engine, id).await?;
    }
    let _held = if owner {
        let held = s.state().rotations.lock().await;
        // The server drops what someone sent once they're out: the old owner's newest key too.
        if take_waiting(s, id).await? {
            before = people_named(s, id).await?;
            people = s.members(id).await?;
        }
        Some(held)
    } else {
        None
    };
    s.remove_member(id, user_id).await?;
    removed.insert(id.to_owned());
    if owner {
        // Before anything that may fail or be cut off: from here on they're out.
        note_out(engine, id, &them.user.id, &them.user.public_key).await?;
        vouch(engine, id, &them.user.id, &them.user.public_key, true).await?;
        // Nor is the list being handed to them anymore ([`hand_over`] may have left that noted).
        if let Some(noted) = list_owner(engine, id).await?
            && noted.user == s.me()
            && noted.next.as_deref() == Some(user_id)
        {
            set_list_owner(engine, id, s.me(), None, None).await?;
        }
        // Again, above an invitation that another device of this user noted.
        engine.sync().await?;
        note_out(engine, id, &them.user.id, &them.user.public_key).await?;
        let listed = users(people.everyone().filter(|p| p.user.id != user_id));
        before.named.insert(user_id.to_owned());
        rotate_for(s, id, before, &listed).await?;
        clear_rekey(s, id).await?;
    } else {
        vouch(engine, id, &them.user.id, &them.user.public_key, true).await?;
    }
    Ok(was_member)
}

/// `removeFromList`: removes someone from a list this user owns, or withdraws their invitation,
/// and does the same in every list shared inside it. Each list they were in gets a new key where
/// this user owns it. Returns whether they were a member of the list itself. The owner's lists
/// inside it go first: when the app is closed on the way, the person is still among the list's
/// people, where the owner sees them and can do it again; out of the list but still in one inside
/// it, nothing would show that they are.
///
/// # Errors
/// [`RemoveError::StillInLists`] when lists inside it failed; the engine's, the server's.
pub async fn remove_from_list<S: Sharer>(
    s: &S,
    lists: &[NestedList],
    list_id: &str,
    user_id: &str,
) -> Result<bool, RemoveError> {
    // Lists the server took them out of: a failure after that (the new key) is the rekey mark's.
    let mut removed = BTreeSet::new();
    // (Someone who doesn't own it is refused there before anything changes.)
    let mut was_member = None;
    if !owns(s.engine(), list_id).await? {
        was_member = Some(remove_from(s, list_id, user_id, &mut removed).await?);
    }
    let mut failed = Vec::new();
    let mut cause = None;
    for sub in sublists_deep(lists, list_id) {
        if sub.shared_parent.is_none() || role_in(s.engine(), &sub.id).await? == SpaceRole::Viewer {
            continue;
        }
        // An editor only withdraws invitations they sent; the server refuses the rest.
        if let Err(err) = remove_from(s, &sub.id, user_id, &mut removed).await {
            // Refused or gone meanwhile: left as it is. No connection: they're still in it.
            if s.refused(&err) || removed.contains(&sub.id) {
                continue;
            }
            failed.push(sub.id.clone());
            cause.get_or_insert(err);
        }
    }
    let was_member = match was_member {
        Some(was) => was,
        None => remove_from(s, list_id, user_id, &mut removed).await?,
    };
    if let Some(cause) = cause {
        return Err(RemoveError::StillInLists {
            lists: failed,
            cause,
        });
    }
    Ok(was_member)
}

/// A list inside another one that someone stays in ([`still_in_lists`]).
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct StillIn {
    /// The list's ID.
    pub list: String,
    /// Its owner, who alone can take people out of it.
    pub owner: UserInfo,
}

/// `stillInLists`: the lists shared inside `list_id` that someone just removed from it
/// ([`remove_from_list`]) is still in, or invited to, as the server has it now: those neither this
/// user nor they own.
///
/// # Errors
/// The engine's. A list whose people the server doesn't tell is left out.
pub async fn still_in_lists<S: Sharer>(
    s: &S,
    lists: &[NestedList],
    list_id: &str,
    user_id: &str,
) -> Result<Vec<StillIn>> {
    let mut out: Vec<StillIn> = Vec::new();
    for sub in sublists_deep(lists, list_id) {
        if sub.shared_parent.is_none()
            || sub.id == list_id
            || out.iter().any(|o| o.list == sub.id)
            || role_in(s.engine(), &sub.id).await? == SpaceRole::Owner
        {
            continue;
        }
        // The person is out already: a question the server doesn't answer doesn't undo that.
        let Ok(people) = s.members(&sub.id).await else {
            continue;
        };
        let owner = people
            .members
            .iter()
            .find(|p| p.role == Some(SpaceRole::Owner));
        if let Some(owner) = owner
            && owner.user.id != s.me()
            && owner.user.id != user_id
            && people.everyone().any(|p| p.user.id == user_id)
        {
            out.push(StillIn {
                list: sub.id.clone(),
                owner: owner.user.clone(),
            });
        }
    }
    Ok(out)
}

/// `rotateListKey`: a new key version for a list this user owns, sent to the members who stay
/// (those the list vouches for): after its read-only link was turned off or expired.
///
/// # Errors
/// The engine's, the server's.
pub async fn rotate_list_key<S: Sharer>(s: &S, list_id: &str) -> Result<()> {
    let _held = s.state().rotations.lock().await;
    take_waiting(s, list_id).await?;
    new_list_key(s, list_id).await
}

/// [`rotate_list_key`] for a caller that holds the lock and took the waiting keys
/// ([`take_waiting`]).
async fn new_list_key<S: Sharer>(s: &S, list_id: &str) -> Result<()> {
    let before = people_named(s, list_id).await?;
    let people = s.members(list_id).await?;
    rotate_for(s, list_id, before, &users(people.everyone())).await?;
    Ok(())
}

/// The new key version a list's rekey mark asks for, sent, and the mark cleared after that. The
/// caller holds the lock. False: not a list this user's devices know they own and that was
/// shared.
async fn rekey_marked<S: Sharer>(s: &S, id: &str, mark: &str) -> Result<bool> {
    if !ever_shared(s.engine(), id).await? {
        return Ok(false);
    }
    take_waiting(s, id).await?;
    if !owns_keys(s, id).await? {
        return Ok(false);
    }
    new_list_key(s, id).await?;
    s.rekeyed(id, mark).await?;
    s.state()
        .cleared
        .borrow_mut()
        .insert(id.to_owned(), mark.to_owned());
    Ok(true)
}

/// The new key a list still waits for ([`rekey_marked`]), as the last sync knows it. Whether one
/// was made.
async fn marked_key<S: Sharer>(s: &S, id: &str) -> Result<bool> {
    let space = space_of(s.engine(), id).await?;
    match space.as_ref().and_then(|x| open_mark(s, x)) {
        Some(mark) => rekey_marked(s, id, mark).await,
        None => Ok(false),
    }
}

/// The rekey mark of a list this user owns that this device hasn't cleared yet.
fn open_mark<'a, S: Sharer>(s: &S, space: &'a SpaceInfo) -> Option<&'a str> {
    let mark = space.rekey.as_deref().filter(|m| !m.is_empty())?;
    if space.role != SpaceRole::Owner {
        return None;
    }
    let cleared = s.state().cleared.borrow();
    let cleared = cleared.get(&space.id).map_or("", String::as_str);
    cmp_utf16(mark, cleared).is_gt().then_some(mark)
}

/// `linked`: whether a list has a read-only link of this user's whose key rotation isn't done.
async fn linked<St: StorageAdapter, T: Transport, Sh: Shell>(
    engine: &SyncEngine<St, T, Sh>,
    id: &str,
) -> Result<bool, EngineError> {
    Ok(view_link_of(engine, id)
        .await?
        .is_some_and(|link| !(truthy(&link, "off") && truthy(&link, "rekeyed"))))
}

/// `announceOwner`: tells the members of a list this user owns whom it's handed to (the newest
/// key again, naming the new owner), and the people invited to it (their invitation again).
/// Only someone the list itself names with the key the server gives for them. `fresh`: the
/// newest key was made for this handover; the caller holds the lock. Returns the key version the
/// members were told with.
async fn announce_owner<S: Sharer>(
    s: &S,
    id: &str,
    list: Option<&NestedList>,
    to: &str,
    fresh: bool,
) -> Result<u64> {
    let engine = s.engine();
    let res = s.members(id).await?;
    let next = res.members.iter().find(|p| p.user.id == to);
    let next = match next {
        Some(n) if vouched(engine, id, &n.user).await? => n,
        _ => {
            return Err(
                fail("The list does not name the one it would be handed to with that key").into(),
            );
        }
    };
    // A read-only link goes with the handover: first a new key version, while this user may
    // still make one.
    if !fresh && linked(engine, id).await? {
        new_list_key(s, id).await?;
    }
    vouch_for_self(engine, id).await?;
    engine.sync().await?;
    let next = (to.to_owned(), next.user.public_key.clone());
    let mut res = res;
    if let Some(list) = list.filter(|_| !res.invited.is_empty()) {
        for p in &res.invited {
            // Not sent (they joined meanwhile, someone else's agent, too many invitations): the
            // one they have stays, and the handover goes on.
            let _ = invite_again(s, list, p, Some(&next)).await;
        }
        // Who joined meanwhile is told as a member.
        res = s.members(id).await?;
    }
    let version = held_key_version(engine, id).await?;
    let mut extra = Obj::new();
    extra.insert("owner".into(), json!({ "id": next.0, "publicKey": next.1 }));
    for p in &res.members {
        if p.user.id == s.me() || !sealable(&p.user) || !vouched(engine, id, &p.user).await? {
            continue;
        }
        let sealed = seal_space_key(engine, id, &p.user, &extra).await?;
        s.share_key(id, &key_request(&p.user, sealed, version))
            .await?;
    }
    Ok(version)
}

/// An open invitation again, naming whom the list is being handed to (noykaVGa), or nobody. It names this
/// user as the owner too: should the handover fail, the invitee still takes their keys. As the
/// owner's it replaces the open one, whoever sent that. Not one that came with an invitation to a
/// group: sent alone it would no longer belong to that.
async fn invite_again<S: Sharer>(
    s: &S,
    list: &NestedList,
    person: &Person,
    next: Option<&Named>,
) -> Result<()> {
    let engine = s.engine();
    if person.bundled
        || !sealable(&person.user)
        || !vouched(engine, &list.id, &person.user).await?
        || check_key(engine, &person.user).await?.status == KeyStatus::Changed
    {
        return Ok(());
    }
    let how = Invitation {
        parent: list.shared_parent.as_deref(),
        group: person.groups.first().map(String::as_str),
        role: person.role,
        next: next.cloned(),
        ..Invitation::default()
    };
    invite(s, list, &person.user, how).await
}

/// How often [`hand_over`] tells the members before it gives up on keys that keep changing.
const HANDOVER_ROUNDS: usize = 3;

/// One list's handover in [`make_owner`]. Asks the server first: the members are told of the next
/// owner before the roles change, and a refusal after that would leave them with a wrong one.
async fn hand_over<S: Sharer>(
    s: &S,
    id: &str,
    list: Option<&NestedList>,
    user_id: &str,
) -> Result<()> {
    s.check_owner(id, user_id).await?;
    // No other key change of this app until the list is handed over.
    let _held = s.state().rotations.lock().await;
    s.engine().sync().await?;
    // Who gave this user the list may have sent a key since: the members hold that one already.
    take_waiting(s, id).await?;
    ensure_owner(s, id, None).await?;
    // A new key the server still asks this user for: made now, else a device of theirs and the
    // new owner's could each make one of the same version (2UISYvKQ).
    let mut fresh = marked_key(s, id).await?;
    // Another device of this user that knows nothing of the handover may send a new key
    // meanwhile, person by person. It names nobody, so whoever takes it no longer has the next
    // owner. Telling them again with that key isn't enough, as it may still arrive after: a newer
    // one of this device's makes it an old key, whose word on the owner doesn't count.
    let mut settled = false;
    for _ in 0..HANDOVER_ROUNDS {
        let told = announce_owner(s, id, list, user_id, fresh).await?;
        // For all this user's devices, before the server is asked: should its answer get lost,
        // [`finish_handover`] goes by it.
        set_list_owner(s.engine(), id, s.me(), Some(user_id), None).await?;
        s.engine().sync().await?;
        // A mark still there says that a device may not be done sending.
        if !marked_key(s, id).await? {
            if held_key_version(s.engine(), id).await? == told {
                match s
                    .make_owner(id, user_id, told)
                    .await
                    .map_err(SharingError::from)
                {
                    Ok(()) => {
                        settled = true;
                        break;
                    }
                    // One came after the last look: again, with a newer one.
                    Err(e) if s.newer_key(&e) => {}
                    Err(e) => {
                        // Without an answer it may have gone through, and so it may when this user
                        // isn't the owner anymore: sent twice on the way, the second one's answer.
                        if s.no_room(&e) {
                            set_list_owner(s.engine(), id, s.me(), None, None).await?;
                        }
                        return Err(e);
                    }
                }
            }
            new_list_key(s, id).await?;
        }
        fresh = true;
    }
    if !settled {
        set_list_owner(s.engine(), id, s.me(), None, None).await?;
        // The key made last names nobody: the members know this user as the owner again, and so
        // do the people invited, once their invitation went out again.
        if let Some(list) = list {
            for p in &s.members(id).await?.invited {
                let _ = invite_again(s, list, p, None).await;
            }
        }
        return Err(fail("The list's key kept changing: it was not handed over").into());
    }
    handed_over(s, id, user_id).await
}

/// What this user's devices note once a list of theirs is `heir`'s.
async fn handed_over<S: Sharer>(s: &S, id: &str, heir: &str) -> Result<()> {
    view_link_handed_over(s.engine(), id).await?;
    let version = held_key_version(s.engine(), id).await?;
    note_list_owner(s.engine(), id, heir, None, None, None, version).await?;
    Ok(())
}

/// A handover of this user's whose answer never came, but which the server made: noted now, or
/// the new owner's keys would never be taken. Only for the one this user was handing it to, still
/// in the list with the key it names. Whether it was one.
async fn finish_handover<S: Sharer>(
    s: &S,
    space: &SpaceInfo,
    owner: &crate::members::ListOwner,
) -> Result<bool> {
    let Some(heir) = owner.next.as_deref().filter(|n| !n.is_empty()) else {
        return Ok(false);
    };
    if space.role == SpaceRole::Owner || space.owner.as_deref() != Some(heir) {
        return Ok(false);
    }
    let res = s.members(&space.id).await?;
    let named = res
        .members
        .iter()
        .find(|p| p.user.id == heir && p.role == Some(SpaceRole::Owner));
    let Some(named) = named else {
        return Ok(false);
    };
    if !vouched(s.engine(), &space.id, &named.user).await? {
        return Ok(false);
    }
    handed_over(s, &space.id, heir).await?;
    // The keys they sent since.
    take_waiting(s, &space.id).await?;
    Ok(true)
}

/// `makeOwner`: hands a list this user owns to another member, and the lists shared inside it
/// that this user owns and they're in; this user stays as an editor. Nothing changes when that
/// person has no room for one of them. Returns how many lists inside it went along.
///
/// # Errors
/// The engine's, the server's ([`Sharer::no_room`] too), "The list does not name …".
pub async fn make_owner<S: Sharer>(
    s: &S,
    lists: &[NestedList],
    list_id: &str,
    user_id: &str,
) -> Result<u32> {
    let mut subs = Vec::new();
    for sub in sublists_deep(lists, list_id) {
        if sub.shared_parent.is_some() && owns(s.engine(), &sub.id).await? {
            subs.push(sub);
        }
    }
    for sub in &subs {
        if let Err(e) = s.check_owner(&sub.id, user_id).await {
            let e = SharingError::from(e);
            if s.no_room(&e) {
                return Err(e);
            }
        }
    }
    let list = lists.iter().find(|l| l.id == list_id);
    hand_over(s, list_id, list, user_id).await?;
    let mut along = 0;
    for sub in subs {
        // Not in it (they left it), or no connection: it stays this user's.
        if hand_over(s, &sub.id, Some(sub), user_id).await.is_ok() {
            along += 1;
        }
    }
    // The roles change with the next pull.
    s.engine().sync().await?;
    Ok(along)
}

/// Keeps the people of this user's archived and trashed lists in step with their areas'. A list or
/// person that fails is tried again after the next sync.
async fn follow_areas<S: Sharer>(s: &S) -> Result<()> {
    for space in s.engine().spaces().await? {
        if space.kind == SpaceKind::List && space.role == SpaceRole::Owner && space.members > 1 {
            // An error: next time.
            let _ = follow_area(s, &space.id).await;
        }
    }
    Ok(())
}

/// [`follow_areas`] for one list. Only what this user's own area says counts, and only of people
/// who went from it after the list came into it and who weren't invited to the list since.
async fn follow_area<S: Sharer>(s: &S, id: &str) -> Result<()> {
    let engine = s.engine();
    let list = engine.storage.get(id).await.map_err(EngineError::from)?;
    let Some(list) = list.and_then(|r| r.payload) else {
        return Ok(());
    };
    let f = fields_of(&list);
    let Some(area) = str_field(f, "parent").filter(|p| !p.is_empty()) else {
        return Ok(());
    };
    let put_away = ["archivedAt", "deletedAt"]
        .into_iter()
        .filter(|k| f.contains_key(*k))
        .map(|k| (truthy(f, k), time_of(&list, k)))
        .collect::<Vec<_>>();
    if put_away.is_empty() {
        return Ok(());
    }
    let nested = time_of(&list, "parent");
    let here = member_words(s, id).await?;
    let gone: Vec<String> = member_words(s, area)
        .await?
        .into_iter()
        .filter(|(user, word)| {
            let later = |t: &String| cmp_utf16(t, &word.at).is_gt();
            // (An invitation they declined, or that was withdrawn, took them out of nothing.)
            word.removed
                && word.joined
                && !later(&nested)
                // Put away then, or it may have been: it is now, or was brought back since.
                && put_away.iter().any(|(is, t)| *is || later(t))
                && here.get(user).is_none_or(|w| !w.removed && !later(&w.at))
        })
        .map(|(user, _)| user)
        .filter(|user| {
            let seen = s.state().followed.borrow();
            user != s.me() && !seen.contains(&(id.to_owned(), user.clone()))
        })
        .collect();
    if gone.is_empty() || !owns_keys(s, area).await? || !owns_keys(s, id).await? {
        return Ok(());
    }
    let people = s.members(area).await?;
    // Shared with a group, the area or the list: people leave one without leaving the lists they
    // were invited to on their own, and are in the list as long as they're in its group.
    let by_group = !people.groups.is_empty() || !s.members(id).await?.groups.is_empty();
    for user in gone {
        // (Or back in the area.)
        let stays = by_group || people.everyone().any(|p| p.user.id == user);
        if !stays {
            remove_from(s, id, &user, &mut BTreeSet::new()).await?;
        }
        let mut seen = s.state().followed.borrow_mut();
        seen.insert((id.to_owned(), user));
    }
    Ok(())
}

/// What a list's member record says of someone ([`member_words`]).
struct MemberWord {
    /// They were taken out.
    removed: bool,
    /// When that was said (for someone never taken out: when the record was made).
    at: String,
    /// They were in it, not only invited: their own app wrote which key they hold
    /// ([`confirm_keys`]).
    joined: bool,
}

/// What a list's member records say of each person.
async fn member_words<S: Sharer>(s: &S, id: &str) -> Result<BTreeMap<String, MemberWord>> {
    let records = s.engine().storage.by_space(id).await;
    let mut said = BTreeMap::<String, MemberWord>::new();
    for p in records
        .map_err(EngineError::from)?
        .into_iter()
        .filter_map(|r| r.payload)
        .filter(|p| type_of(p) == "member")
    {
        let f = fields_of(&p);
        let at = Some(time_of(&p, "removed"))
            .filter(|t| !t.is_empty())
            .unwrap_or_else(|| str_field(&p, "t").unwrap_or_default().to_owned());
        let user = str_field(f, "user").unwrap_or_default().to_owned();
        let word = MemberWord {
            removed: truthy(f, "removed"),
            at,
            joined: truthy(f, "keyVersion"),
        };
        // Two records of one person (their IDs changed once): the later word.
        match said.get(&user) {
            Some(known) if !cmp_utf16(&word.at, &known.at).is_gt() => {}
            _ => {
                said.insert(user, word);
            }
        }
    }
    Ok(said)
}

/// `rekeyLists`: new key versions for lists this user owns that someone who held the key went
/// from (`SpaceInfo.rekey`), and for those with two keys of the newest version (3ogqgHkQ): only a
/// newer one is the same for everyone. A list that fails is tried again after the next sync.
/// Returns how many.
///
/// # Errors
/// The engine's.
pub async fn rekey_lists<S: Sharer>(s: &S) -> Result<u32> {
    follow_areas(s).await?;
    let _held = s.state().rotations.lock().await;
    let mut done = 0;
    for space in s.engine().spaces().await? {
        let Some(mark) = open_mark(s, &space) else {
            continue;
        };
        // An error: next time.
        if rekey_marked(s, &space.id, mark).await.unwrap_or(false) {
            done += 1;
        }
    }
    note_seen(s).await?;
    for (id, version) in s.engine().unopened().await? {
        // An error: next time.
        if rekey_parted(s, &id, version).await.unwrap_or(false) {
            done += 1;
        }
    }
    // An error: next time.
    if renew_old_keys(s).await.unwrap_or(false) {
        done += 1;
    }
    Ok(done)
}

/// How often [`renew_old_keys`] looks, noted in [`PARTED`] under [`OLD_KEYS`].
const OLD_KEYS_MS: i64 = 10 * 60 * 1000;

/// The place in [`PARTED`] of the last look; no list has this ID.
const OLD_KEYS: &str = "";

/// The lists of this user that wait for one new key ([`SpaceInfo::old_key`]): clears the mark of
/// those that have it and nothing left under an older one, and makes it for one more, if
/// everything speaks for it ([`new_old_key`]). One at a time for each person: not for a list with
/// someone in it who still waits for such a key of another list ([`waits_for`]). The key goes to
/// the members, and what's in the list under it, as after any rotation ([`reencrypt_lists`]). The
/// caller holds the lock. Whether it made one.
async fn renew_old_keys<S: Sharer>(s: &S) -> Result<bool> {
    let engine = s.engine();
    let mut waiting = engine.spaces().await?;
    waiting.retain(|x| x.old_key.is_some() && x.role == SpaceRole::Owner);
    let now = engine.shell.wall();
    if waiting.is_empty() || lately(s, OLD_KEYS, now, OLD_KEYS_MS).await? {
        return Ok(false);
    }
    note_parted(s, OLD_KEYS, Some(now)).await?;
    let mut away = BTreeSet::new();
    let mut next = Vec::new();
    for space in &waiting {
        let id = &space.id;
        let Some(mut waits) = waits_for(s, id).await? else {
            // The last pull already says that it can't have one: not a sync for each such list.
            if space.old_key_ready.is_some() && space.rekey.is_none() {
                next.push(id);
            }
            continue;
        };
        let all = waits.is_empty();
        away.append(&mut waits);
        if all
            && space.old_key_ready.is_some()
            && engine.stale_key_count(id).await? == 0
            && at_rest(s, id).await?
        {
            old_key_done(s, space).await?;
        }
    }
    for id in next {
        // An error: the next list, this one another time.
        if new_old_key(s, id, &away).await.unwrap_or(false) {
            return Ok(true);
        }
    }
    Ok(false)
}

/// Who in a list may not have the key yet that this user's app made for it ([`made_key`]): whoever
/// doesn't say that they hold it; a viewer, who can't say it, until a day after it was made.
/// `None`: there's no such key.
async fn waits_for<S: Sharer>(s: &S, id: &str) -> Result<Option<BTreeSet<String>>> {
    let engine = s.engine();
    let Some((version, made)) = made_key(s, id).await? else {
        return Ok(None);
    };
    let day = engine.shell.wall().saturating_sub(made) >= PARTED_MS;
    let mut waits = BTreeSet::new();
    for p in s.members(id).await?.members {
        let holds = match p.role {
            Some(SpaceRole::Owner) => true,
            Some(SpaceRole::Viewer) => day,
            _ => held_version(engine, id, &p.user.id).await? >= version,
        };
        if !holds {
            waits.insert(p.user.id);
        }
    }
    Ok(Some(waits))
}

/// [`Sharer::old_key_done`] for a list as the last pull showed it.
async fn old_key_done<S: Sharer>(s: &S, space: &SpaceInfo) -> Result<()> {
    Ok(s.old_key_done(&space.id, space.old_key.unwrap_or(0))
        .await?)
}

/// The newest version of a list's key that an app of this user made
/// ([`KeyPayload::made`](ensydo_types::payload::KeyPayload)), and when.
async fn made_key<S: Sharer>(s: &S, id: &str) -> Result<Option<(u64, i64)>> {
    let engine = s.engine();
    for version in (1..=held_key_version(engine, id).await?).rev() {
        let key = key_id(engine, id, version).await?;
        if let Some(p) = engine.personal_record(&key).await?.and_then(|r| r.payload)
            && truthy(&p, "made")
        {
            return Ok(Some((
                version,
                parse_hlc(str_field(&p, "t").unwrap_or_default())
                    .map_or(0, |t| i64::try_from(t.wall).unwrap_or(0)),
            )));
        }
    }
    Ok(None)
}

/// Whether this device has nothing of a list that the server doesn't have, and could read all of it.
/// (An entry of the activity log waits a while before it's sent, and gets the key of then.)
async fn at_rest<S: Sharer>(s: &S, id: &str) -> Result<bool> {
    let all = s.engine().storage.by_space(id).await;
    Ok(!all
        .map_err(EngineError::from)?
        .iter()
        .any(|r| r.pending.is_some() || r.dirty && !r.payload.as_ref().is_some_and(is_log)))
}

fn is_log(p: &Obj) -> bool {
    type_of(p) == "log"
}

/// The one new key of a list that waits for it ([`renew_old_keys`]). Only if the server, asked
/// now, and the list itself name the same people, all with the key they have now and none of them
/// `away`, with no invitation or handover open; else it waits. It never says of anyone that
/// they're gone, and makes no second one when another device was faster. Whether it made one.
async fn new_old_key<S: Sharer>(s: &S, id: &str, away: &BTreeSet<String>) -> Result<bool> {
    let engine = s.engine();
    take_waiting(s, id).await?;
    engine.sync().await?;
    let Some(space) = space_of(engine, id).await? else {
        return Ok(false);
    };
    if space.old_key == Some(OLD_KEY_IF_SHARED)
        && space.old_key_ready.is_some()
        && space.members <= 1
        && !ever_shared(engine, id).await?
    {
        old_key_done(s, &space).await?;
        return Ok(false);
    }
    let version = held_key_version(engine, id).await?;
    if space.old_key.is_none()
        || space.old_key_ready.is_none()
        || space.rekey.is_some()
        || version == 0
        || made_key(s, id).await?.is_some()
        || !at_rest(s, id).await?
        || !owns_keys(s, id).await?
        || list_owner(engine, id)
            .await?
            .is_some_and(|o| o.next.is_some())
    {
        return Ok(false);
    }
    let mut named = member_words(s, id).await?;
    named.retain(|user, word| !word.removed && user != s.me());
    let people = s.members(id).await?;
    if !people.invited.is_empty() || !people.pending.is_empty() {
        return Ok(false);
    }
    for p in people.members.iter().filter(|p| p.user.id != s.me()) {
        if named.remove(&p.user.id).is_none()
            || away.contains(&p.user.id)
            || !sealable(&p.user)
            || !vouched(engine, id, &p.user).await?
            || (p.role != Some(SpaceRole::Viewer)
                && held_version(engine, id, &p.user.id).await? < version)
        {
            return Ok(false);
        }
    }
    if !named.is_empty() {
        return Ok(false);
    }
    // Again, for a list that got its key since `away` was put together: from another device, or
    // from this one, cut off while sending it.
    for other in engine.spaces().await? {
        if other.old_key.is_some()
            && other.role == SpaceRole::Owner
            && let Some(waits) = waits_for(s, &other.id).await?
            && people.members.iter().any(|p| waits.contains(&p.user.id))
        {
            return Ok(false);
        }
    }
    rotate_space_key(engine, id, Some(version)).await?;
    Ok(true)
}

/// Meta: when this device last made a new key for a list because of two keys of one version
/// ([`rekey_parted`]), by list.
const PARTED: &str = "partedKeys";

/// How long until [`rekey_parted`] makes another one for the same list: a record nobody can open
/// (damaged, or made so on purpose) doesn't ask for one after the other.
const PARTED_MS: i64 = 24 * 60 * 60 * 1000;

/// A new key version for a list this user owns whose records under `version` don't open with
/// this device's key of that version, if that's the newest. At most one in [`PARTED_MS`]. The
/// caller holds the lock. Whether it made one.
async fn rekey_parted<S: Sharer>(s: &S, id: &str, version: u64) -> Result<bool> {
    let engine = s.engine();
    // (An older version's records wait for whoever can read them.)
    if held_key_version(engine, id).await? != version {
        return Ok(false);
    }
    let now = engine.shell.wall();
    if lately(s, id, now, PARTED_MS).await?
        || !owns(engine, id).await?
        || !ever_shared(engine, id).await?
    {
        return Ok(false);
    }
    take_waiting(s, id).await?;
    if held_key_version(engine, id).await? != version || !owns_keys(s, id).await? {
        return Ok(false);
    }
    // Noted before it starts: cut off halfway, it isn't made over and over.
    note_parted(s, id, Some(now)).await?;
    let made = new_list_key(s, id).await;
    if made.is_err() && held_key_version(engine, id).await? == version {
        note_parted(s, id, None).await?;
    }
    made.map(|()| true)
}

/// Whether a list's time in [`PARTED`] is less than `ms` ago. (A time ahead of the clock doesn't
/// count: the clock was wrong then.)
async fn lately<S: Sharer>(s: &S, id: &str, now: i64, ms: i64) -> Result<bool> {
    let saved = s
        .engine()
        .storage
        .get_meta(PARTED)
        .await
        .map_err(EngineError::from)?;
    let last = meta_map(saved.as_deref())?.get(id).and_then(Value::as_i64);
    Ok(last.is_some_and(|t| t <= now && now.saturating_sub(t) < ms))
}

/// Writes, or takes back, a list's time in [`PARTED`].
async fn note_parted<S: Sharer>(s: &S, id: &str, at: Option<i64>) -> Result<()> {
    let storage = &s.engine().storage;
    storage
        .update_meta(PARTED, &mut |saved| {
            let mut m = meta_map(saved.as_deref()).unwrap_or_default();
            match at {
                Some(at) => m.insert(id.to_owned(), json!(at)),
                None => m.shift_remove(id),
            };
            Some(stringify(&Value::Object(m)))
        })
        .await
        .map_err(EngineError::from)?;
    Ok(())
}

/// Meta: the newest version of each list's key of which this device saw another one, by list. What
/// this device can read under it, others may not be able to, also once it can read all of theirs.
const PARTED_SEEN: &str = "partedSeen";

/// Keeps what the engine saw since the app started ([`SyncEngine::parted`]) in [`PARTED_SEEN`].
async fn note_seen<S: Sharer>(s: &S) -> Result<()> {
    let seen = s.engine().parted();
    if seen.is_empty() {
        return Ok(());
    }
    let noted = parted_seen(s).await?;
    if seen
        .iter()
        .all(|(id, v)| noted.get(id).is_some_and(|n| n >= v))
    {
        return Ok(());
    }
    s.engine()
        .storage
        .update_meta(PARTED_SEEN, &mut |saved| {
            let mut m = meta_map(saved.as_deref()).unwrap_or_default();
            for (id, v) in &seen {
                let old = m.get(id).and_then(Value::as_u64).unwrap_or(0);
                m.insert(id.clone(), json!(old.max(*v)));
            }
            Some(stringify(&Value::Object(m)))
        })
        .await
        .map_err(EngineError::from)?;
    Ok(())
}

/// What [`PARTED_SEEN`] says.
async fn parted_seen<S: Sharer>(s: &S) -> Result<BTreeMap<String, u64>> {
    let saved = s
        .engine()
        .storage
        .get_meta(PARTED_SEEN)
        .await
        .map_err(EngineError::from)?;
    Ok(meta_map(saved.as_deref())?
        .into_iter()
        .filter_map(|(id, v)| Some((id, v.as_u64()?)))
        .collect())
}

/// The newest version of a list's key older than `newest` under which records don't open with
/// this device's key of that version (`unopened`: the engine's).
fn parted_below(unopened: &BTreeSet<(String, u64)>, id: &str, newest: u64) -> Option<u64> {
    unopened
        .iter()
        .filter(|(list, v)| list == id && *v < newest)
        .map(|(_, v)| *v)
        .max()
}

/// `confirmKeyVersions`: says in each shared list this user is in, but doesn't own, which version
/// of its key they hold; and that they can't read something under an older version
/// ([`ask_rewrite`]). Returns how many lists it wrote in.
///
/// # Errors
/// The engine's.
pub async fn confirm_key_versions<S: Sharer>(s: &S) -> Result<u32> {
    let engine = s.engine();
    let mut done = 0;
    let unopened = engine.unopened().await?;
    for space in engine.spaces().await? {
        if space.kind != SpaceKind::List || space.members <= 1 || space.role == SpaceRole::Viewer {
            continue;
        }
        // An owner says no version, only its key, where the list still names one from before
        // the identity reset.
        let step = async {
            if space.role == SpaceRole::Owner {
                return vouch_for_self(engine, &space.id).await;
            }
            let mut wrote = confirm_keys(engine, &space.id).await?;
            let newest = held_key_version(engine, &space.id).await?;
            // (An owner's request waits: `reencrypt_lists`.)
            if let Some(version) = parted_below(&unopened, &space.id, newest)
                && unasked(engine, &space.id, version).await?
            {
                wrote |= ask_rewrite(engine, &space.id).await?;
            }
            Ok::<_, EngineError>(wrote)
        };
        // An error: next time.
        if step.await.unwrap_or(false) {
            done += 1;
        }
    }
    Ok(done)
}

/// `SENT_AGAIN`: meta, the key versions [`reencrypt_lists`] sent someone again, by
/// `<list>:<user>:<their key>`, on this device.
pub const SENT_AGAIN: &str = "keysSentAgain:v2";

/// `reencryptLists`: re-encrypts what's still under older key versions in the lists this user
/// owns, once everyone in the list holds the newest version. Where people hold different keys of
/// one older version (3ogqgHkQ), the owner can't read all of it: there everyone who may write
/// re-encrypts the content they can read, at once ([`parted_content`]). A step at a time, each
/// pushed by the next sync. Returns how many records it marked.
///
/// # Errors
/// The engine's.
pub async fn reencrypt_lists<S: Sharer>(s: &S) -> Result<usize> {
    let engine = s.engine();
    let mut marked = 0;
    let unopened = engine.unopened().await?;
    let seen = parted_seen(s).await?;
    for id in engine.take_rekeyable() {
        s.state().settled.borrow_mut().remove(&id);
    }
    for space in engine.spaces().await? {
        if space.kind != SpaceKind::List || space.role == SpaceRole::Viewer {
            continue;
        }
        let version = held_key_version(engine, &space.id).await?;
        // Never rotated, or nothing left at that version.
        if version < 2 {
            continue;
        }
        let step = async {
            // What this user can't read, and hasn't asked for yet.
            let ask = match parted_below(&unopened, &space.id, version) {
                Some(v) if space.role == SpaceRole::Owner => unasked(engine, &space.id, v).await?,
                _ => false,
            };
            if !ask && s.state().settled.borrow().get(&space.id) == Some(&version) {
                return Ok(0);
            }
            let owned = owns_keys(s, &space.id).await?;
            if !ask && engine.stale_key_count(&space.id).await? == 0 {
                s.state()
                    .settled
                    .borrow_mut()
                    .insert(space.id.clone(), version);
                return Ok(0);
            }
            if owned && everyone_holds(s, &space.id, version).await? {
                // Only now: under the newest key a device with only the one before can't read the
                // owner's member record, by which it knows that the new key is from them.
                if ask {
                    ask_rewrite(engine, &space.id).await?;
                }
                return Ok(engine.reencrypt(&space.id, REENCRYPT_STEP).await?);
            }
            let done = parted_content(s, &space.id, version, seen.get(&space.id).copied()).await?;
            // Nothing to do until something comes in. (The owner looks each time who holds it.)
            if done == 0 && !owned {
                s.state()
                    .settled
                    .borrow_mut()
                    .insert(space.id.clone(), version);
            }
            Ok::<_, SharingError>(done)
        };
        // An error: next time.
        marked += step.await.unwrap_or(0);
    }
    Ok(marked)
}

/// Re-encrypts what others in a list may not be able to read though this device can: what's under
/// a version of which it saw another key, and under those someone in the list asks for
/// ([`ask_rewrite`]). The content doesn't wait until everyone holds the newest key: who doesn't
/// yet can't read a new edit either, until they do. The list's own and its member records do
/// ([`others_hold`]): by them a device with only the key before knows whom the new one is from.
/// Returns how many records it marked.
async fn parted_content<S: Sharer>(
    s: &S,
    id: &str,
    newest: u64,
    seen: Option<u64>,
) -> Result<usize> {
    let engine = s.engine();
    let said = keys_said(engine, id).await?;
    let owner = list_owner(engine, id).await?.map(|o| o.user);
    // Asks the server for the members only if the list itself says that they all hold it.
    let all_say = owner.is_some()
        && said
            .iter()
            .all(|m| m.holds >= newest || owner.as_ref() == Some(&m.user));
    let mut below = seen.map_or(0, |v| v.saturating_add(1)).min(newest);
    let mut people = None;
    for ask in &said {
        let Some(version) = ask.rewrite.filter(|v| *v > below && *v <= newest) else {
            continue;
        };
        if !engine.stale_below(id, version, all_say).await? {
            continue;
        }
        // Only for people the list names with the key the server gives for them.
        let listed = match &people {
            Some(p) => p,
            None => people.insert(s.members(id).await?),
        };
        let person = listed.members.iter().find(|p| p.user.id == ask.user);
        if let Some(p) = person
            && vouched(engine, id, &p.user).await?
        {
            below = version;
        }
    }
    if below == 0 {
        return Ok(0);
    }
    let mut all = false;
    if let Some(owner) = owner.filter(|_| all_say)
        && engine.stale_below(id, below, true).await?
    {
        let listed = match people {
            Some(p) => p,
            None => s.members(id).await?,
        };
        all = others_hold(s, id, newest, &owner, &listed).await?;
    }
    Ok(engine
        .reencrypt_below(id, below, all, REENCRYPT_STEP)
        .await?)
}

/// [`everyone_holds`] for someone who isn't the list's owner, and so can't send anyone its key:
/// nobody's invitation is open, and everyone but the owner (who made the version, and says
/// none) says in the list that they hold it. Never with a viewer in the list, who can't say.
async fn others_hold<S: Sharer>(
    s: &S,
    id: &str,
    version: u64,
    owner: &str,
    listed: &MembersResponse,
) -> Result<bool> {
    if !listed.invited.is_empty() {
        return Ok(false);
    }
    let engine = s.engine();
    for p in &listed.members {
        if p.user.id == s.me() {
            continue;
        }
        let owns = p.role == Some(SpaceRole::Owner);
        if owns != (p.user.id == owner)
            || p.role == Some(SpaceRole::Viewer)
            || !vouched(engine, id, &p.user).await?
            || (!owns && held_version(engine, id, &p.user.id).await? < version)
        {
            return Ok(false);
        }
    }
    Ok(true)
}

/// Someone the list says is gone, though this user, its owner, invited them again after that: a
/// device of theirs noted them as gone while another one sent the invitation (7sJk3b7t). Written
/// into the list anew if the server, asked after that was seen, still names them with that key;
/// else they're out. Whether the list vouches for them now.
async fn back_in<S: Sharer>(s: &S, id: &str, user: &UserInfo) -> Result<bool> {
    let engine = s.engine();
    if !gone_with_key(engine, id, user).await? || !invited_since(engine, id, user).await? {
        return Ok(false);
    }
    let people = s.members(id).await?;
    let same = |p: &Person| p.user.id == user.id && p.user.public_key == user.public_key;
    if !people.everyone().any(same) {
        note_out(engine, id, &user.id, &user.public_key).await?;
        return Ok(false);
    }
    vouch_invited(engine, id, user).await?;
    Ok(vouched(engine, id, user).await?)
}

/// `everyoneHolds`: whether everyone in a list holds its newest key version, as the list says.
/// Those whose record says an older version, or none, get the newest key again (once per
/// version: their invitation may have come from someone without it yet); a viewer counts once it
/// was sent to them. Nobody does while someone invited hasn't answered.
async fn everyone_holds<S: Sharer>(s: &S, id: &str, version: u64) -> Result<bool> {
    let engine = s.engine();
    let res = s.members(id).await?;
    let mut all = res.invited.is_empty();
    for p in &res.members {
        if p.user.id == s.me() {
            continue;
        }
        if !sealable(&p.user)
            || !(vouched(engine, id, &p.user).await? || back_in(s, id, &p.user).await?)
        {
            all = false;
            continue;
        }
        // A viewer can't write a member record to say which version they hold.
        if p.role == Some(SpaceRole::Viewer) {
            send_again(s, id, &p.user, version).await?;
            invitation_done(engine, id, &p.user).await?;
            continue;
        }
        let held = held_version(engine, id, &p.user.id).await?;
        if held >= version {
            invitation_done(engine, id, &p.user).await?;
            continue;
        }
        all = false;
        send_again(s, id, &p.user, version).await?;
    }
    Ok(all)
}

/// A map kept in meta ([`SENT_AGAIN`], [`KEYS_SEEN`]) as stored (`'{}'` for none).
fn meta_map(saved: Option<&str>) -> Result<serde_json::Map<String, Value>, EngineError> {
    let text = saved.filter(|t| !t.is_empty()).unwrap_or("{}");
    match serde_json::from_str::<Value>(text) {
        Ok(Value::Object(m)) => Ok(m),
        Ok(_) => Ok(serde_json::Map::new()),
        Err(e) => Err(fail(format!("SyntaxError: {e}"))),
    }
}

/// `sendAgain`: sends a member a list's newest key again, unless this device did already, to
/// that key of theirs.
async fn send_again<S: Sharer>(s: &S, id: &str, user: &UserInfo, version: u64) -> Result<()> {
    let engine = s.engine();
    let storage = &engine.storage;
    let saved = storage
        .get_meta(SENT_AGAIN)
        .await
        .map_err(EngineError::from)?;
    let sent = meta_map(saved.as_deref())?;
    let at = format!("{id}:{}:{}", user.id, user.public_key);
    #[expect(clippy::cast_precision_loss, reason = "key versions stay below 2^53")]
    let v = version as f64;
    if sent.get(&at).and_then(Value::as_f64).unwrap_or(0.0) >= v {
        return Ok(());
    }
    let sealed = seal_space_key(engine, id, user, &Obj::new()).await?;
    s.share_key(id, &key_request(user, sealed, version)).await?;
    let mut bad = None;
    storage
        .update_meta(SENT_AGAIN, &mut |saved| match meta_map(saved.as_deref()) {
            Ok(mut m) => {
                m.insert(at.clone(), json!(version));
                Some(stringify(&Value::Object(m)))
            }
            Err(e) => {
                bad = Some(e);
                saved
            }
        })
        .await
        .map_err(EngineError::from)?;
    match bad {
        Some(e) => Err(e.into()),
        None => Ok(()),
    }
}

/// How long a pending share lasts on the server, and a day to spare.
pub const PENDING_MS: f64 = 15.0 * 24.0 * 60.0 * 60.0 * 1000.0;

/// An address as noted: trimmed, lower case.
fn address_of(email: &str) -> String {
    trim(email).to_lowercase()
}

/// The `invited` record of an address in a list.
async fn invited_ref<St: StorageAdapter, T: Transport, Sh: Shell>(
    engine: &SyncEngine<St, T, Sh>,
    list_id: &str,
    address: &str,
) -> Result<RecordRef, EngineError> {
    let id = record_ids::invited(engine.id_key().await?.as_slice(), list_id, address)
        .map_err(|e| fail(e.to_string()))?;
    Ok(RecordRef {
        space_id: engine.personal_space().to_owned(),
        id,
        key_id: "master".into(),
    })
}

/// `noteInvited`: notes that this user invited an address to a list by email (a pending share),
/// so their app sends that address's account the list's keys once it's ready. `now` in ms.
///
/// # Errors
/// The engine's; an invalid `now`.
pub async fn note_invited<St: StorageAdapter, T: Transport, Sh: Shell>(
    engine: &SyncEngine<St, T, Sh>,
    list_id: &str,
    email: &str,
    now: f64,
) -> Result<(), EngineError> {
    let address = address_of(email);
    let r = invited_ref(engine, list_id, &address).await?;
    let clock = engine.edit_clock();
    let mut next = |prev: &str| clock(prev);
    let at = iso_string(now)?;
    let values = vec![
        ("list".to_owned(), Some(json!(list_id))),
        ("email".to_owned(), Some(json!(address))),
        ("at".to_owned(), Some(json!(at))),
        ("done".to_owned(), Some(json!(false))),
    ];
    engine
        .write(&r, |cur| {
            if let Some(cur) = cur.filter(|c| type_of(c) == "invited") {
                return Ok(set_fields(cur, &values, &mut next)?);
            }
            let mut fields = Obj::new();
            fields.insert("list".into(), json!(list_id));
            fields.insert("email".into(), json!(address));
            fields.insert("at".into(), json!(at));
            let mut p = Obj::new();
            p.insert("type".into(), json!("invited"));
            p.insert("schema".into(), json!(PAYLOAD_SCHEMA));
            p.insert("t".into(), json!(next("")));
            p.insert("fields".into(), Value::Object(fields));
            Ok(p)
        })
        .await
}

/// `invitedDone`: the invitation to an address went out, or the user withdrew it.
///
/// # Errors
/// The engine's.
pub async fn invited_done<St: StorageAdapter, T: Transport, Sh: Shell>(
    engine: &SyncEngine<St, T, Sh>,
    list_id: &str,
    email: &str,
) -> Result<(), EngineError> {
    let r = invited_ref(engine, list_id, &address_of(email)).await?;
    let cur = engine.personal_record(&r.id).await?.and_then(|r| r.payload);
    if !cur.is_some_and(|p| type_of(&p) == "invited" && !truthy(fields_of(&p), "done")) {
        return Ok(());
    }
    let clock = engine.edit_clock();
    let mut next = |prev: &str| clock(prev);
    let values = vec![("done".to_owned(), Some(json!(true)))];
    engine
        .write(&r, |cur| match cur {
            Some(c) if type_of(c) == "invited" => Ok(set_fields(c, &values, &mut next)?),
            Some(c) => Ok(c.clone()),
            None => Err(fail("The invitation record is gone")),
        })
        .await
}

/// `invitedHere`: whether this user's devices invited the address to the list by email, lately
/// and still open. `now` in ms.
///
/// # Errors
/// The engine's.
pub async fn invited_here<St: StorageAdapter, T: Transport, Sh: Shell>(
    engine: &SyncEngine<St, T, Sh>,
    list_id: &str,
    address: &str,
    now: f64,
) -> Result<bool, EngineError> {
    let r = invited_ref(engine, list_id, address).await?;
    let Some(p) = engine.personal_record(&r.id).await?.and_then(|r| r.payload) else {
        return Ok(false);
    };
    if type_of(&p) != "invited" {
        return Ok(false);
    }
    let f = fields_of(&p);
    let at = str_field(f, "at").map_or(f64::NAN, parse_date);
    Ok(str_field(f, "list") == Some(list_id)
        && str_field(f, "email") == Some(address)
        && !truthy(f, "done")
        && now - at < PENDING_MS)
}

/// `KEYS_SEEN`: meta, each shared list's `membersTag` when [`take_new_keys`] last looked at its
/// members, on this device.
pub const KEYS_SEEN: &str = "newKeysSeen";

/// `takeNewKeys`: after the identity reset (M51bVT2d), takes the new keys of the people in this
/// user's shared lists as soon as the server has them, so a key the server swaps in later warns.
/// A list is looked at again only when its members changed. Returns how many lists it asked the
/// server about.
///
/// # Errors
/// The engine's; a stored map that isn't JSON.
pub async fn take_new_keys<S: Sharer>(s: &S) -> Result<u32> {
    let engine = s.engine();
    let epoch = engine.identity_epoch().await?;
    if epoch < 2 {
        return Ok(0);
    }
    let saved = engine
        .storage
        .get_meta(KEYS_SEEN)
        .await
        .map_err(EngineError::from)?;
    let mut seen = meta_map(saved.as_deref())?;
    let mut done = 0;
    let mut noted = false;
    for space in engine.spaces().await? {
        if space.kind != SpaceKind::List || space.members <= 1 {
            continue;
        }
        let Some(tag) = space.members_tag.as_deref().filter(|t| !t.is_empty()) else {
            continue;
        };
        if seen.get(&space.id).and_then(Value::as_str) == Some(tag) {
            continue;
        }
        let step = async {
            // Only where the list or this user's contacts still name someone by an older key.
            if !older_keys_in(engine, &space.id, s.me(), f64::from(epoch)).await? {
                return Ok(false);
            }
            let res = s.members(&space.id).await?;
            for p in &res.members {
                let p = &p.user;
                if p.id == s.me() || p.public_key.is_empty() {
                    continue;
                }
                if check_key(engine, p).await?.status == KeyStatus::New {
                    continue;
                }
                vouched(engine, &space.id, p).await?;
            }
            Ok::<_, SharingError>(true)
        };
        // An error: next time.
        let Ok(asked) = step.await else { continue };
        if asked {
            done += 1;
        }
        seen.insert(space.id.clone(), json!(tag));
        noted = true;
    }
    if noted {
        engine
            .storage
            .set_meta(KEYS_SEEN, &stringify(&Value::Object(seen)))
            .await
            .map_err(EngineError::from)?;
    }
    Ok(done)
}

/// `olderKeysIn`: whether a list's member records, or this user's contacts of its members, hold
/// a key of an older generation.
async fn older_keys_in<St: StorageAdapter, T: Transport, Sh: Shell>(
    engine: &SyncEngine<St, T, Sh>,
    list_id: &str,
    me: &str,
    epoch: f64,
) -> Result<bool> {
    for r in engine
        .storage
        .by_space(list_id)
        .await
        .map_err(EngineError::from)?
    {
        let Some(p) = &r.payload else { continue };
        if type_of(p) != "member" {
            continue;
        }
        let f = fields_of(p);
        let user = str_field(f, "user").unwrap_or_default();
        if user == me || truthy(f, "removed") {
            continue;
        }
        if key_epoch_of(f) < epoch {
            return Ok(true);
        }
        let contact = get_contact(engine, user).await?;
        if contact.map_or(epoch, |c| c.key_epoch) < epoch {
            return Ok(true);
        }
    }
    Ok(false)
}

/// `ensureOwner`: notes a list's owner, once, on a device that has no owner record for it. The
/// user themselves as the server says; someone else only once the list's member records name them
/// with the key the server gives for them. The server's word never names anyone in a list.
/// `people`: the list's members and invitations, if the caller has them. Whether it noted one.
async fn ensure_owner<S: Sharer>(
    s: &S,
    id: &str,
    people: Option<&MembersResponse>,
) -> Result<bool> {
    let engine = s.engine();
    if list_owner(engine, id).await?.is_some() {
        return Ok(false);
    }
    let Some(space) = space_of(engine, id).await? else {
        return Ok(false);
    };
    if space.kind != SpaceKind::List {
        return Ok(false);
    }
    if space.role == SpaceRole::Owner && space.members <= 1 {
        set_list_owner(engine, id, s.me(), None, None).await?;
        return Ok(true);
    }
    let fetched;
    let res = match people {
        Some(p) => p,
        None => {
            fetched = s.members(id).await?;
            &fetched
        }
    };
    let Some(owner) = res
        .members
        .iter()
        .find(|p| p.role == Some(SpaceRole::Owner))
    else {
        return Ok(false);
    };
    let owner = &owner.user;
    if has_member_records(engine, id).await? {
        let named = if owner.id == s.me() {
            let key = engine.identity()?.public_key;
            named_with_key(engine, id, &owner.id, &key).await?
        } else {
            vouched(engine, id, owner).await?
        };
        if !named {
            return Ok(false);
        }
        if owner.id != s.me() && check_key(engine, owner).await?.status == KeyStatus::New {
            trust_contact(engine, owner, false).await?;
        }
        set_list_owner(engine, id, &owner.id, None, None).await?;
        return Ok(true);
    }
    // Nobody in the list says who's in it. This user's own list: the others name themselves with
    // their next sync ([`confirm_key_versions`]). Someone else's: once its records name the owner.
    if owner.id != s.me() {
        return Ok(false);
    }
    if space.role != SpaceRole::Viewer {
        vouch_for_self(engine, id).await?;
    }
    set_list_owner(engine, id, s.me(), None, None).await?;
    Ok(true)
}

/// `hasMemberRecords`: whether a list has any member record.
pub(crate) async fn has_member_records<St: StorageAdapter, T: Transport, Sh: Shell>(
    engine: &SyncEngine<St, T, Sh>,
    id: &str,
) -> Result<bool, EngineError> {
    Ok(engine
        .storage
        .by_space(id)
        .await?
        .iter()
        .any(|r| r.payload.as_ref().is_some_and(|p| type_of(p) == "member")))
}

/// `followHeir`: after the owner this user's devices know left the list without handing it over,
/// the member the server handed it to is the owner from now on, if it's this user or someone
/// the list itself names with the key the server gives for them. The owner who left stays as
/// `prior`. Whether it noted one.
async fn follow_heir<S: Sharer>(
    s: &S,
    space: &SpaceInfo,
    owner: &crate::members::ListOwner,
) -> Result<bool> {
    let engine = s.engine();
    if owner.user == s.me() {
        return finish_handover(s, space, owner).await;
    }
    let named = if space.role == SpaceRole::Owner {
        Some(s.me())
    } else {
        space.owner.as_deref()
    };
    // The one the owner said they hand it to: their first key version makes them the owner.
    let Some(named) = named.filter(|n| !n.is_empty()) else {
        return Ok(false);
    };
    if named == owner.user || Some(named) == owner.next.as_deref() {
        return Ok(false);
    }
    let res = s.members(&space.id).await?;
    // Still in it: handed over the usual way, and the owner's word is on its way.
    if res.members.iter().any(|p| p.user.id == owner.user) {
        return Ok(false);
    }
    // The one they handed it to may have handed it on: what that one sent is taken as from the
    // next owner now, and never once someone else is noted (3ogqgHkQ).
    if take_waiting(s, &space.id).await?
        && list_owner(engine, &space.id).await?.as_ref() != Some(owner)
    {
        return Ok(true);
    }
    if space.role == SpaceRole::Owner {
        set_list_owner(engine, &space.id, s.me(), None, Some(Some(&owner.user))).await?;
        return Ok(true);
    }
    let Some(heir) = res
        .members
        .iter()
        .find(|p| p.role == Some(SpaceRole::Owner))
    else {
        return Ok(false);
    };
    let heir = &heir.user;
    if heir.id == s.me() || !vouched(engine, &space.id, heir).await? {
        return Ok(false);
    }
    if check_key(engine, heir).await?.status == KeyStatus::New {
        trust_contact(engine, heir, false).await?;
    }
    set_list_owner(engine, &space.id, &heir.id, None, Some(Some(&owner.user))).await?;
    Ok(true)
}

/// `ensureOwners`: notes the owner (and members) of each list that has no owner record yet, and
/// the new owner of a list whose owner deleted their account. A list that fails is tried again
/// next time. Returns how many were noted.
///
/// # Errors
/// The engine's.
pub async fn ensure_owners<S: Sharer>(s: &S) -> Result<u32> {
    let mut done = 0;
    for space in s.engine().spaces().await? {
        if space.kind != SpaceKind::List {
            continue;
        }
        let step = async {
            match list_owner(s.engine(), &space.id).await? {
                Some(owner) => follow_heir(s, &space, &owner).await,
                None => ensure_owner(s, &space.id, None).await,
            }
        };
        // An error: next time.
        if step.await.unwrap_or(false) {
            done += 1;
        }
    }
    Ok(done)
}

/// `leaveList`: leaves a list shared with this user, and the lists shared inside it.
///
/// # Errors
/// The engine's, the server's.
pub async fn leave_list<S: Sharer>(s: &S, lists: &[NestedList], list_id: &str) -> Result<()> {
    for sub in sublists_deep(lists, list_id) {
        if sub.shared_parent.is_none() || owns(s.engine(), &sub.id).await? {
            continue;
        }
        let _ = s.remove_member(&sub.id, s.me()).await;
    }
    s.remove_member(list_id, s.me()).await?;
    Ok(())
}

// ---------------------------------------------------------------------------------- Areas

/// `project(await engine.storage.all())` as far as the housekeeping reads it (TS's defaults:
/// the Inbox named "Inbox", this user guessed): [`lists_view_records`] with the areas' spaces,
/// not every task. It reads only `lists`, `all_lists` (with each list's `parent`) and, for
/// [`move_out_of_areas`], the areas' own tasks, which this projects exactly as the whole store
/// does; the web reads its live view, the core would walk the store after every sync.
async fn view_of<St: StorageAdapter, T: Transport, Sh: Shell>(
    engine: &SyncEngine<St, T, Sh>,
) -> Result<ViewData, EngineError> {
    let records = lists_view_records(engine, true).await?;
    let records = records.into_iter().map(|r| Record {
        id: r.id,
        space_id: r.space_id,
        payload: r.payload,
    });
    let watched = IndexMap::new();
    let owners = engine.list_owners().await?;
    Ok(project(
        records,
        &ViewOptions {
            inbox_name: "Inbox",
            me: None,
            watched: &watched,
            owners: &owners,
        },
    ))
}

/// The records a view of the lists needs, so a flow that only walks lists doesn't read every
/// task: the lists' own records (`listRecords`: their order, names, kinds and shared nesting),
/// this user's `placement` records from the personal space (where they put an unshared list:
/// a list's `parent` comes from them) and, with `areas`, every record in the areas' spaces (the
/// areas' own tasks, which [`move_out_of_areas`] reads). `project` over these gives the same
/// `lists`, `archived_lists`, `trashed_lists` and `all_lists` (fields and `parent` included) as
/// over the whole store.
///
/// # Errors
/// The storage's.
pub async fn lists_view_records<St: StorageAdapter, T: Transport, Sh: Shell>(
    engine: &SyncEngine<St, T, Sh>,
    areas: bool,
) -> Result<Vec<crate::sync::storage::LocalRecord>, EngineError> {
    let mut records = engine
        .storage
        .list_records()
        .await
        .map_err(EngineError::from)?;
    let personal = engine
        .storage
        .by_space(engine.personal_space())
        .await
        .map_err(EngineError::from)?;
    records.extend(personal.into_iter().filter(is_placement));
    if areas {
        for area in area_ids(&records) {
            let inside = engine
                .storage
                .by_space(&area)
                .await
                .map_err(EngineError::from)?;
            records.extend(inside.into_iter().filter(|r| r.id != r.space_id));
        }
    }
    Ok(records)
}

/// A `placement` record (where this user put a list).
fn is_placement(r: &crate::sync::storage::LocalRecord) -> bool {
    r.payload
        .as_ref()
        .and_then(|p| p.get("type"))
        .and_then(Value::as_str)
        == Some("placement")
}

/// The IDs of the areas among the lists' own records (`kind: 'area'`).
fn area_ids(lists: &[crate::sync::storage::LocalRecord]) -> Vec<String> {
    lists
        .iter()
        .filter(|r| {
            r.payload
                .as_ref()
                .and_then(|p| p.get("fields"))
                .and_then(|f| f.get("kind"))
                .and_then(Value::as_str)
                == Some("area")
        })
        .map(|r| r.id.clone())
        .collect()
}

/// A string field of a view object, `None` for null, missing or `''` (JS's falsy string).
fn text_of(f: &Obj, name: &str) -> Option<String> {
    str_field(f, name)
        .filter(|s| !s.is_empty())
        .map(str::to_owned)
}

/// A view list as the sharing flows read it.
fn nested_of(f: &Obj) -> NestedList {
    NestedList {
        id: str_field(f, "id").unwrap_or_default().to_owned(),
        name: str_field(f, "name").unwrap_or_default().to_owned(),
        parent: text_of(f, "parent"),
        shared_parent: text_of(f, "sharedParent"),
        for_routine: truthy(f, "forRoutine"),
    }
}

/// The view's lists of these IDs as the sharing flows read them.
fn nested_lists<'a>(view: &ViewData, ids: impl IntoIterator<Item = &'a String>) -> Vec<NestedList> {
    ids.into_iter()
        .filter_map(|id| view.all_lists.get(id))
        .map(|l| nested_of(&l.fields))
        .collect()
}

/// The lists of the view as the sharing flows read them: the web passes `view.lists` (the
/// active lists, Inbox first, then by order, which its `NestedList`s are cast from), so this walks
/// that ordered list of IDs and looks each up in `all_lists`. Archived and trashed lists aren't
/// in it: a flow doesn't share them along ([`every_nested_list_of`] has them).
#[must_use]
pub fn nested_lists_of(view: &ViewData) -> Vec<NestedList> {
    nested_lists(view, &view.lists)
}

/// Every list of the view, the archived and trashed ones too: what the flows about people walk
/// ([`set_role`], [`remove_from_list`], [`make_owner`], [`leave_list`]). A list put away keeps its
/// members and its key.
#[must_use]
pub fn every_nested_list_of(view: &ViewData) -> Vec<NestedList> {
    let ids = view.lists.iter().chain(&view.archived_lists);
    nested_lists(view, ids.chain(&view.trashed_lists))
}

/// What an area is made with: `createArea`'s `values`.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct AreaValues {
    /// Its name.
    pub name: String,
    /// Its place among the lists.
    pub order: String,
    /// Its icon, if any.
    pub icon: Option<String>,
    /// Its colour, if any.
    pub color: Option<String>,
}

/// `createArea`: an area, a list record with `kind: 'area'` that holds lists and no tasks, with
/// its own space, key and owner like any list. `id`: a worked-out one, else a new one.
///
/// # Errors
/// The engine's.
pub async fn create_area<St: StorageAdapter, T: Transport, Sh: Shell>(
    engine: &SyncEngine<St, T, Sh>,
    values: &AreaValues,
    id: Option<String>,
) -> Result<String, EngineError> {
    let mut first = Obj::new();
    first.insert("name".into(), Value::from(values.name.clone()));
    first.insert("order".into(), Value::from(values.order.clone()));
    let area = create_list(engine, &first, id).await?;
    let mut then = Obj::new();
    then.insert("kind".into(), json!("area"));
    then.insert("icon".into(), json!(values.icon));
    then.insert("color".into(), json!(values.color));
    update_list(engine, &area, then).await?;
    Ok(area)
}

/// `ensurePersonalArea`: the user's own "Personal" area, made when they have no area of their own
/// that isn't shared, first among their lists. Its ID is worked out (`personalAreaId`), so
/// devices doing it at once make one; once made (or made before with todo's labels) it isn't
/// made again. `view`: the local data's current view, when the caller keeps one (spares reading
/// every record). Returns the area's ID and order, or `None`.
///
/// # Errors
/// The engine's.
pub async fn ensure_personal_area<St: StorageAdapter, T: Transport, Sh: Shell>(
    engine: &SyncEngine<St, T, Sh>,
    name: &str,
    view: Option<ViewData>,
) -> Result<Option<(String, String)>, EngineError> {
    let spaces: IndexMap<String, (SpaceRole, u32)> = engine
        .spaces()
        .await?
        .into_iter()
        .map(|s| (s.id, (s.role, s.members)))
        .collect();
    let view = match view {
        Some(v) => v,
        None => view_of(engine).await?,
    };
    let fields = |id: &String| view.all_lists.get(id).map(|l| &l.fields);
    let own_area = view.lists.iter().any(|id| {
        let Some(f) = fields(id) else {
            return false;
        };
        let (role, members) = spaces
            .get(id)
            .map_or((SpaceRole::Owner, 1), |(role, members)| (*role, *members));
        f.get("kind").and_then(Value::as_str) == Some("area")
            && role == SpaceRole::Owner
            && members <= 1
    });
    if own_area {
        return Ok(None);
    }
    let personal = engine.personal_space().to_owned();
    let id = record_ids::personal_area(engine.id_key().await?.as_slice(), &personal)?;
    // (Or made before, with todo's labels: areas are spaces, their IDs never move.)
    let before = match engine.old_id_key()? {
        Some(key) => old_personal_area_ids(key.as_slice(), &personal)?.to_vec(),
        None => Vec::new(),
    };
    let made = view
        .lists
        .iter()
        .chain(&view.archived_lists)
        .chain(&view.trashed_lists)
        .any(|l| *l == id || before.contains(l));
    if made {
        return Ok(None);
    }
    let first = view
        .lists
        .iter()
        .filter_map(fields)
        .filter(|f| !crate::js::truthy(f.get("inbox")))
        .filter_map(|f| f.get("order").and_then(Value::as_str))
        .min_by(|a, b| cmp_utf16(a, b));
    let order = order_between(None, first).map_err(|e| fail(e.to_string()))?;
    // A house on teal, changed like any area's.
    let values = AreaValues {
        name: name.to_owned(),
        order: order.clone(),
        icon: Some("lucide:house".into()),
        color: Some("teal".into()),
    };
    create_area(engine, &values, Some(id.clone())).await?;
    Ok(Some((id, order)))
}

/// `FoldList`: what [`fold_plan`] reads of a list.
#[derive(Debug, Clone, PartialEq, Eq, Default)]
pub struct FoldList {
    /// `id`
    pub id: String,
    /// `name`
    pub name: String,
    /// `inbox`
    pub inbox: bool,
    /// `order`
    pub order: String,
    /// `parent`: where this user sees it.
    pub parent: Option<String>,
    /// `kind`: `area` for an area.
    pub kind: Option<String>,
    /// `icon`
    pub icon: Option<String>,
    /// `color`
    pub color: Option<String>,
}

impl FoldList {
    /// Whether it's an area.
    fn is_area(&self) -> bool {
        self.kind.as_deref() == Some("area")
    }
}

/// An area [`fold_plan`] makes from a top-level list with lists inside.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct FoldArea {
    /// `from`: the list it's made from.
    pub from: String,
    /// `name`
    pub name: String,
    /// `icon`
    pub icon: Option<String>,
    /// `color`
    pub color: Option<String>,
    /// `order`
    pub order: String,
}

/// Where a [`FoldMove`] puts a list.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum FoldTarget {
    /// An area's ID.
    Area(String),
    /// `{ from }`: the area made from that list.
    From(String),
}

/// A list [`fold_plan`] puts into an area.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct FoldMove {
    /// `list`
    pub list: String,
    /// `area`
    pub area: FoldTarget,
    /// `name`: its new name (its path below the area), for lists that were deeper.
    pub name: Option<String>,
    /// `order`: a new place among the area's lists (the former parent goes first).
    pub order: Option<String>,
}

/// `FoldPlan`: what [`fold_areas`] does with lists nested from before areas.
#[derive(Debug, Clone, PartialEq, Eq, Default)]
pub struct FoldPlan {
    /// `areas`
    pub areas: Vec<FoldArea>,
    /// `moves`
    pub moves: Vec<FoldMove>,
}

/// `foldPlan`: works out how lists nested from before areas go into areas (pure): a top-level
/// list with lists inside that this user owns becomes an area of its name, with itself as its
/// first list; lists further in go into that area too, named by their path below it; lists nested
/// in a list that's already in an area go into that area. Someone else's waits for its owner.
///
/// # Errors
/// An order that can't be placed before (`orderBetween`).
pub fn fold_plan(
    lists: &[FoldList],
    mine: &mut dyn FnMut(&str) -> bool,
) -> Result<FoldPlan, EngineError> {
    let live: Vec<&FoldList> = lists.iter().filter(|l| !l.inbox).collect();
    let by_id: IndexMap<&str, &FoldList> = live.iter().map(|l| (l.id.as_str(), *l)).collect();
    let kids = |id: &str| -> Vec<&FoldList> {
        live.iter()
            .copied()
            .filter(|l| l.parent.as_deref() == Some(id))
            .collect()
    };
    let mut plan = FoldPlan::default();
    for top in &live {
        if top.is_area() || top.parent.is_some() || kids(&top.id).is_empty() || !mine(&top.id) {
            continue;
        }
        plan.areas.push(FoldArea {
            from: top.id.clone(),
            name: top.name.clone(),
            icon: top.icon.clone(),
            color: top.color.clone(),
            order: top.order.clone(),
        });
        let first = kids(&top.id)
            .into_iter()
            .map(|k| k.order.as_str())
            .reduce(|min, o| if cmp_utf16(o, min).is_lt() { o } else { min });
        let order = order_between(None, first).map_err(|e| fail(e.to_string()))?;
        plan.moves.push(FoldMove {
            list: top.id.clone(),
            area: FoldTarget::From(top.id.clone()),
            name: None,
            order: Some(order),
        });
    }
    // Every list inside a list (not an area): into the area at its top.
    for l in &live {
        let Some(parent_id) = l.parent.as_deref() else {
            continue;
        };
        if l.is_area() {
            continue;
        }
        let Some(parent) = by_id.get(parent_id).copied() else {
            continue;
        };
        if parent.is_area() {
            continue;
        }
        let mut path = vec![*l];
        let mut at = parent;
        let mut seen = BTreeSet::from([l.id.as_str()]);
        while let Some(up_id) = at.parent.as_deref() {
            if at.is_area() || seen.contains(at.id.as_str()) {
                break;
            }
            seen.insert(&at.id);
            path.push(at);
            let Some(up) = by_id.get(up_id).copied() else {
                break;
            };
            at = up;
        }
        let area = if at.is_area() {
            FoldTarget::Area(at.id.clone())
        } else if plan.areas.iter().any(|a| a.from == at.id) {
            FoldTarget::From(at.id.clone())
        } else {
            // Someone else's: their app folds it.
            continue;
        };
        // Its name: the names below the area, top down.
        let below: Vec<&str> = path.iter().rev().map(|x| x.name.as_str()).collect();
        plan.moves.push(FoldMove {
            list: l.id.clone(),
            area,
            name: (below.len() > 1).then(|| below.join(" \u{203a} ")),
            order: None,
        });
    }
    Ok(plan)
}

/// A view list as [`fold_plan`] reads it.
fn fold_of(f: &Obj) -> FoldList {
    FoldList {
        id: str_field(f, "id").unwrap_or_default().to_owned(),
        name: str_field(f, "name").unwrap_or_default().to_owned(),
        inbox: truthy(f, "inbox"),
        order: str_field(f, "order").unwrap_or_default().to_owned(),
        parent: text_of(f, "parent"),
        kind: str_field(f, "kind").map(str::to_owned),
        icon: str_field(f, "icon").map(str::to_owned),
        color: str_field(f, "color").map(str::to_owned),
    }
}

/// Each list's role, by ID.
type Roles = IndexMap<String, SpaceRole>;

/// A list's role (a list not on the server yet: theirs).
fn role_of(roles: &Roles, id: &str) -> SpaceRole {
    roles.get(id).copied().unwrap_or(SpaceRole::Owner)
}

/// `foldAreas`: folds lists nested from before areas into areas ([`fold_plan`]). Idempotent and
/// cheap once done. Each area's ID is worked out from the list it's made from (`foldedAreaId`),
/// so the user's devices doing it at once make the same area. `local`: no server. `view`: the
/// local data's current view, when the caller keeps one: with nothing to fold, nothing is read.
/// True when it changed something.
///
/// # Errors
/// The engine's, the server's.
pub async fn fold_areas<S: Sharer>(s: &S, local: bool, view: Option<ViewData>) -> Result<bool> {
    let engine = s.engine();
    let roles: Roles = engine
        .spaces()
        .await?
        .into_iter()
        .map(|x| (x.id, x.role))
        .collect();
    let before = match view {
        Some(v) => v,
        None => view_of(engine).await?,
    };
    let all_ids: Vec<String> = before
        .lists
        .iter()
        .chain(&before.archived_lists)
        .cloned()
        .collect();
    let all: Vec<FoldList> = all_ids
        .iter()
        .filter_map(|id| before.all_lists.get(id))
        .map(|l| fold_of(&l.fields))
        .collect();
    let plan = fold_plan(&all, &mut |id| role_of(&roles, id) == SpaceRole::Owner)?;
    if plan.moves.is_empty() {
        return Ok(move_out_of_areas(engine, &roles, Some(before)).await?);
    }
    let before_lists = nested_lists(&before, &all_ids);

    let mut areas: IndexMap<String, String> = IndexMap::new();
    let old_key = engine.old_id_key()?;
    // Asked for only when an area needs a new id, as TS's `foldedAreaId` does.
    let mut id_key = None;
    for a in &plan.areas {
        // One a device made with todo's labels before is the same area.
        let old = match &old_key {
            Some(k) => Some(
                old_keyed_record_ids::folded_area(k.as_slice(), &a.from)
                    .map_err(|e| fail(e.to_string()))?,
            ),
            None => None,
        };
        let id = match old.filter(|o| all.iter().any(|l| l.id == *o)) {
            Some(o) => o,
            None => {
                let key = match &id_key {
                    Some(k) => k,
                    None => id_key.insert(engine.id_key().await?),
                };
                record_ids::folded_area(key.as_slice(), &a.from).map_err(|e| fail(e.to_string()))?
            }
        };
        if !all.iter().any(|l| l.id == id) {
            let values = AreaValues {
                name: a.name.clone(),
                order: a.order.clone(),
                icon: a.icon.clone(),
                color: a.color.clone(),
            };
            create_area(engine, &values, Some(id.clone())).await?;
        }
        areas.insert(a.from.clone(), id);
    }
    if !local && !plan.areas.is_empty() {
        engine.sync().await?;
    }

    // Who's in each former parent: its area is shared with them (they join it unasked: `holds`).
    if !local {
        for a in &plan.areas {
            let people = people_of(s, &a.from).await.unwrap_or_default();
            if people.is_empty() {
                continue;
            }
            let area = NestedList {
                id: areas.get(&a.from).cloned().unwrap_or_default(),
                name: a.name.clone(),
                ..NestedList::default()
            };
            let already: BTreeSet<String> = people_of(s, &area.id)
                .await
                .unwrap_or_default()
                .into_iter()
                .map(|p| p.id)
                .collect_set();
            let holds = [a.from.clone()];
            for p in &people {
                if already.contains(&p.id) || !sealable(p) {
                    continue;
                }
                if !vouched(engine, &a.from, p).await? {
                    continue;
                }
                let how = Invitation {
                    holds: Some(&holds),
                    ..Invitation::default()
                };
                invite(s, &area, p, how).await?;
            }
        }
    }

    let after = view_of(engine).await?;
    let lists = nested_lists(&after, &after.lists);
    for m in &plan.moves {
        let area_id = match &m.area {
            FoldTarget::Area(id) => id.clone(),
            FoldTarget::From(from) => areas.get(from).cloned().unwrap_or_default(),
        };
        let Some(list) = lists
            .iter()
            .chain(&before_lists)
            .find(|l| l.id == m.list)
            .cloned()
        else {
            continue;
        };
        let role = role_of(&roles, &list.id);
        let can_edit = matches!(role, SpaceRole::Owner | SpaceRole::Editor);
        if role == SpaceRole::Owner {
            nest_list(s, &lists, &list, Some(&area_id)).await?;
        } else if list.shared_parent.is_some() && can_edit {
            let mut changes = Obj::new();
            changes.insert("parent".into(), json!(area_id));
            update_list(engine, &list.id, changes).await?;
        } else {
            set_placement(engine, &list.id, Some(&area_id)).await?;
        }
        let mut changes = Obj::new();
        if let Some(name) = m.name.as_ref().filter(|_| can_edit) {
            changes.insert("name".into(), json!(name));
        }
        if let Some(order) = m.order.as_ref().filter(|_| can_edit) {
            changes.insert("order".into(), json!(order));
        }
        if !changes.is_empty() {
            update_list(engine, &list.id, changes).await?;
        }
    }
    move_out_of_areas(engine, &roles, None).await?;
    Ok(true)
}

/// `moveOutOfAreas`: tasks in an area (an older client shows an area as a list) go to the
/// area's first list, with their subtasks, under IDs everyone derives the same. Not where this
/// user can't write to both, nor in an area with no list yet. `view`: what was read already.
async fn move_out_of_areas<St: StorageAdapter, T: Transport, Sh: Shell>(
    engine: &SyncEngine<St, T, Sh>,
    roles: &Roles,
    view: Option<ViewData>,
) -> Result<bool, EngineError> {
    let view = match view {
        Some(v) => v,
        None => view_of(engine).await?,
    };
    let writes = |id: &str| matches!(role_of(roles, id), SpaceRole::Owner | SpaceRole::Editor);
    let field = |id: &str, name: &str| {
        view.all_lists
            .get(id)
            .and_then(|l| str_field(&l.fields, name))
            .map(str::to_owned)
    };
    let areas: Vec<&String> = view
        .lists
        .iter()
        .filter(|id| field(id, "kind").as_deref() == Some("area") && writes(id))
        .collect();
    if areas.is_empty() {
        return Ok(false);
    }
    // From the areas' own tasks, not all of them: it runs after every sync.
    let mut stray: Vec<(String, String)> = Vec::new();
    for a in &areas {
        let Some(l) = view.all_lists.get(*a) else {
            continue;
        };
        for t in l.open.iter().chain(&l.done).chain(&l.trashed) {
            let Some(task) = view.tasks.get(t) else {
                continue;
            };
            if text_of(task, "parent").is_none() {
                let list_id = str_field(task, "listId").unwrap_or_default().to_owned();
                stray.push((t.clone(), list_id));
            }
        }
    }
    let mut moved = false;
    for (t, list_id) in stray {
        let mut to: Vec<(&String, String)> = view
            .lists
            .iter()
            .filter(|l| {
                field(l, "parent").as_deref() == Some(list_id.as_str())
                    && field(l, "kind").as_deref() != Some("area")
                    && writes(l)
            })
            .map(|l| (l, field(l, "order").unwrap_or_default()))
            .collect();
        crate::sorted::sort_shared(&mut to, |(a, ao), (b, bo)| {
            cmp_utf16(ao, bo).then_with(|| cmp_utf16(a, b))
        });
        let Some((to, _)) = to.first() else {
            continue;
        };
        move_tree(
            engine,
            &t,
            to,
            None,
            &mut NoMoved,
            None,
            &mut MovedIds(engine),
        )
        .await?;
        moved = true;
    }
    Ok(moved)
}

/// `movedIds(engine)` (repo/moved.ts): a record's copy under another task
/// (`movedRecordId`), or the one from todo's label where this device has a copy under it
/// already: one record, not two.
struct MovedIds<'e, St: StorageAdapter, T: Transport, Sh: Shell>(&'e SyncEngine<St, T, Sh>);

impl<St: StorageAdapter, T: Transport, Sh: Shell> CopyIds for MovedIds<'_, St, T, Sh> {
    async fn copy_id(&mut self, old_id: &str, under_id: &str) -> Result<String, EngineError> {
        let old = old_moved_id(old_id, under_id).map_err(|e| fail(e.to_string()))?;
        if self
            .0
            .storage
            .get(&old)
            .await
            .map_err(EngineError::from)?
            .is_some()
        {
            return Ok(old);
        }
        moved_record_id(old_id, under_id).map_err(|e| fail(e.to_string()))
    }
}

/// `completePendingInvites`: sends the invitations this user's pending shares waited for
/// (`SpaceInfo.pendingReady`): only for addresses this user's devices invited ([`note_invited`]),
/// to the account with that address. The key is trusted on first use; one that changed is left
/// for the user. A list that fails is tried again after the next sync. Finishes invitations that
/// were cut off first ([`finish_invites`]). Returns how many went out. `now` in ms.
///
/// # Errors
/// The engine's.
pub async fn complete_pending_invites<S: Sharer>(s: &S, now: f64) -> Result<u32> {
    let engine = s.engine();
    let finished = finish_invites(s).await?;
    let ready: Vec<SpaceInfo> = engine
        .spaces()
        .await?
        .into_iter()
        .filter(|x| x.pending_ready.is_some() && x.role != SpaceRole::Viewer)
        .collect();
    // Almost always none: only then are the lists worked out.
    if ready.is_empty() {
        return Ok(finished);
    }
    let view = view_of(engine).await?;
    let lists = nested_lists(&view, &view.lists);
    let mut done = finished;
    for space in &ready {
        let Some(list) = lists.iter().find(|l| l.id == space.id) else {
            continue;
        };
        let step = async {
            let res = s.members(&space.id).await?;
            for p in &res.pending {
                let Some(user) = p.user.as_ref() else {
                    continue;
                };
                if p.invited_by.as_deref() != Some(s.me()) {
                    continue;
                }
                let address = address_of(&p.email);
                if user.email.as_deref().map(address_of).as_deref() != Some(address.as_str()) {
                    continue;
                }
                if !invited_here(engine, &space.id, &address, now).await? {
                    continue;
                }
                let status = check_key(engine, user).await?.status;
                if status == KeyStatus::Changed {
                    continue;
                }
                if status == KeyStatus::New {
                    trust_contact(engine, user, false).await?;
                }
                invite_to_list(s, &lists, list, user, None).await?;
                invited_done(engine, &space.id, &address).await?;
                done += 1;
            }
            Ok::<_, SharingError>(())
        };
        // Next time (those sent so far count).
        let _ = step.await;
    }
    Ok(done)
}

/// `resendInvites`: sends again the invitations this user sent that are sealed to keys the
/// server no longer holds (`SpaceInfo.resend`, after the identity reset), to the invitee's key
/// now if this user's devices take it. Returns how many went out.
///
/// # Errors
/// The engine's.
pub async fn resend_invites<S: Sharer>(s: &S) -> Result<u32> {
    let engine = s.engine();
    let flagged: Vec<SpaceInfo> = engine
        .spaces()
        .await?
        .into_iter()
        .filter(|x| {
            x.resend.is_some()
                && x.kind == SpaceKind::List
                && matches!(x.role, SpaceRole::Owner | SpaceRole::Editor)
        })
        .collect();
    // Almost always none: only then are the lists worked out.
    if flagged.is_empty() {
        return Ok(0);
    }
    let view = view_of(engine).await?;
    let lists = nested_lists(&view, &view.lists);
    let mut done = 0;
    for space in &flagged {
        let Some(list) = lists.iter().find(|l| l.id == space.id) else {
            continue;
        };
        let step = async {
            let res = s.members(&space.id).await?;
            for p in &res.invited {
                if p.invited_by.as_deref() != Some(s.me()) || !sealable(&p.user) {
                    continue;
                }
                if check_key(engine, &p.user).await?.status != KeyStatus::Known {
                    continue;
                }
                // The list names them with another key since the reset: not the one invited.
                if noted_in(engine, &space.id, &p.user.id).await?
                    && !vouched(engine, &space.id, &p.user).await?
                {
                    continue;
                }
                let how = Invitation {
                    parent: list.shared_parent.as_deref(),
                    group: p.groups.first().map(String::as_str),
                    role: p.role,
                    ..Invitation::default()
                };
                // One the server refuses (they left the group it was sent for) keeps none of the
                // others waiting.
                if invite(s, list, &p.user, how).await.is_ok() {
                    done += 1;
                }
            }
            Ok::<_, SharingError>(())
        };
        // Next time (those sent so far count).
        let _ = step.await;
    }
    Ok(done)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn local(id: &str, space: &str, payload: &Value) -> crate::sync::storage::LocalRecord {
        crate::sync::storage::LocalRecord {
            id: id.into(),
            space_id: space.into(),
            key_id: "master".into(),
            payload: payload.as_object().cloned(),
            seq: 0,
            dirty: false,
            rev: 0,
            synced: None,
            pending: None,
            sent: Vec::new(),
        }
    }

    fn projected(records: &[crate::sync::storage::LocalRecord]) -> ViewData {
        let watched = IndexMap::new();
        project(
            records.iter().cloned().map(|r| Record {
                id: r.id,
                space_id: r.space_id,
                payload: r.payload,
            }),
            &ViewOptions {
                inbox_name: "Inbox",
                me: None,
                watched: &watched,
                owners: &crate::view::ListOwners::default(),
            },
        )
    }

    /// The housekeeping's narrow view (lists, then the areas' spaces) reads as the whole store's.
    #[test]
    fn the_housekeeping_view_reads_as_the_whole_store() {
        let list = |id: &str, order: &str, extra: Value| {
            let mut fields = json!({ "name": id, "order": order, "deletedAt": null });
            if let (Some(f), Some(e)) = (fields.as_object_mut(), extra.as_object()) {
                f.extend(e.clone());
            }
            local(
                id,
                id,
                &json!({ "type": "list", "schema": 4, "t": "00000000100aa", "fields": fields }),
            )
        };
        let task = |id: &str, space: &str, parent: Option<&str>| {
            let fields = json!({ "kind": "task", "title": id, "order": "a0", "parent": parent });
            local(
                id,
                space,
                &json!({ "type": "item", "schema": 4, "t": "00000000100aa", "fields": fields }),
            )
        };
        let lists = vec![
            list("inbox", "a0", json!({ "inbox": true })),
            list("area", "a1", json!({ "kind": "area" })),
            list("child", "a2", json!({ "parent": "area" })),
            list("old", "a3", json!({ "archivedAt": 5 })),
            list("gone", "a4", json!({ "deletedAt": 6 })),
            list("placed", "a5", json!({})),
        ];
        // Where this user put "placed" (an unshared list in an unshared area): in the personal
        // space, not a list's.
        let placement = local(
            "p1",
            "me",
            &json!({ "type": "placement", "schema": 4, "t": "00000000100aa",
                     "fields": { "list": "placed", "parent": "area" } }),
        );
        let tasks = vec![
            task("t1", "inbox", None),
            task("t2", "child", None),
            task("stray", "area", None),
            task("sub", "area", Some("stray")),
        ];
        let all: Vec<_> = lists
            .iter()
            .chain(&tasks)
            .chain([&placement])
            .cloned()
            .collect();
        let whole = projected(&all);

        assert_eq!(area_ids(&lists), ["area"]);
        let mut narrow_records = lists.clone();
        narrow_records.push(placement.clone());
        narrow_records.extend(tasks.iter().filter(|t| t.space_id == "area").cloned());
        let narrow = projected(&narrow_records);

        assert_eq!(narrow.lists, whole.lists);
        assert_eq!(narrow.archived_lists, whole.archived_lists);
        assert_eq!(narrow.trashed_lists, whole.trashed_lists);
        assert_eq!(
            narrow.all_lists.keys().collect::<Vec<_>>(),
            whole.all_lists.keys().collect::<Vec<_>>()
        );
        assert_eq!(nested_lists_of(&narrow), nested_lists_of(&whole));
        assert_eq!(every_nested_list_of(&narrow), every_nested_list_of(&whole));
        let ids = |lists: Vec<NestedList>| lists.into_iter().map(|l| l.id).collect::<Vec<_>>();
        let active = ["inbox", "area", "child", "placed"];
        assert_eq!(ids(nested_lists_of(&whole)), active);
        let every = [&active[..], &["old", "gone"]].concat();
        assert_eq!(ids(every_nested_list_of(&whole)), every);
        let parent = |v: &ViewData| {
            nested_lists_of(v)
                .into_iter()
                .find(|l| l.id == "placed")
                .and_then(|l| l.parent)
        };
        assert_eq!(parent(&whole).as_deref(), Some("area"));
        assert_eq!(parent(&narrow).as_deref(), Some("area"));
        let area = |v: &ViewData| {
            v.all_lists.get("area").map(|l| {
                let ids: Vec<String> = l
                    .open
                    .iter()
                    .chain(&l.done)
                    .chain(&l.trashed)
                    .cloned()
                    .collect();
                let tasks: Vec<_> = ids.iter().map(|t| v.tasks.get(t).cloned()).collect();
                (ids, tasks)
            })
        };
        assert!(area(&whole).is_some_and(|(ids, _)| ids.contains(&"stray".to_owned())));
        assert_eq!(area(&narrow), area(&whole));
    }

    fn list(id: &str, parent: Option<&str>) -> NestedList {
        NestedList {
            id: id.into(),
            parent: parent.map(str::to_owned),
            ..NestedList::default()
        }
    }

    fn fold(id: &str, parent: Option<&str>, kind: Option<&str>, order: &str) -> FoldList {
        FoldList {
            id: id.into(),
            name: id.into(),
            order: order.into(),
            parent: parent.map(str::to_owned),
            kind: kind.map(str::to_owned),
            ..FoldList::default()
        }
    }

    #[test]
    fn fold_plan_makes_an_area_of_a_top_list_with_lists_inside() {
        let lists = [
            fold("home", None, None, "a1"),
            fold("garden", Some("home"), None, "a3"),
            fold("beds", Some("garden"), None, "a4"),
            fold("kitchen", Some("home"), None, "a2"),
        ];
        let plan = fold_plan(&lists, &mut |_| true);
        let Ok(plan) = plan else {
            panic!("no plan");
        };
        assert_eq!(plan.areas.len(), 1);
        assert_eq!(plan.areas.first().map(|a| a.from.as_str()), Some("home"));
        let moves: Vec<_> = plan
            .moves
            .iter()
            .map(|m| {
                (
                    m.list.as_str(),
                    &m.area,
                    m.name.as_deref(),
                    m.order.is_some(),
                )
            })
            .collect();
        let from = FoldTarget::From("home".into());
        assert_eq!(
            moves,
            [
                ("home", &from, None, true),
                ("garden", &from, None, false),
                ("beds", &from, Some("garden \u{203a} beds"), false),
                ("kitchen", &from, None, false),
            ]
        );
        // The former parent goes first among the area's lists.
        let first = plan
            .moves
            .first()
            .and_then(|m| m.order.as_deref())
            .unwrap_or("");
        assert!(cmp_utf16(first, "a2").is_lt());
    }

    #[test]
    fn fold_plan_leaves_someone_elses_and_puts_deeper_lists_into_an_area() {
        let lists = [
            fold("theirs", None, None, "a0"),
            fold("in-theirs", Some("theirs"), None, "a1"),
            fold("area", None, Some("area"), "a2"),
            fold("a", Some("area"), None, "a3"),
            fold("b", Some("a"), None, "a4"),
            fold("c", Some("b"), None, "a5"),
        ];
        let Ok(plan) = fold_plan(&lists, &mut |id| id != "theirs" && id != "area") else {
            panic!("no plan");
        };
        assert!(plan.areas.is_empty());
        let area = FoldTarget::Area("area".into());
        assert_eq!(
            plan.moves,
            [
                FoldMove {
                    list: "b".into(),
                    area: area.clone(),
                    name: Some("a \u{203a} b".into()),
                    order: None,
                },
                FoldMove {
                    list: "c".into(),
                    area,
                    name: Some("a \u{203a} b \u{203a} c".into()),
                    order: None,
                },
            ]
        );
    }

    #[test]
    fn sublists_deep_goes_depth_first() {
        let lists = [
            list("a", None),
            list("b", Some("a")),
            list("c", Some("b")),
            list("d", Some("a")),
        ];
        let ids: Vec<_> = sublists_deep(&lists, "a")
            .iter()
            .map(|l| l.id.as_str())
            .collect();
        assert_eq!(ids, ["b", "c", "d"]);
    }

    #[test]
    fn sublists_deep_stops_at_a_cycle() {
        let lists = [list("a", Some("b")), list("b", Some("a"))];
        let ids: Vec<_> = sublists_deep(&lists, "a")
            .iter()
            .map(|l| l.id.as_str())
            .collect();
        assert_eq!(ids, ["b", "a", "b"]);
    }

    #[test]
    fn still_in_lists_says_how_many() {
        let err = RemoveError::StillInLists {
            lists: vec!["x".into(), "y".into()],
            cause: SharingError::NoKemKey,
        };
        assert_eq!(
            err.to_string(),
            "They're still in 2 list(s) inside it (the server didn't answer): remove them again"
        );
    }

    #[test]
    fn meta_map_reads_what_was_stored() {
        assert!(meta_map(None).is_ok_and(|m| m.is_empty()));
        assert!(meta_map(Some("")).is_ok_and(|m| m.is_empty()));
        assert!(meta_map(Some(r#"{"a":2}"#)).is_ok_and(|m| m.get("a") == Some(&json!(2))));
        assert!(meta_map(Some("{")).is_err());
    }
}
