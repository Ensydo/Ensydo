//! The Notes view, checked against the web's (`fixtures/notes.fixture.json`, written by
//! `apps/web/src/lib/rust-notes-fixtures.test.ts`): `noteTasks` and `arrangeNotes` for every
//! grouping and sorting it offers, and `notePreview`.
#![cfg(feature = "screens")]
#![expect(clippy::unwrap_used, reason = "tests: a panic fails the test")]

use ensydo_core::screens::arrange::{GroupKey, ViewConfig};
use ensydo_core::screens::list::ListLook;
use ensydo_core::screens::notes::{build, note_preview};
use ensydo_core::screens::zone::Tz;
use ensydo_core::screens::{Cx, Language};
use ensydo_kernel::tags::tag_key;
use ensydo_kernel::view::{ListOwners, Record, ViewOptions, project};
use indexmap::IndexMap;
use serde_json::{Value, json};

fn fixture() -> Value {
    serde_json::from_str(include_str!("../fixtures/notes.fixture.json")).unwrap()
}

/// The web's group key (`arrange.ts`).
fn web_key(k: &GroupKey) -> String {
    match k {
        GroupKey::Pinned => "pinned".into(),
        GroupKey::All => "all".into(),
        GroupKey::Week => "week".into(),
        GroupKey::Earlier => "earlier".into(),
        GroupKey::Tag { tag } => format!("#{}", tag_key(tag)),
        GroupKey::NoTag => "no-tag".into(),
        GroupKey::List { id } => id.clone(),
        other => format!("{other:?}"),
    }
}

#[test]
fn the_notes_view_is_the_webs() {
    let fx = fixture();
    let records: Vec<Record> = fx["records"]
        .as_array()
        .unwrap()
        .iter()
        .map(|r| Record {
            id: r["id"].as_str().unwrap().into(),
            space_id: r["spaceId"].as_str().unwrap().into(),
            payload: r["payload"].as_object().cloned(),
        })
        .collect();
    let watched = IndexMap::new();
    let view = project(
        records,
        &ViewOptions {
            inbox_name: "Inbox",
            me: Some("u1"),
            watched: &watched,
            owners: &ListOwners::default(),
            german: false,
        },
    );
    let cx = Cx {
        now: fx["now"].as_f64().unwrap(),
        today: fx["today"].as_str().unwrap().into(),
        tz: Tz::utc(),
        me: Some("u1".into()),
        inbox_name: "Inbox".into(),
        language: Language::default(),
        week_start: 1,
        email: None,
        people: std::sync::Arc::default(),
        emails: std::sync::Arc::default(),
    };
    let previews: IndexMap<String, Value> = fx["previews"]
        .as_array()
        .unwrap()
        .iter()
        .map(|p| (p["id"].as_str().unwrap().to_owned(), p["lines"].clone()))
        .collect();
    let cases = fx["cases"].as_array().unwrap();
    assert_eq!(cases.len(), 25);
    for case in cases {
        let look = ListLook {
            view: serde_json::from_value::<Option<ViewConfig>>(case["config"].clone()).unwrap(),
            ..ListLook::default()
        };
        let s = build(&view, &cx, &look);
        let groups: Vec<Value> = s
            .groups
            .iter()
            .map(|g| {
                let ids: Vec<&str> = g.rows.iter().map(|r| r.row.id.as_str()).collect();
                json!({ "key": web_key(&g.key), "ids": ids })
            })
            .collect();
        assert_eq!(json!(groups), case["groups"], "{}", case["config"]);
        for r in s.groups.iter().flat_map(|g| &g.rows) {
            assert_eq!(json!(r.preview), previews[&r.row.id], "{}", r.row.id);
        }
        // The next change: the oldest of This week turning a week old.
        if look.view.is_none() {
            let at = s.next_change_at.unwrap();
            #[expect(clippy::cast_possible_truncation, reason = "ms, < 2^53")]
            let now = cx.now as i64;
            assert!(at > now && at <= now + 7 * 86_400_000);
        }
    }
}

#[test]
fn note_previews_are_the_webs() {
    let fx = fixture();
    for b in fx["bodies"].as_array().unwrap() {
        let body = b["body"].as_str().unwrap();
        assert_eq!(json!(note_preview(body, 1)), b["one"], "{body:?}");
        assert_eq!(json!(note_preview(body, 3)), b["three"], "{body:?}");
        assert_eq!(json!(note_preview(body, 100)), b["all"], "{body:?}");
    }
}

#[test]
fn a_list_record_cant_ask_for_the_notes_grouping() {
    let view = |group: &str| json!({ "group": group, "sort": "manual", "dir": "asc" });
    assert!(ViewConfig::of_record(Some(&view("changed"))).is_none());
    assert!(ViewConfig::of_record(Some(&view("due"))).is_some());
}
