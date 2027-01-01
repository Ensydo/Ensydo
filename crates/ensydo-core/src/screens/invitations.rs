//! Invitations to shared lists that wait for an answer (feature `share.invitations`): the web's
//! `InvitationBanner.svelte` and `Invitations.svelte` (who, which list, to watch or for a
//! routine, a changed key, one that can't be opened), and `NamePrompt.svelte`'s question (feature
//! `share.name-prompt`: the user's profile has no name yet, with `ask-name.svelte.ts` `guessName`
//! to start from). Facts only: the shell words them.
//!
//! The invitations come from the server: while [`super::ScreenKey::Invitations`] is shown the core
//! sends sharing's [`sharing::Event::ReceiveShares`] itself (once when it's shown first, again
//! after every sync that reached the server, as the web's `#sync` does) and keeps what it brought
//! ([`invitations`]). An invitation accepted or declined goes at once and the server is asked
//! again. The answers are sharing's [`sharing::Event::Accept`] and [`sharing::Event::Decline`],
//! which the shell sends; the shell syncs after a [`sharing::Outcome::Joined`].
//!
//! The invitations to groups and the requests to join one (`GroupInvitations.svelte`, feature
//! `share.groups`) come with the same ask; their answers are the groups feature's events, which
//! sync themselves.
//!
//! The user's own profile is the one in their profile space (a `profile` space they own, of the
//! stored spaces), as Settings › Profile shows it ([`own_profile`]).
//!
//! [`sharing::Event::ReceiveShares`]: crate::features::sharing::Event::ReceiveShares
//! [`sharing::Event::Accept`]: crate::features::sharing::Event::Accept
//! [`sharing::Event::Decline`]: crate::features::sharing::Event::Decline
//! [`sharing::Outcome::Joined`]: crate::features::sharing::Outcome::Joined

use ensydo_kernel::view::ViewData;
use ensydo_types::protocol::{SpaceInfo, SpaceKind, SpaceRole};
use serde::{Deserialize, Serialize};
use serde_json::Value;

use super::Screens;
use super::members::{self, Avatar};
use crate::boundary::{Effect, SyncOp};
use crate::feature::Effects;
use crate::features::groups::{self, CallKind, GroupsOp};
use crate::features::sharing::{self, Invitation};
use crate::features::sync::Call as SyncCall;

/// What an invitation is to (`InvitationBanner.svelte`'s words).
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum InviteKind {
    /// A list, to edit.
    List,
    /// A list, to watch only (its routines show on the Routines page, 6p0xZrPZ).
    Watch,
    /// A list made for one routine.
    Routine,
}

/// An invitation as a row or the banner draws it.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct InvitationRow {
    /// The share ([`sharing::Event::Accept`], [`sharing::Event::Decline`]).
    ///
    /// [`sharing::Event::Accept`]: crate::features::sharing::Event::Accept
    /// [`sharing::Event::Decline`]: crate::features::sharing::Event::Decline
    pub share_id: String,
    /// The list it's to.
    pub space_id: String,
    /// The list's name (a routine's: the routine's); none when it can't be opened.
    pub list: Option<String>,
    /// What it's to.
    pub kind: InviteKind,
    /// Who sent it, by name (`nameOf`: their profile's, else their address's).
    pub name: String,
    /// Their address, as the sidebar's rows say it (`{email} shared …`).
    pub email: Option<String>,
    /// Their address under the banner's line, when it isn't their name.
    pub shown_email: Option<String>,
    /// Their circle.
    pub avatar: Avatar,
    /// Their keys' fingerprint as shown ([`sharing::Sender::fingerprint`]): Accept sends it back
    /// (`expectedFingerprint`), so the keys joined are the ones shown.
    ///
    /// [`sharing::Sender::fingerprint`]: crate::features::sharing::Sender::fingerprint
    pub fingerprint: String,
    /// Their key isn't the one this user's devices remembered: warn, and Accept is the
    /// destructive kind.
    pub key_changed: bool,
    /// Accept can work: the invitation opened (else it was sent with another key).
    pub can_accept: bool,
    /// Accepting opens the Routines page (one to watch, or a routine's), else the list.
    pub opens_routines: bool,
}

