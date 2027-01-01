//! The Routines page and a routine's details, checked against the web's
//! (`fixtures/routines-page.fixture.json`, written by
//! `apps/web/src/lib/rust-routines-page-fixtures.test.ts`).
#![cfg(feature = "screens")]
#![expect(clippy::unwrap_used, reason = "tests")]

use ensydo_core::screens::routine_layers::{LayerAct, LayerMark};
use ensydo_core::screens::routines::Progress;
use ensydo_core::screens::routines_page::{
    GroupBy, GroupKind, Label, OftenSays, RECENT_DAYS, RoutineCard, RoutinesDays, RoutinesLook,
    RoutinesView, details, page,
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
        email: None,
        people: std::sync::Arc::default(),
        emails: std::sync::Arc::default(),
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
            let d = details(&v, &cx, id, &|_| ppl.clone(), &[], &|_| None).unwrap();
            let mut got = card_facts(&d.card);
            got["period"] = d
                .period
                .as_ref()
                .map_or(Value::Null, |p| text(Some(p)).into());
            got["month"] =
                json!({ "done": d.month.done, "due": d.month.due, "slips": d.month.slips });
            got["canSkip"] = d.can_skip.into();
            got["less"] = d.less.into();
            got["lessOn"] = d.less_on.into();
            got["add"] = d.add.into();
            got["daysDone"] = d.days_done.into();
            got["monthDays"] = want["monthDays"].clone();
            got["pies"] = d.card.week.iter().map(|d| d.pie).collect::<Vec<_>>().into();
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

/// What a chore's card says of its people without the shell looking anyone up: whose turn it is and
/// who did it last by name, and how long ago.
#[test]
fn a_chore_names_whose_turn_it_is_and_who_did_it_last() {
    let fx = fixture();
    let v = view(&fx);
    let today = fx["today"].as_str().unwrap();
    let case = &fx["cases"][1];
    assert_eq!(case["me"], "robin");
    let ppl = people(case);
    let mut cx = cx(today, case);
    let chore = |cx: &Cx| {
        details(&v, cx, "their home", &|_| ppl.clone(), &[], &|_| None)
            .unwrap()
            .card
    };
    // Nobody's name is known yet.
    let c = chore(&cx);
    assert!(c.your_turn);
    assert_eq!(c.turn_name, "");
    let last = c.last.unwrap();
    assert_eq!((last.name.as_str(), last.you, last.days), ("", false, 14));

    cx.emails = std::sync::Arc::new([("sam".to_owned(), "sam@example.org".to_owned())].into());
    assert_eq!(chore(&cx).last.unwrap().name, "sam");
    cx.me = Some("sam".into());
    cx.emails = std::sync::Arc::new([("robin".to_owned(), "robin@example.org".to_owned())].into());
    let c = chore(&cx);
    assert!(!c.your_turn);
    assert_eq!(c.turn_name, "robin");
    let last = c.last.unwrap();
    assert_eq!((last.name.as_str(), last.you, last.days), ("", true, 14));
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
            let p = page(&v, &cx, &look, &|_| ppl.clone(), None, &[]);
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
            // "5 of 7 routines": what the groups hold, of all there are.
            let on_page: usize = p.groups.iter().map(|g| g.routines.len()).sum();
            assert_eq!(p.shown_count, on_page, "shownCount {at}");
            assert_eq!(p.total_count, v.habits.len(), "totalCount {at}");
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
        None,
        &[],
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
    assert!(details(&v, &cx, "nope", &|_| None, &[], &|_| None).is_none());
    let old = details(&v, &cx, "old", &|_| None, &[], &|_| None).unwrap();
    assert!(old.archived);
    assert_eq!(old.year.len(), 53 * 7);
    // The year runs to the end of this week: the days after today are ahead.
    let today = fx["today"].as_str().unwrap();
    for d in &old.year {
        assert_eq!(d.ahead, d.date.as_str() > today, "{}", d.date);
    }
    assert!(old.year.last().unwrap().ahead || old.year.last().unwrap().date == today);
}

#[test]
fn the_look_round_trips_and_stays_small() {
    let look = RoutinesLook::default();
    assert_eq!(serde_json::to_value(&look).unwrap(), json!({}));
    let l: RoutinesLook =
        serde_json::from_value(json!({ "by": "list", "todayOnly": true })).unwrap();
    assert_eq!(l.by, GroupBy::List);
    assert!(l.today_only);
    assert_eq!(l.view, RoutinesView::Table);
    let month = RoutinesLook {
        view: RoutinesView::Month,
        ..RoutinesLook::default()
    };
    assert_eq!(
        serde_json::to_value(&month).unwrap(),
        json!({ "view": "month" })
    );
    for v in ["table", "week", "month", "year", "compact"] {
        let l: RoutinesLook = serde_json::from_value(json!({ "view": v })).unwrap();
        assert_eq!(serde_json::to_value(l.view).unwrap(), json!(v));
    }
}

fn states(days: &[ensydo_core::screens::routines_page::HistoryDay]) -> Vec<&str> {
    days.iter().map(|d| d.state.as_str()).collect()
}

/// Each view fills only its own history, as the web's `HabitHistory.svelte` draws it: Week the
/// 7 days ending today, Month this month's days after its blanks, Year 53 weeks; Compact none.
#[test]
fn each_view_carries_the_webs_history_and_only_its_own() {
    let fx = fixture();
    let v = view(&fx);
    let today = fx["today"].as_str().unwrap();
    let mut checked = 0;
    for case in fx["cases"].as_array().unwrap() {
        let cx = cx(today, case);
        let ppl = people(case);
        let want = |id: &str| {
            case["routines"]
                .as_array()
                .unwrap()
                .iter()
                .find(|r| r["id"] == id)
                .unwrap()
                .clone()
        };
        let at = |view: RoutinesView| {
            let look = RoutinesLook {
                view,
                ..RoutinesLook::default()
            };
            page(&v, &cx, &look, &|_| ppl.clone(), None, &[])
        };
        let cards = |p: &ensydo_core::screens::routines_page::RoutinesPage| {
            p.groups
                .iter()
                .flat_map(|g| g.routines.clone())
                .collect::<Vec<_>>()
        };
        for view in [
            RoutinesView::Table,
            RoutinesView::Week,
            RoutinesView::Month,
            RoutinesView::Year,
            RoutinesView::Compact,
        ] {
            let p = at(view);
            assert_eq!(p.view, view);
            assert_eq!(p.today, today);
            assert_eq!(
                p.days.len(),
                match view {
                    RoutinesView::Table => 14,
                    RoutinesView::Week => 7,
                    _ => 0,
                },
                "{view:?}"
            );
            assert_eq!(p.month.is_some(), view == RoutinesView::Month, "{view:?}");
            if let Some(m) = &p.month {
                assert_eq!(m.month, "2026-10");
                assert_eq!(json!(m.pad), case["monthPad"], "pad");
                let ws = case["weekStartsOn"].as_i64().unwrap();
                assert_eq!(m.weekdays[0], ws);
                assert_eq!(m.weekdays.len(), 7);
            }
            let cs = cards(&p);
            assert!(!cs.is_empty());
            for c in &cs {
                let w = want(&c.id);
                let id = &c.id;
                assert_eq!(c.recent.is_empty(), view != RoutinesView::Table, "{id}");
                match view {
                    RoutinesView::Week => {
                        assert_eq!(json!(states(&c.week)), w["week"], "{id} week");
                        let pies: Vec<_> = c.week.iter().map(|d| d.pie).collect();
                        assert_eq!(n(&json!(pies)), n(&w["pies"]), "{id} pies");
                        assert_eq!(c.week.last().unwrap().date, today);
                        assert_eq!(
                            c.week
                                .iter()
                                .zip(&p.days)
                                .filter(|(d, h)| d.date != h.date)
                                .count(),
                            0
                        );
                    }
                    RoutinesView::Month => {
                        assert_eq!(json!(states(&c.month)), w["monthDays"], "{id} month");
                        assert_eq!(c.month[0].date, "2026-10-01");
                        assert_eq!(c.month.last().unwrap().date, "2026-10-31");
                        for d in &c.month {
                            assert_eq!(d.ahead, d.date.as_str() > today, "{id} {}", d.date);
                        }
                    }
                    RoutinesView::Year => {
                        assert_eq!(json!(states(&c.year).join(" ")), w["year"], "{id} year");
                    }
                    RoutinesView::Table | RoutinesView::Compact => {}
                }
                assert_eq!(c.week.is_empty(), view != RoutinesView::Week, "{id}");
                assert_eq!(c.month.is_empty(), view != RoutinesView::Month, "{id}");
                assert_eq!(c.year.is_empty(), view != RoutinesView::Year, "{id}");
                checked += 1;
            }
        }
    }
    assert!(checked > 300, "{checked}");
}

/// Year on an account of many routines with a year of check-ins each: every card has its 53
/// weeks, and the days before a routine's first day are `none` without asking the kernel.
#[test]
fn a_large_account_in_year_builds_every_card() {
    let fx = fixture();
    let mut v = view(&fx);
    let today = fx["today"].as_str().unwrap();
    let template = v.habits[0].clone();
    let checkins: serde_json::Map<String, Value> = (0..365)
        .map(|i| {
            let d = ensydo_kernel::habits::shift_date(today, -i).unwrap();
            (d, json!({ "count": 1 }))
        })
        .collect();
    v.habits = (0..40)
        .map(|i| {
            let mut h = template.clone();
            h.insert("id".into(), json!(format!("h{i}")));
            h.insert("category".into(), Value::Null);
            h["data"]["checkins"] = Value::Object(checkins.clone());
            h["data"]["startDate"] = json!("2025-01-01");
            h
        })
        .collect();
    let cx = cx(today, &fx["cases"][0]);
    let look = RoutinesLook {
        view: RoutinesView::Year,
        ..RoutinesLook::default()
    };
    let p = page(&v, &cx, &look, &|_| None, None, &[]);
    let cards: Vec<&RoutineCard> = p.groups.iter().flat_map(|g| &g.routines).collect();
    assert_eq!(cards.len(), 40);
    assert!(
        cards
            .iter()
            .all(|c| c.year.len() == 53 * 7 && c.recent.is_empty())
    );
    assert!(cards[0].year.iter().filter(|d| d.state == "done").count() >= 300);
    // A routine younger than the year: `none` up to its first day.
    v.habits.truncate(1);
    v.habits[0]["data"]["checkins"] = json!({});
    v.habits[0]["data"]["startDate"] = json!("2026-10-01");
    let p = page(&v, &cx, &look, &|_| None, None, &[]);
    let year = &p
        .groups
        .iter()
        .flat_map(|g| &g.routines)
        .next()
        .unwrap()
        .year;
    let first = year.iter().position(|d| d.state != "none").unwrap();
    assert_eq!(year[first].date, "2026-10-01");
    assert!(year[..first].iter().all(|d| d.pie.is_none() && !d.ahead));
}

#[test]
fn a_card_has_the_tables_days() {
    let fx = fixture();
    let v = view(&fx);
    let today = fx["today"].as_str().unwrap();
    let cx = cx(today, &fx["cases"][0]);
    let p = page(&v, &cx, &RoutinesLook::default(), &|_| None, None, &[]);
    let cards: Vec<&RoutineCard> = p.groups.iter().flat_map(|g| &g.routines).collect();
    assert!(!cards.is_empty());
    for c in cards {
        // The 14 days ending today, the card's week its last 7.
        assert_eq!(
            c.recent.len(),
            usize::try_from(RECENT_DAYS).unwrap(),
            "{}",
            c.id
        );
        assert_eq!(c.recent.last().unwrap().date, today);
        // The table carries no other history.
        assert!(c.week.is_empty() && c.month.is_empty() && c.year.is_empty());
        // The details name a times routine's period (none stored: a Do routine of its goal's).
        let d = details(&v, &cx, &c.id, &|_| None, &[], &|_| None).unwrap();
        let h = v.habits.iter().find(|h| h["id"] == c.id.as_str()).unwrap();
        let often = &h["data"]["routine"]["often"];
        match often["type"].as_str() {
            Some("every") => assert_eq!(d.per, None, "{}", c.id),
            Some(_) => assert_eq!(d.per.as_deref(), often["per"].as_str(), "{}", c.id),
            None => assert!(d.per.is_some(), "{}", c.id),
        }
    }
}

#[test]
fn the_table_header_names_the_cards_days() {
    let fx = fixture();
    let v = view(&fx);
    let today = fx["today"].as_str().unwrap();
    let cx = cx(today, &fx["cases"][0]);
    let p = page(&v, &cx, &RoutinesLook::default(), &|_| None, None, &[]);
    assert_eq!(p.days.len(), usize::try_from(RECENT_DAYS).unwrap());
    let card = p.groups.iter().flat_map(|g| &g.routines).next().unwrap();
    for (d, r) in p.days.iter().zip(&card.recent) {
        assert_eq!(d.date, r.date);
        assert_eq!(d.today, d.date == today);
    }
    // 2026-12-16 is a Wednesday, the 16th.
    let cx = self::cx("2026-12-16", &fx["cases"][0]);
    let p = page(&v, &cx, &RoutinesLook::default(), &|_| None, None, &[]);
    let last = p.days.last().unwrap();
    assert_eq!((last.weekday, last.day, last.today), (3, 16, true));
    let first = &p.days[0];
    assert_eq!(
        (first.date.as_str(), first.weekday, first.day),
        ("2026-12-03", 4, 3)
    );
}

/// The View options' Days (`routines-days.ts` `RoutinesDays`): the table carries that many days,
/// today the last, header and cards alike; Auto the most that fit, 14. The details keep 14.
// @feature:habits.table-swipe-days
#[test]
fn the_days_picked_are_the_tables() {
    let fx = fixture();
    let v = view(&fx);
    let today = fx["today"].as_str().unwrap();
    let cx = cx(today, &fx["cases"][0]);
    for (days, n) in [
        (RoutinesDays::Auto, 14),
        (RoutinesDays::Seven, 7),
        (RoutinesDays::Fourteen, 14),
        (RoutinesDays::Thirty, 30),
    ] {
        let look = RoutinesLook {
            days,
            ..RoutinesLook::default()
        };
        let p = page(&v, &cx, &look, &|_| None, None, &[]);
        assert_eq!(p.days.len(), n, "{days:?}");
        assert_eq!(p.days_choice, days);
        assert_eq!(p.days.last().unwrap().date, today);
        assert!(p.days.last().unwrap().today);
        for c in p.groups.iter().flat_map(|g| &g.routines) {
            assert_eq!(c.recent.len(), n, "{days:?} {}", c.id);
            let dates: Vec<_> = c.recent.iter().map(|d| &d.date).collect();
            let head: Vec<_> = p.days.iter().map(|d| &d.date).collect();
            assert_eq!(dates, head, "{days:?} {}", c.id);
        }
        let first = p.groups.iter().flat_map(|g| &g.routines).next().unwrap();
        let d = details(&v, &cx, &first.id, &|_| None, &[], &|_| None).unwrap();
        assert_eq!(d.card.recent.len(), 14, "the details' own days");
        // Another view carries no table days, whatever was picked.
        let week = RoutinesLook {
            view: RoutinesView::Week,
            ..look
        };
        let p = page(&v, &cx, &week, &|_| None, None, &[]);
        assert_eq!(p.days.len(), 7);
        assert!(
            p.groups
                .iter()
                .flat_map(|g| &g.routines)
                .all(|c| c.recent.is_empty())
        );
    }
    // Kept as the web keeps it: "auto" (left out), "7", "14", "30".
    for (s, d) in [
        ("7", RoutinesDays::Seven),
        ("14", RoutinesDays::Fourteen),
        ("30", RoutinesDays::Thirty),
    ] {
        let l: RoutinesLook = serde_json::from_value(json!({ "days": s })).unwrap();
        assert_eq!(l.days, d);
        assert_eq!(serde_json::to_value(&l).unwrap(), json!({ "days": s }));
    }
    let auto: RoutinesLook = serde_json::from_value(json!({ "days": "auto" })).unwrap();
    assert!(auto.is_empty());
}

/// The editor's and the card's `oftenLabel`: a preset says its own words, the rest by kind.
#[test]
fn how_often_picks_the_webs_words() {
    use OftenSays as S;
    use ensydo_kernel::routines::{Kind, Often, Period};
    let times = |per, count, days: Option<&[f64]>| Often::Times {
        per,
        count,
        days: days.map(<[f64]>::to_vec),
    };
    let every = |n, unit, from_done| Often::Every { n, unit, from_done };
    let say = |kind, often: Often, unit: &str| OftenSays::of(kind, &often, unit, 10.0, 1);
    let s = |x: &str| x.to_owned();
    let cases = [
        (
            say(Kind::Build, times(Period::Day, 1.0, None), "times"),
            S::Daily,
        ),
        (
            say(
                Kind::Build,
                times(Period::Day, 1.0, Some(&[5.0, 1.0, 3.0, 2.0, 4.0])),
                "times",
            ),
            S::Weekdays,
        ),
        (
            say(Kind::Build, times(Period::Day, 2.0, None), "times"),
            S::TwiceADay,
        ),
        (
            say(Kind::Build, every(3.0, Period::Day, true), "times"),
            S::FewDays,
        ),
        (
            say(
                Kind::Build,
                times(Period::Day, 1.0, Some(&[0.0, 5.0, 1.0, 3.0])),
                "times",
            ),
            S::OnDays {
                count: 1.0,
                days: vec![1, 3, 5, 0],
            },
        ),
        (
            say(
                Kind::Build,
                times(Period::Day, 2.0, Some(&[1.0, 3.0])),
                "times",
            ),
            S::OnDays {
                count: 2.0,
                days: vec![1, 3],
            },
        ),
        (
            say(
                Kind::Build,
                times(Period::Day, 1.0, Some(&[0.0, 1.0, 2.0, 3.0, 4.0, 5.0, 6.0])),
                "times",
            ),
            S::Daily,
        ),
        (
            say(Kind::Build, times(Period::Week, 3.0, None), "times"),
            S::TimesWeek { count: 3.0 },
        ),
        (
            say(Kind::Build, times(Period::Month, 4.0, None), "times"),
            S::TimesMonth { count: 4.0 },
        ),
        (
            say(Kind::Build, times(Period::Day, 3.0, None), "times"),
            S::TimesDay { count: 3.0 },
        ),
        (
            say(Kind::Build, every(10.0, Period::Day, true), "times"),
            S::Every {
                n: 10.0,
                unit: s("day"),
                after_done: true,
                on_schedule: false,
            },
        ),
        (
            say(Kind::Build, every(2.0, Period::Week, false), "times"),
            S::Every {
                n: 2.0,
                unit: s("week"),
                after_done: false,
                on_schedule: false,
            },
        ),
        (
            say(Kind::Avoid, times(Period::Day, 0.0, None), "times"),
            S::Never,
        ),
        (
            say(Kind::Avoid, times(Period::Week, 3.0, None), "times"),
            S::AtMost {
                count: 3.0,
                per: s("week"),
            },
        ),
        (
            say(Kind::Avoid, times(Period::Day, 3.0, None), "min"),
            S::AtMostAmount {
                amount: 30.0,
                unit: s("min"),
                per: s("day"),
            },
        ),
        (
            say(Kind::Chore, every(1.0, Period::Week, true), "times"),
            S::EveryWeek,
        ),
        (
            say(Kind::Chore, every(1.0, Period::Month, true), "times"),
            S::EveryMonth,
        ),
        (
            say(Kind::Chore, every(2.0, Period::Week, true), "times"),
            S::Every {
                n: 2.0,
                unit: s("week"),
                after_done: false,
                on_schedule: false,
            },
        ),
        (
            say(Kind::Chore, every(3.0, Period::Day, false), "times"),
            S::Every {
                n: 3.0,
                unit: s("day"),
                after_done: false,
                on_schedule: true,
            },
        ),
    ];
    for (i, (got, want)) in cases.into_iter().enumerate() {
        assert_eq!(got, want, "case {i}");
    }
    // A week from Sunday names Sunday first.
    assert_eq!(
        OftenSays::of(
            Kind::Build,
            &times(Period::Day, 1.0, Some(&[1.0, 0.0])),
            "times",
            1.0,
            0
        ),
        S::OnDays {
            count: 1.0,
            days: vec![0, 1]
        }
    );
}

#[test]
fn a_chores_month_has_the_face_of_whom_each_done_day_is_credited_to() {
    use ensydo_core::screens::routine_month;
    let fx = fixture();
    let v = view(&fx);
    let cx = cx(fx["today"].as_str().unwrap(), &fx["cases"][0]);
    let m = routine_month::build(&v, &cx, "turns done", None, &|_| None).unwrap();
    assert_eq!(m.month, "2026-10");
    let faces: Vec<(&str, &str)> = m
        .days
        .iter()
        .filter_map(|d| Some((d.date.as_str(), d.face.as_ref()?.id.as_str())))
        .collect();
    // The last of each done day: a check-in for someone else is theirs.
    assert_eq!(
        faces,
        [
            ("2026-10-10", "robin"),
            ("2026-10-15", "sam"),
            ("2026-10-29", "robin")
        ]
    );
    for d in &m.days {
        assert_eq!(d.face.is_some(), d.state == "done", "{}", d.date);
    }
    // Not a chore in a list: no faces.
    let home = routine_month::build(&v, &cx, "in home", None, &|_| None).unwrap();
    assert!(home.days.iter().all(|d| d.face.is_none()));
    assert!(routine_month::build(&v, &cx, "turns done", Some("nope"), &|_| None).is_none());
}

#[test]
fn a_month_taps_and_hints_by_kind_and_by_whether_the_user_takes_part() {
    use ensydo_core::screens::routine_month::{self, Hint, MonthTap};
    let fx = fixture();
    let v = view(&fx);
    let cx = cx(fx["today"].as_str().unwrap(), &fx["cases"][0]);
    let past = |m: &routine_month::RoutineMonth| {
        m.days
            .iter()
            .filter(|d| !d.ahead)
            .map(|d| d.tap)
            .collect::<Vec<_>>()
    };
    // Avoid: every past day opens the Add sheet; no hint.
    let avoid = routine_month::build(&v, &cx, "avoid", None, &|_| None).unwrap();
    assert!(avoid.nav);
    assert!(past(&avoid).iter().all(|t| *t == Some(MonthTap::Edit)));
    assert_eq!(avoid.hint, None);
    // Someone else's, watched: nothing to tap or move, no hint.
    let watched = routine_month::build(&v, &cx, "watched", None, &|_| None).unwrap();
    assert!(!watched.nav);
    assert!(watched.days.iter().all(|d| d.tap.is_none()));
    assert_eq!(watched.hint, None);
    // A plain one: its hint, and its days cycle.
    let done = routine_month::build(&v, &cx, "done", None, &|_| None).unwrap();
    assert_eq!(done.hint, Some(Hint::Plain));
    assert!(past(&done).iter().all(|t| *t == Some(MonthTap::Cycle)));
    // A month that isn't one: no screen, and no endless month.
    for bad in ["", "2026-13", "2026-1", "-001-01"] {
        assert!(
            routine_month::build(&v, &cx, "done", Some(bad), &|_| None).is_none(),
            "{bad}"
        );
    }
}

/// Three routines from the fixture's first: Read (the user's own), Floss (Avoid, in Home) and
/// Water (in Home, filed in Health).
#[expect(clippy::indexing_slicing, reason = "the fixture's shape is known")]
fn three() -> (ViewData, Cx) {
    let fx = fixture();
    let mut v = view(&fx);
    let today = fx["today"].as_str().unwrap();
    let template = v.habits[0].clone();
    let make = |id: &str, list: Option<&str>, cat: Option<&str>, kind: &str| {
        let mut h = template.clone();
        h.insert("id".into(), json!(id));
        h.insert("name".into(), json!(id));
        h.insert("listId".into(), json!(list));
        h.insert("category".into(), json!(cat));
        h["routine"]["kind"] = json!(kind);
        h["data"]["routine"]["kind"] = json!(kind);
        h
    };
    v.habits = vec![
        make("read", None, None, "build"),
        make("floss", Some("home"), None, "avoid"),
        make("water", Some("home"), Some("health"), "build"),
    ];
    let cx = cx(today, &fx["cases"][0]);
    (v, cx)
}

fn names(p: &ensydo_core::screens::routines_page::RoutinesPage) -> Vec<String> {
    p.groups
        .iter()
        .flat_map(|g| &g.routines)
        .map(|c| c.id.clone())
        .collect()
}

// @feature:habits.sidebar
#[test]
fn the_switches_say_what_a_tap_changes_and_habits_hidden_comes_from_the_settings() {
    let (v, cx) = three();
    let look = RoutinesLook::default();
    let p = page(&v, &cx, &look, &|_| None, None, &[]);
    let l = &p.layers;
    let keys = |rows: &[ensydo_core::screens::routine_layers::LayerRow]| {
        rows.iter().map(|r| r.key.clone()).collect::<Vec<_>>()
    };
    assert_eq!(keys(&l.kinds), ["kind:build", "kind:avoid"]);
    assert_eq!(keys(&l.categories), ["cat:health", "cat:"]);
    assert_eq!(keys(&l.lists), ["mine", "list:home"]);
    assert!(l.titled && l.hidden == 0 && !l.today_only);
    // A tap on Home hides it in habitsHidden; nothing of this device's changes.
    let home = l.lists.iter().find(|r| r.key == "list:home").unwrap();
    assert_eq!(home.hide.hidden.hide, ["list:home"]);
    assert!(home.hide.solo.is_none() && home.hide.kinds_hidden.is_none());
    // Its show says so too, for a tap the model doesn't show yet.
    assert_eq!(home.show.hidden.show, ["list:home"]);
    // Show only this: Only me hides.
    assert_eq!(home.only.as_ref().unwrap().hidden.hide, ["mine"]);
    // A kind: this device's.
    let avoid = &l.kinds[1];
    let kinds = |a: &LayerAct, now: &[&str]| {
        let now: Vec<String> = now.iter().map(|k| (*k).to_owned()).collect();
        a.kinds_hidden.as_ref().unwrap().apply(&now)
    };
    assert_eq!(kinds(&avoid.hide, &[]), ["avoid"]);
    assert_eq!(kinds(&avoid.show, &["avoid"]), Vec::<String>::new());
    assert_eq!(
        kinds(avoid.only.as_ref().unwrap(), &["avoid"]),
        ["build", "chore"]
    );

    // Home hidden in the settings record: its routines go, the row's off, Show all brings it.
    let settings = json!({ "habitsHidden": ["list:home"] });
    let p = page(&v, &cx, &look, &|_| None, settings.as_object(), &[]);
    assert_eq!(names(&p), ["read"]);
    let l = &p.layers;
    assert_eq!(l.hidden, 1);
    assert!(!l.lists.iter().find(|r| r.key == "list:home").unwrap().shown);
    assert_eq!(l.show_all.hidden.show, ["list:home"]);
    let mine = vec!["mine".to_owned(), "kind:build".to_owned()];
    assert!(l.show_all.solo.as_ref().unwrap().apply(&mine).is_empty());
    assert!(kinds(&l.show_all, &["avoid"]).is_empty());
    assert_eq!(p.places.iter().filter(|s| !s.shown).count(), 1);

    // Soloing Only me: only it shows, and a tap on Home solos it too, writing nothing.
    let look = RoutinesLook {
        solo: vec!["mine".into()],
        ..RoutinesLook::default()
    };
    let p = page(&v, &cx, &look, &|_| None, None, &[]);
    assert_eq!(names(&p), ["read"]);
    let home = p
        .layers
        .lists
        .iter()
        .find(|r| r.key == "list:home")
        .unwrap();
    assert!(!home.shown && !home.soloed);
    assert!(home.show.hidden.show.is_empty() && home.show.hidden.hide.is_empty());
    let solo = vec!["mine".to_owned()];
    assert_eq!(
        home.show.solo.as_ref().unwrap().apply(&solo),
        ["mine", "list:home"]
    );
    // Hide all: the places' solos go (a category's stays), every place off.
    let solo = vec!["mine".to_owned(), "cat:health".to_owned()];
    assert_eq!(
        p.layers.hide_all.solo.as_ref().unwrap().apply(&solo),
        ["cat:health"]
    );
    assert_eq!(p.layers.hide_all.hidden.hide, ["mine", "list:home"]);

    // Avoid switched off on this device: Floss goes.
    let look = RoutinesLook {
        kinds_hidden: vec!["avoid".into()],
        ..RoutinesLook::default()
    };
    let p = page(&v, &cx, &look, &|_| None, None, &[]);
    assert_eq!(names(&p).len(), 2);
    assert!(!p.layers.kinds[1].shown);
    assert_eq!(p.layers.hidden, 1);
}

/// Two quick taps on the same model add up: each says what it changes, applied to the look as it
/// is at the tap (the shell's), not the whole list the model had.
// @feature:habits.sidebar
#[test]
fn two_taps_on_one_model_add_up() {
    let (v, cx) = three();
    let p = page(&v, &cx, &RoutinesLook::default(), &|_| None, None, &[]);
    let l = &p.layers;
    let row = |k: &str| {
        l.lists
            .iter()
            .chain(&l.categories)
            .chain(&l.kinds)
            .find(|r| r.key == k)
            .unwrap()
    };
    // Solo Only me, then Home: both soloed.
    let mut solo: Vec<String> = Vec::new();
    for a in [&row("mine").solo, &row("list:home").solo] {
        solo = a.solo.as_ref().unwrap().apply(&solo);
    }
    assert_eq!(solo, ["mine", "list:home"]);
    // Avoid off, then Build off: both off.
    let mut kinds: Vec<String> = Vec::new();
    for a in [&row("kind:avoid").hide, &row("kind:build").hide] {
        kinds = a.kinds_hidden.as_ref().unwrap().apply(&kinds);
    }
    assert_eq!(kinds, ["avoid", "build"]);
    // Avoid off and on again: the row's show undoes its hide.
    for a in [&row("kind:avoid").hide, &row("kind:avoid").show] {
        kinds = a.kinds_hidden.as_ref().unwrap().apply(&kinds);
    }
    assert_eq!(kinds, ["build"]);
    // Home off, then on again before the model says so: its hide, then its show, both from
    // the one model.
    let home = row("list:home");
    assert_eq!(home.hide.hidden.hide, ["list:home"]);
    assert_eq!(home.show.hidden.show, ["list:home"]);
}

/// The native app's sample of the Layers sheet: `routine-layers.json` (Home hidden in the settings
/// record, Avoid off on this device).
// @feature:habits.sidebar
#[test]
#[expect(
    clippy::disallowed_methods,
    reason = "the test reads and writes its fixture file"
)]
fn the_native_apps_layers_sample_is_the_cores() {
    let (mut v, cx) = three();
    // And Weed, in Beds, filed in a second area (Work): the lists come under their areas'
    // headings, Home under the first one (Garden, with its icon and colour).
    let mut weed = v.habits[0].clone();
    weed.insert("id".into(), json!("weed"));
    weed.insert("name".into(), json!("weed"));
    weed.insert("listId".into(), json!("beds"));
    v.habits.push(weed);
    let garden = &mut v.all_lists.get_mut("garden").unwrap().fields;
    garden.insert("icon".into(), json!("lucide:leaf"));
    garden.insert("color".into(), json!("green"));
    let work = &mut v.all_lists.get_mut("work").unwrap().fields;
    work.insert("kind".into(), json!("area"));
    let beds = &mut v.all_lists.get_mut("beds").unwrap().fields;
    beds.insert("parent".into(), json!("work"));
    let look = RoutinesLook {
        kinds_hidden: vec!["avoid".into()],
        ..RoutinesLook::default()
    };
    let settings = json!({ "habitsHidden": ["list:home"] });
    let p = page(&v, &cx, &look, &|_| None, settings.as_object(), &[]);
    let l = &p.layers;
    let keys: Vec<&str> = l.lists.iter().map(|r| r.key.as_str()).collect();
    assert_eq!(
        keys,
        ["mine", "area:garden", "list:home", "area:work", "list:beds"]
    );
    // An area's heading carries its icon and colour as Tasks heads it, and its lists say they're
    // under it (they fold away with it).
    let row = |k: &str| l.lists.iter().find(|r| r.key == k).unwrap();
    match &row("area:garden").mark {
        LayerMark::Area {
            icon: Some(_),
            color,
            legacy: false,
            ..
        } => assert_eq!(color.as_deref(), Some("green")),
        other => panic!("{other:?}"),
    }
    assert_eq!(row("list:beds").under.as_deref(), Some("area:work"));
    assert_eq!(row("list:home").under.as_deref(), Some("area:garden"));
    assert_eq!(row("mine").under, None);
    let json = serde_json::to_string_pretty(&p.layers).unwrap() + "\n";
    let path = concat!(
        env!("CARGO_MANIFEST_DIR"),
        "/../../apps/android/native/app/src/test/resources/routine-layers.json"
    );
    if std::env::var_os("UPDATE_FIXTURES").is_some() {
        std::fs::write(path, &json).unwrap();
    }
    assert_eq!(
        std::fs::read_to_string(path).unwrap_or_default(),
        json,
        "the native app's sample is out of date: run with UPDATE_FIXTURES=1"
    );
}

