//! A shared list's people, the members part of the share dialog (`apps/web`
//! `ShareDialog.svelte`: `nameOf`, `roleOf`, `removable`, `canHandTo`; `share/PendingInvites.svelte`;
//! `MemberAvatar.svelte`; `people.ts` `displayName`, `initials`; `colors.ts` `autoPersonColor`).
//! Facts only: the shell words the roles and the fallbacks of an empty name ("Agent", "Untitled").
//!
//! The rows come from the server ([`sharing::Event::Members`], which the core asks by itself while
//! the screen is shown, see [`super::Screens`]), the names and pictures from the profiles in the
//! records. In server order, as the web: members, then invitations, then invitations by email.
//!
//! Not yet as the web: the user's role is the one the server gives their own row (the web's comes
//! from the synced spaces: the same, but `owner` for a list the server doesn't know yet as well),
//! the user's own profile isn't in the records the core reads (their row shows their address's
//! name), and "Deleted user" and the names of the user's own agents aren't known. Whether a
//! person's key changed is the kernel's `peekKey` (`checkKey` writing nothing), asked by [`sharing::Event::Members`] for each
//! row as the web's `person()` does. An initial outside the BMP is the whole
//! character, where the web takes its first UTF-16 unit.
//!
//! [`sharing::Event::Members`]: crate::features::sharing::Event::Members

use ensydo_kernel::js::truthy;
use ensydo_kernel::tasks::Obj;
use ensydo_kernel::view::ViewData;
use ensydo_types::protocol::SpaceRole;
use serde::{Deserialize, Serialize};
use serde_json::Value;

use super::Cx;
use crate::features::sharing::{KeyState, Member, Pending};

/// The server's answer for a list's people ([`crate::features::sharing::Outcome::Members`]).
#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct People {
    /// Who is in it.
    pub members: Vec<Member>,
    /// Who is invited.
    pub invited: Vec<Member>,
    /// The invitations by email.
    pub pending: Vec<Pending>,
}

/// How far the screen's people are.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum Fetch {
    /// Asked, nothing came yet: no rows.
    Loading,
    /// The rows are the server's last answer.
    Ready,
    /// The rows are the last answer, and a fresh one is asked (the screen was shown again, or a
    /// flow changed the people).
    Refreshing,
    /// The server couldn't be asked (offline): no rows; showing the screen again asks again.
    Failed,
}

/// A person's place in the list, as the row says it (`roleOf`).
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum RowRole {
    /// "Owner".
    Owner,
    /// "Can change".
    Editor,
    /// "Can look", or "Watches" in a routine's list ([`MembersScreen::routine`]).
    Viewer,
    /// "Invited".
    Invited,
    /// "Invited to look", or "Invited to watch" to a routine's list.
    InvitedToWatch,
}

/// The circle next to a person (`MemberAvatar.svelte`).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Avatar {
    /// Their picture (a `data:` URL), if they set one: shown instead of the letters.
    pub picture: Option<String>,
    /// Their colour: one of the palette's names, theirs or one from their id.
    pub color: String,
    /// Up to two letters; empty for the person glyph (nothing to make letters of).
    pub letters: String,
}

/// A member or someone invited.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PersonRow {
    /// Their id.
    pub id: String,
    /// Their name; empty when there is none (the shell shows "Agent" for an agent, else
    /// "Untitled").
    pub name: String,
    /// Their address under the name, when it isn't the name.
    pub email: Option<String>,
    /// The user's own row ("(you)").
    pub me: bool,
    /// An agent's row ("Agent").
    pub agent: bool,
    /// Their place.
    pub role: RowRole,
    /// Whether the row is an invitation (it offers Withdraw instead of the member menu).
    pub invited: bool,
    /// "Make owner" is offered (`canHandTo`).
    pub can_make_owner: bool,
    /// "Can change" and "Can look" are offered (TZUZD20X): the owner's say, about anyone but
    /// themselves; not in a routine's list, where the routine's Share asks.
    pub can_set_role: bool,
    /// "Remove" (a member) or "Withdraw" (an invitation) is offered (`removable`).
    pub can_remove: bool,
    /// Their circle.
    pub avatar: Avatar,
    /// The security code of their keys (groups of four hex digits); empty without a key.
    pub fingerprint: String,
    /// Their key changed since the user last shared with them (`peekKey`'s `changed`): the row
    /// warns, and their details say so.
    pub key_changed: bool,
}

