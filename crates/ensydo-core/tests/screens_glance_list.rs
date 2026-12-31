//! What a phone's widget of one place shows (`screens::glance_list`): a list by its sections, the
//! Inbox, Today and Upcoming, today and on the days after, and the lists one can be put on.
#![cfg(feature = "screens")]
#![expect(
    clippy::unwrap_used,
    clippy::indexing_slicing,
    clippy::panic,
    reason = "a test: a panic fails it"
)]

use ensydo_core::screens::glance::GlanceTask;
use ensydo_core::screens::glance_list::{
    GlanceHead, GlanceItem, GlanceList, GlancePlace, GlancePlaces, MAX_ROWS,
};
use ensydo_core::screens::{self, Language, Screen, ScreenKey};
use ensydo_core::{Answer, Core, Effect, Event, Request, StorageOp};
use ensydo_kernel::sync::storage::LocalRecord;
use serde_json::{Value, json};

/// 2026-12-15 12:00 in Berlin.
const NOON: i64 = 1_797_332_400_000;

fn record(id: &str, space: &str, kind: &str, fields: &Value) -> LocalRecord {
    LocalRecord {
        id: id.into(),
        space_id: space.into(),
        key_id: "k1".into(),
        payload: json!({ "type": kind, "schema": 4, "t": "0000000070000dev1", "fields": fields })
            .as_object()
            .cloned(),
        seq: 1,
        dirty: false,
        rev: 1,
        synced: None,
        pending: None,
        sent: Vec::new(),
    }
}

fn list(id: &str, fields: &Value) -> LocalRecord {
    record(id, id, "list", fields)
}

/// A task of list `space`, titled as its id unless `fields` say otherwise.
fn task(id: &str, space: &str, fields: &Value) -> LocalRecord {
    let mut f = json!({ "kind": "task", "title": id, "order": "b" });
    f.as_object_mut()
        .unwrap()
        .extend(fields.as_object().unwrap().clone());
    record(id, space, "item", &f)
}

fn on(date: &str) -> Value {
    json!({ "date": date, "time": null })
}

/// Answers what `core` asks until it asks no more, with `spaces` as the last pull stored them.
fn settle(core: &mut Core, mut out: Vec<Request>, records: &[LocalRecord], spaces: &Value) {
    while !out.is_empty() {
        let r = out.remove(0);
        let (Effect::Storage(op), Some(id)) = (r.effect, r.id) else {
            continue;
        };
        let answer = match op {
            StorageOp::GetMeta { key } => Answer::Meta {
                value: (key == "spaces").then(|| spaces.to_string()),
            },
            _ => Answer::Records {
                records: records.to_vec(),
            },
        };
        out.extend(core.resolve(id, answer).unwrap());
    }
}

fn screen(key: &ScreenKey, records: &[LocalRecord], spaces: &Value) -> Screen {
    let mut core = Core::new();
    let mut out = core.update(Event::Screens(screens::Event::Start {
        now: NOON,
        zone: "Europe/Berlin".into(),
        me: Some("u1".into()),
        inbox_name: "Inbox".into(),
        language: Language {
            language: "en".into(),
            day_first: true,
        },
        week_starts_on: None,
        server: None,
        email: None,
    }));
    out.extend(core.update(Event::Screens(screens::Event::Show { key: key.clone() })));
    settle(&mut core, out, records, spaces);
    core.screens().shown().get(key).unwrap().clone()
}

fn glance_in(place: GlancePlace, records: &[LocalRecord], spaces: &Value) -> Option<GlanceList> {
    match screen(&ScreenKey::GlanceList { place }, records, spaces) {
        Screen::GlanceList(g) => Some(*g),
        Screen::Missing => None,
        other => panic!("{other:?}"),
    }
}

fn glance(place: GlancePlace, records: &[LocalRecord]) -> GlanceList {
    glance_in(place, records, &json!([])).unwrap()
}

fn of(id: &str) -> GlancePlace {
    GlancePlace::List { id: id.into() }
}

/// A day in short: `# heading`, or a task's title with what's said of its date.
fn lines(g: &GlanceList, day: usize) -> Vec<String> {
    g.days[day]
        .items
        .iter()
        .map(|i| match i {
            GlanceItem::Head { head } => match head {
                GlanceHead::Section { name } => format!("# {name}"),
                GlanceHead::Day { day } => format!("# {} {}", day.date, day.days),
                GlanceHead::Later => "# later".into(),
            },
            GlanceItem::Task {
                at,
                due,
                time_only,
                late,
            } => {
                let mut s = g.tasks[*at].title.clone();
                if let Some(d) = due {
                    s += &match (&d.time, time_only) {
                        (Some(t), true) => format!(" {t}"),
                        (Some(t), false) => format!(" {}d {t}", d.days),
                        (None, _) => format!(" {}d", d.days),
                    };
                }
                if *late {
                    s += " late";
                }
                s
            }
        })
        .collect()
}