/// The card's check says Add one only when a check-in doesn't finish the day (`HabitCheck.svelte`:
/// a day's target past one, or a unit), as the list's row; a goal per week is done a day at a time.
// @feature:habits.check-in
#[test]
fn a_cards_check_adds_one_only_when_a_check_in_doesnt_finish_the_day() {
    let fx = fixture();
    let v = view(&fx);
    let today = fx["today"].as_str().unwrap();
    let cx = cx(today, &fx["cases"][0]);
    let p = page(&v, &cx, &RoutinesLook::default(), &|_| None, None, &[]);
    let more: std::collections::BTreeMap<&str, bool> = p
        .groups
        .iter()
        .flat_map(|g| &g.routines)
        .map(|c| (c.id.as_str(), c.more))
        .collect();
    for (id, want) in [
        ("twice", true),
        ("pages", true),
        ("minutes", true),
        ("open", false),
        ("fresh week", false),
        ("month", false),
    ] {
        assert_eq!(more.get(id), Some(&want), "{id}");
    }
}

/// The drops of routine `id` on page `p`, and the group it's in.
fn drops_of<'a>(
    p: &'a ensydo_core::screens::routines_page::RoutinesPage,
    id: &str,
) -> (&'a str, Vec<&'a str>) {
    p.groups
        .iter()
        .find_map(|g| {
            let r = g.routines.iter().find(|r| r.id == id)?;
            Some((g.key.as_str(), r.drops.iter().map(String::as_str).collect()))
        })
        .unwrap()
}

