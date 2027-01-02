//! Links in task titles (AhwwSInz, the web's `TitleText.svelte`): a row says where its title's
//! links are, the JSON the shell reads marks those to the server's tasks and carries those
//! tasks for their chips, and a change to a linked task tells the screen again, though none of
//! its rows changed.
#![cfg(all(feature = "screens", feature = "markdown"))]
#![expect(clippy::unwrap_used, reason = "a test: a panic fails it")]

use ensydo_core::screens::{self, Language, ScreenKey};
use ensydo_core::{Answer, Core, Effect, Event, Request, StorageOp};
use ensydo_kernel::sync::storage::LocalRecord;
use serde_json::{Value, json};

const NOON: i64 = 1_797_332_400_000;

fn record(id: &str, space: &str, kind: &str, fields: &Value, rev: u64) -> LocalRecord {
    LocalRecord {
        id: id.into(),
        space_id: space.into(),
        key_id: "k1".into(),
        payload: json!({ "type": kind, "schema": 4, "t": "0000000070000dev1", "fields": fields })
            .as_object()
            .cloned(),
        seq: 1,
        dirty: false,
        rev,
        synced: None,
        pending: None,
        sent: Vec::new(),
    }
}

fn records(linked_title: &str, other_title: &str) -> Vec<LocalRecord> {
    vec![
        record(
            "list0",
            "list0",
            "list",
            &json!({ "name": "Home", "order": "a0" }),
            1,
        ),
        record(
            "list1",
            "list1",
            "list",
            &json!({ "name": "Trip", "order": "a1" }),
            1,
        ),
        record(
            "list2",
            "list2",
            "list",
            &json!({ "name": "Ideas", "order": "a2",
                     "description": "For [this](https://app.ensydo.com/t/Tr1pPl4n), not https://other.example/t/Other123" }),
            1,
        ),
        record(
            "taskTr1pPl4n",
            "list1",
            "item",
            &json!({ "kind": "task", "title": linked_title, "order": "b0" }),
            if linked_title == "Plan the route" {
                1
            } else {
                2
            },
        ),
        record(
            "taskOther",
            "list1",
            "item",
            &json!({ "kind": "task", "title": other_title, "order": "b1" }),
            if other_title == "Pack" { 1 } else { 2 },
        ),
        record(
            "taskA",
            "list0",
            "item",
            &json!({ "kind": "task", "order": "b2", "start": { "date": "2026-12-20", "time": null },
                     "title": "See https://app.ensydo.com/t/Tr1pPl4n and [docs](https://x.org)" }),
            1,
        ),
        record(
            "taskB",
            "list0",
            "item",
            &json!({ "kind": "task", "order": "b3",
                     "title": "[elsewhere](https://other.example/t/Tr1pPl4n)" }),
            1,
        ),
    ]
}

/// The read of every record among `requests` (asked after the spaces' own).
fn asked_all(requests: &[Request]) -> u32 {
    requests
        .iter()
        .find_map(|r| match (&r.effect, r.id) {
            (Effect::Storage(StorageOp::All), Some(id)) => Some(id),
            _ => None,
        })
        .unwrap()
}

fn asked(requests: &[Request]) -> (u32, StorageOp) {
    requests
        .iter()
        .find_map(|r| match (&r.effect, r.id) {
            (Effect::Storage(op), Some(id)) => Some((id, op.clone())),
            _ => None,
        })
        .unwrap()
}

fn told(requests: &[Request]) -> Vec<ScreenKey> {
    requests
        .iter()
        .filter_map(|r| match &r.effect {
            Effect::Screens { changed } => Some(changed.clone()),
            _ => None,
        })
        .flatten()
        .collect()
}

fn home() -> ScreenKey {
    ScreenKey::List {
        id: "list0".into(),
        look: screens::list::ListLook::default(),
    }
}

fn trip() -> ScreenKey {
    ScreenKey::List {
        id: "list1".into(),
        look: screens::list::ListLook::default(),
    }
}

fn ideas() -> ScreenKey {
    ScreenKey::List {
        id: "list2".into(),
        look: screens::list::ListLook::default(),
    }
}

fn loaded() -> Core {
    loaded_with(&[home(), trip()])
}

