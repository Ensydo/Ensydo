//! Against a real Ensydo server (spike/native/server/compose.yaml):
//!   ENSYDO_TEST_SERVER=http://127.0.0.1:8080 cargo test --release --test e2e -- --nocapture
//! Two devices of one new account: what one writes, the other reads; concurrent edits merge.
//! Leaves the account for the TS check (spike/native/check-ts.ts) in $ENSYDO_TEST_OUT.

use ensydo_core::engine::Engine;

fn server() -> Option<String> {
    std::env::var("ENSYDO_TEST_SERVER").ok()
}

#[test]
fn two_devices_sync() {
    let Some(server) = server() else {
        eprintln!("ENSYDO_TEST_SERVER not set: skipped");
        return;
    };
    let dir = std::env::temp_dir().join(format!("ensydo-e2e-{}", std::process::id()));
    std::fs::create_dir_all(&dir).unwrap();
    let email = format!("spike-{}@example.com", std::process::id());
    let password = "a long spike password";

    let mut a = Engine::open(dir.join("a.db").to_str().unwrap()).unwrap();
    let recovery = a.sign_in(&server, &email, password, true).unwrap();
    assert!(recovery.is_some(), "a new account shows its recovery key");
    let inbox = a.lists().unwrap().into_iter().find(|l| l.inbox).expect("an Inbox").id;
    let list = a.create_list("Spike").unwrap();
    let t1 = a.add_task(&list, "Written in Rust", Some("2026-12-13".into())).unwrap();
    let t2 = a.add_task(&list, "Second ✓", None).unwrap();
    a.add_task(&inbox, "In the inbox", None).unwrap();
    a.set_done(&t2, true).unwrap();
    let s = a.sync().unwrap();
    assert_eq!(a.pending().unwrap(), 0, "everything pushed: {s:?}");

    // A second device signs in: same lists, same tasks.
    let mut b = Engine::open(dir.join("b.db").to_str().unwrap()).unwrap();
    b.sign_in(&server, &email, password, false).unwrap();
    let names: Vec<String> = b.lists().unwrap().into_iter().map(|l| l.name).collect();
    assert_eq!(names, vec!["Inbox", "Spike"]);
    assert_eq!(b.lists().unwrap().iter().filter(|l| l.inbox).count(), 1, "no second Inbox");
    let tasks = b.tasks(&list).unwrap();
    assert_eq!(tasks.iter().map(|t| (t.title.as_str(), t.done)).collect::<Vec<_>>(), vec![("Written in Rust", false), ("Second ✓", true)]);
    assert_eq!(tasks[0].date.as_deref(), Some("2026-12-13"));

    // Concurrent edits of one task, on both devices before either syncs: per-field merge.
    a.edit_task(&t1, "Renamed on A", "", Some("2026-12-13".into())).unwrap();
    b.set_done(&t1, true).unwrap();
    b.sync().unwrap();
    // A pulls B's version first and merges it into its own edit before pushing.
    a.sync().unwrap();
    b.sync().unwrap();
    for e in [&a, &b] {
        let t = e.task(&t1).unwrap().unwrap();
        assert_eq!((t.title.as_str(), t.done), ("Renamed on A", true));
    }
    assert_eq!(a.pending().unwrap() + b.pending().unwrap(), 0);

    // Deleted on B, gone on A.
    b.delete_task(&t2).unwrap();
    b.sync().unwrap();
    a.sync().unwrap();
    assert!(a.task(&t2).unwrap().is_none());

    if let Ok(out) = std::env::var("ENSYDO_TEST_OUT") {
        std::fs::write(out, serde_json::json!({ "server": server, "email": email, "password": password, "list": list, "task": t1 }).to_string()).unwrap();
    }
}

/// After check-ts.ts: a device signing in reads the task the TypeScript core wrote.
#[test]
fn reads_ts_written() {
    let Ok(file) = std::env::var("ENSYDO_TEST_ACCOUNT") else {
        eprintln!("ENSYDO_TEST_ACCOUNT not set: skipped");
        return;
    };
    let acct: serde_json::Value = serde_json::from_str(&std::fs::read_to_string(file).unwrap()).unwrap();
    let s = |k: &str| acct[k].as_str().unwrap().to_string();
    let dir = std::env::temp_dir().join(format!("ensydo-e2e-ts-{}", std::process::id()));
    std::fs::create_dir_all(&dir).unwrap();
    let mut c = Engine::open(dir.join("c.db").to_str().unwrap()).unwrap();
    c.sign_in(&s("server"), &s("email"), &s("password"), false).unwrap();
    let t = c.task(&s("tsTask")).unwrap().expect("the TS task");
    assert_eq!(t.title, "Written in TypeScript");
    assert_eq!(c.tasks(&s("list")).unwrap()[0].id, t.id, "ordered first");
}
