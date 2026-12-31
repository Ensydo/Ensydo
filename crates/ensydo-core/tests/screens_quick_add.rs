//! Quick add's preview on the screens' context (cases of `packages/kernel/test/quickadd.test.ts`).
#![cfg(feature = "screens")]
#![expect(clippy::unwrap_used, reason = "tests")]

use ensydo_core::screens::quick_add::{QuickAddInput, QuickAddPreview, preview};
use ensydo_core::screens::zone::Tz;
use ensydo_core::screens::{Cx, Language};
use ensydo_kernel::view::{ListOwners, Record, ViewData, ViewOptions, project};
use indexmap::IndexMap;
use serde_json::json;

/// Sunday, 11 October 2026, 10:00 in Berlin.
const BERLIN_10AM: i64 = 1_791_705_600_000;
/// Monday, 12 October 2026, 04:00 in Berlin; still Sunday evening in New York.
const NIGHT: i64 = 1_791_770_400_000;

fn list(id: &str, name: &str, order: &str, extra: &serde_json::Value) -> Record {
    let mut fields = json!({ "name": name, "order": order, "deletedAt": null });
    if let (Some(f), Some(e)) = (fields.as_object_mut(), extra.as_object()) {
        f.extend(e.clone());
    }
    Record {
        id: id.into(),
        space_id: id.into(),
        payload: json!({ "type": "list", "schema": 4, "t": "00000000100aa", "fields": fields })
            .as_object()
            .cloned(),
    }
}

fn view() -> ViewData {
    project(
        [
            list("i", "Inbox", "a0", &json!({ "inbox": true })),
            list("w", "Work", "a1", &json!({})),
            list("s", "Shopping", "a2", &json!({})),
            list("ar", "Areaname", "a3", &json!({ "kind": "area" })),
            list("rt", "Routines", "a4", &json!({ "forRoutine": true })),
        ],
        &ViewOptions {
            inbox_name: "Inbox",
            me: Some("u1"),
            watched: &IndexMap::new(),
            owners: &ListOwners::default(),
            german: false,
        },
    )
}

fn cx(zone: &str, language: &str) -> Cx {
    Cx {
        now: 0.0,
        today: String::new(),
        tz: Tz::named(zone),
        me: Some("u1".into()),
        inbox_name: "Inbox".into(),
        language: Language {
            language: language.into(),
            day_first: language != "en",
        },
        week_start: 1,
        email: None,
        people: std::sync::Arc::default(),
        emails: std::sync::Arc::default(),
    }
}

fn input(text: &str, now: i64) -> QuickAddInput {
    QuickAddInput {
        text: text.into(),
        ignored: Vec::new(),
        now,
        note: false,
        picked: false,
    }
}

fn run(text: &str, zone: &str, language: &str, now: i64) -> QuickAddPreview {
    preview(&view(), &cx(zone, language), &input(text, now))
}

fn date(p: &QuickAddPreview) -> (&str, Option<&str>) {
    let s = p.start.as_ref().unwrap();
    (&s.date, s.time.as_deref())
}

#[test]
fn reads_a_day_and_a_time() {
    let p = run("dentist friday 3pm", "Europe/Berlin", "en", BERLIN_10AM);
    assert_eq!(p.title, "dentist");
    assert_eq!(date(&p), ("2026-10-16", Some("15:00")));
    assert_eq!(p.matched.as_deref(), Some("friday 3pm"));
    assert_eq!(p.spans.len(), 1);
    assert_eq!((p.spans[0].start, p.spans[0].end), (8, 18));
}

#[test]
fn reads_tags_and_priority() {
    let p = run(
        "call bob #work #Calls !high tomorrow",
        "Europe/Berlin",
        "en",
        BERLIN_10AM,
    );
    assert_eq!(p.title, "call bob");
    assert_eq!(p.tags, ["work", "Calls"]);
    assert_eq!(p.priority, 3);
    assert_eq!(date(&p), ("2026-10-12", None));
}

#[test]
fn reads_tomorrow_at_nine() {
    let p = run("call mom tomorrow 9am", "Europe/Berlin", "en", BERLIN_10AM);
    assert_eq!(date(&p), ("2026-10-12", Some("09:00")));
}

#[test]
fn reads_a_weekly_repeat() {
    let p = run("bins every monday", "Europe/Berlin", "en", BERLIN_10AM);
    assert_eq!(p.title, "bins");
    assert_eq!(
        p.repeat,
        Some(json!({ "freq": "weekly", "interval": 1, "days": [1] }))
    );
    assert_eq!(date(&p).0, "2026-10-12");
}

