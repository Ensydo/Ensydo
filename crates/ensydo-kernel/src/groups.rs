//! Port of `packages/core/src/groups.ts` (gpdH6hma; docs/architecture/sharing.md, "Groups"): a
//! named set of people with one owner, to share areas and lists with. No group key: sharing with
//! a group invites each of its people as usual, and the group's people keep it in step. The
//! server keeps the group, its members and what's shared with it; the name it never sees: each
//! member's copy is sealed for them (share box v2) by the owner.
//!
//! The flows that invite to lists (nesting.ts' `inviteToList`, `makeOwner`, the email
//! invitations' notes) follow with nesting.ts. Tests: `groups.test.ts` on the shim once those are
//! in, and a unit test of the sealed name's JSON as TS writes it.

use serde_json::{Value, json};
use zeroize::Zeroizing;

use crate::account::{AccountResult, IncomingShare, ShareKind, take_invitation};
use crate::ids::new_id;
use crate::js::stringify;
use crate::members::vouch_for_self;
use crate::pq::{self, Recipient};
use crate::protocol_groups::{GroupInfo, GroupInvite, GroupRequest, GroupsResponse};
use crate::repo::Result;
use crate::share_requests::{
    ShareRequestApi, accept_share_request, expected_done, expected_invite,
};
use crate::sharing::{UserInfo, can_seal};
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
/// each member who can be sealed for (`canSeal`).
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
        if can_seal(Some(public_key), kem_public_key.as_deref()) {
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

/// `acceptGroupInvitation(s, api, invitation, verified)`: takes the keys of every list the
/// invitation carries (as joining each would), then joins the group and all of them at once.
/// Lists whose invitation can't be used are left out. False: the invitation is gone.
///
/// # Errors
/// The engine's and the API's.
pub async fn accept_group_invitation<St: StorageAdapter, T: Transport, Sh: Shell>(
    engine: &SyncEngine<St, T, Sh>,
    api: &impl GroupsApi,
    invitation_id: &str,
    shares: &[IncomingShare],
    verified: bool,
) -> AccountResult<bool> {
    let mut taken = Vec::new();
    for share in shares {
        // A bad or replayed invitation, or a list this user is in already: nothing to take.
        if let Ok(message) = take_invitation(engine, share, verified).await {
            taken.push(message.space_id.clone());
        }
    }
    // The lists' records must be here before the server counts us as a member.
    engine.sync().await?;
    if !api.accept_invite(invitation_id).await? {
        return Ok(false);
    }
    for id in &taken {
        vouch_for_self(engine, id).await?;
    }
    Ok(true)
}

/// `acceptGroupRequest(api, s, request, now)`: accepts a request to join a group as a share
/// request, so the group invitation that follows joins without a second question.
///
/// # Errors
/// The engine's and the API's.
pub async fn accept_group_request<St: StorageAdapter, T: Transport, Sh: Shell>(
    api: &impl ShareRequestApi,
    engine: &SyncEngine<St, T, Sh>,
    request: &GroupRequest,
    now: f64,
) -> Result<bool> {
    accept_share_request(api, engine, request, now).await
}

/// `expectedGroupInvitation(s, invitation, now)`: whether the user said yes to this group
/// invitation already (a request they accepted): its name opens with that key (`name` is
/// `Some`), every list invitation in it is from that person and key, and the request's note
/// holds.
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
        .any(|sh| sh.from.id != from.id || sh.from.public_key != from.public_key)
    {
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
    let ok =
        accept_group_invitation(engine, api, &invitation.id, &invitation.shares, false).await?;
    expected_done(engine, &invitation.group_id, &invitation.from.id).await?;
    Ok(ok)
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
        let text = r#"{"a":"\ud83d\ude00 \\ud83d \n \udc00x"}"#;
        assert_eq!(
            lone_surrogates_replaced(text),
            r#"{"a":"\ud83d\ude00 \\ud83d \n \ufffdx"}"#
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