/// An invitation by email that waits for an account (`PendingInvites.svelte`).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PendingRow {
    /// Its id (`sharing::Event::WithdrawInvite`).
    pub id: String,
    /// The address.
    pub email: String,
    /// `admin` when the server's admin sends it ("Requested · waiting for the admin"), else
    /// `email`.
    pub via: Option<String>,
    /// "Withdraw" is offered.
    pub can_withdraw: bool,
    /// Invited to look only (TZUZD20X).
    pub looks: bool,
    /// The owner may change that.
    pub can_set_role: bool,
}

/// [`super::ScreenKey::Members`]'s model.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct MembersScreen {
    /// The list.
    pub list: String,
    /// How far the rows are.
    pub fetch: Fetch,
    /// The user may invite people and agents (an owner or an editor).
    pub can_invite: bool,
    /// The user may leave the list (anyone but its owner).
    pub can_leave: bool,
    /// It's a list made for a routine (`forRoutine`): its people do it too or watch, rather than
    /// change or look.
    pub routine: bool,
    /// The user only watches a routine's list: leaving it is "Stop watching" (LeaveListDialog).
    pub watching: bool,
    /// The owner's name, for the leave question ("{owner} can invite you again"); none when the
    /// server's answer names no owner (or no name for them).
    pub owner_name: Option<String>,
    /// Members, then invitations, each in the server's order.
    pub people: Vec<PersonRow>,
    /// Invitations by email, in the server's order.
    pub pending: Vec<PendingRow>,
    /// Who a task of the list can be assigned to (`app.membersOf`): its members, in the
    /// server's order, without those only invited.
    pub assignees: Vec<PersonRow>,
    /// The list is shared (two members or more): Assign is offered for its tasks.
    pub can_assign: bool,
    /// Follow is offered on its tasks' cards (the web's `members.length > 1 && !draft`): the list
    /// is shared. A new task's card, a draft, offers it nowhere.
    pub can_follow: bool,
}

/// The screen for `list`, from what the server gave (`None` before its first answer).
#[must_use]
pub fn build(
    view: &ViewData,
    cx: &Cx,
    list: &str,
    people: Option<&People>,
    fetch: Fetch,
) -> MembersScreen {
    let me = cx.me.as_deref();
    let empty = People::default();
    let p = people.unwrap_or(&empty);
    let role = p
        .members
        .iter()
        .find(|m| Some(m.id.as_str()) == me)
        .and_then(|m| m.role)
        .unwrap_or(SpaceRole::Owner);
    let owner = role == SpaceRole::Owner;
    let routine = view
        .all_lists
        .get(list)
        .is_some_and(|l| truthy(l.fields.get("forRoutine")));
    let removable = |m: &Member| {
        Some(m.id.as_str()) != me
            && (owner
                || (me.is_some() && m.invited_by.as_deref() == me)
                || (me.is_some() && m.agent_of.as_deref() == me))
    };
    let row = |m: &Member, invited: bool| {
        let profile = profile_of(view, &m.id);
        let agent = m.agent_of.is_some();
        let name = name_of(profile, agent, m.email.as_deref());
        let email = m
            .email
            .clone()
            .filter(|e| !agent && !e.is_empty() && *e != name);
        let role = match (invited, m.role) {
            (false, Some(SpaceRole::Owner)) => RowRole::Owner,
            (false, Some(SpaceRole::Viewer)) => RowRole::Viewer,
            (false, _) => RowRole::Editor,
            (true, Some(SpaceRole::Viewer)) => RowRole::InvitedToWatch,
            (true, _) => RowRole::Invited,
        };
        PersonRow {
            id: m.id.clone(),
            email,
            me: Some(m.id.as_str()) == me,
            agent,
            role,
            invited,
            can_make_owner: !invited
                && owner
                && Some(m.id.as_str()) != me
                && !agent
                && m.role != Some(SpaceRole::Owner),
            can_set_role: owner
                && !routine
                && Some(m.id.as_str()) != me
                && m.role != Some(SpaceRole::Owner),
            can_remove: removable(m),
            avatar: avatar(profile, &m.id, m.email.as_deref()),
            fingerprint: fingerprint(&m.public_key, m.kem_public_key.as_deref()),
            key_changed: m.key_status == Some(KeyState::Changed),
            name,
        }
    };
    let assignees: Vec<PersonRow> = p.members.iter().map(|m| row(m, false)).collect();
    let people = assignees
        .iter()
        .cloned()
        .chain(p.invited.iter().map(|m| row(m, true)))
        .collect();
    let pending = p
        .pending
        .iter()
        .map(|x| PendingRow {
            id: x.id.clone(),
            email: x.email.clone(),
            via: x.via.clone(),
            can_withdraw: owner || (me.is_some() && x.invited_by.as_deref() == me),
            looks: x.looks,
            can_set_role: owner && !routine,
        })
        .collect();
    // LeaveListDialog's owner: `app.nameOf(o.id, o.email)`, the address's name when no profile.
    let owner_name = p
        .members
        .iter()
        .find(|m| m.role == Some(SpaceRole::Owner))
        .map(|m| name_of(profile_of(view, &m.id), false, m.email.as_deref()))
        .filter(|n| !n.is_empty());
    MembersScreen {
        list: list.to_owned(),
        fetch,
        can_invite: role != SpaceRole::Viewer,
        can_leave: !owner,
        routine,
        watching: routine && role == SpaceRole::Viewer,
        owner_name,
        people,
        pending,
        can_assign: assignees.len() >= 2,
        can_follow: assignees.len() > 1,
        assignees,
    }
}