/// A share request as `ShareRequests.svelte` draws it (feature `share.admin-invite`): the sheet
/// "<name> wants to share a list with you" with their address and security code, or, once
/// accepted, the banner "Joining <name>'s list…".
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RequestRow {
    /// The request ([`sharing::Event::AcceptRequest`], [`sharing::Event::DeclineRequest`]).
    ///
    /// [`sharing::Event::AcceptRequest`]: crate::features::sharing::Event::AcceptRequest
    /// [`sharing::Event::DeclineRequest`]: crate::features::sharing::Event::DeclineRequest
    pub request_id: String,
    /// The list it's for: Accept sends it back (`spaceId`), so the list noted is the one shown.
    pub space_id: String,
    /// Who asks (their id): Accept sends it back (`from`), so the person trusted is the one shown.
    pub from_id: String,
    /// Who asks, by name (`nameOf`: their profile's, else their address).
    pub name: String,
    /// Their address: Accept sends it back (`email`), as shown.
    pub email: Option<String>,
    /// Their circle.
    pub avatar: Avatar,
    /// Their keys' security code: Accept sends it back (`expectedFingerprint`), so the key
    /// trusted is the one shown.
    pub fingerprint: String,
    /// Their key isn't the one this user's devices remembered: warn, and Accept is the
    /// destructive kind.
    pub key_changed: bool,
    /// Said yes: the list joins once their invitation comes ("Joining …").
    pub accepted: bool,
}

/// An invitation to a group as `GroupInvitations.svelte` draws it (feature `share.groups`): "<name>
/// invites you to the group …", with how many lists come with it; one Accept joins them all.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct GroupInvitationRow {
    /// The invitation ([`groups::Event::AcceptInvitation`], [`groups::Event::DeclineInvitation`]).
    pub invite_id: String,
    /// The group: Accept sends it back (`group`), so the group joined is the one shown.
    pub group_id: String,
    /// The group's name; none when it can't be opened.
    pub group: Option<String>,
    /// How many areas and lists come with it.
    pub lists: usize,
    /// Who sent it, by name (`nameOf`).
    pub name: String,
    /// Their address.
    pub email: Option<String>,
    /// Their address, when it isn't their name.
    pub shown_email: Option<String>,
    /// Their circle.
    pub avatar: Avatar,
    /// Their keys' security code: Accept sends it back (`expectedFingerprint`), so the keys joined
    /// with are the ones shown.
    pub fingerprint: String,
    /// Their key isn't the one this user's devices remembered: warn, show the security code, and
    /// Accept is the destructive kind and sends `keyChanged`.
    pub key_changed: bool,
    /// Accept can work: the invitation opened.
    pub can_accept: bool,
}

/// The invitations screen.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct InvitationsScreen {
    /// In the server's order.
    pub invitations: Vec<InvitationRow>,
    /// Share requests (a server without user discovery), in the server's order: those waiting
    /// for an answer and those accepted whose invitation hasn't come yet.
    pub requests: Vec<RequestRow>,
    /// Invitations to groups, in the server's order.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub groups: Vec<GroupInvitationRow>,
    /// Requests to join someone's group (a server without user discovery): as `requests`, each
    /// one's `space_id` the group, answered with [`groups::Event::AcceptRequest`] and
    /// [`groups::Event::DeclineRequest`].
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub group_requests: Vec<RequestRow>,
    /// Ask for a name before answering (`NamePrompt.svelte`): there are invitations and the
    /// user's profile has no name.
    pub ask_name: bool,
    /// What the name field starts from: a first name from the user's address (`guessName`).
    pub name_guess: String,
}

/// The user's own profile (Settings › Profile).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct OwnProfile {
    /// Their name; empty: none yet.
    pub name: String,
    /// The letters they picked; empty: from the name.
    pub initials: String,
    /// The colour they picked; empty: their own from their id.
    pub color: String,
    /// How their circle looks to others.
    pub avatar: Avatar,
}

