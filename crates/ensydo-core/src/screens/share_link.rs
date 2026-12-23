//! "Anyone with the link" in the share sheet (feature `share.view-link`): the web's
//! `ShareLink.svelte`. Facts only: the shell words them ("Expires in 30 days", "Opened 3 times")
//! and asks before turning off.
//!
//! While [`super::ScreenKey::ShareLink`] is shown the core sends [`view_links::Event::Load`]
//! itself (as it's shown, after each change, after every sync that reached the server and after a
//! housekeeping that changed a link) and keeps what it brought ([`follow`]); hidden, it's
//! dropped, as the web's dialog does. The changes are the view links feature's events, which the
//! shell sends.

use ensydo_types::protocol::{SpaceInfo, SpaceRole};
use serde::{Deserialize, Serialize};

use super::members::Fetch;
use super::routine_move::role_in;
use super::{ScreenKey, Screens};
use crate::boundary::{Effect, SyncOp};
use crate::feature::Effects;
use crate::features::sharing::{self, SharingOp};
use crate::features::sync::Call as SyncCall;
use crate::features::view_links::{CallKind, Link, Outcome, ViewLinksOp};

/// [`super::ScreenKey::ShareLink`]'s model. Its link's address opens the list: never kept with
/// the screens for the next start, nor logged.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ShareLinkScreen {
    /// The list.
    pub list: String,
    /// How far the link is.
    pub fetch: Fetch,
    /// The last ask failed (offline): what's shown may be old.
    pub offline: bool,
    /// The user owns the list (also one no sync has brought back yet: made here): they may make, copy, change and turn off the link. Others only
    /// see whether there is one.
    pub owner: bool,
    /// The link; before the server's answer (or without one) whether there is one, as the last
    /// sync said.
    pub link: Link,
}

/// What a shown list's link screen keeps.
#[derive(Debug, Default)]
pub(super) struct LinkSlot {
    /// The last link the server gave, or a change left.
    data: Option<Link>,
    /// To be asked again.
    stale: bool,
    /// An ask is on its way.
    asking: bool,
    /// The last ask failed.
    failed: bool,
    /// Which ask is on its way: another's answer is dropped.
    ask: u32,
}

impl LinkSlot {
    fn fetch(&self) -> Fetch {
        match (&self.data, self.asking || self.stale) {
            (None, false) if self.failed => Fetch::Failed,
            (None, _) => Fetch::Loading,
            (Some(_), true) => Fetch::Refreshing,
            (Some(_), false) => Fetch::Ready,
        }
    }

    /// Shown (again), or a sync got through: to be asked again.
    pub(super) fn shown(&mut self) {
        self.stale = true;
    }

    /// Another account: nothing of the last one's, and none of the answers on their way.
    pub(super) fn forget(&mut self) {
        *self = Self {
            stale: true,
            ..Self::default()
        };
    }
}

/// The screen's model.
pub(super) fn build(list: &str, spaces: &[SpaceInfo], slot: Option<&LinkSlot>) -> ShareLinkScreen {
    let space = spaces.iter().find(|s| s.id == list);
    let link = slot.and_then(|s| s.data.clone()).unwrap_or_else(|| Link {
        on: space.is_some_and(|s| s.link.is_some()),
        ..Link::default()
    });
    ShareLinkScreen {
        list: list.to_owned(),
        fetch: slot.map_or(Fetch::Loading, LinkSlot::fetch),
        offline: slot.is_some_and(|s| s.failed),
        owner: role_in(spaces, list) == SpaceRole::Owner,
        link,
    }
}

/// Takes one ended flow. Whether its list's screen changed.
fn took(slot: &mut LinkSlot, kind: CallKind, ask: Option<u32>, result: &Outcome) -> bool {
    match (kind, result) {
        (CallKind::Load, _) if !slot.asking || ask != Some(slot.ask) => return false,
        (CallKind::Load, Outcome::Link { link }) => {
            slot.asking = false;
            slot.failed = false;
            // (Asked before a change that's through: the change's word, until asked again.)
            if !slot.stale {
                slot.data = Some(link.clone());
            }
        }
        (CallKind::Load, Outcome::Failed(_)) => {
            slot.asking = false;
            slot.failed = true;
        }
        (CallKind::Create | CallKind::TurnOff, Outcome::Link { link }) => {
            slot.data = Some(link.clone());
            slot.stale = true;
        }
        (_, Outcome::Link { link }) => {
            // The same link: how often it was opened stays until the server says.
            let before = slot.data.take().unwrap_or_default();
            slot.data = Some(Link {
                opens: before.opens,
                last_opened_at: before.last_opened_at,
                ..link.clone()
            });
            slot.stale = true;
        }
        // Refused (gone meanwhile), or cut off on the way: what the server has now.
        (_, Outcome::Failed(_)) => slot.stale = true,
    }
    true
}

