//! The screens' tests.

use super::update::changed_ids;
use crate::boundary::{Effect, Request, SyncOp};
use crate::features::sync::Call;

fn tell(op: SyncOp) -> Request {
    Request {
        id: None,
        effect: Effect::Sync(op),
    }
}

#[test]
fn a_sync_and_a_finished_write_name_what_changed() {
    let requests = [
        tell(SyncOp::Received {
            ids: vec!["b".into(), "a".into()],
        }),
        tell(SyncOp::Done {
            call: Call::Write { id: "c".into() },
            error: None,
        }),
        tell(SyncOp::Done {
            call: Call::Write { id: "d".into() },
            error: Some("refused".into()),
        }),
        tell(SyncOp::Done {
            call: Call::Sync,
            error: None,
        }),
    ];
    assert_eq!(
        changed_ids(&requests),
        (vec!["a".to_owned(), "b".to_owned(), "c".to_owned()], true)
    );
    assert!(!changed_ids(&requests[..1]).1);
    // A routine's ⋯ menu names what it wrote.
    let set = |error: Option<String>| {
        tell(SyncOp::Done {
            call: Call::RoutineSet {
                id: "h".into(),
                set: crate::features::routine::Set::Deleted { deleted: true },
                name: String::new(),
                undo: None,
                written: vec!["h".into()],
            },
            error,
        })
    };
    assert_eq!(changed_ids(&[set(None)]).0, ["h"]);
    assert!(changed_ids(&[set(Some("refused".into()))]).0.is_empty());
}

/// A restored backup's records are read again by every open screen (a first restore's go in
/// behind the new profile's Inbox, which showed none of them until the app started again).
#[test]
fn a_restored_backup_has_the_screens_compare_every_record() {
    use crate::features::account::{AccountOp, Outcome};
    let done = |result| Request {
        id: None,
        effect: Effect::Account(AccountOp::Done {
            call: crate::features::account::Call::RestoreBackup,
            result,
        }),
    };
    let restored = Outcome::Restored {
        restored: 4,
        in_drafts: 0,
        unchanged: 0,
        skipped: 0,
        spaces: Default::default(),
        items: Default::default(),
    };
    assert!(changed_ids(&[done(restored)]).1);
    // One that stopped partway may have written some.
    let failed = Outcome::Failed(crate::features::account::api::Failure::code("locked"));
    assert!(changed_ids(&[done(failed)]).1);
    let opened = Request {
        id: None,
        effect: Effect::Account(AccountOp::Done {
            call: crate::features::account::Call::OpenBackup,
            result: Outcome::BackupOpened,
        }),
    };
    assert!(!changed_ids(&[opened]).1);
}

/// A profile's tasks added (`addLocal`, written by the backup's restore, not through a call
/// that names them): the screens compare every record again, so a profile that comes back shows
/// its lists (review H1: its Inbox is no longer made right after).
#[test]
fn a_profiles_added_tasks_are_read_again() {
    use crate::features::account::{AccountOp, Call as AccountCall, Outcome};
    let added = Request {
        id: None,
        effect: Effect::Account(AccountOp::Done {
            call: AccountCall::AddLocal,
            result: Outcome::LocalAdded {
                synced: false,
                skipped: 1,
                moved: None,
            },
        }),
    };
    assert!(changed_ids(&[added]).1);
    let told = |call: AccountCall, result: Outcome| Request {
        id: None,
        effect: Effect::Account(AccountOp::Done { call, result }),
    };
    // One that stopped partway may have written some.
    let failed = Outcome::Failed(crate::features::account::api::Failure::code("locked"));
    assert!(changed_ids(&[told(AccountCall::AddLocal, failed)]).1);
    // A check (the same outcome, nothing written) or any other account call reads nothing again.
    let checked = told(
        AccountCall::CheckLocal,
        Outcome::LocalAdded {
            synced: true,
            skipped: 0,
            moved: None,
        },
    );
    assert!(!changed_ids(&[checked]).1);
    let restored = told(
        AccountCall::RestoreLocal,
        Outcome::LocalRestored {
            user_id: "p".into(),
        },
    );
    assert!(!changed_ids(&[restored]).1);
}

