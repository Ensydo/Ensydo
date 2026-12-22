//! The page filter (F, `fuzzy.ts`, `filter.svelte.ts` `TaskFilter.shown`): what's typed narrows a
//! list, Today, Upcoming and the views to the tasks matching it, sent in the look's
//! `filter.query`; and `fixtures/page-filter.fixture.json`, written by
//! `apps/web/src/lib/rust-page-filter-fixtures.test.ts` from the web's own `fuzzyMatches`.
#![cfg(feature = "screens")]
#![expect(clippy::unwrap_used, reason = "tests: a panic fails the test")]

use ensydo_core::screens::list::{self, ListLook, ListScreen};
use ensydo_core::screens::list_filter::{ListFilter, PageQuery, fold};
use ensydo_core::screens::views::{self, ViewKind};
use ensydo_core::screens::zone::Tz;
use ensydo_core::screens::{Cx, ScreenKey, today, upcoming};
use ensydo_kernel::view::{Record, ViewData, ViewOptions, project};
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

fn item(id: &str, fields: &Value) -> Record {
    let mut f = json!({ "kind": "task", "title": id, "order": id });
    if let (Some(f), Some(e)) = (f.as_object_mut(), fields.as_object()) {
        f.extend(e.clone());
    }
    record("item", id, "l", &f)
}

fn view(records: Vec<Record>) -> ViewData {
    let watched = IndexMap::new();
    project(
        records,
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
        language: ensydo_core::screens::Language::default(),
        week_start: 1,
        email: None,
    }
}

fn sample() -> ViewData {
    let today = json!({ "date": "2026-12-15", "time": null });
    let soon = json!({ "date": "2026-12-17", "time": null });
    view(vec![
        record(
            "list",
            "l",
            "l",
            &json!({ "name": "L", "inbox": false, "order": "a0", "deletedAt": null }),
        ),
        item("w", &json!({ "title": "Write report", "start": today })),
        item(
            "c",
            &json!({ "title": "Café Müller", "body": "Bring the Ölkanne", "start": soon }),
        ),
        item(
            "t",
            &json!({ "title": "Call mum", "tags": ["Family/Mother"] }),
        ),
        item("p", &json!({ "title": "Plan trip" })),
        item("s", &json!({ "title": "Book hotel", "parent": "p" })),
    ])
}

fn look(query: &str) -> ListLook {
    ListLook {
        filter: Some(ListFilter {
            query: query.into(),
            ..ListFilter::default()
        }),
        ..ListLook::default()
    }
}

fn ids(s: &ListScreen) -> Vec<&str> {
    s.rows.iter().map(|r| r.task.id.as_str()).collect()
}

fn list_ids(v: &ViewData, query: &str) -> Vec<String> {
    let s = list::build(v, &cx(), "l", &look(query)).unwrap();
    ids(&s).into_iter().map(str::to_owned).collect()
}

#[test]
fn the_title_matches_loosely() {
    let v = sample();
    assert_eq!(list_ids(&v, "rpt"), ["w"]);
    assert_eq!(list_ids(&v, "wrt rep"), ["w"]);
    // Out of order doesn't.
    assert!(list_ids(&v, "tw").is_empty());
}

#[test]
fn every_word_must_match() {
    let v = sample();
    assert_eq!(list_ids(&v, "call mum"), ["t"]);
    assert!(list_ids(&v, "call report").is_empty());
}

#[test]
fn the_description_and_tags_match_as_written() {
    let v = sample();
    assert_eq!(list_ids(&v, "olkanne"), ["c"]);
    assert_eq!(list_ids(&v, "mother"), ["t"]);
    // Not loosely: the letters in order aren't enough outside the title.
    assert!(list_ids(&v, "olknne").is_empty());
    // A word doesn't run from the description into a tag.
    assert!(list_ids(&v, "ölkannefamily").is_empty());
}

#[test]
fn case_and_accents_are_ignored() {
    let v = sample();
    assert_eq!(list_ids(&v, "CAFE muller"), ["c"]);
    assert_eq!(list_ids(&v, "café"), ["c"]);
    assert_eq!(fold("Café ÖL"), "cafe ol");
    assert_eq!(fold("ΣΑΣ"), "σας");
}

#[test]
fn a_matching_subtask_keeps_its_parent() {
    let v = sample();
    assert_eq!(list_ids(&v, "hotel"), ["p", "s"]);
    // The parent matching alone shows without the subtask.
    assert_eq!(list_ids(&v, "trip"), ["p"]);
}

#[test]
fn nothing_typed_filters_nothing() {
    let v = sample();
    let all = list_ids(&v, "");
    assert_eq!(all.len(), 5);
    assert_eq!(list_ids(&v, "  "), all);
    assert!(ListFilter::default().is_empty());
    assert!(
        ListFilter {
            query: " \t".into(),
            ..ListFilter::default()
        }
        .is_empty()
    );
    // Typing isn't a chip: Reset doesn't show for it.
    let s = list::build(&v, &cx(), "l", &look("rpt")).unwrap();
    assert!(!s.filters.active);
}

#[test]
fn the_query_rides_in_the_screen_key() {
    let key = ScreenKey::List {
        id: "l".into(),
        look: look("rpt"),
    };
    let json = serde_json::to_value(&key).unwrap();
    assert_eq!(
        json,
        json!({ "screen": "list", "id": "l", "look": { "filter": { "query": "rpt" } } })
    );
    let back: ScreenKey = serde_json::from_value(json).unwrap();
    assert_eq!(back, key);
    // Empty: left out.
    let empty = serde_json::to_value(look("")).unwrap();
    assert_eq!(empty, json!({ "filter": {} }));
}