/// What the screens keep of the invitations ([`invitations`]).
#[derive(Debug, Default)]
pub(super) struct InvitesSlot {
    /// The last invitations the server gave.
    pub(super) data: Option<Vec<Invitation>>,
    /// The share requests that came with them.
    pub(super) requests: Vec<sharing::Request>,
    /// What waits about groups, as last known.
    pub(super) groups: groups::Waiting,
    /// To be asked: shown for the first time, a sync reached the server, or one was answered.
    pub(super) stale: bool,
    /// An ask is on its way.
    pub(super) asking: bool,
    /// The account's ask generation, sent with each ask: a new account takes the next one, so
    /// an answer still on its way for the last account is dropped, never shown to this one.
    pub(super) generation: u32,
}

impl InvitesSlot {
    /// Takes an answer about a group ([`CallKind::answers`]): the invitation answered goes at
    /// once, a request said yes to waits as accepted, and the server is asked again. Whether the
    /// screen changed.
    fn answered(&mut self, call: &groups::Call, result: &groups::Outcome) -> bool {
        if !call.call.answers() {
            return false;
        }
        // Also when it failed (another key now): what the server has now.
        self.stale = true;
        let id = call.invite.as_deref();
        let there = |other: &str| Some(other) == id;
        match (call.call, result) {
            (CallKind::AcceptRequest, groups::Outcome::Done) => {
                for r in self.groups.requests.iter_mut().filter(|r| there(&r.id)) {
                    r.accepted = true;
                }
            }
            (_, groups::Outcome::Done | groups::Outcome::Gone) => {
                self.groups.invitations.retain(|i| !there(&i.id));
                self.groups.requests.retain(|r| !there(&r.id));
            }
            _ => return false,
        }
        true
    }
}

/// `ask-name.svelte.ts` `guessName`: a first name from an address to start from:
/// "bob.smith@…" → "Bob", "ux-bob-1101@…" → "Bob"; empty when there's nothing to go on.
#[must_use]
pub fn guess_name(email: Option<&str>) -> String {
    let email = email.unwrap_or("");
    let local = email.split('@').next().unwrap_or("");
    let parts: Vec<&str> = local
        .split(|c: char| {
            matches!(c, '.' | '_' | '-' | '+') || c.is_whitespace() || c.is_ascii_digit()
        })
        .filter(|p| !p.is_empty() && p.chars().all(char::is_alphabetic))
        .collect();
    // The first part that looks like a name; two letters only when there's nothing else.
    let Some(part) = parts
        .iter()
        .find(|p| p.chars().count() >= 3)
        .or_else(|| parts.first())
    else {
        return String::new();
    };
    let mut chars = part.chars();
    chars.next().map_or_else(String::new, |first| {
        first
            .to_uppercase()
            .chain(chars.flat_map(char::to_lowercase))
            .collect()
    })
}

/// The user's own profile: the record of the `profile` space they own among `spaces`. `None`
/// until the spaces were read, and while that record isn't here (the web's `!!profile`), so
/// nothing asks for a name and Settings' field waits: the core makes it after a sync (sharing's
/// `SyncProfile`), and the next pull stores its space.
#[must_use]
pub fn own_profile(
    view: &ViewData,
    spaces: Option<&[SpaceInfo]>,
    me: Option<&str>,
    email: Option<&str>,
) -> Option<OwnProfile> {
    let space = spaces?
        .iter()
        .find(|s| s.kind == SpaceKind::Profile && s.role == SpaceRole::Owner);
    let fields = Some(view.profiles.get(&space?.id)?);
    let text = |k: &str| {
        fields
            .and_then(|f| f.get(k))
            .and_then(Value::as_str)
            .unwrap_or("")
            .to_owned()
    };
    Some(OwnProfile {
        name: text("name"),
        initials: text("initials"),
        color: text("color"),
        avatar: members::avatar_of(fields, me.unwrap_or(""), email),
    })
}

/// The user `me` as a card or a row names them: by their `own` profile, which isn't among those
/// shared with them; until it's here, no name and the letters of their address.
pub(super) fn own_person(
    own: Option<&OwnProfile>,
    me: &str,
    email: Option<&str>,
) -> (String, Avatar) {
    own.map_or_else(
        || (String::new(), members::avatar_of(None, me, email)),
        |p| (p.name.clone(), p.avatar.clone()),
    )
}