fn groceries() -> Vec<LocalRecord> {
    let section = |id: &str, name: &str, order: &str| {
        record(
            id,
            "shop",
            "section",
            &json!({ "name": name, "order": order }),
        )
    };
    vec![
        list(
            "shop",
            &json!({ "name": "Groceries", "order": "a", "icon": "emoji:🥕", "color": "green" }),
        ),
        section("fresh", "Fresh", "a"),
        section("empty", "Empty", "b"),
        section("dry", "Dry", "c"),
        task("Rice", "shop", &json!({ "section": "dry", "order": "a" })),
        task(
            "Milk",
            "shop",
            &json!({ "section": "fresh", "order": "b", "start": on("2026-12-16") }),
        ),
        task(
            "Apples",
            "shop",
            &json!({ "section": "fresh", "order": "a", "priority": 2 }),
        ),
        task("Bags", "shop", &json!({ "order": "c" })),
        task(
            "Card",
            "shop",
            &json!({ "section": "dry", "order": "z", "pinnedAt": "2026-12-01T00:00:00.000Z" }),
        ),
        task(
            "Red ones",
            "shop",
            &json!({ "parent": "Apples", "section": "fresh" }),
        ),
        task("Recipe", "shop", &json!({ "kind": "note" })),
        task(
            "Bought",
            "shop",
            &json!({ "completedAt": "2026-12-15T08:00:00.000Z" }),
        ),
        list("other", &json!({ "name": "Other", "order": "b" })),
        task("Elsewhere", "other", &json!({})),
    ]
}

#[test]
fn a_list_is_its_open_tasks_by_section() {
    let g = glance(of("shop"), &groceries());
    assert_eq!(g.name.as_deref(), Some("Groceries"));
    assert_eq!(g.color.as_deref(), Some("green"));
    assert_eq!(
        serde_json::to_value(&g.icon).unwrap(),
        json!({ "kind": "emoji", "emoji": "🥕" })
    );
    assert!(!g.view_only);
    // Pinned first, without a heading; no heading over nothing; no subtask, note or done task.
    assert_eq!(
        lines(&g, 0),
        [
            "Card", "Bags", "# Fresh", "Apples", "Milk 1d", "# Dry", "Rice"
        ]
    );
    // The same list on the days after, seen from them.
    assert_eq!(g.days.len(), 8);
    assert_eq!(lines(&g, 1)[4], "Milk 0d");
    assert_eq!(lines(&g, 2)[4], "Milk -1d late");
    // Each task once, with what its box needs.
    assert_eq!(g.tasks.len(), 5);
    let milk = g.tasks.iter().find(|t| t.id == "Milk").unwrap();
    assert_eq!(milk.occ, "2026-12-16");
}

#[test]
fn a_list_keeps_its_own_sorting_and_its_sections() {
    let mut records = groceries();
    let f = records[0].payload.as_mut().unwrap()["fields"]
        .as_object_mut()
        .unwrap();
    f.insert(
        "view".into(),
        json!({ "group": "priority", "sort": "title", "dir": "desc" }),
    );
    let g = glance(of("shop"), &records);
    assert_eq!(
        lines(&g, 0),
        [
            "Card", "Bags", "# Fresh", "Milk 1d", "Apples", "# Dry", "Rice"
        ]
    );
}

#[test]
fn a_list_that_is_gone_is_missing() {
    let mut records = groceries();
    assert_eq!(
        glance_in(of("never"), &records, &json!([])),
        None,
        "not shared any more"
    );
    let f = records[0].payload.as_mut().unwrap()["fields"]
        .as_object_mut()
        .unwrap();
    // Archived, no task can be added to it.
    f.insert("archivedAt".into(), json!("2026-12-15T08:00:00.000Z"));
    assert_eq!(glance_in(of("shop"), &records, &json!([])), None);
    let f = records[0].payload.as_mut().unwrap()["fields"]
        .as_object_mut()
        .unwrap();
    f.insert("archivedAt".into(), json!(null));
    assert!(glance_in(of("shop"), &records, &json!([])).is_some());
    let f = records[0].payload.as_mut().unwrap()["fields"]
        .as_object_mut()
        .unwrap();
    f.insert("deletedAt".into(), json!("2026-12-15T08:00:00.000Z"));
    assert_eq!(glance_in(of("shop"), &records, &json!([])), None);
}

