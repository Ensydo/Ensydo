//! `packages/test-support/src/storage-cases.ts`, what every `StorageAdapter` must do, run against
//! the SQLite store; then the core's own storage requests (`StorageOp`), each answered as
//! `crates/docs/core-pattern.md` says.
#![expect(
    clippy::unwrap_used,
    clippy::unreachable,
    reason = "the helpers outside #[test] fns; a panic fails the test"
)]

use std::sync::atomic::{AtomicU8, Ordering};

use ensydo_core::{Answer, PutRow, RevOf, StorageOp};
use ensydo_kernel::local_crypto::LocalKey;
use ensydo_kernel::merge::Obj;
use ensydo_kernel::sync::storage::{Abort, LocalRecord, Sent, StorageError};
use ensydo_store_sqlite::SqliteStore;
use ensydo_types::protocol::ServerRecord;
use serde_json::{Value, json};
use zeroize::Zeroizing;

/// A storage key (local.fixture.json's).
const KEY: &str = "BQwTGiEoLzY9REtSWWBnbnV8g4qRmJ+mrbS7wsnQ194=";

fn key() -> LocalKey {
    LocalKey::from_stored(KEY).unwrap()
}

/// A seed no other store of this run had, as the shell gives each open a fresh one.
fn seed() -> Zeroizing<[u8; 32]> {
    static OPENS: AtomicU8 = AtomicU8::new(0);
    Zeroizing::new([OPENS.fetch_add(1, Ordering::Relaxed); 32])
}

fn memory() -> SqliteStore {
    SqliteStore::open_in_memory(key(), &seed()).unwrap()
}

fn file(path: &str) -> SqliteStore {
    SqliteStore::open(path, key(), &seed()).unwrap()
}

/// The cases' `now`, and what `coldCutoff(now)` and `ago(days)` give for it.
const CUTOFF: &str = "2026-06-08T12:00:00.000Z";
fn ago(days: u32) -> String {
    match days {
        1 => "2026-06-14T12:00:00.000Z",
        3 => "2026-06-12T12:00:00.000Z",
        45 => "2026-05-01T12:00:00.000Z",
        60 => "2026-04-16T12:00:00.000Z",
        90 => "2026-03-17T12:00:00.000Z",
        _ => unreachable!(),
    }
    .into()
}

fn obj(v: Value) -> Obj {
    match v {
        Value::Object(o) => o,
        _ => unreachable!(),
    }
}

/// `record` of storage-cases.ts: a list when `fields` has a name, else an item.
fn record(id: &str, space: &str, fields: Option<Value>) -> LocalRecord {
    let payload = fields.map(|f| {
        let kind = if f.get("name").is_some() {
            "list"
        } else {
            "item"
        };
        obj(json!({ "type": kind, "schema": 4, "ts": {}, "fields": f }))
    });
    LocalRecord {
        id: id.into(),
        space_id: space.into(),
        key_id: "k".into(),
        payload,
        seq: 1,
        dirty: false,
        rev: 1,
        synced: None,
        pending: None,
        sent: Vec::new(),
    }
}

fn item(extra: Value) -> Option<Value> {
    let mut f = obj(json!({ "title": "t", "order": "a0" }));
    f.extend(obj(extra));
    Some(Value::Object(f))
}

fn comment(id: &str, space: &str, task: &str, created: &str) -> LocalRecord {
    LocalRecord {
        payload: Some(obj(json!({
            "type": "comment", "schema": 4, "ts": {},
            "fields": { "item": task, "body": "b", "author": "u", "createdAt": created },
        }))),
        ..record(id, space, None)
    }
}

/// Stores `records` with one `modify`.
fn store(s: &SqliteStore, records: &[LocalRecord]) {
    let ids: Vec<String> = records.iter().map(|r| r.id.clone()).collect();
    s.modify(&ids, &mut |_, id| {
        Ok(records.iter().find(|r| r.id == id).cloned())
    })
    .unwrap();
}

fn ids<'r>(rs: impl IntoIterator<Item = &'r LocalRecord>) -> Vec<&'r str> {
    let mut ids: Vec<&str> = rs.into_iter().map(|r| r.id.as_str()).collect();
    ids.sort_unstable();
    ids
}

fn strings(ids: &[&str]) -> Vec<String> {
    ids.iter().map(|&id| id.to_owned()).collect()
}

/// `readHot`: the hot records, the cold children of open tasks and the parents of hot
/// subtasks, until nothing new turns up.
fn read_hot(s: &SqliteStore, cutoff: &str) -> Vec<LocalRecord> {
    let mut records = s.hot(cutoff).unwrap();
    let mut seen: Vec<String> = records.iter().map(|r| r.id.clone()).collect();
    let mut added = records.clone();
    while !added.is_empty() {
        let open: Vec<String> = added
            .iter()
            .filter(|r| {
                r.payload.as_ref().is_some_and(|p| p["type"] == "item")
                    && ensydo_kernel::sync::storage::completed_at_of(r).is_none()
            })
            .map(|r| r.id.clone())
            .collect();
        let parents: Vec<String> = added
            .iter()
            .filter_map(ensydo_kernel::sync::storage::parent_of)
            .filter(|p| !seen.iter().any(|s| s == p))
            .map(str::to_owned)
            .collect();
        let mut found = s.cold_children(cutoff, &open).unwrap();
        found.extend(s.get_many(&parents).unwrap().into_iter().flatten());
        added = Vec::new();
        for r in found {
            if !seen.contains(&r.id) {
                seen.push(r.id.clone());
                added.push(r);
            }
        }
        records.extend(added.iter().cloned());
    }
    records
}

