//! An area's page: its lists in the sidebar's order, each with its open top-level tasks in their
//! order and their open subtasks under them (the web's `SublistSections.svelte`).
#![cfg(feature = "screens")]
#![expect(
    clippy::unwrap_used,
    clippy::indexing_slicing,
    clippy::panic,
    reason = "tests"
)]

use ensydo_core::screens::area::{self, AreaBoardScreen, AreaScreen};
use ensydo_core::screens::board::ColumnKey;
use ensydo_core::screens::list::{DoneMode, Layout, ListLook};
use ensydo_core::screens::zone::Tz;
use ensydo_core::screens::{self, Cx, Language, Screen, ScreenKey};
use ensydo_core::{Answer, Core, Effect, Event, Request, StorageOp};
use ensydo_kernel::sync::storage::LocalRecord;
use ensydo_kernel::view::{ListOwners, Record, ViewOptions, project};
use ensydo_types::protocol::{SpaceInfo, SpaceKind, SpaceRole};
use indexmap::IndexMap;
use serde_json::{Value, json};

fn rec(id: &str, space: &str, payload: &Value) -> Record {
    Record {
        id: id.into(),
        space_id: space.into(),
        payload: payload.as_object().cloned(),
    }
}

fn payload(kind: &str, fields: &Value) -> Value {
    json!({ "type": kind, "schema": 4, "t": "00000000100aa", "fields": fields })
}

fn area_rec(id: &str, order: &str) -> Record {
    let fields =
        json!({ "name": id, "kind": "area", "order": order, "color": "green", "deletedAt": null });
    rec(id, id, &payload("list", &fields))
}

fn in_area(id: &str, order: &str, parent: &str, extra: &Value) -> Record {
    let mut fields = json!({ "name": id, "order": order, "parent": parent, "deletedAt": null });
    for (k, v) in extra.as_object().unwrap() {
        fields[k] = v.clone();
    }
    rec(id, id, &payload("list", &fields))
}

fn task(id: &str, list: &str, order: &str, extra: &Value) -> Record {
    let mut fields = json!({ "kind": "task", "title": id, "order": order });
    for (k, v) in extra.as_object().unwrap() {
        fields[k] = v.clone();
    }
    rec(id, list, &payload("item", &fields))
}