/// What the account button calls the user (`Profiles.nameOf` of themselves): their `own` profile's
/// name, else their address's. `None` with neither (no account).
pub(super) fn own_name(own: Option<&OwnProfile>, email: Option<&str>) -> Option<String> {
    own.map(|p| p.name.as_str())
        .filter(|n| !n.is_empty())
        .or_else(|| Some(members::display_name(email)).filter(|n| !n.is_empty()))
        .map(str::to_owned)
}

/// Share requests, or requests to join a group, as rows.
fn request_rows(view: &ViewData, requests: &[sharing::Request]) -> Vec<RequestRow> {
    requests
        .iter()
        .map(|r| {
            let (name, _, avatar) =
                members::person_named(view, &r.from.id, r.from.email.as_deref());
            RequestRow {
                request_id: r.id.clone(),
                space_id: r.space_id.clone(),
                from_id: r.from.id.clone(),
                name,
                email: r.from.email.clone(),
                avatar,
                fingerprint: r.from.fingerprint.clone(),
                key_changed: r.key_status == sharing::KeyState::Changed,
                accepted: r.accepted,
            }
        })
        .collect()
}

fn group_rows(view: &ViewData, invitations: &[groups::Invitation]) -> Vec<GroupInvitationRow> {
    invitations
        .iter()
        .map(|i| {
            let (name, shown_email, avatar) =
                members::person_named(view, &i.from.id, i.from.email.as_deref());
            GroupInvitationRow {
                invite_id: i.id.clone(),
                group_id: i.group.clone(),
                group: i.name.clone(),
                lists: i.lists,
                name,
                email: i.from.email.clone(),
                shown_email,
                avatar,
                fingerprint: i.from.fingerprint.clone(),
                key_changed: i.key_status == sharing::KeyState::Changed,
                can_accept: i.name.is_some(),
            }
        })
        .collect()
}

/// The screen from the kept invitations.
#[must_use]
pub fn build(
    view: &ViewData,
    invitations: &[Invitation],
    requests: &[sharing::Request],
    waiting: &groups::Waiting,
    own: Option<&OwnProfile>,
    email: Option<&str>,
) -> InvitationsScreen {
    let rows: Vec<InvitationRow> = invitations
        .iter()
        .map(|i| {
            let (name, shown_email, avatar) =
                members::person_named(view, &i.from.id, i.from.email.as_deref());
            let kind = if i.viewer {
                InviteKind::Watch
            } else if i.routine {
                InviteKind::Routine
            } else {
                InviteKind::List
            };
            InvitationRow {
                share_id: i.share_id.clone(),
                space_id: i.space_id.clone(),
                list: i.name.clone(),
                kind,
                name,
                email: i.from.email.clone(),
                shown_email,
                avatar,
                fingerprint: i.from.fingerprint.clone(),
                key_changed: i.key_status == sharing::KeyState::Changed,
                can_accept: i.name.is_some(),
                opens_routines: kind != InviteKind::List,
            }
        })
        .collect();
    let groups = group_rows(view, &waiting.invitations);
    InvitationsScreen {
        ask_name: !(rows.is_empty() && groups.is_empty())
            && own.is_some_and(|p| p.name.trim().is_empty()),
        invitations: rows,
        requests: request_rows(view, requests),
        groups,
        group_requests: request_rows(view, &waiting.requests),
        name_guess: guess_name(email),
    }
}

