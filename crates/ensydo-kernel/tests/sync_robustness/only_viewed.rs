//! A list the user may only view: what a pull brings is stored as the server has it. Nothing here
//! was changed by the user, so nothing waits to be sent, whatever the rules for two versions of a
//! moved task would make of them.

use super::*;

/// A task's version `p` with the title of an older change brought over to it: it got the time `t`
/// there, was written at `at` and replaced one written at `over`.
fn with_brought(mut p: Obj, title: &str, [t, at, over]: [&str; 3]) -> Obj {
    p["fields"]["title"] = json!(title);
    p["fields"]["broughtAt"] = json!({
        "title": { "t": t, "fields": { "at": at, "over": over } },
    });
    p["ts"]["title"] = json!(t);
    p["ts"]["broughtAt"] = json!(t);
    p
}

/// What was brought over to a task replaced a later title there, which this device had read.
/// Someone who may write sends the later one; who may only view has the server's.
#[test]
fn what_is_brought_over_to_a_task_stays_as_the_server_has_it() {
    for role in [SpaceRole::Viewer, SpaceRole::Editor] {
        let (srv, a) = setup();
        let (l, k, t) = one_task(&srv, &a);
        set_role(&srv, &l, role);
        sync(&a);
        let (over, at) = (a.now(), a.now());
        let mut p = record(&a, "item", json!({"title": "later", "order": "a0"}));
        p["ts"]["title"] = json!(a.now());
        put(&srv, &l, &t, &k, &p);
        sync(&a);
        assert_eq!(value(&a, &t, "title"), "later");
        assert!(!local(&a, &t).dirty);
        let older = with_brought(p, "older", [&a.now(), &at, &over]);
        put(&srv, &l, &t, &k, &older);
        let sent = srv.borrow().seq;
        sync(&a);
        if role == SpaceRole::Viewer {
            assert!(!local(&a, &t).dirty, "waits to be sent");
            assert_eq!(value(&a, &t, "title"), "older");
            assert_eq!(srv.borrow().seq, sent);
            let b = device(&srv);
            sync(&b);
            assert_eq!(payload(&a, &t), payload(&b, &t));
        } else {
            assert!(!local(&a, &t).dirty);
            assert_eq!(value(&a, &t, "title"), "later");
            settled(&srv, &[&a]);
        }
    }
}

/// A version older than the one here, as a backup restored on the server brings it: the newer one
/// stays on the screen, and still nothing waits to be sent.
#[test]
fn an_older_version_from_the_server_leaves_nothing_to_send() {
    let (srv, a) = setup();
    let (l, k, t) = one_task(&srv, &a);
    let first = payload(&a, &t).unwrap();
    edit(&a, &t, json!({"title": "v2"}));
    sync(&a);
    set_role(&srv, &l, SpaceRole::Viewer);
    sync(&a);
    put(&srv, &l, &t, &k, &first);
    sync(&a);
    assert_eq!(value(&a, &t, "title"), "v2");
    assert!(!local(&a, &t).dirty, "waits to be sent");
    settled(&srv, &[&a]);
}

/// What the user wrote before they could only view the list stays theirs to send.
#[test]
fn an_edit_from_before_stays_unsent() {
    let (srv, a) = setup();
    let (l, k, t) = one_task(&srv, &a);
    let mut p = payload(&a, &t).unwrap();
    edit(&a, &t, json!({"title": "mine"}));
    set_role(&srv, &l, SpaceRole::Viewer);
    p["fields"]["priority"] = json!(2);
    p.entry("ts").or_insert(json!({}))["priority"] = json!(a.now());
    put(&srv, &l, &t, &k, &p);
    sync(&a);
    assert!(local(&a, &t).dirty);
    assert_eq!(value(&a, &t, "title"), "mine");
    assert_eq!(value(&a, &t, "priority"), 2);
    set_role(&srv, &l, SpaceRole::Editor);
    sync(&a);
    let b = device(&srv);
    sync(&b);
    assert_eq!(value(&b, &t, "title"), "mine");
    settled(&srv, &[&a, &b]);
}
