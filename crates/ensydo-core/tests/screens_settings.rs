//! The Settings screen, checked against the web's (`fixtures/settings.fixture.json`, written by
//! `apps/web/src/lib/rust-settings-fixtures.test.ts`): the preferences as `SyncedSettings` resolves
//! a settings record, the accent and formats, and the Tags page.
#![cfg(feature = "screens")]
#![expect(clippy::unwrap_used, reason = "tests: a panic fails the test")]

use std::collections::BTreeMap;

use ensydo_core::screens::members::auto_tag_color;
use ensydo_core::screens::settings::{
    DETAIL_ACTIONS, SectionWords, build, detail_shown, search, toggle_detail_action,
};
use ensydo_kernel::view::{ListOwners, Record, ViewOptions, project};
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
            owners: &ListOwners::default(),
            german: false,
        },
    );
    let cases = fx["cases"].as_array().unwrap();
    assert_eq!(cases.len(), 4);
    for (i, case) in cases.iter().enumerate() {
        let s = build(&view, case["fields"].as_object());
        let mut got = serde_json::to_value(&s).unwrap();
        // How the reminders are said is the core's (the task card's words): checked below.
        got.as_object_mut().unwrap().remove("reminderWords");
        // The native apps' sections and search: checked below.
        got.as_object_mut().unwrap().remove("sections");
        got.as_object_mut().unwrap().remove("search");
        // The user's own profile is the screens' (from their profile space): screens_invitations.rs.
        got.as_object_mut().unwrap().remove("profile");
        // The detail actions' row: checked below.
        got.as_object_mut().unwrap().remove("detailOptions");
        got.as_object_mut().unwrap().remove("detailShown");
        // The profile's kept picture and colours: profile.rs.
        got.as_object_mut().unwrap().remove("ownAvatar");
        got.as_object_mut().unwrap().remove("profileColors");
        // The native apps' picker shows a tag's automatic colour, which the web works out itself.
        for tag in got["tags"].as_array_mut().unwrap() {
            let tag = tag.as_object_mut().unwrap();
            let auto = tag.remove("auto").unwrap();
            assert_eq!(
                auto,
                json!(auto_tag_color(&tag["tag"].as_str().unwrap().to_lowercase()))
            );
        }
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
            owners: &ListOwners::default(),
            german: false,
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

#[test]
fn the_notification_pickers_say_what_is_picked() {
    let fields = json!({
        "defaultReminder": -45.0,
        "overdueNudge": "sometimes",
        "overdueNudgeTime": "06:15",
        "streakReminder": "on",
        "streakReminderTime": "19:00",
    });
    let (prefs, _) = ensydo_core::screens::settings::prefs(fields.as_object());
    let (notify, words) = ensydo_core::screens::settings::notify(&prefs);
    // Another offset than the choices': picked as it is, and said.
    assert_eq!(notify.reminder, Some(-45));
    assert_eq!(
        serde_json::to_value(&words.picked).unwrap(),
        json!({ "kind": "before", "amount": 45, "unit": "minute", "time": null })
    );
    assert_eq!(words.choices.len(), notify.reminders.len());
    assert_eq!(words.choices[0], None);
    assert_eq!(
        serde_json::to_value(&words.choices[5]).unwrap(),
        json!({ "kind": "before", "amount": 1, "unit": "hour", "time": null })
    );
    // Unknown days: every day (`nudgeSettingOf`), at the record's time.
    assert_eq!(
        serde_json::to_value(&notify.nudge).unwrap(),
        json!({ "days": "daily", "time": "06:15" })
    );
    assert_eq!(notify.nudges.len(), 15);
    assert_eq!(notify.streak.as_deref(), Some("19:00"));

    let off = json!({ "defaultReminder": null, "overdueNudge": "off", "streakReminder": "off" });
    let (prefs, _) = ensydo_core::screens::settings::prefs(off.as_object());
    let (notify, words) = ensydo_core::screens::settings::notify(&prefs);
    assert_eq!(notify.reminder, None);
    assert_eq!(words.picked, None);
    assert_eq!(
        serde_json::to_value(&notify.nudge).unwrap(),
        json!({ "days": "off", "time": null })
    );
    assert_eq!(notify.streak, None);
}

#[test]
fn the_sections_are_the_webs_in_its_order_and_search_finds_their_settings() {
    let view = project(
        vec![],
        &ViewOptions {
            inbox_name: "Inbox",
            me: None,
            watched: &IndexMap::new(),
            owners: &ListOwners::default(),
            german: false,
        },
    );
    let s = serde_json::to_value(build(&view, None)).unwrap();
    let ids: Vec<&str> = s["sections"]
        .as_array()
        .unwrap()
        .iter()
        .map(|x| x["id"].as_str().unwrap())
        .collect();
    // section-ids.ts' order, the ones a native app lists.
    assert_eq!(
        ids,
        [
            "profile",
            "appearance",
            "notifications",
            "general",
            "ai",
            "calendars",
            "agents",
            "templates",
            "tags",
            "data",
            "import",
            "plan",
            "groups",
            "privacy",
            "yourfeedback",
            "help",
            "about"
        ]
    );
    assert_eq!(s["sections"][0], json!({ "id": "profile", "group": null }));
    assert_eq!(
        s["sections"][1],
        json!({ "id": "appearance", "group": "app" })
    );
    // Every row's section is listed, and the rows keep search.ts' order.
    let rows = s["search"].as_array().unwrap();
    assert!(
        rows.iter()
            .all(|r| ids.contains(&r["section"].as_str().unwrap()))
    );
    assert_eq!(
        rows[1],
        json!({ "section": "general", "label": "settings_time_format", "words": "24h 12h am pm clock" })
    );
    assert_eq!(
        rows[4],
        json!({ "section": "appearance", "label": "settings_theme", "words": "dark mode light night" })
    );
    // Deleting everything on the device is a native app's whether or not it's signed in.
    assert!(rows.iter().any(|r| r["label"] == "local_delete_group"));
    assert_eq!(
        rows.last().unwrap(),
        &json!({ "section": "about", "label": "settings_get_apps", "words": "android desktop download" })
    );
}

/// The shell's words: a few settings and sections (one French, with an accent).
fn words() -> (BTreeMap<String, String>, BTreeMap<String, SectionWords>) {
    let labels = [
        ("settings_theme", "Thème"),
        ("default_reminder", "Default reminder"),
        ("nudge_setting", "Overdue tasks"),
        ("settings_get_apps", "Get the apps"),
        ("usage_setting", "Usage statistics"),
    ]
    .map(|(k, v)| (k.to_owned(), v.to_owned()))
    .into();
    let sections = [
        ("appearance", "Appearance", "Theme, colours"),
        ("notifications", "Notifications", "Reminders and digests"),
        ("about", "About", ""),
    ]
    .map(|(id, label, desc)| {
        let w = SectionWords {
            label: label.to_owned(),
            desc: desc.to_owned(),
        };
        (id.to_owned(), w)
    })
    .into();
    (labels, sections)
}

#[test]
fn search_finds_settings_before_sections_without_case_or_accents() {
    let (labels, sections) = words();
    let titles = |q: &str| -> Vec<(String, bool)> {
        search(q, &labels, &sections)
            .hits
            .into_iter()
            .map(|h| (h.title, h.setting))
            .collect()
    };
    let s = |t: &str, setting| (t.to_owned(), setting);
    // The setting first (by its label), then the section (by its description).
    assert_eq!(
        titles(" REMIND "),
        [s("Default reminder", true), s("Notifications", false)]
    );
    // Accents don't matter, either way round; other words find a setting too.
    assert_eq!(titles("theme"), [s("Thème", true), s("Appearance", false)]);
    assert_eq!(titles("thème"), titles("theme"));
    assert_eq!(titles("night"), [s("Thème", true)]);
    assert_eq!(titles("late"), [s("Overdue tasks", true)]);
    // In the table's order: the settings', then the sections'.
    assert_eq!(
        titles("a"),
        [
            s("Thème", true),
            s("Default reminder", true),
            s("Overdue tasks", true),
            s("Get the apps", true),
            s("Appearance", false),
            s("Notifications", false),
            s("About", false),
        ]
    );
    // Nothing typed finds nothing; a row this app doesn't have is never found.
    assert!(titles("  ").is_empty());
    assert!(titles("usage statistics").is_empty());
    assert!(titles("qwxz").is_empty());
    // The results say the query they're for, as sent.
    assert_eq!(search(" remind", &labels, &sections).query, " remind");
}

#[test]
fn search_is_a_screen_of_its_own() {
    use ensydo_core::screens::{Screen, ScreenKey};
    let key: ScreenKey = serde_json::from_value(json!({
        "screen": "settingsSearch",
        "query": "dark",
        "labels": { "settings_theme": "Theme" },
        "sections": { "appearance": { "label": "Appearance", "desc": "" } },
    }))
    .unwrap();
    assert!(matches!(key, ScreenKey::SettingsSearch { .. }));
    let (labels, sections) = words();
    let model = serde_json::to_value(Screen::SettingsSearch(Box::new(search(
        "dark", &labels, &sections,
    ))))
    .unwrap();
    assert_eq!(
        model,
        json!({
            "screen": "settingsSearch",
            "query": "dark",
            "hits": [{ "section": "appearance", "title": "Thème", "setting": true }],
        })
    );
}

// @feature:tasks.detail-actions
#[test]
fn the_detail_actions_shown_are_the_chosen_ones_in_the_rows_order() {
    let view = project(
        Vec::new(),
        &ViewOptions {
            inbox_name: "Inbox",
            me: Some("u1"),
            watched: &IndexMap::new(),
            owners: &ListOwners::default(),
            german: false,
        },
    );
    let s = build(&view, None);
    assert_eq!(s.detail_options, DETAIL_ACTIONS);
    assert_eq!(s.detail_shown, ["due", "checklist"]);
    let fields = json!({ "detailActions": ["pin", "later-app", "due", "tags"] });
    let s = build(&view, fields.as_object());
    assert_eq!(s.detail_shown, ["due", "tags", "pin"]);

    let v = |a: &[&str]| a.iter().map(|s| (*s).to_owned()).collect::<Vec<_>>();
    assert_eq!(detail_shown(&v(&["x", "link"])), ["link"]);
    // On: in the row's order, a newer app's name kept after the known ones.
    assert_eq!(
        toggle_detail_action(&v(&["checklist", "later-app", "due"]), "priority", true),
        ["due", "priority", "checklist", "later-app"]
    );
    assert_eq!(
        toggle_detail_action(&v(&["due", "checklist"]), "due", false),
        ["checklist"]
    );
    assert_eq!(toggle_detail_action(&v(&["due"]), "due", true), ["due"]);
}
