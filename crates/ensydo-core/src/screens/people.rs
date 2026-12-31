//! The people the screens show: who's in a list, a routine's share, whose avatars to read.

use super::*;

/// [`Screens::picks`] from the picks kept (`current`: of this start and day).
pub(super) fn picks_in<'a>(
    kept: &'a BTreeMap<(Picker, String), views::ViewPicks>,
    current: bool,
    picker: &Picker,
    v: &ViewData,
    cx: &Cx,
) -> Vec<std::borrow::Cow<'a, views::ViewPicks>> {
    v.lists
        .iter()
        .map(
            |l| match kept.get(&(picker.clone(), l.clone())).filter(|_| current) {
                Some(p) => std::borrow::Cow::Borrowed(p),
                None => std::borrow::Cow::Owned(picker.picks_of(v, cx, l)),
            },
        )
        .collect()
}

/// What the screens know of a list's people ([`people`]).
#[derive(Debug, Default)]
pub(super) struct PeopleSlot {
    /// The server's last answer.
    pub(super) data: Option<members::People>,
    /// To be asked: the screen was shown, or a flow changed the people since the last ask.
    pub(super) stale: bool,
    /// The last ask failed: no rows, not asked again until the screen is shown again.
    pub(super) failed: bool,
}

impl PeopleSlot {
    pub(super) fn fetch(&self, asking: bool) -> members::Fetch {
        match (asking || self.stale, &self.data) {
            (true, None) => members::Fetch::Loading,
            (true, Some(_)) => members::Fetch::Refreshing,
            (false, _) if self.failed => members::Fetch::Failed,
            (false, Some(_)) => members::Fetch::Ready,
            (false, None) => members::Fetch::Loading,
        }
    }
}

/// The list whose people a finished sharing flow changed (as `sharing::State` drops its kept
/// members for).
pub(super) fn changes_people<'a>(
    call: &'a sharing::Call,
    result: &sharing::Outcome,
) -> Option<&'a str> {
    use sharing::{Call as C, Outcome as O};
    match (call, result) {
        (
            C::Invite { list, .. }
            | C::InviteByEmail { list, .. }
            | C::WithdrawInvite { list }
            | C::SetInviteRole { list }
            | C::SetRole { list, .. }
            | C::Remove { list, .. }
            | C::MakeOwner { list }
            | C::Leave { list },
            O::Invited { .. }
            | O::InvitedByEmail { .. }
            | O::Withdrawn
            | O::RoleSet
            | O::Removed { .. }
            | O::OwnerMade { .. }
            | O::Left,
        )
        | (C::InviteAgent { list, .. }, O::Invited { .. }) => Some(list),
        _ => None,
    }
}

/// The lists [`people`] keeps the people of, for these shown screens.
pub(super) fn wanted_people(
    shown: &[&ScreenKey],
    cx: Option<&Cx>,
    view: &ViewData,
    spaces: &[ensydo_types::protocol::SpaceInfo],
) -> BTreeSet<String> {
    let mut out: BTreeSet<String> = shown
        .iter()
        .filter_map(|k| match k {
            ScreenKey::Members { list } => Some(list.clone()),
            _ => None,
        })
        .collect();
    // Delete account: every shared list the user owns.
    if shown
        .iter()
        .any(|k| matches!(k, ScreenKey::DeleteAccount { .. }))
    {
        out.extend(delete_account::wanted(spaces));
    }
    // Kept through a start (the view read again is the last one meanwhile), so a start
    // doesn't ask again. Only the chores Today could show: the user's, taking turns.
    let me = cx.and_then(|cx| cx.me.as_ref());
    // The Routines page: every chore taking turns, whoever takes part (its card says whose
    // turn it is); a routine's details and day: its own, archived or not.
    let page = shown
        .iter()
        .any(|k| matches!(k, ScreenKey::Routines { .. }));
    let details: BTreeSet<&str> = shown
        .iter()
        .filter_map(|k| match k {
            ScreenKey::Routine { id }
            | ScreenKey::RoutineDay { id, .. }
            | ScreenKey::RoutineMonth { id, .. } => Some(id.as_str()),
            _ => None,
        })
        .collect();
    // A routine's Move sheet: its own list's people (who's invited to it); its Share sheet's
    // also those of every list the user shares.
    for k in shown {
        match k {
            ScreenKey::RoutineMove { id, .. } => out.extend(routine_move::wanted(view, id)),
            ScreenKey::RoutineShare { id, .. } => {
                out.extend(routine_share::wanted(view, id, spaces));
            }
            _ => {}
        }
    }
    let routine_open: BTreeSet<&str> = shown
        .iter()
        .filter_map(|k| match k {
            ScreenKey::Routine { id } => Some(id.as_str()),
            _ => None,
        })
        .collect();
    // (Browse's Routines tile counts Today's.)
    let today = shown
        .iter()
        .any(|k| k.shows_today() || matches!(k, ScreenKey::Tiles));
    if me.is_some() && (page || today || !details.is_empty()) {
        let all = view.habits.iter().chain(&view.archived_habits);
        out.extend(all.filter_map(|h| {
            let routine = h.get("routine")?;
            let active = !ensydo_kernel::js::truthy(h.get("archivedAt"));
            let asked = details.contains(text(h.get("id")).unwrap_or_default())
                || (active && (page || (today && ensydo_kernel::js::truthy(h.get("takesPart")))));
            // Where it can be checked in (the page, its details and day), any chore's: whether
            // its list is shared decides what a tap asks (`tapPlan`), and "Who did it?" names them.
            let checkable =
                details.contains(text(h.get("id")).unwrap_or_default()) || (active && page);
            let turns = text(routine.get("who").and_then(|w| w.get("mode"))) == Some("turns");
            // A routine's details: its list's people (its faces, whose it is, its people block).
            let wanted = routine_open.contains(text(h.get("id")).unwrap_or_default())
                || (text(routine.get("kind")) == Some("chore") && ((turns && asked) || checkable));
            let list = text(h.get("listId")).filter(|l| !l.is_empty())?;
            wanted.then(|| list.to_owned())
        }));
    }
    out
}