#[test]
fn reads_cold_records_apart() {
    let s = memory();
    store(
        &s,
        &[
            record("L", "L", Some(json!({ "name": "List" }))),
            record("open", "L", item(json!({ "completedAt": null }))),
            record("recent", "L", item(json!({ "completedAt": ago(3) }))),
            record("old", "L", item(json!({ "completedAt": ago(60) }))),
            // A done subtask of an open task shows under it: read with it.
            record(
                "oldChild",
                "L",
                item(json!({ "completedAt": ago(60), "parent": "open" })),
            ),
            // An open subtask of a long-done task shows under it: its parent is read too.
            record("openChild", "L", item(json!({ "parent": "oldParent" }))),
            record("oldParent", "L", item(json!({ "completedAt": ago(90) }))),
            record("elsewhere", "M", item(json!({ "completedAt": ago(45) }))),
            // Not decrypted yet: never cold.
            record("locked", "M", None),
        ],
    );
    assert_eq!(
        ids(&s.hot(CUTOFF).unwrap()),
        ["L", "locked", "open", "openChild", "recent"]
    );
    assert_eq!(
        ids(&s.cold(CUTOFF, None).unwrap()),
        ["elsewhere", "old", "oldChild", "oldParent"]
    );
    assert_eq!(
        ids(&s.cold(CUTOFF, Some("L")).unwrap()),
        ["old", "oldChild", "oldParent"]
    );
    assert_eq!(s.cold_count(CUTOFF, Some("L")).unwrap(), 3);
    assert_eq!(s.cold_count(CUTOFF, Some("none")).unwrap(), 0);
    assert_eq!(s.cold_count(CUTOFF, None).unwrap(), 4);
    assert_eq!(
        ids(&s
            .cold_children(CUTOFF, &strings(&["open", "recent"]))
            .unwrap()),
        ["oldChild"]
    );
    let many = s.get_many(&strings(&["old", "missing", "L"])).unwrap();
    let many: Vec<Option<&str>> = many
        .iter()
        .map(|r| r.as_ref().map(|r| r.id.as_str()))
        .collect();
    assert_eq!(many, [Some("old"), None, Some("L")]);
    assert_eq!(
        ids(&read_hot(&s, CUTOFF)),
        [
            "L",
            "locked",
            "oldChild",
            "oldParent",
            "open",
            "openChild",
            "recent"
        ]
    );
    // Reopened (by any client, an old one too): hot at once.
    s.modify(&strings(&["old"]), &mut |cur, _| {
        Ok(cur.map(|mut r| {
            r.payload.as_mut().unwrap()["fields"]["completedAt"] = Value::Null;
            r
        }))
    })
    .unwrap();
    assert!(s.hot(CUTOFF).unwrap().iter().any(|r| r.id == "old"));
    assert_eq!(s.cold_count(CUTOFF, Some("L")).unwrap(), 2);
}

/// Tasks completed on the cutoff's own day, a moment before and after it: cold and hot as the
/// exact times say.
#[test]
fn splits_the_cutoff_day_by_the_exact_time() {
    let s = memory();
    store(
        &s,
        &[
            record("P", "S", item(json!({ "completedAt": null }))),
            record(
                "justBefore",
                "S",
                item(json!({ "completedAt": "2026-06-08T11:59:59.000Z", "parent": "P" })),
            ),
            record(
                "justAfter",
                "S",
                item(json!({ "completedAt": "2026-06-08T12:00:01.000Z", "parent": "P" })),
            ),
        ],
    );
    assert_eq!(ids(&s.hot(CUTOFF).unwrap()), ["P", "justAfter"]);
    assert_eq!(ids(&s.cold(CUTOFF, None).unwrap()), ["justBefore"]);
    assert_eq!(ids(&s.cold(CUTOFF, Some("S")).unwrap()), ["justBefore"]);
    assert_eq!(s.cold_count(CUTOFF, None).unwrap(), 1);
    assert_eq!(s.cold_count(CUTOFF, Some("S")).unwrap(), 1);
    assert_eq!(
        ids(&s.cold_children(CUTOFF, &strings(&["P"])).unwrap()),
        ["justBefore"]
    );
}