// @feature:habits.categories
#[test]
fn a_routine_drags_onto_another_category_or_out_of_its_own_to_where_it_goes_without_one() {
    let fx = fixture();
    let v = view(&fx);
    let cx = cx(fx["today"].as_str().unwrap(), &fx["cases"][0]);
    let p = page(&v, &cx, &RoutinesLook::default(), &|_| None, None, &[]);
    // The user's own, without a category: into any category.
    assert_eq!(
        drops_of(&p, "open"),
        ("", vec!["health", "chores", "empty"])
    );
    // Filed in one: the others, or out of it, among the user's own.
    assert_eq!(
        drops_of(&p, "done"),
        ("health", vec!["chores", "empty", ""])
    );
    // Only watched, not filed: under Shared with me, into any category; never among the user's own.
    assert_eq!(
        drops_of(&p, "watched"),
        ("shared", vec!["health", "chores", "empty"])
    );
    // A category hidden takes no drops.
    let hidden = RoutinesLook {
        hidden: vec!["cat:chores".into()],
        ..RoutinesLook::default()
    };
    let p = page(&v, &cx, &hidden, &|_| None, None, &[]);
    assert_eq!(drops_of(&p, "done"), ("health", vec!["empty", ""]));
    // Grouped by list a drag doesn't file.
    let by_list = RoutinesLook {
        by: GroupBy::List,
        ..RoutinesLook::default()
    };
    let p = page(&v, &cx, &by_list, &|_| None, None, &[]);
    assert!(
        p.groups
            .iter()
            .flat_map(|g| &g.routines)
            .all(|r| r.drops.is_empty())
    );
    // As in JSON: none, none sent.
    let open = serde_json::to_value(&p.groups[0].routines[0]).unwrap();
    assert!(open.get("drops").is_none());
}

