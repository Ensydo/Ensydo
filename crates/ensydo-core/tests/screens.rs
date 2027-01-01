//! The screens' flow on the core: start reads every record, shown screens get models, changed
//! records are read again and the shell is told which screens changed, the day turns over.
#![cfg(feature = "screens")]
#![expect(
    clippy::unwrap_used,
    clippy::panic,
    clippy::needless_pass_by_value,
    reason = "the helpers outside #[test] fns; a panic fails the test"
)]

use ensydo_core::features::sync::Event as SyncEvent;
use ensydo_core::screens::list::ListLook;
use ensydo_core::screens::{self, Language, Screen, ScreenKey};
use ensydo_core::{Answer, Core, Effect, Event, Request, StorageOp};
use ensydo_kernel::sync::storage::LocalRecord;
use serde_json::json;

/// 2026-12-15 12:00 in Berlin.
const NOON: i64 = 1_797_332_400_000;
const HOUR: i64 = 3_600_000;

fn record(id: &str, space: &str, payload: serde_json::Value, rev: u64) -> LocalRecord {
    LocalRecord {
        id: id.into(),
        space_id: space.into(),
        key_id: "k1".into(),
        payload: payload.as_object().cloned(),
        seq: 1,
        dirty: false,
        rev,
        synced: None,
        pending: None,
        sent: Vec::new(),
    }
}

fn list() -> LocalRecord {
    record(
        "l1",
        "l1",
        json!({ "type": "list", "schema": 4, "t": "0000000070000dev1",
                "fields": { "name": "Work", "order": "a0" } }),
        1,
    )
}

fn task(id: &str, title: &str, rev: u64) -> LocalRecord {
    record(
        id,
        "l1",
        json!({ "type": "item", "schema": 4, "t": "0000000070000dev1",
                "fields": { "title": title, "order": "a0",
                            "start": { "date": "2026-12-15", "time": null } } }),
        rev,
    )
}

/// `start` sent and the kept screens' read answered (nothing kept): the requests that follow, the
/// read of every record among them.
fn started(core: &mut Core, start: Event) -> Vec<Request> {
    let out = core.update(start);
    let id = out
        .iter()
        .find_map(|r| match (&r.effect, r.id) {
            (Effect::Storage(StorageOp::GetMeta { .. }), Some(id)) => Some(id),
            _ => None,
        })
        .unwrap_or_else(|| panic!("{out:?}"));
    core.resolve(id, Answer::Meta { value: None }).unwrap()
}

fn start(now: i64) -> Event {
    Event::Screens(screens::Event::Start {
        now,
        zone: "Europe/Berlin".into(),
        me: Some("u1".into()),
        inbox_name: "Inbox".into(),
        language: Language {
            language: "en".into(),
            day_first: true,
        },
        week_starts_on: None,
        server: None,
        email: None,
    })
}

fn ev(e: screens::Event) -> Event {
    Event::Screens(e)
}

fn task_key(id: &str) -> ScreenKey {
    ScreenKey::Task { id: id.into() }
}

fn told(requests: &[Request]) -> Vec<ScreenKey> {
    requests
        .iter()
        .filter_map(|r| match &r.effect {
            Effect::Screens { changed } => Some(changed.clone()),
            _ => None,
        })
        .flatten()
        .collect()
}

/// The read of every record among `requests` (asked after the spaces' own).
fn asked_all(requests: &[Request]) -> u32 {
    requests
        .iter()
        .find_map(|r| match (&r.effect, r.id) {
            (Effect::Storage(StorageOp::All), Some(id)) => Some(id),
            _ => None,
        })
        .unwrap_or_else(|| panic!("{requests:?}"))
}

fn asked(requests: &[Request]) -> Vec<(u32, StorageOp)> {
    requests
        .iter()
        .filter_map(|r| match (&r.effect, r.id) {
            (Effect::Storage(op), Some(id)) => Some((id, op.clone())),
            _ => None,
        })
        .collect()
}

fn title(core: &Core, id: &str) -> Option<String> {
    match core.screen(&task_key(id))? {
        Screen::Task(card) => Some(card.row.title.clone()),
        _ => None,
    }
}

/// A core started and loaded with a list and task `a`, showing `a`'s card.
fn loaded() -> Core {
    let mut core = Core::new();
    let out = started(&mut core, start(NOON));
    let [(_, StorageOp::GetMeta { .. }), (id, StorageOp::All)] = asked(&out)[..] else {
        panic!("{out:?}")
    };
    core.update(ev(screens::Event::Show { key: task_key("a") }));
    let out = core
        .resolve(
            id,
            Answer::Records {
                records: vec![list(), task("a", "Call", 1)],
            },
        )
        .unwrap();
    assert_eq!(told(&out), vec![task_key("a")]);
    core
}

#[test]
fn a_screen_shown_before_the_load_is_loading_then_filled() {
    let mut core = Core::new();
    started(&mut core, start(NOON));
    let out = core.update(ev(screens::Event::Show { key: task_key("a") }));
    assert_eq!(told(&out), vec![task_key("a")]);
    assert_eq!(core.screen(&task_key("a")), Some(&Screen::Loading));
    let core = loaded();
    assert_eq!(title(&core, "a").as_deref(), Some("Call"));
    assert_eq!(core.screen(&ScreenKey::today()), None);
}

/// Which list shows as the Inbox follows whose the lists are: as the app starts, and once a list
/// marked as one comes later.
#[test]
fn the_inbox_shown_is_the_one_only_the_user_is_in() {
    let marked = |id: &str, name: &str, order: &str| {
        let fields = json!({ "name": name, "order": order, "inbox": true });
        let list =
            json!({ "type": "list", "schema": 4, "t": "0000000070000dev1", "fields": fields });
        record(id, id, list, 1)
    };
    let space = |id: &str, role: &str, members: u32| json!({ "id": id, "kind": "list", "role": role, "members": members });
    let inbox = |core: &Core| match core.screen(&ScreenKey::Browse) {
        Some(Screen::Browse(b)) => b.inbox.as_ref().map(|p| p.id.clone()),
        other => panic!("{other:?}"),
    };
    let own = || marked("own", "", "a5");

    let mut core = Core::new();
    let out = started(&mut core, start(NOON));
    core.update(ev(screens::Event::Show {
        key: ScreenKey::Browse,
    }));
    let [
        (spaces, StorageOp::GetMeta { ref key }),
        (all, StorageOp::All),
    ] = asked(&out)[..]
    else {
        panic!("{out:?}")
    };
    assert_eq!(key, "spaces");
    let named = json!([space("shared", "editor", 2), space("own", "owner", 1)]);
    core.resolve(
        spaces,
        Answer::Meta {
            value: Some(named.to_string()),
        },
    )
    .unwrap();
    let records = vec![marked("shared", "Trip", "a0"), own()];
    core.resolve(all, Answer::Records { records }).unwrap();
    assert_eq!(inbox(&core).as_deref(), Some("own"));

    // One the spaces don't name yet: they're read again, and it's not it meanwhile either.
    let out = core.update(ev(screens::Event::Changed {
        ids: vec!["later".into()],
    }));
    let [(id, StorageOp::GetMany { .. })] = asked(&out)[..] else {
        panic!("{out:?}")
    };
    let records = vec![Some(marked("later", "House", "Z0"))];
    let out = core.resolve(id, Answer::Many { records }).unwrap();
    assert_eq!(inbox(&core).as_deref(), Some("own"));
    assert!(
        (asked(&out).iter())
            .any(|(_, op)| matches!(op, StorageOp::GetMeta { key } if key == "spaces")),
        "{out:?}"
    );
}