#[test]
fn today_upcoming_and_the_views_take_it_too() {
    let v = sample();
    let people = |_: &str| None;
    let t = today::build(&v, &cx(), &people, &look("zzz"));
    assert!(t.groups.iter().all(|g| g.rows.is_empty()) && t.overdue.is_empty());
    let t = today::build(&v, &cx(), &people, &look("rpt"));
    let rows: Vec<&str> = t
        .groups
        .iter()
        .flat_map(|g| g.rows.iter().map(|r| r.id.as_str()))
        .collect();
    assert_eq!(rows, ["w"]);

    let u = upcoming::build(&v, &cx(), &look("muller"));
    let rows: Vec<&str> = u
        .groups
        .iter()
        .flat_map(|g| g.rows.iter().map(|r| r.id.as_str()))
        .collect();
    assert_eq!(rows, ["c"]);

    let a = views::build(&v, &cx(), &ViewKind::Anytime, &look("hotel")).unwrap();
    let mut rows: Vec<&str> = a
        .groups
        .iter()
        .flat_map(|g| g.rows.iter().map(|r| r.id.as_str()))
        .collect();
    rows.sort_unstable();
    assert_eq!(rows, ["p", "s"]);
}

#[test]
fn matches_as_the_web_does() {
    let cases: Vec<Value> =
        serde_json::from_str(include_str!("../fixtures/page-filter.fixture.json")).unwrap();
    assert!(!cases.is_empty());
    for c in cases {
        let query = c["query"].as_str().unwrap();
        let title = c["title"].as_str().unwrap();
        let rest: Vec<&str> = c["rest"]
            .as_array()
            .unwrap()
            .iter()
            .map(|r| r.as_str().unwrap())
            .collect();
        assert_eq!(
            PageQuery::new(query).texts_match(title, rest.iter().copied()),
            c["matches"].as_bool().unwrap(),
            "{c}"
        );
        assert_eq!(fold(title), c["folded"].as_str().unwrap(), "{c}");
    }
}

#[test]
fn a_matching_subtask_off_the_screen_keeps_its_parent_on_today() {
    // As the web's `TaskFilter.shown`: every task is matched, so "hotel" keeps today's "Plan
    // trip" though its undated subtask isn't on Today.
    let today = json!({ "date": "2026-12-15", "time": null });
    let v = view(vec![
        record(
            "list",
            "l",
            "l",
            &json!({ "name": "L", "inbox": false, "order": "a0", "deletedAt": null }),
        ),
        item("p", &json!({ "title": "Plan trip", "start": today })),
        item("s", &json!({ "title": "Book hotel", "parent": "p" })),
    ]);
    let t = today::build(&v, &cx(), &|_: &str| None, &look("hotel"));
    let rows: Vec<&str> = t
        .groups
        .iter()
        .flat_map(|g| g.rows.iter().map(|r| r.id.as_str()))
        .collect();
    assert_eq!(rows, ["p"]);
}

fn added(query: &str, ids: &[&str]) -> ListLook {
    let mut l = look(query);
    if let Some(f) = l.filter.as_mut() {
        f.added = ids.iter().map(|i| (*i).to_owned()).collect();
    }
    l
}

#[test]
fn a_task_added_while_filtering_stays_shown() {
    // As the web's `TaskFilter.added` (OLyuWU5R): a task written under the filter doesn't
    // vanish as it's saved.
    let v = sample();
    let s = list::build(&v, &cx(), "l", &added("rpt", &["t"])).unwrap();
    assert_eq!(ids(&s), ["t", "w"]);
    // A subtask added keeps its parent.
    let s = list::build(&v, &cx(), "l", &added("zzz", &["s"])).unwrap();
    assert_eq!(ids(&s), ["p", "s"]);
    // On Today too (only what Today shows: the filter keeps, it doesn't pick).
    let t = today::build(&v, &cx(), &|_: &str| None, &added("zzz", &["w", "t"]));
    let rows: Vec<&str> = t
        .groups
        .iter()
        .flat_map(|g| g.rows.iter().map(|r| r.id.as_str()))
        .collect();
    assert_eq!(rows, ["w"]);
    // And on the views.
    let a = views::build(&v, &cx(), &ViewKind::Anytime, &added("zzz", &["t"])).unwrap();
    let rows: Vec<&str> = a
        .groups
        .iter()
        .flat_map(|g| g.rows.iter().map(|r| r.id.as_str()))
        .collect();
    assert_eq!(rows, ["t"]);
}

#[test]
fn added_alone_filters_nothing() {
    let v = sample();
    let f = ListFilter {
        added: ["w".to_owned()].into(),
        ..ListFilter::default()
    };
    assert!(f.is_empty());
    let s = list::build(&v, &cx(), "l", &added("", &["w"])).unwrap();
    assert_eq!(ids(&s).len(), 5);
}

#[test]
fn what_was_added_rides_in_the_key() {
    let key = ScreenKey::Today {
        look: added("rpt", &["t", "c"]),
    };
    let json = serde_json::to_value(&key).unwrap();
    assert_eq!(
        json,
        json!({ "screen": "today", "look": { "filter": { "query": "rpt", "added": ["c", "t"] } } })
    );
    let back: ScreenKey = serde_json::from_value(json).unwrap();
    assert_eq!(back, key);
}
