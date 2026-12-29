//! Who the rows' tasks are assigned to (the web's `task-assignee`): the JSON the shell reads of a
//! screen of rows has each person its rows name once, and a profile that changes tells the
//! screens that show it, though none of their rows changed.
#![cfg(feature = "screens")]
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

fn bob(name: &str, rev: u64) -> LocalRecord {
    record(
        "p-bob",
        "p-bob",
        "profile",
        &json!({ "name": name, "initials": "", "color": "teal", "avatar": null }),
        rev,
    )
}

fn records() -> Vec<LocalRecord> {
    let list = |id: &str| record(id, id, "list", &json!({ "name": id, "order": "a" }), 1);
    let task = |id: &str, list: &str, who: Option<&str>| {
        let fields = json!({
            "kind": "task", "title": "\"assignee\":\"nobody\"", "order": id, "assignee": who,
            "start": { "date": "2026-12-20", "time": null }
        });
        record(id, list, "item", &fields, 1)
    };
    vec![
        list("shared"),
        list("own"),
        task("t1", "shared", Some("u2")),
        task("t2", "shared", Some("u2")),
        task("t3", "shared", Some("u1")),
        task("t4", "own", None),
        record(
            "c-bob",
            "u1",
            "contact",
            &json!({ "userId": "u2", "profile": "p-bob" }),
            1,
        ),
        bob("Bob Builder", 1),
    ]
}

/// A task of `own` completed at noon.
fn done(id: &str, who: &str) -> LocalRecord {
    let fields = json!({
        "kind": "task", "title": "Paint", "order": id, "assignee": who,
        "completedAt": "2026-12-15T10:00:00.000Z"
    });
    record(id, "own", "item", &fields, 1)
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

fn list(id: &str) -> ScreenKey {
    ScreenKey::List {
        id: id.into(),
        look: screens::list::ListLook::default(),
    }
}

fn board(id: &str) -> ScreenKey {
    ScreenKey::Board {
        id: id.into(),
        look: screens::list::ListLook::default(),
    }
}

/// Started, with the screens the last run `kept`: the core and the read of every record.
fn started_with(keys: &[ScreenKey], kept: Option<String>) -> (Core, u32) {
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
        server: None,
        email: Some("ann.lee@example.com".into()),
    }));
    let (meta, _) = asked(&out);
    for key in keys.iter().cloned() {
        core.update(Event::Screens(screens::Event::Show { key }));
    }
    // (With kept screens the calendars' files are read first.)
    let out = core.resolve(meta, Answer::Meta { value: kept }).unwrap();
    let id = out
        .iter()
        .find(|r| matches!(r.effect, Effect::Storage(StorageOp::All)))
        .and_then(|r| r.id)
        .unwrap();
    (core, id)
}

fn loaded_with(keys: &[ScreenKey]) -> Core {
    loaded_and(keys, Vec::new())
}

/// [`loaded_with`], with `more` records.
fn loaded_and(keys: &[ScreenKey], more: Vec<LocalRecord>) -> Core {
    let (mut core, id) = started_with(keys, None);
    let mut records = records();
    records.extend(more);
    core.resolve(id, Answer::Records { records }).unwrap();
    core
}

fn read(core: &Core, key: &ScreenKey) -> Value {
    serde_json::from_str(&core.screens().shell_json(key).unwrap().unwrap()).unwrap()
}

// @feature:tasks.assign
#[test]
fn a_screen_of_rows_has_each_person_they_name_once() {
    let keys = [list("shared"), board("shared"), ScreenKey::upcoming()];
    let core = loaded_with(&keys);
    for key in &keys {
        let s = read(&core, key);
        assert_eq!(
            s["rowPeople"],
            json!({
                // (Ann has no profile of her own here: the letters of her address.)
                "u1": { "id": "u1", "name": "", "you": true,
                        "avatar": { "picture": null, "letters": "AL",
                                    "color": s["rowPeople"]["u1"]["avatar"]["color"] } },
                "u2": { "id": "u2", "name": "Bob Builder", "you": false,
                        "avatar": { "picture": null, "color": "teal", "letters": "BB" } },
            }),
            "{key:?}"
        );
    }
}

// @feature:tasks.assign
#[test]
fn a_screen_that_names_nobody_reads_as_before() {
    let core = loaded_with(&[list("own")]);
    let s = read(&core, &list("own"));
    assert!(s.get("rowPeople").is_none());
    assert_eq!(s["id"], json!("own"));
}