#[test]
fn removes_only_unchanged_records() {
    let s = memory();
    let records: Vec<LocalRecord> = ["a", "b", "c"]
        .iter()
        .map(|id| record(id, "L", Some(json!({ "title": id, "order": "a0" }))))
        .collect();
    store(&s, &records);
    s.modify(&strings(&["b"]), &mut |cur, _| {
        Ok(cur.map(|r| LocalRecord {
            rev: 2,
            dirty: true,
            ..r
        }))
    })
    .unwrap();
    let changed = s
        .remove_unchanged(&[("a".into(), 1), ("b".into(), 1), ("missing".into(), 1)])
        .unwrap();
    assert_eq!(changed, ["b"]);
    let left = s.get_many(&strings(&["a", "b", "c"])).unwrap();
    let left: Vec<Option<&str>> = left
        .iter()
        .map(|r| r.as_ref().map(|r| r.id.as_str()))
        .collect();
    assert_eq!(left, [None, Some("b"), Some("c")]);
}

#[test]
fn finds_subtasks_and_comments_by_their_task() {
    let s = memory();
    let created = "2026-01-01T00:00:00Z";
    store(
        &s,
        &[
            record("P", "L", item(json!({}))),
            record("Q", "M", item(json!({}))),
            record("kid", "L", item(json!({ "parent": "P" }))),
            record(
                "gone",
                "L",
                item(json!({ "parent": "P", "deletedAt": created })),
            ),
            record("grandkid", "L", item(json!({ "parent": "kid" }))),
            record("qKid", "M", item(json!({ "parent": "Q" }))),
            record("other", "L", item(json!({ "parent": "R" }))),
            record("top", "L", item(json!({}))),
            comment("cP", "L", "P", created),
            comment("cQ", "M", "Q", created),
            comment("cKid", "L", "kid", created),
        ],
    );
    let of = |parents: &[&str]| -> Vec<String> {
        let rs = s.children_of(&strings(parents)).unwrap();
        ids(&rs).into_iter().map(str::to_owned).collect()
    };
    assert_eq!(of(&["P", "Q"]), ["cP", "cQ", "gone", "kid", "qKid"]);
    assert_eq!(of(&["kid"]), ["cKid", "grandkid"]);
    // A parent asked twice gives its children once.
    assert_eq!(of(&["kid", "kid"]), ["cKid", "grandkid"]);
    assert!(of(&["top"]).is_empty());
    assert!(of(&[]).is_empty());
}

#[test]
fn reads_only_what_quick_add_needs() {
    let s = memory();
    let log = LocalRecord {
        payload: Some(obj(
            json!({ "type": "log", "schema": 4, "by": "u", "t": "0001", "entries": [] }),
        )),
        ..record("history", "L", None)
    };
    store(
        &s,
        &[
            record("L", "L", Some(json!({ "name": "List" }))),
            record("M", "M", Some(json!({ "name": "Other" }))),
            record("open", "L", item(json!({ "completedAt": null }))),
            record("recent", "L", item(json!({ "completedAt": ago(3) }))),
            record("old", "L", item(json!({ "completedAt": ago(60) }))),
            record("openChild", "L", item(json!({ "parent": "old" }))),
            comment("c-open", "L", "open", &ago(1)),
            log,
            record("elsewhere", "M", item(json!({ "completedAt": null }))),
            // Not decrypted yet: no list to add to
            record("P", "P", None),
        ],
    );
    assert_eq!(ids(&s.list_records().unwrap()), ["L", "M"]);
    assert_eq!(
        ids(&s.hot_of("L", CUTOFF).unwrap()),
        ["L", "open", "openChild", "recent"]
    );
    assert!(s.hot_of("none", CUTOFF).unwrap().is_empty());
}

// Beyond storage-cases.ts: what the engine and the core rely on.

fn pending(seq: u64, ciphertext: &[u8]) -> ServerRecord {
    ServerRecord {
        space_id: "L".into(),
        id: "a".into(),
        key_id: "k".into(),
        seq,
        ciphertext: ciphertext.to_vec(),
        trashed: None,
    }
}

#[test]
#[expect(
    clippy::disallowed_methods,
    reason = "the store's file, in a directory of its own"
)]
fn keeps_a_pending_ciphertext_as_bytes_and_survives_reopening() {
    let dir = std::env::temp_dir().join(format!("ensydo-store-{}", std::process::id()));
    let _ = std::fs::remove_dir_all(&dir);
    std::fs::create_dir_all(&dir).unwrap();
    let path = dir.join("store.db");
    let path = path.to_str().unwrap();
    let a = LocalRecord {
        pending: Some(pending(4, &[0, 1, 2, 255])),
        dirty: true,
        // Floats and key order come back as they went in.
        payload: Some(obj(
            json!({ "type": "item", "schema": 4, "ts": {}, "fields": { "z": 0.1, "a": 1e300 } }),
        )),
        ..record("a", "L", None)
    };
    {
        let s = file(path);
        store(&s, std::slice::from_ref(&a));
        s.set_meta("cursor", "7").unwrap();
    }
    let s = file(path);
    assert_eq!(s.get("a").unwrap(), Some(a.clone()));
    assert_eq!(s.pending().unwrap(), std::slice::from_ref(&a));
    assert_eq!(s.dirty().unwrap(), [a]);
    assert_eq!(s.get_meta("cursor").unwrap().as_deref(), Some("7"));
    // A dirty record without a payload isn't pushed.
    store(
        &s,
        &[LocalRecord {
            dirty: true,
            ..record("b", "L", None)
        }],
    );
    assert_eq!(ids(&s.dirty().unwrap()), ["a"]);
    drop(s);
    std::fs::remove_dir_all(&dir).unwrap();
}

