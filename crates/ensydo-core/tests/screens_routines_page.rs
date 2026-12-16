//! The Routines page and a routine's details, checked against the web's
//! (`fixtures/routines-page.fixture.json`, written by
//! `apps/web/src/lib/rust-routines-page-fixtures.test.ts`).
#![cfg(feature = "screens")]
#![expect(clippy::unwrap_used, reason = "tests")]

use ensydo_core::screens::routines::Progress;
use ensydo_core::screens::routines_page::{
    GroupBy, GroupKind, Label, RoutineCard, RoutinesLook, details, page,
};
use ensydo_core::screens::zone::Tz;
use ensydo_core::screens::{Cx, Language};
use ensydo_kernel::tasks::Obj;
use ensydo_kernel::view::{ListOut, ViewData};
use serde_json::{Value, json};

fn fixture() -> Value {
    serde_json::from_str(include_str!("../fixtures/routines-page.fixture.json")).unwrap()
}

fn objs(v: &Value) -> Vec<Obj> {
    v.as_array()
        .unwrap()
        .iter()
        .map(|o| o.as_object().unwrap().clone())
        .collect()
}

fn view(fx: &Value) -> ViewData {
    let lists = objs(&fx["lists"]);
    ViewData {
        habits: objs(&fx["habits"]),
        archived_habits: objs(&fx["archived"]),
        habit_categories: objs(&fx["categories"]),
        lists: lists
            .iter()
            .map(|l| l.get("id").and_then(Value::as_str).unwrap().to_owned())
            .collect(),
        all_lists: lists
            .into_iter()
            .map(|l| {
                (
                    l.get("id").and_then(Value::as_str).unwrap().to_owned(),
                    ListOut {
                        fields: l,
                        open: Vec::new(),
                        done: Vec::new(),
                        trashed: Vec::new(),
                    },
                )
            })
            .collect(),
        ..ViewData::default()
    }
}

fn cx(today: &str, case: &Value) -> Cx {
    Cx {
        now: 0.0,
        today: today.into(),
        tz: Tz::utc(),
        me: case["me"].as_str().map(str::to_owned),
        inbox_name: "Inbox".into(),
        language: Language::default(),
        week_start: case["weekStartsOn"].as_i64().unwrap(),
    }
}

fn people(case: &Value) -> Option<Vec<String>> {
    serde_json::from_value(case["people"].clone()).unwrap()
}