/// The profile a person shares with the user (`Profiles.of`): through the contact's profile
/// space.
fn profile_of<'a>(view: &'a ViewData, user: &str) -> Option<&'a Obj> {
    let space = view.profile_spaces.get(user)?.as_str()?;
    view.profiles.get(space)
}

fn text<'a>(profile: Option<&'a Obj>, key: &str) -> &'a str {
    profile
        .and_then(|p| p.get(key))
        .and_then(Value::as_str)
        .unwrap_or("")
}

/// `nameOf`: an agent's profile name; a person's profile name, else their address's name.
fn name_of(profile: Option<&Obj>, agent: bool, email: Option<&str>) -> String {
    let name = text(profile, "name");
    if !name.is_empty() || agent {
        return name.to_owned();
    }
    let shown = display_name(email);
    if shown.is_empty() {
        email.unwrap_or("").to_owned()
    } else {
        shown.to_owned()
    }
}

/// `displayName`: the part of an address before the @, or the whole thing.
#[must_use]
pub fn display_name(email: Option<&str>) -> &str {
    let email = email.unwrap_or("");
    match email.split('@').next() {
        Some(head) if !head.is_empty() => head,
        _ => email,
    }
}

/// JS `\s` (`[._\-\s]` in `initials`, and what `trim()` drops): Unicode's white space and the
/// byte order mark, but not NEL.
fn js_space(c: char) -> bool {
    (c.is_whitespace() && c != '\u{85}') || c == '\u{feff}'
}

/// `initials`: up to two letters from an address or a name; `?` when there is nothing.
#[must_use]
pub fn initials(of: Option<&str>) -> String {
    let letters: String = display_name(of)
        .split(|c: char| c == '.' || c == '_' || c == '-' || js_space(c))
        .filter(|p| !p.is_empty())
        .take(2)
        .filter_map(|p| p.chars().next())
        .flat_map(char::to_uppercase)
        .collect();
    if letters.is_empty() {
        "?".to_owned()
    } else {
        letters
    }
}

/// The colours a person or tag gets until they pick one (`colors.ts` `AUTO`).
const AUTO: [&str; 9] = [
    "red", "orange", "amber", "green", "teal", "blue", "indigo", "purple", "pink",
];

/// `autoTagColor`: a palette colour from a key, the same on every device.
#[must_use]
pub fn auto_tag_color(key: &str) -> &'static str {
    let mut h: i32 = 0;
    for c in key.chars() {
        #[expect(clippy::cast_possible_wrap, reason = "a code point is < 2^21")]
        let code = u32::from(c) as i32;
        h = h.wrapping_mul(31).wrapping_add(code);
    }
    let at = i64::from(h).unsigned_abs() % 9;
    usize::try_from(at)
        .ok()
        .and_then(|i| AUTO.get(i))
        .copied()
        .unwrap_or("red")
}

/// `autoPersonColor`: a person's colour until they pick one.
#[must_use]
pub fn auto_person_color(key: &str) -> &'static str {
    auto_tag_color(&format!("person:{key}"))
}

/// A person's name and avatar from the profile they share, for one not among a list's people
/// (yet).
#[must_use]
pub fn person_of(view: &ViewData, user: &str) -> (String, Avatar) {
    let profile = profile_of(view, user);
    (name_of(profile, false, None), avatar(profile, user, None))
}

