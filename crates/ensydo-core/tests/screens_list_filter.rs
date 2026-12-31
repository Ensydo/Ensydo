//! A list's filter chips (`TagFilterBar.svelte`, `filter.svelte.ts` `TaskFilter.shown`): what
//! each chip offers and the tasks a choice keeps.
#![cfg(feature = "screens")]
#![expect(clippy::unwrap_used, reason = "tests: a panic fails the test")]

use ensydo_core::screens::Cx;
use ensydo_core::screens::list::{self, ListScreen};
use ensydo_core::screens::list_filter::{ChipPick, FilterPick, KindsChip, ListFilter};
use ensydo_core::screens::zone::Tz;
use ensydo_kernel::view::{ListOwners, Record, ViewData, ViewOptions, project};
use indexmap::IndexMap;
use serde_json::{Value, json};

fn rec(id: &str, space: &str, payload: &Value) -> Record {
    Record {
        id: id.into(),
        space_id: space.into(),
        payload: payload.as_object().cloned(),
    }
}

fn record(kind: &str, id: &str, space: &str, fields: &Value) -> Record {
    rec(
        id,
        space,
        &json!({ "type": kind, "schema": 4, "t": "00000000100aa", "fields": fields }),
    )
}

fn the_list(id: &str, extra: &Value) -> Record {
    let mut f = json!({ "name": id, "inbox": id == "inbox", "order": "a0", "deletedAt": null });
    if let (Some(f), Some(e)) = (f.as_object_mut(), extra.as_object()) {
        f.extend(e.clone());
    }
    record("list", id, id, &f)
}

fn item(id: &str, list: &str, fields: &Value) -> Record {
    let mut f = json!({ "kind": "task", "title": id, "order": id });
    if let (Some(f), Some(e)) = (f.as_object_mut(), fields.as_object()) {
        f.extend(e.clone());
    }
    record("item", id, list, &f)
}