/// A number as JS prints it.
fn num(n: f64) -> String {
    if n.fract() == 0.0 {
        format!("{n:.0}")
    } else {
        n.to_string()
    }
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

/// Numbers compared as numbers (JSON keeps 0 and 0.0 apart).
fn n(v: &Value) -> Value {
    match v {
        Value::Number(x) => json!(x.as_f64().unwrap()),
        Value::Object(o) => Value::Object(o.iter().map(|(k, v)| (k.clone(), n(v))).collect()),
        Value::Array(a) => Value::Array(a.iter().map(n).collect()),
        v => v.clone(),
    }
}

fn card_facts(c: &RoutineCard) -> Value {
    json!({
        "id": c.id,
        "done": c.done,
        "fraction": c.fraction,
        "progress": text(c.progress.as_ref()),
        "stats": {
            "streak": c.stats.streak,
            "best": c.stats.best,
            "unit": c.stats.unit,
            "total": c.stats.total,
            "onTime": c.stats.on_time.map(|o| json!({ "count": o.count, "of": o.of })),
            "rate": c.stats.rate,
        },
        "dueIn": c.due_in,
        "last": c.last.as_ref().map(|l| json!({ "date": l.date, "member": l.member, "you": l.you })),
        "turn": c.turn,
        "checkedBy": c.checked_by,
        "week": c.week.iter().map(|d| d.state.clone()).collect::<Vec<_>>(),
    })
}

#[test]
fn cards_and_details_are_the_webs() {
    let fx = fixture();
    let v = view(&fx);
    let today = fx["today"].as_str().unwrap();
    let mut checked = 0;
    for case in fx["cases"].as_array().unwrap() {
        let cx = cx(today, case);
        let ppl = people(case);
        for want in case["routines"].as_array().unwrap() {
            let id = want["id"].as_str().unwrap();
            let d = details(&v, &cx, id, &|_| ppl.clone()).unwrap();
            let mut got = card_facts(&d.card);
            got["period"] = d
                .period
                .as_ref()
                .map_or(Value::Null, |p| text(Some(p)).into());
            got["month"] =
                json!({ "done": d.month.done, "due": d.month.due, "slips": d.month.slips });
            got["canSkip"] = d.can_skip.into();
            got["year"] = d
                .year
                .iter()
                .map(|d| d.state.as_str())
                .collect::<Vec<_>>()
                .join(" ")
                .into();
            // The web's `stats` has no `onTime` or `unit` key when it has none.
            let mut want = want.clone();
            for k in ["onTime", "unit", "streak", "best"] {
                if want["stats"].get(k).is_none() {
                    want["stats"][k] = Value::Null;
                }
            }
            assert_eq!(
                n(&got),
                n(&want),
                "{id} me {} ws {}",
                case["me"],
                case["weekStartsOn"]
            );
            checked += 1;
        }
    }
    assert!(checked > 60, "{checked}");
}

fn look(v: &Value) -> RoutinesLook {
    serde_json::from_value(v.clone()).unwrap()
}

#[test]
fn pages_are_the_webs() {
    let fx = fixture();
    let v = view(&fx);
    let today = fx["today"].as_str().unwrap();
    let mut checked = 0;
    for case in fx["cases"].as_array().unwrap() {
        let cx = cx(today, case);
        let ppl = people(case);
        for want in case["pages"].as_array().unwrap() {
            let look = look(&want["look"]);
            let p = page(&v, &cx, &look, &|_| ppl.clone());
            let at = format!(
                "{} me {} ws {}",
                want["look"], case["me"], case["weekStartsOn"]
            );
            let groups: Vec<Value> = p
                .groups
                .iter()
                .map(|g| {
                    json!({
                        "key": g.key,
                        "routines": g.routines.iter().map(|r| r.id.clone()).collect::<Vec<_>>(),
                    })
                })
                .collect();
            assert_eq!(json!(groups), want["groups"], "groups {at}");
            assert_eq!(json!(p.headed), want["headed"], "headed {at}");
            assert_eq!(json!(p.all_hidden), want["allHidden"], "allHidden {at}");
            assert_eq!(json!(p.places), want["places"], "places {at}");
            assert_eq!(json!(p.categories), want["categories"], "categories {at}");
            assert_eq!(json!(p.kinds), want["kinds"], "kinds {at}");
            assert_eq!(
                json!(p.hidden_count),
                want["hiddenCount"],
                "hiddenCount {at}"
            );
            if look.by == GroupBy::List {
                let lists: Vec<Value> = p
                    .groups
                    .iter()
                    .filter_map(|g| match &g.kind {
                        GroupKind::List { id, name } => Some(json!({ "id": id, "name": name })),
                        _ => None,
                    })
                    .collect();
                assert_eq!(json!(lists), want["lists"], "lists {at}");
            }
            for r in p.groups.iter().flat_map(|g| &g.routines) {
                let label = match &r.label {
                    None => Value::Null,
                    Some(Label::List { id, name }) => json!({ "list": id, "name": name }),
                    Some(Label::Category { name, .. }) if name.is_empty() => {
                        json!({ "category": "Untitled" })
                    }
                    Some(Label::Category { name, .. }) => json!({ "category": name }),
                };
                assert_eq!(label, want["labels"][&r.id], "label {} {at}", r.id);
            }
            checked += 1;
        }
    }
    assert!(checked >= 39, "{checked}");
}

#[test]
fn archived_routines_are_folded_apart_newest_first() {
    let fx = fixture();
    let v = view(&fx);
    let p = page(
        &v,
        &cx(fx["today"].as_str().unwrap(), &fx["cases"][1]),
        &RoutinesLook::default(),
        &|_| None,
    );
    assert_eq!(p.archived.len(), 1);
    assert_eq!(p.archived[0].id, "old");
    assert!(
        p.groups
            .iter()
            .all(|g| g.routines.iter().all(|r| r.id != "old"))
    );
    assert_eq!(p.by, GroupBy::Category);
    assert!(p.any);
}

#[test]
fn a_routine_that_isnt_there_has_no_details() {
    let fx = fixture();
    let v = view(&fx);
    let cx = cx(fx["today"].as_str().unwrap(), &fx["cases"][0]);
    assert!(details(&v, &cx, "nope", &|_| None).is_none());
    let old = details(&v, &cx, "old", &|_| None).unwrap();
    assert!(old.archived);
    assert_eq!(old.year.len(), 53 * 7);
}

#[test]
fn the_look_round_trips_and_stays_small() {
    let look = RoutinesLook::default();
    assert_eq!(serde_json::to_value(&look).unwrap(), json!({}));
    let l: RoutinesLook =
        serde_json::from_value(json!({ "by": "list", "todayOnly": true })).unwrap();
    assert_eq!(l.by, GroupBy::List);
    assert!(l.today_only);
}
