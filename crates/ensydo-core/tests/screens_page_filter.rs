//! The page filter (F, `fuzzy.ts`, `filter.svelte.ts` `TaskFilter.shown`): what's typed narrows a
//! list, Today, Upcoming and the views to the tasks matching it, sent in the look's
//! `filter.query`; and `fixtures/page-filter.fixture.json`, written by
//! `apps/web/src/lib/rust-page-filter-fixtures.test.ts` from the web's own `fuzzyMatches`.
#![cfg(feature = "screens")]
#![expect(clippy::unwrap_used, reason = "tests: a panic fails the test")]

use ensydo_core::screens::list::{self, ListLook, ListScreen};
use ensydo_core::screens::list_filter::{FilterPick, ListFilter, ListFilters, PageQuery, fold};
use ensydo_core::screens::views::{self, ViewKind};
use ensydo_core::screens::zone::Tz;
use ensydo_core::screens::{Cx, ScreenKey, notes, smart_board, today, upcoming};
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
            owners: &ListOwners::default(),
            german: false,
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
        people: std::sync::Arc::default(),
        emails: std::sync::Arc::default(),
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

/// Tags and people chosen: one thing chosen per call.
fn chosen(tag: Option<(&str, FilterPick)>, who: Option<(&str, FilterPick)>) -> ListLook {
    ListLook {
        filter: Some(ListFilter {
            tags: tag.into_iter().map(|(t, p)| (t.to_owned(), p)).collect(),
            assignees: who.into_iter().map(|(w, p)| (w.to_owned(), p)).collect(),
            ..ListFilter::default()
        }),
        ..ListLook::default()
    }
}

fn tagged(day: &str) -> ViewData {
    let today = json!({ "date": day, "time": null });
    let done = json!("2026-12-15T09:00:00.000Z");
    view(vec![
        record(
            "list",
            "l",
            "l",
            &json!({ "name": "L", "inbox": false, "order": "a0", "deletedAt": null }),
        ),
        item(
            "a",
            &json!({ "tags": ["work/meeting"], "assignee": "u2", "start": today }),
        ),
        item("b", &json!({ "tags": ["home"], "start": today })),
        item("n", &json!({ "tags": ["home"], "start": today })),
        item(
            "d",
            &json!({ "tags": ["done"], "assignee": "u3", "start": today, "completedAt": done }),
        ),
    ])
}

fn offered(f: &ListFilters) -> (Vec<(&str, u32)>, Vec<&str>) {
    (
        f.tags.iter().map(|t| (t.tag.as_str(), t.count)).collect(),
        f.assignees.iter().map(|p| p.id.as_str()).collect(),
    )
}

/// `TagFilterBar.svelte` in a view of tasks from every list: Tags and Assigned to, no Types; of
/// the tasks before the filter, so a choice hides none of the others.
#[test]
fn the_views_offer_tags_and_people() {
    let v = tagged("2026-12-15");
    let people = |_: &str| None;
    let tags = vec![("home", 2), ("work", 1), ("work/meeting", 1)];
    let look = chosen(Some(("home", FilterPick::In)), None);
    let t = today::build(&v, &cx(), &people, &look);
    assert_eq!(offered(&t.filters), (tags.clone(), vec!["u2", "none"]));
    assert!(t.filters.kinds.is_empty() && t.filters.active);
    assert_eq!(t.filters.tags_chip.as_ref().map(|c| c.first), Some(0));
    let rows = |t: &today::Today| -> Vec<String> {
        t.groups
            .iter()
            .flat_map(|g| g.rows.iter().map(|r| r.id.clone()))
            .collect()
    };
    assert_eq!(rows(&t), ["b", "n"]);
    // Completed counts what there is, also while the filter hides it (`viewDone.length`).
    assert_eq!((t.done.len(), t.done_count), (0, 1));
    let out = chosen(None, Some(("u2", FilterPick::Out)));
    assert_eq!(rows(&today::build(&v, &cx(), &people, &out)), ["b", "n"]);

    let u = upcoming::build(&tagged("2026-12-17"), &cx(), &look);
    assert_eq!(offered(&u.filters), (tags.clone(), vec!["u2", "none"]));
    let any = views::build(&v, &cx(), &ViewKind::Anytime, &ListLook::default()).unwrap();
    assert_eq!(offered(&any.filters), (tags, vec!["u2", "none"]));
    assert!(!any.filters.active);
    // Completed tasks shown: who they're assigned to too, not their tags.
    let shown = ListLook {
        show_done: Some(true),
        ..ListLook::default()
    };
    let any = views::build(&v, &cx(), &ViewKind::Anytime, &shown).unwrap();
    assert_eq!(offered(&any.filters).1, ["u2", "u3", "none"]);
    assert!(!any.filters.tags.iter().any(|t| t.tag == "done"));
}