#[test]
fn a_list_the_user_only_watches_says_so() {
    let watched = json!([{ "id": "shop", "kind": "list", "role": "viewer", "members": 2 }]);
    assert!(
        glance_in(of("shop"), &groceries(), &watched)
            .unwrap()
            .view_only
    );
}

/// A tick there can't be written: the user only watches that task's list. The Today widget, and a
/// widget of Today, Upcoming or the list itself, say it of that task alone.
#[test]
fn a_task_the_user_only_watches_says_so_on_every_widget() {
    let day = |d: &str| json!({ "start": on(d) });
    let records = [
        list("home", &json!({ "name": "Home", "order": "a" })),
        list("shop", &json!({ "name": "Shop", "order": "b" })),
        task("Mine", "home", &day("2026-12-15")),
        task("Theirs", "shop", &day("2026-12-15")),
        task("Mine later", "home", &day("2026-12-17")),
        task("Theirs later", "shop", &day("2026-12-17")),
    ];
    let spaces = json!([
        { "id": "home", "kind": "list", "role": "editor", "members": 2 },
        { "id": "shop", "kind": "list", "role": "viewer", "members": 2 },
    ]);
    let check = |tasks: &[GlanceTask], count: usize| {
        assert_eq!(tasks.len(), count);
        for t in tasks {
            assert_eq!(t.view_only, t.title.starts_with("Theirs"), "{}", t.title);
        }
    };
    let Screen::Glance(g) = screen(&ScreenKey::Glance, &records, &spaces) else {
        panic!("no Today widget")
    };
    check(&g.tasks, 4);
    for (place, count) in [
        (GlancePlace::Today, 4),
        // (Not today's.)
        (GlancePlace::Upcoming, 2),
        (of("home"), 2),
        (of("shop"), 2),
    ] {
        check(&glance_in(place, &records, &spaces).unwrap().tasks, count);
    }
}

#[test]
fn an_empty_list_has_its_name_and_no_rows() {
    let g = glance(
        of("a"),
        &[list("a", &json!({ "name": "New", "order": "a" }))],
    );
    assert_eq!(g.name.as_deref(), Some("New"));
    assert!(g.tasks.is_empty());
    assert!(g.days.iter().all(|d| d.items.is_empty() && d.more == 0));
}

#[test]
fn a_long_list_says_how_many_more() {
    let mut records = vec![list("a", &json!({ "name": "Long", "order": "a" }))];
    records.extend((0..MAX_ROWS + 5).map(|n| {
        task(
            &format!("t{n:03}"),
            "a",
            &json!({ "order": format!("{n:03}") }),
        )
    }));
    let g = glance(of("a"), &records);
    assert_eq!(g.tasks.len(), MAX_ROWS);
    assert_eq!(g.tasks[0].title, "t000");
    assert!(
        g.days
            .iter()
            .all(|d| d.items.len() == MAX_ROWS && d.more == 5)
    );
}

#[test]
fn the_inbox_is_worded_by_the_shell() {
    let g = glance(
        GlancePlace::Inbox,
        &[
            list("inbox", &json!({ "name": "", "inbox": true, "order": "a" })),
            task("Call", "inbox", &json!({})),
        ],
    );
    assert_eq!(g.name, None);
    assert_eq!(
        serde_json::to_value(&g.icon).unwrap(),
        json!({ "kind": "lucide", "name": "inbox" })
    );
    assert_eq!(lines(&g, 0), ["Call"]);
}

fn dated() -> Vec<LocalRecord> {
    vec![
        list("home", &json!({ "name": "Home", "order": "a" })),
        task("Late", "home", &json!({ "deadline": on("2026-12-14") })),
        task("Now", "home", &json!({ "start": on("2026-12-15") })),
        task(
            "Train",
            "home",
            &json!({ "start": { "date": "2026-12-16", "time": "09:30" } }),
        ),
        task(
            "Pay",
            "home",
            &json!({ "start": on("2026-12-18"), "deadline": on("2026-12-16") }),
        ),
        task("Trip", "home", &json!({ "start": on("2027-01-10") })),
        task("Undated", "home", &json!({})),
        task(
            "Note",
            "home",
            &json!({ "kind": "note", "start": on("2026-12-16") }),
        ),
    ]
}

#[test]
fn today_is_the_today_widgets() {
    let g = glance(GlancePlace::Today, &dated());
    assert_eq!((&g.name, &g.icon), (&None, &None));
    assert_eq!(lines(&g, 0), ["Late -1d late", "Now"]);
    assert_eq!(
        lines(&g, 1),
        ["Late -2d late", "Now -1d late", "Pay", "Train 09:30"]
    );
}

