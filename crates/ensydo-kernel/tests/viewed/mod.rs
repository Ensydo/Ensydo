//! What waits to go out of a list its user may only look at by now (`engine/viewed.rs`): nothing
//! of it is sent, nothing of it is lost, and the list is as the others have it.

use ensydo_kernel::merge::{merge_payloads, time_of};
use ensydo_kernel::repo::habits::{create_habit, move_habit, set_checkin};
use ensydo_kernel::repo::items::{duplicate_item, trash_tree, update_items};
use ensydo_kernel::repo::trash::{purge_items, purge_list, trashed_of};
use ensydo_kernel::sync::engine::{EngineError, LookOnly};

use super::*;

/// The app, started again on what it had stored.
fn started_again(srv: &Rc<RefCell<Srv>>, e: &Eng) -> Eng {
    let had = Mem {
        r: RefCell::new(e.storage.r.borrow().clone()),
        m: RefCell::new(e.storage.m.borrow().clone()),
        ..Mem::default()
    };
    device_with(srv, had)
}

fn told(e: &Eng) -> Vec<LookOnly> {
    run(e.look_only()).unwrap()
}

fn title(e: &Eng, id: &str) -> Value {
    value(e, id, "title")
}

fn draft_titles(e: &Eng) -> Vec<String> {
    let mut all: Vec<String> = drafts(e)
        .iter()
        .filter(|k| k.context != Some(true) && k.payload["type"] == "item")
        .map(|k| k.payload["fields"]["title"].as_str().unwrap().to_owned())
        .collect();
    all.sort_unstable();
    all
}

/// Nothing was tried where the user may only look, and more syncs change nothing.
fn quiet(srv: &Rc<RefCell<Srv>>, e: &Eng) {
    let (kept, tells) = (drafts(e), told(e));
    settled(srv, &[e]);
    assert_eq!(srv.borrow().refused, 0, "tried what the server refuses");
    assert_eq!(drafts(e), kept);
    assert_eq!(told(e), tells);
    let before = srv.borrow().pulls;
    sync(e);
    assert_eq!(srv.borrow().pulls, before + 1, "goes on pulling");
}

/// The same with the app gone after each of the sync's writes, and started again.
fn cut_anywhere(
    prepare: impl Fn() -> (Rc<RefCell<Srv>>, Eng),
    check: impl Fn(&Rc<RefCell<Srv>>, &Eng),
) {
    let mut writes = 0;
    loop {
        let (srv, a) = prepare();
        a.storage.writes_left.set(Some(writes));
        let cut = run(a.sync()).is_err();
        let a = started_again(&srv, &a);
        sync(&a);
        check(&srv, &a);
        quiet(&srv, &a);
        if !cut {
            break;
        }
        writes += 1;
        assert!(writes < 200, "never through");
    }
    assert!(writes > 5, "nothing was cut");
}

#[test]
fn changes_waiting_when_one_is_made_a_viewer_are_drafts_and_the_list_is_the_others() {
    let l = Rc::new(RefCell::new(String::new()));
    let prepare = || {
        let (srv, a) = setup();
        let (list, _, t) = one_task(&srv, &a);
        edit(&a, &t, json!({"title": "mine"}));
        task(&a, &list, json!({"title": "new", "order": "a1"}));
        set_role(&srv, &list, SpaceRole::Viewer);
        l.replace(list);
        (srv, a)
    };
    cut_anywhere(prepare, |_, a| {
        assert_eq!(title(a, &uuid(1)), "v1");
        assert_eq!(run(a.storage.dirty()).unwrap().len(), 0);
        assert_eq!(draft_titles(a), ["mine", "new"]);
        assert_eq!(shown(a).len(), 2);
        let told = told(a);
        assert_eq!(told.len(), 1);
        assert_eq!(told[0].space_id, *l.borrow());
        assert_eq!(told[0].kept.len(), 2);
        assert!(told[0].lost.is_empty() && !told[0].back);
    });
}

#[test]
fn what_no_draft_can_hold_is_named() {
    let (srv, a) = setup();
    let (l, _, t) = one_task(&srv, &a);
    let section = record(&a, "section", json!({"name": "S", "order": "a0"}));
    let at = RecordRef {
        space_id: l.clone(),
        id: uuid(5),
        key_id: key_id(&l),
    };
    run(a.write(&at, |_| Ok(section.clone()))).unwrap();
    run(update_fields(&a, "list", &l, obj(json!({"name": "Mine"})))).unwrap();
    set_role(&srv, &l, SpaceRole::Viewer);
    sync(&a);
    assert_eq!(value(&a, &l, "name"), "L");
    assert!(payload(&a, &uuid(5)).is_none());
    let lost: Vec<String> = told(&a)[0].lost.values().cloned().collect();
    assert_eq!(told(&a)[0].lost[&l], "list");
    assert!(lost.contains(&"section".to_owned()));
    assert!(told(&a)[0].kept.is_empty() && drafts(&a).is_empty());
    assert_eq!(title(&a, &t), "v1");
    quiet(&srv, &a);
    let seen = told(&a);
    run(a.forget_look_only(&seen)).unwrap();
    assert!(told(&a).is_empty());
}

