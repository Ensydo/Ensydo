//! Today's routines, checked against the web's `todayRoutines` and `progressText`
//! (`fixtures/routines.fixture.json`, written by `apps/web/src/lib/rust-routines-fixtures.test.ts`),
//! and the people of shared lists that Today asks for.
#![cfg(feature = "screens")]
#![expect(clippy::unwrap_used, reason = "tests")]

use ensydo_core::screens::Cx;
use ensydo_core::screens::routines::{Progress, RoutineRow, list_routines, today_routines};
use ensydo_core::screens::zone::Tz;
use ensydo_kernel::view::ViewData;
use serde_json::Value;

fn fixture() -> Value {
    serde_json::from_str(include_str!("../fixtures/routines.fixture.json")).unwrap()
}

fn cx(today: &str, me: Option<&str>, week_start: i64) -> Cx {
    Cx {
        now: 0.0,
        today: today.into(),
        tz: Tz::utc(),
        me: me.map(str::to_owned),
        inbox_name: "Inbox".into(),
        language: ensydo_core::screens::Language::default(),
        week_start,
        email: None,
        people: std::sync::Arc::default(),
        emails: std::sync::Arc::default(),
    }
}

/// A number as JS prints it.
fn num(n: f64) -> String {
    serde_json::Number::from_f64(n).map_or_else(String::new, |v| {
        v.as_f64()
            .filter(|f| f.fract() == 0.0)
            .map_or_else(|| v.to_string(), |f| format!("{f:.0}"))
    })
}

/// `progressText` in English for the units the fixture uses.
fn text(p: Option<&Progress>) -> String {
    match p {
        None => String::new(),
        Some(Progress::Times { done, need }) => format!("{}/{}", num(*done), num(*need)),
        Some(Progress::Amount { amount, need, unit }) => {
            format!("{} / {} {unit}", num(*amount), num(*need))
        }
    }
}

fn shown(fx: &Value, case: &Value) -> Vec<RoutineRow> {
    let view = ViewData {
        habits: fx["habits"]
            .as_array()
            .unwrap()
            .iter()
            .map(|h| h.as_object().unwrap().clone())
            .collect(),
        ..ViewData::default()
    };
    let people: Option<Vec<String>> = serde_json::from_value(case["people"].clone()).unwrap();
    let cx = cx(
        fx["today"].as_str().unwrap(),
        case["me"].as_str(),
        case["weekStartsOn"].as_i64().unwrap(),
    );
    today_routines(&view, &cx, &|_| people.clone())
}

#[test]
fn today_routines_are_the_webs() {
    let fx = fixture();
    for case in fx["cases"].as_array().unwrap() {
        let got: Vec<Value> = shown(&fx, case)
            .iter()
            .map(|r| {
                serde_json::json!({
                    "id": r.id,
                    "done": r.done,
                    "fraction": r.fraction,
                    "progress": text(r.progress.as_ref()),
                })
            })
            .collect();
        // JSON keeps 0 and 0.0 apart: compare fractions as numbers.
        let want: Vec<Value> = case["routines"]
            .as_array()
            .unwrap()
            .iter()
            .map(|r| {
                let mut r = r.clone();
                r["fraction"] = serde_json::json!(r["fraction"].as_f64().unwrap());
                r
            })
            .collect();
        assert_eq!(got, want, "me {} week {}", case["me"], case["weekStartsOn"]);
    }
}

#[test]
fn rows_carry_kind_and_list() {
    let fx = fixture();
    let rows = shown(&fx, &fx["cases"][1]);
    let turns = rows.iter().find(|r| r.id == "turns").unwrap();
    assert_eq!(turns.kind, "chore");
    assert_eq!(turns.list_id.as_deref(), Some("l"));
    // Together in a list: who checked in today (nobody yet).
    assert!(turns.checked_by.is_empty());
    let done = rows.iter().find(|r| r.id == "turns done").unwrap();
    assert_eq!(done.checked_by, ["sam"]);
    let pages = rows.iter().find(|r| r.id == "pages").unwrap();
    assert_eq!(pages.kind, "build");
    assert_eq!(pages.list_id, None);
}

/// The swipe says One more only when a check-in doesn't finish the day (`ListHabitRow.svelte`
/// `shown`: a day's target past one, or a unit); a goal per week or month is done a day at a time.
// @feature:habits.swipe
#[test]
fn one_more_only_when_a_check_in_doesnt_finish_the_day() {
    let fx = fixture();
    let mut more = std::collections::BTreeMap::new();
    for case in fx["cases"].as_array().unwrap() {
        for r in shown(&fx, case) {
            more.insert(r.id.clone(), r.more);
        }
    }
    for (id, want) in [
        ("twice", true),
        ("pages", true),
        ("minutes", true),
        ("open", false),
        ("fresh week", false),
    ] {
        assert_eq!(more.get(id), Some(&want), "{id}");
    }
}

#[test]
fn together_names_everyone_with_a_count_today_the_user_too() {
    let fx = fixture();
    let mut h = fx["habits"]
        .as_array()
        .unwrap()
        .iter()
        .find(|h| h["id"] == "turns")
        .unwrap()
        .clone();
    let today = fx["today"].as_str().unwrap();
    h["who"] = Value::Null;
    h["routine"]["who"] = Value::Null;
    h["data"]["routine"]["who"] = Value::Null;
    h["byPerson"] = serde_json::json!({
        "robin": { today: { "count": 1 } },
        "sam": { today: { "count": 1 } },
        "kim": { today: { "count": 0 } },
        "lee": { today: { "count": 0, "skipped": true } },
    });
    let view = ViewData {
        habits: vec![h.as_object().unwrap().clone()],
        ..ViewData::default()
    };
    let rows = today_routines(&view, &cx(today, Some("robin"), 1), &|_| None);
    // `ListHabitRow.svelte` `by`: the user too.
    assert_eq!(rows[0].checked_by, ["robin", "sam"]);
}

#[test]
fn a_list_row_says_whether_today_is_skipped() {
    let fx = fixture();
    let today = fx["today"].as_str().unwrap();
    let mut h = fx["habits"]
        .as_array()
        .unwrap()
        .iter()
        .find(|h| h["id"] == "pages")
        .unwrap()
        .clone();
    h["listId"] = Value::from("l");
    h["takesPart"] = Value::Bool(true);
    let row = |h: &Value| {
        let view = ViewData {
            habits: vec![h.as_object().unwrap().clone()],
            ..ViewData::default()
        };
        list_routines(&view, &cx(today, Some("robin"), 1), "l").remove(0)
    };
    // `ListHabitRow.svelte`: the swipe skips today, or says Don't skip once it is.
    assert!(!row(&h).skipped);
    h["data"]["checkins"][today] = serde_json::json!({ "count": 0, "skipped": true });
    assert!(row(&h).skipped);
}
