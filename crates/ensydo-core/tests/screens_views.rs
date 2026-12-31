//! Anytime, Someday and saved filters, checked against the web (`fixtures/views.fixture.json`,
//! written by `apps/web/src/lib/rust-views-fixtures.test.ts` from the web's real pickers and
//! `arrange`).
#![cfg(feature = "screens")]
#![expect(clippy::unwrap_used, reason = "tests: a panic fails the test")]

use ensydo_core::screens::ScreenKey;
use ensydo_core::screens::arrange::{GroupKey, ViewConfig};
use ensydo_core::screens::list::{DoneMode, ListLook};
use ensydo_core::screens::views::{self, ViewKind, ViewScreen};
use ensydo_core::screens::zone::Tz;
use ensydo_core::screens::{Cx, Language};
use ensydo_kernel::tags::tag_key;
use ensydo_kernel::view::{ListOwners, Record, ViewData, ViewOptions, project};
use indexmap::IndexMap;
use serde_json::{Value, json};

fn fixture() -> Value {
    serde_json::from_str(include_str!("../fixtures/views.fixture.json")).unwrap()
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
            german: false,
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

fn laid(s: &ViewScreen) -> Value {
    let groups: Vec<Value> = s
        .groups
        .iter()
        .map(|g| {
            let ids: Vec<&str> = g.rows.iter().map(|r| r.id.as_str()).collect();
            json!({ "key": web_key(&g.key), "ids": ids })
        })
        .collect();
    let done: Vec<&str> = s.done.iter().map(|r| r.id.as_str()).collect();
    json!({ "groups": groups, "done": done, "offersDone": s.offers_done })
}

// @feature:views.anytime @feature:views.someday @feature:views.saved-filters
// @feature:tags.view @feature:tags.nested
#[test]
fn anytime_someday_saved_filters_and_tags_lay_out_as_the_web() {
    let f = fixture();
    let v = view(&f);
    let cx = cx(f["today"].as_str().unwrap());
    let cases = f["cases"].as_array().unwrap();
    assert_eq!(cases.len(), 803);
    for c in cases {
        let kind: ViewKind = serde_json::from_value(c["view"].clone()).unwrap();
        let config: ViewConfig = serde_json::from_value(c["config"].clone()).unwrap();
        let mode = c["mode"].as_str().unwrap();
        let look = ListLook {
            view: Some(config),
            show_done: Some(mode != "off"),
            done_section: Some(mode == "section"),
            ..Default::default()
        };
        let s = views::build(&v, &cx, &kind, &look).unwrap();
        let want = match mode {
            "off" => DoneMode::Off,
            "inline" => DoneMode::Inline,
            _ => DoneMode::Section,
        };
        assert_eq!(s.options.done_mode, want);
        assert_eq!(
            laid(&s),
            c["laid"],
            "{kind:?} {config:?} completed {mode}: {}",
            serde_json::to_string(&laid(&s)).unwrap()
        );
    }
}

#[test]
fn a_view_without_a_look_starts_as_the_web_and_a_gone_filter_is_missing() {
    let f = fixture();
    let v = view(&f);
    let cx = cx(f["today"].as_str().unwrap());
    let s = views::build(&v, &cx, &ViewKind::Anytime, &ListLook::default()).unwrap();
    assert_eq!(s.options.done_mode, DoneMode::Off);
    assert!(matches!(
        s.groups.first().map(|g| &g.key),
        Some(GroupKey::Pinned)
    ));
    let names: Vec<_> = s
        .groups
        .iter()
        .filter_map(|g| g.list_name.as_deref())
        .collect();
    assert_eq!(names, ["L", "M"]);
    let shown = ListLook {
        show_done: Some(true),
        ..Default::default()
    };
    let s = views::build(&v, &cx, &ViewKind::Someday, &shown).unwrap();
    assert_eq!(s.options.done_mode, DoneMode::Section);
    let filter = views::build(&v, &cx, &ViewKind::Filter { id: "f1".into() }, &shown).unwrap();
    assert_eq!(filter.name.as_deref(), Some("Filter f1"));
    let gone = ViewKind::Filter { id: "nope".into() };
    assert!(views::build(&v, &cx, &gone, &shown).is_none());
}

#[test]
fn the_view_key_reads_as_json() {
    let key: ScreenKey = serde_json::from_value(
        json!({ "screen": "view", "view": { "kind": "filter", "id": "f1" } }),
    )
    .unwrap();
    assert_eq!(
        key,
        ScreenKey::View {
            view: ViewKind::Filter { id: "f1".into() },
            look: ListLook::default()
        }
    );
}

// @feature:notes.list-description
#[test]
fn a_saved_filter_shows_its_description_and_the_other_views_none() {
    let mut f = fixture();
    let cx = cx(f["today"].as_str().unwrap());
    let filter = ViewKind::Filter { id: "f1".into() };
    let look = ListLook::default();
    let describe = |f: &mut Value, description: &str| {
        let records = f["records"].as_array_mut().unwrap();
        let r = records.iter_mut().find(|r| r["id"] == "f1").unwrap();
        r["payload"]["fields"]["description"] = json!(description);
    };
    describe(&mut f, "**Focus** first");
    let v = view(&f);
    let s = views::build(&v, &cx, &filter, &look).unwrap();
    assert_eq!(s.description.as_deref(), Some("**Focus** first"));
    let model = serde_json::to_value(&s).unwrap();
    assert_eq!(model["description"], "**Focus** first");
    let anytime = views::build(&v, &cx, &ViewKind::Anytime, &look).unwrap();
    assert_eq!(anytime.description, None);
    // Emptied, as the web's field saves it: none, and the model leaves it out.
    describe(&mut f, "");
    let s = views::build(&view(&f), &cx, &filter, &look).unwrap();
    assert_eq!(s.description, None);
    assert!(
        serde_json::to_value(&s)
            .unwrap()
            .get("description")
            .is_none()
    );
}
