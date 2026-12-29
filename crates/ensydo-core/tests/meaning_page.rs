//! Search by meaning's walk over the tasks (rOhEQvBu): `Core::meaning_page` hands the binding
//! the tasks a page at a time, by id, with the texts each is embedded from and their key, and
//! says when every record was read.
#![cfg(all(feature = "screens", feature = "markdown"))]
#![expect(
    clippy::unwrap_used,
    clippy::indexing_slicing,
    reason = "a test: a panic fails it"
)]

use ensydo_core::meaning::page::PageInput;
use ensydo_core::meaning::pieces::texts_key;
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

fn task(id: &str, fields: &Value) -> LocalRecord {
    let mut f = json!({ "kind": "task", "order": id });
    for (k, v) in fields.as_object().unwrap() {
        f[k] = v.clone();
    }
    record(id, "list0", "item", &f)
}

/// The first read of records among `requests` (asked after the spaces' own).
fn asked_records(requests: &[Request]) -> Option<u32> {
    requests.iter().find_map(|r| match (&r.effect, r.id) {
        (Effect::Storage(StorageOp::GetMeta { .. }), _) => None,
        (Effect::Storage(_), Some(id)) => Some(id),
        _ => None,
    })
}

fn asked(requests: &[Request]) -> Option<(u32, StorageOp)> {
    requests.iter().find_map(|r| match (&r.effect, r.id) {
        (Effect::Storage(op), Some(id)) => Some((id, op.clone())),
        _ => None,
    })
}

fn started() -> (Core, Vec<Request>) {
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
        email: None,
    }));
    let (meta, _) = asked(&out).unwrap();
    let id = asked_records(&core.resolve(meta, Answer::Meta { value: None }).unwrap()).unwrap();
    let records = vec![
        record(
            "list0",
            "list0",
            "list",
            &json!({ "name": "Home", "order": "a0" }),
        ),
        task(
            "t3",
            &json!({ "title": "Call the dentist", "body": "Ask about **teeth**" }),
        ),
        task("t1", &json!({ "title": "Buy milk" })),
        task("t2", &json!({ "title": "" })),
        task(
            "t4",
            &json!({ "title": "Gone", "deletedAt": "2026-12-01T10:00:00.000Z" }),
        ),
        task("t5", &json!({ "title": "Book the train" })),
    ];
    let out = core.resolve(id, Answer::Records { records }).unwrap();
    (core, out)
}

#[test]
fn pages_walk_the_tasks_by_id_with_their_texts() {
    let (core, _) = started();
    let page = core.meaning_page(&PageInput {
        after: None,
        limit: 2,
    });
    // t2 has no text: in the page's count, but nothing to embed.
    let ids: Vec<&str> = page.items.iter().map(|i| i.id.as_str()).collect();
    assert_eq!(ids, ["t1"]);
    assert_eq!(page.next.as_deref(), Some("t2"));
    assert_eq!(page.items[0].texts, ["Buy milk"]);
    assert_eq!(page.items[0].key, texts_key(&["Buy milk"]));

    let page = core.meaning_page(&PageInput {
        after: page.next,
        limit: 2,
    });
    let ids: Vec<&str> = page.items.iter().map(|i| i.id.as_str()).collect();
    // A deleted task is left out; the end has no next.
    assert_eq!(ids, ["t3", "t5"]);
    assert_eq!(page.next, None);
    assert_eq!(page.items[0].texts, ["Call the dentist", "Ask about teeth"]);
}

#[test]
fn a_page_says_whether_every_record_was_read() {
    let (mut core, mut out) = started();
    assert!(
        !core
            .meaning_page(&PageInput {
                after: None,
                limit: 9
            })
            .loaded
            || asked_records(&out).is_none()
    );
    // Answer the reads still asked (the cold records) with nothing.
    while let Some(id) = asked_records(&out) {
        out = core
            .resolve(id, Answer::Records { records: vec![] })
            .unwrap();
    }
    assert!(
        core.meaning_page(&PageInput {
            after: None,
            limit: 9
        })
        .loaded
    );
}