/// Closing the notice says nothing twice, though more came in the same list since it showed.
#[test]
fn what_came_since_the_notice_is_told_alone() {
    let (srv, a) = setup();
    let (l, _, _) = one_task(&srv, &a);
    let of = |kept: &[&str]| LookOnly {
        space_id: l.clone(),
        kept: kept.iter().map(|s| (*s).to_owned()).collect(),
        ..LookOnly::default()
    };
    let store = serde_json::to_string(&[of(&["x", "y"])]).unwrap();
    run(a.storage.set_meta("lookOnly", &store)).unwrap();
    run(a.forget_look_only(&[of(&["x"])])).unwrap();
    assert_eq!(told(&a), [of(&["y"])]);
    run(a.forget_look_only(&told(&a))).unwrap();
    assert!(told(&a).is_empty());
}

/// The list stays on the screen while the connection is gone right after its name was taken back.
#[test]
fn a_renamed_list_stays_here_until_the_servers_version_comes() {
    let prepare = || {
        let (srv, a) = setup();
        let (l, _, _) = one_task(&srv, &a);
        run(update_fields(&a, "list", &l, obj(json!({"name": "Mine"})))).unwrap();
        set_role(&srv, &l, SpaceRole::Viewer);
        (srv, a)
    };
    for writes in 0..60 {
        let (srv, a) = prepare();
        a.storage.writes_left.set(Some(writes));
        let _ = run(a.sync());
        assert!(
            a.storage
                .r
                .borrow()
                .values()
                .any(|r| r.id == r.space_id && r.id != me()),
            "gone after {writes} writes"
        );
        drop(srv);
    }
    cut_anywhere(prepare, |srv, a| {
        let l = srv.borrow().spaces.keys().next().unwrap().clone();
        assert_eq!(value(a, &l, "name"), "L");
        assert_eq!(told(a)[0].lost.len(), 1);
    });
}

/// The purge of what was moved would delete the only copy the others have.
#[test]
fn a_task_moved_in_is_back_where_it_was() {
    for changed in [false, true] {
        let prepare = || {
            let (srv, a) = setup();
            let (_, _, t) = one_task(&srv, &a);
            comment(&a, &t, "on it");
            sync(&a);
            let (l2, _) = list(&a, "L2");
            sync(&a);
            let copy = run(move_item(&a, &t, &l2, None)).unwrap();
            if changed {
                edit(&a, &copy, json!({"title": "since"}));
            }
            set_role(&srv, &l2, SpaceRole::Viewer);
            (srv, a)
        };
        cut_anywhere(prepare, |srv, a| {
            assert_eq!(title(a, &uuid(1)), "v1");
            let all = run(a.storage.all()).unwrap();
            let comments = all.iter().filter(|r| field(r, "comment", "body").is_some());
            assert_eq!(comments.count(), 1);
            let s = srv.borrow();
            assert!(s.rows.values().all(|r| r.data.is_some()), "purged");
            assert!(told(a).iter().any(|l| l.back));
            // Only moved, there's nothing to keep, or one too many where the app was gone in between.
            if changed {
                assert_eq!(draft_titles(a), ["since"]);
            } else {
                assert!(draft_titles(a).iter().all(|t| t == "v1"));
            }
        });
        let (_srv, a) = prepare();
        sync(&a);
        assert_eq!(draft_titles(&a).len(), usize::from(changed));
        assert_eq!(told(&a)[0].kept.len(), usize::from(changed));
    }
}

#[test]
fn a_task_moved_on_into_it_is_back_where_it_was_first() {
    let prepare = || {
        let (srv, a) = setup();
        let (_, _, t) = one_task(&srv, &a);
        let (l2, _) = list(&a, "L2");
        let (l3, _) = list(&a, "L3");
        sync(&a);
        let b = run(move_item(&a, &t, &l2, None)).unwrap();
        run(move_item(&a, &b, &l3, None)).unwrap();
        set_role(&srv, &l3, SpaceRole::Viewer);
        (srv, a)
    };
    cut_anywhere(prepare, |srv, a| {
        assert_eq!(title(a, &uuid(1)), "v1");
        let l2_is = |r: &&LocalRecord| r.id != r.space_id && field(r, "item", "title").is_some();
        let all = run(a.storage.all()).unwrap();
        assert_eq!(all.iter().filter(l2_is).count(), 1);
        assert!(srv.borrow().rows.values().all(|r| r.data.is_some()));
    });
    let (_srv, a) = prepare();
    sync(&a);
    assert!(drafts(&a).is_empty());
}

#[test]
fn a_task_moved_through_it_gets_to_where_it_went() {
    let (srv, a) = setup();
    let (l, _, t) = one_task(&srv, &a);
    let (l2, _) = list(&a, "L2");
    let (l3, _) = list(&a, "L3");
    sync(&a);
    let b = run(move_item(&a, &t, &l2, None)).unwrap();
    let c = run(move_item(&a, &b, &l3, None)).unwrap();
    set_role(&srv, &l2, SpaceRole::Viewer);
    sync(&a);
    sync(&a);
    assert_eq!(title(&a, &c), "v1");
    assert!(payload(&a, &t).is_none() && payload(&a, &b).is_none());
    assert!(srv.borrow().rows[&(l, t)].data.is_none());
    assert!(srv.borrow().rows[&(l3, c)].data.is_some());
    quiet(&srv, &a);
}