/// The records with a part in reminders and the settings record are kept as sets as records
/// come, change and go, so the Reminders tool and Settings don't walk every record.
#[test]
fn reminder_and_settings_records_are_kept_as_they_change() {
    use ensydo_kernel::view::Record;
    use serde_json::json;

    use super::Screens;

    let mut s = Screens::default();
    let put = |s: &mut Screens, id: &str, payload: serde_json::Value| {
        s.builder.add(Record {
            id: id.into(),
            space_id: "me".into(),
            payload: payload.as_object().cloned(),
        });
        s.note(id);
    };
    // An open task with a start counts (`concernsReminders`); a done one doesn't.
    let task = |done: bool| {
        json!({ "type": "item", "fields": { "kind": "task", "title": "t", "order": "a",
            "start": { "date": "2026-12-15", "time": "09:00" }, "reminders": [0],
            "completedAt": done.then_some("2026-12-15T10:00:00.000Z") } })
    };
    put(&mut s, "t", task(false));
    put(&mut s, "done", task(true));
    put(
        &mut s,
        "note",
        json!({ "type": "item", "fields": { "kind": "note", "order": "a" } }),
    );
    put(&mut s, "set", json!({ "type": "settings", "fields": {} }));
    assert_eq!(s.reminder_ids.iter().collect::<Vec<_>>(), ["set", "t"]);
    assert_eq!(s.settings_ids.iter().collect::<Vec<_>>(), ["set"]);
    put(&mut s, "t", task(true));
    s.builder.remove("set");
    s.note("set");
    assert!(s.reminder_ids.is_empty());
    assert!(s.settings_ids.is_empty());
}

/// Settings (shown for the whole run by the Android app, for the rows' swipes) is worked out
/// again only when a task carrying tags was touched, or more than tasks (the settings record):
/// a plain task write doesn't walk every task for its tags.
#[test]
fn settings_is_worked_out_again_only_when_its_tags_can_change() {
    use std::collections::BTreeMap;

    use ensydo_kernel::view::Record;
    use serde_json::json;

    use super::{Screen, ScreenKey, Screens, Touched, fallback_cx};
    use crate::feature::Effects;

    let mut s = Screens {
        cx: Some(fallback_cx(0)),
        loaded: true,
        ..Screens::default()
    };
    let task = |tags: serde_json::Value| {
        json!({ "id": "t", "listId": "l", "kind": "task", "title": "t", "tags": tags })
            .as_object()
            .cloned()
            .unwrap_or_default()
    };
    s.builder.add(Record {
        id: "set".into(),
        space_id: "me".into(),
        payload: json!({ "type": "settings", "fields": { "swipeRight": "delete" } })
            .as_object()
            .cloned(),
    });
    s.note("set");
    let open = BTreeMap::new();
    let refresh = |s: &mut Screens, touched: Option<&Touched>| {
        s.shown.insert(ScreenKey::Settings, Screen::Loading);
        let mut fx = Effects::new(&open, 1);
        s.refresh_telling(&mut fx, std::collections::BTreeSet::new(), touched);
        matches!(s.shown.get(&ScreenKey::Settings), Some(Screen::Settings(_)))
    };
    // A task without tags, as it was and is now: kept as it was.
    let plain = Touched {
        tasks: vec![task(json!([])), task(json!([]))],
        ..Touched::default()
    };
    assert!(!refresh(&mut s, Some(&plain)));
    // Tagged now, or as it was: worked out again.
    let tagged = Touched {
        tasks: vec![task(json!([])), task(json!(["work"]))],
        ..Touched::default()
    };
    assert!(refresh(&mut s, Some(&tagged)));
    let untagged = Touched {
        tasks: vec![task(json!(["work"])), task(json!([]))],
        ..Touched::default()
    };
    assert!(refresh(&mut s, Some(&untagged)));
    // The settings record (more than tasks): worked out again, with its swipes.
    assert!(refresh(&mut s, None));
    let Some(Screen::Settings(set)) = s.shown.get(&ScreenKey::Settings) else {
        panic!("no settings");
    };
    assert_eq!(set.prefs.swipe_right, "delete");
}

