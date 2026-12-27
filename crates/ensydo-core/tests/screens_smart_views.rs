//! Today, Upcoming and Assigned as View options arrange them, checked against the web
//! (`fixtures/smart-views.fixture.json`, written by
//! `apps/web/src/lib/rust-smart-views-fixtures.test.ts` from the web's real pickers,
//! `arrangeToday` and `arrange`; 4jaNp1Lu).
#![cfg(feature = "screens")]
#![expect(clippy::unwrap_used, reason = "tests: a panic fails the test")]

use ensydo_core::screens::ScreenKey;
use ensydo_core::screens::arrange::{GroupKey, Grouping, OverduePlace, Picked, ViewConfig};
use ensydo_core::screens::list::{DoneMode, ListLook};
use ensydo_core::screens::row::Row;
use ensydo_core::screens::today::{self, Today};
use ensydo_core::screens::upcoming::{self, GroupKind, Upcoming};
use ensydo_core::screens::views::{self, ViewKind, ViewScreen};
use ensydo_core::screens::zone::Tz;
use ensydo_core::screens::{Cx, Language};
use ensydo_kernel::tags::tag_key;
use ensydo_kernel::view::{Record, ViewData, ViewOptions, project};
use indexmap::IndexMap;
use serde_json::{Value, json};

fn fixture() -> Value {
    serde_json::from_str(include_str!("../fixtures/smart-views.fixture.json")).unwrap()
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
        },
    )
}

fn cx(today: &str) -> Cx {
    Cx {
        now: 1_781_000_000_000.0,
        today: today.into(),
        tz: Tz::named("Europe/Berlin"),
        me: Some("u1".into()),
        inbox_name: "Inbox".into(),
        language: Language::default(),
        week_start: 1,
        email: None,
        people: std::sync::Arc::default(),
        emails: std::sync::Arc::default(),
    }
}

/// The web's group key (`arrange.ts`).
fn web_key(k: &GroupKey) -> String {
    match k {
        GroupKey::Pinned => "pinned".into(),
        GroupKey::All => "all".into(),
        GroupKey::Overdue => "overdue".into(),
        GroupKey::Day { date, .. } => date.clone(),
        GroupKey::Later => "later".into(),
        GroupKey::NoDate => "none".into(),
        GroupKey::Priority { priority } => format!("p{priority}"),
        GroupKey::Tag { tag } => format!("#{}", tag_key(tag)),
        GroupKey::NoTag => "no-tag".into(),
        GroupKey::List { id } => id.clone(),
        GroupKey::Week => "week".into(),
        GroupKey::Earlier => "earlier".into(),
    }
}

fn group<'a>(key: impl Into<String>, ids: impl IntoIterator<Item = &'a str>) -> Value {
    json!({ "key": key.into(), "ids": ids.into_iter().collect::<Vec<_>>() })
}

fn ids(rows: &[Row]) -> impl Iterator<Item = &str> {
    rows.iter().map(|r| r.id.as_str())
}

/// Today as `arrangeToday` lists its groups: pinned, Overdue (or after the evening), the day's,
/// This Evening.
fn laid_today(t: &Today) -> Value {
    let rows = |r: &[ensydo_core::screens::row::TaskRow]| {
        r.iter().map(|r| r.id.clone()).collect::<Vec<_>>()
    };
    let mut groups = Vec::new();
    let mut part = |key: &str, ids: Vec<String>| {
        if !ids.is_empty() {
            groups.push(json!({ "key": key, "ids": ids }));
        }
    };
    let bottom = t.options.view.overdue == Some(OverduePlace::Bottom);
    part("pinned", rows(&t.pinned));
    if !bottom {
        part("overdue", rows(&t.overdue));
    }
    for g in &t.groups {
        part(&web_key(&g.key), rows(&g.rows));
    }
    part("evening", rows(&t.evening));
    if bottom {
        part("overdue", rows(&t.overdue));
    }
    json!({ "groups": groups, "done": rows(&t.done) })
}

/// Upcoming as `arrange` lists its groups.
fn laid_upcoming(u: &Upcoming) -> Value {
    let mut groups = Vec::new();
    if !u.pinned.is_empty() {
        groups.push(group("pinned", ids(&u.pinned)));
    }
    for g in &u.groups {
        let key = match g.kind {
            GroupKind::Overdue => "overdue".to_owned(),
            GroupKind::Day => g.date.clone().unwrap(),
            GroupKind::Later => "later".to_owned(),
            GroupKind::None => "none".to_owned(),
        };
        groups.push(group(key, ids(&g.rows)));
    }
    for g in &u.parts {
        groups.push(group(web_key(&g.key), ids(&g.rows)));
    }
    json!({ "groups": groups, "done": ids(&u.done).collect::<Vec<_>>() })
}

fn laid_view(s: &ViewScreen) -> Value {
    let groups: Vec<Value> = s
        .groups
        .iter()
        .map(|g| group(web_key(&g.key), ids(&g.rows)))
        .collect();
    json!({ "groups": groups, "done": ids(&s.done).collect::<Vec<_>>() })
}