/// The lists whose people are kept and whose spaces in `spaces` (a pull's, newer than
/// [`Screens::spaces`]) say their people changed: who's in them (`members`, `membersTag`), or
/// the list is new or gone. Their slots are asked again by [`people`], as the web's
/// `membersFresh` decides after a sync; a slot whose ask is on its way asks once more after it.
pub(super) fn people_moved(s: &mut Screens, spaces: &[ensydo_types::protocol::SpaceInfo]) {
    let of = |all: &[ensydo_types::protocol::SpaceInfo], id: &str| {
        all.iter()
            .find(|x| x.id == id)
            .map(|x| (x.members, x.members_tag.clone()))
    };
    for (list, slot) in &mut s.people {
        if of(&s.spaces, list) != of(spaces, list) {
            slot.stale = true;
        }
    }
    // Asked again to name someone there, if a news screen still can't (0mn7OSZk).
    s.named
        .retain(|list, _| of(&s.spaces, list) == of(spaces, list));
}

/// A JSON string, if it is one.
pub(super) fn text(v: Option<&serde_json::Value>) -> Option<&str> {
    v.and_then(serde_json::Value::as_str)
}

/// After any call, for the shown [`ScreenKey::Members`]: takes the people a finished
/// [`sharing::Event::Members`] brought, and asks for them (`ask`) where they're stale (the screen
/// was shown, or a flow changed the people) and no ask is on its way. A change while an ask is on
/// its way asks again once it's answered, as that answer may be from before the change. A failed
/// ask isn't repeated until the screen is shown again. Tells the screens shown in this step once.
pub(crate) fn people(
    s: &mut Screens,
    fx: &mut Effects<'_>,
    mut ask: impl FnMut(String, &mut Effects<'_>),
) {
    let mut seen = 0;
    // The lists whose people are asked again or came, and of those the ones whose people are
    // others now (or can't be had): only what reads them is worked out again.
    let mut fetched: BTreeSet<String> = BTreeSet::new();
    let mut moved: BTreeSet<String> = BTreeSet::new();
    // New addresses came: the screens name people by them ([`Cx::emails`]).
    let mut learned = false;
    // The lists whose people are needed: those of the shown members screens, and with Today
    // shown, the shared lists whose chores take turns (whose turn it is). Others are let go.
    let wanted = s.wanted_people();
    s.people.retain(|list, _| wanted.contains(list));
    for list in wanted {
        if !s.people.contains_key(&list) {
            let stale = !s.asking.contains(&list);
            s.people.insert(
                list,
                PeopleSlot {
                    stale,
                    ..PeopleSlot::default()
                },
            );
        }
    }
    loop {
        let requests = fx.requests();
        for r in requests.get(seen..).unwrap_or_default() {
            // A sync that reached the server: a failed ask is worth another (offline at start).
            if let Effect::Sync(SyncOp::Done {
                call: Call::Sync,
                error: None,
            }) = &r.effect
            {
                for (list, slot) in s.people.iter_mut().filter(|(_, p)| p.failed) {
                    slot.failed = false;
                    slot.stale = true;
                    moved.insert(list.clone());
                }
                s.named.retain(|_, failed| !*failed);
                continue;
            }
            // A routine's Share changed the people of the list it's in now.
            if let Effect::Sync(SyncOp::Done {
                call:
                    Call::RoutineShared {
                        list: Some(list),
                        changes,
                        invites,
                        ..
                    },
                ..
            }) = &r.effect
            {
                if (!changes.is_empty() || !invites.is_empty())
                    && let Some(slot) = s.people.get_mut(list)
                {
                    slot.stale = true;
                    fetched.insert(list.clone());
                }
                continue;
            }
            // Shared with a group, or not any more: its people again (`ShareGroups`' `onchange`).
            if let Effect::Groups(crate::features::groups::GroupsOp::Done { call, .. }) = &r.effect
            {
                if let Some(list) = &call.list
                    && let Some(slot) = s.people.get_mut(list)
                {
                    slot.stale = true;
                    fetched.insert(list.clone());
                }
                continue;
            }
            // The server refused a delete over the shared lists (their people changed meanwhile):
            // the lists again, as they are now, as the web's `open()` after `shared_lists`.
            if let Effect::Account(account::AccountOp::Done {
                call: account::Call::DeleteAccount,
                result: account::Outcome::Failed(failure),
            }) = &r.effect
            {
                if failure.code == "shared_lists" {
                    for (list, slot) in &mut s.people {
                        slot.stale = true;
                        fetched.insert(list.clone());
                    }
                }
                continue;
            }
            // One of its asks answered: the people of that list changed.
            if let Effect::Sync(SyncOp::Done {
                call: Call::RoutineAnswered { list, .. },
                ..
            }) = &r.effect
            {
                if let Some(slot) = s.people.get_mut(list) {
                    slot.stale = true;
                    fetched.insert(list.clone());
                }
                continue;
            }
            let Effect::Sharing(sharing::SharingOp::Done { call, result }) = &r.effect else {
                continue;
            };
            if let sharing::Call::Members { list } = call {
                s.asking.remove(list);
                // Whoever asked (and if nothing reads them now): the addresses name people in the
                // news, and the list isn't asked for that again (0mn7OSZk).
                match result {
                    sharing::Outcome::Members {
                        members, invited, ..
                    } => {
                        for m in members.iter().chain(invited) {
                            if let Some(email) = m.email.as_ref().filter(|e| !e.is_empty())
                                && s.emails.get(&m.id) != Some(email)
                            {
                                s.emails.insert(m.id.clone(), email.clone());
                                learned = true;
                            }
                        }
                        s.named.insert(list.clone(), false);
                    }
                    // (Unless it's asked again at once.)
                    _ if !s.people.get(list).is_some_and(|p| p.stale) => {
                        s.named.entry(list.clone()).or_insert(true);
                    }
                    _ => {}
                }
                if let Some(slot) = s.people.get_mut(list) {
                    let before = (slot.data.clone(), slot.failed);
                    match result {
                        sharing::Outcome::Members {
                            members,
                            invited,
                            pending,
                        } => {
                            let ids = members.iter().map(|m| m.id.clone()).collect();
                            s.were_in.insert(list.clone(), ids);
                            slot.data = Some(members::People {
                                members: members.clone(),
                                invited: invited.clone(),
                                pending: pending.clone(),
                            });
                            slot.failed = false;
                        }
                        _ if !slot.stale => {
                            slot.data = None;
                            slot.failed = true;
                        }
                        _ => {}
                    }
                    fetched.insert(list.clone());
                    if (&slot.data, slot.failed) != (&before.0, before.1) {
                        moved.insert(list.clone());
                    }
                }
            } else if let Some(list) = changes_people(call, result)
                && let Some(slot) = s.people.get_mut(list)
            {
                slot.stale = true;
                fetched.insert(list.to_owned());
            }
        }
        seen = requests.len();
        let due: Vec<String> = s
            .people
            .iter()
            .filter(|(list, slot)| slot.stale && !s.asking.contains(*list))
            .map(|(list, _)| list.clone())
            .collect();
        if due.is_empty() {
            break;
        }
        for list in due {
            if let Some(slot) = s.people.get_mut(&list) {
                slot.stale = false;
            }
            s.asking.insert(list.clone());
            fetched.insert(list.clone());
            ask(list, fx);
        }
    }
    let mut shown = std::mem::take(&mut s.unannounced);
    let left = (!fetched.is_empty() || learned) && s.know_people();
    if left || !moved.is_empty() {
        shown.extend(s.people_old());
    }
    fetched.extend(moved.iter().cloned());
    let keys: Vec<ScreenKey> = if left {
        // Any screen's filter may offer them, show their tasks as nobody's, or name someone by
        // an address that came (0mn7OSZk).
        s.shown.keys().cloned().collect()
    } else if fetched.is_empty() {
        Vec::new()
    } else {
        s.shown
            .keys()
            .filter(|key| match key {
                // These two say an ask is on its way.
                ScreenKey::Members { list } => fetched.contains(list),
                ScreenKey::DeleteAccount { .. } => true,
                // Its assignee may have left.
                ScreenKey::Task { .. } => !moved.is_empty(),
                // These read more lists' people than they ask for: a day's any kind of
                // routine, Share's every list the user is in.
                ScreenKey::RoutineDay { .. } | ScreenKey::RoutineShare { .. } => !moved.is_empty(),
                _ => !moved.is_empty() && !s.wanted_by(&[key]).is_disjoint(&moved),
            })
            .cloned()
            .collect()
    };
    s.refresh_only(fx, shown, keys);
}
