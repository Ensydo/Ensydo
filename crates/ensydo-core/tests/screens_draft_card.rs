//! A new task's card before it's added (`screens::draft_card`): the picks a tap at a time, and
//! the card that shows them, with no task behind it (Xy5okTUc).
#![cfg(feature = "screens")]

use ensydo_core::features::add::{AddGroup, AddedFrom, DraftLine, plan};
use ensydo_core::features::when::Edit;
use ensydo_core::screens::draft_card::{
    DraftCard, DraftChecklist, DraftEdit, DraftFile, DraftInput, Title, build, draft_checklist,
};
use ensydo_core::screens::quick_add::QuickAddInput;
use ensydo_core::screens::zone::Tz;
use ensydo_core::screens::{Cx, Language};
use ensydo_kernel::tasks::Obj;
use ensydo_kernel::view::{ListOwners, Record, ViewData, ViewOptions, project};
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
            owners: &ListOwners::default(),
            german: false,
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
        people: std::sync::Arc::default(),
        emails: std::sync::Arc::default(),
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
            files: vec![],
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
fn a_length_picked_brings_todays_draft_along() {
    let d = tap(
        &Obj::new(),
        Some(DraftEdit::When {
            edit: Edit::LengthTyped {
                text: "3 days".into(),
            },
        }),
    );
    assert_eq!(d.picks["duration"], 4320);
    assert!(d.picks["start"].is_object() && !d.card.picker.draft);
    assert!(d.card.picker.length.last_day.is_some());
    // The tile's × takes it away and leaves the day.
    let d = tap(
        &d.picks,
        Some(DraftEdit::When {
            edit: Edit::ClearTime,
        }),
    );
    assert_eq!(d.picks["duration"], json!(null));
    assert!(d.picks["start"].is_object());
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
                    picked: false,
                },
                from,
                notebooks: vec![],
            }),
            list: None,
            now: NOW,
            edit,
            files: vec![],
        },
    )
}

#[test]
fn hours_dragged_over_in_the_calendar_show_as_the_length() {
    let from = AddedFrom::Calendar {
        date: "2030-01-02".into(),
        minute: Some(600),
        // (In the quarter hour that ends at 11:30.)
        end: Some(680),
        quarter: false,
    };
    let d = titled(&Obj::new(), "Call", from, None);
    let length = d.card.picker.length;
    assert_eq!(length.ends.as_deref(), Some("11:30"));
    assert!(length.other, "90 minutes isn't among those offered");
    assert!(d.picks.is_empty());
}

/// A tap takes the half hour it's in, + let go there the nearest quarter hour (KJbfjQuW).
#[test]
fn plus_let_go_in_the_calendar_starts_on_the_quarter_hour() {
    let time = |minute, quarter| {
        let from = AddedFrom::Calendar {
            date: "2030-01-02".into(),
            minute: Some(minute),
            end: None,
            quarter,
        };
        let card = titled(&Obj::new(), "Call", from, None).card;
        card.picker.start.unwrap()["time"]
            .as_str()
            .unwrap_or_default()
            .to_owned()
    };
    assert_eq!(time(9 * 60 + 40, false), "09:30");
    assert_eq!(time(9 * 60 + 40, true), "09:45");
    assert_eq!(time(9 * 60 + 37, true), "09:30");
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
                picked: false,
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
        files: vec![],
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
                picked: false,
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
        files: vec![],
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
                    picked: false,
                },
                from: AddedFrom::Other,
                notebooks: vec![],
            }),
            list: None,
            now: NOW,
            edit: None,
            files: vec![],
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

