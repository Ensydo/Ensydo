//! The Settings screen, checked against the web's (`fixtures/settings.fixture.json`, written by
//! `apps/web/src/lib/rust-settings-fixtures.test.ts`): the preferences as `SyncedSettings` resolves
//! a settings record, the accent and formats, and the Tags page.
#![cfg(feature = "screens")]
#![expect(clippy::unwrap_used, reason = "tests: a panic fails the test")]

use ensydo_core::screens::settings::build;
use ensydo_kernel::view::{Record, ViewOptions, project};
use indexmap::IndexMap;
use serde_json::{Value, json};

fn fixture() -> Value {
    serde_json::from_str(include_str!("../fixtures/settings.fixture.json")).unwrap()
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

#[test]
fn the_settings_screen_is_the_webs() {
    let fx = fixture();
    let records: Vec<Record> = fx["records"]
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
    let view = project(
        records,
        &ViewOptions {
            inbox_name: "Inbox",
            me: fx["me"].as_str(),
            watched: &watched,
        },
    );
    let cases = fx["cases"].as_array().unwrap();
    assert_eq!(cases.len(), 4);
    for (i, case) in cases.iter().enumerate() {
        let s = build(&view, case["fields"].as_object());
        let mut got = serde_json::to_value(&s).unwrap();
        let want = case.as_object().unwrap();
        got.as_object_mut()
            .unwrap()
            .insert("fields".into(), case["fields"].clone());
        assert_eq!(n(&got), n(&Value::Object(want.clone())), "case {i}");
    }
}

#[test]
fn a_value_of_a_shape_this_version_cant_show_is_the_fallback_but_held() {
    let fields = json!({ "showCounts": "no", "detailActions": [1], "defaultReminder": null });
    let (prefs, held) = ensydo_core::screens::settings::prefs(fields.as_object());
    assert!(prefs.show_counts);
    assert_eq!(prefs.detail_actions, ["due", "checklist"]);
    assert_eq!(prefs.default_reminder, None);
    // Held as the web counts it: the record has them, so no device copy goes over them.
    assert_eq!(held, ["showCounts", "defaultReminder", "detailActions"]);
}

#[test]
fn a_note_swipes_only_what_fits_a_note() {
    let view = project(
        vec![],
        &ViewOptions {
            inbox_name: "Inbox",
            me: None,
            watched: &IndexMap::new(),
        },
    );
    let fields = json!({ "swipeRight": "tomorrow", "swipeLeft": "menu" });
    let s = serde_json::to_value(build(&view, fields.as_object())).unwrap();
    assert_eq!(
        s["swipes"],
        json!({
            "task": { "right": "tomorrow", "left": "menu" },
            "note": { "right": "none", "left": "menu" },
        })
    );
    assert_eq!(s["swipeOptions"][0], "select");
    assert_eq!(s["swipeOptions"][7], "none");
}
