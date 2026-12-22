//! A new task's card before it's added (`screens::draft_card`): the picks a tap at a time, and
//! the card that shows them, with no task behind it (Xy5okTUc).
#![cfg(feature = "screens")]

use ensydo_core::features::add::AddedFrom;
use ensydo_core::features::when::Edit;
use ensydo_core::screens::draft_card::{DraftCard, DraftEdit, DraftInput, Title, build};
use ensydo_core::screens::quick_add::QuickAddInput;
use ensydo_core::screens::zone::Tz;
use ensydo_core::screens::{Cx, Language};
use ensydo_kernel::tasks::Obj;
use ensydo_kernel::view::{Record, ViewData, ViewOptions, project};
use indexmap::IndexMap;
use serde_json::json;

// 2030-01-01 12:00 UTC.
const NOW: i64 = 1_893_499_200_000;

fn view() -> ViewData {
    let watched = IndexMap::new();
    // The Inbox: the add's plan needs a list to read a title for.
    let inbox = Record {
        id: "inbox".into(),
        space_id: "inbox".into(),
        payload: json!({ "type": "list", "schema": 4, "t": "00000000100aa",
            "fields": { "name": "Inbox", "inbox": true, "order": "a0" } })
        .as_object()
        .cloned(),
    };
    let garden = Record {
        id: "garden".into(),
        space_id: "garden".into(),
        payload: json!({ "type": "list", "schema": 4, "t": "00000000100aa",
            "fields": { "name": "Garden", "order": "a1" } })
        .as_object()
        .cloned(),
    };
    project(
        vec![inbox, garden],
        &ViewOptions {
            inbox_name: "Inbox",
            me: Some("me"),
            watched: &watched,
        },
    )
}

fn cx() -> Cx {
    Cx {
        #[expect(clippy::cast_precision_loss, reason = "ms, < 2^53")]
        now: NOW as f64,
        today: "2030-01-01".into(),
        tz: Tz::named("UTC"),
        me: Some("me".into()),
        inbox_name: "Inbox".into(),
        language: Language::default(),
        week_start: 1,
        email: None,
    }
}

fn tap(fields: &Obj, edit: Option<DraftEdit>) -> DraftCard {
    build(
        &view(),
        &cx(),
        DraftInput {
            picks: fields.clone(),
            title: None,
            list: Some("inbox".into()),
            now: NOW,
            edit,
        },
    )
}

#[test]
fn nothing_picked_is_an_empty_card_whose_picker_starts_today() {
    let d = tap(&Obj::new(), None);
    assert!(d.picks.is_empty());
    assert!(d.card.row.start.is_none() && d.card.row.tags.is_empty());
    assert_eq!(d.card.row.priority, 0);
    assert!(d.card.assignee.is_none());
    assert!(d.card.picker.draft, "the picker's start is a draft: today");
}

#[test]
fn a_date_picked_in_the_when_picker_is_kept_and_shown() {
    let d = tap(
        &Obj::new(),
        Some(DraftEdit::When {
            edit: Edit::Quick {
                date: "2030-01-02".into(),
                evening: true,
            },
        }),
    );
    assert_eq!(d.picks["start"]["date"], "2030-01-02");
    assert_eq!(d.picks["evening"], true);
    assert!(d.card.row.start.is_some() && d.card.row.evening);
    assert!(!d.card.picker.draft);
    // Then Someday: no start, nor This Evening.
    let d = tap(
        &d.picks,
        Some(DraftEdit::When {
            edit: Edit::Typed {
                text: "someday".into(),
            },
        }),
    );
    assert_eq!(d.picks["start"], json!(null));
    assert_eq!(d.picks["someday"], true);
    assert!(d.card.row.someday && d.card.row.start.is_none());
}