/// A new task dropped in a group of a view (KJbfjQuW; the web's `dropPlace`): the group gives it
/// its day, list, priority or tag, over what the view gives.
#[test]
fn in_a_group_of_a_view_a_task_gets_what_makes_it_belong() {
    let mut view = view();
    view.tasks.insert(
        "seed".into(),
        json!({ "id": "seed", "listId": "garden" })
            .as_object()
            .cloned()
            .unwrap(),
    );
    let add = |screen: AddedFrom, group: serde_json::Value, text: &str| {
        // (As the app sends it.)
        let from: AddedFrom = serde_json::from_value(json!({
            "from": "group", "view": screen, "group": group,
            "beside": { "id": "seed", "before": true },
        }))
        .unwrap();
        let input = QuickAddInput {
            text: text.into(),
            ignored: vec![],
            now: NOW,
            note: false,
            picked: false,
        };
        plan(&view, &cx(), &input, &from, &[], None).unwrap()
    };
    let start = |screen: AddedFrom, group: serde_json::Value, text: &str| {
        add(screen, group, text).values["start"]["date"].clone()
    };
    let up = || AddedFrom::Upcoming;
    let day = json!({ "kind": "day", "date": "2030-01-05", "days": 4 });
    assert_eq!(start(up(), day.clone(), "Milk"), "2030-01-05");
    assert_eq!(
        start(up(), day, "Milk 2030-01-09"),
        "2030-01-09",
        "a date typed wins"
    );
    assert_eq!(
        start(up(), json!({ "kind": "later" }), "Milk"),
        "2030-01-08"
    );
    assert_eq!(
        start(up(), json!({ "kind": "noDate" }), "Milk"),
        json!(null)
    );
    let overdue = json!({ "kind": "overdue" });
    assert_eq!(start(up(), overdue, "Milk"), "2030-01-01");
    // Any other group: the view's.
    assert_eq!(start(up(), json!({ "kind": "all" }), "Milk"), "2030-01-02");

    let evening = add(AddedFrom::Today, json!({ "kind": "evening" }), "Read");
    assert_eq!(evening.values["evening"], true);
    assert_eq!(evening.values["start"]["date"], "2030-01-01");
    let tomorrow = add(
        AddedFrom::Today,
        json!({ "kind": "evening" }),
        "Read tomorrow",
    );
    assert!(tomorrow.values.get("evening").is_none());

    // Grouped by list: that list, beside the task there; else the Inbox.
    let list = add(
        AddedFrom::Today,
        json!({ "kind": "list", "id": "garden" }),
        "Dig",
    );
    assert_eq!(list.list_id, "garden");
    assert_eq!(list.beside.map(|b| b.id), Some("seed".into()));
    assert_eq!(list.values["start"]["date"], "2030-01-01");
    let inbox = add(AddedFrom::Today, json!({ "kind": "all" }), "Dig");
    assert_eq!(inbox.list_id, "inbox");
    // An area's page: the list of the task beside.
    let area = add(AddedFrom::Area, json!({ "kind": "all" }), "Dig");
    assert_eq!(area.list_id, "garden");

    assert!(add(up(), json!({ "kind": "pinned" }), "Dig").pinned);
    let p = json!({ "kind": "priority", "priority": 2 });
    assert_eq!(add(up(), p, "Dig").values["priority"], 2);
    let tag = json!({ "kind": "tag", "tag": "home" });
    let tagged = add(AddedFrom::Tag { tag: "work".into() }, tag, "Dig");
    assert_eq!(tagged.values["tags"], json!(["home", "work"]));
    let sub = json!({ "kind": "tag", "tag": "work/site" });
    let tagged = add(AddedFrom::Tag { tag: "work".into() }, sub, "Dig");
    assert_eq!(tagged.values["tags"], json!(["work/site"]));

    // Someday and Anytime group by deadline what hasn't started: a start would take it away.
    let day = json!({ "kind": "day", "date": "2030-01-05", "days": 4 });
    for view in [AddedFrom::Someday, AddedFrom::Anytime] {
        let put_off = view == AddedFrom::Someday;
        let p = add(view, day.clone(), "Dig");
        assert_eq!(p.values["start"], json!(null));
        assert_eq!(p.values["deadline"]["date"], "2030-01-05");
        assert_eq!(p.someday, put_off);
    }
    let today = json!({ "kind": "day", "date": "2030-01-01", "days": 0 });
    let p = add(AddedFrom::Anytime, today, "Dig");
    assert_eq!(p.values["start"]["date"], "2030-01-01");
}

