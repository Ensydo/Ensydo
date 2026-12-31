//! What links to a task (dWSuNya2, "Mentioned in"): the tasks and notes whose text holds its link
//! on the user's server, told again as links come and go.
#![cfg(all(feature = "screens", feature = "markdown"))]
#![expect(clippy::unwrap_used, reason = "a test: a panic fails it")]

use ensydo_core::screens::{self, Language, ScreenKey};
use ensydo_core::{Answer, Core, Effect, Event, Request, StorageOp};
use ensydo_kernel::sync::storage::LocalRecord;
use serde_json::{Value, json};

const LINK: &str = "https://ensydo.example/t/Tr1pPl4n";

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

fn item(id: &str, fields: &Value, rev: u64) -> LocalRecord {
    record(id, "list", "item", fields, rev)
}

fn asked(requests: &[Request], all: bool) -> u32 {
    requests
        .iter()
        .find_map(|r| match (&r.effect, r.id) {
            (Effect::Storage(op), Some(id)) if !all || *op == StorageOp::All => Some(id),
            _ => None,
        })
        .unwrap()
}

fn told(requests: &[Request], key: &ScreenKey) -> bool {
    requests.iter().any(|r| match &r.effect {
        Effect::Screens { changed } => changed.contains(key),
        _ => false,
    })
}

fn key() -> ScreenKey {
    ScreenKey::Mentions {
        task: "taskTr1pPl4n".into(),
    }
}

fn loaded() -> Core {
    let mut core = Core::new();
    let out = core.update(Event::Screens(screens::Event::Start {
        now: 1_797_332_400_000,
        zone: "Europe/Berlin".into(),
        me: Some("u1".into()),
        inbox_name: "Inbox".into(),
        language: Language {
            language: "en".into(),
            day_first: true,
        },
        week_starts_on: None,
        server: Some("https://ensydo.example".into()),
        email: None,
    }));
    let all = core
        .resolve(asked(&out, false), Answer::Meta { value: None })
        .unwrap();
    let id = asked(&all, true);
    core.update(Event::Screens(screens::Event::Show { key: key() }));
    let task = |title: &str, order: &str| json!({ "kind": "task", "title": title, "order": order });
    let records = vec![
        record(
            "list",
            "list",
            "list",
            &json!({ "name": "Home", "order": "a0" }),
            1,
        ),
        item("taskTr1pPl4n", &task("Plan the route", "b0"), 1),
        item(
            "note",
            &json!({ "kind": "note", "title": "Ideas", "body": format!("see {LINK}"), "order": "b1" }),
            1,
        ),
        item(
            "done",
            &json!({ "kind": "task", "title": format!("Pack for {LINK}"), "order": "b2",
                     "completedAt": "2026-12-01T10:00:00.000Z" }),
            1,
        ),
        item(
            "elsewhere",
            &task("https://other.example/t/Tr1pPl4n", "b3"),
            1,
        ),
        item("plain", &task("Pack", "b4"), 1),
    ];
    core.resolve(id, Answer::Records { records }).unwrap();
    core
}

fn ids(core: &Core) -> Vec<String> {
    let v = read(core);
    let id = |t: &Value| t["id"].as_str().unwrap().to_owned();
    v.get("tasks")
        .unwrap()
        .as_array()
        .unwrap()
        .iter()
        .map(id)
        .collect()
}

fn read(core: &Core) -> Value {
    serde_json::from_str(&core.screens().shell_json(&key()).unwrap().unwrap()).unwrap()
}

fn change(core: &mut Core, id: &str, record: Option<LocalRecord>) -> Vec<Request> {
    let out = core.update(Event::Screens(screens::Event::Changed {
        ids: vec![id.into()],
    }));
    let records = vec![record];
    core.resolve(asked(&out, false), Answer::Many { records })
        .unwrap()
}

#[test]
fn lists_what_links_to_a_task_the_open_ones_first() {
    let core = loaded();
    let v = read(&core);
    assert_eq!(v["screen"], json!("mentions"));
    assert_eq!(
        v["tasks"][0],
        json!({ "id": "note", "title": "Ideas", "note": true, "done": false,
                "listId": "list", "listName": "Home" })
    );
    assert_eq!(ids(&core), ["note", "done"]);
}

#[test]
fn a_link_that_comes_or_goes_tells_the_screen() {
    let mut core = loaded();
    let titled = |title: &str, rev| item("plain", &json!({ "title": title, "order": "b4" }), rev);
    let out = change(&mut core, "plain", Some(titled(LINK, 2)));
    assert!(told(&out, &key()));
    assert_eq!(ids(&core), ["note", "plain", "done"]);
    // Another task's change that links to nothing leaves it as it was.
    let out = change(
        &mut core,
        "elsewhere",
        Some(item(
            "elsewhere",
            &json!({ "title": "x", "order": "b3" }),
            2,
        )),
    );
    assert!(!told(&out, &key()));
    // Nor does the task's own: the card that shows them isn't drawn again when its time is set.
    let timed = json!({ "kind": "task", "title": "Plan the route", "order": "b0",
                        "start": { "date": "2026-12-20", "time": "18:00" } });
    let out = change(
        &mut core,
        "taskTr1pPl4n",
        Some(item("taskTr1pPl4n", &timed, 2)),
    );
    assert!(!told(&out, &key()));
    let out = change(&mut core, "plain", Some(titled("Pack", 3)));
    assert!(told(&out, &key()));
    assert_eq!(ids(&core), ["note", "done"]);
}

#[test]
fn a_link_in_a_comment_tells_the_screen() {
    let mut core = loaded();
    let fields = json!({ "item": "plain", "body": format!("as in {LINK}"), "author": "u1",
                         "createdAt": "2026-12-02T10:00:00.000Z" });
    let out = change(
        &mut core,
        "c1",
        Some(record("c1", "list", "comment", &fields, 1)),
    );
    assert!(told(&out, &key()));
    assert_eq!(ids(&core), ["note", "plain", "done"]);
}