/// After any call, while [`super::ScreenKey::Invitations`] is shown: takes what a finished
/// [`sharing::Event::ReceiveShares`] brought, drops an answered invitation, and asks the server
/// (`ask`) when it's stale and no ask is on its way. A sync that reached the server, or an
/// answer, makes it stale. Tells the screen when it changed.
///
/// [`sharing::Event::ReceiveShares`]: crate::features::sharing::Event::ReceiveShares
pub(crate) fn invitations(
    s: &mut Screens,
    fx: &mut Effects<'_>,
    mut ask: impl FnMut(u32, &mut Effects<'_>),
) {
    let shown = s.shown.contains_key(&super::ScreenKey::Invitations);
    let mut seen = 0;
    let mut changed = false;
    let mut synced_keys = false;
    loop {
        let requests = fx.requests();
        for r in requests.get(seen..).unwrap_or_default() {
            if let Effect::Sync(SyncOp::Done {
                call: SyncCall::Sync,
                error: None,
            }) = &r.effect
            {
                s.invites.stale = true;
                continue;
            }
            if let Effect::Groups(GroupsOp::Done { call, result }) = &r.effect {
                changed |= s.invites.answered(call, result);
                continue;
            }
            let Effect::Sharing(sharing::SharingOp::Done { call, result }) = &r.effect else {
                continue;
            };
            match (call, result) {
                (sharing::Call::ReceiveShares { ask }, _) if *ask != Some(s.invites.generation) => {
                    // Asked for another account (or not by this screen): not this one's.
                }
                (
                    sharing::Call::ReceiveShares { .. },
                    sharing::Outcome::Received {
                        invitations,
                        got_keys,
                        requests,
                        groups,
                        ..
                    },
                ) => {
                    s.invites.asking = false;
                    s.invites.data = Some(invitations.clone());
                    s.invites.requests.clone_from(requests);
                    // (Not known: what was there stays.)
                    if let Some(groups) = groups {
                        s.invites.groups.clone_from(groups);
                    }
                    changed = true;
                    // @feature:share.live
                    // New keys (a list's next version, a list inside a shared one joined, a
                    // profile): what they open comes with a sync, at once, as the web's `#sync`
                    // asks for one (`host.changed()`). The server tells no other stream of this
                    // device's own join, so nothing else would bring it until the next change.
                    if *got_keys {
                        synced_keys = true;
                    }
                }
                (sharing::Call::ReceiveShares { .. }, _) => {
                    // Failed (offline): what was there stays, asked again after the next sync.
                    s.invites.asking = false;
                }
                (
                    sharing::Call::Accept { share_id } | sharing::Call::Decline { share_id },
                    sharing::Outcome::Joined { .. } | sharing::Outcome::Declined,
                ) => {
                    if let Some(data) = s.invites.data.as_mut() {
                        data.retain(|i| i.share_id != *share_id);
                    }
                    s.invites.stale = true;
                    changed = true;
                }
                // @feature:share.admin-invite
                (
                    sharing::Call::AcceptRequest { request_id },
                    sharing::Outcome::RequestAccepted,
                ) => {
                    // Accepted at once ("Joining …"), as the web's `acceptRequest` shows it.
                    for r in &mut s.invites.requests {
                        if r.id == *request_id {
                            r.accepted = true;
                        }
                    }
                    s.invites.stale = true;
                    changed = true;
                }
                (
                    sharing::Call::AcceptRequest { request_id }
                    | sharing::Call::DeclineRequest { request_id },
                    sharing::Outcome::RequestDeclined | sharing::Outcome::RequestGone,
                ) => {
                    s.invites.requests.retain(|r| r.id != *request_id);
                    s.invites.stale = true;
                    changed = true;
                }
                (
                    sharing::Call::Accept { .. }
                    | sharing::Call::Decline { .. }
                    | sharing::Call::AcceptRequest { .. }
                    | sharing::Call::DeclineRequest { .. },
                    _,
                ) => {
                    // Gone meanwhile, or another key now: what the server has now.
                    s.invites.stale = true;
                }
                _ => {}
            }
        }
        seen = requests.len();
        if !(shown && s.invites.stale && !s.invites.asking) {
            break;
        }
        s.invites.stale = false;
        s.invites.asking = true;
        ask(s.invites.generation, fx);
    }
    if synced_keys {
        fx.tell(Effect::Sync(SyncOp::PushSoon));
    }
    if changed && shown {
        // Only this screen: what came in changes no other.
        let key = super::ScreenKey::Invitations;
        let next = s.compute(&key);
        if s.shown.get(&key) != Some(&next) {
            s.shown.insert(key.clone(), next);
            fx.tell(Effect::Screens { changed: vec![key] });
        }
    }
}

#[cfg(test)]
mod tests {
    use std::collections::BTreeMap;

    use super::{InvitesSlot, invitations};
    use crate::boundary::{Effect, SyncOp};
    use crate::feature::Effects;
    use crate::features::groups::Waiting;
    use crate::features::sharing::{Call, Invitation, KeyState, Outcome, Sender, SharingOp};
    use crate::screens::cx::fallback_cx;
    use crate::screens::{Screen, ScreenKey, Screens};

    fn invite(id: &str, list: &str) -> Invitation {
        Invitation {
            share_id: id.into(),
            space_id: list.into(),
            name: Some("Groceries".into()),
            routine: false,
            from: Sender {
                id: "u2".into(),
                email: Some("bob@example.com".into()),
                public_key: "k".into(),
                kem_public_key: None,
                fingerprint: "f".into(),
            },
            key_status: KeyState::Known,
            viewer: false,
        }
    }

    /// A joined invitation goes from the screen at once, and the server is asked again.
    #[test]
    fn an_accepted_invitation_goes_and_the_server_is_asked_again() {
        let mut s = Screens {
            cx: Some(fallback_cx(0)),
            loaded: true,
            invites: InvitesSlot {
                data: Some(vec![invite("s1", "l1"), invite("s2", "l2")]),
                requests: Vec::new(),
                groups: Waiting::default(),
                stale: false,
                asking: false,
                generation: 0,
            },
            ..Screens::default()
        };
        s.shown.insert(ScreenKey::Invitations, Screen::Loading);
        let open = BTreeMap::new();
        let mut fx = Effects::new(&open, 1);
        fx.tell(Effect::Sharing(SharingOp::Done {
            call: Call::Accept {
                share_id: "s1".into(),
            },
            result: Outcome::Joined {
                space_id: "l1".into(),
            },
        }));
        let mut asked = 0;
        invitations(&mut s, &mut fx, |_, _| asked += 1);
        assert_eq!(asked, 1, "asked again");
        assert!(s.invites.asking);
        let Some(Screen::Invitations(m)) = s.shown.get(&ScreenKey::Invitations) else {
            panic!("{:?}", s.shown.get(&ScreenKey::Invitations))
        };
        let ids: Vec<&str> = m.invitations.iter().map(|r| r.share_id.as_str()).collect();
        assert_eq!(ids, ["s2"]);
        assert_eq!(m.invitations[0].fingerprint, "f", "shown, to be sent back");
        let (_, _, requests) = fx.finish();
        assert!(requests.iter().any(|r| matches!(&r.effect, Effect::Screens { changed } if changed.contains(&ScreenKey::Invitations))));
    }

    /// What a `ReceiveShares` asked by the screen ends with, and the requests that follow it.
    fn received(got_keys: bool) -> Vec<crate::boundary::Request> {
        let mut s = Screens {
            cx: Some(fallback_cx(0)),
            loaded: true,
            invites: InvitesSlot {
                data: None,
                requests: Vec::new(),
                groups: Waiting::default(),
                stale: false,
                asking: true,
                generation: 0,
            },
            ..Screens::default()
        };
        s.shown.insert(ScreenKey::Invitations, Screen::Loading);
        let open = BTreeMap::new();
        let mut fx = Effects::new(&open, 1);
        fx.tell(Effect::Sharing(SharingOp::Done {
            call: Call::ReceiveShares { ask: Some(0) },
            result: Outcome::Received {
                joined: u32::from(got_keys),
                got_keys,
                invitations: vec![],
                requests: vec![],
                groups: None,
            },
        }));
        invitations(&mut s, &mut fx, |_, _| panic!("not asked again"));
        assert!(!s.invites.asking);
        fx.finish().2
    }

    /// @feature:share.live: keys taken after a sync (a list inside a shared one joined, a list's
    /// next key) ask for one sync at once, which brings what they open; none without.
    #[test]
    fn new_keys_ask_for_a_sync_once() {
        let pushes = |requests: &[crate::boundary::Request]| {
            requests
                .iter()
                .filter(|r| matches!(&r.effect, Effect::Sync(SyncOp::PushSoon)))
                .count()
        };
        assert_eq!(pushes(&received(true)), 1);
        assert_eq!(pushes(&received(false)), 0);
    }
}