#[test]
fn a_missing_task_is_missing() {
    let mut core = loaded();
    core.update(ev(screens::Event::Show {
        key: task_key("zz"),
    }));
    assert_eq!(core.screen(&task_key("zz")), Some(&Screen::Missing));
}

#[test]
fn changed_records_are_read_again_and_only_changed_screens_told() {
    let mut core = loaded();
    core.update(ev(screens::Event::Show {
        key: ScreenKey::today(),
    }));
    let out = core.update(ev(screens::Event::Changed {
        ids: vec!["a".into()],
    }));
    let [(id, StorageOp::GetMany { ref ids })] = asked(&out)[..] else {
        panic!("{out:?}")
    };
    assert_eq!(ids, &["a".to_owned()]);
    let out = core
        .resolve(
            id,
            Answer::Many {
                records: vec![Some(task("a", "Call Bo", 2))],
            },
        )
        .unwrap();
    assert!(told(&out).contains(&task_key("a")));
    assert_eq!(title(&core, "a").as_deref(), Some("Call Bo"));

    // The same record again: nothing changed, nothing told.
    let out = core.update(ev(screens::Event::Changed {
        ids: vec!["a".into()],
    }));
    let (id, _) = asked(&out)[0].clone();
    let out = core
        .resolve(
            id,
            Answer::Many {
                records: vec![Some(task("a", "Call Bo", 2))],
            },
        )
        .unwrap();
    assert!(told(&out).is_empty());
}

#[test]
fn an_older_read_never_replaces_a_newer_record_and_a_gone_one_goes() {
    let mut core = loaded();
    let first = asked(&core.update(ev(screens::Event::Changed {
        ids: vec!["a".into()],
    })))[0]
        .0;
    let second = asked(&core.update(ev(screens::Event::Changed {
        ids: vec!["a".into()],
    })))[0]
        .0;
    core.resolve(
        second,
        Answer::Many {
            records: vec![Some(task("a", "New", 3))],
        },
    )
    .unwrap();
    core.resolve(
        first,
        Answer::Many {
            records: vec![Some(task("a", "Old", 2))],
        },
    )
    .unwrap();
    assert_eq!(title(&core, "a").as_deref(), Some("New"));

    let id = asked(&core.update(ev(screens::Event::Changed {
        ids: vec!["a".into()],
    })))[0]
        .0;
    core.resolve(
        id,
        Answer::Many {
            records: vec![None],
        },
    )
    .unwrap();
    assert_eq!(core.screen(&task_key("a")), Some(&Screen::Missing));
}

#[test]
fn changes_during_the_load_are_read_after_it_and_an_earlier_start_is_dropped() {
    let mut core = Core::new();
    let first = asked_all(&started(&mut core, start(NOON)));
    let second = asked_all(&started(&mut core, start(NOON)));
    let out = core.update(ev(screens::Event::Changed {
        ids: vec!["a".into()],
    }));
    assert!(asked(&out).is_empty());
    core.update(ev(screens::Event::Show { key: task_key("a") }));
    // The first start's read is dropped.
    core.resolve(
        first,
        Answer::Records {
            records: vec![list(), task("a", "Stale", 1)],
        },
    )
    .unwrap();
    assert_eq!(core.screen(&task_key("a")), Some(&Screen::Loading));
    let out = core
        .resolve(
            second,
            Answer::Records {
                records: vec![list(), task("a", "Call", 1)],
            },
        )
        .unwrap();
    // (And the comment not sent, for the card shown.)
    let [
        (_, StorageOp::GetMany { ref ids }),
        (_, StorageOp::GetMeta { key: ref drafts }),
    ] = asked(&out)[..]
    else {
        panic!("{out:?}")
    };
    assert_eq!(ids, &["a".to_owned()]);
    assert_eq!(drafts, "commentDraft:a");
    assert_eq!(title(&core, "a").as_deref(), Some("Call"));
}

#[test]
fn a_failed_load_shows_the_error_and_a_wrong_answer_is_refused() {
    let mut core = Core::new();
    let id = asked_all(&started(&mut core, start(NOON)));
    core.resolve(
        id,
        Answer::Failed {
            message: "closed".into(),
        },
    )
    .unwrap();
    assert!(core.view().error.is_some());
    let id = asked_all(&started(&mut core, start(NOON)));
    assert!(core.resolve(id, Answer::Done).is_err());
}

/// The end of a sync, which failed here (no engine is open): the screens read again after it all
/// the same, as part of it may have come in.
fn sync(core: &mut Core) -> Vec<Request> {
    core.update(Event::Sync(SyncEvent::Sync { now: NOON }))
}

fn fail(core: &mut Core, id: u32) {
    let message = "closed".into();
    core.resolve(id, Answer::Failed { message }).unwrap();
}

#[test]
fn a_failed_load_is_tried_again_after_the_next_sync() {
    let mut core = Core::new();
    let id = asked_all(&started(&mut core, start(NOON)));
    core.update(ev(screens::Event::Show { key: task_key("a") }));
    fail(&mut core, id);
    assert!(core.view().error.is_some());
    let out = sync(&mut core);
    let [(_, StorageOp::GetMeta { .. }), (id, StorageOp::All)] = asked(&out)[..] else {
        panic!("{out:?}")
    };
    // One read at a time.
    assert!(asked(&sync(&mut core)).is_empty());
    let records = vec![list(), task("a", "Call", 1)];
    core.resolve(id, Answer::Records { records }).unwrap();
    assert_eq!(title(&core, "a").as_deref(), Some("Call"));
    assert!(core.view().error.is_none());
}

/// A first read that works says nothing about what else failed meanwhile.
#[test]
fn a_first_load_keeps_an_error_of_something_else() {
    let mut core = Core::new();
    let all = asked_all(&started(&mut core, start(NOON)));
    let list =
        serde_json::from_value(json!({ "feature": "list", "event": "open", "spaceId": "l1" }));
    let out = core.update(list.unwrap());
    fail(&mut core, asked(&out)[0].0);
    assert!(core.view().error.is_some());
    core.resolve(all, Answer::Records { records: vec![] })
        .unwrap();
    assert!(core.view().error.is_some());
}

/// A profile without an account never syncs: the next screen shown tries again. An error of
/// something else meanwhile stays.
#[test]
fn a_failed_load_is_tried_again_without_a_sync() {
    let show = || ev(screens::Event::Show { key: task_key("a") });
    let tick = || ev(screens::Event::Tick { now: NOON });
    let changed = || {
        ev(screens::Event::Changed {
            ids: vec!["a".into()],
        })
    };
    for event in [show(), tick(), changed()] {
        let mut core = Core::new();
        let id = asked_all(&started(&mut core, start(NOON)));
        fail(&mut core, id);
        let out = core.update(event);
        let [(_, StorageOp::GetMeta { .. }), (id, StorageOp::All)] = asked(&out)[..] else {
            panic!("{out:?}")
        };
        // Once: not again while it's on its way.
        assert!(asked(&core.update(show())).is_empty());
        let list =
            serde_json::from_value(json!({ "feature": "list", "event": "open", "spaceId": "l1" }));
        let out = core.update(list.unwrap());
        let message = "another".into();
        core.resolve(asked(&out)[0].0, Answer::Failed { message })
            .unwrap();
        let records = vec![self::list(), task("a", "Call", 1)];
        core.resolve(id, Answer::Records { records }).unwrap();
        assert_eq!(title(&core, "a").as_deref(), Some("Call"));
        assert!(core.view().error.is_some());
    }
}