fn look(config: ViewConfig, mode: &str) -> ListLook {
    ListLook {
        view: Some(config),
        show_done: Some(mode != "off"),
        done_section: Some(mode == "section"),
        ..Default::default()
    }
}

// @feature:views.sort-group @feature:views.options @feature:views.today @feature:views.upcoming
#[test]
fn today_upcoming_and_assigned_arrange_as_the_web_in_every_view_option() {
    let f = fixture();
    let v = view(&f);
    let cx = cx(f["today"].as_str().unwrap());
    let cases = f["cases"].as_array().unwrap();
    assert_eq!(cases.len(), 359);
    for c in cases {
        let kind = c["view"].as_str().unwrap();
        // Each case is a view option someone chose (the web lays it out as chosen).
        let config = ViewConfig {
            picked: Some(Picked::ALL),
            ..serde_json::from_value(c["config"].clone()).unwrap()
        };
        let mode = c["mode"].as_str().unwrap();
        let look = look(config, mode);
        let want = match mode {
            "off" => DoneMode::Off,
            "inline" => DoneMode::Inline,
            _ => DoneMode::Section,
        };
        let (laid, options) = match kind {
            "today" => {
                let t = today::build(&v, &cx, &|_| None, &look);
                (laid_today(&t), t.options)
            }
            "upcoming" => {
                let u = upcoming::build(&v, &cx, &look);
                (laid_upcoming(&u), u.options)
            }
            _ => {
                let s = views::build(&v, &cx, &ViewKind::Assigned, &look).unwrap();
                (laid_view(&s), s.options)
            }
        };
        assert_eq!(options.done_mode, want);
        assert_eq!(options.view, config);
        assert_eq!(
            laid,
            c["laid"],
            "{kind} {config:?} completed {mode}: {}",
            serde_json::to_string(&laid).unwrap()
        );
    }
}

#[test]
fn without_a_look_they_start_as_the_web() {
    let f = fixture();
    let v = view(&f);
    let cx = cx(f["today"].as_str().unwrap());
    let start = |kind: &str| {
        f["cases"]
            .as_array()
            .unwrap()
            .iter()
            .find(|c| c["view"] == kind && c["mode"] == "off")
            .unwrap()["laid"]
            .clone()
    };
    let none = ListLook::default();
    let t = today::build(&v, &cx, &|_| None, &none);
    assert_eq!(t.options.done_mode, DoneMode::Off);
    // Today's own default on the native app is by date, most important first (6zRmgfRH); by
    // list, by date it lays out as the web's.
    let by_list: ListLook = serde_json::from_value(
        serde_json::json!({ "view": { "group": "list", "sort": "due", "dir": "asc", "picked": 7 } }),
    )
    .unwrap();
    let t = today::build(&v, &cx, &|_| None, &by_list);
    assert_eq!(t.options.group, Grouping::List);
    assert_eq!(laid_today(&t), start("today"));
    let u = upcoming::build(&v, &cx, &none);
    assert_eq!(u.options.group, Grouping::Due);
    assert_eq!(laid_upcoming(&u), start("upcoming"));
    assert!(
        !u.empty.is_empty(),
        "grouped by date, a drag shows the empty days"
    );
    let s = views::build(&v, &cx, &ViewKind::Assigned, &none).unwrap();
    assert_eq!(s.options.sort, ensydo_core::screens::arrange::Sorting::Due);
    assert_eq!(laid_view(&s), start("assigned"));
}

#[test]
fn the_keys_take_a_look_and_read_without_one() {
    let k: ScreenKey = serde_json::from_value(json!({ "screen": "today" })).unwrap();
    assert_eq!(k, ScreenKey::today());
    let k: ScreenKey = serde_json::from_value(json!({
        "screen": "upcoming",
        "look": { "view": { "group": "priority", "sort": "title", "dir": "desc" }, "showDone": true }
    }))
    .unwrap();
    let ScreenKey::Upcoming { look } = &k else {
        panic!("{k:?}")
    };
    assert_eq!(look.view.unwrap().group, Grouping::Priority);
    assert_eq!(
        serde_json::to_value(ScreenKey::today()).unwrap(),
        json!({ "screen": "today" })
    );
    let k: ScreenKey = serde_json::from_value(json!({
        "screen": "view", "view": { "kind": "assigned" }
    }))
    .unwrap();
    assert!(matches!(
        k,
        ScreenKey::View {
            view: ViewKind::Assigned,
            ..
        }
    ));
    // Today's Overdue place, and one this version doesn't know read as unset.
    let c: ViewConfig = serde_json::from_value(
        json!({ "group": "list", "sort": "due", "dir": "asc", "overdue": "bottom" }),
    )
    .unwrap();
    assert_eq!(c.overdue, Some(OverduePlace::Bottom));
    let c: ViewConfig = serde_json::from_value(
        json!({ "group": "list", "sort": "due", "dir": "asc", "overdue": "middle" }),
    )
    .unwrap();
    assert_eq!(c.overdue, None);
}
