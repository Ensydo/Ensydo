//! An area's page in the List layout (`ListView.svelte` / `SectionListView.svelte` with an area
//! shown, then `SublistSections.svelte`): the area's own list screen, its own tasks as its View
//! options group them and its routines above them, then a part per list of the area.
#![cfg(feature = "screens")]
#![expect(
    clippy::unwrap_used,
    clippy::indexing_slicing,
    clippy::panic,
    reason = "tests"
)]

use ensydo_core::screens::list::{ListLook, ListScreen, PartHead};
use ensydo_core::screens::{self, Language, Screen, ScreenKey};
use ensydo_core::{Answer, Core, Effect, Event, Request, StorageOp};
use ensydo_kernel::sync::storage::LocalRecord;
use serde_json::{Value, json};

const NOON: i64 = 1_797_332_400_000;

fn rec(id: &str, space: &str, kind: &str, fields: &Value) -> LocalRecord {
    LocalRecord {
        id: id.into(),
        space_id: space.into(),
        key_id: "k1".into(),
        payload: json!({ "type": kind, "schema": 4, "t": "00000000100aa", "fields": fields })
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

fn area(id: &str, order: &str) -> LocalRecord {
    let f = json!({ "name": id, "kind": "area", "order": order, "deletedAt": null });
    rec(id, id, "list", &f)
}

fn in_area(id: &str, order: &str, parent: &str) -> LocalRecord {
    let f =
        json!({ "name": id, "order": order, "parent": parent, "color": "blue", "deletedAt": null });
    rec(id, id, "list", &f)
}

fn task(id: &str, list: &str, order: &str, extra: &Value) -> LocalRecord {
    let mut f = json!({ "kind": "task", "title": id, "order": order });
    for (k, v) in extra.as_object().unwrap() {
        f[k] = v.clone();
    }
    rec(id, list, "item", &f)
}

fn asked(out: &[Request]) -> Vec<(u32, StorageOp)> {
    out.iter()
        .filter_map(|r| match (&r.effect, r.id) {
            (Effect::Storage(op), Some(id)) => Some((id, op.clone())),
            _ => None,
        })
        .collect()
}

fn told(out: &[Request]) -> Vec<ScreenKey> {
    out.iter()
        .filter_map(|r| match &r.effect {
            Effect::Screens { changed } => Some(changed.clone()),
            _ => None,
        })
        .flatten()
        .collect()
}

/// A core loaded with `records`, showing `key`.
fn showing(key: &ScreenKey, records: Vec<LocalRecord>) -> Core {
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
    let [(meta, StorageOp::GetMeta { .. })] = asked(&out)[..] else {
        panic!("{out:?}")
    };
    let out = core.resolve(meta, Answer::Meta { value: None }).unwrap();
    let [(_, StorageOp::GetMeta { .. }), (all, StorageOp::All)] = asked(&out)[..] else {
        panic!("{out:?}")
    };
    core.update(Event::Screens(screens::Event::Show { key: key.clone() }));
    core.resolve(all, Answer::Records { records }).unwrap();
    core
}

/// Reads changed record `now` again.
fn changed(core: &mut Core, now: LocalRecord) -> Vec<Request> {
    let out = core.update(Event::Screens(screens::Event::Changed {
        ids: vec![now.id.clone()],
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

fn key(id: &str, look: Value) -> ScreenKey {
    ScreenKey::List {
        id: id.into(),
        look: serde_json::from_value::<ListLook>(look).unwrap(),
    }
}

fn shown<'a>(core: &'a Core, key: &ScreenKey) -> &'a ListScreen {
    match core.screen(key) {
        Some(Screen::List(l)) => l,
        other => panic!("{other:?}"),
    }
}

/// Each part as its key and rows (`id:depth`).
fn parts(l: &ListScreen) -> Vec<(String, Vec<String>)> {
    l.parts
        .iter()
        .map(|p| {
            (
                p.key.clone(),
                p.rows
                    .iter()
                    .map(|r| format!("{}:{}", r.task.id, r.depth))
                    .collect(),
            )
        })
        .collect()
}

fn records() -> Vec<LocalRecord> {
    vec![
        area("home", "a"),
        area("work", "b"),
        in_area("chores", "a", "home"),
        in_area("garden", "b", "home"),
        in_area("desk", "a", "work"),
        // The area's own tasks (from before areas held none, or moved there).
        task("own1", "home", "a", &json!({ "priority": 1 })),
        task("own2", "home", "b", &json!({})),
        task("c1", "chores", "a", &json!({ "tags": ["weekly"] })),
        task("c1a", "chores", "a", &json!({ "parent": "c1" })),
        task(
            "c1b",
            "chores",
            "b",
            &json!({ "parent": "c1", "completedAt": NOON - 1000 }),
        ),
        task("c2", "chores", "b", &json!({})),
        task("d1", "desk", "a", &json!({})),
        rec(
            "stretch",
            "home",
            "habit",
            &json!({ "name": "Stretch", "order": "a" }),
        ),
    ]
}

// The area's own tasks first, as its View options group them (by section: the tasks without one),
// its routines above them, then each of its lists with its open tasks, subtasks under them; the
// heading counts its open top-level tasks. It's an area: no list ⋮, no new routine there.
// @feature:areas.page
#[test]
fn an_areas_list_page_has_its_own_tasks_then_its_lists() {
    let k = key("home", json!({}));
    let core = showing(&k, records());
    let l = shown(&core, &k);
    assert!(l.area);
    assert!(!l.can_add_section);
    assert_eq!(
        parts(l),
        [
            (
                "none".to_owned(),
                vec!["own1:0".to_owned(), "own2:0".to_owned()]
            ),
            (
                "list:chores".to_owned(),
                vec!["c1:0".to_owned(), "c1a:1".to_owned(), "c2:0".to_owned()]
            ),
            ("list:garden".to_owned(), vec![]),
        ]
    );
    let chores = &l.parts[1];
    assert_eq!(chores.open, 2);
    let Some(PartHead::Sublist {
        id, name, color, ..
    }) = &chores.head
    else {
        panic!("{:?}", chores.head)
    };
    assert_eq!(
        (id.as_str(), name.as_str(), color.as_deref()),
        ("chores", "chores", Some("blue"))
    );
    assert_eq!(
        l.routines.iter().map(|r| r.id.as_str()).collect::<Vec<_>>(),
        ["stretch"]
    );
    // The Completed chip counts the lists' completed subtasks too.
    assert_eq!(l.done_subtasks, 1);
    let json = serde_json::to_value(l).unwrap();
    assert_eq!(json["area"], true);
    assert_eq!(json["parts"][1]["head"]["kind"], "sublist");
    assert_eq!(json["parts"][1]["head"]["id"], "chores");
    // A list isn't an area: none of it.
    let k = key("chores", json!({}));
    let core = showing(&k, records());
    let l = shown(&core, &k);
    assert!(!l.area);
    assert!(l.parts.iter().all(|p| !p.key.starts_with("list:")));
    assert!(serde_json::to_value(l).unwrap().get("area").is_none());
}

// Grouped by priority, the area's own tasks are in their groups; its lists come after them, in
// their own order. With completed tasks in a section, the lists' completed subtasks show under
// their tasks and Completed stays last.
// @feature:areas.page
#[test]
fn an_areas_own_tasks_group_and_completed_stays_last() {
    let mut rs = records();
    rs.push(task(
        "own3",
        "home",
        "c",
        &json!({ "completedAt": NOON - 5000 }),
    ));
    let k = key(
        "home",
        json!({ "view": { "group": "priority", "sort": "manual", "dir": "asc" },
                "showDone": true, "doneSection": true }),
    );
    let core = showing(&k, rs);
    let l = shown(&core, &k);
    let keys: Vec<&str> = l.parts.iter().map(|p| p.key.as_str()).collect();
    assert_eq!(
        keys,
        ["grp:0", "grp:1", "list:chores", "list:garden", "done"]
    );
    assert!(matches!(l.parts[0].head, Some(PartHead::Group { .. })));
    assert_eq!(
        parts(l)[2].1,
        ["c1:0", "c1a:1", "c1b:1", "c2:0"].map(str::to_owned)
    );
    assert_eq!(parts(l)[4].1, ["own3:0".to_owned()]);
}

// The tag filter offers the lists' tags too and filters their rows (a subtask without the tag
// too, as in a list); the heading's count stays.
// @feature:areas.page
#[test]
fn the_filter_takes_the_lists_tasks_too() {
    let k = key("home", json!({ "filter": { "tags": { "weekly": "in" } } }));
    let core = showing(&k, records());
    let l = shown(&core, &k);
    let tags = serde_json::to_value(&l.filters).unwrap()["tags"].clone();
    assert!(tags.to_string().contains("weekly"), "{tags}");
    let chores = l.parts.iter().find(|p| p.key == "list:chores").unwrap();
    assert_eq!(
        chores
            .rows
            .iter()
            .map(|r| r.task.id.as_str())
            .collect::<Vec<_>>(),
        ["c1"]
    );
    assert_eq!(chores.open, 2);
}

// Shown, a change to a task of one of its lists reaches it; one of another area's doesn't.
// @feature:areas.page
#[test]
fn the_shown_area_page_follows_its_lists_tasks() {
    let k = key("home", json!({}));
    let mut core = showing(&k, records());
    let out = changed(
        &mut core,
        task("c2", "chores", "b", &json!({ "title": "Sweep" })),
    );
    assert!(told(&out).contains(&k));
    let l = shown(&core, &k);
    let row = l
        .parts
        .iter()
        .flat_map(|p| &p.rows)
        .find(|r| r.task.id == "c2");
    assert_eq!(row.unwrap().task.title, "Sweep");
    let out = changed(
        &mut core,
        task("d1", "desk", "a", &json!({ "title": "Elsewhere" })),
    );
    assert!(!told(&out).contains(&k));
    // The area's own: patched or laid out, it's there.
    let out = changed(
        &mut core,
        task("own2", "home", "b", &json!({ "title": "Mine" })),
    );
    assert!(told(&out).contains(&k));
    let l = shown(&core, &k);
    assert_eq!(l.parts[0].rows[1].task.title, "Mine");
    assert!(l.parts.iter().any(|p| p.key == "list:chores"));
}

/// Area `id`'s page holds only its own tasks: it's an area, no list's part, and the filter chips
/// and the Completed chip's count are its own tasks' alone.
fn only_its_own(l: &ListScreen) {
    assert!(l.area);
    assert!(
        l.parts.iter().all(|p| !p.key.starts_with("list:")),
        "{:?}",
        parts(l)
    );
    assert!(
        l.parts
            .iter()
            .all(|p| !matches!(p.head, Some(PartHead::Sublist { .. })))
    );
    let tags = serde_json::to_value(&l.filters).unwrap()["tags"].to_string();
    assert!(tags.contains("mine"), "{tags}");
    assert!(!tags.contains("weekly"), "{tags}");
    // Its own completed subtask, not Chores'.
    assert_eq!(l.done_subtasks, 1);
}

/// [`records`] with a tag and a completed subtask on the area's own tasks.
fn with_own(mut rs: Vec<LocalRecord>, area: &str) -> Vec<LocalRecord> {
    rs.push(task("own9", area, "c", &json!({ "tags": ["mine"] })));
    rs.push(task(
        "own9a",
        area,
        "d",
        &json!({ "parent": "own9", "completedAt": NOON - 1000 }),
    ));
    rs
}

// An archived area isn't in the sidebar: its page has its own tasks, none of its lists'.
// @feature:areas.page
#[test]
fn an_archived_areas_page_has_only_its_own_tasks() {
    let mut rs: Vec<LocalRecord> = records().into_iter().filter(|r| r.id != "home").collect();
    let f = json!({ "name": "home", "kind": "area", "order": "a", "deletedAt": null,
                    "archivedAt": NOON - 10_000 });
    rs.push(rec("home", "home", "list", &f));
    let k = key("home", json!({}));
    let core = showing(&k, with_own(rs, "home"));
    let l = shown(&core, &k);
    only_its_own(l);
    assert!(l.archived);
    assert_eq!(
        parts(l)[0].1,
        ["own1:0", "own2:0", "own9:0"].map(str::to_owned)
    );
}

// An area without lists: its own tasks, nothing more.
// @feature:areas.page
#[test]
fn an_area_without_lists_has_only_its_own_tasks() {
    let mut rs = records();
    rs.push(area("solo", "c"));
    rs.push(task("s1", "solo", "a", &json!({})));
    let k = key("solo", json!({}));
    let core = showing(&k, with_own(rs, "solo"));
    let l = shown(&core, &k);
    only_its_own(l);
    assert_eq!(
        parts(l),
        [(
            "none".to_owned(),
            vec!["s1:0".to_owned(), "own9:0".to_owned()]
        )]
    );
}

// Laid out as a board, the area's list screen leaves its lists to the area board's screen.
// @feature:areas.board
#[test]
fn an_area_laid_out_as_a_board_adds_no_lists() {
    let k = key("home", json!({ "layout": "board" }));
    let core = showing(&k, records());
    let l = shown(&core, &k);
    assert!(l.area);
    assert!(l.parts.iter().all(|p| !p.key.starts_with("list:")));
    // Only its own tasks' completed subtasks (none) count.
    assert_eq!(l.done_subtasks, 0);
}

// The area record's own layout: laid out as a board, no list's part; set back to list, its lists
// come back, and the Completed chip counts their completed subtasks again.
// @feature:areas.board
#[test]
fn the_area_records_layout_switches_its_lists() {
    let laid = |layout: &str| {
        let f = json!({ "name": "home", "kind": "area", "order": "a", "deletedAt": null,
                        "layout": layout });
        rec("home", "home", "list", &f)
    };
    let mut rs: Vec<LocalRecord> = records().into_iter().filter(|r| r.id != "home").collect();
    rs.push(laid("board"));
    let k = key("home", json!({}));
    let mut core = showing(&k, rs);
    let l = shown(&core, &k);
    assert!(l.area);
    assert!(l.parts.iter().all(|p| !p.key.starts_with("list:")));
    assert_eq!(l.done_subtasks, 0);
    let out = changed(&mut core, laid("list"));
    assert!(told(&out).contains(&k));
    let l = shown(&core, &k);
    let lists: Vec<&str> = l
        .parts
        .iter()
        .map(|p| p.key.as_str())
        .filter(|k| k.starts_with("list:"))
        .collect();
    assert_eq!(lists, ["list:chores", "list:garden"]);
    assert_eq!(l.done_subtasks, 1);
}