/// A tag's own page doesn't offer that tag, whatever its case; the ones beside and inside it it does.
#[test]
fn a_tags_page_doesnt_offer_itself() {
    let v = tagged("2026-12-15");
    let kind = ViewKind::Tag { tag: "Work".into() };
    let s = views::build(&v, &cx(), &kind, &ListLook::default()).unwrap();
    assert_eq!(offered(&s.filters).0, [("work/meeting", 1)]);
}

#[test]
fn the_notes_view_offers_people_and_tags_and_is_narrowed_by_them() {
    let v = view(vec![
        record(
            "list",
            "l",
            "l",
            &json!({ "name": "L", "inbox": false, "order": "a0", "deletedAt": null }),
        ),
        item("n1", &json!({ "kind": "note", "tags": ["home"] })),
        item("n2", &json!({ "kind": "note", "tags": ["work"] })),
        item("t", &json!({ "tags": ["other"] })),
    ]);
    let shown = |look: &ListLook| -> (Vec<String>, Vec<String>) {
        let s = notes::build(&v, &cx(), look);
        let rows = s.groups.iter().flat_map(|g| &g.rows);
        let mut ids: Vec<String> = rows.map(|r| r.row.id.clone()).collect();
        ids.sort();
        let tags = s.filters.tags.iter().map(|t| t.tag.clone()).collect();
        (ids, tags)
    };
    let all = (
        vec!["n1".to_owned(), "n2".to_owned()],
        vec!["home".to_owned(), "work".to_owned()],
    );
    assert_eq!(shown(&ListLook::default()), all);
    let home = ListLook {
        filter: Some(ListFilter {
            tags: [("home".to_owned(), FilterPick::In)].into(),
            ..ListFilter::default()
        }),
        ..ListLook::default()
    };
    // What it offers is counted before the filter.
    assert_eq!(shown(&home), (vec!["n1".to_owned()], all.1));
    assert_eq!(shown(&look("n2")).0, ["n2"]);
}

#[test]
fn a_tags_board_offers_the_other_tags_and_is_narrowed_by_them() {
    let v = view(vec![
        record(
            "list",
            "l",
            "l",
            &json!({ "name": "L", "inbox": false, "order": "a0", "deletedAt": null }),
        ),
        item("a", &json!({ "tags": ["work", "home"] })),
        item("b", &json!({ "tags": ["work"] })),
    ]);
    let of = smart_board::SmartOf::View {
        view: ViewKind::Tag { tag: "Work".into() },
    };
    let shown = |look: &ListLook| -> (usize, Vec<String>) {
        let b = smart_board::build(&v, &cx(), &of, look).unwrap();
        let tags = b.filters.tags.iter().map(|t| t.tag.clone()).collect();
        (b.columns.iter().map(|c| c.rows.len()).sum(), tags)
    };
    assert_eq!(shown(&ListLook::default()), (2, vec!["home".to_owned()]));
    let home = ListLook {
        filter: Some(ListFilter {
            tags: [("home".to_owned(), FilterPick::In)].into(),
            ..ListFilter::default()
        }),
        ..ListLook::default()
    };
    assert_eq!(shown(&home), (1, vec!["home".to_owned()]));
}
