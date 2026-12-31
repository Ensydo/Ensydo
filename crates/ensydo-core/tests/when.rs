//! The When picker's edits and the repeat page's helpers, checked against the web's
//! (`fixtures/when.fixture.json`, written by `apps/web/src/lib/rust-when-fixtures.test.ts`):
//! what `DueEditor.svelte` and `RepeatPanel.svelte` hand their `onchange` for each tap, and
//! `repeat-summary.ts`'s `repeatUnit`, `isWorkdays`, `ruleDays`, `monthDay`, `toggleDay`,
//! `withUnit` and `withDaily`, `dates.ts`'s `nextWeekday` and `nextMonday`,
//! `parseDuration` and `durationLabel`.
#![cfg(feature = "screens")]
#![expect(clippy::unwrap_used, reason = "tests: a panic fails the test")]

use ensydo_core::features::when::{
    Edit, Unit, changes, is_workdays, month_day, next_weekday, repeat_unit, rule_days, toggle_day,
    with_daily, with_unit,
};
use ensydo_core::screens::length::{DAY_LENGTHS, length_word, parse_length};
use serde_json::{Value, json};

fn fixture() -> Value {
    serde_json::from_str(include_str!("../fixtures/when.fixture.json")).unwrap()
}

const UNITS: [Unit; 5] = [Unit::None, Unit::Day, Unit::Week, Unit::Month, Unit::Year];

/// JSON values compared with their keys in any order (`serde_json`'s maps compare so), as the
/// web's objects are read.
fn same(a: &Value, b: &Value) -> bool {
    a == b
}

#[test]
fn every_tap_changes_what_the_webs_changes() {
    let fx = fixture();
    let today = fx["today"].as_str().unwrap();
    let mut checked = 0;
    for case in fx["edits"].as_array().unwrap() {
        let name = case["task"].as_str().unwrap();
        let task = fx["tasks"][name].as_object().unwrap();
        let edit: Edit = serde_json::from_value(case["edit"].clone()).unwrap();
        let got = changes(task, &edit, today).map_or(Value::Null, Value::Object);
        assert!(
            same(&got, &case["changes"]),
            "{name} {}: {got} != {}",
            case["edit"],
            case["changes"]
        );
        checked += 1;
    }
    assert!(checked > 300, "{checked}");
}

/// "Ask until it's done" (BgjFBfdv): on with how often, off with none, and nothing but what the
/// apps offer.
#[test]
fn how_often_it_asks_is_one_the_apps_offer() {
    let task = json!({ "reminders": [0] });
    let ask = |minutes: Value| {
        let edit = serde_json::from_value(json!({ "edit": "askEvery", "minutes": minutes }));
        changes(task.as_object().unwrap(), &edit.unwrap(), "2026-12-16").map(Value::Object)
    };
    assert_eq!(ask(json!(15)), Some(json!({ "askEvery": 15 })));
    assert_eq!(ask(Value::Null), Some(json!({ "askEvery": null })));
    assert_eq!(ask(json!(1)), Some(json!({ "askEvery": null })));
}

#[test]
fn the_repeat_helpers_match() {
    let fx = fixture();
    for case in fx["rules"].as_array().unwrap() {
        let rule = case["rule"].as_object().unwrap();
        let start = case["start"].as_str().unwrap();
        let unit = serde_json::to_value(repeat_unit(Some(rule))).unwrap();
        assert_eq!(unit, case["unit"], "{rule:?}");
        assert_eq!(json!(is_workdays(Some(rule))), case["workdays"]);
        assert_eq!(
            json!(rule_days(rule, start)),
            case["ruleDays"],
            "{rule:?} {start}"
        );
        assert_eq!(
            json!(month_day(rule, start)),
            case["monthDay"],
            "{rule:?} {start}"
        );
        for (d, want) in case["toggled"].as_array().unwrap().iter().enumerate() {
            let day = i64::try_from(d).unwrap();
            let got = Value::Object(toggle_day(rule, day, start));
            assert!(same(&got, want), "{rule:?} {start} {d}: {got} != {want}");
        }
        for (u, want) in UNITS.iter().zip(case["units"].as_array().unwrap()) {
            let got = with_unit(Some(rule), *u).map_or(Value::Null, Value::Object);
            assert!(same(&got, want), "{rule:?} {u:?}: {got} != {want}");
        }
        let daily = case["daily"].as_array().unwrap();
        assert!(same(
            &Value::Object(with_daily(Some(rule), true)),
            &daily[0]
        ));
        assert!(same(
            &Value::Object(with_daily(Some(rule), false)),
            &daily[1]
        ));
    }
}

#[test]
fn the_quick_days_match() {
    let fx = fixture();
    for w in fx["weeks"].as_array().unwrap() {
        let today = w["today"].as_str().unwrap();
        assert_eq!(
            next_weekday(1, today),
            w["monday"].as_str().unwrap(),
            "{today}"
        );
        let tomorrow = ensydo_kernel::dates::add_days(today, 1.0);
        assert_eq!(
            next_weekday(5, &tomorrow),
            w["friday"].as_str().unwrap(),
            "{today}"
        );
    }
}

#[test]
fn a_typed_length_reads_as_the_webs() {
    let fx = fixture();
    for case in fx["typed"].as_array().unwrap() {
        let text = case["text"].as_str().unwrap();
        assert_eq!(json!(parse_length(text)), case["minutes"], "{text:?}");
    }
}

#[test]
fn a_length_is_said_as_the_webs() {
    let fx = fixture();
    let cases = fx["lengths"].as_array().unwrap();
    for case in cases {
        let w = length_word(case["minutes"].as_u64().unwrap());
        let said = match (w.days, w.hours, w.minutes) {
            (0, 0, m) => format!("{m} min"),
            (0, h, 0) => format!("{h} h"),
            (0, h, m) => format!("{h} h {m} min"),
            (d, _, _) => format!("{d} days"),
        };
        assert_eq!(said, case["label"], "{case}");
    }
    // The web's days (`DAY_DURATIONS`) are among them.
    assert!(
        DAY_LENGTHS
            .iter()
            .all(|d| cases.iter().any(|c| c["minutes"] == *d))
    );
}