/// The copy still names the task it was made of (`formerIds`): no device of anybody in both lists
/// may take that for a move.
#[test]
fn a_task_moved_out_of_it_is_in_both_lists_on_every_device() {
    let ids = Rc::new(RefCell::new((String::new(), String::new())));
    let prepare = || {
        let (srv, a) = setup();
        let (l, _, t) = one_task(&srv, &a);
        comment(&a, &t, "on it");
        let gone = task(&a, &l, json!({"title": "deleted", "order": "a1"}));
        let (l2, _) = list(&a, "L2");
        sync(&a);
        let copy = run(move_item(&a, &t, &l2, None)).unwrap();
        run(a.purge(std::slice::from_ref(&gone), &[], &[])).unwrap();
        set_role(&srv, &l, SpaceRole::Viewer);
        ids.replace((copy, gone));
        (srv, a)
    };
    cut_anywhere(prepare, |srv, a| {
        let (copy, gone) = ids.borrow().clone();
        let l = srv
            .borrow()
            .rows
            .keys()
            .find(|k| k.1 == uuid(1))
            .unwrap()
            .0
            .clone();
        let both = |e: &Eng| {
            assert_eq!(title(e, &uuid(1)), "v1");
            assert_eq!(title(e, &copy), "v1");
            assert_eq!(title(e, &gone), "deleted");
            let all = run(e.storage.all()).unwrap();
            let comments = all.iter().filter(|r| field(r, "comment", "body").is_some());
            assert_eq!(comments.count(), 2);
        };
        both(a);
        assert!(told(a)[0].back && told(a)[0].kept.is_empty() && drafts(a).is_empty());
        // Another device, with the same role and then as someone who may write in both.
        let b = device(srv);
        sync(&b);
        both(&b);
        set_role(srv, &l, SpaceRole::Editor);
        for e in [a, &b] {
            sync(e);
            both(e);
        }
        edit(&b, &uuid(1), json!({"body": "still its own"}));
        for e in [&b, a, &b] {
            sync(e);
            both(e);
        }
        assert_eq!(value(a, &copy, "body"), Value::Null);
        assert_eq!(value(a, &uuid(1), "body"), "still its own");
        set_role(srv, &l, SpaceRole::Viewer);
        sync(a);
    });
}

#[test]
fn a_comment_is_kept_with_the_task_it_was_on() {
    let (srv, a) = setup();
    let (l, _, t) = one_task(&srv, &a);
    let old = comment(&a, &t, "from before");
    sync(&a);
    let new = comment(&a, &t, "mine");
    run(update_fields(
        &a,
        "comment",
        &old,
        obj(json!({"body": "edited"})),
    ))
    .unwrap();
    set_role(&srv, &l, SpaceRole::Viewer);
    sync(&a);
    assert!(payload(&a, &new).is_none());
    assert_eq!(value(&a, &old, "body"), "from before");
    let context = |k: &Rescued| k.id == t && k.context == Some(true);
    assert!(drafts(&a).iter().any(context));
    assert!(!shown(&a).is_empty());
    assert_eq!(told(&a)[0].kept.len(), 2);
    quiet(&srv, &a);
    // Its task goes too: it's still there to bring back.
    srv.borrow_mut().put(&l, &t, "", None);
    srv.borrow_mut().put(&l, &old, "", None);
    sync(&a);
    let (inbox, _) = list(&a, "Inbox");
    let first = shown(&a)[0].clone();
    let back = run(restore_draft(
        &a,
        &first,
        &inbox,
        "2025-12-23T10:00:00.000Z",
    ))
    .unwrap();
    assert_eq!(title(&a, &back), "v1");
    assert_eq!(local(&a, &back).space_id, inbox);
}

/// Made an editor again, only the user brings their changes back: not a sync, also not when the
/// others moved the task on to where they may write.
#[test]
fn an_editor_again_sends_nothing_by_themselves() {
    let (srv, a) = setup();
    let (l, _, t) = one_task(&srv, &a);
    let (l2, k2) = list(&a, "L2");
    let c = comment(&a, &t, "first");
    sync(&a);
    edit(&a, &t, json!({"title": "mine"}));
    run(update_fields(
        &a,
        "comment",
        &c,
        obj(json!({"body": "mine"})),
    ))
    .unwrap();
    set_role(&srv, &l, SpaceRole::Viewer);
    sync(&a);
    set_role(&srv, &l, SpaceRole::Editor);
    sync(&a);
    quiet(&srv, &a);
    assert_eq!(title(&a, &t), "v1");
    assert_eq!(value(&a, &c, "body"), "first");
    assert_eq!(draft_titles(&a), ["mine"]);
    let there = json!({"title": "v1", "order": "a0", "formerIds": [t]});
    put(&srv, &l2, &uuid(0xc1), &k2, &record(&a, "item", there));
    srv.borrow_mut().put(&l, &t, "", None);
    sync(&a);
    sync(&a);
    assert_eq!(title(&a, &uuid(0xc1)), "v1");
    assert_eq!(draft_titles(&a), ["mine"]);
}