#[test]
fn an_aborted_modify_stores_nothing() {
    let s = memory();
    store(&s, &[record("a", "L", item(json!({})))]);
    let mut calls = 0;
    let err = s
        .modify(&strings(&["a", "b"]), &mut |cur, id| {
            calls += 1;
            if id == "b" {
                return Err(Abort);
            }
            Ok(cur.map(|r| LocalRecord { rev: 9, ..r }))
        })
        .unwrap_err();
    assert_eq!(err, StorageError::aborted());
    assert_eq!(calls, 2);
    assert_eq!(s.get("a").unwrap().unwrap().rev, 1);
    assert_eq!(s.get("b").unwrap(), None);
}

#[test]
fn update_meta_reads_and_writes_in_one_go() {
    let s = memory();
    s.update_meta("q", &mut |cur| {
        assert_eq!(cur, None);
        Some("1".into())
    })
    .unwrap();
    s.update_meta("q", &mut |cur| cur.map(|v| format!("{v}2")))
        .unwrap();
    s.update_meta("q", &mut |_| None).unwrap();
    assert_eq!(s.get_meta("q").unwrap().as_deref(), Some("12"));
    s.clear().unwrap();
    assert_eq!(s.get_meta("q").unwrap(), None);
}

fn put(base_rev: u64, base_seq: u64, base_pending_seq: Option<u64>, r: LocalRecord) -> PutRow {
    PutRow {
        base_rev,
        base_seq,
        base_pending_seq,
        base_sent: Vec::new(),
        record: r,
    }
}

#[test]
fn put_if_unchanged_writes_all_rows_or_none() {
    let s = memory();
    let a = record("a", "L", item(json!({})));
    let b = record("b", "L", item(json!({})));
    // Missing records are at 0, 0, none.
    let answer = s.answer(StorageOp::PutIfUnchanged {
        rows: vec![put(0, 0, None, a.clone()), put(0, 0, None, b.clone())],
    });
    assert_eq!(answer, Answer::Put { conflicts: vec![] });
    // b moved (its seq: a push acknowledged): neither row is written.
    let a2 = LocalRecord {
        rev: 2,
        ..a.clone()
    };
    let b2 = LocalRecord {
        rev: 2,
        ..b.clone()
    };
    let answer = s.answer(StorageOp::PutIfUnchanged {
        rows: vec![put(1, 1, None, a2.clone()), put(1, 0, None, b2.clone())],
    });
    assert_eq!(
        answer,
        Answer::Put {
            conflicts: vec!["b".into()]
        }
    );
    assert_eq!(s.get("a").unwrap(), Some(a.clone()));
    // A pending copy that moved conflicts too.
    store(
        &s,
        &[LocalRecord {
            pending: Some(pending(5, b"x")),
            ..b.clone()
        }],
    );
    let answer = s.answer(StorageOp::PutIfUnchanged {
        rows: vec![put(1, 1, Some(4), b2.clone())],
    });
    assert_eq!(
        answer,
        Answer::Put {
            conflicts: vec!["b".into()]
        }
    );
    let answer = s.answer(StorageOp::PutIfUnchanged {
        rows: vec![put(1, 1, None, a2.clone()), put(1, 1, Some(5), b2.clone())],
    });
    assert_eq!(answer, Answer::Put { conflicts: vec![] });
    assert_eq!(
        s.get_many(&strings(&["a", "b"])).unwrap(),
        [Some(a2), Some(b2)]
    );
}

/// A push notes what it sends without touching `rev` or `seq`: a write that read the record before
/// that has to read it again, or the note is gone (Zyx6h8Tk).
#[test]
fn put_if_unchanged_sees_what_a_push_noted() {
    let s = memory();
    let a = record("a", "L", item(json!({})));
    let noted = LocalRecord {
        sent: vec![Sent {
            push: "p1".into(),
            version: serde_json::Map::new(),
        }],
        ..a.clone()
    };
    store(&s, std::slice::from_ref(&noted));
    let next = LocalRecord {
        rev: 2,
        ..noted.clone()
    };
    let put = |read: &LocalRecord| {
        let rows = vec![PutRow::over(Some(read))(next.clone())];
        s.answer(StorageOp::PutIfUnchanged { rows })
    };
    let moved = Answer::Put {
        conflicts: vec!["a".into()],
    };
    assert_eq!(put(&a), moved);
    assert_eq!(s.get("a").unwrap(), Some(noted.clone()));
    assert_eq!(put(&noted), Answer::Put { conflicts: vec![] });
    assert_eq!(s.get("a").unwrap(), Some(next));
}