#[test]
fn reads_a_deadline_in_braces() {
    let p = run("Report {fri}", "Europe/Berlin", "en", BERLIN_10AM);
    assert_eq!(p.text, "Report");
    assert!(p.start.is_none());
    let d = p.deadline.as_ref().unwrap();
    assert_eq!((d.date.as_str(), d.time.as_deref()), ("2026-10-16", None));
    assert!(p.spans.iter().any(|s| s.deadline));
}

#[test]
fn reads_german() {
    let p = run("Zahnarzt morgen 15 Uhr", "Europe/Berlin", "de", BERLIN_10AM);
    assert_eq!(p.title, "Zahnarzt");
    assert_eq!(date(&p), ("2026-10-12", Some("15:00")));
}

#[test]
fn picks_a_list_by_name_from_the_targets() {
    let p = run("Report ~work tomorrow", "Europe/Berlin", "en", BERLIN_10AM);
    assert_eq!(p.title, "Report");
    assert_eq!(p.list_id.as_deref(), Some("w"));
    assert_eq!(p.spans.len(), 2);
    // Areas and routines' lists aren't targets: the mark stays text.
    for t in ["Ask ~Areaname", "Ask ~Routines"] {
        let p = run(t, "Europe/Berlin", "en", BERLIN_10AM);
        assert_eq!((p.list_id, p.title.as_str()), (None, t));
    }
}

#[test]
fn leaves_an_ignored_phrase_as_text() {
    let mut i = input("Read Friday 3pm", BERLIN_10AM);
    i.ignored = vec!["friday 3pm".into()];
    let p = preview(&view(), &cx("Europe/Berlin", "en"), &i);
    assert_eq!(p.title, "Read Friday 3pm");
    assert!(p.start.is_none() && p.matched.is_none() && p.spans.is_empty());
}

#[test]
fn a_zone_decides_what_tomorrow_is() {
    let berlin = run("pay tomorrow", "Europe/Berlin", "en", NIGHT);
    let new_york = run("pay tomorrow", "America/New_York", "en", NIGHT);
    assert_eq!(date(&berlin).0, "2026-10-13");
    assert_eq!(date(&new_york).0, "2026-10-12");
}

#[test]
fn a_note_keeps_its_words() {
    let mut i = input("Idea friday 3pm !high #x ~shop", BERLIN_10AM);
    i.note = true;
    let p = preview(&view(), &cx("Europe/Berlin", "en"), &i);
    assert_eq!(p.title.trim(), "Idea friday 3pm !high");
    assert_eq!(
        (p.tags, p.list_id.as_deref()),
        (vec!["x".to_owned()], Some("s"))
    );
    assert!(p.start.is_none() && p.deadline.is_none() && p.spans.is_empty());
    assert_eq!(p.priority, 0);
    // The "note:" prefix makes it one, too.
    let p = run("note: call friday", "Europe/Berlin", "en", BERLIN_10AM);
    assert!(p.start.is_none());
}

#[test]
fn serializes_camel_case() {
    let p = run("Milk ~shop", "Europe/Berlin", "en", BERLIN_10AM);
    let v = serde_json::to_value(&p).unwrap();
    assert_eq!(v["listId"], "s");
    let back: QuickAddPreview = serde_json::from_value(v).unwrap();
    assert_eq!(back, p);
    let i: QuickAddInput =
        serde_json::from_value(json!({"text":"a","ignored":[],"now":1,"note":false})).unwrap();
    assert_eq!(i.now, 1);
}

/// With a date picked by hand the title's date words stay its words, unmarked; tags, the priority
/// and a "{fri}" deadline (its mark too) are still read (`NewTaskDraft.svelte` `picked`).
#[test]
fn with_a_date_picked_the_titles_date_words_stay() {
    let mut i = input("lunch friday #work !high {tomorrow}", BERLIN_10AM);
    i.picked = true;
    let p = preview(&view(), &cx("Europe/Berlin", "en"), &i);
    assert_eq!(
        (p.title.as_str(), p.text.as_str()),
        ("lunch friday", "lunch friday")
    );
    assert!(p.start.is_none() && p.repeat.is_none() && p.matched.is_none());
    assert_eq!((p.tags, p.priority), (vec!["work".to_owned()], 3));
    assert_eq!(p.deadline.unwrap().date, "2026-10-12");
    assert_eq!(p.spans.len(), 1);
    assert!(p.spans[0].deadline);
}