fn view(records: Vec<Record>) -> ViewData {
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

fn cx() -> Cx {
    let tz = Tz::named("Europe/Berlin");
    Cx {
        now: 1_781_000_000_000.0,
        today: "2026-12-15".into(),
        tz,
        me: Some("u1".into()),
        inbox_name: "Inbox".into(),
        language: ensydo_core::screens::Language::default(),
        week_start: 1,
        email: None,
        people: std::sync::Arc::default(),
        emails: std::sync::Arc::default(),
    }
}

fn ids(s: &ListScreen) -> Vec<String> {
    s.rows.iter().map(|r| r.task.id.clone()).collect()
}

fn build(v: &ViewData, filter: ListFilter) -> ListScreen {
    let look = list::ListLook {
        filter: Some(filter),
        ..list::ListLook::default()
    };
    list::build(v, &cx(), "l", &look).unwrap()
}

fn sample() -> ViewData {
    view(vec![
        the_list("l", &json!({})),
        item("a", "l", &json!({ "tags": ["work"], "assignee": "u1" })),
        item(
            "b",
            "l",
            &json!({ "tags": ["work/meeting", "home"], "assignee": "u2" }),
        ),
        item("c", "l", &json!({ "kind": "note", "tags": ["home"] })),
        item("d", "l", &json!({})),
        item(
            "e",
            "l",
            &json!({ "parent": "d", "tags": ["errand"], "assignee": "u2" }),
        ),
        item("f", "l", &json!({ "tags": ["work"], "completedAt": 1 })),
    ])
}

#[test]
fn the_chips_offer_the_open_tasks_tags_people_and_kinds() {
    let v = sample();
    let s = list::build(&v, &cx(), "l", &list::ListLook::default()).unwrap();
    let f = &s.filters;
    let tags: Vec<(&str, u32)> = f.tags.iter().map(|t| (t.tag.as_str(), t.count)).collect();
    // A parent tag counts the tasks inside it; completed tasks aren't counted while hidden.
    assert_eq!(
        tags,
        [("errand", 1), ("home", 2), ("work", 2), ("work/meeting", 1)]
    );
    let people: Vec<(&str, bool, bool)> = f
        .assignees
        .iter()
        .map(|p| (p.id.as_str(), p.me, p.nobody))
        .collect();
    // The user first, nobody last.
    assert_eq!(
        people,
        [
            ("u1", true, false),
            ("u2", false, false),
            ("none", false, true)
        ]
    );
    let kinds: Vec<(&str, u32)> = f.kinds.iter().map(|k| (k.kind.as_str(), k.count)).collect();
    assert_eq!(kinds, [("task", 4), ("note", 1)]);
    assert!(!f.active);
    assert_eq!(f.tags_chip, None);
    assert_eq!(f.kinds_chip, None);
}

#[test]
fn a_tag_taken_in_keeps_the_tasks_with_it_or_one_inside_and_their_parents() {
    let v = sample();
    let mut filter = ListFilter::default();
    filter.tags.insert("work".into(), FilterPick::In);
    let s = build(&v, filter.clone());
    assert_eq!(ids(&s), ["a", "b"]);
    assert!(s.filters.active);
    assert_eq!(s.filters.tags_chip, Some(ChipPick { first: 2, more: 0 }));

    // A subtask that matches keeps its parent.
    filter.tags.clear();
    filter.tags.insert("errand".into(), FilterPick::In);
    assert_eq!(ids(&build(&v, filter.clone())), ["d", "e"]);

    // Left out: every task but those with it (or one inside it).
    filter.tags.clear();
    filter.tags.insert("work".into(), FilterPick::Out);
    assert_eq!(ids(&build(&v, filter)), ["c", "d", "e"]);
}

#[test]
fn people_and_nobody_are_taken_in_or_left_out() {
    let v = sample();
    let mut filter = ListFilter::default();
    filter.assignees.insert("u2".into(), FilterPick::In);
    assert_eq!(ids(&build(&v, filter.clone())), ["b", "d", "e"]);
    filter.assignees.insert("none".into(), FilterPick::In);
    let s = build(&v, filter.clone());
    assert_eq!(ids(&s), ["b", "c", "d", "e"]);
    assert_eq!(
        s.filters.assignees_chip,
        Some(ChipPick { first: 1, more: 1 })
    );
    filter.assignees.clear();
    filter.assignees.insert("u1".into(), FilterPick::Out);
    assert_eq!(ids(&build(&v, filter)), ["b", "c", "d", "e"]);
}

#[test]
fn hiding_a_kind_says_what_is_left() {
    let v = sample();
    let mut filter = ListFilter::default();
    filter.hidden_kinds.insert("note".into());
    let s = build(&v, filter.clone());
    assert_eq!(ids(&s), ["a", "b", "d", "e"]);
    assert_eq!(
        s.filters.kinds_chip,
        Some(KindsChip::Only {
            shown: "task".into()
        })
    );
    filter.hidden_kinds.insert("task".into());
    let s = build(&v, filter);
    assert!(ids(&s).is_empty());
    assert_eq!(s.filters.kinds_chip, Some(KindsChip::Nothing));
}

#[test]
fn a_chosen_tag_no_task_has_stays_offered_and_completed_ones_filter_too() {
    let v = sample();
    let mut filter = ListFilter::default();
    filter.tags.insert("gone".into(), FilterPick::Out);
    filter.tags.insert("work".into(), FilterPick::In);
    let look = list::ListLook {
        filter: Some(filter),
        show_done: Some(true),
        done_section: Some(true),
        ..list::ListLook::default()
    };
    let s = list::build(&v, &cx(), "l", &look).unwrap();
    let gone = s.filters.tags.iter().find(|t| t.tag == "gone").unwrap();
    assert_eq!((gone.count, gone.pick), (0, Some(FilterPick::Out)));
    assert_eq!(ids(&s), ["a", "b"]);
    let done: Vec<&str> = s.done.iter().map(|r| r.id.as_str()).collect();
    assert_eq!(done, ["f"]);
}

#[test]
fn the_filter_is_part_of_the_key_and_an_empty_one_is_left_out() {
    let mut filter = ListFilter::default();
    filter.tags.insert("work".into(), FilterPick::In);
    filter.assignees.insert("none".into(), FilterPick::Out);
    filter.hidden_kinds.insert("note".into());
    let look = list::ListLook {
        filter: Some(filter),
        ..list::ListLook::default()
    };
    let json = serde_json::to_value(&look).unwrap();
    assert_eq!(
        json,
        json!({ "filter": { "tags": { "work": "in" }, "assignees": { "none": "out" }, "hiddenKinds": ["note"] } })
    );
    assert_eq!(
        serde_json::from_value::<list::ListLook>(json).unwrap(),
        look
    );
    let empty: list::ListLook = serde_json::from_value(json!({ "filter": {} })).unwrap();
    assert_eq!(
        serde_json::to_value(empty.filter.unwrap()).unwrap(),
        json!({})
    );
}

#[test]
fn hidden_completed_tasks_stay_counted_and_progress_is_the_lists() {
    let v = sample();
    let plain = list::build(&v, &cx(), "l", &list::ListLook::default()).unwrap();
    let mut filter = ListFilter::default();
    filter.tags.insert("home".into(), FilterPick::In);
    let s = build(&v, filter);
    assert_eq!(ids(&s), ["b", "c"]);
    assert_eq!(s.done.len(), 1);
    assert_eq!(s.progress, plain.progress);
}

#[test]
fn a_chosen_tag_is_matched_by_its_key_and_offered_as_chosen() {
    let v = sample();
    let mut filter = ListFilter::default();
    filter.tags.insert("WORK".into(), FilterPick::In);
    let s = build(&v, filter);
    assert_eq!(ids(&s), ["a", "b"]);
    let work = s.filters.tags.iter().find(|t| t.tag == "WORK").unwrap();
    assert_eq!((work.count, work.pick), (2, Some(FilterPick::In)));
    assert!(!s.filters.tags.iter().any(|t| t.tag == "work"));
}

// @feature:habits.in-list
#[test]
fn a_lists_routines_show_above_its_tasks_and_the_types_chip_hides_them() {
    let v = view(vec![
        the_list("l", &json!({})),
        item("a", "l", &json!({})),
        record("habit", "r", "l", &json!({ "name": "Read" })),
    ]);
    let s = build(&v, ListFilter::default());
    assert_eq!(
        s.routines.iter().map(|r| r.id.as_str()).collect::<Vec<_>>(),
        ["r"]
    );
    // The day a routine's check checks in.
    assert_eq!(s.today, "2026-12-15");
    let kinds: Vec<(&str, u32)> = s
        .filters
        .kinds
        .iter()
        .map(|k| (k.kind.as_str(), k.count))
        .collect();
    assert_eq!(kinds, [("task", 1), ("habit", 1)]);
    let mut filter = ListFilter::default();
    filter.hidden_kinds.insert("habit".into());
    let s = build(&v, filter);
    assert!(s.routines.is_empty());
    assert_eq!(ids(&s), ["a"]);
    assert_eq!(
        s.filters.kinds_chip,
        Some(KindsChip::Only {
            shown: "task".into()
        })
    );
}
