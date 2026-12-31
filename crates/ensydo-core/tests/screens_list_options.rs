//! A list's View options and Completed chip, checked against the web
//! (`fixtures/arrange.fixture.json`, written by `apps/web/src/lib/rust-arrange-fixtures.test.ts`
//! from the web's real `arrange`, `sortTasks` and `sectionGroups`).
#![cfg(feature = "screens")]
#![expect(clippy::unwrap_used, reason = "tests: a panic fails the test")]

use ensydo_core::screens::arrange::{GroupKey, Grouping, ViewConfig};
use ensydo_core::screens::board;
use ensydo_core::screens::list::{
    self, DoneMode, Layout, ListLook, ListScreen, ViewChange, description_line, view_changes,
};
use ensydo_core::screens::zone::Tz;
use ensydo_core::screens::{Cx, Language};
use ensydo_kernel::tags::tag_key;
use ensydo_kernel::view::{ListOwners, Record, ViewData, ViewOptions, project};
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
fn the_layout_is_the_devices_choice_else_the_records() {
    let mut f = fixture();
    let today = f["today"].as_str().unwrap().to_owned();
    let built = |f: &Value, look: &ListLook| list::build(&view(f), &cx(&today), "m", look).unwrap();
    assert_eq!(built(&f, &ListLook::default()).layout, Layout::List);
    let m = f["records"]
        .as_array_mut()
        .unwrap()
        .iter_mut()
        .find(|r| r["id"] == "m")
        .unwrap();
    m["payload"]["fields"]["layout"] = json!("board");
    assert_eq!(built(&f, &ListLook::default()).layout, Layout::Board);
    let list = ListLook {
        layout: Some(Layout::List),
        ..ListLook::default()
    };
    assert_eq!(built(&f, &list).layout, Layout::List);
    let look: ListLook = serde_json::from_value(json!({ "layout": "board" })).unwrap();
    assert_eq!(look.layout, Some(Layout::Board));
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

/// Two lists, one with its own record `view`, and tasks with descriptions.
fn small(record_view: Option<Value>) -> ViewData {
    let item = |id: &str, order: &str, body: Option<&str>| {
        let mut fields = json!({ "kind": "task", "title": id, "order": order });
        if let Some(b) = body {
            fields
                .as_object_mut()
                .unwrap()
                .insert("body".into(), json!(b));
        }
        Record {
            id: id.into(),
            space_id: "l".into(),
            payload:
                json!({ "schema": 4, "t": "0mxn86q5c000dev1", "type": "item", "fields": fields })
                    .as_object()
                    .cloned(),
        }
    };
    let mut list = json!({ "name": "L", "order": "a0", "deletedAt": null });
    if let Some(v) = record_view {
        list.as_object_mut().unwrap().insert("view".into(), v);
    }
    let records = vec![
        Record {
            id: "l".into(),
            space_id: "l".into(),
            payload:
                json!({ "schema": 4, "t": "0mxn81kyo000dev1", "type": "list", "fields": list })
                    .as_object()
                    .cloned(),
        },
        item(
            "a",
            "a0",
            Some("# Plan\n\n- [x] milk\n> said so\n2. two\n#tag stays"),
        ),
        item("b", "a1", Some("  \n ")),
        item("c", "a2", None),
    ];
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

fn config(v: Value) -> ViewConfig {
    serde_json::from_value(v).unwrap()
}

// @feature:views.options
#[test]
fn a_board_keeps_which_details_its_tasks_show() {
    // One this version doesn't know is left out; something else reads as unset (all of them).
    let c = config(
        json!({ "group": "due", "sort": "title", "dir": "asc", "card": ["counts", "later", "date"] }),
    );
    assert_eq!(
        serde_json::to_value(c).unwrap().get("card"),
        Some(&json!(["date", "counts"]))
    );
    let odd = config(json!({ "group": "due", "sort": "title", "dir": "asc", "card": "date" }));
    assert_eq!(odd.card, None);
    assert_eq!(serde_json::to_value(odd).unwrap().get("card"), None);
    let record = json!({ "group": "due", "sort": "title", "dir": "asc", "card": ["tags"] });
    let of = ViewConfig::of_record(Some(&record)).unwrap();
    assert_eq!(
        serde_json::to_value(of).unwrap().get("card"),
        Some(&json!(["tags"]))
    );
}

// @feature:views.options
#[test]
fn a_record_view_gives_its_title_lines_description_and_cards() {
    let v = json!({ "group": "due", "sort": "title", "dir": "asc", "lines": 0, "notes": true, "cards": true });
    let c = ViewConfig::of_record(Some(&v)).unwrap();
    assert_eq!(
        (c.lines, c.notes, c.cards),
        (Some(0), Some(true), Some(true))
    );
    let c = ViewConfig::of_record(Some(
        &json!({ "group": "due", "sort": "title", "dir": "asc" }),
    ))
    .unwrap();
    assert_eq!((c.lines, c.notes, c.cards), (None, None, None));
    // The look keeps them in the key, and leaves out what's unset.
    let c = config(json!({ "group": "section", "sort": "manual", "dir": "asc", "lines": 3 }));
    assert_eq!(
        serde_json::to_value(c).unwrap(),
        json!({ "group": "section", "sort": "manual", "dir": "asc", "lines": 3 })
    );
}

// @feature:views.options
#[test]
fn title_lines_and_descriptions_default_and_follow_the_look() {
    let v = small(None);
    let cx = cx("2026-12-15");
    let s = list::build(&v, &cx, "l", &ListLook::default()).unwrap();
    assert_eq!((s.options.lines, s.options.notes), (2, false));
    assert_eq!(s.options.view, ViewConfig::LIST);
    let look = ListLook {
        view: Some(config(
            json!({ "group": "section", "sort": "manual", "dir": "asc", "lines": 0, "notes": true }),
        )),
        ..Default::default()
    };
    let s = list::build(&v, &cx, "l", &look).unwrap();
    assert_eq!((s.options.lines, s.options.notes), (0, true));
    assert_eq!(s.options.view, look.view.unwrap());
    // The device's defaults apply to a list without a view of its own.
    let look = ListLook {
        default_view: Some(config(
            json!({ "group": "section", "sort": "manual", "dir": "asc", "lines": 4 }),
        )),
        ..Default::default()
    };
    let s = list::build(&v, &cx, "l", &look).unwrap();
    assert_eq!(s.options.lines, 4);
    assert!(s.options.changed.is_empty());
}

// @feature:views.options
#[test]
fn view_options_offer_the_title_lines_and_say_when_the_order_applies() {
    let v = small(None);
    let cx = cx("2026-12-15");
    let s = list::build(&v, &cx, "l", &ListLook::default()).unwrap();
    assert_eq!(s.options.line_choices, [1, 2, 3, 4, 0]);
    // Manual has no direction to choose.
    assert!(!s.options.dir_applies);
    // A record's own number of lines is offered too, before All.
    let look = ListLook {
        view: Some(config(
            json!({ "group": "section", "sort": "title", "dir": "asc", "lines": 6 }),
        )),
        ..Default::default()
    };
    let s = list::build(&v, &cx, "l", &look).unwrap();
    assert_eq!(s.options.line_choices, [1, 2, 3, 4, 6, 0]);
    assert!(s.options.dir_applies);
}

// @feature:views.options
#[test]
fn what_changed_against_the_defaults_is_named_in_view_options_order() {
    let base = json!({ "group": "section", "sort": "manual", "dir": "asc" });
    let with = |k: &str, x: Value| {
        let mut c = base.clone();
        c.as_object_mut().unwrap().insert(k.into(), x);
        config(c)
    };
    let d = config(base.clone());
    assert_eq!(view_changes(&d, &d), []);
    // Manual order has no direction.
    assert_eq!(view_changes(&with("dir", json!("desc")), &d), []);
    assert_eq!(
        view_changes(&with("sort", json!("due")), &d),
        [ViewChange::Sort]
    );
    let due = with("sort", json!("due"));
    let mut due_desc = due;
    due_desc.dir = ensydo_core::screens::arrange::Dir::Desc;
    assert_eq!(view_changes(&due_desc, &due), [ViewChange::Sort]);
    assert_eq!(
        view_changes(&with("group", json!("tag")), &d),
        [ViewChange::Group]
    );
    // Unset lines are 2, unset descriptions and cards off, an unset Completed column shown.
    assert_eq!(view_changes(&with("lines", json!(2)), &d), []);
    assert_eq!(
        view_changes(&with("lines", json!(0)), &d),
        [ViewChange::TitleLines]
    );
    assert_eq!(view_changes(&with("notes", json!(false)), &d), []);
    assert_eq!(
        view_changes(&with("notes", json!(true)), &d),
        [ViewChange::Description]
    );
    assert_eq!(view_changes(&with("done", json!("column")), &d), []);
    assert_eq!(
        view_changes(&with("done", json!("hidden")), &d),
        [ViewChange::BoardDone]
    );
    assert_eq!(view_changes(&with("cards", json!(false)), &d), []);
    assert_eq!(
        view_changes(&with("cards", json!(true)), &d),
        [ViewChange::Cards]
    );
    // Unset card details are all of them, in any order.
    let parts = |v: Value| view_changes(&with("card", v), &d);
    assert_eq!(parts(json!(["tags", "date", "counts", "people"])), []);
    assert_eq!(parts(json!(["date", "tags"])), [ViewChange::CardShows]);
    assert_eq!(parts(json!([])), [ViewChange::CardShows]);
    let all = config(json!({
        "group": "due", "sort": "title", "dir": "asc", "lines": 1, "notes": true,
        "done": "hidden", "cards": true
    }));
    assert_eq!(
        view_changes(&all, &d),
        [
            ViewChange::Sort,
            ViewChange::Group,
            ViewChange::TitleLines,
            ViewChange::Description,
            ViewChange::BoardDone,
            ViewChange::Cards
        ]
    );
    assert_eq!(
        serde_json::to_value(view_changes(&all, &d)).unwrap(),
        json!([
            "sort",
            "group",
            "titleLines",
            "description",
            "boardDone",
            "cards"
        ])
    );

    // On the screen: against the look's defaults, else by section in the dragged order.
    let v = small(None);
    let cx = cx("2026-12-15");
    let look = ListLook {
        view: Some(with("group", json!("tag"))),
        ..Default::default()
    };
    let s = list::build(&v, &cx, "l", &look).unwrap();
    assert_eq!(s.options.changed, [ViewChange::Group]);
    let look = ListLook {
        default_view: Some(with("group", json!("tag"))),
        ..look
    };
    assert!(
        list::build(&v, &cx, "l", &look)
            .unwrap()
            .options
            .changed
            .is_empty()
    );
    let look = ListLook {
        view: Some(with("cards", json!(true))),
        ..Default::default()
    };
    let b = board::build(&v, &cx, "l", &look).unwrap();
    assert_eq!(b.options.changed, [ViewChange::Cards]);
}

// @feature:views.options
#[test]
fn reset_writes_the_defaults_over_a_record_view_and_else_clears_the_look() {
    let cx = cx("2026-12-15");
    let defaults = config(json!({ "group": "due", "sort": "due", "dir": "asc", "notes": true }));
    let look = ListLook {
        view: Some(config(
            json!({ "group": "tag", "sort": "title", "dir": "asc" }),
        )),
        default_view: Some(defaults),
        ..Default::default()
    };
    let s = list::build(&small(None), &cx, "l", &look).unwrap();
    assert_eq!(s.options.reset, None);
    let recorded = small(Some(
        json!({ "group": "priority", "sort": "title", "dir": "desc" }),
    ));
    let s = list::build(&recorded, &cx, "l", &look).unwrap();
    assert_eq!(s.options.reset, Some(defaults));
    // Without defaults of its own, the device's are by section in the dragged order.
    let s = list::build(&recorded, &cx, "l", &ListLook::default()).unwrap();
    assert_eq!(s.options.reset, Some(ViewConfig::LIST));
    assert_eq!(s.options.changed, [ViewChange::Sort, ViewChange::Group]);
    let json = serde_json::to_value(&s.options).unwrap();
    assert_eq!(
        json["reset"],
        json!({ "group": "section", "sort": "manual", "dir": "asc" })
    );
    assert_eq!(json["lines"], json!(2));
    assert_eq!(json["notes"], json!(false));
}

// @feature:board.column-width
#[test]
fn a_boards_column_width_is_part_of_its_look_against_the_devices() {
    let v = small(None);
    let cx = cx("2026-12-15");
    let board = |look: &ListLook| board::build(&v, &cx, "l", look).unwrap().options;
    // None chosen: this device's, else the web's 320.
    let o = board(&ListLook::default());
    assert_eq!(o.column_width, list::COLUMN_WIDTH);
    assert!(o.changed.is_empty());
    let device = ListLook {
        default_column_width: Some(400),
        ..Default::default()
    };
    assert_eq!(board(&device).column_width, 400);
    // The list's own: it applies, and counts as changed while it isn't the device's.
    let own = ListLook {
        column_width: Some(280),
        ..device.clone()
    };
    let o = board(&own);
    assert_eq!(o.column_width, 280);
    assert_eq!(o.changed, [ViewChange::ColumnWidth]);
    assert_eq!(
        serde_json::to_value(&o.changed).unwrap(),
        json!(["columnWidth"])
    );
    // Use for new lists made it the device's: the same as your defaults.
    let used = ListLook {
        default_column_width: Some(280),
        ..own.clone()
    };
    assert!(board(&used).changed.is_empty());
    // Within its range, as the web clamps it.
    let wide = ListLook {
        column_width: Some(2000),
        ..Default::default()
    };
    assert_eq!(board(&wide).column_width, list::MAX_COLUMN_WIDTH);
    // A list laid out as a board counts it; one laid out as rows doesn't.
    let as_board = ListLook {
        layout: Some(Layout::Board),
        ..own.clone()
    };
    let s = list::build(&v, &cx, "l", &as_board).unwrap();
    assert_eq!(s.options.changed, [ViewChange::ColumnWidth]);
    assert_eq!(s.options.column_width, 280);
    assert!(
        list::build(&v, &cx, "l", &own)
            .unwrap()
            .options
            .changed
            .is_empty()
    );
    // It travels in the key's look, camelCase.
    let look: ListLook =
        serde_json::from_value(json!({ "columnWidth": 280, "defaultColumnWidth": 400 })).unwrap();
    assert_eq!(
        look,
        ListLook {
            column_width: Some(280),
            ..device
        }
    );
    assert_eq!(
        serde_json::to_value(&look).unwrap(),
        json!({ "columnWidth": 280, "defaultColumnWidth": 400 })
    );
}

// @feature:views.options
#[test]
fn rows_carry_their_description_in_one_line_only_while_descriptions_show() {
    let v = small(None);
    let cx = cx("2026-12-15");
    let described = |look: &ListLook| -> Vec<(String, Option<String>)> {
        let s = list::build(&v, &cx, "l", look).unwrap();
        let mut rows: Vec<_> = s
            .rows
            .iter()
            .chain(s.groups.iter().flat_map(|g| &g.rows))
            .collect();
        rows.extend(s.parts.iter().flat_map(|p| &p.rows));
        rows.iter()
            .map(|r| (r.task.id.clone(), r.description.clone()))
            .collect()
    };
    assert!(
        described(&ListLook::default())
            .iter()
            .all(|(_, d)| d.is_none())
    );
    let row = list::build(&v, &cx, "l", &ListLook::default())
        .unwrap()
        .rows[0]
        .clone();
    assert!(
        serde_json::to_value(&row)
            .unwrap()
            .get("description")
            .is_none()
    );
    for group in ["section", "priority"] {
        let look = ListLook {
            view: Some(config(
                json!({ "group": group, "sort": "manual", "dir": "asc", "notes": true }),
            )),
            ..Default::default()
        };
        let d = described(&look);
        let line = Some("Plan · milk · said so · two · #tag stays".to_owned());
        assert!(d.contains(&("a".into(), line)), "{group}: {d:?}");
        assert!(d.contains(&("b".into(), None)), "{group}: {d:?}");
        assert!(d.contains(&("c".into(), None)), "{group}: {d:?}");
    }
}

#[test]
fn a_description_line_drops_markdown_marks_as_the_web() {
    assert_eq!(description_line(""), "");
    assert_eq!(description_line("## Heading\nbody"), "Heading · body");
    assert_eq!(description_line("####### seven"), "####### seven");
    assert_eq!(description_line(">quote\n>  spaced"), "quote · spaced");
    assert_eq!(
        description_line("- one\n* two\n+ three"),
        "one · two · three"
    );
    assert_eq!(description_line("-no space\n1.no"), "-no space · 1.no");
    assert_eq!(description_line("1. one\n10) ten"), "one · ten");
    assert_eq!(
        description_line("- [ ] open\n- [X] done\n- [x]tight"),
        "open · done · [x]tight"
    );
    // Only the first mark goes.
    assert_eq!(description_line("> - nested"), "- nested");
    assert_eq!(description_line("\u{a0} a \n\n\t\n b"), "a · b");
}

/// Which rows + dragged into the list can add beside (`ListRow::plus`): open top-level tasks
/// (and one shown apart from its parent) by section in the dragged order, where the add's
/// `Place.beside` puts the task right by them; not pinned, subtasks or completed ones, and none
/// sorted or grouped otherwise (hkuvXXNi).
// @feature:tasks.add-drag-plus
#[test]
fn plus_drops_beside_open_top_level_tasks_in_the_dragged_order() {
    let f = fixture();
    let v = view(&f);
    let cx = cx(f["today"].as_str().unwrap());
    let plus = |config: Value, show: bool| -> Vec<String> {
        let look = ListLook {
            view: serde_json::from_value(config).ok(),
            show_done: Some(show),
            done_section: Some(false),
            ..Default::default()
        };
        let s = list::build(&v, &cx, "l", &look).unwrap();
        let mut ids: Vec<String> = s
            .rows
            .iter()
            .chain(s.groups.iter().flat_map(|g| g.rows.iter()))
            .filter(|r| r.plus)
            .map(|r| r.task.id.clone())
            .collect();
        ids.sort();
        ids
    };
    let manual = json!({ "group": "section", "sort": "manual", "dir": "asc" });
    let want = ["a", "b", "c", "d", "f", "g", "h", "i", "o"];
    assert_eq!(plus(manual.clone(), false), want);
    // Completed ones among them (inline): still only the open ones.
    assert_eq!(plus(manual, true), want);
    let by_title = json!({ "group": "section", "sort": "title", "dir": "asc" });
    assert!(plus(by_title, false).is_empty());
    let by_priority = json!({ "group": "priority", "sort": "manual", "dir": "asc" });
    assert!(plus(by_priority, false).is_empty());
}
