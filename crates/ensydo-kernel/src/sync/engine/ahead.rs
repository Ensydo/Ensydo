//! Work asked for before its turn: the next page while this one is stored, the next batch of
//! records opened while this one is taken in.

use std::pin::Pin;
use std::task::{Context, Poll};

/// A future that others' waits can move on (`start`), and whose result is taken in its turn
/// (`poll`). Dropped, it's given up.
pub(super) struct Ahead<F: Future> {
    work: Pin<Box<F>>,
    done: Option<F::Output>,
}

impl<F: Future> Ahead<F> {
    pub(super) fn new(work: F) -> Self {
        Self {
            work: Box::pin(work),
            done: None,
        }
    }

    /// Goes on with it, keeping what it ends with.
    pub(super) fn start(&mut self, cx: &mut Context<'_>) {
        if self.done.is_none()
            && let Poll::Ready(result) = self.work.as_mut().poll(cx)
        {
            self.done = Some(result);
        }
    }

    /// What it ends with. Once: not to be polled or started after.
    pub(super) fn poll(&mut self, cx: &mut Context<'_>) -> Poll<F::Output> {
        self.start(cx);
        self.done.take().map_or(Poll::Pending, Poll::Ready)
    }
}
