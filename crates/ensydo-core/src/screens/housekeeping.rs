//! The sharing housekeeping after a sync (the web's `SharingState.#sync`): the core sends
//! sharing's [`sharing::Event::Refresh`] itself after every sync that reached the server, while
//! the invitations are followed ([`super::ScreenKey::Invitations`] shown: the app signed in with
//! an account, never a core of the background sync), as the web runs `#sync` after each one. It
//! notes owners, takes the new keys of people in shared lists, gives lists this user owns a new
//! key where someone who held it went without this device rotating it (they left, their account
//! was deleted, or a removal was cut off after the server took them out), sends the invitations
//! that can go out and confirms and re-encrypts key versions.
//!
//! One at a time: a sync that ends while one runs asks for one more after it, never more. One
//! that failed (offline) is tried again after the next sync. One that changed something asks for
//! a sync (`PushSoon`), as the web's `host.changed()`, which brings or sends what it wrote; that
//! sync's own housekeeping then has nothing to do. A chain of them stops after
//! [`MAX_CHAINED_PUSHES`], so housekeeping that keeps finding work never syncs in a loop; a run
//! whose only work was re-encryption isn't counted, since each one leaves fewer records on the
//! old key (a large list is re-encrypted a batch per run, promptly).
//!
//! It's asked for before the invitations' [`sharing::Event::ReceiveShares`] in the same step, so
//! it likely runs first, as the web's `#sync` runs it before `receiveChangedShares`; but the
//! sharing gate (`ensydo_kernel::sync::gate::Lock`) isn't FIFO, so only that they never run at
//! once is guaranteed. Either order is safe.
//!
//! [`sharing::Event::Refresh`]: crate::features::sharing::Event::Refresh

use super::Screens;
use crate::boundary::{Effect, SyncOp};
use crate::feature::Effects;
use crate::features::sharing;
use crate::features::sync::Call as SyncCall;

/// How many housekeeping runs in a row may each ask for a sync; the next waits for a sync
/// something else starts.
pub(crate) const MAX_CHAINED_PUSHES: u8 = 3;

/// What the screens keep of the housekeeping ([`housekeeping`]).
#[derive(Debug, Default)]
pub(super) struct HousekeepingSlot {
    /// A [`sharing::Event::Refresh`] is on its way.
    running: bool,
    /// A sync ended while it ran: one more after it.
    again: bool,
    /// The runs in a row that asked for a sync.
    pushed: u8,
}

