//! What a board's cards show below their title (View options' Cards show, the web's
//! `ViewConfig['card']` and `TaskRow.svelte`'s `has(part)`): on a list's board, its Completed
//! column, an area's and a smart view's.
#![cfg(feature = "screens")]
#![expect(clippy::unwrap_used, reason = "tests: a panic fails the test")]

use ensydo_core::screens::list::ListLook;
use ensydo_core::screens::row::TaskRow;
use ensydo_core::screens::smart_board::{self, SmartOf};
use ensydo_core::screens::zone::Tz;
use ensydo_core::screens::{Cx, Language, area, board};
use ensydo_kernel::view::{Record, ViewData, ViewOptions, project};
use indexmap::IndexMap;
use serde_json::{Value, json};

/// A record's payload: its fields under its type.
fn payload(p: &Value) -> Option<serde_json::Map<String, Value>> {
    let mut fields = p.as_object().cloned()?;
    let kind = fields.remove("type")?;
    json!({ "type": kind, "schema": 4, "t": "00000000100aa", "fields": fields })
        .as_object()
        .cloned()
}

/// A list in an area with a task that has everything, its subtask and a completed task.
fn view() -> ViewData {
    let rec = |id: &str, space: &str, p: Value| Record {
        id: id.into(),
        space_id: space.into(),
        payload: payload(&p),
    };
    let full = |title: &str, order: &str| {
        json!({
            "type": "item", "kind": "task", "title": title, "body": "About it", "order": order,
            "start": { "date": "2026-12-15", "time": null },
            "tags": ["home"], "assignee": "u2",
            "checklist": {
                "c1": { "fields": { "text": "One", "done": true, "order": "a" } },
                "c2": { "fields": { "text": "Two", "done": false, "order": "b" } },
            },
            "attachments": { "f1": { "fields": { "name": "a.pdf", "size": 1, "addedAt": "1" } } },
        })
    };
    let comment = |id: &str, item: &str| {
        rec(
            id,
            "l",
            json!({
                "type": "comment", "item": item, "body": "Hi", "author": "u2",
                "createdAt": "2026-12-14T12:00:00.000Z"
            }),
        )
    };
    let mut sub = full("Sub", "b");
    sub["parent"] = json!("t1");
    let mut done = full("Done", "c");
    done["completedAt"] = json!("2026-12-14T00:00:00.000Z");
    let watched = IndexMap::new();
    project(
        vec![
            rec(
                "area",
                "area",
                json!({ "type": "list", "kind": "area", "name": "Home", "order": "a" }),
            ),
            rec(
                "l",
                "l",
                json!({ "type": "list", "name": "List", "order": "a", "parent": "area" }),
            ),
            rec("t1", "l", full("Task", "a")),
            rec("t2", "l", sub),
            rec("t3", "l", done),
            comment("k1", "t1"),
            comment("k2", "t2"),
            comment("k3", "t3"),
        ],
        &ViewOptions {
            inbox_name: "Inbox",
            me: Some("u1"),
            watched: &watched,
        },
    )
}

fn cx() -> Cx {
    Cx {
        now: 1_781_000_000_000.0,
        today: "2026-12-15".into(),
        tz: Tz::named("Europe/Berlin"),
        me: Some("u1".into()),
        inbox_name: "Inbox".into(),
        language: Language::default(),
        week_start: 1,
        email: None,
    }
}

fn look(group: &str, card: &Value) -> ListLook {
    let mut view = json!({ "group": group, "sort": "manual", "dir": "asc" });
    if !card.is_null() {
        view["card"] = card.clone();
    }
    ListLook {
        view: Some(serde_json::from_value(view).unwrap()),
        ..ListLook::default()
    }
}

/// The parts a row still has, as the menu names them.
fn shown(r: &TaskRow) -> Vec<&'static str> {
    let mut out = Vec::new();
    if r.when.is_some() {
        out.push("date");
    }
    if !r.tags.is_empty() && r.tag_color.is_some() {
        out.push("tags");
    }
    if r.assignee.is_some() {
        out.push("people");
    }
    let marks = [r.comments > 0, r.unread > 0, r.attachments > 0, r.has_notes];
    assert!(marks.iter().all(|m| *m == marks[0]), "{r:?}");
    if marks[0] {
        out.push("counts");
    }
    out
}

fn progress(r: &TaskRow) -> Option<(u32, u32)> {
    r.progress.as_ref().map(|p| (p.done, p.total))
}

// @feature:views.options
#[test]
fn a_boards_cards_show_only_the_parts_chosen() {
    let v = view();
    for (card, want) in [
        (Value::Null, vec!["date", "tags", "people", "counts"]),
        (json!(["date"]), vec!["date"]),
        (json!(["tags"]), vec!["tags"]),
        (json!(["people"]), vec!["people"]),
        (json!(["counts"]), vec!["counts"]),
        (json!([]), vec![]),
    ] {
        let s = board::build(&v, &cx(), "l", &look("section", &card)).unwrap();
        let rows: Vec<_> = s.columns.iter().flat_map(|c| &c.rows).collect();
        assert_eq!(rows.len(), 2, "the card and its subtask");
        for r in &rows {
            assert_eq!(shown(&r.task), want, "{card} {}", r.task.title);
        }
        assert_eq!(s.done.len(), 1);
        assert_eq!(shown(&s.done[0]), want, "{card} in the Completed column");
        // The subtasks' count stays without the checklist's.
        let counts = want.contains(&"counts");
        assert_eq!(
            progress(&rows[0].task),
            Some(if counts { (1, 3) } else { (0, 1) })
        );
        assert_eq!(progress(&rows[1].task), counts.then_some((1, 2)));
    }
}

// @feature:views.options
#[test]
fn an_areas_and_a_smart_views_boards_follow_it_too() {
    let v = view();
    let only = look("section", &json!(["tags"]));
    let a = area::build_board(&v, &cx(), &[], "area", &only).unwrap();
    let rows: Vec<_> = a
        .columns
        .iter()
        .flat_map(|l| &l.columns)
        .flat_map(|c| &c.rows)
        .collect();
    assert_eq!(rows.len(), 2);
    assert!(rows.iter().all(|r| shown(&r.task) == ["tags"]));

    let s = smart_board::build(
        &v,
        &cx(),
        &SmartOf::Today,
        &look("list", &json!(["people"])),
    )
    .unwrap();
    let rows: Vec<_> = s.columns.iter().flat_map(|c| &c.rows).collect();
    assert!(!rows.is_empty());
    assert!(rows.iter().all(|r| shown(&r.task) == ["people"]));
    assert_eq!(s.options.view.card, only_people());
}

fn only_people() -> Option<ensydo_core::screens::arrange::CardParts> {
    serde_json::from_value(json!(["people"])).ok()
}