// @feature:habits.categories
#[test]
fn every_routine_can_be_filed_and_its_none_is_shared_with_me_only_for_one_shared_with_the_user() {
    let fx = fixture();
    let v = view(&fx);
    let cx = cx(fx["today"].as_str().unwrap(), &fx["cases"][0]);
    let ids = |d: &ensydo_core::screens::routines_page::RoutineDetails| {
        d.file_in.iter().map(|c| c.id.clone()).collect::<Vec<_>>()
    };
    let own = details(&v, &cx, "open", &|_| None, &[], &|_| None).unwrap();
    assert_eq!(ids(&own), ["health", "chores", "empty"]);
    assert!(!own.shared);
    let watched = details(&v, &cx, "watched", &|_| None, &[], &|_| None).unwrap();
    assert_eq!(ids(&watched), ["health", "chores", "empty"]);
    assert!(watched.shared);
}

// A routine someone else made, filed in a category, in a list the user doesn't own: out of its
// category it goes back under Shared with me, and its details say it's shared.
// @feature:habits.categories
#[test]
fn someone_elses_routine_filed_in_a_category_drops_out_to_shared_with_me() {
    let fx = fixture();
    let v = view(&fx);
    let cx = cx(fx["today"].as_str().unwrap(), &fx["cases"][0]);
    let theirs: ensydo_types::protocol::SpaceInfo = serde_json::from_value(
        json!({ "id": "theirs", "kind": "list", "role": "editor", "members": 2 }),
    )
    .unwrap();
    let spaces = [theirs];
    let p = page(&v, &cx, &RoutinesLook::default(), &|_| None, None, &spaces);
    // `filed`: kim's, in Theirs, filed in Health.
    assert_eq!(
        drops_of(&p, "filed"),
        ("health", vec!["chores", "empty", "shared"])
    );
    let d = details(&v, &cx, "filed", &|_| None, &spaces, &|_| None).unwrap();
    assert!(d.shared);
}