/// A sync says what it brought in, not what it removed: every version is compared, and only what
/// moved is read.
#[test]
fn a_sync_reads_again_only_what_moved() {
    let mut core = loaded();
    let versions = |v: &[(&str, u64, u64)]| Answer::Versions {
        versions: v
            .iter()
            .map(|&(id, rev, seq)| (id.into(), rev, seq))
            .collect(),
    };
    let (l, a) = (list(), task("a", "Call", 1));
    let same = [("l1", l.rev, l.seq), ("a", a.rev, a.seq)];
    let ask = |core: &mut Core| {
        let out = sync(core);
        let [(_, StorageOp::GetMeta { .. }), (id, StorageOp::Versions)] = asked(&out)[..] else {
            panic!("{out:?}")
        };
        id
    };
    // Nothing moved: nothing is read or told.
    let id = ask(&mut core);
    let out = core.resolve(id, versions(&same)).unwrap();
    assert!(out.is_empty(), "{out:?}");

    // A server version merged into a clean record moves only `seq`.
    let id = ask(&mut core);
    let mut newer = task("a", "Call Bo", 1);
    newer.seq += 1;
    let moved = [same[0], ("a", newer.rev, newer.seq)];
    let out = core.resolve(id, versions(&moved)).unwrap();
    let [(id, StorageOp::GetMany { ref ids })] = asked(&out)[..] else {
        panic!("{out:?}")
    };
    assert_eq!(ids, &["a"]);
    let records = vec![Some(newer)];
    core.resolve(id, Answer::Many { records }).unwrap();
    assert_eq!(title(&core, "a").as_deref(), Some("Call Bo"));

    // Gone from the store without a word: the screens let it go.
    let id = ask(&mut core);
    let out = core.resolve(id, versions(&same[..1])).unwrap();
    let [(id, StorageOp::GetMany { ref ids })] = asked(&out)[..] else {
        panic!("{out:?}")
    };
    assert_eq!(ids, &["a"]);
    core.resolve(
        id,
        Answer::Many {
            records: vec![None],
        },
    )
    .unwrap();
    assert_eq!(core.screen(&task_key("a")), Some(&Screen::Missing));

    // A failure says so, and the next sync compares again.
    let id = ask(&mut core);
    let message = "closed".into();
    core.resolve(id, Answer::Failed { message }).unwrap();
    assert!(core.view().error.is_some());
    ask(&mut core);
}

/// The server was restored from a backup: the engine starts over at `seq` 0, `rev` moved. An edit
/// after it shows, though its `seq` is behind the one the screens had.
#[test]
fn an_edit_after_the_server_was_restored_shows() {
    let mut core = loaded();
    let changed = |core: &mut Core, title: &str, rev, seq| {
        let ids = vec!["a".to_owned()];
        let out = core.update(ev(screens::Event::Changed { ids }));
        let mut r = task("a", title, rev);
        r.seq = seq;
        let records = vec![Some(r)];
        core.resolve(asked(&out)[0].0, Answer::Many { records })
            .unwrap();
    };
    changed(&mut core, "Call Bo", 3, 50);
    changed(&mut core, "Call Cy", 5, 0);
    assert_eq!(title(&core, "a").as_deref(), Some("Call Cy"));
    // An older read still doesn't replace a newer one.
    changed(&mut core, "Call", 4, 0);
    assert_eq!(title(&core, "a").as_deref(), Some("Call Cy"));
}

/// A record the device has no key for yet isn't read again after every sync.
#[test]
fn a_record_that_cannot_be_read_is_not_read_after_each_sync() {
    let mut core = loaded();
    let (l, a) = (list(), task("a", "Call", 1));
    let out = sync(&mut core);
    let versions = vec![
        ("l1".into(), l.rev, l.seq),
        ("a".into(), a.rev, a.seq),
        ("sealed".into(), 0, 0),
    ];
    let out = core
        .resolve(asked(&out)[0].0, Answer::Versions { versions })
        .unwrap();
    assert!(out.is_empty(), "{out:?}");
}

/// A list left while the first read was on its way: the read may still have its tasks.
#[test]
fn a_sync_during_the_first_load_compares_everything_after_it() {
    let mut core = Core::new();
    let id = asked_all(&started(&mut core, start(NOON)));
    core.update(ev(screens::Event::Show { key: task_key("a") }));
    assert!(asked(&sync(&mut core)).is_empty());
    let records = vec![list(), task("a", "Call", 1)];
    let out = core.resolve(id, Answer::Records { records }).unwrap();
    // (And the comment not sent, for the card shown.)
    let [
        (_, StorageOp::GetMeta { .. }),
        (id, StorageOp::Versions),
        (_, StorageOp::GetMeta { key: ref drafts }),
    ] = asked(&out)[..]
    else {
        panic!("{out:?}")
    };
    assert_eq!(drafts, "commentDraft:a");
    let versions = vec![];
    let out = core.resolve(id, Answer::Versions { versions }).unwrap();
    let [(id, StorageOp::GetMany { ref ids })] = asked(&out)[..] else {
        panic!("{out:?}")
    };
    assert_eq!(ids, &["a", "l1"]);
    let records = vec![None, None];
    let out = core.resolve(id, Answer::Many { records }).unwrap();
    assert_eq!(core.screen(&task_key("a")), Some(&Screen::Missing));
    assert!(asked(&out).is_empty());
}

#[test]
fn the_day_turning_over_works_today_out_again() {
    let mut core = loaded();
    core.update(ev(screens::Event::Show {
        key: ScreenKey::today(),
    }));
    let Some(Screen::Today(today)) = core.screen(&ScreenKey::today()) else {
        panic!()
    };
    assert_eq!(today.today, "2026-12-15");
    let next = today.next_day_at.unwrap();
    assert_eq!(next, NOON + 12 * HOUR);
    // An hour later: the same day, nothing told.
    let out = core.update(ev(screens::Event::Tick { now: NOON + HOUR }));
    assert!(told(&out).is_empty());
    let out = core.update(ev(screens::Event::Tick { now: next }));
    assert!(told(&out).contains(&ScreenKey::today()));
    let Some(Screen::Today(today)) = core.screen(&ScreenKey::today()) else {
        panic!()
    };
    assert_eq!(today.today, "2026-12-16");
}

// @feature:habits.in-list
#[test]
fn the_day_turning_over_works_an_open_list_out_again() {
    let mut core = loaded();
    let key = ScreenKey::List {
        id: "l1".into(),
        look: Default::default(),
    };
    core.update(ev(screens::Event::Show { key: key.clone() }));
    let Some(Screen::List(l)) = core.screen(&key) else {
        panic!()
    };
    assert_eq!(l.today, "2026-12-15");
    let next = l.next_day_at.unwrap();
    assert_eq!(next, NOON + 12 * HOUR);
    let out = core.update(ev(screens::Event::Tick { now: next }));
    assert!(told(&out).contains(&key));
    let Some(Screen::List(l)) = core.screen(&key) else {
        panic!()
    };
    assert_eq!(l.today, "2026-12-16");
    assert_eq!(l.next_day_at, Some(next + 24 * HOUR));
}

#[test]
fn hidden_screens_are_dropped() {
    let mut core = loaded();
    core.update(ev(screens::Event::Hide { key: task_key("a") }));
    assert_eq!(core.screen(&task_key("a")), None);
}

