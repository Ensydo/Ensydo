//! What the TS engine does with promises it keeps (`running`, `logging`, `personalRekeyed`):
//! later callers wait for work already under way. The kernel names no executor, so these are
//! plain futures over wakers, for one thread (the shell's event loop, like JS's).

use std::cell::{Cell, RefCell};
use std::future::Future;
use std::pin::Pin;
use std::rc::Rc;
use std::task::{Context, Poll, Waker};

#[derive(Default)]
struct Waiters(RefCell<Vec<Waker>>);

impl Waiters {
    fn add(&self, waker: &Waker) {
        let mut list = self.0.borrow_mut();
        if !list.iter().any(|w| w.will_wake(waker)) {
            list.push(waker.clone());
        }
    }
    fn wake_all(&self) {
        let list = std::mem::take(&mut *self.0.borrow_mut());
        for w in list {
            w.wake();
        }
    }
}

/// An async lock: one holder at a time, the others wait in turn (`logging`'s promise chain,
/// `running`).
#[derive(Default)]
pub struct Lock {
    held: Cell<bool>,
    waiters: Waiters,
}

/// Holding a [`Lock`]; dropping it lets the next one in.
pub struct Held<'l>(&'l Lock);

impl Drop for Held<'_> {
    fn drop(&mut self) {
        self.0.held.set(false);
        self.0.waiters.wake_all();
    }
}

impl Lock {
    /// Whether someone holds it.
    pub fn is_held(&self) -> bool {
        self.held.get()
    }

    /// Waits for the lock.
    pub fn lock(&self) -> impl Future<Output = Held<'_>> {
        Acquire(self)
    }
}

struct Acquire<'l>(&'l Lock);

impl<'l> Future for Acquire<'l> {
    type Output = Held<'l>;
    fn poll(self: Pin<&mut Self>, cx: &mut Context<'_>) -> Poll<Held<'l>> {
        let lock = self.0;
        if lock.held.get() {
            lock.waiters.add(cx.waker());
            Poll::Pending
        } else {
            lock.held.set(true);
            Poll::Ready(Held(lock))
        }
    }
}

/// A latch: shut while some work runs, open once it's done (a promise others `await`).
#[derive(Default, Clone)]
pub struct Gate(Rc<GateState>);

#[derive(Default)]
struct GateState {
    shut: Cell<bool>,
    waiters: Waiters,
}

impl Gate {
    /// Shuts it: [`Gate::wait`] waits until [`Gate::open`].
    pub fn shut(&self) {
        self.0.shut.set(true);
    }
    /// Opens it, waking those waiting.
    pub fn open(&self) {
        self.0.shut.set(false);
        self.0.waiters.wake_all();
    }
    /// Whether it's shut.
    pub fn is_shut(&self) -> bool {
        self.0.shut.get()
    }
    /// Waits until it's open (at once if it is).
    pub fn wait(&self) -> impl Future<Output = ()> + '_ {
        Wait(self)
    }
}

struct Wait<'g>(&'g Gate);

impl Future for Wait<'_> {
    type Output = ();
    fn poll(self: Pin<&mut Self>, cx: &mut Context<'_>) -> Poll<()> {
        let state = &self.0.0;
        if state.shut.get() {
            state.waiters.add(cx.waker());
            Poll::Pending
        } else {
            Poll::Ready(())
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_lock_lets_one_in_at_a_time() {
        let lock = Lock::default();
        let mut cx = Context::from_waker(Waker::noop());
        let mut first = Box::pin(lock.lock());
        let Poll::Ready(held) = first.as_mut().poll(&mut cx) else {
            panic!("free at first")
        };
        let mut second = Box::pin(lock.lock());
        assert!(second.as_mut().poll(&mut cx).is_pending());
        drop(held);
        assert!(second.as_mut().poll(&mut cx).is_ready());
    }

    #[test]
    fn a_gate_waits_while_shut() {
        let gate = Gate::default();
        let mut cx = Context::from_waker(Waker::noop());
        gate.shut();
        let mut wait = Box::pin(gate.wait());
        assert!(wait.as_mut().poll(&mut cx).is_pending());
        gate.open();
        assert!(wait.as_mut().poll(&mut cx).is_ready());
    }
}