/// "Shared with me 0" (XpzqG1dE): a heading comes only with a routine under it, but a category's;
/// one shared with the user is always on the page, and dragged out of a category still goes there.
// @feature:habits.categories
#[test]
fn shared_with_me_shows_only_with_a_routine_under_it() {
    let fx = fixture();
    let mut v = view(&fx);
    let cx = cx(fx["today"].as_str().unwrap(), &fx["cases"][0]);
    let keys = |v: &_, by| {
        let look = RoutinesLook {
            by,
            ..RoutinesLook::default()
        };
        let p = page(v, &cx, &look, &|_| None, None, &[]);
        p.groups.into_iter().map(|g| g.key).collect::<Vec<_>>()
    };
    let all = keys(&v, GroupBy::Category);
    assert_eq!(all.last().unwrap(), "shared");
    assert!(all.contains(&"empty".to_owned()));
    // Without the one that's only watched, not filed.
    v.habits
        .retain(|h| h.get("id").and_then(Value::as_str) != Some("watched"));
    let less = keys(&v, GroupBy::Category);
    assert_eq!(less, all[..all.len() - 1]);
    // None at all: by category the categories, by list nothing.
    v.habits.clear();
    assert_eq!(keys(&v, GroupBy::Category), less);
    assert!(keys(&v, GroupBy::List).is_empty());
}

