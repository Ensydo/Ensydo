//! Links to views and tasks (the web's `routes.ts` `parsePath` and `shareUrl`, 6mdGTUh4): where
//! each path shape leads, codes this device doesn't have, a task's own link in its list, and the
//! links a list or task shares.
#![cfg(all(feature = "screens", feature = "markdown"))]
#![expect(clippy::unwrap_used, reason = "a test: a panic fails it")]

use ensydo_core::screens::link::{LinkInput, LinkPlace, ShareInput};
use ensydo_core::screens::{self, Language};
use ensydo_core::{Answer, Core, Effect, Event, Request, StorageOp};
use ensydo_kernel::sync::storage::LocalRecord;
use serde_json::{Value, json};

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

fn records() -> Vec<LocalRecord> {
    vec![
        record(
            "listInb0xAAA",
            "listInb0xAAA",
            "list",
            &json!({ "name": "", "inbox": true, "order": "a0" }),
        ),
        record(
            "listGr0cerys",
            "listGr0cerys",
            "list",
            &json!({ "name": "Groceries", "order": "a1" }),
        ),
        record(
            "taskM1lkM1lk",
            "listGr0cerys",
            "item",
            &json!({ "kind": "task", "title": "Milk", "order": "b0" }),
        ),
        record(
            "taskInb0xT4s",
            "listInb0xAAA",
            "item",
            &json!({ "kind": "task", "title": "Call", "order": "b1" }),
        ),
        record(
            "habtW4lkW4lk",
            "u1",
            "habit",
            &json!({ "name": "Walk", "goal": { "per": "day", "count": 1 }, "order": "a0",
                     "startDate": "2026-12-01" }),
        ),
        record(
            "habtR3adR3ad",
            "u1",
            "habit",
            &json!({ "name": "Read", "goal": { "per": "day", "count": 1 }, "order": "a1",
                     "startDate": "2026-12-01", "archivedAt": "2026-12-20" }),
        ),
        record(
            "filtW0rkW0rk",
            "u1",
            "filter",
            &json!({ "name": "Work", "order": "a0",
                     "rules": { "tags": [], "lists": [], "priorities": [], "status": "open" } }),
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

/// A core started, its records asked for; `read` answers them.
fn started(server: Option<&str>, read: bool) -> Core {
    started_with(server, read.then(records))
}

fn started_with(server: Option<&str>, read: Option<Vec<LocalRecord>>) -> Core {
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
        server: server.map(str::to_owned),
        email: None,
    }));
    let (meta, _) = asked(&out);
    let id = asked_all(&core.resolve(meta, Answer::Meta { value: None }).unwrap());
    if let Some(records) = read {
        core.resolve(id, Answer::Records { records }).unwrap();
    }
    core
}

/// Where `url` leads, without the task's row ([`row_of`]).
fn link(core: &Core, url: &str) -> Value {
    let mut v = serde_json::to_value(core.link(LinkInput { url: url.into() })).unwrap();
    v.as_object_mut().unwrap().remove("row");
    v
}

/// The row of the task `url` leads to.
fn row_of(core: &Core, url: &str) -> Value {
    let v = serde_json::to_value(core.link(LinkInput { url: url.into() })).unwrap();
    v.get("row").cloned().unwrap_or(Value::Null)
}