#[test]
fn the_json_shapes_shells_switch_on() {
    let e: Event = serde_json::from_value(json!({
        "feature": "screens", "event": "show", "key": { "screen": "list", "id": "l1" }
    }))
    .unwrap();
    assert_eq!(
        e,
        ev(screens::Event::Show {
            key: ScreenKey::List {
                id: "l1".into(),
                look: Default::default()
            }
        })
    );
    let effect = Effect::Screens {
        changed: vec![ScreenKey::today()],
    };
    assert_eq!(
        serde_json::to_value(&effect).unwrap(),
        json!({ "effect": "screens", "changed": [{ "screen": "today" }] })
    );
    assert_eq!(
        serde_json::to_value(Screen::Loading).unwrap(),
        json!({ "screen": "loading" })
    );
}

#[test]
fn a_read_of_an_older_server_version_with_the_same_rev_loses() {
    let mut core = loaded();
    let first = asked(&core.update(ev(screens::Event::Changed {
        ids: vec!["a".into()],
    })))[0]
        .0;
    let second = asked(&core.update(ev(screens::Event::Changed {
        ids: vec!["a".into()],
    })))[0]
        .0;
    // A server version merged into the clean record: `seq` moved, `rev` didn't.
    let mut merged = task("a", "Merged", 1);
    merged.seq = 5;
    core.resolve(
        second,
        Answer::Many {
            records: vec![Some(merged)],
        },
    )
    .unwrap();
    core.resolve(
        first,
        Answer::Many {
            records: vec![Some(task("a", "Before", 1))],
        },
    )
    .unwrap();
    assert_eq!(title(&core, "a").as_deref(), Some("Merged"));
}

#[test]
fn a_completion_written_by_the_core_is_read_again() {
    let mut core = loaded();
    let out = core.update(Event::Complete(
        ensydo_core::features::complete::Event::Complete {
            id: "a".into(),
            now: "2026-12-15T11:00:00.000Z".into(),
            stamp: "0000000080000dev1".into(),
        },
    ));
    let (read, _) = asked(&out)[0].clone();
    let out = core
        .resolve(
            read,
            Answer::Many {
                records: vec![Some(task("a", "Call", 1))],
            },
        )
        .unwrap();
    let [(write, StorageOp::PutIfUnchanged { ref rows })] = asked(&out)[..] else {
        panic!("{out:?}")
    };
    let written = rows[0].record.clone();
    let out = core
        .resolve(write, Answer::Put { conflicts: vec![] })
        .unwrap();
    let [(reread, StorageOp::GetMany { ref ids })] = asked(&out)[..] else {
        panic!("{out:?}")
    };
    assert_eq!(ids, &["a".to_owned()]);
    let out = core
        .resolve(
            reread,
            Answer::Many {
                records: vec![Some(written)],
            },
        )
        .unwrap();
    assert_eq!(told(&out), vec![task_key("a")]);
    let Some(Screen::Task(card)) = core.screen(&task_key("a")) else {
        panic!()
    };
    assert!(card.row.done);
}

#[test]
fn showing_a_shown_screen_again_tells_nothing() {
    let mut core = loaded();
    let out = core.update(ev(screens::Event::Show { key: task_key("a") }));
    assert!(told(&out).is_empty());
}

fn task_on(id: &str, title: &str, date: &str, rev: u64) -> LocalRecord {
    record(
        id,
        "l1",
        json!({ "type": "item", "schema": 4, "t": "0000000070000dev1",
                "fields": { "title": title, "order": "a0",
                            "start": { "date": date, "time": null } } }),
        rev,
    )
}

/// The ids Today shows, in its order.
fn in_today(core: &Core) -> Vec<String> {
    let Some(Screen::Today(t)) = core.screen(&ScreenKey::today()) else {
        panic!("no Today")
    };
    let groups = t.groups.iter().flat_map(|g| &g.rows);
    t.pinned
        .iter()
        .chain(&t.overdue)
        .chain(groups)
        .chain(&t.evening)
        .map(|r| r.id.clone())
        .collect()
}

/// Reads `record` changed, as another writer of the store left it.
fn change(core: &mut Core, record: LocalRecord) -> Vec<Request> {
    let out = core.update(ev(screens::Event::Changed {
        ids: vec![record.id.clone()],
    }));
    let [(id, _)] = asked(&out)[..] else {
        panic!("{out:?}")
    };
    core.resolve(
        id,
        Answer::Many {
            records: vec![Some(record)],
        },
    )
    .unwrap()
}

/// The task open in the card stays in Today when it no longer belongs, up to date, until the
/// card closes (dZMelzwY, the web's `#held`); a completed one leaves at once.
#[test]
fn the_task_in_the_card_stays_in_today_until_the_card_closes() {
    let mut core = loaded();
    core.update(ev(screens::Event::Show {
        key: ScreenKey::today(),
    }));
    assert_eq!(in_today(&core), ["a"]);
    core.update(ev(screens::Event::CardTask {
        id: Some("a".into()),
    }));
    // Moved to tomorrow while the card is open: still there, with its new title.
    change(&mut core, task_on("a", "Call Bo", "2026-12-16", 2));
    assert_eq!(in_today(&core), ["a"]);
    let Some(Screen::Today(t)) = core.screen(&ScreenKey::today()) else {
        panic!("no Today")
    };
    let row = t
        .groups
        .iter()
        .flat_map(|g| &g.rows)
        .chain(&t.overdue)
        .next();
    assert_eq!(row.map(|r| r.title.as_str()), Some("Call Bo"));
    // The card closes: it leaves.
    let out = core.update(ev(screens::Event::CardTask { id: None }));
    assert!(told(&out).contains(&ScreenKey::today()));
    assert!(in_today(&core).is_empty());

    // Completed while the card is open: not held.
    change(&mut core, task_on("a", "Call Bo", "2026-12-15", 3));
    assert_eq!(in_today(&core), ["a"]);
    core.update(ev(screens::Event::CardTask {
        id: Some("a".into()),
    }));
    let done = record(
        "a",
        "l1",
        json!({ "type": "item", "schema": 4, "t": "0000000070000dev1",
                "fields": { "title": "Call Bo", "order": "a0", "completedAt": NOON,
                            "start": { "date": "2026-12-16", "time": null } } }),
        4,
    );
    change(&mut core, done);
    assert!(in_today(&core).is_empty());
}

/// A note made a task while its card is open (7JqWeKJ3): Notes keeps it where it was, up to date,
/// until the card closes.
#[test]
fn a_note_made_a_task_in_its_card_stays_in_notes_until_the_card_closes() {
    let note = |id: &str, kind: &str, body: &str, rev: u64| {
        record(
            id,
            "l1",
            json!({ "type": "item", "schema": 4, "t": "0000000070000dev1",
                    "fields": { "title": id, "order": "a0", "kind": kind, "body": body } }),
            rev,
        )
    };
    let key = ScreenKey::Notes {
        look: ListLook::default(),
    };
    let shown = |core: &Core| -> Vec<(String, Vec<String>)> {
        let Some(Screen::Notes(n)) = core.screen(&key) else {
            panic!("no Notes")
        };
        n.groups
            .iter()
            .flat_map(|g| &g.rows)
            .map(|r| (r.row.id.clone(), r.preview.clone()))
            .collect()
    };
    let mut core = loaded();
    for id in ["n1", "n2", "n3"] {
        change(&mut core, note(id, "note", "Old", 2));
    }
    core.update(ev(screens::Event::Show { key: key.clone() }));
    let before = shown(&core);
    assert_eq!(before.len(), 3);
    let (id, _) = before[1].clone();
    core.update(ev(screens::Event::CardTask {
        id: Some(id.clone()),
    }));
    change(&mut core, note(&id, "task", "New", 3));
    let held = shown(&core);
    assert_eq!(held.len(), 3);
    assert_eq!(held[1], (id.clone(), vec!["New".to_owned()]));
    // Changed again, a task by now: no change of Notes' own, still up to date there.
    change(&mut core, note(&id, "task", "Newer", 4));
    assert_eq!(shown(&core)[1], (id, vec!["Newer".to_owned()]));
    core.update(ev(screens::Event::CardTask { id: None }));
    assert_eq!(shown(&core).len(), 2);
}