#[test]
fn tags_priority_and_assignee_are_picked_as_on_a_tasks_card() {
    let tag = |fields: &Obj, tag: &str, add: bool| {
        tap(
            fields,
            Some(DraftEdit::Tag {
                tag: tag.into(),
                add,
            }),
        )
        .picks
    };
    let f = tag(&Obj::new(), "Home", true);
    let f = tag(&f, "home", true);
    let f = tag(&f, "work", true);
    assert_eq!(f["tags"], json!(["Home", "work"]), "one per spelling");
    let f = tag(&f, "HOME", false);
    let f = tap(&f, Some(DraftEdit::Priority { priority: 7 })).picks;
    let d = tap(
        &f,
        Some(DraftEdit::Assignee {
            assignee: Some("me".into()),
        }),
    );
    assert_eq!(d.card.row.tags, ["work"]);
    assert_eq!(d.card.row.priority, 3, "high at most");
    let a = d.card.assignee.unwrap();
    assert!(a.you && a.id == "me");
    let d = tap(&d.picks, Some(DraftEdit::Assignee { assignee: None }));
    assert!(d.card.assignee.is_none());
}

#[test]
fn the_shells_json() {
    let input: DraftInput = serde_json::from_value(json!({
        "picks": { "priority": 1 },
        "list": "inbox",
        "now": NOW,
        "edit": { "pick": "when", "edit": "deadline", "date": "2030-01-05" },
    }))
    .unwrap();
    let d = build(&view(), &cx(), input);
    assert_eq!(d.picks["deadline"]["date"], "2030-01-05");
    assert_eq!(d.picks["priority"], 1);
    let out = serde_json::to_value(&d).unwrap();
    assert!(out["card"]["picker"].is_object() && out["picks"].is_object());
    let tag: DraftInput = serde_json::from_value(json!({
        "now": NOW, "edit": { "pick": "tag", "tag": "x", "add": true },
    }))
    .unwrap();
    assert!(tag.picks.is_empty() && tag.list.is_none() && tag.title.is_none());
}

fn titled(picks: &Obj, text: &str, from: AddedFrom, edit: Option<DraftEdit>) -> DraftCard {
    build(
        &view(),
        &cx(),
        DraftInput {
            picks: picks.clone(),
            title: Some(Title {
                input: QuickAddInput {
                    text: text.into(),
                    ignored: vec![],
                    now: NOW,
                    note: false,
                },
                from,
                notebooks: vec![],
            }),
            list: None,
            now: NOW,
            edit,
        },
    )
}

/// The card shows what the title and the screen give where nothing's picked, and a tap in the
/// When picker starts from it and keeps all of it (`shown`, `change`).
#[test]
fn the_titles_date_and_tags_show_and_a_tap_starts_from_them() {
    let d = titled(
        &Obj::new(),
        "Call Bob tomorrow #home",
        AddedFrom::Other,
        None,
    );
    assert!(d.picks.is_empty(), "nothing picked");
    assert_eq!(
        d.card.row.start.as_ref().map(|s| s.date.as_str()),
        Some("2030-01-02")
    );
    assert_eq!(d.card.row.tags, ["home"]);
    let d = titled(
        &d.picks,
        "Call Bob tomorrow #home",
        AddedFrom::Other,
        Some(DraftEdit::When {
            edit: Edit::Time {
                which: ensydo_core::features::when::Which::Start,
                time: Some("15:00".into()),
            },
        }),
    );
    assert_eq!(
        d.picks["start"],
        json!({ "date": "2030-01-02", "time": "15:00" })
    );
    // A tag picked keeps the title's out of the picks: the title says them.
    let d = titled(
        &d.picks,
        "Call Bob tomorrow #home",
        AddedFrom::Other,
        Some(DraftEdit::Tag {
            tag: "work".into(),
            add: true,
        }),
    );
    assert_eq!(d.picks["tags"], json!(["work"]));
    assert_eq!(d.card.row.tags, ["work", "home"]);
}

/// Added from Today with a blank title: the card shows today, and a reminder keeps it.
#[test]
fn todays_date_holds_with_a_blank_title() {
    let d = titled(&Obj::new(), "", AddedFrom::Today, None);
    assert_eq!(
        d.card.row.start.as_ref().map(|s| s.date.as_str()),
        Some("2030-01-01")
    );
    let d = titled(
        &d.picks,
        "",
        AddedFrom::Today,
        Some(DraftEdit::When {
            edit: Edit::Repeat {
                change: serde_json::from_value(json!({ "edit": "unit", "unit": "week" })).unwrap(),
            },
        }),
    );
    assert_eq!(d.picks["start"]["date"], "2030-01-01");
    assert!(d.picks["repeat"].is_object());
}