/// The View options' Description (`prefs.routinesDescriptions`): the cards and table rows carry
/// their routine's description only when it's on, never Compact's lines, and none for one without.
// @feature:habits.description
#[test]
fn the_cards_carry_their_descriptions_only_when_the_view_options_show_them() {
    let fx = fixture();
    let mut v = view(&fx);
    for h in &mut v.habits {
        let id = h.get("id").and_then(Value::as_str).unwrap().to_owned();
        let said = match id.as_str() {
            "open" => json!("Ten **minutes**, [why](https://example.org)"),
            "done" => json!("  "),
            _ => continue,
        };
        h.insert("description".into(), said);
    }
    let cx = cx(fx["today"].as_str().unwrap(), &fx["cases"][0]);
    let said = |look: &RoutinesLook, id: &str| {
        let p = page(&v, &cx, look, &|_| None, None, &[]);
        p.groups
            .iter()
            .flat_map(|g| &g.routines)
            .find(|r| r.id == id)
            .unwrap()
            .description
            .clone()
    };
    assert_eq!(said(&RoutinesLook::default(), "open"), None);
    let on = RoutinesLook {
        descriptions: true,
        ..RoutinesLook::default()
    };
    assert_eq!(
        said(&on, "open").as_deref(),
        Some("Ten **minutes**, [why](https://example.org)")
    );
    assert_eq!(said(&on, "done"), None);
    for view in [RoutinesView::Week, RoutinesView::Month, RoutinesView::Year] {
        let l = RoutinesLook { view, ..on.clone() };
        assert!(said(&l, "open").is_some(), "{view:?}");
    }
    let compact = RoutinesLook {
        view: RoutinesView::Compact,
        ..on.clone()
    };
    assert_eq!(said(&compact, "open"), None);
    // The look's key: only when on.
    assert_eq!(
        serde_json::to_value(&on).unwrap(),
        json!({ "descriptions": true })
    );
    let l: RoutinesLook = serde_json::from_value(json!({ "descriptions": true })).unwrap();
    assert!(l.descriptions);
}