/// The ids Upcoming shows as `key`, in its order, and the title of `id` there.
fn in_upcoming_as(core: &Core, key: &ScreenKey, id: &str) -> (Vec<String>, Option<String>) {
    let Some(Screen::Upcoming(u)) = core.screen(key) else {
        panic!("no Upcoming")
    };
    let rows: Vec<_> = u
        .pinned
        .iter()
        .chain(u.groups.iter().flat_map(|g| &g.rows))
        .chain(u.parts.iter().flat_map(|g| &g.rows))
        .collect();
    let title = rows.iter().find(|r| r.id == id).map(|r| r.title.clone());
    (rows.iter().map(|r| r.id.clone()).collect(), title)
}

/// A held task changed again once it no longer belongs (dZMelzwY): Upcoming, which works out
/// only the changes that concern it, still shows it up to date, and lets it go when it's done;
/// grouped by date or, by View options, otherwise (4jaNp1Lu).
#[test]
fn a_held_task_changed_again_stays_up_to_date_in_upcoming_and_leaves_when_done() {
    let by_priority = ScreenKey::Upcoming {
        look: serde_json::from_value(
            json!({ "view": { "group": "priority", "sort": "title", "dir": "asc" } }),
        )
        .unwrap(),
    };
    for key in [ScreenKey::upcoming(), by_priority] {
        held_in_upcoming(&key);
    }
}

fn held_in_upcoming(key: &ScreenKey) {
    let in_upcoming = |core: &Core, id: &str| in_upcoming_as(core, key, id);
    let mut core = loaded();
    change(&mut core, task_on("a", "Call", "2026-12-17", 2));
    core.update(ev(screens::Event::Show { key: key.clone() }));
    assert_eq!(in_upcoming(&core, "a").0, ["a"]);
    core.update(ev(screens::Event::CardTask {
        id: Some("a".into()),
    }));
    let undated = |title: &str, done: Option<i64>, rev| {
        record(
            "a",
            "l1",
            json!({ "type": "item", "schema": 4, "t": "0000000070000dev1",
                    "fields": { "title": title, "order": "a0", "completedAt": done } }),
            rev,
        )
    };
    // Its date taken off: held. Renamed after that: still there, with the new title.
    change(&mut core, undated("Call", None, 3));
    assert_eq!(in_upcoming(&core, "a").0, ["a"]);
    change(&mut core, undated("Call Bo", None, 4));
    assert_eq!(in_upcoming(&core, "a").1.as_deref(), Some("Call Bo"));
    // Done: it leaves while the card is still open.
    change(&mut core, undated("Call Bo", Some(NOON), 5));
    assert!(in_upcoming(&core, "a").0.is_empty());
}

/// Today keeps each list's picks until its tasks change (iwSTm6K1): a task moved off today
/// leaves, the next day's come with the day, and every record read again (as after a sync)
/// applies what moved and drops what's gone.
#[test]
fn today_follows_changes_days_and_reloads() {
    let mut core = loaded();
    core.update(ev(screens::Event::Show {
        key: ScreenKey::today(),
    }));
    assert_eq!(in_today(&core), ["a"]);

    let change = |core: &mut Core, record: LocalRecord| {
        let out = core.update(ev(screens::Event::Changed {
            ids: vec![record.id.clone()],
        }));
        let [(id, _)] = asked(&out)[..] else {
            panic!("{out:?}")
        };
        core.resolve(
            id,
            Answer::Many {
                records: vec![Some(record)],
            },
        )
        .unwrap();
    };
    // (A change Today is worked out again for: its picks are kept from here.)
    change(&mut core, task_on("a", "Call Bo", "2026-12-15", 2));
    assert_eq!(in_today(&core), ["a"]);
    change(&mut core, task_on("a", "Call", "2026-12-16", 3));
    assert!(in_today(&core).is_empty());
    // The next day (the day after NOON, in Berlin), while Today isn't shown: shown again, it
    // picks for the day it is.
    core.update(ev(screens::Event::Hide {
        key: ScreenKey::today(),
    }));
    core.update(ev(screens::Event::Tick {
        now: NOON + 24 * HOUR,
    }));
    core.update(ev(screens::Event::Show {
        key: ScreenKey::today(),
    }));
    assert_eq!(in_today(&core), ["a"]);

    let reload = |core: &mut Core, records: Vec<LocalRecord>| {
        let out = started(core, start(NOON));
        let [(_, StorageOp::GetMeta { .. }), (id, StorageOp::All)] = asked(&out)[..] else {
            panic!("{out:?}")
        };
        core.resolve(id, Answer::Records { records }).unwrap();
    };
    reload(
        &mut core,
        vec![
            list(),
            task_on("a", "Call", "2026-12-15", 4),
            task_on("b", "Mail", "2026-12-15", 1),
        ],
    );
    let mut ids = in_today(&core);
    ids.sort();
    assert_eq!(ids, ["a", "b"]);
    reload(
        &mut core,
        vec![list(), task_on("a", "Call", "2026-12-15", 4)],
    );
    assert_eq!(in_today(&core), ["a"]);
    assert_eq!(title(&core, "a").as_deref(), Some("Call"));
}

/// What `Keep` writes for a core loaded with `a` (its card shown, Today not).
fn kept() -> String {
    let mut core = loaded();
    let out = core.update(ev(screens::Event::Keep));
    let [(id, StorageOp::SetMeta { ref key, ref value })] = asked(&out)[..] else {
        panic!("{out:?}")
    };
    assert_eq!(key, "keptScreens");
    let value = value.clone();
    core.resolve(id, Answer::Done).unwrap();
    value
}

/// A start of a new core at `now` whose kept screens' read is answered with `value`, Today and
/// `a`'s card shown before the answer: the requests that followed it.
fn started_with(core: &mut Core, now: i64, value: Option<String>) -> Vec<Request> {
    let out = core.update(start(now));
    let [(id, StorageOp::GetMeta { ref key })] = asked(&out)[..] else {
        panic!("{out:?}")
    };
    assert_eq!(key, "keptScreens");
    core.update(ev(screens::Event::Show { key: task_key("a") }));
    core.resolve(id, Answer::Meta { value }).unwrap()
}

