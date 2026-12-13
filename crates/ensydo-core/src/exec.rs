//! A small executor for the sync engine's futures (`crates/docs/core-pattern.md`, "Hosting the
//! sync engine", option (b)). One thread, no runtime, no `unsafe`, no dependency.
//!
//! A task is woken by the core when an answer it waits for comes in, and by anything holding its
//! waker: the engine's own locks and gates (`ensydo_kernel::sync::gate`) wake the tasks that wait
//! for them when they're released, which no answer would. [`Executor::run`] polls the woken
//! tasks in the order they were spawned, again and again, until none is woken: the same inputs
//! poll the same futures in the same order, so a trace replays.

use std::collections::BTreeMap;
use std::future::Future;
use std::pin::Pin;
use std::sync::Arc;
use std::sync::atomic::{AtomicBool, Ordering};
use std::task::{Context, Poll, Wake, Waker};

/// A task's number: in spawn order, never reused while it runs.
pub type TaskId = u32;

/// A task's future: owns everything it uses (the engine through an `Rc`).
pub type Task = Pin<Box<dyn Future<Output = ()>>>;

/// Polls beyond this many in one [`Executor::run`] are left for the next run: a future that
/// wakes itself on every poll mustn't hang the shell's call.
const MAX_POLLS: usize = 100_000;

/// A task's waker: a flag the executor looks at. `Arc` and atomic only because [`Waker`] needs
/// `Send + Sync`; everything runs on one thread.
#[derive(Default)]
struct Flag(AtomicBool);

impl Wake for Flag {
    fn wake(self: Arc<Self>) {
        self.0.store(true, Ordering::Relaxed);
    }
    fn wake_by_ref(self: &Arc<Self>) {
        self.0.store(true, Ordering::Relaxed);
    }
}

struct Slot {
    future: Task,
    woken: Arc<Flag>,
    waker: Waker,
}

/// The running tasks.
pub struct Executor {
    tasks: BTreeMap<TaskId, Slot>,
    next: TaskId,
}

impl Default for Executor {
    fn default() -> Self {
        Self {
            tasks: BTreeMap::new(),
            next: 1,
        }
    }
}

impl std::fmt::Debug for Executor {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_struct("Executor")
            .field("tasks", &self.tasks.keys().collect::<Vec<_>>())
            .finish_non_exhaustive()
    }
}

impl Executor {
    /// Adds a task, woken: the next [`Executor::run`] polls it first.
    pub fn spawn(&mut self, future: Task) -> TaskId {
        let mut id = self.next;
        while id == 0 || self.tasks.contains_key(&id) {
            id = id.wrapping_add(1);
        }
        self.next = id.wrapping_add(1);
        let woken = Arc::new(Flag(AtomicBool::new(true)));
        let waker = Waker::from(Arc::clone(&woken));
        self.tasks.insert(
            id,
            Slot {
                future,
                woken,
                waker,
            },
        );
        id
    }

    /// Wakes a task (an answer for it came in). A finished one is ignored.
    pub fn wake(&self, id: TaskId) {
        if let Some(slot) = self.tasks.get(&id) {
            slot.woken.0.store(true, Ordering::Relaxed);
        }
    }

    /// Whether a task is still running.
    #[must_use]
    pub fn running(&self, id: TaskId) -> bool {
        self.tasks.contains_key(&id)
    }

    /// Polls woken tasks, in id order, until none is woken. `current` is told which task is
    /// being polled, so what it asks for is filed under it.
    pub fn run(&mut self, mut current: impl FnMut(TaskId)) {
        let mut polls = 0usize;
        loop {
            let woken: Vec<TaskId> = self
                .tasks
                .iter()
                .filter(|(_, s)| s.woken.0.load(Ordering::Relaxed))
                .map(|(id, _)| *id)
                .collect();
            if woken.is_empty() {
                return;
            }
            for id in woken {
                if polls >= MAX_POLLS {
                    return;
                }
                let Some(slot) = self.tasks.get_mut(&id) else {
                    continue;
                };
                // Cleared before the poll: a wake during it (a lock it releases) polls again.
                slot.woken.0.store(false, Ordering::Relaxed);
                current(id);
                polls += 1;
                let mut cx = Context::from_waker(&slot.waker);
                if slot.future.as_mut().poll(&mut cx).is_ready() {
                    self.tasks.remove(&id);
                }
            }
        }
    }
}

/// Gives the other tasks a turn: pending once, woken at once (`setTimeout(0)`).
pub fn yield_now() -> impl Future<Output = ()> {
    Yield(false)
}

struct Yield(bool);

impl Future for Yield {
    type Output = ();
    fn poll(mut self: Pin<&mut Self>, cx: &mut Context<'_>) -> Poll<()> {
        if self.0 {
            Poll::Ready(())
        } else {
            self.0 = true;
            cx.waker().wake_by_ref();
            Poll::Pending
        }
    }
}

#[cfg(test)]
mod tests {
    use std::cell::RefCell;
    use std::rc::Rc;

    use ensydo_kernel::sync::gate::Gate;

    use super::*;

    #[test]
    fn a_gate_opened_by_one_task_runs_the_one_waiting_in_the_same_run() {
        let mut exec = Executor::default();
        let gate = Gate::default();
        gate.shut();
        let log = Rc::new(RefCell::new(Vec::new()));
        let (g, l) = (gate.clone(), Rc::clone(&log));
        exec.spawn(Box::pin(async move {
            g.wait().await;
            l.borrow_mut().push("waited");
        }));
        let (g, l) = (gate.clone(), Rc::clone(&log));
        exec.spawn(Box::pin(async move {
            yield_now().await;
            l.borrow_mut().push("opened");
            g.open();
        }));
        exec.run(|_| {});
        assert_eq!(*log.borrow(), ["opened", "waited"]);
        assert!(!exec.running(1) && !exec.running(2));
    }

    #[test]
    fn a_task_that_keeps_waking_itself_stops_the_run() {
        let mut exec = Executor::default();
        exec.spawn(Box::pin(async {
            loop {
                yield_now().await;
            }
        }));
        exec.run(|_| {});
        assert!(exec.running(1));
    }

    #[test]
    fn tasks_are_told_and_polled_in_spawn_order() {
        let mut exec = Executor::default();
        for _ in 0..3 {
            exec.spawn(Box::pin(async {}));
        }
        let mut order = Vec::new();
        exec.run(|id| order.push(id));
        assert_eq!(order, [1, 2, 3]);
    }
}