/// Viewer, editor, viewer while this device wrote offline: each time's changes are a draft.
#[test]
fn each_time_one_is_made_a_viewer_keeps_its_own_drafts() {
    let (srv, a) = setup();
    let (l, _, t) = one_task(&srv, &a);
    for (n, change) in [("title", "first"), ("title", "second")].iter().enumerate() {
        edit(&a, &t, json!({change.0: change.1}));
        set_role(&srv, &l, SpaceRole::Viewer);
        sync(&a);
        assert_eq!(draft_titles(&a).len(), n + 1);
        set_role(&srv, &l, SpaceRole::Editor);
        sync(&a);
    }
    assert_eq!(draft_titles(&a), ["first", "second"]);
    assert_eq!(shown(&a).len(), 2);
    // The role came and went before this device was online: it's an editor, and sends.
    edit(&a, &t, json!({"title": "third"}));
    set_role(&srv, &l, SpaceRole::Viewer);
    set_role(&srv, &l, SpaceRole::Editor);
    sync(&a);
    assert_eq!(title(&device_synced(&srv), &t), "third");
}

fn device_synced(srv: &Rc<RefCell<Srv>>) -> Eng {
    let e = device(srv);
    sync(&e);
    e
}

/// Made a viewer while a push had no answer: what the server took is no draft, the rest is.
#[test]
fn a_push_without_an_answer_is_no_draft_where_it_got_there() {
    for got_there in [true, false] {
        let (srv, a) = setup();
        let (l, _, t) = one_task(&srv, &a);
        edit(&a, &t, json!({"title": "mine"}));
        let new = task(&a, &l, json!({"title": "new", "order": "a1"}));
        let rows = srv.borrow().rows.clone();
        srv.borrow_mut().answer_lost = true;
        assert!(run(a.sync()).is_err());
        if !got_there {
            srv.borrow_mut().rows = rows;
        }
        set_role(&srv, &l, SpaceRole::Viewer);
        sync(&a);
        if got_there {
            assert_eq!(title(&a, &t), "mine");
            assert_eq!(title(&a, &new), "new");
            assert!(drafts(&a).is_empty() && told(&a).is_empty());
        } else {
            assert_eq!(title(&a, &t), "v1");
            assert!(payload(&a, &new).is_none());
            assert_eq!(draft_titles(&a), ["mine", "new"]);
        }
        quiet(&srv, &a);
    }
}

/// An edit made while the sync keeps the one before it.
#[test]
fn a_change_made_while_it_is_kept_is_kept_too() {
    let (srv, a) = setup();
    let (l, _, t) = one_task(&srv, &a);
    edit(&a, &t, json!({"title": "mine"}));
    let mut now = local(&a, &t);
    now.rev += 1;
    now.payload.as_mut().unwrap()["fields"]["title"] = json!("mine too");
    *a.storage.meanwhile.borrow_mut() = Some(now);
    set_role(&srv, &l, SpaceRole::Viewer);
    sync(&a);
    assert_eq!(draft_titles(&a), ["mine too"]);
    assert_eq!(told(&a)[0].kept, std::slice::from_ref(&t));
    assert_eq!(title(&a, &t), "v1");
    quiet(&srv, &a);
}

/// Someone else changed another field after it, so the record's newest time is theirs.
#[test]
fn a_change_with_a_later_one_of_someone_else_is_kept() {
    let day = json!({"date": "2025-12-24", "time": null});
    for (kind, name, mine) in [
        ("item", "priority", json!(1)),
        ("item", "start", day),
        ("comment", "body", json!("mine")),
        ("habit", "name", json!("Walk")),
    ] {
        let prepare = || {
            let (srv, a) = setup();
            let (l, _, t) = one_task(&srv, &a);
            let id = match kind {
                "item" => t,
                "comment" => comment(&a, &t, "first"),
                _ => {
                    let values = obj(json!({
                        "name": "Run", "order": "a0", "goal": {"per": "day", "count": 1},
                        "startDate": "2025-12-01",
                    }));
                    run(create_habit(&a, &values, Some(&l))).unwrap()
                }
            };
            sync(&a);
            let b = device(&srv);
            sync(&b);
            run(update_fields(&a, kind, &id, obj(json!({name: mine})))).unwrap();
            let at = time_of(&payload(&a, &id).unwrap(), name);
            while b.now() <= at {}
            let other = if kind == "comment" {
                json!({"createdBy": uuid(9)})
            } else {
                json!({"order": "a5"})
            };
            run(update_fields(&b, kind, &id, obj(other))).unwrap();
            sync(&b);
            set_role(&srv, &l, SpaceRole::Viewer);
            (srv, a)
        };
        cut_anywhere(prepare, |srv, a| {
            assert!(run(a.storage.dirty()).unwrap().is_empty(), "{kind} {name}");
            let told = told(a);
            assert_eq!(told.len(), 1, "{kind} {name}");
            let id = match kind {
                "habit" => told[0].lost.keys().next().unwrap().clone(),
                _ => told[0].kept[0].clone(),
            };
            assert_eq!(told[0].kept.len() + told[0].lost.len(), 1, "{kind} {name}");
            let kept = drafts(a);
            let kept = kept.iter().filter(|k| k.context != Some(true));
            let kept: Vec<&Value> = kept.map(|k| &k.payload["fields"][name]).collect();
            assert_eq!(kept, [&mine], "{kind} {name}");
            assert_eq!(payload(a, &id), payload(&device_synced(srv), &id));
        });
    }
}

