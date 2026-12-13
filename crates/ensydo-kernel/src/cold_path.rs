//! `cold-path.ts`: names the builders that walk every task (the link codes), so a guard can tell
//! when one runs in a tap's first frame. Without a guard, `cold_path` only runs the builder.
//! Tests: `packages/core/src/links.test.ts` (on the shim).

use std::cell::RefCell;
use std::rc::Rc;

/// What's told the name of each cold path before it runs.
pub type Guard = Rc<dyn Fn(&str)>;

thread_local! {
    /// The guard, as `cold-path.ts`'s module-level `guard`.
    static GUARD: RefCell<Option<Guard>> = const { RefCell::new(None) };
}

/// `cold-path.ts` `coldPath`: runs `f`, a builder that walks every task, named `name` for the guard.
pub fn cold_path<T>(name: &str, f: impl FnOnce() -> T) -> T {
    // (Taken out first: the guard may set another one.)
    let guard = GUARD.with(|g| g.borrow().clone());
    if let Some(guard) = guard {
        guard(name);
    }
    f()
}

/// `cold-path.ts` `guardColdPaths`: sets (or with `None`, removes) the guard.
pub fn guard_cold_paths(guard: Option<Guard>) {
    GUARD.with(|g| *g.borrow_mut() = guard);
}