/// The user's own profile isn't among those shared with them, so their comment had the person
/// glyph (nlnZkKbs).
// @feature:tasks.comments
#[test]
fn a_card_shows_the_user_by_their_own_profile() {
    let card = ScreenKey::Task { id: "t3".into() };
    let comment = record(
        "c1",
        "shared",
        "comment",
        &json!({ "item": "t3", "author": "u1", "body": "Hi", "createdAt": "2026-12-15T10:00:00.000Z" }),
        1,
    );
    let ann = json!({ "name": "Ann", "initials": "xy", "color": "rose", "avatar": null });
    let ann = record("p-ann", "p-ann", "profile", &ann, 1);
    let (mut core, id) = started_with(std::slice::from_ref(&card), None);
    let mut all = records();
    all.extend([comment, ann]);
    core.resolve(id, Answer::Records { records: all }).unwrap();
    // Before the spaces say which profile is theirs: the letters of their address.
    let s = read(&core, &card);
    assert_eq!(s["comments"][0]["avatar"]["letters"], json!("AL"));

    // The bar, always shown in the app, reads the spaces.
    let out = core.update(Event::Screens(screens::Event::Show {
        key: ScreenKey::Browse,
    }));
    let id = out
        .iter()
        .find_map(|r| match &r.effect {
            Effect::Storage(StorageOp::GetMeta { key }) if key == "spaces" => r.id,
            _ => None,
        })
        .unwrap();
    let spaces = json!([{ "id": "p-ann", "kind": "profile", "role": "owner", "members": 1 }]);
    let value = Some(spaces.to_string());
    let out = core.resolve(id, Answer::Meta { value }).unwrap();
    assert!(told(&out).contains(&card));
    let s = read(&core, &card);
    let own = json!({ "picture": null, "color": "rose", "letters": "XY" });
    for shown in [&s["comments"][0], &s["assignee"]] {
        assert_eq!(shown["name"], json!("Ann"));
        assert_eq!(shown["avatar"], own);
    }

    // A new task's card, before it's added, shows them the same.
    let draft = core.draft_card(
        serde_json::from_value(
            json!({ "picks": { "assignee": "u1" }, "list": "shared", "now": NOON }),
        )
        .unwrap(),
    );
    let draft = serde_json::to_value(draft).unwrap();
    assert_eq!(draft["card"]["assignee"]["name"], json!("Ann"));
    assert_eq!(draft["card"]["assignee"]["avatar"], own);
}

// @feature:tasks.assign
#[test]
fn a_changed_profile_tells_the_screens_that_show_it() {
    let mut core = loaded_with(&[list("shared"), list("own")]);
    read(&core, &list("shared"));
    read(&core, &list("own"));
    let mut change = |to: LocalRecord| {
        let ids = vec![to.id.clone()];
        let (id, _) = asked(&core.update(Event::Screens(screens::Event::Changed { ids })));
        let out = core.resolve(
            id,
            Answer::Many {
                records: vec![Some(to)],
            },
        );
        let told = told(&out.unwrap());
        (told, read(&core, &list("shared")))
    };
    let (told, s) = change(bob("Robert Builder", 2));
    assert_eq!(told, vec![list("shared")]);
    assert_eq!(s["rowPeople"]["u2"]["avatar"]["letters"], json!("RB"));
    // The same again: nothing to tell.
    let (told, _) = change(bob("Robert Builder", 3));
    assert_eq!(told, vec![]);
}

// A cold start shows the last run's rows before any profile is read: nobody rather than a
// stranger's face, and the screen is told once they're known, though its rows are the same.
// @feature:tasks.assign
#[test]
fn a_kept_screen_says_nobody_until_the_records_are_read() {
    let mut core = loaded_with(&[list("shared")]);
    let kept = core
        .update(Event::Screens(screens::Event::Keep))
        .into_iter()
        .find_map(|r| match r.effect {
            Effect::Storage(StorageOp::SetMeta { value, .. }) => Some(value),
            _ => None,
        });
    assert!(kept.is_some());
    let (mut core, id) = started_with(&[list("shared")], kept);
    let s = read(&core, &list("shared"));
    assert_eq!(s["id"], json!("shared"));
    assert!(s.get("rowPeople").is_none());
    let out = core
        .resolve(id, Answer::Records { records: records() })
        .unwrap();
    assert_eq!(told(&out), vec![list("shared")]);
    let s = read(&core, &list("shared"));
    assert_eq!(s["rowPeople"]["u2"]["name"], json!("Bob Builder"));
}

// @feature:history.completed
#[test]
fn completed_says_who_its_tasks_are_assigned_to() {
    let key: ScreenKey = serde_json::from_value(json!({ "screen": "completed" })).unwrap();
    let core = loaded_and(std::slice::from_ref(&key), vec![done("d1", "u2")]);
    let s = read(&core, &key);
    assert_eq!(s["days"][0]["rows"][0]["assignee"], json!("u2"), "{s}");
    assert_eq!(s["rowPeople"]["u2"]["name"], json!("Bob Builder"));
}

// Search shows who wrote a found comment and the people to filter by, not its tasks' assignees
// (the web's `SearchDialog`).
// @feature:search.search
#[test]
fn search_says_who_wrote_a_comment_and_whom_to_filter_by() {
    let key = |query: &str| -> ScreenKey {
        serde_json::from_value(json!({ "screen": "search", "query": query })).unwrap()
    };
    let comment = record(
        "c1",
        "shared",
        "comment",
        &json!({ "item": "t3", "author": "u2", "body": "The tap leaks", "at": "2026-12-15T10:00:00.000Z" }),
        1,
    );
    let keys = [key("leaks"), key("nobody"), key("@bo")];
    let core = loaded_and(&keys, vec![comment]);
    let people = |k: &ScreenKey| read(&core, k)["rowPeople"].clone();
    let found = people(&keys[0]);
    assert_eq!(found["u2"]["avatar"]["letters"], json!("BB"));
    assert_eq!(found.as_object().unwrap().len(), 1);
    assert_eq!(people(&keys[1]), Value::Null);
    assert_eq!(people(&keys[2])["u2"]["name"], json!("Bob Builder"));
}