/// The same of a task that was moved there since.
#[test]
fn a_task_moved_in_with_a_change_not_sent_is_kept() {
    let (srv, a) = setup();
    let (_, _, t) = one_task(&srv, &a);
    let (l2, _) = list(&a, "L2");
    sync(&a);
    let b = device(&srv);
    sync(&b);
    edit(&a, &t, json!({"priority": 1}));
    let at = time_of(&payload(&a, &t).unwrap(), "priority");
    while b.now() <= at {}
    edit(&b, &t, json!({"order": "a5"}));
    sync(&b);
    // Theirs is merged in, and the connection is gone before this one's goes out.
    {
        let theirs = local(&b, &t);
        let mut all = a.storage.r.borrow_mut();
        let r = all.get_mut(&t).unwrap();
        let both = merge_payloads(
            r.payload.as_ref().unwrap(),
            theirs.payload.as_ref().unwrap(),
            r.synced.as_ref(),
        );
        (r.payload, r.synced, r.seq) = (Some(both.unwrap()), theirs.synced, theirs.seq);
    }
    run(move_item(&a, &t, &l2, None)).unwrap();
    set_role(&srv, &l2, SpaceRole::Viewer);
    sync(&a);
    assert_eq!(title(&a, &t), "v1");
    let kept = drafts(&a);
    assert_eq!(kept.len(), 1);
    assert_eq!(kept[0].payload["fields"]["priority"], 1);
    assert!(told(&a)[0].back && told(&a)[0].kept.len() == 1);
    quiet(&srv, &a);
}

/// Sent again as it was (a mark for the trash, a new key): nothing the user did.
#[test]
fn what_nobody_changed_is_no_draft() {
    let (srv, a) = setup();
    let (l, _, t) = one_task(&srv, &a);
    let b = device(&srv);
    sync(&b);
    let mut same = local(&b, &t);
    same.dirty = true;
    same.rev += 1;
    b.storage.r.borrow_mut().insert(t.clone(), same.clone());
    a.storage.r.borrow_mut().insert(t.clone(), same);
    set_role(&srv, &l, SpaceRole::Viewer);
    // Also where someone else wrote it.
    for e in [&a, &b] {
        sync(e);
        assert!(drafts(e).is_empty() && told(e).is_empty());
    }
    assert_eq!(title(&a, &t), "v1");
    quiet(&srv, &a);
}

/// The server came back from a dump without what the others wrote last: that's theirs to send
/// again, and no change of who only looks.
#[test]
fn a_restored_server_makes_no_drafts_for_who_only_looks() {
    let (srv, a) = setup();
    let (l, k, t) = one_task(&srv, &a);
    let old = srv.borrow().rows.clone();
    let mut p = payload(&a, &t).unwrap();
    change(&a, &mut p, "title", "v2");
    put(&srv, &l, &t, &k, &p);
    set_role(&srv, &l, SpaceRole::Viewer);
    sync(&a);
    assert_eq!(title(&a, &t), "v2");
    {
        let mut s = srv.borrow_mut();
        s.rows = old;
        s.epochs_left = 1;
    }
    sync(&a);
    sync(&a);
    // What a server brings back that was replaced since doesn't win, here as elsewhere.
    assert_eq!(title(&a, &t), "v2");
    assert!(drafts(&a).is_empty() && told(&a).is_empty());
    assert!(
        run(a.storage.dirty())
            .unwrap()
            .iter()
            .all(|r| r.space_id != l)
    );
    // Whoever wrote it sends it again, and what comes later is taken as ever.
    put(&srv, &l, &t, &k, &p);
    sync(&a);
    assert_eq!(title(&a, &t), "v2");
    change(&a, &mut p, "title", "v3");
    put(&srv, &l, &t, &k, &p);
    sync(&a);
    assert_eq!(title(&a, &t), "v3");
    quiet(&srv, &a);
}

