//! What a panic in the core does at the boundary to Kotlin (VZbYkqFI): the app gets an exception,
//! the process lives on. Two ways a panic reaches the boundary:
//!
//! - on the core's thread (every [`Core`] call runs there): the thread ends, and that call and
//!   every later one return [`CoreError::Poisoned`], which Kotlin gets as
//!   `CoreException.Poisoned` (Driver.kt catches `CoreException`);
//! - in an exported call itself (or while it holds the store's lock): UniFFI's scaffolding catches
//!   the unwind and returns the call status `CALL_UNEXPECTED_ERROR` with the panic's message,
//!   which the generated Kotlin throws as `InternalException`; a store whose lock a panic held
//!   answers [`StoreError::Poisoned`] from then on.
//!
//! Both need the panic to unwind: with `panic = "abort"` (the workspace's release profile, for the
//! WASM's size) the process ends before any of it. The Android build unwinds
//! (crates/dev/core-android.sh), and lib.rs refuses to compile for Android otherwise.

use std::sync::{Arc, Mutex, MutexGuard, PoisonError};

use super::{Core, CoreError, SqliteStore, StoreError};

/// The last fault is the process's: the tests that panic take turns.
static TURN: Mutex<()> = Mutex::new(());

fn turn() -> MutexGuard<'static, ()> {
    TURN.lock().unwrap_or_else(PoisonError::into_inner)
}

/// Only in this crate's tests (the bindings come from the library's own build, without it): an
/// exported call that panics, to see what UniFFI's scaffolding makes of it.
#[uniffi::export]
#[expect(
    clippy::needless_pass_by_value,
    reason = "an argument lifted from Kotlin, as the real calls take theirs"
)]
fn panic_for_the_boundary_test(message: String) -> u32 {
    panic!("{message}")
}

#[test]
fn a_panic_on_the_cores_thread_poisons_the_core_and_every_call_after_it_errs() {
    let _turn = turn();
    let core = Core::new();
    let call = core.call(|_| -> u32 { panic!("a bug in the core") });
    assert!(matches!(call, Err(CoreError::Poisoned)), "{call:?}");
    // The core's thread is gone: the next calls, ordinary ones, are refused, not hung.
    let start = r#"{"feature":"screens","event":"start","now":1797395400000,
        "zone":"America/New_York","me":"u1","inboxName":"Inbox",
        "language":{"language":"en","dayFirst":false}}"#;
    let next = core.update(start, Vec::new());
    assert!(matches!(next, Err(CoreError::Poisoned)), "{:?}", next.err());
}

#[test]
fn a_panic_on_one_core_leaves_another_working() {
    let _turn = turn();
    let broken = Core::new();
    let _ = broken.call(|_| -> u32 { panic!("a bug in the core") });
    let core = Core::new();
    assert!(core.whole_reads().is_ok());
}

#[test]
#[expect(
    clippy::disallowed_methods,
    reason = "the store's file, in a directory of its own"
)]
fn a_panic_while_the_store_is_locked_poisons_the_store() {
    let _turn = turn();
    let dir = std::env::temp_dir().join(format!("ensydo-uniffi-panic-{}", std::process::id()));
    let _ = std::fs::remove_dir_all(&dir);
    std::fs::create_dir_all(&dir).unwrap();
    let path = dir.join("store.db");
    let store = Arc::new(
        SqliteStore::open(
            path.to_str().unwrap(),
            "BQwTGiEoLzY9REtSWWBnbnV8g4qRmJ+mrbS7wsnQ194=",
            vec![7; 32],
        )
        .unwrap(),
    );
    let clear = r#"{"effect":"storage","op":"clear"}"#;
    assert!(store.answer(clear, Vec::new()).is_ok());
    let held = std::thread::spawn({
        let store = Arc::clone(&store);
        move || {
            let _guard = store.store.lock().unwrap();
            panic!("a bug while the store is locked");
        }
    })
    .join();
    assert!(held.is_err(), "the thread panicked");
    let after = store.answer(clear, Vec::new());
    assert!(
        matches!(after, Err(StoreError::Poisoned)),
        "{:?}",
        after.err()
    );
    let _ = std::fs::remove_dir_all(&dir);
}