#[test]
fn a_start_shows_the_kept_screens_until_every_record_is_read() {
    let value = kept();
    let mut core = Core::new();
    let out = started_with(&mut core, NOON, Some(value));
    // The card shown before the answer, and Today shown after it, show what was kept at once.
    assert_eq!(told(&out), vec![task_key("a")]);
    assert_eq!(title(&core, "a").as_deref(), Some("Call"));
    // The calendar files first (read ahead for Today's events) and whose the lists are, then
    // every record.
    let [
        (_, StorageOp::Calendars),
        (_, StorageOp::GetMeta { .. }),
        (id, StorageOp::All),
    ] = asked(&out)[..]
    else {
        panic!("{out:?}")
    };
    let out = core.update(ev(screens::Event::Show {
        key: ScreenKey::today(),
    }));
    assert_eq!(told(&out), vec![ScreenKey::today()]);
    assert!(matches!(
        core.screen(&ScreenKey::today()),
        Some(Screen::Today(_))
    ));
    let today = core.screen(&ScreenKey::today()).cloned();
    // Read as kept: nothing is told again. Changed since: what it changed is.
    let out = core
        .resolve(
            id,
            Answer::Records {
                records: vec![list(), task("a", "Call", 1)],
            },
        )
        .unwrap();
    assert!(told(&out).is_empty(), "{out:?}");
    assert_eq!(core.screen(&ScreenKey::today()).cloned(), today);

    let mut core = Core::new();
    let out = started_with(&mut core, NOON, Some(kept()));
    // The calendar files first (read ahead for Today's events) and whose the lists are, then
    // every record.
    let [
        (_, StorageOp::Calendars),
        (_, StorageOp::GetMeta { .. }),
        (id, StorageOp::All),
    ] = asked(&out)[..]
    else {
        panic!("{out:?}")
    };
    let out = core
        .resolve(
            id,
            Answer::Records {
                records: vec![list(), task("a", "Call Bo", 2)],
            },
        )
        .unwrap();
    assert_eq!(told(&out), vec![task_key("a")]);
    assert_eq!(title(&core, "a").as_deref(), Some("Call Bo"));
}

#[test]
fn kept_screens_of_another_day_or_none_are_not_shown() {
    for (now, value) in [
        (NOON + 24 * HOUR, Some(kept())),
        (NOON, None),
        (NOON, Some("not what was kept".to_owned())),
    ] {
        let mut core = Core::new();
        let out = started_with(&mut core, now, value);
        assert!(told(&out).is_empty(), "{out:?}");
        assert_eq!(core.screen(&task_key("a")), Some(&Screen::Loading));
        let [(_, StorageOp::GetMeta { .. }), (_, StorageOp::All)] = asked(&out)[..] else {
            panic!("{out:?}")
        };
    }
    // A failed read goes on to read every record.
    let mut core = Core::new();
    let id = asked(&core.update(start(NOON)))[0].0;
    let out = core
        .resolve(
            id,
            Answer::Failed {
                message: "closed".into(),
            },
        )
        .unwrap();
    let [(_, StorageOp::GetMeta { .. }), (_, StorageOp::All)] = asked(&out)[..] else {
        panic!("{out:?}")
    };
    assert!(core.view().error.is_none());
}

#[test]
fn kept_screens_go_when_the_records_cannot_be_read() {
    let mut core = Core::new();
    let out = started_with(&mut core, NOON, Some(kept()));
    assert_eq!(title(&core, "a").as_deref(), Some("Call"));
    let [_, _, (id, StorageOp::All)] = asked(&out)[..] else {
        panic!("{out:?}")
    };
    let out = core
        .resolve(
            id,
            Answer::Failed {
                message: "closed".into(),
            },
        )
        .unwrap();
    assert_eq!(told(&out), vec![task_key("a")]);
    assert_eq!(core.screen(&task_key("a")), Some(&Screen::Loading));
    assert!(core.view().error.is_some());
}

#[test]
fn nothing_is_kept_before_every_record_is_read() {
    let mut core = Core::new();
    assert!(asked(&core.update(ev(screens::Event::Keep))).is_empty());
    core.update(start(NOON));
    core.update(ev(screens::Event::Show { key: task_key("a") }));
    assert!(asked(&core.update(ev(screens::Event::Keep))).is_empty());
}

/// A task in `l1` starting today at 15:00 in Berlin, reminding at its time; `snoozed`: snoozed
/// until 16:00.
fn reminding(id: &str, rev: u64, snoozed: bool) -> LocalRecord {
    let mut fields = json!({ "title": "Call", "order": "a1", "reminders": [0],
        "start": { "date": "2026-12-15", "time": "15:00" } });
    if snoozed {
        fields
            .as_object_mut()
            .unwrap()
            .insert("snoozedUntil".into(), json!("2026-12-15T15:00:00.000Z"));
    }
    record(
        id,
        "l1",
        json!({ "type": "item", "schema": 4, "t": "0000000070000dev1", "fields": fields }),
        rev,
    )
}

fn alarms(core: &Core) -> Vec<(String, f64, String)> {
    let Some(Screen::Alarms(a)) = core.screen(&ScreenKey::Alarms) else {
        panic!()
    };
    a.reminders
        .iter()
        .map(|r| (r.id.clone(), r.at, r.source.clone()))
        .collect()
}

/// The app was closed while a reminder synced and rang: its start tells no alarms before the
/// records are read, as the last run's don't have that reminder (the phone would take it off
/// the screen), nor the last run's tasks for the widgets, also when an older build kept them
/// (YQCq19dX).
#[test]
fn a_start_never_tells_the_last_runs_alarms() {
    let mut core = loaded();
    let widget = ScreenKey::GlanceList {
        place: screens::glance_list::GlancePlace::Upcoming,
    };
    let phones = [ScreenKey::Alarms, ScreenKey::Glance, widget];
    for key in phones.clone() {
        core.update(ev(screens::Event::Show { key }));
    }
    assert_eq!(alarms(&core), []);
    let last = phones
        .clone()
        .map(|key| json!([key, core.screen(&key).expect("a model")]));
    let out = core.update(ev(screens::Event::Keep));
    let value = asked(&out)
        .into_iter()
        .find_map(|(_, op)| match op {
            StorageOp::SetMeta { value, .. } => Some(value),
            _ => None,
        })
        .expect("the screens are kept");
    let mut older: serde_json::Value = serde_json::from_str(&value).unwrap();
    let screens = older["screens"].as_array_mut().unwrap();
    for screen in last {
        assert!(!screens.contains(&screen), "kept: {screen}");
        screens.push(screen);
    }

    for value in [value, older.to_string()] {
        let mut core = Core::new();
        let out = core.update(start(NOON + 2 * HOUR));
        let [(id, StorageOp::GetMeta { .. })] = asked(&out)[..] else {
            panic!("{out:?}")
        };
        for key in phones.iter().cloned().chain([task_key("a")]) {
            core.update(ev(screens::Event::Show { key }));
        }
        let out = core
            .resolve(id, Answer::Meta { value: Some(value) })
            .unwrap();
        // (The kept screens were taken: the card's shows.)
        assert_eq!(told(&out), vec![task_key("a")]);
        for key in &phones {
            assert_eq!(core.screen(key), Some(&Screen::Loading));
        }
        let out = core
            .resolve(
                asked_all(&out),
                Answer::Records {
                    records: vec![list(), task("a", "Call", 1), reminding("b", 2, false)],
                },
            )
            .unwrap();
        for key in &phones {
            assert!(told(&out).contains(key), "{out:?}");
        }
        assert_eq!(alarms(&core)[0].0, "b");
    }
}

