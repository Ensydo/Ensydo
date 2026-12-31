//! A list the user may only look at (TZUZD20X), on the screens: it's there with its tasks, and
//! nothing on it offers what the server would refuse.
#![cfg(feature = "screens")]

use ensydo_core::screens::commands::{self, Command};
use ensydo_core::screens::list::{self, ListLook};
use ensydo_core::screens::quick_add::{QuickAddInput, preview};
use ensydo_core::screens::zone::Tz;
use ensydo_core::screens::{Cx, Language, board, browse, quick_edit, watch};
use ensydo_kernel::view::{ListOwners, Record, ViewData, ViewOptions, project};
use indexmap::IndexMap;
use serde_json::{Value, json};

fn record(kind: &str, id: &str, space: &str, fields: &Value) -> Record {
    Record {
        id: id.into(),
        space_id: space.into(),
        payload: json!({ "type": kind, "schema": 4, "t": "00000000100aa", "fields": fields })
            .as_object()
            .cloned(),
    }
}

fn a_list(id: &str, name: &str) -> Record {
    record(
        "list",
        id,
        id,
        &json!({ "name": name, "inbox": id == "inbox", "order": id }),
    )
}

fn task(id: &str, list: &str) -> Record {
    record(
        "item",
        id,
        list,
        &json!({ "kind": "task", "title": id, "order": id }),
    )
}

/// "Work" is the user's, "Trip" someone else's: to look at, or (`look` false) to change.
fn view(look: bool) -> ViewData {
    let mut watched = IndexMap::new();
    if look {
        watched.insert("trip".to_owned(), None);
    }
    project(
        vec![
            a_list("inbox", "Inbox"),
            a_list("work", "Work"),
            a_list("trip", "Trip"),
            task("mine", "work"),
            task("theirs", "trip"),
        ],
        &ViewOptions {
            inbox_name: "Inbox",
            me: Some("u1"),
            watched: &watched,
            owners: &ListOwners::default(),
        },
    )
}

fn cx() -> Cx {
    Cx {
        now: 1_781_000_000_000.0,
        today: "2026-12-17".into(),
        tz: Tz::named("Europe/Berlin"),
        me: Some("u1".into()),
        inbox_name: "Inbox".into(),
        language: Language::default(),
        week_start: 1,
        email: None,
        people: std::sync::Arc::default(),
        emails: std::sync::Arc::default(),
    }
}

// @feature:share.look-only
#[test]
fn the_list_and_its_board_say_so() {
    for look in [true, false] {
        let v = view(look);
        let l = list::build(&v, &cx(), "trip", &ListLook::default()).unwrap();
        assert_eq!(l.look_only, look);
        assert_eq!(l.can_add_section, !look);
        // The list and its row each say it; one to change says nothing.
        let json = serde_json::to_value(&l).unwrap();
        let said = look.then_some(json!(true));
        assert_eq!(json["rows"][0]["task"]["id"], "theirs", "its task is there");
        assert_eq!(json.get("lookOnly"), said.as_ref());
        assert_eq!(json["rows"][0]["task"].get("lookOnly"), said.as_ref());
        let b = board::build(&v, &cx(), "trip", &ListLook::default()).unwrap();
        assert_eq!(b.look_only, look);
        let own = list::build(&v, &cx(), "work", &ListLook::default()).unwrap();
        assert!(!own.look_only && own.can_add_section);
    }
}

// @feature:share.look-only
#[test]
fn browse_marks_it() {
    let b = browse::build(&view(true), &cx());
    let looked: Vec<_> = (b.areas.iter())
        .flat_map(|a| &a.lists)
        .filter(|l| l.look_only)
        .map(|l| l.id.as_str())
        .collect();
    assert_eq!(looked, ["trip"]);
}

// @feature:share.look-only
#[test]
fn nothing_goes_into_it() {
    let run = |look| {
        preview(
            &view(look),
            &cx(),
            &QuickAddInput {
                text: "Socks ~trip".into(),
                ignored: Vec::new(),
                now: 1_781_000_000_000,
                note: false,
                picked: false,
            },
        )
    };
    assert_eq!(run(false).list_id.as_deref(), Some("trip"));
    let looked = run(true);
    assert_eq!(
        (looked.list_id, looked.title.as_str()),
        (None, "Socks ~trip"),
        "the words stay in the title"
    );

    let moves = |look| {
        commands::build(&view(look), &cx(), Some("mine"))
            .commands
            .into_iter()
            .filter_map(|c| match c {
                Command::Move { list_id, .. } => Some(list_id),
                _ => None,
            })
            .collect::<Vec<_>>()
    };
    assert_eq!(moves(false), ["inbox", "trip"]);
    assert_eq!(moves(true), ["inbox"]);

    let lists = |look| {
        serde_json::to_value(quick_edit::build(&view(look), &cx(), "mine"))
            .unwrap()
            .to_string()
    };
    assert!(lists(false).contains("trip"));
    assert!(!lists(true).contains("trip"));
}

// @feature:share.look-only @feature:capture.watch
#[test]
fn the_watch_adds_nothing_there() {
    let lists = |look| -> Vec<String> {
        let w = watch::build(&view(look), None, &cx(), &[]);
        w.lists.into_iter().map(|l| l.id).collect()
    };
    assert!(lists(false).iter().any(|l| l == "trip"));
    assert!(lists(true).iter().any(|l| l == "work"));
    assert!(!lists(true).iter().any(|l| l == "trip"));
}

// @feature:share.look-only
#[test]
fn its_task_has_no_commands() {
    let of = |look, task| commands::build(&view(look), &cx(), task).commands.len();
    assert!(of(false, Some("theirs")) > of(false, None));
    assert_eq!(of(true, Some("theirs")), of(true, None), "the app's only");
}
