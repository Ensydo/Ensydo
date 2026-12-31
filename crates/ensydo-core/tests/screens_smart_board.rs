//! Today, Upcoming and a tag's view as a board (Sk7dTdLv), checked against the web
//! (`fixtures/smart-board.fixture.json`, written by
//! `apps/web/src/lib/rust-smart-board-fixtures.test.ts` from the web's real pickers,
//! `arrangeToday` and `arrange`), and the board's key through the core.
#![cfg(feature = "screens")]
#![expect(
    clippy::unwrap_used,
    clippy::panic,
    reason = "tests: a panic fails the test"
)]

use ensydo_core::screens::arrange::{GroupKey, Grouping, Picked, ViewConfig};
use ensydo_core::screens::board::{BoardColumn, ColumnKey};
use ensydo_core::screens::list::{COLUMN_WIDTH, DoneMode, ListLook, MAX_COLUMN_WIDTH};
use ensydo_core::screens::smart_board::{self, SMART_BOARD_GROUPINGS, SmartBoard, SmartOf};
use ensydo_core::screens::views::ViewKind;
use ensydo_core::screens::zone::Tz;
use ensydo_core::screens::{self, Cx, Language, Screen, ScreenKey};
use ensydo_core::{Answer, Core, Effect, Event, StorageOp};
use ensydo_kernel::sync::storage::LocalRecord;
use ensydo_kernel::tags::tag_key;
use ensydo_kernel::view::{ListOwners, Record, ViewData, ViewOptions, project};
use indexmap::IndexMap;
use serde_json::{Value, json};

