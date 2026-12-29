//! A long screen as the shell reads it (`screens/window.rs`): a list's, a view's or Upcoming's head with
//! `count` and the items of the window the shell draws, headings among the rows, in the order it
//! draws them; `window` moves it and tells the screen changed.
#![cfg(feature = "screens")]
#![expect(
    clippy::unwrap_used,
    clippy::indexing_slicing,
    reason = "tests: a panic fails the test"
)]

use ensydo_core::screens::{self, Language, ScreenKey};
use ensydo_core::{Answer, Core, Effect, Event, Request, StorageOp};
use ensydo_kernel::sync::storage::LocalRecord;
use serde_json::{Value, json};

/// 2026-12-15 12:00 in Berlin.
const NOON: i64 = 1_797_332_400_000;

fn record(id: &str, space: &str, kind: &str, fields: &Value) -> LocalRecord {
    LocalRecord {
        id: id.into(),
        space_id: space.into(),
        key_id: "k1".into(),
        payload: json!({ "type": kind, "schema": 4, "t": "0000000070000dev1", "fields": fields })
            .as_object()
            .cloned(),
        seq: 1,
        dirty: false,
        rev: 1,
        synced: None,
        pending: None,
        sent: Vec::new(),
    }
}

/// A list `l` of 300 tasks: 10 pinned, 90 without a section, 100 in each of two sections, and
/// 50 more completed.
fn records() -> Vec<LocalRecord> {
    let mut out = vec![
        record("l", "l", "list", &json!({ "name": "L", "order": "a" })),
        record(
            "s1",
            "l",
            "section",
            &json!({ "name": "One", "order": "a" }),
        ),
        record(
            "s2",
            "l",
            "section",
            &json!({ "name": "Two", "order": "b" }),
        ),
    ];
    for n in 0..350 {
        let section = match n {
            100..200 => json!("s1"),
            200..300 => json!("s2"),
            _ => Value::Null,
        };
        out.push(record(
            &format!("t{n:03}"),
            "l",
            "item",
            &json!({ "kind": "task", "title": format!("Task {n}"), "order": format!("b{n:03}"),
                     "section": section,
                     "pinnedAt": (n < 10).then(|| format!("2026-12-01T10:{n:02}:00.000Z")),
                     "completedAt": (n >= 300).then_some("2026-12-10T10:00:00.000Z") }),
        ));
    }
    out
}

fn shown(keys: &[ScreenKey]) -> Core {
    shown_with(keys, None)
}

/// [`shown`], with `window` asked for each key before it's shown.
fn shown_with(keys: &[ScreenKey], window: Option<(u32, u32)>) -> Core {
    shown_of(keys, window, records())
}