/// Reads changed record `id` as `now`.
fn changed(core: &mut Core, id: &str, now: LocalRecord) -> Vec<Request> {
    let out = core.update(ev(screens::Event::Changed {
        ids: vec![id.into()],
    }));
    let [(ask, _)] = asked(&out)[..] else {
        panic!("{out:?}")
    };
    core.resolve(
        ask,
        Answer::Many {
            records: vec![Some(now)],
        },
    )
    .unwrap()
}

#[test]
fn a_screen_that_tells_lists_apart_by_role_reads_the_spaces() {
    let keys = [
        ScreenKey::Alarms,
        ScreenKey::CalendarLayers,
        ScreenKey::Area {
            id: "l1".into(),
            look: ListLook::default(),
        },
        ScreenKey::AreaBoard {
            id: "l1".into(),
            look: ListLook::default(),
        },
        ScreenKey::Bar {
            slots: vec![],
            opens: vec![],
            recent: vec![],
            current: None,
            favourites: Vec::new(),
        },
    ];
    for key in keys {
        let mut core = loaded();
        let out = core.update(ev(screens::Event::Show { key: key.clone() }));
        assert!(
            asked(&out)
                .iter()
                .any(|(_, op)| matches!(op, StorageOp::GetMeta { key } if key == "spaces")),
            "{key:?}: {out:?}"
        );
    }
}

/// Search is a new screen per letter typed: it reads the spaces once, not on every letter.
#[test]
fn search_reads_the_spaces_once_not_per_letter() {
    let search = |query: &str| ScreenKey::Search {
        query: query.into(),
        opened: Vec::new(),
        related: Vec::new(),
    };
    let spaces_asked = |out: &_| {
        asked(out)
            .into_iter()
            .find(|(_, op)| matches!(op, StorageOp::GetMeta { key } if key == "spaces"))
            .map(|(id, _)| id)
    };
    let mut core = loaded();
    let out = core.update(ev(screens::Event::Show { key: search("p") }));
    let id = spaces_asked(&out).expect("the first letter reads the spaces");
    core.resolve(
        id,
        Answer::Meta {
            value: Some(
                json!([{ "id": "l1", "kind": "list", "role": "editor", "members": 2 }]).to_string(),
            ),
        },
    )
    .unwrap();
    for query in ["pl", "plu", "plum"] {
        let out = core.update(ev(screens::Event::Show { key: search(query) }));
        assert_eq!(spaces_asked(&out), None, "{query}");
    }
}

/// A card's files are read for search by a member who may change the task: its own files and the
/// user's own comments', once the spaces say so; a viewer's device leaves them.
#[test]
fn a_card_names_the_files_to_read_for_search_by_role() {
    use ensydo_core::screens::attachment::Unread;
    let file = |name: &str| {
        json!({ "a": { "t": "0000000070000dev1", "fields": {
        "name": name, "type": "", "size": 9, "key": "k", "addedAt": "2026-12-15T10:00:00.000Z" } } })
    };
    let comment = |id: &str, author: &str| {
        record(
            id,
            "l1",
            json!({ "type": "comment", "schema": 4, "t": "0000000070000dev1", "fields": {
                "item": "a", "author": author, "body": "", "createdAt": "2026-12-15T10:00:00.000Z",
                "attachments": file("b.png") } }),
            1,
        )
    };
    for (role, own) in [("editor", Some(Unread::Text)), ("viewer", None)] {
        let mut core = loaded();
        let mut t = task("a", "Call Bo", 2);
        t.payload.as_mut().unwrap()["fields"]["attachments"] = file("a.txt");
        changed(&mut core, "a", t);
        changed(&mut core, "c1", comment("c1", "u1"));
        changed(&mut core, "c2", comment("c2", "bo"));
        // The bar, always shown in the app, reads the spaces.
        let out = core.update(ev(screens::Event::Show {
            key: ScreenKey::Browse,
        }));
        let unread = |core: &Core| {
            let Some(Screen::Task(card)) = core.screen(&task_key("a")) else {
                panic!()
            };
            let of = |id: &str| card.comments.iter().find(|c| c.id == id).unwrap().files[0].unread;
            (card.attachments[0].unread, of("c1"), of("c2"))
        };
        assert_eq!(
            unread(&core),
            (None, None, None),
            "not before the spaces are read"
        );
        let id = asked(&out)
            .iter()
            .find(|(_, op)| matches!(op, StorageOp::GetMeta { key } if key == "spaces"))
            .unwrap()
            .0;
        let spaces = json!([{ "id": "l1", "kind": "list", "role": role, "members": 2 }]);
        let out = core
            .resolve(
                id,
                Answer::Meta {
                    value: Some(spaces.to_string()),
                },
            )
            .unwrap();
        assert_eq!(
            unread(&core),
            (own, own.map(|_| Unread::Ocr), None),
            "{role}"
        );
        let Some(Screen::Task(card)) = core.screen(&task_key("a")) else {
            panic!()
        };
        assert_eq!(card.view_only, role == "viewer", "{role}");
        assert!(told(&out).contains(&task_key("a")), "{role}");
    }
}

/// The comments show where there's someone to write to, or something written (7LkRk0aN).
// @feature:comments.add
#[test]
fn a_cards_comments_show_with_others_in_its_list_or_once_it_has_some() {
    let comment = record(
        "c1",
        "l1",
        json!({ "type": "comment", "schema": 4, "t": "0000000070000dev1", "fields": {
            "item": "a", "author": "u1", "body": "Hi", "createdAt": "2026-12-15T10:00:00.000Z" } }),
        1,
    );
    for (role, members, kind, offered) in [
        ("owner", 1, "task", false),
        ("owner", 2, "task", true),
        ("editor", 2, "task", true),
        ("viewer", 2, "task", false),
        ("owner", 2, "note", false),
    ] {
        let mut core = loaded();
        let mut t = task("a", "Call Bo", 2);
        t.payload.as_mut().unwrap()["fields"]["kind"] = json!(kind);
        changed(&mut core, "a", t);
        let shown = |core: &Core| match core.screen(&task_key("a")) {
            Some(Screen::Task(card)) => card.comments_shown,
            other => panic!("{other:?}"),
        };
        assert!(!shown(&core), "not before the spaces are read");
        let out = core.update(ev(screens::Event::Show {
            key: ScreenKey::Browse,
        }));
        let id = asked(&out)
            .iter()
            .find(|(_, op)| matches!(op, StorageOp::GetMeta { key } if key == "spaces"))
            .unwrap()
            .0;
        let spaces = json!([{ "id": "l1", "kind": "list", "role": role, "members": members }]);
        let value = Some(spaces.to_string());
        core.resolve(id, Answer::Meta { value }).unwrap();
        assert_eq!(shown(&core), offered, "{role} of {members}, {kind}");
        changed(&mut core, "c1", comment.clone());
        assert!(shown(&core), "{role} of {members}, {kind}: a comment shows");
    }
}

/// The nudge leaves out a list the user only watches, though no other screen read the spaces.
#[test]
fn no_nudge_for_a_watched_list() {
    let mut core = loaded();
    let out = core.update(ev(screens::Event::Show {
        key: ScreenKey::Alarms,
    }));
    let nudges = |core: &Core| match core.screen(&ScreenKey::Alarms) {
        Some(Screen::Alarms(a)) => a.nudges.len(),
        other => panic!("{other:?}"),
    };
    // The task `a` was due on the 15th: overdue the mornings after.
    assert!(nudges(&core) > 0);
    let id = asked(&out)
        .iter()
        .find(|(_, op)| matches!(op, StorageOp::GetMeta { key } if key == "spaces"))
        .unwrap()
        .0;
    let spaces = json!([{ "id": "l1", "kind": "list", "role": "viewer", "members": 2 }]);
    core.resolve(
        id,
        Answer::Meta {
            value: Some(spaces.to_string()),
        },
    )
    .unwrap();
    assert_eq!(nudges(&core), 0);
}