fn fixture() -> Value {
    serde_json::from_str(include_str!("../fixtures/smart-board.fixture.json")).unwrap()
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
fn web_key(k: &ColumnKey) -> String {
    let ColumnKey::Group { group } = k else {
        return match k {
            ColumnKey::Evening => "evening".into(),
            other => panic!("{other:?} on a smart board"),
        };
    };
    match group {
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

fn column(c: &BoardColumn) -> Value {
    let rows: Vec<Value> = c.rows.iter().map(|r| json!([r.task.id, r.depth])).collect();
    json!({ "key": web_key(&c.key), "rows": rows })
}

fn laid(b: &SmartBoard) -> Value {
    let columns: Vec<Value> = b.columns.iter().map(column).collect();
    json!({ "columns": columns, "doneCount": b.done_count })
}

fn of(kind: &str, tag: &str) -> SmartOf {
    match kind {
        "today" => SmartOf::Today,
        "upcoming" => SmartOf::Upcoming,
        _ => SmartOf::View {
            view: ViewKind::Tag { tag: tag.into() },
        },
    }
}

// @feature:views.smart-board
#[test]
fn today_upcoming_and_a_tag_lay_out_as_the_webs_board_in_every_view_option() {
    let f = fixture();
    let v = view(&f);
    let cx = cx(f["today"].as_str().unwrap());
    let tag = f["tag"].as_str().unwrap();
    let cases = f["cases"].as_array().unwrap();
    assert_eq!(cases.len(), 3 * (2 + 4 * 5 * 2 * 2));
    for c in cases {
        let kind = c["view"].as_str().unwrap();
        // Each case is a view option someone chose (the web lays it out as chosen).
        let config = ViewConfig {
            picked: Some(Picked::ALL),
            ..serde_json::from_value(c["config"].clone()).unwrap()
        };
        let show_done = c["showDone"].as_bool().unwrap();
        let look = ListLook {
            view: Some(config),
            show_done: Some(show_done),
            ..Default::default()
        };
        let b = smart_board::build(&v, &cx, &of(kind, tag), &look).unwrap();
        // The view as stored, the board's grouping as it applies (ungrouped: by list).
        assert_eq!(b.options.view, config);
        let group = if config.group == Grouping::None {
            Grouping::List
        } else {
            config.group
        };
        assert_eq!(b.options.group, group);
        assert_eq!(b.options.groupings, SMART_BOARD_GROUPINGS.to_vec());
        assert_eq!(
            b.options.done_mode,
            if show_done {
                DoneMode::Section
            } else {
                DoneMode::Off
            }
        );
        assert_eq!(
            laid(&b),
            c["board"],
            "{kind} {config:?} completed {show_done}: {}",
            serde_json::to_string(&laid(&b)).unwrap()
        );
    }
}

// @feature:views.smart-board
#[test]
fn without_a_look_today_is_a_column_per_list_and_upcoming_per_day() {
    let f = fixture();
    let v = view(&f);
    let cx = cx(f["today"].as_str().unwrap());
    let none = ListLook::default();
    let t = smart_board::build(&v, &cx, &SmartOf::Today, &none).unwrap();
    assert_eq!(t.options.group, Grouping::List);
    let keys: Vec<String> = t.columns.iter().map(|c| web_key(&c.key)).collect();
    assert_eq!(keys, ["pinned", "overdue", "l", "m", "evening"]);
    // A list's column is named after its list; the others aren't.
    let names: Vec<Option<&str>> = t.columns.iter().map(|c| c.list_name.as_deref()).collect();
    assert_eq!(names, [None, None, Some("L"), Some("M"), None]);
    // A column counts its cards, not their subtasks' rows.
    let l = t.columns.iter().find(|c| web_key(&c.key) == "l").unwrap();
    assert!(l.rows.len() > l.count as usize);
    assert!(!t.offers_done || t.done_count > 0);
    let u = smart_board::build(&v, &cx, &SmartOf::Upcoming, &none).unwrap();
    assert_eq!(u.options.group, Grouping::Due);
    // No routines but Today's.
    assert!(u.routines.is_empty());
}

// @feature:views.smart-board
#[test]
fn the_boards_columns_are_as_wide_as_its_look_says_else_the_devices() {
    let f = fixture();
    let v = view(&f);
    let cx = cx(f["today"].as_str().unwrap());
    let width = |look: ListLook| {
        smart_board::build(&v, &cx, &SmartOf::Upcoming, &look)
            .unwrap()
            .options
            .column_width
    };
    assert_eq!(width(ListLook::default()), COLUMN_WIDTH);
    let device = ListLook {
        default_column_width: Some(400),
        ..Default::default()
    };
    assert_eq!(width(device.clone()), 400);
    // The board's own wins, within the range.
    assert_eq!(
        width(ListLook {
            column_width: Some(280),
            ..device.clone()
        }),
        280
    );
    assert_eq!(
        width(ListLook {
            column_width: Some(9000),
            ..device
        }),
        MAX_COLUMN_WIDTH
    );
}

#[test]
fn the_board_key_round_trips_and_reads_without_a_look() {
    let key: ScreenKey = serde_json::from_value(json!({
        "screen": "smartBoard",
        "of": { "kind": "view", "view": { "kind": "tag", "tag": "work" } },
        "look": { "view": { "group": "priority", "sort": "title", "dir": "desc" }, "showDone": true }
    }))
    .unwrap();
    assert_eq!(
        serde_json::to_value(&key).unwrap(),
        json!({
            "screen": "smartBoard",
            "of": { "kind": "view", "view": { "kind": "tag", "tag": "work" } },
            "look": { "view": { "group": "priority", "sort": "title", "dir": "desc" }, "showDone": true }
        })
    );
    let key: ScreenKey =
        serde_json::from_value(json!({ "screen": "smartBoard", "of": { "kind": "today" } }))
            .unwrap();
    assert!(key.shows_today());
    assert!(!key.is_today());
    let column = serde_json::to_value(BoardColumn {
        key: ColumnKey::Evening,
        rows: Vec::new(),
        count: 0,
        list_name: None,
        drops: false,
    })
    .unwrap();
    assert_eq!(
        column,
        json!({ "key": { "kind": "evening" }, "rows": [], "count": 0 })
    );
}

// Through the core --------------------------------------------------------------------------------

/// 2026-12-15 12:00 in Berlin.
const NOON: i64 = 1_797_332_400_000;

fn record(id: &str, space: &str, payload: &Value, rev: u64) -> LocalRecord {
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

fn item(id: &str, fields: &Value, rev: u64) -> LocalRecord {
    let mut f = json!({ "kind": "task", "title": id, "order": "a0" });
    f.as_object_mut()
        .unwrap()
        .extend(fields.as_object().unwrap().clone());
    record(
        id,
        "l1",
        &json!({ "type": "item", "schema": 4, "t": "0000000070000dev1", "fields": f }),
        rev,
    )
}

fn ev(e: screens::Event) -> Event {
    Event::Screens(e)
}

fn board_key() -> ScreenKey {
    ScreenKey::SmartBoard {
        of: SmartOf::Today,
        look: ListLook::default(),
    }
}

fn columns(core: &Core) -> Vec<(String, Vec<String>)> {
    let Some(Screen::SmartBoard(b)) = core.screen(&board_key()) else {
        panic!("no board")
    };
    b.columns
        .iter()
        .map(|c| {
            (
                web_key(&c.key),
                c.rows.iter().map(|r| r.task.id.clone()).collect(),
            )
        })
        .collect()
}

/// Reads `record` changed, as another writer of the store left it.
fn change(core: &mut Core, record: LocalRecord) {
    let out = core.update(ev(screens::Event::Changed {
        ids: vec![record.id.clone()],
    }));
    let id = out
        .iter()
        .find_map(|r| match (&r.effect, r.id) {
            (Effect::Storage(_), Some(id)) => Some(id),
            _ => None,
        })
        .unwrap();
    core.resolve(
        id,
        Answer::Many {
            records: vec![Some(record)],
        },
    )
    .unwrap();
}

/// A core started at noon on 2026-12-15 with Today's board shown, list `l1` (Work) and its tasks
/// `a` (today) and `b` (this evening) read.
fn board_core() -> Core {
    let mut core = Core::new();
    let out = core.update(ev(screens::Event::Start {
        now: NOON,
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
    }));
    let meta = out
        .iter()
        .find_map(|r| match (&r.effect, r.id) {
            (Effect::Storage(StorageOp::GetMeta { .. }), Some(id)) => Some(id),
            _ => None,
        })
        .unwrap();
    let out = core.resolve(meta, Answer::Meta { value: None }).unwrap();
    let all = out
        .iter()
        .find_map(|r| match (&r.effect, r.id) {
            (Effect::Storage(StorageOp::All), Some(id)) => Some(id),
            _ => None,
        })
        .unwrap();
    core.update(ev(screens::Event::Show { key: board_key() }));
    let today = json!({ "date": "2026-12-15", "time": null });
    core.resolve(
        all,
        Answer::Records {
            records: vec![
                record(
                    "l1",
                    "l1",
                    &json!({ "type": "list", "schema": 4, "t": "0000000070000dev1",
                            "fields": { "name": "Work", "order": "a0" } }),
                    1,
                ),
                item("a", &json!({ "start": today }), 1),
                item(
                    "b",
                    &json!({ "start": today, "evening": true, "order": "a1" }),
                    1,
                ),
            ],
        },
    )
    .unwrap();
    core
}

// @feature:views.smart-board
#[test]
fn todays_board_through_the_core_follows_its_tasks_and_their_subtasks() {
    let mut core = board_core();
    assert_eq!(
        columns(&core),
        [
            ("l1".to_owned(), vec!["a".to_owned()]),
            ("evening".to_owned(), vec!["b".to_owned()])
        ]
    );
    // A subtask added under a's card, with no date of its own: under it on the board.
    change(&mut core, item("s", &json!({ "parent": "a" }), 1));
    assert_eq!(
        columns(&core)[0],
        ("l1".to_owned(), vec!["a".to_owned(), "s".to_owned()])
    );
    // b moved off today: its column goes.
    change(&mut core, item("b", &json!({ "order": "a1" }), 2));
    assert_eq!(columns(&core).len(), 1);
}

/// The task open in the card stays in its column when it no longer belongs, up to date, until the
/// card closes (dZMelzwY, the web's `#held`, on the board as in the list).
// @feature:views.smart-board
#[test]
fn the_task_in_the_card_stays_on_the_board_until_the_card_closes() {
    let mut core = board_core();
    core.update(ev(screens::Event::CardTask {
        id: Some("a".into()),
    }));
    // Moved off today while its card is open: still in its column, with its new title.
    let tomorrow = json!({ "date": "2026-12-16", "time": null });
    change(
        &mut core,
        item("a", &json!({ "start": tomorrow, "title": "Call Bo" }), 2),
    );
    assert_eq!(
        columns(&core),
        [
            ("l1".to_owned(), vec!["a".to_owned()]),
            ("evening".to_owned(), vec!["b".to_owned()])
        ]
    );
    let Some(Screen::SmartBoard(b)) = core.screen(&board_key()) else {
        panic!("no board")
    };
    assert_eq!(b.columns[0].rows[0].task.title, "Call Bo");
    assert_eq!(b.columns[0].count, 1);
    // The card closes: it leaves, and its column with it.
    core.update(ev(screens::Event::CardTask { id: None }));
    assert_eq!(
        columns(&core),
        [("evening".to_owned(), vec!["b".to_owned()])]
    );
}

/// `Keep` while Today shows as a board keeps the board: it doesn't work out Today's list too.
// @feature:views.smart-board
#[test]
fn keep_with_todays_board_shown_keeps_the_board_alone() {
    let mut core = board_core();
    let out = core.update(ev(screens::Event::Keep));
    let value = out
        .iter()
        .find_map(|r| match &r.effect {
            Effect::Storage(StorageOp::SetMeta { value, .. }) => Some(value.clone()),
            _ => None,
        })
        .unwrap();
    let kept: Value = serde_json::from_str(&value).unwrap();
    let screens: Vec<&str> = kept["screens"]
        .as_array()
        .unwrap()
        .iter()
        .map(|pair| pair[0]["screen"].as_str().unwrap())
        .collect();
    assert_eq!(screens, ["smartBoard"]);
}

#[test]
fn a_saved_filter_that_isnt_there_is_missing() {
    let f = fixture();
    let v = view(&f);
    let cx = cx(f["today"].as_str().unwrap());
    let gone = SmartOf::View {
        view: ViewKind::Filter { id: "gone".into() },
    };
    assert!(smart_board::build(&v, &cx, &gone, &ListLook::default()).is_none());
}

/// Today as a board, as the native app's screenshot tests draw it
/// (apps/android/native/app/src/test/resources/smart-board-today.json, written anew with
/// `UPDATE_FIXTURES=1`): what the core sends the app, so the app is tested on the core's JSON.
// @feature:views.smart-board
#[test]
#[expect(
    clippy::disallowed_methods,
    reason = "the test reads and writes its fixture file"
)]
fn the_native_apps_sample_is_the_cores_today_board() {
    let today = json!({ "date": "2026-12-15", "time": null });
    let list = |id: &str, name: &str, order: &str| Record {
        id: id.into(),
        space_id: id.into(),
        payload: json!({ "schema": 4, "t": "0000000070000dev1", "type": "list",
                "fields": { "name": name, "order": order } })
        .as_object()
        .cloned(),
    };
    let task = |id: &str, space: &str, title: &str, order: &str, more: Value| {
        let mut f = json!({ "kind": "task", "title": title, "order": order });
        f.as_object_mut()
            .unwrap()
            .extend(more.as_object().unwrap().clone());
        Record {
            id: id.into(),
            space_id: space.into(),
            payload: json!({ "schema": 4, "t": "0000000070000dev1", "type": "item", "fields": f })
                .as_object()
                .cloned(),
        }
    };
    let records = vec![
        list("work", "Work", "a0"),
        list("home", "Home", "a1"),
        task(
            "flights",
            "work",
            "Book flights for the offsite",
            "a0",
            json!({ "start": today, "pinnedAt": "2026-12-10T00:00:00.000Z" }),
        ),
        task(
            "passport",
            "home",
            "Renew passport",
            "a0",
            json!({ "start": { "date": "2026-12-12", "time": null }, "priority": 3 }),
        ),
        task(
            "plan",
            "work",
            "Draft the Q1 plan",
            "a1",
            json!({ "start": today, "priority": 2, "tags": ["planning"] }),
        ),
        task(
            "goals",
            "work",
            "Outline the goals",
            "b0",
            json!({ "parent": "plan" }),
        ),
        task(
            "numbers",
            "work",
            "Gather last quarter's numbers",
            "b1",
            json!({ "parent": "plan" }),
        ),
        task(
            "reviews",
            "work",
            "Review open pull requests",
            "a2",
            json!({ "start": today }),
        ),
        task(
            "plumber",
            "home",
            "Call the plumber",
            "a1",
            json!({ "start": today }),
        ),
        task(
            "chapter",
            "home",
            "Read a chapter",
            "a2",
            json!({ "start": today, "evening": true }),
        ),
    ];
    let watched = IndexMap::new();
    let v = project(
        records,
        &ViewOptions {
            inbox_name: "Inbox",
            me: Some("u1"),
            watched: &watched,
            owners: &ListOwners::default(),
            german: false,
        },
    );
    let board =
        smart_board::build(&v, &cx("2026-12-15"), &SmartOf::Today, &ListLook::default()).unwrap();
    let json = serde_json::to_string_pretty(&Screen::SmartBoard(Box::new(board))).unwrap() + "\n";
    let path = format!(
        "{}/../../apps/android/native/app/src/test/resources/smart-board-today.json",
        env!("CARGO_MANIFEST_DIR")
    );
    if std::env::var_os("UPDATE_FIXTURES").is_some() {
        std::fs::write(&path, &json).unwrap();
    }
    assert_eq!(
        std::fs::read_to_string(&path).unwrap_or_default(),
        json,
        "the native app's sample smart-board-today.json is out of date: UPDATE_FIXTURES=1 cargo test"
    );
}