#[test]
fn answers_every_storage_op() {
    let s = memory();
    let list = record("L", "L", Some(json!({ "name": "List" })));
    let a = LocalRecord {
        dirty: true,
        ..record("a", "L", item(json!({ "parent": "P" })))
    };
    let p = LocalRecord {
        pending: Some(pending(3, b"ct")),
        ..record("P", "M", item(json!({})))
    };
    store(&s, &[list.clone(), a.clone(), p.clone()]);
    let records = |rs: Vec<LocalRecord>| Answer::Records { records: rs };
    let mut by_space = s.answer(StorageOp::BySpace {
        space_id: "L".into(),
    });
    if let Answer::Records { records } = &mut by_space {
        records.sort_by(|x, y| x.id.cmp(&y.id));
    }
    assert_eq!(by_space, records(vec![list.clone(), a.clone()]));
    assert_eq!(
        s.answer(StorageOp::GetMany {
            ids: strings(&["a", "nope"])
        }),
        Answer::Many {
            records: vec![Some(a.clone()), None]
        }
    );
    let Answer::Records { records: all } = s.answer(StorageOp::All) else {
        panic!()
    };
    assert_eq!(ids(&all), ["L", "P", "a"]);
    let Answer::Versions { mut versions } = s.answer(StorageOp::Versions) else {
        panic!()
    };
    versions.sort();
    let mut stored: Vec<_> = all.iter().map(|r| (r.id.clone(), r.rev, r.seq)).collect();
    stored.sort();
    assert_eq!(versions, stored);
    assert_eq!(
        s.answer(StorageOp::ListRecords),
        records(vec![list.clone()])
    );
    assert_eq!(
        s.answer(StorageOp::ChildrenOf {
            parents: strings(&["P"])
        }),
        records(vec![a.clone()])
    );
    assert_eq!(s.answer(StorageOp::Dirty), records(vec![a.clone()]));
    assert_eq!(s.answer(StorageOp::Pending), records(vec![p.clone()]));
    assert_eq!(
        s.answer(StorageOp::RemoveUnchanged {
            revs: vec![RevOf {
                id: "a".into(),
                rev: 2
            }]
        }),
        Answer::Ids {
            ids: vec!["a".into()]
        }
    );
    assert_eq!(
        s.answer(StorageOp::Remove {
            ids: strings(&["a", "nope"])
        }),
        Answer::Done
    );
    assert_eq!(s.get("a").unwrap(), None);
    assert_eq!(
        s.answer(StorageOp::GetMeta { key: "k".into() }),
        Answer::Meta { value: None }
    );
    assert_eq!(
        s.answer(StorageOp::SetMetaIf {
            key: "k".into(),
            expected: None,
            value: "1".into()
        }),
        Answer::Put { conflicts: vec![] }
    );
    assert_eq!(
        s.answer(StorageOp::SetMetaIf {
            key: "k".into(),
            expected: None,
            value: "2".into()
        }),
        Answer::Put {
            conflicts: vec!["k".into()]
        }
    );
    assert_eq!(
        s.answer(StorageOp::SetMeta {
            key: "k".into(),
            value: "3".into()
        }),
        Answer::Done
    );
    assert_eq!(
        s.answer(StorageOp::GetMeta { key: "k".into() }),
        Answer::Meta {
            value: Some("3".into())
        }
    );
    assert_eq!(s.answer(StorageOp::Clear), Answer::Done);
    assert_eq!(s.answer(StorageOp::All), records(vec![]));
}