/// After each sync of a change made here, the history it wrote is read, and the changed task again
/// with the server's `seq`: neither works the shown screens out again (OvkL21nz: with 10,000 tasks
/// that was most of what saving one cost). What does show still does.
#[test]
fn history_and_a_record_as_it_was_work_no_screen_out_again() {
    use ensydo_kernel::sync::storage::LocalRecord;
    use serde_json::json;

    use super::{Screen, ScreenKey, Screens, fallback_cx};
    use crate::feature::Effects;

    let record = |id: &str, seq: u64, payload: serde_json::Value| {
        let r = LocalRecord {
            id: id.into(),
            space_id: "me".into(),
            key_id: "master".into(),
            payload: payload.as_object().cloned(),
            seq,
            dirty: seq == 0,
            rev: 1,
            synced: None,
            pending: None,
            sent: Vec::new(),
        };
        (id.to_owned(), Some(r))
    };
    let task = |seq| {
        let fields = json!({ "kind": "task", "title": "t", "tags": ["work"] });
        record("t", seq, json!({ "type": "item", "fields": fields }))
    };
    let set = |swipe: &str| {
        let fields = json!({ "swipeRight": swipe });
        record("set", 0, json!({ "type": "settings", "fields": fields }))
    };
    let log = |seq, n: u32| {
        let entries = json!([{ "n": n }]);
        record("log", seq, json!({ "type": "log", "entries": entries }))
    };
    let mut s = Screens {
        cx: Some(fallback_cx(0)),
        loaded: true,
        ..Screens::default()
    };
    let open = std::collections::BTreeMap::new();
    s.apply(
        vec![task(0), set("delete")],
        false,
        &mut Effects::new(&open, 1),
    );
    let mut again = |records| {
        s.shown.insert(ScreenKey::Settings, Screen::Loading);
        s.apply(records, true, &mut Effects::new(&open, 1));
        matches!(s.shown.get(&ScreenKey::Settings), Some(Screen::Settings(_)))
    };
    assert!(!again(vec![log(0, 1)]), "new history");
    assert!(!again(vec![task(5), log(6, 1)]), "as pushed");
    assert!(!again(vec![log(6, 2)]), "history that grew");
    assert!(!again(vec![set("delete")]), "the settings as they were");
    assert!(!again(vec![("none".into(), None)]), "one never readable");
    assert!(again(vec![set("done"), log(7, 2)]), "the settings changed");
    let twice = vec![set("archive"), set("archive")];
    assert!(again(twice), "changed, and named twice in one read");
    assert!(again(vec![("set".into(), None)]), "the settings gone");
}

