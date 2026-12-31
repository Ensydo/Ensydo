//! The tag sheet's screen (wACw0oRv): every tag once, ticked when all the tasks have it, with
//! `count/total` when some do; the ones on at the start stay on top (the web's `TagSheet.svelte`
//! and `tagPicks`).
#![cfg(feature = "screens")]

use ensydo_core::screens::settings::tag_rows;
use ensydo_core::screens::tag_picker::{self, TagPicker};
use ensydo_kernel::view::{ListOwners, Record, ViewData, ViewOptions, project};
use indexmap::IndexMap;
use serde_json::{Value, json};

fn record(kind: &str, id: &str, space: &str, fields: &Value) -> Record {
    Record {
        id: id.into(),
        space_id: space.into(),
        payload: json!({ "type": kind, "schema": 4, "t": "00000000100aa", "fields": fields })
            .as_object()
            .cloned(),
    }
}

fn item(id: &str, tags: &Value) -> Record {
    record(
        "item",
        id,
        "l1",
        &json!({ "kind": "task", "title": id, "order": id, "tags": tags }),
    )
}

fn view(extra: Vec<Record>) -> ViewData {
    let watched = IndexMap::new();
    let mut records = vec![
        record(
            "list",
            "l1",
            "l1",
            &json!({ "name": "l1", "inbox": false, "order": "a0" }),
        ),
        item("a", &json!(["Work", "home"])),
        item("b", &json!(["work"])),
        item("c", &json!(["errand"])),
    ];
    records.extend(extra);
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

fn sheet(v: &ViewData, ids: &[&str], query: &str, first: Option<&[String]>) -> TagPicker {
    let ids: Vec<String> = ids.iter().map(|s| (*s).to_owned()).collect();
    let known = tag_rows(v, None);
    tag_picker::build(v, None, &known, &ids, query, first, ids.len() > 1)
}

fn shown(p: &TagPicker) -> Vec<(String, bool, Option<String>, Option<bool>)> {
    p.rows
        .iter()
        .map(|r| (r.tag.clone(), r.on, r.trail.clone(), r.add))
        .collect()
}

#[test]
fn the_tags_on_come_first_then_the_others_by_name() {
    let p = sheet(&view(vec![]), &["a", "b"], "", None);
    assert_eq!(p.ids, vec!["a".to_owned(), "b".to_owned()]);
    assert_eq!(p.first, vec!["Work".to_owned(), "home".to_owned()]);
    assert_eq!(
        shown(&p),
        vec![
            // Both have it (in two spellings): ticked, a tap removes it.
            ("Work".into(), true, None, Some(false)),
            // One of two: a tap adds it to the other.
            ("home".into(), false, Some("1/2".into()), Some(true)),
            ("errand".into(), false, None, Some(true)),
        ]
    );
    assert!(p.rows.iter().all(|r| !r.color.is_empty()));
}

#[test]
fn the_first_ones_stay_on_top_after_a_change() {
    let v = view(vec![]);
    let first = vec!["errand".to_owned()];
    let p = sheet(&v, &["a"], "", Some(&first));
    assert_eq!(p.rows[0].tag, "errand");
    assert_eq!(p.first, first);
}

#[test]
fn typing_filters_and_offers_a_new_tag() {
    let v = view(vec![]);
    let p = sheet(&v, &["a"], "  #WO  ", None);
    assert_eq!(p.typed, "WO");
    assert_eq!(p.rows.len(), 1);
    assert_eq!(p.rows[0].tag, "Work");
    assert!(p.can_create);
    let p = sheet(&v, &["a"], "work", None);
    assert!(!p.can_create);
    let p = sheet(&v, &["a"], "new  tag", None);
    assert_eq!(p.typed, "new-tag");
    assert!(p.rows.is_empty());
    assert!(p.can_create);
}

#[test]
fn one_full_task_takes_no_other_tag_but_can_lose_one() {
    let full: Vec<String> = (0..20).map(|i| format!("t{i}")).collect();
    let v = view(vec![item("f", &json!(full))]);
    let p = sheet(&v, &["f"], "", None);
    assert!(p.rows.iter().filter(|r| r.on).all(|r| r.add == Some(false)));
    assert!(p.rows.iter().filter(|r| !r.on).all(|r| r.add.is_none()));
    assert!(!sheet(&v, &["f"], "brand-new", None).can_create);
}

#[test]
fn a_picked_colour_holds_for_a_tag_no_longer_in_use() {
    let v = view(vec![]);
    let fields = json!({ "tagColors": { "gone": "teal" } });
    let first = vec!["gone".to_owned()];
    let ids = vec!["c".to_owned()];
    let p = tag_picker::build(
        &v,
        fields.as_object(),
        &tag_rows(&v, None),
        &ids,
        "",
        Some(&first),
        false,
    );
    assert_eq!(p.rows.first().map(|r| r.color.as_str()), Some("teal"));
}

#[test]
fn the_selection_adds_to_those_with_room() {
    let full: Vec<String> = (0..20).map(|i| format!("t{i}")).collect();
    let v = view(vec![item("f", &json!(full))]);
    let ids = vec!["f".to_owned()];
    let p = tag_picker::build(&v, None, &tag_rows(&v, None), &ids, "x", None, true);
    assert!(p.can_create);
}

/// A new task's card (no task yet): its picked tags are on, the ones in use offered (Xy5okTUc).
#[test]
fn a_new_tasks_card_has_the_sheet_of_its_picked_tags() {
    let v = view(vec![]);
    let picked = vec!["home".to_owned()];
    let p = tag_picker::build_draft(None, &tag_rows(&v, None), &picked, "", None);
    assert!(p.ids.is_empty());
    assert_eq!(p.first, picked);
    let on = |tag: &str| {
        p.rows
            .iter()
            .find(|r| r.tag.eq_ignore_ascii_case(tag))
            .map(|r| r.on)
    };
    assert_eq!(on("home"), Some(true));
    assert_eq!(on("errand"), Some(false));
}