fn loaded_with(keys: &[ScreenKey]) -> Core {
    let mut core = Core::new();
    let out = core.update(Event::Screens(screens::Event::Start {
        now: NOON,
        zone: "Europe/Berlin".into(),
        me: Some("u1".into()),
        inbox_name: "Inbox".into(),
        language: Language {
            language: "en".into(),
            day_first: true,
        },
        week_starts_on: None,
        server: Some("https://app.ensydo.com".into()),
        email: None,
    }));
    let (meta, _) = asked(&out);
    let id = asked_all(&core.resolve(meta, Answer::Meta { value: None }).unwrap());
    for key in keys.iter().cloned() {
        core.update(Event::Screens(screens::Event::Show { key }));
    }
    core.resolve(
        id,
        Answer::Records {
            records: records("Plan the route", "Pack"),
        },
    )
    .unwrap();
    core
}

fn read(core: &Core, key: &ScreenKey) -> Value {
    serde_json::from_str(&core.screens().shell_json(key).unwrap().unwrap()).unwrap()
}

/// Task `id`'s row anywhere in `v`.
fn row<'a>(v: &'a Value, id: &str) -> Option<&'a Value> {
    match v {
        Value::Object(o) if o.get("id") == Some(&json!(id)) && o.contains_key("listName") => {
            Some(v)
        }
        Value::Object(o) => o.values().find_map(|v| row(v, id)),
        Value::Array(a) => a.iter().find_map(|v| row(v, id)),
        _ => None,
    }
}

/// Changes task `changed` of list1, the tasks of list1 then titled so: what the core tells.
fn retitle(core: &mut Core, changed: &str, linked: &str, other: &str) -> Vec<ScreenKey> {
    let ids = vec![changed.to_owned()];
    let (id, _) = asked(&core.update(Event::Screens(screens::Event::Changed { ids: ids.clone() })));
    let all = records(linked, other);
    let read = ids
        .iter()
        .map(|i| all.iter().find(|r| &r.id == i).cloned())
        .collect();
    told(&core.resolve(id, Answer::Many { records: read }).unwrap())
}

#[test]
fn a_titles_links_to_the_servers_tasks_are_chips_with_the_tasks_title() {
    let core = loaded();
    let home = read(&core, &home());
    assert_eq!(
        row(&home, "taskA").unwrap()["titleLinks"],
        json!([
            { "from": 4, "to": 37, "text": "https://app.ensydo.com/t/Tr1pPl4n",
              "url": "https://app.ensydo.com/t/Tr1pPl4n", "task": "Tr1pPl4n", "bare": true,
              "app": true },
            { "from": 42, "to": 63, "text": "docs", "url": "https://x.org/" },
        ])
    );
    // Another server's link to a task with the same code is a link like any other.
    assert_eq!(
        row(&home, "taskB").unwrap()["titleLinks"],
        json!([{ "from": 0, "to": 45, "text": "elsewhere",
                 "url": "https://other.example/t/Tr1pPl4n" }])
    );
    assert_eq!(
        home["linkedTasks"],
        json!([{ "code": "Tr1pPl4n", "id": "taskTr1pPl4n", "title": "Plan the route",
                 "done": false, "listId": "list1" }])
    );
    // A screen whose titles have no links reads as before.
    let trip = read(&core, &trip());
    assert!(row(&trip, "taskOther").unwrap().get("titleLinks").is_none());
    assert!(trip.get("linkedTasks").is_none());
}

/// Every screen of rows reads them so, not only lists (Upcoming here).
#[test]
fn upcomings_rows_carry_their_links_and_their_tasks() {
    let core = loaded_with(&[ScreenKey::upcoming()]);
    let upcoming = read(&core, &ScreenKey::upcoming());
    let links = &row(&upcoming, "taskA").unwrap()["titleLinks"];
    assert_eq!(links[0]["task"], json!("Tr1pPl4n"));
    assert_eq!(links[0]["bare"], json!(true));
    assert_eq!(upcoming["linkedTasks"][0]["title"], json!("Plan the route"));
}

#[test]
fn a_change_to_a_linked_task_tells_the_screen_whose_chips_name_it() {
    let mut core = loaded();
    read(&core, &home());
    read(&core, &trip());
    // Another task of the other list: the list is told, the one linking to it isn't.
    assert_eq!(
        retitle(&mut core, "taskOther", "Plan the route", "Pack the bags"),
        vec![trip()]
    );
    // The linked task: both are, and the chip has its new title.
    let changed = retitle(&mut core, "taskTr1pPl4n", "Book the ferry", "Pack the bags");
    assert!(changed.contains(&home()), "{changed:?}");
    assert_eq!(
        read(&core, &home())["linkedTasks"][0]["title"],
        json!("Book the ferry")
    );
}

