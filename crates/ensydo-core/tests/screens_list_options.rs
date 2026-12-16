//! A list's View options and Completed chip, checked against the web
//! (`fixtures/arrange.fixture.json`, written by `apps/web/src/lib/rust-arrange-fixtures.test.ts`
//! from the web's real `arrange`, `sortTasks` and `sectionGroups`).
#![cfg(feature = "screens")]
#![expect(clippy::unwrap_used, reason = "tests: a panic fails the test")]

use ensydo_core::screens::arrange::{GroupKey, Grouping, ViewConfig};
use ensydo_core::screens::list::{self, DoneMode, ListLook, ListScreen};
use ensydo_core::screens::zone::Tz;
use ensydo_core::screens::{Cx, Language};
use ensydo_kernel::tags::tag_key;
use ensydo_kernel::view::{Record, ViewData, ViewOptions, project};
use indexmap::IndexMap;
use serde_json::{Value, json};

fn fixture() -> Value {
    serde_json::from_str(include_str!("../fixtures/arrange.fixture.json")).unwrap()
}

fn view(f: &Value) -> ViewData {
    let records: Vec<Record> = f["records"]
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
    project(
        records,
        &ViewOptions {
            inbox_name: "Inbox",
            me: Some("u1"),
            watched: &watched,
        },
    )
}

fn cx(today: &str) -> Cx {
    Cx {
        now: 1_781_000_000_000.0,
        today: today.into(),
        tz: Tz::named("Europe/Berlin"),
        me: Some("u1".into()),
        inbox_name: "Inbox".into(),
        language: Language::default(),
        week_start: 1,
        email: None,
    }
}

/// The web's group key (`arrange.ts`).
fn web_key(k: &GroupKey) -> String {
    match k {
        GroupKey::Pinned => "pinned".into(),
        GroupKey::All => "all".into(),
        GroupKey::Overdue => "overdue".into(),
        GroupKey::Day { date, .. } => date.clone(),
        GroupKey::Later => "later".into(),
        GroupKey::NoDate => "none".into(),
        GroupKey::Priority { priority } => format!("p{priority}"),
        GroupKey::Tag { tag } => format!("#{}", tag_key(tag)),
        GroupKey::NoTag => "no-tag".into(),
        GroupKey::List { id } => id.clone(),
        GroupKey::Week => "week".into(),
        GroupKey::Earlier => "earlier".into(),
    }
}

/// What the fixture holds for a screen: its top-level rows, or its groups' top-level tasks.
fn laid(s: &ListScreen) -> Value {
    if s.options.group == Grouping::Section {
        assert!(s.groups.is_empty());
        let rows: Vec<Value> = s
            .rows
            .iter()
            .filter(|r| r.depth == 0)
            .map(|r| json!({ "id": r.task.id, "section": r.section, "pinned": r.pinned }))
            .collect();
        json!({ "rows": rows })
    } else {
        assert!(s.rows.is_empty());
        let groups: Vec<Value> = s
            .groups
            .iter()
            .map(|g| {
                let ids: Vec<&str> = g
                    .rows
                    .iter()
                    .filter(|r| r.depth == 0)
                    .map(|r| r.task.id.as_str())
                    .collect();
                json!({ "key": web_key(&g.key), "ids": ids })
            })
            .collect();
        json!({ "groups": groups })
    }
}

// @feature:views.sort-group @feature:views.completed-toggle
#[test]
fn every_view_option_and_completed_chip_lays_the_list_out_as_the_web() {
    let f = fixture();
    let v = view(&f);
    let cx = cx(f["today"].as_str().unwrap());
    let cases = f["cases"].as_array().unwrap();
    assert_eq!(cases.len(), 150);
    for c in cases {
        let config: ViewConfig = serde_json::from_value(c["config"].clone()).unwrap();
        let mode = c["mode"].as_str().unwrap();
        let look = ListLook {
            view: Some(config),
            show_done: Some(mode != "off"),
            done_section: Some(mode == "section"),
            ..Default::default()
        };
        let s = list::build(&v, &cx, "l", &look).unwrap();
        let want = match mode {
            "off" => DoneMode::Off,
            "inline" => DoneMode::Inline,
            _ => DoneMode::Section,
        };
        assert_eq!(s.options.done_mode, want);
        assert_eq!(
            laid(&s),
            c["laid"],
            "{config:?} completed {mode}: {}",
            serde_json::to_string(&laid(&s)).unwrap()
        );
    }
}