#[test]
fn each_path_leads_to_its_view() {
    let core = started(None, true);
    let at = |path: &str| link(&core, &format!("https://app.ensydo.com{path}"));
    assert_eq!(at("/"), json!({ "view": "inbox", "id": "listInb0xAAA" }));
    assert_eq!(at("/today"), json!({ "view": "today" }));
    assert_eq!(at("/today/"), json!({ "view": "today" }));
    assert_eq!(at("/upcoming"), json!({ "view": "upcoming" }));
    assert_eq!(at("/anytime"), json!({ "view": "anytime" }));
    assert_eq!(at("/someday"), json!({ "view": "someday" }));
    // Routines keep their name in code.
    assert_eq!(at("/routines"), json!({ "view": "habits" }));
    assert_eq!(at("/habits"), json!({}));
    // A routine's reminder, tapped: its whole ID, as the old app's notices have it too.
    assert_eq!(
        at("/t/habtW4lkW4lk"),
        json!({ "view": "habits", "id": "habtW4lkW4lk" })
    );
    // Archived since: its details show it all the same.
    assert_eq!(
        at("/t/habtR3adR3ad"),
        json!({ "view": "habits", "id": "habtR3adR3ad" })
    );
    assert_eq!(at("/t/W4lkW4lk"), json!({ "unknown": true }));
    assert_eq!(at("/calendar"), json!({ "view": "calendar" }));
    assert_eq!(at("/assigned"), json!({ "view": "assigned" }));
    assert_eq!(at("/notes"), json!({ "view": "notes" }));
    for tab in [
        "updates",
        "reminders",
        "activity",
        "drafts",
        "week",
        "completed",
        "wontdo",
        "archive",
        "trash",
    ] {
        assert_eq!(at(&format!("/{tab}")), json!({ "view": tab }));
    }
    assert_eq!(at("/history"), json!({ "view": "history" }));
    assert_eq!(
        at("/l/Gr0cerys"),
        json!({ "view": "list", "id": "listGr0cerys" })
    );
    // The Inbox's list is the Inbox.
    assert_eq!(
        at("/l/Inb0xAAA"),
        json!({ "view": "inbox", "id": "listInb0xAAA" })
    );
    assert_eq!(
        at("/f/W0rkW0rk"),
        json!({ "view": "filter", "id": "filtW0rkW0rk" })
    );
    assert_eq!(at("/tag/home"), json!({ "view": "tag", "tag": "home" }));
    assert_eq!(
        at("/tag/caf%C3%A9%2Fbar"),
        json!({ "view": "tag", "tag": "café/bar" })
    );
    assert_eq!(
        at("/settings/account"),
        json!({ "view": "settings", "section": "account" })
    );
    assert_eq!(
        at("/settings"),
        json!({ "view": "settings", "section": "" })
    );
    // Not ours.
    for path in [
        "/join",
        "/reset-password",
        "/l",
        "/l/Gr0cerys/x",
        "/settings/a/b",
        "/tag",
        "/tag/%E0%A4%A",
        "/foo",
    ] {
        assert_eq!(at(path), json!({}), "{path}");
    }
    // A path alone, and the link's query and fragment left out.
    assert_eq!(link(&core, "/today"), json!({ "view": "today" }));
    assert_eq!(
        link(&core, "https://example.org/today?x=1#y"),
        json!({ "view": "today" })
    );
}

#[test]
fn a_tasks_own_link_opens_it_in_its_list_and_a_views_in_that_view() {
    let core = started(None, true);
    let at = |path: &str| link(&core, &format!("https://app.ensydo.com{path}"));
    assert_eq!(
        at("/t/M1lkM1lk"),
        json!({ "view": "list", "id": "listGr0cerys", "task": "taskM1lkM1lk" })
    );
    // With the task's row, for its card.
    let row = row_of(&core, "/t/M1lkM1lk");
    assert_eq!(
        (&row["id"], &row["title"], &row["listId"]),
        (
            &json!("taskM1lkM1lk"),
            &json!("Milk"),
            &json!("listGr0cerys")
        )
    );
    assert_eq!(row_of(&core, "/today"), Value::Null);
    assert_eq!(
        at("/t/Inb0xT4s"),
        json!({ "view": "inbox", "id": "listInb0xAAA", "task": "taskInb0xT4s" })
    );
    assert_eq!(
        at("/today/t/M1lkM1lk"),
        json!({ "view": "today", "task": "taskM1lkM1lk" })
    );
    assert_eq!(
        at("/l/Inb0xAAA/t/M1lkM1lk"),
        json!({ "view": "inbox", "id": "listInb0xAAA", "task": "taskM1lkM1lk" })
    );
    assert_eq!(
        at("/tag/home/t/M1lkM1lk"),
        json!({ "view": "tag", "tag": "home", "task": "taskM1lkM1lk" })
    );
    assert_eq!(
        at("/f/W0rkW0rk/t/M1lkM1lk"),
        json!({ "view": "filter", "id": "filtW0rkW0rk", "task": "taskM1lkM1lk" })
    );
    assert_eq!(
        at("/history/t/M1lkM1lk"),
        json!({ "view": "history", "task": "taskM1lkM1lk" })
    );
    // Settings with a task isn't a place.
    assert_eq!(at("/settings/t/M1lkM1lk"), json!({}));
}