#[test]
fn the_alarms_follow_writes_and_the_clock() {
    let mut core = loaded();
    core.update(ev(screens::Event::Show {
        key: ScreenKey::Alarms,
    }));
    assert!(alarms(&core).is_empty());
    // A task with a reminder: told, at its wall-clock time in the zone.
    let out = changed(&mut core, "r", reminding("r", 1, false));
    assert!(told(&out).contains(&ScreenKey::Alarms));
    #[expect(clippy::cast_precision_loss, reason = "ms")]
    let three = (NOON + 3 * HOUR) as f64;
    assert_eq!(alarms(&core), [("r".into(), three, "start".into())]);
    let Some(Screen::Alarms(a)) = core.screen(&ScreenKey::Alarms) else {
        panic!()
    };
    assert_eq!(a.next_change_at, Some(three));
    assert_eq!(a.reminders[0].local.as_deref(), Some("2026-12-15T15:00"));
    // A write to a dated task can make it overdue: the nudge is worked out again.
    let out = changed(&mut core, "a", task("a", "Call Bo", 2));
    assert!(told(&out).contains(&ScreenKey::Alarms));
    // One to a task without reminders or dates leaves the alarms alone.
    let undated = record(
        "u",
        "l1",
        json!({ "type": "item", "schema": 4, "t": "0000000070000dev1",
                "fields": { "title": "Someday", "order": "a1" } }),
        1,
    );
    let out = changed(&mut core, "u", undated);
    assert!(!told(&out).contains(&ScreenKey::Alarms));
    // Snoozed: the reminder waits until the snooze, which isn't floating.
    let out = changed(&mut core, "r", reminding("r", 2, true));
    assert!(told(&out).contains(&ScreenKey::Alarms));
    #[expect(clippy::cast_precision_loss, reason = "ms")]
    let four = (NOON + 4 * HOUR) as f64;
    assert_eq!(
        alarms(&core),
        [
            ("r".into(), three, "start".into()),
            ("r".into(), four, "snooze".into())
        ]
    );
    let Some(Screen::Alarms(a)) = core.screen(&ScreenKey::Alarms) else {
        panic!()
    };
    assert_eq!(a.reminders[1].local, None);
    // The next alarm's time: worked out from then (the one at 15:00 was put off by the snooze).
    let out = core.update(ev(screens::Event::Tick {
        now: NOON + 3 * HOUR,
    }));
    assert!(told(&out).contains(&ScreenKey::Alarms));
    assert_eq!(alarms(&core), [("r".into(), four, "snooze".into())]);
}

// Tapped, swiped away, Done or Snooze on another device: the phone neither shows it any more nor
// again, and is told until when each was seen, for what it still has on screen.
// @feature:reminders.notifications
#[test]
fn a_reminder_seen_on_another_device_leaves_the_alarms() {
    let mut core = loaded();
    core.update(ev(screens::Event::Show {
        key: ScreenKey::Alarms,
    }));
    changed(&mut core, "r", reminding("r", 1, false));
    let fired = NOON + 3 * HOUR;
    core.update(ev(screens::Event::Tick { now: fired + HOUR }));
    #[expect(clippy::cast_precision_loss, reason = "ms")]
    let three = fired as f64;
    assert_eq!(alarms(&core), [("r".into(), three, "start".into())]);
    let seen = |at: i64, rev| {
        record(
            "s",
            "personal",
            json!({ "type": "reminderSeen", "schema": 4, "t": "0000000070000dev2",
                    "fields": { "item": "r", "at": at } }),
            rev,
        )
    };
    let told_seen = |core: &Core| {
        let Some(Screen::Alarms(a)) = core.screen(&ScreenKey::Alarms) else {
            panic!()
        };
        a.seen
            .iter()
            .map(|s| (s.id.clone(), s.at))
            .collect::<Vec<_>>()
    };
    // An earlier one was seen: this one still waits.
    changed(&mut core, "s", seen(fired - HOUR, 1));
    assert_eq!(alarms(&core).len(), 1);
    let out = changed(&mut core, "s", seen(fired, 2));
    assert!(told(&out).contains(&ScreenKey::Alarms));
    assert!(alarms(&core).is_empty());
    assert_eq!(told_seen(&core), [("r".to_owned(), three)]);
    // Still told weeks later: a tablet that was offline meanwhile has it on screen.
    core.update(ev(screens::Event::Tick {
        now: fired + 30 * 24 * HOUR,
    }));
    assert_eq!(told_seen(&core), [("r".to_owned(), three)]);
}

/// A row says its list's area by who owns it: once the spaces are read, a list someone else
/// shared with the user alone is in Shared with you, and the rows kept so far are made again.
#[test]
fn rows_say_shared_with_you_once_the_spaces_are_read() {
    use ensydo_core::screens::row::{AreaName, RowArea};
    let mut core = loaded();
    let home = record(
        "l2",
        "l2",
        json!({ "type": "list", "schema": 4, "t": "0000000070000dev1",
                "fields": { "name": "Home", "order": "a1" } }),
        1,
    );
    changed(&mut core, "l2", home);
    let key = ScreenKey::List {
        id: "l1".into(),
        look: ListLook::default(),
    };
    let out = core.update(ev(screens::Event::Show { key: key.clone() }));
    let area = |core: &Core| {
        let Some(Screen::List(l)) = core.screen(&key) else {
            panic!()
        };
        let row = l.rows.iter().find(|r| r.task.id == "a").unwrap();
        assert!(row.task.list_mark.is_some());
        row.task.area.clone()
    };
    // Both lists the user's: one place for lists, no area said.
    assert_eq!(area(&core), None);
    let id = asked(&out)
        .iter()
        .find(|(_, op)| matches!(op, StorageOp::GetMeta { key } if key == "spaces"))
        .unwrap()
        .0;
    let spaces = json!([{ "id": "l1", "kind": "list", "role": "editor", "members": 2 }]);
    core.resolve(
        id,
        Answer::Meta {
            value: Some(spaces.to_string()),
        },
    )
    .unwrap();
    assert_eq!(
        area(&core),
        Some(RowArea {
            area: AreaName::SharedWithYou,
            list_name: None,
        })
    );
}

#[test]
fn a_list_with_a_live_link_says_so_once_the_spaces_are_read() {
    let mut core = loaded();
    let key = ScreenKey::List {
        id: "l1".into(),
        look: ListLook::default(),
    };
    let out = core.update(ev(screens::Event::Show { key: key.clone() }));
    let link = |core: &Core| {
        let Some(Screen::List(l)) = core.screen(&key) else {
            panic!()
        };
        l.link
    };
    assert!(!link(&core));
    let id = asked(&out)
        .iter()
        .find(|(_, op)| matches!(op, StorageOp::GetMeta { key } if key == "spaces"))
        .unwrap()
        .0;
    let spaces = json!([
        { "id": "l1", "kind": "list", "role": "owner", "members": 1, "link": true },
        { "id": "l2", "kind": "list", "role": "owner", "members": 1 },
    ]);
    core.resolve(
        id,
        Answer::Meta {
            value: Some(spaces.to_string()),
        },
    )
    .unwrap();
    assert!(link(&core));
}