#[test]
fn upcoming_is_by_day_and_moves_on_with_the_days() {
    let g = glance(GlancePlace::Upcoming, &dated());
    assert_eq!(
        lines(&g, 0),
        [
            "# 2026-12-16 1",
            "Pay",
            "Train 09:30",
            "# later",
            "Trip 26d"
        ]
    );
    // The day after, both are Today's.
    assert_eq!(lines(&g, 2), ["# later", "Trip 24d"]);
}

#[test]
fn the_lists_to_choose_from_are_browses() {
    let records = [
        list("inbox", &json!({ "name": "", "inbox": true, "order": "a" })),
        list(
            "work",
            &json!({ "name": "Work", "order": "b", "kind": "area" }),
        ),
        list(
            "plan",
            &json!({ "name": "Plan", "order": "c", "parent": "work", "color": "blue" }),
        ),
        list(
            "house",
            &json!({ "name": "House", "order": "d", "kind": "area" }),
        ),
        list(
            "home",
            &json!({ "name": "Home", "order": "e", "parent": "house" }),
        ),
        list(
            "gone",
            &json!({ "name": "Gone", "order": "e", "deletedAt": "2026-12-01T00:00:00.000Z" }),
        ),
    ];
    let Screen::GlancePlaces(p) = screen(&ScreenKey::GlancePlaces, &records, &json!([])) else {
        panic!()
    };
    let GlancePlaces { headings, areas } = *p;
    let lists: Vec<(Option<&str>, &str, Option<&str>)> = areas
        .iter()
        .flat_map(|a| {
            a.lists
                .iter()
                .map(|l| (a.area.as_deref(), l.name.as_str(), l.color.as_deref()))
        })
        .collect();
    assert!(headings, "{lists:?}");
    assert_eq!(lists.len(), 2, "{lists:?}");
    assert!(lists.contains(&(Some("Work"), "Plan", Some("blue"))));
    assert!(lists.contains(&(Some("House"), "Home", None)));
}

/// What the shells send and read.
#[test]
fn the_key_and_the_model_as_json() {
    let key: ScreenKey = serde_json::from_value(
        json!({ "screen": "glanceList", "place": { "kind": "list", "id": "a" } }),
    )
    .unwrap();
    assert_eq!(key, ScreenKey::GlanceList { place: of("a") });
    let records = [
        list("a", &json!({ "name": "A", "order": "a" })),
        task("Call", "a", &json!({ "priority": 1 })),
    ];
    let v = serde_json::to_value(screen(&key, &records, &json!([]))).unwrap();
    assert_eq!(v["screen"], "glanceList");
    assert_eq!(v["place"], json!({ "kind": "list", "id": "a" }));
    assert_eq!(v["viewOnly"], false);
    assert_eq!(
        v["tasks"],
        json!([{ "id": "Call", "title": "Call", "priority": 1, "occ": "" }])
    );
    assert_eq!(
        v["days"][0],
        json!({ "date": "2026-12-15", "more": 0,
                "items": [{ "kind": "task", "at": 0, "due": null, "timeOnly": false, "late": false }] })
    );
}

#[test]
fn upcoming_shows_pinned_tasks_first_without_a_heading() {
    let mut records = dated();
    records.push(task(
        "Second",
        "home",
        &json!({ "start": on("2026-12-17"), "pinnedAt": "2026-12-15T09:00:00.000Z" }),
    ));
    records.push(task(
        "First",
        "home",
        &json!({ "start": on("2027-01-20"), "pinnedAt": "2026-12-14T09:00:00.000Z" }),
    ));
    let shown = lines(&glance(GlancePlace::Upcoming, &records), 0);
    assert!(shown[0].starts_with("First"), "{shown:?}");
    assert!(shown[1].starts_with("Second"), "{shown:?}");
    assert_eq!(shown[2], "# 2026-12-16 1");
    assert_eq!(shown.len(), 7, "each once: {shown:?}");
}

#[test]
fn today_says_how_many_more_there_are() {
    let mut records = vec![list("home", &json!({ "name": "Home", "order": "a" }))];
    for i in 0..75 {
        records.push(task(
            &format!("T{i:02}"),
            "home",
            &json!({ "start": on("2026-12-15") }),
        ));
    }
    let g = glance(GlancePlace::Today, &records);
    assert_eq!(g.days[0].items.len() + g.days[0].more, 75);
    assert!(g.days[0].more > 0);
}