fn cx() -> Cx {
    Cx {
        now: 1_765_796_400_000.0,
        today: "2026-12-15".into(),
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

fn page(records: Vec<Record>, id: &str) -> Option<AreaScreen> {
    page_with(records, &[], id)
}

fn page_with(records: Vec<Record>, spaces: &[SpaceInfo], id: &str) -> Option<AreaScreen> {
    page_look(records, spaces, id, &ListLook::default())
}

fn page_look(
    records: Vec<Record>,
    spaces: &[SpaceInfo],
    id: &str,
    look: &ListLook,
) -> Option<AreaScreen> {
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
    area::build(&view, &cx(), spaces, id, look)
}

fn board(records: Vec<Record>, id: &str, look: &ListLook) -> Option<AreaBoardScreen> {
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
    area::build_board(&view, &cx(), &[], id, look)
}

/// Each column's list, and its parts as `section: id:depth…` (`-` for no section).
fn columns(b: &AreaBoardScreen) -> Vec<(String, Vec<String>)> {
    b.columns
        .iter()
        .map(|c| {
            (
                c.id.clone(),
                c.columns
                    .iter()
                    .map(|p| {
                        let key = match &p.key {
                            ColumnKey::Section { id } => id.clone(),
                            _ => "-".to_owned(),
                        };
                        let rows: Vec<String> = p
                            .rows
                            .iter()
                            .map(|r| format!("{}:{}", r.task.id, r.depth))
                            .collect();
                        format!("{key}: {}", rows.join(" "))
                    })
                    .collect(),
            )
        })
        .collect()
}

/// Each part's list and its rows as `id:depth`.
fn parts(a: &AreaScreen) -> Vec<(String, Vec<String>)> {
    a.lists
        .iter()
        .map(|p| {
            (
                p.id.clone(),
                p.rows
                    .iter()
                    .map(|r| format!("{}:{}", r.task.id, r.depth))
                    .collect(),
            )
        })
        .collect()
}

// @feature:areas.page
#[test]
fn an_areas_page_has_its_lists_open_tasks_in_order_subtasks_under_them() {
    let a = page(
        vec![
            area_rec("home", "a"),
            in_area("garden", "b", "home", &json!({})),
            in_area("chores", "a", "home", &json!({ "color": "blue" })),
            in_area(
                "old",
                "c",
                "home",
                &json!({ "archivedAt": "2026-12-01T00:00:00.000Z" }),
            ),
            task(
                "t2",
                "chores",
                "b",
                &json!({ "pinnedAt": "2026-12-01T00:00:00.000Z" }),
            ),
            task("t1", "chores", "a", &json!({})),
            task("s1", "chores", "c", &json!({ "parent": "t1" })),
            task(
                "done",
                "chores",
                "d",
                &json!({ "completedAt": "2026-12-14T00:00:00.000Z" }),
            ),
            task("g1", "garden", "a", &json!({})),
            task("o1", "old", "a", &json!({})),
        ],
        "home",
    )
    .unwrap();
    assert_eq!(a.name, "home");
    assert_eq!(a.color.as_deref(), Some("green"));
    // In the sidebar's order (chores before garden), the archived list left out; a pinned task
    // keeps its place, a completed one isn't there.
    assert_eq!(
        parts(&a),
        vec![
            (
                "chores".into(),
                vec!["t1:0".into(), "s1:1".into(), "t2:0".into()]
            ),
            ("garden".into(), vec!["g1:0".into()]),
        ]
    );
    assert_eq!(a.lists[0].open, 2);
    assert_eq!(a.lists[0].color.as_deref(), Some("blue"));
}

// @feature:areas.page
#[test]
fn a_list_or_a_deleted_area_has_no_area_page() {
    let records = || {
        vec![
            area_rec("home", "a"),
            in_area("chores", "a", "home", &json!({})),
        ]
    };
    assert!(page(records(), "chores").is_none());
    assert!(page(records(), "nowhere").is_none());
    let mut gone = records();
    gone[0] = rec(
        "home",
        "home",
        &payload(
            "list",
            &json!({ "name": "home", "kind": "area", "order": "a", "deletedAt": "2026-12-01T00:00:00.000Z" }),
        ),
    );
    assert!(page(gone, "home").is_none());
}

// The shell asks for it as `{"screen":"area","id":…}`.
// @feature:areas.page
#[test]
fn the_area_screens_key() {
    let key: ScreenKey = serde_json::from_value(json!({ "screen": "area", "id": "home" })).unwrap();
    assert_eq!(
        key,
        ScreenKey::Area {
            id: "home".into(),
            look: ListLook::default(),
        }
    );
}

// With the Completed chip on (the area's look), each open task's completed subtasks show under
// it, and the area's own completed tasks in a Completed section; the chip counts both, and the
// completed subtasks of the area's own open tasks, on or off.
// @feature:areas.page
#[test]
fn the_completed_chip_shows_completed_subtasks_under_their_tasks_and_the_areas_own() {
    let at = json!({ "completedAt": "2026-12-14T00:00:00.000Z" });
    let records = || {
        vec![
            area_rec("home", "a"),
            in_area("chores", "a", "home", &json!({})),
            task("t1", "chores", "a", &json!({})),
            task("s1", "chores", "b", &json!({ "parent": "t1" })),
            task(
                "s2",
                "chores",
                "c",
                &json!({ "parent": "t1", "completedAt": "2026-12-14T00:00:00.000Z" }),
            ),
            task("done", "chores", "d", &at),
            task("own", "home", "a", &at),
            // The area's own open task's completed subtask counts too (`doneSubtasks`).
            task("o1", "home", "b", &json!({})),
            task(
                "o2",
                "home",
                "c",
                &json!({ "parent": "o1", "completedAt": "2026-12-14T00:00:00.000Z" }),
            ),
        ]
    };
    let off = page(records(), "home").unwrap();
    assert_eq!(off.done_mode, DoneMode::Off);
    assert_eq!(off.done_total, 3);
    assert!(off.done.is_empty());
    assert_eq!(
        parts(&off),
        vec![("chores".into(), vec!["t1:0".into(), "s1:1".into()])]
    );
    let look = ListLook {
        show_done: Some(true),
        done_section: Some(true),
        ..ListLook::default()
    };
    let on = page_look(records(), &[], "home", &look).unwrap();
    assert_eq!(on.done_mode, DoneMode::Section);
    assert_eq!(on.done_total, 3);
    assert_eq!(
        parts(&on),
        vec![(
            "chores".into(),
            vec!["t1:0".into(), "s1:1".into(), "s2:1".into()]
        )]
    );
    // Its open count stays the open tasks'.
    assert_eq!(on.lists[0].open, 1);
    let own: Vec<&str> = on.done.iter().map(|r| r.task.id.as_str()).collect();
    assert_eq!(own, ["own"]);
}

fn space(id: &str, role: SpaceRole, members: u32) -> SpaceInfo {
    serde_json::from_value(json!({ "id": id, "kind": "list", "role": "owner", "members": members }))
        .map(|s: SpaceInfo| SpaceInfo {
            role,
            kind: SpaceKind::List,
            ..s
        })
        .unwrap()
}

// Subtasks of subtasks sit deeper; an open subtask of a completed task, a parent stored empty
// (a top-level task), the area's icon.
// @feature:areas.page
#[test]
fn deeper_subtasks_nest_and_a_done_parents_subtask_is_left_out() {
    let a = page(
        vec![
            rec(
                "home",
                "home",
                &payload("list", &json!({ "name": "home", "kind": "area", "order": "a", "icon": "house", "deletedAt": null })),
            ),
            in_area("chores", "a", "home", &json!({})),
            task("t1", "chores", "a", &json!({})),
            task("s1", "chores", "b", &json!({ "parent": "t1" })),
            task("s2", "chores", "c", &json!({ "parent": "s1" })),
            task("gone", "chores", "d", &json!({ "completedAt": "2026-12-14T00:00:00.000Z" })),
            task("orphan", "chores", "e", &json!({ "parent": "gone" })),
            task("t2", "chores", "f", &json!({ "parent": "" })),
        ],
        "home",
    )
    .unwrap();
    assert_eq!(
        parts(&a),
        vec![(
            "chores".into(),
            vec!["t1:0".into(), "s1:1".into(), "s2:2".into(), "t2:0".into()]
        )]
    );
    assert_eq!(a.lists[0].open, 2);
    assert_ne!(
        a.icon,
        page(vec![area_rec("home", "a")], "home").unwrap().icon
    );
}

// As the web's sidebar: a list shared with the user alone (not theirs) isn't filed into the
// area; one with no area goes to the first area not shared with others.
// @feature:areas.page
#[test]
fn a_list_not_filed_goes_where_the_sidebar_puts_it() {
    let records = || {
        vec![
            area_rec("team", "a"),
            area_rec("home", "b"),
            rec(
                "loose",
                "loose",
                &payload(
                    "list",
                    &json!({ "name": "loose", "order": "c", "deletedAt": null }),
                ),
            ),
            rec(
                "theirs",
                "theirs",
                &payload(
                    "list",
                    &json!({ "name": "theirs", "order": "d", "deletedAt": null }),
                ),
            ),
        ]
    };
    let spaces = [
        space("team", SpaceRole::Owner, 3),
        space("theirs", SpaceRole::Editor, 2),
    ];
    let team = page_with(records(), &spaces, "team").unwrap();
    assert!(team.lists.is_empty());
    let home = page_with(records(), &spaces, "home").unwrap();
    assert_eq!(
        parts(&home)
            .into_iter()
            .map(|(id, _)| id)
            .collect::<Vec<_>>(),
        vec!["loose".to_owned()]
    );
}

// An archived area still has its page, without lists; a list from before areas with lists in
// it isn't an area.
// @feature:areas.page
#[test]
fn an_archived_area_is_empty_and_an_old_parent_list_is_no_area() {
    let archived = rec(
        "home",
        "home",
        &payload(
            "list",
            &json!({ "name": "home", "kind": "area", "order": "a", "archivedAt": "2026-12-01T00:00:00.000Z", "deletedAt": null }),
        ),
    );
    let a = page(
        vec![archived, in_area("chores", "a", "home", &json!({}))],
        "home",
    )
    .unwrap();
    assert!(a.lists.is_empty());
    let old = rec(
        "garden",
        "garden",
        &payload(
            "list",
            &json!({ "name": "garden", "order": "a", "deletedAt": null }),
        ),
    );
    assert!(
        page(
            vec![old, in_area("beds", "a", "garden", &json!({}))],
            "garden"
        )
        .is_none()
    );
}

// As the web's `listedList`: a list the user only watches (a viewer: someone's routine) isn't
// on the page, filed in the area or not.
// @feature:areas.page
#[test]
fn a_watched_list_is_left_out() {
    let records = vec![
        area_rec("home", "a"),
        in_area("chores", "a", "home", &json!({})),
        in_area("watched", "b", "home", &json!({})),
        rec(
            "loose",
            "loose",
            &payload(
                "list",
                &json!({ "name": "loose", "order": "c", "deletedAt": null }),
            ),
        ),
        task("w1", "watched", "a", &json!({})),
    ];
    let spaces = [
        space("watched", SpaceRole::Viewer, 2),
        space("loose", SpaceRole::Viewer, 2),
    ];
    let a = page_with(records, &spaces, "home").unwrap();
    assert_eq!(
        parts(&a).into_iter().map(|(id, _)| id).collect::<Vec<_>>(),
        vec!["chores".to_owned()]
    );
}

/// 2026-12-15 12:00 in Berlin.
const NOON: i64 = 1_797_332_400_000;

fn local(r: Record, rev: u64) -> LocalRecord {
    LocalRecord {
        id: r.id,
        space_id: r.space_id,
        key_id: "k1".into(),
        payload: r.payload,
        seq: 1,
        dirty: false,
        rev,
        synced: None,
        pending: None,
        sent: Vec::new(),
    }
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

/// The shown area page's parts.
fn shown_parts(core: &Core, key: &ScreenKey) -> Vec<(String, Vec<String>)> {
    match core.screen(key) {
        Some(Screen::Area(a)) => parts(a),
        other => panic!("{other:?}"),
    }
}

// Shown through the screens: a task moved into or out of one of its lists changes it; a task of
// a list in another area doesn't.
// @feature:areas.page
#[test]
fn the_shown_page_follows_its_lists_tasks_alone() {
    let key = ScreenKey::Area {
        id: "home".into(),
        look: ListLook::default(),
    };
    let records = vec![
        area_rec("home", "a"),
        area_rec("work", "b"),
        in_area("chores", "a", "home", &json!({})),
        in_area("desk", "a", "work", &json!({})),
        task("t1", "chores", "a", &json!({})),
        task("d1", "desk", "a", &json!({})),
    ];
    let mut core = showing(&key, records.into_iter().map(|r| local(r, 1)).collect());
    assert_eq!(
        shown_parts(&core, &key),
        [("chores".to_owned(), vec!["t1:0".to_owned()])]
    );
    // Out of the area's list: told, gone from the page.
    let out = changed(&mut core, local(task("t1", "desk", "b", &json!({})), 2));
    assert!(told(&out).contains(&key));
    assert_eq!(shown_parts(&core, &key), [("chores".to_owned(), vec![])]);
    // Into it: told, on the page.
    let out = changed(&mut core, local(task("d1", "chores", "a", &json!({})), 2));
    assert!(told(&out).contains(&key));
    assert_eq!(
        shown_parts(&core, &key),
        [("chores".to_owned(), vec!["d1:0".to_owned()])]
    );
    // A task in the other area's list: not told, the page as it was.
    let out = changed(
        &mut core,
        local(task("t1", "desk", "b", &json!({ "title": "Renamed" })), 3),
    );
    assert!(!told(&out).contains(&key));
    assert_eq!(
        shown_parts(&core, &key),
        [("chores".to_owned(), vec!["d1:0".to_owned()])]
    );
}

fn section(id: &str, list: &str, order: &str) -> Record {
    rec(
        id,
        list,
        &payload("section", &json!({ "name": id, "order": order })),
    )
}

fn board_records() -> Vec<Record> {
    vec![
        area_rec("work", "a"),
        in_area("site", "a", "work", &json!({})),
        section("design", "site", "a"),
        section("build", "site", "b"),
        section("later", "site", "c"),
        in_area("ops", "b", "work", &json!({})),
        in_area("quiet", "c", "work", &json!({})),
        task("mood", "site", "a", &json!({ "section": "design" })),
        task(
            "cms",
            "site",
            "b",
            &json!({ "section": "build", "title": "b-cms" }),
        ),
        task(
            "redirects",
            "site",
            "c",
            &json!({ "section": "build", "title": "a-redirects" }),
        ),
        task(
            "sub",
            "site",
            "d",
            &json!({ "parent": "cms", "section": "build" }),
        ),
        task("loose", "site", "e", &json!({})),
        task("cert", "ops", "a", &json!({})),
        task(
            "keys",
            "ops",
            "b",
            &json!({ "completedAt": "2026-12-14T00:00:00.000Z" }),
        ),
    ]
}

// An area's board (the web's `AreaBoardView`): a column per list in the sidebar's order, each
// with its sections inside (the tasks without one first, only while there are any; empty
// sections too), cards with their subtasks; nothing completed; a list without sections has its
// cards alone, one with nothing open an empty column.
// @feature:areas.board
#[test]
fn an_areas_board_has_a_column_per_list_with_its_sections_inside() {
    let b = board(board_records(), "work", &ListLook::default()).unwrap();
    assert_eq!(b.name, "work");
    assert_eq!(
        columns(&b),
        vec![
            (
                "site".into(),
                vec![
                    "-: loose:0".into(),
                    "design: mood:0".into(),
                    "build: cms:0 sub:1 redirects:0".into(),
                    "later: ".into(),
                ]
            ),
            ("ops".into(), vec!["-: cert:0".into()]),
            ("quiet".into(), vec![]),
        ]
    );
    let site = &b.columns[0];
    assert_eq!(site.open, 4);
    assert_eq!(site.sections.len(), 3);
    assert_eq!(site.columns[2].count, 2);
    assert!(b.columns[1].sections.is_empty());
    assert_eq!(b.columns[1].open, 1);
    // View options: no grouping to choose, no Completed column.
    assert!(b.options.groupings.is_empty());
    assert!(board(board_records(), "site", &ListLook::default()).is_none());
}

// The area's own routines are its board's first column (the web's `ListHabits` with the area,
// 3CA8rO8T): not its lists' routines, which are on their own pages; none while the filter's
// Types hides them. The board says its day, for their checks, and when that day ends.
// @feature:areas.board
#[test]
fn an_areas_own_routines_are_its_boards_first_column() {
    let routine = |id: &str, space: &str| {
        rec(
            id,
            space,
            &payload("habit", &json!({ "name": id, "order": "a" })),
        )
    };
    let mut records = board_records();
    records.push(routine("stretch", "work"));
    records.push(routine("water", "site"));
    let b = board(records.clone(), "work", &ListLook::default()).unwrap();
    assert_eq!(
        b.routines.iter().map(|r| r.id.as_str()).collect::<Vec<_>>(),
        ["stretch"]
    );
    assert_eq!(b.today, "2026-12-15");
    assert!(b.next_day_at.is_some_and(|at| at > 1_765_796_400_000));
    let json = serde_json::to_value(&b).unwrap();
    assert_eq!(json["routines"][0]["id"], "stretch");
    assert_eq!(json["today"], "2026-12-15");
    let hidden: ListLook = serde_json::from_value(json!({
        "filter": { "hiddenKinds": ["habit"] }
    }))
    .unwrap();
    assert!(board(records, "work", &hidden).unwrap().routines.is_empty());
    assert!(
        board(board_records(), "work", &ListLook::default())
            .unwrap()
            .routines
            .is_empty()
    );
}

// The area's sorting sorts each column's sections; its layout is the look's, else the record's.
// @feature:areas.board
#[test]
fn an_areas_board_sorts_as_the_area_and_its_layout_is_the_looks_or_the_records() {
    let look: ListLook = serde_json::from_value(json!({
        "layout": "board",
        "view": { "group": "section", "sort": "title", "dir": "asc" }
    }))
    .unwrap();
    let b = board(board_records(), "work", &look).unwrap();
    assert_eq!(
        columns(&b)[0].1[2],
        "build: redirects:0 cms:0 sub:1",
        "sorted by title"
    );
    let a = area::build(
        &project(
            board_records(),
            &ViewOptions {
                inbox_name: "Inbox",
                me: Some("u1"),
                watched: &IndexMap::new(),
                owners: &ListOwners::default(),
                german: false,
            },
        ),
        &cx(),
        &[],
        "work",
        &look,
    )
    .unwrap();
    assert_eq!(a.layout, Layout::Board);
    assert!(a.options.groupings.is_empty());
    // No look: the record's layout.
    let a = page(board_records(), "work").unwrap();
    assert_eq!(a.layout, Layout::List);
    let mut records = board_records();
    records[0] = rec(
        "work",
        "work",
        &payload(
            "list",
            &json!({ "name": "work", "kind": "area", "order": "a", "layout": "board" }),
        ),
    );
    assert_eq!(page(records, "work").unwrap().layout, Layout::Board);
}

// The shell asks for it as `{"screen":"areaBoard","id":…,"look":…}`; the area's page takes a look too.
// @feature:areas.board
#[test]
fn the_area_boards_key() {
    let key: ScreenKey = serde_json::from_value(
        json!({ "screen": "areaBoard", "id": "work", "look": { "layout": "board" } }),
    )
    .unwrap();
    let ScreenKey::AreaBoard { id, look } = key else {
        panic!("{key:?}")
    };
    assert_eq!(id, "work");
    assert_eq!(look.layout, Some(Layout::Board));
    let key: ScreenKey = serde_json::from_value(
        json!({ "screen": "area", "id": "work", "look": { "layout": "board" } }),
    )
    .unwrap();
    assert!(matches!(key, ScreenKey::Area { look, .. } if look.layout == Some(Layout::Board)));
}

// Shown through the screens: a task added to one of its lists changes the board.
// @feature:areas.board
#[test]
fn the_shown_board_follows_its_lists_tasks() {
    let key = ScreenKey::AreaBoard {
        id: "work".into(),
        look: ListLook::default(),
    };
    let mut core = showing(
        &key,
        board_records().into_iter().map(|r| local(r, 1)).collect(),
    );
    let ops = |core: &Core| match core.screen(&key) {
        Some(Screen::AreaBoard(b)) => columns(b)[1].1.clone(),
        other => panic!("{other:?}"),
    };
    assert_eq!(ops(&core), ["-: cert:0"]);
    let out = changed(&mut core, local(task("new", "ops", "c", &json!({})), 2));
    assert!(told(&out).contains(&key));
    assert_eq!(ops(&core), ["-: cert:0 new:0"]);
}

// A column carries at most `COLUMN_CARDS` cards, the first in order (subtasks go with their
// card), the cut part keeping its whole count and the parts after it left out; `more` says
// how many cards stayed in the list. A column under the cap carries them all.
// @feature:areas.board
#[test]
fn an_areas_board_column_carries_its_first_cards_and_counts_the_rest() {
    let cap = area::COLUMN_CARDS;
    let mut records = board_records();
    // ops: cap + 5 cards in no section, the first with a subtask, then a section of 3.
    records.push(section("next", "ops", "a"));
    for i in 0..cap + 5 {
        records.push(task(
            &format!("o{i:03}"),
            "ops",
            &format!("c{i:03}"),
            &json!({}),
        ));
    }
    records.push(task("osub", "ops", "d", &json!({ "parent": "o000" })));
    for i in 0..3 {
        records.push(task(
            &format!("n{i}"),
            "ops",
            &format!("e{i}"),
            &json!({ "section": "next" }),
        ));
    }
    let b = board(records, "work", &ListLook::default()).unwrap();
    let ops = &b.columns[1];
    assert_eq!(ops.columns.len(), 1, "the section past the cap is left out");
    let part = &ops.columns[0];
    let cards: Vec<&str> = part
        .rows
        .iter()
        .filter(|r| r.depth == 0)
        .map(|r| r.task.id.as_str())
        .collect();
    assert_eq!(cards.len(), cap);
    assert_eq!(cards[0], "cert");
    assert_eq!(part.rows[2].task.id, "osub", "a subtask goes with its card");
    assert_eq!(
        part.count,
        u32::try_from(cap + 6).unwrap(),
        "the whole count"
    );
    assert_eq!(ops.more, 6 + 3);
    assert_eq!(ops.open, u32::try_from(cap + 6 + 3).unwrap());
    // Under the cap: all of them, nothing more.
    assert_eq!(b.columns[0].more, 0);
    assert_eq!(b.columns[0].columns.len(), 4);
}

/// A task let go beside a card of an area's board is added from the area, in that card's list (as
/// on the area's page): an area has no list on screen for the card to be a place in.
#[test]
fn an_areas_board_has_no_place_in_one_list() {
    let records = vec![
        area_rec("work", "a0"),
        in_area("site", "a1", "work", &json!({})),
        task("t", "site", "a0", &json!({})),
    ];
    let b = board(records, "work", &ListLook::default()).unwrap();
    assert_eq!(columns(&b), [("site".into(), vec!["-: t:0".to_owned()])]);
    assert!(!b.columns[0].columns[0].rows[0].plus);
}