/// Nothing else waits there but what was deleted.
#[test]
fn a_task_deleted_there_is_back() {
    // Also with nothing written beside the purge: the lists it's in are pulled anew by themselves.
    for bare in [false, true] {
        let prepare = || {
            let (srv, a) = setup();
            let (l, _, t) = one_task(&srv, &a);
            run(a.purge(&[t], &[], &[])).unwrap();
            if bare {
                a.storage.r.borrow_mut().retain(|_, r| !r.dirty);
            }
            set_role(&srv, &l, SpaceRole::Viewer);
            (srv, a)
        };
        let check = |a: &Eng| {
            assert_eq!(title(a, &uuid(1)), "v1");
            assert!(told(a)[0].back && told(a)[0].kept.is_empty() && drafts(a).is_empty());
        };
        if bare {
            let (srv, a) = prepare();
            sync(&a);
            check(&a);
            quiet(&srv, &a);
        } else {
            cut_anywhere(prepare, |_, a| check(a));
        }
    }
}

/// A file goes up before its task: where that never came, the server cleans the file up, and a
/// restored draft's goes up again from the device that has it (`filesToCheck`).
#[test]
fn a_draft_keeps_its_files_also_when_the_server_has_them_no_more() {
    for gone in [false, true] {
        let (srv, a) = setup();
        let (l, _, _) = one_task(&srv, &a);
        let (inbox, _) = list(&a, "Inbox");
        sync(&a);
        let t = task(&a, &l, json!({"title": "new", "order": "a1"}));
        let mut files = json!({});
        files["f1"] = json!({"t": a.now(),
            "fields": {"name": "f1", "size": 1, "type": "text/plain", "key": "AA==", "deletedAt": null}});
        edit(&a, &t, json!({"attachments": files}));
        set_role(&srv, &l, SpaceRole::Viewer);
        sync(&a);
        assert_eq!(shown(&a), std::slice::from_ref(&t));
        srv.borrow_mut().files_gone = gone;
        let again = run(restore_draft(&a, &t, &inbox, "2025-12-23T10:00:00.000Z")).unwrap();
        assert_eq!(local(&a, &again).space_id, inbox);
        assert!(value(&a, &again, "attachments")["f1"].is_object());
        let check = run(a.storage.get_meta("filesToCheck"))
            .unwrap()
            .unwrap_or_default();
        assert_eq!(check.contains("f1"), gone, "{check}");
        // What waits for its task elsewhere on this device finds the new one by that.
        assert_eq!(value(&a, &again, "formerIds"), json!([t]));
        sync(&a);
        quiet(&srv, &a);
    }
}

/// Two devices moved a task there, and the copies became one here (`moved/join.rs`): with changes
/// of this device in it, those are only here, as its own copy would be.
#[test]
fn a_task_moved_in_and_joined_into_anothers_copy_is_not_deleted_where_it_was() {
    let ids = Rc::new(RefCell::new(String::new()));
    let prepare = || {
        let (srv, a) = setup();
        let (l, _, t) = one_task(&srv, &a);
        let (l2, k2) = list(&a, "L2");
        sync(&a);
        let was = a.now();
        let copy = run(move_item(&a, &t, &l2, None)).unwrap();
        edit(&a, &copy, json!({"title": "since"}));
        let theirs = json!({"title": "v1", "order": "a0", "formerIds": [t]});
        let mut theirs = record(&a, "item", theirs);
        // (Older than their move, as with any move.)
        theirs["ts"] = json!({"title": was, "order": was});
        put(&srv, &l2, &uuid(0xc1), &k2, &theirs);
        let rows = srv.borrow().rows.clone();
        srv.borrow_mut().answer_lost = true;
        assert!(run(a.sync()).is_err());
        srv.borrow_mut().rows = rows;
        assert!(payload(&a, &copy).is_none() && local(&a, &uuid(0xc1)).dirty);
        set_role(&srv, &l2, SpaceRole::Viewer);
        ids.replace(l);
        (srv, a)
    };
    cut_anywhere(prepare, |srv, a| {
        let there = (ids.borrow().clone(), uuid(1));
        assert!(srv.borrow().rows[&there].data.is_some());
        assert_eq!(title(a, &uuid(1)), "v1");
        assert_eq!(title(a, &uuid(0xc1)), "v1");
        assert_eq!(draft_titles(a), ["since"]);
        assert!(told(a).iter().any(|l| l.back));
    });
}

/// Copied there with its list (`bring_back_restored`), with a base but never on the server: as
/// it was copied it's no change of the user's.
#[test]
fn what_was_only_copied_there_is_not_told() {
    let (srv, a) = setup();
    let (l, _, t) = one_task(&srv, &a);
    let mut copy = local(&a, &t);
    copy.id = uuid(2);
    copy.seq = 0;
    copy.dirty = true;
    a.storage.r.borrow_mut().insert(copy.id.clone(), copy);
    set_role(&srv, &l, SpaceRole::Viewer);
    sync(&a);
    assert!(payload(&a, &uuid(2)).is_none());
    assert!(drafts(&a).is_empty() && told(&a).is_empty());
    quiet(&srv, &a);
}