/// The card says the group's list before anything is typed.
#[test]
fn a_card_in_a_lists_group_names_that_list() {
    let from = AddedFrom::Group {
        view: Box::new(AddedFrom::Today),
        group: AddGroup::List {
            id: "garden".into(),
        },
        beside: None,
    };
    let d = titled(&Obj::new(), "", from, None);
    assert_eq!(d.goes.as_deref(), Some("garden"));
    assert!(d.card.row.start.is_some(), "Today's date");
}

/// Only a date picked is picked as a whole (`change`'s `picked`): with a deadline picked, the
/// title's date still follows the title.
#[test]
fn a_picked_deadline_leaves_the_titles_date_to_the_title() {
    let deadline = DraftEdit::When {
        edit: serde_json::from_value(json!({ "edit": "deadline", "date": "2031-05-05" })).unwrap(),
    };
    let d = titled(
        &Obj::new(),
        "Shop tomorrow",
        AddedFrom::Other,
        Some(deadline),
    );
    assert!(!d.picked);
    assert!(!d.picks.contains_key("start"));
    assert_eq!(d.picks["deadline"]["date"], "2031-05-05");
    let shown = |d: &DraftCard| serde_json::to_value(&d.card).unwrap()["when"].clone();
    let before = shown(&d);
    // Another day typed: another day shown.
    let again = titled(&d.picks, "Shop in 5 days", AddedFrom::Other, None);
    assert_ne!(shown(&again), before);
    // A day picked: it's that, whatever is typed.
    let day = DraftEdit::When {
        edit: serde_json::from_value(json!({ "edit": "start", "date": "2031-03-04" })).unwrap(),
    };
    let d = titled(&d.picks, "Shop tomorrow", AddedFrom::Other, Some(day));
    assert!(d.picked);
    assert_eq!(d.picks["start"]["date"], "2031-03-04");
}

/// Files picked before it's added show as a task's own do, in the order picked.
#[test]
fn its_files_show_as_a_tasks() {
    let file = |id: &str, name: &str, media_type: &str, size| DraftFile {
        id: id.into(),
        name: name.into(),
        media_type: media_type.into(),
        size,
    };
    let d = build(
        &view(),
        &cx(),
        DraftInput {
            picks: Obj::new(),
            title: None,
            list: Some("inbox".into()),
            now: NOW,
            edit: None,
            files: vec![
                file("f1", "Scan.pdf", "application/pdf", Some(2048)),
                file("f2", "a.jpg", "image/jpeg", None),
            ],
        },
    );
    let rows: Vec<(&str, &str, bool)> = d
        .card
        .attachments
        .iter()
        .map(|a| (a.id.as_str(), a.label.as_str(), a.size_word.is_some()))
        .collect();
    assert_eq!(rows, [("f1", "PDF", true), ("f2", "JPG", false)]);
    assert!(d.picks.is_empty(), "files aren't picks");
}

#[test]
fn the_checklist_button_keeps_what_s_written() {
    let line = |text: &str, done| DraftLine {
        text: text.into(),
        done,
    };
    let off = draft_checklist(DraftChecklist {
        on: false,
        body: "For Sunday".into(),
        checklist: vec![line("Milk", false), line(" ", false), line("Eggs", true)],
    });
    assert_eq!(off.body, "For Sunday\n\n- [ ] Milk\n- [x] Eggs");
    assert!(off.checklist.is_empty());
    let on = draft_checklist(DraftChecklist { on: true, ..off });
    assert_eq!(on.body, "For Sunday");
    assert_eq!(on.checklist, vec![line("Milk", false), line("Eggs", true)]);
}
