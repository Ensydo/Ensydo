//! Turns: changes that read what they change run one after another, first in first out. Two
//! that ran at once would both start from the state before either, and one would be lost.

use std::cell::RefCell;

use ensydo_kernel::sync::gate::Gate;

/// A queue of turns: the last one's gate, shut until it's over.
#[derive(Default)]
pub struct Turns {
    last: RefCell<Option<Gate>>,
}

impl std::fmt::Debug for Turns {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_struct("Turns")
            .field(
                "waiting",
                &self.last.borrow().as_ref().is_some_and(Gate::is_shut),
            )
            .finish()
    }
}

impl Turns {
    /// The next turn in the queue: taken now, in the order the events came in.
    pub(crate) fn turn(&self) -> Turn {
        let mine = Gate::default();
        mine.shut();
        let before = self.last.replace(Some(mine.clone()));
        Turn { mine, before }
    }
}

/// A place in the queue: wait for the one before it; the next one goes on once this is dropped,
/// however it ends.
pub(crate) struct Turn {
    mine: Gate,
    before: Option<Gate>,
}

impl Turn {
    /// Waits until the one before it is written or has failed.
    pub(crate) async fn wait(&self) {
        if let Some(before) = &self.before {
            before.wait().await;
        }
    }
}

impl Drop for Turn {
    fn drop(&mut self) {
        self.mine.open();
    }
}