/// After a step: the shown link screens take what a flow brought, and ask again where they're
/// stale. `ask` sends the `Load` for a list with the ask's number.
pub(crate) fn follow(
    s: &mut Screens,
    fx: &mut Effects<'_>,
    mut ask: impl FnMut(&str, u32, &mut Effects<'_>),
) {
    let shown = &s.shown;
    s.links
        .retain(|list, _| shown.contains_key(&ScreenKey::ShareLink { list: list.clone() }));
    if s.links.is_empty() {
        return;
    }
    let mut seen = 0;
    let mut changed = std::collections::BTreeSet::new();
    loop {
        let requests = fx.requests();
        for r in requests.get(seen..).unwrap_or_default() {
            match &r.effect {
                Effect::Sync(SyncOp::Done {
                    call: SyncCall::Sync,
                    error: None,
                }) => s.links.values_mut().for_each(LinkSlot::shown),
                // The housekeeping turned one off or sealed it again, maybe after the ask.
                Effect::Sharing(SharingOp::Done {
                    result: sharing::Outcome::Refreshed { links: 1.., .. },
                    ..
                }) => s.links.values_mut().for_each(LinkSlot::shown),
                Effect::ViewLinks(ViewLinksOp::Done { call, result }) => {
                    if let Some(slot) = s.links.get_mut(&call.list)
                        && took(slot, call.call, call.ask, result)
                    {
                        changed.insert(call.list.clone());
                    }
                }
                _ => {}
            }
        }
        seen = requests.len();
        let Some((list, slot)) = s.links.iter_mut().find(|(_, x)| x.stale && !x.asking) else {
            break;
        };
        s.link_asks = s.link_asks.wrapping_add(1);
        slot.ask = s.link_asks;
        slot.stale = false;
        slot.asking = true;
        let (list, n) = (list.clone(), slot.ask);
        ask(&list, n, fx);
        changed.insert(list);
    }
    let mut told = Vec::new();
    for list in changed {
        let key = ScreenKey::ShareLink { list };
        let next = s.compute(&key);
        if s.shown.get(&key) != Some(&next) {
            s.shown.insert(key.clone(), next);
            told.push(key);
        }
    }
    if !told.is_empty() {
        fx.tell(Effect::Screens { changed: told });
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::features::account::api::Failure;

    fn link(on: bool) -> Outcome {
        Outcome::Link {
            link: Link {
                on,
                ..Link::default()
            },
        }
    }

    /// The link is turned off while an ask is on its way: its answer, from before, doesn't bring
    /// the link back.
    #[test]
    fn an_answer_from_before_a_change_is_not_shown() {
        let mut slot = LinkSlot {
            data: None,
            stale: false,
            asking: true,
            failed: false,
            ask: 7,
        };
        assert!(took(&mut slot, CallKind::TurnOff, None, &link(false)));
        assert!(
            !took(&mut slot, CallKind::Load, Some(6), &link(true)),
            "another ask's"
        );
        assert!(took(&mut slot, CallKind::Load, Some(7), &link(true)));
        assert_eq!(slot.data, Some(Link::default()));
        assert_eq!(slot.fetch(), Fetch::Refreshing, "asked again");
    }

    /// A failed ask keeps what was known; without anything known it says so.
    #[test]
    fn a_failed_ask_keeps_the_link() {
        let failed = Outcome::Failed(Failure::code("offline"));
        let mut slot = LinkSlot {
            asking: true,
            ..LinkSlot::default()
        };
        assert!(took(&mut slot, CallKind::Load, Some(0), &failed));
        assert_eq!(slot.fetch(), Fetch::Failed);
        slot.asking = true;
        assert!(took(&mut slot, CallKind::Load, Some(0), &link(true)));
        slot.asking = true;
        assert!(took(&mut slot, CallKind::Load, Some(0), &failed));
        assert_eq!(slot.fetch(), Fetch::Ready);
        assert!(build("l", &[], Some(&slot)).link.on);
        assert!(build("l", &[], Some(&slot)).offline);
    }
}