#[test]
#[expect(
    clippy::disallowed_methods,
    reason = "the store's file, in a directory of its own"
)]
fn keeps_content_sealed_and_fails_what_doesnt_open() {
    let dir = std::env::temp_dir().join(format!("ensydo-store-sealed-{}", std::process::id()));
    let _ = std::fs::remove_dir_all(&dir);
    std::fs::create_dir_all(&dir).unwrap();
    let path = dir.join("store.db");
    let path = path.to_str().unwrap();
    let a = LocalRecord {
        pending: Some(pending(4, b"server bytes")),
        ..record(
            "a",
            "L",
            item(json!({ "title": "Buy oat milk", "parent": "task-1", "tags": ["Errands/Shop"] })),
        )
    };
    let s = file(path);
    store(&s, &[a]);
    s.set_meta("queue", "a queued title").unwrap();
    drop(s);

    // Neither the content nor the parent nor a meta value is in the file (or its WAL).
    let db = rusqlite::Connection::open(path).unwrap();
    let mut bytes = std::fs::read(path).unwrap();
    bytes.extend(std::fs::read(format!("{path}-wal")).unwrap_or_default());
    for plain in [
        "Buy oat milk",
        "task-1",
        "server bytes",
        "a queued title",
        "errands",
        "Errands",
        "shop",
    ] {
        let at = bytes
            .windows(plain.len())
            .position(|w| w == plain.as_bytes());
        assert_eq!(at, None, "{plain} is in the file");
    }
    // What is: the engine's columns, the parent as its tag.
    let (space, pa, h): (String, String, String) = db
        .query_row(
            "select space_id, pa, h from records where id = 'a'",
            [],
            |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)),
        )
        .unwrap();
    assert_eq!((space.as_str(), h.as_str()), ("L", "~"));
    assert_eq!(pa, key().parent_tag("task-1").unwrap());

    // Another key opens nothing; neither does a changed row.
    let other = LocalKey::from_stored("AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA=").unwrap();
    let wrong = SqliteStore::open(path, other, &seed()).unwrap();
    let Answer::Failed { message } = wrong.answer(StorageOp::All) else {
        panic!("not failed")
    };
    assert_eq!(message, "The local record could not be decrypted");
    assert!(wrong.get_meta("queue").is_err());
    drop(wrong);
    db.execute("update records set space_id = 'M' where id = 'a'", [])
        .unwrap();
    let s = file(path);
    assert!(matches!(s.answer(StorageOp::All), Answer::Failed { .. }));
    // A meta value written without the key isn't read as one.
    db.execute("update meta set value = 'plain' where key = 'queue'", [])
        .unwrap();
    assert!(s.get_meta("queue").is_err());
    drop(s);
    // A file of another schema version (the unsealed one, or a newer app's) isn't opened.
    db.pragma_update(None, "user_version", 1).unwrap();
    let Err(StorageError(message)) = SqliteStore::open(path, key(), &seed()) else {
        panic!("opened")
    };
    assert!(message.contains("version 1"), "{message}");
    drop(db);
    std::fs::remove_dir_all(&dir).unwrap();
}

/// The reader (`SqliteStore::reader`, "A big pull without stale screens"): a read on it returns
/// while a write transaction holds the store's connection, and sees only what was committed;
/// once the write commits, the next read sees it. A read left open doesn't hold up a commit and
/// keeps its snapshot. Both need WAL, which is checked. It answers only reads.
#[test]
#[expect(
    clippy::disallowed_methods,
    reason = "the store's file, in a directory of its own"
)]
fn a_read_on_the_reader_returns_while_a_write_is_open() {
    let dir = std::env::temp_dir().join(format!("ensydo-store-reader-{}", std::process::id()));
    let _ = std::fs::remove_dir_all(&dir);
    std::fs::create_dir_all(&dir).unwrap();
    let path = dir.join("store.db");
    let path = path.to_str().unwrap();
    let s = file(path);
    let reader = s.reader().unwrap();
    // Both connections run in WAL: it's what lets a read pass a write (and a commit pass a read).
    assert_eq!(s.journal_mode().unwrap(), "wal");
    assert_eq!(reader.journal_mode().unwrap(), "wal");
    // Both connections run in WAL: it's what lets a read pass a write (and a commit pass a read).

    store(&s, &[record("a", "L", item(json!({ "title": "old" })))]);
    let title = |r: &Option<LocalRecord>| {
        r.as_ref().and_then(|r| r.payload.as_ref()).unwrap()["fields"]["title"].clone()
    };
    let ids = vec!["a".to_owned(), "b".to_owned()];
    // One write transaction: `a` is written first, and while it's open (on this thread, so a
    // read that waited for it would never return) the reader reads both.
    let mut seen = Vec::new();
    s.modify(&ids, &mut |_, id| {
        if id == "b" {
            seen.push(reader.answer_read(StorageOp::GetMany { ids: ids.clone() }));
            seen.push(reader.answer_read(StorageOp::BySpace {
                space_id: "L".into(),
            }));
        }
        Ok(Some(record(id, "L", item(json!({ "title": "new" })))))
    })
    .unwrap();
    let [
        Ok(Answer::Many { records }),
        Ok(Answer::Records { records: by_space }),
    ] = seen.as_slice()
    else {
        panic!("{seen:?}")
    };
    assert_eq!(title(&records[0]), "old", "only what was committed");
    assert_eq!(records[1], None);
    assert_eq!(by_space.len(), 1);
    // Committed: the reader's next read has it.
    let Ok(Answer::Many { records }) = reader.answer_read(StorageOp::GetMany { ids }) else {
        panic!("not read")
    };
    assert_eq!(
        (title(&records[0]), title(&records[1])),
        ("new".into(), "new".into())
    );
    // It opens rows with the same key as the store, meta too.
    s.set_meta("cursor", "7").unwrap();
    assert_eq!(reader.get_meta("cursor").unwrap(), Some("7".into()));
    // Writes go back to the store's connection.
    assert_eq!(reader.answer_read(StorageOp::Clear), Err(StorageOp::Clear));
    // The other way round: a read in progress doesn't hold up a commit, and keeps its snapshot.
    let snapshot = s.open_snapshot().unwrap();
    assert_eq!(snapshot.count().unwrap(), 2);
    // The wall clock is the point here: a commit that waited out the busy timeout took 5 s.
    #[expect(
        clippy::disallowed_types,
        reason = "measures a wait, not a time of day"
    )]
    let started = std::time::Instant::now();
    store(&s, &[record("c", "L", item(json!({ "title": "third" })))]);
    assert!(
        started.elapsed() < std::time::Duration::from_secs(1),
        "the commit waited for the read: {:?}",
        started.elapsed()
    );
    assert_eq!(
        snapshot.count().unwrap(),
        2,
        "the read keeps what it began with"
    );
    drop(snapshot);
    let Ok(Answer::Many { records }) = reader.answer_read(StorageOp::GetMany {
        ids: vec!["c".to_owned()],
    }) else {
        panic!("not read")
    };
    assert_eq!(title(&records[0]), "third");
    drop((reader, s));
    // A store in memory has no file to share.
    assert!(memory().reader().is_err());
    std::fs::remove_dir_all(&dir).unwrap();
}

