//! An area's page: its lists in the sidebar's order, each with its open top-level tasks in their
//! order and their open subtasks under them (the web's `SublistSections.svelte`).
#![cfg(feature = "screens")]
#![expect(clippy::unwrap_used, clippy::indexing_slicing, reason = "tests")]

use ensydo_core::screens::area::{self, AreaScreen};
use ensydo_core::screens::zone::Tz;
use ensydo_core::screens::{Cx, Language, ScreenKey};
use ensydo_kernel::view::{Record, ViewOptions, project};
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
    }
}

fn page(records: Vec<Record>, id: &str) -> Option<AreaScreen> {
    page_with(records, &[], id)
}

fn page_with(records: Vec<Record>, spaces: &[SpaceInfo], id: &str) -> Option<AreaScreen> {
    let watched = IndexMap::new();
    let view = project(
        records,
        &ViewOptions {
            inbox_name: "Inbox",
            me: Some("u1"),
            watched: &watched,
        },
    );
    area::build(&view, &cx(), spaces, id)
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
    assert_eq!(key, ScreenKey::Area { id: "home".into() });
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
