//! A list as a board, checked against the web (`fixtures/board.fixture.json`, written by
//! `apps/web/src/lib/rust-board-fixtures.test.ts` from the web's real `sectionGroups`, `arrange`
//! with `unpinned` and `sortTasks`).
#![cfg(feature = "screens")]
#![expect(clippy::unwrap_used, reason = "tests: a panic fails the test")]

use ensydo_core::screens::ScreenKey;
use ensydo_core::screens::arrange::{GroupKey, Grouping, ViewConfig};
use ensydo_core::screens::board::{self, BoardScreen, ColumnKey};
use ensydo_core::screens::list::{DoneMode, ListLook};
use ensydo_core::screens::zone::Tz;
use ensydo_core::screens::{Cx, Language};
use ensydo_kernel::tags::tag_key;
use ensydo_kernel::view::{ListOwners, Record, ViewData, ViewOptions, project};
use indexmap::IndexMap;
use serde_json::{Value, json};

fn fixture() -> Value {
    serde_json::from_str(include_str!("../fixtures/board.fixture.json")).unwrap()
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
            owners: &ListOwners::default(),
            german: false,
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
        people: std::sync::Arc::default(),
        emails: std::sync::Arc::default(),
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

/// What the fixture holds for a board: each column's cards, the Completed column.
fn laid(s: &BoardScreen) -> Value {
    let columns: Vec<Value> = s
        .columns
        .iter()
        .map(|c| {
            let ids: Vec<&str> = c
                .rows
                .iter()
                .filter(|r| r.depth == 0)
                .map(|r| r.task.id.as_str())
                .collect();
            assert_eq!(c.count as usize, ids.len());
            let rows: Vec<Value> = c.rows.iter().map(|r| json!([r.task.id, r.depth])).collect();
            let key = match &c.key {
                ColumnKey::NoSection => Value::Null,
                ColumnKey::Section { id } => json!(id),
                ColumnKey::Group { group } => json!(web_key(group)),
                // (A smart view's board's, never a list's.)
                ColumnKey::Evening => json!("evening"),
            };
            json!({ "key": key, "ids": ids, "rows": rows })
        })
        .collect();
    let done: Vec<&str> = s.done.iter().map(|r| r.id.as_str()).collect();
    json!({ "columns": columns, "done": done, "doneColumn": s.done_column })
}

// @feature:board.columns
#[test]
fn every_view_option_lays_the_board_out_as_the_web() {
    let f = fixture();
    let v = view(&f);
    let cx = cx(f["today"].as_str().unwrap());
    let cases = f["cases"].as_array().unwrap();
    assert_eq!(cases.len(), 100);
    for c in cases {
        let config: ViewConfig = serde_json::from_value(c["config"].clone()).unwrap();
        let show_done = c["showDone"].as_bool().unwrap();
        let look = ListLook {
            view: Some(config),
            show_done: Some(show_done),
            ..Default::default()
        };
        let s = board::build(&v, &cx, "l", &look).unwrap();
        let want = if config.group == Grouping::None {
            Grouping::Section
        } else {
            config.group
        };
        assert_eq!(s.options.group, want);
        assert_eq!(
            laid(&s),
            c["board"],
            "{config:?} completed {show_done}: {}",
            serde_json::to_string(&laid(&s)).unwrap()
        );
    }
}

// @feature:board.columns
#[test]
fn a_board_without_a_look_takes_its_record_view() {
    let f = fixture();
    let v = view(&f);
    let cx = cx(f["today"].as_str().unwrap());
    for r in f["recorded"].as_array().unwrap() {
        let id = r["id"].as_str().unwrap();
        let s = board::build(&v, &cx, id, &ListLook::default()).unwrap();
        assert_eq!(laid(&s), r["board"], "{id}");
    }
}

#[test]
fn cards_keep_their_subtasks_and_completed_ones_show_with_the_chip() {
    let f = fixture();
    let v = view(&f);
    let cx = cx(f["today"].as_str().unwrap());
    let rows = |show: bool, group: &str| {
        let look = ListLook {
            view: serde_json::from_value(json!({ "group": group, "sort": "manual", "dir": "asc" }))
                .ok(),
            show_done: Some(show),
            ..Default::default()
        };
        let s = board::build(&v, &cx, "l", &look).unwrap();
        assert_eq!(
            s.options.done_mode,
            if show {
                DoneMode::Section
            } else {
                DoneMode::Off
            }
        );
        s.columns
            .iter()
            .flat_map(|c| c.rows.iter().map(|r| (r.task.id.clone(), r.depth)))
            .collect::<Vec<_>>()
    };
    for group in ["section", "priority"] {
        let hidden = rows(false, group);
        let at = hidden.iter().position(|(id, _)| id == "c").unwrap();
        assert_eq!(hidden[at + 1], ("k".into(), 1), "{group}");
        assert!(!hidden.iter().any(|(id, _)| id == "n"), "{group}");
        let shown = rows(true, group);
        let at = shown.iter().position(|(id, _)| id == "c").unwrap();
        assert_eq!(
            shown[at + 1..at + 3],
            [("k".into(), 1), ("n".into(), 1)],
            "{group}"
        );
        // Completed tasks are the Completed column's, never a card.
        assert!(
            !shown
                .iter()
                .any(|(id, d)| *d == 0 && ["p", "q", "r"].contains(&id.as_str()))
        );
    }
}

#[test]
fn a_pinned_card_stays_in_its_section_column() {
    let f = fixture();
    let v = view(&f);
    let s = board::build(
        &v,
        &cx(f["today"].as_str().unwrap()),
        "l",
        &ListLook::default(),
    )
    .unwrap();
    let s2 = s
        .columns
        .iter()
        .find(|c| c.key == ColumnKey::Section { id: "s2".into() })
        .unwrap();
    let j = s2.rows.iter().find(|r| r.task.id == "j").unwrap();
    assert!(j.pinned);
    assert_eq!(j.section.as_deref(), Some("s2"));
    assert!(
        !s.columns
            .iter()
            .any(|c| matches!(&c.key, ColumnKey::Group { group } if *group == GroupKey::Pinned))
    );
}

/// Which cards + dragged into a column can add beside (`ListRow::plus`), as in the list: the open
/// top-level ones by section in the dragged order, a pinned one too (on a board it keeps its
/// place among them); none sorted or grouped otherwise.
// @feature:tasks.add-drag-plus
#[test]
fn plus_drops_beside_the_cards_in_the_dragged_order() {
    let f = fixture();
    let v = view(&f);
    let cx = cx(f["today"].as_str().unwrap());
    let plus = |config: Value| -> Vec<(String, bool, u32)> {
        let look = ListLook {
            view: serde_json::from_value(config).ok(),
            show_done: Some(true),
            ..Default::default()
        };
        let s = board::build(&v, &cx, "l", &look).unwrap();
        s.columns
            .iter()
            .flat_map(|c| &c.rows)
            .map(|r| (r.task.id.clone(), r.plus, r.depth))
            .collect()
    };
    let rows = plus(json!({ "group": "section", "sort": "manual", "dir": "asc" }));
    assert!(
        rows.iter().any(|(id, plus, _)| id == "j" && *plus),
        "pinned"
    );
    assert!(rows.iter().any(|(_, _, depth)| *depth > 0));
    for (id, plus, depth) in rows {
        assert_eq!(plus, depth == 0, "{id}");
    }
    for other in [
        json!({ "group": "section", "sort": "title", "dir": "asc" }),
        json!({ "group": "priority", "sort": "manual", "dir": "asc" }),
    ] {
        assert!(plus(other).iter().all(|(_, plus, _)| !plus));
    }
}

#[test]
fn the_board_key_round_trips() {
    let key: ScreenKey = serde_json::from_value(json!({
        "screen": "board", "id": "l",
        "look": { "view": { "group": "tag", "sort": "title", "dir": "asc", "done": "hidden" } }
    }))
    .unwrap();
    assert_eq!(
        serde_json::to_value(&key).unwrap(),
        json!({
            "screen": "board", "id": "l",
            "look": { "view": { "group": "tag", "sort": "title", "dir": "asc", "done": "hidden" } }
        })
    );
}

#[test]
fn a_view_with_a_done_this_version_doesnt_know_reads_as_a_completed_column() {
    let key: ScreenKey = serde_json::from_value(json!({
        "screen": "board", "id": "l",
        "look": { "view": { "group": "section", "sort": "manual", "dir": "asc", "done": "folded" } }
    }))
    .unwrap();
    let ScreenKey::Board { look, .. } = &key else {
        panic!("{key:?}")
    };
    assert_eq!(look.view.unwrap().done, None);
}

// @feature:habits.in-list
#[test]
fn the_lists_routines_are_the_boards_first_column_unless_the_filter_hides_them() {
    let mut f = fixture();
    let id = f["recorded"][0]["id"].as_str().unwrap().to_owned();
    let space = f["records"]
        .as_array()
        .unwrap()
        .iter()
        .find(|r| r["id"] == id.as_str())
        .unwrap()["spaceId"]
        .clone();
    f["records"].as_array_mut().unwrap().push(json!({
        "id": "r",
        "spaceId": space,
        "payload": { "type": "habit", "schema": 4, "t": "00000000100aa", "fields": { "name": "Read" } },
    }));
    let v = view(&f);
    let cx = cx(f["today"].as_str().unwrap());
    let s = board::build(&v, &cx, &id, &ListLook::default()).unwrap();
    assert_eq!(
        s.routines.iter().map(|r| r.id.as_str()).collect::<Vec<_>>(),
        ["r"]
    );
    let mut filter = ensydo_core::screens::list_filter::ListFilter::default();
    filter.hidden_kinds.insert("habit".into());
    let look = ListLook {
        filter: Some(filter),
        ..ListLook::default()
    };
    assert!(
        board::build(&v, &cx, &id, &look)
            .unwrap()
            .routines
            .is_empty()
    );
}