/// A `~list` in the title: the card says where it goes (`goesTo`), and nothing when that's the
/// card's own list (hkuvXXNi).
#[test]
fn the_titles_list_shows_where_it_goes() {
    let input = |text: &str| DraftInput {
        picks: Obj::new(),
        title: Some(Title {
            input: QuickAddInput {
                text: text.into(),
                ignored: vec![],
                now: NOW,
                note: false,
            },
            from: AddedFrom::List {
                id: "inbox".into(),
                place: None,
            },
            notebooks: vec![],
        }),
        list: Some("inbox".into()),
        now: NOW,
        edit: None,
    };
    assert_eq!(
        build(&view(), &cx(), input("Mow ~garden")).goes.as_deref(),
        Some("garden")
    );
    assert_eq!(build(&view(), &cx(), input("Mow")).goes, None);
    assert_eq!(build(&view(), &cx(), input("")).goes, None);
    let out = serde_json::to_value(build(&view(), &cx(), input("Mow ~garden"))).unwrap();
    assert_eq!(out["goes"], "garden");
}

/// Written into a notebook (`~garden`, a notebook on this device), the card turns into a note's
/// (`NewTaskDraft.svelte`'s `$effect`): its words stay words, no date read from them. Started as
/// a note, it's one whatever the title.
#[test]
fn a_notebook_in_the_title_makes_it_a_note() {
    let input = |text: &str, note: bool, notebooks: &[&str]| DraftInput {
        picks: Obj::new(),
        title: Some(Title {
            input: QuickAddInput {
                text: text.into(),
                ignored: vec![],
                now: NOW,
                note,
            },
            from: AddedFrom::List {
                id: "inbox".into(),
                place: None,
            },
            notebooks: notebooks.iter().map(|s| (*s).to_owned()).collect(),
        }),
        list: Some("inbox".into()),
        now: NOW,
        edit: None,
    };
    let d = build(
        &view(),
        &cx(),
        input("Ideas tomorrow ~garden", false, &["garden"]),
    );
    assert!(d.note);
    assert_eq!(d.goes.as_deref(), Some("garden"));
    assert!(d.card.row.start.is_none(), "a note's words stay words");
    // Not a notebook on this device: a task, its date read.
    let d = build(&view(), &cx(), input("Ideas tomorrow ~garden", false, &[]));
    assert!(!d.note);
    assert!(d.card.row.start.is_some());
    assert!(build(&view(), &cx(), input("Ideas", true, &[])).note);
    assert!(
        !build(&view(), &cx(), input("", false, &["inbox"])).note,
        "nothing written yet"
    );
    let out = serde_json::to_value(build(
        &view(),
        &cx(),
        input("x ~garden", false, &["garden"]),
    ))
    .unwrap();
    assert_eq!(out["note"], true);
    let back: DraftInput = serde_json::from_value(json!({
        "now": NOW,
        "title": { "input": { "text": "x", "ignored": [], "now": NOW, "note": false }, "from": { "from": "other" } },
    }))
    .unwrap();
    assert!(back.title.unwrap().notebooks.is_empty());
}

/// German titles reach the card as the add reads them (the screens' language).
#[test]
fn a_german_title_shows_its_date_and_list() {
    let mut cx = cx();
    cx.language = Language {
        language: "de".into(),
        day_first: true,
    };
    let d = build(
        &view(),
        &cx,
        DraftInput {
            picks: Obj::new(),
            title: Some(Title {
                input: QuickAddInput {
                    text: "Rasen mähen morgen #draußen !hoch ~garden".into(),
                    ignored: vec![],
                    now: NOW,
                    note: false,
                },
                from: AddedFrom::Other,
                notebooks: vec![],
            }),
            list: None,
            now: NOW,
            edit: None,
        },
    );
    assert_eq!(
        d.card.row.start.as_ref().map(|s| s.date.as_str()),
        Some("2030-01-02")
    );
    assert_eq!(d.card.row.tags, ["draußen"]);
    assert_eq!(d.card.row.priority, 3);
    assert_eq!(d.goes.as_deref(), Some("garden"));
}