/// Upcoming's tab opened again takes its calendar pages' tasks as they were picked, not from
/// every task (OvkL21nz); a change while it's closed is in them; going through many months keeps
/// only those shown.
#[test]
fn the_calendars_picks_are_kept_while_its_tab_is_closed() {
    use ensydo_kernel::sync::storage::LocalRecord;
    use serde_json::json;

    use super::{Picker, Screens, fallback_cx};
    use crate::feature::Effects;

    let record = |id: &str, payload: serde_json::Value| {
        let r = LocalRecord {
            id: id.into(),
            space_id: "l".into(),
            key_id: "l:1".into(),
            payload: payload.as_object().cloned(),
            seq: 0,
            dirty: true,
            rev: 1,
            synced: None,
            pending: None,
            sent: Vec::new(),
        };
        (id.to_owned(), Some(r))
    };
    let task = |id: &str| {
        let start = json!({ "date": "1970-01-05", "time": null });
        let fields = json!({ "kind": "task", "title": id, "start": start, "order": id });
        record(id, json!({ "type": "item", "fields": fields }))
    };
    let mut s = Screens {
        cx: Some(fallback_cx(0)),
        loaded: true,
        ..Screens::default()
    };
    let open = std::collections::BTreeMap::new();
    let list = record("l", json!({ "type": "list", "fields": { "name": "L" } }));
    s.apply(vec![list, task("a")], false, &mut Effects::new(&open, 1));
    let month = |m: Option<&str>| Picker::Calendar(m.map(str::to_owned));
    let picked = |s: &Screens, p: Picker| s.view_picks.get(&(p, "l".to_owned())).cloned();
    s.pick_views(Some(month(None)));
    s.pick_views(None);
    let kept = picked(&s, month(None)).expect("kept while closed");
    assert_eq!(kept.shown, ["a"]);
    // Changed meanwhile: picked again when it opens.
    s.apply(vec![task("b")], true, &mut Effects::new(&open, 1));
    s.pick_views(Some(month(None)));
    assert_eq!(picked(&s, month(None)).unwrap().shown, ["a", "b"]);
    for m in 1..=12 {
        s.pick_views(Some(month(Some(&format!("1971-{m:02}")))));
        assert!(s.view_picks.len() <= 6, "{}", s.view_picks.len());
    }
    assert!(picked(&s, month(Some("1971-12"))).is_some());
}

/// A routine's details ask for its own list's people (archived or not), the Routines page
/// for every chore taking turns, Today only for the user's own.
#[test]
fn routines_screens_want_the_people_of_chores_taking_turns() {
    use ensydo_kernel::view::ViewData;
    use serde_json::json;

    use super::{ScreenKey, fallback_cx, wanted_people};

    let chore = |id: &str, list: &str, more: serde_json::Value| {
        let mut h = json!({
            "id": id, "listId": list, "takesPart": false,
            "routine": { "kind": "chore", "who": { "mode": "turns", "members": [] } },
        });
        h.as_object_mut()
            .into_iter()
            .for_each(|o| o.extend(more.as_object().cloned().unwrap_or_default()));
        h.as_object().cloned().unwrap_or_default()
    };
    let mut cx = fallback_cx(0);
    cx.me = Some("me".into());
    let view = ViewData {
        habits: vec![chore("a", "l1", json!({}))],
        archived_habits: vec![chore("b", "l2", json!({ "archivedAt": "2026-01-01" }))],
        ..ViewData::default()
    };
    let wanted = |key: ScreenKey| {
        wanted_people(&[&key], Some(&cx), &view, &[])
            .into_iter()
            .collect::<Vec<_>>()
    };
    assert!(wanted(ScreenKey::today()).is_empty());
    assert_eq!(
        wanted(ScreenKey::Routines {
            look: super::routines_page::RoutinesLook::default()
        }),
        ["l1"]
    );
    assert_eq!(wanted(ScreenKey::Routine { id: "b".into() }), ["l2"]);
}

/// A members screen whose ask failed (offline) asks again once a sync reached the server,
/// not after a sync that failed.
#[test]
fn a_failed_ask_is_tried_again_after_a_sync() {
    use std::collections::BTreeMap;

    use super::{PeopleSlot, ScreenKey, Screens, people};
    use crate::feature::Effects;

    let mut s = Screens::default();
    let key = ScreenKey::Members { list: "l1".into() };
    s.shown.insert(key.clone(), super::Screen::Loading);
    s.people.insert(
        "l1".into(),
        PeopleSlot {
            failed: true,
            ..PeopleSlot::default()
        },
    );
    let open = BTreeMap::new();
    let mut asked = Vec::new();
    let mut step = |s: &mut Screens, error: Option<&str>| {
        let mut fx = Effects::new(&open, 1);
        fx.tell(Effect::Sync(SyncOp::Done {
            call: Call::Sync,
            error: error.map(str::to_owned),
        }));
        people(s, &mut fx, |list, _| asked.push(list));
    };
    step(&mut s, Some("offline"));
    step(&mut s, None);
    assert_eq!(asked, ["l1"]);
    assert!(s.asking.contains("l1"));
}