/// The addresses of the people the screens know, by user id (from the lists' people asked,
/// [`super::Screens`]' `emails`): what names someone without a profile name.
pub type Emails = std::collections::BTreeMap<String, String>;

/// A person as the news and the feed name them (the web's `activity.ts` `nameOf`): their profile
/// name, else their address's name when it's known (`emails`), else nothing (the shell's
/// "Someone"); and their circle.
#[must_use]
pub fn person_known(view: &ViewData, emails: &Emails, user: &str) -> (String, Avatar) {
    let (name, _, avatar) = person_named(view, user, emails.get(user).map(String::as_str));
    (name, avatar)
}

/// Whether the news would call `user` "Someone": not the user (`me`), no profile name and no
/// known address. Their list's people are asked for then (0mn7OSZk).
#[must_use]
pub fn unnamed(view: &ViewData, emails: &Emails, me: Option<&str>, user: &str) -> bool {
    !user.is_empty()
        && me != Some(user)
        && text(profile_of(view, user), "name").is_empty()
        && !emails.contains_key(user)
}

/// The names of the profiles the user's contacts share, by user id (`Profiles.of(id).name`);
/// empty where a profile has none.
#[must_use]
pub fn profile_names(view: &ViewData) -> std::collections::BTreeMap<String, String> {
    view.profile_spaces
        .keys()
        .map(|user| {
            (
                user.clone(),
                text(profile_of(view, user), "name").to_owned(),
            )
        })
        .collect()
}

/// A person as a row names them (`nameOf`, `MemberAvatar.svelte`): their name, their address
/// when it isn't the name, and their circle.
pub(crate) fn person_named(
    view: &ViewData,
    user: &str,
    email: Option<&str>,
) -> (String, Option<String>, Avatar) {
    let profile = profile_of(view, user);
    let name = name_of(profile, false, email);
    let shown = email
        .filter(|e| !e.is_empty() && *e != name)
        .map(str::to_owned);
    (name, shown, avatar(profile, user, email))
}

/// `MemberAvatar.svelte` for a profile's `fields` (none: no profile): the picture, else the
/// letters on their colour.
#[must_use]
pub fn avatar_of(profile: Option<&Obj>, user: &str, email: Option<&str>) -> Avatar {
    avatar(profile, user, email)
}

/// `MemberAvatar.svelte`: the picture, else the letters on their colour.
fn avatar(profile: Option<&Obj>, user: &str, email: Option<&str>) -> Avatar {
    let picture = Some(text(profile, "avatar"))
        .filter(|a| !a.is_empty())
        .map(str::to_owned);
    let color = match text(profile, "color") {
        "" => auto_person_color(if user.is_empty() {
            email.unwrap_or("")
        } else {
            user
        })
        .to_owned(),
        own => own.to_owned(),
    };
    let own = text(profile, "initials")
        .trim_matches(js_space)
        .to_uppercase();
    let letters = if own.is_empty() {
        let name = text(profile, "name");
        initials(if name.is_empty() { email } else { Some(name) })
    } else {
        own
    };
    Avatar {
        picture,
        color,
        letters: if letters == "?" {
            String::new()
        } else {
            letters
        },
    }
}

/// The security code of a person's keys (`fingerprint`, keys.ts); empty without a key.
fn fingerprint(public_key: &str, kem_public_key: Option<&str>) -> String {
    if public_key.is_empty() {
        return String::new();
    }
    ensydo_kernel::keys::fingerprint(public_key, kem_public_key).unwrap_or_default()
}

#[cfg(test)]
mod tests {
    use super::{auto_tag_color, display_name, initials};

    #[test]
    fn letters_and_names_of_an_address() {
        assert_eq!(
            display_name(Some("carol.miller@example.com")),
            "carol.miller"
        );
        assert_eq!(display_name(Some("@example.com")), "@example.com");
        assert_eq!(display_name(None), "");
        assert_eq!(initials(Some("carol.miller@example.com")), "CM");
        assert_eq!(initials(Some("Ada  Lovelace-Byron")), "AL");
        assert_eq!(initials(Some("")), "?");
        assert_eq!(initials(Some("..")), "?");
    }

    #[test]
    fn an_empty_key_is_the_first_colour() {
        assert_eq!(auto_tag_color(""), "red");
    }
}