/// The list can't be shown, the task can, and be restored from there (wSQVjkhz). The list's own
/// link stays as it was.
#[test]
fn a_task_of_a_deleted_list_opens_over_the_inbox() {
    let mut all = records();
    all.push(record(
        "listTr1pTr1p",
        "listTr1pTr1p",
        "list",
        &json!({ "name": "Trip", "order": "a2", "deletedAt": "2026-12-20T09:00:00Z" }),
    ));
    for (id, deleted) in [
        ("taskPackPack", Some("2026-12-20T09:00:00Z")),
        ("taskB00kB00k", None),
    ] {
        all.push(record(
            id,
            "listTr1pTr1p",
            "item",
            &json!({ "kind": "task", "title": "Pack", "order": "b0", "deletedAt": deleted }),
        ));
    }
    let core = started_with(None, Some(all));
    for code in ["PackPack", "B00kB00k"] {
        let (id, path) = (format!("task{code}"), format!("/t/{code}"));
        assert_eq!(
            link(&core, &path),
            json!({ "view": "inbox", "id": "listInb0xAAA", "task": id })
        );
        assert_eq!(row_of(&core, &path)["id"], json!(id));
    }
    assert_eq!(
        link(&core, "/l/Tr1pTr1p"),
        json!({ "view": "list", "id": "listTr1pTr1p" })
    );
}

/// Android's notifications and widget open the app with a task's ID, not its code.
#[test]
fn a_tasks_whole_id_leads_to_it_too() {
    let id = "0b5e2c1a-7d3f-4a86-9c21-5f0e8d7b6a43";
    let mut all = records();
    all.push(record(
        id,
        "listGr0cerys",
        "item",
        &json!({ "kind": "task", "title": "Eggs", "order": "b5" }),
    ));
    let core = started_with(None, Some(all));
    let at = |path: &str| link(&core, &format!("https://app.ensydo.com{path}"));
    assert_eq!(
        at(&format!("/t/{id}")),
        json!({ "view": "list", "id": "listGr0cerys", "task": id })
    );
    assert_eq!(
        at("/t/0b5e2c1a-7d3f-4a86-9c21-5f0e8d7b6a44"),
        json!({ "unknown": true })
    );
}

// @feature:comments.links
#[test]
fn a_link_to_a_comment_names_its_code_beside_the_task() {
    let core = started(None, true);
    let at = |path: &str| link(&core, &format!("https://app.ensydo.com{path}"));
    assert_eq!(
        at("/t/M1lkM1lk#c-C0mment1"),
        json!({ "view": "list", "id": "listGr0cerys", "task": "taskM1lkM1lk", "comment": "C0mment1" })
    );
    assert_eq!(
        link(&core, "/today/t/M1lkM1lk#c-C0mment1"),
        json!({ "view": "today", "task": "taskM1lkM1lk", "comment": "C0mment1" })
    );
    // Any other fragment, or no task: no comment.
    assert_eq!(
        at("/t/M1lkM1lk#top"),
        json!({ "view": "list", "id": "listGr0cerys", "task": "taskM1lkM1lk" })
    );
    assert_eq!(at("/today#c-C0mment1"), json!({ "view": "today" }));
    // A code with a tab or a line break in it is none (the web's `^#c-([0-9A-Za-z]+)$`).
    for path in ["/t/M1lkM1lk#c-C0m\tment1", "/t/M1lkM1lk#c-C0mment1\n"] {
        assert_eq!(
            at(path),
            json!({ "view": "list", "id": "listGr0cerys", "task": "taskM1lkM1lk" }),
            "{path:?}"
        );
    }
}

#[test]
fn a_task_or_list_this_device_lacks_is_unknown() {
    let core = started(None, true);
    let at = |path: &str| link(&core, &format!("https://app.ensydo.com{path}"));
    for path in [
        "/t/AAAAAAAA",
        "/l/AAAAAAAA",
        "/f/AAAAAAAA",
        "/today/t/AAAAAAAA",
        "/l/AAAAAAAA/t/M1lkM1lk",
    ] {
        assert_eq!(at(path), json!({ "unknown": true }), "{path}");
    }
}

#[test]
fn a_link_waits_for_the_records() {
    let core = started(None, false);
    assert_eq!(
        core.link(LinkInput {
            url: "https://app.ensydo.com/t/M1lkM1lk".into()
        }),
        LinkPlace {
            loading: true,
            ..LinkPlace::default()
        }
    );
}