#[test]
fn a_panic_in_an_exported_call_returns_an_unexpected_error_to_kotlin() {
    let _turn = turn();
    use uniffi::{Lower, RustBuffer, RustCallStatus, RustCallStatusCode};
    let mut status = RustCallStatus::default();
    let message = <String as Lower<crate::UniFfiTag>>::lower("a bug at the boundary".to_owned());
    // As the generated Kotlin calls it (uniffiRustCallWithError): the status says what happened.
    let returned =
        uniffi_ensydo_core_uniffi_fn_func_panic_for_the_boundary_test(message, &mut status);
    assert_eq!(returned, 0, "no value from a call that panicked");
    assert_eq!(status.code, RustCallStatusCode::UnexpectedError);
    // Its buffer holds the panic's message, which Kotlin's InternalException carries.
    let buf: RustBuffer = std::mem::ManuallyDrop::into_inner(status.error_buf);
    let text = <String as uniffi::Lift<crate::UniFfiTag>>::try_lift(buf).unwrap();
    assert!(text.contains("a bug at the boundary"), "{text}");
}

// What the app's report says of a panic (DYl66K28): the file and the line, never the message.
#[test]
fn a_panic_leaves_its_place_and_not_its_message() {
    let _turn = turn();
    let core = Core::new();
    let call = core.update(super::faults::for_tests::PANIC, Vec::new());
    assert!(matches!(call, Err(CoreError::Poisoned)), "{:?}", call.err());
    let fault = super::last_fault().unwrap();
    assert_eq!(fault.file, "ensydo-core-uniffi/src/faults.rs");
    assert!(fault.line > 0);
    assert!(!format!("{fault:?}").contains("Weber"), "{fault:?}");
    let said = call.err().unwrap().to_string();
    assert!(!said.contains("Weber"), "{said}");
}

// A panic between a transaction's first write and its commit: nothing of it is in the file, what
// was written before it is, and a store opened after it works.
#[test]
#[expect(
    clippy::disallowed_methods,
    reason = "the store's file, in a directory of its own"
)]
fn a_panic_inside_a_write_leaves_the_file_whole() {
    let _turn = turn();
    let dir = std::env::temp_dir().join(format!("ensydo-uniffi-torn-{}", std::process::id()));
    let _ = std::fs::remove_dir_all(&dir);
    std::fs::create_dir_all(&dir).unwrap();
    let path = dir.join("store.db");
    let open = || {
        SqliteStore::open(
            path.to_str().unwrap(),
            "BQwTGiEoLzY9REtSWWBnbnV8g4qRmJ+mrbS7wsnQ194=",
            vec![7; 32],
        )
        .unwrap()
    };
    let store = Arc::new(open());
    store.store.lock().unwrap().set_meta("a", "before").unwrap();
    let torn = std::thread::spawn({
        let store = Arc::clone(&store);
        move || {
            let held = store.store.lock().unwrap();
            let _ = held.update_meta("a", &mut |_| {
                // In the open transaction, on its connection.
                held.set_meta("a", "torn").unwrap();
                held.set_meta("b", "torn").unwrap();
                panic!("a bug halfway through a write");
            });
        }
    })
    .join();
    assert!(torn.is_err(), "the write panicked");
    // Beside the dead one, as the app's next core may open it before that one is closed.
    let next = open();
    let held = next.store.lock().unwrap();
    assert_eq!(held.get_meta("a").unwrap().as_deref(), Some("before"));
    assert_eq!(held.get_meta("b").unwrap(), None);
    held.set_meta("b", "after").unwrap();
    assert_eq!(held.get_meta("b").unwrap().as_deref(), Some("after"));
    drop(held);
    let _ = std::fs::remove_dir_all(&dir);
}