/// After any call: a sync that reached the server asks for the housekeeping (`ask`), while the
/// invitations are followed; a finished one asks for a sync when it changed something, and for
/// itself again when a sync ended meanwhile.
pub(crate) fn housekeeping(
    s: &mut Screens,
    fx: &mut Effects<'_>,
    mut ask: impl FnMut(&mut Effects<'_>),
) {
    let followed = s.shown.contains_key(&super::ScreenKey::Invitations);
    let slot = &mut s.housekeeping;
    let mut seen = 0;
    let mut push = false;
    loop {
        let requests = fx.requests();
        let mut want = false;
        for r in requests.get(seen..).unwrap_or_default() {
            match &r.effect {
                Effect::Sync(SyncOp::Done {
                    call: SyncCall::Sync,
                    error: None,
                }) => want = true,
                Effect::Sharing(sharing::SharingOp::Done {
                    call: sharing::Call::Refresh,
                    result,
                }) => {
                    slot.running = false;
                    want |= std::mem::take(&mut slot.again);
                    match result {
                        sharing::Outcome::Refreshed {
                            owners,
                            new_keys,
                            rekeyed,
                            links,
                            invited,
                            confirmed,
                            ..
                        } if owners + new_keys + rekeyed + links + invited + confirmed > 0 => {
                            if slot.pushed < MAX_CHAINED_PUSHES {
                                slot.pushed += 1;
                                push = true;
                            }
                        }
                        // Only re-encrypted: always a sync, not counted in the chain, as each
                        // run leaves fewer records on the old key, so a large list keeps going.
                        sharing::Outcome::Refreshed { reencrypted, .. } if *reencrypted > 0 => {
                            push = true;
                        }
                        // Nothing to do: the chain ends.
                        sharing::Outcome::Refreshed { .. } => slot.pushed = 0,
                        // Failed (offline): tried again after the next sync.
                        _ => {}
                    }
                }
                _ => {}
            }
        }
        seen = requests.len();
        if !want || !followed {
            break;
        }
        if slot.running {
            slot.again = true;
            break;
        }
        slot.running = true;
        // (What it ends with in this step, if it does, is read on the next turn of the loop.)
        ask(fx);
    }
    if push {
        fx.tell(Effect::Sync(SyncOp::PushSoon));
    }
}

#[cfg(test)]
mod tests {
    use std::collections::BTreeMap;

    use super::{MAX_CHAINED_PUSHES, housekeeping};
    use crate::boundary::{Effect, Request, SyncOp};
    use crate::feature::Effects;
    use crate::features::account::api::Failure;
    use crate::features::sharing::{Call, Outcome, SharingOp};
    use crate::features::sync::Call as SyncCall;
    use crate::screens::cx::fallback_cx;
    use crate::screens::{Screen, ScreenKey, Screens};

    fn screens(followed: bool) -> Screens {
        let mut s = Screens {
            cx: Some(fallback_cx(0)),
            loaded: true,
            ..Screens::default()
        };
        if followed {
            s.shown.insert(ScreenKey::Invitations, Screen::Loading);
        }
        s
    }

    fn synced(error: Option<&str>) -> Effect {
        Effect::Sync(SyncOp::Done {
            call: SyncCall::Sync,
            error: error.map(str::to_owned),
        })
    }

    fn refreshed(changed: u32) -> Effect {
        refreshed_with(changed, 0)
    }

    fn refreshed_with(rekeyed: u32, reencrypted: u32) -> Effect {
        Effect::Sharing(SharingOp::Done {
            call: Call::Refresh,
            result: Outcome::Refreshed {
                owners: 0,
                new_keys: 0,
                rekeyed,
                links: 0,
                invited: 0,
                confirmed: 0,
                reencrypted,
            },
        })
    }

    /// Tells `effects`, then runs the follower: how many it asked for, and the requests.
    fn step(s: &mut Screens, effects: Vec<Effect>) -> (usize, Vec<Request>) {
        let open = BTreeMap::new();
        let mut fx = Effects::new(&open, 1);
        for e in effects {
            fx.tell(e);
        }
        let mut asked = 0;
        housekeeping(s, &mut fx, |_| asked += 1);
        (asked, fx.finish().2)
    }

    fn pushes(requests: &[Request]) -> usize {
        requests
            .iter()
            .filter(|r| matches!(r.effect, Effect::Sync(SyncOp::PushSoon)))
            .count()
    }

    /// @feature:share.live: each sync that reached the server runs the housekeeping once; a
    /// failed sync, or one in a core that doesn't follow the invitations, doesn't.
    #[test]
    fn a_sync_runs_the_housekeeping() {
        let mut s = screens(true);
        assert_eq!(step(&mut s, vec![synced(Some("offline"))]).0, 0);
        assert_eq!(step(&mut s, vec![synced(None)]).0, 1);
        assert_eq!(step(&mut s, vec![refreshed(0)]).0, 0);
        assert_eq!(step(&mut s, vec![synced(None)]).0, 1);
        let mut hidden = screens(false);
        assert_eq!(step(&mut hidden, vec![synced(None)]).0, 0);
    }

    /// Syncs that end while it runs: one more run after it, not one each.
    #[test]
    fn one_at_a_time_and_once_more() {
        let mut s = screens(true);
        assert_eq!(step(&mut s, vec![synced(None)]).0, 1);
        assert_eq!(step(&mut s, vec![synced(None), synced(None)]).0, 0);
        assert_eq!(step(&mut s, vec![synced(None)]).0, 0);
        assert_eq!(step(&mut s, vec![refreshed(0)]).0, 1, "once more");
        assert_eq!(step(&mut s, vec![refreshed(0)]).0, 0, "and no more");
    }

    /// A failed run (offline) asks for nothing; the next sync runs it again.
    #[test]
    fn a_failed_run_waits_for_the_next_sync() {
        let mut s = screens(true);
        assert_eq!(step(&mut s, vec![synced(None)]).0, 1);
        let failed = Effect::Sharing(SharingOp::Done {
            call: Call::Refresh,
            result: Outcome::Failed(Failure::code("unreachable")),
        });
        let (asked, requests) = step(&mut s, vec![failed]);
        assert_eq!((asked, pushes(&requests)), (0, 0));
        assert_eq!(step(&mut s, vec![synced(None)]).0, 1);
    }

    /// A run that changed something asks for one sync; that sync's run, with nothing left to
    /// do, asks for none. Runs that keep finding work stop asking after a few in a row.
    #[test]
    fn it_never_syncs_in_a_loop() {
        let mut s = screens(true);
        step(&mut s, vec![synced(None)]);
        assert_eq!(pushes(&step(&mut s, vec![refreshed(1)]).1), 1);
        step(&mut s, vec![synced(None)]);
        assert_eq!(pushes(&step(&mut s, vec![refreshed(0)]).1), 0);

        let mut pushed = 0;
        for _ in 0..10 {
            step(&mut s, vec![synced(None)]);
            pushed += pushes(&step(&mut s, vec![refreshed(1)]).1);
        }
        assert_eq!(pushed, usize::from(MAX_CHAINED_PUSHES));
        // Nothing to do ends the chain: the next change asks again.
        step(&mut s, vec![synced(None)]);
        step(&mut s, vec![refreshed(0)]);
        step(&mut s, vec![synced(None)]);
        assert_eq!(pushes(&step(&mut s, vec![refreshed(2)]).1), 1);
    }

    /// Runs that only re-encrypted aren't counted: each leaves less on the old key, so a large
    /// list keeps syncing its batches; anything else they did still is.
    #[test]
    fn re_encryption_alone_is_not_capped() {
        let mut s = screens(true);
        let mut pushed = 0;
        for _ in 0..10 {
            step(&mut s, vec![synced(None)]);
            pushed += pushes(&step(&mut s, vec![refreshed_with(0, 50)]).1);
        }
        assert_eq!(pushed, 10);
        // Re-encryption with other work counts as before.
        let mut pushed = 0;
        for _ in 0..10 {
            step(&mut s, vec![synced(None)]);
            pushed += pushes(&step(&mut s, vec![refreshed_with(1, 50)]).1);
        }
        assert_eq!(pushed, usize::from(MAX_CHAINED_PUSHES));
        // Once capped, a run that only re-encrypted still asks.
        step(&mut s, vec![synced(None)]);
        assert_eq!(pushes(&step(&mut s, vec![refreshed_with(0, 50)]).1), 1);
    }
}