#[test]
fn a_list_or_task_shares_its_link_on_the_accounts_server() {
    let core = started(Some("https://tasks.example.org/"), true);
    let share = |list: &str, task: Option<&str>, server: Option<&str>| {
        core.share_link(ShareInput {
            list: list.into(),
            task: task.map(str::to_owned),
            server: server.map(str::to_owned),
        })
        .url
    };
    assert_eq!(
        share("listGr0cerys", None, None),
        "https://tasks.example.org/l/Gr0cerys"
    );
    assert_eq!(
        share(
            "listGr0cerys",
            Some("taskM1lkM1lk"),
            Some("https://mine.example")
        ),
        "https://mine.example/t/M1lkM1lk"
    );
    // Without an account's server: the default one.
    let local = started(None, true);
    assert_eq!(
        local
            .share_link(ShareInput {
                list: "listInb0xAAA".into(),
                task: None,
                server: None,
            })
            .url,
        "https://app.ensydo.com/l/Inb0xAAA"
    );
    // What it shares leads back to the same place.
    let url = share("listGr0cerys", Some("taskM1lkM1lk"), None);
    assert_eq!(
        link(&core, &url),
        json!({ "view": "list", "id": "listGr0cerys", "task": "taskM1lkM1lk" })
    );
}

/// `parsePath`'s answer as the core names the place (the web's view by kind; the Inbox's list,
/// and `/`, as the Inbox).
fn as_place(web: &Value, inbox: &str, filters: &[Value]) -> Value {
    let mut out = serde_json::Map::new();
    if web.get("unknown") == Some(&json!(true)) {
        out.insert("unknown".into(), json!(true));
        return Value::Object(out);
    }
    if let Some(section) = web.get("settings") {
        out.insert("view".into(), json!("settings"));
        out.insert("section".into(), section.clone());
        return Value::Object(out);
    }
    let Some(view) = web["view"].as_str() else {
        return Value::Object(out);
    };
    if view.is_empty() || view == inbox {
        out.insert("view".into(), json!("inbox"));
        out.insert("id".into(), json!(inbox));
    } else if let Some(tag) = view.strip_prefix("tag:") {
        out.insert("view".into(), json!("tag"));
        out.insert("tag".into(), json!(tag));
    } else if let Some(id) = view.strip_prefix("filter:") {
        out.insert("view".into(), json!("filter"));
        out.insert("id".into(), json!(id));
    } else if view.contains('-') && !filters.contains(&json!(view)) {
        out.insert("view".into(), json!("list"));
        out.insert("id".into(), json!(view));
    } else {
        out.insert("view".into(), json!(view));
    }
    if let Some(task) = web["task"].as_str() {
        out.insert("task".into(), json!(task));
    }
    Value::Object(out)
}

#[test]
fn every_path_leads_where_the_webs_parse_path_says() {
    let fixture: Value =
        serde_json::from_str(include_str!("../fixtures/link-paths.fixture.json")).unwrap();
    let inbox = fixture["inbox"].as_str().unwrap();
    let deleted = fixture["deleted"].as_array().unwrap();
    let mut recs: Vec<LocalRecord> = fixture["lists"]
        .as_array()
        .unwrap()
        .iter()
        .enumerate()
        .map(|(i, id)| {
            let id = id.as_str().unwrap();
            record(
                id,
                id,
                "list",
                &json!({ "name": "L", "inbox": id == inbox, "order": format!("a{i}"),
                         "deletedAt": deleted.contains(&json!(id)).then_some("2026-12-20T09:00:00Z") }),
            )
        })
        .collect();
    for (i, t) in fixture["tasks"].as_array().unwrap().iter().enumerate() {
        recs.push(record(
            t["id"].as_str().unwrap(),
            t["listId"].as_str().unwrap(),
            "item",
            &json!({ "kind": "task", "title": "T", "order": format!("b{i}"),
                     "formerIds": t["formerIds"] }),
        ));
    }
    let filters = fixture["filters"].as_array().unwrap();
    for f in filters {
        recs.push(record(
            f.as_str().unwrap(),
            "u1",
            "filter",
            &json!({ "name": "F", "order": "a0",
                     "rules": { "tags": [], "lists": [], "priorities": [], "status": "open" } }),
        ));
    }
    let core = started_with(None, Some(recs));
    for case in fixture["paths"].as_array().unwrap() {
        let path = case["path"].as_str().unwrap();
        assert_eq!(
            link(&core, path),
            as_place(&case["place"], inbox, filters),
            "{path}"
        );
    }
}