fn calendar(id: &str, body: &str) -> ensydo_core::CachedCalendar {
    ensydo_core::CachedCalendar {
        id: id.into(),
        url: format!("https://cal.example/{id}.ics"),
        body: body.as_bytes().to_vec(),
        hash: Some("h1".into()),
        etag: Some("\"v1\"".into()),
        last_modified: None,
        fetched_at: 1_000,
        checked_at: 0,
        error: None,
    }
}

/// The calendars' files (`StorageOp::Calendars` and its writes): kept whole, found unchanged
/// (only the time and validators written), removed, cleared; sealed in the file, so another
/// key reads none of them.
#[test]
#[expect(
    clippy::disallowed_methods,
    reason = "the store's file, in a directory of its own"
)]
fn keeps_calendar_files_sealed_and_apart_from_the_records() {
    let dir = std::env::temp_dir().join(format!("ensydo-calendars-{}", std::process::id()));
    std::fs::create_dir_all(&dir).unwrap();
    let path = dir.join("store.db");
    let path = path.to_str().unwrap();
    let s = file(path);
    assert_eq!(
        s.answer(StorageOp::Calendars),
        Answer::Calendars { calendars: vec![] }
    );
    let home = calendar(
        "home",
        "BEGIN:VCALENDAR\r\nSUMMARY:Secret lunch\r\nEND:VCALENDAR",
    );
    let work = calendar("work", "");
    for c in [&home, &work] {
        assert_eq!(
            s.answer(StorageOp::PutCalendar {
                calendar: Box::new(c.clone())
            }),
            Answer::Done
        );
    }
    assert!(StorageOp::Calendars.is_read());
    assert_eq!(
        s.answer(StorageOp::Calendars),
        Answer::Calendars {
            calendars: vec![home.clone(), work.clone()]
        }
    );
    // Found unchanged: the time and validators, the file as it was.
    assert_eq!(
        s.answer(StorageOp::TouchCalendar {
            id: "home".into(),
            checked_at: 5_000,
            etag: Some("\"v2\"".into()),
            last_modified: Some("Tue, 15 Dec 2026 10:00:00 GMT".into()),
        }),
        Answer::Done
    );
    // None kept: nothing.
    assert_eq!(
        s.answer(StorageOp::TouchCalendar {
            id: "gone".into(),
            checked_at: 5_000,
            etag: None,
            last_modified: None,
        }),
        Answer::Done
    );
    let touched = ensydo_core::CachedCalendar {
        checked_at: 5_000,
        etag: Some("\"v2\"".into()),
        last_modified: Some("Tue, 15 Dec 2026 10:00:00 GMT".into()),
        ..home.clone()
    };
    assert_eq!(
        s.answer(StorageOp::Calendars),
        Answer::Calendars {
            calendars: vec![touched.clone(), work]
        }
    );
    assert_eq!(
        s.answer(StorageOp::RemoveCalendars {
            ids: vec!["work".into()]
        }),
        Answer::Done
    );
    assert_eq!(
        s.answer(StorageOp::Calendars),
        Answer::Calendars {
            calendars: vec![touched]
        }
    );
    drop(s);
    // Sealed: the file doesn't hold the event's title or the link.
    let raw = std::fs::read(path).unwrap();
    for plain in ["Secret lunch", "cal.example"] {
        assert!(
            !raw.windows(plain.len()).any(|w| w == plain.as_bytes()),
            "{plain} in the file"
        );
    }
    // Another key opens none of them.
    let other = LocalKey::from_stored("AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA=").unwrap();
    let wrong = SqliteStore::open(path, other, &seed()).unwrap();
    assert_eq!(
        wrong.answer(StorageOp::Calendars),
        Answer::Calendars { calendars: vec![] }
    );
    drop(wrong);
    // Clear (signing out) takes them too.
    let s = file(path);
    assert_eq!(s.answer(StorageOp::Clear), Answer::Done);
    assert_eq!(
        s.answer(StorageOp::Calendars),
        Answer::Calendars { calendars: vec![] }
    );
    drop(s);
    std::fs::remove_dir_all(&dir).unwrap();
}