/// Drafts show no routines: one changed here is named, and is as the others have it.
#[test]
fn a_routine_is_named() {
    let (srv, a) = setup();
    let (l, _, _) = one_task(&srv, &a);
    let values = obj(json!({
        "name": "Run", "order": "a0", "goal": {"per": "day", "count": 1}, "startDate": "2025-12-01",
    }));
    let r = run(create_habit(&a, &values, Some(&l))).unwrap();
    sync(&a);
    run(update_fields(&a, "habit", &r, obj(json!({"name": "Walk"})))).unwrap();
    set_role(&srv, &l, SpaceRole::Viewer);
    sync(&a);
    assert_eq!(value(&a, &r, "name"), "Run");
    assert!(told(&a)[0].kept.is_empty());
    assert_eq!(told(&a)[0].lost[&r], "habit");
    quiet(&srv, &a);
}

/// A check-in is no draft: it's named, and the routine is as the others have it. Those moved in
/// with their routine were only copied.
#[test]
fn check_ins_are_named_and_not_kept() {
    for moved in [false, true] {
        let (srv, a) = setup();
        let (l, _, _) = one_task(&srv, &a);
        let (l2, _) = list(&a, "L2");
        let values = obj(json!({
            "name": "Run", "order": "a0", "goal": {"per": "day", "count": 1}, "startDate": "2025-12-01",
        }));
        let first = if moved { &l2 } else { &l };
        let r = run(create_habit(&a, &values, Some(first))).unwrap();
        if moved {
            run(set_checkin(&a, &r, "2025-12-23", &obj(json!({"count": 1})))).unwrap();
        }
        sync(&a);
        if moved {
            run(move_habit(&a, &r, Some(&l), "each", 1_766_500_000_000.0)).unwrap();
        } else {
            run(set_checkin(&a, &r, "2025-12-23", &obj(json!({"count": 1})))).unwrap();
        }
        set_role(&srv, &l, SpaceRole::Viewer);
        sync(&a);
        assert_eq!(value(&a, &r, "name"), "Run");
        let logs = run(a.storage.all()).unwrap();
        let logs = logs
            .iter()
            .filter(|r| r.payload.as_ref().is_some_and(|p| p["type"] == "habitLog"));
        assert_eq!(logs.count(), usize::from(moved));
        let kept = drafts(&a);
        assert!(kept.iter().all(|k| k.payload["type"] != "habitLog"));
        let named: Vec<String> = told(&a)
            .iter()
            .flat_map(|l| l.lost.values().cloned())
            .collect();
        assert_eq!(
            named,
            if moved {
                vec![]
            } else {
                vec!["habitLog".to_owned()]
            }
        );
        quiet(&srv, &a);
    }
}

/// Whatever the app tries where the user may only look is refused before it's anywhere, all of it:
/// also what would change another list along with it.
#[test]
fn nothing_is_written_where_one_may_only_look() {
    let (srv, a) = setup();
    let (l, _, t) = one_task(&srv, &a);
    let t2 = task(&a, &l, json!({"title": "v2", "order": "a1"}));
    let old = comment(&a, &t, "from before");
    let values = obj(json!({
        "name": "Run", "order": "a0", "goal": {"per": "day", "count": 1}, "startDate": "2025-12-01",
    }));
    let r = run(create_habit(&a, &values, Some(&l))).unwrap();
    let (l2, _) = list(&a, "L2");
    let mine = task(&a, &l2, json!({"title": "mine", "order": "a0"}));
    sync(&a);
    set_role(&srv, &l, SpaceRole::Viewer);
    sync(&a);
    let before = run(a.storage.all()).unwrap();
    let fields = |v: Value| obj(v);
    let words = CommentValues {
        body: Some(json!("no")),
        author: Some(json!(me())),
        ..CommentValues::default()
    };
    let at = RecordRef {
        space_id: l.clone(),
        id: uuid(77),
        key_id: key_id(&l),
    };
    let refused: Vec<Result<(), EngineError>> = vec![
        run(update_item(&a, &t, fields(json!({"title": "no"})))),
        run(update_items(
            &a,
            vec![
                (t.clone(), fields(json!({"title": "no"}))),
                (t2.clone(), fields(json!({"title": "no"}))),
            ],
            false,
        )),
        run(create_item(
            &a,
            &l,
            &fields(json!({"title": "no", "order": "a1"})),
            None,
        ))
        .map(drop),
        run(duplicate_item(&a, &t, None)).map(drop),
        run(create_comment(&a, &t, words, "2025-12-23T10:00:00.000Z")).map(drop),
        run(update_fields(
            &a,
            "comment",
            &old,
            fields(json!({"body": "no"})),
        )),
        run(update_fields(&a, "list", &l, fields(json!({"name": "no"})))),
        run(update_fields(
            &a,
            "habit",
            &r,
            fields(json!({"name": "no"})),
        )),
        run(set_checkin(
            &a,
            &r,
            "2025-12-23",
            &fields(json!({"count": 1})),
        )),
        run(move_habit(&a, &r, None, "each", 1_766_500_000_000.0)).map(drop),
        run(trash_tree(&a, &t, 1_766_500_000_000.0)).map(drop),
        run(purge_items(&a, std::slice::from_ref(&t))),
        run(purge_list(&a, &l)),
        run(move_item(&a, &t, &l2, None)).map(drop),
        run(move_item(&a, &mine, &l, None)).map(drop),
        run(a.write(&at, |_| Ok(fields(json!({"type": "item"}))))),
    ];
    for (i, res) in refused.iter().enumerate() {
        assert!(matches!(res, Err(EngineError::LookOnly)), "{i}: {res:?}");
    }
    assert_eq!(run(a.storage.all()).unwrap(), before);
    quiet(&srv, &a);
    // An editor again: it all goes.
    set_role(&srv, &l, SpaceRole::Editor);
    sync(&a);
    edit(&a, &t, json!({"title": "yes"}));
    let copy = run(move_item(&a, &t, &l2, None)).unwrap();
    sync(&a);
    settled(&srv, &[&a]);
    assert_eq!(title(&a, &copy), "yes");
    assert!(payload(&a, &t).is_none());
}