/// A list's description shows its links to tasks as chips too: the page carries those tasks, and
/// hears of their changes.
#[test]
fn a_lists_description_carries_the_tasks_it_links_to() {
    let mut core = loaded_with(&[ideas()]);
    assert_eq!(
        read(&core, &ideas())["linkedTasks"],
        json!([{ "code": "Tr1pPl4n", "id": "taskTr1pPl4n", "title": "Plan the route",
                 "done": false, "listId": "list1" }])
    );
    let changed = retitle(&mut core, "taskTr1pPl4n", "Book the ferry", "Pack");
    assert_eq!(changed, vec![ideas()]);
    assert_eq!(
        read(&core, &ideas())["linkedTasks"][0]["title"],
        json!("Book the ferry")
    );
}

/// The card finds the task a link is to in the index the screens keep (zQK6zDIE), which follows a
/// task that comes and goes while the card is open.
#[test]
fn an_open_cards_links_follow_a_task_that_comes_and_goes() {
    let card = ScreenKey::Task { id: "taskA".into() };
    let mut core = loaded_with(std::slice::from_ref(&card));
    let mut change = |id: &str, to: Option<LocalRecord>| -> Vec<String> {
        let ids = vec![id.to_owned()];
        let (asked, _) = asked(&core.update(Event::Screens(screens::Event::Changed { ids })));
        core.resolve(asked, Answer::Many { records: vec![to] })
            .unwrap();
        read(&core, &card)["linked"]
            .as_array()
            .into_iter()
            .flatten()
            .map(|l| l["id"].as_str().unwrap().to_owned())
            .collect()
    };
    let task = |id: &str, title: &str| {
        let fields = json!({ "kind": "task", "order": "b4", "title": title });
        Some(record(id, "list0", "item", &fields, 2))
    };
    // A link to a task that isn't there yet.
    let links = task("taskA", "See https://app.ensydo.com/t/Br4ndN3w");
    assert!(change("taskA", links).is_empty());
    let new = task("taskBr4ndN3w", "New");
    assert_eq!(change("taskBr4ndN3w", new.clone()), ["taskBr4ndN3w"]);
    assert!(change("taskBr4ndN3w", None).is_empty());
    assert_eq!(change("taskBr4ndN3w", new), ["taskBr4ndN3w"]);
}

/// A checklist's lines have their links marked as a title's are: a task's chip and a list's are the
/// app's own, whether a task is linked too or not; any other opens in the browser (RVjr348K).
// @feature:tasks.checklist-links
#[test]
fn a_checklists_links_say_what_opens_them() {
    let card = ScreenKey::Task { id: "taskA".into() };
    let links = |lines: &Value| -> (Value, Value) {
        let mut core = loaded_with(std::slice::from_ref(&card));
        let fields = json!({ "kind": "task", "order": "b2", "title": "Trip", "checklist": lines });
        let ids = vec!["taskA".to_owned()];
        let (at, _) = asked(&core.update(Event::Screens(screens::Event::Changed { ids })));
        let records = vec![Some(record("taskA", "list0", "item", &fields, 2))];
        core.resolve(at, Answer::Many { records }).unwrap();
        let read = read(&core, &card);
        (
            read["checklist"][0]["titleLinks"][0].clone(),
            read["linked"].clone(),
        )
    };
    let line =
        |text: &str| json!({ "c1": { "fields": { "text": text, "done": false, "order": "a0" } } });
    let (task, linked) = links(&line("https://app.ensydo.com/t/Tr1pPl4n"));
    assert_eq!(
        (&task["task"], &task["bare"], &task["app"]),
        (&json!("Tr1pPl4n"), &json!(true), &json!(true))
    );
    assert_eq!(linked[0]["title"], "Plan the route");
    let (list, _) = links(&line("[Trip](https://app.ensydo.com/l/list1)"));
    assert_eq!((&list["app"], &list["task"]), (&json!(true), &Value::Null));
    let (web, _) = links(&line("[docs](https://x.org)"));
    assert_eq!(web["text"], "docs");
    assert_eq!((&web["app"], &web["task"]), (&Value::Null, &Value::Null));
}
