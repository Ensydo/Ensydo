//! Archive's Your week, checked against the web (`fixtures/week.fixture.json`, written by
//! `apps/web/src/lib/rust-week-fixtures.test.ts` from the web's `weekBack`).
#![cfg(feature = "screens")]
#![expect(clippy::unwrap_used, reason = "tests: a panic fails the test")]

use std::collections::{BTreeMap, BTreeSet};
use std::sync::Arc;

use ensydo_core::screens::week;
use ensydo_core::screens::zone::Tz;
use ensydo_core::screens::{Cx, Language, ScreenKey};
use ensydo_kernel::view::{ListOwners, Record, ViewData, ViewOptions, project};
use indexmap::IndexMap;
use serde_json::{Value, json};

fn fixture() -> Value {
    serde_json::from_str(include_str!("../fixtures/week.fixture.json")).unwrap()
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
        },
    )
}

fn cx(f: &Value) -> Cx {
    let people: BTreeMap<String, BTreeSet<String>> =
        serde_json::from_value(f["people"].clone()).unwrap();
    Cx {
        now: 1_798_718_400_000.0,
        today: f["today"].as_str().unwrap().into(),
        tz: Tz::named("Europe/Berlin"),
        me: Some("u1".into()),
        inbox_name: "Inbox".into(),
        language: Language::default(),
        week_start: 1,
        email: None,
        people: Arc::new(people),
        emails: Arc::default(),
    }
}

// @feature:history.week
#[test]
fn the_week_is_the_webs() {
    let f = fixture();
    let (v, cx) = (view(&f), cx(&f));
    for (name, all) in [("few", false), ("all", true)] {
        let mut w = serde_json::to_value(week::build(&v, &cx, &|l| l == "looked", all)).unwrap();
        for t in w["waiting"].as_array_mut().unwrap() {
            let row = t.as_object_mut().unwrap().remove("row").unwrap();
            t["id"] = row["id"].clone();
        }
        assert_eq!(w, f[name], "{name}");
    }
}

#[test]
fn an_empty_week_says_so() {
    let f = json!({ "today": "2026-12-31", "people": {}, "records": [] });
    let w = week::build(&view(&f), &cx(&f), &|_| false, false);
    assert_eq!((w.done, w.waiting_count, w.days.len()), (0, 0, 7));
}

#[test]
fn the_week_key_reads_as_json() {
    let key: ScreenKey = serde_json::from_value(json!({ "screen": "week" })).unwrap();
    assert_eq!(key, ScreenKey::Week { all: false });
}