// @feature:views.options
#[test]
fn a_list_without_a_look_takes_its_record_view() {
    let f = fixture();
    let v = view(&f);
    let s = list::build(
        &v,
        &cx(f["today"].as_str().unwrap()),
        "m",
        &ListLook::default(),
    )
    .unwrap();
    assert_eq!(laid(&s), f["recorded"]);
    assert_eq!(s.options.done_mode, DoneMode::Off);
}

#[test]
fn subtasks_stay_under_their_parent_in_a_group_and_completed_ones_show_with_the_chip() {
    let f = fixture();
    let v = view(&f);
    let cx = cx(f["today"].as_str().unwrap());
    let by_priority = |show: bool| {
        let look = ListLook {
            view: serde_json::from_value(
                json!({ "group": "priority", "sort": "manual", "dir": "asc" }),
            )
            .ok(),
            show_done: Some(show),
            ..Default::default()
        };
        list::build(&v, &cx, "l", &look).unwrap()
    };
    let rows = |s: &ListScreen| -> Vec<(String, u32)> {
        s.groups
            .iter()
            .flat_map(|g| g.rows.iter().map(|r| (r.task.id.clone(), r.depth)))
            .collect()
    };
    // c (priority 3) with its open subtask k; the done one n only while completed tasks show.
    let hidden = rows(&by_priority(false));
    assert!(hidden.starts_with(&[
        ("j".into(), 0),
        ("e".into(), 0),
        ("c".into(), 0),
        ("k".into(), 1)
    ]));
    assert!(!hidden.iter().any(|(id, _)| id == "n"));
    let shown = rows(&by_priority(true));
    let at = shown.iter().position(|(id, _)| id == "c").unwrap();
    assert_eq!(shown[at + 1..at + 3], [("k".into(), 1), ("n".into(), 1)]);
    // o is apart from f in the section layout; grouped, it's under f.
    let f_at = shown.iter().position(|(id, _)| id == "f").unwrap();
    assert_eq!(shown[f_at + 1], ("o".into(), 1));
    assert_eq!(by_priority(true).done_subtasks, 1);
}

#[test]
fn the_completed_section_lists_the_done_ones_newest_first() {
    let f = fixture();
    let v = view(&f);
    let look = ListLook {
        show_done: Some(true),
        done_section: Some(true),
        ..Default::default()
    };
    let s = list::build(&v, &cx(f["today"].as_str().unwrap()), "l", &look).unwrap();
    let done: Vec<&str> = s.done.iter().map(|r| r.id.as_str()).collect();
    assert_eq!(done, ["q", "p", "r", "s"]);
    assert!(!s.rows.iter().any(|r| r.task.done && r.depth == 0));
}

#[test]
fn the_look_round_trips_and_an_empty_one_is_left_out_of_the_key() {
    let key: ensydo_core::screens::ScreenKey =
        serde_json::from_value(json!({ "screen": "list", "id": "l" })).unwrap();
    assert_eq!(
        serde_json::to_value(&key).unwrap(),
        json!({ "screen": "list", "id": "l" })
    );
    let key: ensydo_core::screens::ScreenKey = serde_json::from_value(json!({
        "screen": "list", "id": "l",
        "look": { "view": { "group": "due", "sort": "title", "dir": "desc" }, "showDone": true }
    }))
    .unwrap();
    let ensydo_core::screens::ScreenKey::List { look, .. } = &key else {
        panic!("{key:?}")
    };
    assert_eq!(look.show_done, Some(true));
    assert_eq!(look.view.unwrap().group, Grouping::Due);
}