/// [`shown_with`] over `records`.
fn shown_of(keys: &[ScreenKey], window: Option<(u32, u32)>, records: Vec<LocalRecord>) -> Core {
    let mut core = Core::new();
    let out = core.update(Event::Screens(screens::Event::Start {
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
    let id = |out: &[Request], all: bool| {
        out.iter()
            .find_map(|r| match (&r.effect, r.id) {
                (Effect::Storage(StorageOp::All), Some(id)) if all => Some(id),
                (Effect::Storage(StorageOp::GetMeta { .. }), Some(id)) if !all => Some(id),
                _ => None,
            })
            .unwrap()
    };
    let out = core
        .resolve(id(&out, false), Answer::Meta { value: None })
        .unwrap();
    for key in keys {
        if let Some((from, to)) = window {
            let window = screens::Event::Window {
                key: key.clone(),
                from,
                to,
                all_tags: false,
                done: screens::window::DoneKind::All,
            };
            assert!(core.update(Event::Screens(window)).is_empty());
        }
        core.update(Event::Screens(screens::Event::Show { key: key.clone() }));
    }
    core.resolve(id(&out, true), Answer::Records { records })
        .unwrap();
    core
}

fn json_of(core: &Core, key: &ScreenKey) -> Value {
    serde_json::from_str(&core.screens().shell_json(key).unwrap().unwrap()).unwrap()
}

/// Each item as its kind and its task's id or heading's name.
fn items(v: &Value) -> Vec<String> {
    v["items"]
        .as_array()
        .unwrap()
        .iter()
        .map(|i| {
            let (kind, it) = i.as_object().unwrap().iter().next().unwrap();
            let what = match kind.as_str() {
                "row" => it["task"]["id"].clone(),
                "task" => it["id"].clone(),
                "head" | "heading" => it.get("name").unwrap_or(&it["kind"]).clone(),
                "note" => it["id"].clone(),
                "todayList" => it["name"].clone(),
                "sublist" => it["name"].clone(),
                "group" if it["listName"].is_null() => it["key"]["kind"].clone(),
                "day" => it
                    .get("date")
                    .filter(|d| !d.is_null())
                    .unwrap_or(&it["kind"])
                    .clone(),
                "group" => it["listName"].clone(),
                _ => it["count"].clone(),
            };
            format!(
                "{kind} {}",
                what.as_str()
                    .map_or_else(|| what.to_string(), str::to_owned)
            )
        })
        .collect()
}

fn list(look: screens::list::ListLook) -> ScreenKey {
    ScreenKey::List {
        id: "l".into(),
        look,
    }
}

#[test]
fn a_list_reads_by_windows_headings_among_its_rows() {
    let key = list(screens::list::ListLook::default());
    let mut core = shown(std::slice::from_ref(&key));
    // Until the shell asks for a window, the whole model.
    assert_eq!(
        json_of(&core, &key)["rows"].as_array().map(Vec::len),
        Some(300)
    );
    core.update(Event::Screens(screens::Event::Window {
        key: key.clone(),
        from: 0,
        to: 120,
        all_tags: false,
        done: screens::window::DoneKind::All,
    }));
    let v = json_of(&core, &key);
    // The head without its rows: 300 open rows and the headings of the pinned ones and the two
    // sections.
    assert_eq!(v["screen"], "list");
    assert_eq!(v["name"], "L");
    assert!(v.get("rows").is_none() && v.get("done").is_none());
    assert_eq!(
        (v["count"].as_u64(), v["from"].as_u64()),
        (Some(303), Some(0))
    );
    // Each part: its key and heading, where its rows start among the items, how many, how many
    // open.
    let parts: Vec<(Value, Value, u64, u64, u64)> = v["parts"]
        .as_array()
        .unwrap()
        .iter()
        .map(|p| {
            let head = &p["head"]["head"];
            let head = head.get("name").unwrap_or(&head["kind"]).clone();
            let n = |k: &str| p[k].as_u64().unwrap();
            (p["key"].clone(), head, n("at"), n("rows"), n("open"))
        })
        .collect();
    assert_eq!(
        parts,
        [
            (json!("pinned"), json!("pinned"), 1, 10, 10),
            (json!("none"), Value::Null, 11, 90, 90),
            (json!("sec:s1"), json!("One"), 102, 100, 100),
            (json!("sec:s2"), json!("Two"), 203, 100, 100),
        ]
    );
    assert_eq!(v["doneCount"], 50);
    let first = items(&v);
    assert_eq!(first.len(), 120);
    assert_eq!(first[..3], ["head pinned", "row t000", "row t001"]);
    assert_eq!(first[100..102], ["row t099", "head One"]);

    let out = core.update(Event::Screens(screens::Event::Window {
        key: key.clone(),
        from: 195,
        to: 210,
        all_tags: false,
        done: screens::window::DoneKind::All,
    }));
    let told: Vec<&Request> = out
        .iter()
        .filter(|r| matches!(&r.effect, Effect::Screens { changed } if changed == std::slice::from_ref(&key)))
        .collect();
    assert_eq!(told.len(), 1);
    let v = json_of(&core, &key);
    assert_eq!(
        (v["count"].as_u64(), v["from"].as_u64()),
        (Some(303), Some(195))
    );
    let w = items(&v);
    assert_eq!(w.len(), 15);
    assert_eq!(w[6..9], ["row t199", "head Two", "row t200"]);
    // The same window again: nothing to tell.
    let out = core.update(Event::Screens(screens::Event::Window {
        key: key.clone(),
        from: 195,
        to: 210,
        all_tags: false,
        done: screens::window::DoneKind::All,
    }));
    assert!(
        out.iter()
            .all(|r| !matches!(r.effect, Effect::Screens { .. }))
    );
    // Past the end: what there is.
    core.update(Event::Screens(screens::Event::Window {
        key: key.clone(),
        from: 290,
        to: 400,
        all_tags: false,
        done: screens::window::DoneKind::All,
    }));
    let w = items(&json_of(&core, &key));
    assert_eq!(w.len(), 13);
    assert_eq!(w.last().map(String::as_str), Some("row t299"));
}

#[test]
fn completed_tasks_in_their_section_and_a_view_by_list() {
    let key = list(screens::list::ListLook {
        show_done: Some(true),
        done_section: Some(true),
        ..Default::default()
    });
    let anytime = ScreenKey::View {
        view: screens::views::ViewKind::Anytime,
        look: screens::list::ListLook::default(),
    };
    let mut core = shown(&[key.clone(), anytime.clone()]);
    core.update(Event::Screens(screens::Event::Window {
        key: key.clone(),
        from: 301,
        to: 305,
        all_tags: false,
        done: screens::window::DoneKind::All,
    }));
    let v = json_of(&core, &key);
    assert_eq!(v["count"].as_u64(), Some(354));
    let done = v["parts"].as_array().unwrap().last().unwrap();
    assert_eq!(
        (&done["key"], &done["at"], &done["rows"], &done["open"]),
        (&json!("done"), &json!(304), &json!(50), &json!(50))
    );
    // (Completed at once: newest first, then by order.)
    assert_eq!(
        items(&v),
        ["row t298", "row t299", "head completed", "row t300"]
    );

    core.update(Event::Screens(screens::Event::Window {
        key: anytime.clone(),
        from: 0,
        to: 20,
        all_tags: false,
        done: screens::window::DoneKind::All,
    }));
    let v = json_of(&core, &anytime);
    assert_eq!(v["screen"], "view");
    assert!(v.get("groups").is_none());
    // The pinned tasks first, then each list's.
    assert_eq!(v["count"].as_u64(), Some(302));
    let w = items(&v);
    assert_eq!(w[..2], ["group pinned", "task t000"]);
    assert_eq!(w[10..13], ["task t009", "group L", "task t010"]);
}

#[test]
fn a_window_asked_before_the_screen_is_shown_is_its_first_read() {
    let key = list(screens::list::ListLook::default());
    let core = shown_with(std::slice::from_ref(&key), Some((0, 30)));
    let v = json_of(&core, &key);
    assert_eq!((v["count"].as_u64(), items(&v).len()), (Some(303), 30));
}

/// Without a window a screen reads whole; a long one (Today) counts in `whole_reads`
/// (zQK6zDIE), the others (Browse) don't.
#[test]
fn other_screens_read_whole() {
    let mut core = shown(&[ScreenKey::today(), ScreenKey::Browse]);
    let v = json_of(&core, &ScreenKey::today());
    assert_eq!(v["screen"], "today");
    assert!(v.get("items").is_none());
    assert_eq!(core.screens().whole_reads(), 1);
    let v = json_of(&core, &ScreenKey::Browse);
    assert_eq!(v["screen"], "browse");
    assert_eq!(core.screens().whole_reads(), 1);
    // A window of a screen not shown, or not long, is nothing.
    let out = core.update(Event::Screens(screens::Event::Window {
        key: list(screens::list::ListLook::default()),
        from: 0,
        to: 5,
        all_tags: false,
        done: screens::window::DoneKind::All,
    }));
    assert!(
        out.iter()
            .all(|r| !matches!(r.effect, Effect::Screens { .. }))
    );
}

/// Upcoming's tasks in list `l`: 3 pinned (from tomorrow), 40 tomorrow, 40 in four days, 20
/// next month, and 5 completed ones that were due tomorrow.
fn upcoming_records() -> Vec<LocalRecord> {
    let mut out = vec![record(
        "l",
        "l",
        "list",
        &json!({ "name": "L", "order": "a" }),
    )];
    for n in 0..108 {
        let date = match n {
            0..43 => "2026-12-16",
            43..83 => "2026-12-19",
            83..103 => "2027-01-10",
            _ => "2026-12-16",
        };
        out.push(record(
            &format!("u{n:03}"),
            "l",
            "item",
            &json!({ "kind": "task", "title": format!("Task {n}"), "order": format!("b{n:03}"),
                     "start": { "date": date, "time": null },
                     "pinnedAt": (n < 3).then(|| format!("2026-12-01T10:{n:02}:00.000Z")),
                     "completedAt": (n >= 103).then_some("2026-12-10T10:00:00.000Z") }),
        ));
    }
    out
}

#[test]
fn upcoming_reads_by_windows_its_days_among_its_rows() {
    let key = ScreenKey::upcoming();
    let mut core = shown_of(std::slice::from_ref(&key), None, upcoming_records());
    // Until the shell asks for a window, the whole model.
    let whole = json_of(&core, &key);
    assert!(whole.get("items").is_none());
    assert_eq!(whole["groups"].as_array().unwrap().len(), 3);

    core.update(Event::Screens(screens::Event::Window {
        key: key.clone(),
        from: 0,
        to: 6,
        all_tags: false,
        done: screens::window::DoneKind::All,
    }));
    let v = json_of(&core, &key);
    assert_eq!(v["screen"], "upcoming");
    assert_eq!(v["today"], "2026-12-15");
    for gone in ["pinned", "groups", "done"] {
        assert!(v.get(gone).is_none(), "{gone}");
    }
    // Pinned, tomorrow, the 19th and later: 4 headings and 103 open rows; the done ones counted.
    assert_eq!(v["count"].as_u64(), Some(107));
    assert_eq!(v["doneCount"].as_u64(), Some(5));
    assert_eq!(
        items(&v),
        [
            "group pinned",
            "task u000",
            "task u001",
            "task u002",
            "day 2026-12-16",
            "task u003"
        ]
    );
    let parts = v["parts"].as_array().unwrap();
    let summary: Vec<_> = parts
        .iter()
        .map(|p| (p["at"].as_u64().unwrap(), p["rows"].as_u64().unwrap()))
        .collect();
    assert_eq!(summary, [(1, 3), (5, 40), (46, 40), (87, 20)]);
    assert_eq!(
        parts[1]["head"],
        json!({ "day": { "kind": "day", "date": "2026-12-16", "days": 1, "drop": { "on": "2026-12-16" } } })
    );
    assert_eq!(
        parts[3]["head"],
        json!({ "day": { "kind": "later", "date": null, "days": null, "drop": "later" } })
    );

    // Further down: the 19th's last rows and the later group's heading.
    core.update(Event::Screens(screens::Event::Window {
        key: key.clone(),
        from: 84,
        to: 88,
        all_tags: false,
        done: screens::window::DoneKind::All,
    }));
    assert_eq!(
        items(&json_of(&core, &key)),
        ["task u081", "task u082", "day later", "task u083"]
    );
}

/// Area `home` with lists `chores` (3 open tasks, one with a subtask) and `garden` (2), and a
/// completed task in `chores`.
fn area_records() -> Vec<LocalRecord> {
    let mut out = vec![
        record(
            "home",
            "home",
            "list",
            &json!({ "name": "Home", "kind": "area", "order": "a" }),
        ),
        record(
            "chores",
            "chores",
            "list",
            &json!({ "name": "Chores", "order": "a", "parent": "home", "color": "blue" }),
        ),
        record(
            "garden",
            "garden",
            "list",
            &json!({ "name": "Garden", "order": "b", "parent": "home" }),
        ),
    ];
    let mut task = |id: &str, list: &str, order: &str, extra: Value| {
        let mut fields = json!({ "kind": "task", "title": id, "order": order });
        for (k, v) in extra.as_object().unwrap() {
            fields[k] = v.clone();
        }
        out.push(record(id, list, "item", &fields));
    };
    task("c1", "chores", "a", json!({}));
    task("c2", "chores", "b", json!({}));
    task("cs", "chores", "c", json!({ "parent": "c2" }));
    task("c3", "chores", "d", json!({}));
    task(
        "cd",
        "chores",
        "e",
        json!({ "completedAt": "2026-12-10T10:00:00.000Z" }),
    );
    task("g1", "garden", "a", json!({}));
    task("g2", "garden", "b", json!({}));
    out
}

#[test]
fn an_area_reads_by_windows_each_lists_heading_among_its_rows() {
    let key = ScreenKey::Area {
        id: "home".into(),
        look: Default::default(),
    };
    let mut core = shown_of(std::slice::from_ref(&key), None, area_records());
    // Until the shell asks for a window, the whole model.
    let whole = json_of(&core, &key);
    assert!(whole.get("items").is_none());
    assert_eq!(whole["lists"].as_array().unwrap().len(), 2);

    core.update(Event::Screens(screens::Event::Window {
        key: key.clone(),
        from: 0,
        to: 7,
        all_tags: false,
        done: screens::window::DoneKind::All,
    }));
    let v = json_of(&core, &key);
    assert_eq!(v["screen"], "area");
    assert_eq!(v["name"], "Home");
    assert!(v.get("lists").is_none());
    // Two headings and 6 rows (a subtask among them); nothing completed.
    assert_eq!(
        (v["count"].as_u64(), v["doneCount"].as_u64()),
        (Some(8), Some(0))
    );
    assert_eq!(
        items(&v),
        [
            "sublist Chores",
            "row c1",
            "row c2",
            "row cs",
            "row c3",
            "sublist Garden",
            "row g1"
        ]
    );
    let parts: Vec<_> = v["parts"]
        .as_array()
        .unwrap()
        .iter()
        .map(|p| {
            let n = |k: &str| p[k].as_u64().unwrap();
            (p["key"].clone(), n("at"), n("rows"), n("open"))
        })
        .collect();
    assert_eq!(
        parts,
        [(json!("chores"), 1, 4, 3), (json!("garden"), 6, 2, 2)]
    );
    assert_eq!(
        v["parts"][0]["head"]["sublist"],
        json!({ "id": "chores", "name": "Chores", "icon": v["parts"][0]["head"]["sublist"]["icon"],
                "color": "blue", "open": 3 })
    );
    assert!(screens::window::is_long(core.screen(&key).unwrap()));

    // Further down: the second list's heading and rows.
    core.update(Event::Screens(screens::Event::Window {
        key: key.clone(),
        from: 5,
        to: 10,
        all_tags: false,
        done: screens::window::DoneKind::All,
    }));
    assert_eq!(
        items(&json_of(&core, &key)),
        ["sublist Garden", "row g1", "row g2"]
    );
}

/// An area's list page (its list screen, `area::add_lists`) read by windows: the head says it's an
/// area, and each list's heading is a `sublist` part head among the rows.
// @feature:areas.page
#[test]
fn an_areas_list_page_reads_by_windows_with_its_lists_headings() {
    let key = ScreenKey::List {
        id: "home".into(),
        look: Default::default(),
    };
    let mut core = shown_of(std::slice::from_ref(&key), None, area_records());
    core.update(Event::Screens(screens::Event::Window {
        key: key.clone(),
        from: 0,
        to: 7,
        all_tags: false,
        done: screens::window::DoneKind::All,
    }));
    let v = json_of(&core, &key);
    assert_eq!(v["screen"], "list");
    assert_eq!(v["area"], true);
    assert!(v.get("count").is_some(), "{v}");
    assert_eq!(
        items(&v),
        [
            "head Chores",
            "row c1",
            "row c2",
            "row cs",
            "row c3",
            "head Garden",
            "row g1"
        ]
    );
    let heads: Vec<_> = v["parts"]
        .as_array()
        .unwrap()
        .iter()
        .map(|p| {
            (
                p["key"].clone(),
                p["head"]["head"]["kind"].clone(),
                p["head"]["head"]["id"].clone(),
                p["open"].clone(),
            )
        })
        .collect();
    assert_eq!(
        heads,
        [
            (
                json!("list:chores"),
                json!("sublist"),
                json!("chores"),
                json!(3)
            ),
            (
                json!("list:garden"),
                json!("sublist"),
                json!("garden"),
                json!(2)
            ),
        ]
    );
    assert_eq!(v["parts"][0]["head"]["head"]["color"], "blue");
}

/// Today's tasks in list `l`: 2 pinned, 3 overdue, 4 today, 2 this evening, 2 completed today.
fn today_records() -> Vec<LocalRecord> {
    let mut out = vec![record(
        "l",
        "l",
        "list",
        &json!({ "name": "L", "order": "a" }),
    )];
    for n in 0..13 {
        let (start, extra) = match n {
            0..2 => (
                "2026-12-15",
                json!({ "pinnedAt": format!("2026-12-01T10:0{n}:00.000Z") }),
            ),
            2..5 => ("2026-12-10", json!({})),
            5..9 => ("2026-12-15", json!({})),
            9..11 => ("2026-12-15", json!({ "evening": true })),
            _ => (
                "2026-12-15",
                json!({ "completedAt": "2026-12-15T09:00:00.000Z" }),
            ),
        };
        let mut fields = json!({ "kind": "task", "title": format!("Task {n}"),
                                 "order": format!("b{n:03}"),
                                 "start": { "date": start, "time": null } });
        for (k, v) in extra.as_object().unwrap() {
            fields[k] = v.clone();
        }
        out.push(record(&format!("t{n:02}"), "l", "item", &fields));
    }
    out
}

/// Today by list, by date (the web's default; the native one is by date, 6zRmgfRH).
fn today_by_list() -> screens::list::ListLook {
    serde_json::from_value(
        json!({ "view": { "group": "list", "sort": "due", "dir": "asc", "picked": 7 } }),
    )
    .unwrap()
}

/// Today reads by windows (zQK6zDIE): its pinned, overdue, lists', evening and completed tasks
/// (with the Completed chip on Section) under their headings, its routines and events in the
/// head.
#[test]
fn today_reads_by_windows_its_parts_among_its_rows() {
    let key = ScreenKey::Today {
        look: screens::list::ListLook {
            show_done: Some(true),
            ..today_by_list()
        },
    };
    let mut core = shown_of(std::slice::from_ref(&key), Some((0, 100)), today_records());
    let v = json_of(&core, &key);
    assert_eq!(v["screen"], "today");
    assert_eq!(v["today"], "2026-12-15");
    assert!(v.get("routines").is_some() && v.get("overdue").is_none());
    assert_eq!(
        items(&v),
        [
            "group pinned",
            "task t00",
            "task t01",
            "heading overdue",
            "task t02",
            "task t03",
            "task t04",
            "todayList L",
            "task t05",
            "task t06",
            "task t07",
            "task t08",
            "heading evening",
            "task t09",
            "task t10",
            "done 2",
            "task t11",
            "task t12"
        ]
    );
    assert_eq!(
        (v["count"].as_u64(), v["doneCount"].as_u64()),
        (Some(18), Some(2))
    );
    assert!(screens::window::is_long(core.screen(&key).unwrap()));
    assert_eq!(core.screens().whole_reads(), 0);

    core.update(Event::Screens(screens::Event::Window {
        key: key.clone(),
        from: 6,
        to: 9,
        all_tags: false,
        done: screens::window::DoneKind::All,
    }));
    assert_eq!(
        items(&json_of(&core, &key)),
        ["task t04", "todayList L", "task t05"]
    );
}

/// Today as View options arrange it (4jaNp1Lu): without the Completed chip no completed
/// section; grouped by priority, its groups under a view's headings; Overdue at the bottom after
/// the evening.
#[test]
fn today_by_its_view_options_reads_by_windows() {
    let plain = ScreenKey::Today {
        look: today_by_list(),
    };
    let by_priority = ScreenKey::Today {
        look: serde_json::from_value(json!({
            "view": { "group": "priority", "sort": "title", "dir": "desc", "overdue": "bottom" }
        }))
        .unwrap(),
    };
    let core = shown_of(
        &[plain.clone(), by_priority.clone()],
        Some((0, 100)),
        today_records(),
    );
    let v = json_of(&core, &plain);
    assert_eq!(v["options"]["doneMode"], "off");
    assert_eq!(v["options"]["group"], "list");
    assert!(!items(&v).iter().any(|i| i.starts_with("done")));
    assert_eq!(
        (v["count"].as_u64(), v["doneCount"].as_u64()),
        (Some(15), Some(2))
    );
    let v = json_of(&core, &by_priority);
    assert_eq!(v["options"]["view"]["overdue"], "bottom");
    assert_eq!(
        items(&v),
        [
            "group pinned",
            "task t00",
            "task t01",
            "group priority",
            "task t08",
            "task t07",
            "task t06",
            "task t05",
            "heading evening",
            "task t09",
            "task t10",
            "heading overdue",
            "task t04",
            "task t03",
            "task t02",
        ]
    );
}

/// Notes reads by windows (zQK6zDIE): each group's heading and its notes.
#[test]
fn notes_read_by_windows() {
    let key = ScreenKey::Notes {
        look: screens::list::ListLook::default(),
    };
    let mut records = vec![record(
        "l",
        "l",
        "list",
        &json!({ "name": "L", "order": "a" }),
    )];
    records.extend((0..30).map(|n| {
        record(
            &format!("n{n:02}"),
            "l",
            "item",
            &json!({ "kind": "note", "title": format!("Note {n}"), "order": format!("b{n:03}"),
                     "body": "First line\nSecond" }),
        )
    }));
    let core = shown_of(std::slice::from_ref(&key), Some((0, 5)), records);
    let v = json_of(&core, &key);
    assert_eq!(v["screen"], "notes");
    assert_eq!(v["count"].as_u64(), Some(31));
    let got = items(&v);
    assert_eq!(got.len(), 5);
    assert!(got[0].starts_with("group "), "{got:?}");
    assert!(got[1..].iter().all(|i| i.starts_with("note ")), "{got:?}");
    assert_eq!(
        v["items"][1]["note"]["preview"],
        json!(["First line", "Second"])
    );
}

/// The filter's tags: a head has the first few and the chosen ones, all of them only while the
/// shell says its Tags sheet is open (78NKy952). An account can have thousands.
#[test]
fn a_head_has_every_tag_only_while_the_tags_sheet_is_open() {
    let mut records = records();
    for (n, r) in records
        .iter_mut()
        .filter(|r| r.id.starts_with('t'))
        .enumerate()
        .take(300)
    {
        if let Some(p) = &mut r.payload {
            p["fields"]["tags"] = json!([format!("tag{n:03}")]);
        }
    }
    let look = serde_json::from_value(json!({ "filter": { "tags": { "tag200": "in" } } })).unwrap();
    let key = list(look);
    let mut core = shown_of(std::slice::from_ref(&key), None, records);
    let mut read = |all_tags| {
        core.update(Event::Screens(screens::Event::Window {
            key: key.clone(),
            from: 0,
            to: 20,
            all_tags,
            done: screens::window::DoneKind::All,
        }));
        json_of(&core, &key)["filters"].clone()
    };
    let few = read(false);
    let tags = few["tags"].as_array().unwrap();
    assert_eq!(tags.len(), 31);
    assert_eq!(tags[0]["tag"], "tag000");
    // The chosen one is there too, and the chip names it where it stands now.
    assert_eq!(tags[30]["tag"], "tag200");
    assert_eq!(few["tagsChip"], json!({ "first": 30, "more": 0 }));
    let all = read(true);
    assert_eq!(all["tags"].as_array().map(Vec::len), Some(300));
    assert_eq!(all["tagsChip"], json!({ "first": 200, "more": 0 }));
    assert_eq!(read(false), few);
}

/// Won't-do tasks are counted apart in a Completed section, which shows the picked kind.
// @feature:tasks.wont-do
#[test]
fn a_completed_section_counts_wont_do_apart_and_shows_the_picked_kind() {
    use screens::window::DoneKind;
    let look = screens::list::ListLook {
        show_done: Some(true),
        done_section: Some(true),
        ..Default::default()
    };
    let key = list(look);
    let task = |id: &str, extra: Value| {
        let mut fields = json!({ "kind": "task", "title": id, "order": id });
        fields
            .as_object_mut()
            .unwrap()
            .extend(extra.as_object().unwrap().clone());
        record(id, "l", "item", &fields)
    };
    let done = |n: u32| json!({ "completedAt": format!("2026-12-10T10:0{n}:00.000Z") });
    let wont =
        |n: u32| json!({ "completedAt": format!("2026-12-10T10:0{n}:00.000Z"), "cancelled": true });
    let l = || record("l", "l", "list", &json!({ "name": "L", "order": "a" }));
    let ask = |core: &mut Core, kind, from, to| {
        core.update(Event::Screens(screens::Event::Window {
            key: key.clone(),
            from,
            to,
            all_tags: false,
            done: kind,
        }));
        let v = json_of(core, &key);
        (items(&v), v)
    };
    let last = |v: &Value| v["parts"].as_array().unwrap().last().unwrap().clone();

    let mut core = shown_of(
        std::slice::from_ref(&key),
        Some((0, 60)),
        vec![
            l(),
            task("open", json!({})),
            task("d1", done(1)),
            task("w1", wont(2)),
            task("d2", done(3)),
            task("w2", wont(4)),
            task("d3", done(5)),
        ],
    );
    let (all, v) = ask(&mut core, DoneKind::All, 0, 60);
    assert_eq!(
        last(&v)["completed"],
        json!({ "done": 3, "wontdo": 2, "kind": "all" })
    );
    assert_eq!(v["count"], 7);
    let of = |all: &[String], ids: &[&str]| {
        all.iter()
            .filter(|i| ids.iter().any(|id| **i == format!("row {id}")))
            .cloned()
            .collect::<Vec<_>>()
    };

    // One kind: its rows in the same order, the heading's counts as before.
    let (wontdo, v) = ask(&mut core, DoneKind::Wontdo, 0, 60);
    let mut want = vec!["row open".to_owned(), "head \"completed\"".into()];
    want[1] = all[1].clone();
    let head = want.clone();
    want.extend(of(&all, &["w1", "w2"]));
    assert_eq!(wontdo, want);
    assert_eq!(v["count"], 4);
    assert_eq!(v["doneCount"], 5);
    let part = last(&v);
    assert_eq!((&part["rows"], &part["at"]), (&json!(2), &json!(2)));
    assert_eq!(
        part["completed"],
        json!({ "done": 3, "wontdo": 2, "kind": "wontdo" })
    );
    let (done_only, v) = ask(&mut core, DoneKind::Done, 0, 60);
    let mut want = head;
    want.extend(of(&all, &["d1", "d2", "d3"]));
    assert_eq!(done_only, want);
    assert_eq!(v["count"], 5);
    // Its window is of the rows shown.
    let (some, v) = ask(&mut core, DoneKind::Done, 3, 4);
    assert_eq!((some.as_slice(), &v["from"]), (&want[3..4], &json!(3)));

    // None that won't be done: no counts apart, and every one shows whatever was picked.
    let mut core = shown_of(
        std::slice::from_ref(&key),
        Some((0, 60)),
        vec![l(), task("d1", done(1))],
    );
    let (all, v) = ask(&mut core, DoneKind::Wontdo, 0, 60);
    assert_eq!(all.last().unwrap(), "row d1");
    assert!(last(&v).get("completed").is_none());
}