/// The user may only look at `list` now, and the sync that heard of it was cut off right after.
fn viewer_as_heard(e: &Eng, list: &str) {
    let mut m = e.storage.m.borrow_mut();
    let mut spaces: Value = serde_json::from_str(&m["spaces"]).unwrap();
    for s in spaces.as_array_mut().unwrap() {
        if s["id"] == json!(list) {
            s["role"] = json!("viewer");
        }
    }
    m.insert("spaces".into(), spaces.to_string());
}

/// Changed in several lists at once (a tag renamed, an Undo): where the user may only look, it
/// stays as it is, and the others change.
#[test]
fn a_change_in_several_lists_goes_where_one_may() {
    let (srv, a) = setup();
    let (l, _, t) = one_task(&srv, &a);
    let (l2, _) = list(&a, "L2");
    let mine = task(&a, &l2, json!({"title": "mine", "order": "a0"}));
    let gone = [
        task(&a, &l, json!({"title": "x", "order": "a1"})),
        task(&a, &l2, json!({"title": "x", "order": "a1"})),
    ];
    for id in &gone {
        run(trash_tree(&a, id, 1_766_500_000_000.0)).unwrap();
    }
    sync(&a);
    set_role(&srv, &l, SpaceRole::Viewer);
    sync(&a);
    let both = || {
        [&mine, &t]
            .map(|id| (id.clone(), obj(json!({"tags": ["job"]}))))
            .to_vec()
    };
    run(update_items(&a, both(), false)).unwrap();
    assert_eq!(value(&a, &mine, "tags"), json!(["job"]));
    assert_eq!(value(&a, &t, "tags"), Value::Null);
    let ids = vec![t.clone(), uuid(9), mine.clone()];
    assert_eq!(run(a.changeable(ids)).unwrap(), [uuid(9), mine]);
    // All of them there: for the action to be refused.
    let ids = vec![t.clone(), gone[0].clone()];
    assert_eq!(run(a.changeable(ids.clone())).unwrap(), ids);
    // Delete forever asks this right before.
    assert_eq!(run(trashed_of(&a, "item", &gone)).unwrap(), gone[1..]);
    sync(&a);
    quiet(&srv, &a);
}

/// The app was gone in the middle of deleting for good, in a list the user may only look at by the
/// next start and in others: those are finished, the one there is as the others have it.
#[test]
fn a_cut_deletion_there_does_not_hold_up_the_others() {
    let (srv, a) = setup();
    let (l, _, t) = one_task(&srv, &a);
    let (l2, _) = list(&a, "L2");
    let (l3, _) = list(&a, "L3");
    let mine = task(&a, &l2, json!({"title": "mine", "order": "a0"}));
    let now = 1_766_500_000_000.0;
    run(trash_tree(&a, &t, now)).unwrap();
    run(trash_tree(&a, &mine, now)).unwrap();
    let at = json!({"deletedAt": "2025-12-23T10:00:00.000Z"});
    run(update_fields(&a, "list", &l3, obj(at))).unwrap();
    sync(&a);
    // Both tasks are queued for the server, and still here.
    let mut writes = 0;
    while run(a.storage.get_meta("purges"))
        .unwrap()
        .is_none_or(|q| q == "[]")
    {
        a.storage.writes_left.set(Some(writes));
        assert!(run(a.purge(&[t.clone(), mine.clone()], &[], &[])).is_err());
        writes += 1;
    }
    a.storage.writes_left.set(None);
    assert!(payload(&a, &t).is_some() && payload(&a, &mine).is_some());
    let lists = json!([l, l3]).to_string();
    a.storage
        .m
        .borrow_mut()
        .insert("spaceDeletes".into(), lists);
    set_role(&srv, &l, SpaceRole::Viewer);
    viewer_as_heard(&a, &l);
    let a = started_again(&srv, &a);
    assert!(payload(&a, &mine).is_none(), "not finished");
    assert!(payload(&a, &l3).is_none(), "its list isn't");
    assert!(payload(&a, &t).is_some() && payload(&a, &l).is_some());
    sync(&a);
    assert!(payload(&a, &t).is_some() && payload(&a, &l).is_some());
    let rows = &srv.borrow().rows;
    assert!(rows[&(l.clone(), t.clone())].data.is_some());
    assert!(rows.get(&(l2, mine)).is_none_or(|r| r.data.is_none()));
}
