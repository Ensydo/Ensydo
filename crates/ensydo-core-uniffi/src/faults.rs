//! Where the Rust side last panicked (DYl66K28), for the app's crash report: the file and the
//! line, never the panic's message, which can hold what a person wrote (a title that was
//! unwrapped, a slice of a note).
//!
//! The hook is set as the app loads the library ([`watch_faults`]), else with the first core or store. On a phone it prints nothing either:
//! the message would go to the device's log.

use std::sync::{Mutex, Once, PoisonError};

/// Where a panic happened, in our own words: no message, no path of the machine that built it.
#[derive(Clone, Debug, PartialEq, Eq, uniffi::Record)]
pub struct Fault {
    /// The source file, from its crate on (`ensydo-core/src/core.rs`).
    pub file: String,
    /// The line.
    pub line: u32,
}

static LAST: Mutex<Option<Fault>> = Mutex::new(None);

/// Notes every panic from now on (once per process; the hook before it still runs, but on a
/// phone).
pub(crate) fn watch() {
    static SET: Once = Once::new();
    SET.call_once(|| {
        let before = std::panic::take_hook();
        std::panic::set_hook(Box::new(move |info| {
            if let Some(at) = info.location() {
                let fault = Fault {
                    file: from_its_crate(at.file()),
                    line: at.line(),
                };
                *LAST.lock().unwrap_or_else(PoisonError::into_inner) = Some(fault);
            }
            if !cfg!(any(target_os = "android", target_os = "ios")) {
                before(info);
            }
        }));
    });
}

/// Notes every panic from here on, also one in a call that needs no core: call it first.
#[uniffi::export]
pub fn watch_faults() {
    watch();
}

/// The last panic's place; none since the process started. Read it once a call said the core or
/// the store is `Poisoned`, or failed without an error of ours: the hook ran before that.
#[uniffi::export]
#[must_use]
pub fn last_fault() -> Option<Fault> {
    LAST.lock().unwrap_or_else(PoisonError::into_inner).clone()
}

/// A source path from its crate on: ours (relative to the workspace), a dependency's without the
/// registry's folder, the standard library's without the compiler's. Any other: its file name.
fn from_its_crate(path: &str) -> String {
    let path = path.replace('\\', "/");
    let ours = (!path.starts_with('/') && !path.contains(':')).then_some(path.as_str());
    let dependency = path
        .split_once("/registry/src/")
        .and_then(|(_, r)| r.split_once('/'))
        .map(|(_, r)| r);
    let std = path
        .strip_prefix("/rustc/")
        .and_then(|r| r.split_once('/'))
        .map(|(_, r)| r);
    ours.or(dependency)
        .or(std)
        .unwrap_or_else(|| path.rsplit('/').next().unwrap_or_default())
        .to_owned()
}

/// Test-only, in a debug build alone (a phone's library is always a release build, and
/// crates/dev/core-android.sh fails on one that holds this): the "event" and the "storage
/// request" that panic, as a bug would, with a message holding a task's text.
#[cfg(debug_assertions)]
pub(crate) mod for_tests {
    /// What [`crate::Core::update`] and [`crate::SqliteStore::answer`] panic on.
    pub(crate) const PANIC: &str = r#"{"feature":"panicForTheTest"}"#;

    /// Panics, when `json` asks for it.
    pub(crate) fn panic_if_asked(json: &str) {
        assert!(json != PANIC, "a bug at the task \"Call Dr. Weber\"");
    }
}

#[cfg(test)]
mod tests {
    use super::from_its_crate;

    #[test]
    fn a_place_says_nothing_of_the_machine_that_built_it() {
        assert_eq!(
            from_its_crate("ensydo-core/src/core.rs"),
            "ensydo-core/src/core.rs"
        );
        assert_eq!(
            from_its_crate(
                "/home/me/.cargo/registry/src/index.crates.io-1949cf8c6b5b557f/serde-1.0.0/src/lib.rs"
            ),
            "serde-1.0.0/src/lib.rs"
        );
        assert_eq!(
            from_its_crate("/rustc/0123abc/library/core/src/option.rs"),
            "library/core/src/option.rs"
        );
        assert_eq!(from_its_crate("/home/me/work/secret/x.rs"), "x.rs");
        assert_eq!(from_its_crate(r"C:\Users\me\x.rs"), "x.rs");
    }
}
