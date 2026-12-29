//! What a feature uses to ask the shell for things (`crates/docs/core-pattern.md`, "A feature").
//!
//! A feature is a module with two functions over the shared [`crate::Model`]:
//! `update(model, event, fx)` and `resolve(model, waiting, answer, fx) -> Result<(), WrongAnswer>`.

use std::collections::BTreeMap;

use crate::Waiting;
use crate::boundary::{Effect, Request, RequestId};

/// The app this core is in, as the server counts trials, usage and crashes.
#[cfg(feature = "screens")]
pub(crate) const PLATFORM: &str = if cfg!(target_os = "ios") {
    "ios"
} else {
    "android"
};

/// This app on the user's list of their devices, the name the server keeps of its user agent
/// (`ensydo_kernel::devices::coarse_user_agent`): the iPhone app's reads as a browser without a
/// name on iOS, which no browser is.
#[cfg(feature = "screens")]
pub(crate) const DEVICE_KIND: &str = if cfg!(target_os = "ios") {
    "Browser · iOS"
} else {
    "Android app"
};

/// The answer didn't fit what the flow waited for, a mistake of the shell's. The feature's
/// fallback arm returns it after putting an error in the view; the core then refuses the answer
/// ([`crate::CoreError::WrongAnswer`]) and drops what that call asked for.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct WrongAnswer;

/// What one call into the core asks for. It hands out ids and keeps each request's waiting
/// state; the core commits both when the call succeeds.
pub struct Effects<'a> {
    /// The requests open before this call: their ids aren't handed out again.
    open: &'a BTreeMap<RequestId, Waiting>,
    /// The next id to try.
    next_id: RequestId,
    /// What this call asked for, by id.
    asked: BTreeMap<RequestId, Waiting>,
    requests: Vec<Request>,
    render: bool,
}

impl<'a> Effects<'a> {
    pub(crate) fn new(open: &'a BTreeMap<RequestId, Waiting>, next_id: RequestId) -> Self {
        Self {
            open,
            next_id,
            asked: BTreeMap::new(),
            requests: Vec::new(),
            render: false,
        }
    }

    /// Asks the shell for `effect`. Its answer comes back to the `resolve` of the feature that
    /// `then` belongs to, with `then`.
    pub fn ask(&mut self, effect: Effect, then: Waiting) {
        let id = self.next_free_id();
        self.asked.insert(id, then);
        self.requests.push(Request {
            id: Some(id),
            effect,
        });
    }

    /// Tells the shell something it doesn't answer.
    pub fn tell(&mut self, effect: Effect) {
        if effect == Effect::Render {
            self.render();
        } else {
            self.requests.push(Request { id: None, effect });
        }
    }

    /// The view changed. However often a call says so, the shell gets one [`Effect::Render`],
    /// as the call's last request.
    pub fn render(&mut self) {
        self.render = true;
    }

    #[cfg(feature = "screens")]
    /// What this call asked for and told so far, in order (without the render).
    pub(crate) fn requests(&self) -> &[Request] {
        &self.requests
    }

    /// The next id no open request has, never 0 (a shell's `if (id)` mustn't take a request for a
    /// notification). Ids wrap around after `u32::MAX`; skipping the open ones keeps every open
    /// id unique.
    fn next_free_id(&mut self) -> RequestId {
        let mut id = self.next_id;
        while id == 0 || self.open.contains_key(&id) || self.asked.contains_key(&id) {
            id = id.wrapping_add(1);
        }
        self.next_id = id.wrapping_add(1);
        id
    }

    /// The call's outcome: the next id, the new waiting states, and the requests in the order
    /// asked with one render last.
    pub(crate) fn finish(mut self) -> (RequestId, BTreeMap<RequestId, Waiting>, Vec<Request>) {
        if self.render {
            self.requests.push(Request {
                id: None,
                effect: Effect::Render,
            });
        }
        (self.next_id, self.asked, self.requests)
    }
}

#[cfg(test)]
mod tests {
    use std::collections::BTreeMap;

    use super::Effects;
    use crate::Waiting;
    use crate::boundary::Effect;
    use crate::features::list;

    fn read() -> Waiting {
        Waiting::List(list::Waiting::Read {
            space_id: "s".into(),
            generation: 0,
        })
    }

    #[test]
    fn ids_wrap_around_past_the_open_ones() {
        let open = BTreeMap::from([(u32::MAX, read()), (1, read())]);
        let mut fx = Effects::new(&open, u32::MAX);
        for _ in 0..3 {
            fx.ask(Effect::Render, read());
        }
        fx.render();
        let (next, asked, requests) = fx.finish();
        assert_eq!(asked.keys().copied().collect::<Vec<_>>(), vec![2, 3, 4]);
        assert_eq!(next, 5);
        assert_eq!(requests.len(), 4);
        assert_eq!(requests.last().map(|r| &r.effect), Some(&Effect::Render));
    }
}