/// The tag index (zQK6zDIE): a tag finds the items tagged with it or a tag inside it, in any
/// spelling, and no others; a change or removal moves them; a file from before the index gets
/// it on open.
#[test]
#[expect(
    clippy::disallowed_methods,
    reason = "the store's file, in a directory of its own"
)]
fn finds_items_by_their_tags() {
    let dir = std::env::temp_dir().join(format!("ensydo-store-tags-{}", std::process::id()));
    let _ = std::fs::remove_dir_all(&dir);
    std::fs::create_dir_all(&dir).unwrap();
    let path = dir.join("store.db");
    let path = path.to_str().unwrap();
    let tagged = |id: &str, tags: Value| record(id, "L", item(json!({ "tags": tags })));
    let s = file(path);
    store(
        &s,
        &[
            record("L", "L", Some(json!({ "name": "L" }))),
            tagged("a", json!(["Work"])),
            tagged("b", json!(["work/Meeting", "home"])),
            tagged("c", json!(["Workshop"])),
            tagged("d", json!([])),
        ],
    );
    let found = |s: &SqliteStore, tag: &str| -> Vec<String> {
        let mut ids: Vec<String> = s.tagged(tag).unwrap().into_iter().map(|r| r.id).collect();
        ids.sort();
        ids
    };
    assert_eq!(found(&s, "work"), ["a", "b"]);
    assert_eq!(found(&s, "WORK/meeting"), ["b"]);
    assert_eq!(found(&s, "Home"), ["b"]);
    assert_eq!(found(&s, "nothing"), Vec::<String>::new());
    // A change moves it; a removal drops it.
    store(&s, &[tagged("a", json!(["Home"]))]);
    s.remove(&strings(&["b"])).unwrap();
    assert_eq!(found(&s, "work"), Vec::<String>::new());
    assert_eq!(found(&s, "home"), ["a"]);
    // As the core asks.
    let Answer::Records { records } = s.answer(StorageOp::Tagged { tag: "home".into() }) else {
        unreachable!()
    };
    assert_eq!(ids(&records), ["a"]);
    drop(s);

    // A file from before the index: every record until it's built, on the next open.
    let db = rusqlite::Connection::open(path).unwrap();
    db.execute_batch("drop trigger records_untag; drop table record_tags;")
        .unwrap();
    drop(db);
    let s = file(path);
    assert_eq!(found(&s, "home"), ["a"]);
    assert_eq!(found(&s, "workshop"), ["c"]);
    drop(s);
    std::fs::remove_dir_all(&dir).unwrap();
}

/// A habit's logs by the same index: only that habit's, moved and removed with the record; a
/// file whose index is from before it had them gets it built again on open.
#[test]
#[expect(
    clippy::disallowed_methods,
    reason = "the store's file, in a directory of its own"
)]
fn finds_a_habits_logs() {
    let dir = std::env::temp_dir().join(format!("ensydo-store-logs-{}", std::process::id()));
    let _ = std::fs::remove_dir_all(&dir);
    std::fs::create_dir_all(&dir).unwrap();
    let path = dir.join("store.db");
    let path = path.to_str().unwrap();
    let log = |id: &str, habit: &str| {
        let mut r = record(id, "L", item(json!({ "habit": habit, "year": 2026 })));
        r.payload
            .as_mut()
            .unwrap()
            .insert("type".into(), json!("habitLog"));
        r
    };
    let s = file(path);
    store(
        &s,
        &[
            log("run-1", "run"),
            log("run-2", "run"),
            log("read-1", "read"),
            // Not a log, though it names the habit, and a tag spelled like it.
            record("t", "L", item(json!({ "habit": "run", "tags": ["run"] }))),
        ],
    );
    let found = |s: &SqliteStore, habit: &str| -> Vec<String> {
        let op = StorageOp::HabitLogs {
            space_id: "L".into(),
            habit: habit.into(),
        };
        let Answer::Records { records } = s.answer(op) else {
            unreachable!()
        };
        ids(&records).into_iter().map(Into::into).collect()
    };
    assert_eq!(found(&s, "run"), ["run-1", "run-2"]);
    assert_eq!(found(&s, "read"), ["read-1"]);
    s.remove(&strings(&["run-1"])).unwrap();
    assert_eq!(found(&s, "run"), ["run-2"]);
    drop(s);

    // A file whose index has the tags alone, complete as the version before knew it.
    let db = rusqlite::Connection::open(path).unwrap();
    db.execute_batch(
        "delete from record_tags where id in ('', '2', 'run-2', 'read-1');
         insert into record_tags (tag, id) values ('', '');",
    )
    .unwrap();
    let left: i64 = db
        .query_row(
            "select count(*) from record_tags where id like 'r%'",
            [],
            |r| r.get(0),
        )
        .unwrap();
    assert_eq!(left, 0);
    drop(db);
    let s = file(path);
    assert_eq!(found(&s, "run"), ["run-2"]);
    assert_eq!(s.tagged("run").unwrap().len(), 1);
    drop(s);
    std::fs::remove_dir_all(&dir).unwrap();
}
